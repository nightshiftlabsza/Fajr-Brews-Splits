import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../../store/appStore';
import type { Order, PayerBank, Roaster } from '../../types';
import { todayISO } from '../../lib/formatters';
import { dedupePeopleById } from '../../lib/storeState';
import { createRoasterSnapshot } from '../../lib/roasters';
import { validateSetupStep } from '../../lib/orderWizard';
import '../../styles/setup.css';
import { isOrderLocked } from '../../lib/orderLifecycle';
import { RoasterPicker } from '../roaster/RoasterPicker';
import { RoasterCurrencyField } from './RoasterCurrencyField';
import { Icon } from '../ui/Icon';

interface Props {
  order: Order;
  onContinue?: () => void;
  registerCommit?: (commit: (() => Promise<void>) | null) => void;
  onOrderChange?: (patch: Partial<Order>) => void | Promise<void>;
}

function normalizeBank(bank?: Partial<PayerBank> | null): PayerBank {
  return {
    bankName: bank?.bankName || '',
    accountNumber: bank?.accountNumber || '',
    beneficiary: bank?.beneficiary || '',
    branch: bank?.branch || '',
  };
}

function banksEqual(left: PayerBank, right: PayerBank): boolean {
  return (
    left.bankName === right.bankName &&
    left.accountNumber === right.accountNumber &&
    left.beneficiary === right.beneficiary &&
    (left.branch || '') === (right.branch || '')
  );
}

function isBankFilled(bank?: Partial<PayerBank> | null): boolean {
  return Boolean(
    bank?.bankName?.trim() ||
    bank?.accountNumber?.trim() ||
    bank?.beneficiary?.trim() ||
    bank?.branch?.trim()
  );
}

export function OrderSetup({ order, onContinue, onOrderChange }: Props) {
  const {
    people,
    roasters,
    orders,
    accessStatus,
    roasterFeatureStatus,
    roasterFeatureMessage,
    updateOrder,
    createRoaster,
    user,
    memberRole,
  } = useAppStore(
    useShallow((s) => ({
      people: s.people,
      roasters: s.roasters,
      orders: s.orders,
      accessStatus: s.accessStatus,
      roasterFeatureStatus: s.roasterFeatureStatus,
      roasterFeatureMessage: s.roasterFeatureMessage,
      updateOrder: s.updateOrder,
      createRoaster: s.createRoaster,
      user: s.user,
      memberRole: s.memberRole,
    }))
  );
  const patchOrder = useCallback(
    (patch: Partial<Order>) => (onOrderChange ? onOrderChange(patch) : updateOrder(order.id, patch)),
    [onOrderChange, updateOrder, order.id]
  );

  const isOwner = !order.ownerId || order.ownerId === user?.id || memberRole === 'owner' || memberRole === 'admin';
  const isReadOnly = !onOrderChange && (isOrderLocked(order) || !(order.sharedPlan ?? isOwner));

  const [name, setName] = useState(order.name);
  const [orderDate, setOrderDate] = useState(order.orderDate ?? todayISO());
  const [selectedRoasterId, setSelectedRoasterId] = useState(order.roasterId || '');
  const [payerId, setPayerId] = useState(order.payerId || '');
  const [bank, setBank] = useState<PayerBank>(normalizeBank(order.payerBank));
  
  const [bankOpen, setBankOpen] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [showRounding, setShowRounding] = useState(false);

  const [isNameDirty, setIsNameDirty] = useState(false);
  const [isDateDirty, setIsDateDirty] = useState(false);
  const [isRoasterDirty, setIsRoasterDirty] = useState(false);
  const [isPayerDirty, setIsPayerDirty] = useState(false);
  const [isBankDirty, setIsBankDirty] = useState(false);

  const hydrationRef = useRef(true);
  const bankHydrationRef = useRef(true);

  const canonicalPeople = useMemo(() => dedupePeopleById(people), [people]);

  useEffect(() => {
    hydrationRef.current = true;
    bankHydrationRef.current = true;
    setName(order.name);
    setOrderDate(order.orderDate ?? todayISO());
    setSelectedRoasterId(order.roasterId || '');
    setPayerId(order.payerId || '');
    setBank(normalizeBank(order.payerBank));
    setBankOpen(false);
    setShowErrors(false);
    setShowRounding(false);
    setIsNameDirty(false);
    setIsDateDirty(false);
    setIsRoasterDirty(false);
    setIsPayerDirty(false);
    setIsBankDirty(false);
  }, [order.id]);

  useEffect(() => {
    if (!isNameDirty) {
      setName(order.name);
    }
  }, [order.name, isNameDirty]);

  useEffect(() => {
    if (!isDateDirty) {
      setOrderDate(order.orderDate ?? todayISO());
    }
  }, [order.orderDate, isDateDirty]);

  useEffect(() => {
    if (!isRoasterDirty) {
      setSelectedRoasterId(order.roasterId || '');
    }
  }, [order.roasterId, isRoasterDirty]);

  useEffect(() => {
    if (!isPayerDirty) {
      setPayerId(order.payerId || '');
    }
  }, [order.payerId, isPayerDirty]);

  useEffect(() => {
    if (!isBankDirty) {
      setBank(normalizeBank(order.payerBank));
    }
  }, [order.payerBank, isBankDirty]);

  useEffect(() => {
    if (hydrationRef.current) {
      hydrationRef.current = false;
      return;
    }
    if (!isNameDirty || isReadOnly) return;

    const trimmedName = name.trim();
    if (trimmedName === order.name) {
      setIsNameDirty(false);
      return;
    }

    const timeoutId = window.setTimeout(() => {
      void patchOrder({ name: trimmedName });
      setIsNameDirty(false);
    }, 450);

    return () => window.clearTimeout(timeoutId);
  }, [name, order.id, order.name, isNameDirty, isReadOnly, patchOrder]);

  useEffect(() => {
    if (bankHydrationRef.current) {
      bankHydrationRef.current = false;
      return;
    }
    if (!isBankDirty || isReadOnly) return;

    const normalizedOrderBank = normalizeBank(order.payerBank);
    if (banksEqual(bank, normalizedOrderBank)) {
      setIsBankDirty(false);
      return;
    }

    const timeoutId = window.setTimeout(() => {
      void patchOrder({ payerBank: bank });
      setIsBankDirty(false);
    }, 500);

    return () => window.clearTimeout(timeoutId);
  }, [bank, order.id, order.payerBank, isBankDirty, isReadOnly, patchOrder]);

  function flushNameSave() {
    if (isReadOnly) return;
    const trimmedName = name.trim();
    setName(trimmedName);
    if (isNameDirty && trimmedName !== order.name) {
      void patchOrder({ name: trimmedName });
    }
    setIsNameDirty(false);
  }

  function flushBankSave() {
    if (isReadOnly) return;
    const normalizedBank = normalizeBank(bank);
    setBank(normalizedBank);
    if (isBankDirty && !banksEqual(normalizedBank, normalizeBank(order.payerBank))) {
      void patchOrder({ payerBank: normalizedBank });
    }
    setIsBankDirty(false);
  }

  function handleBankChange(field: keyof PayerBank, value: string) {
    if (isReadOnly) return;
    setIsBankDirty(true);
    setBank((current) => ({ ...current, [field]: value }));
  }

  function handlePayerChange(nextPayerId: string) {
    if (isReadOnly) return;
    setIsPayerDirty(true);
    setPayerId(nextPayerId);
    void patchOrder({ payerId: nextPayerId || null });
    setIsPayerDirty(false);
  }

  function handleRoasterSelect(roaster: Roaster | null) {
    if (isReadOnly) return;
    setIsRoasterDirty(true);
    setSelectedRoasterId(roaster?.id ?? '');
    void patchOrder({
      roasterId: roaster?.id ?? null,
      roasterSnapshot: createRoasterSnapshot(roaster),
    });
    setIsRoasterDirty(false);
  }

  async function handleCreateRoaster(data: { name: string; logoFile?: File | null; logoUrl?: string }) {
    if (isReadOnly) return Promise.reject(new Error('Cannot create roaster for locked order'));
    const roaster = await createRoaster(data);
    await patchOrder({
      roasterId: roaster.id,
      roasterSnapshot: createRoasterSnapshot(roaster),
    });
    setSelectedRoasterId(roaster.id);
    return roaster;
  }

  const hasBank = isBankFilled(bank);
  const account = bank.accountNumber.replace(/\s/g, '');
  const bankSummary = [
    bank.bankName.trim(),
    account && (account.length > 4 ? `•••• ${account.slice(-4)}` : '••••'),
  ].filter(Boolean).join(' ') || (hasBank ? 'Partly filled' : 'Optional');
  const errors = validateSetupStep({ ...order, name, orderDate, payerId });
  const invalid = showErrors && errors.length > 0;

  return (
    <div className="setup-form">
      <div className="setup-fields">
        <div className="field">
          <label className="field-label" htmlFor="order-name">Order name</label>
          <input
            id="order-name"
            aria-invalid={invalid && !name.trim()}
            className="input"
            type="text"
            value={name}
            onChange={(event) => {
              if (!isReadOnly) {
                setIsNameDirty(true);
                setName(event.target.value);
              }
            }}
            onBlur={flushNameSave}
            placeholder="e.g. March import"
            disabled={isReadOnly}
          />
        </div>

        <div className="field">
          <label className="field-label" htmlFor="order-date">Order date</label>
          <input
            id="order-date"
            aria-invalid={invalid && !orderDate}
            className="input"
            type="date"
            value={orderDate}
            onChange={(event) => {
              if (!isReadOnly) {
                setIsDateDirty(true);
                setOrderDate(event.target.value);
                if (!event.target.value) {
                  setShowErrors(true);
                  return;
                }
                void patchOrder({ orderDate: event.target.value });
                setIsDateDirty(false);
              }
            }}
            disabled={isReadOnly}
          />
        </div>

        <div className="setup-roaster">
          <RoasterPicker
            orders={orders}
            roasters={roasters}
            selectedRoasterId={selectedRoasterId || null}
            selectedRoasterSnapshot={order.roasterSnapshot}
            featureStatus={roasterFeatureStatus}
            featureMessage={roasterFeatureMessage}
            canManageRoasters={!isReadOnly && accessStatus === 'member'}
            onSelectRoaster={handleRoasterSelect}
            onCreateRoaster={handleCreateRoaster}
          />
        </div>

        <div className="setup-currency">
          <RoasterCurrencyField
            value={order.listCurrency ?? null}
            onChange={(curr) => void patchOrder({ listCurrency: curr })}
            disabled={isReadOnly}
          />
        </div>

        <div className="field setup-payer">
          <div className="setup-payer-label">
            <label className="field-label" htmlFor="payer">Paid by</label>
            <button type="button" aria-label="How rounding works" aria-expanded={showRounding}
              onClick={() => setShowRounding(!showRounding)}>
              <Icon name="info" size={16} />
            </button>
          </div>
          <div className="setup-payer-control">
            <select
              id="payer"
              aria-invalid={invalid && !payerId}
              className="select"
              title={canonicalPeople.find((person) => person.id === payerId)?.name}
              value={payerId}
              onChange={(event) => handlePayerChange(event.target.value)}
              disabled={isReadOnly}
            >
              <option value="">Select payer</option>
              {canonicalPeople.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </select>
            <Icon name="chevron-down" size={16} />
          </div>
          {showRounding && (
            <p>Everyone else’s share rounds down to the cent. The payer covers the remaining cents.</p>
          )}
        </div>
      </div>

      <section className="setup-bank">
        <button type="button" className="setup-bank-toggle" aria-expanded={bankOpen}
          onClick={() => setBankOpen(!bankOpen)} disabled={isReadOnly && !hasBank}>
          <strong>Bank details</strong>
          <span>{bankOpen ? 'For repayments' : bankSummary}</span>
          {(!isReadOnly || hasBank) && (
            <span className="setup-bank-action">
              {bankOpen ? 'Close' : isReadOnly ? 'View' : hasBank ? 'Edit' : 'Add'}
              <Icon name={bankOpen ? 'chevron-up' : hasBank ? 'chevron-down' : 'plus'} size={16} />
            </span>
          )}
        </button>
        {bankOpen && (
          <div className="setup-bank-fields">
            <div className="field">
              <label className="field-label" htmlFor="payer-bank-name">Bank name</label>
              <input
                id="payer-bank-name"
                className="input"
                value={bank.bankName}
                onChange={(event) => handleBankChange('bankName', event.target.value)}
                onBlur={flushBankSave}
                placeholder="e.g. FNB"
                disabled={isReadOnly}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="payer-account-number">Account number</label>
              <input
                id="payer-account-number"
                className="input"
                value={bank.accountNumber}
                onChange={(event) => handleBankChange('accountNumber', event.target.value)}
                onBlur={flushBankSave}
                placeholder="e.g. 62xxxxxxxxx"
                disabled={isReadOnly}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="payer-beneficiary">Beneficiary</label>
              <input
                id="payer-beneficiary"
                className="input"
                value={bank.beneficiary}
                onChange={(event) => handleBankChange('beneficiary', event.target.value)}
                onBlur={flushBankSave}
                placeholder="Full name"
                disabled={isReadOnly}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="payer-branch-code">Branch code</label>
              <input
                id="payer-branch-code"
                className="input"
                value={bank.branch || ''}
                onChange={(event) => handleBankChange('branch', event.target.value)}
                onBlur={flushBankSave}
                placeholder="Optional"
                disabled={isReadOnly}
              />
            </div>
          </div>
        )}
      </section>

      {invalid && <p className="setup-error" role="alert">{errors.join(' ')}</p>}
      <div className="setup-footer">
        <p>Friends in this split can see where to pay. They can edit while the order is open.</p>
        {onContinue && (
          <button type="button" className="btn btn-primary" disabled={isReadOnly && errors.length > 0}
            onClick={() => {
              if (errors.length) {
                setShowErrors(true);
                document.getElementById(!name.trim() ? 'order-name' : !orderDate ? 'order-date' : 'payer')?.focus();
              } else {
                onContinue();
              }
            }}>
            Continue to Coffees &amp; Bags <Icon name="arrow-right" size={17} />
          </button>
        )}
      </div>
    </div>
  );
}
