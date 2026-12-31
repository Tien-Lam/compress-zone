import type { Facts, Kind } from '../core/inspect.ts';
import { settings } from '../settings.ts';
import { text } from './text.ts';

/** Which limit applies: GIFs are much larger than pictures, so they have one of their own. */
export type Family = 'picture' | 'gif';
export const familyOf = (k: Kind): Family => (k === 'gif' ? 'gif' : 'picture');
const frames = (f: Facts) => (f.width ?? 0) * (f.height ?? 0) * (f.frames ?? 1);

/** Why a file cannot be compressed here, or nothing when it can. */
export function refusal(f: Facts, phone: boolean): string | undefined {
  const pixels = (f.width ?? 0) * (f.height ?? 0), mp = Math.round(pixels / 1e6);
  if (!f.size) return text.refused.empty;
  if (f.kind === 'unknown' && f.error) return text.refused.damaged(f.error);
  if (!['jpeg', 'png', 'webp', 'gif'].includes(f.kind)) return text.refused.type(f.kind);
  if (f.error) return text.refused.damaged(f.error.replace(/\.$/, ''));
  if (f.kind === 'webp' && f.animated) return text.refused.animatedWebp;
  if (pixels > settings.image.maxPixels) return text.refused.pixels(mp);
  if (phone && f.kind !== 'gif' && pixels > settings.app.phone.maxPixels) return text.refused.phonePixels(mp);
  if (phone && f.kind === 'gif' && frames(f) > settings.app.phone.maxGifPixels) return text.refused.phoneGif;
}
/** Rough memory a job will need, from what phase 1 measured: 270 MB for 12 megapixels, 400 MB for a large GIF. */
export const estimate = (f: Facts) => (f.kind === 'gif' ? 150e6 + frames(f) * 5 : 40e6 + (f.width ?? 0) * (f.height ?? 0) * 23);
/** Phones run one job at a time. Computers run as many as fit, up to half the processor cores. A single job may always run. */
export const mayStart = (running: Facts[], next: Facts, phone: boolean, cores: number) =>
  !running.length || (!phone && running.length < Math.min(settings.app.maxJobs, Math.max(1, Math.floor(cores / 2))) && [...running, next].reduce((n, f) => n + estimate(f), 0) <= settings.app.memoryBudget);

/** Things people should know before the work starts. */
export function notes(f: Facts, limited: boolean): string[] {
  const n = text.note, out: string[] = [];
  if (f.kind === 'png' && f.animated) return [n.animatedPng];
  if (limited) { if (f.hdr && f.kind === 'jpeg') out.push(n.hdr); if (f.motionPhoto) out.push(n.motion); out.push(n.dimensions); }
  if (f.kind === 'gif' && frames(f) > settings.app.slowGifPixels) out.push(n.slow);
  return out;
}

/** holiday.JPG becomes holiday-smaller.JPG, so it never replaces the original. */
export function resultName(name: string): string { const m = /^(.+?)(\.[^.]{1,5})?$/s.exec(name); return m ? `${m[1]}-smaller${m[2] ?? ''}` : name; }
/** Two files with one name would overwrite each other in a ZIP. */
export function distinct(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => { let out = name; for (let i = 2; used.has(out.toLowerCase()); i++) out = name.replace(/(\.[^.]*)?$/, (ext) => ` (${i})${ext}`); used.add(out.toLowerCase()); return out; });
}
/** Reads "200", "1.5", "1,5", "1,000" and "500 KB". A comma before exactly three digits separates thousands, unless a zero comes first. */
export function readLimit(value: string, unit: number): number | undefined {
  const m = /^(\d[\d.,]*|[.,]\d+)\s*([km])?b?$/i.exec(value.trim()); if (!m) return;
  const v = Number(/^[1-9]\d{0,2}(,\d{3})+$/.test(m[1]) ? m[1].replaceAll(',', '') : m[1].replace(',', '.')), bytes = v * (m[2] ? (m[2].toLowerCase() === 'k' ? 1000 : 1e6) : unit);
  return Number.isFinite(bytes) && bytes >= 1 ? Math.floor(bytes) : undefined;
}
