import * as M from 'mediabunny';
import { settings } from '../settings.ts';
import { cover, type Pixels, type Rect } from '../core/crops.ts';
import { parseGif } from '../core/gif.ts';
import { thin } from '../core/thin.ts';
import { openGif, openVideo, LeaveAlone, type Clip, type Writer } from './clips.ts';
import { choose, Encode, firefox, grab, near, patient, steady, stored, within, type Chosen, type Setting, type Shape } from './encoder.ts';
import { hold, release } from './meter.ts';
import { Reference } from './pixels.ts';
import type { Job, Result } from './types.ts';

/** A stretch of the clip that trials are made on, with the areas to score and how they looked. */
interface Section { from: number; to: number; bytes: number; wanted: number[]; picks: number[]; areas: Rect[]; originals: Pixels[] }
interface Verdict { average: number; p10: number; worst: number; worstAt: number; count: number }
interface Trial extends Verdict { rate: number; size: number }
interface Marks { average: number; p10: number }

const kept = (reason: string, detail: Record<string, unknown>): Result => ({ badge: 'Original kept', reason, detail });
/** Nothing a person could choose here would help, so the row does not suggest anything either. */
const cannot = (reason: string): Result => kept(reason, { cannot: true });
/** What to say when no setting passes. A person can do something about the browser, but not about the clip. */
const weak = (loss = 'without visible loss') => (firefox ? `Firefox cannot make this video smaller ${loss}. Chrome, Edge or Safari may be able to` : `The video encoder of this browser or device cannot make this clip smaller ${loss}`);

export async function compressVideo(job: Job): Promise<Result> {
  const { file, options } = job, sound = options.knobs?.sound === false && options.mode === 'custom';
  if (options.mode === 'exact') return kept('Video is already compressed, so without any change there is nothing to save', {});
  if (options.mode === 'limit' && file.size <= options.limitBytes!) return kept('Already under your limit', {});
  return guarded(job, async (open) => {
    const clip = await openVideo(file, { mute: sound, clean: !!options.removePrivate }, open), r = await squeeze(clip, job, open);
    return !r.output && clip.leftOut.includes('the sound') ? { ...r, reason: `${r.reason}. It still has its sound` } : r;
  });
}
/** Saves a GIF as an MP4. */
export async function gifToVideo(job: Job): Promise<Result> {
  const gif = parseGif(job.bytes); if (gif.frames.length < 2) return kept('It has only one frame, so there is nothing to make a video of', {});
  if (job.options.mode === 'limit' && job.file.size <= job.options.limitBytes!) return kept('Already under your limit', {});
  const { longSide, everyNth, ...knobs } = job.options.knobs ?? {}, clip = openGif(gif), custom = job.options.mode === 'custom';
  const shortSide = longSide && custom ? Math.round((longSide * Math.min(gif.width, gif.height)) / Math.max(gif.width, gif.height)) : undefined, fps = everyNth && custom ? clip.frames.length / clip.length / everyNth : undefined;
  // Video is scored more gently, so the usual quality of a GIF stands for the usual one of a video. The words beside the slider stay true.
  const q = custom ? knobs.quality : undefined, quality = q === undefined ? undefined : q >= settings.target.gif ? settings.target.videoAverage + q - settings.target.gif : Math.min(q, settings.target.videoAverage);
  const r = await guarded({ ...job, options: { ...job.options, knobs: { quality, shortSide, fps } } }, (open) => squeeze(clip, job, open, { quality, shortSide, fps }));
  return r.output ? { ...r, detail: { ...r.detail, converted: 'MP4' } } : r;
}

async function guarded(job: Job, run: (open: M.Input[]) => Promise<Result>): Promise<Result> {
  /** Everything in `open` is closed afterwards, with the decoders that belong to it. Ending a worker that still holds one has crashed Chrome 124 on Android. */
  const once = () => { const open: M.Input[] = []; return run(open).finally(() => { for (const i of open) i.dispose(); }); };
  // A device's video support can stop halfway, when it runs out of room or crashes. It is often back a moment later.
  const stopped = (e: unknown) => e instanceof DOMException && ['EncodingError', 'OperationError', 'InvalidStateError', 'DataError'].includes(e.name);
  try { return await once().catch(async (e) => { if (!stopped(e)) throw e; job.progress('Starting again, because the video support of this device stopped'); await new Promise((r) => setTimeout(r, settings.video.askAgainMs)); return once(); }); } catch (e) {
    if (e instanceof LeaveAlone) return cannot(e.message);
    if (stopped(e) || (e instanceof DOMException && e.name === 'TimeoutError')) throw new Error(`This device's video support stopped working. Close other apps and try again (${(e as Error).message})`);
    // Some devices accept a clip and give up later. Say so in plain words.
    if (/cannot be decoded in this environment/.test((e as Error).message)) return cannot('This browser cannot read this video. Another browser may be able to');
    throw e;
  }
}
/** Some devices promise to read a video and then never answer. */
async function readable(clip: Clip) {
  const shape: Shape = { width: clip.part?.width ?? clip.width, height: clip.part?.height ?? clip.height, part: clip.part, fps: 30, codec: clip.codec }, play = clip.play(shape, clip.first, clip.first + 0.001);
  const early = play.next().then(async (r) => { if (r.value) r.value.close(); await play.return(); return !!r.value; }), slow = new Promise<false>((ok) => { setTimeout(() => ok(false), settings.video.tryOutMs); });
  if (!(await Promise.race([early, slow]))) { early.catch(() => {}); throw new LeaveAlone('This browser cannot read this video. Another browser may be able to'); }
}

async function squeeze(clip: Clip, job: Job, open: M.Input[], asked = job.options.knobs ?? {}): Promise<Result> {
  const { file, options, progress } = job, { video: S, target: T, sizeLimit } = settings, limit = options.mode === 'limit' ? options.limitBytes! : undefined, custom = options.mode === 'custom', knobs = custom ? asked : {}, began = performance.now(), times: Record<string, number> = {};
  const timed = async <R>(what: string, p: Promise<R>) => { const t = performance.now(); try { return await p; } finally { times[what] = Math.round((times[what] ?? 0) + performance.now() - t); } };
  if (!('VideoEncoder' in self)) return cannot('This browser cannot make videos smaller. Try Chrome or Edge, or Safari 26 or newer');
  await timed('read', readable(clip));
  const { frames, length } = clip, picture = frames.reduce((n, f) => n + f.size, 0), sourceRate = (picture * 8) / length, other = clip.other, using = thin(frames.map((f, i) => ({ t: f.t, i })), knobs.fps).map((f) => f.i), fewer = using.length < frames.length, share = using.length / frames.length;
  const at = using.map((i) => Math.round(frames[i].t * 1e6)), detail: Record<string, unknown> = { sourceCodec: clip.source, sourceRate: Math.round(sourceRate), seconds: length, frames: frames.length, times };
  /** Which frame has this time, or -1 for one that is left out. */
  const frameAt = (t: number) => { let a = 0, b = at.length - 1; while (a < b) { const m = (a + b) >> 1; if (at[m] < t) a = m + 1; else b = m; } if (a && t - at[a - 1] < at[a] - t) a--; return Math.abs(at[a] - t) < 2000 ? a : -1; };
  const full: Shape = { width: clip.part?.width ?? clip.width, height: clip.part?.height ?? clip.height, fps: Math.min(240, Math.max(1, using.length / length)), part: clip.part, codec: clip.codec }, side = Math.min(full.width, full.height);
  if (!clip.part && (full.width & 1 || full.height & 1)) { full.width &= ~1; full.height &= ~1; full.part = { x: 0, y: 0, width: full.width, height: full.height }; }
  if (full.part) detail.shownPart = full.part;
  const reduced = (to: number): Shape => (to >= side ? { ...full } : { ...full, width: 2 * Math.round((full.width * to) / side / 2), height: 2 * Math.round((full.height * to) / side / 2) });
  let shape = reduced(knobs.shortSide ?? Infinity);

  let limitRate = 0; const small = [1080, 720, 540, 480, sizeLimit.minVideoShortSide].filter((n) => n < side); let step = 0;
  if (limit) {
    if (other > limit) return { ...kept('The sound and other data alone are over your limit', detail), missed: true };
    limitRate = ((limit * 0.96 - other) * 8) / length;
    // Below about 0.05 bits per pixel, fewer pixels look better than starved ones.
    while (step < small.length && limitRate / (shape.width * shape.height * shape.fps) < 0.05) shape = reduced(small[step++]);
  }
  let chosen!: Chosen;
  const setUp = async () => {
    let c = await (shape.codec === 'hevc' ? choose(shape, !!limit) : patient(() => choose(shape, !!limit)));
    if (!c && shape.codec === 'hevc') { full.codec = shape.codec = 'avc'; c = await patient(() => choose(shape, !!limit)); detail.codecChanged = 'HEVC to H.264'; }
    if (!c) return false; chosen = c;
    const hardware = await VideoEncoder.isConfigSupported({ ...c.config, hardwareAcceleration: 'prefer-hardware' }).then((r) => r.supported, () => false);
    detail.encoder = `${c.config.codec}, ${c.quantizer ? 'fixed quality' : 'bitrate'}, ${hardware ? 'hardware available' : 'software only'}`; return true;
  };
  if (!(await timed('encoder', setUp()))) return kept('This browser or device cannot make videos smaller. Try Chrome, Edge or Safari on a computer', { ...detail, cannot: true });

  // The three hardest two-second stretches decide the quality.
  progress('Looking for the hardest parts');
  const stretch = Math.min(chosen.quantizer ? S.steadySeconds : S.sectionSeconds, length), sums: { from: number; size: number }[] = [];
  for (let t = clip.first, a = 0, b = 0, size = 0; t <= clip.first + length - stretch + 1e-6; t += stretch / 4) { while (b < frames.length && frames[b].t < t + stretch) size += frames[b++].size; while (a < b && frames[a].t < t) size -= frames[a++].size; sums.push({ from: t, size }); }
  sums.sort((a, b) => b.size - a.size);
  let sections: Section[] = [];
  const forget = () => { for (const s of sections) { for (const o of s.originals) release(o.data.length); Object.assign(s, { picks: [], areas: [], originals: [] }); } };
  for (const s of sums) if (sections.length < S.sections && sections.every((x) => Math.abs(x.from - s.from) >= stretch)) {
    // Frame 0 of a section is a keyframe in trials, and so are the encoder's own regular ones; avoid them.
    const inside = at.filter((t) => t >= s.from * 1e6 && t < (s.from + stretch) * 1e6), n = S.framesPerSection; if (!inside.length) continue;
    sections.push({ from: s.from, to: s.from + stretch, bytes: s.size, wanted: [...new Set(Array.from({ length: n }, (_, i) => Math.min(inside.length - 1, 1 + Math.floor(((i + 0.5) * (inside.length - 1)) / n))))].map((i) => inside[i]), picks: [], areas: [], originals: [] });
  }
  sections = sections.filter((s) => s.wanted.length);

  const judge = async (got: { section: number; i: number; p: Pixels }[]): Promise<Verdict> => {
    const t0 = performance.now(), scores: number[] = []; let where = 0;
    for (const g of got) { const s = sections[g.section], ref = await Reference.ofParts([{ x: 0, y: 0, width: g.p.width, height: g.p.height }], [s.originals[g.i]]); scores.push(ref.scoreParts([g.p])); ref.free(); if (scores.at(-1)! <= Math.min(...scores)) where = s.picks[g.i] / 1e6; }
    scores.sort((a, b) => a - b); times.scoring = Math.round((times.scoring ?? 0) + performance.now() - t0);
    return { average: scores.reduce((a, b) => a + b, 0) / scores.length, p10: scores[Math.floor(scores.length * 0.1)], worst: scores[0], worstAt: where, count: scores.length };
  };
  /** Makes every section with one setting and scores it. The first time, it also takes note of how the original looks. */
  const trialOnce = async (setting: Setting): Promise<Trial> => {
    const got: { section: number; i: number; p: Pixels }[] = []; let size = 0, seconds = 0;
    for (const [k, s] of sections.entries()) {
      const fresh = !s.picks.length, areas = cover(shape.width, shape.height, S.wholeBelowPixels); let failed: unknown;
      const dec = new VideoDecoder({ error: (e) => { failed = e; }, output: (f) => { try { const i = near(s.picks, f.timestamp); if (i >= 0) got.push({ section: k, i, p: grab(f, s.areas[i], shape) }); } catch (e) { failed ??= e; } finally { f.close(); } } });
      const enc = new Encode(chosen, setting, shape, (c, m) => { size += c.byteLength; if (failed) return; try { if (m?.decoderConfig) dec.configure(m.decoderConfig); dec.decode(c); } catch (e) { failed = e; } });
      for await (const f of clip.play(shape, s.from, s.to)) {
        if (frameAt(f.timestamp) < 0) { f.close(); continue; }
        if (fresh && near(s.wanted, f.timestamp) >= 0) {
          const r = areas[(k * S.framesPerSection + s.picks.length) % areas.length]; s.areas.push(r); s.originals.push(grab(f, r, shape)); hold(r.width * r.height * 4); s.picks.push(f.timestamp); // the decoder's own time, so later comparisons use the same frame
        }
        await enc.add(f); f.close();
      }
      await enc.end(); if (failed) throw failed; await within(dec.flush()); dec.close(); if (failed) throw failed; seconds += s.to - s.from;
    }
    if (!got.length) throw new DOMException('No frames came back', 'EncodingError');
    return { ...await judge(got), rate: (size * 8) / seconds, size };
  };
  // Seen once on a real device: one frame of ten scored hundreds of points too low, and the same setting was fine the next
  // time. Such a frame would make the file larger for nothing, so the trial is run again, once, and the second one counts.
  const trial = async (setting: Setting) => {
    const r = await timed('trials', trialOnce(setting)); if (r.worst > r.p10 - S.oddFrame || r.count < 10) return r;
    detail.repeated = [...((detail.repeated as unknown[]) ?? []), { ...setting, average: r.average, p10: r.p10, worst: r.worst, worstAt: r.worstAt }]; return timed('trials', trialOnce(setting));
  };
  // `aim` is what to reach. `passes` is what the label "High quality" needs, and that never moves.
  const reaches = (r: Marks, m: Marks) => r.average >= m.average && r.p10 >= m.p10, passes = (r: Marks) => reaches(r, { average: T.videoAverage, p10: T.videoP10 });
  const usual: Marks = knobs.quality === undefined ? { average: T.videoAverage, p10: T.videoP10 } : { average: knobs.quality, p10: knobs.quality - settings.custom.videoP10Below }, most = file.size * (custom || limit ? 1 : S.stopAboveOriginal);
  const tried: unknown[] = []; detail.tried = tried;
  /** How large the whole file would be. A fixed quality is compared with what the same stretches take in the original. */
  const predicted = (r: Trial) => other + ('bitrate' in lastSetting ? (r.rate * length) / 8 : (r.size / Math.max(1, sections.reduce((n, s) => n + s.bytes, 0))) * picture);
  let lastSetting: Setting = { bitrate: 0 };

  /** Finds the smallest setting that reaches a mark, or says why there is none. */
  const search = async (aim: Marks): Promise<Setting | string> => {
    // One number where higher always means better quality: log2 of the bitrate, or the quality step reversed.
    const vp9 = shape.codec === 'vp9', make = (x: number): Setting => (chosen.quantizer ? { quantizer: Math.round((vp9 ? 63 : 51) - x) } : { bitrate: 2 ** x });
    const early = T.videoAverage - aim.average, size = ((shape.width * shape.height) / (full.width * full.height)) * share, worth = Math.log2(Math.max(20_000, ((most - other) * 8) / length));
    const top = chosen.quantizer ? (vp9 ? 50 : 40) : Math.min(worth, Math.log2(sourceRate * 1.5)), unit = chosen.quantizer ? 1 : 0.1;
    // GIFs waste so much room that their own rate says nothing.
    const usualRate = clip.source === 'gif' ? Math.min(sourceRate * S.startFactor, shape.width * shape.height * shape.fps * 0.12) : sourceRate * S.startFactor * size;
    let x = chosen.quantizer ? Math.min(top, (vp9 ? 30 : 26) - Math.round(early * 0.6)) : Math.min(top, Math.log2(usualRate) - early * 0.05), low = -Infinity, high = Infinity, previous: { x: number; average: number; spare: number } | undefined, big = false;
    for (let n = 0; n < (custom ? settings.custom.videoSteps : S.maxSteps); n++) {
      if (performance.now() - began > S.chooseMs * (high === Infinity ? 2 : 1) && n) { detail.outOfTime = true; break; }
      progress(`Testing quality, step ${n + 1}`); lastSetting = make(x);
      const r = await trial(lastSetting), guess = Math.round(predicted(r)), spare = Math.min(r.average - aim.average, r.p10 - aim.p10); tried.push({ ...lastSetting, average: r.average, p10: r.p10, worst: r.worst, worstAt: r.worstAt, rate: Math.round(r.rate), predicted: guess });
      if (spare >= 0) high = x; else low = x;
      // Already too large, and it would have to become larger still, or could not become much smaller.
      if (!limit && guess > most * S.sureTooBig && spare < 3) { big = true; break; }
      if (spare < 0 && x >= top - unit / 2) { big = !chosen.quantizer && top === worth; break; }
      if (spare < 0 && previous && x > previous.x && r.average - previous.average < S.limitGain) { detail.atLimit = true; break; }
      if ((spare >= 0 && spare < 1.5) || high - low <= unit) break;
      // Change in x that moves the score by one point: a guess at first, then measured from the last two steps.
      const measured = previous && Math.abs(spare - previous.spare) > 0.2 ? (x - previous.x) / (spare - previous.spare) : 0;
      const slope = measured > 0 ? Math.min(measured, chosen.quantizer ? 6 : 0.5) : chosen.quantizer ? 0.4 : 0.09;
      previous = { x, average: r.average, spare };
      let next = x - (spare - 0.8) * slope; if (next >= high || next <= low) next = (high + low) / 2;
      next = Math.min(top, chosen.quantizer ? Math.max(1, Math.round(next)) : next); if (next === x) break; x = next;
    }
    if (big && high !== Infinity) return clip.source === 'gif' ? 'As an MP4 it would not be smaller' : 'Already small: a smaller version would not look as good';
    if (high === Infinity) return custom ? `${weak('at the quality you chose')}. Try a lower quality` : weak();
    const s = make(high); if ('bitrate' in s) s.bitrate *= 1.05; return s;
  };

  /** Makes the whole file, unless it is clear on the way that it will be larger than `stop`. */
  const encodeAll = async (setting: Setting, stop: number, expected: number): Promise<{ blob?: Blob; writer: Writer; size: number }> => {
    const w = await clip.write(shape, using, expected), room = stop - other, seen = new Uint8Array(using.length), before = using.map((i) => frames[i].size); let size = 0, n = 0, source = 0, spoke = performance.now(), chain: Promise<unknown> = Promise.resolve(), broken: unknown, over = false, told = 0;
    const all = before.reduce((a, b) => a + b, 0), enc = new Encode(chosen, setting, shape, (c, m) => {
      const data = new Uint8Array(c.byteLength), k = frameAt(c.timestamp); c.copyTo(data); size += data.length; if (k < 0) { broken ??= new Error('The encoder changed the time of a frame'); return; } chain = chain.then(() => w.add(c, data, m, k)).catch((e) => { broken ??= e; });
    });
    try {
      for await (const f of clip.play(shape)) {
        const k = frameAt(f.timestamp); if (k < 0 || seen[k]) { f.close(); continue; } seen[k] = 1; source += before[k];
        await enc.add(f); f.close(); if (broken) throw broken;
        if (++n % 15 === 0) {
          await chain; const percent = Math.floor((100 * n) / using.length); if (percent !== told || performance.now() - spoke > 10_000) { spoke = performance.now(); progress(`Compressing, ${told = percent}%`); }
          // For a fixed bitrate time tells best how far along it is. For a fixed quality, the original's own size does.
          const guess = 'bitrate' in setting ? (size / n) * using.length : (size / source) * all;
          if (size > room || (n > using.length / 4 && guess > room * 1.15) || (n > 300 && n > using.length / 12 && guess > room * 1.4)) { over = true; size = Math.round(guess); break; }
        }
      }
      if (over) { await enc.cancel(); await chain; await w.cancel(); return { writer: w, size: size + other }; }
      await enc.end(); await chain; if (broken) throw broken;
      const left = seen.length - seen.reduce((a, b) => a + b, 0); if (left) { detail.framesNotRead = left; throw new LeaveAlone(`This browser skipped ${left === 1 ? 'a frame' : `${left} frames`} while reading this video, so it was left alone. Another browser may manage`); }
      const blob = await w.finish(); return { blob, writer: w, size: blob.size };
    } catch (e) { await enc.cancel(); await chain; await w.cancel(); throw e; }
  };
  /** Scores the finished file itself, because trials can flatter, and checks that nothing is missing from it. */
  const check = async (b: Blob): Promise<Verdict | string> => {
    progress('Checking the finished file');
    const again = new M.Input({ source: new M.BlobSource(b), formats: M.ALL_FORMATS }); open.push(again); const v = (await again.getVideoTracks())[clip.track], sink = new M.VideoSampleSink(v), got: { section: number; i: number; p: Pixels }[] = [];
    for (const [k, s] of sections.entries()) { progress('Checking the finished file'); for await (const sample of steady(sink.samples(s.from, s.to))) { const i = near(s.picks, sample.microsecondTimestamp); sample.setRotation(0); const f = stored(sample.toVideoFrame()); sample.close(); if (i >= 0) got.push({ section: k, i, p: grab(f, s.areas[i], shape) }); f.close(); } }
    const expected = sections.reduce((n, s) => n + s.picks.length, 0), count = (await v.computePacketStats()).packetCount;
    if (got.length < expected || count !== using.length) { Object.assign(detail, { framesNow: count, checkedFrames: got.length, expected }); return "This device's encoder left out frames"; }
    const lost = await clip.missing(b, using.length); if (lost.length) { detail.lost = lost; return `The new file would have lost ${lost.join(' and ')}`; }
    const wide = clip.source === 'gif' ? 1 : await pixelShape((await open[0].getVideoTracks())[clip.track]), now = await pixelShape(v); if (Math.abs(now / wide - 1) > 0.02) return 'The new file had a different shape';
    return judge(got);
  };
  const done = (blob: Blob, v: Verdict, more: Partial<Result> = {}): Result => { const smaller = shape.width !== full.width; return { output: blob, badge: passes(v) ? 'High quality' : 'Visible quality loss', score: v.average, p10: v.p10, width: shape.width, height: shape.height, ...more, detail: { ...detail, reducedFrom: smaller ? `${full.width} x ${full.height}` : undefined, fewerFrames: fewer ? `${Math.round(shape.fps)} frames a second instead of ${Math.round(frames.length / length)}` : undefined, leftOut: clip.leftOut.length ? clip.leftOut : undefined } }; };
  const note = (setting: Setting, v: Verdict, size: number) => { detail.finished = [...((detail.finished as unknown[]) ?? []), { ...setting, ...v, size }]; };

  /** A search, the whole file, and its check. A file that fails the check is made once more with a little more room. */
  const byQuality = async (aim: Marks, stop: number, least: number): Promise<{ blob: Blob; v: Verdict; writer: Writer } | string> => {
    const found = await search(aim); if (typeof found === 'string') return found; let setting = found;
    for (let attempt = 0; attempt < 2; attempt++) {
      const made = await timed('encode', encodeAll(setting, stop, Math.min(file.size, (tried.at(-1) as { predicted: number }).predicted * 1.3))); if (!made.blob) { detail.stoppedAt = made.size; return clip.source === 'gif' ? 'As an MP4 it would not be smaller' : 'Already small: the new version was not going to be smaller'; }
      const v = await timed('check', check(made.blob)); if (typeof v === 'string') { await made.writer.cancel(); return v; } note(setting, v, made.size);
      if (reaches(v, aim)) { if (made.size >= file.size * (1 - least)) { await made.writer.cancel(); return 'Already small'; } return { blob: made.blob, v, writer: made.writer }; }
      await made.writer.cancel(); setting = 'quantizer' in setting ? { quantizer: Math.max(1, setting.quantizer - 3) } : { bitrate: setting.bitrate * 1.25 };
    }
    return custom ? 'The finished file did not reach the quality you chose' : weak();
  };

  try {
    if (!limit) { const r = await byQuality(usual, most, custom ? 0 : S.minSaving); return typeof r === 'string' ? kept(r, detail) : done(r.blob, r.v); }
    const floor = sizeLimit.floorScore; let closest = Infinity;
    /** A short trial shows whether the clip survives at this size, so that the whole file is not made for nothing. */
    const measure = async () => {
      let rate = limitRate; const go = async () => { progress('Testing quality'); lastSetting = { bitrate: rate }; const t = await trial(lastSetting); tried.push({ ...lastSetting, width: shape.width, average: t.average, p10: t.p10, rate: Math.round(t.rate) }); return t; };
      let t = await go();
      // Safari's encoder uses less than it is given, about a fifth. What it leaves is asked for as well.
      if (t.rate < limitRate * 0.92) { rate *= Math.min(1.5, limitRate / t.rate); if (t.average < floor + S.clearlyFine && t.average > floor - 14) t = await go(); }
      return { rate, average: t.average };
    };
    for (;;) {
      let now = await measure();
      // Close to the lowest quality allowed, fewer pixels often look clearly better. The next size down is tried, and kept only if it does.
      while (now.average < floor + S.clearlyFine && step < small.length) {
        const was = { shape, chosen, sections, step }, before = { codec: full.codec, changed: detail.codecChanged, encoder: detail.encoder }; sections = sections.map((s) => ({ ...s, picks: [], areas: [], originals: [] })); shape = reduced(small[step++]);
        const next = (await setUp()) ? await measure() : undefined, better = next && (now.average < floor - 2 || next.average >= now.average + 4), drop = better ? was.sections : sections;
        for (const s of drop) for (const o of s.originals) release(o.data.length);
        if (!better) { ({ shape, chosen, sections, step } = was); full.codec = before.codec; detail.codecChanged = before.changed; detail.encoder = before.encoder; if (!next && now.average < floor - 2) step = small.length; break; } now = next;
      }
      if (now.average >= floor - 2 || (step >= small.length && now.average >= floor - 6)) {
        let rate = now.rate, bestRate = 0;
        let best: { blob: Blob; v: Verdict; writer: Writer } | undefined, fault = '';
        for (let attempt = 0, grown = false; attempt < 4; attempt++) {
          const since = performance.now(), made = await timed('encode', encodeAll({ bitrate: rate }, limit, limit));
          if (!made.blob || made.size > limit) { await made.writer.cancel(); closest = Math.min(closest, made.size); if (best) { rate = (rate + bestRate) / 2; continue; } rate *= Math.min(0.95, ((limit * (attempt ? 0.93 : 0.96) - other) / Math.max(1, made.size - other))); continue; }
          const v = await timed('check', check(made.blob)); if (typeof v === 'string') { await made.writer.cancel(); fault = v; break; } note({ bitrate: rate }, v, made.size);
          if (best && v.average <= best.v.average) { await made.writer.cancel(); break; }
          await best?.writer.cancel(); best = { blob: made.blob, v, writer: made.writer }; bestRate = rate;
          // Room that is left makes the picture better, so the file is made once more with it. A long clip that already looks fine is not worth the wait.
          const room = (limit * 0.97 - other) / Math.max(1, made.size - other); if (grown || room < 1.12 || v.average >= T.videoAverage + 8 || (v.average >= floor && performance.now() - since > S.refillMs)) break;
          grown = true; rate *= Math.min(2.5, room);
        }
        if (best && best.v.average >= floor) return done(best.blob, best.v); await best?.writer.cancel(); if (fault) return { ...kept(fault, detail), missed: true };
      }
      if (step >= small.length) break; forget(); shape = reduced(small[step++]); if (!(await setUp())) break;
    }
    // The limit cannot be met. Offer the smallest file that still looks acceptable.
    detail.closest = closest; if (!(await setUp())) return { ...kept('Under your limit this clip would look too damaged. Try a shorter clip', detail), missed: true };
    const r = await byQuality({ average: floor, p10: -Infinity }, file.size, 0); if (typeof r === 'string') return { ...kept('Under your limit this clip would look too damaged. Try a shorter clip', detail), missed: true };
    return done(r.blob, r.v, r.blob.size > limit ? { missed: true, reason: 'Could not get under your limit' } : {});
  } finally { forget(); }
}
/** How much wider than tall each stored pixel is shown. Nearly always 1. */
async function pixelShape(t: M.InputVideoTrack): Promise<number> { const r = await t.getPixelAspectRatio(); return r.num / r.den; }
