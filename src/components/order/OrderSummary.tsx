import { LoadingButton } from '../ui/LoadingButton';
import { StatusBanner } from '../ui/StatusBanner';
import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { Order, PaymentRecord } from '../../types';
import { useAppStore } from '../../store/appStore';
import { calculate } from '../../lib/calculations';
import { formatZAR } from '../../lib/formatters';
import type { OrderWizardStep } from '../../lib/orderWizard';
import { getNextActiveOrderId } from '../../lib/orderLifecycle';
import { SettlementPacks } from './SettlementPacks';
import { RoasterExport } from './RoasterExport';
import { CoffeeCostSummary } from './CoffeeCostSummary';
import { CoffeeStickers } from './CoffeeStickers';
import { ConfirmModal } from '../ui/ConfirmModal';

interface Props {
  order: Order;
  onJumpToStep: (step: Extract<OrderWizardStep, 'setup' | 'coffees' | 'goods'>) => void;
  onInvoices?: () => void;
  onFinalize: () => void;
}

export function OrderSummary({ order, onInvoices, onFinalize }: Props) {
  const { people, updateOrder, setCurrentOrderId, flushOrderWrites, user, memberRole, linkedPersonId } = useAppStore(
    useShallow((s) => ({
      people: s.people,
      updateOrder: s.updateOrder,
      setCurrentOrderId: s.setCurrentOrderId,
      flushOrderWrites: s.flushOrderWrites,
      user: s.user,
      memberRole: s.memberRole,
      linkedPersonId: s.linkedPersonId,
    }))
  );
  const [finalizing, setFinalizing] = useState(false);
  const [finalizeError, setFinalizeError] = useState<string | null>(null);
  const [confirmArchiveOpen, setConfirmArchiveOpen] = useState(false);

  const personNames = Object.fromEntries(people.map((person) => [person.id, person.name]));
  const result = calculate(order, personNames);

  if (!result.isValid) {
    return (
      <div className="order-entry">
        <section className="entry-heading">
          <div className="entry-title">Summary is waiting for earlier details</div>
        </section>
        {result.validationErrors.map((error, index) => (
          <StatusBanner urgent key={index} className="alert alert-warning">{error}</StatusBanner>
        ))}
      </div>
    );
  }

  function updatePayment(personId: string, record: PaymentRecord) {
    void updateOrder(order.id, {
      payments: { ...order.payments, [personId]: record },
    });
  }

  async function handleFinalizeOrder() {
    setFinalizing(true);
    setFinalizeError(null);
    try {
      await flushOrderWrites(order.id);

      const latestOrder = useAppStore.getState().orders.find((candidate) => candidate.id === order.id) ?? order;
      const latestPersonNames = Object.fromEntries(useAppStore.getState().people.map((person) => [person.id, person.name]));
      const latestResult = calculate(latestOrder, latestPersonNames);

      if (!latestResult.isValid) {
        throw new Error(latestResult.validationErrors[0] ?? 'This order still has unsaved or incomplete data.');
      }

      if (order.isArchived) {
        onFinalize();
        return;
      }

      await updateOrder(order.id, { isArchived: true });
      await flushOrderWrites(order.id);
      const nextActiveOrderId = getNextActiveOrderId(useAppStore.getState().orders, order.id);
      setCurrentOrderId(nextActiveOrderId);
      onFinalize();
    } catch (error) {
      setFinalizeError(error instanceof Error ? error.message : 'Failed to finalize this order. Please try again.');
    } finally {
      setFinalizing(false);
    }
  }


  const payer = people.find((person) => person.id === order.payerId);
  const savingPastOrder = order.isArchived;
  const isWorkspaceManager = memberRole === 'owner' || memberRole === 'admin';
  const isOwner = order.sharedPlan === undefined &&
    (!order.ownerId || order.ownerId === user?.id || isWorkspaceManager);

  const finish = isOwner && (
    <>
      {finalizeError && <StatusBanner urgent className="alert alert-error">{finalizeError}</StatusBanner>}
      <div className="entry-actions">
        {onInvoices && <button type="button" className="btn btn-secondary" onClick={onInvoices}>View invoices</button>}
        <LoadingButton type="button" className="btn btn-primary" loading={finalizing}
          onClick={() => savingPastOrder ? void handleFinalizeOrder() : setConfirmArchiveOpen(true)}>
          {savingPastOrder ? 'Save changes' : 'Complete order'}
        </LoadingButton>
      </div>
    </>
  );

  return (
    <div className="order-entry order-cockpit order-review">
      <div className="order-cockpit-grid">
        <div className="cockpit-main-column">
          <section className="fb-summary-hero-card">
            <SettlementPacks
              order={order}
              people={people}
              result={result}
              title={isOwner ? 'Who owes what' : 'Your share'}
              onPaymentChange={updatePayment}
              visiblePersonIds={isOwner ? undefined : linkedPersonId ? [linkedPersonId] : []}
              paymentEditingEnabled={isOwner}
            />
          </section>
        </div>
        <aside className="cockpit-sidebar-column">
          <div className="review-total">
            <div>
              <h2 className="entry-title cockpit-hero-total-label">Grand total</h2>
              <div className="review-items">
                <span className="cockpit-line-item">{formatZAR(result.totalGoodsZar)} coffee</span>
                <span className="cockpit-line-item">{formatZAR(result.totalFeesZar)} fees</span>
                <span className="cockpit-line-item">{result.personIds.length} {result.personIds.length === 1 ? 'person' : 'people'}</span>
              </div>
            </div>
            <strong className="cockpit-hero-total-amount">{formatZAR(result.totalOrderZar)}</strong>
          </div>
          {Math.abs(result.roundingAbsorbed) >= 0.005 && (
            <p className="rounding-absorption-badge">
              Rounding {result.roundingAbsorbed > 0 ? 'added' : 'deducted'} {formatZAR(Math.abs(result.roundingAbsorbed))}
              {result.roundingAbsorbed > 0 ? ' to ' : ' from '}{payer?.name || 'the payer'}’s share.
            </p>
          )}
          <div className="review-audit">
            <CoffeeCostSummary result={result} title="Cost breakdown" />
            <CoffeeStickers order={order} />
            {isOwner && <RoasterExport order={order} />}
            {isOwner && <div className="review-desktop-actions">{finish}</div>}
          </div>
        </aside>
      </div>
      {isOwner && <div className="summary-sticky-bar" role="region" aria-label="Finalize order">{finish}</div>}

      {confirmArchiveOpen && (
        <ConfirmModal
          isOpen={true}
          title={`Complete "${order.name}"?`}
          description="This order will be finalized and moved to Past orders. You can still inspect it, print invoices, or duplicate it anytime."
          confirmText="Complete order"
          cancelText="Cancel"
          variant="warning"
          isLoading={finalizing}
          onConfirm={async () => {
            setConfirmArchiveOpen(false);
            await handleFinalizeOrder();
          }}
          onCancel={() => setConfirmArchiveOpen(false)}
        />
      )}

      <style>{`
        .order-review .rounding-absorption-badge { margin-top: var(--space-2); }
        @media (min-width: 1024px) {
          .order-review .summary-sticky-bar { display: none !important; }
        }
      `}</style>
    </div>
  );
}
