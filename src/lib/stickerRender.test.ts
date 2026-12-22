import { describe, expect, it } from 'vitest';
import { toPureBlackAndWhite } from './stickerRender';

describe('toPureBlackAndWhite', () => {
  it('turns every grey or coloured pixel pure black or pure white and fully opaque', () => {
    const pixels = [
      [0, 0, 0, 255], [255, 255, 255, 255], [127, 127, 127, 255], [129, 129, 129, 255],
      [200, 30, 30, 255], [30, 200, 30, 128], [250, 250, 250, 0],
    ];
    const image = { data: new Uint8ClampedArray(pixels.flat()) };
    const context = {
      getImageData: () => image,
      putImageData: () => undefined,
    } as unknown as CanvasRenderingContext2D;

    toPureBlackAndWhite(context, pixels.length, 1);

    const out = Array.from({ length: pixels.length }, (_, i) => Array.from(image.data.slice(i * 4, i * 4 + 4)));
    for (const [r, g, b, a] of out) {
      expect([0, 255]).toContain(r);
      expect(g).toBe(r);
      expect(b).toBe(r);
      expect(a).toBe(255);
    }
    expect(out.map(([r]) => r)).toEqual([0, 255, 0, 255, 0, 255, 255]);
  });
});
