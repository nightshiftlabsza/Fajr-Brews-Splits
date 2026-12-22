import { normalizeRoasterName } from './roasters';

export interface LibraryRoaster {
  id: string;
  name: string;
  region: string;
  website: string;
}

const MAX_LIBRARY_SUGGESTIONS = 6;

const FILLER_WORDS = new Set(['coffee', 'roasters', 'roasting', 'roastery', 'company', 'the']);

let libraryPromise: Promise<LibraryRoaster[]> | null = null;

// Loaded on demand so the roaster list stays out of the main bundle.
export function loadRoasterLibrary(): Promise<LibraryRoaster[]> {
  if (!libraryPromise) {
    libraryPromise = import('../data/roasterLibrary.json')
      .then((module) => module.default as LibraryRoaster[])
      .catch((error: unknown) => {
        libraryPromise = null;
        throw error;
      });
  }
  return libraryPromise;
}

export function getLibraryLogoUrl(roaster: Pick<LibraryRoaster, 'id'>): string {
  return `/roaster-logos/${roaster.id}.png`;
}

function toWords(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

// Filler words are dropped so "dak" ranks the same as "dak coffee". A name or
// search made only of filler words keeps them, otherwise it could never match.
function withoutFiller(words: string[]): string[] {
  const kept = words.filter((word) => !FILLER_WORDS.has(word));
  return kept.length ? kept : words;
}

function matchRank(name: string, query: string): number {
  if (name.startsWith(query)) return 0;
  if (name.includes(` ${query}`)) return 1;
  return name.includes(query) ? 2 : -1;
}

export function searchRoasterLibrary(
  library: LibraryRoaster[],
  query: string,
  existingNames: Iterable<string> = [],
): LibraryRoaster[] {
  const queryWords = toWords(query);
  if (!queryWords.length) return [];

  const taken = new Set(Array.from(existingNames, normalizeRoasterName));
  const queryFilterable = queryWords.some((word) => !FILLER_WORDS.has(word));
  const needle = (queryFilterable ? withoutFiller(queryWords) : queryWords).join(' ');

  return library
    .filter((roaster) => !taken.has(normalizeRoasterName(roaster.name)))
    .map((roaster) => {
      const words = toWords(roaster.name);
      const haystack = (queryFilterable ? withoutFiller(words) : words).join(' ');
      return { roaster, rank: matchRank(haystack, needle), length: haystack.length };
    })
    .filter((entry) => entry.rank >= 0)
    .sort((left, right) => (
      left.rank - right.rank
      || left.length - right.length
      || left.roaster.name.localeCompare(right.roaster.name)
    ))
    .slice(0, MAX_LIBRARY_SUGGESTIONS)
    .map((entry) => entry.roaster);
}

export async function findLibraryRoasterByWebsiteHost(host: string): Promise<LibraryRoaster | null> {
  const wanted = host.trim().toLowerCase().replace(/^www\./, '');
  if (!wanted) return null;
  const library = await loadRoasterLibrary();
  return library.find((roaster) => {
    try {
      return new URL(roaster.website).hostname.toLowerCase().replace(/^www\./, '') === wanted;
    } catch {
      return false;
    }
  }) ?? null;
}
