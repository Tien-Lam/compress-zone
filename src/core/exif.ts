import { view } from './bytes.ts';

export interface Exif { make?: string; model?: string; date?: string; orientation?: number; location: boolean }

/** Reads the few fields we report from a TIFF block, which is what Exif is. Never throws on damaged data. */
export function readExif(tiff: Uint8Array): Exif {
  const out: Exif = { location: false };
  try {
    const d = view(tiff), le = d.getUint16(0) === 0x4949;
    if (!le && d.getUint16(0) !== 0x4d4d) return out;
    const text = (at: number) => {
      const n = d.getUint32(at + 4, le), p = n > 4 ? d.getUint32(at + 8, le) : at + 8;
      return new TextDecoder().decode(tiff.subarray(p, p + n)).replace(/\0.*$/s, '').trim();
    };
    const walk = (ifd: number, tag: (id: number, at: number) => void) => {
      const n = d.getUint16(ifd, le);
      for (let i = 0; i < n; i++) tag(d.getUint16(ifd + 2 + i * 12, le), ifd + 2 + i * 12);
    };
    let gps = 0, sub = 0;
    walk(d.getUint32(4, le), (id, at) => {
      if (id === 0x10f) out.make = text(at);
      if (id === 0x110) out.model = text(at);
      if (id === 0x132) out.date = text(at);
      if (id === 0x112) out.orientation = d.getUint16(at + 8, le);
      if (id === 0x8825) gps = d.getUint32(at + 8, le);
      if (id === 0x8769) sub = d.getUint32(at + 8, le);
    });
    if (gps) walk(gps, (id, at) => {
      // Latitude with a real value. Cameras without a fix often write an empty GPS block.
      if (id !== 2) return;
      const p = d.getUint32(at + 8, le);
      for (let k = 0; k < 3; k++) if (d.getUint32(p + k * 8, le) !== 0) out.location = true;
    });
    if (sub) walk(sub, (id, at) => { if (id === 0x9003) out.date = text(at); });
  } catch { /* damaged Exif: report what was found */ }
  return out;
}
