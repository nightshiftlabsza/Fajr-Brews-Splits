import type { Bag, CoffeeLot } from '../types';
import { getLotBuyers } from './allocationInference';
import { normalizeLotToBags, validateBags, validateCoffeeLot } from './orderWizard';

export function bagProblem(bag: Bag, weight: number) {
  if (!validateBags([bag], weight).length) return '';
  if (bag.splitMode === 'unassigned' || !bag.buyers.length) return 'Assign people';
  const remaining = weight - bag.buyers.reduce((sum, buyer) => sum + buyer.grams, 0);
  if (remaining > 0) return `${remaining} g remaining`;
  if (remaining < 0) return `${-remaining} g overallocated`;
  return 'Check split';
}

export function coffeeSummary(lot: CoffeeLot) {
  const bags = normalizeLotToBags(lot);
  const problems = bags.map(bag => bagProblem(bag, lot.gramsPerBag));
  const first = problems.findIndex(Boolean);
  const complete = validateCoffeeLot(lot).length === 0;
  const count = getLotBuyers(bags).length;
  const buyers = bags[0]?.buyers ?? [];
  let label = count === 1 ? '1 person' : `Split between ${count} people`;
  if (!complete) {
    label = first < 0 ? 'Edit coffee' : bags.length === 1 ? problems[first]
      : `${problems.filter(problem => !problem).length} of ${bags.length} bags allocated`;
  } else if (bags.length === 1 && count > 1 && count === buyers.length &&
    buyers.every(buyer => buyer.grams === buyers[0].grams)) {
    label = `${count} people · ${buyers[0].grams} g each`;
  }
  return { bags, problems, first, complete, label };
}
