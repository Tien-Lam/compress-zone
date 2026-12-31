import * as M from 'mediabunny';
import { settings } from '../settings.ts';
import { fromBlob } from '../core/bytes.ts';
import { chooseCrops, type Pixels, type Rect } from '../core/crops.ts';
import { readMovie, type Movie, setShownWidth } from '../core/isobmff.ts';
import { thin } from '../core/thin.ts';
import { readWebm } from '../core/webm.ts';
import { hold, release } from './meter.ts';
import { Reference } from './pixels.ts';
import { Unsupported, type Job, type Result } from './types.ts';

/** How hard to compress: a target bitrate, or a fixed quality step where the encoder offers one. */
type Setting = { bitrate: number } | { quantizer: number };
interface Shape { width: number; height: number; fps: number; /** The part of each stored frame to use, when not all of it. */ part?: Rect; codec: 'avc' | 'hevc' | 'vp9' }
interface Chosen { config: VideoEncoderConfig; quantizer: boolean }
interface Section { from: number; to: number; picks: number[]; areas: Rect[]; originals: Pixels[] }
type Sink = (chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata) => void;

const CODECS = { avc: ['avc1.640028', 'avc1.4d0028', 'avc1.42e028'], hevc: ['hvc1.1.6.L123.B0'], vp9: ['vp09.00.40.08'] };
const BIG = { avc: ['avc1.640033', 'avc1.4d0033', 'avc1.42e033'], hevc: ['hvc1.1.6.L153.B0'], vp9: ['vp09.00.51.08'] };

/** Finds a setup this device accepts. Fixed quality is preferred: it spends bits only where the picture needs them. */
async function choose(s: Shape, bitrateOnly: boolean): Promise<Chosen | undefined> {
  if (!('VideoEncoder' in self)) return;
  for (const codec of (s.width * s.height > 2.1e6 ? BIG : CODECS)[s.codec]) for (const quantizer of bitrateOnly ? [false] : [true, false]) {
    const config: VideoEncoderConfig = { codec, width: s.width, height: s.height, framerate: s.fps, latencyMode: 'quality', bitrateMode: quantizer ? 'quantizer' : 'variable', ...(quantizer ? {} : { bitrate: 4e6 }), ...(s.codec === 'avc' ? { avc: { format: 'avc' as const } } : {}) };
    try {
      if (!(await VideoEncoder.isConfigSupported(config)).supported) continue;
      const answer = await tryOut(config, s); if (answer === 'works') return { config, quantizer }; if (answer === 'silent') return;
    } catch { /* this browser rejects the option outright */ }
  }
}
/** Some devices promise an encoder that then fails, or never answers at all. Three black frames show it in a moment. */
async function tryOut(config: VideoEncoderConfig, s: Shape): Promise<'works' | 'fails' | 'silent'> {
  let chunks = 0, timer = 0; const e = new VideoEncoder({ output: () => { chunks++; }, error: () => {} }), pixels = new Uint8Array(s.width * s.height + 2 * Math.ceil(s.width / 2) * Math.ceil(s.height / 2)).fill(128); pixels.fill(16, 0, s.width * s.height);
  const work = async () => {
    e.configure(config);
    for (let i = 0; i < 3; i++) { const f = new VideoFrame(pixels, { format: 'I420', codedWidth: s.width, codedHeight: s.height, timestamp: Math.round((i * 1e6) / s.fps) }); e.encode(f, { keyFrame: !i }); f.close(); }
    await e.flush(); return chunks ? 'works' as const : 'fails' as const;
  };
  try { return await Promise.race([work().catch(() => 'fails' as const), new Promise<'silent'>((ok) => { timer = self.setTimeout(() => ok('silent'), settings.video.tryOutMs); })]); } finally { clearTimeout(timer); if (e.state !== 'closed') e.close(); }
}

/** Files store times in different units, so the same frame can differ by a rounding step. */
const near = (times: number[], t: number) => times.findIndex((p) => Math.abs(p - t) < 2000);

/** Fails when an answer takes far too long. Some encoders and decoders stop halfway without a word. */
function within<T>(p: Promise<T>): Promise<T> {
  let timer = 0; return Promise.race([p, new Promise<never>((_, no) => { timer = self.setTimeout(() => no(new DOMException('No answer', 'TimeoutError')), settings.video.stallMs); })]).finally(() => clearTimeout(timer));
}
async function* steady<T>(from: AsyncGenerator<T, void, unknown>) {
  let silent = false;
  try { for (;;) { const r = await within(from.next()).catch((e) => { silent = e instanceof DOMException && e.name === 'TimeoutError'; throw e; }); if (r.done) return; yield r.value; } }
  finally { const end = from.return(undefined).catch(() => {}); if (!silent) await end; }
}

class Encode {
  private e: VideoEncoder; private error?: unknown; private n = 0; private s: Setting; private key: 'avc' | 'hevc' | 'vp9'; private gap: number;
  constructor(c: Chosen, s: Setting, shape: Shape, sink: Sink) {
    this.s = s; this.key = shape.codec; this.gap = Math.round(shape.fps * 4);
    this.e = new VideoEncoder({ output: sink, error: (x) => { this.error = x; } });
    this.e.configure({ ...c.config, ...('bitrate' in s ? { bitrate: Math.round(s.bitrate) } : {}) });
  }
  async add(f: VideoFrame) {
    if (this.error) throw this.error;
    this.e.encode(f, { keyFrame: this.n++ % this.gap === 0, ...('quantizer' in this.s ? { [this.key]: { quantizer: this.s.quantizer } } : {}) } as VideoEncoderEncodeOptions);
    for (let size = this.e.encodeQueueSize, since = performance.now(); this.e.encodeQueueSize > 4 && !this.error; await new Promise((r) => setTimeout(r, 1))) {
      if (this.e.encodeQueueSize !== size) { size = this.e.encodeQueueSize; since = performance.now(); } else if (performance.now() - since > settings.video.stallMs) throw new DOMException('No answer', 'TimeoutError');
    }
  }
  async end() { await within(this.e.flush()); if (this.error) throw this.error; this.e.close(); }
  /** Lets the few frames in the queue finish. Closing on top of them crashed Chrome 124 on Android. */
  async cancel() { await this.end().catch(() => { if (this.e.state !== 'closed') this.e.close(); }); }
}

const canvas = new OffscreenCanvas(1, 1), pen = canvas.getContext('2d', { willReadFrequently: true })!;
/**
 * Part of a frame as RGB, at the result's dimensions. Original and result take the same path, so colour handling cancels out.
 * The whole frame is drawn and the part is then read, because Safari 27 ignores a source area when it draws a VideoFrame.
 */
function grab(f: VideoFrame | OffscreenCanvas, r: Rect, s: Shape): Pixels {
  if (canvas.width !== s.width || canvas.height !== s.height) { canvas.width = s.width; canvas.height = s.height; pen.imageSmoothingQuality = 'high'; }
  pen.drawImage(f, 0, 0, s.width, s.height);
  return { data: pen.getImageData(r.x, r.y, r.width, r.height).data, width: r.width, height: r.height };
}

/** Some clips store narrow pixels that are stretched when shown. All work here is on the pixels as stored, and the new file is told the same stretch. */
function stored(f: VideoFrame): VideoFrame {
  const r = f.visibleRect; if (!r || (r.width === f.displayWidth && r.height === f.displayHeight)) return f;
  const n = new VideoFrame(f, { displayWidth: r.width, displayHeight: r.height }); f.close(); return n;
}

/** One canvas for every resized frame. */
let easel = new OffscreenCanvas(1, 1), brush = easel.getContext('2d')!, plain = false;
/** A frame without its rotation tag, resized if needed. The file's own rotation is written to the new file instead. */
function prepare(sample: M.VideoSample, s: Shape): VideoFrame {
  sample.setRotation(0); sample.setFlip(false);
  const f = stored(sample.toVideoFrame());
  if (!s.part && f.displayWidth === s.width && f.displayHeight === s.height) return f;
  const p = s.part ?? { x: 0, y: 0, width: f.displayWidth, height: f.displayHeight }, kx = s.width / p.width, ky = s.height / p.height;
  const redraw = () => {
    if (easel.width !== s.width || easel.height !== s.height) { easel.width = s.width; easel.height = s.height; brush.imageSmoothingQuality = 'high'; }
    brush.drawImage(f, -p.x * kx, -p.y * ky, f.displayWidth * kx, f.displayHeight * ky);
    return new VideoFrame(easel, { timestamp: sample.microsecondTimestamp, duration: sample.microsecondDuration });
  };
  try { return redraw(); } catch (e) {
    // Safari on a Mac without a graphics chip gives a canvas nothing to draw on, unless it is asked for in main memory.
    if (plain) throw e; plain = true; easel = new OffscreenCanvas(1, 1); brush = easel.getContext('2d', { willReadFrequently: true })!; return redraw();
  } finally { f.close(); }
}

/** `atMost` caps the shorter side. Only a size limit uses it, to try again with fewer pixels when the first attempt looks too damaged. */
export async function compressVideo(job: Job, atMost = Infinity): Promise<Result> {
  const once = () => { const open: M.Input[] = []; return compress(job, atMost, open).finally(() => { for (const i of open) i.dispose(); }); };
  // A device's video support can stop halfway, when it runs out of room or crashes. It is often back a moment later.
  const stopped = (e: unknown) => e instanceof DOMException && ['EncodingError', 'OperationError', 'InvalidStateError', 'DataError'].includes(e.name);
  try { return await once().catch(async (e) => { if (!stopped(e)) throw e; await new Promise((r) => setTimeout(r, settings.video.askAgainMs)); return once(); }); } catch (e) {
    if (stopped(e) || (e instanceof DOMException && e.name === 'TimeoutError')) throw new Error(`This device's video support stopped working. Close other apps and try again (${(e as Error).message})`);
    // Some devices accept a clip and give up later. Say so in plain words.
    if (/cannot be decoded in this environment/.test((e as Error).message)) throw new Unsupported('This browser cannot read this video');
    throw e;
  }
}
/** On Android the part of the system that handles video can crash and restart, and until then it says no to everything. So a no is asked for twice. */
async function patient<T>(ask: () => Promise<T>): Promise<T> { const answer = await ask(); if (answer) return answer; await new Promise((r) => setTimeout(r, settings.video.askAgainMs)); return ask(); }

/** Everything in `open` is closed afterwards, with the decoders that belong to it. Ending a worker that still holds one has crashed Chrome 124 on Android. */
async function compress(job: Job, atMost: number, open: M.Input[]): Promise<Result> {
  const { file, options, progress } = job, detail: Record<string, unknown> = {}, limit = options.mode === 'limit' ? options.limitBytes! : undefined;
  const input = new M.Input({ source: new M.BlobSource(file), formats: M.ALL_FORMATS }), video = (open.push(input), await input.getPrimaryVideoTrack());
  if (!video) throw new Unsupported('This file has no video');
  const webm = (await input.getFormat()) instanceof M.WebMInputFormat, movie = webm ? undefined : await readMovie(fromBlob(file)), hdr = movie?.tracks.find((t) => t.kind === 'video')?.hdr;
  const custom = options.mode === 'custom', knobs = custom ? options.knobs ?? {} : {}, mute = knobs.sound === false, sounded = (await input.getAudioTracks()).length > 0;
  if (options.mode === 'exact') return { badge: 'Original kept', reason: 'Video is already compressed: without any change there is about 0% to save', detail };
  if (limit && file.size <= limit) return { badge: 'Original kept', reason: 'Already under your limit', detail };
  if (hdr || await video.hasHighDynamicRange()) throw new Unsupported('HDR video is not supported yet');
  if (!(await patient(() => video.canDecode()))) throw new Unsupported('This browser cannot read this video');
  // Some devices promise to read a video and then never answer.
  const early = new M.VideoSampleSink(video).getSample(await video.getFirstTimestamp()).then((s) => { s?.close(); return !!s; }), slow = new Promise<false>((ok) => { setTimeout(() => ok(false), settings.video.tryOutMs); });
  if (!(await Promise.race([early, slow]))) { early.catch(() => {}); throw new Unsupported('This browser cannot read this video'); }
  if ((await input.getVideoTracks()).length > 1) throw new Unsupported('Files with more than one video track are not supported yet');

  if (await video.canBeTransparent()) throw new Unsupported('Transparent video is not supported yet');
  // Sound and subtitles are never dropped quietly: if one can't be carried over, the file stays as it is.
  const kinds = webm ? (await readWebm(fromBlob(file))).tracks.map((t) => t.kind) : (movie?.tracks ?? []).map((t) => t.kind), sounds = (await input.getFormat()) instanceof M.QuickTimeInputFormat ? new M.MovOutputFormat() : webm ? new M.WebMOutputFormat() : new M.Mp4OutputFormat();
  if (kinds.some((k) => /subtitle|text|caption/.test(k))) return { badge: 'Original kept', reason: 'This version would lose the subtitles in this video', detail };
  if (!mute) for (const t of await input.getAudioTracks()) { const c = await t.getCodec(); if (!c || !sounds.getSupportedAudioCodecs().includes(c)) return { badge: 'Original kept', reason: 'This version would lose the sound of this video', detail }; }

  const packets: { t: number; size: number; key: boolean }[] = [];
  for await (const p of new M.EncodedPacketSink(video).packets(undefined, undefined, { metadataOnly: true })) packets.push({ t: p.timestamp, size: p.byteLength, key: p.type === 'key' });
  packets.sort((a, b) => a.t - b.t);
  const first = packets[0].t, allBytes = packets.reduce((n, p) => n + p.size, 0), length = (await video.computeDuration()) - first, sourceRate = (allBytes * 8) / length, other = file.size - allBytes;
  const kept = thin(packets, knobs.fps), times = kept.map((p) => p.t * 1e6), fewer = kept.length < packets.length;
  const wanted = (t: number) => { if (!fewer) return true; let a = 0, b = times.length; while (a < b) { const m = (a + b) >> 1; if (times[m] < t - 2000) a = m + 1; else b = m; } return Math.abs(times[a] - t) < 2000; };
  const codec = await video.getCodec();
  let shape: Shape = { width: await video.getCodedWidth(), height: await video.getCodedHeight(), fps: kept.length / length, codec: webm ? 'vp9' : codec === 'hevc' ? 'hevc' : 'avc' };
  // Encoders want even sizes, so an odd edge loses one row or column.
  const part = movie?.tracks.find((t) => t.kind === 'video')?.shown; if (part) { const p = { ...part, width: part.width & ~1, height: part.height & ~1 }; shape = { ...shape, width: p.width, height: p.height, part: p }; detail.shownPart = p; }
  const full = { ...shape }, halve = (k: number) => ({ ...shape, width: 2 * Math.round((full.width * k) / 2), height: 2 * Math.round((full.height * k) / 2) }), side = Math.min(full.width, full.height);
  if (knobs.shortSide && knobs.shortSide < side) shape = halve(knobs.shortSide / side);
  Object.assign(detail, { sourceCodec: codec, sourceRate: Math.round(sourceRate), seconds: length, frames: packets.length });

  let limitRate = 0;
  if (limit) {
    if (other > limit) return { badge: 'Original kept', reason: 'The sound alone is over your limit', detail };
    limitRate = ((limit * 0.96 - other) * 8) / length;
    if (limitRate < 60_000) return { badge: 'Original kept', reason: 'This clip is too long for your limit. Try a shorter one', detail };
    // Below about 0.05 bits per pixel, fewer pixels look better than starved ones.
    const short = Math.min(shape.width, shape.height), floor = settings.sizeLimit.minVideoShortSide;
    for (const to of [1080, 720, 540, 480, floor]) {
      if (Math.min(shape.width, shape.height) <= atMost && limitRate / (shape.width * shape.height * shape.fps) >= 0.05) break;
      if (to < short) { const k = to / short; shape = { ...shape, width: 2 * Math.round((full.width * k) / 2), height: 2 * Math.round((full.height * k) / 2) }; }
    }
  }
  let chosen = await (shape.codec === 'hevc' ? choose(shape, !!limit) : patient(() => choose(shape, !!limit)));
  if (!chosen && shape.codec === 'hevc') { shape.codec = 'avc'; chosen = await patient(() => choose(shape, !!limit)); detail.codecChanged = 'HEVC to H.264'; }
  if (!chosen) return { badge: 'Original kept', reason: "This device can't compress video", detail };
  const hardware = await VideoEncoder.isConfigSupported({ ...chosen.config, hardwareAcceleration: 'prefer-hardware' }).then((r) => r.supported, () => false);
  detail.encoder = `${chosen.config.codec}, ${chosen.quantizer ? 'fixed quality' : 'bitrate'}, ${hardware ? 'hardware available' : 'software only'}`;

  // The three hardest two-second stretches decide the quality.
  progress('Looking for the hardest parts');
  const span = Math.min(settings.video.sectionSeconds, length), sums: { from: number; size: number }[] = [];
  for (let t = first; t <= first + length - span + 1e-6; t += span / 4) sums.push({ from: t, size: packets.reduce((n, p) => n + (p.t >= t && p.t < t + span ? p.size : 0), 0) });
  sums.sort((a, b) => b.size - a.size);
  const sections: Section[] = [];
  for (const s of sums) if (sections.length < settings.video.sections && sections.every((x) => Math.abs(x.from - s.from) >= span)) sections.push({ from: s.from, to: s.from + span, picks: [], areas: [], originals: [] });
  const sink = new M.VideoSampleSink(video), micro = (t: number) => Math.round(t * 1e6);
  for (const s of sections) {
    // Frame 0 of a section is a keyframe in trials, and so are the encoder's own regular ones; avoid them.
    const inside = kept.filter((p) => p.t >= s.from && p.t < s.to), n = settings.video.framesPerSection;
    s.picks = [...new Set(Array.from({ length: n }, (_, i) => Math.min(inside.length - 1, 1 + Math.floor(((i + 0.5) * (inside.length - 1)) / n))))].map((i) => micro(inside[i].t));
    const picks = s.picks; s.picks = [];
    let index = 0, rects: Rect[] = [];
    for await (const sample of steady(sink.samples(s.from, s.to))) {
      if (!wanted(sample.microsecondTimestamp)) { sample.close(); continue; }
      const f = prepare(sample, shape), t = f.timestamp; sample.close();
      if (near(picks, t) >= 0) {
        s.picks.push(t); // the decoder's own time, so later comparisons use the same frame
        if (!rects.length) { const whole = grab(f, { x: 0, y: 0, width: shape.width, height: shape.height }, shape), c = chooseCrops(whole); rects = [...new Set([...c.search, ...c.check])].filter((r) => r.width <= 512 || shape.width * shape.height <= settings.crops.wholeBelowPixels).slice(0, 6); }
        const r = rects[index++ % rects.length]; s.areas.push(r); s.originals.push(grab(f, r, shape)); hold(r.width * r.height * 4);
      }
      f.close();
    }
  }

  const judge = async (got: { section: number; i: number; p: Pixels }[]) => {
    const scores: number[] = []; let at = 0;
    for (const g of got) { const s = sections[g.section], ref = await Reference.ofParts([{ x: 0, y: 0, width: g.p.width, height: g.p.height }], [s.originals[g.i]]); scores.push(ref.scoreParts([g.p])); ref.free(); if (scores.at(-1)! <= Math.min(...scores)) at = s.picks[g.i] / 1e6; }
    scores.sort((a, b) => a - b);
    return { average: scores.reduce((a, b) => a + b, 0) / scores.length, p10: scores[Math.floor(scores.length * 0.1)], worst: scores[0], worstAt: at, count: scores.length };
  };
  const trialOnce = async (setting: Setting) => {
    const got: { section: number; i: number; p: Pixels }[] = []; let size = 0, seconds = 0;
    for (const [k, s] of sections.entries()) {
      let failed: unknown;
      const dec = new VideoDecoder({ error: (e) => { failed = e; }, output: (f) => { const i = s.picks.indexOf(f.timestamp); if (i >= 0) got.push({ section: k, i, p: grab(f, s.areas[i], shape) }); f.close(); } });
      const enc = new Encode(chosen!, setting, shape, (c, m) => { size += c.byteLength; if (failed) return; try { if (m?.decoderConfig) dec.configure(m.decoderConfig); dec.decode(c); } catch (e) { failed = e; } });
      for await (const sample of steady(sink.samples(s.from, s.to))) { if (!wanted(sample.microsecondTimestamp)) { sample.close(); continue; } const f = prepare(sample, shape); sample.close(); await enc.add(f); f.close(); }
      await enc.end(); if (failed) throw failed; await within(dec.flush()); dec.close(); seconds += s.to - s.from;
    }
    return { ...await judge(got), rate: (size * 8) / seconds };
  };
  // Seen once on a real device: one frame of ten scored hundreds of points too low, and the same setting was fine the next
  // time. Such a frame would make the file larger for nothing, so the trial is run again, once, and the second one counts.
  const trial = async (setting: Setting) => {
    const r = await trialOnce(setting);
    if (r.worst > r.p10 - settings.video.oddFrame || r.count < 10) return r;
    detail.repeated = [...((detail.repeated as unknown[]) ?? []), { ...setting, average: r.average, p10: r.p10, worst: r.worst, worstAt: r.worstAt }];
    return trialOnce(setting);
  };
  // `aim` is what to reach. `passes` is what the label "High quality" needs, and that never moves.
  const aim = knobs.quality === undefined ? { average: settings.target.videoAverage, p10: settings.target.videoP10 } : { average: knobs.quality, p10: knobs.quality - settings.custom.videoP10Below };
  const reaches = (r: { average: number; p10: number }, m: { average: number; p10: number }) => r.average >= m.average && r.p10 >= m.p10, passes = (r: { average: number; p10: number }) => reaches(r, { average: settings.target.videoAverage, p10: settings.target.videoP10 });

  const tried: unknown[] = []; detail.tried = tried;
  let setting: Setting = { bitrate: limitRate };
  if (!limit) {
    // Search on one number where higher always means better quality: log2 of the bitrate, or the quality step reversed.
    const make = (x: number): Setting => (chosen!.quantizer ? { quantizer: Math.round(shape.codec === 'vp9' ? 63 - x : 51 - x) } : { bitrate: 2 ** x });
    const top = chosen.quantizer ? (shape.codec === 'vp9' ? 50 : 40) : Math.log2(sourceRate * 1.5), unit = chosen.quantizer ? 1 : 0.1;
    const early = settings.target.videoAverage - aim.average, share = (shape.width * shape.height * kept.length) / (full.width * full.height * packets.length);
    let x = chosen.quantizer ? Math.min(top, (shape.codec === 'vp9' ? 30 : 26) - Math.round(early * 0.6)) : Math.min(top, Math.log2(sourceRate * settings.video.startFactor * share) - early * 0.05), low = -Infinity, high = Infinity, previous: { x: number; average: number; spare: number } | undefined;
    for (let step = 0; step < (custom ? settings.custom.videoSteps : settings.video.maxSteps); step++) {
      progress(`Testing quality, step ${step + 1}`);
      const r = await trial(make(x)); tried.push({ ...make(x), average: r.average, p10: r.p10, worst: r.worst, worstAt: r.worstAt, rate: Math.round(r.rate) });
      const spare = Math.min(r.average - aim.average, r.p10 - aim.p10);
      if (spare >= 0) high = x; else low = x;
      if (spare < 0 && previous && x > previous.x && r.average - previous.average < settings.video.limitGain) { detail.atLimit = true; break; }
      if ((spare >= 0 && spare < 1.5) || high - low <= unit) break;
      // Change in x that moves the score by one point: a guess at first, then measured from the last two steps.
      const measured = previous && Math.abs(spare - previous.spare) > 0.2 ? (x - previous.x) / (spare - previous.spare) : 0;
      const slope = measured > 0 ? Math.min(measured, chosen.quantizer ? 6 : 0.5) : chosen.quantizer ? 1.3 : 0.09;
      previous = { x, average: r.average, spare };
      let next = x - (spare - 0.8) * slope;
      if (next >= high || next <= low) next = (high + low) / 2;
      next = Math.min(top, chosen.quantizer ? Math.max(1, Math.round(next)) : next);
      if (next === x) break; x = next;
    }
    if (high === Infinity) return { badge: 'Original kept', reason: custom ? "This device's encoder can't reach the quality you chose for this clip. Try a lower one" : detail.atLimit ? "This device's encoder can't reach the quality mark for this clip. Try a size limit" : 'No smaller version passed the quality check. Try a size limit', detail };
    setting = make(high);
    if ('bitrate' in setting) setting.bitrate *= 1.05;
  }

  let output: Blob | undefined, verdict: Awaited<ReturnType<typeof judge>> | undefined, small: { size: number } | undefined;
  const target = limit ?? file.size * (custom ? 1 : settings.video.stopAboveOriginal);
  for (let attempt = 0; attempt < (limit ? 3 : 2); attempt++) {
    const began = performance.now();
    const made = await encodeAll(input, video, movie, webm, shape, chosen, setting, limit ? limit * 1.5 : target, sink, kept.length, wanted, mute, (n) => progress(`Compressing, ${n}%`));
    detail.encodeSeconds = (performance.now() - began) / 1000;
    if (!made.blob) { detail.stoppedAt = made.size; if (limit && 'bitrate' in setting) { setting = { bitrate: setting.bitrate * 0.6 }; continue; } return { badge: 'Original kept', reason: 'Already small: the new version was not going to be smaller', detail }; }
    small = { size: made.blob.size };
    if (limit && made.blob.size > limit) { setting = { bitrate: (setting as { bitrate: number }).bitrate * ((limit * 0.95 - other) / (made.blob.size - other)) }; continue; }
    progress('Checking the finished file');
    output = made.blob; detail.lost = made.lost;
    // Score the finished file itself: trials can flatter.
    const again = new M.Input({ source: new M.BlobSource(output), formats: M.ALL_FORMATS }); open.push(again); const v = (await again.getPrimaryVideoTrack())!, s2 = new M.VideoSampleSink(v), got: { section: number; i: number; p: Pixels }[] = [];
    for (const [k, s] of sections.entries()) for await (const sample of steady(s2.samples(s.from, s.to))) {
      const t = sample.microsecondTimestamp, i = near(s.picks, t); sample.setRotation(0); const f = stored(sample.toVideoFrame()); sample.close();
      if (i >= 0) got.push({ section: k, i, p: grab(f, s.areas[i], shape) }); f.close();
    }
    const expected = sections.reduce((n, s) => n + s.picks.length, 0), count = (await v.computePacketStats()).packetCount;
    if (got.length < expected || Math.abs(count - kept.length) > 1) return { badge: 'Original kept', reason: "This device's encoder left out frames", detail: { ...detail, framesNow: count, checkedFrames: got.length, expected } };
    const ratio = (await v.getSquarePixelWidth()) / (await v.getSquarePixelHeight()) / ((full.width * (await stretch(video))) / full.height); if (Math.abs(ratio - 1) > 0.02) return { badge: 'Original kept', reason: 'The new file had a different shape', detail };
    verdict = await judge(got); detail.checkedFrames = verdict.count; detail.finished = [...((detail.finished as unknown[]) ?? []), { ...setting, ...verdict, size: output.size }];
    const st = webm ? undefined : await readMovie(fromBlob(output)); const differs = movie && st && compare(movie, st);
    // What was asked for is listed in plain words; anything else that differs still shows up as a difference.
    detail.structure = differs?.filter((d) => !(mute && d.startsWith('audio')) && !(fewer && d.startsWith('frames')));
    if (limit || reaches(verdict, aim)) break;
    output = undefined;
    setting = 'quantizer' in setting ? { quantizer: Math.max(1, setting.quantizer - 3) } : { bitrate: setting.bitrate * 1.25 };
  }
  for (const s of sections) for (const o of s.originals) release(o.data.length);
  if (!output || !verdict) return { badge: 'Original kept', reason: limit ? 'Could not get under your limit' : custom ? 'The finished file did not reach the quality you chose' : 'The finished file did not pass the quality check', detail: { ...detail, smallest: small?.size } };
  if (!limit && output.size >= file.size * (1 - (custom ? 0 : settings.video.minSaving))) return { badge: 'Original kept', reason: 'Already small', detail };
  const now = Math.min(shape.width, shape.height), smaller = [720, 540, 480, settings.sizeLimit.minVideoShortSide].find((n) => n < now * 0.9);
  if (limit && verdict.average < settings.sizeLimit.floorScore && smaller) return compressVideo(job, smaller);
  if (limit && verdict.average < settings.sizeLimit.floorScore) return { badge: 'Original kept', reason: 'Under your limit this clip would look too damaged. Try a larger limit or a shorter clip', detail: { ...detail, smallest: output.size, belowFloor: verdict.average } };
  const reduced = shape.width !== full.width;
  return { output, badge: passes(verdict) ? 'High quality' : 'Visible quality loss', score: verdict.average, p10: verdict.p10, width: shape.width, height: shape.height, detail: { ...detail, reducedFrom: reduced ? `${full.width} x ${full.height}` : undefined, fewerFrames: fewer ? `${Math.round(shape.fps)} frames a second instead of ${Math.round(packets.length / length)}` : undefined, leftOut: mute && sounded ? ['the sound'] : undefined } };
}

/** How much wider than tall each stored pixel is shown. Nearly always 1. */
const stretch = async (v: M.InputVideoTrack) => { const r = await v.getPixelAspectRatio(); return r.num / r.den; };

/** Encodes every frame, copies the sound untouched, and carries tags across. Stops early once `stop` bytes are passed. */
async function encodeAll(input: M.Input, video: M.InputVideoTrack, movie: Movie | undefined, webm: boolean, shape: Shape, chosen: Chosen, setting: Setting, stop: number, sink: M.VideoSampleSink, total: number, wanted: (t: number) => boolean, mute: boolean, progress: (percent: number) => void) {
  const mov = (await input.getFormat()) instanceof M.QuickTimeInputFormat, target = new M.BufferTarget();
  const format = webm ? new M.WebMOutputFormat() : mov ? new M.MovOutputFormat({ metadataFormat: 'mdta', fastStart: 'in-memory' }) : new M.Mp4OutputFormat({ fastStart: 'in-memory' });
  const output = new M.Output({ format, target }), out = new M.EncodedVideoPacketSource(shape.codec), lost: string[] = [];
  output.addVideoTrack(out, { languageCode: await video.getLanguageCode(), ...(webm ? { rotation: await video.getRotation() } : { transformationMatrix: await video.getTransformationMatrix() }) });
  const copies: { source: M.EncodedAudioPacketSource; track: M.InputAudioTrack }[] = [];
  for (const track of mute ? [] : await input.getAudioTracks()) {
    const codec = await track.getCodec();
    if (!codec || !format.getSupportedAudioCodecs().includes(codec)) { lost.push(`audio ${codec ?? 'unknown'}`); continue; }
    const source = new M.EncodedAudioPacketSource(codec); output.addAudioTrack(source, { languageCode: await track.getLanguageCode() }); copies.push({ source, track });
  }
  for (const t of movie?.tracks ?? []) if (!['video', 'audio'].includes(t.kind)) lost.push(t.kind);
  const tags = await input.getMetadataTags(); output.setMetadataTags({ ...tags, creationTime: movie ? (movie.created ? new Date((movie.created - 2082844800) * 1000) : null) : tags.creationTime });
  const wide = await stretch(video), aspect = Math.abs(wide - 1) < 1e-4 ? {} : { displayAspectWidth: Math.round(shape.width * wide), displayAspectHeight: shape.height };
  await output.start();
  let size = 0, chain: Promise<unknown> = Promise.resolve(), n = 0, over = false;
  const enc = new Encode(chosen, setting, shape, (c, m) => { size += c.byteLength; const p = M.EncodedPacket.fromEncodedChunk(c), config = m?.decoderConfig && { ...m, decoderConfig: { ...m.decoderConfig, ...aspect } }; chain = chain.then(() => out.add(p, config ?? m)); });
  const audio = Promise.all(copies.map(async ({ source, track }) => {
    const config = await track.getDecoderConfig(); let head = true;
    for await (const p of new M.EncodedPacketSink(track).packets()) { size += p.byteLength; await source.add(p, head ? { decoderConfig: config ?? undefined } : undefined); head = false; if (over) return; }
    source.close();
  }));
  for await (const sample of steady(sink.samples())) {
    if (!wanted(sample.microsecondTimestamp)) { sample.close(); continue; }
    const f = prepare(sample, shape); sample.close(); await enc.add(f); f.close();
    if (++n % 15 === 0) { progress(Math.round((100 * n) / total)); if (size > stop || (n > total / 4 && (size / n) * total > stop * 1.15)) { over = true; break; } }
  }
  if (over) { await enc.cancel(); await output.cancel().catch(() => {}); audio.catch(() => {}); return { size: Math.round((size / n) * total), lost }; }
  await enc.end(); await chain; out.close(); await audio; await output.finalize();
  if (!webm && wide !== 1) setShownWidth(new Uint8Array(target.buffer!), Math.round(shape.width * wide));
  return { blob: new Blob([target.buffer!]), size, lost };
}

/** Everything about the container that should have survived. Lists only what differs. */
export function compare(a: Movie, b: Movie): string[] {
  const out: string[] = [], count = (m: Movie, k: string) => m.tracks.filter((t) => t.kind === k).length;
  for (const k of new Set(a.tracks.map((t) => t.kind))) if (count(a, k) !== count(b, k)) out.push(`${k} tracks: ${count(a, k)} to ${count(b, k)}`);
  const va = a.tracks.find((t) => t.kind === 'video')!, vb = b.tracks.find((t) => t.kind === 'video');
  if (vb) { if (va.samples !== vb.samples) out.push(`frames: ${va.samples} to ${vb.samples}`); if (va.rotation !== vb.rotation) out.push(`rotation: ${va.rotation} to ${vb.rotation}`); }
  a.tracks.filter((t) => t.kind === 'audio').forEach((t, i) => { const o = b.tracks.filter((x) => x.kind === 'audio')[i]; if (o && (o.language || 'und') !== (t.language || 'und')) out.push(`audio language: ${t.language} to ${o.language}`); });
  if (Math.abs(a.duration - b.duration) > 0.1) out.push(`length: ${a.duration.toFixed(2)} to ${b.duration.toFixed(2)}`);
  if (a.chapters && !b.chapters) out.push('chapters lost');
  if (a.location !== b.location) out.push('location lost');
  if (a.created !== b.created) out.push('date changed'); if (a.model !== b.model) out.push('camera lost');
  return out;
}
