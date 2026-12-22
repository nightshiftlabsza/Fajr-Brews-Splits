// Needs the network, so it is not part of `npm test`.
// Run: npx vite-node scripts/roaster-link-survey.ts [roaster-id ...]
// For each roaster in the library it finds up to 8 coffee pages on the roaster's own site, reads them with the
// real link reader, keeps the page that gave the most details, and writes docs/roaster-link-survey.md.
import * as fs from 'fs';
import * as path from 'path';
import { readCoffeeLink } from '../functions/api/coffee-info';
import type { CoffeeInfo } from '../src/lib/coffeeInfoParser';
import { findCountry } from '../src/lib/coffeeLabels';
import { parseSafeUrl } from '../src/lib/safeUrl';

interface LibraryRoaster {
  id: string;
  name: string;
  region: string;
  website: string;
}

const CONCURRENCY = 8;
const MAX_CANDIDATES = 8;
const OUTPUT = path.join(__dirname, '..', 'docs', 'roaster-link-survey.md');
const NOT_COFFEE = /gift|merch|mug|tee\b|t-shirt|shirt|hoodie|cap\b|tote|sticker|grinder|kettle|brewer|dripper|scale|filter paper|filters?\b|cup\b|tumbler|bottle|book|card|subscription|voucher|class|course|workshop|machine|cleaner|tablet|syrup|tea\b|chocolate|capsule|pod|bundle|sampler|box\b|pack\b|lamp|table|wand|brush|protector|warranty|issue|cake|christmas cake|tools?\b|accessor|apparel|poster|print\b|candle|soap|cart\b|cookie|biscuit|granola|decaf pods/i;
const DETAIL_WORDS = /origin|process|variet|tasting|altitude|region|farm|producer/i;

async function fetchText(url: string): Promise<string | null> {
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'FajrBrewsSplits/1.0', Accept: 'application/json,text/html,application/xml;q=0.9' },
      signal: AbortSignal.timeout(10000),
    });
    return response.ok ? (await response.text()).slice(0, 3_000_000) : null;
  } catch {
    return null;
  }
}

function shopifyCandidates(origin: string, text: string | null): string[] {
  if (!text) return [];
  try {
    const { products } = JSON.parse(text) as { products?: { handle: string; title: string; product_type?: string; body_html?: string }[] };
    return (products ?? [])
      .filter((product) => !NOT_COFFEE.test(`${product.title} ${product.product_type ?? ''}`))
      .sort((a, b) => Number(DETAIL_WORDS.test(b.body_html ?? '')) - Number(DETAIL_WORDS.test(a.body_html ?? '')))
      .map((product) => `${origin}/products/${product.handle}`);
  } catch {
    return [];
  }
}

function wooCandidates(text: string | null): string[] {
  if (!text) return [];
  try {
    const products = JSON.parse(text) as { name?: string; permalink?: string }[];
    return products.filter((product) => product.permalink && !NOT_COFFEE.test(product.name ?? '')).map((product) => product.permalink as string);
  } catch {
    return [];
  }
}

async function sitemapCandidates(origin: string): Promise<string[]> {
  const found: string[] = [];
  const queue = [`${origin}/sitemap.xml`];
  const seen = new Set<string>();
  while (queue.length > 0 && seen.size < 6 && found.length < 40) {
    const url = queue.shift() as string;
    if (seen.has(url)) continue;
    seen.add(url);
    const text = await fetchText(url);
    if (!text) continue;
    for (const match of text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
      const loc = match[1].replace(/&amp;/g, '&');
      if (/\.xml(\?|$)/.test(loc)) {
        if (/product|shop|store|coffee/i.test(loc)) queue.push(loc);
      } else if (/\/(products?|shop|coffees?|store|beans?)\/[^/]+\/?$/i.test(loc) && !NOT_COFFEE.test(loc)) {
        found.push(loc);
      }
    }
  }
  return found;
}

function linksIn(text: string, origin: string): string[] {
  const links: string[] = [];
  for (const match of text.matchAll(/href=["']([^"'#]+)["']/gi)) {
    try {
      const url = new URL(match[1].replace(/&amp;/g, '&'), origin);
      if (url.origin === origin) links.push(`${url.origin}${url.pathname}`);
    } catch {
      // not a usable link
    }
  }
  return [...new Set(links)];
}

const PRODUCT_PATH = /\/(products?|product-page|coffees?|beans?|shop\/p|shop|store)\/[^/?#]+/i;
const LISTING_PATH = /\/(shop|store|coffees?|beans?|collections?|product-category|categories|buy)\b/i;

async function homepageCandidates(origin: string): Promise<string[]> {
  const home = await fetchText(`${origin}/`);
  if (!home) return [];
  const homeLinks = linksIn(home, origin);
  const found = homeLinks.filter((link) => PRODUCT_PATH.test(link) && !NOT_COFFEE.test(link));
  for (const listing of homeLinks.filter((link) => LISTING_PATH.test(link)).slice(0, 3)) {
    const text = await fetchText(listing);
    if (text) found.push(...linksIn(text, origin).filter((link) => PRODUCT_PATH.test(link) && !NOT_COFFEE.test(link)));
  }
  return found;
}

async function candidatesFor(website: string): Promise<{ origin: string; links: string[] } | null> {
  const home = parseSafeUrl(website);
  if (!home) return null;
  const origin = home.origin;
  const [shopify, woo] = await Promise.all([
    fetchText(`${origin}/products.json?limit=60`),
    fetchText(`${origin}/wp-json/wc/store/v1/products?per_page=40`),
  ]);
  const links = [...shopifyCandidates(origin, shopify), ...wooCandidates(woo)];
  if (links.length < MAX_CANDIDATES) links.push(...(await sitemapCandidates(origin)));
  if (links.length < MAX_CANDIDATES) links.push(...(await homepageCandidates(origin)));
  const unique = [...new Set(links)];
  const slug = (link: string) => decodeURIComponent(new URL(link).pathname).replace(/[-_/]+/g, ' ');
  unique.sort((a, b) => Number(findCountry(slug(b)) !== undefined) - Number(findCountry(slug(a)) !== undefined));
  return { origin, links: unique };
}

const FIELDS = ['name', 'country', 'process', 'variety', 'tastingNotes'] as const;

function missing(info: CoffeeInfo | null): string[] {
  return FIELDS.filter((field) => !info?.[field]);
}

interface Row {
  roaster: LibraryRoaster;
  link: string;
  info: CoffeeInfo | null;
  note: string;
}

async function survey(roaster: LibraryRoaster): Promise<Row> {
  const found = await candidatesFor(roaster.website);
  if (!found) return { roaster, link: '', info: null, note: 'site link not usable' };
  if (found.links.length === 0) {
    const reachable = (await fetchText(`${found.origin}/`)) !== null;
    const note = reachable ? 'no coffee pages found (no shop on the site, or it needs a browser to show products)' : "site didn't load";
    return { roaster, link: '', info: null, note };
  }
  let best: Row = { roaster, link: found.links[0], info: null, note: "couldn't read page" };
  let bestMissing = FIELDS.length + 1;
  for (const link of found.links.slice(0, MAX_CANDIDATES)) {
    const url = parseSafeUrl(link);
    if (!url) continue;
    const info = await readCoffeeLink(url, fetch);
    const gaps = missing(info).length;
    if (gaps < bestMissing) {
      bestMissing = gaps;
      best = { roaster, link, info, note: '' };
    }
    if (gaps === 0) break;
  }
  if (bestMissing > 0) best.note = best.info ? `missing ${missing(best.info).join(', ')}` : "couldn't read page";
  return best;
}

function cell(value: string | undefined): string {
  return (value ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ').slice(0, 60);
}

function render(rows: Row[]): string {
  const passed = rows.filter((row) => row.info && missing(row.info).length === 0);
  const lines = [
    '# Roaster link survey',
    '',
    `Generated by \`npx vite-node scripts/roaster-link-survey.ts\` on ${new Date().toISOString().slice(0, 10)}.`,
    'Each roaster gets up to 8 coffee pages found on its own site (Shopify or WooCommerce product lists, then the sitemap, then the home page).',
    'The page that gave the most details is shown. A roaster passes when name, country, process, variety and tasting notes were all read.',
    '',
    `**Passed: ${passed.length} of ${rows.length}.**`,
    '',
    '| Roaster | Page | Name | Country | Process | Variety | Tasting notes | Result |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const { roaster, link, info, note } of rows) {
    const mark = (value: string | undefined) => (value ? cell(value) : '-');
    lines.push(
      `| ${cell(roaster.name)} | ${link ? `[link](${link})` : '-'} | ${mark(info?.name)} | ${mark(info?.country)} | ${mark(info?.process)} | ${mark(info?.variety)} | ${mark(info?.tastingNotes?.join(', '))} | ${note || 'pass'} |`,
    );
  }
  return `${lines.join('\n')}\n`;
}

async function main() {
  const only = process.argv.slice(2);
  const library = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'data', 'roasterLibrary.json'), 'utf8')) as LibraryRoaster[];
  const roasters = only.length > 0 ? library.filter((roaster) => only.includes(roaster.id)) : library;
  const rows: Row[] = new Array(roasters.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < roasters.length) {
        const index = next;
        next += 1;
        rows[index] = await survey(roasters[index]);
        console.log(`${index + 1}/${roasters.length} ${roasters[index].name}: ${rows[index].note || 'pass'}`);
      }
    }),
  );
  if (only.length === 0) fs.writeFileSync(OUTPUT, render(rows));
  else console.log(render(rows));
}

main();
