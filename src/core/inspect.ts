import { ascii, fromBlob, indexOf, u16, u32 } from './bytes.ts';
import { readExif } from './exif.ts';
import { parseGif } from './gif.ts';
import { readMovie, type Track } from './isobmff.ts';
import { parseJpeg } from './jpeg.ts';
import { parsePng } from './png.ts';
import { mentionsPlace } from './private.ts';
import { readWebm } from './webm.ts';

export type Kind = 'jpeg' | 'png' | 'gif' | 'webp' | 'heic' | 'pdf' | 'mp4' | 'mov' | 'webm' | 'mkv' | 'unknown';
export interface Facts {
  name: string; size: number; claimed: string; kind: Kind;
  width?: number; height?: number; codec?: string; hdr?: string; location?: boolean; camera?: string; date?: string;
  /** Shown on its side compared with how it is stored, so width and height change places for the person. */
  turned?: boolean; duration?: number; tracks?: Track[]; frames?: number; animated?: boolean; motionPhoto?: boolean; notes: string[]; error?: string;
  /** The page could not start its own code to look at the file. */
  notLoaded?: boolean;
}

/** Decides from the first bytes, never from the name. */
export function detect(h: Uint8Array): Kind {
  if (h[0] === 0xff && h[1] === 0xd8) return 'jpeg';
  if (u32(h, 0) === 0x89504e47) return 'png';
  if (ascii(h, 0, 4) === 'GIF8') return 'gif';
  if (ascii(h, 0, 4) === 'RIFF' && ascii(h, 8, 4) === 'WEBP') return 'webp';
  if (indexOf(h, '%PDF-', 0, Math.min(h.length, 1024)) >= 0) return 'pdf';
  if (u32(h, 0) === 0x1a45dfa3) return indexOf(h, 'webm', 0, 64) >= 0 ? 'webm' : 'mkv';
  const box = ascii(h, 4, 4), brand = ascii(h, 8, 4);
  if (box === 'ftyp') return /^(hei|hev|mif1|msf1|avif)/.test(brand) ? 'heic' : brand === 'qt  ' ? 'mov' : 'mp4';
  if (['moov', 'mdat', 'wide', 'free', 'skip'].includes(box)) return 'mov';
  return 'unknown';
}

const camera = (make?: string, model?: string) => (model && make && !model.toLowerCase().startsWith(make.toLowerCase()) ? `${make} ${model}` : model || make) || undefined;

/** What the test page shows about a file before any engine touches it. */
export async function inspect(file: File): Promise<Facts> {
  const src = fromBlob(file), f: Facts = { name: file.name, size: file.size, claimed: file.type, kind: 'unknown', notes: [] };
  try {
    const kind = f.kind = detect(await src.read(0, 1024).catch(() => { throw new Error('It may be a folder, or it was moved'); }));
    if (kind === 'mp4' || kind === 'mov') {
      const m = await readMovie(src);
      if (!m) throw new Error('No movie header found: the file is damaged or incomplete');
      const v = m.tracks.find((t) => t.kind === 'video');
      Object.assign(f, { width: v?.width, height: v?.height, turned: v?.rotation === 90 || v?.rotation === 270, codec: v?.codec, hdr: v?.hdr, duration: m.duration, frames: v?.samples, tracks: m.tracks, location: m.location, camera: camera(m.make, m.model),
        date: m.date ?? (m.created ? new Date((m.created - 2082844800) * 1000).toISOString() : undefined) });
    } else if (kind === 'webm' || kind === 'mkv') {
      const m = await readWebm(src), v = m.tracks.find((t) => t.kind === 'video');
      Object.assign(f, { width: v?.width, height: v?.height, codec: v?.codec, hdr: v?.hdr, duration: m.duration, tracks: m.tracks });
    } else if (kind !== 'unknown') {
      const b = await src.read(0, src.size);
      if (kind === 'jpeg') {
        const j = parseJpeg(b);
        Object.assign(f, { width: j.width, height: j.height, turned: [5, 6, 7, 8].includes(j.exif?.orientation ?? 1), codec: `JPEG, ${['', 'grey', '', 'colour', 'CMYK'][j.components]}, quality about ${j.quality}${j.progressive ? ', progressive' : ''}`,
          hdr: j.hdr, location: j.location, camera: camera(j.exif?.make, j.exif?.model), date: j.exif?.date });
        if (j.pictures > 1) f.notes.push(`${j.pictures} pictures in one file`);
        f.motionPhoto = j.motionPhoto; if (j.motionPhoto) f.notes.push('Motion photo');
        if (j.trailing && !j.trailingIsPadding) f.notes.push(`${j.trailing.toLocaleString('en')} bytes after the main picture`);
      }
      if (kind === 'png') {
        const p = parsePng(b), exif = p.chunks.find((c) => c.type === 'eXIf');
        Object.assign(f, { width: p.width, height: p.height, codec: `PNG, ${p.bits}-bit ${['grey', '', 'colour', 'palette', 'grey with transparency', '', 'colour with transparency'][p.colour]}`, location: (exif ? readExif(exif.data).location : false) || p.chunks.some((c) => /^[it]TXt$/.test(c.type) && mentionsPlace(c.data)) });
        f.animated = p.animated; if (p.animated) f.notes.push('Animated PNG');
        if (p.interlaced) f.notes.push('Interlaced');
      }
      if (kind === 'gif') { const g = parseGif(b); Object.assign(f, { width: g.width, height: g.height, codec: 'GIF', frames: g.frames.length, duration: g.frames.reduce((s, x) => s + x.delay, 0) / 100, location: g.extras.some(mentionsPlace) }); }
      if (kind === 'webp') webp(b, f);
      if (kind === 'heic') heic(b, f);
      if (kind === 'pdf') pdf(b, f);
    }
  } catch (e) { f.error = (e as Error).message; }
  return f;
}

function webp(b: Uint8Array, f: Facts) {
  for (let at = 12; at + 8 <= b.length;) {
    const type = ascii(b, at, 4), n = b[at + 4] | (b[at + 5] << 8) | (b[at + 6] << 16) | (b[at + 7] << 24), p = at + 8;
    if (type === 'VP8X') { f.width = 1 + (b[p + 4] | (b[p + 5] << 8) | (b[p + 6] << 16)); f.height = 1 + (b[p + 7] | (b[p + 8] << 8) | (b[p + 9] << 16)); if (b[p] & 2) { f.animated = true; f.notes.push('Animated WebP, not supported yet'); } }
    if (type === 'VP8 ') { f.codec = 'WebP, lossy'; f.width ??= (b[p + 6] | (b[p + 7] << 8)) & 0x3fff; f.height ??= (b[p + 8] | (b[p + 9] << 8)) & 0x3fff; }
    if (type === 'VP8L') { f.codec = 'WebP, lossless'; const v = b[p + 1] | (b[p + 2] << 8) | (b[p + 3] << 16) | (b[p + 4] << 24); f.width ??= (v & 0x3fff) + 1; f.height ??= ((v >> 14) & 0x3fff) + 1; }
    if (type === 'XMP ') f.location ||= mentionsPlace(b.subarray(p, p + n));
    if (type === 'EXIF') f.location ||= readExif(ascii(b, p, 4) === 'Exif' ? b.subarray(p + 6, p + n) : b.subarray(p, p + n)).location;
    at = p + n + (n & 1);
  }
  f.location ??= false; f.codec ??= 'WebP';
}

function heic(b: Uint8Array, f: Facts) {
  // The largest declared picture is the main one; tiles and thumbnails are smaller.
  for (let i = indexOf(b, 'ispe'); i >= 0; i = indexOf(b, 'ispe', i + 4)) { const w = u32(b, i + 8), h = u32(b, i + 12); if (w * h > (f.width ?? 0) * (f.height ?? 0)) { f.width = w; f.height = h; } }
  for (let i = indexOf(b, 'colrnclx'); i >= 0; i = indexOf(b, 'colrnclx', i + 4)) { const t = u16(b, i + 10); if (t === 16) f.hdr = 'HDR10 (PQ)'; if (t === 18) f.hdr = 'HLG'; }
  if (indexOf(b, 'hdrgainmap') >= 0) f.hdr = 'gain map';
  const x = indexOf(b, 'Exif\0\0');
  if (x >= 0) { const e = readExif(b.subarray(x + 6)); f.location = e.location; f.camera = camera(e.make, e.model); f.date = e.date; }
  f.codec = ascii(b, 8, 4).startsWith('avif') ? 'AVIF' : 'HEIC'; f.notes.push('Not supported yet');
}

function pdf(b: Uint8Array, f: Facts) {
  f.codec = `PDF ${/%PDF-(\d\.\d)/.exec(ascii(b, 0, 1024))?.[1] ?? ''}`.trim();
  if (indexOf(b, '/Encrypt') >= 0) f.notes.push('Encrypted');
  if (indexOf(b, '/ByteRange') >= 0) f.notes.push('Digitally signed');
  if (indexOf(b, '/AcroForm') >= 0) f.notes.push('Has a form');
  if (indexOf(b, 'pdfaid:part') >= 0) f.notes.push('Marked PDF/A');
  // Pictures that are not photos count too, because what they are is only known once the file is opened.
  for (let at = indexOf(b, '/Subtype'); at >= 0; at = indexOf(b, '/Subtype', at + 8)) if (/^\s*\/Image\b/.test(ascii(b, at + 8, 12))) { f.notes.push('Has pictures'); break; }
}
