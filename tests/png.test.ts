import { describe, expect, it } from 'vitest';
import { decodePng, parsePng, writePng } from '../src/core/png.ts';

const header = (width: number, height: number) => ({ width, height, bits: 8, colour: 6, interlaced: false, animated: false, chunks: [{ type: 'IHDR', data: new Uint8Array([0, 0, width >> 8, width & 255, 0, 0, height >> 8, height & 255, 8, 6, 0, 0, 0]) }], location: false });
describe('writing PNGs', () => {
  it('gives back the same pixels, with transparency', () => {
    const w = 33, h = 21, pixels = new Uint8Array(w * h * 4).map((_, i) => (i * 131 + (i >> 3) * 17) & 255), rows = new Uint8Array((w * 4 + 1) * h);
    for (let y = 0; y < h; y++) rows.set(pixels.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1); // each row starts with its filter, here none
    const out = parsePng(writePng(header(w, h), 6, rows)); expect(out).toMatchObject({ width: w, height: h, colour: 6 }); expect([...decodePng(out)!]).toEqual([...pixels]);
  });
});
