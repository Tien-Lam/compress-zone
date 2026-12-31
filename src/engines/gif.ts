import { settings } from '../settings.ts';
import { change, encodeGif, moments, mostChanged, parseGif, play, thinned, type Gif } from '../core/gif.ts';
import { chooseCrops, crop, hasAlpha, shrink, type Pixels, type Rect } from '../core/crops.ts';
import { hold } from './meter.ts';
import { quantize, Reference } from './pixels.ts';
import { finishLimit, fit, grade, settle } from './settle.ts';
import type { Job, Result } from './types.ts';

/** Which frames to score: evenly spread, always including the last. */
const sampled = (n: number, most = settings.gif.frames) => [...new Set(Array.from({ length: Math.min(n, most) }, (_, i) => Math.round((i * (n - 1)) / Math.max(1, Math.min(n, most) - 1))))];
/** The same moments as the reader sees them, limited to one scored area per frame. */
function pictures(g: Gif, frames: number[]): Pixels[] {
  const out: Pixels[] = [];
  play(g, (c, i) => { if (frames.includes(i)) out.push({ data: c.slice(), width: g.width, height: g.height }); });
  return out;
}
/** Exact comparison of every frame, its delay and the loop count. */
function same(a: Gif, b: Gif): boolean {
  if (a.frames.length !== b.frames.length || a.loops !== b.loops || a.frames.some((f, i) => f.delay !== b.frames[i].delay)) return false;
  const prints: number[] = [], hash = (c: Uint8Array) => { const w = new Uint32Array(c.buffer, c.byteOffset, c.length >> 2); let h = 0x811c9dc5; for (let i = 0; i < w.length; i++) h = Math.imul(h ^ w[i], 0x01000193) ^ (h >>> 15); return h; };
  play(a, (c) => { prints.push(hash(c)); }); let ok = true; play(b, (c, i) => { ok &&= hash(c) === prints[i]; });
  return ok;
}

/** Worst sampled frame. Small pictures are scored whole, larger ones on four areas. */
async function judge(refs: Reference[], result: Gif, frames: number[]) {
  let worst = 100; play(result, (c, i) => { const k = frames.indexOf(i); if (k >= 0) worst = Math.min(worst, refs[k].score({ data: c, width: result.width, height: result.height })); });
  return worst;
}
/** The area to score around a place: the whole picture when it is small. */
function around(at: { x: number; y: number }, width: number, height: number): Rect {
  const { size, align } = settings.crops, whole = width * height <= settings.gif.wholeBelowPixels, w = whole ? width : Math.min(size, width), h = whole ? height : Math.min(size, height);
  const place = (from: number, crop: number, all: number) => Math.max(0, Math.min(all - crop, Math.round((from + align / 2 - crop / 2) / align) * align));
  return { x: place(at.x, w, width), y: place(at.y, h, height), width: w, height: h };
}
/**
 * Scores a redrawn animation against the original itself, shrunk to the same size. `kept` lists the original frame behind each new one.
 * Evenly spread frames are scored, plus the ones that changed most, because fewer colours can ruin a single frame.
 */
async function judgeRedrawn(original: Gif, result: Gif, kept: number[], count = 3): Promise<number> {
  const spread = new Set(sampled(kept.length)), after = moments(result), { width, height } = result; let pairs: { a: Pixels; b: Pixels; change: number }[] = [], worst = 100, n = 0;
  // Both are played side by side, so only the areas to score are held, never every frame.
  play(original, (c, i) => {
    if (kept[n] !== i) return;
    const a = shrink({ data: c, width: original.width, height: original.height }, width, height), b: Pixels = { data: after.next().value as Uint8Array, width, height }, at = change(a.data, b.data, width, height), r = around(at, width, height), always = spread.has(n++);
    const least = pairs.filter((p) => p.change !== Infinity).sort((p, q) => p.change - q.change);
    if (!always && least.length >= count) { if (least[0].change >= at.change) return; pairs = pairs.filter((p) => p !== least[0]); }
    pairs.push({ a: crop(a, r), b: crop(b, r), change: always ? Infinity : at.change });
  });
  for (const { a, b } of pairs) { const ref = await Reference.of(a, [{ x: 0, y: 0, width: a.width, height: a.height }]); worst = Math.min(worst, ref.score(b)); ref.free(); }
  return worst;
}
/**
 * The sampled frames can all be plain ones while a photo in between is ruined. So every frame is compared in a simple way,
 * and those that changed most are scored too, each around the place that changed most.
 */
async function judgeWorst(before: Gif, after: Gif, skip: boolean, count = 3): Promise<number> {
  const found = skip ? [] : mostChanged(before, after, count).filter((f) => f.change > 0); if (!found.length) return 100;
  const originals = new Map<number, Pixels>(); let worst = 100;
  const area = (c: Uint8Array, f: { x: number; y: number }) => crop({ data: c, width: before.width, height: before.height }, around(f, before.width, before.height));
  play(before, (c, i) => { const f = found.find((x) => x.frame === i); if (f) originals.set(i, area(c, f)); });
  const results = new Map<number, Pixels>(); play(after, (c, i) => { const f = found.find((x) => x.frame === i); if (f) results.set(i, area(c, f)); });
  for (const [i, p] of originals) { const ref = await Reference.of(p, [{ x: 0, y: 0, width: p.width, height: p.height }]); worst = Math.min(worst, ref.score(results.get(i)!)); ref.free(); }
  return worst;
}
/** Each frame is held as a scoring engine of its own, so large frames keep one area each: the busiest and the smoothest, in turn. */
async function references(p: Pixels[]) { const out: Reference[] = []; for (const [i, x] of p.entries()) { const { search } = chooseCrops(x, settings.gif.wholeBelowPixels); out.push(await Reference.of(x, [search.at(i % 2 ? -1 : 0)!])); } return out; }

export async function compressGif(job: Job): Promise<Result> {
  const { bytes, options, progress } = job, gif = parseGif(bytes), detail: Record<string, unknown> = { frames: gif.frames.length, loops: gif.loops }, late = () => performance.now() > job.deadline;
  hold(gif.frames.reduce((n, f) => n + f.indices.length, 0));
  progress('Packing the same pictures more tightly');
  const t0 = performance.now(); let exact: Uint8Array<ArrayBuffer> | undefined = encodeGif(gif, 0);
  detail.exactSeconds = (performance.now() - t0) / 1000;
  if (!same(gif, parseGif(exact))) { exact = undefined; detail.exactFailed = 'Pictures changed'; }
  if (options.mode === 'exact') return settle(bytes.length, exact, undefined, 'Already small', detail, true);
  if (options.mode === 'limit') return limitGif(job, gif, exact, detail);

  // Settings chosen by hand can change the size, the colours or the number of frames first. The search below then only adds loss on top of that.
  const custom = options.mode === 'custom', knobs = custom ? options.knobs ?? {} : {}, [width, height] = fit(gif.width, gif.height, knobs.longSide), nth = Math.max(1, Math.round(knobs.everyNth ?? 1));
  const reduced = width < gif.width || height < gif.height, thin = nth > 1 && gif.frames.length > 1, redrawn = reduced || thin || !!knobs.colours, kept = thinned(gif.frames.map((f) => f.delay), nth);
  if (redrawn) progress('Redrawing the animation');
  const base = redrawn ? await redraw(gif, width, height, knobs.colours ?? 256, { kept, dots: knobs.dither === true, own: !reduced && !knobs.colours, rare: true }) : gif;
  const frames = sampled(base.frames.length), refs = await references(pictures(base, frames)), target = knobs.quality ?? options.target ?? settings.target.gif, tried: unknown[] = []; detail.tried = tried;
  let best: { file: Uint8Array<ArrayBuffer>; score: number } | undefined, low = 0, high = Infinity, tolerance = settings.gif.first;
  for (let step = 0; step < settings.gif.maxSteps && !late(); step++) {
    progress(`Trying a smaller version, step ${step + 1}`);
    const file = encodeGif(base, tolerance), result = parseGif(file), sampledScore = await judge(refs, result, frames), score = Math.min(sampledScore, await judgeWorst(base, result, sampledScore < target)); tried.push({ tolerance, score, sampledScore, size: file.length });
    if (score >= target) { low = tolerance; best = { file, score }; if (score < target + 0.7) break; } else high = tolerance;
    tolerance = Math.round(high === Infinity ? tolerance * 2.5 : Math.sqrt(Math.max(low, 8) * high));
    if (high !== Infinity && high / Math.max(low, 1) < 1.15) break;
  }
  for (const r of refs) r.free();
  if (redrawn) {
    progress('Checking the result');
    const file = best?.file ?? encodeGif(base, 0); best = { file, score: await judgeRedrawn(gif, parseGif(file), kept.map((k) => k.index)) };
  }
  if (best) { const g = parseGif(best.file); if (g.frames.length !== base.frames.length || g.loops !== gif.loops || g.frames.some((f, i) => f.delay !== base.frames[i].delay)) best = undefined; }
  // A GIF never earns "Looks the same", so it is always labelled as if it were reduced.
  return settle(bytes.length, exact, best && { output: best.file, badge: custom ? grade(best.score, true) : 'High quality', score: best.score, width, height, detail: { reducedFrom: reduced ? `${gif.width} x ${gif.height}` : undefined, fewerFrames: thin ? `${kept.length} of ${gif.frames.length} frames` : undefined } }, custom ? 'No version reached the quality you chose' : 'No smaller version passed the quality check', detail, false, custom ? 0 : undefined);
}

/** Every colour the kept frames show, as RGBA, or nothing when there are more than one palette can hold beside a transparent slot. */
function allColours(gif: Gif, kept: Map<number, number>): Uint8Array | undefined {
  const seen = new Set<number>();
  play(gif, (c, i) => { if (!kept.has(i) || seen.size > 255) return; const w = new Uint32Array(c.buffer, c.byteOffset, c.length >> 2); let last = -1; for (const v of w) if (v !== last) { last = v; if (v) seen.add(v); } });
  return seen.size && seen.size <= 255 ? new Uint8Array(Uint32Array.from(seen).buffer) : undefined;
}

/**
 * A picture made of the animation's colours, for choosing a palette from. A colour counts by how often it is shown, but
 * not in full, so a word in purple that appears in one frame still gets its purple.
 */
function palettePicture(gif: Gif, kept: Map<number, number>, width: number, height: number): Pixels {
  // Similar colours share a cell. Its colour is the one that wins a running vote, which for flat areas is their exact colour.
  const count = new Uint32Array(32768), colour = new Uint32Array(32768), votes = new Int32Array(32768); let clear = false;
  play(gif, (c, i) => {
    if (!kept.has(i)) return; const d = shrink({ data: c, width: gif.width, height: gif.height }, width, height).data;
    for (let o = 0; o < d.length; o += 4) {
      if (d[o + 3] < 128) { clear = true; continue; }
      const k = ((d[o] >> 3) << 10) | ((d[o + 1] >> 3) << 5) | (d[o + 2] >> 3), v = (d[o] << 16) | (d[o + 1] << 8) | d[o + 2]; count[k]++;
      if (colour[k] === v) votes[k]++; else if (votes[k] > 0) votes[k]--; else { colour[k] = v; votes[k] = 1; }
    }
  });
  const list: number[] = []; for (let k = 0; k < count.length; k++) if (count[k]) for (let n = Math.ceil(Math.sqrt(count[k])); n > 0; n--) list.push(colour[k]);
  const side = 64, rows = Math.max(1, Math.ceil(list.length / side)), data = new Uint8ClampedArray(side * rows * 4);
  for (let i = 0; i < side * rows; i++) { const v = list[i % list.length] ?? 0; data.set(clear && i === 0 ? [0, 0, 0, 0] : [v >> 16, (v >> 8) & 255, v & 255, 255], i * 4); }
  return { data, width: side, height: rows };
}

/** Redraws the animation with one shared palette, at a new size if asked. Unchanged pixels become transparent. `kept` says which frames to draw, and for how long.
 * `own` keeps the original's colours where one palette can hold them all. `rare` looks for colours in every frame, so one that shows up briefly is not lost. */
async function redraw(gif: Gif, width: number, height: number, colours: number, { kept = thinned(gif.frames.map((f) => f.delay), 1), dots = true, own = false, rare = false } = {}): Promise<Gif> {
  const delays = new Map(kept.map((k) => [k.index, k.delay])), exact = own ? allColours(gif, delays) : undefined;
  const moments = sampled(gif.frames.length).slice(0, 6).map((i) => i), some = pictures(gif, moments).map((p) => shrink(p, width, height)), clearPossible = some.some(hasAlpha);
  let all: Pixels = { data: new Uint8ClampedArray(width * height * 4 * some.length), width, height: height * some.length };
  some.forEach((p, i) => all.data.set(p.data, i * width * height * 4));
  if (clearPossible) for (let i = 3; i < all.data.length; i += 4) all.data[i] = all.data[i] < 128 ? 0 : 255;
  if (rare && !exact) all = palettePicture(gif, delays, width, height);
  const palette = exact ?? (await quantize(all, colours - 1, 0)).palette, n = palette.length / 4, pal = new Uint8Array((n + 1) * 3), clear = n;
  for (let i = 0; i < n; i++) pal.set(palette.subarray(i * 4, i * 4 + 3), i * 3);
  const cache = new Int16Array(32768).fill(-1), same = new Map<number, number>(); if (!dots) for (let i = 0; i < n; i++) if (palette[i * 4 + 3] >= 128) same.set((pal[i * 3] << 16) | (pal[i * 3 + 1] << 8) | pal[i * 3 + 2], i);
  const nearest = (r: number, g: number, b: number) => {
    const hit = dots ? undefined : same.get((r << 16) | (g << 8) | b); if (hit !== undefined) return hit;
    const k = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3); if (cache[k] >= 0) return cache[k];
    let best = 0, d = Infinity; for (let i = 0; i < n; i++) { if (palette[i * 4 + 3] < 128) continue; const e = 2 * (r - pal[i * 3]) ** 2 + 4 * (g - pal[i * 3 + 1]) ** 2 + (b - pal[i * 3 + 2]) ** 2; if (e < d) { d = e; best = i; } }
    return (cache[k] = best);
  };
  const out: Gif = { width, height, palette: pal, background: 0, aspect: 0, loops: gif.loops, extras: gif.extras, frames: [] };
  // Ordered dithering: the pattern stays still between frames, so it repeats well and does not shimmer.
  const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5], strength = !dots ? 0 : colours >= 128 ? 10 : 18;
  play(gif, (c, i) => {
    const delay = delays.get(i); if (delay === undefined) return;
    const p = shrink({ data: c, width: gif.width, height: gif.height }, width, height), indices = new Uint8Array(width * height);
    for (let y = 0, k = 0; y < height; y++) for (let x = 0; x < width; x++, k++) {
      const d = ((bayer[(y & 3) * 4 + (x & 3)] + 0.5) / 16 - 0.5) * strength, o = k * 4, v = (q: number) => Math.max(0, Math.min(255, p.data[o + q] + d));
      indices[k] = p.data[o + 3] < 128 ? clear : nearest(v(0), v(1), v(2));
    }
    out.frames.push({ x: 0, y: 0, width, height, delay, disposal: clearPossible ? 2 : 1, interlaced: false, transparent: clear, indices });
  });
  return out;
}

/** More loss first, then fewer colours, then smaller dimensions. */
async function limitGif(job: Job, gif: Gif, exact: Uint8Array<ArrayBuffer> | undefined, detail: Record<string, unknown>): Promise<Result> {
  const limit = job.options.limitBytes!, floor = settings.sizeLimit.floorScore, frames = sampled(gif.frames.length), tried: unknown[] = []; detail.tried = tried;
  if (job.bytes.length <= limit) return { badge: 'Original kept', reason: 'Already under your limit', detail };
  if (exact && exact.length <= limit) return { output: exact, badge: 'No change', exactSize: exact.length, detail };
  const smallest = Math.min(1, settings.sizeLimit.minGifWidth / gif.width), original = pictures(gif, frames), scales: number[] = [];
  for (let s = 1; s > smallest; s *= 0.8) scales.push(s); scales.push(smallest);
  let least = Infinity, closest: Result | undefined, closestFrom = gif; const late = () => performance.now() > job.deadline;
  for (const scale of scales) {
    const last = scale === scales.at(-1); if (late() && !last) continue;
    const w = Math.round(gif.width * scale), h = Math.round(gif.height * scale), refs = await references(original.map((p) => shrink(p, w, h)));
    for (const [colours, tolerances] of (scale === 1 ? [[0, [400, 1200, 3000]], [128, [1200, 3000]], [64, [3000]]] : [[256, [100, 1200, 3000]], [64, [3000]]]) as [number, number[]][]) {
      const g = colours ? await redraw(gif, w, h, colours) : gif; let over = 0;
      for (const tolerance of tolerances) {
        if (late() && !last) break;
        job.progress(`Trying ${w} x ${h}`);
        const file = encodeGif(g, tolerance), result = parseGif(file), sampledScore = await judge(refs, result, frames), score = Math.min(sampledScore, await judgeWorst(g, result, sampledScore < floor || file.length > limit)); tried.push({ w, colours, tolerance, score, size: file.length });
        least = Math.min(least, score >= floor ? file.length : Infinity);
        if (score < floor) break;
        const made: Result = { output: file, badge: grade(score, true), score, width: w, height: h, exactSize: exact?.length, detail: { ...detail, reducedFrom: scale < 1 ? `${gif.width} x ${gif.height}` : undefined } };
        if (!closest || file.length < (closest.output as Uint8Array).length) { closest = { ...made, missed: true }; closestFrom = g; }
        if (file.length <= limit) {
          for (const r of refs) r.free();
          return made;
        }
        over = file.length;
      }
      if (over > limit * 2.5) break; // nowhere near: go straight to smaller dimensions
    }
    for (const r of refs) r.free();
  }
  // While searching, versions over the limit get a quicker check. The one that is offered gets the full one.
  if (closest) { closest.score = Math.min(closest.score!, await judgeWorst(closestFrom, parseGif(closest.output as Uint8Array), false)); closest.badge = grade(closest.score, true); }
  return finishLimit(job.bytes.length, exact, closest, { ...detail, smallest: least });
}
