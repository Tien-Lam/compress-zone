import { settings } from '../settings.ts';

export interface Rect { x: number; y: number; width: number; height: number }
export interface Pixels { data: Uint8Array | Uint8ClampedArray; width: number; height: number }

/**
 * Picks where to score: a spread of busy and smooth areas for the search, and different ones for the final check.
 * Positions are multiples of 16 so a crop falls on the same JPEG blocks as the full image.
 */
export function chooseCrops(p: Pixels, wholeBelowPixels = settings.crops.wholeBelowPixels): { search: Rect[]; check: Rect[] } {
  const { size, count, align } = settings.crops, w = p.width, h = p.height;
  if (w * h <= wholeBelowPixels || (w <= size && h <= size)) { const all = [{ x: 0, y: 0, width: w, height: h }]; return { search: all, check: all }; }
  const cw = Math.min(size, w), ch = Math.min(size, h), found: { rect: Rect; detail: number }[] = [];
  const spots = (length: number, crop: number) => {
    const room = Math.floor((length - crop) / align) * align, n = Math.ceil(length / crop);
    return [...new Set(Array.from({ length: n }, (_, i) => n < 2 ? 0 : Math.round((room * i) / (n - 1) / align) * align))];
  };
  for (const y of spots(h, ch)) for (const x of spots(w, cw)) {
    let detail = 0;
    for (let j = 0; j < ch - 4; j += 8) for (let i = 0; i < cw - 4; i += 8) {
      const o = ((y + j) * w + x + i) * 4;
      detail += Math.abs(p.data[o + 1] - p.data[o + 9]) + Math.abs(p.data[o + 1] - p.data[o + w * 8 + 1]);
    }
    found.push({ rect: { x, y, width: cw, height: ch }, detail });
  }
  found.sort((a, b) => b.detail - a.detail);
  // Fine texture hides damage and smooth areas show it, so search both: two busy areas, one middling, one smooth.
  // Nearly flat areas (sky, blank paper) say little and are left to the final check.
  const lively = found.filter((f, i) => i === 0 || f.detail > found[0].detail * 0.03), n = lively.length;
  const picks = [...new Set(n <= count ? lively : [lively[0], lively[n >> 3], lively[n >> 1], lively[n - 1]])];
  const search = picks, rest = found.filter((f) => !picks.includes(f)), step = Math.max(1, Math.floor(rest.length / count));
  const check = rest.length ? Array.from({ length: Math.min(count, rest.length) }, (_, i) => rest[i * step]) : search;
  return { search: search.map((f) => f.rect), check: check.map((f) => f.rect) };
}

/** Areas that together cover a whole frame, in an order that jumps about, so that any few in a row are spread out. A video is scored on one of them per frame. */
export function cover(width: number, height: number, wholeBelowPixels: number): Rect[] {
  if (width * height <= wholeBelowPixels) return [{ x: 0, y: 0, width, height }];
  const { size, align } = settings.crops, w = Math.min(size, width), h = Math.min(size, height), out: Rect[] = [];
  const spots = (length: number, part: number) => { const n = Math.ceil(length / part); return Array.from({ length: n }, (_, i) => (n < 2 ? 0 : Math.floor(((length - part) * i) / (n - 1) / align) * align)); };
  for (const y of spots(height, h)) for (const x of spots(width, w)) out.push({ x, y, width: w, height: h });
  const n = out.length; let step = Math.max(1, Math.round(n * 0.38)); const shared = (a: number, b: number): number => (b ? shared(b, a % b) : a); while (shared(step, n) > 1) step++;
  return out.map((_, i) => out[(i * step) % n]);
}

export function crop(p: Pixels, r: Rect): Pixels {
  const out = new Uint8ClampedArray(r.width * r.height * 4);
  for (let y = 0; y < r.height; y++) { const at = ((r.y + y) * p.width + r.x) * 4; out.set(p.data.subarray(at, at + r.width * 4), y * r.width * 4); }
  return { data: out, width: r.width, height: r.height };
}
export const hasAlpha = (p: Pixels) => { for (let i = 3; i < p.data.length; i += 4) if (p.data[i] !== 255) return true; return false; };

/** RGB for the metric. Transparent pictures are laid over a flat grey first. */
export function toRgb(p: Pixels, background?: number): Uint8Array {
  const n = p.width * p.height, out = new Uint8Array(n * 3);
  for (let i = 0, s = 0, d = 0; i < n; i++, s += 4, d += 3) {
    const a = background === undefined ? 255 : p.data[s + 3];
    for (let k = 0; k < 3; k++) out[d + k] = a === 255 ? p.data[s + k] : Math.round((p.data[s + k] * a + background! * (255 - a)) / 255);
  }
  return out;
}

/** Lanczos-3 reduction, weighted by transparency so hidden colours do not bleed in. */
export function shrink(p: Pixels, width: number, height: number): Pixels {
  if (width === p.width && height === p.height) return p;
  const weights = (from: number, to: number) => {
    const ratio = from / to, reach = 3 * Math.max(1, ratio), kernel = (x: number) => (x === 0 ? 1 : Math.abs(x) >= 3 ? 0 : (3 * Math.sin(Math.PI * x) * Math.sin((Math.PI * x) / 3)) / (Math.PI * Math.PI * x * x));
    return Array.from({ length: to }, (_, i) => {
      const centre = (i + 0.5) * ratio - 0.5, first = Math.max(0, Math.ceil(centre - reach)), last = Math.min(from - 1, Math.floor(centre + reach));
      const w = Float32Array.from({ length: last - first + 1 }, (_, k) => kernel((first + k - centre) / Math.max(1, ratio))), sum = w.reduce((a, b) => a + b, 0);
      return { first, w: w.map((v) => v / sum) };
    });
  };
  const wx = weights(p.width, width), wy = weights(p.height, height), out = new Uint8ClampedArray(width * height * 4);
  // Rows are shrunk only as they are needed, so a large picture never needs a second full-size buffer.
  const rows = new Map<number, Float32Array>();
  const row = (y: number) => {
    let r = rows.get(y);
    if (!r) {
      r = new Float32Array(width * 4);
      for (let x = 0; x < width; x++) {
        const { first, w } = wx[x]; let R = 0, G = 0, B = 0, A = 0;
        for (let k = 0, s = (y * p.width + first) * 4; k < w.length; k++, s += 4) { const a = w[k] * p.data[s + 3]; R += a * p.data[s]; G += a * p.data[s + 1]; B += a * p.data[s + 2]; A += a; }
        r[x * 4] = R; r[x * 4 + 1] = G; r[x * 4 + 2] = B; r[x * 4 + 3] = A;
      }
      rows.set(y, r);
    }
    return r;
  };
  for (let y = 0; y < height; y++) {
    const { first, w } = wy[y], acc = new Float32Array(width * 4);
    for (const k of rows.keys()) if (k < first) rows.delete(k);
    for (let k = 0; k < w.length; k++) { const r = row(first + k); for (let i = 0; i < acc.length; i++) acc[i] += r[i] * w[k]; }
    for (let x = 0; x < width; x++) { const o = (y * width + x) * 4, a = acc[x * 4 + 3]; if (a > 0) for (let k = 0; k < 3; k++) out[o + k] = acc[x * 4 + k] / a; out[o + 3] = a; }
  }
  return { data: out, width, height };
}
