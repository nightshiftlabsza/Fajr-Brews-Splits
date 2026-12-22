export type StickerSize = '40x30' | '50x30';

export const STICKER_PIXELS: Record<StickerSize, { width: number; height: number }> = {
  '40x30': { width: 320, height: 240 },
  '50x30': { width: 400, height: 240 },
};

export interface StickerDetails {
  roasterName: string;
  roasterLogoUrl?: string;
  coffeeName: string;
  country?: string;
  variety?: string;
  process?: string;
  tastingNotes: string[];
  roastDate?: string;
  doseGrams?: number;
}

export type MeasureText = (text: string, px: number, bold: boolean) => number;

export interface StickerText {
  text: string;
  x: number;
  /** Top of the line, in pixels. The line is lineHeight(px) tall. */
  y: number;
  px: number;
  bold: boolean;
  align: 'left' | 'right';
}

export interface StickerLogoBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface StickerLayout {
  width: number;
  height: number;
  texts: StickerText[];
  logo: StickerLogoBox | null;
}

export const STICKER_MARGIN = 12;
const TOP_ROW_HEIGHT = 56;
const TOP_ROW_SHARE = 0.4;
const WIDE_LOGO_SHARE = 0.5;
const WIDE_LOGO_RATIO = 4;
const GAP = 8;
const SMALL_GAP = 4;
const NAME_SIZES = [40, 38, 36, 34, 32, 30, 28, 26];
const META_SIZES = [24, 22, 20];
const NOTE_SIZES = [24, 22, 20];
const MAX_NOTE_LINES = 3;
const DOSE_PX = 24;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const ELLIPSIS = '…';
const SEPARATOR = ' · ';

export function lineHeight(px: number): number {
  return Math.round(px * 1.15);
}

export function formatRoastDate(iso: string | undefined): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

function formatDose(grams: number | undefined): string | null {
  if (grams === undefined || !Number.isFinite(grams) || grams <= 0) return null;
  return `${Math.round(grams * 10) / 10} g`;
}

function ellipsize(text: string, maxWidth: number, px: number, bold: boolean, measure: MeasureText): string {
  if (measure(text, px, bold) <= maxWidth) return text;
  let end = text.length;
  while (end > 0 && measure(text.slice(0, end).trimEnd() + ELLIPSIS, px, bold) > maxWidth) end -= 1;
  // Cut between words when there is one to cut at, so no half word is left behind.
  const wordStart = text.lastIndexOf(' ', end - 1);
  if (end > 0 && text[end] !== ' ' && wordStart > 0) end = wordStart;
  return end > 0 ? text.slice(0, end).replace(/[\s·,]+$/, '') + ELLIPSIS : '';
}

// A line that breaks next to a separator dot should not start or end with it.
function dropEdgeSeparator(line: string): string {
  return line.replace(/\s+·$/, '').replace(/^·\s+/, '');
}

interface Wrapped {
  lines: string[];
  cut: boolean;
  brokenWord: boolean;
}

// Greedy word wrap. A word wider than a whole line is broken by letter. When text is left
// over after the last allowed line, that line is cut with an ellipsis.
function wrap(
  text: string,
  widthForLine: (index: number) => number,
  maxLines: number,
  px: number,
  bold: boolean,
  measure: MeasureText,
): Wrapped {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  let index = 0;
  let brokenWord = false;

  while (index < words.length) {
    if (lines.length === maxLines - 1) {
      const rest = [current, ...words.slice(index)].filter(Boolean).join(' ');
      const width = widthForLine(lines.length);
      const last = ellipsize(rest, width, px, bold, measure);
      lines.push(last);
      return { lines: lines.map(dropEdgeSeparator), cut: last !== rest, brokenWord };
    }
    const width = widthForLine(lines.length);
    const word = words[index];
    const joined = current ? `${current} ${word}` : word;
    if (measure(joined, px, bold) <= width) {
      current = joined;
      index += 1;
    } else if (current) {
      lines.push(current);
      current = '';
    } else {
      let end = word.length - 1;
      while (end > 1 && measure(word.slice(0, end), px, bold) > width) end -= 1;
      brokenWord = true;
      lines.push(word.slice(0, end));
      words[index] = word.slice(end);
    }
  }
  if (current) lines.push(current);
  return { lines: lines.map(dropEdgeSeparator), cut: false, brokenWord };
}

function widest(lines: string[], px: number, bold: boolean, measure: MeasureText): number {
  return lines.reduce((max, line) => Math.max(max, measure(line, px, bold)), 0);
}

// Whole parts per line, so a line never breaks in the middle of "Yeast Inoculated Natural".
function packParts(parts: string[], maxLines: number, width: number, px: number, measure: MeasureText): string[] | null {
  const lines: string[] = [];
  let current = '';
  for (const part of parts) {
    if (measure(part, px, false) > width) return null;
    const joined = current ? `${current}${SEPARATOR}${part}` : part;
    if (measure(joined, px, false) <= width) {
      current = joined;
    } else {
      lines.push(current);
      current = part;
    }
  }
  if (current) lines.push(current);
  return lines.length <= maxLines ? lines : null;
}

// Country, variety and process on one line if they fit, else on two. Only when even two lines
// cannot hold them is the end (the process) cut with an ellipsis.
function layoutMeta(parts: string[], width: number, measure: MeasureText): { lines: string[]; px: number } {
  if (parts.length === 0) return { lines: [], px: META_SIZES[0] };
  for (const maxLines of [1, 2]) {
    for (const px of META_SIZES) {
      const lines = packParts(parts, maxLines, width, px, measure);
      if (lines) return { lines, px };
    }
  }
  const px = META_SIZES[META_SIZES.length - 1];
  const rest = [...parts];
  let first = '';
  while (rest.length) {
    const joined = first ? `${first}${SEPARATOR}${rest[0]}` : rest[0];
    if (measure(joined, px, false) > width) break;
    first = joined;
    rest.shift();
  }
  if (!first) return { lines: wrap(parts.join(SEPARATOR), () => width, 2, px, false, measure).lines, px };
  return { lines: [first, ellipsize(rest.join(SEPARATOR), width, px, false, measure)], px };
}

export function layoutSticker(
  details: StickerDetails,
  size: StickerSize,
  measure: MeasureText,
  logoSize: { width: number; height: number } | null,
): StickerLayout {
  const { width, height } = STICKER_PIXELS[size];
  const left = STICKER_MARGIN;
  const right = width - STICKER_MARGIN;
  const inner = right - left;
  const bottom = height - STICKER_MARGIN;
  const texts: StickerText[] = [];
  let logo: StickerLogoBox | null = null;

  // Row 1: logo (or roaster name) on the left, roast date on the right.
  const leftMax = Math.floor(width * TOP_ROW_SHARE);
  let leftUsed: number;
  if (logoSize && logoSize.width > 0 && logoSize.height > 0) {
    const logoMax = logoSize.width / logoSize.height >= WIDE_LOGO_RATIO ? Math.floor(width * WIDE_LOGO_SHARE) : leftMax;
    const scale = Math.min(logoMax / logoSize.width, TOP_ROW_HEIGHT / logoSize.height);
    const logoWidth = Math.max(1, Math.floor(logoSize.width * scale));
    const logoHeight = Math.max(1, Math.floor(logoSize.height * scale));
    logo = { x: left, y: left + Math.floor((TOP_ROW_HEIGHT - logoHeight) / 2), width: logoWidth, height: logoHeight };
    leftUsed = logoWidth;
  } else {
    const roasterName = details.roasterName.trim();
    let chosen: { px: number; lines: string[] } | null = null;
    for (let px = 24; px >= 16 && !chosen; px -= 2) {
      const fit = wrap(roasterName, () => leftMax, 2, px, true, measure);
      if ((!fit.cut && !fit.brokenWord) || px === 16) chosen = { px, lines: fit.lines };
    }
    const { px, lines } = chosen ?? { px: 16, lines: [] };
    const top = left + Math.floor((TOP_ROW_HEIGHT - lines.length * lineHeight(px)) / 2);
    lines.forEach((line, i) => texts.push({ text: line, x: left, y: top + i * lineHeight(px), px, bold: true, align: 'left' }));
    leftUsed = widest(lines, px, true, measure);
  }

  const datePart = formatRoastDate(details.roastDate) ?? '______';
  const dateRoom = right - (left + leftUsed + GAP);
  let dateLines: string[] = [];
  let datePx = 16;
  for (let px = 20; px >= 16; px -= 2) {
    if (measure(`ROASTED ${datePart}`, px, true) <= dateRoom) {
      dateLines = [`ROASTED ${datePart}`];
      datePx = px;
      break;
    }
  }
  if (dateLines.length === 0) {
    dateLines = ['ROASTED', datePart];
    for (let px = 20; px >= 16; px -= 2) {
      datePx = px;
      if (widest(dateLines, px, true, measure) <= dateRoom) break;
    }
  }
  const dateTop = left + Math.floor((TOP_ROW_HEIGHT - dateLines.length * lineHeight(datePx)) / 2);
  dateLines.forEach((line, i) =>
    texts.push({ text: line, x: right, y: dateTop + i * lineHeight(datePx), px: datePx, bold: true, align: 'right' }),
  );

  const dose = formatDose(details.doseGrams);
  const doseTop = bottom - lineHeight(DOSE_PX);
  const doseWidth = dose ? measure(dose, DOSE_PX, true) : 0;

  // Row 3 text does not depend on the name size, so work it out first.
  const metaParts = [details.country, details.variety, details.process]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part));
  const meta = layoutMeta(metaParts, inner, measure);
  const metaPx = meta.px;
  const metaLines = meta.lines;

  const notesText = details.tastingNotes
    .map((note) => note.trim())
    .filter(Boolean)
    .join(SEPARATOR);
  const notesWidth = (top: number, px: number) => (index: number) =>
    top + index * lineHeight(px) + lineHeight(px) > doseTop && dose ? inner - doseWidth - GAP : inner;

  const rowTwoTop = left + TOP_ROW_HEIGHT + GAP;
  const nameText = details.coffeeName.trim();

  interface Plan {
    namePx: number;
    nameLines: string[];
    metaTop: number;
    notesTop: number;
    notesPx: number;
    notesLines: string[];
  }
  let plan: Plan | null = null;
  let fallback: Plan | null = null;

  for (const namePx of NAME_SIZES) {
    const name = wrap(nameText, () => inner, 2, namePx, true, measure);
    const nameBottom = rowTwoTop + name.lines.length * lineHeight(namePx);
    const metaTop = nameBottom + SMALL_GAP;
    const notesTop = (metaLines.length ? metaTop + metaLines.length * lineHeight(metaPx) : nameBottom) + GAP - SMALL_GAP;

    let notesPx = NOTE_SIZES[NOTE_SIZES.length - 1];
    let notesLines: string[] = [];
    let notesFit = notesText === '';
    if (notesText) {
      for (const px of NOTE_SIZES) {
        const room = Math.min(MAX_NOTE_LINES, Math.floor((bottom - notesTop) / lineHeight(px)));
        if (room < 1) continue;
        const fit = wrap(notesText, notesWidth(notesTop, px), room, px, false, measure);
        if (!fit.cut) {
          notesPx = px;
          notesLines = fit.lines;
          notesFit = true;
          break;
        }
      }
    }
    // The details may only sit beside the dose when there is room for both.
    const metaClear = metaLines.every((line, i) =>
      measure(line, metaPx, false) <= notesWidth(metaTop, metaPx)(i));
    const candidate = { namePx, nameLines: name.lines, metaTop, notesTop, notesPx, notesLines };
    if (notesFit && metaClear && !name.cut && !name.brokenWord) {
      plan = candidate;
      break;
    }
    if (namePx === NAME_SIZES[NAME_SIZES.length - 1]) {
      const room = Math.min(MAX_NOTE_LINES, Math.floor((bottom - notesTop) / lineHeight(notesPx)));
      const cutNotes = notesText && room >= 1 ? wrap(notesText, notesWidth(notesTop, notesPx), room, notesPx, false, measure).lines : [];
      fallback = { ...candidate, notesLines: cutNotes };
    }
  }

  const chosen = plan ?? fallback;
  if (chosen) {
    chosen.nameLines.forEach((line, i) =>
      texts.push({ text: line, x: left, y: rowTwoTop + i * lineHeight(chosen.namePx), px: chosen.namePx, bold: true, align: 'left' }),
    );
    metaLines.forEach((line, i) =>
      texts.push({ text: line, x: left, y: chosen.metaTop + i * lineHeight(metaPx), px: metaPx, bold: false, align: 'left' }),
    );
    chosen.notesLines.forEach((line, i) =>
      texts.push({ text: line, x: left, y: chosen.notesTop + i * lineHeight(chosen.notesPx), px: chosen.notesPx, bold: false, align: 'left' }),
    );
  }
  if (dose) texts.push({ text: dose, x: right, y: doseTop, px: DOSE_PX, bold: true, align: 'right' });

  return { width, height, texts, logo };
}
