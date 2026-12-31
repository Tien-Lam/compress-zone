import { unzlibSync, zlibSync } from 'fflate';
import { settings } from '../settings.ts';
import { chooseCrops, shrink, type Pixels } from '../core/crops.ts';
import { parseJpeg } from '../core/jpeg.ts';
import { compareDocs, dict, dpi, get, isRef, list, pages, placements, summary, type Dict, type Doc, type Placement } from '../core/pdf.ts';
import { decodeJpeg, encodeWith, jpegEncoder, optimiseJpeg, searchQuality, subsampling } from './jpeg.ts';
import { damage, drawBlocks, openForDrawing, Stuck, type Blocks, type Drawable } from './pdf-render.ts';
import { hold, release } from './meter.ts';
import { fingerprint, Reference } from './pixels.ts';
import { openPdf, writePdf, type Replacement } from './qpdf.ts';
import { grade, settle, startFor } from './settle.ts';
import type { Job, Result } from './types.ts';

interface Picture { ref: string; dict: Dict; width: number; height: number; channels: 1 | 3; kind: 'jpeg' | 'raw'; size: number; dpi: number; placed: Placement[] }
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

/** The JPEG or raw pixels of an image, with outer filters undone. Undefined when this version leaves it alone. */
function imageData(doc: Doc, ref: string): { kind: 'jpeg' | 'raw'; data: Uint8Array; size: number } | undefined {
  const d = doc.objects.get(ref)!.stream!.dict, filters = list(doc, d['/Filter']).map((f) => get(doc, f)), parms = list(doc, d['/DecodeParms']); let data = doc.data(ref);
  if (!data) return undefined;
  if (!filters.length) return { kind: 'raw', data, size: Infinity };
  if (filters.at(-1) !== '/DCTDecode') return undefined;
  const size = data.length;
  for (const [i, f] of filters.slice(0, -1).entries()) { if (f !== '/FlateDecode' || Number(dict(doc, parms[i])['/Predictor'] ?? 1) > 1) return undefined; data = unzlibSync(data); }
  // Colours stored without the usual transform and without saying so in the JPEG would come out wrong.
  if (Number(dict(doc, parms.at(-1))['/ColorTransform'] ?? 1) === 0) return undefined;
  return { kind: 'jpeg', data, size };
}

function findPictures(doc: Doc, skipped: Record<string, number>): Picture[] {
  const all = pages(doc), where = new Map<string, Placement[]>(), masks = new Set<string>(), elsewhere = new Set<string>(), out: Picture[] = [], skip = (why: string) => { skipped[why] = (skipped[why] ?? 0) + 1; };
  for (const p of placements(doc, all, elsewhere)) where.set(p.image, [...(where.get(p.image) ?? []), p]);
  for (const o of doc.objects.values()) for (const k of ['/SMask', '/Mask']) { const m = o.stream?.dict[k]; if (isRef(m)) masks.add(m); }
  for (const [ref, o] of doc.objects) {
    const d = o.stream?.dict; if (d?.['/Subtype'] !== '/Image') continue;
    const placed = where.get(ref), width = Number(get(doc, d['/Width'])), height = Number(get(doc, d['/Height'])), n = channels(doc, d);
    if (masks.has(ref) || get(doc, d['/ImageMask']) === true) { skip('a mask'); continue; }
    if (d['/SMask'] || d['/Mask'] || d['/SMaskInData']) { skip('has a mask'); continue; }
    if (d['/Decode']) { skip('has its own colour mapping'); continue; }
    if (width * height > settings.pdf.maxPicturePixels) { skip('too large to change safely'); continue; }
    if (!placed) { skip('not found drawn on a page'); continue; }
    if (elsewhere.has(ref)) { skip('also used outside the page itself, as in a stamp or a pattern'); continue; }
    if (get(doc, d['/BitsPerComponent']) !== 8 || !n) { skip('not 8-bit colour or grey'); continue; }
    let found: ReturnType<typeof imageData>; try { found = imageData(doc, ref); } catch { found = undefined; }
    if (!found) { skip('a format this version leaves alone'); continue; }
    if (found.kind === 'raw') { if (found.data.length < width * height * n) { skip('incomplete'); continue; } found.size = found.data.length < settings.pdf.minImageBytes ? 0 : zlibSync(found.data, { level: 6 }).length; }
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

const replacement = (p: Picture, data: Uint8Array, width: number, height: number): Replacement => {
  const d: Dict = { ...p.dict, '/Width': width, '/Height': height, '/Filter': '/DCTDecode' }; delete d['/DecodeParms']; delete d['/Length'];
  return { dict: d, data };
};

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
  const source = await timed('read', () => openPdf(bytes, options.password)), { doc } = source, facts = summary(doc);
  detail.facts = facts; if (source.messages.length) detail.warnings = source.messages.length;
  try {
    if (facts.signed) return { badge: 'Original kept', reason: 'This PDF is digitally signed, and any change would break the signature', detail };
    const skipped: Record<string, number> = {}, found = await timed('find', async () => findPictures(doc, skipped)), write = (c: Map<string, Replacement>) => timed('write', () => writePdf(bytes, doc.version, doc.maxId, c, !!facts.pdfa, options.password));
    detail.skipped = skipped; detail.pictures = found.length; detail.megapixels = Math.round(found.reduce((n, p) => n + p.width * p.height, 0) / 1e5) / 10;
    detail.dpi = found.slice(0, 20).map((p) => Math.round(p.dpi));

    /** Reads the written file again. Returns what is wrong with it as a whole, and which images do not match their entries. */
    const inspect = (out: Uint8Array, changes: Map<string, Made | Replacement>) => timed('structure', async () => {
      const again = await openPdf(out, options.password);
      try {
        const { differences, moved } = compareDocs(doc, again.doc, new Set(changes.keys())), wrong: string[] = [];
        if (again.protection !== source.protection) differences.push('The password protection changed');
        if (again.messages.length && !source.messages.length) differences.push(`New warning: ${again.messages[0]}`);
        for (const ref of changes.keys()) {
          const to = moved.get(ref), d = to ? again.doc.objects.get(to)?.stream?.dict : undefined, data = to ? again.doc.data(to) : undefined;
          try { const i = parseJpeg(data!); if (i.width !== get(again.doc, d!['/Width']) || i.height !== get(again.doc, d!['/Height']) || i.components !== channels(again.doc, d!) || i.bits !== get(again.doc, d!['/BitsPerComponent']) || get(again.doc, d!['/Filter']) !== '/DCTDecode' || d!['/DecodeParms']) wrong.push(ref); } catch { wrong.push(ref); }
        }
        return { differences, wrong };
      } finally { again.close(); }
    });

    progress('Checking what can be saved without any change');
    const same = new Map<string, Replacement>();
    if (options.mode === 'exact') for (const p of found) {
      if (p.kind !== 'jpeg' || late()) continue;
      try {
        const { data } = imageData(doc, p.ref)!, smaller = await timed('exact', () => optimiseJpeg(data));
        if (smaller.length < p.size && fingerprint((await timed('verify', () => decodeJpeg(data))).data) === fingerprint((await timed('verify', () => decodeJpeg(smaller))).data)) same.set(p.ref, replacement(p, smaller, p.width, p.height));
      } catch { /* this picture stays as it is */ }
    }
    let exact: Uint8Array<ArrayBuffer> | undefined = await write(same);
    const base = await inspect(exact, same);
    if (base.differences.length || base.wrong.length) { detail.exactFailed = base.differences.concat(base.wrong); exact = undefined; }
    const text = found.length ? 'Already small' : Object.keys(skipped).length ? 'Its pictures are of a kind this version leaves alone' : 'There are no photos in this PDF to shrink';
    if (options.mode === 'exact' || (!found.length && options.mode !== 'limit') || detail.exactFailed) return settle(bytes.length, exact, undefined, detail.exactFailed ? 'This file could not be rewritten safely' : text, detail, options.mode === 'exact');

    /** Writes a set of new images, drops any that fail a check, and returns the file that is left. */
    const finish = async (made: Map<string, Made>): Promise<Uint8Array<ArrayBuffer> | undefined> => {
      if (!made.size) return undefined;
      if (options.fault) for (const m of made.values()) Object.assign(m.dict, { 'colour setting': { '/DecodeParms': { '/ColorTransform': 0 } }, inverted: { '/Decode': [1, 0, 1, 0, 1, 0] }, 'grey as colour': { '/ColorSpace': '/DeviceGray' } }[options.fault]);
      let out = await write(made); const first = await inspect(out, made); let dropped = options.fault ? [] : first.wrong;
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
      return out;
    };

    if (options.mode === 'limit') {
      // The file with its pictures emptied shows what everything else takes.
      const bare = (await write(new Map(found.map((p) => [p.ref, replacement(p, new Uint8Array(1), p.width, p.height)])))).length;
      return await limitPdf(job, doc, found, exact, bare, finish, detail);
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
            if (m) made.set(p.ref, m);
          } finally { release(size); }
        });
      } catch (e) { (detail.pictureFailed as string[] | undefined ?? (detail.pictureFailed = [] as string[])).push((e as Error).message); }
    }
    if (left) detail.outOfTime = left;
    // Counted after the checks, which may have put some pictures back.
    const out = await finish(made), shrunk = found.filter((p) => (made.get(p.ref)?.width ?? p.width) < p.width).length; detail.changed = made.size; detail.reducedPictures = shrunk;
    const got = found.flatMap((p) => { const m = made.get(p.ref); return m && m.width < p.width ? [Math.round((m.width / p.width) * p.dpi)] : []; }), most = Math.max(to, ...got), reach = most > to * 1.1 ? `between ${to} and ${most}` : to;
    const score = Math.min(...[...made.values()].map((m) => m.score));
    if (made.size) detail.score = score;
    return settle(bytes.length, exact, out && { output: out, badge: custom ? grade(score, shrunk > 0 && knobs.dpi !== undefined) : 'Looks the same', score, reason: shrunk ? `Photos reduced to ${reach} DPI; less detail when zoomed or printed large` : undefined, detail }, detail.structure ? 'The smaller version did not pass the structure check' : left === found.length ? 'Ran out of time' : custom ? 'No smaller version reached the quality you chose' : 'No smaller version passed the quality check', detail, false, custom ? 0 : undefined);
  } finally { source.close(); }
}

/** Steps resolution and quality down together until the file fits. */
async function limitPdf(job: Job, doc: Doc, found: Picture[], exact: Uint8Array<ArrayBuffer> | undefined, rest: number, finish: (m: Map<string, Made>) => Promise<Uint8Array<ArrayBuffer> | undefined>, detail: Record<string, unknown>): Promise<Result> {
  const limit = job.options.limitBytes!, floor = settings.sizeLimit.floorScore, kept = (reason: string): Result => ({ badge: 'Original kept', reason, exactSize: exact?.length, detail });
  if (job.bytes.length <= limit) return kept('Already under your limit');
  if (exact && exact.length <= limit) return { output: exact, badge: 'No change', exactSize: exact.length, detail };
  detail.rest = rest;
  if (rest > limit) return kept('Even without its photos, this PDF would be over the limit');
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
      } catch { /* this picture stays as it is */ }
      if (m) made.set(p.ref, m);
      size += m?.data.length ?? p.size;
    }
    return { made, size, level };
  };
  // Halve the list of levels: three tries at most.
  let low = 0, high = levels.length - 1, fits: Awaited<ReturnType<typeof build>> | undefined;
  while (low <= high) { const mid = (low + high) >> 1, r = await build(mid); if (r.size <= limit * 0.995) { fits = r; high = mid - 1; } else { low = mid + 1; if (mid === levels.length - 1) detail.smallest = r.size; } }
  if (!fits) return kept('Could not get under your limit');
  const out = await finish(fits.made);
  if (!out || out.length > limit) return kept('Could not get under your limit');
  const all = [...fits.made.values()], score = Math.min(...all.map((m) => m.score)), smaller = found.some((p) => { const m = fits!.made.get(p.ref); return m && m.width < p.width; });
  detail.level = levels[fits.level];
  return { output: out, score, exactSize: exact?.length, reason: smaller ? `Photos reduced to ${levels[fits.level][0]} DPI` : undefined, badge: score < settings.badge.high ? 'Visible quality loss' : smaller || score < settings.badge.looksSame ? 'High quality' : 'Looks the same', detail };
}
