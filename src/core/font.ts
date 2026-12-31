import { ascii, u16, u32, view } from './bytes.ts';

/**
 * Parts of a TrueType font that lay out text or suit other uses. A PDF says where each letter goes, so its readers never open
 * these: the PDF standard (ISO 32000, 9.9) lists the parts they do use. Word and other programs embed them all the same, and
 * they are often the largest part of a text document. The name table stays, because it holds the copyright.
 */
export const UNUSED = new Set(['GPOS', 'GSUB', 'GDEF', 'DSIG', 'DSIH', 'BASE', 'JSTF', 'kern', 'hdmx', 'VDMX', 'LTSH', 'PCLT', 'MERG', 'TSIV', 'TSID', 'TSIJ', 'TSIP', 'TSIS', 'edt0', 'morx', 'mort', 'kerx', 'feat', 'trak', 'just', 'opbd', 'lcar', 'Zapf']);

interface Table { tag: string; at: number; length: number }
/** The parts of a plain TrueType font, or nothing when it is not one or its list of parts is damaged. */
function tables(b: Uint8Array): Table[] | undefined {
  if (b.length < 12 || ![0x00010000, 0x74727565].includes(u32(b, 0))) return;
  const n = u16(b, 4), out: Table[] = []; if (!n || 12 + n * 16 > b.length) return;
  for (let i = 0; i < n; i++) { const o = 12 + i * 16, t = { tag: ascii(b, o, 4), at: u32(b, o + 8), length: u32(b, o + 12) }; if (t.at + t.length > b.length || out.some((x) => x.tag === t.tag)) return; out.push(t); }
  return ['glyf', 'head', 'loca', 'maxp'].every((t) => out.some((x) => x.tag === t)) ? out : undefined;
}
const sum = (b: Uint8Array, from: number, length: number) => { let s = 0; for (let i = 0; i < length; i += 4) s = (s + (((b[from + i] ?? 0) << 24) | ((i + 1 < length ? b[from + i + 1] : 0) << 16) | ((i + 2 < length ? b[from + i + 2] : 0) << 8) | (i + 3 < length ? b[from + i + 3] : 0))) >>> 0; return s; };

/** The same font without the parts above. Every other part keeps its exact bytes. Nothing when there is nothing to leave out. */
export function trimFont(b: Uint8Array): Uint8Array<ArrayBuffer> | undefined {
  const all = tables(b), keep = all?.filter((t) => !UNUSED.has(t.tag)); if (!all || !keep || keep.length === all.length) return;
  const head = 12 + keep.length * 16, size = keep.reduce((n, t) => n + ((t.length + 3) & ~3), head), out = new Uint8Array(size), v = view(out);
  const power = Math.floor(Math.log2(keep.length)); v.setUint32(0, u32(b, 0)); v.setUint16(4, keep.length); v.setUint16(6, 16 << power); v.setUint16(8, power); v.setUint16(10, (keep.length - (1 << power)) * 16);
  let at = head;
  for (const [i, t] of keep.entries()) {
    const o = 12 + i * 16; for (let k = 0; k < 4; k++) out[o + k] = t.tag.charCodeAt(k);
    out.set(b.subarray(t.at, t.at + t.length), at); v.setUint32(o + 4, sum(out, at, t.length)); v.setUint32(o + 8, at); v.setUint32(o + 12, t.length); at += (t.length + 3) & ~3;
  }
  return out;
}

/** Whether `now` is `was` with nothing gone but unused parts, and nothing else different. */
export function onlyTrimmed(was: Uint8Array, now: Uint8Array): boolean {
  const a = tables(was), b = tables(now); if (!a || !b) return false;
  return b.every((t) => a.some((x) => x.tag === t.tag)) && a.every((t) => {
    const x = b.find((y) => y.tag === t.tag); if (!x) return UNUSED.has(t.tag); if (x.length !== t.length) return false;
    for (let i = 0; i < t.length; i++) if (was[t.at + i] !== now[x.at + i]) return false; return true;
  });
}
