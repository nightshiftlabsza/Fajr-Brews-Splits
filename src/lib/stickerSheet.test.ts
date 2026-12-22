/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  canSaveStickerDetails,
  canSharePicture,
  dosesPerBag,
  localIsoDate,
  notesToText,
  readStickerSize,
  sharePicture,
  stickerFileName,
  textToNotes,
  writeStickerSize,
} from './stickerSheet';

const file = new File(['x'], 'cream-donut.png', { type: 'image/png' });

function setNavigator(values: { share?: unknown; canShare?: unknown }) {
  Object.defineProperty(navigator, 'share', { value: values.share, configurable: true, writable: true });
  Object.defineProperty(navigator, 'canShare', { value: values.canShare, configurable: true, writable: true });
}

afterEach(() => {
  setNavigator({});
  vi.restoreAllMocks();
});

describe('sticker sheet helpers', () => {
  it('writes today in local time, not UTC', () => {
    expect(localIsoDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });

  it('counts whole doses in a bag', () => {
    expect(dosesPerBag(250, 18)).toBe(13);
    expect(dosesPerBag(1000, 18)).toBe(55);
    expect(dosesPerBag(250, 0)).toBeNull();
    expect(dosesPerBag(250, Number.NaN)).toBeNull();
  });

  it('makes a plain file name from the coffee name', () => {
    expect(stickerFileName('Cream Donut')).toBe('cream-donut.png');
    expect(stickerFileName('Café “Año” #5')).toBe('cafe-ano-5.png');
    expect(stickerFileName('☕')).toBe('sticker.png');
  });

  it('turns tasting notes into text and back', () => {
    expect(notesToText(['Cherry', 'Vanilla'])).toBe('Cherry, Vanilla');
    expect(textToNotes(' Cherry ,, Vanilla ,')).toEqual(['Cherry', 'Vanilla']);
    expect(notesToText(undefined)).toBe('');
  });

  it('lets the owner save at any stage and a joined person only while planning', () => {
    expect(canSaveStickerDetails({ status: 'completed', isArchived: false })).toBe(true);
    expect(canSaveStickerDetails({ status: 'archived', isArchived: true })).toBe(true);
    expect(canSaveStickerDetails({ participantView: true, sharedPlan: true, status: 'planning', isArchived: false })).toBe(true);
    expect(canSaveStickerDetails({ participantView: true, sharedPlan: true, status: 'locked', isArchived: false })).toBe(false);
    expect(canSaveStickerDetails({ participantView: true, status: 'planning', isArchived: false })).toBe(false);
  });

  it('remembers the label size on this device', () => {
    localStorage.clear();
    expect(readStickerSize()).toBe('40x30');
    writeStickerSize('50x30');
    expect(readStickerSize()).toBe('50x30');
  });
});

describe('sharing the picture', () => {
  it('shares the file when the device can', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    setNavigator({ share, canShare: () => true });
    expect(canSharePicture(file)).toBe(true);
    await expect(sharePicture(file)).resolves.toBe('shared');
    expect(share).toHaveBeenCalledWith({ files: [file], title: 'cream-donut.png' });
  });

  it('cannot share on a device without file sharing', () => {
    setNavigator({});
    expect(canSharePicture(file)).toBe(false);
    setNavigator({ share: vi.fn(), canShare: () => false });
    expect(canSharePicture(file)).toBe(false);
  });

  it('does nothing more when the person closes the share sheet', async () => {
    setNavigator({ share: vi.fn().mockRejectedValue(new DOMException('closed', 'AbortError')), canShare: () => true });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    await expect(sharePicture(file)).resolves.toBe('cancelled');
    expect(click).not.toHaveBeenCalled();
  });

  it('saves the picture instead when sharing fails', async () => {
    setNavigator({ share: vi.fn().mockRejectedValue(new DOMException('blocked', 'NotAllowedError')), canShare: () => true });
    URL.createObjectURL = vi.fn(() => 'blob:picture');
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    await expect(sharePicture(file)).resolves.toBe('fell-back');
    expect(click).toHaveBeenCalledTimes(1);
  });
});
