import { Unzlib } from 'fflate';
import { concat } from './bytes.ts';

/** How PDF streams are packed without loss, apart from fax and JBIG2. Packing that only photos use is not undone here. */
export interface Packing { filter: string; predictor: number; colors: number; bits: number; columns: number; early: boolean }
export const KNOWN = new Set(['/FlateDecode', '/Fl', '/LZWDecode', '/LZW', '/ASCII85Decode', '/A85', '/ASCIIHexDecode', '/AHx', '/RunLengthDecode', '/RL']);

/** Collects output and gives up when a small stream turns out to hold an unreasonable amount. */
class Sink {
  private parts: Uint8Array[] = []; private size = 0; private limit: number; private now = new Uint8Array(4096); private n = 0;
  constructor(limit: number) { this.limit = limit; }
  whole(d: Uint8Array) { this.size += d.length; if (this.size > this.limit) throw new Error('Unpacks to too much'); this.parts.push(d); }
  byte(v: number) { if (this.n === this.now.length) { this.whole(this.now); this.now = new Uint8Array(65536); this.n = 0; } this.now[this.n++] = v; }
  done() { this.whole(this.now.slice(0, this.n)); return concat(this.parts); }
}
function inflate(b: Uint8Array, limit: number): Uint8Array {
  const s = new Sink(limit); let ended = false; const u = new Unzlib((d, last) => { s.whole(d); ended ||= last; });
  for (let at = 0; at < b.length; at += 65536) u.push(b.subarray(at, at + 65536), at + 65536 >= b.length);
  if (!ended) throw new Error('Cut short'); return s.done();
}
function lzw(b: Uint8Array, early: boolean, limit: number): Uint8Array {
  const s = new Sink(limit), from = new Uint16Array(4097), last = new Uint8Array(4097), length = new Uint16Array(4097), stack = new Uint8Array(4098); let bits = 0, held = 0, width = 9, next = 258, before = -1, first = 0;
  for (let i = 0; i < 256; i++) { last[i] = i; length[i] = 1; }
  for (const v of b) {
    held = ((held << 8) | v) & 0xffffff; bits += 8; if (bits < width) continue;
    const code = (held >> (bits - width)) & ((1 << width) - 1); bits -= width;
    if (code === 257) return s.done(); if (code === 256) { width = 9; next = 258; before = -1; continue; }
    if (code > next || (code === next && before < 0)) throw new Error('Damaged LZW');
    let c = code, n = 0; if (code === next) { stack[n++] = first; c = before; }
    while (c >= 258) { stack[n++] = last[c]; c = from[c]; } if (c > 255) throw new Error('Damaged LZW'); stack[n++] = first = c;
    for (let i = n - 1; i >= 0; i--) s.byte(stack[i]);
    if (before >= 0 && next < 4096) { from[next] = before; last[next] = first; next++; }
    before = code; const full = next + (early ? 1 : 0); width = full >= 2048 ? 12 : full >= 1024 ? 11 : full >= 512 ? 10 : 9;
  }
  throw new Error('Cut short');
}
const space = (c: number) => c === 32 || (c >= 9 && c <= 13) || c === 0;
function ascii85(b: Uint8Array, limit: number): Uint8Array {
  const s = new Sink(limit); let v = 0, n = 0;
  for (const c of b) {
    if (space(c)) continue; if (c === 126) { if (n === 1) throw new Error('Damaged ASCII85'); if (n) { for (let k = n; k < 5; k++) v = v * 85 + 84; for (let k = 0; k < n - 1; k++) s.byte(Math.floor(v / 2 ** (24 - 8 * k)) & 255); } return s.done(); }
    if (c === 122 && !n) { for (let k = 0; k < 4; k++) s.byte(0); continue; } if (c < 33 || c > 117) throw new Error('Damaged ASCII85');
    v = v * 85 + c - 33; if (++n === 5) { if (v > 0xffffffff) throw new Error('Damaged ASCII85'); for (let k = 0; k < 4; k++) s.byte(Math.floor(v / 2 ** (24 - 8 * k)) & 255); v = n = 0; }
  }
  throw new Error('Cut short');
}
function hex(b: Uint8Array, limit: number): Uint8Array {
  const s = new Sink(limit); let half = -1;
  for (const c of b) { if (space(c)) continue; if (c === 62) { if (half >= 0) s.byte(half << 4); return s.done(); } const v = parseInt(String.fromCharCode(c), 16); if (Number.isNaN(v)) throw new Error('Damaged hex'); if (half < 0) half = v; else { s.byte((half << 4) | v); half = -1; } }
  throw new Error('Cut short');
}
function runLength(b: Uint8Array, limit: number): Uint8Array {
  const s = new Sink(limit);
  for (let i = 0; i < b.length;) { const n = b[i++]; if (n === 128) return s.done(); if (n < 128) { if (i + n + 1 > b.length) break; for (let k = 0; k <= n; k++) s.byte(b[i++]); } else { if (i >= b.length) break; for (let k = 0; k < 257 - n; k++) s.byte(b[i]); i++; } }
  throw new Error('Cut short');
}
/** Turns rows of differences back into values. */
function unpredict(d: Uint8Array, p: Packing): Uint8Array {
  if (p.predictor < 2) return d; const bpp = Math.max(1, (p.colors * p.bits) >> 3), stride = Math.ceil((p.columns * p.colors * p.bits) / 8); if (!(stride > 0)) throw new Error('Damaged picture rows');
  if (p.predictor === 2) { if (p.bits !== 8 || d.length % stride) throw new Error('Unusual picture rows'); const out = d.slice(); for (let y = 0; y < out.length; y += stride) for (let x = bpp; x < stride; x++) out[y + x] += out[y + x - bpp]; return out; }
  if (d.length % (stride + 1)) throw new Error('Damaged picture rows'); const rows = d.length / (stride + 1), out = new Uint8Array(rows * stride);
  for (let y = 0; y < rows; y++) {
    const s = y * (stride + 1), at = y * stride, up = at - stride, f = d[s]; if (f > 4) throw new Error('Damaged picture rows');
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[at + x - bpp] : 0, b = y ? out[up + x] : 0; let g = f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : 0;
      if (f === 4) { const c = y && x >= bpp ? out[up + x - bpp] : 0, q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); g = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[at + x] = d[s + 1 + x] + g;
    }
  }
  return out;
}
/** Undoes every step. Throws when anything is not exactly as it should be, so that nobody works with half a stream. */
export function unpack(b: Uint8Array, steps: Packing[], limit: number): Uint8Array {
  if (!b.length) return b; // qpdf calls an empty stream packed although there is nothing in it
  for (const p of steps) {
    if (/^\/Fl/.test(p.filter)) b = unpredict(inflate(b, limit), p); else if (/^\/LZW/.test(p.filter)) b = unpredict(lzw(b, p.early, limit), p);
    else if (/^\/A(SCII)?85/.test(p.filter)) b = ascii85(b, limit); else if (/^\/A(SCII)?H/.test(p.filter)) b = hex(b, limit); else b = runLength(b, limit);
  }
  return b;
}
