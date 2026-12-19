import { describe, expect, it } from 'vitest';
import type { Bag, CoffeeLot } from '../types';
import { coffeeSummary } from './coffeeSummary';

function bag(...grams: number[]): Bag {
  return {
    id: 'bag',
    splitMode: grams.length ? 'equal' : 'unassigned',
    buyers: grams.map((value, i) => ({ id: String(i), personId: String(i), grams: value })),
  };
}

function summary(...bags: Bag[]) {
  const lot: CoffeeLot = {
    id: 'lot', name: 'Landrace', gramsPerBag: 1000, quantity: bags.length,
    foreignPricePerBag: 350, bags, shares: [], bagAllocations: [],
  };
  return coffeeSummary(lot);
}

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
