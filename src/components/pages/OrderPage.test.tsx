/** @vitest-environment jsdom */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthUser, CoffeeLot, Order, Person, Roaster, RoasterFeatureStatus } from '../../types';

const mockStoreState = {
  orders: [] as Order[],
  people: [] as Person[],
  roasters: [] as Roaster[],
  user: { id: 'user-1', email: 'user1@example.com' } as AuthUser | null,
  memberRole: 'owner' as 'owner' | 'admin' | 'member' | null,
  currentOrderId: null as string | null,
  linkedPersonId: null as string | null,
  accessStatus: 'member' as const,
  roasterFeatureStatus: 'ready' as RoasterFeatureStatus,
  roasterFeatureMessage: null as string | null,
  createOrder: vi.fn(),
  updateOrderStatus: vi.fn(),
  deleteOrder: vi.fn(),
  updateOrder: vi.fn(),
  setCurrentOrderId: vi.fn(),
  createRoaster: vi.fn(),
  addPerson: vi.fn(),
};

vi.mock('../../lib/supabase', () => ({ supabase: {} }));

vi.mock('../../store/appStore', () => ({
  useAppStore: () => mockStoreState,
}));

vi.mock('../../lib/pdf', () => ({
  generateOrderInvoicePDF: vi.fn(),
}));

import { OrderPage } from './OrderPage';

function makeValidLot(id: string, name: string): CoffeeLot {
  return {
    id,
    name,
    foreignPricePerBag: 20,
    gramsPerBag: 250,
    quantity: 1,
    shares: [{ id: `share-${id}`, personId: 'person-1', shareGrams: 250 }],
    bags: [
      {
        id: `bag-${id}`,
        splitMode: 'full',
        buyers: [{ id: `buyer-${id}`, personId: 'person-1', grams: 250 }],
      },
    ],
  };
}

function makeOrder(id: string, name: string, overrides: Partial<Order> = {}): Order {
  return {
    id,
    workspaceId: 'workspace-1',
    name,
    orderDate: '2026-03-18',
    status: overrides.status ?? 'planning',
    roasterId: overrides.roasterId ?? null,
    roasterSnapshot: overrides.roasterSnapshot ?? null,
    payerId: overrides.payerId ?? 'person-1',
    payerBank: overrides.payerBank ?? { bankName: '', accountNumber: '', beneficiary: '' },
    referenceTemplate: 'FAJR-{ORDER}-{NAME}',
    goodsTotalZar: overrides.goodsTotalZar ?? 100,
    lots: overrides.lots ?? [],
    fees: overrides.fees ?? [],
    payments: overrides.payments ?? {},
    isArchived: overrides.isArchived ?? false,
    ownerId: overrides.ownerId ?? 'user-1',
    createdAt: '2026-03-18T00:00:00.000Z',
    updatedAt: '2026-03-18T00:00:00.000Z',
  };
}

describe('OrderPage component tests', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    mockStoreState.user = { id: 'user-1', email: 'owner@example.com' };
    mockStoreState.memberRole = 'owner';
    mockStoreState.people = [
      { id: 'person-1', workspaceId: 'workspace-1', name: 'Alice', createdAt: '2026-03-18T00:00:00.000Z', updatedAt: '2026-03-18T00:00:00.000Z' },
      { id: 'person-2', workspaceId: 'workspace-1', name: 'Bilal', createdAt: '2026-03-18T00:00:00.000Z', updatedAt: '2026-03-18T00:00:00.000Z' },
    ];
    mockStoreState.roasters = [];
    mockStoreState.currentOrderId = null;
    mockStoreState.linkedPersonId = null;
    mockStoreState.createOrder = vi.fn();
    mockStoreState.updateOrderStatus = vi.fn();
    mockStoreState.deleteOrder = vi.fn().mockResolvedValue(undefined);
    mockStoreState.updateOrder = vi.fn();
    mockStoreState.setCurrentOrderId = vi.fn((id: string | null) => {
      mockStoreState.currentOrderId = id;
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('switches from the phone title and keeps one browser entry for the editor', async () => {
    mockStoreState.orders = [makeOrder('one', 'Archers'), makeOrder('two', 'April')];
    mockStoreState.currentOrderId = 'one';
    await act(async () => { root.render(<OrderPage onNavigateToHistory={vi.fn()} />); });
    const picker = container.querySelector<HTMLSelectElement>('select[aria-label="Switch order"]');
    if (!picker) throw new Error('Missing order picker');
    expect(Array.from(picker.options, option => option.value)).toEqual(expect.arrayContaining(['one', 'two', 'new']));
    const previous = window.history.state;
    window.history.replaceState({ orderId: 'one' }, '');
    const length = window.history.length;
    try {
      await act(async () => {
        picker.value = 'two';
        picker.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(container.querySelector('.order-header-title')?.textContent).toBe('April');
      expect(window.history.state.orderId).toBe('two');
      expect(window.history.length).toBe(length);
    } finally {
      window.history.replaceState(previous, '');
    }
  });

  it('keeps the same order header and navigation across setup and fees', async () => {
    mockStoreState.orders = [makeOrder('order-1', 'Archers', { lots: [makeValidLot('lot', 'Bensa')] })];
    mockStoreState.currentOrderId = 'order-1';
    await act(async () => { root.render(<OrderPage onNavigateToHistory={vi.fn()} />); });
    const header = container.querySelector('.order-header-title');
    const nav = container.querySelector('.step-tabs-nav');
    expect(header?.textContent).toBe('Archers');
    for (const step of ['setup', 'goods', 'setup']) {
      const tab = container.querySelector<HTMLButtonElement>(`[data-section="${step}"]`);
      await act(async () => { tab?.click(); });
      expect(tab?.getAttribute('aria-current')).toBe('step');
      expect(container.querySelector('.order-header-title')).toBe(header);
      expect(container.querySelector('.step-tabs-nav')).toBe(nav);
    }
  });

  it('BUG-ORD-01: auto-selects next active order when activeOrderId is archived remotely', async () => {
    const order1 = makeOrder('order-1', 'Order 1');
    const order2 = makeOrder('order-2', 'Order 2');
    mockStoreState.orders = [order1, order2];
    mockStoreState.currentOrderId = 'order-1';

    await act(async () => {
      root.render(<OrderPage onNavigateToHistory={vi.fn()} />);
    });

    expect(container.querySelector('.order-header-title')?.textContent).toBe('Order 1');

    // Simulate remote archival of order-1
    mockStoreState.orders = [
      { ...order1, status: 'archived', isArchived: true },
      order2,
    ];
    mockStoreState.currentOrderId = 'order-2';

    await act(async () => {
      root.render(<OrderPage onNavigateToHistory={vi.fn()} />);
    });

    // Instead of rendering permanent "No Active Orders", it automatically picks order-2
    expect(container.textContent).not.toContain('No Active Orders');
    expect(container.querySelector('.order-header-title')?.textContent).toBe('Order 2');
  });

  it('opens the active directory and takes an incomplete order to its missing step', async () => {
    mockStoreState.orders = [makeOrder('order-1', 'Autumn', { lots: [makeValidLot('first', 'Bensa')], goodsTotalZar: 0 })];
    mockStoreState.currentOrderId = 'order-1';
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const push = vi.spyOn(window.history, 'pushState').mockImplementation(() => {});
    await act(async () => root.render(<OrderPage listRequest={1} onNavigateToHistory={vi.fn()} />));
    const row = container.querySelector<HTMLButtonElement>('button.directory-grid');
    expect(row?.textContent).toContain('Enter costs');
    await act(async () => row?.click());
    scroll.mockRestore();
    push.mockRestore();
    expect(container.querySelector('[data-section="goods"]')?.getAttribute('aria-current')).toBe('step');
  });

  it('UX-02: the back button on phones returns to the list of active orders', async () => {
    mockStoreState.orders = [makeOrder('order-1', 'Order 1'), makeOrder('order-2', 'Order 2')];
    mockStoreState.currentOrderId = 'order-1';

    await act(async () => {
      root.render(<OrderPage onNavigateToHistory={vi.fn()} />);
    });
    expect(container.querySelector('.order-header-title')?.textContent).toBe('Order 1');

    const back = container.querySelector('[aria-label="Back to orders list"]') as HTMLButtonElement;
    await act(async () => {
      back.click();
    });

    expect(container.textContent).toContain('Choose an order to edit');
    expect(container.querySelector('.order-header-title')).toBeNull();
  });

  it('BUG-ORD-02: switches key with currentOrder.id across tabs', async () => {
    const order1 = makeOrder('order-1', 'Order 1');
    const order2 = makeOrder('order-2', 'Order 2');
    mockStoreState.orders = [order1, order2];
    mockStoreState.currentOrderId = 'order-1';

    await act(async () => {
      root.render(<OrderPage onNavigateToHistory={vi.fn()} />);
    });

    expect(container.querySelector('.order-header-title')?.textContent).toBe('Order 1');

    // Click tab for Order 2
    const tabs = Array.from(container.querySelectorAll('.order-tab-chip')) as HTMLButtonElement[];
    const order2Tab = tabs.find((t) => t.textContent?.includes('Order 2'));
    expect(order2Tab).toBeTruthy();

    await act(async () => {
      order2Tab?.click();
    });

    expect(container.querySelector('.order-header-title')?.textContent).toBe('Order 2');
  });

  it('BUG-ORD-12: falls back from invoices tab to coffees tab when switching to an empty order', async () => {
    const populatedOrder = makeOrder('order-1', 'Populated Order', {
      lots: [makeValidLot('lot-1', 'Geisha')],
      goodsTotalZar: 450,
    });
    const emptyOrder = makeOrder('order-2', 'Empty Order', {
      lots: [],
      goodsTotalZar: 0,
    });
    mockStoreState.orders = [populatedOrder, emptyOrder];
    mockStoreState.currentOrderId = 'order-1';

    await act(async () => {
      root.render(<OrderPage onNavigateToHistory={vi.fn()} />);
    });

    // Navigate to Invoices tab on order 1
    const invoiceTab = Array.from(container.querySelectorAll('.order-section-tab')).find(
      (btn) => btn.textContent?.includes('Invoices'),
    ) as HTMLButtonElement;
    expect(invoiceTab).toBeTruthy();

    await act(async () => {
      invoiceTab.click();
    });

    expect(container.querySelector('.order-section-tab.is-active')?.textContent).toContain('Invoices');

    // Switch to empty Order 2
    const tabs = Array.from(container.querySelectorAll('.order-tab-chip')) as HTMLButtonElement[];
    const emptyOrderTab = tabs.find((t) => t.textContent?.includes('Empty Order'));
    expect(emptyOrderTab).toBeTruthy();

    await act(async () => {
      emptyOrderTab?.click();
    });

    // Empty order should automatically fall back to Coffees tab without crashing
    expect(container.querySelector('.order-header-title')?.textContent).toBe('Empty Order');
    expect(container.querySelector('.order-section-tab.is-active')?.textContent).toContain('Coffees & Bags');
  });

  it('BUG-AUTH-05: allows workspace admin to manage invoices on order created by another member', async () => {
    const memberOrder = makeOrder('order-1', 'Member Order', {
      ownerId: 'user-regular-member',
      lots: [makeValidLot('lot-1', 'Yirgacheffe')],
      goodsTotalZar: 350,
    });

    mockStoreState.orders = [memberOrder];
    mockStoreState.currentOrderId = 'order-1';
    // Admin user who did not create the order
    mockStoreState.user = { id: 'user-admin', email: 'admin@example.com' };
    mockStoreState.memberRole = 'admin';

    await act(async () => {
      root.render(<OrderPage onNavigateToHistory={vi.fn()} />);
    });

    // Navigate to Invoices tab
    const invoiceTab = Array.from(container.querySelectorAll('.order-section-tab')).find(
      (btn) => btn.textContent?.includes('Invoices'),
    ) as HTMLButtonElement;
    await act(async () => {
      invoiceTab.click();
    });

    // Because user is workspace admin, isOwner is true -> viewing all invoices
    expect(container.textContent).toContain('Viewing all participant invoices for this order.');
  });

  it('BUG-AUTH-06 & 07: non-owner regular member cannot see status change or archive in actions dropdown', async () => {
    const ownerOrder = makeOrder('order-1', 'Drop A', {
      ownerId: 'user-other',
      status: 'planning',
    });
    mockStoreState.orders = [ownerOrder];
    mockStoreState.currentOrderId = 'order-1';
    mockStoreState.user = { id: 'user-regular', email: 'regular@example.com' };
    mockStoreState.memberRole = 'member';

    await act(async () => {
      root.render(<OrderPage onNavigateToHistory={vi.fn()} />);
    });

    // Open Actions dropdown
    const trigger = container.querySelector('.order-actions-trigger') as HTMLButtonElement;
    expect(trigger).toBeTruthy();
    await act(async () => {
      trigger.click();
    });

    // Non-owner member should see Copy join link and Duplicate order, but NOT status change or Archive
    expect(container.textContent).toContain('Copy join link');
    expect(container.textContent).toContain('Duplicate order');
    expect(container.textContent).not.toContain('Planning (accepting changes)');
    expect(container.textContent).not.toContain('Archive order');
  });

  it('BUG-AUTH-06 & 07: owner can see status changes and archive in actions dropdown', async () => {
    const myOrder = makeOrder('order-1', 'Drop A', {
      ownerId: 'user-1',
      status: 'planning',
    });
    mockStoreState.orders = [myOrder];
    mockStoreState.currentOrderId = 'order-1';
    mockStoreState.user = { id: 'user-1', email: 'me@example.com' };
    mockStoreState.memberRole = 'member';

    await act(async () => {
      root.render(<OrderPage onNavigateToHistory={vi.fn()} />);
    });

    // Open Actions dropdown
    const trigger = container.querySelector('.order-actions-trigger') as HTMLButtonElement;
    expect(trigger).toBeTruthy();
    await act(async () => {
      trigger.click();
    });

    // Owner should see status options and Archive order
    expect(container.textContent).toContain('Planning (accepting changes)');
    expect(container.textContent).toContain('Locked (finalizing)');
    expect(container.textContent).toContain('Archive order');
  });

  it('renders active orders switcher strip with navigation landmarks, badges, and quick new order button', async () => {
    const order1 = makeOrder('order-1', 'Order 1', {
      status: 'planning',
      roasterSnapshot: { id: 'roaster-1', name: 'Father Coffee' },
    });
    const order2 = makeOrder('order-2', 'Order 2', {
      status: 'locked',
      roasterSnapshot: null,
    });
    mockStoreState.orders = [order1, order2];
    mockStoreState.currentOrderId = 'order-1';
    mockStoreState.createOrder = vi.fn().mockResolvedValue(makeOrder('order-3', 'Order 3'));

    await act(async () => {
      root.render(<OrderPage onNavigateToHistory={vi.fn()} />);
    });

    const switcher = container.querySelector<HTMLDetailsElement>('details.active-orders-bar');
    const trigger = switcher?.querySelector('summary');
    if (!switcher || !trigger) throw new Error('Missing desktop order switcher');
    trigger.click();
    expect(switcher.open).toBe(true);
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(switcher.open).toBe(false);
    expect(document.activeElement).toBe(trigger);
    trigger.click();
    const tablist = container.querySelector('.active-orders-strip');
    expect(tablist).toBeTruthy();
    expect(tablist?.tagName).toBe('NAV');
    expect(tablist?.getAttribute('aria-label')).toBe('Active Coffee Orders');

    const tabs = Array.from(container.querySelectorAll('.order-tab-chip')) as HTMLButtonElement[];
    expect(tabs.length).toBe(3); // 2 orders + 1 "+ New Order" chip

    // First tab (active)
    const tab1 = tabs[0];
    expect(tab1.tagName).toBe('BUTTON');
    expect(tab1.getAttribute('aria-current')).toBe('true');
    expect(tab1.classList.contains('is-active')).toBe(true);
    expect(tab1.querySelector('.order-tab-active-dot')).toBeTruthy();
    expect(tab1.querySelector('.order-tab-roaster')?.getAttribute('title')).toBe('Roaster: Father Coffee');
    expect(tab1.textContent).toContain('Order 1');
    expect(tab1.textContent).toContain('Planning');

    // Second tab (inactive)
    const tab2 = tabs[1];
    expect(tab2.tagName).toBe('BUTTON');
    expect(tab2.getAttribute('aria-current')).toBeNull();
    expect(tab2.classList.contains('is-active')).toBe(false);
    expect(tab2.querySelector('.order-tab-active-dot')).toBeNull();
    expect(tab2.textContent).toContain('Order 2');
    expect(tab2.textContent).toContain('Locked');

    // Third chip is "+ New Order"
    const newOrderChip = tabs[2];
    expect(newOrderChip.classList.contains('order-tab-new')).toBe(true);
    expect(newOrderChip.textContent).toContain('+ New Order');

    await act(async () => {
      newOrderChip.click();
      await Promise.resolve();
    });

    expect(mockStoreState.createOrder).toHaveBeenCalledTimes(1);
    expect(window.history.state.orderId).toBe('order-3');
  });

  it('F3 & F4: renders section navigation tabs with navigation landmarks and >=44px touch targets', async () => {
    const order = makeOrder('order-1', 'Order 1', {
      lots: [makeValidLot('lot-1', 'Geisha')],
      goodsTotalZar: 450,
    });
    mockStoreState.orders = [order];
    mockStoreState.currentOrderId = 'order-1';

    await act(async () => {
      root.render(<OrderPage onNavigateToHistory={vi.fn()} />);
    });

    // Verify container nav accessibility semantics
    const nav = container.querySelector('.order-section-nav');
    expect(nav).toBeTruthy();
    expect(nav?.tagName).toBe('NAV');
    expect(nav?.getAttribute('aria-label')).toBe('Order sections');

    const tabs = Array.from(container.querySelectorAll('.order-section-tab')) as HTMLButtonElement[];
    expect(tabs.length).toBe(5);

    // Expected section labels in order
    const tabNames = ['1. Setup', '2. Coffees & Bags', '3. Goods & Fees', '4. Summary', 'Invoices'];
    tabs.forEach((tab, index) => {
      expect(tab.textContent).toContain(tabNames[index]);
      expect(tab.tagName).toBe('BUTTON');

      // Touch target: computed min-height >= 44px
      const style = window.getComputedStyle(tab);
      const minHeight = parseInt(style.minHeight, 10);
      expect(minHeight).toBeGreaterThanOrEqual(44);

      // Baseline flush anchor margin
      expect(style.marginBottom).toBe('-1px');
    });
  });

  it('F3: selecting Invoices tab renders button with .is-active, aria-current="true", and displays SettlementPacks section', async () => {
    const order = makeOrder('order-1', 'Order 1', {
      lots: [makeValidLot('lot-1', 'Geisha')],
      goodsTotalZar: 450,
    });
    mockStoreState.orders = [order];
    mockStoreState.currentOrderId = 'order-1';
    mockStoreState.linkedPersonId = 'person-1';

    await act(async () => {
      root.render(<OrderPage onNavigateToHistory={vi.fn()} />);
    });

    const tabs = Array.from(container.querySelectorAll('.order-section-tab')) as HTMLButtonElement[];
    const invoiceTab = tabs.find((t) => t.textContent?.includes('Invoices')) as HTMLButtonElement;
    const coffeesTab = tabs.find((t) => t.textContent?.includes('Coffees & Bags')) as HTMLButtonElement;
    expect(invoiceTab).toBeTruthy();
    expect(coffeesTab).toBeTruthy();

    // Initially on 'coffees' by default
    expect(coffeesTab.classList.contains('is-active')).toBe(true);
    expect(coffeesTab.getAttribute('aria-current')).toBe('step');
    expect(invoiceTab.classList.contains('is-active')).toBe(false);
    expect(invoiceTab.getAttribute('aria-current')).toBeNull();
    expect(container.querySelector('.settlement-packs-section')).toBeNull();

    // Switch to Invoices tab
    await act(async () => {
      invoiceTab.click();
    });

    // Active state transferred to Invoices
    expect(invoiceTab.classList.contains('is-active')).toBe(true);
    expect(invoiceTab.getAttribute('aria-current')).toBe('step');

    // Deactivated state on other tabs
    expect(coffeesTab.classList.contains('is-active')).toBe(false);
    expect(coffeesTab.getAttribute('aria-current')).toBeNull();

    // SettlementPacks rendered in stage
    const settlementSection = container.querySelector('.settlement-packs-section');
    expect(settlementSection).toBeTruthy();
    expect(settlementSection?.textContent).toContain('Participant Invoices & Payments');
    expect(settlementSection?.textContent).toContain('Viewing all participant invoices for this order.');
    expect(settlementSection?.textContent).toContain('Total amount due');
    expect(settlementSection?.textContent).toContain('R450.00');
  });

  it('F3: selecting Invoices tab on incomplete order displays calculation warning alert', async () => {
    // Order with 0 lots and 0 goodsTotalZar cannot produce valid settlement calculation
    const incompleteOrder = makeOrder('order-1', 'Incomplete Order', {
      lots: [makeValidLot('lot-1', 'Lot 1')],
      goodsTotalZar: 0, // Goods total 0 triggers invalid calculation
    });
    mockStoreState.orders = [incompleteOrder];
    mockStoreState.currentOrderId = 'order-1';

    await act(async () => {
      root.render(<OrderPage onNavigateToHistory={vi.fn()} />);
    });

    const invoiceTab = Array.from(container.querySelectorAll('.order-section-tab')).find(
      (t) => t.textContent?.includes('Invoices'),
    ) as HTMLButtonElement;
    expect(invoiceTab).toBeTruthy();
    expect(invoiceTab.getAttribute('aria-disabled')).toBe('true');
    expect(invoiceTab.querySelector('.is-lock')).toBeTruthy();

    await act(async () => {
      invoiceTab.click();
    });

    // Locked steps never silently ignore a click: shows reason
    const reasonId = invoiceTab.getAttribute('aria-describedby');
    expect(reasonId).toBeTruthy();
    expect(container.querySelector(`#${reasonId}`)?.textContent).toContain('Enter goods total first');
  });

  it('F4: automatically scrolls active section tab into view on section change', async () => {
    const originalScrollIntoView = window.HTMLElement.prototype.scrollIntoView;
    const scrollIntoViewMock = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;

    try {
      const order = makeOrder('order-1', 'Order 1', {
        lots: [makeValidLot('lot-1', 'Geisha')],
        goodsTotalZar: 450,
      });
      mockStoreState.orders = [order];
      mockStoreState.currentOrderId = 'order-1';

      await act(async () => {
        root.render(<OrderPage onNavigateToHistory={vi.fn()} />);
      });

      const invoiceTab = Array.from(container.querySelectorAll('.order-section-tab')).find(
        (t) => t.textContent?.includes('Invoices'),
      ) as HTMLButtonElement;
      expect(invoiceTab).toBeTruthy();

      scrollIntoViewMock.mockClear();

      await act(async () => {
        invoiceTab.click();
      });

      expect(scrollIntoViewMock).toHaveBeenCalled();
      expect(scrollIntoViewMock).toHaveBeenCalledWith(
        expect.objectContaining({
          block: 'nearest',
          inline: 'center',
        }),
      );
    } finally {
      window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  describe('Delete Order', () => {
    async function openDeleteModal() {
      await act(async () => {
        (container.querySelector('.order-actions-trigger') as HTMLButtonElement).click();
      });
      const item = Array.from(container.querySelectorAll('.dropdown-item')).find(
        (el) => el.textContent?.toLowerCase().includes('delete order'),
      ) as HTMLButtonElement | undefined;
      expect(item).toBeTruthy();
      await act(async () => {
        item?.click();
      });
    }

    function modalButton(label: string): HTMLButtonElement {
      const button = Array.from(document.querySelectorAll('button')).find(
        (el) => el.textContent?.trim().toLowerCase() === label.toLowerCase() && !el.classList.contains('dropdown-item'),
      );
      expect(button).toBeTruthy();
      return button as HTMLButtonElement;
    }

    it('is shown to the owner and hidden from a plain member', async () => {
      mockStoreState.orders = [makeOrder('order-1', 'Drop A', { ownerId: 'user-other' })];
      mockStoreState.currentOrderId = 'order-1';
      mockStoreState.user = { id: 'user-regular', email: 'regular@example.com' };
      mockStoreState.memberRole = 'member';

      await act(async () => {
        root.render(<OrderPage onNavigateToHistory={vi.fn()} />);
      });
      await act(async () => {
        (container.querySelector('.order-actions-trigger') as HTMLButtonElement).click();
      });
      expect(container.textContent).not.toContain('Delete order');

      mockStoreState.memberRole = 'admin';
      await act(async () => {
        root.render(<OrderPage onNavigateToHistory={vi.fn()} />);
      });
      expect(container.textContent).toContain('Delete order');
    });

    it('cancel leaves the order alone and confirm deletes it, selecting the next order', async () => {
      mockStoreState.orders = [makeOrder('order-1', 'Order 1'), makeOrder('order-2', 'Order 2')];
      mockStoreState.currentOrderId = 'order-1';
      mockStoreState.deleteOrder = vi.fn().mockImplementation(async (id: string) => {
        mockStoreState.orders = mockStoreState.orders.filter((o) => o.id !== id);
      });

      await act(async () => {
        root.render(<OrderPage onNavigateToHistory={vi.fn()} />);
      });
      await openDeleteModal();
      expect(document.body.textContent).toContain('Delete "Order 1"?');

      await act(async () => {
        modalButton('Cancel').click();
      });
      expect(mockStoreState.deleteOrder).not.toHaveBeenCalled();

      await openDeleteModal();
      await act(async () => {
        modalButton('Delete order').click();
      });
      expect(mockStoreState.deleteOrder).toHaveBeenCalledWith('order-1');
      expect(container.querySelector('.order-header-title')?.textContent).toBe('Order 2');
    });

    it('warns about recorded payments only when there are some', async () => {
      mockStoreState.orders = [
        makeOrder('order-1', 'Paid Order', {
          payments: {
            'person-1': { status: 'paid', amountPaid: 100 },
            'person-2': { status: 'unpaid' },
          },
        }),
      ];
      mockStoreState.currentOrderId = 'order-1';

      await act(async () => {
        root.render(<OrderPage onNavigateToHistory={vi.fn()} />);
      });
      await openDeleteModal();
      expect(document.body.textContent).toContain('1 recorded payment will be lost too.');
      await act(async () => {
        modalButton('Cancel').click();
      });

      mockStoreState.orders = [makeOrder('order-1', 'Paid Order')];
      await act(async () => {
        root.render(<OrderPage onNavigateToHistory={vi.fn()} />);
      });
      await openDeleteModal();
      expect(document.body.textContent).not.toContain('will be lost too');
    });

    it('shows the error when deleting fails', async () => {
      mockStoreState.orders = [makeOrder('order-1', 'Order 1')];
      mockStoreState.currentOrderId = 'order-1';
      mockStoreState.deleteOrder = vi.fn().mockRejectedValue(new Error('permission denied'));

      await act(async () => {
        root.render(<OrderPage onNavigateToHistory={vi.fn()} />);
      });
      await openDeleteModal();
      await act(async () => {
        modalButton('Delete order').click();
      });
      expect(container.querySelector('.alert-error')?.textContent).toBe('permission denied');
      expect(container.querySelector('.order-header-title')?.textContent).toBe('Order 1');
    });
  });
});

