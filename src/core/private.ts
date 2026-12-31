import type { Kind } from './inspect.ts';
import { ascii, concat, indexOf, view } from './bytes.ts';
import { mpf, parseJpeg, type JpegInfo } from './jpeg.ts';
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
  out.set([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
  const write = (ids: number[], sub?: () => number) => {
    const n = ids.length + (sub ? 1 : 0), at = end; o.setUint16(at, n, true); end += 2 + n * 12 + 4;
    ids.forEach((id, i) => {
      const e = at + 2 + i * 12, v = found.get(id)!; o.setUint16(e, id, true);
      if (typeof v === 'number') { o.setUint16(e + 2, 3, true); o.setUint32(e + 4, 1, true); o.setUint16(e + 8, v, true); }
      else if (typeof v === 'string') { o.setUint16(e + 2, 2, true); o.setUint32(e + 4, 20, true); o.setUint32(e + 8, end, true); for (let k = 0; k < 19; k++) out[end + k] = v.charCodeAt(k); end += 20; }
      else { o.setUint16(e + 2, 5, true); o.setUint32(e + 4, 1, true); o.setUint32(e + 8, end, true); o.setUint32(end, v[0], true); o.setUint32(end + 4, v[1], true); end += 8; }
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
  const keep: Uint8Array[] = []; let exif = false;
  for (const s of info.segments) {
    const whole = b.subarray(s.at, s.end), m = s.marker, starts = (t: string) => ascii(b, s.at + 4, t.length) === t;
    if ((m >= 0xc0 && m <= 0xcf) || (m >= 0xda && m <= 0xdf)) keep.push(whole);
    // The short header can hold a preview picture. Only its fixed part stays.
    else if (m === 0xe0 && starts('JFIF\0') && whole.length >= 18) { const h = whole.slice(0, 18); h.set([0, 16], 2); h.set([0, 0], 16); keep.push(h); }
    else if (m === 0xee && starts('Adobe') && whole.length === 16) keep.push(whole);
    else if (m === 0xe1 && starts('Exif\0\0') && !exif) { const x = plainExif(b.subarray(s.at + 10, s.end)); exif = true; if (x) keep.push(segment(0xe1, 'Exif\0\0', x)); }
    else if (m === 0xe1 && starts(XMP) && (pictures || info.hdr)) { const x = hdrXmp(new TextDecoder().decode(b.subarray(s.at + 4 + XMP.length, s.end)), pictures); if (x) keep.push(segment(0xe1, XMP, new TextEncoder().encode(x))); }
    else if (m === 0xe2 && (starts('ICC_PROFILE\0') || (starts(ISO) && (pictures || !!info.hdr)) || (pictures && starts('MPF\0')))) keep.push(whole);
  }
  return concat([b.subarray(0, 2), ...keep, new Uint8Array([0xff, 0xd9])]);
}

function cleanJpeg(b: Uint8Array): { bytes: Uint8Array<ArrayBuffer>; leftOut: string[] } {
  const info = parseJpeg(b), leftOut: string[] = [];
  if (info.motionPhoto) leftOut.push('the motion clip, because it can hold the location as well');
  const more = info.pictures > 1 ? morePictures(b, info) : undefined;
  if (more) {
    const main = cleanPicture(b, info, true), out = concat([main, ...more]), s = parseJpeg(main).segments.find((x) => x.marker === 0xe2 && ascii(main, x.at + 4, 4) === 'MPF\0')!, t = mpf(out, s)!, d = view(out);
    d.setUint32(t.table + 4, main.length, t.le); let at = main.length;
    more.forEach((p, i) => { const e = t.table + (i + 1) * 16; d.setUint32(e + 4, p.length, t.le); d.setUint32(e + 8, at - t.base, t.le); at += p.length; });
    return { bytes: out, leftOut };
  }
  if (info.hdr) leftOut.push('the HDR layer'); else if (info.pictures > 1) leftOut.push('the extra pictures in the file');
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
function cleanPng(b: Uint8Array): Uint8Array<ArrayBuffer> {
  return buildPng(parsePng(b).chunks.flatMap((c) => { if (c.type === 'eXIf') { const data = plainExif(c.data); return data ? [{ type: 'eXIf', data }] : []; } return PNG_KEEP.has(c.type) ? [c] : []; }));
}

function cleanWebp(b: Uint8Array): Uint8Array<ArrayBuffer> {
  const info = parseWebp(b), extras = info.chunks.flatMap((c) => { if (c.type === 'EXIF') { const data = plainExif(ascii(c.data, 0, 4) === 'Exif' ? c.data.subarray(6) : c.data); return data ? [{ type: 'EXIF', data }] : []; } return c.type === 'ICCP' ? [c] : []; });
  return buildWebp(info, info.chunks.filter((c) => isWebpPicture(c.type)), extras);
}

/** Drops comments and every application block that does not affect how the animation looks. Picture data is copied as it is. */
function cleanGif(b: Uint8Array): Uint8Array<ArrayBuffer> {
  if (!/^GIF8[79]a$/.test(ascii(b, 0, 6))) throw new Error('Not a GIF');
  let at = 13 + (b[10] & 0x80 ? 3 * (2 << (b[10] & 7)) : 0); const parts = [b.subarray(0, at)];
  const blocks = () => { while (b[at]) at += b[at] + 1; at++; if (at > b.length) throw new Error('Damaged GIF'); };
  while (at < b.length && b[at] !== 0x3b) {
    const from = at;
    if (b[at] === 0x21) { const label = b[at + 1], app = ascii(b, at + 3, 11); at += 2; blocks(); if (label === 0xf9 || label === 0x01 || (label === 0xff && /^(NETSCAPE2\.0|ANIMEXTS1\.0|ICCRGBG1012)$/.test(app))) parts.push(b.subarray(from, at)); }
    else if (b[at] === 0x2c) { at += 10 + (b[at + 9] & 0x80 ? 3 * (2 << (b[at + 9] & 7)) : 0) + 1; blocks(); parts.push(b.subarray(from, at)); }
    else if (b[at] === 0) at++; else throw new Error('Damaged GIF');
  }
  return concat([...parts, new Uint8Array([0x3b])]);
}

/** Whether text written by a photo program mentions a place. Used only to tell people, never to decide what goes. */
export const mentionsPlace = (b: Uint8Array) => ['GPSLatitude', 'exif:GPS', 'photoshop:City', 'Iptc4xmpCore:Location'].some((t) => indexOf(b, t) >= 0);
