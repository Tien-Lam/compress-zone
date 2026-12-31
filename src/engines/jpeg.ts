import { asset } from './asset.ts';
import decFactory from '@jsquash/jpeg/codec/dec/mozjpeg_dec.js';
import decUrl from '@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm?url';
import encFactory from '@jsquash/jpeg/codec/enc/mozjpeg_enc.js';
import encUrl from '@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm?url';
import { defaultOptions } from '@jsquash/jpeg/meta.js';
import { settings } from '../settings.ts';
import { attachTrailer, parseJpeg, picturesResolve, withMetadata, withSmallMetadata, type JpegInfo } from '../core/jpeg.ts';
import { chooseCrops, crop, shrink, type Pixels } from '../core/crops.ts';
import { hold, release, start } from './meter.ts';
import { fingerprint, Reference } from './pixels.ts';
import { finishLimit, fit, grade, settle, startFor } from './settle.ts';
import { Unsupported, type Job, type Result } from './types.ts';

interface Tran { HEAPU8: Uint8Array; _malloc(n: number): number; _free(p: number): void; _jt_run(p: number, n: number, progressive: number): number; _jt_output(): number; _jt_length(): number; _jt_message(): number; UTF8ToString(p: number): string }

/** Re-codes the same picture data more tightly. `jpegtran -copy all`, plus whatever follows the main picture. */
export async function optimiseJpeg(b: Uint8Array, info = parseJpeg(b), progressive = true): Promise<Uint8Array<ArrayBuffer>> {
  const { default: factory } = await import(/* @vite-ignore */ asset('engines/jpegtran.js'));
  const { engine: t, stop } = await start<Tran>(factory, asset('engines/jpegtran.wasm')), p = t._malloc(info.end);
  t.HEAPU8.set(b.subarray(0, info.end), p);
  const code = t._jt_run(p, info.end, progressive ? 1 : 0); t._free(p);
  const why = t.UTF8ToString(t._jt_message()), out = t.HEAPU8.slice(t._jt_output(), t._jt_output() + t._jt_length()); stop();
  if (code) throw new Error(`jpegtran: ${why}`);
  return attachTrailer(b, info, out);
}

export async function decodeJpeg(b: Uint8Array): Promise<Pixels> {
  const { engine, stop } = await start(decFactory as never, decUrl) as { engine: { decode(b: Uint8Array, o: boolean): ImageData | null }; stop(): void };
  const p = engine.decode(b, false); stop();
  if (!p) throw new Error('This JPEG could not be decoded');
  return p;
}

export interface EncodeOptions { quality: number; grey?: boolean; subsample?: number; progressive?: boolean }
type Encoder = { engine: { encode(d: Uint8ClampedArray, w: number, h: number, o: object): Uint8Array }; stop(): void };
export const jpegEncoder = () => start(encFactory as never, encUrl) as Promise<Encoder>;
export const encodeWith = (e: Encoder, p: Pixels, o: EncodeOptions) => new Uint8Array(e.engine.encode(p.data as Uint8ClampedArray, p.width, p.height, {
  ...defaultOptions, quality: o.quality, progressive: o.progressive ?? true, color_space: o.grey ? 1 : 3, auto_subsample: false, chroma_subsample: o.subsample ?? 2,
}));

/** 1 keeps full colour detail, 2 halves it, as the source did. */
export const subsampling = (i: JpegInfo) => (i.sampling.length === 3 && i.sampling[0][0] * i.sampling[0][1] === i.sampling[1][0] * i.sampling[1][1] ? 1 : 2);

const clampQ = (q: number, least = settings.image.minQuality) => Math.max(least, Math.min(settings.image.maxQuality, Math.round(q)));

/** Lowest quality whose worst search area reaches the target. */
export async function searchQuality(original: Pixels, ref: Reference, enc: Encoder, first: number, target: number, o: Omit<EncodeOptions, 'quality'>, late: () => boolean, least = settings.image.minQuality) {
  const parts = ref.areas.map((a) => crop(original, a)), tried: [number, number][] = [];
  let low = least - 1, high = settings.image.maxQuality + 1, q = clampQ(first, least);
  while (tried.length < settings.image.maxSteps && !late()) {
    const back: Pixels[] = [];
    for (const p of parts) back.push(await decodeSmall(encodeWith(enc, p, { ...o, quality: q })));
    const s = ref.scoreParts(back); tried.push([q, s]);
    if (s >= target) high = q; else low = q;
    if (high - low <= 1 || (s >= target && s < target + 0.6)) break;
    // The score rises by roughly half a point per quality step near 85, so aim rather than halve.
    // Far below 85 that guess is poor. With a limit found on both sides, halving is quicker there.
    q = least < settings.image.minQuality && target < 70 && low >= least && high <= settings.image.maxQuality ? (low + high) >> 1 : Math.max(low + 1, Math.min(high - 1, Math.round(q + (target + 0.3 - s) * (s < 70 ? 1.2 : 1.6))));
  }
  return { quality: high <= settings.image.maxQuality ? high : undefined, score: tried.find(([q]) => q === high)?.[1] ?? NaN, tried };
}
let small: ReturnType<typeof start> | undefined;
/** One decoder kept for crops, so its small heap is reused. */
export async function decodeSmall(b: Uint8Array): Promise<Pixels> {
  small ??= start(decFactory as never, decUrl);
  return ((await small).engine as { decode(b: Uint8Array, o: boolean): ImageData }).decode(b, false);
}

export async function compressJpeg(job: Job): Promise<Result> {
  const { bytes, options, progress } = job, info = parseJpeg(bytes), detail: Record<string, unknown> = { sourceQuality: info.quality, trailing: info.trailing, pictures: info.pictures, hdr: info.hdr, motionPhoto: info.motionPhoto };
  const time: Record<string, number> = detail.time = {} as Record<string, number>;
  const timed = async <T>(name: string, f: () => Promise<T>) => { const t = performance.now(), v = await f(); time[name] = Math.round(performance.now() - t + (time[name] ?? 0)); return v; };
  const late = () => performance.now() > job.deadline;
  if (info.width * info.height > settings.image.maxPixels) throw new Unsupported('This picture has too many pixels for this version');
  if (info.bits !== 8) throw new Unsupported('This JPEG uses more than 8 bits per colour');
  let exact: Uint8Array<ArrayBuffer> | undefined;
  const lossless = async () => {
    progress('Checking what can be saved without any change');
    try { exact = await timed('exact', () => optimiseJpeg(bytes, info)); } catch (e) { detail.exactFailed = (e as Error).message; }
  };

  const custom = options.mode === 'custom', knobs = custom ? options.knobs ?? {} : {}, [width, height] = fit(info.width, info.height, knobs.longSide), reduced = width < info.width || height < info.height;
  if (options.mode === 'exact' || options.mode === 'limit' || info.components === 4) await lossless();
  if (options.mode === 'exact' || info.components === 4) {
    if (exact && info.components !== 4) {
      const before = await timed('verify', async () => fingerprint((await decodeJpeg(bytes)).data)), after = await timed('verify', async () => fingerprint((await decodeJpeg(exact!)).data));
      if (before !== after) { exact = undefined; detail.exactFailed = 'Pixels changed'; }
    }
    if (exact && !picturesResolve(exact)) { exact = undefined; detail.exactFailed = 'The extra pictures moved'; }
    return settle(bytes.length, exact, undefined, info.components === 4 ? 'CMYK photos can only be shrunk without change' : detail.exactFailed ? 'This file could not be rewritten safely' : 'Already small', detail, options.mode === 'exact');
  }

  progress('Reading the photo');
  const read = async () => {
    const all = await timed('decode', () => decodeJpeg(bytes)); hold(all.data.length); if (!reduced) return all;
    const small = await timed('resize', async () => shrink(all, width, height)); hold(small.data.length); release(all.data.length); return small;
  };
  let source: Pixels | undefined = await read();
  if (options.mode === 'limit') { const r = await limitJpeg(job, info, source, exact, detail); release(source.data.length); return r; }

  const areas = chooseCrops(source), search = await Reference.of(source, areas.search);
  // Only the small areas for the final check are kept; the full original is dropped once it is encoded.
  const checkParts = areas.check.map((a) => crop(source!, a));
  const shape = { grey: info.components === 1, subsample: knobs.colourDetail ? (knobs.colourDetail === 'full' ? 1 : 2) : subsampling(info), progressive: options.progressive }, target = knobs.quality ?? options.target ?? settings.target.image, least = custom ? settings.custom.minJpegQuality : undefined;
  const slim = knobs.extras === false, dress = (out: Uint8Array) => (slim ? withSmallMetadata(bytes, info, out) : attachTrailer(bytes, info, withMetadata(bytes, info, out)));
  progress(custom ? 'Finding the smallest size at your quality' : 'Finding the smallest size that looks the same');
  let enc = await jpegEncoder();
  const found = await timed('search', () => searchQuality(source!, search, enc, Math.min(info.quality, startFor(86, target)), target, shape, late, least));
  detail.tried = found.tried; detail.areas = areas.search.length;
  enc.stop(); search.free();

  let best: Result | undefined, why = custom ? 'No version reached the quality you chose' : 'No smaller version passed the quality check';
  detail.checked = [];
  for (let attempt = 0, q = found.quality; q && attempt < 2 && !late(); attempt++, q = clampQ(q + Math.max(settings.image.retryQualityStep, 1.2 * (target + 1 - (detail.checked as number[]).at(-1)!)), least)) {
    progress(attempt ? 'Trying again at a higher quality' : 'Compressing the whole photo');
    source ??= await read();
    enc = await jpegEncoder();
    const out = await timed('encode', async () => encodeWith(enc, source!, { ...shape, quality: q })); enc.stop();
    release(source.data.length); source = undefined;
    const full = dress(out);
    if (full.length >= bytes.length) { why = 'Already small'; detail.quality = q; detail.grew = full.length; break; }
    progress('Checking the result');
    let result: Pixels | undefined = await timed('check', () => decodeJpeg(full)); hold(result.data.length);
    const parts = areas.check.map((a) => crop(result!, a)); release(result.data.length); result = undefined;
    const check = await Reference.ofParts(areas.check, checkParts), score = check.scoreParts(parts); check.free();
    detail.quality = q; (detail.checked as number[]).push(score);
    if (score >= target && picturesResolve(full)) { 
      // The search areas count too: with a low quality chosen, they can sit on the other side of a label's edge.
      const worst = custom ? Math.min(score, found.score) : score;
      const leftOut = slim ? ['previews and private camera data', ...(info.hdr ? ['the HDR layer'] : []), ...(info.motionPhoto ? ['the motion clip'] : [])] : undefined;
      best = { output: full, badge: custom ? grade(worst, reduced) : 'Looks the same', score: worst, width, height, detail: { reducedFrom: reduced ? `${info.width} x ${info.height}` : undefined, leftOut } }; break;
    }
  }
  if (source) release(source.data.length);
  if (!best && late()) why = 'Ran out of time';
  // The lossless route has never saved more than 16% on a phone photo, so it is skipped when it cannot win.
  if (!best || (best.output as Uint8Array).length > bytes.length * (1 - settings.image.skipExactAbove)) await lossless();
  return settle(bytes.length, exact, best, why, detail, false, custom ? 0 : undefined);
}

/** Quality first, then dimensions, until the file fits. */
async function limitJpeg(job: Job, info: JpegInfo, source: Pixels, exact: Uint8Array<ArrayBuffer> | undefined, detail: Record<string, unknown>): Promise<Result> {
  const limit = job.options.limitBytes!, floor = settings.sizeLimit.floorScore, long = Math.max(source.width, source.height), smallest = Math.min(1, settings.sizeLimit.minLongSide / long);
  if (job.bytes.length <= limit) return { badge: 'Original kept', reason: 'Already under your limit', detail };
  if (exact && exact.length <= limit) return { output: exact, badge: 'No change', exactSize: exact.length, detail };
  // Everything is kept if it takes at most a tenth of the limit. Otherwise previews, private camera data and attached pictures go.
  const everything = info.segments.filter((s) => s.marker >= 0xe0 && s.marker <= 0xfe && s.marker !== 0xee).reduce((n, s) => n + s.end - s.at, 0) + (info.trailingIsPadding ? 0 : info.trailing), slim = everything > limit * 0.1;
  const shape = { grey: info.components === 1, subsample: 2, progressive: job.options.progressive }, enc = await jpegEncoder();
  const dress = (b: Uint8Array) => (slim ? withSmallMetadata(job.bytes, info, b) : attachTrailer(job.bytes, info, withMetadata(job.bytes, info, b)));
  const sample = encodeWith(enc, { data: new Uint8ClampedArray(64 * 4).fill(255), width: 8, height: 8 }, { ...shape, quality: 50 }), overhead = dress(sample).length - sample.length;
  detail.overhead = overhead; if (slim) detail.leftOut = [`previews and private camera data (${everything - overhead} bytes)`, ...(info.hdr ? ['the HDR layer'] : []), ...(info.motionPhoto ? ['the motion clip'] : [])];
  if (overhead > limit * 0.8) { enc.stop(); return { badge: 'Original kept', reason: 'The extra data in this file alone is over the limit', detail }; }
  const sizes: number[] = []; detail.sizes = sizes; let closest: Result | undefined;
  for (let scale = 1, next = 1; ; scale = next) {
    const w = Math.max(1, Math.round(source.width * scale)), h = Math.max(1, Math.round(source.height * scale));
    // A quick look at crops says whether this size can fit at all, before any full encode.
    const p = shrink(source, w, h); if (scale < 1) hold(p.data.length);
    const areas = chooseCrops(p), parts = areas.search.map((a) => crop(p, a)), share = (w * h) / parts.reduce((n, a) => n + a.width * a.height, 0);
    const ref = await Reference.of(p, areas.search), final = scale === smallest;
    const measure = async (q: number) => { let size = 0; const back: Pixels[] = []; for (const a of parts) { const e = encodeWith(enc, a, { ...shape, quality: q }); size += e.length - 600; back.push(await decodeSmall(e)); } return { size: size * share + 600 + overhead, score: ref.scoreParts(back) }; };
    // Lowest quality that stays above the floor. If even that is too big, go straight to the next size.
    let low = 10, high = 95;
    for (let i = 0; i < 4; i++) { const q = Math.round((low + high) / 2); if ((await measure(q)).score >= floor) high = q; else low = q; }
    const base = high;
    const atFloor = await measure(base); sizes.push(w);
    // Aim for the size that should just fit, instead of stepping down through every size.
    next = performance.now() > job.deadline ? smallest : Math.max(smallest, Math.min(scale * 0.8, scale * Math.sqrt(Math.max(0.01, (limit - overhead) / Math.max(1, atFloor.size - overhead))) * 1.1));
    if (atFloor.size * 0.7 <= limit || final) { // detailed crops overstate the size of the whole
      let lo = base, hi = 95, q = base, fits: { bytes: Uint8Array<ArrayBuffer>; q: number } | undefined;
      for (let i = 0; i < 4 && lo <= hi; i++) {
        job.progress(`Trying ${w} x ${h}`);
        const full = dress(encodeWith(enc, p, { ...shape, quality: q }));
        if (full.length <= limit) { if (!fits || full.length > fits.bytes.length) fits = { bytes: full, q }; lo = q + 1; if (full.length > limit * 0.88) break; } else { hi = q - 1; if (q === base) { detail.smallest = full.length; break; } }
        q = fits && i === 0 ? Math.min(hi, Math.round(q + 25 * Math.min(1, Math.log2(limit / full.length)))) : Math.round((lo + hi) / 2);
      }
      if (fits) {
        const result = await decodeJpeg(fits.bytes), check = areas.check === areas.search ? ref : await Reference.of(p, areas.check), score = Math.min(check.score(result), ref.score(result));
        if (check !== ref) check.free();
        if (score < floor) detail.belowFloor = score;
        if (score < floor && !final) { ref.free(); if (scale < 1) release(p.data.length); continue; }
        if (score >= floor) {
        enc.stop(); if (scale < 1) release(p.data.length);
        const reduced = scale < 1, badge = score < settings.badge.high ? 'Visible quality loss' : reduced || score < settings.badge.looksSame ? 'High quality' : 'Looks the same';
        return { output: fits.bytes, badge, score, width: w, height: h, exactSize: exact?.length, detail: { ...detail, quality: fits.q, reducedFrom: reduced ? `${source.width} x ${source.height}` : undefined } };
        }
      }
    }
    if (final) {
      // Even the smallest size is over the limit. Offer it anyway, as long as it still looks acceptable.
      for (let q = base, i = 0; i < 3 && q <= 95; i++, q += 6) {
        const full = dress(encodeWith(enc, p, { ...shape, quality: q })), result = await decodeJpeg(full), check = areas.check === areas.search ? ref : await Reference.of(p, areas.check), score = Math.min(check.score(result), ref.score(result));
        if (check !== ref) check.free(); if (score < floor) continue;
        closest = { output: full, badge: grade(score, scale < 1), score, width: w, height: h, exactSize: exact?.length, missed: full.length > limit, detail: { ...detail, quality: q, reducedFrom: scale < 1 ? `${source.width} x ${source.height}` : undefined } }; break;
      }
    }
    ref.free(); if (scale < 1) release(p.data.length);
    if (final) break;
  }
  enc.stop();
  return finishLimit(job.bytes.length, exact, closest, detail);
}
