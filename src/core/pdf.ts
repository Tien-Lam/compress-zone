import { settings } from '../settings.ts';
import { same } from './bytes.ts';
import { KNOWN, unpack, type Packing } from './unpack.ts';

/** qpdf's JSON form of a PDF: names as "/Name", references as "4 0 R", text as "u:..." and bytes as "b:...". */
export type Value = null | boolean | number | string | Value[] | { [k: string]: Value };
export type Dict = { [k: string]: Value };
export interface PdfObject { value?: Value; stream?: { dict: Dict; datafile?: string } }
/** How the file packs a stream that is shown unpacked. */
export interface Stored { filter: Value | undefined; parms: Value | undefined }
export interface Doc { version: string; maxId: number; objects: Map<string, PdfObject>; trailer: Dict; data(ref: string): Uint8Array | undefined; /** Bytes a stream takes in the file. */ size?(ref: string): number; stored?: Map<string, Stored>; broken?: Set<string> }

const REF = /^\d+ \d+ R$/;
export const isRef = (v: Value | undefined): v is string => typeof v === 'string' && REF.test(v);
export const isDict = (v: Value | undefined): v is Dict => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Reads qpdf's JSON, in which every stream is as the file has it. Streams packed in ways that lose nothing are shown unpacked: their
 * dictionary without the packing, and their data unpacked each time it is asked for, because all of it at once can be far too much.
 * One that cannot be unpacked is noted in `broken` the first time someone asks, and its data is then as the file has it.
 */
export function readDoc(json: string, file: (name: string) => Uint8Array, size = (name: string) => file(name).length): Doc {
  const [head, body] = (JSON.parse(json) as { qpdf: [{ pdfversion: string; maxobjectid: number }, Record<string, PdfObject>] }).qpdf, objects = new Map<string, PdfObject>(), stored = new Map<string, Stored>(), steps = new Map<string, Packing[]>(), broken = new Set<string>();
  for (const [k, o] of Object.entries(body)) if (k.startsWith('obj:')) objects.set(k.slice(4), o);
  const recent = new Map<string, Uint8Array>(); let kept = 0;
  const doc: Doc = { size: (ref) => { const name = objects.get(ref)?.stream?.datafile; return name === undefined ? 0 : size(name); }, version: head.pdfversion, maxId: head.maxobjectid, objects, stored, broken, trailer: (body.trailer as PdfObject).value as Dict,
    data: (ref) => {
      const name = objects.get(ref)?.stream?.datafile, had = recent.get(ref); if (name === undefined) return; if (had) return had;
      let d = file(name); const how = steps.get(ref); if (!how) return d;
      try { d = unpack(d, how, settings.pdf.maxStreamBytes); } catch { broken.add(ref); steps.delete(ref); return d; }
      if (d.length < 1e6) { if ((kept += d.length) > 30e6) { recent.clear(); kept = d.length; } recent.set(ref, d); } return d;
    } };
  for (const [ref, { stream }] of objects) if (stream?.datafile !== undefined) {
    const { '/Filter': filter, '/DecodeParms': parms, ...rest } = stream.dict, names = list(doc, filter).map((f) => String(get(doc, f))), more = list(doc, parms).map((p) => dict(doc, p));
    if (!names.every((f) => KNOWN.has(f))) continue;
    stored.set(ref, { filter, parms }); if (!names.length) continue;
    steps.set(ref, names.map((f, i) => step(doc, f, more[i] ?? {}))); stream.dict = rest;
  }
  return doc;
}
const step = (doc: Doc, filter: string, p: Dict): Packing => { const v = (k: string, usual: number) => Number(get(doc, p[k]) ?? usual); return { filter, predictor: v('/Predictor', 1), colors: v('/Colors', 1), bits: v('/BitsPerComponent', 8), columns: v('/Columns', 1), early: v('/EarlyChange', 1) !== 0 }; };
/** The JPEG file inside a picture, taken out of any packing around it, and the settings that go with it. Nothing when it is not a JPEG or its packing is damaged. */
export function jpegInside(doc: Doc, ref: string): { data: Uint8Array; parms?: Value } | undefined {
  const d = doc.objects.get(ref)?.stream?.dict ?? {}, filters = list(doc, d['/Filter']).map((f) => String(get(doc, f))), parms = list(doc, d['/DecodeParms']), data = doc.data(ref);
  if (!data || !['/DCTDecode', '/DCT'].includes(filters.at(-1) ?? '') || !filters.slice(0, -1).every((f) => KNOWN.has(f))) return;
  try { return { data: unpack(data, filters.slice(0, -1).map((f, i) => step(doc, f, dict(doc, parms[i]))), settings.pdf.maxStreamBytes), parms: parms.length === filters.length ? get(doc, parms.at(-1)) ?? undefined : undefined }; } catch { return; }
}
/** Follows references until something solid. */
export function get(doc: Doc, v: Value | undefined): Value | undefined {
  for (let i = 0; isRef(v) && i < 20; i++) { const o = doc.objects.get(v); v = o?.stream ? o.stream.dict : o?.value; }
  return v;
}
export const dict = (doc: Doc, v: Value | undefined): Dict => { const d = get(doc, v); return isDict(d) ? d : {}; };
export const list = (doc: Doc, v: Value | undefined): Value[] => { const a = get(doc, v); return Array.isArray(a) ? a : a === undefined || a === null ? [] : [a]; };

export interface Page { ref: string; dict: Dict; resources: Dict; box: number[]; rotate: number; unit: number }
export function pages(doc: Doc): Page[] {
  const out: Page[] = [], seen = new Set<string>();
  const walk = (ref: Value, from: { resources?: Value; box?: Value; crop?: Value; rotate?: Value }) => {
    if (!isRef(ref) || seen.has(ref)) return;
    seen.add(ref); const d = dict(doc, ref), now = { resources: d['/Resources'] ?? from.resources, box: d['/MediaBox'] ?? from.box, crop: d['/CropBox'] ?? from.crop, rotate: d['/Rotate'] ?? from.rotate };
    if (d['/Kids']) for (const k of list(doc, d['/Kids'])) walk(k, now);
    else out.push({ ref, dict: d, resources: dict(doc, now.resources), box: list(doc, now.crop ?? now.box).map((v) => Number(get(doc, v))), rotate: Number(get(doc, now.rotate) ?? 0), unit: Number(get(doc, d['/UserUnit']) ?? 1) });
  };
  walk(dict(doc, doc.trailer['/Root'])['/Pages'] ?? null, {});
  return out;
}

export type Matrix = [number, number, number, number, number, number];
const multiply = (m: Matrix, n: Matrix): Matrix => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];
export interface Placement { page: number; image: string; matrix: Matrix }

/** A name as the bytes the file has, one character for each. qpdf gives names as text, or after "n:" with the odd bytes written as #xx. */
const nameBytes = (k: string) => (k.startsWith('n:') ? k.slice(2).replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))) : /[^\0-\x7f]/.test(k) ? String.fromCharCode(...new TextEncoder().encode(k)) : k);

/**
 * Pictures that something other than the walked drawing commands refers to: a stamp, a pattern, a mask, a thumbnail.
 * How large those show it is not known, so such a picture must stay as it is. `walked` holds the name lists the walk used.
 */
function usedElsewhere(doc: Doc, walked: Set<Dict>): Set<string> {
  const out = new Set<string>(), image = (v: Value) => isRef(v) && doc.objects.get(v)?.stream?.dict['/Subtype'] === '/Image', held = new Set<Value>();
  // Something with drawing commands of its own can share its list of names with a page, so it is followed whatever the walk has seen.
  const holder = (v: Value | undefined, d = dict(doc, v)) => {
    const key = isRef(v) ? v : d; if (held.has(key)) return; held.add(key);
    if (d['/Resources'] !== undefined) { for (const x of Object.values(dict(doc, dict(doc, d['/Resources'])['/XObject']))) if (image(x)) out.add(x as string); else if (dict(doc, x)['/Subtype'] === '/Form') holder(x); return; }
    // Without a list of its own it uses that of whoever draws it, which can be any.
    let draws = false; const code = isRef(v) ? doc.data(v) : undefined; if (code) operators(code, (op) => { draws ||= op === 'Do'; });
    if (draws) for (const [ref, o] of doc.objects) if (o.stream?.dict['/Subtype'] === '/Image') out.add(ref);
  };
  const queue: Value[] = [doc.trailer]; for (const o of doc.objects.values()) queue.push(o.stream ? o.stream.dict : o.value ?? null);
  while (queue.length) {
    const v = queue.pop()!;
    if (Array.isArray(v)) for (const x of v) { if (image(x)) out.add(x as string); else if (typeof x === 'object') queue.push(x); }
    else if (isDict(v)) {
      for (const x of Object.values(dict(doc, v['/AP']))) if (isRef(x) && doc.objects.get(x)?.stream) holder(x); else for (const y of Object.values(dict(doc, x))) if (isRef(y)) holder(y);
      if (v['/Pattern'] !== undefined) for (const x of Object.values(dict(doc, v['/Pattern']))) if (isRef(x) && doc.objects.get(x)?.stream) holder(x);
      if (v['/Subtype'] === '/Type3') { if (v['/Resources'] !== undefined) holder(v); else for (const x of Object.values(dict(doc, v['/CharProcs']))) holder(x); }
      if (isRef(v['/G']) && (v['/S'] === '/Alpha' || v['/S'] === '/Luminosity')) holder(v['/G']);
      const known = walked.has(v) || v['/Type'] === '/OBJR'; for (const x of Object.values(v)) { if (image(x)) { if (!known) out.add(x as string); } else if (typeof x === 'object') queue.push(x); }
    }
  }
  return out;
}

/** Finds where every image is drawn by walking the drawing commands, into nested forms too. */
export function placements(doc: Doc, all: Page[], elsewhere = new Set<string>()): Placement[] {
  const walked = new Set<Dict>(), names = new Map<Dict, Map<string, Value>>(), unsure = (d: Dict) => { for (const x of Object.values(d)) if (isRef(x)) elsewhere.add(x); };
  const named = (d: Dict) => { let m = names.get(d); if (!m) names.set(d, (m = new Map(Object.entries(d).map(([k, v]) => [nameBytes(k), v])))); return m; };
  // Forms can draw each other, so a tiny file can ask for billions of steps.
  const out: Placement[] = []; let left = settings.pdf.maxDrawingBytes;
  all.forEach((page, index) => {
    const parts = list(doc, page.dict['/Contents']), refs = isRef(page.dict['/Contents']) && doc.objects.get(page.dict['/Contents'])?.stream ? [page.dict['/Contents']] : parts;
    const chunks: Uint8Array[] = []; for (const r of refs) if (isRef(r)) { const d = doc.data(r); if (d) chunks.push(d, new Uint8Array([10])); }
    const size = chunks.reduce((n, c) => n + c.length, 0), joined = new Uint8Array(size); let at = 0; for (const c of chunks) { joined.set(c, at); at += c.length; }
    draw(joined, page.resources, [1, 0, 0, 1, 0, 0], 0);
    function draw(code: Uint8Array, resources: Dict, start: Matrix, depth: number) {
      const xobjects = dict(doc, resources['/XObject']), lookup = named(xobjects); if (depth > 12) return unsure(xobjects);
      if ((left -= code.length + 50) < 0) throw new Error('This PDF is too complex for this version');
      walked.add(xobjects); let m = start; const stack: Matrix[] = [];
      operators(code, (op, args) => {
        if (op === 'q') stack.push(m);
        else if (op === 'Q') m = stack.pop() ?? m;
        else if (op === 'cm' && args.length >= 6) m = multiply(args.slice(-6).map(Number) as Matrix, m);
        else if (op === 'Do') {
          const ref = lookup.get(args.at(-1) ?? ''), o = isRef(ref) ? doc.objects.get(ref)?.stream : undefined;
          // A name that is not found may still be found by a PDF reader, so nothing it could mean is changed.
          if (!isRef(ref) || !o) { unsure(xobjects); unsure(dict(doc, page.resources['/XObject'])); return; }
          if (o.dict['/Subtype'] === '/Image') out.push({ page: index, image: ref, matrix: m });
          if (o.dict['/Subtype'] === '/Form') {
            const own = list(doc, o.dict['/Matrix']).map((v) => Number(get(doc, v))), inner = own.length === 6 ? multiply(own as Matrix, m) : m, code2 = doc.data(ref);
            if (code2) draw(code2, o.dict['/Resources'] ? dict(doc, o.dict['/Resources']) : resources, inner, depth + 1);
          }
        }
      });
    }
  });
  for (const ref of usedElsewhere(doc, walked)) elsewhere.add(ref);
  return out;
}

const SPACE = new Set([0, 9, 10, 12, 13, 32]), DELIMITER = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)));
/** Reads drawing commands. Only numbers and names are kept as arguments; that is all the walk above needs. */
export function operators(b: Uint8Array, visit: (op: string, args: string[]) => void) {
  let i = 0, args: string[] = [];
  const word = () => { const from = i; while (i < b.length && !SPACE.has(b[i]) && !DELIMITER.has(b[i])) i++; let s = ''; for (let k = from; k < i; k++) s += String.fromCharCode(b[k]); return s; };
  while (i < b.length) {
    const c = b[i];
    if (SPACE.has(c)) { i++; continue; }
    if (c === 37) { while (i < b.length && b[i] !== 10 && b[i] !== 13) i++; continue; }
    if (c === 40) { let depth = 0; do { if (b[i] === 92) i++; else if (b[i] === 40) depth++; else if (b[i] === 41) depth--; i++; } while (depth && i < b.length); continue; }
    if (c === 60) { if (b[i + 1] === 60) i += 2; else { while (i < b.length && b[i] !== 62) i++; i++; } continue; }
    if (c === 62 || c === 91 || c === 93 || c === 123 || c === 125 || c === 41) { i++; continue; }
    if (c === 47) { i++; args.push('/' + word().replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))); continue; }
    const w = word();
    if (/^[+-]?[\d.]/.test(w)) { args.push(w); continue; }
    if (w === 'ID') { // inline picture data: skip to an EI that stands alone
      i++; while (i < b.length && !(b[i] === 69 && b[i + 1] === 73 && SPACE.has(b[i - 1]) && (i + 2 >= b.length || SPACE.has(b[i + 2])))) i++;
      i += 2; args = []; continue;
    }
    visit(w, args); args = [];
  }
}

/** Dots per inch at which a placement shows an image, using the larger of the two directions. */
export const dpi = (p: Placement, width: number, height: number, unit = 1) => {
  const w = (Math.hypot(p.matrix[0], p.matrix[1]) * unit) / 72, h = (Math.hypot(p.matrix[2], p.matrix[3]) * unit) / 72;
  return w > 0 && h > 0 ? Math.min(width / w, height / h) : Infinity;
};

/** What a changed stream may differ in: these entries of its dictionary, and data that `ok` accepts. */
export interface Allowed { keys: string[]; ok(was: Uint8Array, now: Uint8Array): boolean }
const LAYOUT = new Set(['/Length', '/Filter', '/DecodeParms']);
/**
 * Walks both files together from the trailer and compares everything reachable: pages, text, form fields, links, tags,
 * bookmarks, attachments, language, fonts. Object numbers and stream packing may differ; content may not.
 * Streams in `changed` may differ in the ways given there. Returns the first differences, and where each of those streams went.
 */
export function compareDocs(a: Doc, b: Doc, changed: Map<string, Allowed>): { differences: string[]; moved: Map<string, string> } {
  const seen = new Map<string, string>(), differences: string[] = [], queue: [Value | undefined, Value | undefined, string][] = [], moved = new Map<string, string>();
  const note = (at: string, why: string) => { if (differences.length < 10) differences.push(`${at}: ${why}`); };
  const root = (d: Doc) => Object.fromEntries(Object.entries(d.trailer).filter(([k]) => ['/Root', '/Info'].includes(k)));
  queue.push([root(a), root(b), '']);
  while (queue.length) {
    const [x, y, at] = queue.pop()!;
    if (isRef(x)) {
      const ox = a.objects.get(x);
      if (!isRef(y)) { if (!ox || (ox.value === null && y === undefined)) continue; if (ox.stream) note(at, 'a stream became a plain value'); else queue.push([ox.value, y, at]); continue; }
      const was = seen.get(x);
      if (was !== undefined) { if (was !== y) note(at, 'two shared objects were split or merged'); continue; }
      seen.set(x, y); const oy = b.objects.get(y);
      if (!ox && !oy) continue;
      if (!ox?.stream !== !oy?.stream) { note(at, 'one side is a stream'); continue; }
      if (ox?.stream && oy?.stream) {
        const p = a.data(x), q = b.data(y), may = changed.get(x), skip = may ? new Set([...LAYOUT, ...may.keys]) : LAYOUT, strip = (d: Dict) => Object.fromEntries(Object.entries(d).filter(([k]) => !skip.has(k)));
        if (may) moved.set(x, y); else if (/^\/(XRef|ObjStm)$/.test(String(ox.stream.dict['/Type']))) continue;
        const packed = (d: Doc, r: string) => (d.broken?.has(r) ? JSON.stringify(d.stored?.get(r)) : ''); if (!p || !q || packed(a, x) !== packed(b, y) || !(may ? may.ok(p, q) : same(p, q))) note(at, 'stream data differs');
        queue.push([strip(ox.stream.dict), strip(oy.stream.dict), at]);
      } else queue.push([ox?.value, oy?.value, at]);
    } else if (isRef(y)) { const oy = b.objects.get(y); if (oy?.stream) note(at, 'a plain value became a stream'); else queue.push([x, oy?.value, at]); }
    else if (Array.isArray(x)) { if (!Array.isArray(y) || x.length !== y.length) note(at, 'lists differ'); else x.forEach((v, i) => queue.push([v, y[i], `${at}[${i}]`])); }
    else if (isDict(x)) { // qpdf notes the PDF version it needs under /Extensions, which changes nothing that is shown
      if (!isDict(y)) { note(at, 'dictionary lost'); continue; }
      for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if ((x[k] !== null || y[k] !== undefined) && !(at === '/Root' && k === '/Extensions')) queue.push([x[k], y[k], at + k]);
    } else if ((x ?? null) !== (y ?? null)) note(at, 'the value changed');
  }
  return { differences, moved };
}

/** Counts shown in results, so a person can see what was checked. */
export function summary(doc: Doc): Record<string, number | boolean | string> {
  const root = dict(doc, doc.trailer['/Root']), out: Record<string, number | boolean | string> = { pages: pages(doc).length, formFields: 0, links: 0, otherAnnotations: 0, tags: 0, bookmarks: 0, attachments: 0, signed: false, pdfa: '', pdfx: false };
  for (const o of doc.objects.values()) {
    const d = o.stream?.dict ?? o.value; if (!isDict(d)) continue;
    if (d['/ByteRange'] && d['/Contents']) out.signed = true;
    if (d['/Subtype'] === '/Link') (out.links as number)++; else if (d['/Subtype'] === '/Widget') (out.formFields as number)++; else if (d['/Type'] === '/Annot') (out.otherAnnotations as number)++;
    if (d['/S'] && d['/P'] && d['/K'] !== undefined) (out.tags as number)++;
    if (d['/Title'] !== undefined && d['/Parent']) (out.bookmarks as number)++;
    if (d['/Type'] === '/Filespec' || d['/EF']) (out.attachments as number)++;
  }
  out.pdfx = dict(doc, doc.trailer['/Info'])['/GTS_PDFXVersion'] !== undefined || list(doc, root['/OutputIntents']).some((x) => get(doc, dict(doc, x)['/S']) === '/GTS_PDFX');
  const meta = root['/Metadata'], xmp = isRef(meta) ? doc.data(meta) : undefined;
  if (xmp) out.pdfa = /pdfaid:part(?:>|=["'])\s*(\d)/.exec(new TextDecoder().decode(xmp))?.[1] ?? '';
  return out;
}
