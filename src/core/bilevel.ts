import { concat, u16, u32, view } from './bytes.ts';

/** Black-and-white pictures, as fax machines and office scanners make them. Rows are packed 8 pixels to a byte, and a 1 is black. */
export interface Bilevel { width: number; height: number; stride: number; data: Uint8Array }
export const bilevel = (width: number, height: number, data?: Uint8Array): Bilevel => { const stride = (width + 7) >> 3; return { width, height, stride, data: data ?? new Uint8Array(stride * height) }; };

// Run lengths of the fax standard, ITU-T T.4 tables 2 and 3: 0 to 63, then 64 to 1728 in steps of 64, then the longer ones both colours share.
const WHITE = '00110101 000111 0111 1000 1011 1100 1110 1111 10011 10100 00111 01000 001000 000011 110100 110101 101010 101011 0100111 0001100 0001000 0010111 0000011 0000100 0101000 0101011 0010011 0100100 0011000 00000010 00000011 00011010 00011011 00010010 00010011 00010100 00010101 00010110 00010111 00101000 00101001 00101010 00101011 00101100 00101101 00000100 00000101 00001010 00001011 01010010 01010011 01010100 01010101 00100100 00100101 01011000 01011001 01011010 01011011 01001010 01001011 00110010 00110011 00110100 11011 10010 010111 0110111 00110110 00110111 01100100 01100101 01101000 01100111 011001100 011001101 011010010 011010011 011010100 011010101 011010110 011010111 011011000 011011001 011011010 011011011 010011000 010011001 010011010 011000 010011011';
const BLACK = '0000110111 010 11 10 011 0011 0010 00011 000101 000100 0000100 0000101 0000111 00000100 00000111 000011000 0000010111 0000011000 0000001000 00001100111 00001101000 00001101100 00000110111 00000101000 00000010111 00000011000 000011001010 000011001011 000011001100 000011001101 000001101000 000001101001 000001101010 000001101011 000011010010 000011010011 000011010100 000011010101 000011010110 000011010111 000001101100 000001101101 000011011010 000011011011 000001010100 000001010101 000001010110 000001010111 000001100100 000001100101 000001010010 000001010011 000000100100 000000110111 000000111000 000000100111 000000101000 000001011000 000001011001 000000101011 000000101100 000001011010 000001100110 000001100111 0000001111 000011001000 000011001001 000001011011 000000110011 000000110100 000000110101 0000001101100 0000001101101 0000001001010 0000001001011 0000001001100 0000001001101 0000001110010 0000001110011 0000001110100 0000001110101 0000001110110 0000001110111 0000001010010 0000001010011 0000001010100 0000001010101 0000001011010 0000001011011 0000001100100 0000001100101';
const LONG = '00000001000 00000001100 00000001101 000000010010 000000010011 000000010100 000000010101 000000010110 000000010111 000000011100 000000011101 000000011110 000000011111';
/** For the next 13 bits: the run they start with times 16, plus the length of its code. 0 means no such code. */
const runTable = (codes: string) => {
  const t = new Uint16Array(8192); [...codes.split(' '), ...LONG.split(' ')].forEach((c, i) => { const from = parseInt(c, 2) << (13 - c.length), run = i < 64 ? i : (i - 63) * 64; for (let k = 0; k < 1 << (13 - c.length); k++) { if (t[from + k]) throw new Error(`Two codes clash: ${c}`); t[from + k] = run * 16 + c.length; } });
  return t;
};
let runs: [Uint16Array, Uint16Array] | undefined;

/** Black from `a` up to `b` in the row that starts at byte `at`. */
function fill(d: Uint8Array, at: number, a: number, b: number) {
  if (b <= a) return; const i = at + (a >> 3), j = at + (b >> 3), first = 0xff >> (a & 7), last = 0xff00 >> (b & 7) & 0xff;
  if (i === j) { d[i] |= first & last; return; } d[i] |= first; d.fill(0xff, i + 1, j); if (last) d[j] |= last;
}

/** Undoes "Group 4" fax packing (ITU-T T.6). Nothing at all when anything in the data is not as it should be. */
export function decodeFax(b: Uint8Array, width: number, height: number, byteAligned = false): Bilevel | undefined {
  runs ??= [runTable(WHITE), runTable(BLACK)];
  const out = bilevel(width, height), end = b.length * 8; let p = 0, before = new Int32Array(width + 4).fill(width), row = new Int32Array(width + 4), count = 0;
  const peek = (n: number) => { const i = p >> 3, v = ((b[i] ?? 0) << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0); return (v >> (24 - n - (p & 7))) & ((1 << n) - 1); };
  const run = (colour: number) => { let all = 0; for (;;) { const c = runs![colour][peek(13)]; if (!c) return -1; p += c & 15; all += c >> 4; if (c >> 4 < 64) return all; } };
  for (let y = 0; y < height; y++) {
    if (byteAligned) p = (p + 7) & ~7;
    let a = -1, colour = 0, k = 0; count = 0; const at = y * out.stride;
    while (a < width) {
      if (p >= end) return;
      // b1: the first change in the row above, right of here, towards the colour that is not ours.
      while (k > 0 && before[k - 1] > a) k--; while (before[k] <= a && before[k] < width || (k & 1) !== colour) k++;
      const b1 = before[k], v = peek(7), from = Math.max(a, 0); let to: number;
      if (v >> 6) { p += 1; to = b1; } else if (v >> 4 === 3) { p += 3; to = b1 + 1; } else if (v >> 4 === 2) { p += 3; to = b1 - 1; }
      else if (v >> 4 === 1) { // two runs, written out
        p += 3; const one = run(colour), two = one < 0 ? -1 : run(colour ^ 1); if (two < 0 || from + one + two > width) return;
        if (colour) fill(out.data, at, from, from + one); else fill(out.data, at, from + one, from + one + two);
        row[count++] = from + one; row[count++] = from + one + two; a = from + one + two; continue;
      } else if (v >> 3 === 1) { p += 4; const b2 = before[k + 1]; if (colour) fill(out.data, at, from, b2); a = b2; continue; }
      else if (v >> 1 === 3) { p += 6; to = b1 + 2; } else if (v >> 1 === 2) { p += 6; to = b1 - 2; } else if (v === 3) { p += 7; to = b1 + 3; } else if (v === 2) { p += 7; to = b1 - 3; } else return;
      if (to > width || to < from || (to === a && a > 0)) return;
      if (colour) fill(out.data, at, from, to); row[count++] = to; a = to; colour ^= 1;
    }
    row.fill(width, count, Math.min(row.length, count + 4)); [before, row] = [row, before];
  }
  return p <= end ? out : undefined;
}

// The arithmetic coder of JBIG2 (ITU-T T.88, annex E): how likely the rarer bit is in each state, and the states that follow.
const QE = [0x5601, 0x3401, 0x1801, 0x0ac1, 0x0521, 0x0221, 0x5601, 0x5401, 0x4801, 0x3801, 0x3001, 0x2401, 0x1c01, 0x1601, 0x5601, 0x5401, 0x5101, 0x4801, 0x3801, 0x3401, 0x3001, 0x2801, 0x2401, 0x2201, 0x1c01, 0x1801, 0x1601, 0x1401, 0x1201, 0x1101, 0x0ac1, 0x09c1, 0x08a1, 0x0521, 0x0441, 0x02a1, 0x0221, 0x0141, 0x0111, 0x0085, 0x0049, 0x0025, 0x0015, 0x0009, 0x0005, 0x0001, 0x5601];
const NMPS = [1, 2, 3, 4, 5, 38, 7, 8, 9, 10, 11, 12, 13, 29, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 45, 46];
const NLPS = [1, 6, 9, 12, 29, 33, 6, 14, 14, 14, 17, 18, 20, 21, 14, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 46];
const SWAPS = new Set([0, 6, 14]);
/** Both tables for state * 2 + likelier bit. */
const AFTER_MPS = Uint8Array.from({ length: 94 }, (_, i) => NMPS[i >> 1] * 2 + (i & 1)), AFTER_LPS = Uint8Array.from({ length: 94 }, (_, i) => NLPS[i >> 1] * 2 + (SWAPS.has(i >> 1) ? 1 - (i & 1) : i & 1)), RARE = Uint16Array.from({ length: 94 }, (_, i) => QE[i >> 1]);

class Writer {
  private a = 0x8000; private c = 0; private ct = 12; private out = new Uint8Array(1 << 16); private n = 0; private states = new Uint8Array(65536);
  private byte() {
    if (this.n + 2 > this.out.length) { const more = new Uint8Array(this.out.length * 2); more.set(this.out); this.out = more; }
    // The first place holds nothing: the standard writes to the byte before the current one.
    if (this.out[this.n] === 0xff) { this.out[++this.n] = this.c >>> 20; this.c &= 0xfffff; this.ct = 7; return; }
    if (this.c >= 0x8000000) { this.out[this.n]++; this.c &= 0x7ffffff; if (this.out[this.n] === 0xff) { this.out[++this.n] = this.c >>> 20; this.c &= 0xfffff; this.ct = 7; return; } }
    this.out[++this.n] = this.c >>> 19; this.c &= 0x7ffff; this.ct = 8;
  }
  put(context: number, bit: number) {
    const s = this.states[context], q = RARE[s]; this.a -= q;
    if (bit === (s & 1)) { if (this.a & 0x8000) { this.c += q; return; } if (this.a < q) this.a = q; else this.c += q; this.states[context] = AFTER_MPS[s]; }
    else { if (this.a < q) this.c += q; else this.a = q; this.states[context] = AFTER_LPS[s]; }
    do { this.a <<= 1; this.c *= 2; if (--this.ct === 0) this.byte(); } while (!(this.a & 0x8000));
  }
  finish(): Uint8Array {
    const most = this.c + this.a; this.c = (this.c | 0xffff) >>> 0; if (this.c >= most) this.c -= 0x8000;
    this.c *= 2 ** this.ct; this.byte(); this.c *= 2 ** this.ct; this.byte();
    if (this.out[this.n] !== 0xff) this.out[++this.n] = 0xff; this.out[++this.n] = 0xac; return this.out.slice(1, this.n + 1);
  }
}
class Reader {
  private a = 0x8000; private c: number; private ct = 0; private at = 0; private states = new Uint8Array(65536);
  private b: Uint8Array;
  constructor(b: Uint8Array) { this.b = b; this.c = ((b[0] ?? 0xff) << 16) >>> 0; this.byte(); this.c = this.c * 128; this.ct -= 7; }
  private byte() { const b = this.b, next = b[this.at + 1] ?? 0xff; if ((b[this.at] ?? 0xff) === 0xff) { if (next > 0x8f) { this.c += 0xff00; this.ct = 8; } else { this.at++; this.c += next * 512; this.ct = 7; } } else { this.at++; this.c += next * 256; this.ct = 8; } }
  get(context: number): number {
    const s = this.states[context], q = RARE[s]; let bit = s & 1; this.a -= q; const high = Math.floor(this.c / 65536) & 0xffff;
    if (high < q) { if (this.a < q) this.states[context] = AFTER_MPS[s]; else { bit ^= 1; this.states[context] = AFTER_LPS[s]; } this.a = q; }
    else { this.c -= q * 65536; if (this.a & 0x8000) return bit; if (this.a < q) { bit ^= 1; this.states[context] = AFTER_LPS[s]; } else this.states[context] = AFTER_MPS[s]; }
    do { if (!this.ct) this.byte(); this.a <<= 1; this.c = (this.c * 2) % 2 ** 32; this.ct--; } while (!(this.a & 0x8000)); return bit;
  }
}

/** The state that says whether a row repeats the one above, and the neighbours that count: 5 pixels two rows up, 7 in the row above, 4 in this one. */
const REPEATS = 0x9b25;
const spread = (p: Bilevel, y: number, to: Uint8Array) => { if (y < 0) { to.fill(0); return; } const at = y * p.stride; for (let x = 0; x < p.width; x++) to[x + 2] = (p.data[at + (x >> 3)] >> (7 - (x & 7))) & 1; };

const segment = (number: number, type: number, data: Uint8Array) => { const h = new Uint8Array(11), v = view(h); v.setUint32(0, number); h[4] = type; h[6] = 1; v.setUint32(7, data.length); return concat([h, data]); };
/** Packs a picture without loss as JBIG2, the way a PDF holds it: a page description and one region. */
export function encodeJbig2(p: Bilevel): Uint8Array<ArrayBuffer> {
  const w = new Writer(), size = p.width + 8; let up2 = new Uint8Array(size), up = new Uint8Array(size), row = new Uint8Array(size), was = 0;
  for (let y = 0; y < p.height; y++) {
    spread(p, y, row); let same = 1; for (let x = 2; x < p.width + 2; x++) if (row[x] !== up[x]) { same = 0; break; }
    w.put(REPEATS, same ^ was); was = same;
    if (!same) {
      let c2 = (up2[2] << 1) | up2[3], c1 = (up[2] << 2) | (up[3] << 1) | up[4], c0 = 0;
      for (let x = 0; x < p.width; x++) { c2 = ((c2 << 1) | up2[x + 4]) & 31; c1 = ((c1 << 1) | up[x + 5]) & 127; const bit = row[x + 2]; w.put((c2 << 11) | (c1 << 4) | c0, bit); c0 = ((c0 << 1) | bit) & 15; }
    }
    [up2, up, row] = [up, row, up2];
  }
  const page = new Uint8Array(19), a = view(page); a.setUint32(0, p.width); a.setUint32(4, p.height); page[16] = 1;
  const head = new Uint8Array(26), b = view(head); b.setUint32(0, p.width); b.setUint32(4, p.height); head[17] = 8; head.set([3, 255, 253, 255, 2, 254, 254, 254], 18);
  return concat([segment(0, 48, page), segment(1, 39, concat([head, w.finish()]))]);
}
/** Reads back what `encodeJbig2` writes, and nothing else. It is there to check every picture before it is used. */
export function decodeJbig2(b: Uint8Array): Bilevel {
  const region = 11 + 19 + 11, width = u32(b, region), height = u32(b, region + 4), out = bilevel(width, height), r = new Reader(b.subarray(region + 26)), size = width + 8; let up2 = new Uint8Array(size), up = new Uint8Array(size), row = new Uint8Array(size), same = 0;
  if (b[4] !== 48 || b[34] !== 39 || u16(b, region + 17) !== 0x0803) throw new Error('Not our own JBIG2');
  for (let y = 0; y < height; y++) {
    same ^= r.get(REPEATS);
    if (same) row.set(up); else {
      let c2 = (up2[2] << 1) | up2[3], c1 = (up[2] << 2) | (up[3] << 1) | up[4], c0 = 0;
      for (let x = 0; x < width; x++) { c2 = ((c2 << 1) | up2[x + 4]) & 31; c1 = ((c1 << 1) | up[x + 5]) & 127; const bit = r.get((c2 << 11) | (c1 << 4) | c0); row[x + 2] = bit; c0 = ((c0 << 1) | bit) & 15; }
    }
    const at = y * out.stride; for (let x = 0; x < width; x++) if (row[x + 2]) out.data[at + (x >> 3)] |= 128 >> (x & 7);
    [up2, up, row] = [up, row, up2];
  }
  return out;
}
