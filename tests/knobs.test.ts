import { describe, expect, it } from 'vitest';
import { thinned } from '../src/core/gif.ts';
import { fit, grade, settle, startFor } from '../src/engines/settle.ts';
import { thin } from '../src/core/thin.ts';
import { groupOf, groups, meaning, tellKnobs, type Group } from '../src/testpage/knobs.ts';
import { settings } from '../src/settings.ts';

describe('labels for settings chosen by hand', () => {
  it('come from the score, and a reduced file never "looks the same"', () => {
    expect([95, 85, 84.9, 70, 69.9, 30, -200, NaN].map((s) => grade(s, false))).toEqual(['Looks the same', 'Looks the same', 'High quality', 'High quality', ...Array(4).fill('Visible quality loss')]);
    expect([99, 70, 69.9].map((s) => grade(s, true))).toEqual(['High quality', 'High quality', 'Visible quality loss']);
  });
  it('are the ones the slider promised', () => {
    for (let s = 30; s <= 95; s += 5) { for (const g of ['photo', 'png', 'pdf'] as Group[]) expect(meaning(g, s)).toBe(grade(s, false)); expect(meaning('gif', s)).toBe(grade(s, true)); expect(meaning('video', s)).toBe(s >= settings.target.videoAverage ? 'High quality' : 'Visible quality loss'); }
  });
});
describe('settings chosen by hand', () => {
  it('start where Recommended is', () => {
    const usual = Object.fromEntries(Object.entries(groups).map(([g, { knobs }]) => [g, knobs.flatMap((k) => ('usual' in k ? [k.usual] : []))]));
    expect(usual).toEqual({ photo: [settings.target.image], png: [settings.target.image], webp: [settings.target.image], gif: [settings.target.gif], pdf: [settings.target.pdfImage], video: [settings.target.videoAverage] });
    for (const { knobs } of Object.values(groups)) for (const k of knobs) if ('choices' in k) expect(k.choices[0][1]).toBeUndefined();
    expect(startFor(86, 85)).toBe(86); expect(startFor(86, 95)).toBe(86); expect(startFor(86, 50)).toBeLessThan(60);
  });
  it('take any saving, but never a larger file', () => {
    const file = (n: number) => new Uint8Array(n), best = (n: number) => ({ output: file(n), badge: 'High quality' as const, detail: { reducedFrom: 'x' } });
    expect(settle(100, file(98), best(97), '', {}, false, 0)).toMatchObject({ badge: 'High quality', detail: { reducedFrom: 'x' } });
    for (const n of [98, 100, 130]) { const r = settle(100, file(98), best(n), '', {}, false, 0); expect(r.badge).toBe('No change'); expect(r.detail).toEqual({}); }
    expect(settle(100, undefined, best(100), '', {}, false, 0).output).toBeUndefined();
  });
  it('never enlarge', () => { expect(fit(800, 600, 1600)).toEqual([800, 600]); expect(fit(4000, 3000, 1600)).toEqual([1600, 1200]); expect(fit(3000, 4000)).toEqual([3000, 4000]); expect(fit(5000, 1, 100)).toEqual([100, 1]); });
  it('are told back in words', () => { expect(tellKnobs({ mode: 'recommended' })).toBeUndefined(); expect(tellKnobs({ mode: 'custom', knobs: { quality: 60, longSide: 1600, extras: false } })).toBe('quality 60, longest side 1600 pixels, without hidden extras'); expect(tellKnobs({ mode: 'custom', knobs: { dpi: 0 } })).toBe('photos never reduced'); });
  it('exist for every type the page compresses', () => { for (const k of ['jpeg', 'png', 'gif', 'pdf', 'mp4', 'mov', 'webm'] as const) expect(groupOf(k)).toBeDefined(); expect(groupOf('heic')).toBeUndefined(); });
});
describe('fewer frames', () => {
  it('keep the length of a GIF, counting unmarked frames as programs show them', () => {
    expect(thinned([5, 6, 7, 8, 9], 2)).toEqual([{ index: 0, delay: 11 }, { index: 2, delay: 15 }, { index: 4, delay: 9 }]);
    expect(thinned([0, 0, 1, 0], 2).map((f) => f.delay)).toEqual([20, 20]); expect(thinned([0, 1, 5], 1).map((f) => f.delay)).toEqual([0, 1, 5]);
  });
  it('spread evenly over a video, and leave a slow one alone', () => {
    const at = (fps: number, n: number) => Array.from({ length: n }, (_, i) => ({ t: 0.5 + i / fps }));
    expect(thin(at(30, 300), 15)).toHaveLength(150); expect(thin(at(59.94, 600), 30).length).toBeCloseTo(300, -1); expect(thin(at(30, 300), 24).length).toBeCloseTo(240, -1);
    for (const f of [30, 60, undefined]) expect(thin(at(29.97, 100), f)).toHaveLength(100);
    const t = thin(at(60, 600), 24).map((f) => f.t), gaps = t.slice(1).map((v, i) => v - t[i]); expect(Math.max(...gaps)).toBeLessThan(0.051); expect(Math.min(...gaps)).toBeGreaterThan(0.03);
  });
});
