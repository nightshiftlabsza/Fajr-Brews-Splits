import { LoadingButton } from '../ui/LoadingButton';
import { StatusBanner } from '../ui/StatusBanner';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../../store/appStore';
import type { Order } from '../../types';
import { formatDateShort, formatZAR, todayISO } from '../../lib/formatters';
import { calculate } from '../../lib/calculations';
import { syncOrderStatusFlags } from '../../lib/orderLifecycle';
import { initialOrderFilter, OrderDirectory, useOrderRows } from '../order/OrderDirectory';
import { SettlementPacks } from '../order/SettlementPacks';
import { OrderSetup } from '../order/OrderSetup';
import { RoasterExport } from '../order/RoasterExport';
import { CoffeeLotsSection } from '../order/CoffeeLotsSection';
import { GoodsAndFees } from '../order/GoodsAndFees';
import { CoffeeCostSummary } from '../order/CoffeeCostSummary';
import { CoffeeStickers } from '../order/CoffeeStickers';
import { orderIncludesPerson } from '../../lib/myStats';
import { resolveOrderRoaster } from '../../lib/roasters';
import { MAX_IMPORT_FILE_BYTES } from '../../lib/importValidation';
import { RoasterAvatar } from '../roaster/RoasterAvatar';
import { ConfirmModal } from '../ui/ConfirmModal';
import { Icon } from '../ui/Icon';
import {
  ORDER_WIZARD_STEPS,
  type OrderWizardStep,
  createDuplicatedOrderPayload,
  getMaxUnlockedStepIndex,
  getSuggestedWizardStep,
  isStepComplete,
  validateCoffeeStep,
  validateGoodsStep,
  validateSetupStep,
} from '../../lib/orderWizard';

interface Props {
  participantOnly?: boolean;
}

const STEP_INDEX: Record<OrderWizardStep, number> = {
  setup: 0,
  coffees: 1,
  goods: 2,
  summary: 3,
};

export function HistoryPage({ participantOnly = false }: Props) {
  const {
    orders,
    people,
    roasters,
    linkedPersonId,
    linkResolution,
    deleteOrder,
    createOrder,
    loadArchives, exportJSON,
    importJSON,
    setLastExportDate,
  } = useAppStore(
    useShallow((s) => ({
      orders: s.orders,
      people: s.people,
      roasters: s.roasters,
      linkedPersonId: s.linkedPersonId,
      linkResolution: s.linkResolution,
      deleteOrder: s.deleteOrder,
      createOrder: s.createOrder,
      loadArchives: s.loadArchives, exportJSON: s.exportJSON,
      importJSON: s.importJSON,
      setLastExportDate: s.setLastExportDate,
    }))
  );

  const theme = useAppStore((s) => s.settings.theme);

  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [downloadingOrderInvoice, setDownloadingOrderInvoice] = useState(false);
  const [orderInvoiceError, setOrderInvoiceError] = useState<string | null>(null);
  const [deleteTargetOrder, setDeleteTargetOrder] = useState<Order | null>(null);
  const [importStatus, setImportStatus] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);
  const [filter, setFilter] = useState(initialOrderFilter);
  const [activeFilter, setActiveFilter] = useState(initialOrderFilter);

  const personNames = useMemo(
    () => Object.fromEntries(people.map((person) => [person.id, person.name])),
    [people],
  );
  const participantArchiveState = participantOnly
    ? linkedPersonId
      ? 'ready'
      : linkResolution.status === 'needs-confirmation'
        ? 'needs-confirmation'
        : linkResolution.status === 'ambiguous'
          ? 'ambiguous'
          : 'unlinked'
    : 'ready';
  const { activeOrders, pastOrders } = useMemo(() => {
    const activeOrders: Order[] = [];
    const pastOrders: Order[] = [];
    for (const order of orders.map(syncOrderStatusFlags)) {
      if (order.status === 'archived' || order.status === 'completed') {
        if (!participantOnly || (linkedPersonId && orderIncludesPerson(order, linkedPersonId))) pastOrders.push(order);
      } else if (participantOnly) {
        activeOrders.push(order);
      }
    }
    const newest = (a: Order, b: Order) => b.orderDate.localeCompare(a.orderDate);
    return { activeOrders: activeOrders.sort(newest), pastOrders: pastOrders.sort(newest) };
  }, [orders, participantOnly, linkedPersonId]);
  const activeRows = useOrderRows({ orders: activeOrders, roasters, names: personNames, personal: true });
  const pastRows = useOrderRows({ orders: pastOrders, roasters, names: personNames, personal: participantOnly, past: true });
  const selectedOrder = selectedOrderId ? pastOrders.find((order) => order.id === selectedOrderId) ?? null : null;
  const editingOrder = editingOrderId ? pastOrders.find((order) => order.id === editingOrderId) ?? null : null;
  const selectedOrderSummary = selectedOrder ? pastRows.find(row => row.order === selectedOrder)?.summary : null;
  const selectedOrderResult = useMemo(() => selectedOrder ? calculate(selectedOrder, personNames) : null, [selectedOrder, personNames]);
  const selectedOrderRoaster = selectedOrder ? resolveOrderRoaster(selectedOrder, roasters) : null;

  useEffect(() => {
    if (selectedOrderId && !pastOrders.some((order) => order.id === selectedOrderId)) {
      setSelectedOrderId(null);
    }

    if (editingOrderId && !pastOrders.some((order) => order.id === editingOrderId)) {
      setEditingOrderId(null);
    }
  }, [editingOrderId, pastOrders, selectedOrderId]);

  function openPastOrder(order: Order) {
    setSelectedOrderId(order.id);
    setEditingOrderId(null);
    setOrderInvoiceError(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openPastOrderEditor(order: Order) {
    setSelectedOrderId(order.id);
    setEditingOrderId(order.id);
    setOrderInvoiceError(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleDuplicate(order: Order) {
    await createOrder({
      ...createDuplicatedOrderPayload(order, todayISO()),
      listCurrency: order.listCurrency ?? null,
    });
  }

  async function confirmDeleteOrder() {
    if (!deleteTargetOrder) return;
    await deleteOrder(deleteTargetOrder.id);
    if (selectedOrderId === deleteTargetOrder.id) setSelectedOrderId(null);
    if (editingOrderId === deleteTargetOrder.id) setEditingOrderId(null);
    setDeleteTargetOrder(null);
  }


  async function handleExport() {
    try {
      if (loadArchives) await loadArchives();
    } catch (error) {
      setImportStatus({ text: String(error), tone: 'error' });
      return;
    }
    const json = exportJSON();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `fajr-brews-backup-${todayISO()}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    setLastExportDate(new Date().toISOString());
  }

  async function handleDownloadOrderInvoice() {
    if (!selectedOrder || !selectedOrderResult?.isValid) {
      return;
    }

    setDownloadingOrderInvoice(true);
    setOrderInvoiceError(null);

    try {
      const { generateOrderInvoicePDF } = await import('../../lib/pdf');
      await generateOrderInvoicePDF(selectedOrder, people, selectedOrderResult, theme);
    } catch (error) {
      setOrderInvoiceError(error instanceof Error ? error.message : 'Failed to generate the full order invoice.');
    } finally {
      setDownloadingOrderInvoice(false);
    }
  }

  async function handleImport() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async (event) => {
      const file = (event.target as HTMLInputElement).files?.[0];
      if (!file) return;
      if (file.size > MAX_IMPORT_FILE_BYTES) {
        setImportStatus({ text: 'File is too large. Choose a backup file under 5 MB.', tone: 'error' });
        setTimeout(() => setImportStatus(null), 5000);
        return;
      }
      try {
        const text = await file.text();
        const result = await importJSON(text);
        setImportStatus({
          text: result?.summary ?? 'Import completed successfully.',
          tone: result && result.skippedCount > 0 && result.importedCount === 0 ? 'error' : 'success',
        });
        setTimeout(() => setImportStatus(null), 5000);
      } catch (err) {
        setImportStatus({
          text: err instanceof Error ? err.message : 'Failed to import — the JSON file format was invalid.',
          tone: 'error',
        });
        setTimeout(() => setImportStatus(null), 5000);
      }
    };
    input.click();
  }

  return (
    <div className={editingOrder ? 'page-container past-editor' : 'page-container directory-page'}>
      <div className="directory-header">
        <h1>{participantOnly ? 'My Orders' : 'Past Orders'}</h1>
        {!participantOnly && !selectedOrder && (
          <details className="directory-backup">
            <summary>Backups <Icon name="chevron-down" size={15} /></summary>
            <div className="history-header-actions">
              <button className="btn btn-ghost btn-sm" onClick={handleExport}>Export JSON</button>
              <button className="btn btn-ghost btn-sm" onClick={() => void handleImport()}>Import JSON</button>
            </div>
          </details>
        )}
      </div>

      {importStatus && (
        <StatusBanner urgent={importStatus.tone === 'error'} className={`alert ${importStatus.tone === 'success' ? 'alert-success' : 'alert-error'}`} style={{ marginBottom: 'var(--space-4)' }}>
          {importStatus.text}
        </StatusBanner>
      )}

      {editingOrder && !participantOnly && (
        <div style={{ marginBottom: 'var(--space-6)' }}>
          <PastOrderEditor
            order={editingOrder}
            onClose={() => {
              setEditingOrderId(null);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        </div>
      )}

      {!editingOrder && selectedOrder && selectedOrderSummary && (
        <div style={{ marginBottom: 'var(--space-6)', display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          <section className="directory-detail">
            <h2>{selectedOrder.name}</h2>
            <p>{[formatDateShort(selectedOrder.orderDate), selectedOrderRoaster?.name,
              selectedOrderSummary.participantCount + (selectedOrderSummary.participantCount === 1 ? ' person' : ' people'),
              selectedOrderSummary.lotCount + (selectedOrderSummary.lotCount === 1 ? ' coffee' : ' coffees'),
              formatZAR(selectedOrderSummary.totalZar)].filter(Boolean).join(' · ')}</p>
            <div className="wizard-chip-row">
                <button className="btn btn-secondary btn-sm" onClick={() => setSelectedOrderId(null)}>
                  Close
                </button>
                <LoadingButton loading={downloadingOrderInvoice}
                  className="btn btn-secondary btn-sm"
                  onClick={() => void handleDownloadOrderInvoice()}
                  disabled={!selectedOrderResult?.isValid || downloadingOrderInvoice}
                >
                  {'Download full order invoice'}
                </LoadingButton>
                {!participantOnly && selectedOrder.sharedPlan === undefined && (
                  <details>
                    <summary>Order actions</summary>
                    <div className="wizard-chip-row">
                      <button className="btn btn-secondary btn-sm" onClick={() => openPastOrderEditor(selectedOrder)}>Edit order</button>
                      <RoasterExport order={selectedOrder} />
                      <button className="btn btn-ghost btn-sm" onClick={() => void handleDuplicate(selectedOrder)}>Duplicate as new order</button>
                      <button className="btn btn-ghost btn-sm" style={{ color: 'var(--color-unpaid)' }}
                        onClick={() => setDeleteTargetOrder(selectedOrder)}>Delete</button>
                    </div>
                  </details>
                )}
              </div>

            {!selectedOrderSummary.isValid && (
              <StatusBanner urgent className="alert alert-warning" style={{ marginTop: 'var(--space-4)' }}>
                Older order — showing summary totals only.
              </StatusBanner>
            )}

            {orderInvoiceError && (
              <StatusBanner urgent className="alert alert-error" style={{ marginTop: 'var(--space-4)' }}>
                {orderInvoiceError}
              </StatusBanner>
            )}
          </section>

          <CoffeeStickers order={selectedOrder} />

          {selectedOrderResult?.isValid && (
            <SettlementPacks
              order={selectedOrder}
              people={people}
              result={selectedOrderResult}
              title="Saved order details"
              visiblePersonIds={participantOnly || selectedOrder.sharedPlan !== undefined ? (linkedPersonId ? [linkedPersonId] : []) : undefined}
            />
          )}
        </div>
      )}

      {!selectedOrder && participantOnly && activeOrders.length > 0 && (
        <section className="directory-shared">
          <h2>Active Orders</h2>
          <OrderDirectory rows={activeRows}
            personal filter={activeFilter} onFilter={setActiveFilter} />
          <h2>Past Orders</h2>
        </section>
      )}

      {participantOnly && participantArchiveState === 'unlinked' && (
        <div className="empty-state">
          <div className="empty-state-icon"><Icon name="cup" size={32} /></div>
          <h2>Confirm your profile to see orders you joined</h2>
          <p>
            We could not match this account to a participant record yet. Once your profile is linked, finalized orders you were part of will appear here.
          </p>
        </div>
      )}

      {participantOnly && participantArchiveState === 'needs-confirmation' && (
        <div className="empty-state">
          <div className="empty-state-icon"><Icon name="user" size={32} /></div>
          <h2>We found a possible match for your account</h2>
          <p>
            Confirm your participant profile to see the finalized orders you joined. The app waits for confirmation before showing personal archive data.
          </p>
        </div>
      )}

      {participantOnly && participantArchiveState === 'ambiguous' && (
        <div className="empty-state">
          <div className="empty-state-icon"><Icon name="info" size={32} /></div>
          <h2>We found more than one possible profile</h2>
          <p>
            Choose your participant record first so the archive only shows the orders that belong to you.
          </p>
        </div>
      )}

      {!selectedOrder && (pastOrders.length > 0 ? (
        <OrderDirectory rows={pastRows} past
          personal={participantOnly} filter={filter} onFilter={setFilter}
          onOpen={openPastOrder}
          actions={order => !participantOnly && order.sharedPlan === undefined && (
            <>
              <button className="btn btn-secondary btn-sm" onClick={() => openPastOrderEditor(order)}>Edit order</button>
              <button className="btn btn-ghost btn-sm" onClick={() => void handleDuplicate(order)}>Duplicate as new order</button>
              <button className="btn btn-ghost btn-sm" style={{ color: 'var(--color-unpaid)' }}
                onClick={() => setDeleteTargetOrder(order)}>Delete</button>
            </>
          )} />
      ) : participantArchiveState === 'ready' && <p className="directory-empty">No past orders yet.</p>)}

      {deleteTargetOrder && (
        <ConfirmModal
          isOpen={true}
          title={`Delete "${deleteTargetOrder.name}"?`}
          description="Are you sure you want to permanently delete this past order? This action cannot be undone."
          confirmText="Delete Order"
          cancelText="Cancel"
          variant="danger"
          onConfirm={confirmDeleteOrder}
          onCancel={() => setDeleteTargetOrder(null)}
        />
      )}
    </div>
  );
}

function PastOrderEditor({ order, onClose }: { order: Order; onClose: () => void }) {
  const { sessionUi, setOrderWizardStep, roasters, people, updateOrder, flushOrderWrites } = useAppStore(
    useShallow((s) => ({
      sessionUi: s.sessionUi,
      setOrderWizardStep: s.setOrderWizardStep,
      roasters: s.roasters,
      people: s.people,
      updateOrder: s.updateOrder,
      flushOrderWrites: s.flushOrderWrites,
    }))
  );
  const commitStepRef = useRef<(() => Promise<void>) | null>(null);
  const [draftOrder, setDraftOrder] = useState<Order>(() => cloneOrder(order));
  const draftOrderRef = useRef<Order>(draftOrder);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const sourceOrderId = order.id;
  const currentStep = sessionUi.orderWizardSteps[sourceOrderId] ?? getSuggestedWizardStep(draftOrder);
  const savedStep = sessionUi.orderWizardSteps[order.id];
  const orderRoaster = resolveOrderRoaster(draftOrder, roasters);
  const personNames = useMemo(
    () => Object.fromEntries(people.map((person) => [person.id, person.name])),
    [people],
  );
  const summaryResult = useMemo(() => calculate(draftOrder, personNames), [draftOrder, personNames]);

  useEffect(() => {
    const nextDraft = cloneOrder(order);
    draftOrderRef.current = nextDraft;
    setDraftOrder(nextDraft);
    setSaveError(null);
  }, [order.id]);

  useEffect(() => {
    if (savedStep) {
      return;
    }
    setOrderWizardStep(sourceOrderId, getSuggestedWizardStep(draftOrder));
  }, [draftOrder, savedStep, setOrderWizardStep, sourceOrderId]);

  function patchDraft(patch: Partial<Order>) {
    setDraftOrder((current) => ({
      ...current,
      ...patch,
      id: sourceOrderId,
      status: 'archived',
      isArchived: true,
    }));
    draftOrderRef.current = {
      ...draftOrderRef.current,
      ...patch,
      id: sourceOrderId,
      status: 'archived',
      isArchived: true,
    };
  }

  function getStepErrors(targetOrder: Order, step: OrderWizardStep): string[] {
    if (step === 'setup') return validateSetupStep(targetOrder);
    if (step === 'coffees') return validateCoffeeStep(targetOrder);
    if (step === 'goods') return validateGoodsStep(targetOrder);
    return [];
  }

  const validationErrors = useMemo(() => getStepErrors(draftOrder, currentStep), [currentStep, draftOrder]);
  const maxUnlockedStepIndex = getMaxUnlockedStepIndex(draftOrder);
  const currentStepIndex = STEP_INDEX[currentStep];
  useEffect(() => {
    if (window.scrollY) window.scrollTo(0, 0);
  }, [currentStep]);
  const stepCompleteMap: Record<OrderWizardStep, boolean> = {
    setup: isStepComplete(draftOrder, 'setup'),
    coffees: isStepComplete(draftOrder, 'coffees'),
    goods: isStepComplete(draftOrder, 'goods'),
    summary: isStepComplete(draftOrder, 'summary'),
  };

  async function flushCurrentStep() {
    if (commitStepRef.current) {
      await commitStepRef.current();
    }
  }

  async function handleCancel() {
    setDraftOrder(cloneOrder(order));
    setSaveError(null);
    onClose();
  }

  async function handleSave() {
    setSaving(true);
    setSaveError(null);
    try {
      await flushCurrentStep();
      const latestDraft = draftOrderRef.current;
      const latestResult = calculate(latestDraft, personNames);
      if (!latestResult.isValid) {
        throw new Error(latestResult.validationErrors[0] ?? 'This saved order still has incomplete data.');
      }

      await updateOrder(sourceOrderId, {
        name: latestDraft.name,
        orderDate: latestDraft.orderDate,
        roasterId: latestDraft.roasterId,
        roasterSnapshot: latestDraft.roasterSnapshot,
        payerId: latestDraft.payerId,
        payerBank: latestDraft.payerBank,
        referenceTemplate: latestDraft.referenceTemplate,
        payerNote: latestDraft.payerNote,
        goodsTotalZar: latestDraft.goodsTotalZar,
        lots: latestDraft.lots,
        fees: latestDraft.fees,
        payments: latestDraft.payments,
        isArchived: true,
        ownerId: latestDraft.ownerId,
      });
      await flushOrderWrites(sourceOrderId);
      onClose();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save this historical order.');
    } finally {
      setSaving(false);
    }
  }

  async function goToStep(step: OrderWizardStep) {
    if (STEP_INDEX[step] <= maxUnlockedStepIndex || step === currentStep) {
      if (step !== currentStep) {
        await flushCurrentStep();
      }
      setOrderWizardStep(sourceOrderId, step);
    }
  }

  async function handleNext() {
    if (currentStep === 'summary') return;
    await flushCurrentStep();
    const freshErrors = getStepErrors(draftOrderRef.current, currentStep);
    if (freshErrors.length > 0) return;
    const nextStep = ORDER_WIZARD_STEPS[currentStepIndex + 1]?.id;
    if (nextStep) setOrderWizardStep(sourceOrderId, nextStep);
  }

  async function handleBack() {
    await flushCurrentStep();
    const previousStep = ORDER_WIZARD_STEPS[currentStepIndex - 1]?.id;
    if (previousStep) setOrderWizardStep(sourceOrderId, previousStep);
  }

  return (
    <div className="wizard-shell" data-step={currentStep}>
      <section className="wizard-panel wizard-panel-muted">
        <div className="wizard-card-header" style={{ alignItems: 'flex-start', gap: 'var(--space-4)', flexWrap: 'wrap' }}>
          <div>
            <div className="section-label" style={{ marginBottom: 'var(--space-2)' }}>Past Orders</div>
            <div className="wizard-card-title">Editing saved order</div>
            <p className="wizard-card-copy" style={{ marginTop: 'var(--space-2)' }}>
              Correct this order here without moving it back into the active order tab.
            </p>
          </div>

          <div className="wizard-chip-row">
            <button className="btn btn-secondary btn-sm" onClick={() => void handleCancel()} disabled={saving}>
              Cancel
            </button>
            <LoadingButton loading={saving} className="btn btn-primary btn-sm" onClick={() => void handleSave()} disabled={saving || !summaryResult.isValid}>
              {'Save changes'}
            </LoadingButton>
          </div>
        </div>
      </section>

      <section className="wizard-hero">
        <div className="wizard-hero-top">
          <div>
            <div className="wizard-kicker">Past order correction</div>
            <div className="order-page-title-row">
              {orderRoaster && (
                <RoasterAvatar
                  name={orderRoaster.name}
                  logoUrl={orderRoaster.logoUrl}
                  size={48}
                />
              )}
              <div>
                <h2 className="wizard-page-title">{draftOrder.name || 'Untitled order'}</h2>
                {orderRoaster && (
                  <div className="field-hint" style={{ marginTop: 4 }}>
                    Roaster: {orderRoaster.name}
                  </div>
                )}
              </div>
            </div>
            <p className="wizard-page-copy">
              {formatDateShort(draftOrder.orderDate)} - update setup, coffees, fees, and summary details while keeping this record finalized.
            </p>
          </div>
          <span className="wizard-badge wizard-badge-accent">Finalized</span>
        </div>

        <div className="wizard-progress">
          {ORDER_WIZARD_STEPS.map((step, index) => {
            const unlocked = index <= maxUnlockedStepIndex || step.id === currentStep;
            const complete = stepCompleteMap[step.id];
            const active = step.id === currentStep;
            return (
              <button
                key={step.id}
                className={`wizard-progress-step ${active ? 'is-active' : ''} ${complete ? 'is-complete' : ''}`}
                aria-current={active ? "step" : undefined}
                onClick={() => void goToStep(step.id)}
                disabled={!unlocked}
              >
                <span className="wizard-progress-index">{complete ? 'v' : index + 1}</span>
                <span className="wizard-progress-text">
                  <span className="wizard-progress-label">{step.shortLabel}</span>
                  <span className="wizard-progress-subtitle">{step.label}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {saveError && <StatusBanner urgent className="alert alert-error">{saveError}</StatusBanner>}

      <div className="wizard-stage">
        {currentStep === 'setup' && <OrderSetup order={draftOrder} onOrderChange={patchDraft} registerCommit={(commit) => { commitStepRef.current = commit; }} />}
        {currentStep === 'coffees' && <CoffeeLotsSection order={draftOrder} onOrderChange={patchDraft} />}
        {currentStep === 'goods' && <GoodsAndFees order={draftOrder} onOrderChange={patchDraft} registerCommit={(commit) => { commitStepRef.current = commit; }} />}
        {currentStep === 'summary' && (
          <div className="wizard-step-stack">
            {!summaryResult.isValid ? (
              <>
                <section className="wizard-panel">
                  <div className="wizard-card-title">Summary is waiting for the earlier steps</div>
                  <p className="wizard-card-copy" style={{ marginTop: 'var(--space-2)' }}>
                    Fix the highlighted issues below, then save the historical order.
                  </p>
                </section>
                {summaryResult.validationErrors.map((error, index) => (
                  <StatusBanner urgent key={index} className="alert alert-warning">{error}</StatusBanner>
                ))}
              </>
            ) : (
              <>
                <CoffeeCostSummary result={summaryResult} />
                <SettlementPacks
                  order={draftOrder}
                  people={people}
                  result={summaryResult}
                  onPaymentChange={(personId, record) => patchDraft({
                    payments: { ...draftOrder.payments, [personId]: record },
                  })}
                  paymentEditingEnabled
                />
              </>
            )}
          </div>
        )}
      </div>

      {currentStep !== 'summary' && (
        <div className="wizard-footer">
          <div className="wizard-footer-copy" data-valid={validationErrors.length === 0}>
            {validationErrors.length > 0 ? validationErrors[0] : ORDER_WIZARD_STEPS[currentStepIndex].label}
          </div>

          <div className="wizard-footer-actions">
            <button className="btn btn-ghost" onClick={() => void handleBack()} disabled={currentStepIndex === 0}>
              Back
            </button>

            <button
              className="btn btn-primary"
              onClick={() => void handleNext()}
              disabled={validationErrors.length > 0}
            >
              {currentStep === 'goods' ? 'Review summary' : 'Continue'}
            </button>
          </div>
        </div>
      )}
      {currentStep === 'summary' && (
        <div className="wizard-footer">
          <div className="wizard-footer-copy" data-valid={summaryResult.isValid}>
            {summaryResult.isValid ? 'Review the edited saved order before replacing the historical record.' : summaryResult.validationErrors[0]}
          </div>
          <div className="wizard-footer-actions">
            <button className="btn btn-ghost" onClick={() => void handleBack()}>Back</button>
            <button className="btn btn-secondary" onClick={() => void handleCancel()} disabled={saving}>Cancel</button>
            <LoadingButton loading={saving} className="btn btn-primary" onClick={() => void handleSave()} disabled={saving || !summaryResult.isValid}>
              {'Save changes'}
            </LoadingButton>
          </div>
        </div>
      )}
    </div>
  );
}

function cloneOrder(order: Order): Order {
  return typeof structuredClone === 'function'
    ? structuredClone(order)
    : JSON.parse(JSON.stringify(order)) as Order;
}
