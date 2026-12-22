import { describe, expect, it } from 'vitest';
import type { CoffeeLot, Roaster } from '../types';
import {
  describeFilled,
  detailsFromLot,
  detailsToLot,
  emptyCoffeeDetails,
  fillFromCoffeeInfo,
  findRoasterForLink,
} from './coffeeFill';

const info = {
  name: 'Daye Bensa',
  roasterName: 'Dak Coffee Roasters',
  country: 'Ethiopia',
  region: 'Sidama',
  tastingNotes: ['peach', 'jasmine'],
  sourceUrl: 'https://www.dakcoffeeroasters.com/products/daye-bensa',
};

const blank = { name: '', ...emptyCoffeeDetails };

describe('fillFromCoffeeInfo', () => {
  it('fills empty boxes and lists them in plain words', () => {
    const result = fillFromCoffeeInfo(blank, info);
    expect(result.form).toMatchObject({
      name: 'Daye Bensa', country: 'Ethiopia', region: 'Sidama',
      tastingNotes: 'peach, jasmine', productUrl: info.sourceUrl, variety: '',
    });
    expect(result.filled).toEqual(['name', 'country', 'region', 'notes']);
    expect(describeFilled(result.filled)).toBe('Filled in: name, country, region, notes.');
    expect(result.otherName).toBeUndefined();
  });

  it('never overwrites what the person typed, and offers the other name', () => {
    const typed = { ...blank, name: 'My Ethiopian', country: 'Kenya', tastingNotes: 'berry' };
    const result = fillFromCoffeeInfo(typed, info);
    expect(result.form).toMatchObject({ name: 'My Ethiopian', country: 'Kenya', tastingNotes: 'berry', region: 'Sidama' });
    expect(result.filled).toEqual(['region']);
    expect(result.otherName).toBe('Daye Bensa');
  });

  it('says so when there was nothing new, and does not offer a name that matches', () => {
    const full = { ...blank, name: 'daye bensa', country: 'A', region: 'B', tastingNotes: 'C', productUrl: 'https://x.example.com' };
    const result = fillFromCoffeeInfo(full, info);
    expect(result.filled).toEqual([]);
    expect(result.otherName).toBeUndefined();
    expect(result.form.productUrl).toBe('https://x.example.com');
    expect(describeFilled([])).toBe('Nothing new to fill in. Those boxes already have something in them.');
  });
});

describe('coffee details on a coffee', () => {
  it('round-trips through the form, trimming and dropping empty boxes', () => {
    const lot = { country: 'Kenya', tastingNotes: ['plum', 'cola'], productUrl: 'https://a.example.com' } as CoffeeLot;
    const form = detailsFromLot(lot);
    expect(form).toMatchObject({ country: 'Kenya', tastingNotes: 'plum, cola', region: '' });
    expect(detailsToLot({ ...form, region: '  Nyeri ', tastingNotes: ' plum ,, cola , ' })).toEqual({
      country: 'Kenya', region: 'Nyeri', variety: undefined, process: undefined,
      tastingNotes: ['plum', 'cola'], productUrl: 'https://a.example.com',
    });
    expect(detailsToLot(emptyCoffeeDetails).tastingNotes).toBeUndefined();
  });
});

describe('findRoasterForLink', () => {
  const saved = (name: string): Roaster => ({ id: 'r1', name, createdAt: '', updatedAt: '' } as Roaster);

  it('finds a roaster from the built-in list by the page address', async () => {
    const result = await findRoasterForLink({ sourceUrl: info.sourceUrl }, []);
    expect(result).toMatchObject({ library: { name: 'Dak Coffee Roasters' } });
  });

  it('prefers a roaster the group already saved', async () => {
    const mine = saved('dak coffee roasters');
    expect(await findRoasterForLink({ sourceUrl: info.sourceUrl }, [mine])).toEqual({ roaster: mine });
  });

  it('matches a saved roaster by the name on the page when the site is unknown', async () => {
    const mine = saved('Home Roaster');
    const result = await findRoasterForLink({ sourceUrl: 'https://shop.example.net/p/1', roasterName: 'Home  roaster' }, [mine]);
    expect(result).toEqual({ roaster: mine });
  });

  it('matches the built-in list by name', async () => {
    const result = await findRoasterForLink({ sourceUrl: 'https://shop.example.net/p/1', roasterName: 'La Cabra' }, []);
    expect(result).toMatchObject({ library: { name: 'La Cabra' } });
  });

  it('does nothing when nothing matches', async () => {
    expect(await findRoasterForLink({ sourceUrl: 'https://shop.example.net/p/1', roasterName: 'Nobody Roasts' }, [])).toBeNull();
    expect(await findRoasterForLink({ sourceUrl: 'not a link' }, [])).toBeNull();
  });
});
