import { describe, expect, it } from 'vitest';
import { chooseCrops, shrink } from '../src/core/crops.ts';
import { settle } from '../src/engines/settle.ts';
import type { Result } from '../src/engines/types.ts';

const file = (n: number) => new Uint8Array(n), best = (n: number): Result => ({ output: file(n), badge: 'Looks the same', score: 86, detail: {} });
describe('which result wins', () => {
  it('never returns anything larger', () => { expect(settle(100, file(120), best(110), '', {}, false)).toMatchObject({ badge: 'Original kept' }); expect(settle(100, file(120), best(110), '', {}, false).output).toBeUndefined(); });
  it('prefers no change when the lossy version adds less than 5 points', () => expect(settle(100, file(80), best(77), '', {}, false)).toMatchObject({ badge: 'No change', exactSize: 80 }));
  it('takes the lossy version when it earns its place', () => expect(settle(100, file(80), best(70), '', {}, false)).toMatchObject({ badge: 'Looks the same' }));
});
describe('choosing areas to score', () => {
  it('stays on multiples of 16 and inside the picture, with different areas for the check', () => {
    const width = 2000, height = 1500, data = new Uint8ClampedArray(width * height * 4).map((_, i) => (i * 7919) % 251), { search, check } = chooseCrops({ data, width, height });
    for (const r of [...search, ...check]) { expect(r.x % 16).toBe(0); expect(r.y % 16).toBe(0); expect(r.x + r.width).toBeLessThanOrEqual(width); expect(r.y + r.height).toBeLessThanOrEqual(height); }
    for (const c of check) expect(search).not.toContainEqual(c);
  });
  it('scores small pictures whole', () => expect(chooseCrops({ data: new Uint8Array(640 * 480 * 4), width: 640, height: 480 }).check).toEqual([{ x: 0, y: 0, width: 640, height: 480 }]));
});
describe('shrinking', () => {
  it('keeps flat colour flat, and does not let hidden colour bleed in', () => {
    const data = new Uint8ClampedArray(40 * 40 * 4); for (let i = 0; i < 1600; i++) data.set(i % 40 < 20 ? [200, 100, 50, 255] : [0, 255, 0, 0], i * 4);
    const out = shrink({ data, width: 40, height: 40 }, 10, 10); expect([...out.data.subarray(0, 4)]).toEqual([200, 100, 50, 255]);
    for (let i = 0; i < 100; i++) if (out.data[i * 4 + 3] > 8) expect(Math.abs(out.data[i * 4] - 200)).toBeLessThan(6);
  });
});
