import { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../../store/appStore';
import { OrderSetup } from '../order/OrderSetup';
import { CoffeeLotsSection } from '../order/CoffeeLotsSection';
import { GoodsAndFees } from '../order/GoodsAndFees';
import { OrderSummary } from '../order/OrderSummary';
import { SettlementPacks } from '../order/SettlementPacks';
import { ConfirmModal } from '../ui/ConfirmModal';
import { getActiveOrders, normalizeOrderStatus } from '../../lib/orderLifecycle';
import { calculate } from '../../lib/calculations';
import { formatDateShort, formatZAR, todayISO } from '../../lib/formatters';
import { resolveOrderRoaster } from '../../lib/roasters';
import { RoasterAvatar } from '../roaster/RoasterAvatar';
import { createDuplicatedOrderPayload } from '../../lib/orderWizard';
import { Icon } from '../ui/Icon';
import { StepTabs } from '../order/StepTabs';
import type { Order, OrderStatus } from '../../types';

export type OrderSection = 'setup' | 'coffees' | 'goods' | 'summary' | 'invoices';

interface Props {
  onNavigateToHistory: () => void;
}

function getDeleteDescription(order: Order): string {
  const base = 'This permanently deletes the order and cannot be undone. To keep a record, archive it instead.';
  const paymentCount = Object.values(order.payments).filter((p) => p.status !== 'unpaid').length;
  if (paymentCount === 0) return base;
  return `${base} ${paymentCount} recorded ${paymentCount === 1 ? 'payment' : 'payments'} will be lost too.`;
}

export function OrderPage({ onNavigateToHistory }: Props) {
  const {
    orders,
    people,
    roasters,
    user,
    memberRole,
    currentOrderId,
    createOrder,
    updateOrderStatus,
    deleteOrder,
    updateOrder,
    setCurrentOrderId,
    linkedPersonId,
    getSplitInvite,
    accessStatus,
  } = useAppStore(
    useShallow((s) => ({
      orders: s.orders,
      people: s.people,
      roasters: s.roasters,
      user: s.user,
      memberRole: s.memberRole,
      currentOrderId: s.currentOrderId,
      createOrder: s.createOrder,
      updateOrderStatus: s.updateOrderStatus,
      deleteOrder: s.deleteOrder,
      updateOrder: s.updateOrder,
      setCurrentOrderId: s.setCurrentOrderId,
      linkedPersonId: s.linkedPersonId,
      getSplitInvite: s.getSplitInvite,
      accessStatus: s.accessStatus,
    }))
  );

  const guest = accessStatus === 'participant';
  const activeOrders = useMemo(() => getActiveOrders(guest ? orders.filter(order => order.sharedPlan) : orders), [orders, guest]);

  const [activeOrderId, setActiveOrderId] = useState<string | null>(() => {
    if (currentOrderId && activeOrders.some((o) => o.id === currentOrderId)) {
      return currentOrderId;
    }
    return activeOrders[0]?.id || null;
  });

  const [browsingList, setBrowsingList] = useState(false);
  const [activeSection, setActiveSection] = useState<OrderSection>('coffees');
  const [orderSections, setOrderSections] = useState<Record<string, OrderSection>>({});
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
  const [archiveTargetOrder, setArchiveTargetOrder] = useState<Order | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [deleteTargetOrder, setDeleteTargetOrder] = useState<Order | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [shareCopySuccess, setShareCopySuccess] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const commitStepRef = useRef<(() => Promise<void>) | null>(null);
  const sectionNavRef = useRef<HTMLElement | null>(null);

  const [refreshFailed, setRefreshFailed] = useState(false);
  useEffect(() => {
    if (!linkedPersonId || memberRole === 'admin' || memberRole === 'owner') return;
    let busy = false;
    let disposed = false;
    async function refresh() {
      if (busy || document.hidden) return;
      busy = true;
      try {
        await useAppStore.getState().refreshParticipantPlans();
        if (!disposed) setRefreshFailed(false);
      } catch {
        if (!disposed) setRefreshFailed(true);
      } finally {
        busy = false;
      }
    }
    const timer = window.setInterval(refresh, 4000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [linkedPersonId, memberRole]);

  // Auto-scroll active section tab into view within horizontal overflow container
  useEffect(() => {
    const nav = sectionNavRef.current;
    if (!nav) return;
    const activeTab = nav.querySelector<HTMLElement>(`[data-section="${activeSection}"]`);
    if (!activeTab) return;

    const scrollActiveTab = () => {
      if (typeof activeTab.scrollIntoView === 'function') {
        const prefersReducedMotion =
          typeof window !== 'undefined' &&
          window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        activeTab.scrollIntoView({
          behavior: prefersReducedMotion ? 'auto' : 'smooth',
          block: 'nearest',
          inline: 'center',
        });
      }
    };

    scrollActiveTab();
    if (activeSection === 'setup') {
      nav.closest('.setup-page')?.querySelector('.order-tab-chip.is-active')
        ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        scrollActiveTab();
      });
      ro.observe(nav);
      ro.observe(activeTab);
      return () => ro.disconnect();
    }
  }, [activeSection, currentOrderId]);

  // Sync active order if activeOrderId is invalid or currentOrderId changes from outside
  useEffect(() => {
    const isCurrentActive = Boolean(currentOrderId && activeOrders.some((o) => o.id === currentOrderId));
    const isActiveOrderValid = Boolean(activeOrderId && activeOrders.some((o) => o.id === activeOrderId));

    if (browsingList) {
      if (isCurrentActive) {
        setBrowsingList(false);
        setActiveOrderId(currentOrderId);
      }
      return;
    }

    if (!isActiveOrderValid) {
      const nextId = isCurrentActive ? currentOrderId : (activeOrders[0]?.id ?? null);
      setActiveOrderId(nextId);
      if (nextId && nextId !== currentOrderId) {
        setCurrentOrderId(nextId);
      }
    } else if (isCurrentActive && currentOrderId !== activeOrderId) {
      setActiveOrderId(currentOrderId);
    }
  }, [currentOrderId, activeOrders, activeOrderId, browsingList, setCurrentOrderId]);

  // Click outside to close actions menu
  useEffect(() => {
    function handlePointerDown(event: MouseEvent) {
      if (!menuRef.current?.contains(event.target as Node)) {
        setActionsMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, []);

  const personNames = useMemo(
    () => Object.fromEntries(people.map((person) => [person.id, person.name])),
    [people],
  );

  const currentOrder = useMemo(
    () => (activeOrderId ? activeOrders.find((order) => order.id === activeOrderId) ?? null : null),
    [activeOrders, activeOrderId],
  );

  // Safely fallback to 'coffees' if the currently viewed order has no lots and section is on invoices or summary
  useEffect(() => {
    if (currentOrder && currentOrder.lots.length === 0 && (activeSection === 'invoices' || activeSection === 'summary')) {
      setActiveSection('coffees');
    }
  }, [currentOrder?.id, currentOrder?.lots.length, activeSection]);

  async function handleSelectOrder(orderId: string) {
    if (commitStepRef.current) {
      await commitStepRef.current();
    }
    if (activeOrderId) {
      setOrderSections((prev) => ({ ...prev, [activeOrderId]: activeSection }));
    }
    const nextOrder = activeOrders.find((o) => o.id === orderId);
    const targetSection = orderSections[orderId];
    if (targetSection) {
      if ((targetSection === 'invoices' || targetSection === 'summary') && (nextOrder?.lots.length ?? 0) === 0) {
        setActiveSection('coffees');
      } else {
        setActiveSection(targetSection);
      }
    } else if ((activeSection === 'invoices' || activeSection === 'summary') && (nextOrder?.lots.length ?? 0) === 0) {
      setActiveSection('coffees');
    }
    setBrowsingList(false);
    setActiveOrderId(orderId);
    setCurrentOrderId(orderId);
    if (typeof window !== 'undefined' && window.history?.pushState) {
      window.history.pushState({ orderId }, '', window.location.pathname);
    }
  }

  function showOrderList() {
    setBrowsingList(true);
    setActiveOrderId(null);
    setCurrentOrderId(null);
  }

  // The phone's own back button goes to the list of orders instead of leaving the app
  useEffect(() => {
    window.addEventListener('popstate', showOrderList);
    return () => window.removeEventListener('popstate', showOrderList);
  }, [setCurrentOrderId]);

  async function handleNewOrder() {
    setCreating(true);
    setCreateError(null);
    try {
      const defaultPayerId = (linkedPersonId && people.some((p) => p.id === linkedPersonId))
        ? linkedPersonId
        : (people[0]?.id ?? null);
      const previousPayerOrder = defaultPayerId
        ? orders.find((o) => o.payerId === defaultPayerId && (o.payerBank?.bankName || o.payerBank?.accountNumber))
        : undefined;
      const defaultBank = previousPayerOrder?.payerBank ?? { bankName: '', accountNumber: '', beneficiary: '' };

      const order = await createOrder({
        name: 'New Coffee Order',
        orderDate: todayISO(),
        status: 'planning',
        roasterId: null,
        roasterSnapshot: null,
        payerId: defaultPayerId,
        payerBank: defaultBank,
        referenceTemplate: 'FAJR-{ORDER}-{NAME}',
        goodsTotalZar: 0,
        lots: [],
        fees: [],
        payments: {},
      });
      if (order) {
        setCurrentOrderId(order.id);
        setActiveOrderId(order.id);
        setActiveSection('setup');
      }
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Failed to create order. Please try again.');
    } finally {
      setCreating(false);
    }
  }

  async function handleDuplicate(order: Order) {
    setActionsMenuOpen(false);
    const duplicated = await createOrder({
      ...createDuplicatedOrderPayload(order, todayISO()),
      listCurrency: order.listCurrency ?? null,
    });
    if (duplicated) {
      setCurrentOrderId(duplicated.id);
      setActiveOrderId(duplicated.id);
    }
  }

  async function confirmArchiveOrder() {
    if (!archiveTargetOrder) return;
    setArchiving(true);
    try {
      await updateOrderStatus(archiveTargetOrder.id, 'archived');
      setArchiveTargetOrder(null);
      const remaining = activeOrders.filter((o) => o.id !== archiveTargetOrder.id);
      if (remaining.length > 0) {
        setActiveOrderId(remaining[0].id);
        setCurrentOrderId(remaining[0].id);
      } else {
        setActiveOrderId(null);
      }
    } finally {
      setArchiving(false);
    }
  }

  async function confirmDeleteOrder() {
    if (!deleteTargetOrder) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteOrder(deleteTargetOrder.id);
      const remaining = activeOrders.filter((o) => o.id !== deleteTargetOrder.id);
      setActiveOrderId(remaining[0]?.id ?? null);
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Failed to delete this order. Please try again.');
    } finally {
      setDeleting(false);
      setDeleteTargetOrder(null);
    }
  }

  async function handleShareLink(order: Order) {
    setActionsMenuOpen(false);
    setCreateError(null);
    try {
      const url = new URL(window.location.pathname, window.location.origin);
      url.searchParams.set('joinOrder', order.id);
      url.searchParams.set('invite', await getSplitInvite(order.id));
      await navigator.clipboard.writeText(url.href);
      setShareCopySuccess(true);
      setTimeout(() => setShareCopySuccess(false), 2500);
    } catch {
      setCreateError('Could not copy the invite. Check that the order is open and clipboard access is allowed.');
    }
  }

  async function handleSectionChange(section: OrderSection) {
    if (commitStepRef.current) {
      await commitStepRef.current();
    }
    if (activeOrderId) {
      setOrderSections((prev) => ({ ...prev, [activeOrderId]: section }));
    }
    setActiveSection(section);
  }

  // ── Render Empty State ──
  if (activeOrders.length === 0) {
    return (
      <div className="page-container">
        <div className="empty-state" style={{ margin: 'var(--space-8) 0', padding: 'var(--space-8)' }}>
          <div className="empty-state-icon" aria-hidden="true">
            <Icon name="cup" size={36} />
          </div>
          <h2 style={{ marginBottom: 'var(--space-2)' }}>No Active Orders</h2>
          <p style={{ maxWidth: 460, margin: '0 auto var(--space-6)', color: 'var(--color-text-secondary)' }}>
            Start a new coffee drop to plan coffees, give bags to friends, and split the cost.
          </p>
          <button className="btn btn-primary btn-lg" onClick={() => void handleNewOrder()} disabled={creating}>
            {creating ? <span className="spinner" style={{ width: 18, height: 18 }} /> : '+ Start a Coffee Order'}
          </button>
        </div>
      </div>
    );
  }

  // ── Render Active Orders Selection View (when not viewing a specific order) ──
  if (!currentOrder) {
    return (
      <div className="page-container">
        <div className="order-picker-header" style={{ marginBottom: 'var(--space-5)' }}>
          <h1 style={{ fontSize: 'var(--text-2xl)', fontWeight: 700, margin: '0 0 var(--space-2)' }}>
            Active Orders
          </h1>
          <p style={{ color: 'var(--color-text-secondary)', margin: 0, fontSize: 'var(--text-sm)' }}>
            Choose an order to edit, or start a new one.
          </p>
        </div>

        <div className="active-orders-grid" style={{ display: 'grid', gap: 'var(--space-3)', marginBottom: 'var(--space-6)' }}>
          {activeOrders.map((order) => {
            const roaster = resolveOrderRoaster(order, roasters);
            const status = normalizeOrderStatus(order.status, order.isArchived);
            return (
              <button
                key={order.id}
                type="button"
                className="card card-padded"
                style={{ textAlign: 'left', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}
                onClick={() => void handleSelectOrder(order.id)}
              >
                <div>
                  <div style={{ fontWeight: 600, fontSize: 'var(--text-base)', color: 'var(--color-text-primary)' }}>
                    {order.name || 'Untitled Order'}
                  </div>
                  <div style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-muted)', marginTop: 'var(--space-1)' }}>
                    {formatDateShort(order.orderDate)} · {roaster?.name || 'Roaster unspecified'}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div className="num-cell" style={{ fontWeight: 700, fontSize: 'var(--text-base)' }}>
                    {formatZAR(order.goodsTotalZar)}
                  </div>
                  <span className={`order-tab-status status-${status}`} style={{ marginTop: 'var(--space-1)', display: 'inline-block' }}>
                    {status === 'planning' ? 'Planning' : status === 'locked' ? 'Locked' : 'Completed'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {!guest && (
          <button className="btn btn-primary" onClick={() => void handleNewOrder()} disabled={creating}>
            {creating ? <span className="spinner" style={{ width: 16, height: 16 }} /> : '+ Start a Coffee Order'}
          </button>
        )}
      </div>
    );
  }

  const isWorkspaceManager = memberRole === 'owner' || memberRole === 'admin';
  const isOwner = currentOrder.sharedPlan === undefined &&
    (!currentOrder.ownerId || currentOrder.ownerId === user?.id || isWorkspaceManager);
  const resolvedRoaster = resolveOrderRoaster(currentOrder, roasters);
  const orderResult = calculate(currentOrder, personNames);
  const currentStatus = normalizeOrderStatus(currentOrder.status, currentOrder.isArchived);

  const setup = activeSection === 'setup';
  const backButton = (
    <button
      type="button"
      className="btn btn-ghost btn-icon mobile-only"
      onClick={() => {
        if (window.history.state?.orderId) {
          window.history.back();
        } else {
          showOrderList();
        }
      }}
      aria-label="Back to orders list"
      title="Leave order"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M19 12H5M12 19l-7-7 7-7" />
      </svg>
    </button>
  );

  return (
    <div className={`page-container active-order-container${setup ? ' setup-page' : ''}`}>
      {/* ── 1. ACTIVE ORDERS WORKSPACE TABS ── */}
      {setup && backButton}
      <div className="active-orders-bar">
        <div className="active-orders-strip" role="tablist" aria-label="Active Coffee Orders">
          {activeOrders.map((order) => {
            const isActive = order.id === currentOrder.id;
            const roaster = resolveOrderRoaster(order, roasters);
            const orderStatus = normalizeOrderStatus(order.status, order.isArchived);
            return (
              <button
                key={order.id}
                role="tab"
                aria-selected={isActive}
                className={`order-tab-chip ${isActive ? 'is-active' : ''}`}
                onClick={() => void handleSelectOrder(order.id)}
              >
                {roaster ? (
                  <span className="order-tab-roaster" title={`Roaster: ${roaster.name}`}>
                    {roaster.logoUrl ? (
                      <img src={roaster.logoUrl} alt="" className="order-tab-roaster-logo" />
                    ) : (
                      <span className="order-tab-roaster-initials">
                        {roaster.name.slice(0, 2).toUpperCase()}
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="order-tab-dot" aria-hidden="true"><Icon name="cup" size={13} /></span>
                )}
                {isActive && <span className="order-tab-active-dot" aria-hidden="true" />}
                <span className="order-tab-title">{order.name || 'Untitled Order'}</span>
                <span className={`order-tab-status status-${orderStatus}`}>
                  {orderStatus === 'planning' ? 'Planning' : orderStatus === 'locked' ? 'Locked' : 'Completed'}
                </span>
              </button>
            );
          })}

          {!guest && (
            <button
              type="button"
              className="order-tab-chip order-tab-new"
              onClick={() => void handleNewOrder()}
              disabled={creating}
              title="Create a new active coffee order"
            >
              {creating ? <span className="spinner" style={{ width: 14, height: 14 }} /> : '+ New Order'}
            </button>
          )}
        </div>
      </div>

      {refreshFailed && <div className="alert alert-warning" role="alert">Reconnecting. The coffee list may be out of date.</div>}
      {deleteError && <div className="alert alert-error" role="alert" style={{ marginBottom: 'var(--space-4)' }}>{deleteError}</div>}
      {createError && <div className="alert alert-warning" style={{ marginBottom: 'var(--space-4)' }}>{createError}</div>}
      {shareCopySuccess && (
        <div className="alert alert-success" style={{ marginBottom: 'var(--space-4)' }}>
          Link copied. Friends who sign in with this link can edit the split and see the bank details.
        </div>
      )}

      {/* ── 2. ORDER HEADER & STATUS ── */}
      <div className="fb-order-header">
        <div className="fb-order-header-lead">
          {!setup && backButton}
          {setup ? <h1>Order setup</h1> : (
            <>
              {resolvedRoaster && (
                <RoasterAvatar name={resolvedRoaster.name} logoUrl={resolvedRoaster.logoUrl} size={36} />
              )}
              <div className="fb-order-header-info">
                <div className="fb-order-header-title-line">
                  <h1 className="fb-order-header-title order-header-title">{currentOrder.name}</h1>
                  <span className="fb-order-header-status">
                    {currentStatus === 'planning' ? 'Planning' : currentStatus === 'locked' ? 'Locked' : 'Completed'}
                  </span>
                </div>
                <div className="fb-order-header-meta">
                  <span>{formatDateShort(currentOrder.orderDate)}</span>
                  <span className="fb-order-header-dot">·</span>
                  <span>{resolvedRoaster?.name || 'Roaster unspecified'}</span>
                  <span className="fb-order-header-dot">·</span>
                  <span>Payer: {currentOrder.payerId ? (personNames[currentOrder.payerId] || 'Unknown') : 'Not set'}</span>
                </div>
              </div>
            </>
          )}
        </div>

        <div className="order-header-actions" ref={menuRef}>
          <button
            type="button"
            className="btn btn-secondary btn-sm order-actions-trigger"
            onClick={() => setActionsMenuOpen((open) => !open)}
            aria-haspopup="true"
            aria-expanded={actionsMenuOpen}
          >
            {!setup && <Icon name="gear" size={14} />}
            <span>Order actions</span>
            <Icon name={actionsMenuOpen ? 'chevron-up' : 'chevron-down'} size={12} />
          </button>

          {actionsMenuOpen && (
            <div className="order-actions-dropdown">
              {isOwner && (
                <>
                  <div className="dropdown-label">Order status</div>
                  <button
                    type="button"
                    className={`dropdown-item ${currentStatus === 'planning' ? 'is-selected' : ''}`}
                    onClick={() => {
                      void updateOrderStatus(currentOrder.id, 'planning');
                      setActionsMenuOpen(false);
                    }}
                  >
                    <Icon name="clock" size={14} /> Planning (accepting changes)
                  </button>
                  <button
                    type="button"
                    className={`dropdown-item ${currentStatus === 'locked' ? 'is-selected' : ''}`}
                    onClick={() => {
                      void updateOrderStatus(currentOrder.id, 'locked');
                      setActionsMenuOpen(false);
                    }}
                  >
                    <Icon name="lock" size={14} /> Locked (finalizing)
                  </button>
                  <button
                    type="button"
                    className={`dropdown-item ${currentStatus === 'completed' ? 'is-selected' : ''}`}
                    onClick={() => {
                      void updateOrderStatus(currentOrder.id, 'completed');
                      setActionsMenuOpen(false);
                    }}
                  >
                    <Icon name="check" size={14} /> Completed
                  </button>

                  <div className="dropdown-divider" />
                </>
              )}

              <button
                type="button"
                className="dropdown-item"
                disabled={currentStatus !== 'planning'}
                onClick={() => void handleShareLink(currentOrder)}
              >
                <Icon name="copy" size={14} /> Copy join link
              </button>

              {!guest && (
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => void handleDuplicate(currentOrder)}
                >
                  <Icon name="duplicate" size={14} /> Duplicate order
                </button>
              )}

              {isOwner && (
                <>
                  <div className="dropdown-divider" />

                  <button
                    type="button"
                    className="dropdown-item"
                    onClick={() => {
                      setActionsMenuOpen(false);
                      setArchiveTargetOrder(currentOrder);
                    }}
                  >
                    <Icon name="archive" size={14} />
                    <span>Move to past orders</span>
                    <span className="sr-only">Archive order</span>
                  </button>

                  <button
                    type="button"
                    className="dropdown-item dropdown-item-danger"
                    onClick={() => {
                      setActionsMenuOpen(false);
                      setDeleteTargetOrder(currentOrder);
                    }}
                  >
                    <Icon name="trash" size={14} /> Delete order
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── 3. STEP TABS COMPONENT ── */}
      <StepTabs
        ref={sectionNavRef}
        currentStep={activeSection}
        order={currentOrder}
        onSelectStep={(step) => void handleSectionChange(step)}
      />

      {/* ── 4. ACTIVE SECTION VIEW ── */}
      <div className="order-section-stage">
        {activeSection === 'setup' && (
          <OrderSetup
            key={currentOrder.id}
            order={currentOrder}
            onContinue={() => void handleSectionChange('coffees')}
            registerCommit={(commit) => { commitStepRef.current = commit; }}
          />
        )}

        {activeSection === 'coffees' && (
          <CoffeeLotsSection
            key={currentOrder.id}
            order={currentOrder}
            registerCommit={(commit) => { commitStepRef.current = commit; }}
            onContinue={() => void handleSectionChange('goods')}
          />
        )}

        {activeSection === 'goods' && (
          <GoodsAndFees
            key={currentOrder.id}
            order={currentOrder}
            registerCommit={(commit) => { commitStepRef.current = commit; }}
          />
        )}

        {activeSection === 'summary' && (
          <OrderSummary
            key={currentOrder.id}
            order={currentOrder}
            onJumpToStep={(step) => void handleSectionChange(step)}
            onFinalize={onNavigateToHistory}
          />
        )}

        {activeSection === 'invoices' && (
          <div key={currentOrder.id} style={{ marginTop: 'var(--space-4)' }}>
            {orderResult.isValid ? (
              <SettlementPacks
                key={currentOrder.id}
                order={currentOrder}
                people={people}
                result={orderResult}
                title="Participant Invoices & Payments"
                description={isOwner ? 'Viewing all participant invoices for this order.' : 'Viewing your personal invoice.'}
                visiblePersonIds={!isOwner && linkedPersonId ? [linkedPersonId] : undefined}
                onPaymentChange={(personId, record) => updateOrder(currentOrder.id, {
                  payments: { ...currentOrder.payments, [personId]: record },
                })}
                paymentEditingEnabled={isOwner}
              />
            ) : (
              <div className="alert alert-warning">
                Complete coffee bags and goods total to view invoices.
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── 5. MOVE TO PAST ORDERS CONFIRMATION MODAL ── */}
      {archiveTargetOrder && (
        <ConfirmModal
          isOpen={true}
          title={`Move "${archiveTargetOrder.name}" to past orders?`}
          description="This order will be moved to Past orders. You can still inspect it, print invoices, or duplicate it anytime from Past orders."
          confirmText="Move to past orders"
          cancelText="Cancel"
          variant="warning"
          isLoading={archiving}
          onConfirm={confirmArchiveOrder}
          onCancel={() => setArchiveTargetOrder(null)}
        />
      )}

      {deleteTargetOrder && (
        <ConfirmModal
          isOpen={true}
          title={`Delete "${deleteTargetOrder.name}"?`}
          description={getDeleteDescription(deleteTargetOrder)}
          confirmText="Delete order"
          cancelText="Cancel"
          variant="danger"
          isLoading={deleting}
          onConfirm={confirmDeleteOrder}
          onCancel={() => setDeleteTargetOrder(null)}
        />
      )}

      {/* ── STYLES ── */}
      <style>{`
        .active-order-container {
          max-width: 1200px;
          margin: 0 auto;
        }

        /* Top Workspace Tabs */
        .active-orders-bar {
          margin-bottom: var(--space-4);
          overflow-x: auto;
          scrollbar-width: thin;
          -webkit-overflow-scrolling: touch;
          padding-bottom: 4px;
        }

        .active-orders-strip {
          display: flex;
          align-items: center;
          gap: var(--space-2);
          min-width: max-content;
        }

        .order-tab-chip {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 6px 12px;
          border-radius: 999px;
          border: 1px solid var(--color-border);
          background: var(--color-surface);
          color: var(--color-text-secondary);
          font-size: 0.8125rem;
          font-weight: 600;
          cursor: pointer;
          transition: all var(--transition-fast);
          white-space: nowrap;
        }

        .order-tab-chip:hover {
          background: var(--color-surface-raised);
          color: var(--color-text-primary);
          border-color: color-mix(in srgb, var(--color-accent) 30%, var(--color-border));
        }

        .order-tab-chip.is-active {
          background: var(--color-accent-light);
          color: var(--color-accent);
          border-color: var(--color-accent);
          font-weight: 700;
          box-shadow: var(--shadow-xs);
        }

        .order-tab-active-dot {
          width: 6px;
          height: 6px;
          border-radius: 999px;
          background: var(--color-accent);
          flex-shrink: 0;
        }

        .order-tab-roaster {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }

        .order-tab-roaster-logo {
          width: 18px;
          height: 18px;
          border-radius: 999px;
          object-fit: cover;
          border: 1px solid var(--color-border);
        }

        .order-tab-roaster-initials {
          width: 18px;
          height: 18px;
          border-radius: 999px;
          background: var(--color-surface-raised);
          border: 1px solid var(--color-border);
          font-size: 0.5625rem;
          font-weight: 700;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          color: var(--color-text-secondary);
          line-height: 1;
        }

        .order-tab-status {
          font-size: 0.625rem;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.04em;
          padding: 1px 6px;
          border-radius: 999px;
        }

        .order-tab-status.status-planning {
          background: var(--color-surface-raised);
          color: var(--color-text-secondary);
          border: 1px solid var(--color-border);
        }

        .order-tab-status.status-locked {
          background: var(--color-warning-bg);
          color: var(--color-warning);
          border: 1px solid color-mix(in srgb, var(--color-warning) 30%, transparent);
        }

        .order-tab-status.status-completed {
          background: var(--color-paid-bg);
          color: var(--color-paid);
          border: 1px solid color-mix(in srgb, var(--color-paid) 30%, transparent);
        }

        .order-tab-new {
          border-style: dashed;
          background: transparent;
          color: var(--color-text-muted);
        }

        .order-tab-new:hover {
          border-style: solid;
          color: var(--color-accent);
        }

        .order-tab-dot {
          font-size: 0.875rem;
          line-height: 1;
        }

        .order-tab-title {
          max-width: 180px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        /* Order Header Surface */
        .order-header-surface {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: var(--space-4);
          background: var(--color-surface);
          border: 1px solid var(--color-border);
          border-radius: var(--radius-md);
          padding: var(--space-5) var(--space-6);
          margin-bottom: var(--space-4);
          box-shadow: var(--shadow-xs);
          flex-wrap: wrap;
        }

        .order-header-primary {
          display: flex;
          align-items: center;
          gap: var(--space-4);
          min-width: 0;
          flex: 1;
        }

        .order-header-info {
          min-width: 0;
        }

        .order-header-title-row {
          display: flex;
          align-items: center;
          gap: var(--space-3);
          flex-wrap: wrap;
        }

        .order-header-title {
          font-size: 1.375rem;
          font-weight: 700;
          margin: 0;
          color: var(--color-text-primary);
          overflow-wrap: anywhere;
          word-break: break-word;
          min-width: 0;
        }

        .order-header-meta {
          display: flex;
          gap: 6px;
          align-items: center;
          font-size: 0.8125rem;
          color: var(--color-text-muted);
          margin-top: 4px;
          flex-wrap: wrap;
        }

        .status-pill {
          display: inline-flex;
          align-items: center;
          padding: 2px 8px;
          border-radius: 999px;
          font-size: 0.6875rem;
          font-weight: 700;
          letter-spacing: 0.05em;
          text-transform: uppercase;
        }

        .status-planning {
          background: var(--color-surface-raised);
          color: var(--color-text-secondary);
          border: 1px solid var(--color-border);
        }

        .status-locked {
          background: color-mix(in srgb, var(--color-warning) 16%, var(--color-surface));
          color: var(--color-warning);
        }

        .status-completed {
          background: color-mix(in srgb, var(--color-accent) 16%, var(--color-surface));
          color: var(--color-accent);
        }

        .order-header-actions {
          position: relative;
          flex-shrink: 0;
        }

        .order-actions-trigger {
          display: inline-flex;
          align-items: center;
          gap: var(--space-2);
        }

        .order-actions-dropdown {
          position: absolute;
          top: calc(100% + 6px);
          right: 0;
          z-index: var(--z-header);
          min-width: 220px;
          background: var(--color-surface);
          border: 1px solid var(--color-border);
          border-radius: var(--radius-md);
          box-shadow: var(--shadow-lg);
          padding: 6px 0;
        }

        .dropdown-label {
          padding: 6px 12px 4px;
          font-size: 0.6875rem;
          font-weight: 700;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          color: var(--color-text-muted);
        }

        .dropdown-item {
          width: 100%;
          text-align: left;
          padding: 8px 14px;
          background: transparent;
          border: none;
          font-size: 0.8125rem;
          color: var(--color-text-primary);
          cursor: pointer;
          display: flex;
          align-items: center;
          gap: 6px;
        }

        .dropdown-item:hover {
          background: var(--color-surface-raised);
        }

        .dropdown-item.is-selected {
          font-weight: 700;
          color: var(--color-accent);
        }

        .dropdown-item-danger {
          color: var(--color-unpaid);
        }

        .dropdown-divider {
          height: 1px;
          background: var(--color-border);
          margin: 4px 0;
        }

        /* Section Navigation Tabs */
        .order-section-nav {
          display: flex;
          align-items: flex-end;
          gap: var(--space-2);
          border-bottom: 1px solid var(--color-border);
          margin-bottom: var(--space-6);
          overflow-x: auto;
          overflow-y: hidden;
          scrollbar-width: none;
          -webkit-overflow-scrolling: touch;
          scroll-padding: 0 var(--space-3);
          padding: 0 var(--space-1);
        }

        .order-section-nav::-webkit-scrollbar {
          display: none;
        }

        .order-section-tab {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          flex-shrink: 0;
          min-height: 44px;
          min-width: 44px;
          padding: 12px 16px;
          background: transparent;
          border: none;
          border-bottom: 2px solid transparent;
          margin-bottom: -1px;
          color: var(--color-text-muted);
          font-size: 0.875rem;
          font-weight: 600;
          cursor: pointer;
          transition: all var(--transition-fast);
          white-space: nowrap;
          position: relative;
          z-index: 1;
          box-sizing: border-box;
        }

        .order-section-tab:hover {
          color: var(--color-text-primary);
        }

        .order-section-tab.is-active {
          color: var(--color-accent);
          border-bottom: 2px solid var(--color-accent);
          border-bottom-color: var(--color-accent);
          font-weight: 700;
        }

        .nav-counter {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          padding: 1px 6px;
          border-radius: 999px;
          background: var(--color-surface-raised);
          font-size: 0.6875rem;
          font-weight: 700;
        }

        .order-section-tab.is-active .nav-counter {
          background: var(--color-accent-light);
          color: var(--color-accent);
        }

        @media (max-width: 768px) {
          .order-tab-chip {
            min-height: 44px;
            min-width: 44px;
            box-sizing: border-box;
          }
        }

        @media (max-width: 640px) {
          .order-header-surface {
            padding: var(--space-4);
          }
          .order-header-primary {
            width: 100%;
          }
          .order-header-actions {
            width: 100%;
            margin-top: var(--space-2);
          }
          .order-actions-trigger {
            width: 100%;
            justify-content: center;
          }
        }
      `}</style>
    </div>
  );
}
