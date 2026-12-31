import { describe, expect, it } from 'vitest';
import { chooseCrops } from '../src/core/crops.ts';
import { encodeGif, mostChanged, parseGif, type Gif } from '../src/core/gif.ts';
import { parsePng, writePng } from '../src/core/png.ts';
import { compareDocs, pages, placements, type Dict, type Doc, type PdfObject } from '../src/core/pdf.ts';

/** Faults that the reviews of the first pull request found. */
const pdf = (objects: Record<string, PdfObject>, code: Record<string, string>): Doc => ({ version: '1.7', maxId: 20, objects: new Map(Object.entries(objects)), trailer: { '/Root': '1 0 R' }, data: (r) => (code[r] === undefined ? undefined : new TextEncoder().encode(code[r])) });
const form = (names: Dict): PdfObject => ({ stream: { dict: { '/Subtype': '/Form', '/Resources': { '/XObject': names } } } });
const page = (more: Dict = {}): Record<string, PdfObject> => ({ '1 0 R': { value: { '/Type': '/Catalog', '/Pages': '2 0 R' } }, '2 0 R': { value: { '/Kids': ['3 0 R'] } }, '3 0 R': { value: { '/Type': '/Page', '/MediaBox': [0, 0, 600, 800], '/Contents': '4 0 R', '/Resources': { '/XObject': { '/P': '5 0 R' } }, ...more } }, '4 0 R': { stream: { dict: {} } }, '5 0 R': { stream: { dict: { '/Subtype': '/Image' } } } });

describe('faults found in review', () => {
  it('always scores something, even in a flat picture', () => {
    const { search, check } = chooseCrops({ data: new Uint8ClampedArray(1600 * 1200 * 4).fill(120), width: 1600, height: 1200 });
    expect(search).toHaveLength(1); expect(check.length).toBeGreaterThan(0);
  });
  it('notices a picture that a stamp or a pattern uses as well', () => {
    const draw = { '4 0 R': 'q 100 0 0 100 0 0 cm /P Do Q' }, plain = pdf(page(), draw), a = new Set<string>(); expect(placements(plain, pages(plain), a)).toHaveLength(1); expect(a.size).toBe(0);
    const stamped = pdf({ ...page({ '/Annots': [{ '/Subtype': '/Stamp', '/AP': { '/N': '6 0 R' } }] }), '6 0 R': form({ '/Q': '5 0 R' }) }, draw), b = new Set<string>(); placements(stamped, pages(stamped), b); expect([...b]).toEqual(['5 0 R']);
  });
  it('gives up on forms that draw each other without end', () => {
    const o = page(), code: Record<string, string> = { '4 0 R': '/F Do' }; (o['3 0 R'].value as Dict)['/Resources'] = { '/XObject': { '/F': '10 0 R' } };
    for (let i = 10; i < 20; i++) { o[`${i} 0 R`] = form({ '/F': `${i + 1} 0 R` }); code[`${i} 0 R`] = '/F Do '.repeat(30); } o['20 0 R'] = form({}); code['20 0 R'] = '';
    const d = pdf(o, code); expect(() => placements(d, pages(d))).toThrow('too complex');
  });
  it('never repeats text from a PDF in its results', () => {
    const d = (v: string) => pdf({ '1 0 R': { value: { '/V': v } } }, {}); const { differences } = compareDocs(d('u:private words'), d('u:x'), new Map());
    expect(differences).toHaveLength(1); expect(differences[0]).not.toContain('private');
  });
  it('refuses a GIF that would unpack to too many pixels', () => {
    const w = 3000, h = 3000, indices = new Uint8Array(w * h), frame = { x: 0, y: 0, width: w, height: h, delay: 1, disposal: 1, interlaced: false, indices };
    const small = encodeGif({ width: w, height: h, background: 0, aspect: 0, extras: [], palette: new Uint8Array(12), frames: [frame] }), body = small.subarray(13 + 12, small.length - 1);
    const many = new Uint8Array(25 + body.length * 30); many.set(small.subarray(0, 25)); for (let i = 0; i < 30; i++) many.set(body, 25 + i * body.length);
    expect(() => parseGif(many)).toThrow('too large');
  }, 20_000);
  it('refuses a PNG whose own checksum does not match', () => {
    const good = writePng({ width: 4, height: 4, bits: 8, colour: 2, interlaced: false, animated: false, chunks: [], location: false }, 2, new Uint8Array(13 * 4)); expect(parsePng(good).width).toBe(4);
    const bad = good.slice(); bad[bad.length - 20] ^= 1; expect(() => parsePng(bad)).toThrow('Damaged PNG');
  });
  it('finds the one frame of a GIF that changed most', () => {
    const w = 64, h = 64, make = (odd: number): Gif => ({ width: w, height: h, background: 0, aspect: 0, extras: [], palette: new Uint8Array([0, 0, 0, 255, 255, 255, 99, 99, 99, 0, 0, 0]), frames: Array.from({ length: 6 }, (_, f) => ({ x: 0, y: 0, width: w, height: h, delay: 1, disposal: 1, interlaced: false, indices: new Uint8Array(w * h).map((_, i) => (f === 4 && i % w > 40 && i > w * 40 ? odd : 0)) })) });
    expect(mostChanged(make(1), make(2), 1)).toMatchObject([{ frame: 4, x: 48, y: 48 }]);
  });
});
