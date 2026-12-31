import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ascii, fromBytes, u32 } from '../src/core/bytes.ts';
import { boxes, path, readMovie } from '../src/core/isobmff.ts';
import { frame, readLayout, scrub, type Changes, type Layout, type Picture } from '../src/core/remux.ts';

const file = (f: string) => join(import.meta.dirname, '../testfiles', f), small = file('small/video/everything.mov');
/** Writes the file again the way the engine does, with its own pictures as the new ones, in pieces of a different length. */
function again(b: Uint8Array, l: Layout, changes: Changes = {}, picture?: (p: Layout['parts'][0]) => Picture | undefined) {
  const v = l.parts.find((p) => p.kind === 'video')!, pic = picture?.(v), places = new Map<number, number[]>(), data: Uint8Array[] = []; let size = 0;
  for (const p of l.parts) if (!changes.drop?.has(p.id)) { places.set(p.id, []);
    if (p === v && pic) { let i = 0, at = p.chunks[0].at; const all = p.chunks.flatMap((c) => { let o = c.at; return Array.from({ length: c.count }, (_, k) => { const s = b.subarray(o, o + p.sizeOf(c.first + k)); o += s.length; return s; }); }); void at; for (const n of pic.counts) { places.get(p.id)!.push(size); for (let k = 0; k < n; k++) { const s = all[pic.keep?.[i] ?? i]; i++; data.push(s); size += s.length; } } }
    else for (const c of p.chunks) { places.get(p.id)!.push(size); data.push(b.subarray(c.at, c.at + c.length)); size += c.length; } }
  const f = frame(l, places, size, pic, changes); return new Uint8Array(Buffer.concat([f.head, ...data, f.tail]));
}
declare module '../src/core/remux.ts' { interface Picture { keep?: number[] } }
const samples = async (b: Uint8Array) => { const l = (await readLayout(fromBytes(b)))!; return l.parts.map((p) => ({ kind: p.kind, codec: p.codec, shown: p.shown, data: Buffer.concat(p.chunks.map((c) => b.subarray(c.at, c.at + c.length))).toString('base64') })); };

describe('writing a video file again', () => {
  const b = new Uint8Array(readFileSync(small));
  it('reads every track, chunk and time', async () => {
    const l = (await readLayout(fromBytes(b)))!; expect(l.parts.map((p) => p.kind)).toEqual(['video', 'audio', 'audio', 'subtitle', 'subtitle', 'timecode']);
    const v = l.parts[0]; expect(v.shown.length).toBe(v.samples); expect(v.shown.every((t, i) => !i || t > v.shown[i - 1])).toBe(true); expect(v.chunks.reduce((n, c) => n + c.count, 0)).toBe(v.samples);
  });
  it('copies all tracks and tags without a changed byte', async () => {
    const l = (await readLayout(fromBytes(b)))!, out = again(b, l); expect(await samples(out)).toEqual(await samples(b)); expect(await readMovie(fromBytes(out))).toEqual(await readMovie(fromBytes(b)));
  });
  it('writes a new picture track with the same times', async () => {
    const l = (await readLayout(fromBytes(b)))!, stsd = path(l.moov, l.parts[0].box, 'mdia', 'minf', 'stbl', 'stsd')!, e = [...boxes(l.moov, stsd.at + 8, stsd.end)][0], entry = l.moov.slice(e.at - 8, e.end), n = l.parts[0].samples;
    // The order in the file, by the time each one is shown.
    const m = [...boxes(b, 0, b.length)].length; expect(m).toBeGreaterThan(1);
    const out = again(b, l, {}, (p) => ({ id: p.id, entry, sizes: Array.from({ length: n }, (_, i) => p.sizeOf(i)), keys: [0], frames: Array.from({ length: n }, (_, i) => i), counts: [7, 7, n - 14], width: 320, height: 240, wasWidth: 320, wasHeight: 240 }));
    const a = await samples(b), z = await samples(out); expect(z[0].shown).toEqual(a[0].shown); expect(z).toEqual(a);
  });
  it('can store frames in another order than they are shown, and leave some out', async () => {
    const l = (await readLayout(fromBytes(b)))!, v = l.parts[0], entry = new Uint8Array(94), frames = [0, 6, 2, 4, 8]; entry.set([0, 0, 0, 94, 97, 118, 99, 49]);
    const out = again(b, l, {}, (p) => ({ id: p.id, entry, sizes: frames.map((_, i) => p.sizeOf(i)), keys: [0], frames, counts: [5], width: 320, height: 240, wasWidth: 320, wasHeight: 240 })), z = (await readLayout(fromBytes(out)))!.parts[0];
    expect(z.shown).toEqual([0, 2, 4, 6, 8].map((i) => v.shown[i])); expect(z.shown.at(-1)! + z.last).toBe(v.shown.at(-1)! + v.last);
  });
  it('takes the location, camera and names out, and keeps the date, sound and chapters', async () => {
    const l = (await readLayout(fromBytes(b)))!, drop = new Set(l.parts.filter((p) => ['timecode'].includes(p.kind)).map((p) => p.id)), out = again(b, l, { clean: true, drop }), was = (await readMovie(fromBytes(b)))!, m = (await readMovie(fromBytes(out)))!;
    expect(was.location && was.model).toBe('Secret Cam'); expect([m.location, m.model, m.created]).toEqual([false, undefined, was.created]); expect(m.tracks.map((t) => t.kind)).toEqual(['video', 'audio', 'audio', 'subtitle', 'subtitle']); expect(Buffer.from(out).toString('latin1')).not.toMatch(/Secret|48\.8584|Lavf|Handler/);
  });
  it('refuses a file that is cut short', async () => { await expect(readLayout(fromBytes(b.subarray(0, b.length - 3000)))).rejects.toThrow(); });
});
describe('data hidden inside the pictures', () => {
  const unit = (...d: number[]) => [0, 0, 0, d.length, ...d];
  it('is overwritten without moving anything', () => {
    const d = Uint8Array.from([...unit(6, 5, 4, 71, 80, 83, 49, 128), ...unit(0x65, 1, 2, 3), ...unit(6, 1, 1, 9, 128)]), out = d.slice(); scrub(out, false);
    expect(ascii(out, 0, out.length)).not.toContain('GPS'); expect(out[4]).toBe(12); expect([...out.subarray(12)]).toEqual([...d.subarray(12)]); expect(u32(out, 0)).toBe(8);
  });
  it('is found after other notes, in HEVC too', () => { const d = Uint8Array.from(unit(39 << 1, 1, 1, 1, 9, 5, 3, 71, 80, 83, 128)); scrub(d, true); expect(ascii(d, 0, d.length)).not.toContain('GPS'); });
});
void existsSync; void execFileSync; void writeFileSync; void mkdtempSync; void tmpdir;
