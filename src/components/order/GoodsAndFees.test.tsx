/** @vitest-environment jsdom */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { order1, people1 } from '../../lib/testData/pdfScenarios';
import type { Order } from '../../types';
import { GoodsAndFees } from './GoodsAndFees';

const updateOrder = vi.fn();
vi.mock('../../store/appStore', () => ({
  useAppStore: () => ({ people: people1, linkedPersonId: 'p2', updateOrder }),
}));

describe('GoodsAndFees', () => {
  let host: HTMLDivElement;
  let root: Root;
  const order: Order = {
    ...order1, status: 'planning', isArchived: false, goodsTotalZar: 0,
    fees: [{ id: 'shipping', label: 'Shipping', amountZar: 45, allocationType: 'fixed_shared' }],
  };

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    updateOrder.mockReset();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  function enter(selector: string, value: string) {
    const input = host.querySelector<HTMLInputElement>(selector);
    if (!input) throw new Error(selector);
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  it('previews rand costs and saves once when blur and navigation coincide', async () => {
    let commit: (() => Promise<void>) | null = null;
    const next = vi.fn();
    act(() => root.render(<GoodsAndFees order={order} onContinue={next} registerCommit={fn => { commit = fn; }} />));
    const button = host.querySelector<HTMLButtonElement>('.entry-actions button');
    expect(button?.disabled).toBe(true);
    enter('#order-goods-total-zar', '1 250,50');
    expect(host.querySelector('.order-sum > strong')?.textContent).toBe('R1,295.50');
    expect(button?.disabled).toBe(false);
    await act(async () => {
      host.querySelector('input')?.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      await commit?.();
    });
    expect(updateOrder).toHaveBeenCalledTimes(1);
    expect(updateOrder).toHaveBeenCalledWith(order.id, { goodsTotalZar: 1250.5 });
    act(() => button?.click());
    expect(next).toHaveBeenCalledOnce();
  });

  it('opens an existing fee in place, validates it and retries a failed save', async () => {
    act(() => root.render(<GoodsAndFees order={order} />));
    act(() => host.querySelector<HTMLButtonElement>('button.fee-line')?.click());
    expect(host.querySelector<HTMLInputElement>('input:checked')?.value).toBe('equal_per_person');
    enter('#fee-amount-input', '0');
    const submit = () => host.querySelector<HTMLButtonElement>('button[type=submit]')?.click();
    await act(async () => submit());
    expect(host.querySelector('[role=alert]')?.textContent).toContain('greater than zero');
    expect(updateOrder).not.toHaveBeenCalled();
    enter('#fee-amount-input', '75');
    act(() => host.querySelector<HTMLInputElement>('[value=proportional_by_value]')?.click());
    updateOrder.mockRejectedValueOnce(new Error('offline'));
    await act(async () => submit());
    expect(host.querySelector('[role=alert]')?.textContent).toContain('Could not save');
    await act(async () => submit());
    expect(updateOrder).toHaveBeenLastCalledWith(order.id, {
      fees: [{ ...order.fees[0], amountZar: 75, allocationType: 'proportional_by_value' }],
    });
    expect(host.querySelector('form')).toBeNull();
  });

  it('offers only the linked person for personal fees on a shared plan', () => {
    act(() => root.render(<GoodsAndFees order={{ ...order, sharedPlan: true }} />));
    act(() => host.querySelector<HTMLButtonElement>('.entry-heading button')?.click());
    act(() => host.querySelector<HTMLInputElement>('[value=specific_person]')?.click());
    expect(Array.from(host.querySelectorAll('option'), option => option.value)).toEqual(['', 'p2']);
  });

  it('keeps locked fees readable without offering edits', () => {
    act(() => root.render(<GoodsAndFees order={{ ...order, status: 'locked' }} />));
    expect(host.querySelector<HTMLInputElement>('#order-goods-total-zar')?.disabled).toBe(true);
    expect(host.querySelector('.fee-line')?.textContent).toContain('Shipping');
    expect(host.querySelector('button')).toBeNull();
  });
});
