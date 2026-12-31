import { zlibSync } from 'fflate';
import { bilevel, decodeFax, decodeJbig2, encodeJbig2, type Bilevel } from '../core/bilevel.ts';
import { same } from '../core/bytes.ts';
import { onlyTrimmed, trimFont } from '../core/font.ts';
import { dict, get, isDict, isRef, list, type Allowed, type Dict, type Doc, type PdfObject, type Value } from '../core/pdf.ts';
import { filterRows } from '../core/raster.ts';
import { settings } from '../settings.ts';
import { fingerprint } from './pixels.ts';
import type { Change } from '../core/update.ts';

/** Savings that change nothing anyone can see: the same data kept once and packed better, and font parts that no PDF reader opens left out. */
export interface Repacked { doc: Doc; changes: Map<string, Change>; allowed: Map<string, Allowed>; /** Where a stream that was kept twice now points. */ alias: Map<string, string>; /** Black-and-white pictures that were packed in a newer way. */ scans: Set<string>; counts: { merged: number; fonts: number; packed: number; scans: number } }

/** Streams that are only data. Two of them with the same content can be one. Forms and pages are left out: they have a place in the document. */
function plainData(doc: Doc): { fonts: Set<string>; profiles: Set<string> } {
  const fonts = new Set<string>(), profiles = new Set<string>();
  const visit = (v: Value | undefined) => {
    if (Array.isArray(v)) { if (v[0] === '/ICCBased' && isRef(v[1])) profiles.add(v[1]); for (const x of v) if (typeof x === 'object') visit(x); }
    else if (isDict(v)) for (const [k, x] of Object.entries(v)) { if (/^\/FontFile[23]?$/.test(k) && isRef(x)) fonts.add(x); else if (typeof x === 'object') visit(x); }
  };
  for (const o of doc.objects.values()) visit(o.stream ? o.stream.dict : o.value);
  return { fonts, profiles };
}

/** Points every use of a repeated picture, font, colour profile or description at one copy. */
function merge(doc: Doc, out: Repacked, late: () => boolean): Doc {
  const { fonts, profiles } = plainData(doc), objects = new Map(doc.objects);
  const swap = (v: Value): Value => {
    if (typeof v === 'string') return out.alias.get(v) ?? v;
    if (Array.isArray(v)) { const n = v.map(swap); return n.some((x, i) => x !== v[i]) ? n : v; }
    if (isDict(v)) { let changed = false; const n: Dict = {}; for (const [k, x] of Object.entries(v)) { n[k] = swap(x); if (n[k] !== x) changed = true; } return changed ? n : v; }
    return v;
  };
  // Pictures refer to their masks, so masks have to be one before the pictures can be. Three rounds are enough for that.
  for (let round = 0; round < 3; round++) {
    const seen = new Map<string, string[]>(); let found = 0;
    for (const [ref, o] of objects) {
      if (late()) break; if (!o.stream || out.alias.has(ref)) continue; const d = o.stream.dict;
      if (!(d['/Subtype'] === '/Image' || d['/Type'] === '/Metadata' || fonts.has(ref) || profiles.has(ref))) continue;
      const data = doc.data(ref); if (!data || data.length < 200 || doc.broken?.has(ref)) continue;
      const key = `${data.length} ${fingerprint(data)} ${JSON.stringify(d)}`, twin = seen.get(key)?.find((r) => same(doc.data(r)!, data));
      if (twin) { out.alias.set(ref, twin); found++; } else seen.set(key, [...(seen.get(key) ?? []), ref]);
    }
    if (!found) break;
    for (const [ref, o] of objects) {
      const was = o.stream ? o.stream.dict : o.value ?? null, now = swap(was); if (now === was) continue;
      const changed: PdfObject = o.stream ? { stream: { ...o.stream, dict: now as Dict } } : { value: now };
      objects.set(ref, changed); out.changes.set(ref, o.stream ? { dict: now as Dict } : { value: now });
    }
  }
  // A copy found in one round can be merged again in the next, once its mask has been.
  for (const [ref, to] of out.alias) { let end = to; while (out.alias.has(end)) end = out.alias.get(end)!; out.alias.set(ref, end); }
  for (const ref of out.alias.keys()) { objects.delete(ref); out.changes.delete(ref); }
  out.counts.merged = out.alias.size; return { ...doc, objects };
}

/** Rows of a picture that is stored without loss: bytes in a row, and bytes in a pixel. */
function rows(doc: Doc, d: Dict): { stride: number; bpp: number; height: number; colors: number; bits: number; width: number } | undefined {
  const cs = get(doc, d['/ColorSpace']), kind = Array.isArray(cs) ? get(doc, cs[0]) : cs, mask = get(doc, d['/ImageMask']) === true, width = Number(get(doc, d['/Width'])), height = Number(get(doc, d['/Height'])), bits = mask ? 1 : Number(get(doc, d['/BitsPerComponent']));
  const colors = mask ? 1 : kind === '/DeviceGray' || kind === '/CalGray' || kind === '/Indexed' || kind === '/Separation' ? 1 : kind === '/DeviceRGB' || kind === '/CalRGB' || kind === '/Lab' ? 3 : kind === '/DeviceCMYK' ? 4 : kind === '/ICCBased' ? Number(get(doc, dict(doc, (cs as Value[])[1])['/N'])) : 0;
  if (!colors || ![1, 2, 4, 8, 16].includes(bits) || !(width > 0 && height > 0)) return;
  return { stride: Math.ceil((width * colors * bits) / 8), bpp: Math.max(1, (colors * bits) >> 3), height, colors, bits, width };
}

/**
 * A black-and-white picture as JBIG2, which every PDF reader since 2001 knows. Fax packing, which most office scanners use, takes about
 * half as much again. A PDF counts black as 0 and JBIG2 as 1, so raw data is turned over on the way.
 */
function scan(doc: Doc, d: Dict, data: Uint8Array): Uint8Array<ArrayBuffer> | undefined {
  const mask = get(doc, d['/ImageMask']) === true, width = Number(get(doc, d['/Width'])), height = Number(get(doc, d['/Height'])), bits = get(doc, d['/BitsPerComponent']) ?? (mask ? 1 : undefined), filters = list(doc, d['/Filter']).map((f) => get(doc, f));
  if (bits !== 1 || !(width > 0 && height > 0) || width > 65535 || width * height > settings.pdf.maxScanPixels) return;
  let p: Bilevel | undefined, turn = true;
  if (!filters.length) { if (rows(doc, d)?.colors !== 1 || data.length !== ((width + 7) >> 3) * height) return; p = bilevel(width, height, data.slice()); }
  else {
    const m = dict(doc, list(doc, d['/DecodeParms'])[0]), v = (k: string) => get(doc, m[k]); if (filters.length > 1 || filters[0] !== '/CCITTFaxDecode' || !(Number(v('/K') ?? 0) < 0) || (v('/Columns') ?? 1728) !== width || (mask ? false : rows(doc, d)?.colors !== 1)) return;
    p = decodeFax(data, width, height, v('/EncodedByteAlign') === true); turn = v('/BlackIs1') === true;
  }
  if (!p) return; if (turn) for (let i = 0; i < p.data.length; i++) p.data[i] ^= 255;
  if (width & 7) for (let y = 1; y <= height; y++) p.data[y * p.stride - 1] &= 0xff00 >> (width & 7);
  const out = encodeJbig2(p), back = decodeJbig2(out); return back.width === width && back.height === height && same(back.data, p.data) ? out : undefined;
}

/** `newer` says that packing from after the first PDF standards may be used, which print shops can refuse. */
export function repack(source: Doc, pdfa: string, late: () => boolean, newer = true): Repacked {
  const out: Repacked = { doc: source, changes: new Map(), allowed: new Map(), alias: new Map(), scans: new Set(), counts: { merged: 0, fonts: 0, packed: 0, scans: 0 } };
  const doc = (out.doc = merge(source, out, late)), { fonts } = plainData(doc), form = new Set<string>();
  // Fonts of a form are used for text that is typed later, by programs that may lay it out themselves.
  const met = new Set<string>(), collect = (from: Value | undefined) => { const queue = [from]; while (queue.length) { const v = queue.pop(); if (isRef(v)) { if (fonts.has(v)) form.add(v); else if (!met.has(v)) { met.add(v); queue.push(get(doc, v)); } } else if (Array.isArray(v)) queue.push(...v); else if (isDict(v)) queue.push(...Object.values(v)); } };
  collect(dict(doc, dict(doc, dict(doc, doc.trailer['/Root'])['/AcroForm'])['/DR'])['/Font']); for (const o of doc.objects.values()) if (isDict(o.value) && o.value['/DR'] !== undefined) collect(dict(doc, o.value['/DR'])['/Font']);

  // The largest first, in case there is no time for all of them.
  const all = [...doc.objects].filter(([, o]) => o.stream).map(([ref]) => ({ ref, size: doc.size!(ref) })).sort((a, b) => b.size - a.size);
  for (const { ref, size } of all) {
    if (size < 100 || late()) break;
    const data = doc.data(ref), d = doc.objects.get(ref)!.stream!.dict; if (!data?.length || doc.broken?.has(ref)) continue;
    if (d['/Subtype'] === '/Image' && size > 200) {
      const less = newer ? scan(doc, d, data) : undefined, { '/DecodeParms': _, ...rest } = d;
      if (less && less.length < size * (1 - settings.pdf.minRepack)) { out.changes.set(ref, { dict: { ...rest, '/Filter': '/JBIG2Decode' }, data: less }); out.allowed.set(ref, { keys: [], ok: (_, now) => same(less, now) }); out.scans.add(ref); out.counts.scans++; continue; }
    }
    if (d['/Filter'] || !doc.stored?.has(ref) || /^\/(XRef|ObjStm)$/.test(String(d['/Type']))) continue;
    // The oldest PDF/A standard wants the description of a file to be readable without unpacking.
    if (d['/Type'] === '/Metadata' && pdfa === '1') continue;
    const enough = (n: number) => n < size * (1 - settings.pdf.minRepack) && n < size - 20;
    const put = (packed: Uint8Array, more: Dict = {}) => { out.changes.set(ref, { dict: { ...d, ...more, '/Filter': '/FlateDecode' }, data: packed }); };
    if (fonts.has(ref) && !form.has(ref) && d['/Length1'] !== undefined) {
      const less = trimFont(data);
      if (less) { const packed = zlibSync(less, { level: 9 }); if (packed.length < size) { put(packed, { '/Length1': less.length }); out.allowed.set(ref, { keys: ['/Length1'], ok: onlyTrimmed }); out.counts.fonts++; continue; } }
    }
    const r = d['/Subtype'] === '/Image' ? rows(doc, d) : undefined;
    if (r && r.stride * r.height <= data.length && r.stride * r.height <= settings.pdf.maxRepackBytes) {
      const parms = { '/DecodeParms': { '/Predictor': 15, '/Colors': r.colors, '/BitsPerComponent': r.bits, '/Columns': r.width } }, exact = data.length === r.stride * r.height;
      const plain = zlibSync(data, { level: 9 }), filtered = exact && r.bits >= 8 ? zlibSync(filterRows(data, r.stride, r.height, r.bpp), { level: 9 }) : undefined;
      const better = filtered && filtered.length < plain.length; if (enough((better ? filtered : plain).length)) { put(better ? filtered : plain, better ? parms : {}); out.counts.packed++; }
    } else if (data.length <= settings.pdf.maxRepackBytes) { const plain = zlibSync(data, { level: 9 }); if (enough(plain.length)) { put(plain); out.counts.packed++; } }
  }
  return out;
}
