import { ascii, concat, view } from './bytes.ts';

export interface WebpChunk { type: string; data: Uint8Array }
export interface WebpInfo { width: number; height: number; lossless: boolean; alpha: boolean; animated: boolean; chunks: WebpChunk[] }
const PICTURE = new Set(['VP8 ', 'VP8L', 'ALPH']);
const FLAG = { ICCP: 0x20, ALPH: 0x10, EXIF: 0x08, 'XMP ': 0x04, ANIM: 0x02 };

export function parseWebp(b: Uint8Array): WebpInfo {
  if (ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 4) !== 'WEBP') throw new Error('Not a WebP');
  const d = view(b), end = 8 + d.getUint32(4, true), chunks: WebpChunk[] = [], info = { width: 0, height: 0, lossless: false, alpha: false, animated: false, chunks };
  if (end > b.length) throw new Error('Damaged WebP');
  for (let at = 12; at + 8 <= end;) {
    const type = ascii(b, at, 4), n = d.getUint32(at + 4, true), p = at + 8;
    if (p + n > end) throw new Error('Damaged WebP');
    const data = b.subarray(p, p + n); chunks.push({ type, data }); at = p + n + (n & 1);
    if (type === 'VP8X' && n >= 10) { info.animated = !!(data[0] & FLAG.ANIM); info.alpha = !!(data[0] & FLAG.ALPH); info.width = 1 + (data[4] | (data[5] << 8) | (data[6] << 16)); info.height = 1 + (data[7] | (data[8] << 8) | (data[9] << 16)); }
    if (type === 'VP8 ' && n >= 10) { info.width ||= (data[6] | (data[7] << 8)) & 0x3fff; info.height ||= (data[8] | (data[9] << 8)) & 0x3fff; }
    if (type === 'VP8L' && n >= 5) { const v = view(data).getUint32(1, true); info.lossless = true; info.alpha ||= !!((v >>> 28) & 1); info.width ||= (v & 0x3fff) + 1; info.height ||= ((v >>> 14) & 0x3fff) + 1; }
    if (type === 'ALPH') info.alpha = true;
  }
  if (!info.width || !chunks.some((c) => PICTURE.has(c.type) || c.type === 'ANMF')) throw new Error('Damaged WebP');
  return info;
}

const pack = (chunks: WebpChunk[]): Uint8Array<ArrayBuffer> => {
  const parts: Uint8Array[] = [];
  for (const { type, data } of chunks) { const head = new Uint8Array(8); for (let i = 0; i < 4; i++) head[i] = type.charCodeAt(i); view(head).setUint32(4, data.length, true); parts.push(head, data); if (data.length & 1) parts.push(new Uint8Array(1)); }
  const head = new TextEncoder().encode('RIFF    WEBP'); view(head).setUint32(4, 4 + parts.reduce((n, p) => n + p.length, 0), true);
  return concat([head, ...parts]);
};

/** Puts chunks in the order the format asks for, with a header that tells what is there. Without extras, the short form is used. */
export function buildWebp(info: { width: number; height: number; alpha: boolean; animated?: boolean }, picture: WebpChunk[], extras: WebpChunk[]): Uint8Array<ArrayBuffer> {
  if (!extras.length && picture.length === 1 && !info.animated) return pack(picture);
  const has = (t: string) => extras.some((c) => c.type === t), x = new Uint8Array(10), w = info.width - 1, h = info.height - 1;
  x[0] = (has('ICCP') ? FLAG.ICCP : 0) | (info.alpha ? FLAG.ALPH : 0) | (has('EXIF') ? FLAG.EXIF : 0) | (has('XMP ') ? FLAG['XMP '] : 0) | (info.animated ? FLAG.ANIM : 0);
  x.set([w & 255, (w >> 8) & 255, w >> 16, h & 255, (h >> 8) & 255, h >> 16], 4);
  return pack([{ type: 'VP8X', data: x }, ...extras.filter((c) => c.type === 'ICCP'), ...picture, ...extras.filter((c) => c.type !== 'ICCP')]);
}

/** Gives a freshly encoded picture everything the source carried besides its own picture. */
export function dressWebp(source: WebpInfo, encoded: Uint8Array): Uint8Array<ArrayBuffer> {
  const own = parseWebp(encoded);
  return buildWebp(own, own.chunks.filter((c) => PICTURE.has(c.type)), source.chunks.filter((c) => !PICTURE.has(c.type) && c.type !== 'VP8X'));
}
export const isWebpPicture = (type: string) => PICTURE.has(type) || type === 'ANIM' || type === 'ANMF';
