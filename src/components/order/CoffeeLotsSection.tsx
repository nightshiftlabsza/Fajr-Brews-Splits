import { Modal } from '../ui/Modal';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../../store/appStore';
import type { Bag, BagSplitMode, CoffeeLot, Order } from '../../types';
import { formatGrams, parseMoneyInput } from '../../lib/formatters';
import { formatListPrice } from '../../lib/listPriceFormat';
import { isOrderLocked } from '../../lib/orderLifecycle';
import {
  normalizeLotToBags,
  serializeLotFromBags,
  recalculateBagGrams,
  validateCoffeeStep,
} from '../../lib/orderWizard';
import {
  addBagToBags,
  assignFullBag,
  createEmptyBags,
  getLotBuyers,
  removeBagFromBags,
  syncLotWithSelectedBuyers,
} from '../../lib/allocationInference';
import { bagProblem, coffeeSummary, personalCoffeeEstimate } from '../../lib/coffeeSummary';
import { disambiguatePersonNames } from '../../lib/bagAllocationEditor';
import { detailsFromLot, detailsToLot, emptyCoffeeDetails, findRoasterForLink } from '../../lib/coffeeFill';
import type { CoffeeInfo } from '../../lib/coffeeInfoParser';
import { getLibraryLogoUrl } from '../../lib/roasterLibrary';
import { createRoasterSnapshot } from '../../lib/roasters';
import { PersonEditor, type PersonFormValues } from '../people/PersonEditor';
import { ConfirmModal } from '../ui/ConfirmModal';
import { Sheet } from '../ui/Sheet';
import { Icon } from '../ui/Icon';
import { LotEditorForm, type LotFormState } from './LotEditorForm';
import { RoasterExport } from './RoasterExport';
import { BagAssignPanel } from './BagAssignPanel';

function genId() {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);
}

function useIsMobile(query = '(max-width: 767px)') {
  const [isMobile, setIsMobile] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const media = window.matchMedia(query);
    const handler = () => setIsMobile(media.matches);
    media.addEventListener?.('change', handler);
    return () => media.removeEventListener?.('change', handler);
  }, [query]);

  return isMobile;
}

interface Props {
  order: Order;
  onOrderChange?: (patch: Partial<Order>) => void | Promise<void>;
  onContinue?: () => void;
  registerCommit?: (commit: (() => Promise<void>) | null) => void;
}

const emptyLotForm: LotFormState = {
  name: '',
  foreignPricePerBag: '',
  gramsPerBag: '250',
  initialBagCount: '1',
  selectedBuyerIds: [],
  bags: createEmptyBags(1),
  ...emptyCoffeeDetails,
};

export function CoffeeLotsSection({ order, onOrderChange, onContinue, registerCommit }: Props) {
  const { people, roasters, accessStatus, roasterFeatureStatus, linkedPersonId, addPerson, createRoaster, updateOrder } = useAppStore(
    useShallow((s) => ({
      people: s.people,
      roasters: s.roasters,
      accessStatus: s.accessStatus,
      roasterFeatureStatus: s.roasterFeatureStatus,
      createRoaster: s.createRoaster,
      linkedPersonId: s.linkedPersonId,
      addPerson: s.addPerson,
      updateOrder: s.updateOrder,
    }))
  );
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const editBase = useRef<CoffeeLot[] | null>(null);
  async function patchOrder(patch: Partial<Order>) {
    if (onOrderChange) {
      await onOrderChange(patch);
      return true;
    }
    if (saving) return false;
    setSaving(true);
    setSaved(false);
    setSaveError('');
    try {
      const base = editBase.current;
      if (base && (activeBagTarget || (editingLotId && editingLotId !== 'new')) &&
          JSON.stringify(base) !== JSON.stringify(order.lots)) {
        throw new Error('The plan changed. Close this editor and reopen the latest split.');
      }
      await updateOrder(order.id, patch, order.lots);
      setSaved(true);
      editBase.current = patch.lots ?? null;
      return true;
    } catch (error) {
      setSaveError('Not saved. ' + (error instanceof Error ? error.message : 'Check your connection and retry.'));
      return false;
    } finally {
      setSaving(false);
    }
  }
  const isMobile = useIsMobile();

  const [editingLotId, setEditingLotId] = useState<string | 'new' | null>(null);
  const [activeBagTarget, setActiveBagTarget] = useState<{ lotId: string; bagIndex: number } | null>(null);
  const [lotForm, setLotForm] = useState<LotFormState>(emptyLotForm);
  const [formError, setFormError] = useState('');

  // Modals state
  const [personEditorTarget, setPersonEditorTarget] = useState<{ inForm?: boolean; lotId?: string; bagId?: string } | null>(null);
  const [personEditorError, setPersonEditorError] = useState('');
  const [personEditorSaving, setPersonEditorSaving] = useState(false);

  const [deleteLotTarget, setDeleteLotTarget] = useState<CoffeeLot | null>(null);
  const [deleteBagTarget, setDeleteBagTarget] = useState<{ lot: CoffeeLot; bag: Bag; bagIndex: number } | null>(null);
  const [bagSizeConfirmTarget, setBagSizeConfirmTarget] = useState<{
    lot: CoffeeLot;
    newGrams: number;
    nextBags: Bag[];
  } | null>(null);

  const [expanded, setExpanded] = useState<string[]>([]);
  function toggleLot(id: string) {
    setExpanded(ids => ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id]);
    if (activeBagTarget?.lotId === id) setActiveBagTarget(null);
  }

  const disambiguatedNames = useMemo(() => disambiguatePersonNames(people), [people]);

  const coffeeErrors = useMemo(() => validateCoffeeStep(order), [order]);
  const isAllocationComplete = order.lots.length > 0 && coffeeErrors.length === 0;
  const isLocked = !onOrderChange && (isOrderLocked(order) || order.sharedPlan === false);
  const estimate = linkedPersonId && !isOrderLocked(order)
    ? personalCoffeeEstimate(order.lots, linkedPersonId)
    : null;

  useEffect(() => {
    if (!registerCommit) return;
    registerCommit(async () => {
      if (!editingLotId || isLocked) return;
      const gramsPerBag = parseInt(lotForm.gramsPerBag, 10);
      const bagCount = parseInt(lotForm.initialBagCount, 10);
      const foreignPricePerBag = parseMoneyInput(lotForm.foreignPricePerBag);
      if (
        lotForm.name.trim() &&
        Number.isInteger(gramsPerBag) &&
        gramsPerBag >= 1 &&
        Number.isFinite(foreignPricePerBag) &&
        foreignPricePerBag > 0 &&
        Number.isInteger(bagCount) &&
        bagCount >= 1
      ) {
        if (await saveLot() === false) throw new Error('Coffee not saved.');
      }
    });
    return () => registerCommit(null);
  }, [registerCommit, editingLotId, lotForm, order, isLocked]);

  const allocationStats = useMemo(() => {
    let totalBags = 0;
    let unassignedBags = 0;
    for (const lot of order.lots) {
      const bags = normalizeLotToBags(lot);
      totalBags += bags.length;
      for (const bag of bags) {
        if (bag.splitMode === 'unassigned' || bag.buyers.length === 0) {
          unassignedBags += 1;
        }
      }
    }
    return { totalBags, unassignedBags };
  }, [order.lots]);

  // The roaster is a bonus: if it can't be found or saved, the person just picks it on the first step.
  async function chooseRoasterFromLink(info: CoffeeInfo): Promise<boolean> {
    const canChoose = !order.roasterId && !order.roasterSnapshot?.name && !isLocked &&
      accessStatus === 'member' && (roasterFeatureStatus === 'ready' || roasterFeatureStatus === 'empty');
    if (!canChoose) return false;
    try {
      const match = await findRoasterForLink(info, roasters);
      if (!match) return false;
      const roaster = 'roaster' in match
        ? match.roaster
        : await createRoaster({ name: match.library.name, logoUrl: getLibraryLogoUrl(match.library) });
      const patch = { roasterId: roaster.id, roasterSnapshot: createRoasterSnapshot(roaster) };
      await (onOrderChange ? onOrderChange(patch) : updateOrder(order.id, patch));
      return true;
    } catch {
      return false;
    }
  }

  function openNew() {
    if (isLocked) return;
    setLotForm({
      name: '',
      foreignPricePerBag: '',
      gramsPerBag: '250',
      initialBagCount: '1',
      selectedBuyerIds: [],
      bags: createEmptyBags(1),
      ...emptyCoffeeDetails,
    });
    setFormError('');
    setActiveBagTarget(null);
    setEditingLotId('new');
  }

  function openEdit(lot: CoffeeLot) {
    if (isLocked) return;
    const bags = normalizeLotToBags(lot);
    const existingBuyers = getLotBuyers(bags);
    setLotForm({
      name: lot.name,
      foreignPricePerBag: String(lot.foreignPricePerBag),
      gramsPerBag: String(lot.gramsPerBag),
      initialBagCount: String(bags.length),
      selectedBuyerIds: existingBuyers,
      bags,
      ...detailsFromLot(lot),
    });
    setFormError('');
    setActiveBagTarget(null);
    editBase.current = order.lots;
    setEditingLotId(lot.id);
  }

  async function saveLot(openFirstBag = false) {
    if (isLocked) return;
    const gramsPerBag = parseInt(lotForm.gramsPerBag, 10);
    const bagCount = parseInt(lotForm.initialBagCount, 10);
    const foreignPricePerBag = parseMoneyInput(lotForm.foreignPricePerBag);

    if (!lotForm.name.trim()) return setFormError('Coffee name is required.');
    if (!Number.isInteger(gramsPerBag) || gramsPerBag < 1) {
      return setFormError('Grams per bag must be an integer ≥ 1.');
    }
    if (!Number.isFinite(foreignPricePerBag) || foreignPricePerBag <= 0) {
      return setFormError('Price per bag must be greater than zero.');
    }
    if (!Number.isInteger(bagCount) || bagCount < 1) {
      return setFormError('Bag count must be at least 1.');
    }

    let finalBags = lotForm.bags;
    if (finalBags.length !== bagCount) {
      const resizedBags =
        finalBags.length < bagCount
          ? [...finalBags, ...createEmptyBags(bagCount - finalBags.length)]
          : finalBags.slice(0, bagCount);
      finalBags = syncLotWithSelectedBuyers(resizedBags, lotForm.selectedBuyerIds, gramsPerBag);
    }

    if (editingLotId === 'new') {
      const serialized = serializeLotFromBags(finalBags);
      const newLotId = genId();
      if (!await patchOrder({
        lots: [
          ...order.lots,
          {
            id: newLotId,
            name: lotForm.name.trim(),
            foreignPricePerBag,
            gramsPerBag,
            ...detailsToLot(lotForm),
            ...serialized,
          },
        ],
      })) return false;
      setEditingLotId(null);
      setFormError('');
      const first = finalBags.findIndex(bag => bagProblem(bag, gramsPerBag));
      if (first >= 0 || openFirstBag) {
        setExpanded(ids => [...ids, newLotId]);
        window.requestAnimationFrame?.(() => document.getElementById(`coffee-${newLotId}`)?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' }));
      }
      if (openFirstBag) {
        setActiveBagTarget({ lotId: newLotId, bagIndex: Math.max(0, first) });
      }
      return;
    }

    const existingLot = order.lots.find((lot) => lot.id === editingLotId);
    if (!existingLot) {
      setFormError('Could not find the coffee you are editing.');
      return;
    }

    let nextBags = finalBags;

    if (existingLot.gramsPerBag !== gramsPerBag) {
      const hasCustom = nextBags.some((b) => b.splitMode === 'custom');
      if (hasCustom) {
        setBagSizeConfirmTarget({
          lot: existingLot,
          newGrams: gramsPerBag,
          nextBags: nextBags.map((bag) => {
            if (bag.splitMode === 'custom') {
              return { ...bag, splitMode: 'unassigned' as BagSplitMode, buyers: [] };
            }
            return recalculateBagGrams(bag, gramsPerBag);
          }),
        });
        return;
      }

      nextBags = nextBags.map((bag) => recalculateBagGrams(bag, gramsPerBag));
    }

    const serialized = serializeLotFromBags(nextBags);
    if (!await patchOrder({
      lots: order.lots.map((lot) =>
        lot.id === editingLotId
          ? {
              ...lot,
              name: lotForm.name.trim(),
              foreignPricePerBag,
              gramsPerBag,
              ...detailsToLot(lotForm),
              ...serialized,
            }
          : lot
      ),
    })) return false;
    setEditingLotId(null);
    setFormError('');
  }

  async function commitBagSizeChange() {
    if (!bagSizeConfirmTarget || isLocked) return;
    const { lot, newGrams, nextBags } = bagSizeConfirmTarget;
    const serialized = serializeLotFromBags(nextBags);
    if (!await patchOrder({
      lots: order.lots.map((l) =>
        l.id === lot.id
          ? {
              ...l,
              name: lotForm.name.trim() || l.name,
              foreignPricePerBag: parseMoneyInput(lotForm.foreignPricePerBag) || l.foreignPricePerBag,
              gramsPerBag: newGrams,
              ...detailsToLot(lotForm),
              ...serialized,
            }
          : l
      ),
    })) return false;
    setBagSizeConfirmTarget(null);
    setEditingLotId(null);
  }

  async function deleteLot(lotId: string) {
    if (isLocked) return;
    const remainingLots = order.lots.filter((lot) => lot.id !== lotId);
    if (!await patchOrder({ lots: remainingLots })) return;
    if (editingLotId === lotId) setEditingLotId(null);
    if (activeBagTarget?.lotId === lotId) setActiveBagTarget(null);
    setDeleteLotTarget(null);
  }

  async function updateLotBags(lotId: string, nextBags: Bag[]) {
    if (isLocked) return;
    const serialized = serializeLotFromBags(nextBags);
    if (!await patchOrder({
      lots: order.lots.map((lot) => (lot.id === lotId ? { ...lot, ...serialized } : lot)),
    })) return false;
  }

  async function handleSaveBagAssignment(
    lotId: string,
    bagIndex: number,
    buyers: { personId: string; grams: number }[],
    mode: BagSplitMode
  ) {
    const lot = order.lots.find((l) => l.id === lotId);
    if (!lot) return;
    const bags = normalizeLotToBags(lot);
    const targetBag = bags[bagIndex];
    if (!targetBag) return;

    const nextBags = bags.map((b, idx) => {
      if (idx !== bagIndex) return b;
      return {
        ...b,
        splitMode: mode,
        buyers: buyers.map((buyer) => ({
          id: genId(),
          personId: buyer.personId,
          grams: buyer.grams,
        })),
      };
    });

    if (await updateLotBags(lotId, nextBags) === false) return;
    if (nextBags.every(bag => !bagProblem(bag, lot.gramsPerBag))) {
      setExpanded(ids => ids.filter(id => id !== lotId));
    }
    setActiveBagTarget(null);
  }

  function handleCopyBag1(lot: CoffeeLot, targetBagIndex: number) {
    if (isLocked) return;
    const bags = normalizeLotToBags(lot);
    const bag1 = bags[0];
    if (!bag1 || bag1.buyers.length === 0) return;

    const nextBags = bags.map((b, idx) => {
      if (idx !== targetBagIndex) return b;
      return {
        ...b,
        splitMode: bag1.splitMode,
        buyers: bag1.buyers.map((buyer) => ({
          ...buyer,
          id: genId(),
        })),
      };
    });

    updateLotBags(lot.id, nextBags);
  }

  function handlePromptRemoveBag(lot: CoffeeLot, bag: Bag, bagIndex: number) {
    if (isLocked) return;
    if (bag.buyers.length > 0 && bag.splitMode !== 'unassigned') {
      setDeleteBagTarget({ lot, bag, bagIndex });
    } else {
      const bags = normalizeLotToBags(lot);
      updateLotBags(lot.id, removeBagFromBags(bags, bag.id));
    }
  }

  function handleConfirmRemoveBag() {
    if (!deleteBagTarget || isLocked) return;
    const { lot, bag } = deleteBagTarget;
    const bags = normalizeLotToBags(lot);
    updateLotBags(lot.id, removeBagFromBags(bags, bag.id));
    setDeleteBagTarget(null);
    if (activeBagTarget?.lotId === lot.id && activeBagTarget?.bagIndex === deleteBagTarget.bagIndex) {
      setActiveBagTarget(null);
    }
  }

  async function handleCreatePerson(values: PersonFormValues) {
    if (!values.name.trim()) {
      setPersonEditorError('Name is required.');
      return;
    }

    setPersonEditorSaving(true);
    setPersonEditorError('');
    try {
      const person = await addPerson({
        name: values.name.trim(),
        phone: values.phone || undefined,
        email: values.email || undefined,
        note: values.note || undefined,
      });

      if (personEditorTarget?.inForm) {
        const nextSelected = [...lotForm.selectedBuyerIds, person.id];
        const grams = parseInt(lotForm.gramsPerBag, 10) || 250;
        const nextBags = syncLotWithSelectedBuyers(lotForm.bags, nextSelected, grams);
        setLotForm({
          ...lotForm,
          selectedBuyerIds: nextSelected,
          bags: nextBags,
        });
      } else if (personEditorTarget?.lotId) {
        const lot = order.lots.find((l) => l.id === personEditorTarget.lotId);
        if (lot) {
          const bags = normalizeLotToBags(lot);
          if (personEditorTarget.bagId) {
            const nextBags = bags.map((b) =>
              b.id === personEditorTarget.bagId ? assignFullBag(b, person.id, lot.gramsPerBag) : b
            );
            updateLotBags(lot.id, nextBags);
          } else {
            const nextSelected = [...getLotBuyers(bags), person.id];
            const nextBags = syncLotWithSelectedBuyers(bags, nextSelected, lot.gramsPerBag);
            updateLotBags(lot.id, nextBags);
          }
        }
      }

      setPersonEditorTarget(null);
    } catch (error) {
      setPersonEditorError(error instanceof Error ? error.message : 'Failed to add person.');
    } finally {
      setPersonEditorSaving(false);
    }
  }

  useEffect(() => {
    if (activeBagTarget && !isMobile) {
      document.getElementById(`coffee-${activeBagTarget.lotId}`)
        ?.querySelector('.fb-bag-assign-panel')?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
    }
  }, [activeBagTarget, isMobile]);

  // Active bag target for mobile sheet
  const activeSheetLot = activeBagTarget ? order.lots.find((l) => l.id === activeBagTarget.lotId) : null;
  const activeSheetBags = activeSheetLot ? normalizeLotToBags(activeSheetLot) : [];
  const activeSheetBag = activeBagTarget && activeSheetBags[activeBagTarget.bagIndex] ? activeSheetBags[activeBagTarget.bagIndex] : null;

  return (
    <>
      <section className="order-entry coffee-basket" aria-busy={saving}>
        {saveError && <div className="alert alert-error" role="alert">{saveError}</div>}
        <div className="entry-heading coffee-heading">
          <div>
            <h2 className="entry-title">Coffees{order.lots.length > 0 && ` (${order.lots.length})`}</h2>
            {!onOrderChange && (saving || saved) && <span role="status">{saving ? 'Saving…' : 'Changes saved'}</span>}
          </div>
          {!editingLotId && !isLocked && (
            <button className={order.lots.length ? 'btn btn-ghost btn-sm' : 'btn btn-primary'} onClick={openNew}>
              <Icon name="plus" size={16} /> Add coffee
            </button>
          )}
        </div>

        {order.lots.length === 0 && !editingLotId && (
          <p className="coffee-empty">No coffees added yet{!isLocked && '. Add a coffee to start splitting bags.'}</p>
        )}

        {/* New Coffee Form */}
        {editingLotId === 'new' && (
          <section className="lot-form-panel">
            <h3 className="field-label">New Coffee</h3>
            <LotEditorForm
              form={lotForm}
              error={formError}
              isNew={true}
              currencyCode={order.listCurrency}
              onChange={setLotForm}
              onFoundCoffee={chooseRoasterFromLink}
              onSaveAndAssign={() => void saveLot(true)}
              onSaveLater={() => void saveLot(false)}
              onCancel={() => setEditingLotId(null)}
            />
          </section>
        )}

        {/* Coffee Lots Ruled Ledger */}
        <div className="fb-coffee-list">
          {order.lots.map((lot) => {
            const isEditing = editingLotId === lot.id;
            const { bags, problems, first, complete, label } = coffeeSummary(lot);
            const open = expanded.includes(lot.id);
            const multiple = bags.length > 1;
            const names = getLotBuyers(bags).map(id => disambiguatedNames[id] || 'Unknown person');

            if (isEditing) {
              return (
                <section key={lot.id} className="lot-form-panel">
                  <h3 className="field-label">Edit Coffee</h3>
                  <LotEditorForm
                    form={lotForm}
                    error={formError}
                    isNew={false}
                    currencyCode={order.listCurrency}
                    onChange={setLotForm}
                    onFoundCoffee={chooseRoasterFromLink}
                    onSaveLater={() => void saveLot(false)}
                    onCancel={() => setEditingLotId(null)}
                  />
                </section>
              );
            }

            return (
              <div key={lot.id} className="fb-coffee-group" id={`coffee-${lot.id}`}>
                <div className="coffee-line">
                  <button type="button" className="coffee-info"
                    aria-label={isLocked ? undefined : `Edit ${lot.name || 'unnamed coffee'}`}
                    aria-expanded={isLocked ? open : undefined}
                    onClick={() => isLocked ? toggleLot(lot.id) : openEdit(lot)}>
                    <span className="coffee-description">
                      <strong>{lot.name || 'Unnamed coffee'}</strong>
                      {!open && names.length > 0 && <span className="coffee-people">{names.join(', ')}</span>}
                    </span>
                    <span className="coffee-meta">
                      <span>{bags.length} × {lot.gramsPerBag % 1000 === 0 ? formatGrams(lot.gramsPerBag) : `${lot.gramsPerBag} g`}</span>
                      <span className="coffee-separator"> · </span>
                      <span className="coffee-price">{formatListPrice(lot.foreignPricePerBag, order.listCurrency)}{multiple && ' / bag'}</span>
                    </span>
                  </button>
                  <button type="button" className="coffee-toggle" aria-expanded={open}
                    aria-label={`${open ? 'Hide' : 'Show'} split for ${lot.name}`}
                    onClick={() => toggleLot(lot.id)}>
                    {(complete || isLocked || (open && label !== 'Assign people')) && (
                      <span className={complete ? 'coffee-status' : 'coffee-warning'}>
                        {complete && <Icon name="check" size={16} />}
                        {complete && !open && names.length === 1 ? (
                          <>
                            <span className="coffee-count">{label}</span>
                            <span className="coffee-buyers">{names.join(', ')}</span>
                          </>
                        ) : label}
                      </span>
                    )}
                    <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} />
                  </button>
                  {!complete && !isLocked && !open && (
                    <button type="button" className="coffee-fix" aria-label={`${label} — ${lot.name}`} onClick={() => {
                      if (first < 0) return openEdit(lot);
                      toggleLot(lot.id);
                      editBase.current = order.lots;
                      setActiveBagTarget({ lotId: lot.id, bagIndex: first });
                    }}>{label} <Icon name="arrow-right" size={15} /></button>
                  )}
                  {!isLocked && (
                    <details className="coffee-options"
                      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; }}
                      onKeyDown={e => {
                        if (e.key === 'Escape') {
                          e.currentTarget.open = false;
                          e.currentTarget.querySelector('summary')?.focus();
                        }
                      }}>
                      <summary aria-label={`Options for ${lot.name}`}>⋯</summary>
                      <div onMouseDown={e => e.preventDefault()} onClick={e => { e.currentTarget.closest('details')?.removeAttribute('open'); }}>
                        <button type="button" onClick={() => openEdit(lot)}>Edit coffee</button>
                        {!order.participantView && <button type="button" className="btn-danger-text" onClick={() => setDeleteLotTarget(lot)}>Delete coffee</button>}
                      </div>
                    </details>
                  )}
                </div>

                {open && <div className="coffee-details">
                  {bags.map((bag, bagIdx) => {
                    const isPanelActive = activeBagTarget?.lotId === lot.id && activeBagTarget.bagIndex === bagIdx;
                    return (
                      <div key={bag.id} className="coffee-bag">
                        {multiple && <strong>Bag {bagIdx + 1}</strong>}
                        {!isPanelActive && (
                          <>
                            {bag.buyers.map(buyer => (
                              <div className="coffee-share" key={buyer.id}>
                                <span>{disambiguatedNames[buyer.personId] || 'Unknown person'}</span>
                                <span>{buyer.grams} g</span>
                              </div>
                            ))}
                            {!isLocked && activeBagTarget?.lotId !== lot.id && (
                              <div className="coffee-tools">
                                <button type="button" className="btn btn-ghost btn-sm"
                                  onClick={() => { editBase.current = order.lots; setActiveBagTarget({ lotId: lot.id, bagIndex: bagIdx }); }}>
                                  {multiple && problems[bagIdx] ? problems[bagIdx] : bag.buyers.length ? 'Edit split' : 'Assign people'}
                                </button>
                                {bagIdx > 0 && bags[0].buyers.length > 0 && (
                                  <button type="button" className="btn btn-ghost btn-sm"
                                    onClick={() => handleCopyBag1(lot, bagIdx)}>Same as Bag 1</button>
                                )}
                                {multiple && (
                                  <button type="button" className="btn btn-ghost fb-bag-remove-btn"
                                    onClick={() => handlePromptRemoveBag(lot, bag, bagIdx)}
                                    aria-label={`Remove Bag ${bagIdx + 1}`}>
                                    <Icon name="close" size={16} />
                                  </button>
                                )}
                              </div>
                            )}
                          </>
                        )}
                        {/* Desktop Inline Assignment Panel */}
                        {!isMobile && isPanelActive && !isLocked && (
                          <BagAssignPanel
                            bag={bag}
                            bagIndex={bagIdx}
                            bagSize={lot.gramsPerBag}
                            people={people}
                            onSave={(buyers, mode) =>
                              handleSaveBagAssignment(lot.id, bagIdx, buyers, mode)
                            }
                            onCancel={() => setActiveBagTarget(null)}
                            onAddNewPerson={() => {
                              setPersonEditorError('');
                              setPersonEditorTarget({ lotId: lot.id, bagId: bag.id });
                            }}
                          />
                        )}
                      </div>
                    );
                  })}
                  {!isLocked && activeBagTarget?.lotId !== lot.id && (
                    <button type="button" className="btn btn-ghost btn-sm coffee-add-bag"
                      onClick={() => updateLotBags(lot.id, addBagToBags(bags))}>
                      <Icon name="plus" size={14} /> Add bag
                    </button>
                  )}
                </div>}
              </div>
            );
          })}
        </div>

        {/* Mobile Assignment Sheet */}
        {isMobile && activeBagTarget && activeSheetLot && activeSheetBag && (
          <Sheet
            isOpen={true}
            onClose={() => setActiveBagTarget(null)}
            title={activeSheetBags.length === 1 ? 'Assign people' : `Bag ${activeBagTarget.bagIndex + 1}, ${formatGrams(activeSheetLot.gramsPerBag)}`}
            description={activeSheetLot.name}
            className="coffee-split-sheet"
          >
            {saveError && <div className="alert alert-error" role="alert">{saveError}</div>}
            {saving && <div role="status">Saving…</div>}
            <BagAssignPanel
              bag={activeSheetBag}
              bagIndex={activeBagTarget.bagIndex}
              bagSize={activeSheetLot.gramsPerBag}
              people={people}
              isSheet={true}
              onSave={(buyers, mode) =>
                handleSaveBagAssignment(activeBagTarget.lotId, activeBagTarget.bagIndex, buyers, mode)
              }
              onCancel={() => setActiveBagTarget(null)}
              onAddNewPerson={() => {
                setPersonEditorError('');
                setPersonEditorTarget({ lotId: activeBagTarget.lotId, bagId: activeSheetBag.id });
              }}
            />
          </Sheet>
        )}

        {estimate && order.lots.length > 0 && (
          <div className="coffee-estimate" role="status">
            {estimate.total > 0 ? (
              <>
                <span>Your coffee estimate: <strong>{formatListPrice(estimate.total, order.listCurrency)}</strong></span>
                <div className="coffee-estimate-note">
                  {!order.listCurrency?.trim() && 'Currency not set. '}
                  {estimate.incomplete ? 'Excludes unfinished bags and fees.' : 'Your share at list prices, before fees.'}
                </div>
              </>
            ) : 'Your coffee estimate is waiting for complete prices and splits.'}
          </div>
        )}

        {/* Bottom Next-Step Action */}
        {order.lots.length > 0 && onContinue && (
          <div className="lot-section-footer">
            <div className="lot-section-footer-summary">
              <span>
                {allocationStats.totalBags} {allocationStats.totalBags === 1 ? 'total bag' : 'total bags'}
              </span>
              {!isAllocationComplete && (
                <span className="lot-section-footer-hint">
                  {' · '}{allocationStats.unassignedBags > 0
                    ? `${allocationStats.unassignedBags} ${allocationStats.unassignedBags === 1 ? 'bag needs' : 'bags need'} a buyer`
                    : 'Complete bag assignments to continue'}
                </span>
              )}
            </div>
            {!editingLotId && <RoasterExport order={order} />}
            <button
              type="button"
              className="btn btn-primary lot-section-next-btn"
              onClick={onContinue}
              disabled={!isAllocationComplete || saving || Boolean(activeBagTarget)}
            >
              <span>Next: Goods & fees</span>
              <Icon name="arrow-right" size={14} />
            </button>
          </div>
        )}
      </section>

      {/* Add Person Modal */}
      {personEditorTarget && (
        <Modal label="Add person" onClose={() => { if (!personEditorSaving) setPersonEditorTarget(null); }}>
            <PersonEditor autoFocus={false}
              title="Add person"
              description="Add a member to the workspace directory to assign bags or shares."
              error={personEditorError}
              saving={personEditorSaving}
              submitLabel="Add person"
              onSave={handleCreatePerson}
              onCancel={() => setPersonEditorTarget(null)}
            />
        </Modal>
      )}

      {/* Delete Lot Confirm Modal */}
      {deleteLotTarget && (
        <ConfirmModal
          isOpen={true}
          title={`Delete "${deleteLotTarget.name}"?`}
          description="Are you sure you want to remove this coffee and its bags? This action cannot be undone."
          confirmText="Delete coffee"
          cancelText="Cancel"
          variant="danger"
          onConfirm={() => deleteLot(deleteLotTarget.id)}
          onCancel={() => setDeleteLotTarget(null)}
        />
      )}

      {/* Delete Bag Confirm Modal */}
      {deleteBagTarget && (
        <ConfirmModal
          isOpen={true}
          title={`Remove Bag ${deleteBagTarget.bagIndex + 1}?`}
          description={`Remove Bag ${deleteBagTarget.bagIndex + 1} of "${deleteBagTarget.lot.name}"? Anyone assigned to it will lose their share.`}
          confirmText="Remove bag"
          cancelText="Cancel"
          variant="danger"
          onConfirm={handleConfirmRemoveBag}
          onCancel={() => setDeleteBagTarget(null)}
        />
      )}

      {/* Bag Size Change Confirm Modal */}
      {bagSizeConfirmTarget && (() => {
        const clearedBags = normalizeLotToBags(bagSizeConfirmTarget.lot)
          .map((b, i) => ({ b, num: i + 1 }))
          .filter((x) => x.b.splitMode === 'custom');
        const bagNames = clearedBags.map((x) => `Bag ${x.num}`).join(', ');
        return (
          <ConfirmModal
            isOpen={true}
            title="Reset custom splits?"
            description={`Changing the bag size to ${bagSizeConfirmTarget.newGrams}g will clear ${bagNames || 'custom bags'}. You will need to choose who gets them again.`}
            confirmText="Update bag size"
            cancelText="Keep existing size"
            variant="warning"
            onConfirm={() => void commitBagSizeChange()}
            onCancel={() => setBagSizeConfirmTarget(null)}
          />
        );
      })()}
    </>
  );
}
