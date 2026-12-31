import { describe, expect, it } from 'vitest';
import { ascii, concat } from '../src/core/bytes.ts';
import { readExif, slimExif } from '../src/core/exif.ts';
import { attachTrailer, parseJpeg, picturesResolve, withSmallMetadata } from '../src/core/jpeg.ts';

/** The smallest thing that reads as a JPEG: a frame header, a scan and an end. */
const jpeg = (extra: number[][] = [], scan = [1, 2, 3]) => new Uint8Array([0xff, 0xd8, ...extra.flat(), 0xff, 0xc0, 0, 11, 8, 0, 16, 0, 24, 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, ...scan, 0xff, 0xd9]);
const segment = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
const text = (s: string) => [...s].map((c) => c.charCodeAt(0));

function withSecondPicture(padding: number) {
  const second = jpeg([], [9, 9]);
  const make = (offset: number) => {
    const entry = (size: number, at: number) => [0, 3, 0, 0, size >> 24, (size >> 16) & 255, (size >> 8) & 255, size & 255, 0, 0, at >> 8, at & 255, 0, 0, 0, 0];
    const table = [...entry(0, 0), ...entry(second.length, offset)], ifd = [0, 1, 0xb0, 2, 0, 7, 0, 0, 0, table.length, 0, 0, 0, 26, 0, 0, 0, 0];
    return jpeg([segment(0xe2, [...text('MPF\0'), 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, ...ifd, ...table])]);
  };
  const first = make(0), base = 2 + 4 + 4; // the index counts from its own header
  return concat([make(first.length + padding - base), new Uint8Array(padding), second]);
}

describe('pictures after the main one', () => {
  it('finds them, and keeps them reachable when the main picture changes size', () => {
    const file = withSecondPicture(5), info = parseJpeg(file);
    expect(info.pictures).toBe(2); expect(picturesResolve(file)).toBe(true);
    const main = file.slice(0, info.end), bigger = concat([main.subarray(0, 2), new Uint8Array(segment(0xfe, text('longer than before'))), main.subarray(2)]);
    const out = attachTrailer(file, info, bigger);
    expect(picturesResolve(out)).toBe(true);
    expect([...out.subarray(-info.trailing)]).toEqual([...file.subarray(-info.trailing)]);
  });
  it('notices when they are not where the index says', () => { const file = withSecondPicture(5); file[file.length - jpeg([], [9, 9]).length] = 0; expect(picturesResolve(file)).toBe(false); });
  it('refuses a file cut short', () => expect(() => parseJpeg(jpeg().slice(0, -4))).toThrow('Damaged'));
});

/** Exif with a camera name, orientation, a location and a large private maker note. */
function exif(): Uint8Array {
  const b = new Uint8Array(3000), d = new DataView(b.buffer); b.set([0x49, 0x49, 42, 0, 8]);
  const ifd = (at: number, entries: [number, number, number, number][], next = 0) => { d.setUint16(at, entries.length, true); entries.forEach(([id, type, count, value], i) => { const p = at + 2 + i * 12; d.setUint16(p, id, true); d.setUint16(p + 2, type, true); d.setUint32(p + 4, count, true); d.setUint32(p + 8, value, true); }); d.setUint32(at + 2 + entries.length * 12, next, true); };
  ifd(8, [[0x10f, 2, 8, 200], [0x112, 3, 1, 6], [0x8769, 4, 1, 100], [0x8825, 4, 1, 150]], 180);
  ifd(100, [[0x9003, 2, 20, 220], [0x927c, 7, 2000, 900]]);
  ifd(150, [[2, 5, 3, 260]]); ifd(180, [[0x201, 4, 1, 2950]]);
  b.set(text('Fairpho\0'), 200); b.set(text('2024:05:06 07:08:09\0'), 220);
  for (let i = 0; i < 3; i++) { d.setUint32(260 + i * 8, 48 + i, true); d.setUint32(264 + i * 8, 1, true); }
  return b;
}
describe('camera data under a size limit', () => {
  it('keeps camera, date, orientation and location, and drops the private block', () => {
    const slim = slimExif(exif())!;
    expect(slim.length).toBeLessThan(250);
    expect(readExif(slim)).toEqual({ make: 'Fairpho', orientation: 6, date: '2024:05:06 07:08:09', location: true });
  });
  it('copes with a block packed so tightly that lining it up makes it longer', () => {
    // Three texts of 5 bytes, one after the other: the second and third start on odd places.
    const b = new Uint8Array(14 + 36 + 15), d = new DataView(b.buffer); b.set(text('MM\0*')); d.setUint32(4, 8); d.setUint16(8, 3);
    [0x10f, 0x110, 0x131].forEach((id, i) => { const at = 10 + i * 12; d.setUint16(at, id); d.setUint16(at + 2, 2); d.setUint32(at + 4, 5); d.setUint32(at + 8, 50 + i * 5); b.set(text('Abcd\0'), 50 + i * 5); });
    expect(readExif(slimExif(b)!)).toMatchObject({ make: 'Abcd', model: 'Abcd' });
  });
  it('returns nothing for damaged data', () => { expect(slimExif(new Uint8Array(4))).toBeUndefined(); const b = exif(); b[8] = 255; b[9] = 255; expect(slimExif(b.slice(0, 400))).toBeUndefined(); });
  it('puts the small block in a JPEG that still reads', () => {
    const source = jpeg([segment(0xe1, [...text('Exif\0\0'), ...exif()]), segment(0xfe, text('comment'))]), out = withSmallMetadata(source, parseJpeg(source), jpeg());
    expect(parseJpeg(out)).toMatchObject({ width: 24, height: 16, location: true, exif: { make: 'Fairpho' } });
    expect(ascii(out, 6, 4)).toBe('Exif'); expect(out.length).toBeLessThan(source.length - 2000);
  });
});
