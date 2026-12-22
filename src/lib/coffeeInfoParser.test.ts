import { describe, expect, it } from 'vitest';
import { hasCoffeeDetails, lacksDetails, mergeCoffeeFields, parseCoffeePage, parseShopifyProduct } from './coffeeInfoParser';

const DAK_PAGE = `<!doctype html><html><head>
<title>Cream Donut &#8211; Dak Coffee Roasters</title>
<meta property="og:title" content="Cream Donut &#8211; Dak Coffee Roasters" />
<meta property="og:site_name" content="Dak Coffee Roasters" />
<meta property="og:image" content="https://dak.example.com/cream-donut.jpg" />
<script>var Origin = "Nowhere";</script><style>.x { content: "Region" }</style>
</head><body>
<h1>Cream Donut</h1>
<table class="attrs">
<tr><th>Origin</th><td>Colombia</td></tr>
<tr><th>Region</th><td>Pitalito</td></tr>
<tr><th>Producer / Farm</th><td>Produced by Frank Hoyos, Finca El Encanto</td></tr>
<tr><th>Harvest</th><td>2026</td></tr>
<tr><th>Tasting notes</th><td>Cherry Filled Doughnut, Chocolate Milk, Vanilla</td></tr>
<tr><th>Altitude</th><td>1650masl</td></tr>
<tr><th>Varietal</th><td>Caturra Chiroso</td></tr>
<tr><th>Process</th><td>Yeast Inoculated Natural</td></tr>
</table></body></html>`;

describe('parseCoffeePage', () => {
  it('reads a WooCommerce page with no JSON-LD', () => {
    expect(parseCoffeePage(DAK_PAGE)).toEqual({
      name: 'Cream Donut',
      roasterName: 'Dak Coffee Roasters',
      country: 'Colombia',
      region: 'Pitalito',
      producer: 'Produced by Frank Hoyos, Finca El Encanto',
      altitude: '1650masl',
      variety: 'Caturra Chiroso',
      process: 'Yeast Inoculated Natural',
      tastingNotes: ['Cherry Filled Doughnut', 'Chocolate Milk', 'Vanilla'],
      imageUrl: 'https://dak.example.com/cream-donut.jpg',
    });
  });

  it('prefers JSON-LD over the page text and Open Graph tags', () => {
    const html = `<head>
<meta property="og:title" content="Wrong name | Other Site"><meta property="og:site_name" content="Other Site">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebSite"},{"@type":"Product","name":"Kenya Gatomboya AA","brand":{"@type":"Brand","name":"Father Coffee"},"description":"Origin: Kenya\\nProcess: Washed"}]}</script></head>
<body><p>Origin</p><p>Ethiopia</p><p>Region</p><p>Nyeri</p></body>`;
    expect(parseCoffeePage(html)).toEqual({
      name: 'Kenya Gatomboya AA',
      roasterName: 'Father Coffee',
      country: 'Kenya',
      process: 'Washed',
      region: 'Nyeri',
    });
  });

  it('ignores broken JSON-LD', () => {
    const html = '<script type="application/ld+json">{oops</script><p>Origin: Peru</p>';
    expect(parseCoffeePage(html).country).toBe('Peru');
  });

  it('reads "Label: value" on one line and matches labels in any case', () => {
    const html = '<p><strong>ORIGIN:</strong> Rwanda</p><p><b>Flavor notes:</b> Plum | Honey \u00B7 Black tea / Cocoa</p>';
    const info = parseCoffeePage(html);
    expect(info.country).toBe('Rwanda');
    expect(info.tastingNotes).toEqual(['Plum', 'Honey', 'Black tea', 'Cocoa']);
  });

  it('keeps at most 6 tasting notes', () => {
    const info = parseCoffeePage('<p>Tasting notes</p><p>a, b, c, d, e, f, g, h</p>');
    expect(info.tastingNotes).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });

  it('does not take another label as a value', () => {
    const info = parseCoffeePage('<p>Origin</p><p>Region</p><p>Huila</p>');
    expect(info.country).toBeUndefined();
    expect(info.region).toBe('Huila');
  });

  it('removes the site name from the title only when it matches', () => {
    const named = parseCoffeePage('<meta property="og:title" content="Ethiopia - Guji"><meta property="og:site_name" content="Seven Seeds">');
    expect(named.name).toBe('Ethiopia - Guji');
  });

  it('returns nothing for a page with no coffee details', () => {
    const info = parseCoffeePage('<html><body><p>Hello</p></body></html>');
    expect(hasCoffeeDetails(info)).toBe(false);
  });
});

describe('parseShopifyProduct', () => {
  it('reads labelled pairs from body_html and takes the name from title', () => {
    const body = JSON.stringify({
      product: {
        title: 'Guji Hambela',
        body_html: '<p><strong>Origin:</strong> Ethiopia</p><ul><li>Process: Natural</li><li>Altitude: 2100 masl</li></ul>',
      },
    });
    expect(parseShopifyProduct(body)).toMatchObject({
      name: 'Guji Hambela',
      country: 'Ethiopia',
      process: 'Natural',
      altitude: '2100 masl',
    });
  });

  it('copes with bad JSON and missing product', () => {
    expect(hasCoffeeDetails(parseShopifyProduct('not json'))).toBe(false);
    expect(hasCoffeeDetails(parseShopifyProduct('{}'))).toBe(false);
  });
});

describe('mergeCoffeeFields and lacksDetails', () => {
  it('lets the first source win and fills gaps from later ones', () => {
    const merged = mergeCoffeeFields({ name: 'A', country: undefined }, { name: 'B', country: 'Kenya' });
    expect(merged).toEqual({ name: 'A', country: 'Kenya' });
  });

  it('flags a missing detail', () => {
    expect(lacksDetails(parseCoffeePage(DAK_PAGE))).toBe(false);
    expect(lacksDetails({ name: 'A' })).toBe(true);
  });
});
