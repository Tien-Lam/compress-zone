import { zlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { bilevel, decodeFax, decodeJbig2, encodeJbig2 } from '../src/core/bilevel.ts';
import { ascii, concat, view } from '../src/core/bytes.ts';
import { onlyTrimmed, trimFont } from '../src/core/font.ts';
import type { Dict, Doc, PdfObject } from '../src/core/pdf.ts';
import { decodePng, writePng } from '../src/core/png.ts';
import { filterRows } from '../src/core/raster.ts';
import { unpack } from '../src/core/unpack.ts';
import { repack } from '../src/engines/pdf-repack.ts';

const bytes = (n: number, seed = 1) => Uint8Array.from({ length: n }, () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 16) & 255);
/** A font file with the given parts. Their content does not matter here. */
const font = (parts: Record<string, Uint8Array>) => {
  const names = Object.keys(parts).sort(), out = new Uint8Array(12 + names.length * 16), v = view(out), data: Uint8Array[] = [out]; let at = out.length; v.setUint32(0, 0x10000); v.setUint16(4, names.length);
  names.forEach((t, i) => { const d = parts[t], o = 12 + i * 16, padded = new Uint8Array((d.length + 3) & ~3); padded.set(d); for (let k = 0; k < 4; k++) out[o + k] = t.charCodeAt(k); v.setUint32(o + 8, at); v.setUint32(o + 12, d.length); at += padded.length; data.push(padded); });
  return concat(data);
};
const usual = { glyf: bytes(901), head: bytes(54, 2), loca: bytes(60, 3), maxp: bytes(32, 4), name: bytes(99, 5), hmtx: bytes(40, 6) };

describe('fonts', () => {
  it('lose the parts that lay out text, and nothing else', () => {
    const whole = font({ ...usual, GPOS: bytes(5000, 7), GSUB: bytes(3000, 8), DSIG: bytes(700, 9) }), less = trimFont(whole)!;
    expect(less).toEqual(trimFont(less) ?? less); expect(whole.length - less.length).toBeGreaterThan(8700); expect(onlyTrimmed(whole, less)).toBe(true);
    const tags = Array.from({ length: 6 }, (_, i) => ascii(less, 12 + i * 16, 4)); expect(tags).toEqual(['glyf', 'head', 'hmtx', 'loca', 'maxp', 'name']);
  });
  it('are left alone when there is nothing to leave out, or when they are damaged', () => {
    expect(trimFont(font(usual))).toBeUndefined(); expect(trimFont(bytes(500))).toBeUndefined(); expect(trimFont(font({ ...usual, GPOS: bytes(5000) }).subarray(0, 2000))).toBeUndefined();
  });
  it('are checked: a changed letter or a part gone too many is noticed', () => {
    const whole = font({ ...usual, GPOS: bytes(500, 7) }), less = trimFont(whole)!, bad = less.slice(); bad[bad.length - 60] ^= 1; expect(onlyTrimmed(whole, bad)).toBe(false);
    const { name: _, ...rest } = usual; expect(onlyTrimmed(whole, font(rest))).toBe(false);
  });
});

describe('black-and-white pictures', () => {
  it('come back from JBIG2 exactly, whatever is on them', () => {
    let seed = 9; const chance = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (const [w, h, share] of [[1, 1, 1], [9, 5, 0.5], [64, 40, 0.5], [333, 200, 0.02], [200, 90, 0], [77, 50, 1]]) {
      const p = bilevel(w, h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (chance() < share) p.data[y * p.stride + (x >> 3)] |= 128 >> (x & 7);
      const back = decodeJbig2(encodeJbig2(p)); expect([back.width, back.height]).toEqual([w, h]); expect(back.data).toEqual(p.data);
    }
  });
  /** Packs by the simplest rules of the fax standard, written out from its tables by hand: every row as its difference from the one above. */
  it('are read from fax packing', () => {
    // 8 pixels wide. Row 1: 3 white, 2 black, 3 white, as runs. Row 2: the same. Row 3: the black part starts one pixel later. Row 4: all white.
    const bits = '001' + '1000' + '11' + '1' + '1' + '1' + '1' + '011' + '1' + '1' + '0001' + '1' + '000000000001000000000001', data = Uint8Array.from(bits.padEnd(Math.ceil(bits.length / 8) * 8, '0').match(/.{8}/g)!, (b) => parseInt(b, 2));
    expect([...decodeFax(data, 8, 4)!.data]).toEqual([0b00011000, 0b00011000, 0b00001000, 0]);
    expect(decodeFax(data.subarray(0, 2), 8, 4)).toBeUndefined(); expect(decodeFax(bytes(100), 64, 64)).toBeUndefined();
  });
});

describe('rows of a picture', () => {
  it('are filtered the way PNG readers expect', () => {
    const w = 37, h = 11, rgb = bytes(w * h * 3, 3).map((v, i) => (i % 5 ? (i * 3) & 255 : v)), png = writePng({ width: w, height: h, bits: 8, colour: 2, interlaced: false, animated: false, chunks: [], location: false }, 2, filterRows(rgb, w * 3, h, 3));
    const chunks = [...Array(1)].map(() => ({ type: 'IDAT', data: png.subarray(33 + 8, png.length - 12 - 4) })), ihdr = { type: 'IHDR', data: png.subarray(16, 29) };
    const back = decodePng({ width: w, height: h, bits: 8, colour: 2, interlaced: false, animated: false, chunks: [ihdr, ...chunks], location: false })!; expect(rgb.every((v, i) => back[Math.floor(i / 3) * 4 + (i % 3)] === v)).toBe(true);
  });
});

describe('packing a PDF again', () => {
  const make = (objects: Record<string, PdfObject>, data: Record<string, Uint8Array>, size: Record<string, number>): Doc => ({ version: '1.7', maxId: 20, objects: new Map(Object.entries(objects)), trailer: { '/Root': '1 0 R' }, data: (r) => data[r], size: (r) => size[r] ?? 0, stored: new Map(Object.keys(size).map((r) => [r, { filter: '/FlateDecode', parms: undefined }])) });
  const picture = (more: Dict = {}): PdfObject => ({ stream: { dict: { '/Subtype': '/Image', '/Width': 40, '/Height': 50, '/BitsPerComponent': 8, '/ColorSpace': '/DeviceGray', ...more } } });
  it('keeps one copy of a picture and its mask, and points every page at it', () => {
    const d = bytes(2000), m = bytes(2000, 5), doc = make({ '1 0 R': { value: { '/A': '2 0 R', '/B': ['3 0 R'] } }, '2 0 R': picture({ '/SMask': '4 0 R' }), '3 0 R': picture({ '/SMask': '5 0 R' }), '4 0 R': picture(), '5 0 R': picture() }, { '2 0 R': d, '3 0 R': d.slice(), '4 0 R': m, '5 0 R': m.slice() }, {});
    const out = repack(doc, '', () => false); expect([...out.alias]).toEqual([['5 0 R', '4 0 R'], ['3 0 R', '2 0 R']]); expect(out.doc.objects.get('1 0 R')!.value).toEqual({ '/A': '2 0 R', '/B': ['2 0 R'] }); expect(doc.objects.get('1 0 R')!.value).toEqual({ '/A': '2 0 R', '/B': ['3 0 R'] });
  });
  it('does not merge pictures that only look alike', () => {
    const d = bytes(2000), doc = make({ '1 0 R': { value: { '/A': '2 0 R', '/B': '3 0 R' } }, '2 0 R': picture(), '3 0 R': picture({ '/Intent': '/Perceptual' }) }, { '2 0 R': d, '3 0 R': d.slice() }, {}); expect(repack(doc, '', () => false).alias.size).toBe(0);
  });
  it('leaves fonts alone that a form may use for new text', () => {
    const f = font({ ...usual, GPOS: bytes(5000, 7) }), objects: Record<string, PdfObject> = { '1 0 R': { value: { '/Type': '/Catalog' } }, '2 0 R': { value: { '/FontFile2': '3 0 R' } }, '3 0 R': { stream: { dict: { '/Length1': f.length } } }, '4 0 R': { value: { '/FontDescriptor': '2 0 R' } } }, run = () => repack(make(objects, { '3 0 R': f }, { '3 0 R': f.length }), '', () => false).counts.fonts;
    expect(run()).toBe(1); objects['1 0 R'] = { value: { '/AcroForm': { '/DR': { '/Font': { '/F1': '4 0 R' } } } } }; expect(run()).toBe(0);
  });
});

describe('streams packed in older ways', () => {
  const text = (t: string) => new TextEncoder().encode(t), how = (filter: string, more = {}) => [{ filter, predictor: 1, colors: 1, bits: 8, columns: 1, early: true, ...more }], get = (b: Uint8Array, filter: string, more = {}) => new TextDecoder().decode(unpack(b, how(filter, more), 1e6));
  it('are read', () => {
    expect(get(text('87cUR D]i,"\nEbo7~>'), '/ASCII85Decode')).toBe('Hello World'); expect(get(text('48 65 6C6c 6F>'), '/ASCIIHexDecode')).toBe('Hello'); expect(get(Uint8Array.of(1, 72, 101, 255, 108, 0, 111, 128), '/RunLengthDecode')).toBe('Hello');
    expect([...unpack(Uint8Array.of(0x80, 0x0b, 0x60, 0x50, 0x22, 0x0c, 0x0c, 0x85, 0x01), how('/LZWDecode'), 1e6)]).toEqual([45, 45, 45, 45, 45, 65, 45, 45, 45, 66]); // the example in the PDF standard
    expect([...unpack(zlibSync(Uint8Array.of(1, 5, 1, 1, 2, 1, 1, 1)), how('/FlateDecode', { predictor: 12, columns: 3 }), 1e6)]).toEqual([5, 6, 7, 6, 7, 8]);
  });
  it('may be empty', () => { expect(unpack(new Uint8Array(0), how('/FlateDecode'), 1e6)).toHaveLength(0); });
  it('are refused when they are cut short or unpack to far too much', () => {
    const big = zlibSync(new Uint8Array(3e6)); expect(() => unpack(big, how('/FlateDecode'), 1e6)).toThrow('too much'); expect(() => unpack(zlibSync(bytes(5000)).subarray(0, 3000), how('/FlateDecode'), 1e6)).toThrow(); expect(() => unpack(text('4865'), how('/ASCIIHexDecode'), 1e6)).toThrow();
  });
});
