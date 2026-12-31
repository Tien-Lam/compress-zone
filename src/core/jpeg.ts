import { ascii, concat, indexOf, u16, view } from './bytes.ts';
import { readExif, slimExif, type Exif } from './exif.ts';

export interface Segment { marker: number; at: number; end: number }
export interface JpegInfo {
  segments: Segment[];
  /** First byte after the main image's end marker. */
  end: number;
  width: number; height: number; components: number; bits: number; progressive: boolean;
  /** Horizontal and vertical samples per component, such as [[2,2],[1,1],[1,1]]. */
  sampling: [number, number][];
  quality: number;
  adobeTransform?: number;
  exif?: Exif; location: boolean;
  hdr?: string; motionPhoto: boolean;
  /** Images listed by a multi-picture index, counting the main one. */
  pictures: number;
  trailing: number; trailingIsPadding: boolean;
}

/** What is lost, in words, when only the main picture is kept. */
export const followers = (i: JpegInfo): string[] => [...(i.hdr ? ['the HDR layer'] : []), ...(i.motionPhoto ? ['the motion clip'] : []), ...(!i.hdr && !i.motionPhoto && i.trailing && !i.trailingIsPadding ? [`extra pictures or data stored after the photo (${Math.max(1, Math.round(i.trailing / 1000))} KB)`] : [])];

const STANDALONE = (m: number) => (m >= 0xd0 && m <= 0xd8) || m === 0x01;

export function parseJpeg(b: Uint8Array): JpegInfo {
  if (b[0] !== 0xff || b[1] !== 0xd8) throw new Error('Not a JPEG');
  const segments: Segment[] = [];
  let i = 2, end = -1;
  const info = { width: 0, height: 0, components: 0, bits: 8, progressive: false, sampling: [], quality: 0,
    location: false, motionPhoto: false, pictures: 1 } as unknown as JpegInfo;
  while (i < b.length - 1) {
    if (b[i] !== 0xff) throw new Error('Damaged JPEG');
    const marker = b[i + 1];
    if (marker === 0xff) { i++; continue; }
    if (marker === 0xd9) { end = i + 2; break; }
    if (STANDALONE(marker)) { i += 2; continue; }
    const at = i; i += 2 + u16(b, i + 2);
    if (i > b.length) throw new Error('Damaged JPEG');
    if (marker === 0xda) for (;;) {
      i = b.indexOf(0xff, i);
      if (i < 0 || i + 1 >= b.length) throw new Error('Damaged JPEG');
      const n = b[i + 1];
      if (n === 0 || (n >= 0xd0 && n <= 0xd7)) i += 2; else if (n === 0xff) i++; else break;
    }
    segments.push({ marker, at, end: i });
  }
  if (end < 0) throw new Error('Damaged JPEG');
  for (const s of segments) {
    const p = s.at + 4, m = s.marker;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      info.progressive = m === 0xc2; info.bits = b[p]; info.height = u16(b, p + 1); info.width = u16(b, p + 3); info.components = b[p + 5];
      for (let c = 0; c < info.components; c++) info.sampling.push([b[p + 7 + c * 3] >> 4, b[p + 7 + c * 3] & 15]);
    }
    if (m === 0xdb && !info.quality) info.quality = tableQuality(b, p);
    if (m === 0xee && ascii(b, p, 5) === 'Adobe') info.adobeTransform = b[p + 11];
    if (m === 0xe1 && ascii(b, p, 6) === 'Exif\0\0') { info.exif ??= readExif(b.subarray(p + 6, s.end)); info.location ||= info.exif.location; }
    if (m === 0xe1 && ascii(b, p, 5) === 'http:') {
      const xmp = new TextDecoder().decode(b.subarray(p, s.end));
      if (/hdrgm:Version|HDRGainMap/.test(xmp)) info.hdr = 'gain map';
      if (/MotionPhoto|MicroVideo/.test(xmp)) info.motionPhoto = true;
      if (/GPSLatitude/.test(xmp)) info.location = true;
    }
    if (m === 0xe2 && ascii(b, p, 4) === 'MPF\0') info.pictures = mpf(b, s)?.count ?? 1;
    if (m === 0xe2 && ascii(b, p, 27) === 'urn:iso:std:iso:ts:21496:-1') info.hdr = 'gain map';
  }
  if (!info.width) throw new Error('Damaged JPEG');
  const tail = b.subarray(end);
  if (indexOf(tail, 'MotionPhoto_Data') >= 0) info.motionPhoto = true;
  // Apple names its HDR layer only inside that layer.
  if (!info.hdr && info.pictures > 1 && indexOf(tail, 'aux:hdrgainmap') >= 0) info.hdr = 'gain map';
  return Object.assign(info, { segments, end, trailing: tail.length, trailingIsPadding: tail.every((v) => v === 0) || tail.every((v) => v === 0xff) });
}

/** Rough libjpeg quality from the first quantisation table, the starting point for the search. */
function tableQuality(b: Uint8Array, p: number): number {
  const wide = b[p] >> 4; let sum = 0;
  for (let i = 0; i < 64; i++) sum += wide ? u16(b, p + 1 + i * 2) : b[p + 1 + i];
  const scale = (sum / 64) / 57.625 * 100; // 57.625 is the mean of the standard luminance table
  return Math.max(1, Math.min(100, Math.round(scale <= 100 ? (200 - scale) / 2 : 5000 / scale)));
}

/** Where the multi-picture index keeps each image's size and offset. Offsets count from the block's own header. */
export function mpf(b: Uint8Array, s: Segment) {
  const base = s.at + 8, d = view(b), le = d.getUint16(base) === 0x4949;
  try {
    const ifd = base + d.getUint32(base + 4, le), n = d.getUint16(ifd, le);
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      if (d.getUint16(e, le) === 0xb002) return { base, le, table: base + d.getUint32(e + 8, le), count: d.getUint32(e + 4, le) / 16 };
    }
  } catch { /* damaged index */ }
}

/**
 * Puts the parts after the main image back behind a re-encoded main image and corrects the index that points at them.
 * `main` must still carry the source's MPF block if the source had one.
 */
export function attachTrailer(source: Uint8Array, info: JpegInfo, main: Uint8Array): Uint8Array<ArrayBuffer> {
  if (!info.trailing || info.trailingIsPadding) return concat([main]);
  const out = concat([main, source.subarray(info.end)]);
  if (info.pictures < 2) return out;
  const before = info.segments.find((s) => s.marker === 0xe2 && ascii(source, s.at + 4, 4) === 'MPF\0')!;
  const old = mpf(source, before)!, now = parseJpeg(main).segments.find((s) => s.marker === 0xe2 && ascii(main, s.at + 4, 4) === 'MPF\0');
  const t = now && mpf(out, now);
  if (!t) throw new Error('The multi-picture index was lost');
  const d = view(out), was = view(source);
  d.setUint32(t.table + 4, main.length, t.le);
  for (let i = 1; i < t.count; i++) {
    const offset = was.getUint32(old.table + i * 16 + 8, old.le);
    if (!offset) continue;
    d.setUint32(t.table + i * 16 + 8, old.base + offset - info.end + main.length - t.base, t.le);
  }
  return out;
}

/** Checks that every image the index lists starts with a JPEG header. Used on results. */
export function picturesResolve(b: Uint8Array): boolean {
  const info = parseJpeg(b), s = info.segments.find((x) => x.marker === 0xe2 && ascii(b, x.at + 4, 4) === 'MPF\0');
  const t = s && mpf(b, s);
  if (!t) return true;
  const d = view(b);
  for (let i = 1; i < t.count; i++) {
    const offset = d.getUint32(t.table + i * 16 + 8, t.le), size = d.getUint32(t.table + i * 16 + 4, t.le), at = t.base + offset;
    if (offset && (b[at] !== 0xff || b[at + 1] !== 0xd8 || at + size > b.length)) return false;
  }
  return true;
}

/** Blocks worth carrying over: colour profile, Exif, XMP, comments, multi-picture index. Not Adobe's, which describes the old encoding. */
const isMetadata = (m: number) => (m >= 0xe0 && m <= 0xef && m !== 0xee) || m === 0xfe;

/** Gives a freshly encoded JPEG the source's metadata in place of its own. */
export function withMetadata(source: Uint8Array, info: JpegInfo, encoded: Uint8Array): Uint8Array<ArrayBuffer> {
  const own = parseJpeg(encoded);
  const keep = info.segments.filter((s) => isMetadata(s.marker)).map((s) => source.subarray(s.at, s.end));
  const body = own.segments.filter((s) => !isMetadata(s.marker) && s.marker !== 0xee).map((s) => encoded.subarray(s.at, s.end));
  return concat([encoded.subarray(0, 2), ...keep, ...body, new Uint8Array([0xff, 0xd9])]);
}

/** The same, keeping only a small Exif block and the colour profile. For size limits that the rest would not fit under. */
export function withSmallMetadata(source: Uint8Array, info: JpegInfo, encoded: Uint8Array): Uint8Array<ArrayBuffer> {
  const keep: Uint8Array[] = [], own = parseJpeg(encoded);
  for (const s of info.segments) {
    if (s.marker === 0xe1 && ascii(source, s.at + 4, 6) === 'Exif\0\0') { const slim = slimExif(source.subarray(s.at + 10, s.end)); if (slim) { const n = slim.length + 8; keep.push(new Uint8Array([0xff, 0xe1, n >> 8, n & 255, 0x45, 0x78, 0x69, 0x66, 0, 0]), slim); } }
    if (s.marker === 0xe2 && ascii(source, s.at + 4, 11) === 'ICC_PROFILE') keep.push(source.subarray(s.at, s.end));
  }
  return concat([encoded.subarray(0, 2), ...keep, ...own.segments.filter((s) => !isMetadata(s.marker) && s.marker !== 0xee).map((s) => encoded.subarray(s.at, s.end)), new Uint8Array([0xff, 0xd9])]);
}
