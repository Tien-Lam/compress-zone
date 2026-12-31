import { asset, NotLoaded, startWorker } from './asset.ts';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { settings } from '../settings.ts';
import type { Matrix } from '../core/pdf.ts';
import { hold, release } from './meter.ts';

type Surface = { canvas: OffscreenCanvas | null; context: OffscreenCanvasRenderingContext2D | null };
/** pdf.js normally makes its canvases from the page. In a worker it gets these instead. */
class CanvasFactory {
  create(w: number, h: number): Surface { const canvas = new OffscreenCanvas(Math.max(1, w), Math.max(1, h)); return { canvas, context: canvas.getContext('2d', { willReadFrequently: true }) }; }
  reset(s: Surface, w: number, h: number) { s.canvas!.width = w; s.canvas!.height = h; }
  destroy(s: Surface) { if (s.canvas) s.canvas.width = s.canvas.height = 0; s.canvas = s.context = null; }
}
class FilterFactory { addFilter() { return 'none'; } addHCMFilter() { return 'none'; } addAlphaFilter() { return 'none'; } addLuminosityFilter() { return 'none'; } addKnockoutFilter() { return 'none'; } addHighlightHCMFilter() { return 'none'; } destroy() {} }

/** Seen twice in dozens of runs: drawing stops without an error, once in Edge and once in Firefox. Waiting longer does not help, starting afresh may. */
export class Stuck extends Error { constructor(what: string) { super(`${what} did not finish`); } }
function within<T>(what: string, p: Promise<T>, ms = settings.pdf.drawMs): Promise<T> {
  let timer = 0; return Promise.race([p, new Promise<never>((_, no) => { timer = self.setTimeout(() => no(new Stuck(what)), ms); })]).finally(() => clearTimeout(timer));
}

export async function openForDrawing(bytes: Uint8Array, password = '') {
  // The "legacy" build also runs in browsers from before 2025, such as the Chrome that Android 15 came with.
  // pdf.js can only start its own worker from a page, so it is handed one. Its messages then stay apart from ours.
  const port = startWorker(asset('pdfjs/pdf.worker.min.mjs')), died = new Promise<never>((_, no) => { port.onerror = (e) => { e.preventDefault(); no(heard ? new Stuck('The PDF reader') : new NotLoaded('the PDF reader')); }; }); died.catch(() => {});
  let heard = false; port.addEventListener('message', () => { heard = true; }, { once: true });
  const worker = new pdfjs.PDFWorker({ port } as never);
  // pdf.js takes ownership of what it is given, so it gets a copy.
  const task = pdfjs.getDocument({ data: bytes.slice(), worker, password, CanvasFactory, FilterFactory, disableFontFace: true, useSystemFonts: false, useWorkerFetch: true, isEvalSupported: false,
    // Plain pixels instead of ImageBitmaps between the two workers: in Safari 27 the bitmaps arrived empty.
    isOffscreenCanvasSupported: false, isImageDecoderSupported: false,
    cMapUrl: asset('pdfjs/cmaps/'), cMapPacked: true, standardFontDataUrl: asset('pdfjs/standard_fonts/'), wasmUrl: asset('pdfjs/wasm/'), iccUrl: asset('pdfjs/iccs/'), verbosity: 0 } as never);
  const close = async () => { await within('Closing', task.destroy(), 3000).catch(() => {}); worker.destroy(); port.terminate(); };
  try { return { doc: await within('Opening', Promise.race([task.promise, died])), died, close }; } catch (e) { await close(); throw e; }
}
export type Drawable = Awaited<ReturnType<typeof openForDrawing>>;

export interface Blocks { width: number; height: number; data: Float32Array; transform: Matrix }
/** Draws one page at the checking resolution and averages it in blocks of 8 by 8 pixels. */
export async function drawBlocks({ doc, died }: Drawable, index: number): Promise<Blocks> {
  const page = await within('Reading a page', Promise.race([doc.getPage(index + 1), died])), one = page.getViewport({ scale: 1 }), { damageRenderDpi, maxRenderSide, damageBlock: n } = settings.pdf;
  const viewport = page.getViewport({ scale: Math.min(damageRenderDpi / 72, maxRenderSide / Math.max(one.width, one.height)) }), w = Math.max(n, Math.floor(viewport.width)), h = Math.max(n, Math.floor(viewport.height));
  const canvas = new OffscreenCanvas(w, h), context = canvas.getContext('2d', { willReadFrequently: true })!; hold(w * h * 8);
  context.fillStyle = '#fff'; context.fillRect(0, 0, w, h);
  const job = page.render({ canvas: null, canvasContext: context as never, viewport });
  try { await within('Drawing a page', Promise.race([job.promise, died])); } catch (e) { job.cancel(); release(w * h * 8); throw e; }
  const d = context.getImageData(0, 0, w, h).data, bw = Math.floor(w / n), bh = Math.floor(h / n), data = new Float32Array(bw * bh * 3);
  for (let y = 0; y < bh * n; y++) for (let x = 0; x < bw * n; x++) { const o = (Math.floor(y / n) * bw + Math.floor(x / n)) * 3, s = (y * w + x) * 4; data[o] += d[s]; data[o + 1] += d[s + 1]; data[o + 2] += d[s + 2]; }
  for (let i = 0; i < data.length; i++) data[i] /= n * n;
  release(w * h * 8); canvas.width = canvas.height = 0; page.cleanup();
  return { width: bw, height: bh, data, transform: viewport.transform as Matrix };
}

/** The largest average difference, out of 255, of any part of a page about a centimetre across, leaving out where the images in question are drawn. */
export function strayDamage(a: Blocks, b: Blocks, placed: Matrix[]): number {
  if (a.width !== b.width || a.height !== b.height) return Infinity;
  const inside = placed.map((m) => area(a, m)), n = 10; let worst = 0;
  for (let ty = 0; ty < a.height; ty += n) for (let tx = 0; tx < a.width; tx += n) {
    let sum = 0;
    for (let y = ty; y < Math.min(a.height, ty + n); y++) for (let x = tx; x < Math.min(a.width, tx + n); x++) {
      if (inside.some(([x0, x1, y0, y1]) => x >= x0 - 1 && x <= x1 && y >= y0 - 1 && y <= y1)) continue;
      for (let k = 0; k < 3; k++) { const o = (y * a.width + x) * 3 + k; sum += Math.abs(a.data[o] - b.data[o]); }
    }
    worst = Math.max(worst, sum / (n * n * 3));
  }
  return worst;
}
/** The blocks an image covers: from and to, across and down. */
function area(a: Blocks, m: Matrix): [number, number, number, number] {
  const t = a.transform, n = settings.pdf.damageBlock, xs: number[] = [], ys: number[] = [];
  for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const x = u * m[0] + v * m[2] + m[4], y = u * m[1] + v * m[3] + m[5]; xs.push((x * t[0] + y * t[2] + t[4]) / n); ys.push((x * t[1] + y * t[3] + t[5]) / n); }
  return [Math.max(0, Math.floor(Math.min(...xs))), Math.min(a.width, Math.ceil(Math.max(...xs))), Math.max(0, Math.floor(Math.min(...ys))), Math.min(a.height, Math.ceil(Math.max(...ys)))];
}
/** Average difference, out of 255, inside the area where an image is drawn. */
export function damage(a: Blocks, b: Blocks, m: Matrix): number {
  const [x0, x1, y0, y1] = area(a, m);
  let sum = 0, count = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) for (let k = 0; k < 3; k++) { const o = (y * a.width + x) * 3 + k; sum += Math.abs(a.data[o] - b.data[o]); count++; }
  return count ? sum / count : 0;
}

/** One page as a picture for a person to look at, sharp enough to show what 200 DPI photos lose when enlarged. */
export async function pageImage(bytes: Uint8Array, number: number, password?: string): Promise<{ image: Blob; pages: number }> {
  const d = await openForDrawing(bytes, password);
  try {
    const page = await within('Reading a page', Promise.race([d.doc.getPage(number), d.died])), one = page.getViewport({ scale: 1 }), { compareDpi, maxCompareSide } = settings.pdf;
    const viewport = page.getViewport({ scale: Math.min(compareDpi / 72, maxCompareSide / Math.max(one.width, one.height)) }), canvas = new OffscreenCanvas(Math.max(1, Math.floor(viewport.width)), Math.max(1, Math.floor(viewport.height))), context = canvas.getContext('2d')!;
    context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
    await within('Drawing a page', Promise.race([page.render({ canvas: null, canvasContext: context as never, viewport }).promise, d.died]));
    return { image: await canvas.convertToBlob({ type: 'image/png' }), pages: d.doc.numPages };
  } finally { await d.close(); }
}
