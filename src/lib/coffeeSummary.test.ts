import { describe, expect, it } from 'vitest';
import type { Bag, CoffeeLot } from '../types';
import { coffeeSummary, personalCoffeeEstimate } from './coffeeSummary';

function bag(...grams: number[]): Bag {
  return {
    id: 'bag',
    splitMode: grams.length ? 'equal' : 'unassigned',
    buyers: grams.map((value, i) => ({ id: String(i), personId: String(i), grams: value })),
  };
}

function coffee(price: number, ...bags: Bag[]): CoffeeLot {
  return {
    id: 'lot', name: 'Landrace', gramsPerBag: 1000, quantity: bags.length,
    foreignPricePerBag: price, bags, shares: [], bagAllocations: [],
  };
}

function summary(...bags: Bag[]) {
  return coffeeSummary(coffee(350, ...bags));
}

describe('personal coffee estimate', () => {
  it('adds the Archers quarter shares and whole bags without counting the other coffee', () => {
    const lots = [
      coffee(350, bag(333, 333, 334)),
      ...[465, 195, 310].map(price => coffee(price, bag(250, 250, 250, 250))),
      ...[68, 60, 65, 65].map((price, i) => {
        const grams = i < 2 ? 200 : 250;
        return { ...coffee(price, { id: 'whole', splitMode: 'full',
          buyers: [{ id: 'buyer', personId: '3', grams }] }), gramsPerBag: grams };
      }),
    ];
    expect(personalCoffeeEstimate(lots, '3')).toEqual({ total: 500.5, incomplete: false });
  });

  it('uses actual grams across bags without rounding each share', () => {
    const lot = coffee(19.99, bag(333, 333, 334), bag(250, 750), bag());
    expect(personalCoffeeEstimate([lot], '0')?.total).toBeCloseTo(19.99 * 0.583, 8);
    expect(personalCoffeeEstimate([lot], 'absent')).toBeNull();
  });

  it('flags unfinished personal splits and excludes them from the subtotal', () => {
    expect(personalCoffeeEstimate([coffee(100, bag(300, 700), bag(100, 200))], '0'))
      .toEqual({ total: 30, incomplete: true });
  });
});

describe('collapsed coffee rows', () => {
  it('only says each for identical shares, even in equal mode', () => {
    expect(summary(bag(333, 333, 334)).label).toBe('Split between 3 people');
    expect(summary(bag(250, 250, 250, 250)).label).toBe('4 people · 250 g each');
  });

  it('finds the first invalid bag even when multiple bags balance overall', () => {
    const result = summary(bag(500, 500), bag(500, 250), bag(500, 750));
    expect(result).toMatchObject({
      complete: false, first: 1, label: '1 of 3 bags allocated',
      problems: ['', '250 g remaining', '250 g overallocated'],
    });
  });

  it('counts the same people only once across bags', () => {
    expect(summary(bag(500, 500), bag(300, 700)).label).toBe('Split between 2 people');
  });

  it('flags invalid shares even with a matching total', () => {
    expect(summary(bag(0, 1000)).label).toBe('Check split');
  });
});
