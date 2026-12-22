/** @vitest-environment jsdom */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import type { Bag, Order, Person } from '../../types';

const mockStoreState = {
  linkedPersonId: null as string | null,
  people: [] as Person[],
  addPerson: vi.fn(),
  updateOrder: vi.fn(),
};

vi.mock('../../lib/supabase', () => ({ supabase: {} }));

vi.mock('../../store/appStore', () => ({
  useAppStore: Object.assign(
    () => mockStoreState,
    {
      getState: vi.fn(),
      setState: vi.fn(),
    },
  ),
}));

import { CoffeeLotsSection } from './CoffeeLotsSection';

const people: Person[] = [
  {
    id: 'person-1',
    workspaceId: 'workspace-1',
    name: 'Alice',
    createdAt: '2026-03-18T00:00:00.000Z',
    updatedAt: '2026-03-18T00:00:00.000Z',
  },
  {
    id: 'person-2',
    workspaceId: 'workspace-1',
    name: 'Bilal',
    createdAt: '2026-03-18T00:00:00.000Z',
    updatedAt: '2026-03-18T00:00:00.000Z',
  },
  {
    id: 'person-3',
    workspaceId: 'workspace-1',
    name: 'Cara',
    createdAt: '2026-03-18T00:00:00.000Z',
    updatedAt: '2026-03-18T00:00:00.000Z',
  },
];

function makeOrder(lots: Order['lots']): Order {
  return {
    id: 'order-1',
    workspaceId: 'workspace-1',
    name: 'March Drop',
    orderDate: '2026-03-18',
    roasterId: null,
    roasterSnapshot: null,
    payerId: 'person-1',
    payerBank: { bankName: '', accountNumber: '', beneficiary: '' },
    referenceTemplate: 'FAJR-{ORDER}-{NAME}',
    goodsTotalZar: 0,
    lots,
    fees: [],
    payments: {},
    isArchived: false,
    createdAt: '2026-03-18T00:00:00.000Z',
    updatedAt: '2026-03-18T00:00:00.000Z',
  };
}

function makeLot(orderLotOverrides: Partial<Order['lots'][number]> = {}): Order['lots'][number] {
  return {
    id: orderLotOverrides.id || 'lot-1',
    name: orderLotOverrides.name || 'Kenya AA',
    foreignPricePerBag: orderLotOverrides.foreignPricePerBag ?? 18.5,
    gramsPerBag: orderLotOverrides.gramsPerBag ?? 250,
    quantity: orderLotOverrides.quantity ?? 1,
    shares: orderLotOverrides.shares ?? [{ id: 'share-1', personId: 'person-1', shareGrams: 250, bagIndex: 0 }],
    bags: orderLotOverrides.bags ?? [
      {
        id: 'bag-0',
        splitMode: 'full',
        buyers: [{ id: 'buyer-1', personId: 'person-1', grams: 250 }],
      },
    ],
    bagAllocations: orderLotOverrides.bagAllocations ?? [
      {
        id: 'bag-0',
        bagIndex: 0,
        mode: 'single',
        participants: [{ id: 'bp-1', personId: 'person-1', shareGrams: 250, sourceShareId: 'share-1' }],
      },
    ],
  };
}

function CoffeeLotsHarness({ initialOrder }: { initialOrder: Order }) {
  const [order, setOrder] = useState(initialOrder);

  return (
    <CoffeeLotsSection
      order={order}
      onOrderChange={(patch: Partial<Order>) => {
        mockStoreState.updateOrder(order.id, patch);
        setOrder((current) => ({ ...current, ...patch }));
      }}
    />
  );
}

function clickButtonByText(container: HTMLElement, label: string, within?: Element) {
  const scope = within ?? container;
  const button = Array.from(scope.querySelectorAll('button')).find((candidate) => candidate.textContent?.trim() === label);
  if (!button) {
    throw new Error(`Could not find button with label "${label}".`);
  }

  act(() => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('CoffeeLotsSection', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    mockStoreState.people = people;
    mockStoreState.linkedPersonId = null;
    mockStoreState.addPerson = vi.fn();
    mockStoreState.updateOrder = vi.fn().mockResolvedValue(undefined);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('shows only the linked member’s planning estimate and updates it before rand costs are known', () => {
    const order = { ...makeOrder([makeLot()]), listCurrency: 'AED' };
    const render = (current: Order) => act(() => root.render(<CoffeeLotsSection order={current} />));
    render(order);
    expect(container.textContent).not.toContain('Your coffee estimate');
    mockStoreState.linkedPersonId = 'person-1';
    render(order);
    expect(container.textContent).toContain('Your coffee estimate: AED 18.50');
    render({ ...order, lots: [makeLot({ bags: [{ id: 'split', splitMode: 'custom', buyers: [
      { id: 'a', personId: 'person-1', grams: 100 },
      { id: 'b', personId: 'person-2', grams: 150 },
    ] }] })] });
    expect(container.textContent).toContain('Your coffee estimate: AED 7.40');
    render({ ...order, status: 'locked' });
    expect(container.textContent).not.toContain('Your coffee estimate');
  });

  it('labels missing currency and distinguishes a partial estimate from a pending one', () => {
    mockStoreState.linkedPersonId = 'person-1';
    const unfinished = makeLot({ id: 'unfinished', foreignPricePerBag: 0 });
    act(() => root.render(<CoffeeLotsSection order={makeOrder([makeLot(), unfinished])} />));
    const status = container.querySelector('.coffee-estimate');
    expect(status?.textContent).toContain('Your coffee estimate: 18.50');
    expect(status?.textContent).toContain('Currency not set');
    expect(status?.textContent).toContain('Excludes unfinished bags and fees');
    act(() => root.render(<CoffeeLotsSection order={makeOrder([unfinished])} />));
    expect(status?.textContent).toContain('waiting for complete prices and splits');
    expect(status?.querySelector('strong')).toBeNull();
  });

  it.each(['.coffee-info strong', '.coffee-meta'])('opens price and weight directly from %s', (selector) => {
    const lot = makeLot({ name: 'Kenya AA', foreignPricePerBag: 68, gramsPerBag: 200 });
    act(() => root.render(<CoffeeLotsHarness initialOrder={makeOrder([lot])} />));
    act(() => container.querySelector<HTMLElement>(selector)?.click());
    expect(container.querySelector<HTMLInputElement>('#coffee-price-input')?.value).toBe('68');
    expect(container.querySelector<HTMLInputElement>('#coffee-grams-input')?.value).toBe('200');
  });

  it('shows only the linked member’s planning estimate and updates it before rand costs are known', () => {
    const order = { ...makeOrder([makeLot()]), listCurrency: 'AED' };
    const render = (current: Order) => act(() => root.render(<CoffeeLotsSection order={current} />));
    render(order);
    expect(container.textContent).not.toContain('Your coffee estimate');
    mockStoreState.linkedPersonId = 'person-1';
    render(order);
    expect(container.textContent).toContain('Your coffee estimate: AED 18.50');
    render({ ...order, lots: [makeLot({ bags: [{ id: 'split', splitMode: 'custom', buyers: [
      { id: 'a', personId: 'person-1', grams: 100 },
      { id: 'b', personId: 'person-2', grams: 150 },
    ] }] })] });
    expect(container.textContent).toContain('Your coffee estimate: AED 7.40');
    render({ ...order, status: 'locked' });
    expect(container.textContent).not.toContain('Your coffee estimate');
  });

  it('labels missing currency and distinguishes a partial estimate from a pending one', () => {
    mockStoreState.linkedPersonId = 'person-1';
    const unfinished = makeLot({ id: 'unfinished', foreignPricePerBag: 0 });
    act(() => root.render(<CoffeeLotsSection order={makeOrder([makeLot(), unfinished])} />));
    const status = container.querySelector('.coffee-estimate');
    expect(status?.textContent).toContain('Your coffee estimate: 18.50');
    expect(status?.textContent).toContain('Currency not set');
    expect(status?.textContent).toContain('Excludes unfinished bags and fees');
    act(() => root.render(<CoffeeLotsSection order={makeOrder([unfinished])} />));
    expect(status?.textContent).toContain('waiting for complete prices and splits');
    expect(status?.querySelector('strong')).toBeNull();
  });

  it('renders coffee lots with inline allocation', () => {
    act(() => {
      root.render(<CoffeeLotsHarness initialOrder={makeOrder([
        makeLot({
          id: 'lot-1',
          name: 'Kenya AA',
          bags: [{ id: 'bag-1', splitMode: 'full', buyers: [{ id: 'b-1', personId: 'person-1', grams: 250 }] }],
        }),
      ])} />);
    });

    expect(container.textContent).toContain('Kenya AA');
    expect(container.querySelector('.coffee-people')?.textContent).toBe('Alice');
    expect(container.querySelector('.coffee-status')?.textContent).toContain('1 person');
    expect(container.querySelector('.coffee-share')).toBeNull();
    act(() => container.querySelector<HTMLButtonElement>('.coffee-toggle')?.click());
    expect(container.querySelector('.coffee-share')?.textContent).toBe('Alice250 g');
    expect(container.textContent).not.toContain('Bag 1');
    expect(container.textContent).not.toContain('Ready');
  });

  it('shows all names before expansion and opens the invalid split directly', () => {
    const lot = makeLot({ bags: [{
      id: 'bag-1', splitMode: 'custom', buyers: [
        { id: 'a', personId: 'person-1', grams: 125 },
        { id: 'b', personId: 'person-2', grams: 100 },
      ],
    }] });
    act(() => root.render(<CoffeeLotsHarness initialOrder={makeOrder([lot])} />));
    expect(container.querySelector('.coffee-people')?.textContent).toBe('Alice, Bilal');
    expect(container.querySelector('.coffee-status')).toBeNull();
    clickButtonByText(container, '25 g remaining');
    expect(container.querySelector('.fb-bag-assign-panel')).toBeTruthy();
    expect(container.querySelector('.coffee-people')).toBeNull();
  });

  it('assigns unassigned coffee via bag assign panel', () => {
    act(() => {
      root.render(<CoffeeLotsHarness initialOrder={makeOrder([
        makeLot({
          id: 'lot-1',
          name: 'Kenya AA',
          bags: [{ id: 'bag-1', splitMode: 'unassigned', buyers: [] }],
        }),
      ])} />);
    });

    expect(container.textContent).toContain('Assign people');
    clickButtonByText(container, 'Assign people');

    expect(container.textContent).toContain('Bilal');
    const bilalRow = Array.from(container.querySelectorAll('.fb-assign-person-row')).find((r) =>
      r.textContent?.includes('Bilal')
    ) as HTMLElement;
    expect(bilalRow).toBeTruthy();

    act(() => {
      bilalRow.click();
    });

    clickButtonByText(container, 'Done');

    expect(mockStoreState.updateOrder).toHaveBeenCalled();
  });

  it('opens new coffee lot form when + Add Coffee is clicked', () => {
    act(() => {
      root.render(<CoffeeLotsHarness initialOrder={makeOrder([])} />);
    });

    expect(container.textContent).toContain('No coffees added yet');
    clickButtonByText(container, 'Add coffee');

    expect(container.textContent).toContain('New Coffee');
  });

  it('renders disabled Next button with unassigned hint when bags are not yet allocated', () => {
    const onContinue = vi.fn();
    act(() => {
      root.render(
        <CoffeeLotsSection
          order={makeOrder([
            makeLot({
              id: 'lot-1',
              name: 'Kenya AA',
              bags: [{ id: 'bag-1', splitMode: 'unassigned', buyers: [] }],
            }),
          ])}
          onContinue={onContinue}
        />
      );
    });

    expect(container.textContent).toContain('1 bag needs a buyer');
    const exportButton = Array.from(container.querySelectorAll('button')).find(btn => btn.textContent === 'Excel for roaster');
    expect(exportButton?.disabled).toBe(false);
    const nextBtn = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Next: Goods & fees')
    );
    expect(nextBtn).toBeTruthy();
    expect(nextBtn?.disabled).toBe(true);

    if (nextBtn) {
      act(() => {
        nextBtn.click();
      });
    }
    expect(onContinue).not.toHaveBeenCalled();
  });

  it('renders enabled Next button when all bags are allocated and triggers onContinue', () => {
    const onContinue = vi.fn();
    act(() => {
      root.render(
        <CoffeeLotsSection
          order={makeOrder([
            makeLot({
              id: 'lot-1',
              name: 'Kenya AA',
              bags: [{ id: 'bag-1', splitMode: 'full', buyers: [{ id: 'b-1', personId: 'person-1', grams: 250 }] }],
            }),
            makeLot({
              id: 'lot-2',
              name: 'Pastel Hour',
              bags: [
                {
                  id: 'bag-2',
                  splitMode: 'equal',
                  buyers: [
                    { id: 'b-2', personId: 'person-1', grams: 125 },
                    { id: 'b-3', personId: 'person-2', grams: 125 },
                  ],
                },
              ],
            }),
          ])}
          onContinue={onContinue}
        />
      );
    });

    const nextBtn = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Next: Goods & fees')
    );
    expect(nextBtn).toBeTruthy();
    expect(nextBtn?.disabled).toBe(false);
    expect(container.textContent).not.toContain('needs a buyer');

    act(() => {
      nextBtn?.click();
    });

    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it('does not render bottom Next button when no coffee lots exist', () => {
    const onContinue = vi.fn();
    act(() => {
      root.render(
        <CoffeeLotsSection
          order={makeOrder([])}
          onContinue={onContinue}
        />
      );
    });

    const nextBtn = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Next: Goods & fees')
    );
    expect(nextBtn).toBeUndefined();
  });

  it('formats foreign price per bag with order listCurrency', () => {
    const testOrder = {
      ...makeOrder([
        makeLot({
          id: 'lot-1',
          name: 'Kenya AA',
          foreignPricePerBag: 21.5,
          gramsPerBag: 250,
        }),
      ]),
      listCurrency: 'GBP',
    };

    act(() => {
      root.render(<CoffeeLotsSection order={testOrder} />);
    });

    expect(container.textContent).toContain('1 × 250 g · £21.50');
  });

  it('copies Bag 1 assignment when clicking "Same as Bag 1"', () => {
    act(() => {
      root.render(
        <CoffeeLotsHarness
          initialOrder={makeOrder([
            makeLot({
              id: 'lot-1',
              name: 'Kenya AA',
              bags: [
                {
                  id: 'bag-1',
                  splitMode: 'full',
                  buyers: [{ id: 'b-1', personId: 'person-1', grams: 250 }],
                },
                {
                  id: 'bag-2',
                  splitMode: 'unassigned',
                  buyers: [],
                },
              ],
            }),
          ])}
        />
      );
    });

    act(() => container.querySelector<HTMLButtonElement>('.coffee-toggle')?.click());
    const copyBtn = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Same as Bag 1')
    );
    expect(copyBtn).toBeTruthy();

    act(() => {
      copyBtn?.click();
    });

    expect(mockStoreState.updateOrder).toHaveBeenCalled();
  });

  it('prompts confirm modal when removing an assigned bag', () => {
    act(() => {
      root.render(
        <CoffeeLotsHarness
          initialOrder={makeOrder([
            makeLot({
              id: 'lot-1',
              name: 'Kenya AA',
              bags: [
                {
                  id: 'bag-1',
                  splitMode: 'full',
                  buyers: [{ id: 'b-1', personId: 'person-1', grams: 250 }],
                },
                {
                  id: 'bag-2',
                  splitMode: 'full',
                  buyers: [{ id: 'b-2', personId: 'person-2', grams: 250 }],
                },
              ],
            }),
          ])}
        />
      );
    });

    act(() => container.querySelector<HTMLButtonElement>('.coffee-toggle')?.click());
    const removeBtns = container.querySelectorAll('.fb-bag-remove-btn');
    expect(removeBtns.length).toBe(2);

    act(() => {
      (removeBtns[1] as HTMLButtonElement).click();
    });

    expect(document.body.textContent).toContain('Remove Bag 2?');
    expect(document.body.textContent).toContain('Anyone assigned to it will lose their share');
  });
});
