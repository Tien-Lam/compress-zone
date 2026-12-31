import { readdirSync, readFileSync } from 'node:fs';
import { GifReader } from 'omggif';
import { describe, expect, it } from 'vitest';
import { distance, encodeGif, parseGif, play, type Gif } from '../src/core/gif.ts';

const dir = new URL('../testfiles/small/gif/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith('.gif'));
const shown = (g: Gif) => { const out: Uint8Array[] = []; play(g, (c) => { out.push(c.slice()); }); return out; };
const worst = (a: Uint8Array[], b: Uint8Array[]) => {
  let max = 0;
  a.forEach((x, i) => { for (let k = 0; k < x.length; k += 4) {
    if (x[k + 3] !== b[i][k + 3]) max = Infinity;
    if (x[k + 3]) max = Math.max(max, distance(x[k] - b[i][k], x[k + 1] - b[i][k + 1], x[k + 2] - b[i][k + 2]));
  } });
  return max;
};
const timing = (g: Gif) => [g.loops, ...g.frames.map((f) => [f.delay, f.disposal])];

/** A GIF built by hand: interlaced, plays once, and its transparent index lies outside the palette. */
function awkward(): Gif {
  const width = 37, height = 29, palette = new Uint8Array(64 * 3).map((_, i) => (i * 37) % 256);
  const frame = (seed: number) => ({ x: 0, y: 0, width, height, delay: 7, disposal: 1, interlaced: true, transparent: 64,
    indices: new Uint8Array(width * height).map((_, i) => (i + seed) % 5 === 0 && seed ? 64 : ((i * i + seed) >> 3) % 64) });
  return { width, height, palette, background: 0, aspect: 0, extras: [], frames: [frame(0), frame(3)] };
}

describe('GIF encoder', () => {
  it('has files to test', () => expect(files.length).toBeGreaterThan(5));
  for (const name of files) {
    const source = readFileSync(new URL(name, dir)), gif = parseGif(source), pictures = shown(gif);
    it(`${name}: exact mode changes no shown pixel, delay or loop count`, () => {
      const back = parseGif(encodeGif(gif, 0));
      expect(worst(pictures, shown(back))).toBe(0);
      expect(timing(back)).toEqual(timing(gif));
    });
    it(`${name}: no pixel exceeds the error limit`, () => {
      for (const limit of [100, 800]) expect(worst(pictures, shown(parseGif(encodeGif(gif, limit))))).toBeLessThanOrEqual(limit);
    });
    it(`${name}: an independent decoder agrees`, () => {
      const out = encodeGif(gif, 300), r = new GifReader(out);
      expect(r.numFrames()).toBe(gif.frames.length);
      if (gif.frames.some((f) => f.disposal > 1)) return; // omggif leaves disposal to its caller
      const canvas = new Uint8Array(gif.width * gif.height * 4);
      const ours = shown(parseGif(out));
      for (let i = 0; i < r.numFrames(); i++) { r.decodeAndBlitFrameRGBA(i, canvas); expect(worst([ours[i]], [canvas])).toBe(0); }
    });
  }
  it('handles interlacing, play-once and an out-of-range transparent index', () => {
    const g = awkward(), back = parseGif(encodeGif(g, 0));
    expect(worst(shown(g), shown(back))).toBe(0);
    expect(back.loops).toBeUndefined();
    expect(worst(shown(g), shown(parseGif(encodeGif(g, 500))))).toBeLessThanOrEqual(500);
  });
});
