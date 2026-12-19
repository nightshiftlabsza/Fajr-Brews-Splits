import { StatusBanner } from '../ui/StatusBanner';
import { LoadingButton } from '../ui/LoadingButton';
import { FormField } from '../ui/FormField';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { Order, Fee, FeeAllocationType } from '../../types';
import { useAppStore } from '../../store/appStore';
import { formatZAR, parseMoneyInput } from '../../lib/formatters';
import { formatListPrice } from '../../lib/listPriceFormat';
import { normalizeFeeAllocationType } from '../../lib/invoiceFormatter';
import { isStepComplete } from '../../lib/orderWizard';
import { isOrderLocked } from '../../lib/orderLifecycle';
import { ConfirmModal } from '../ui/ConfirmModal';
import { Icon } from '../ui/Icon';

function genId() {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);
}

const feeOptions = [
  { value: 'equal_per_person', label: 'Equally' },
  { value: 'proportional_by_value', label: 'By coffee value' },
  { value: 'specific_person', label: 'One person' },
] as const;

interface Props {
  order: Order;
  onContinue?: () => void;
  registerCommit?: (commit: (() => Promise<void>) | null) => void;
  onOrderChange?: (patch: Partial<Order>) => void | Promise<void>;
}

export function GoodsAndFees({ order, registerCommit, onOrderChange, onContinue }: Props) {
  const { people, updateOrder, linkedPersonId } = useAppStore(
    useShallow((s) => ({
      people: s.people,
      linkedPersonId: s.linkedPersonId,
      updateOrder: s.updateOrder,
    }))
  );
  const patchOrder = onOrderChange ?? ((patch: Partial<Order>) => updateOrder(order.id, patch));
  const isLocked = !onOrderChange && (isOrderLocked(order) || order.sharedPlan === false);

  const [goodsInput, setGoodsInput] = useState(order.goodsTotalZar > 0 ? String(order.goodsTotalZar) : '');
  const [editingFeeId, setEditingFeeId] = useState<string | 'new' | null>(null);
  const [feeLabel, setFeeLabel] = useState('');
  const [feeAmount, setFeeAmount] = useState('');
  const [feeType, setFeeType] = useState<FeeAllocationType>('equal_per_person');
  const [feePersonId, setFeePersonId] = useState('');
  const [goodsError, setGoodsError] = useState('');
  const pendingCharge = useRef<{ amount: number; write: Promise<void> } | null>(null);
  const [savingFee, setSavingFee] = useState(false);
  const [feeError, setFeeError] = useState('');
  const [deleteFeeTarget, setDeleteFeeTarget] = useState<Fee | null>(null);

  const totalFees = order.fees.reduce((s, f) => s + (f.amountZar || 0), 0);
  const goods = isLocked ? order.goodsTotalZar : parseMoneyInput(goodsInput);
  const grandTotal = goods + totalFees;
  const canReview = isStepComplete({ ...order, goodsTotalZar: goods }, 'summary');
  const editingFee = order.fees.find(fee => fee.id === editingFeeId);

  const totalForeignListPrice = useMemo(() => {
    return order.lots.reduce((acc, lot) => {
      const bagCount = Array.isArray(lot.bags) && lot.bags.length > 0 ? lot.bags.length : (lot.quantity || 1);
      return acc + (lot.foreignPricePerBag || 0) * bagCount;
    }, 0);
  }, [order.lots]);

  useEffect(() => {
    setGoodsError('');
    setGoodsInput(order.goodsTotalZar > 0 ? String(order.goodsTotalZar) : '');
  }, [order.id, order.goodsTotalZar]);

  useEffect(() => {
    registerCommit?.(flushGoodsSave);
    return () => registerCommit?.(null);
  }, [registerCommit, goodsInput, order.id, order.goodsTotalZar]);

  async function flushGoodsSave() {
    if (isLocked) return;
    if (pendingCharge.current?.amount === goods) return pendingCharge.current.write;
    if (goods < 0 || (goods === 0 && goodsInput.trim() !== '')) {
      setGoodsError('Enter an amount greater than zero.');
      return;
    }
    if (goods === order.goodsTotalZar) return;
    const write = Promise.resolve(patchOrder({ goodsTotalZar: goods }));
    pendingCharge.current = { amount: goods, write };
    try {
      await write;
    } finally {
      if (pendingCharge.current?.write === write) pendingCharge.current = null;
    }
  }

  function openNewFee() {
    setFeeLabel('');
    setFeeAmount('');
    setFeeType('equal_per_person');
    setFeePersonId('');
    setFeeError('');
    setEditingFeeId('new');
  }

  function openEditFee(fee: Fee) {
    setFeeLabel(fee.label);
    setFeeAmount(String(fee.amountZar));
    setFeeType(normalizeFeeAllocationType(fee.allocationType));
    setFeePersonId(fee.personId || '');
    setFeeError('');
    setEditingFeeId(fee.id);
  }

  async function saveFee() {
    if (isLocked || !editingFeeId || savingFee) return;
    setFeeError('');
    const trimmedLabel = feeLabel.trim();
    if (!trimmedLabel) {
      setFeeError('Fee name is required.');
      return;
    }
    const parsedAmount = parseMoneyInput(feeAmount);
    if (parsedAmount <= 0) {
      setFeeError('Fee amount must be greater than zero.');
      return;
    }
    if (feeType === 'specific_person' && !feePersonId) {
      setFeeError('Please select a person to pay this fee.');
      return;
    }

    const newFee: Fee = {
      id: editingFeeId === 'new' ? genId() : editingFeeId,
      label: trimmedLabel,
      amountZar: parsedAmount,
      allocationType: feeType,
      personId: feeType === 'specific_person' ? feePersonId : undefined,
    };

    let updatedFees: Fee[];
    if (editingFeeId === 'new') {
      updatedFees = [...order.fees, newFee];
    } else {
      updatedFees = order.fees.map((f) => (f.id === editingFeeId ? newFee : f));
    }

    setSavingFee(true);
    try {
      await patchOrder({ fees: updatedFees });
      setEditingFeeId(null);
    } catch {
      setFeeError('Could not save this fee. Check your connection and try again.');
    } finally {
      setSavingFee(false);
    }
  }

  async function confirmDeleteFee() {
    if (!deleteFeeTarget || isLocked) return;
    try {
      await patchOrder({ fees: order.fees.filter(f => f.id !== deleteFeeTarget.id) });
      setEditingFeeId(null);
    } catch {
      setFeeError('Could not delete this fee. Try again.');
    }
    setDeleteFeeTarget(null);
  }

  const editor = editingFeeId && !isLocked && (
    <form key={editingFeeId} className="fee-editor" onSubmit={event => { event.preventDefault(); void saveFee(); }}>
      <div className="fee-fields">
        <div className="field">
          <FormField label="Fee name" errorId={feeError.startsWith('Fee name') ? 'GoodsAndFees-error' : undefined}>
            <input id="fee-label-input" className="input" autoFocus placeholder="e.g. Shipping"
              value={feeLabel} onChange={e => setFeeLabel(e.target.value)} />
          </FormField>
        </div>
        <div className="field">
          <label className="field-label" htmlFor="fee-amount-input">Amount (ZAR)</label>
          <div className="rand-input">
            <span aria-hidden="true">R</span>
            <input id="fee-amount-input" aria-invalid={feeError.startsWith('Fee amount')} aria-describedby={feeError.startsWith('Fee amount') ? 'GoodsAndFees-error' : undefined} className="input" inputMode="decimal"
              placeholder="0.00" value={feeAmount} onChange={e => setFeeAmount(e.target.value)} />
          </div>
        </div>
      </div>
      <fieldset className="fee-options">
        <legend className="field-label">How to split this fee</legend>
        {feeOptions.map(option => (
          <label key={option.value}>
            <input type="radio" name="fee-method" value={option.value}
              checked={feeType === option.value} onChange={() => setFeeType(option.value)} />
            {option.label}
          </label>
        ))}
      </fieldset>
      {feeType === 'specific_person' && (
        <div className="field">
          <label className="field-label" htmlFor="fee-person">Charged to</label>
          <select id="fee-person" aria-invalid={feeError.includes('select a person')} aria-describedby={feeError.includes('select a person') ? 'GoodsAndFees-error' : undefined} className="select" value={feePersonId} onChange={e => setFeePersonId(e.target.value)}>
            <option value="">Choose a person</option>
            {people.filter(person => !order.sharedPlan || person.id === linkedPersonId).map(person => (
              <option key={person.id} value={person.id}>{person.name}</option>
            ))}
          </select>
        </div>
      )}
      {feeError && <StatusBanner urgent className="alert alert-error" id="GoodsAndFees-error">{feeError}</StatusBanner>}
      <div className="entry-actions">
        {editingFee && (
          <button type="button" className="btn btn-ghost btn-danger-text" onClick={() => setDeleteFeeTarget(editingFee)}>
            Delete fee
          </button>
        )}
        <button type="button" className="btn btn-ghost" onClick={() => setEditingFeeId(null)}>Cancel</button>
        <LoadingButton type="submit" loading={savingFee} className="btn btn-primary">{editingFee ? 'Save changes' : 'Add fee'}</LoadingButton>
      </div>
    </form>
  );

  return (
    <div className="order-entry goods-entry">
      <div className="charge-line">
        <div>
          <label className="entry-title" htmlFor="order-goods-total-zar">Coffee charge (ZAR)</label>
          <p id="charge-help">Amount paid in rand, excluding fees.</p>
          {totalForeignListPrice > 0 && (
            <p>Roaster’s total <strong>{formatListPrice(totalForeignListPrice, order.listCurrency)}</strong></p>
          )}
        </div>
        <div className="rand-input">
          <span aria-hidden="true">R</span>
          <input id="order-goods-total-zar" className="input" inputMode="decimal"
            aria-describedby={goodsError ? 'charge-help charge-error' : 'charge-help'}
            aria-invalid={Boolean(goodsError)} value={goodsInput} disabled={isLocked}
            onChange={e => { setGoodsInput(e.target.value); setGoodsError(''); }}
            onBlur={() => void flushGoodsSave().catch(() => setGoodsError('Could not save the coffee charge. Try again.'))} placeholder="0.00" />
        </div>
      </div>

      {goodsError && <StatusBanner urgent className="alert alert-error" id="charge-error">{goodsError}</StatusBanner>}

      <section aria-labelledby="fee-heading">
        <div className="entry-heading">
          <h2 className="entry-title" id="fee-heading">Additional fees</h2>
          {!editingFeeId && !isLocked && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={openNewFee}>
              <Icon name="plus" size={16} /> Add fee
            </button>
          )}
        </div>
        {!editingFeeId && !order.fees.length && (
          <p className="no-fees">{isLocked ? 'No additional fees.' : 'Add shipping, customs or bank charges here.'}</p>
        )}
        {editingFeeId === 'new' && editor}
        {order.fees.map(fee => {
          if (fee.id === editingFeeId && !isLocked) return editor;
          const method = normalizeFeeAllocationType(fee.allocationType);
          const split = method === 'specific_person'
            ? people.find(person => person.id === fee.personId)?.name || 'One person'
            : method === 'proportional_by_value' ? 'By coffee value' : 'Split equally';
          const details = (
            <>
              <span className="fee-description"><strong>{fee.label}</strong><span>{split}</span></span>
              <strong>{formatZAR(fee.amountZar)}</strong>
            </>
          );
          return isLocked || editingFeeId ? (
            <div key={fee.id} className="fee-line">{details}</div>
          ) : (
            <button key={fee.id} type="button" className="fee-line" onClick={() => openEditFee(fee)}>
              {details}
              <span className="fee-edit">Edit</span>
            </button>
          );
        })}
      </section>

      <div className="order-sum">
        <div>
          <h2 className="entry-title">Order total</h2>
          {goods > 0 && totalFees > 0 && <p>{formatZAR(goods)} coffee + {formatZAR(totalFees)} fees</p>}
          {goods <= 0 && !isLocked && !goodsError && <p>Enter the coffee charge to see the total.</p>}
        </div>
        <strong>{goods > 0 ? formatZAR(grandTotal) : '—'}</strong>
      </div>
      {onContinue && !editingFeeId && (
        <div className="entry-actions">
          <button type="button" className="btn btn-primary" disabled={!canReview} onClick={onContinue}>
            Continue to Summary <Icon name="arrow-right" size={16} />
          </button>
        </div>
      )}
      {deleteFeeTarget && (
        <ConfirmModal
          isOpen={true}
          title={`Remove "${deleteFeeTarget.label}"?`}
          description={`Are you sure you want to remove this ${formatZAR(deleteFeeTarget.amountZar)} fee from the order?`}
          confirmText="Remove fee"
          cancelText="Cancel"
          variant="danger"
          onConfirm={confirmDeleteFee}
          onCancel={() => setDeleteFeeTarget(null)}
        />
      )}

    </div>
  );
}
