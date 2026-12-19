import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { CoffeeLot } from '../types';
import { roasterWorkbook } from './roasterWorkbook';

const lot: CoffeeLot = {
  id: 'private-lot', name: 'Gesha', quantity: 1, gramsPerBag: 250, foreignPricePerBag: 18.75,
  shares: [{ id: 'private-share', personId: 'private-person', shareGrams: 250, bagIndex: 0 }],
};

function readSheet(lots: CoffeeLot[], listCurrency?: string) {
  const parts = unzipSync(roasterWorkbook({ lots, listCurrency }));
  return strFromU8(parts['xl/worksheets/sheet1.xml']);
}

describe('roaster Excel export', () => {
  it('uses bag counts including unassigned bags, with editable formulas and cached totals', () => {
    const sheet = readSheet([
      { ...lot, bags: [
        { id: '1', splitMode: 'unassigned', buyers: [] },
        { id: '2', splitMode: 'unassigned', buyers: [] },
      ] },
      { ...lot, name: 'Landrace', gramsPerBag: 1000, quantity: 3, foreignPricePerBag: 350 },
    ], 'aed');
    expect(sheet).toContain('Price per bag (AED)');
    expect(sheet).toContain('Total (AED)');
    expect(sheet).toContain('<f>C2*D2</f><v>37.5</v>');
    expect(sheet).toContain('<f>C3*D3</f><v>1050</v>');
    expect(sheet).toContain('<f>SUM(C2:C3)</f><v>5</v>');
    expect(sheet).toContain('<f>SUM(E2:E3)</f><v>1087.5</v>');
  });

  it('never includes member, bank, payment or internal order data in any workbook part', () => {
    const order = {
      lots: [lot], name: 'private-order', payerBank: { accountNumber: 'private-bank' },
      payments: { 'private-person': 'private-payment' }, fees: [{ label: 'private-fee' }],
      goodsTotalZar: 98765,
    };
    const parts = unzipSync(roasterWorkbook(order));
    const xml = Object.values(parts).map(part => strFromU8(part)).join('');
    expect(xml).toContain('Gesha');
    expect(xml).not.toMatch(/private-|98765|ZAR|AED/);
  });

  it('preserves accented names and treats formula-like names as plain text', () => {
    const sheet = readSheet([{ ...lot, name: '=1+1 & <Café> _x0041_' }]);
    expect(sheet).toContain('t="inlineStr"><is><t xml:space="preserve">=1+1 &amp; &lt;Café&gt; _x005F_x0041_');
    expect(sheet).not.toContain('<f>=1');
  });

  it('rejects empty orders and invalid supplier fields', () => {
    expect(() => readSheet([])).toThrow('Add a coffee');
    for (const patch of [{ quantity: 0 }, { gramsPerBag: 2.5 }, { foreignPricePerBag: NaN }, { name: ' ' }]) {
      expect(() => readSheet([{ ...lot, ...patch }])).toThrow('Check the name');
    }
  });
});
