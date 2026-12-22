import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCoffeePage } from './coffeeInfoParser';

// Saved copies of real product pages (scripts and styles removed), taken 2026-12-22.
function page(file: string): string {
  return readFileSync(new URL(`./fixtures/${file}`, import.meta.url), 'utf8');
}

describe('real roaster pages', () => {
  it('reads Dak Coffee Roasters (WooCommerce, details in spans, no JSON-LD, no Open Graph tags)', () => {
    expect(parseCoffeePage(page('dak-woocommerce.html'), 'www.dakcoffeeroasters.com')).toEqual({
      name: 'Cream Donut',
      roasterName: 'Dak Coffee Roasters',
      country: 'Colombia',
      region: 'Pitalito',
      producer: 'Produced by Frank Hoyos, Finca El Encanto',
      altitude: '1650masl',
      variety: 'Caturra Chiroso',
      process: 'Yeast Inoculated Natural',
      tastingNotes: ['Cherry Filled Doughnut', 'Chocolate Milk', 'Vanilla'],
    });
  });

  it('reads Anchorhead Coffee (Shopify, a heading that repeats the label)', () => {
    expect(parseCoffeePage(page('anchorhead-shopify.html'), 'anchorheadcoffee.com')).toMatchObject({
      name: 'Colombia La Jacoba Washed',
      roasterName: 'Anchorhead Coffee',
      country: 'Colombia',
      variety: 'Caturra, Colombia, Castillo',
      process: 'Washed',
      tastingNotes: ['Guava', 'Cr\u00E8me de Cacao', 'Caramel'],
    });
  });

  it('reads La Cabra (Shopify, label and value on one line with no separator)', () => {
    expect(parseCoffeePage(page('lacabra-shopify.html'), 'lacabra.dk')).toMatchObject({
      name: 'Hermanos Aguilera',
      country: 'Costa Rica',
      producer: 'The Aguilera Family',
      altitude: '1500 masl',
      variety: 'SL28',
      process: 'Honey',
    });
  });
});
