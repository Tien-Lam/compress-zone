import decFactory from '@jsquash/webp/codec/dec/webp_dec.js';
import decUrl from '@jsquash/webp/codec/dec/webp_dec.wasm?url';
import encFactory from '@jsquash/webp/codec/enc/webp_enc.js';
import encUrl from '@jsquash/webp/codec/enc/webp_enc.wasm?url';
import { defaultOptions } from '@jsquash/webp/meta.js';
import { settings } from '../settings.ts';
import { chooseCrops, crop, shrink, type Pixels } from '../core/crops.ts';
import { dressWebp, parseWebp } from '../core/webp.ts';
import { hold, release, start } from './meter.ts';
import { fingerprint, Reference } from './pixels.ts';
import { finishLimit, fit, grade, settle } from './settle.ts';
import { Unsupported, type Job, type Result } from './types.ts';

type Engine<T> = { engine: T; stop(): void };
type Encoder = Engine<{ encode(d: Uint8ClampedArray, w: number, h: number, o: object): Uint8Array | null }>;
const encoder = () => start(encFactory as never, encUrl) as Promise<Encoder>;
const decoder = () => start(decFactory as never, decUrl) as Promise<Engine<{ decode(b: Uint8Array): ImageData | null }>>;

async function decode(b: Uint8Array): Promise<Pixels> {
  const d = await decoder(), p = d.engine.decode(b); d.stop();
  if (!p) throw new Error('This WebP could not be decoded');
  return p;
}
const encode = (e: Encoder, p: Pixels, o: object): Uint8Array => {
  const out = e.engine.encode(p.data as Uint8ClampedArray, p.width, p.height, { ...defaultOptions, ...o }); if (!out) throw new Error('This picture could not be written as WebP');
  return new Uint8Array(out);
};
const { minQuality, maxQuality } = { minQuality: 5, maxQuality: 98 };

export async function compressWebp(job: Job): Promise<Result> {
  const { bytes, options, progress } = job, info = parseWebp(bytes), detail: Record<string, unknown> = { lossless: info.lossless, animated: info.animated, alpha: info.alpha };
  if (info.animated) throw new Unsupported('Animated WebP is not supported yet');
  if (info.width * info.height > settings.image.maxPixels) throw new Unsupported('This picture has too many pixels for this version');
  const late = () => performance.now() > job.deadline, custom = options.mode === 'custom', knobs = custom ? options.knobs ?? {} : {};
  progress('Reading the picture');
  const whole = await decode(bytes); hold(whole.data.length);
  let exact: Uint8Array<ArrayBuffer> | undefined;
  // A lossy WebP cannot be packed more tightly without loss, so only a lossless one gets this step.
  const lossless = async () => {
    if (!info.lossless || exact) return; progress('Packing the same pixels more tightly');
    const e = await encoder(), out = dressWebp(info, encode(e, whole, { lossless: 1, exact: 1, quality: 90, method: info.width * info.height > 3e6 ? 4 : 6 })); e.stop();
    if (fingerprint((await decode(out)).data) === fingerprint(whole.data)) exact = out; else detail.exactFailed = 'Pixels changed';
  };
  if (options.mode === 'exact') { await lossless(); return settle(bytes.length, exact, undefined, info.lossless ? 'Already small' : 'This WebP was saved with some loss, so it cannot shrink without change', detail, true); }
  if (options.mode === 'limit') { await lossless(); return limitWebp(job, whole, exact, detail); }

  const [width, height] = fit(info.width, info.height, knobs.longSide), reduced = width < info.width || height < info.height, source = shrink(whole, width, height); if (reduced) hold(source.data.length);
  const target = knobs.quality ?? options.target ?? settings.target.image, areas = chooseCrops(source), parts = areas.search.map((a) => crop(source, a)), ref = await Reference.of(source, areas.search), enc = await encoder(), dec = await decoder();
  progress(custom ? 'Finding the smallest size at your quality' : 'Finding the smallest size that looks the same');
  const tried: unknown[] = []; detail.tried = tried;
  let low = minQuality - 1, high = maxQuality + 1, q = target < 85 ? Math.max(minQuality, Math.round(88 - (85 - target) * 1.4)) : 88, found = NaN;
  while (tried.length < settings.image.maxSteps + 1 && !late()) {
    const score = ref.scoreParts(parts.map((p) => dec.engine.decode(encode(enc, p, { quality: q }))!)); tried.push([q, score]);
    if (score >= target) { high = q; found = score; } else low = q;
    if (high - low <= 1 || (score >= target && score < target + 0.6)) break;
    q = Math.max(low + 1, Math.min(high - 1, Math.round(q + (target + 0.3 - score) * 1.4)));
  }
  ref.free(); dec.stop();
  let best: Result | undefined, why = custom ? 'No version reached the quality you chose' : 'No smaller version passed the quality check';
  for (let attempt = 0, now = high; now <= maxQuality && attempt < 2 && !late(); attempt++, now += 4) {
    progress(attempt ? 'Trying again at a higher quality' : 'Compressing the whole picture');
    const out = dressWebp(info, encode(enc, source, { quality: now })); detail.quality = now;
    if (out.length >= bytes.length) { why = 'Already small'; break; }
    progress('Checking the result');
    const back = await decode(out), check = await Reference.of(source, areas.check), score = check.score(back); check.free();
    if (score >= target) { const worst = Math.min(score, found); best = { output: out, badge: custom ? grade(worst, reduced) : 'Looks the same', score: custom ? worst : score, width, height, detail: { reducedFrom: reduced ? `${info.width} x ${info.height}` : undefined } }; break; }
  }
  enc.stop(); if (reduced) release(source.data.length);
  if (!best && late()) why = 'Ran out of time';
  if (!best || (best.output as Uint8Array).length > bytes.length * (1 - settings.png.skipExactAbove)) await lossless();
  return settle(bytes.length, exact, best, why, detail, false, custom ? 0 : undefined);
}

/** Quality first, then dimensions, until the file fits. */
async function limitWebp(job: Job, source: Pixels, exact: Uint8Array<ArrayBuffer> | undefined, detail: Record<string, unknown>): Promise<Result> {
  const limit = job.options.limitBytes!, floor = settings.sizeLimit.floorScore, info = parseWebp(job.bytes), smallest = Math.min(1, settings.sizeLimit.minLongSide / Math.max(source.width, source.height));
  if (job.bytes.length <= limit) return { badge: 'Original kept', reason: 'Already under your limit', detail };
  if (exact && exact.length <= limit) return { output: exact, badge: 'No change', exactSize: exact.length, detail };
  const enc = await encoder(); let closest: Result | undefined;
  for (let scale = 1; ; ) {
    const last = scale === smallest, p = shrink(source, Math.max(1, Math.round(source.width * scale)), Math.max(1, Math.round(source.height * scale))), areas = chooseCrops(p), ref = await Reference.of(p, [...areas.search, ...(areas.check === areas.search ? [] : areas.check)]);
    let least = Infinity;
    for (let lo = minQuality, hi = 95, step = 0, q = 40; lo <= hi && step < 6; step++) {
      job.progress(`Trying ${p.width} x ${p.height}`);
      const out = dressWebp(info, encode(enc, p, { quality: q })), fits = out.length <= limit; least = Math.min(least, out.length);
      if (fits || last) {
        const score = ref.score(await decode(out));
        if (score >= floor) {
          const r: Result = { output: out, badge: grade(score, scale < 1), score, width: p.width, height: p.height, exactSize: exact?.length, detail: { ...detail, quality: q, reducedFrom: scale < 1 ? `${source.width} x ${source.height}` : undefined }, missed: !fits }, had = closest?.output as Uint8Array | undefined;
          // Under the limit, the biggest file is the best one. Over it, the smallest.
          if (!had || (fits ? closest!.missed || out.length > had.length : closest!.missed && out.length < had.length)) closest = r;
          if (fits && out.length > limit * 0.88) break;
        } else { // below the floor: only a better quality will do
          lo = q + 1; q = Math.round((lo + hi) / 2); continue;
        }
      }
      if (fits) lo = q + 1; else hi = q - 1;
      q = Math.round((lo + hi) / 2);
    }
    ref.free();
    if (last || (closest && !closest.missed)) break;
    scale = performance.now() > job.deadline ? smallest : Math.max(smallest, Math.min(scale * 0.8, scale * Math.sqrt(limit / least) * 1.2));
  }
  enc.stop();
  return finishLimit(job.bytes.length, exact, closest, detail);
}
