import { describe, expect, it } from 'vitest';
import { formatRoastDate, layoutSticker, lineHeight, STICKER_MARGIN, STICKER_PIXELS } from './stickerLayout';
import type { MeasureText, StickerDetails, StickerSize } from './stickerLayout';

const measure: MeasureText = (text, px, bold) => text.length * px * (bold ? 0.5 : 0.45);

const base: StickerDetails = {
  roasterName: 'Anchorhead Coffee',
  coffeeName: 'Ethiopia Guji',
  country: 'Ethiopia',
  variety: 'Heirloom',
  process: 'Washed',
  tastingNotes: ['Jasmine', 'Peach'],
  roastDate: '2026-12-14',
  doseGrams: 18,
};

function layout(details: StickerDetails, size: StickerSize = '40x30', logo: { width: number; height: number } | null = null) {
  return layoutSticker(details, size, measure, logo);
}

function textsAt(result: ReturnType<typeof layout>, px?: number) {
  return result.texts.filter((item) => px === undefined || item.px === px);
}

describe('formatRoastDate', () => {
  it('writes day, short month and year in capitals', () => {
    expect(formatRoastDate('2026-12-14')).toBe('14 DEC 2026');
    expect(formatRoastDate('2026-01-05')).toBe('5 JAN 2026');
  });

  it('rejects missing, malformed and impossible dates', () => {
    expect(formatRoastDate(undefined)).toBeNull();
    expect(formatRoastDate('14/12/2026')).toBeNull();
    expect(formatRoastDate('2026-02-30')).toBeNull();
    expect(formatRoastDate('2026-13-01')).toBeNull();
  });
});

describe('layoutSticker', () => {
  it('uses the 203 dpi pixel sizes', () => {
    expect(layout(base, '40x30')).toMatchObject({ width: 320, height: 240 });
    expect(layout(base, '50x30')).toMatchObject({ width: 400, height: 240 });
  });

  it('shows the roast date on the right of the top row', () => {
    const date = layout(base).texts.find((item) => item.text.includes('14 DEC 2026'));
    expect(date).toMatchObject({ text: 'ROASTED 14 DEC 2026', align: 'right', x: 320 - STICKER_MARGIN });
  });

  it('draws a blank line to fill in by hand when there is no date', () => {
    const result = layout({ ...base, roastDate: undefined });
    expect(result.texts.some((item) => item.text === 'ROASTED ______')).toBe(true);
  });

  it('draws the blank line too when the date is not a real date', () => {
    const result = layout({ ...base, roastDate: '2026-02-31' });
    expect(result.texts.some((item) => item.text === 'ROASTED ______')).toBe(true);
  });

  it('stacks the date on two lines when one line does not fit beside the logo', () => {
    const wide: MeasureText = (text, px, bold) => measure(text, px, bold) * 1.5;
    const result = layoutSticker(base, '40x30', wide, { width: 400, height: 100 });
    expect(result.texts.map((item) => item.text)).toEqual(expect.arrayContaining(['ROASTED', '14 DEC 2026']));
  });

  it('keeps the logo shape within 56 px tall and 40% of the width, or half for a long thin one', () => {
    const wide = layout(base, '40x30', { width: 600, height: 60 }).logo;
    expect(wide).toMatchObject({ width: 160, height: 16 });
    const tall = layout(base, '40x30', { width: 100, height: 200 }).logo;
    expect(tall).toMatchObject({ width: 28, height: 56 });
    expect(layout(base, '50x30', { width: 600, height: 60 }).logo?.width).toBe(200);
    expect(layout(base, '50x30', { width: 300, height: 100 }).logo?.width).toBe(160);
  });

  it('shrinks a long word before breaking it', () => {
    const result = layout({ ...base, roasterName: 'Doubleshot Coffee', coffeeName: 'Supercalifragilist' });
    expect(result.texts.map((item) => item.text)).toEqual(expect.arrayContaining(['Doubleshot', 'Supercalifragilist']));
  });

  it('keeps two lines of details clear of the dose', () => {
    const result = layout({
      ...base, coffeeName: 'Hermanos Aguilera Reserve', tastingNotes: [], doseGrams: 18,
      country: 'Costa Rica', variety: 'SL28', process: 'Yeast Inoculated Natural',
    });
    const dose = result.texts.find((item) => item.text === '18 g');
    const details = result.texts.find((item) => item.text.includes('Yeast'));
    if (!dose || !details) throw new Error('missing text');
    const besideDose = details.y + lineHeight(details.px) > dose.y;
    expect(besideDose && details.x + measure(details.text, details.px, false) > dose.x - measure('18 g', dose.px, true)).toBe(false);
  });

  it('writes the roaster name in bold when there is no logo', () => {
    const result = layout({ ...base, roasterName: 'Anchorhead' });
    expect(result.logo).toBeNull();
    expect(result.texts.find((item) => item.text === 'Anchorhead')).toMatchObject({ bold: true, align: 'left' });
  });

  it('keeps a short coffee name at full size on one line', () => {
    const name = layout(base).texts.filter((item) => item.text === 'Ethiopia Guji');
    expect(name).toHaveLength(1);
    expect(name[0].px).toBe(40);
  });

  it('shrinks a long coffee name before cutting it off', () => {
    const name = 'Colombia Finca La Esperanza Pink Bourbon';
    const result = layout({ ...base, coffeeName: name, tastingNotes: [] });
    const lines = textsAt(result).filter((item) => item.bold && item.px >= 26 && item.px !== 24 && item.align === 'left' && item.y > 70);
    expect(lines.length).toBeLessThanOrEqual(2);
    expect(lines[0].px).toBeLessThan(40);
    expect(lines.map((item) => item.text).join(' ')).toBe(name);
  });

  it('cuts a very long coffee name with an ellipsis at the smallest size, between words', () => {
    const name = 'Colombia Finca La Esperanza Pink Bourbon Natural Anaerobic Extended Fermentation Competition Reserve Lot';
    const result = layout({ ...base, coffeeName: name, tastingNotes: [] });
    const lines = textsAt(result, 26);
    expect(lines).toHaveLength(2);
    expect(lines[1].text.endsWith('…')).toBe(true);
    expect(name.startsWith(lines[1].text.slice(0, -1).split(' ').slice(-1)[0])).toBe(false);
    const kept = `${lines[0].text} ${lines[1].text.slice(0, -1)}`;
    expect(name.startsWith(kept)).toBe(true);
    expect(name.charAt(kept.length)).toBe(' ');
  });

  it('breaks a single huge word instead of running off the edge', () => {
    const result = layout({ ...base, coffeeName: 'X'.repeat(80), tastingNotes: [] });
    for (const item of result.texts) {
      expect(measure(item.text, item.px, item.bold)).toBeLessThanOrEqual(320 - 2 * STICKER_MARGIN);
    }
  });

  it('drops missing parts of the country, variety and process line without stray dots', () => {
    const lines = (details: Partial<StickerDetails>) =>
      layout({ ...base, country: undefined, variety: undefined, process: undefined, tastingNotes: [], ...details }).texts.map((item) => item.text);
    expect(lines({ country: 'Kenya' })).toContain('Kenya');
    expect(lines({ country: 'Kenya', variety: '  ', process: 'Washed' })).toContain('Kenya · Washed');
    expect(lines({ variety: 'SL28', process: 'Washed' })).toContain('SL28 · Washed');
    expect(lines({ country: '' }).some((text) => text.includes('·'))).toBe(false);
  });

  it('puts country, variety and process on two rows, breaking between parts, when one row is too short', () => {
    const result = layout({ ...base, country: 'Colombia', variety: 'Caturra Chiroso', process: 'Yeast Inoculated Natural', tastingNotes: [] });
    const text = result.texts.map((item) => item.text);
    expect(text).toContain('Colombia · Caturra Chiroso');
    expect(text).toContain('Yeast Inoculated Natural');
    expect(text.some((line) => line.includes('…'))).toBe(false);
  });

  it('keeps the details on one row, as large as possible, when they fit', () => {
    const rows = (details: Partial<StickerDetails>) =>
      layout({ ...base, tastingNotes: [], ...details }).texts.filter((item) => !item.bold && item.text.includes('·'));
    expect(rows({ country: 'Kenya', variety: 'SL28', process: 'Washed' })).toMatchObject([{ px: 24 }]);
    expect(rows({})).toMatchObject([{ px: 22 }]);
  });

  it('cuts only the end of the details, with an ellipsis, when even two rows are not enough', () => {
    const long = layout({ ...base, process: 'Anaerobic natural extended fermentation with cold hold', tastingNotes: [] });
    const rows = long.texts.filter((item) => !item.bold && /Ethiopia|Anaerobic|Heirloom/.test(item.text));
    expect(rows).toHaveLength(2);
    expect(rows[0].text).toBe('Ethiopia · Heirloom');
    expect(rows[1].text.startsWith('Anaerobic')).toBe(true);
    expect(rows[1].text.endsWith('…')).toBe(true);
    expect(rows[0].px).toBe(20);
  });

  it('joins tasting notes with a dot', () => {
    const notes = layout(base).texts.filter((item) => !item.bold && item.text.includes('Jasmine'));
    expect(notes[0].text).toBe('Jasmine · Peach');
  });

  it('never starts or ends a notes line with a separator dot', () => {
    const notes = ['Jasmine blossom', 'Ripe peach', 'Bergamot zest', 'Brown sugar', 'Black tea'];
    const lines = layout({ ...base, coffeeName: 'Short', tastingNotes: notes }).texts.filter((item) => !item.bold && /Jasmine|Peach|peach|Bergamot|sugar|tea/.test(item.text));
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(line.text).not.toMatch(/^·|·$/);
  });

  it('leaves no gap and no notes lines when there are no tasting notes', () => {
    const withNotes = layout(base);
    const without = layout({ ...base, tastingNotes: ['', '  '] });
    expect(without.texts.length).toBe(withNotes.texts.length - 1);
    const metaOf = (result: ReturnType<typeof layout>) => result.texts.find((item) => item.text === 'Ethiopia · Heirloom · Washed');
    expect(metaOf(without)?.y).toBe(metaOf(withNotes)?.y);
  });

  it('shows at most three lines of notes and cuts the last with an ellipsis', () => {
    const notes = Array.from({ length: 30 }, (_, i) => `Note number ${i}`);
    const result = layout({ ...base, coffeeName: 'Short', tastingNotes: notes });
    const noteLines = result.texts.filter((item) => !item.bold && item.text.includes('Note number'));
    expect(noteLines.length).toBeLessThanOrEqual(3);
    expect(noteLines.length).toBeGreaterThan(0);
    expect(noteLines[noteLines.length - 1].text.endsWith('…')).toBe(true);
  });

  it('shows the dose at the bottom right, and only when it is a real amount', () => {
    expect(layout(base).texts.find((item) => item.text === '18 g')).toMatchObject({ align: 'right', x: 320 - STICKER_MARGIN, y: 240 - STICKER_MARGIN - lineHeight(24) });
    expect(layout({ ...base, doseGrams: 18.54 }).texts.some((item) => item.text === '18.5 g')).toBe(true);
    for (const doseGrams of [undefined, 0, -3, Number.NaN]) {
      expect(layout({ ...base, doseGrams }).texts.some((item) => item.text.endsWith(' g'))).toBe(false);
    }
  });

  it('keeps notes clear of the dose', () => {
    const notes = Array.from({ length: 30 }, (_, i) => `Note number ${i}`);
    const result = layout({ ...base, tastingNotes: notes });
    const dose = result.texts.find((item) => item.text === '18 g');
    if (!dose) throw new Error('no dose');
    const doseLeft = dose.x - measure(dose.text, dose.px, true);
    for (const item of result.texts.filter((line) => line !== dose && line.y + lineHeight(line.px) > dose.y)) {
      expect(item.x + measure(item.text, item.px, item.bold)).toBeLessThan(doseLeft);
    }
  });

  it.each([
    ['40x30' as const, 'short'],
    ['40x30' as const, 'long'],
    ['50x30' as const, 'long'],
  ])('never draws outside the margins (%s, %s details)', (size, kind) => {
    const long: StickerDetails = {
      roasterName: 'Seven Seeds Coffee Roasters Collective of Melbourne',
      coffeeName: 'Colombia Finca La Esperanza Pink Bourbon Natural Anaerobic Extended Fermentation Reserve',
      country: 'Colombia',
      variety: 'Pink Bourbon and Gesha',
      process: 'Anaerobic natural extended fermentation',
      tastingNotes: Array.from({ length: 12 }, (_, i) => `Tasting note ${i}`),
      roastDate: '2026-12-14',
      doseGrams: 18,
    };
    for (const logo of [null, { width: 500, height: 80 }]) {
      const result = layoutSticker(kind === 'long' ? long : base, size, measure, logo);
      const { width, height } = STICKER_PIXELS[size];
      for (const item of result.texts) {
        const textWidth = measure(item.text, item.px, item.bold);
        const itemLeft = item.align === 'left' ? item.x : item.x - textWidth;
        expect(itemLeft).toBeGreaterThanOrEqual(STICKER_MARGIN);
        expect(itemLeft + textWidth).toBeLessThanOrEqual(width - STICKER_MARGIN);
        expect(item.y).toBeGreaterThanOrEqual(STICKER_MARGIN);
        expect(item.y + lineHeight(item.px)).toBeLessThanOrEqual(height - STICKER_MARGIN);
      }
      if (result.logo) {
        expect(result.logo.x).toBeGreaterThanOrEqual(STICKER_MARGIN);
        expect(result.logo.x + result.logo.width).toBeLessThanOrEqual(width * 0.5 + STICKER_MARGIN);
        expect(result.logo.y).toBeGreaterThanOrEqual(STICKER_MARGIN);
        expect(result.logo.y + result.logo.height).toBeLessThanOrEqual(STICKER_MARGIN + 56);
      }
    }
  });

  it('never lets two lines of text overlap', () => {
    const result = layout({ ...base, coffeeName: 'A fairly long coffee name that wraps over two lines of text', tastingNotes: ['One', 'Two', 'Three', 'Four'] });
    const left = result.texts.filter((item) => item.align === 'left' && item.y > 60).sort((a, b) => a.y - b.y);
    for (let i = 1; i < left.length; i += 1) {
      expect(left[i].y).toBeGreaterThanOrEqual(left[i - 1].y + lineHeight(left[i - 1].px));
    }
  });
});
