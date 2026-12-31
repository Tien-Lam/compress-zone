import { unzlibSync, zlibSync } from 'fflate';
import { ascii, concat, u16, u32, view } from './bytes.ts';

export interface Chunk { type: string; data: Uint8Array }
export interface PngInfo { width: number; height: number; bits: number; colour: number; interlaced: boolean; animated: boolean; chunks: Chunk[]; location: boolean }
export const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

export function parsePng(b: Uint8Array): PngInfo {
  if (PNG_SIGNATURE.some((v, i) => b[i] !== v)) throw new Error('Not a PNG');
  const chunks: Chunk[] = [];
  for (let at = 8; ;) {
    if (at + 12 > b.length) throw new Error('Damaged PNG');
    const n = u32(b, at), type = ascii(b, at + 4, 4);
    if (at + 12 + n > b.length) throw new Error('Damaged PNG');
    // The file's own checksums. Without this, damage would be decoded as noise and saved as a sound file.
    if (/^[A-Z]/.test(type) && crc([b.subarray(at + 4, at + 8 + n)]) !== u32(b, at + 8 + n)) throw new Error('Damaged PNG');
    chunks.push({ type, data: b.subarray(at + 8, at + 8 + n) });
    at += 12 + n;
    if (type === 'IEND') break;
  }
  const h = chunks[0].data;
  if (chunks[0].type !== 'IHDR') throw new Error('Damaged PNG');
  return { width: u32(h, 0), height: u32(h, 4), bits: h[8], colour: h[9], interlaced: h[12] === 1, animated: chunks.some((c) => c.type === 'acTL'), chunks,
    location: chunks.some((c) => c.type === 'eXIf') };
}

/** Decodes 8-bit non-interlaced PNGs to RGBA. Anything else returns undefined and takes the lossless route. */
export function decodePng(p: PngInfo): Uint8ClampedArray<ArrayBuffer> | undefined {
  if (p.bits !== 8 || p.interlaced || p.animated) return;
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[p.colour], stride = p.width * channels;
  const raw = unzlibSync(concat(p.chunks.filter((c) => c.type === 'IDAT').map((c) => c.data)), { out: new Uint8Array((stride + 1) * p.height) });
  let prev = new Uint8Array(stride);
  const out = new Uint8ClampedArray(p.width * p.height * 4), plte = p.chunks.find((c) => c.type === 'PLTE')?.data, trns = p.chunks.find((c) => c.type === 'tRNS')?.data;
  for (let y = 0, o = 0; y < p.height; y++) {
    const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? row[x - channels] : 0, up = prev[x], c = x >= channels ? prev[x - channels] : 0;
      row[x] += f === 0 ? 0 : f === 1 ? a : f === 2 ? up : f === 3 ? (a + up) >> 1 : paeth(a, up, c);
    }
    for (let x = 0; x < p.width; x++, o += 4) {
      const i = x * channels;
      if (p.colour === 3) {
        const k = row[i]; out[o] = plte![k * 3]; out[o + 1] = plte![k * 3 + 1]; out[o + 2] = plte![k * 3 + 2]; out[o + 3] = trns && k < trns.length ? trns[k] : 255;
      } else if (channels <= 2) {
        out[o] = out[o + 1] = out[o + 2] = row[i]; out[o + 3] = channels === 2 ? row[i + 1] : trns && u16(trns, 0) === row[i] ? 0 : 255;
      } else {
        out[o] = row[i]; out[o + 1] = row[i + 1]; out[o + 2] = row[i + 2];
        out[o + 3] = channels === 4 ? row[i + 3] : trns && u16(trns, 0) === row[i] && u16(trns, 2) === row[i + 1] && u16(trns, 4) === row[i + 2] ? 0 : 255;
      }
    }
    prev = row;
  }
  return out;
}
export const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = (parts: Uint8Array[]) => { let c = 0xffffffff; for (const p of parts) for (const v of p) c = TABLE[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

export function buildPng(chunks: Chunk[]): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [PNG_SIGNATURE];
  for (const { type, data } of chunks) {
    const head = new Uint8Array(8), tail = new Uint8Array(4), name = head.subarray(4);
    view(head).setUint32(0, data.length); for (let i = 0; i < 4; i++) name[i] = type.charCodeAt(i);
    view(tail).setUint32(0, crc([name, data]));
    parts.push(head, data, tail);
  }
  return concat(parts);
}

/** Chunks that describe the old pixel layout and must not follow the image into a new one. */
const TIED = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND', 'bKGD', 'hIST', 'sBIT', 'acTL', 'fcTL', 'fdAT']);

/** Writes rows that already carry their filter byte, keeping the source's colour profile, text, date and resolution. */
export function writePng(source: PngInfo, colour: number, rows: Uint8Array, palette?: Uint8Array, level: 1 | 6 | 9 = 6): Uint8Array<ArrayBuffer> {
  const h = new Uint8Array(13), d = view(h); d.setUint32(0, source.width); d.setUint32(4, source.height); h[8] = 8; h[9] = colour;
  const chunks: Chunk[] = [{ type: 'IHDR', data: h }], extra = source.chunks.filter((c) => !TIED.has(c.type));
  const early = new Set(['iCCP', 'sRGB', 'gAMA', 'cHRM', 'cICP', 'mDCV', 'cLLI']);
  chunks.push(...extra.filter((c) => early.has(c.type)));
  if (palette) {
    const n = palette.length / 4, rgb = new Uint8Array(n * 3), a = new Uint8Array(n); let last = 0;
    for (let i = 0; i < n; i++) { rgb.set(palette.subarray(i * 4, i * 4 + 3), i * 3); a[i] = palette[i * 4 + 3]; if (a[i] < 255) last = i + 1; }
    chunks.push({ type: 'PLTE', data: rgb }); if (last) chunks.push({ type: 'tRNS', data: a.subarray(0, last) });
  }
  chunks.push(...extra.filter((c) => !early.has(c.type)), { type: 'IDAT', data: zlibSync(rows, { level }) }, { type: 'IEND', data: new Uint8Array(0) });
  return buildPng(chunks);
}
