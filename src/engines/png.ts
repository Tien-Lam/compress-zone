import initOxipng, { optimise } from '@jsquash/oxipng/codec/pkg/squoosh_oxipng.js';
import oxipngUrl from '@jsquash/oxipng/codec/pkg/squoosh_oxipng_bg.wasm?url';
import { NotLoaded } from './asset.ts';
import { settings } from '../settings.ts';
import { decodePng, paeth, parsePng, writePng, type PngInfo } from '../core/png.ts';
import { chooseCrops, crop, shrink, type Pixels, type Rect } from '../core/crops.ts';
import { compile, hold, release, watch } from './meter.ts';
import { fingerprint, quantize, Reference } from './pixels.ts';
import { finishLimit, fit, grade, settle } from './settle.ts';
import { Unsupported, type Job, type Result } from './types.ts';

let ready: Promise<unknown> | undefined;
export async function oxipng(b: Uint8Array, level: number): Promise<Uint8Array<ArrayBuffer>> {
  ready ??= compile(oxipngUrl).then((m) => initOxipng(m)).then((e) => watch(e as unknown as WebAssembly.Exports));
  await ready;
  return optimise(b, level, false, false).slice() as Uint8Array<ArrayBuffer>;
}

/** Trying more filters costs time and memory, which large pictures cannot spare on a phone. */
const level = (i: { width: number; height: number }) => (i.width * i.height > 3e6 ? 1 : 2);

const filled = (p: Uint8Array, idx: Uint8Array, width: number, height: number): Pixels => {
  const data = new Uint8ClampedArray(width * height * 4), src = new Uint32Array(256), out = new Uint32Array(data.buffer);
  new Uint8Array(src.buffer).set(p); for (let i = 0; i < idx.length; i++) out[i] = src[idx[i]];
  return { data, width, height };
};
const paletteRows = (idx: Uint8Array, w: number, h: number) => { const rows = new Uint8Array((w + 1) * h); for (let y = 0; y < h; y++) rows.set(idx.subarray(y * w, (y + 1) * w), y * (w + 1) + 1); return rows; };

/**
 * Full-colour PNG with small, bounded changes. Each value is stored as its difference from a prediction, rounded to a
 * multiple of `step`, so far fewer distinct differences remain and they pack better. No value moves by more than step / 2.
 */
function nudge(p: Pixels, step: number, alpha: boolean): { rows: Uint8Array; result: Pixels } {
  const bpp = alpha ? 4 : 3, stride = p.width * bpp, rows = new Uint8Array((stride + 1) * p.height), data = new Uint8ClampedArray(p.data.length);
  let prev = new Uint8Array(stride);
  const cands = [1, 2, 3, 4].map(() => ({ diff: new Uint8Array(stride), back: new Uint8Array(stride) })), half = step >> 1;
  for (let y = 0; y < p.height; y++) {
    let best = 0, bestCost = Infinity;
    for (let f = 0; f < 4; f++) {
      const { diff, back } = cands[f]; let cost = 0;
      for (let x = 0, s = y * p.width * 4; x < stride; x += bpp, s += 4) for (let k = 0; k < bpp; k++) {
        const i = x + k, a = x ? back[i - bpp] : 0, b = prev[i], c = x ? prev[i - bpp] : 0;
        const guess = f === 0 ? a : f === 1 ? b : f === 2 ? (a + b) >> 1 : paeth(a, b, c), want = p.data[s + k];
        let d = want - guess;
        if (k < 3) { d = d >= 0 ? d + half - ((d + half) % step) : -(-d + half - ((-d + half) % step)); if (guess + d > 255 || guess + d < 0) d = want - guess; }
        back[i] = guess + d; diff[i] = d; cost += d ? 4 + Math.abs(d) : 0;
      }
      if (cost < bestCost) { bestCost = cost; best = f; }
    }
    rows[y * (stride + 1)] = best + 1; rows.set(cands[best].diff, y * (stride + 1) + 1); prev = cands[best].back.slice();
    for (let x = 0, o = y * p.width * 4; x < stride; x += bpp, o += 4) { data[o] = prev[x]; data[o + 1] = prev[x + 1]; data[o + 2] = prev[x + 2]; data[o + 3] = alpha ? prev[x + 3] : 255; }
  }
  return { rows, result: { data, width: p.width, height: p.height } };
}

export async function compressPng(job: Job): Promise<Result> {
  const { bytes, options, progress } = job, info = parsePng(bytes), detail: Record<string, unknown> = { bits: info.bits, colour: info.colour, animated: info.animated };
  if (info.width * info.height > settings.image.maxPixels) throw new Unsupported('This picture has too many pixels for this version');
  const time: Record<string, number> = {}; detail.time = time;
  const timed = async <T>(name: string, f: () => Promise<T> | T) => { const t = performance.now(), v = await f(); time[name] = Math.round(performance.now() - t + (time[name] ?? 0)); return v; };
  const late = () => performance.now() > job.deadline;
  const source = await timed('decode', () => decodePng(info)), print = source && fingerprint(source);
  let exact: Uint8Array<ArrayBuffer> | undefined;
  const lossless = async () => {
    progress('Packing the same pixels more tightly');
    let out: Uint8Array<ArrayBuffer>;
    try { out = await timed('exact', () => oxipng(bytes, info.animated ? 1 : level(info))); } catch (e) { if (e instanceof NotLoaded) throw e; detail.exactFailed = 'The packer refused this file'; return; }
    const frames = (p: PngInfo) => p.chunks.filter((c) => c.type === 'fcTL').length;
    const back = parsePng(out), again = print ? decodePng(back) : undefined;
    if (print ? again && fingerprint(again) === print : frames(back) === frames(info)) exact = out; else detail.exactFailed = 'Pixels changed';
  };
  // Rewriting grey as colour would leave a grey colour profile that no longer fits, and browsers then ignore it.
  const greyProfile = (info.colour === 0 || info.colour === 4) && info.chunks.some((c) => c.type === 'iCCP');
  const custom = options.mode === 'custom', knobs = custom ? options.knobs ?? {} : {};
  if (options.mode === 'exact' || options.mode === 'limit' || !source || greyProfile) await lossless();
  if (options.mode === 'exact' || !source || greyProfile) return settle(bytes.length, exact, undefined, info.animated ? 'Animated PNGs are only shrunk without change' : greyProfile ? 'Grey pictures with a colour profile are only shrunk without change' : 'Already small', detail, options.mode === 'exact');
  hold(source.length);

  const whole: Pixels = { data: source, width: info.width, height: info.height };
  if (options.mode === 'limit') return limitPng(job, info, whole, exact, detail);
  const [width, height] = fit(info.width, info.height, knobs.longSide), reduced = width < info.width || height < info.height, pixels = reduced ? await timed('resize', () => shrink(whole, width, height)) : whole, shape = { ...info, width, height };
  if (reduced) { hold(pixels.data.length); release(source.length); }
  const target = knobs.quality ?? options.target ?? settings.target.image, areas = chooseCrops(pixels);
  const search = await Reference.of(pixels, areas.search), check = areas.check === areas.search ? search : await Reference.of(pixels, areas.check);
  const scoreAll = (p: Pixels) => Math.min(search.score(p), check === search ? 100 : check.score(p)), tried: unknown[] = []; detail.tried = tried;
  let best: { file: Uint8Array<ArrayBuffer>; score: number; how: string } | undefined;
  progress('Trying a smaller set of colours');
  // A number of colours chosen by hand is used as it is, and the label says what it did to the picture.
  for (const colours of knobs.colours ? [knobs.colours] : [256, 128, 64, 32, ...(custom ? [16, 8] : [])]) {
    if (late()) break;
    const q = await timed('palette', () => quantize(pixels, colours, knobs.dither === false ? 0 : 1)), score = await timed('score', () => scoreAll(filled(q.palette, q.indices, width, height)));
    if (!knobs.colours && score < target) { tried.push({ colours, score }); break; }
    const file = writePng(shape, 3, paletteRows(q.indices, width, height), q.palette);
    tried.push({ colours, score, size: file.length });
    if (best && file.length >= best.file.length) break;
    best = { file, score, how: `${colours} colours` };
  }
  if (!best && !knobs.colours && !late()) {
    progress('Smoothing out invisible differences');
    // Step size is tuned on the search areas, then applied to the whole picture once.
    const alpha = info.colour === 6 || info.colour === 4 || info.chunks.some((c) => c.type === 'tRNS'), part = (r: Rect) => crop(pixels, r);
    const parts = areas.search.map(part), steps = [2, 3, 4, 5, 6, 7, 8, 10, 12, 16, 20, 24, 32]; let low = -1, high = steps.length, at = 2;
    while (high - low > 1 && !late()) {
      const score = await timed('score', () => search.scoreParts(parts.map((p) => nudge(p, steps[at], alpha).result))); tried.push({ step: steps[at], score });
      if (score >= target) low = at; else high = at;
      at = high === steps.length ? Math.min(low + 2, high - 1) : (low + high) >> 1;
    }
    for (; low >= 0 && !best && !late(); low--) {
      const n = await timed('nudge', () => nudge(pixels, steps[low], alpha)), score = await timed('score', () => scoreAll(n.result));
      tried.push({ step: steps[low], whole: score });
      if (score >= target) best = { file: await timed('pack', () => writePng(shape, alpha ? 6 : 2, n.rows)), score, how: `step ${steps[low]}` };
    }
  }
  // oxipng keeps its memory, so it runs last, once the scoring engines have given theirs back.
  release(pixels.data.length); search.free(); if (check !== search) check.free();
  if (best && !late()) { progress('Packing the result'); const tight = await timed('pack', () => oxipng(best!.file, level(shape))); tried.push({ packed: best.file.length, oxipng: tight.length }); if (tight.length < best.file.length) best.file = tight; }
  detail.how = best?.how;
  if (!best || best.file.length > bytes.length * (1 - settings.png.skipExactAbove)) await lossless();
  return settle(bytes.length, exact, best && { output: best.file, badge: custom ? grade(best.score, reduced) : 'Looks the same', score: best.score, width, height, detail: { reducedFrom: reduced ? `${info.width} x ${info.height}` : undefined } }, late() && !best ? 'Ran out of time' : custom ? 'No version reached the quality you chose' : 'No smaller version passed the quality check', detail, false, custom ? 0 : undefined);
}

/** Fewer colours first, then dimensions. The file stays a PNG. */
async function limitPng(job: Job, info: PngInfo, source: Pixels, exact: Uint8Array<ArrayBuffer> | undefined, detail: Record<string, unknown>): Promise<Result> {
  const limit = job.options.limitBytes!, floor = settings.sizeLimit.floorScore, long = Math.max(source.width, source.height), smallest = Math.min(1, settings.sizeLimit.minLongSide / long);
  if (job.bytes.length <= limit) return { badge: 'Original kept', reason: 'Already under your limit', detail };
  if (exact && exact.length <= limit) return { output: exact, badge: 'No change', exactSize: exact.length, detail };
  const scales: number[] = []; for (let s = 1; s > smallest; s *= 0.8) scales.push(s); scales.push(smallest);
  const late = () => performance.now() > job.deadline; let closest: Result | undefined;
  for (const scale of scales) {
    if (late() && scale !== scales.at(-1)) continue;
    const p = shrink(source, Math.round(source.width * scale), Math.round(source.height * scale)), areas = chooseCrops(p), ref = await Reference.of(p, [...areas.search, ...(areas.check === areas.search ? [] : areas.check)]);
    const target = { ...info, width: p.width, height: p.height };
    let first = Infinity;
    for (const [colours, dither] of [[256, 1], [64, 1], [64, 0], [16, 0]]) {
      job.progress(`Trying ${p.width} x ${p.height} with ${colours} colours`);
      const q = await quantize(p, colours, dither), score = ref.score(filled(q.palette, q.indices, p.width, p.height));
      if (score < floor) break;
      const file = writePng(target, 3, paletteRows(q.indices, p.width, p.height), q.palette); first = Math.min(first, file.length); detail.smallest = Math.min(Number(detail.smallest ?? Infinity), file.length);
      const badge = grade(score, scale < 1), result: Result = { output: file, badge, score, width: p.width, height: p.height, exactSize: exact?.length, detail: { ...detail, colours, reducedFrom: scale < 1 ? `${source.width} x ${source.height}` : undefined } };
      if (!closest || file.length < (closest.output as Uint8Array).length) closest = { ...result, missed: true };
      if (file.length > limit * 1.15) { if (colours === 256 && file.length > limit * 4 && scale !== scales.at(-1)) break; continue; }
      const out = file.length <= limit ? file : await oxipng(file, 2);
      if (out.length > limit) continue;
      ref.free();
      return { ...result, output: out };
    }
    ref.free();
  }
  if (closest) { const tight = await oxipng(closest.output as Uint8Array, 2); if (tight.length < (closest.output as Uint8Array).length) closest.output = tight; closest.missed = (closest.output as Uint8Array).length > limit; }
  return finishLimit(job.bytes.length, exact, closest, detail);
}
