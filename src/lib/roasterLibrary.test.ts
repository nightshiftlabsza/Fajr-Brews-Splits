import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  findLibraryRoasterByWebsiteHost,
  getLibraryLogoUrl,
  loadRoasterLibrary,
  searchRoasterLibrary,
  type LibraryRoaster,
} from './roasterLibrary';

const library = (names: string[]): LibraryRoaster[] => names.map((name) => ({
  id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  name,
  region: 'Test',
  website: 'https://example.com',
}));

describe('roaster library data', () => {
  it('loads once and every entry has a logo file', async () => {
    const data = await loadRoasterLibrary();
    expect(data.length).toBeGreaterThan(200);
    expect(new Set(data.map((r) => r.name.toLowerCase())).size).toBe(data.length);
    const missing = data.filter((r) => !existsSync(`public${getLibraryLogoUrl(r)}`));
    expect(missing).toEqual([]);
    expect(await loadRoasterLibrary()).toBe(data);
  });

  it('finds the right roaster for common searches', async () => {
    const data = await loadRoasterLibrary();
    const first = (query: string) => searchRoasterLibrary(data, query)[0]?.name;
    expect(first('dak')).toBe('Dak Coffee Roasters');
    expect(first('DAK')).toBe('Dak Coffee Roasters');
    expect(first('la cab')).toBe('La Cabra');
    expect(first('tobys')).toBe("Toby's Estate");
    expect(first("toby's")).toBe("Toby's Estate");
  });

  it('builds the logo path from the id', () => {
    expect(getLibraryLogoUrl({ id: 'dak-coffee-roasters' })).toBe('/roaster-logos/dak-coffee-roasters.png');
  });

  it('finds a roaster by website host, with or without www', async () => {
    expect((await findLibraryRoasterByWebsiteHost('www.dakcoffeeroasters.com'))?.name).toBe('Dak Coffee Roasters');
    expect((await findLibraryRoasterByWebsiteHost('DAKCOFFEEROASTERS.COM'))?.name).toBe('Dak Coffee Roasters');
    expect(await findLibraryRoasterByWebsiteHost('nope.example')).toBeNull();
    expect(await findLibraryRoasterByWebsiteHost('')).toBeNull();
  });
});

describe('searchRoasterLibrary', () => {
  const sample = library(['Black Cat Coffee', 'Cat and Cloud', 'Copycat Roasters', 'Café Imports', 'The Coffee Company']);

  it('ranks name start, then word start, then anywhere', () => {
    expect(searchRoasterLibrary(sample, 'cat').map((r) => r.name)).toEqual([
      'Cat and Cloud',
      'Black Cat Coffee',
      'Copycat Roasters',
    ]);
  });

  it('ignores accents and case', () => {
    expect(searchRoasterLibrary(sample, 'CAFE')[0]?.name).toBe('Café Imports');
    expect(searchRoasterLibrary(sample, 'café')[0]?.name).toBe('Café Imports');
  });

  it('ignores filler words when ranking', () => {
    const data = library(['Red Collective', 'The Coffee Collective']);
    expect(searchRoasterLibrary(data, 'coll').map((r) => r.name)).toEqual(['The Coffee Collective', 'Red Collective']);
    expect(searchRoasterLibrary(library(['Dak Coffee Roasters']), 'dak coffee roasters')).toHaveLength(1);
    expect(searchRoasterLibrary(sample, 'coffee')).toHaveLength(2);
  });

  it('returns at most 6 and nothing for an empty search', () => {
    const many = library(Array.from({ length: 12 }, (_, i) => `Alpha ${i}`));
    expect(searchRoasterLibrary(many, 'alp')).toHaveLength(6);
    expect(searchRoasterLibrary(many, '   ')).toEqual([]);
    expect(searchRoasterLibrary(many, '%%')).toEqual([]);
  });

  it('leaves out roasters already saved, before the limit is applied', () => {
    const many = library(Array.from({ length: 8 }, (_, i) => `Alpha ${i}`));
    const result = searchRoasterLibrary(many, 'alpha', ['  alpha   0 ', 'ALPHA 1']);
    expect(result).toHaveLength(6);
    expect(result.map((r) => r.name)).not.toContain('Alpha 0');
    expect(result.map((r) => r.name)).not.toContain('Alpha 1');
  });
});
