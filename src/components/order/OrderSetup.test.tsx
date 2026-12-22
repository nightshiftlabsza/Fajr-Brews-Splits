/** @vitest-environment jsdom */

import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Order, Person, Roaster, RoasterFeatureStatus } from '../../types';

const mockStoreState = {
  people: [] as Person[],
  roasters: [] as Roaster[],
  orders: [] as Order[],
  accessStatus: 'member' as 'checking' | 'member' | 'participant' | 'none' | 'error',
  roasterFeatureStatus: 'ready' as RoasterFeatureStatus,
  roasterFeatureMessage: null as string | null,
  updateOrder: vi.fn(),
  createRoaster: vi.fn(),
};

vi.mock('../../store/appStore', () => ({
  useAppStore: () => mockStoreState,
}));

import { OrderSetup } from './OrderSetup';

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: overrides.id ?? 'order-1',
    workspaceId: 'workspace-1',
    name: overrides.name ?? 'March Drop',
    orderDate: overrides.orderDate ?? '2026-03-18',
    roasterId: overrides.roasterId ?? null,
    roasterSnapshot: overrides.roasterSnapshot ?? null,
    payerId: overrides.payerId ?? 'person-1',
    payerBank: overrides.payerBank ?? { bankName: '', accountNumber: '', beneficiary: '' },
    referenceTemplate: overrides.referenceTemplate ?? 'FAJR-{ORDER}-{NAME}',
    goodsTotalZar: overrides.goodsTotalZar ?? 0,
    lots: overrides.lots ?? [],
    fees: overrides.fees ?? [],
    payments: overrides.payments ?? {},
    isArchived: overrides.isArchived ?? false,
    createdAt: overrides.createdAt ?? '2026-03-18T00:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-03-18T00:00:00.000Z',
  };
}

describe('OrderSetup roaster flow', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    mockStoreState.people = [
      {
        id: 'person-1',
        workspaceId: 'workspace-1',
        name: 'Amina',
        createdAt: '2026-03-18T00:00:00.000Z',
        updatedAt: '2026-03-18T00:00:00.000Z',
      },
    ];
    mockStoreState.roasters = [
      {
        id: 'roaster-1',
        workspaceId: 'workspace-1',
        name: 'Father Coffee',
        createdAt: '2026-03-18T00:00:00.000Z',
        updatedAt: '2026-03-18T00:00:00.000Z',
      },
    ];
    mockStoreState.orders = [makeOrder()];
    mockStoreState.accessStatus = 'member';
    mockStoreState.roasterFeatureStatus = 'ready';
    mockStoreState.roasterFeatureMessage = null;
    mockStoreState.updateOrder = vi.fn().mockResolvedValue(undefined);
    mockStoreState.createRoaster = vi.fn().mockResolvedValue({
      id: 'roaster-2',
      workspaceId: 'workspace-1',
      name: 'Rosetta',
      createdAt: '2026-03-18T00:00:00.000Z',
      updatedAt: '2026-03-18T00:00:00.000Z',
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.clearAllMocks();
  });

  it('shows saved roasters in the setup dropdown', () => {
    act(() => {
      root.render(<OrderSetup order={makeOrder()} />);
    });

    act(() => container.querySelector<HTMLInputElement>('#roaster-search')?.click());
    const options = Array.from(container.querySelectorAll('[role="option"]')).map((option) => option.textContent?.trim());
    expect(options).toContain('Father Coffee');
  });

  it('creates a new roaster inline and immediately links it to the order', async () => {
    act(() => {
      root.render(<OrderSetup order={makeOrder()} />);
    });

    act(() => container.querySelector<HTMLInputElement>('#roaster-search')?.click());
    const addButton = Array.from(container.querySelectorAll<HTMLElement>('[role="option"]'))
      .find(option => option.textContent?.trim() === "Add a roaster that isn't listed");
    expect(addButton).toBeTruthy();
    act(() => addButton?.click());

    const input = container.querySelector('#create-roaster-name') as HTMLInputElement | null;
    expect(input).toBeTruthy();

    act(() => {
      const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      valueSetter?.call(input, 'Rosetta');
      input!.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const saveButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Save roaster');
    expect(saveButton).toBeTruthy();

    await act(async () => {
      saveButton!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(mockStoreState.createRoaster).toHaveBeenCalledWith({
      name: 'Rosetta',
      logoFile: null,
    });
    expect(mockStoreState.updateOrder).toHaveBeenCalledTimes(1);
    expect(mockStoreState.updateOrder).toHaveBeenCalledWith('order-1', {
      roasterId: 'roaster-2',
      roasterSnapshot: {
        id: 'roaster-2',
        name: 'Rosetta',
        logoUrl: undefined,
      },
    });
  });

  it('shows privacy guidance instead of PIN controls', () => {
    act(() => {
      root.render(<OrderSetup order={makeOrder()} />);
    });

    expect(container.textContent).toContain('Friends in this split can see where to pay. They can edit while the order is open.');
    expect(container.textContent).not.toContain('Order PIN');
    expect(container.textContent).not.toContain('Enable PIN protection');
  });

  it('shows a graceful roaster warning when the backend migration is missing', () => {
    mockStoreState.roasterFeatureStatus = 'unavailable';
    mockStoreState.roasterFeatureMessage = 'Roaster saving is not available yet because the database migration has not been applied.';

    act(() => {
      root.render(<OrderSetup order={makeOrder()} />);
    });

    expect(container.textContent).toContain('Roaster saving is not available yet because the database migration has not been applied.');
    expect(container.textContent).not.toContain("Could not find the table 'public.roasters' in the schema cache");

    const picker = container.querySelector<HTMLInputElement>('#roaster-search');
    expect(picker?.disabled).toBe(true);
    act(() => picker?.click());
    expect(container.querySelector('[role="listbox"]')).toBeNull();
    expect(container.textContent).not.toContain('Add roaster');
  });

  it('keeps empty bank details closed and masks even short accounts', () => {
    act(() => root.render(<OrderSetup order={makeOrder()} />));
    const toggle = container.querySelector<HTMLButtonElement>('.setup-bank-toggle');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(toggle?.textContent).toContain('Add');
    expect(container.querySelector('#payer-account-number')).toBeNull();
    const bank = { bankName: 'FNB', accountNumber: '123456789', beneficiary: 'Amina' };
    act(() => root.render(<OrderSetup order={makeOrder({ payerBank: bank })} />));
    expect(toggle?.textContent).toContain('FNB •••• 6789');
    expect(toggle?.textContent).not.toContain(bank.accountNumber);
    act(() => root.render(<OrderSetup order={makeOrder({ payerBank: { ...bank, accountNumber: '1234' } })} />));
    expect(toggle?.textContent).not.toContain('1234');
    act(() => toggle?.click());
    expect(container.querySelector<HTMLInputElement>('#payer-account-number')?.value).toBe('1234');
  });

  it('keeps an empty date local and asks for a date before continuing', () => {
    const next = vi.fn();
    act(() => root.render(<OrderSetup order={makeOrder()} onContinue={next} />));
    const date = container.querySelector<HTMLInputElement>('#order-date');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(date, '');
      date?.dispatchEvent(new Event('change', { bubbles: true }));
    });
    act(() => container.querySelector<HTMLButtonElement>('.setup-footer button')?.click());
    expect(next).not.toHaveBeenCalled();
    expect(date?.getAttribute('aria-invalid')).toBe('true');
    expect(mockStoreState.updateOrder).not.toHaveBeenCalled();
  });

  it('keeps history navigation separate and blocks incomplete active orders', () => {
    const next = vi.fn();
    const order = makeOrder({ name: '' });
    act(() => root.render(<OrderSetup order={order} onContinue={next} />));
    act(() => container.querySelector<HTMLButtonElement>('.setup-footer button')?.click());
    expect(next).not.toHaveBeenCalled();
    expect(document.activeElement?.id).toBe('order-name');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Order name is required.');
    act(() => root.render(<OrderSetup order={makeOrder()} onContinue={next} />));
    act(() => container.querySelector<HTMLButtonElement>('.setup-footer button')?.click());
    expect(next).toHaveBeenCalledOnce();
    act(() => root.render(<OrderSetup order={makeOrder({ isArchived: true })} onOrderChange={vi.fn()} />));
    expect(container.querySelector('.setup-footer button')).toBeNull();
    expect(container.querySelector<HTMLInputElement>('#order-name')?.disabled).toBe(false);
  });

  it('selects by keyboard and disables search on locked orders', () => {
    act(() => root.render(<OrderSetup order={makeOrder()} />));
    const input = container.querySelector<HTMLInputElement>('#roaster-search');
    const press = (key: string) => act(() => {
      input?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });
    act(() => input?.focus());
    press('ArrowDown');
    expect(input?.getAttribute('aria-activedescendant')).toBeTruthy();
    press('Escape');
    expect(mockStoreState.updateOrder).not.toHaveBeenCalled();
    press('ArrowDown');
    press('Enter');
    expect(mockStoreState.updateOrder).toHaveBeenCalledWith('order-1', expect.objectContaining({ roasterId: 'roaster-1' }));
    act(() => root.render(<OrderSetup order={{ ...makeOrder(), status: 'locked' }} />));
    expect(input?.disabled).toBe(true);
    expect(container.querySelector<HTMLSelectElement>('#payer')?.disabled).toBe(true);
  });

  it('preserves debounced name save timer across unrelated parent re-renders', () => {
    vi.useFakeTimers();
    try {
      const order = makeOrder();
      let triggerParentRender: () => void = () => {};
      function Parent() {
        const [, setTick] = useState(0);
        triggerParentRender = () => setTick((t) => t + 1);
        return <OrderSetup order={order} />;
      }

      act(() => {
        root.render(<Parent />);
      });

      const input = container.querySelector('#order-name') as HTMLInputElement | null;
      expect(input).toBeTruthy();

      // Type a name
      act(() => {
        const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        valueSetter?.call(input, 'April Drop');
        input!.dispatchEvent(new Event('input', { bubbles: true }));
        input!.dispatchEvent(new Event('change', { bubbles: true }));
      });

      // Advance 200ms (< 450ms)
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(mockStoreState.updateOrder).not.toHaveBeenCalled();

      // Trigger unrelated parent re-render before 450ms
      act(() => {
        triggerParentRender();
      });

      // Advance another 250ms (total 450ms from keystroke)
      act(() => {
        vi.advanceTimersByTime(250);
      });

      // Should have fired at 450ms
      expect(mockStoreState.updateOrder).toHaveBeenCalledTimes(1);
      expect(mockStoreState.updateOrder).toHaveBeenCalledWith('order-1', { name: 'April Drop' });
    } finally {
      vi.useRealTimers();
    }
  });
});
