import { unzlibSync, zlibSync } from 'fflate';
import type { Kind } from './inspect.ts';
import { ascii, concat, indexOf, view } from './bytes.ts';
import { followers, mpf, parseJpeg, type JpegInfo } from './jpeg.ts';
import { buildPng, parsePng } from './png.ts';
import { buildWebp, isWebpPicture, parseWebp } from './webp.ts';

/**
 * Removes location, camera and everything else that is not needed to show the picture, without touching a pixel.
 *
 * It works from a list of what may stay, not of what must go, so a private field nobody thought of goes too. The few
 * values that stay (dates, rotation, sizes, HDR numbers) are read, checked for their form and written afresh. It runs on
 * the file before any engine sees it, so no later fallback can bring the data back.
 */
export function removePrivate(kind: Kind, b: Uint8Array): { bytes: Uint8Array<ArrayBuffer>; leftOut: string[] } {
  if (kind === 'jpeg') return cleanJpeg(b);
  if (kind === 'png') return { bytes: cleanPng(b), leftOut: [] };
  if (kind === 'webp') return { bytes: cleanWebp(b), leftOut: [] };
  if (kind === 'gif') return { bytes: cleanGif(b), leftOut: [] };
  throw new Error('Location and camera data cannot be removed from this type yet');
}

/** A new Exif block holding only rotation, resolution, colour space and dates. Undefined when none of them is there. */
export function plainExif(tiff: Uint8Array): Uint8Array | undefined {
  const found = new Map<number, number | string | [number, number]>();
  try {
    const d = view(tiff), le = d.getUint16(0) === 0x4949; if (!le && d.getUint16(0) !== 0x4d4d) return;
    const walk = (ifd: number, seen: (id: number, at: number) => void) => { for (let i = 0, n = d.getUint16(ifd, le); i < n; i++) seen(d.getUint16(ifd + 2 + i * 12, le), ifd + 2 + i * 12); };
    const date = (id: number, at: number) => { const s = ascii(tiff, d.getUint32(at + 8, le), 19); if (/^\d{4}:\d\d:\d\d \d\d:\d\d:\d\d$/.test(s)) found.set(id, s); };
    const short = (id: number, at: number, ok: (v: number) => boolean) => { const v = d.getUint16(at + 8, le); if (ok(v)) found.set(id, v); };
    let sub = 0;
    // Rotation first, so that damage further on cannot lose it.
    walk(d.getUint32(4, le), (id, at) => { if (id === 0x112) short(id, at, (v) => v >= 1 && v <= 8); if (id === 0x8769) sub = d.getUint32(at + 8, le); });
    walk(d.getUint32(4, le), (id, at) => {
      if (id === 0x11a || id === 0x11b) { const p = d.getUint32(at + 8, le), v = Math.round(d.getUint32(p, le) / d.getUint32(p + 4, le)); if (v > 0 && v < 10000) found.set(id, [v, 1]); }
      if (id === 0x128) short(id, at, (v) => v >= 1 && v <= 3);
      if (id === 0x132) date(id, at);
    });
    if (sub) walk(sub, (id, at) => { if (id === 0x9003 || id === 0x9004) date(id, at); if (id === 0xa001) short(id, at, (v) => v === 1 || v === 2 || v === 0xffff); });
  } catch { /* damaged: what was found so far is kept */ }
  if (!found.size) return;
  const out = new Uint8Array(400), o = view(out); let end = 8;
  out.set([0x49, 0x49, 42, 0, 8, 0, 0, 0]); let shared: { value: number; at: number } | undefined;
  const write = (ids: number[], sub?: () => number) => {
    const n = ids.length + (sub ? 1 : 0), at = end; o.setUint16(at, n, true); end += 2 + n * 12 + 4;
    ids.forEach((id, i) => {
      const e = at + 2 + i * 12, v = found.get(id)!; o.setUint16(e, id, true);
      if (typeof v === 'number') { o.setUint16(e + 2, 3, true); o.setUint32(e + 4, 1, true); o.setUint16(e + 8, v, true); }
      else if (typeof v === 'string') { o.setUint16(e + 2, 2, true); o.setUint32(e + 4, 20, true); o.setUint32(e + 8, end, true); for (let k = 0; k < 19; k++) out[end + k] = v.charCodeAt(k); end += 20; }
      else if (shared?.value === v[0]) { o.setUint16(e + 2, 5, true); o.setUint32(e + 4, 1, true); o.setUint32(e + 8, shared.at, true); }
      else { shared = { value: v[0], at: end }; o.setUint16(e + 2, 5, true); o.setUint32(e + 4, 1, true); o.setUint32(e + 8, end, true); o.setUint32(end, v[0], true); o.setUint32(end + 4, v[1], true); end += 8; }
    });
    if (sub) { const e = at + 2 + ids.length * 12; o.setUint16(e, 0x8769, true); o.setUint16(e + 2, 4, true); o.setUint32(e + 4, 1, true); o.setUint32(e + 8, sub(), true); }
    return at;
  };
  const ids = [...found.keys()].sort((a, b) => a - b), later = ids.filter((i) => i > 0x8769);
  write(ids.filter((i) => i < 0x8769), later.length ? () => write(later) : undefined);
  return out.slice(0, end);
}

/** The numbers an HDR viewer needs, taken out of the source's XMP one by one and written into a new block. */
function hdrXmp(xmp: string, hasPictures: boolean): string | undefined {
  const number = /^(-?[\d.]+([eE][-+]?\d+)?|True|False)$/, attributes: string[] = [], inside: string[] = [], used: string[] = [];
  for (const [ns, uri] of [['hdrgm', 'http://ns.adobe.com/hdr-gain-map/1.0/'], ['HDRGainMap', 'http://ns.apple.com/HDRGainMap/1.0/']]) {
    let any = false;
    for (const m of xmp.matchAll(new RegExp(`\\s${ns}:(\\w{1,40})\\s*=\\s*["']([^"']{0,40})["']`, 'g'))) if (number.test(m[2])) { attributes.push(`${ns}:${m[1]}="${m[2]}"`); any = true; }
    for (const m of xmp.matchAll(new RegExp(`<${ns}:(\\w{1,40})>([^]{0,600}?)</${ns}:\\1>`, 'g'))) {
      const list = [...m[2].matchAll(/<rdf:li>\s*([^<]{1,40}?)\s*<\/rdf:li>/g)].map((x) => x[1]), one = m[2].trim();
      if (list.length && list.every((v) => number.test(v))) { inside.push(`<${ns}:${m[1]}><rdf:Seq>${list.map((v) => `<rdf:li>${v}</rdf:li>`).join('')}</rdf:Seq></${ns}:${m[1]}>`); any = true; }
      else if (number.test(one)) { inside.push(`<${ns}:${m[1]}>${one}</${ns}:${m[1]}>`); any = true; }
    }
    if (any) used.push(`xmlns:${ns}="${uri}"`);
  }
  const type = /urn:com:apple:photo:20\d\d:aux:hdrgainmap/.exec(xmp)?.[0];
  if (type) { used.push('xmlns:apdi="http://ns.apple.com/pixeldatainfo/1.0/"'); inside.push(`<apdi:AuxiliaryImageType>${type}</apdi:AuxiliaryImageType>`); }
  if (!used.length) return;
  if (hasPictures) {
    const items = [...xmp.matchAll(/<Container:Item\b([^>]*)>/g)].map((m) => ({ what: /Item:Semantic\s*=\s*["'](\w+)["']/.exec(m[1])?.[1], length: /Item:Length\s*=\s*["'](\d+)["']/.exec(m[1])?.[1] })).filter((i) => i.what === 'Primary' || (i.what === 'GainMap' && i.length));
    if (items.length > 1) {
      used.push('xmlns:Container="http://ns.google.com/photos/1.0/container/"', 'xmlns:Item="http://ns.google.com/photos/1.0/container/item/"');
      inside.push(`<Container:Directory><rdf:Seq>${items.map((i) => `<rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="${i.what}" Item:Mime="image/jpeg"${i.length ? ` Item:Length="${i.length}"` : ''}/></rdf:li>`).join('')}</rdf:Seq></Container:Directory>`);
    }
  }
  return `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" ${[...used, ...attributes].join(' ')}>${inside.join('')}</rdf:Description></rdf:RDF></x:xmpmeta>`;
}

const XMP = 'http://ns.adobe.com/xap/1.0/\0', ISO = 'urn:iso:std:iso:ts:21496:-1';
const segment = (marker: number, head: string, data: Uint8Array) => { const h = new TextEncoder().encode(head), n = 2 + h.length + data.length; if (n > 65535) throw new Error('Too long'); return concat([new Uint8Array([0xff, marker, n >> 8, n & 255]), h, data]); };

/** One picture of a JPEG file, without what follows it. */
function cleanPicture(b: Uint8Array, info: JpegInfo, pictures: boolean): Uint8Array<ArrayBuffer> {
  const keep: Uint8Array[] = [], profile: Uint8Array[] = []; let exif = false, listed = false;
  for (const s of info.segments) {
    const whole = b.subarray(s.at, s.end), m = s.marker, starts = (t: string) => ascii(b, s.at + 4, t.length) === t;
    if ((m >= 0xc0 && m <= 0xcf) || (m >= 0xda && m <= 0xdf)) keep.push(whole);
    // The short header can hold a preview picture. Only its fixed part stays.
    else if (m === 0xe0 && starts('JFIF\0') && whole.length >= 18) { const h = whole.slice(0, 18); h.set([0, 16], 2); h.set([0, 0], 16); keep.push(h); }
    else if (m === 0xee && starts('Adobe') && whole.length === 16) keep.push(whole);
    else if (m === 0xe1 && starts('Exif\0\0') && !exif) { const x = plainExif(b.subarray(s.at + 10, s.end)); exif = true; if (x) keep.push(segment(0xe1, 'Exif\0\0', x)); }
    else if (m === 0xe1 && starts(XMP) && (pictures || info.hdr)) { const x = hdrXmp(new TextDecoder().decode(b.subarray(s.at + 4 + XMP.length, s.end)), pictures); if (x) keep.push(segment(0xe1, XMP, new TextEncoder().encode(x))); }
    else if (m === 0xe2 && starts('ICC_PROFILE\0')) profile[b[s.at + 16]] = b.subarray(s.at + 18, s.end);
    else if (m === 0xe2 && starts(ISO) && (pictures || info.hdr)) keep.push(whole);
    else if (m === 0xe2 && starts('MPF\0') && pictures && !listed) { keep.push(freshIndex(b, s)); listed = true; }
  }
  // A long profile is spread over several blocks.
  const icc = plainProfile(concat(profile.filter(Boolean))), parts = icc ? Math.ceil(icc.length / 65000) : 0, blocks = Array.from({ length: parts }, (_, i) => segment(0xe2, 'ICC_PROFILE\0', concat([new Uint8Array([i + 1, parts]), icc!.subarray(i * 65000, (i + 1) * 65000)])));
  const first = keep.findIndex((k) => k[1] < 0xe0 || k[1] > 0xef); keep.splice(first < 0 ? keep.length : first, 0, ...blocks);
  return concat([b.subarray(0, 2), ...keep, new Uint8Array([0xff, 0xd9])]);
}

/** The list of pictures in the file, written afresh with nothing but their kinds. Sizes and places are filled in later. */
function freshIndex(b: Uint8Array, s: { at: number; end: number; marker: number }): Uint8Array {
  const t = mpf(b, s)!, was = view(b), out = new Uint8Array(8 + 2 + 3 * 12 + 4 + t.count * 16), o = view(out); out.set([0x49, 0x49, 42, 0, 8, 0, 0, 0]); o.setUint16(8, 3, true);
  [[0xb000, 7, 4, 0x30303130], [0xb001, 4, 1, t.count], [0xb002, 7, t.count * 16, 50]].forEach(([id, type, n, v], i) => { const e = 10 + i * 12; o.setUint16(e, id, true); o.setUint16(e + 2, type, true); o.setUint32(e + 4, n, true); o.setUint32(e + 8, v, true); });
  for (let i = 0; i < t.count; i++) { o.setUint32(50 + i * 16, was.getUint32(t.table + i * 16, t.le), true); for (const k of [12, 14]) { const v = was.getUint16(t.table + i * 16 + k, t.le); o.setUint16(50 + i * 16 + k, v <= t.count ? v : 0, true); } }
  return segment(0xe2, 'MPF\0', out);
}

/** Parts of a colour profile that decide how colours look. The rest can name a monitor and its serial number. */
const COLOUR = /^([rgb]XYZ|[rgbk]TRC|wtpt|bkpt|chad|A2B[0-2]|B2A[0-2]|D2B[0-3]|B2D[0-3]|gamt|cicp|lumi|chrm|HDGM)$/;
/** The same colour profile without names, serial numbers or dates. Undefined when it is damaged: programs then ignore it anyway. */
export function plainProfile(b: Uint8Array): Uint8Array | undefined {
  try {
    if (b.length < 132 || ascii(b, 36, 4) !== 'acsp') return;
    const d = view(b), v4 = b[8] >= 4, tags: { name: string; at: number; size: number }[] = [];
    for (let i = 0, n = d.getUint32(128); i < n; i++) { const e = 132 + i * 12, t = { name: ascii(b, e, 4), at: d.getUint32(e + 4), size: d.getUint32(e + 8) }; if (t.at + t.size > b.length) return; if (COLOUR.test(t.name)) tags.push(t); }
    const word = (s: string) => { if (!v4) { const o = new Uint8Array(12 + s.length + 1 + 78); o.set(new TextEncoder().encode('desc')); view(o).setUint32(8, s.length + 1); o.set(new TextEncoder().encode(s), 12); return o; }
      const o = new Uint8Array(28 + s.length * 2), w = view(o); o.set(new TextEncoder().encode('mluc')); w.setUint32(8, 1); w.setUint32(12, 12); o.set(new TextEncoder().encode('enUS'), 16); w.setUint32(20, s.length * 2); w.setUint32(24, 28); for (let i = 0; i < s.length; i++) w.setUint16(28 + i * 2, s.charCodeAt(i)); return o; };
    const right = v4 ? word('None') : new TextEncoder().encode('text\0\0\0\0None\0');
    const all: { name: string; data: Uint8Array; from: string }[] = [{ name: 'desc', data: word('Colour profile'), from: 'a' }, { name: 'cprt', data: right, from: 'b' }, ...tags.map((t) => ({ name: t.name, data: b.subarray(t.at, t.at + t.size), from: `${t.at}:${t.size}` }))];
    const parts: Uint8Array[] = [], table = new Uint8Array(4 + all.length * 12), w = view(table), put = new Map<string, number>(); w.setUint32(0, all.length); let at = 128 + table.length;
    all.forEach(({ name, data, from }, i) => { let p = put.get(from); if (p === undefined) { p = at; put.set(from, p); const full = new Uint8Array(Math.ceil(data.length / 4) * 4); full.set(data); parts.push(full); at += full.length; } const e = 4 + i * 12; for (let k = 0; k < 4; k++) table[e + k] = name.charCodeAt(k); w.setUint32(e + 4, p); w.setUint32(e + 8, data.length); });
    // Kept from the header: version, class, colour spaces, signature, intent and white point.
    const head = new Uint8Array(128); head.set(b.subarray(8, 24), 8); head.set([7, 208, 0, 1, 0, 1], 24); head.set(b.subarray(36, 40), 36); head.set(b.subarray(64, 80), 64); view(head).setUint32(0, at);
    return concat([head, table, ...parts]);
  } catch { return; }
}

function cleanJpeg(b: Uint8Array): { bytes: Uint8Array<ArrayBuffer>; leftOut: string[] } {
  const info = parseJpeg(b), leftOut: string[] = [];
  if (info.motionPhoto) leftOut.push('the motion clip, because it can hold the location as well');
  const more = info.pictures > 1 ? morePictures(b, info) : undefined;
  if (more) {
    const main = cleanPicture(b, info, true), out = concat([main, ...more]), s = parseJpeg(main).segments.find((x) => x.marker === 0xe2 && ascii(main, x.at + 4, 4) === 'MPF\0')!, t = mpf(out, s)!, d = view(out);
    d.setUint32(t.table + 4, main.length, t.le); let at = main.length;
    more.forEach((p, i) => { const e = t.table + (i + 1) * 16; d.setUint32(e + 4, p.length, t.le); d.setUint32(e + 8, at - t.base, t.le); at += p.length; });
    const rest = info.trailing - more.reduce((n, p) => n + p.length, 0); if (!info.motionPhoto && rest > 64) leftOut.push(`data stored after the photo (${Math.max(1, Math.round(rest / 1000))} KB)`);
    if (info.hdr && info.exif?.make === 'Apple') leftOut.push('Apple’s brightness setting for HDR, so HDR may look a little different');
    return { bytes: out, leftOut };
  }
  leftOut.push(...followers({ ...info, motionPhoto: false, trailing: info.motionPhoto ? 0 : info.trailing }));
  return { bytes: cleanPicture(b, { ...info, hdr: undefined }, false), leftOut };
}
/** The other pictures in the file, each cleaned and filled up to its old length, because other parts of the file repeat that length. */
function morePictures(b: Uint8Array, info: JpegInfo): Uint8Array[] | undefined {
  try {
    const s = info.segments.find((x) => x.marker === 0xe2 && ascii(b, x.at + 4, 4) === 'MPF\0')!, t = mpf(b, s)!, d = view(b), out: Uint8Array[] = [];
    if (t.count > 16) return;
    for (let i = 1; i < t.count; i++) {
      const size = d.getUint32(t.table + i * 16 + 4, t.le), at = t.base + d.getUint32(t.table + i * 16 + 8, t.le), part = b.subarray(at, at + size), clean = cleanPicture(part, parseJpeg(part), false), full = new Uint8Array(size);
      if (clean.length > size) return;
      full.set(clean); out.push(full);
    }
    return out;
  } catch { return; }
}

const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'cICP', 'mDCV', 'cLLI', 'bKGD', 'hIST', 'pHYs', 'tIME', 'acTL', 'fcTL', 'fdAT']);
/** Chunks of a fixed size, so that nothing can ride along behind their values. */
const PNG_SIZE: Record<string, number> = { cHRM: 32, gAMA: 4, sBIT: 4, sRGB: 1, cICP: 4, mDCV: 24, cLLI: 8, bKGD: 6, pHYs: 9, tIME: 7, acTL: 8, fcTL: 26 };
function pngProfile(c: Uint8Array): Uint8Array | undefined { try { const p = plainProfile(unzlibSync(c.subarray(c.indexOf(0) + 2))); return p && concat([new TextEncoder().encode('icc\0\0'), zlibSync(p)]); } catch { return; } }
function cleanPng(b: Uint8Array): Uint8Array<ArrayBuffer> {
  return buildPng(parsePng(b).chunks.flatMap((c) => { if (c.type === 'eXIf') { const data = plainExif(c.data); return data ? [{ type: 'eXIf', data }] : []; } if (c.type === 'iCCP') { const data = pngProfile(c.data); return data ? [{ type: 'iCCP', data }] : []; } return PNG_KEEP.has(c.type) ? [{ type: c.type, data: c.data.subarray(0, PNG_SIZE[c.type]) }] : []; }));
}

function cleanWebp(b: Uint8Array): Uint8Array<ArrayBuffer> {
  const info = parseWebp(b), extras = info.chunks.flatMap((c) => { if (c.type === 'EXIF') { const data = plainExif(ascii(c.data, 0, 4) === 'Exif' ? c.data.subarray(6) : c.data); return data ? [{ type: 'EXIF', data }] : []; } if (c.type === 'ICCP') { const data = plainProfile(c.data); return data ? [{ type: 'ICCP', data }] : []; } return []; });
  return buildWebp(info, info.chunks.filter((c) => isWebpPicture(c.type)), extras);
}

/** Drops comments and every application block that does not affect how the animation looks. Picture data is copied as it is. */
function cleanGif(b: Uint8Array): Uint8Array<ArrayBuffer> {
  if (!/^GIF8[79]a$/.test(ascii(b, 0, 6))) throw new Error('Not a GIF');
  let at = 13 + (b[10] & 0x80 ? 3 * (2 << (b[10] & 7)) : 0); const parts = [b.subarray(0, at)];
  const blocks = () => { while (b[at]) at += b[at] + 1; at++; if (at > b.length) throw new Error('Damaged GIF'); };
  // Timing for the next picture. A text block uses one up as well, and no browser shows those.
  let control: Uint8Array | undefined;
  while (at < b.length && b[at] !== 0x3b) {
    const from = at;
    if (b[at] === 0x21) { const label = b[at + 1], app = ascii(b, at + 3, 11); at += 2; blocks(); if (label === 0xf9 && b[from + 2] === 4) control = concat([b.subarray(from, from + 7), new Uint8Array(1)]); if (label === 0x01) control = undefined;
      if (label === 0xff && /^(NETSCAPE2\.0|ANIMEXTS1\.0)$/.test(app) && b[from + 14] === 3 && b[from + 15] === 1) parts.push(concat([b.subarray(from, from + 18), new Uint8Array(1)])); }
    else if (b[at] === 0x2c) { at += 10 + (b[at + 9] & 0x80 ? 3 * (2 << (b[at + 9] & 7)) : 0) + 1; blocks(); if (control) parts.push(control); control = undefined; parts.push(b.subarray(from, at)); }
    else if (b[at] === 0) at++; else throw new Error('Damaged GIF');
  }
  return concat([...parts, new Uint8Array([0x3b])]);
}

/** Whether text written by a photo program mentions a place. Used only to tell people, never to decide what goes. */
export const mentionsPlace = (b: Uint8Array) => ['GPSLatitude', 'exif:GPS', 'photoshop:City', 'Iptc4xmpCore:Location'].some((t) => indexOf(b, t) >= 0);
