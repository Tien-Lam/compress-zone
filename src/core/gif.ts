import { settings } from '../settings.ts';
import { ascii, concat } from './bytes.ts';

export interface GifFrame {
  x: number; y: number; width: number; height: number;
  delay: number; disposal: number; interlaced: boolean;
  /** Undefined when the frame has none. May lie outside the palette: some encoders do that. */
  transparent?: number;
  /** RGB triples. Undefined means the frame uses the shared palette. */
  palette?: Uint8Array;
  indices: Uint8Array;
  /** The picture data exactly as the source stored it, and its starting code size. */
  raw?: { min: number; data: Uint8Array };
}
export interface Gif {
  width: number; height: number; palette?: Uint8Array; background: number; aspect: number;
  /** Undefined: play once. 0: forever. */
  loops?: number;
  /** Comments and application blocks other than the loop count, kept as they were. */
  extras: Uint8Array[];
  frames: GifFrame[];
}
const le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);

export function parseGif(b: Uint8Array): Gif {
  if (!/^GIF8[79]a$/.test(ascii(b, 0, 6))) throw new Error('Not a GIF');
  const gif: Gif = { width: le(b, 6), height: le(b, 8), background: b[11], aspect: b[12], extras: [], frames: [] };
  let pixels = 0; const tooBig = () => { throw new Error('This GIF is too large for this version'); };
  if (gif.width * gif.height > settings.gif.maxPixels) tooBig();
  let at = 13;
  const table = (flags: number) => { const n = 3 * (2 << (flags & 7)), t = b.slice(at, at + n); at += n; return t; };
  const blocks = () => { const from = at; while (b[at]) { at += b[at] + 1; if (at >= b.length) throw new Error('Damaged GIF'); } at++; return [from, at] as const; };
  if (b[10] & 0x80) gif.palette = table(b[10]);
  let control = { delay: 0, disposal: 0, transparent: undefined as number | undefined };
  while (at < b.length && b[at] !== 0x3b) {
    const start = at, kind = b[at++];
    if (kind === 0x21) {
      const label = b[at++], [from, to] = blocks();
      if (label === 0xf9) control = { disposal: (b[from + 1] >> 2) & 7, delay: le(b, from + 2), transparent: b[from + 1] & 1 ? b[from + 4] : undefined };
      else if (label === 0xff && /^(NETSCAPE2\.0|ANIMEXTS1\.0)$/.test(ascii(b, from + 1, 11)) && b[from + 13] === 1) gif.loops = le(b, from + 14);
      else if (label !== 0x01) gif.extras.push(b.slice(start, to));
    } else if (kind === 0x2c) {
      const f = { x: le(b, at), y: le(b, at + 2), width: le(b, at + 4), height: le(b, at + 6), interlaced: !!(b[at + 8] & 0x40), ...control } as GifFrame, flags = b[at + 8];
      at += 9; if ((pixels += Math.max(f.width * f.height, gif.width * gif.height)) > settings.gif.maxTotalPixels) tooBig();
      if (flags & 0x80) f.palette = table(flags);
      const min = b[at++], [from, to] = blocks();
      const raw = unlzw(b, from, to, min, f.width * f.height);
      f.indices = f.interlaced ? deinterlace(raw, f.width, f.height) : raw;
      f.raw = { min, data: b.subarray(from, to) };
      gif.frames.push(f); control = { delay: 0, disposal: 0, transparent: undefined };
    } else if (kind !== 0) throw new Error('Damaged GIF');
  }
  if (!gif.frames.length) throw new Error('This GIF has no pictures');
  return gif;
}

function deinterlace(raw: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(raw.length); let r = 0;
  for (const [from, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let y = from; y < h; y += step) out.set(raw.subarray(r * w, ++r * w), y * w);
  return out;
}

function unlzw(b: Uint8Array, at: number, end: number, min: number, count: number): Uint8Array {
  const clear = 1 << min, out = new Uint8Array(count), prefix = new Int32Array(4096), suffix = new Uint8Array(4096), stack = new Uint8Array(4097);
  let bits = min + 1, next = clear + 2, prev = -1, first = 0, n = 0, cur = 0, have = 0, left = 0;
  for (let i = 0; i < clear; i++) suffix[i] = i;
  while (n < count) {
    while (have < bits) {
      if (!left) { left = b[at++]; if (!left || at >= end) return out; }
      cur |= b[at++] << have; have += 8; left--;
    }
    const code = cur & ((1 << bits) - 1); cur >>>= bits; have -= bits;
    if (code === clear) { bits = min + 1; next = clear + 2; prev = -1; continue; }
    if (code === clear + 1) break;
    if (code > next || (code === next && prev < 0)) throw new Error('Damaged GIF');
    let c = code, top = 0;
    if (code === next) { stack[top++] = first; c = prev; }
    while (c >= clear) { stack[top++] = suffix[c]; c = prefix[c]; }
    stack[top++] = first = suffix[c];
    while (top && n < count) out[n++] = stack[--top];
    if (prev >= 0 && next < 4096) { prefix[next] = prev; suffix[next] = first; next++; if (next === 1 << bits && bits < 12) bits++; }
    prev = code;
  }
  return out;
}

/** What a viewer shows after each frame, as RGBA. The buffer passed to `visit` is reused. */
export function play(gif: Gif, visit: (canvas: Uint8Array, index: number) => void) { let i = 0; for (const canvas of moments(gif)) visit(canvas, i++); }
export function* moments(gif: Gif): Generator<Uint8Array> {
  const canvas = new Uint8Array(gif.width * gif.height * 4);
  for (const f of gif.frames) {
    const saved = f.disposal === 3 ? canvas.slice() : undefined;
    draw(gif, f, canvas);
    yield canvas;
    dispose(gif, f, canvas, saved);
  }
}

/** Compares every frame of two animations of the same size, and returns the frames that changed most, with the place where they did. */
export function mostChanged(a: Gif, b: Gif, count: number): { frame: number; x: number; y: number; change: number }[] {
  const found: { frame: number; x: number; y: number; change: number }[] = [], other = moments(b);
  let frame = 0;
  for (const p of moments(a)) {
    found.push({ frame: frame++, ...change(p, other.next().value as Uint8Array, a.width, a.height) });
  }
  return found.sort((s, t) => t.change - s.change).slice(0, count);
}
/** The 16 by 16 block that differs most between two pictures of the same size, and by how much. */
export function change(p: Uint8Array | Uint8ClampedArray, q: Uint8Array | Uint8ClampedArray, width: number, height: number): { x: number; y: number; change: number } {
  const n = 16, w = Math.ceil(width / n), sums = new Float64Array(w * Math.ceil(height / n));
  for (let y = 0, o = 0; y < height; y++) for (let x = 0, row = (y >> 4) * w; x < width; x++, o += 4) sums[row + (x >> 4)] += p[o + 3] !== q[o + 3] ? 65025 : distance(p[o] - q[o], p[o + 1] - q[o + 1], p[o + 2] - q[o + 2]);
  let at = 0; for (let i = 1; i < sums.length; i++) if (sums[i] > sums[at]) at = i;
  return { x: (at % w) * n, y: Math.floor(at / w) * n, change: sums[at] };
}
/** How long each frame stays when only one in `n` is kept. The animation keeps its length. Programs show frames marked 0 or 1 for a tenth of a second. */
export function thinned(delays: number[], n: number): { index: number; delay: number }[] {
  const out: { index: number; delay: number }[] = [];
  delays.forEach((d, i) => { const time = n > 1 && d < 2 ? 10 : d; if (i % n === 0) out.push({ index: i, delay: time }); else out.at(-1)!.delay = Math.min(65535, out.at(-1)!.delay + time); });
  return out;
}
function draw(gif: Gif, f: GifFrame, canvas: Uint8Array) {
  const pal = f.palette ?? gif.palette ?? new Uint8Array(768);
  each(gif, f, (i, o) => { const k = f.indices[i]; if (k !== f.transparent && k * 3 < pal.length) { canvas[o] = pal[k * 3]; canvas[o + 1] = pal[k * 3 + 1]; canvas[o + 2] = pal[k * 3 + 2]; canvas[o + 3] = 255; } });
}
function dispose(gif: Gif, f: GifFrame, canvas: Uint8Array, saved?: Uint8Array) {
  if (f.disposal === 2) each(gif, f, (_, o) => { canvas[o] = canvas[o + 1] = canvas[o + 2] = canvas[o + 3] = 0; });
  if (saved) canvas.set(saved);
}
function each(gif: Gif, f: GifFrame, fn: (index: number, offset: number) => void) {
  for (let y = 0; y < f.height && y + f.y < gif.height; y++) for (let x = 0; x < f.width && x + f.x < gif.width; x++) fn(y * f.width + x, ((y + f.y) * gif.width + x + f.x) * 4);
}

/** Weighted squared colour distance: the eye notices green most. */
export const distance = (r: number, g: number, b: number) => 2 * r * r + 4 * g * g + b * b;

/**
 * Writes a GIF. With tolerance 0 every shown pixel is identical. Above 0, a pixel may take a nearby palette colour,
 * or keep what is already on screen, when that extends a pattern the format can repeat. No shown pixel ever differs
 * from the source by more than the tolerance, because each choice is checked against the source picture itself.
 */
export function encodeGif(gif: Gif, tolerance = 0, onFrame?: (i: number) => void): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [], bytes = (...v: number[]) => parts.push(new Uint8Array(v));
  const w16 = (v: number) => [v & 255, v >> 8], size = (p: Uint8Array) => Math.max(0, Math.ceil(Math.log2(p.length / 3)) - 1);
  const padded = (p: Uint8Array) => { const out = new Uint8Array(3 * (2 << size(p))); out.set(p); return out; };
  parts.push(new TextEncoder().encode('GIF89a'));
  bytes(...w16(gif.width), ...w16(gif.height), gif.palette ? 0xf0 | size(gif.palette) : 0x70, gif.background, gif.aspect);
  if (gif.palette) parts.push(padded(gif.palette));
  if (gif.loops !== undefined) { bytes(0x21, 0xff, 11); parts.push(new TextEncoder().encode('NETSCAPE2.0')); bytes(3, 1, ...w16(gif.loops), 0); }
  parts.push(...gif.extras);
  const wanted = new Uint8Array(gif.width * gif.height * 4), shown = wanted.slice(); // source picture, and ours
  gif.frames.forEach((f, i) => {
    const savedWanted = f.disposal === 3 ? wanted.slice() : undefined, savedShown = f.disposal === 3 ? shown.slice() : undefined;
    draw(gif, f, wanted);
    const base = f.palette ?? gif.palette ?? new Uint8Array(768), colours = base.length / 3;
    // A transparent index past the palette's end is legal; the code size just has to cover it.
    const bits = Math.max(2, Math.ceil(Math.log2(Math.max(colours, f.transparent === undefined ? 0 : f.transparent + 1))));
    // A frame without a transparent colour can borrow an unused slot, which lets unchanged pixels be skipped.
    let clear = f.transparent;
    const palette = f.palette;
    if (clear === undefined && i > 0) {
      const used = new Uint8Array(256); for (const k of f.indices) used[k] = 1;
      const free = used.subarray(0, 1 << bits).indexOf(0);
      if (free >= 0) clear = free;
    }
    const pal = new Uint8Array(3 << bits); pal.set(base.subarray(0, pal.length));
    const skip = new Uint8Array(f.indices.length); // 1: may stay as it is on screen, 2: must
    if (clear !== undefined) each(gif, f, (p, o) => {
      if (f.indices[p] === f.transparent) skip[p] = 2;
      if (wanted[o + 3] === 0) return;
      if (shown[o + 3] && distance(wanted[o] - shown[o], wanted[o + 1] - shown[o + 1], wanted[o + 2] - shown[o + 2]) <= tolerance) skip[p] ||= 1;
    });
    // Drop edges that are already right on screen. Only safe when the frame leaves the screen as drawn.
    let part = f, keep = skip;
    if (clear !== undefined && f.disposal < 2) {
      let x0 = f.width, y0 = f.height, x1 = -1, y1 = -1;
      for (let y = 0, p = 0; y < f.height; y++) for (let x = 0; x < f.width; x++, p++) if (!skip[p]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; }
      if (x1 < 0) x0 = y0 = x1 = y1 = 0;
      const width = x1 - x0 + 1, height = y1 - y0 + 1;
      if (width * height < f.width * f.height) {
        const cut = (a: Uint8Array) => { const o = new Uint8Array(width * height); for (let y = 0; y < height; y++) o.set(a.subarray((y + y0) * f.width + x0, (y + y0) * f.width + x1 + 1), y * width); return o; };
        part = { ...f, x: f.x + x0, y: f.y + y0, width, height, indices: cut(f.indices) }; keep = cut(skip);
      }
    }
    // Skipping unchanged pixels usually helps, but can break up a repeating pattern. Try both and keep the smaller.
    const limit = Math.min(1 << bits, padded(base).length / 3), pack = (k: Uint8Array) => { const chosen = new Uint8Array(k.length); return { chosen, data: lzw(part.indices, k, clear ?? -1, pal, limit, bits, tolerance, chosen) }; };
    let { chosen, data }: { chosen: Uint8Array; data: Uint8Array } = pack(keep);
    if (keep.includes(1)) { const other = pack(keep.map((v) => (v === 2 ? 2 : 0))); if (other.data.length < data.length) ({ chosen, data } = other); }
    // Another program may already have packed this frame better than we can. Then its data goes in unchanged.
    let codes = bits, woven = 0;
    if (f.raw && f.raw.data.length <= data.length) { part = f; data = f.raw.data; codes = f.raw.min; woven = f.interlaced ? 0x40 : 0; chosen = f.indices; clear = f.transparent; }
    bytes(0x21, 0xf9, 4, (f.disposal << 2) | (clear !== undefined ? 1 : 0), ...w16(f.delay), clear ?? 0, 0);
    bytes(0x2c, ...w16(part.x), ...w16(part.y), ...w16(part.width), ...w16(part.height), (palette ? 0x80 | size(palette) : 0) | woven);
    if (palette) parts.push(padded(palette));
    bytes(codes); parts.push(data);
    draw(gif, { ...part, palette: base, indices: chosen, transparent: clear }, shown);
    dispose(gif, f, wanted, savedWanted); dispose(gif, f, shown, savedShown);
    onFrame?.(i);
  });
  bytes(0x3b);
  return concat(parts);
}

function lzw(px: Uint8Array, skip: Uint8Array, clearIndex: number, pal: Uint8Array, colours: number, min: number, tolerance: number, chosen: Uint8Array): Uint8Array {
  const reset = 1 << min, end = reset + 1, n = reset, near = new Int32Array(n * n).fill(-1);
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
    if (b === clearIndex || (b >= colours && a !== b)) continue; // never invent an index the palette lacks
    const d = a === b ? 0 : distance(pal[a * 3] - pal[b * 3], pal[a * 3 + 1] - pal[b * 3 + 1], pal[a * 3 + 2] - pal[b * 3 + 2]);
    if (a === b || (tolerance > 0 && d <= tolerance)) near[a * n + b] = d;
  }
  /** Cost of showing symbol s at pixel i, or -1 when that is not allowed. */
  const cost = (i: number, s: number) => s === clearIndex ? (skip[i] ? 0 : -1) : skip[i] === 2 ? -1 : near[px[i] * n + s];
  const out: number[] = []; let block: number[] = [], cur = 0, have = 0, width = min + 1, next = end + 1;
  const push = (v: number) => { block.push(v); if (block.length === 255) { out.push(255, ...block); block = []; } };
  const emit = (code: number) => { cur |= code << have; have += width; while (have >= 8) { push(cur & 255); cur >>>= 8; have -= 8; } };
  // Dictionary as a tree: each code's first child, next sibling, last symbol and parent.
  const child = new Int16Array(4096), sibling = new Int16Array(4096), symbol = new Uint8Array(4096), parent = new Int16Array(4096);
  for (let s = 0; s < reset; s++) symbol[s] = s;
  const clean = () => { child.fill(0); next = end + 1; width = min + 1; };
  let bestLength = 0, bestCode = 0, bestError = 0, budget = 0;
  const search = (code: number, i: number, length: number, error: number) => {
    if (length > bestLength || (length === bestLength && error < bestError)) { bestLength = length; bestCode = code; bestError = error; }
    if (i >= px.length) return;
    for (let c = child[code]; c; c = sibling[c]) {
      if (budget-- <= 0) return;
      const e = cost(i, symbol[c]);
      if (e >= 0) search(c, i + 1, length + 1, error + e);
    }
  };
  clean(); emit(reset);
  let i = 0, forced = -1, spent = 0, covered = 0, bestRate = 0;
  while (i < px.length) {
    bestLength = 0; bestError = Infinity; budget = 600;
    if (forced >= 0) search(forced, i + 1, 1, 0);
    else for (let s = 0; s < n; s++) { const e = cost(i, s); if (e >= 0) search(s, i + 1, 1, e); }
    emit(bestCode);
    for (let c = bestCode, k = i + bestLength - 1; k >= i; k--, c = parent[c]) chosen[k] = symbol[c];
    i += bestLength; spent++; covered += bestLength;
    if (i >= px.length) break;
    if (next < 4096) {
      // The new entry ends with the first symbol of the next code, so decide that symbol now.
      forced = skip[i] === 2 || (skip[i] && symbol[bestCode] === clearIndex) ? clearIndex : px[i];
      parent[next] = bestCode; symbol[next] = forced; child[next] = 0; sibling[next] = child[bestCode]; child[bestCode] = next;
      if (next === 1 << width && width < 12) width++;
      next++;
      if (next === 4096) { spent = covered = bestRate = 0; }
    } else {
      // Keep a full dictionary while it still works well, and start over when it stops helping.
      forced = -1;
      if (spent >= 256) { const rate = covered / spent; if (rate < bestRate * 0.95) { emit(reset); clean(); } bestRate = Math.max(bestRate, rate); spent = covered = 0; }
    }
  }
  emit(end); if (have > 0) push(cur & 255);
  if (block.length) out.push(block.length, ...block);
  out.push(0);
  return new Uint8Array(out);
}
