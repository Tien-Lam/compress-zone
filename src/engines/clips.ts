import * as M from 'mediabunny';
import { fromBlob } from '../core/bytes.ts';
import type { Rect } from '../core/crops.ts';
import { moments, type Gif } from '../core/gif.ts';
import { readMovie, setShownWidth, type Movie } from '../core/isobmff.ts';
import { describe, frame, readLayout, revealing, scrub, scrubber, type Changes, type Chunk, type Layout, type Part, type Picture } from '../core/remux.ts';
import { readWebm } from '../core/webm.ts';
import { phone, prepare, redraw, steady, type Codec, type Shape } from './encoder.ts';
import { openStore, type Store } from './storage.ts';

/** What a new file is made of, whatever it was before. Frames are numbered in the order they are shown. */
export interface Clip {
  width: number; height: number; part?: Rect; codec: Codec; source: string; length: number; first: number;
  /** Which of the file's video tracks this is, counted from 0. A file can hold more than one. */
  track: number;
  /** Every frame, in the order shown: its time in seconds and its size in the file. */
  frames: { t: number; size: number }[];
  /** Bytes that a new file holds besides the pictures. */
  other: number;
  /** Decoded frames at the wanted size. */
  play(s: Shape, from?: number, to?: number): AsyncGenerator<VideoFrame, void, unknown>;
  /** Starts a new file. `kept` lists the frames it will hold, and `expected` is about how large its pictures will be. */
  write(s: Shape, kept: number[], expected: number): Promise<Writer>;
  /** Compares a finished file with the original, and lists what is missing or wrong in plain words. */
  missing(b: Blob, kept: number): Promise<string[]>;
  /** What is left out on purpose, in plain words. */
  leftOut: string[];
}
export interface Writer { add(chunk: EncodedVideoChunk, data: Uint8Array<ArrayBuffer>, meta: EncodedVideoChunkMetadata | undefined, frame: number): Promise<void>; finish(): Promise<Blob>; cancel(): Promise<void> }
export interface Wishes { mute: boolean; clean: boolean }

/** A file this version cannot shrink, or would damage. The reason is shown to the person, who gets the original back. */
export class LeaveAlone extends Error { override name = 'LeaveAlone'; }

const LEFT: Record<string, string> = { subtitle: 'the subtitles, because they can hold a location', captions: 'the captions, because they can hold a location', timecode: 'the timecode', 'timed metadata': 'measurements recorded with the video' };
export const leaving = (kinds: string[]) => [...new Set(kinds.map((k) => LEFT[k] ?? 'other data recorded with the video'))];
const STRAY = 'data that the camera stored after the video';
const extras = (w?: { extras: string[] }) => (w?.extras ?? []).map((x) => `the ${x}`);
const span = (n: number) => 0.5 * n;

/** Any video file. `open` collects what has to be closed afterwards. */
export async function openVideo(file: File, wishes: Wishes, open: M.Input[]): Promise<Clip> {
  const input = new M.Input({ source: new M.BlobSource(file), formats: M.ALL_FORMATS }), video = (open.push(input), await input.getPrimaryVideoTrack().catch(() => { throw new Error('This video is damaged or incomplete, so it cannot be read'); }));
  if (!video) throw new LeaveAlone('This file has no video');
  const webm = (await input.getFormat()) instanceof M.WebMInputFormat, movie = webm ? undefined : await readMovie(fromBlob(file)), all = movie?.tracks.filter((t) => t.kind === 'video') ?? [], own = all.length === (await input.getVideoTracks()).length ? all[video.number - 1] : undefined;
  if (movie && !own) throw new LeaveAlone('This kind of video is not supported yet');
  if (own?.hdr || await video.hasHighDynamicRange()) throw new LeaveAlone('HDR video is not supported yet');
  if (own?.spatial) throw new LeaveAlone('Spatial (3D) video is not supported yet');
  if (await video.canBeTransparent()) throw new LeaveAlone('Transparent video is not supported yet');
  let layout: Layout | undefined;
  if (movie) try { layout = await readLayout(fromBlob(file)); } catch (e) { throw new LeaveAlone(`This version cannot copy the rest of this file: ${(e as Error).message}`); }
  const frames: Clip['frames'] = []; for await (const p of new M.EncodedPacketSink(video).packets(undefined, undefined, { metadataOnly: true })) frames.push({ t: p.timestamp, size: p.byteLength });
  frames.sort((a, b) => a.t - b.t); if (!frames.length) throw new LeaveAlone('This file has no video');
  const first = frames[0].t, codec = await video.getCodec(), sink = new M.VideoSampleSink(video), shown = own?.shown;
  const base = {
    track: video.number - 1,
    // Encoders want even sizes, so an odd edge loses one row or column.
    width: await video.getCodedWidth(), height: await video.getCodedHeight(), part: shown && { ...shown, width: shown.width & ~1, height: shown.height & ~1 },
    codec: webm ? 'vp9' as const : codec === 'hevc' ? 'hevc' as const : 'avc' as const, source: codec ?? 'unknown', frames, first, length: (await video.computeDuration()) - first,
    async *play(s: Shape, from?: number, to?: number) { for await (const sample of steady(from === undefined ? sink.samples() : sink.samples(from, to))) { const f = prepare(sample, s); sample.close(); yield f; } },
  };
  return layout && layout.parts.some((p) => p.id === own!.id && p.samples === frames.length) ? copied(file, base, layout, own!.id, movie!, await video.getPixelAspectRatio(), wishes) : rebuilt(file, base, input, video, movie, wishes);
}

type Base = Omit<Clip, 'write' | 'other' | 'missing' | 'leftOut'>;
/** An MP4 or MOV of the usual kind: only the picture track is made anew, and all else is copied byte for byte. */
function copied(file: File, base: Base, layout: Layout, id: number, movie: Movie, wide: { num: number; den: number }, { mute, clean }: Wishes): Clip {
  const gone = clean ? revealing(layout) : [], drop = new Set([...gone, ...(mute ? layout.parts.filter((p) => p.kind === 'audio') : [])].map((p) => p.id)), others = layout.parts.filter((p) => p.id !== id && !drop.has(p.id)), changes: Changes = { drop, clean };
  const looks = new Map(clean ? others.map((p) => [p.id, scrubber(layout, p)]) : []), read = reader(file); changes.date = clean ? sinceMac(movie) : undefined;
  const whole = { width: base.part?.width ?? base.width, height: base.part?.height ?? base.height };
  return { ...base, other: others.reduce((n, p) => n + p.bytes, 0) + layout.moov.length + base.frames.length * 8, leftOut: [...(movie.tracks.some((t) => t.kind === 'audio') && mute ? ['the sound'] : []), ...leaving(gone.map((p) => p.kind)), ...undated(movie, clean), ...(clean && layout.stray ? [STRAY] : [])],
    async write(s, kept, expected) {
      const store = await openStore(expected + others.reduce((n, p) => n + p.bytes, 0), phone), places = new Map<number, number[]>([[id, []], ...others.map((p): [number, number[]] => [p.id, []])]), me = layout.parts.find((p) => p.id === id)!;
      const queue = others.flatMap((p) => p.chunks.map((c) => ({ c, p }))).sort((a, b) => a.c.time - b.c.time); let next = 0;
      const pic: Picture = { id, entry: new Uint8Array(0), sizes: [], keys: [], frames: [], counts: [], width: s.width, height: s.height, wasWidth: whole.width, wasHeight: whole.height };
      let waiting: Uint8Array[] = [], config: VideoDecoderConfig | undefined;
      const flush = () => { if (!waiting.length) return; places.get(id)!.push(store.size); pic.counts.push(waiting.length); for (const w of waiting) store.write(w); waiting = []; };
      const until = async (time: number) => { for (; next < queue.length && queue[next].c.time <= time; next++) { const { c, p } = queue[next]; places.get(p.id)!.push(store.size); await copyChunk(read, store, p, c, looks.get(p.id)); } };
      return {
        async add(chunk, data, meta, n) {
          config ??= meta?.decoderConfig; if (chunk.type === 'key') pic.keys.push(pic.sizes.length);
          pic.sizes.push(data.length); pic.frames.push(kept[n]); waiting.push(data);
          const time = (me.shown[kept[n]] - me.shown[0]) / me.scale; if (time >= span(pic.counts.length + 1)) { flush(); await until(time); }
        },
        async finish() {
          flush(); await until(Infinity); const d = config?.description; if (!d) throw new Error('The encoder did not describe its pictures');
          pic.entry = describe(layout, id, s.codec === 'hevc' ? 'hevc' : 'avc', d instanceof ArrayBuffer || d instanceof SharedArrayBuffer ? new Uint8Array(d as ArrayBuffer) : new Uint8Array(d.buffer as ArrayBuffer, d.byteOffset, d.byteLength), s.width, s.height, s.width !== base.width || s.height !== base.height, config!.colorSpace, wide);
          const f = frame(layout, places, store.size, pic, changes); return new Blob([f.head, await store.done(), f.tail]);
        },
        cancel: () => store.drop(),
      };
    },
    async missing(b, kept) { const now = await readMovie(fromBlob(b)); return now ? differences(movie, now, kept, drop, clean) : ['the index']; } };
}
/** Reads stretches of the original. Small ones that lie close together come from one read. */
type Read = (at: number, length: number) => Promise<Uint8Array<ArrayBuffer>>;
function reader(file: Blob): Read {
  let from = 0, have = new Uint8Array(0);
  return async (at, length) => {
    if (at < from || at + length > from + have.length) { from = at; have = new Uint8Array(await file.slice(at, at + Math.max(length, 1e6)).arrayBuffer()); if (have.length < length) throw new Error('The file changed while it was being read'); }
    return have.slice(at - from, at - from + length);
  };
}
/** Copies one chunk, a few megabytes at a time. To change it, whole samples are taken, because no piece of a picture may be cut in two. */
async function copyChunk(read: Read, store: Store, p: Part, c: Chunk, change?: (b: Uint8Array) => void) {
  if (!change) { for (let done = 0; done < c.length;) { const b = await read(c.at + done, Math.min(c.length - done, 8e6)); store.write(b); done += b.length; } return; }
  for (let i = 0, at = c.at; i < c.count;) { let size = 0; do size += p.sizeOf(c.first + i++); while (i < c.count && size < 4e6); const b = await read(at, size); change(b); store.write(b); at += size; }
}
/** The date from a tag, for files whose own header has none. Seconds since 1904, as the header counts. */
export function sinceMac(m: Movie): number | undefined { const t = m.created || !m.date ? NaN : Date.parse(m.date.trim().replace(/([+-]\d\d)(\d\d)$/, '$1:$2')), s = Math.round(t / 1000) + 2082844800; return s > 0 && s < 2 ** 32 ? s : undefined; }
const undated = (m: Movie | undefined, clean: boolean) => (clean && m?.date && !m.created && !sinceMac(m) ? ['the date, because it is written in an unknown way'] : []);

/** What should have survived and did not. Things left out on purpose are not listed. */
export function differences(a: Movie, b: Movie, kept: number, drop = new Set<number>(), clean = false): string[] {
  const out: string[] = [], was = a.tracks.filter((t) => !drop.has(t.id)), word = (k: string) => ({ audio: 'the sound', subtitle: 'the subtitles', captions: 'the captions', timecode: 'the timecode', video: 'the picture' })[k] ?? 'data recorded with the video';
  for (const k of new Set(was.map((t) => t.kind))) if (was.filter((t) => t.kind === k).length !== b.tracks.filter((t) => t.kind === k).length) out.push(word(k));
  if (out.length) return [...new Set(out)];
  const same = (k: string) => { const x = was.filter((t) => t.kind === k), y = b.tracks.filter((t) => t.kind === k); return x.map((t, i) => [t, y[i]] as const); };
  for (const k of new Set(was.map((t) => t.kind))) for (const [x, y] of same(k)) {
    if (k !== 'video' && ((x.samples && x.samples !== y.samples) || x.codec !== y.codec)) out.push(word(k));
    if ((x.language || 'und') !== (y.language || 'und')) out.push('the language of a track');
    if (x.duration && Math.abs(x.duration - y.duration) > 0.1) out.push('part of its length');
    if (k === 'video' && x.rotation !== y.rotation) out.push('its rotation');
  }
  if (!b.tracks.some((t) => t.kind === 'video' && t.samples === kept)) out.push('some frames');
  if (a.created !== b.created && !(clean && !a.created && b.created === sinceMac(a))) out.push('its date');
  if (clean) { if (b.location || b.model || b.make) throw new Error('The location is still in the new file'); } else { if (a.location !== b.location) out.push('its location'); if (a.model !== b.model || a.make !== b.make) out.push('the camera name'); if (a.date !== b.date) out.push('its date'); }
  if (a.chapters && !b.chapters) out.push('its chapters');
  return [...new Set(out)];
}

/** How much wider than tall each stored pixel is shown. Nearly always 1. */
const stretch = async (v: M.InputVideoTrack) => { const r = await v.getPixelAspectRatio(); return r.num / r.den; };
/** A writer of whole new files goes back to fill in sizes, so it is given the place of every piece. */
const streamed = (store: Store) => new M.StreamTarget(new WritableStream({ write(c: M.StreamTargetChunk) { store.write(c.data, c.position); } }), { chunked: true, chunkSize: 4e6 });

/** Notes that a new file cannot take along when it is written from scratch. What a program wrote about itself does not count. */
const notes = async (i: M.Input) => { const t = await i.getMetadataTags(); return Object.keys(t.raw ?? {}).filter((k) => !/^(encoder|duration|creation_?time|handler_name|vendor_id|major_brand|minor_version|compatible_brands|\u00a9too)$/i.test(k)); };
/** WebM, and MP4 files in many small parts: written from scratch, with everything the original is known to hold. Known parts that would be lost are a reason to leave it alone, and smaller notes that are lost are listed. */
async function rebuilt(file: File, base: Base, input: M.Input, video: M.InputVideoTrack, movie: Movie | undefined, { mute, clean }: Wishes): Promise<Clip> {
  const mov = (await input.getFormat()) instanceof M.QuickTimeInputFormat, webm = !movie, old = webm ? await readWebm(fromBlob(file)) : undefined, audio = await input.getAudioTracks(), wide = await stretch(video), kinds = (movie?.tracks ?? old!.tracks).map((t) => t.kind);
  const make = (inMemory: boolean) => webm ? new M.WebMOutputFormat() : mov ? new M.MovOutputFormat({ metadataFormat: 'mdta', fastStart: inMemory && 'in-memory' }) : new M.Mp4OutputFormat({ fastStart: inMemory && 'in-memory' });
  const lost = [...new Set(kinds.filter((k) => !['video', 'audio'].includes(k)))]; if (lost.length && !clean) throw new LeaveAlone(`This version would lose ${lost.some((k) => /subtitle|captions/.test(k)) ? 'the subtitles' : 'data recorded with the video'}`);
  if (old?.extras.length && !clean) throw new LeaveAlone(`This version would lose the ${old.extras.join(' and ')}`);
  if (movie?.stray && !clean) throw new LeaveAlone('This version would lose data that the camera stored after the video');
  if (kinds.filter((k) => k === 'video').length > 1) throw new LeaveAlone('This version would lose the second picture');
  if (!mute) for (const t of audio) { const c = await t.getCodec(); if (!c || !make(false).getSupportedAudioCodecs().includes(c)) throw new LeaveAlone('This version would lose the sound of this video'); }
  if (!mute && audio.length !== kinds.filter((k) => k === 'audio').length) throw new LeaveAlone('This version would lose the sound of this video');
  const picture = base.frames.reduce((n, f) => n + f.size, 0), leftOut = [...(mute && audio.length ? ['the sound'] : []), ...(clean ? [...leaving(lost), ...extras(old), ...(movie?.stray ? [STRAY] : [])] : [])], had = clean ? [] : await notes(input);
  return { ...base, other: mute ? 0 : Math.max(0, file.size - picture), leftOut,
    async write(s, kept, expected) {
      const store = await openStore(expected + file.size - picture, phone), output = new M.Output({ format: make(expected < 50e6), target: streamed(store) }), out = new M.EncodedVideoPacketSource(s.codec);
      output.addVideoTrack(out, { languageCode: await video.getLanguageCode(), disposition: await video.getDisposition(), ...(clean ? {} : { name: (await video.getName()) ?? undefined }), ...(webm ? { rotation: await video.getRotation() } : { transformationMatrix: await video.getTransformationMatrix() }) });
      const copies: { source: M.EncodedAudioPacketSource; track: M.InputAudioTrack }[] = [];
      for (const track of mute ? [] : audio) { const source = new M.EncodedAudioPacketSource((await track.getCodec())!); output.addAudioTrack(source, { languageCode: await track.getLanguageCode(), disposition: await track.getDisposition(), ...(clean ? {} : { name: (await track.getName()) ?? undefined }) }); copies.push({ source, track }); }
      const created = movie?.created ? new Date((movie.created - 2082844800) * 1000) : undefined, tags = clean ? {} : await input.getMetadataTags(), date = webm ? (await input.getMetadataTags()).creationTime : created; output.setMetadataTags({ ...tags, title: clean ? undefined : tags.title ?? old?.title, creationTime: date ?? null });
      await output.start(); let over = false, wrong: unknown;
      const sound = Promise.all(copies.map(async ({ source, track }) => {
        const config = await track.getDecoderConfig(); let head = true;
        for await (const p of new M.EncodedPacketSink(track).packets()) { if (over) return; await source.add(p, head ? { decoderConfig: config ?? undefined } : undefined); head = false; }
        source.close();
      })).catch((e) => { wrong ??= e; });
      const aspect = Math.abs(wide - 1) < 1e-4 ? {} : { displayAspectWidth: Math.round(s.width * wide), displayAspectHeight: s.height };
      return {
        async add(chunk, data, meta, n) {
          if (wrong) throw wrong; const f = base.frames, k = kept[n], end = n + 1 < kept.length ? f[kept[n + 1]].t : base.first + base.length;
          await out.add(new M.EncodedPacket(data, chunk.type, f[k].t, Math.max(0, end - f[k].t)), meta?.decoderConfig ? { ...meta, decoderConfig: { ...meta.decoderConfig, ...aspect } } : meta);
        },
        async finish() {
          out.close(); await sound; if (wrong) throw wrong; await output.finalize(); const b = await store.done(); if (webm || Math.abs(wide - 1) < 1e-4) return b;
          const all = new Uint8Array(await b.arrayBuffer()); setShownWidth(all, Math.round(s.width * wide)); return new Blob([all]);
        },
        async cancel() { over = true; await output.cancel().catch(() => {}); await sound; await store.drop(); },
      };
    },
    async missing(b, kept) {
      const again = new M.Input({ source: new M.BlobSource(b), formats: M.ALL_FORMATS });
      try {
        const count = async (list: M.InputAudioTrack[]) => (await Promise.all(list.map(async (t) => (await t.computePacketStats()).packetCount))).join(); if (!mute && (await count(audio)) !== (await count(await again.getAudioTracks()))) return ['part of the sound'];
        if (!clean) { const has = await notes(again); const some = 'some notes stored with the video'; if (had.some((k) => !has.includes(k)) && !leftOut.includes(some)) leftOut.push(some); if (old?.title && (await again.getMetadataTags()).title !== old.title) return ['its title']; }
      } finally { again.dispose(); }
      const drop = new Set((movie?.tracks ?? []).filter((t) => (mute && t.kind === 'audio') || !['video', 'audio'].includes(t.kind)).map((t) => t.id));
      if (movie) { const now = await readMovie(fromBlob(b)); return now ? differences({ ...movie, tracks: movie.tracks.map((t) => ({ ...t, samples: 0, duration: 0 })) }, now, kept, drop, clean) : ['the index']; }
      const now = await readWebm(fromBlob(b)), sounds = (w: typeof now) => w.tracks.filter((t) => t.kind === 'audio').map((t) => `${t.codec} ${t.language || 'eng'}`).join(); return [...(!mute && sounds(now) !== sounds(old!) ? ['the sound'] : [])];
    } };
}

/** A GIF, to be saved as an MP4. Transparent parts become white. */
export function openGif(gif: Gif): Clip {
  let t = 0; const width = gif.width & ~1, height = gif.height & ~1;
  // Browsers show very short delays as a tenth of a second.
  const delays = gif.frames.map((f) => (f.delay < 2 ? 10 : f.delay) / 100), frames = gif.frames.map((f, i) => { const at = t; t += delays[i]; return { t: at, size: f.raw?.data.length ?? 1000 }; });
  return { track: 0, width: gif.width, height: gif.height, part: width === gif.width && height === gif.height ? undefined : { x: 0, y: 0, width, height }, codec: 'avc', source: 'gif', length: t, first: 0, frames, other: 1000 + frames.length * 12, leftOut: [],
    async *play(s, from = -1, to = Infinity) {
      const under = new OffscreenCanvas(gif.width, gif.height), over = new OffscreenCanvas(gif.width, gif.height), a = under.getContext('2d', { willReadFrequently: true })!, b = over.getContext('2d', { willReadFrequently: true })!; let i = -1;
      for (const c of moments(gif)) { i++; if (frames[i].t < from) continue; if (frames[i].t >= to) return; b.putImageData(new ImageData(new Uint8ClampedArray(c), gif.width, gif.height), 0, 0); a.fillStyle = '#fff'; a.fillRect(0, 0, gif.width, gif.height); a.drawImage(over, 0, 0); yield redraw(under, gif.width, gif.height, s, Math.round(frames[i].t * 1e6), Math.round(delays[i] * 1e6)); }
    },
    async write(s, kept, expected) {
      const store = await openStore(expected, phone), output = new M.Output({ format: new M.Mp4OutputFormat({ fastStart: 'in-memory' }), target: streamed(store) }), out = new M.EncodedVideoPacketSource('avc'); output.addVideoTrack(out); await output.start();
      return { add: async (chunk, data, meta, n) => { const k = kept[n], end = n + 1 < kept.length ? frames[kept[n + 1]].t : t; await out.add(new M.EncodedPacket(data, chunk.type, frames[k].t, end - frames[k].t), meta); }, async finish() { out.close(); await output.finalize(); return store.done(); }, async cancel() { await output.cancel().catch(() => {}); await store.drop(); } };
    },
    async missing(b, kept) { const m = await readMovie(fromBlob(b)); return m?.tracks[0]?.samples === kept && Math.abs(m.duration - t) < 0.1 ? [] : ['some frames']; } };
}

/** The same video without its location, camera and names. Pictures and sound are copied, not made again. */
export async function cleanCopy(file: File, progress: (text: string) => void): Promise<{ file: Blob; leftOut: string[] }> {
  const said = (n: number, all: number) => progress(`Taking out location and camera data, ${Math.round((100 * n) / all)}%`), src = fromBlob(file), movie = await readMovie(src).catch(() => undefined), layout = movie && await readLayout(src);
  if (layout) {
    const gone = revealing(layout), drop = new Set(gone.map((p) => p.id)), store = await openStore(file.size, phone), places = new Map<number, number[]>(layout.parts.filter((p) => !drop.has(p.id)).map((p) => [p.id, []]));
    try {
      const all = layout.parts.filter((p) => !drop.has(p.id)).flatMap((p) => { const change = scrubber(layout, p); return p.chunks.map((c) => ({ c, p, change })); }).sort((a, b) => a.c.at - b.c.at); let n = 0; const read = reader(file);
      for (const { c, p, change } of all) {
        places.get(p.id)!.push(store.size); if (n++ % 50 === 0) said(n, all.length);
        await copyChunk(read, store, p, c, change);
      }
      const f = frame(layout, places, store.size, undefined, { drop, clean: true, date: sinceMac(movie!) }), b = new Blob([f.head, await store.done(), f.tail]), now = await readMovie(fromBlob(b)), wrong = now ? differences(movie!, now, movie!.tracks.find((t) => t.kind === 'video')?.samples ?? 0, drop, true) : ['the index'];
      if (wrong.length) throw new Error(`The copy lost ${wrong.join(' and ')}`); return { file: b, leftOut: [...leaving(gone.map((p) => p.kind)), ...undated(movie, true), ...(layout.stray ? [STRAY] : [])] };
    } catch (e) { await store.drop(); throw e; }
  }
  const input = new M.Input({ source: new M.BlobSource(file), formats: M.ALL_FORMATS });
  try {
    const video = await input.getPrimaryVideoTrack(), webm = !movie; if (!video) throw new Error('This file has no video'); if (await video.canBeTransparent()) throw new Error('Transparent video is not supported yet');
    const mov = (await input.getFormat()) instanceof M.QuickTimeInputFormat, tracks = await input.getTracks(), old = movie ? undefined : await readWebm(src), kinds = (movie?.tracks ?? old!.tracks).map((t) => t.kind).filter((k) => !['video', 'audio'].includes(k)); if (tracks.filter((t) => t.isVideoTrack()).length > 1) throw new Error('It has more than one picture');
    const store = await openStore(file.size, phone), output = new M.Output({ format: webm ? new M.WebMOutputFormat() : mov ? new M.MovOutputFormat({ fastStart: false }) : new M.Mp4OutputFormat({ fastStart: false }), target: streamed(store) }), jobs: (() => Promise<void>)[] = [];
    try {
      for (const t of tracks) {
        if (t.isVideoTrack()) { const c = (await t.getCodec())!, s = new M.EncodedVideoPacketSource(c), config = (await t.getDecoderConfig()) ?? undefined, length = await t.computeDuration(); output.addVideoTrack(s, { languageCode: await t.getLanguageCode(), disposition: await t.getDisposition(), ...(webm ? { rotation: await t.getRotation() } : { transformationMatrix: await t.getTransformationMatrix() }) });
          const d = config?.description, setup = d && new Uint8Array(d instanceof ArrayBuffer ? d : (d as Uint8Array).buffer.slice((d as Uint8Array).byteOffset, (d as Uint8Array).byteOffset + d.byteLength) as ArrayBuffer), bytes = setup && (c === 'avc' ? (setup[4] & 3) + 1 : c === 'hevc' ? (setup[21] & 3) + 1 : 0);
          jobs.push(async () => { let n = 0; for await (const p of new M.EncodedPacketSink(t).packets()) { let q = p; if (bytes) { const copy = p.data.slice(); scrub(copy, c === 'hevc', bytes); q = p.clone({ data: copy }); } await s.add(q, n ? undefined : { decoderConfig: config }); if (n++ % 60 === 0) said(p.timestamp, length); } s.close(); }); }
        else if (t.isAudioTrack()) { const c = await t.getCodec(); if (!c || !output.format.getSupportedAudioCodecs().includes(c)) throw new Error('This version would lose the sound of this video'); const s = new M.EncodedAudioPacketSource(c), config = (await t.getDecoderConfig()) ?? undefined; output.addAudioTrack(s, { languageCode: await t.getLanguageCode(), disposition: await t.getDisposition() }); jobs.push(async () => { let n = 0; for await (const p of new M.EncodedPacketSink(t).packets()) await s.add(p, n++ ? undefined : { decoderConfig: config }); s.close(); }); }
      }
      output.setMetadataTags({ creationTime: (webm ? (await input.getMetadataTags()).creationTime : movie.created ? new Date((movie.created - 2082844800) * 1000) : undefined) ?? null });
      await output.start(); await Promise.all(jobs.map((j) => j())); await output.finalize(); return { file: await store.done(), leftOut: [...leaving(kinds), ...extras(old), ...(movie?.stray ? [STRAY] : [])] };
    } catch (e) { await output.cancel().catch(() => {}); await store.drop(); throw e; }
  } finally { input.dispose(); }
}
