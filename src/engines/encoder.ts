import type { VideoSample } from 'mediabunny';
import { settings } from '../settings.ts';
import type { Pixels, Rect } from '../core/crops.ts';

/** How hard to compress: a target bitrate, or a fixed quality step where the encoder offers one. */
export type Setting = { bitrate: number } | { quantizer: number };
export interface Shape { width: number; height: number; fps: number; /** The part of each stored frame to use, when not all of it. */ part?: Rect; codec: Codec }
export interface Chosen { config: VideoEncoderConfig; quantizer: boolean }
export type Codec = 'avc' | 'hevc' | 'vp9';
type Sink = (chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata) => void;

/** Names of the codecs, best first, at the level that the number of pixels and frames calls for. */
function names({ codec, width, height, fps }: Shape): string[] {
  const pixels = width * height, rate = pixels * fps, step = pixels > 9.4e6 || rate > 530e6 ? 3 : rate > 251e6 ? 2 : pixels > 2.1e6 || rate > 62e6 ? 1 : 0;
  return codec === 'avc' ? ['6400', '4d00', '42e0'].map((p) => `avc1.${p}${['28', '33', '34', '3e'][step]}`) : codec === 'hevc' ? [`hvc1.1.6.L${[123, 153, 156, 186][step]}.B0`] : [`vp09.00.${[40, 51, 52, 62][step]}.08`];
}

/** Finds a setup this device accepts. Fixed quality is preferred: it spends bits only where the picture needs them. */
export async function choose(s: Shape, bitrateOnly: boolean): Promise<Chosen | undefined> {
  if (!('VideoEncoder' in self)) return;
  // The chip may refuse small or odd pictures that the browser's own encoder takes.
  // Safari on a fast Mac made HEVC at 14 frames a second when nothing was said, so the chip is asked for by name first.
  for (const more of [...(s.codec === 'hevc' ? [{ hardwareAcceleration: 'prefer-hardware' as const }] : []), {}, { hardwareAcceleration: 'prefer-software' as const }]) for (const codec of names(s)) for (const quantizer of bitrateOnly ? [false] : [true, false]) {
    const config: VideoEncoderConfig = { codec, width: s.width, height: s.height, framerate: s.fps, latencyMode: 'quality', bitrateMode: quantizer ? 'quantizer' : 'variable', ...more, ...(quantizer ? {} : { bitrate: 4e6 }), ...(s.codec === 'avc' ? { avc: { format: 'avc' as const } } : {}) };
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
export const near = (times: number[], t: number) => times.findIndex((p) => Math.abs(p - t) < 2000);

/** Fails when an answer takes far too long. Some encoders and decoders stop halfway without a word. */
export function within<T>(p: Promise<T>): Promise<T> {
  let timer = 0; return Promise.race([p, new Promise<never>((_, no) => { timer = self.setTimeout(() => no(new DOMException('No answer', 'TimeoutError')), settings.video.stallMs); })]).finally(() => clearTimeout(timer));
}
export async function* steady<T>(from: AsyncGenerator<T, void, unknown>) {
  let silent = false;
  try { for (;;) { const r = await within(from.next()).catch((e) => { silent = e instanceof DOMException && e.name === 'TimeoutError'; throw e; }); if (r.done) return; yield r.value; } }
  finally { const end = from.return(undefined).catch(() => {}); if (!silent) await end; }
}

export class Encode {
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
export function grab(f: VideoFrame | OffscreenCanvas, r: Rect, s: Shape): Pixels {
  if (canvas.width !== s.width || canvas.height !== s.height) { canvas.width = s.width; canvas.height = s.height; pen.imageSmoothingQuality = 'high'; }
  pen.drawImage(f, 0, 0, s.width, s.height);
  return { data: pen.getImageData(r.x, r.y, r.width, r.height).data, width: r.width, height: r.height };
}

/** Some clips store narrow pixels that are stretched when shown. All work here is on the pixels as stored, and the new file is told the same stretch. */
export function stored(f: VideoFrame): VideoFrame {
  const r = f.visibleRect; if (!r || (r.width === f.displayWidth && r.height === f.displayHeight)) return f;
  const n = new VideoFrame(f, { displayWidth: r.width, displayHeight: r.height }); f.close(); return n;
}

/** Canvases for frames that are redrawn, because they are resized, cut or made from a GIF. */
let easel = new OffscreenCanvas(1, 1), brush = easel.getContext('2d')!, plain = false;
/** Draws something as a frame of the wanted size. */
export function redraw(f: CanvasImageSource, width: number, height: number, s: Shape, timestamp: number, duration: number): VideoFrame {
  const p = s.part ?? { x: 0, y: 0, width, height }, kx = s.width / p.width, ky = s.height / p.height;
  const draw = () => {
    if (easel.width !== s.width || easel.height !== s.height) { easel.width = s.width; easel.height = s.height; brush.imageSmoothingQuality = 'high'; }
    brush.drawImage(f, -p.x * kx, -p.y * ky, width * kx, height * ky); return new VideoFrame(easel, { timestamp, duration });
  };
  try { return draw(); } catch (e) {
    // Safari on a Mac without a graphics chip gives a canvas nothing to draw on, unless it is asked for in main memory.
    if (plain) throw e; plain = true; easel = new OffscreenCanvas(1, 1); brush = easel.getContext('2d', { willReadFrequently: true })!; return draw();
  }
}
/** A frame without its rotation tag, resized if needed. The file's own rotation is written to the new file instead. */
export function prepare(sample: VideoSample, s: Shape): VideoFrame {
  sample.setRotation(0); sample.setFlip(false); const f = stored(sample.toVideoFrame());
  if (!s.part && f.displayWidth === s.width && f.displayHeight === s.height) return f;
  try { return redraw(f, f.displayWidth, f.displayHeight, s, sample.microsecondTimestamp, sample.microsecondDuration); } finally { f.close(); }
}
/** On Android the part of the system that handles video can crash and restart, and until then it says no to everything. So a no is asked for twice. */
export async function patient<T>(ask: () => Promise<T>): Promise<T> { const answer = await ask(); if (answer) return answer; await new Promise((r) => setTimeout(r, settings.video.askAgainMs)); return ask(); }
/** Emulators and phones are given less memory. */
export const phone = /Android|Mobile/.test(navigator.userAgent), firefox = /Firefox\//.test(navigator.userAgent);
