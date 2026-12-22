import type { CoffeeLot, Order } from '../types';
import { normalizeOrderStatus } from './orderLifecycle';
import type { StickerSize } from './stickerLayout';

export type StickerCoffeeDetails = Pick<CoffeeLot, 'roastDate' | 'country' | 'variety' | 'process' | 'tastingNotes'>;

export const DEFAULT_DOSE_GRAMS = 18;
const SIZE_KEY = 'fb_sticker_size';

export function localIsoDate(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

/** Whole doses in a bag; a part dose at the end is not counted. */
export function dosesPerBag(gramsPerBag: number, doseGrams: number): number | null {
  if (!Number.isFinite(gramsPerBag) || !Number.isFinite(doseGrams) || gramsPerBag <= 0 || doseGrams <= 0) return null;
  return Math.floor(gramsPerBag / doseGrams);
}

export function stickerFileName(coffeeName: string): string {
  const slug = coffeeName
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${slug || 'sticker'}.png`;
}

export function notesToText(notes: string[] | undefined): string {
  return (notes ?? []).join(', ');
}

export function textToNotes(text: string): string[] {
  return text.split(',').map((note) => note.trim()).filter(Boolean);
}

/** The roast date is only known once the coffee arrives, so a locked or finished order stays editable here. */
export function canSaveStickerDetails(order: Pick<Order, 'participantView' | 'sharedPlan' | 'status' | 'isArchived'>): boolean {
  if (!order.participantView) return true;
  return order.sharedPlan === true && normalizeOrderStatus(order.status, order.isArchived) === 'planning';
}

export function readStickerSize(): StickerSize {
  try {
    return localStorage.getItem(SIZE_KEY) === '50x30' ? '50x30' : '40x30';
  } catch {
    return '40x30';
  }
}

export function writeStickerSize(size: StickerSize): void {
  try {
    localStorage.setItem(SIZE_KEY, size);
  } catch {
    // The choice just is not remembered.
  }
}

export function canSharePicture(file: File): boolean {
  return typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
}

export function savePicture(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export type ShareOutcome = 'shared' | 'cancelled' | 'fell-back';

/** Sends the picture to the share sheet. If sharing fails for any reason except the person backing out, the picture is saved instead. */
export async function sharePicture(file: File): Promise<ShareOutcome> {
  try {
    await navigator.share({ files: [file], title: file.name });
    return 'shared';
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
    savePicture(file);
    return 'fell-back';
  }
}
