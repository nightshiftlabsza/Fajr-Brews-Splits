import { layoutSticker, lineHeight, STICKER_PIXELS } from './stickerLayout';
import type { MeasureText, StickerDetails, StickerSize } from './stickerLayout';

const BLACK_WHITE_CUTOFF = 128;

function fontFor(family: string, px: number, bold: boolean): string {
  return `${bold ? 700 : 400} ${px}px ${family}`;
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

export function toPureBlackAndWhite(context: CanvasRenderingContext2D, width: number, height: number): void {
  const image = context.getImageData(0, 0, width, height);
  const { data } = image;
  for (let i = 0; i < data.length; i += 4) {
    const luminance = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    const value = luminance < BLACK_WHITE_CUTOFF ? 0 : 255;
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
  await Promise.allSettled([document.fonts.load(fontFor(family, 20, false)), document.fonts.load(fontFor(family, 20, true))]);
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
  const layout = layoutSticker(details, size, measure, logo ? { width: logo.naturalWidth, height: logo.naturalHeight } : null);

  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.fillStyle = '#000000';
  context.textBaseline = 'top';

  if (logo && layout.logo) {
    context.imageSmoothingEnabled = true;
    context.drawImage(logo, layout.logo.x, layout.logo.y, layout.logo.width, layout.logo.height);
  }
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
