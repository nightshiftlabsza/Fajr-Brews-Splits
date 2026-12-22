/** @vitest-environment jsdom */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CoffeeLot, Order } from '../../types';

const saveCoffeeStickerDetails = vi.fn();
const mockStoreState = { roasters: [], saveCoffeeStickerDetails };
vi.mock('../../store/appStore', () => ({
  useAppStore: (selector: (state: typeof mockStoreState) => unknown) => selector(mockStoreState),
}));

const renderStickerPng = vi.fn();
vi.mock('../../lib/stickerRender', () => ({ renderStickerPng: (...args: unknown[]) => renderStickerPng(...args) }));

import { StickerSheet } from './StickerSheet';

function lot(overrides: Partial<CoffeeLot> = {}): CoffeeLot {
  return {
    id: 'lot-1', name: 'Cream Donut', foreignPricePerBag: 20, gramsPerBag: 250, quantity: 1, shares: [],
    country: 'Colombia', variety: 'Caturra Chiroso', process: 'Yeast Inoculated Natural',
    tastingNotes: ['Cherry Filled Doughnut', 'Vanilla'], ...overrides,
  };
}

function order(overrides: Partial<Order> = {}, lots: CoffeeLot[] = [lot()]): Order {
  return {
    id: 'order-1', workspaceId: 'w', name: 'Drop', orderDate: '2026-12-01', roasterId: null,
    roasterSnapshot: { name: 'Dak Coffee Roasters' }, payerId: null,
    payerBank: { bankName: '', accountNumber: '', beneficiary: '' }, referenceTemplate: '', goodsTotalZar: 0,
    lots, fees: [], payments: {}, isArchived: false, status: 'locked', createdAt: '', updatedAt: '', ...overrides,
  } as Order;
}

let container: HTMLDivElement;
let root: Root;

const onClose = vi.fn();

async function mount(o: Order, which: CoffeeLot = o.lots[0]) {
  await act(async () => { root.render(<StickerSheet order={o} lot={which} onClose={onClose} />); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 250)); });
}

function button(text: string): HTMLButtonElement {
  const found = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === text);
  if (!found) throw new Error(`No button "${text}"`);
  return found as HTMLButtonElement;
}

function dateInput(): HTMLInputElement {
  return document.getElementById('sticker-roast-date') as HTMLInputElement;
}

function setNavigator(values: { share?: unknown; canShare?: unknown }) {
  Object.defineProperty(navigator, 'share', { value: values.share, configurable: true, writable: true });
  Object.defineProperty(navigator, 'canShare', { value: values.canShare, configurable: true, writable: true });
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
});

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  onClose.mockReset();
  saveCoffeeStickerDetails.mockReset().mockResolvedValue(undefined);
  renderStickerPng.mockReset().mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
  localStorage.clear();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  setNavigator({});
  vi.restoreAllMocks();
});

describe('StickerSheet', () => {
  it('opens on today when no roast date is saved, and on the saved date when there is one', async () => {
    await mount(order());
    expect(dateInput().value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    act(() => root.unmount());
    root = createRoot(container);
    await mount(order({}, [lot({ roastDate: '2026-12-10' })]));
    expect(dateInput().value).toBe('2026-12-10');
  });

  it('sets today when Today is pressed', async () => {
    await mount(order({}, [lot({ roastDate: '2020-01-01' })]));
    expect(dateInput().value).toBe('2020-01-01');
    await act(async () => { button('Today').click(); });
    expect(dateInput().value).not.toBe('2020-01-01');
  });

  it('copies the date from the last coffee that has one', async () => {
    const first = lot({ id: 'a', roastDate: '2026-12-05' });
    const second = lot({ id: 'b', name: 'Second' });
    await mount(order({}, [first, second]), second);
    await act(async () => { button('Same as the last coffee').click(); });
    expect(dateInput().value).toBe('2026-12-05');
  });

  it('tells how many doses a bag makes', async () => {
    await mount(order());
    expect(document.body.textContent).toContain('A 250 g bag is about 13 doses. Ask for that many copies in the Niimbot app.');
  });

  it('shares the picture and saves the details to the coffee on a locked order', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    setNavigator({ share, canShare: () => true });
    await mount(order());
    await act(async () => { button('Share to Niimbot app').click(); });
    expect(share).toHaveBeenCalledTimes(1);
    expect(share.mock.calls[0][0].files[0]).toMatchObject({ name: 'cream-donut.png', type: 'image/png' });
    expect(saveCoffeeStickerDetails).toHaveBeenCalledWith('order-1', 'lot-1', expect.objectContaining({
      country: 'Colombia', variety: 'Caturra Chiroso', tastingNotes: ['Cherry Filled Doughnut', 'Vanilla'],
      roastDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    }));
  });

  it('downloads the picture when the device cannot share files, and says so', async () => {
    setNavigator({});
    URL.createObjectURL = vi.fn(() => 'blob:picture');
    await mount(order());
    expect(document.body.textContent).toContain('This device cannot share straight to an app');
    await act(async () => { button('Share to Niimbot app').click(); });
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('the picture was saved instead');
  });

  it('does not save a roast date that has not changed', async () => {
    setNavigator({});
    await mount(order({}, [lot({ roastDate: '2026-12-10' })]));
    await act(async () => { button('Save picture').click(); });
    expect(saveCoffeeStickerDetails).not.toHaveBeenCalled();
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1);
  });

  it('shares without saving when the person cannot edit the order, and says so', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    setNavigator({ share, canShare: () => true });
    await mount(order({ participantView: true, sharedPlan: true, status: 'locked' }));
    expect(document.body.textContent).toContain("Changes here aren't saved.");
    await act(async () => { button('Share to Niimbot app').click(); });
    expect(share).toHaveBeenCalledTimes(1);
    expect(saveCoffeeStickerDetails).not.toHaveBeenCalled();
  });

  it('still hands over the picture and reports it when saving the details fails', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    setNavigator({ share, canShare: () => true });
    saveCoffeeStickerDetails.mockRejectedValue(new Error('offline'));
    await mount(order());
    await act(async () => { button('Share to Niimbot app').click(); });
    expect(share).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('We could not save these details to the coffee');
  });

  it('remembers the label size and draws with it', async () => {
    await mount(order());
    const wide = document.body.querySelector<HTMLInputElement>('input[value="50x30"]');
    await act(async () => { wide?.click(); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 250)); });
    expect(localStorage.getItem('fb_sticker_size')).toBe('50x30');
    expect(renderStickerPng).toHaveBeenLastCalledWith(expect.objectContaining({ coffeeName: 'Cream Donut', roasterName: 'Dak Coffee Roasters', doseGrams: 18 }), '50x30');
  });

  it('does not hand over the old picture while an edit is still being drawn', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    setNavigator({ share, canShare: () => true });
    await mount(order({}, [lot({ roastDate: '2020-01-01' })]));
    await act(async () => { button('Today').click(); });
    expect(button('Share to Niimbot app').disabled).toBe(true);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 250)); });
    expect(button('Share to Niimbot app').disabled).toBe(false);
  });

  it('keeps an edit when the sheet is closed without sharing', async () => {
    await mount(order({}, [lot({ roastDate: '2020-01-01' })]));
    await act(async () => { button('Today').click(); });
    await act(async () => { document.body.querySelector<HTMLButtonElement>('[aria-label="Close sheet"]')?.click(); });
    expect(saveCoffeeStickerDetails).toHaveBeenCalledWith('order-1', 'lot-1', expect.objectContaining({ roastDate: dateInput().value }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not save the suggested date when the sheet is only opened and closed', async () => {
    await mount(order());
    await act(async () => { document.body.querySelector<HTMLButtonElement>('[aria-label="Close sheet"]')?.click(); });
    expect(saveCoffeeStickerDetails).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('stays open once when an edit cannot be saved, then lets the person leave', async () => {
    saveCoffeeStickerDetails.mockRejectedValue(new Error('offline'));
    await mount(order({}, [lot({ roastDate: '2020-01-01' })]));
    await act(async () => { button('Today').click(); });
    const x = document.body.querySelector<HTMLButtonElement>('[aria-label="Close sheet"]');
    await act(async () => { x?.click(); });
    expect(onClose).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Close again to leave without saving.');
    await act(async () => { x?.click(); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
