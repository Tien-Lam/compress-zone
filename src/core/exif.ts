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

const WIDTH = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
/**
 * A small copy of an Exif block for files that must fit a size limit. Camera, date, orientation, exposure and location stay;
 * the preview picture, the maker's private data and other large entries go. Undefined when the block is damaged.
 */
export function slimExif(tiff: Uint8Array): Uint8Array | undefined {
  try {
    const d = view(tiff), le = d.getUint16(0) === 0x4949; if (!le && d.getUint16(0) !== 0x4d4d) return undefined;
    const out = new Uint8Array(tiff.length * 2) /* lining entries up can make a tightly packed block a little longer */, o = view(out); let end = 8;
    out.set(tiff.subarray(0, 4)); o.setUint32(4, 8, le);
    const copy = (from: number): number => {
      const start = end, entries: number[] = [];
      for (let i = 0, n = d.getUint16(from, le); i < n; i++) {
        const at = from + 2 + i * 12, id = d.getUint16(at, le), bytes = (WIDTH[d.getUint16(at + 2, le)] ?? 0) * d.getUint32(at + 4, le);
        // Maker notes, padding and the interoperability block have no use without the rest of the original.
        if (bytes && bytes <= 512 && ![0x927c, 0xea1c, 0xea1d, 0xa005].includes(id)) entries.push(at);
      }
      end += 2 + entries.length * 12 + 4; o.setUint16(start, entries.length, le); o.setUint32(end - 4, 0, le);
      entries.forEach((at, i) => {
        const to = start + 2 + i * 12, id = d.getUint16(at, le), bytes = WIDTH[d.getUint16(at + 2, le)] * d.getUint32(at + 4, le);
        out.set(tiff.subarray(at, at + 12), to);
        if (id === 0x8769 || id === 0x8825) o.setUint32(to + 8, copy(d.getUint32(at + 8, le)), le);
        else if (bytes > 4) { const p = d.getUint32(at + 8, le); if (p + bytes > tiff.length) throw new Error('damaged'); end += end & 1; out.set(tiff.subarray(p, p + bytes), end); o.setUint32(to + 8, end, le); end += bytes; }
      });
      return start;
    };
    copy(d.getUint32(4, le));
    return out.slice(0, end);
  } catch { return undefined; }
}
