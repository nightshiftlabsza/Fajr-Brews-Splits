import { layoutSticker, lineHeight, STICKER_PIXELS } from './stickerLayout';
import type { MeasureText, StickerDetails, StickerLogoBox, StickerSize } from './stickerLayout';

const BLACK_WHITE_CUTOFF = 128;
// Thin strokes go pale when a logo is shrunk, so a mostly white logo keeps its lighter greys as black.
const THIN_LOGO_CUTOFF = 170;

function fontFor(family: string, px: number, bold: boolean): string {
  // Regular strokes are one pixel wide at this size and break up in print, so plain text is drawn at medium weight.
  return `${bold ? 700 : 550} ${px}px ${family}`;
}

function loadLogo(url: string | undefined): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image.naturalWidth > 0 && image.naturalHeight > 0 ? image : null);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

/** Draws the logo in black and white. Returns false, leaving the space white, when it would print as a blank or a solid block. */
function drawLogo(context: CanvasRenderingContext2D, logo: HTMLImageElement, box: StickerLogoBox): boolean {
  const { x, y, width, height } = box;
  context.imageSmoothingQuality = 'high';
  context.drawImage(logo, x, y, width, height);
  const image = context.getImageData(x, y, width, height);
  const blackShare = (cutoff: number) => {
    let black = 0;
    for (let i = 0; i < image.data.length; i += 4) if (luminanceAt(image.data, i) < cutoff) black += 1;
    return black / (width * height);
  };
  const cutoff = blackShare(BLACK_WHITE_CUTOFF) > 0.5 ? BLACK_WHITE_CUTOFF : THIN_LOGO_CUTOFF;
  const share = blackShare(cutoff);
  if (share < 0.02 || share > 0.95) {
    context.fillStyle = '#ffffff';
    context.fillRect(x, y, width, height);
    return false;
  }
  for (let i = 0; i < image.data.length; i += 4) {
    image.data.fill(luminanceAt(image.data, i) < cutoff ? 0 : 255, i, i + 3);
  }
  context.putImageData(image, x, y);
  return true;
}

function luminanceAt(data: Uint8ClampedArray, i: number): number {
  return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
}

export function toPureBlackAndWhite(context: CanvasRenderingContext2D, width: number, height: number): void {
  const image = context.getImageData(0, 0, width, height);
  const { data } = image;
  for (let i = 0; i < data.length; i += 4) {
    const value = luminanceAt(data, i) < BLACK_WHITE_CUTOFF ? 0 : 255;
    data[i] = value;
    data[i + 1] = value;
    data[i + 2] = value;
    data[i + 3] = 255;
  }
  context.putImageData(image, 0, 0);
}

export async function renderStickerPng(details: StickerDetails, size: StickerSize): Promise<Blob> {
  const { width, height } = STICKER_PIXELS[size];
  const family = getComputedStyle(document.body).fontFamily;
  // The app's fallback font faces use local() sources that may not exist on this device, which makes load() reject. The real font still loads.
  // The words are passed in because letters such as "ř" live in a separate font file that is only fetched when asked for.
  const words = [details.roasterName, details.coffeeName, details.country, details.variety, details.process, ...details.tastingNotes].join(' ');
  await Promise.allSettled([document.fonts.load(fontFor(family, 20, false), words), document.fonts.load(fontFor(family, 20, true), words)]);
  await document.fonts.ready;

  const logo = await loadLogo(details.roasterLogoUrl);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Could not draw the sticker.');

  const measure: MeasureText = (text, px, bold) => {
    context.font = fontFor(family, px, bold);
    return context.measureText(text).width;
  };
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);

  let layout = layoutSticker(details, size, measure, logo ? { width: logo.naturalWidth, height: logo.naturalHeight } : null);
  if (logo && layout.logo && !drawLogo(context, logo, layout.logo)) layout = layoutSticker(details, size, measure, null);

  context.fillStyle = '#000000';
  context.textBaseline = 'top';
  for (const item of layout.texts) {
    context.font = fontFor(family, item.px, item.bold);
    context.textAlign = item.align;
    context.fillText(item.text, item.x, item.y + Math.round((lineHeight(item.px) - item.px) / 2));
  }

  toPureBlackAndWhite(context, width, height);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not save the sticker picture.'))), 'image/png');
  });
}
