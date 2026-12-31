import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { packFile } from '../src/core/pack.ts';
import type { Facts } from '../src/core/inspect.ts';
import { notes, refusal, seen, zippable } from '../src/app/plan.ts';

describe('the size shown', () => { it('is the one people see, also for clips and photos kept on their side', () => { const f = { width: 1280, height: 720, turned: true } as Facts; expect([seen(f), seen(f, '1280 x 720'), seen({ ...f, turned: false })]).toEqual(['720 x 1280', '720 x 1280', '1280 x 720']); }); });
describe('a ZIP for types without an engine', () => {
  it('holds the file unchanged, across several reads', async () => {
    const data = new Uint8Array(9_000_001).map((_, i) => (i % 97) ^ (i >> 13)), zip = (await packFile(new Blob([data]), 'a/b.csv', Date.UTC(2020, 1)))!, files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
    expect(Object.keys(files)).toEqual(['a-b.csv']); expect(Buffer.from(files['a-b.csv']).equals(Buffer.from(data))).toBe(true); expect(zip.size).toBeLessThan(data.length / 2);
  });
  it('is given up early for a large file that will not pack', async () => { const noise = new Uint8Array(40e6); for (let i = 0, x = 1; i < noise.length; i++) { x = Math.imul(x ^ (x >>> 15), 2246822519) + i | 0; noise[i] = x >>> 11; } expect(await packFile(new Blob([noise]), 'n', 0)).toBeUndefined(); });
  it('is offered only for sound files that nothing else here can shrink', () => {
    const f = (o: Partial<Facts>) => zippable({ name: 'x', size: 1000, claimed: '', kind: 'unknown', notes: [], ...o }, false);
    expect([f({}), f({ kind: 'heic' }), f({ kind: 'mkv' }), f({ kind: 'webp', animated: true })]).toEqual([true, true, true, true]);
    expect([f({ kind: 'jpeg' }), f({ kind: 'webp' }), f({ size: 0 }), f({ error: 'It may be a folder' }), f({ size: 5e9 })]).toEqual([false, false, false, false, false]);
  });
  it('says earlier on a phone that a GIF can be slow', () => { const g = { kind: 'gif', width: 500, height: 400, frames: 30, notes: [] } as unknown as Facts; expect(notes(g, 'recommended', false, true)).toHaveLength(1); expect(notes(g, 'recommended')).toHaveLength(0); });
  it('lets a phone try an ordinary screen recording, but not a huge one', () => { const g = (frames: number) => ({ kind: 'gif', width: 1776, height: 764, frames, size: 1e6, notes: [] }) as unknown as Facts; expect(refusal(g(55), true)).toBeUndefined(); expect(refusal(g(60), true)).toBeTruthy(); expect(refusal(g(60), false)).toBeUndefined(); expect(refusal({ ...g(8), width: 3840, height: 2160 }, true)).toBeTruthy(); });
});
