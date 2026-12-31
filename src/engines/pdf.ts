import { same as equal } from '../core/bytes.ts';
import { settings } from '../settings.ts';
import { chooseCrops, shrink, type Pixels } from '../core/crops.ts';
import { parseJpeg, withSmallMetadata } from '../core/jpeg.ts';
import { compareDocs, dict, dpi, get, isRef, jpegInside, list, pages, placements, summary, type Allowed, type Dict, type Doc, type Placement, type Value } from '../core/pdf.ts';
import { decodeJpeg, encodeWith, jpegEncoder, optimiseJpeg, searchQuality, subsampling } from './jpeg.ts';
import { damage, drawBlocks, openForDrawing, strayDamage, Stuck, type Blocks, type Drawable } from './pdf-render.ts';
import { NotLoaded } from './asset.ts';
import { hold, release } from './meter.ts';
import { fingerprint, Reference } from './pixels.ts';
import { repack } from './pdf-repack.ts';
import { openPdf, writePdf } from './qpdf.ts';
import type { Change } from '../core/update.ts';
import { finishLimit, grade, settle, startFor } from './settle.ts';
import type { Job, Result } from './types.ts';

interface Picture { ref: string; dict: Dict; width: number; height: number; channels: 1 | 3; kind: 'jpeg' | 'raw'; size: number; dpi: number; placed: Placement[] }
interface Replacement { dict: Dict; data: Uint8Array }
interface Made extends Replacement { width: number; height: number; score: number; quality: number }

/** How many colour channels a colour space has, for the kinds this version changes. */
function channels(doc: Doc, d: Dict): 1 | 3 | undefined {
  const cs = get(doc, d['/ColorSpace']);
  if (cs === '/DeviceRGB') return 3;
  if (cs === '/DeviceGray') return 1;
  if (!Array.isArray(cs)) return undefined;
  const kind = get(doc, cs[0]), n = kind === '/ICCBased' ? get(doc, dict(doc, cs[1])['/N']) : kind === '/CalRGB' ? 3 : kind === '/CalGray' ? 1 : 0;
  return n === 3 || n === 1 ? n : undefined;
}

/** The same for pictures that are only packed better, where print colours are fine too. */
const components = (doc: Doc, d: Dict): number | undefined => { const cs = get(doc, d['/ColorSpace']); return channels(doc, d) ?? (cs === '/DeviceCMYK' ? 4 : Array.isArray(cs) && get(doc, cs[0]) === '/ICCBased' ? Number(get(doc, dict(doc, cs[1])['/N'])) : undefined); };

/** The JPEG or raw pixels of an image, with outer filters undone. Undefined when this version leaves it alone. */
function imageData(doc: Doc, ref: string): { kind: 'jpeg' | 'raw'; data: Uint8Array; size: number } | undefined {
  const data = doc.data(ref); if (!data || doc.broken?.has(ref)) return undefined;
  if (!doc.objects.get(ref)!.stream!.dict['/Filter']) return { kind: 'raw', data, size: Infinity };
  const jpeg = jpegInside(doc, ref);
  // Colours stored without the usual transform and without saying so in the JPEG would come out wrong.
  return jpeg && Number(get(doc, dict(doc, jpeg.parms)['/ColorTransform']) ?? 1) !== 0 ? { kind: 'jpeg', data: jpeg.data, size: data.length } : undefined;
}

/** A colour mapping that maps every value to itself, which some programs write out although it is the usual one. */
const usualMapping = (doc: Doc, v: Value | undefined) => { const m = list(doc, v).map((x) => get(doc, x)); return m.every((x, i) => x === i % 2); };

function findPictures(doc: Doc, sizes: Map<string, number>, skipped: Record<string, number>, where: Map<string, Placement[]>): Picture[] {
  const all = pages(doc), masks = new Set<string>(), elsewhere = new Set<string>(), out: Picture[] = [], skip = (why: string) => { skipped[why] = (skipped[why] ?? 0) + 1; };
  for (const p of placements(doc, all, elsewhere)) where.set(p.image, [...(where.get(p.image) ?? []), p]);
  for (const o of doc.objects.values()) for (const k of ['/SMask', '/Mask']) { const m = o.stream?.dict[k]; if (isRef(m)) masks.add(m); }
  for (const [ref, o] of doc.objects) {
    const d = o.stream?.dict; if (d?.['/Subtype'] !== '/Image') continue;
    const placed = where.get(ref), width = Number(get(doc, d['/Width'])), height = Number(get(doc, d['/Height'])), n = channels(doc, d);
    if (masks.has(ref) || get(doc, d['/ImageMask']) === true) { skip('a mask'); continue; }
    // A separate mask has its own size, so the picture can change while its mask stays. Not so when the colours were mixed with a
    // background beforehand, when a colour stands for "see-through", or when the mask is inside the picture.
    const mask = d['/SMask'] ?? d['/Mask'];
    if (d['/SMaskInData'] || (mask !== undefined && (!isRef(mask) || !doc.objects.get(mask)?.stream || dict(doc, mask)['/Matte'] !== undefined))) { skip('has a mask that is tied to its pixels'); continue; }
    if (!usualMapping(doc, d['/Decode'])) { skip('has its own colour mapping'); continue; }
    if (width * height > settings.pdf.maxPicturePixels) { skip('too large to change safely'); continue; }
    if (!placed) { skip('not found drawn on a page'); continue; }
    if (elsewhere.has(ref)) { skip('also used outside the page itself, as in a stamp or a pattern'); continue; }
    if (get(doc, d['/BitsPerComponent']) !== 8 || !n) { skip('not 8-bit colour or grey'); continue; }
    let found: ReturnType<typeof imageData>; try { found = imageData(doc, ref); } catch { found = undefined; }
    if (!found) { skip('a format this version leaves alone'); continue; }
    if (found.kind === 'raw') { if (found.data.length < width * height * n) { skip('incomplete'); continue; } found.size = sizes.get(ref) ?? found.data.length; }
    else try { const i = parseJpeg(found.data); if (i.width !== width || i.height !== height || i.components !== n || i.bits !== 8) { skip('does not match its entry'); continue; } } catch { skip('damaged'); continue; }
    if (found.size < settings.pdf.minImageBytes) { skip('too small to matter'); continue; }
    const shown = Math.min(...placed.map((p) => dpi(p, width, height, all[p.page].unit)));
    out.push({ ref, dict: d, width, height, channels: n, kind: found.kind, size: found.size, dpi: shown, placed });
  }
  // The biggest pictures first, so a file that runs out of time still gets most of its saving.
  let room = settings.pdf.maxPixels;
  return out.sort((a, b) => b.size - a.size).filter((p) => { const fits = p.width * p.height <= room; if (fits) room -= p.width * p.height; else skip('over the limit for one PDF'); return fits; });
}

async function pixels(doc: Doc, p: Picture): Promise<{ pixels: Pixels; quality: number; subsample: number }> {
  const { data } = imageData(doc, p.ref)!;
  if (p.kind === 'jpeg') { const i = parseJpeg(data); return { pixels: await decodeJpeg(data), quality: i.quality, subsample: subsampling(i) }; }
  const n = p.width * p.height, out = new Uint8ClampedArray(n * 4);
  for (let i = 0, s = 0; i < n; i++, s += p.channels) { out[i * 4] = data[s]; out[i * 4 + 1] = data[p.channels === 3 ? s + 1 : s]; out[i * 4 + 2] = data[p.channels === 3 ? s + 2 : s]; out[i * 4 + 3] = 255; }
  return { pixels: { data: out, width: p.width, height: p.height }, quality: 95, subsample: 2 };
}

const jpegEntry = (from: Dict, width: number, height: number): Dict => { const d: Dict = { ...from, '/Width': width, '/Height': height, '/Filter': '/DCTDecode' }; delete d['/DecodeParms']; delete d['/Length']; return d; };
const replacement = (p: Picture, data: Uint8Array, width: number, height: number): Replacement => ({ dict: jpegEntry(p.dict, width, height), data });

/** Gives a photo made again what its camera wrote into it: date, place and camera, without previews. */
function dress(doc: Doc, p: Picture, m: Made | undefined): Made | undefined {
  if (!m || p.kind !== 'jpeg') return m; const { data } = imageData(doc, p.ref)!, info = parseJpeg(data); return info.exif ? { ...m, data: withSmallMetadata(data, info, m.data) } : m;
}

/** Whether pages look exactly the same in both files. A page of the original that will not draw says nothing. */
async function samePages(a: Uint8Array, b: Uint8Array, password: string | undefined, which: number[], late: () => boolean): Promise<boolean> {
  let x: Drawable | undefined, y: Drawable | undefined; hold(a.length + b.length);
  const unless = (e: unknown) => { if (e instanceof NotLoaded) throw e; return undefined; };
  try {
    x = await openForDrawing(a, password).catch(unless); if (!x) return true;
    for (const n of which) {
      const p = late() ? undefined : await drawBlocks(x, n).catch(unless); if (!p) continue;
      try { y ??= await openForDrawing(b, password); const q = await drawBlocks(y, n); if (p.data.length !== q.data.length || p.data.some((v, i) => Math.abs(v - q.data[i]) > 0.5)) return false; } catch (e) { unless(e); if (!(e instanceof Stuck)) return false; }
    }
    return true;
  } finally { await x?.close(); await y?.close(); release(a.length + b.length); }
}

/** Smallest version of one image that passes, at one size. */
async function remake(p: Picture, source: Pixels, quality: number, subsample: number, target: number, late: () => boolean, least?: number): Promise<Made | undefined> {
  const areas = chooseCrops(source), shape = { grey: p.channels === 1, subsample }, enc = await jpegEncoder(), search = await Reference.of(source, areas.search);
  try {
    let { quality: q, score: searched } = await searchQuality(source, search, enc, Math.min(quality, startFor(86, target)), target, shape, late, least);
    const check = areas.check === areas.search ? search : await Reference.of(source, areas.check);
    try {
      for (let attempt = 0; q && attempt < 2; attempt++) {
        const data = encodeWith(enc, source, { ...shape, quality: q });
        if (data.length > p.size * (1 - settings.pdf.minImageSaving)) return undefined;
        const score = check.score(await decodeJpeg(data));
        if (score >= target) return { ...replacement(p, data, source.width, source.height), width: source.width, height: source.height, score: least === undefined ? score : Math.min(score, searched), quality: q };
        q = Math.min(settings.image.maxQuality, Math.round(q + Math.max(settings.image.retryQualityStep, 1.2 * (target + 1 - score))));
      }
    } finally { if (check !== search) check.free(); }
  } finally { enc.stop(); search.free(); }
  return undefined;
}
const reduced = (p: Picture, to: number): [number, number] => [Math.max(1, Math.round((p.width * to) / p.dpi)), Math.max(1, Math.round((p.height * to) / p.dpi))];

export async function compressPdf(job: Job): Promise<Result> {
  const { bytes, options, progress } = job, detail: Record<string, unknown> = {}, time: Record<string, number> = {}, late = () => performance.now() > job.deadline;
  detail.time = time;
  const timed = async <T>(name: string, f: () => Promise<T>) => { const t = performance.now(); try { return await f(); } finally { time[name] = Math.round(performance.now() - t + (time[name] ?? 0)); } };
  if (bytes.length > settings.pdf.maxFileBytes) return { badge: 'Original kept', reason: 'This PDF is too large for this version', detail };
  progress('Reading the PDF');
  const source = await timed('read', () => openPdf(bytes, options.password)), facts = summary(source.doc);
  detail.facts = facts; if (source.messages.length) detail.warnings = source.messages.length;
  try {
    if (facts.signed) return { badge: 'Original kept', reason: 'This PDF is digitally signed, and any change would break the signature', detail };
    const skipped: Record<string, number> = {}, third = () => performance.now() > job.deadline - settings.pdf.limitMs / 3;
    progress('Packing what is there more tightly');
    const start = performance.now(); let tight = await timed('repack', async () => repack(source.doc, String(facts.pdfa), () => third() || performance.now() > start + settings.pdf.repackMs, !facts.pdfx)); detail.repacked = tight.counts;
    // Everything from here on works with the document in which repeated parts are one. The written file is compared with the original.
    const doc = tight.doc, where = new Map<string, Placement[]>(), sizes = new Map([...source.doc.objects.keys()].map((ref) => [ref, source.doc.size!(ref)])); for (const [ref, c] of tight.changes) if ('data' in c && c.data) sizes.set(ref, c.data.length);
    let complex = false; const found = await timed('find', async () => { try { return findPictures(doc, sizes, skipped, where); } catch { complex = true; where.clear(); return []; } });
    detail.skipped = skipped; detail.pictures = found.length; detail.megapixels = Math.round(found.reduce((n, p) => n + p.width * p.height, 0) / 1e5) / 10;
    detail.dpi = found.slice(0, 20).map((p) => Math.round(p.dpi));

    /** JPEG pictures whose data was only packed better: pixel for pixel the same. */
    const same = new Map<string, Replacement>();
    const write = (c: Map<string, Change>) => timed('write', () => writePdf(bytes, source.doc, new Map([...tight.changes, ...same, ...c]), !!facts.pdfa || !!facts.pdfx, options.password));
    /** Reads the written file again. Returns what is wrong with it as a whole, and which images do not match their entries. */
    const inspect = (out: Uint8Array, made: Map<string, Replacement>) => timed('structure', async () => {
      const again = await openPdf(out, options.password);
      try {
        const pictures = new Map([...same, ...made]), may = new Map<string, Allowed>(tight.allowed);
        for (const [ref, c] of pictures) may.set(ref, { keys: made.has(ref) ? ['/Width', '/Height'] : [], ok: (_, now) => equal(c.data, now) });
        for (const [twin, ref] of tight.alias) if (may.has(ref)) may.set(twin, may.get(ref)!);
        const { differences, moved } = compareDocs(source.doc, again.doc, may), wrong: string[] = [];
        if (again.protection !== source.protection) differences.push('The password protection changed');
        if (again.messages.length && !source.messages.length) differences.push(`New warning: ${again.messages[0]}`);
        for (const ref of pictures.keys()) {
          // A repeated picture may only be reachable by the name of its twin.
          const to = moved.get(ref) ?? [...tight.alias].flatMap(([twin, r]) => (r === ref && moved.has(twin) ? [moved.get(twin)!] : []))[0], d = to ? again.doc.objects.get(to)?.stream?.dict : undefined, data = to ? again.doc.data(to) : undefined;
          // Nothing in the document leads to it, so it was left out.
          if (!to && !made.has(ref)) continue;
          try { const i = parseJpeg(data!); if (i.width !== get(again.doc, d!['/Width']) || i.height !== get(again.doc, d!['/Height']) || i.components !== components(again.doc, d!) || i.bits !== get(again.doc, d!['/BitsPerComponent']) || get(again.doc, d!['/Filter']) !== '/DCTDecode' || d!['/DecodeParms']) wrong.push(ref); } catch { wrong.push(ref); }
        }
        return { differences, wrong };
      } finally { again.close(); }
    });
    /** Packs the JPEG pictures that are not replaced better, whatever their kind: no pixel changes, so masks and print colours do not matter. */
    const tighten = async (except: Map<string, unknown>) => {
      const all = [...doc.objects].flatMap(([ref, o]) => (o.stream?.dict['/Subtype'] === '/Image' && !except.has(ref) && !same.has(ref) ? [{ ref, d: o.stream.dict, size: sizes.get(ref) ?? 0 }] : [])).filter((p) => p.size >= settings.pdf.minImageBytes).sort((a, b) => b.size - a.size);
      for (const { ref, d, size } of all) {
        if (third()) { detail.outOfTime = Number(detail.outOfTime ?? 0) + 1; continue; }
        try {
          const found = imageData(doc, ref); if (found?.kind !== 'jpeg') continue;
          const i = parseJpeg(found.data); if (i.width * i.height > settings.pdf.maxPicturePixels || i.components !== components(doc, d) || i.width !== get(doc, d['/Width']) || i.height !== get(doc, d['/Height']) || i.bits !== get(doc, d['/BitsPerComponent'])) continue;
          const smaller = await timed('exact', () => optimiseJpeg(found.data)); if (smaller.length >= size) continue;
          if (fingerprint((await timed('verify', () => decodeJpeg(found.data))).data) === fingerprint((await timed('verify', () => decodeJpeg(smaller))).data)) same.set(ref, { dict: jpegEntry(d, i.width, i.height), data: smaller });
        } catch (e) { if (e instanceof NotLoaded) throw e; /* otherwise this picture stays as it is */ }
      }
    };
    /** The file with nothing changed that anyone can see. If it does not come out right, it is written again without repacking. */
    let drawn = false;
    const unchanged = async (): Promise<Uint8Array<ArrayBuffer> | undefined> => {
      for (;;) {
        let out: Uint8Array<ArrayBuffer> | undefined, differences: string[] = [], wrong: string[] = [];
        try { out = await write(new Map()); ({ differences, wrong } = await inspect(out, new Map())); } catch (e) { if (e instanceof NotLoaded) throw e; differences.push((e as Error).message); }
        if (out && !differences.length && !wrong.length) {
          // Each scan was read back and compared already. Drawing a few pages with another reader guards against both being wrong in the same way.
          const on = [...new Set([...tight.scans].flatMap((ref) => (where.get(ref) ?? []).map((p) => p.page)))].sort((a, b) => a - b), some = new Set([on[0], on[on.length >> 1], on.at(-1)!]);
          if (!on.length || drawn || await timed('draw scans', () => samePages(bytes, out, options.password, [...some], third))) { drawn = true; return out; }
          differences.push('A scan looks different');
        }
        detail.exactFailed = [...((detail.exactFailed as string[]) ?? []), ...differences, ...wrong]; if (!same.size && !tight.changes.size) return;
        same.clear(); tight = { ...tight, doc: source.doc, changes: new Map(), allowed: new Map(), alias: new Map(), scans: new Set(), counts: { merged: 0, fonts: 0, packed: 0, scans: 0 } }; detail.repacked = tight.counts;
      }
    };
    const text = complex ? 'Its pages are too complex for this version to change the photos on them' : found.length ? 'Already small' : Object.keys(skipped).length ? 'Its pictures are of a kind this version leaves alone' : 'There are no photos in this PDF to shrink';
    /** When packing alone saved a lot, there is nothing to excuse. */
    const why = (exact: Uint8Array | undefined, otherwise: string) => (exact && exact.length < bytes.length * (1 - settings.minExtraSaving) ? 'Made smaller without changing anything you can see' : otherwise);
    const broken = 'This file could not be rewritten safely';
    if (options.mode === 'exact' || (!found.length && options.mode !== 'limit')) {
      progress('Packing pictures without changing them'); await tighten(new Map());
      const exact = await unchanged(); return settle(bytes.length, exact, undefined, exact ? why(exact, text) : broken, detail, options.mode === 'exact');
    }

    /** Writes a set of new images, drops any that fail a check, and returns the file that is left. */
    const finish = async (made: Map<string, Made>): Promise<Uint8Array<ArrayBuffer> | undefined> => {
      if (!made.size) return undefined;
      if (options.fault) for (const m of made.values()) Object.assign(m.dict, { 'colour setting': { '/DecodeParms': { '/ColorTransform': 0 } }, inverted: { '/Decode': [1, 0, 1, 0, 1, 0] }, 'grey as colour': { '/ColorSpace': '/DeviceGray' } }[options.fault]);
      let out: Uint8Array<ArrayBuffer>; try { out = await write(made); } catch (e) { if (e instanceof NotLoaded) throw e; detail.structure = [(e as Error).message]; return undefined; } const first = await inspect(out, made); let dropped = options.fault ? [] : first.wrong;
      detail.entryFaults = first.wrong.length;
      if (first.differences.length && !options.fault) { detail.structure = first.differences; return undefined; }
      progress('Checking every changed page');
      const touched = new Map<number, Picture[]>(); for (const p of found) if (made.has(p.ref)) for (const n of new Set(p.placed.map((x) => x.page))) touched.set(n, [...(touched.get(n) ?? []), p]);
      const worst: number[] = [];
      await timed('render', async () => {
        hold(bytes.length + out.length); let a: Drawable | undefined, b: Drawable | undefined;
        const shut = async () => { await a?.close(); await b?.close(); a = b = undefined; };
        const draw = async (page: number): Promise<[Blocks, Blocks]> => { a ??= await openForDrawing(bytes, options.password); b ??= await openForDrawing(out, options.password); return [await drawBlocks(a, page), await drawBlocks(b, page)]; };
        try {
          for (const [page, on] of touched) {
            const again = async (e: unknown) => { if (!(e instanceof Stuck)) throw e; detail.stuck = [...((detail.stuck as string[]) ?? []), e.message]; await shut(); return undefined; };
            const drawn = late() ? undefined : (await draw(page).catch(again)) ?? (late() ? undefined : await draw(page).catch(again));
            if (!drawn) { dropped.push(...on.map((p) => p.ref)); detail.uncheckedPages = Number(detail.uncheckedPages ?? 0) + 1; continue; }
            const [before, after] = drawn;
            // A difference anywhere else means a picture is also shown in a way that was not found.
            const stray = strayDamage(before, after, on.flatMap((p) => p.placed.filter((x) => x.page === page).map((x) => x.matrix))); worst.push(stray); if (!(stray <= settings.pdf.damageLimit)) dropped.push(...on.map((p) => p.ref));
            for (const p of on) for (const x of p.placed) if (x.page === page) { const d = damage(before, after, x.matrix); worst.push(d); if (!(d <= settings.pdf.damageLimit)) dropped.push(p.ref); }
          }
        } finally { await shut(); release(bytes.length + out.length); }
      });
      detail.pagesChecked = touched.size; detail.damage = Math.max(0, ...worst); dropped = [...new Set(dropped)]; detail.putBack = dropped.length;
      if (dropped.length) {
        for (const ref of dropped) made.delete(ref);
        if (!made.size) return undefined;
        out = await write(made); const second = await inspect(out, made);
        if (second.differences.length || second.wrong.length) return undefined;
      }
      detail.changedPages = [...new Set(found.flatMap((p) => (made.has(p.ref) ? p.placed.map((x) => x.page + 1) : [])))].sort((a, b) => a - b).slice(0, 50);
      return out;
    };

    if (options.mode === 'limit') {
      // Better packing alone may be enough. The pictures are packed too when that would be close.
      let exact = await unchanged(); if (!exact) return { badge: 'Original kept', reason: broken, missed: bytes.length > options.limitBytes! || undefined, detail };
      if (exact.length > options.limitBytes! && exact.length < options.limitBytes! * 1.1) { await tighten(new Map()); exact = await unchanged() ?? exact; }
      // The file with its pictures emptied shows what everything else takes.
      const bare = (await write(new Map(found.map((p) => [p.ref, replacement(p, new Uint8Array(1), p.width, p.height)])))).length;
      return await limitPdf(job, doc, found, exact, Math.min(bare, exact.length), finish, detail);
    }

    const custom = options.mode === 'custom', knobs = custom ? options.knobs ?? {} : {}, least = custom ? settings.custom.minJpegQuality : undefined, made = new Map<string, Made>(), target = knobs.quality ?? options.target ?? settings.target.pdfImage;
    const above = knobs.dpi === 0 || options.reducePdfImages === false ? Infinity : knobs.dpi ?? settings.pdf.reduceAboveDpi, to = knobs.dpi || settings.pdf.reduceToDpi; let left = 0;
    for (const [i, p] of found.entries()) {
      // A third of the time is kept for writing and checking.
      const stop = () => performance.now() > job.deadline - settings.pdf.limitMs / 3;
      if (stop()) { left++; continue; }
      progress(`Picture ${i + 1} of ${found.length}`);
      try {
        await timed('pictures', async () => {
          const s = await pixels(doc, p), size = s.pixels.data.length; hold(size);
          try {
            let m: Made | undefined;
            if (Number.isFinite(p.dpi) && Math.round(p.dpi) > above) for (let dpi = to; !m && dpi < p.dpi * 0.95 && !stop(); dpi *= 1.5) {
              // Small pictures can lose too much at a low resolution chosen by hand. Then a middle way is tried before the full size.
              m = await remake(p, shrink(s.pixels, ...reduced(p, dpi)), 86, s.subsample, target, stop, least); if (!custom) break;
            }
            if (!m) m = await remake(p, s.pixels, s.quality, s.subsample, target, stop, least);
            m = dress(doc, p, m); if (m) made.set(p.ref, m);
          } finally { release(size); }
        });
      } catch (e) { if (e instanceof NotLoaded) throw e; (detail.pictureFailed as string[] | undefined ?? (detail.pictureFailed = [] as string[])).push((e as Error).message); }
    }
    if (left) detail.outOfTime = left;
    progress('Packing the rest without changing it'); await tighten(made);
    const exact = await unchanged(); if (!exact) return settle(bytes.length, undefined, undefined, broken, detail, false);
    // Counted after the checks, which may have put some pictures back.
    const out = await finish(made), shrunk = found.filter((p) => (made.get(p.ref)?.width ?? p.width) < p.width).length; detail.changed = made.size; detail.reducedPictures = shrunk;
    const got = found.flatMap((p) => { const m = made.get(p.ref); return m && m.width < p.width ? [Math.round((m.width / p.width) * p.dpi)] : []; }), most = Math.max(to, ...got), reach = most > to * 1.1 ? `between ${to} and ${most}` : to;
    const score = Math.min(...[...made.values()].map((m) => m.score));
    if (made.size) detail.score = score;
    return settle(bytes.length, exact, out && { output: out, badge: custom ? grade(score, shrunk > 0 && knobs.dpi !== undefined) : 'Looks the same', score, reason: shrunk ? `Photos reduced to ${reach} DPI; less detail when zoomed or printed large` : undefined, detail }, exact.length < bytes.length * (1 - settings.minExtraSaving) ? why(exact, text) : detail.structure ? 'The smaller version did not pass the structure check' : left === found.length ? 'Ran out of time' : custom ? 'No smaller version reached the quality you chose' : 'No smaller version passed the quality check', detail, false, custom ? 0 : undefined);
  } finally { source.close(); }
}

/** Steps resolution and quality down together until the file fits. */
async function limitPdf(job: Job, doc: Doc, found: Picture[], exact: Uint8Array<ArrayBuffer>, rest: number, finish: (m: Map<string, Made>) => Promise<Uint8Array<ArrayBuffer> | undefined>, detail: Record<string, unknown>): Promise<Result> {
  const limit = job.options.limitBytes!, floor = settings.sizeLimit.floorScore, original = job.bytes.length;
  if (original <= limit) return { badge: 'Original kept', reason: 'Already under your limit', exactSize: exact.length, detail };
  if (exact.length <= limit) return { output: exact, badge: 'No change', exactSize: exact.length, detail };
  detail.rest = rest;
  const levels = settings.pdf.limitLevels, build = async (level: number) => {
    const [top, quality] = levels[level], made = new Map<string, Made>(); let size = rest;
    for (const [i, p] of found.entries()) {
      job.progress(`Trying ${top} DPI: picture ${i + 1} of ${found.length}`);
      let m: Made | undefined;
      if (performance.now() < job.deadline - settings.pdf.limitMs / 4) try {
        const s = await pixels(doc, p), held = s.pixels.data.length; hold(held);
        const small = Number.isFinite(p.dpi) && p.dpi > top ? shrink(s.pixels, ...reduced(p, top)) : s.pixels, areas = chooseCrops(small), ref = await Reference.of(small, areas.check), enc = await jpegEncoder();
        for (let q = quality; q <= 95; q += 10) {
          const data = encodeWith(enc, small, { quality: q, grey: p.channels === 1, subsample: 2 });
          if (data.length >= p.size) break;
          const score = ref.score(await decodeJpeg(data));
          if (score >= floor) { m = { ...replacement(p, data, small.width, small.height), width: small.width, height: small.height, score, quality: q }; break; }
        }
        ref.free(); enc.stop(); release(held);
      } catch (e) { if (e instanceof NotLoaded) throw e; /* otherwise this picture stays as it is */ }
      m = dress(doc, p, m); if (m) made.set(p.ref, m);
      size += m?.data.length ?? p.size;
    }
    return { made, size, level };
  };
  const deliver = async ({ made, level }: Awaited<ReturnType<typeof build>>): Promise<Result | undefined> => {
    const out = await finish(made); if (!out) return;
    const score = Math.min(...[...made.values()].map((m) => m.score)), smaller = found.some((p) => { const m = made.get(p.ref); return m && m.width < p.width; });
    detail.level = levels[level]; detail.changed = made.size;
    return { output: out, score, exactSize: exact.length, missed: out.length > limit || undefined, reason: smaller ? `Photos reduced to ${levels[level][0]} DPI` : undefined, badge: score < settings.badge.high ? 'Visible quality loss' : smaller || score < settings.badge.looksSame ? 'High quality' : 'Looks the same', detail };
  };
  // Halve the list of levels: three tries at most. When the rest alone is over the limit, only the smallest is worth making.
  let low = rest > limit ? levels.length - 1 : 0, high = levels.length - 1, fits: Awaited<ReturnType<typeof build>> | undefined, smallest = fits;
  while (found.length && low <= high) { const mid = (low + high) >> 1, r = await build(mid); if (r.size <= limit * 0.995) { fits = r; high = mid - 1; } else { low = mid + 1; if (!smallest || r.size < smallest.size) smallest = r; } }
  let made = fits && await deliver(fits);
  // The estimate can be a little off, and the page check can put pictures back.
  if ((!made || made.missed) && fits && fits.level < levels.length - 1) made = await deliver(await build(levels.length - 1)) ?? made;
  if (!fits && smallest) made = await deliver(smallest);
  return finishLimit(original, exact, made, detail);
}
