import type { LabelledField } from './coffeeLabels';
import { findCountry, matchLabel } from './coffeeLabels';

export interface CoffeeInfo {
  name?: string;
  roasterName?: string;
  country?: string;
  region?: string;
  producer?: string;
  altitude?: string;
  variety?: string;
  process?: string;
  tastingNotes?: string[];
  imageUrl?: string;
  sourceUrl: string;
}

export type CoffeeInfoFields = Omit<CoffeeInfo, 'sourceUrl'>;

const MAX_VALUE_LENGTH = 200;
const MAX_NOTES = 6;

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '\u2013',
  mdash: '\u2014',
  hellip: '\u2026',
  lsquo: '\u2018',
  rsquo: '\u2019',
  ldquo: '\u201C',
  rdquo: '\u201D',
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    if (body[0] === '#') {
      const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

function clean(text: string): string {
  return decodeEntities(text).replace(/\s+/g, ' ').trim();
}

function htmlToLines(html: string): string[] {
  const text = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|head)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/?(?:p|div|li|ul|ol|tr|td|th|table|span|br|hr|dt|dd|dl|h[1-6]|section|article|header|footer|blockquote)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '');
  return decodeEntities(text)
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

function usable(value: string): boolean {
  return value.length > 0 && value.length <= MAX_VALUE_LENGTH;
}

function readLabelledPairs(html: string): Partial<Record<LabelledField, string>> {
  const lines = htmlToLines(html);
  const matches = lines.map((line) => matchLabel(line));
  const found: Partial<Record<LabelledField, string>> = {};
  matches.forEach((match, index) => {
    if (!match || found[match.field]) return;
    let value = match.value;
    if (!value) {
      let at = index + 1;
      if (lines[at]?.toLowerCase() === match.label.toLowerCase()) at += 1;
      value = lines[at] !== undefined && matches[at] === undefined ? lines[at] : '';
    } else if (!match.separated) {
      // "Process Honey" with no separator is only trusted inside a run of label lines, so menu text isn't read as a detail.
      const inRun = matches[index - 1] !== undefined || matches[index + 1] !== undefined;
      if (!inRun || /^\p{Ll}/u.test(value)) return;
    }
    if (usable(value)) found[match.field] = value;
  });
  return found;
}

function splitNotes(value: string): string[] | undefined {
  const notes = value
    .split(/[,/|\u00B7]/)
    .map((note) => note.trim())
    .filter(Boolean)
    .slice(0, MAX_NOTES);
  return notes.length > 0 ? notes : undefined;
}

function fromLabelledPairs(html: string): CoffeeInfoFields {
  const pairs = readLabelledPairs(html);
  return {
    country: pairs.country ?? (pairs.region ? findCountry(pairs.region) : undefined),
    region: pairs.region,
    producer: pairs.producer,
    altitude: pairs.altitude,
    variety: pairs.variety,
    process: pairs.process,
    tastingNotes: pairs.notes ? splitNotes(pairs.notes) : undefined,
  };
}

function metaContent(html: string, property: string): string | undefined {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const attributes: Record<string, string> = {};
    for (const match of tag.matchAll(/([a-z:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
      attributes[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
    }
    if ((attributes.property ?? attributes.name)?.toLowerCase() === property && attributes.content) {
      const value = clean(attributes.content);
      if (value) return value;
    }
  }
  return undefined;
}

function squash(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function splitTitle(title: string, siteName: string | undefined, host: string | undefined): { name: string; site?: string } {
  const match = title.match(/^(.*\S)\s+[-\u2013\u2014|\u00B7]\s+(.+)$/);
  if (!match) return { name: title };
  const suffix = squash(match[2]);
  const isSite =
    suffix.length > 0 && (suffix === squash(siteName ?? '') || (host !== undefined && squash(host).includes(suffix)));
  return isSite ? { name: match[1], site: match[2] } : { name: title };
}

function titleTag(html: string): string | undefined {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html);
  return match ? clean(match[1]) || undefined : undefined;
}

function fromTitles(html: string, host: string | undefined): CoffeeInfoFields {
  const siteName = metaContent(html, 'og:site_name');
  const title = metaContent(html, 'og:title') ?? titleTag(html);
  const split = title ? splitTitle(title, siteName, host) : undefined;
  return {
    name: split?.name,
    roasterName: siteName ?? split?.site,
    imageUrl: metaContent(html, 'og:image'),
  };
}

function isProduct(node: unknown): node is Record<string, unknown> {
  if (typeof node !== 'object' || node === null) return false;
  const type = (node as Record<string, unknown>)['@type'];
  return type === 'Product' || (Array.isArray(type) && type.includes('Product'));
}

function findProduct(node: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findProduct(item);
      if (found) return found;
    }
    return undefined;
  }
  if (isProduct(node)) return node;
  if (typeof node === 'object' && node !== null) return findProduct((node as Record<string, unknown>)['@graph']);
  return undefined;
}

function textOf(value: unknown): string | undefined {
  if (typeof value === 'string') return clean(value) || undefined;
  if (typeof value === 'object' && value !== null) return textOf((value as Record<string, unknown>).name);
  return undefined;
}

function fromJsonLd(html: string): CoffeeInfoFields {
  for (const match of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    let data: unknown;
    try {
      data = JSON.parse(match[1]);
    } catch {
      continue;
    }
    const product = findProduct(data);
    if (!product) continue;
    const description = typeof product.description === 'string' ? product.description : '';
    return {
      ...fromLabelledPairs(description),
      name: textOf(product.name),
      roasterName: textOf(product.brand),
    };
  }
  return {};
}

export function mergeCoffeeFields(...sources: CoffeeInfoFields[]): CoffeeInfoFields {
  const merged: CoffeeInfoFields = {};
  for (const source of sources) {
    for (const [key, value] of Object.entries(source)) {
      const field = key as keyof CoffeeInfoFields;
      if (value !== undefined && merged[field] === undefined) {
        Object.assign(merged, { [field]: value });
      }
    }
  }
  return merged;
}

export function parseCoffeePage(html: string, host?: string): CoffeeInfoFields {
  const fields = mergeCoffeeFields(fromJsonLd(html), fromLabelledPairs(html), fromTitles(html, host));
  const country = fields.country ?? (fields.name ? findCountry(fields.name) : undefined);
  return country ? { ...fields, country } : fields;
}

export function parseShopifyProduct(json: string): CoffeeInfoFields {
  let product: unknown;
  try {
    product = (JSON.parse(json) as { product?: unknown }).product;
  } catch {
    return {};
  }
  if (typeof product !== 'object' || product === null) return {};
  const { title, body_html: body } = product as { title?: unknown; body_html?: unknown };
  return {
    ...(typeof body === 'string' ? fromLabelledPairs(body) : {}),
    name: typeof title === 'string' ? clean(title) || undefined : undefined,
  };
}

export function hasCoffeeDetails(info: CoffeeInfoFields): boolean {
  return Object.values(info).some((value) => value !== undefined);
}

export function lacksDetails(info: CoffeeInfoFields): boolean {
  return [info.country, info.region, info.producer, info.altitude, info.variety, info.process, info.tastingNotes].some(
    (value) => value === undefined,
  );
}
