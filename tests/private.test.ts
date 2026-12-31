import { describe, expect, it } from 'vitest';
import { concat, indexOf, view } from '../src/core/bytes.ts';
import { readExif } from '../src/core/exif.ts';
import { encodeGif, parseGif } from '../src/core/gif.ts';
import { parseJpeg, picturesResolve } from '../src/core/jpeg.ts';
import { buildPng, parsePng, writePng } from '../src/core/png.ts';
import { plainExif, plainProfile, removePrivate } from '../src/core/private.ts';
import { readLimit } from '../src/app/plan.ts';
import { buildWebp, dressWebp, parseWebp } from '../src/core/webp.ts';

const text = (s: string) => new TextEncoder().encode(s), le16 = (v: number) => [v & 255, v >> 8], le32 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, v >>> 24];
/** Exif with a camera, a date, a rotation, a serial number and a place. */
function exif(): Uint8Array {
  const body: number[] = [], at = 8 + 2 + 6 * 12 + 4, entry: number[] = [], put = (v: number[]) => { const p = at + body.length; body.push(...v); return p; };
  const str = (s: string) => [...text(s), 0], add = (id: number, type: number, n: number, value: number[]) => entry.push(...le16(id), ...le16(type), ...le32(n), ...value);
  add(0x10f, 2, 11, le32(put(str('SecretMake')))); add(0x112, 3, 1, [6, 0, 0, 0]); add(0x11a, 5, 1, le32(put([...le32(72), ...le32(1)]))); add(0x132, 2, 20, le32(put(str('2024:05:06 07:08:09'))));
  const sub = put([...le16(1), ...le16(0x9003), ...le16(2), ...le32(20), ...le32(0), ...le32(0)]), date = put(str('2024:05:06 07:08:09')); body.splice(sub - at + 10, 4, ...le32(date)); add(0x8769, 4, 1, le32(sub));
  const gps = put([...le16(1), ...le16(2), ...le16(5), ...le32(3), ...le32(0), ...le32(0)]), lat = put([48, 1, 51, 1, 30, 1].flatMap(le32)); body.splice(gps - at + 10, 4, ...le32(lat)); add(0x8825, 4, 1, le32(gps));
  return new Uint8Array([0x49, 0x49, 42, 0, 8, 0, 0, 0, ...le16(6), ...entry, ...le32(0), ...body]);
}
/** A tiny colour profile with a monitor's name in it. */
function profile(): Uint8Array {
  const b = new Uint8Array(132 + 24 + 40), d = view(b); d.setUint32(0, b.length); b[8] = 2; b.set(text('mntrRGB XYZ '), 12); b.set(text('acsp'), 36); b.set(text('Secr'), 48); d.setUint32(128, 2);
  b.set(text('rXYZ'), 132); d.setUint32(136, 156); d.setUint32(140, 20); b.set(text('mmod'), 144); d.setUint32(148, 176); d.setUint32(152, 20); b.set(text('XYZ '), 156); d.setUint32(164, 777); b.set(text('SecretSerial'), 176); return b;
}
const seg = (m: number, ...d: Uint8Array[]) => { const x = concat(d), n = x.length + 2; return concat([new Uint8Array([255, m, n >> 8, n & 255]), x]); };
const frame = () => [seg(0xdb, new Uint8Array(65).fill(4)), seg(0xc0, new Uint8Array([8, 0, 16, 0, 16, 1, 1, 0x11, 0])), concat([seg(0xda, new Uint8Array([1, 1, 0, 0, 63, 0])), new Uint8Array([1, 2, 3])])];
const jpeg = (...more: Uint8Array[]) => concat([new Uint8Array([255, 0xd8]), ...more, ...frame(), new Uint8Array([255, 0xd9])]);
const clean = (kind: Parameters<typeof removePrivate>[0], b: Uint8Array) => { const r = removePrivate(kind, b); for (const s of ['Secret', 'GPSLat', 'Paris']) expect(indexOf(r.bytes, s)).toBe(-1); return r; };

describe('removing location and camera data', () => {
  it('keeps rotation and date, and nothing about the place or camera', () => {
    expect(readExif(exif())).toMatchObject({ make: 'SecretMake', location: true, orientation: 6 });
    expect(readExif(plainExif(exif())!)).toEqual({ location: false, orientation: 6, date: '2024:05:06 07:08:09' });
  });
  it('keeps the rotation when the rest of the block is damaged', () => { const e = exif(); expect(readExif(plainExif(e.subarray(0, 8 + 2 + 6 * 12))!).orientation).toBe(6); });
  it('keeps the colours of a profile, not the name of the monitor', () => { const p = plainProfile(profile())!; expect(indexOf(p, 'Secr')).toBe(-1); expect(view(p).getUint32(0)).toBe(p.length); const at = indexOf(p, 'XYZ ', 200); expect(view(p).getUint32(at + 8)).toBe(777); expect(plainProfile(text('damaged'))).toBeUndefined(); });
  it('cleans a JPEG', () => {
    const b = jpeg(seg(0xe1, text('Exif\0\0'), exif()), seg(0xe1, text('http://ns.adobe.com/xap/1.0/\0<x exif:GPSLatitude="48,51N" photoshop:City="Paris"/>')), seg(0xed, text('Photoshop 3.0\0Paris')), seg(0xe5, text('Secret')), seg(0xfe, text('Secret'))), r = clean('jpeg', concat([b, text('Secret')]));
    const i = parseJpeg(r.bytes); expect(i.location).toBe(false); expect(i.exif?.orientation).toBe(6); expect(i.trailing).toBe(0); expect(i.segments.filter((s) => s.marker === 0xda)).toHaveLength(1);
  });
  it('keeps an HDR layer, cleans the picture that holds it, and drops the motion clip', () => {
    const inner = jpeg(seg(0xe1, text('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/" hdrgm:Version="1.0" hdrgm:GainMapMax="2.5" hdrgm:Note="Paris"/></rdf:RDF></x:xmpmeta>')), seg(0xe1, text('Exif\0\0'), exif()));
    const xmp = seg(0xe1, text(`http://ns.adobe.com/xap/1.0/\0<rdf:Description hdrgm:Version="1.0" GCamera:MotionPhoto="1" exif:GPSLatitude="48"><Container:Directory><rdf:Seq><rdf:li><Container:Item Item:Mime="image/jpeg" Item:Semantic="Primary"/></rdf:li><rdf:li><Container:Item Item:Semantic="GainMap" Item:Mime="image/jpeg" Item:Length="${inner.length}"/></rdf:li><rdf:li><Container:Item Item:Semantic="MotionPhoto" Item:Mime="video/mp4" Item:Length="99"/></rdf:li></rdf:Seq></Container:Directory></rdf:Description>`));
    const mpf = concat([text('MPF\0'), new Uint8Array([0x49, 0x49, 42, 0, 8, 0, 0, 0, ...le16(2), ...le16(0xb001), ...le16(4), ...le32(1), ...le32(2), ...le16(0xb002), ...le16(7), ...le32(32), ...le32(38), ...le32(0), ...new Uint8Array(32)])]);
    const b = jpeg(xmp, seg(0xe2, mpf)), at = indexOf(b, 'MPF\0') + 4, file = concat([b, inner, text('SecretMotionPhoto_Data')]), d = view(file); d.setUint32(at + 38 + 16 + 4, inner.length, true); d.setUint32(at + 38 + 16 + 8, b.length - at, true); d.setUint32(at + 38 + 4, b.length, true);
    expect(parseJpeg(file)).toMatchObject({ pictures: 2, hdr: 'gain map', motionPhoto: true }); expect(picturesResolve(file)).toBe(true);
    const r = clean('jpeg', file), i = parseJpeg(r.bytes); expect(i).toMatchObject({ pictures: 2, hdr: 'gain map', motionPhoto: false, location: false }); expect(picturesResolve(r.bytes)).toBe(true);
    expect(i.trailing).toBe(inner.length); expect(indexOf(r.bytes, `Item:Length="${inner.length}"`)).toBeGreaterThan(0); expect(indexOf(r.bytes, 'GainMapMax="2.5"')).toBeGreaterThan(0); expect(r.leftOut).toHaveLength(1);
  });
  it('cleans a PNG', () => {
    const rows = new Uint8Array(4 * 13), plain = parsePng(writePng({ width: 4, height: 4, chunks: [] } as never, 2, rows)), b = buildPng([plain.chunks[0], { type: 'eXIf', data: exif() }, { type: 'iTXt', data: text('XML:com.adobe.xmp\0\0\0\0\0Paris') }, { type: 'prVt', data: text('Secret') }, ...plain.chunks.slice(1)]);
    expect(parsePng(clean('png', b).bytes).chunks.map((c) => c.type)).toEqual(['IHDR', 'eXIf', 'IDAT', 'IEND']);
  });
  it('cleans a GIF and keeps its frames and loops', () => {
    const g = parseGif(encodeGif({ width: 8, height: 8, background: 0, aspect: 0, loops: 3, extras: [new Uint8Array([0x21, 0xfe, 6, ...text('Secret'), 0]), new Uint8Array([0x21, 0xff, 11, ...text('XMP DataXMP'), 5, ...text('Paris'), 0])], palette: new Uint8Array(12).fill(9), frames: [1, 2].map((v) => ({ x: 0, y: 0, width: 8, height: 8, delay: 5, disposal: 1, interlaced: false, indices: new Uint8Array(64).fill(v) })) }));
    expect(g.extras).toHaveLength(2); const after = parseGif(clean('gif', encodeGif(g)).bytes); expect(after).toMatchObject({ loops: 3, extras: [] }); expect(after.frames).toHaveLength(2);
  });
  it('cleans a WebP', () => {
    const picture = { type: 'VP8L', data: new Uint8Array([0x2f, 3, 0xc0, 0, 0, 7]) }, b = buildWebp({ width: 4, height: 4, alpha: false }, [picture], [{ type: 'ICCP', data: profile() }, { type: 'EXIF', data: exif() }, { type: 'XMP ', data: text('Paris') }]);
    const i = parseWebp(clean('webp', b).bytes); expect(i.chunks.map((c) => c.type)).toEqual(['VP8X', 'ICCP', 'VP8L', 'EXIF']); expect(i).toMatchObject({ width: 4, height: 4, lossless: true });
    expect(parseWebp(dressWebp(parseWebp(b), buildWebp({ width: 4, height: 4, alpha: false }, [picture], []))).chunks.map((c) => c.type)).toEqual(['VP8X', 'ICCP', 'VP8L', 'EXIF', 'XMP ']);
  });
});

describe('typed limits', () => {
  it('are read the way people write them', () => { for (const [t, v] of [['200', 200_000], ['1.5', 1500], ['1,5', 1500], ['1,000', 1_000_000], ['0,001', 1], ['500 KB', 500_000], ['2mb', 2e6], ['0', undefined], ['', undefined], ['-5', undefined], ['abc', undefined]] as const) expect(readLimit(t, 1000), t).toBe(v); });
});
