/** @vitest-environment jsdom */

import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CoffeeLot, Order, Person, Roaster } from '../../types';

const mockStoreState = {
  linkedPersonId: null as string | null,
  people: [] as Person[],
  roasters: [] as Roaster[],
  accessStatus: 'member',
  roasterFeatureStatus: 'ready',
  addPerson: vi.fn(),
  createRoaster: vi.fn(),
  updateOrder: vi.fn(),
};

vi.mock('../../store/appStore', () => ({
  useAppStore: Object.assign(() => mockStoreState, { getState: vi.fn(), setState: vi.fn() }),
}));

const fetchCoffeeInfo = vi.fn();
vi.mock('../../lib/coffeeInfoClient', () => ({ fetchCoffeeInfo: (link: string) => fetchCoffeeInfo(link) }));

import { loadRoasterLibrary } from '../../lib/roasterLibrary';
import { CoffeeLotsSection } from './CoffeeLotsSection';

const found = {
  name: 'Daye Bensa',
  roasterName: 'Dak Coffee Roasters',
  country: 'Ethiopia',
  tastingNotes: ['peach', 'jasmine'],
  sourceUrl: 'https://www.dakcoffeeroasters.com/products/daye-bensa',
};

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'order-1', workspaceId: 'workspace-1', name: 'March Drop', orderDate: '2026-03-18',
    roasterId: 'roaster-1', roasterSnapshot: null, payerId: null,
    payerBank: { bankName: '', accountNumber: '', beneficiary: '' },
    referenceTemplate: 'FAJR-{ORDER}-{NAME}', goodsTotalZar: 0, lots: [], fees: [], payments: {},
    isArchived: false, createdAt: '2026-03-18T00:00:00.000Z', updatedAt: '2026-03-18T00:00:00.000Z',
    ...overrides,
  };
}

const patches: Partial<Order>[] = [];

function Harness({ initialOrder }: { initialOrder: Order }) {
  const [order, setOrder] = useState(initialOrder);
  return (
    <CoffeeLotsSection
      order={order}
      onOrderChange={(patch) => {
        patches.push(patch);
        setOrder((current) => ({ ...current, ...patch }));
      }}
    />
  );
}

describe('Fill in from a coffee link', () => {
  let container: HTMLDivElement;
  let root: Root;

  const byId = (id: string) => container.querySelector<HTMLInputElement>(`#${id}`)!;
  const button = (label: string) =>
    Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === label)!;
  function type(id: string, value: string) {
    const input = byId(id);
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  async function click(label: string) {
    await act(async () => { button(label).click(); });
  }
  async function openAndFill(link = 'https://www.dakcoffeeroasters.com/products/daye-bensa') {
    await click('Add coffee');
    type('coffee-link-input', link);
    await click('Fill in');
    await settle();
  }
  async function settle() {
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(container.textContent).toMatch(/Filled in|Nothing new|Couldn't read/);
    });
  }

  beforeAll(async () => { await loadRoasterLibrary(); });

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    patches.length = 0;
    fetchCoffeeInfo.mockReset();
    mockStoreState.roasters = [];
    mockStoreState.createRoaster = vi.fn();
    mockStoreState.updateOrder = vi.fn().mockResolvedValue(undefined);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('fills the empty boxes, says what it filled, and saves the details with the coffee', async () => {
    fetchCoffeeInfo.mockResolvedValue(found);
    act(() => root.render(<Harness initialOrder={makeOrder()} />));
    await openAndFill();

    expect(fetchCoffeeInfo).toHaveBeenCalledWith('https://www.dakcoffeeroasters.com/products/daye-bensa');
    expect(byId('coffee-name-input').value).toBe('Daye Bensa');
    expect(byId('coffee-country-input').value).toBe('Ethiopia');
    expect(byId('coffee-tastingNotes-input').value).toBe('peach, jasmine');
    expect(container.querySelector('details')?.open).toBe(true);
    expect(container.textContent).toContain('Filled in: name, country, notes.');

    type('coffee-price-input', '18.5');
    await click('Save only');
    expect(patches[0].lots?.[0]).toMatchObject({
      name: 'Daye Bensa', country: 'Ethiopia', tastingNotes: ['peach', 'jasmine'],
      productUrl: found.sourceUrl, foreignPricePerBag: 18.5, gramsPerBag: 250,
    });
  });

  it('keeps the details section closed until something fills it', async () => {
    act(() => root.render(<Harness initialOrder={makeOrder()} />));
    await click('Add coffee');
    expect(container.querySelector('details')?.open).toBe(false);
    expect(container.querySelector('details summary')?.textContent).toBe('Coffee details');
  });

  it('shows a plain message when the link cannot be read and leaves what was typed alone', async () => {
    fetchCoffeeInfo.mockRejectedValue(new Error("Couldn't read that page. You can type the details in yourself."));
    act(() => root.render(<Harness initialOrder={makeOrder()} />));
    await click('Add coffee');
    type('coffee-name-input', 'My coffee');
    type('coffee-country-input', 'Kenya');
    type('coffee-price-input', '12');
    type('coffee-link-input', 'https://shop.example.com/nothing');
    await click('Fill in');

    expect(container.querySelector('[role="alert"]')?.textContent)
      .toBe("Couldn't read that page. You can type the details in yourself.");
    expect(byId('coffee-name-input').value).toBe('My coffee');
    expect(byId('coffee-country-input').value).toBe('Kenya');
    expect(byId('coffee-price-input').value).toBe('12');
    expect(container.textContent).not.toContain('Filled in');
  });

  it('never replaces a name the person typed unless they tap Replace name', async () => {
    fetchCoffeeInfo.mockResolvedValue(found);
    act(() => root.render(<Harness initialOrder={makeOrder()} />));
    await click('Add coffee');
    type('coffee-name-input', 'My Ethiopian');
    type('coffee-link-input', found.sourceUrl);
    await click('Fill in');
    await settle();

    expect(byId('coffee-name-input').value).toBe('My Ethiopian');
    expect(container.textContent).toContain('Filled in: country, notes.');
    expect(container.textContent).toContain('The link calls this coffee "Daye Bensa".');

    await click('Replace name');
    expect(byId('coffee-name-input').value).toBe('Daye Bensa');
    expect(byId('coffee-country-input').value).toBe('Ethiopia');
    expect(container.textContent).not.toContain('Replace name');
  });

  it('does not submit the coffee when Enter is pressed in the link box', async () => {
    fetchCoffeeInfo.mockResolvedValue(found);
    act(() => root.render(<Harness initialOrder={makeOrder()} />));
    await click('Add coffee');
    type('coffee-name-input', 'Typed');
    type('coffee-price-input', '10');
    type('coffee-link-input', found.sourceUrl);
    await act(async () => {
      byId('coffee-link-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    expect(fetchCoffeeInfo).toHaveBeenCalledTimes(1);
    expect(patches).toEqual([]);
  });

  it('picks the roaster from the built-in list when the order has none', async () => {
    fetchCoffeeInfo.mockResolvedValue(found);
    const dak: Roaster = { id: 'roaster-dak', name: 'Dak Coffee Roasters', logoUrl: '/roaster-logos/dak-coffee-roasters.png' } as Roaster;
    mockStoreState.createRoaster = vi.fn().mockResolvedValue(dak);
    act(() => root.render(<Harness initialOrder={makeOrder({ roasterId: null })} />));
    await openAndFill();

    expect(mockStoreState.createRoaster).toHaveBeenCalledWith({
      name: 'Dak Coffee Roasters', logoUrl: '/roaster-logos/dak-coffee-roasters.png',
    });
    expect(patches).toEqual([{
      roasterId: 'roaster-dak',
      roasterSnapshot: { id: 'roaster-dak', name: 'Dak Coffee Roasters', logoUrl: dak.logoUrl },
    }]);
    expect(container.textContent).toContain('Filled in: name, country, notes, roaster.');
  });

  it('leaves the roaster alone when the order already has one or nothing matches', async () => {
    fetchCoffeeInfo.mockResolvedValue(found);
    act(() => root.render(<Harness initialOrder={makeOrder()} />));
    await openAndFill();
    expect(mockStoreState.createRoaster).not.toHaveBeenCalled();
    expect(patches).toEqual([]);

    act(() => root.unmount());
    root = createRoot(container);
    fetchCoffeeInfo.mockResolvedValue({ ...found, roasterName: 'Nobody Roasts', sourceUrl: 'https://shop.example.net/p/1' });
    act(() => root.render(<Harness initialOrder={makeOrder({ roasterId: null })} />));
    await openAndFill('https://shop.example.net/p/1');
    expect(mockStoreState.createRoaster).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Filled in: name, country, notes.');
  });

  it('keeps details and other fields when an existing coffee is edited and saved', async () => {
    const lot: CoffeeLot = {
      id: 'lot-1', name: 'Kenya AA', foreignPricePerBag: 18.5, gramsPerBag: 250, quantity: 1, shares: [],
      bags: [{ id: 'bag-0', splitMode: 'full', buyers: [{ id: 'b1', personId: 'person-1', grams: 250 }] }],
      country: 'Kenya', variety: 'SL28', tastingNotes: ['plum', 'cola'],
      productUrl: 'https://shop.example.com/p/aa', roastDate: '2026-12-01',
    };
    act(() => root.render(<Harness initialOrder={makeOrder({ lots: [lot] })} />));
    act(() => container.querySelector<HTMLElement>('.coffee-info strong')?.click());
    expect(byId('coffee-country-input').value).toBe('Kenya');
    expect(byId('coffee-tastingNotes-input').value).toBe('plum, cola');

    type('coffee-name-input', 'Kenya AA Washed');
    type('coffee-variety-input', '');
    type('coffee-process-input', 'Washed');
    await click('Save changes');

    expect(patches[0].lots?.[0]).toMatchObject({
      id: 'lot-1', name: 'Kenya AA Washed', country: 'Kenya', process: 'Washed',
      tastingNotes: ['plum', 'cola'], productUrl: 'https://shop.example.com/p/aa', roastDate: '2026-12-01',
    });
    expect(patches[0].lots?.[0].variety).toBeUndefined();
  });
});
