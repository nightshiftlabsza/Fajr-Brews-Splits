import type { CoffeeLot, Roaster } from '../types';
import type { CoffeeInfo } from './coffeeInfoParser';
import {
  findLibraryRoasterByWebsiteHost,
  loadRoasterLibrary,
  type LibraryRoaster,
} from './roasterLibrary';
import { normalizeRoasterName } from './roasters';

export interface CoffeeDetailsForm {
  country: string;
  region: string;
  variety: string;
  process: string;
  tastingNotes: string;
  productUrl: string;
}

export const emptyCoffeeDetails: CoffeeDetailsForm = {
  country: '',
  region: '',
  variety: '',
  process: '',
  tastingNotes: '',
  productUrl: '',
};

export function detailsFromLot(lot: CoffeeLot): CoffeeDetailsForm {
  return {
    country: lot.country ?? '',
    region: lot.region ?? '',
    variety: lot.variety ?? '',
    process: lot.process ?? '',
    tastingNotes: (lot.tastingNotes ?? []).join(', '),
    productUrl: lot.productUrl ?? '',
  };
}

function clean(value: string): string | undefined {
  return value.trim() || undefined;
}

export function detailsToLot(form: CoffeeDetailsForm): Pick<
  CoffeeLot,
  'country' | 'region' | 'variety' | 'process' | 'tastingNotes' | 'productUrl'
> {
  const notes = form.tastingNotes.split(',').map((note) => note.trim()).filter(Boolean);
  return {
    country: clean(form.country),
    region: clean(form.region),
    variety: clean(form.variety),
    process: clean(form.process),
    tastingNotes: notes.length > 0 ? notes : undefined,
    productUrl: clean(form.productUrl),
  };
}

const FILLED_LABELS: [keyof CoffeeDetailsForm | 'name', string][] = [
  ['name', 'name'],
  ['country', 'country'],
  ['region', 'region'],
  ['variety', 'variety'],
  ['process', 'process'],
  ['tastingNotes', 'notes'],
];

export interface FillResult<T extends CoffeeDetailsForm & { name: string }> {
  form: T;
  filled: string[];
  /** The name found on the page, when the person already has a different one. */
  otherName?: string;
}

/** Fills only boxes that are empty, so nothing the person typed is ever overwritten. */
export function fillFromCoffeeInfo<T extends CoffeeDetailsForm & { name: string }>(
  form: T,
  info: CoffeeInfo,
): FillResult<T> {
  const found: Partial<Record<keyof CoffeeDetailsForm | 'name', string>> = {
    name: info.name,
    country: info.country,
    region: info.region,
    variety: info.variety,
    process: info.process,
    tastingNotes: info.tastingNotes?.join(', '),
    productUrl: info.sourceUrl,
  };
  const next = { ...form };
  const filled: string[] = [];
  for (const [key, label] of FILLED_LABELS) {
    const value = found[key];
    if (value && !form[key].trim()) {
      next[key] = value;
      filled.push(label);
    }
  }
  if (!form.productUrl.trim() && info.sourceUrl) next.productUrl = info.sourceUrl;
  const otherName = info.name && form.name.trim() && info.name.toLowerCase() !== form.name.trim().toLowerCase()
    ? info.name
    : undefined;
  return { form: next, filled, otherName };
}

export function describeFilled(filled: string[]): string {
  return filled.length > 0
    ? `Filled in: ${filled.join(', ')}.`
    : 'Nothing new to fill in. Those boxes already have something in them.';
}

export type RoasterForLink = { roaster: Roaster } | { library: LibraryRoaster } | null;

/** Finds the roaster behind a coffee page: one already saved, or one from the built-in list. */
export async function findRoasterForLink(info: CoffeeInfo, roasters: Roaster[]): Promise<RoasterForLink> {
  let host = '';
  try {
    host = new URL(info.sourceUrl).hostname;
  } catch {
    // No usable address; the roaster name alone can still match.
  }
  const byHost = host ? await findLibraryRoasterByWebsiteHost(host) : null;
  let library = byHost;
  if (!library && info.roasterName) {
    const wanted = normalizeRoasterName(info.roasterName);
    library = (await loadRoasterLibrary()).find((entry) => normalizeRoasterName(entry.name) === wanted) ?? null;
  }
  const name = normalizeRoasterName(library?.name ?? info.roasterName ?? '');
  const saved = name ? roasters.find((roaster) => normalizeRoasterName(roaster.name) === name) : undefined;
  if (saved) return { roaster: saved };
  return library ? { library } : null;
}
