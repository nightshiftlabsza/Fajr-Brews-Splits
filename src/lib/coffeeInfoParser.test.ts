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
    expect(hasCoffeeDetails(info, '/')).toBe(false);
  });
});

describe('parseCoffeePage on other page layouts', () => {
  it('reads label lines with no separator when they sit in a block', () => {
    const html = '<div><p>Producer The Aguilera Family</p><p>Region West Valley, Costa Rica</p><p>Altitude 1500 masl</p><p>Varietal SL28</p><p>Process Honey</p></div>';
    expect(parseCoffeePage(html)).toMatchObject({
      producer: 'The Aguilera Family',
      region: 'West Valley, Costa Rica',
      country: 'Costa Rica',
      altitude: '1500 masl',
      variety: 'SL28',
      process: 'Honey',
    });
  });

  it('does not read a lone menu line as a detail', () => {
    const html = '<nav><a>Origin Coffee Roasters</a><a>Our process is simple</a></nav><p>Hello</p>';
    expect(hasCoffeeDetails(parseCoffeePage(html), '/')).toBe(false);
  });

  it('reads "Label |" lines', () => {
    const html = '<p>Origin | Chalatenango, El Salvador</p><p>Process | Honey</p><p>Variety | Pacamara</p><p>Elevation | 1700 MASL</p>';
    expect(parseCoffeePage(html)).toMatchObject({ country: 'Chalatenango, El Salvador', process: 'Honey', variety: 'Pacamara', altitude: '1700 MASL' });
  });

  it('reads German labels', () => {
    const html = '<p>Herkunft: Äthiopien</p><p>Varietät: Local Heirloom</p><p>Aufbereitung: Gewaschen</p><p>Anbauhöhe: 1500 - 1800m</p><p>Geschmack: Pfirsich, Jasmin</p>';
    expect(parseCoffeePage(html)).toMatchObject({
      country: 'Äthiopien',
      variety: 'Local Heirloom',
      process: 'Gewaschen',
      altitude: '1500 - 1800m',
      tastingNotes: ['Pfirsich', 'Jasmin'],
    });
  });

  it('skips a heading that repeats the label', () => {
    expect(parseCoffeePage('<h4>Country of Origin</h4><p>Country of Origin</p><p>Colombia</p>').country).toBe('Colombia');
  });

  it('takes the country from the region or the name when there is no country line', () => {
    expect(parseCoffeePage('<p>Region: Nariño, Colombia</p>').country).toBe('Colombia');
    expect(parseCoffeePage('<meta property="og:title" content="Kenya Rungeto Kii"><p>Process: Washed</p>').country).toBe('Kenya');
  });

  it('reads flavour profile as tasting notes', () => {
    expect(parseCoffeePage('<p>FLAVOUR PROFILE</p><p>Strawberry, yoghurt, caramel</p>').tastingNotes).toEqual(['Strawberry', 'yoghurt', 'caramel']);
  });

  it('takes the name and roaster from the title tag, removing the site name that matches the web address', () => {
    const html = '<head><title>Cream Donut &#8211; Dak Coffee Roasters</title></head><p>Origin</p><p>Colombia</p>';
    expect(parseCoffeePage(html, 'www.dakcoffeeroasters.com')).toMatchObject({ name: 'Cream Donut', roasterName: 'Dak Coffee Roasters' });
    expect(parseCoffeePage(html).name).toBe('Cream Donut \u2013 Dak Coffee Roasters');
  });

  it('keeps a title that only looks like it has a site name', () => {
    const html = '<title>Ethiopia - Guji</title>';
    expect(parseCoffeePage(html, 'www.sevenseeds.com').name).toBe('Ethiopia - Guji');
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
    expect(hasCoffeeDetails(parseShopifyProduct('not json'), '/')).toBe(false);
    expect(hasCoffeeDetails(parseShopifyProduct('{}'), '/')).toBe(false);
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

describe('messy shop pages', () => {
  it('separates details that run together without line breaks', () => {
    const glued = 'ColombiaFarm: Los ChorrosRegion: HuilaFarm size: 1 HectareProcess: Washed';
    expect(parseCoffeePage(`<p>Origin: ${glued}</p>`)).toMatchObject({
      country: 'Colombia', producer: 'Los Chorros', region: 'Huila', process: 'Washed',
    });
    expect(parseCoffeePage('<p>Origin: Kenya - Process: Washed Tasting Notes: Plum, Lime BODY: silky</p>')).toMatchObject({
      country: 'Kenya', process: 'Washed', tastingNotes: ['Plum', 'Lime'],
    });
  });

  it('does not take the first delivery country in a shop menu as the origin', () => {
    const html = '<div>Country</div><ul><li>Afghanistan (SEK kr)</li><li>Albania (ALL L)</li></ul><p>Process: Washed</p>';
    expect(parseCoffeePage(html).country).toBeUndefined();
  });

  it('counts a bare page title only on a shop page, and drops a title of absurd length', () => {
    const info = parseCoffeePage('<title>Example Domain</title>');
    expect(hasCoffeeDetails(info, '/')).toBe(false);
    expect(hasCoffeeDetails(info, '/products/kenya-aa')).toBe(true);
    expect(parseCoffeePage(`<title>${'a'.repeat(5000)}</title>`).name).toBeUndefined();
  });
});
