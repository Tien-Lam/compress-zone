import { ascii, u16, u32, u64, view, type Source } from './bytes.ts';

export interface Track {
  id: number; kind: string; codec: string; language: string; duration: number; samples: number;
  width?: number; height?: number; rotation?: number; hdr?: string; bits?: number; /** A second view for the other eye, as headsets and new phones record. */ spatial?: boolean;
  /** Set when only part of the stored picture is meant to be seen. */
  shown?: { x: number; y: number; width: number; height: number };
}
export interface Movie { brand: string; duration: number; created: number; tracks: Track[]; location: boolean; chapters?: boolean; /** The pictures are spread over many small parts, as live streams and some recorders write them. */ fragmented?: boolean; /** Something that is not a part of the video follows it. */ stray?: boolean; model?: string; make?: string; date?: string }
export interface Box { type: string; at: number; end: number }

export function* boxes(b: Uint8Array, at: number, end: number): Generator<Box> {
  while (at + 8 <= end) {
    let size = u32(b, at), head = 8;
    if (size === 1) { size = u64(b, at + 8); head = 16; }
    if (size === 0) size = end - at;
    if (size < head || at + size > end) return;
    yield { type: ascii(b, at + 4, 4), at: at + head, end: at + size };
    at += size;
  }
}
export const child = (b: Uint8Array, p: Box | undefined, type: string) => { if (p) for (const x of boxes(b, p.at, p.end)) if (x.type === type) return x; };
export const path = (b: Uint8Array, p: Box | undefined, ...types: string[]) => types.reduce<Box | undefined>((x, t) => child(b, x, t), p);

export const KINDS: Record<string, string> = { vide: 'video', soun: 'audio', tmcd: 'timecode', meta: 'timed metadata', sbtl: 'subtitle', subt: 'subtitle', text: 'subtitle', clcp: 'captions' };

/** QuickTime files may use these older numbers in place of three letters. */
const MAC_LANGUAGES = ['eng', 'fra', 'deu', 'ita', 'nld', 'swe', 'spa', 'dan', 'por', 'nor', 'heb', 'jpn', 'ara', 'fin'];

/**
 * Reads the headers of an MP4 or MOV without a media library, so tracks a library ignores are still counted.
 * Returns undefined when the file has no movie header.
 */
export async function readMovie(src: Source): Promise<Movie | undefined> {
  let at = 0, brand = '', found: Movie | undefined;
  while (at + 8 <= src.size) {
    const h = await src.read(at, 16);
    let size = u32(h, 0); const type = ascii(h, 4, 4);
    if (size === 1) size = u64(h, 8);
    if (size === 0) size = src.size - at;
    if (size < 8) return found;
    // Some software leaves a few bytes of its own at the end, which are no part of the video.
    if (at + size > src.size) { if (found && !['mdat', 'moov', 'moof'].includes(type)) return { ...found, stray: true }; throw new Error('The file is cut short'); }
    if (type === 'moov' && size > 400e6) throw new Error('The index of this file is far too large');
    if (type === 'ftyp') brand = ascii(await src.read(at + 8, 4), 0, 4).trim();
    if (type === 'moov') { const b = await src.read(at, size); try { found = movie(b, brand); } catch { throw new Error('The index of this file is damaged'); } }
    at += size;
  }
  return found;
}

function movie(b: Uint8Array, brand: string): Movie {
  const moov = [...boxes(b, 0, b.length)][0], out: Movie = { brand, duration: 0, created: 0, tracks: [], location: false };
  const mvhd = child(b, moov, 'mvhd');
  if (mvhd) {
    const long = b[mvhd.at] === 1, scale = u32(b, mvhd.at + (long ? 20 : 12));
    out.created = long ? u64(b, mvhd.at + 4) : u32(b, mvhd.at + 4);
    out.duration = (long ? u64(b, mvhd.at + 24) : u32(b, mvhd.at + 16)) / scale;
  }
  for (const x of boxes(b, moov.at, moov.end)) if (x.type === 'trak') out.tracks.push(track(b, x));
  if (child(b, moov, 'mvex')) out.fragmented = true;
  tags(b, moov, out);
  return out;
}

function track(b: Uint8Array, trak: Box): Track {
  const tkhd = child(b, trak, 'tkhd')!, mdia = child(b, trak, 'mdia')!, mdhd = child(b, mdia, 'mdhd')!, hdlr = child(b, mdia, 'hdlr')!;
  const long = b[mdhd.at] === 1, scale = u32(b, mdhd.at + (long ? 20 : 12)), handler = ascii(b, hdlr.at + 8, 4);
  const lang = u16(b, mdhd.at + (long ? 32 : 20)), stbl = path(b, mdia, 'minf', 'stbl'), stsd = child(b, stbl, 'stsd');
  const entry = stsd && [...boxes(b, stsd.at + 8, stsd.end)][0], sizes = child(b, stbl, 'stsz') ?? child(b, stbl, 'stz2');
  const t: Track = {
    id: u32(b, tkhd.at + (b[tkhd.at] === 1 ? 20 : 12)), kind: KINDS[handler] ?? handler, codec: entry?.type.trim() ?? '?',
    language: lang >= 0x400 ? String.fromCharCode(...[10, 5, 0].map((s) => ((lang >> s) & 31) + 0x60)) : MAC_LANGUAGES[lang] ?? `mac-${lang}`,
    duration: (long ? u64(b, mdhd.at + 24) : u32(b, mdhd.at + 16)) / scale, samples: sizes ? u32(b, sizes.at + 8) : 0,
  };
  if (handler === 'vide' && entry) {
    t.width = u16(b, entry.at + 24); t.height = u16(b, entry.at + 26);
    const m = tkhd.at + (b[tkhd.at] === 1 ? 52 : 40), d = view(b);
    t.rotation = (Math.round(Math.atan2(d.getInt32(m + 4), d.getInt32(m)) * 180 / Math.PI) + 360) % 360;
    for (const x of boxes(b, entry.at + 78, entry.end)) {
      if (x.type === 'colr' && ascii(b, x.at, 3) === 'ncl') { const tr = u16(b, x.at + 6); if (tr === 16) t.hdr = 'HDR10 (PQ)'; if (tr === 18) t.hdr = 'HLG'; }
      // The part of the picture that is meant to be shown: size and offset from the middle, each as a fraction.
      if (x.type === 'clap') {
        const at = (k: number) => d.getInt32(x.at + k * 8) / d.getInt32(x.at + k * 8 + 4), w = at(0), h = at(1), cx = (t.width - w) / 2 + at(2), cy = (t.height - h) / 2 + at(3);
        if (w > 0 && h > 0 && cx >= 0 && cy >= 0 && cx + w <= t.width && cy + h <= t.height && (w < t.width || h < t.height)) t.shown = { x: Math.round(cx), y: Math.round(cy), width: Math.round(w), height: Math.round(h) };
      }
      if (x.type === 'lhvC' || x.type === 'vexu') t.spatial = true;
      if (x.type === 'hvcC') t.bits = (b[x.at + 17] & 7) + 8;
      if (x.type === 'dvcC' || x.type === 'dvvC') t.hdr = `Dolby Vision, profile ${b[x.at + 2] >> 1}`;
    }
  }
  return t;
}

/** Location, camera and date, wherever QuickTime, Apple's key list or Android put them. */
function tags(b: Uint8Array, moov: Box, out: Movie) {
  const udta = child(b, moov, 'udta');
  const user = (type: string) => { const x = child(b, udta, type); return x && new TextDecoder().decode(b.subarray(x.at + 4, x.at + 4 + u16(b, x.at))); };
  if (udta) {
    if (child(b, udta, 'chpl')) out.chapters = true;
    if (user('\u00a9xyz') || child(b, udta, 'loci')) out.location = true;
    out.model = user('\u00a9mod'); out.make = user('\u00a9mak'); out.date = user('\u00a9day');
  }
  for (const parent of [moov, udta]) {
    const meta = child(b, parent, 'meta');
    if (!meta) continue;
    // QuickTime writes this box plainly; MP4 adds four version bytes.
    const inner: Box = { ...meta, at: ascii(b, meta.at + 4, 4) === 'hdlr' ? meta.at : meta.at + 4 };
    const keys = child(b, inner, 'keys'), ilst = child(b, inner, 'ilst');
    if (!keys || !ilst) continue;
    const names = [...boxes(b, keys.at + 8, keys.end)].map((k) => ascii(b, k.at, k.end - k.at));
    for (const item of boxes(b, ilst.at, ilst.end)) {
      const name = names[u32(b, item.at - 4) - 1] ?? '', data = child(b, item, 'data');
      const value = data ? new TextDecoder().decode(b.subarray(data.at + 8, data.end)) : '';
      if (/location\.ISO6709$/.test(name) && value) out.location = true;
      if (/\.model$/.test(name)) out.model = value;
      if (/\.make$/.test(name)) out.make = value;
      if (/creationdate$/.test(name)) out.date = value;
    }
  }
}

/** Writes the width a video with stretched pixels is shown at into its track header, for software that looks nowhere else. */
export function setShownWidth(b: Uint8Array, width: number) {
  const moov = [...boxes(b, 0, b.length)].find((x) => x.type === 'moov'); if (!moov) return;
  for (const trak of boxes(b, moov.at, moov.end)) if (trak.type === 'trak' && track(b, trak).kind === 'video') view(b).setUint32(child(b, trak, 'tkhd')!.at + (b[child(b, trak, 'tkhd')!.at] === 1 ? 88 : 76), width * 65536);
}
