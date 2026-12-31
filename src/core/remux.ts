import { ascii, concat, u16, u32, u64, view, type Source } from './bytes.ts';
import { boxes, child, KINDS, path, type Box } from './isobmff.ts';

/**
 * Writes an MP4 or MOV again with a new picture track. Everything else is copied as it is: sound, subtitles, chapters,
 * timecodes, tags, dates and edits. So nothing is lost only because this app does not know it.
 */
export interface Chunk { at: number; length: number; /** Seconds from the start of the track. */ time: number; /** Its first sample and how many there are. */ first: number; count: number }
export interface Part { id: number; kind: string; codec: string; box: Box; scale: number; chunks: Chunk[]; bytes: number; samples: number; sizeOf(i: number): number;
  /** For the picture track: when each frame is shown, in the track's own units, in the order shown, and how long the last one stays. */
  shown: number[]; last: number }
export interface Layout { moov: Uint8Array; ftyp?: Uint8Array; parts: Part[]; /** Whole boxes from the end of the file that are neither pictures nor sound. */ rest: Uint8Array[]; /** How many bytes follow the last whole box. Some cameras keep data of their own there. They are the last piece of `rest`. */ stray: number }
/** A new picture track. `entry` describes it to players. Samples are in the order they were made. */
export interface Picture { id: number; entry: Uint8Array; sizes: number[]; keys: number[]; /** For each sample, which frame it is, counted in the order shown. */ frames: number[]; /** How many samples each chunk holds. */ counts: number[]; width: number; height: number; wasWidth: number; wasHeight: number }
export interface Changes { drop?: Set<number>; /** Leaves out places, cameras, names and everything else that is not needed to play the file. */ clean?: boolean; /** The date for a cleaned file whose own header has none, in seconds since 1904. */ date?: number }

const cat = (...parts: (Uint8Array | number[])[]) => concat(parts.map((p) => (p instanceof Uint8Array ? p : Uint8Array.from(p))));
const n32 = (...v: number[]) => { const b = new Uint8Array(v.length * 4), d = view(b); v.forEach((x, i) => d.setUint32(i * 4, x < 0 ? x + 2 ** 32 : x)); return b; };
/** The same for a list of any length. Handing a long table over as arguments fails after some 100,000 numbers. */
const list32 = (v: ArrayLike<number>) => { const b = new Uint8Array(v.length * 4), d = view(b); for (let i = 0; i < v.length; i++) d.setUint32(i * 4, v[i] < 0 ? v[i] + 2 ** 32 : v[i]); return b; };
const list64 = (v: number[]) => { const b = new Uint8Array(v.length * 8), d = view(b); for (let i = 0; i < v.length; i++) { d.setUint32(i * 8, Math.floor(v[i] / 2 ** 32)); d.setUint32(i * 8 + 4, v[i] % 2 ** 32); } return b; };
const n16 = (...v: number[]) => { const b = new Uint8Array(v.length * 2), d = view(b); v.forEach((x, i) => d.setUint16(i * 2, x)); return b; };
const n64 = (v: number) => n32(Math.floor(v / 2 ** 32), v % 2 ** 32);
const name = (t: string) => Uint8Array.from(t, (c) => c.charCodeAt(0));
export const box = (type: string, ...parts: (Uint8Array | number[])[]) => { const body = cat(...parts); return cat(n32(body.length + 8), name(type), body); };
/** A box as it stands in the file, header included. */
const whole = (b: Uint8Array, x: Box) => cat(n32(x.end - x.at + 8), name(x.type), b.subarray(x.at, x.end));

/** Some sound gives one size for all samples, and it is often wrong. The real one follows from the description, and can be less than a byte. */
function soundSize(b: Uint8Array, entry: Box, said: number): number {
  const version = u16(b, entry.at + 8), channels = u16(b, entry.at + 16), bits = u16(b, entry.at + 18), known = ['sowt', 'twos', 'lpcm', 'raw ', 'NONE', 'in24', 'in32', 'fl32', 'fl64', 'alaw', 'ulaw', 'ipcm', 'fpcm'].includes(entry.type);
  // Older QuickTime counts single moments of sound, also where they are packed in groups: so many moments take so many bytes.
  if (version === 1 && (known || said <= 4)) { const moments = u32(b, entry.at + 28), size = u32(b, entry.at + 36); if (moments && size) return size / moments; }
  if (version === 2 && known) return u32(b, entry.at + 56) || said;
  if (known) return (channels * (entry.type === 'alaw' || entry.type === 'ulaw' ? 8 : entry.type === 'in24' ? 24 : ['in32', 'fl32'].includes(entry.type) ? 32 : entry.type === 'fl64' ? 64 : bits)) / 8 || said;
  if (said <= 4) throw new Error('its sound is stored in an unusual way');
  return said;
}

/** Repeats of (how many, value) as one number per sample. */
function* runs(b: Uint8Array, x: Box, signed = false) { const d = view(b); for (let i = 0, n = u32(b, x.at + 4); i < n; i++) { const v = x.at + 12 + i * 8; for (let k = u32(b, v - 4); k > 0; k--) yield signed ? d.getInt32(v) : u32(b, v); } }

function part(b: Uint8Array, trak: Box, most: number): Part {
  const tkhd = child(b, trak, 'tkhd'), mdia = child(b, trak, 'mdia'), mdhd = child(b, mdia, 'mdhd'), hdlr = child(b, mdia, 'hdlr'), stbl = path(b, mdia, 'minf', 'stbl'), stsd = child(b, stbl, 'stsd');
  const stts = child(b, stbl, 'stts'), ctts = child(b, stbl, 'ctts'), stsc = child(b, stbl, 'stsc'), stsz = child(b, stbl, 'stsz'), stz2 = child(b, stbl, 'stz2'), stco = child(b, stbl, 'stco') ?? child(b, stbl, 'co64');
  if (!tkhd || !mdhd || !hdlr || !stsd || !stts || !stsc || !(stsz ?? stz2) || !stco) throw new Error('a track has no index');
  const handler = ascii(b, hdlr.at + 8, 4), entries = [...boxes(b, stsd.at + 8, stsd.end)], entry = entries[0], scale = u32(b, mdhd.at + (b[mdhd.at] === 1 ? 20 : 12));
  if (!entry || child(b, stbl, 'saio')) throw new Error('a track is stored in an unusual way');
  for (const r of path(b, mdia, 'minf', 'dinf', 'dref') ? boxes(b, path(b, mdia, 'minf', 'dinf', 'dref')!.at + 8, path(b, mdia, 'minf', 'dinf', 'dref')!.end) : []) if (!(b[r.at + 3] & 1)) throw new Error('part of it is in another file');
  const samples = u32(b, (stsz ?? stz2)!.at + 8), said = stsz ? u32(b, stsz.at + 4) : 0, fixed = said && handler === 'soun' ? soundSize(b, entry, said) : said, bits = stz2 ? b[stz2.at + 7] : 0;
  // A damaged or hostile file can claim billions of entries that it does not hold.
  const fits = (x: Box | undefined, bitsEach: number, head = 8) => !x || (u32(b, x.at + head - 4) * bitsEach) / 8 <= x.end - x.at - head;
  if (!(fits(stts, 64) && fits(ctts, 64) && fits(stsc, 96) && fits(stco, stco.type === 'co64' ? 64 : 32) && (fixed || fits(stsz, 32, 12)) && fits(stz2, bits, 12) && samples * fixed <= most && (!stz2 || [4, 8, 16].includes(bits)))) throw new Error('its index is damaged');
  const sizeOf = (i: number) => (fixed ? fixed : stsz ? u32(b, stsz.at + 12 + i * 4) : bits === 16 ? u16(b, stz2!.at + 12 + i * 2) : bits === 8 ? b[stz2!.at + 12 + i] : (b[stz2!.at + 12 + (i >> 1)] >> (i & 1 ? 0 : 4)) & 15);
  const chunks: Chunk[] = [], wide = stco.type === 'co64', count = u32(b, stco.at + 4), rules = u32(b, stsc.at + 4), rule = (i: number, k: number) => u32(b, stsc.at + 8 + i * 12 + k * 4);
  // How long each run of samples lasts, walked along with the chunks.
  let run = 0, left = u32(b, stts.at + 4) ? u32(b, stts.at + 8) : 0, ticks = 0, first = 0, bytes = 0; const steps = u32(b, stts.at + 4);
  for (let c = 0, r = 0; c < count && first < samples; c++) {
    while (r + 1 < rules && c + 1 >= rule(r + 1, 0)) r++;
    const n = Math.min(rule(r, 1), samples - first); let length = 0; if (fixed) length = Math.round(n * fixed); else for (let i = 0; i < n; i++) length += sizeOf(first + i);
    chunks.push({ at: wide ? u64(b, stco.at + 8 + c * 8) : u32(b, stco.at + 8 + c * 4), length, time: ticks / scale, first, count: n }); bytes += length; first += n;
    for (let need = n; need > 0 && run < steps;) { const take = Math.min(need, left); ticks += take * u32(b, stts.at + 12 + run * 8); need -= take; left -= take; if (!left && ++run < steps) left = u32(b, stts.at + 8 + run * 8); if (!take && !left) break; }
  }
  if (first < samples) throw new Error('its index is incomplete');
  const out: Part = { id: u32(b, tkhd.at + (b[tkhd.at] === 1 ? 20 : 12)), kind: KINDS[handler] ?? handler, codec: entry.type, box: trak, scale, chunks, bytes, samples, sizeOf, shown: [], last: 0 };
  if (handler === 'vide') {
    if (entries.length > 1) throw new Error('its picture changes format halfway');
    const later = ctts && runs(b, ctts, true); let t = 0; for (const d of runs(b, stts)) { if (out.shown.length >= samples) break; out.shown.push(t + ((later && (later.next().value as number | undefined)) || 0)); t += d; out.last = d; }
    // Plain numbers sort as numbers in a typed array.
    out.shown = [...Float64Array.from(out.shown).sort()];
  }
  return out;
}

/** Reads what is needed to copy a file. Says in the error why it cannot be done, and gives nothing for a file in many small parts. */
export async function readLayout(src: Source): Promise<Layout | undefined> {
  let at = 0, moov: Uint8Array | undefined, ftyp: Uint8Array | undefined; const rest: Uint8Array[] = [];
  while (at + 8 <= src.size) {
    const h = await src.read(at, 16), type = ascii(h, 4, 4); let size = u32(h, 0); if (size === 1) size = u64(h, 8); if (size === 0) size = src.size - at;
    if (size < 8 || at + size > src.size) break;
    if (['moov', 'ftyp'].includes(type) && size > (type === 'moov' ? 400e6 : 1e5)) throw new Error('its index is far too large');
    if (type === 'moov') moov = await src.read(at, size); else if (type === 'ftyp') ftyp = await src.read(at, size); else if (type === 'moof' || type === 'sidx') return;
    else if (!['mdat', 'free', 'skip', 'wide', 'pdin'].includes(type)) { if (type === 'meta' || size > 64e6) throw new Error('it holds extra data that points into the file'); rest.push(await src.read(at, size)); }
    at += size;
  }
  const stray = src.size - at; if (stray > 64e6) throw new Error('a large piece of other data follows the video'); if (stray) rest.push(await src.read(at, stray));
  if (!moov) throw new Error('it has no index'); const top = [...boxes(moov, 0, moov.length)][0]; if (!top) throw new Error('its index is damaged');
  if (child(moov, top, 'mvex')) return; if (child(moov, top, 'cmov')) throw new Error('its index is packed');
  // Items found through positions in the file would point to the wrong place afterwards.
  for (const holder of [top, child(moov, top, 'udta')]) { const m = child(moov, holder, 'meta'); if (m) for (const skip of [0, 4]) if (child(moov, { ...m, at: m.at + skip }, 'iloc')) throw new Error('it holds extra data that points into the file'); }
  const parts = [...boxes(moov, top.at, top.end)].filter((x) => x.type === 'trak').map((x) => part(moov!, x, src.size));
  // Many tables can point at the same few bytes. An honest file does not hold more than its own size.
  if (parts.reduce((n, p) => n + p.bytes, 0) > src.size) throw new Error('its index is damaged');
  for (const p of parts) for (const c of p.chunks) if (c.at + c.length > src.size) throw new Error('it is cut short');
  return { moov, ftyp, parts, rest, stray };
}

/** Timed text that a picture or sound track names as its chapters. */
const isChapters = (l: Layout, id: number) => l.parts.some((p) => { const chap = path(l.moov, p.box, 'tref', 'chap'); if (chap) for (let i = chap.at; i < chap.end; i += 4) if (u32(l.moov, i) === id) return true; return false; });
/** Tracks that may say where or with what a video was made: measurements, timecodes and subtitles, which some drones fill with their position. */
export const revealing = (l: Layout) => l.parts.filter((p) => !['video', 'audio'].includes(p.kind) && !isChapters(l, p.id));

/** Data that software puts inside the pictures themselves is overwritten in place, because camcorders keep their position there. Works on whole samples, one after the other. */
export function scrub(d: Uint8Array, hevc: boolean, lengthBytes = 4) {
  for (let at = 0; at + lengthBytes < d.length;) {
    let n = 0; for (let i = 0; i < lengthBytes; i++) n = n * 256 + d[at + i]; at += lengthBytes; if (n < 1 || at + n > d.length) return;
    const type = hevc ? (d[at] >> 1) & 63 : d[at] & 31, head = hevc ? 2 : 1;
    if (hevc ? type === 39 || type === 40 : type === 6) {
      let own = false;
      for (let i = at + head; i + 2 < at + n;) { let kind = 0, size = 0; while (d[i] === 255 && i < at + n) { kind += 255; i++; } kind += d[i++]; while (d[i] === 255 && i < at + n) { size += 255; i++; } size += d[i++]; own ||= kind === 5; for (let k = 0, zeros = 0; k < size && i < at + n; i++) { if (zeros >= 2 && d[i] === 3) { zeros = 0; continue; } zeros = d[i] ? 0 : zeros + 1; k++; } }
      // The kind of unit that exists only to take up room.
      if (own) { if (hevc) d[at] = (d[at] & 0x81) | (38 << 1); else d[at] = 12; d.fill(255, at + head, at + n); if (n > head) d[at + n - 1] = 0x80; }
    }
    at += n;
  }
}
/** JPEG pictures, as some cameras store them in a video: overwrites everything in front of a picture that does not help to show it. */
export function scrubJpeg(d: Uint8Array) {
  for (let at = 0; at + 4 < d.length;) {
    if (d[at] !== 255 || d[at + 1] !== 0xd8) { at++; continue; }
    for (at += 2; at + 4 <= d.length && d[at] === 255;) {
      if (d[at + 1] === 255) { at++; continue; } const mark = d[at + 1], size = u16(d, at + 2), says = ascii(d, at + 4, 4); if (mark === 0xd9 || mark === 0xd8) break;
      const needed = says === 'JFIF' || says === 'AVI1' || says === 'Adob' || says === 'ICC_' || (mark === 0xe1 && ascii(d, at + 8, 4) === 'mjpg');
      if (((mark >= 0xe0 && mark <= 0xef) || mark === 0xfe) && !needed) d.fill(0, at + 4, Math.min(d.length, at + 2 + size)); at += 2 + size; if (mark === 0xda) break;
    }
  }
}
/** MPEG-4 and MPEG-2 pictures: a marked stretch that holds whatever the software wanted to say. */
export function scrubMarked(d: Uint8Array) {
  const mark = (i: number) => !d[i] && !d[i + 1] && (d[i + 2] === 1 || (i + 2 < d.length && !d[i + 2]));
  for (let i = 0; i + 4 <= d.length;) { if (d[i] || d[i + 1] || d[i + 2] !== 1 || d[i + 3] !== 0xb2) { i++; continue; } for (i += 4; i < d.length && !mark(i); i++) d[i] = 0x20; }
}
/** How many bytes give the length of each piece of a picture, for the two formats that `scrub` knows. */
function unitLength(l: Layout, p: Part): { hevc: boolean; bytes: number } | undefined {
  const stsd = path(l.moov, p.box, 'mdia', 'minf', 'stbl', 'stsd'), e = stsd && [...boxes(l.moov, stsd.at + 8, stsd.end)][0]; if (!e) return;
  for (const x of boxes(l.moov, e.at + 78, e.end)) { if (x.type === 'avcC') return { hevc: false, bytes: (l.moov[x.at + 4] & 3) + 1 }; if (x.type === 'hvcC') return { hevc: true, bytes: (l.moov[x.at + 21] & 3) + 1 }; }
}
/** What takes private data out of the pictures of a track that is copied. Fails for a format this app cannot look into. */
export function scrubber(l: Layout, p: Part): ((d: Uint8Array) => void) | undefined {
  if (p.kind !== 'video') return; const u = unitLength(l, p); if (u) return (d) => scrub(d, u.hevc, u.bytes);
  if (['jpeg', 'mjpa', 'dmb1', 'AVDJ'].includes(p.codec)) return scrubJpeg; if (['mp4v', 'm2v1', 'mp2v', 'mpg2'].includes(p.codec)) return scrubMarked;
  if (['vp08', 'vp09', 'av01', 'png '].includes(p.codec)) return; throw new Error('this version cannot look inside the pictures of this file');
}

/** The description of a new picture track, taking over from the old one what still holds. */
export function describe(l: Layout, id: number, codec: 'avc' | 'hevc', setup: Uint8Array, width: number, height: number, redrawn: boolean, colour?: { primaries?: string | null; transfer?: string | null; matrix?: string | null; fullRange?: boolean | null }, wide = { num: 1, den: 1 }): Uint8Array {
  const p = l.parts.find((x) => x.id === id)!, stsd = path(l.moov, p.box, 'mdia', 'minf', 'stbl', 'stsd')!, e = [...boxes(l.moov, stsd.at + 8, stsd.end)][0], old = [...boxes(l.moov, e.at + 78, e.end)], keep = old.filter((x) => ['pasp', 'st3d', 'sv3d'].includes(x.type) || (x.type === 'colr' && !redrawn)), head = l.moov.slice(e.at, e.at + 78), d = view(head);
  d.setUint16(24, width); d.setUint16(26, height); head.fill(0, 42, 74);
  const code = (list: Record<string, number>, v?: string | null) => list[v ?? ''] ?? 2, mov = ascii(l.ftyp ?? new Uint8Array(12), 8, 4) === 'qt  ' || !l.ftyp;
  const colr = keep.some((x) => x.type === 'colr') || !colour?.primaries || !colour.transfer || !colour.matrix ? [] : [box('colr', name(mov ? 'nclc' : 'nclx'), n16(code({ bt709: 1, bt470bg: 5, smpte170m: 6, bt2020: 9, smpte432: 12 }, colour.primaries), code({ bt709: 1, smpte170m: 6, linear: 8, 'iec61966-2-1': 13 }, colour.transfer), code({ rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6, 'bt2020-ncl': 9 }, colour.matrix)), mov ? [] : [colour.fullRange ? 128 : 0])];
  // Some files say how wide a pixel is only inside the old pictures.
  const pasp = wide.num === wide.den || keep.some((x) => x.type === 'pasp') ? [] : [box('pasp', n32(wide.num, wide.den))];
  return box(codec === 'avc' ? 'avc1' : 'hvc1', head, box(codec === 'avc' ? 'avcC' : 'hvcC', setup), ...keep.map((x) => whole(l.moov, x)), ...colr, ...pasp);
}

/** (how many, value) for a list of numbers. */
const pack = (values: number[]) => { const out: number[] = []; for (const v of values) if (out.length && out[out.length - 1] === v) out[out.length - 2]++; else out.push(1, v); return out; };

/** The new index. `places` gives, per track, where each chunk was written, counted from the start of the data. */
function index(l: Layout, places: Map<number, number[]>, base: number, wide: boolean, picture: Picture | undefined, { drop = new Set(), clean = false, date }: Changes): Uint8Array {
  const b = l.moov, top = [...boxes(b, 0, b.length)][0], offsets = (id: number) => { const at = places.get(id)!; return wide ? box('co64', n32(0, at.length), list64(at.map((v) => v + base))) : box('stco', n32(0, at.length), list32(at.map((v) => v + base))); };
  const each = (x: Box, f: (c: Box) => Uint8Array | undefined, head = 0) => { const parts: Uint8Array[] = [b.subarray(x.at, x.at + head)]; for (const c of boxes(b, x.at + head, x.end)) if (!['free', 'skip', 'wide'].includes(c.type)) { const v = f(c); if (v) parts.push(v); } return box(x.type, ...parts); };
  /** Names of cameras hide in the names of handlers and encoders. */
  const plainHandler = (c: Box) => { const h = b.slice(c.at, c.at + 24); h.fill(0, 12, 24); return box('hdlr', h, [0]); };
  const plainEntries = (c: Box) => { const copy = b.slice(c.at, c.end); for (const e of boxes(copy, 8, copy.length)) {
    copy.fill(0, e.at + 42, e.at + 74);
    // HEVC may keep a note from the software here too: lists of units, each with its type and length.
    for (const x of boxes(copy, e.at + 78, e.end)) if (x.type === 'esds') scrubMarked(copy.subarray(x.at, x.end)); else if (x.type === 'hvcC') for (let i = x.at + 23, n = copy[x.at + 22]; n > 0 && i + 3 <= x.end; n--) { const type = copy[i] & 63; let units = u16(copy, i + 1); for (i += 3; units > 0 && i + 2 <= x.end; units--) { const size = u16(copy, i); if (type === 39 || type === 40) copy.fill(0x55, Math.min(x.end, i + 4), Math.min(x.end, i + 2 + size)); i += 2 + size; } }
  } return box('stsd', copy); };
  const track = (x: Box) => {
    const p = l.parts.find((q) => q.box.at === x.at)!; if (drop.has(p.id)) return; const mine = picture?.id === p.id ? picture : undefined;
    const kx = mine ? mine.width / mine.wasWidth : 1, ky = mine ? mine.height / mine.wasHeight : 1, resized = Math.abs(kx - 1) > 1e-9 || Math.abs(ky - 1) > 1e-9;
    const table = (s: Box) => mine ? mineTable(s, p, mine) : each(s, (c) => (c.type === 'stco' || c.type === 'co64' ? offsets(p.id) : c.type === 'stsd' && clean && p.kind === 'video' ? plainEntries(c) : whole(b, c)));
    return each(x, (c) => {
      if (clean && !['tkhd', 'edts', 'mdia', 'tref', 'tapt'].includes(c.type)) return;
      if (c.type === 'tapt' && resized) return;
      if (c.type === 'tkhd' && resized) {
        const t = b.slice(c.at, c.end), d = view(t), m = t[0] === 1 ? 52 : 40, sideways = Math.abs(d.getInt32(m + 4)) > Math.abs(d.getInt32(m)), w = u32(t, m + 36), h = u32(t, m + 40);
        d.setUint32(m + 36, Math.round(w * kx)); d.setUint32(m + 40, Math.round(h * ky));
        // A turned picture is moved back into view by its own old size.
        d.setInt32(m + 24, Math.round(d.getInt32(m + 24) * (sideways ? ky : kx))); d.setInt32(m + 28, Math.round(d.getInt32(m + 28) * (sideways ? kx : ky))); return box('tkhd', t);
      }
      if (c.type === 'tref') { const refs = [...boxes(b, c.at, c.end)].flatMap((r) => { const ids: number[] = []; for (let i = r.at; i + 4 <= r.end; i += 4) if (!drop.has(u32(b, i))) ids.push(u32(b, i)); return ids.length ? [box(r.type, list32(ids))] : []; }); return refs.length ? box('tref', ...refs) : undefined; }
      if (c.type === 'mdia') return each(c, (m) => (m.type === 'minf' ? each(m, (i) => (i.type === 'stbl' ? table(i) : i.type === 'hdlr' && clean ? plainHandler(i) : whole(b, i))) : m.type === 'hdlr' && clean ? plainHandler(m) : clean && !['mdhd', 'elng'].includes(m.type) ? undefined : whole(b, m)));
      return whole(b, c);
    });
  };
  const mineTable = (s: Box, p: Part, mine: Picture) => {
    // Every frame is shown at exactly the time it had. Only the order in which they are stored can be new.
    const order = [...Uint32Array.from(mine.frames).sort()], at = order.map((f) => p.shown[f]), shift = at[0], total = p.shown.at(-1)! + p.last;
    const steps = at.map((t, i) => (i + 1 < at.length ? at[i + 1] : total) - t), later = mine.frames.map((f, i) => p.shown[f] - (at[i] - shift)), sizes = mine.sizes, stsc: number[] = [];
    mine.counts.forEach((n, i) => { if (!i || n !== mine.counts[i - 1]) stsc.push(i + 1, n, 1); });
    const delays = pack(later), durations = pack(steps);
    return box(s.type, box('stsd', n32(0, 1), mine.entry), box('stts', n32(0, durations.length / 2), list32(durations)), ...(later.some((v) => v) ? [box('ctts', n32(later.some((v) => v < 0) ? 1 << 24 : 0, delays.length / 2), list32(delays))] : []),
      ...(mine.keys.length < sizes.length ? [box('stss', n32(0, mine.keys.length), list32(mine.keys.map((k) => k + 1)))] : []), box('stsz', n32(0, 0, sizes.length), list32(sizes)), box('stsc', n32(0, stsc.length / 3), list32(stsc)), offsets(p.id));
  };
  return each(top, (x) => {
    if (x.type === 'trak') return track(x);
    if (!clean) return whole(b, x);
    if (x.type === 'mvhd' && date) { const h = b.slice(x.at, x.end), long = h[0] === 1; if (long ? !u64(h, 4) : !u32(h, 4)) { if (long) h.set(n64(date), 4); else h.set(n32(date), 4); } return box('mvhd', h); }
    if (x.type === 'mvhd' || x.type === 'iods') return whole(b, x);
    // Chapter names are part of what is shown.
    const chapters = x.type === 'udta' && child(b, x, 'chpl'); return chapters ? box('udta', whole(b, chapters)) : undefined;
  });
}

/** Puts a file together around data that was written elsewhere. The index comes first, so that a player can start at once. */
export function frame(l: Layout, places: Map<number, number[]>, size: number, picture: Picture | undefined, changes: Changes): { head: Uint8Array<ArrayBuffer>; tail: Uint8Array<ArrayBuffer> } {
  const mov = !l.ftyp || ascii(l.ftyp, 8, 4) === 'qt  ', ftyp = changes.clean ? box('ftyp', name(mov ? 'qt  ' : 'isom'), n32(512), name(mov ? 'qt  ' : 'isomiso2mp41')) : l.ftyp ?? new Uint8Array(0);
  const big = size + 16 >= 2 ** 32, data = big ? cat(n32(1), name('mdat'), n64(size + 16)) : cat(n32(size + 8), name('mdat')), wide = size + l.moov.length * 2 + 1e6 + (picture?.sizes.length ?? 0) * 40 >= 2 ** 32;
  const before = ftyp.length + index(l, places, 0, wide, picture, changes).length + data.length;
  return { head: cat(ftyp, index(l, places, before, wide, picture, changes), data), tail: changes.clean ? new Uint8Array(0) : cat(...l.rest) };
}
