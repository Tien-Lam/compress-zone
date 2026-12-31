import type { Facts, Kind } from '../core/inspect.ts';
import type { Mode } from '../engines/types.ts';
import { settings } from '../settings.ts';
import { text } from './text.ts';

/** Which limit applies: GIFs, PDFs and videos are much larger than pictures, so they have one of their own. */
export type Family = 'picture' | 'gif' | 'pdf' | 'video';
export const isVideo = (k: Kind) => k === 'mp4' || k === 'mov' || k === 'webm';
export const familyOf = (k: Kind): Family => (k === 'gif' || k === 'pdf' ? k : isVideo(k) ? 'video' : 'picture');
const frames = (f: Facts) => (f.width ?? 0) * (f.height ?? 0) * (f.frames ?? 1);

/** Why a file cannot be compressed here, or nothing when it can. */
export function refusal(f: Facts, phone: boolean, encoder = true): string | undefined {
  const pixels = (f.width ?? 0) * (f.height ?? 0), mp = Math.round(pixels / 1e6);
  if (!f.size) return text.refused.empty;
  if (f.kind === 'unknown' && f.error) return text.refused.damaged(f.error);
  if (f.kind === 'pdf') return f.size > settings.pdf.maxFileBytes ? text.refused.bytes(settings.pdf.maxFileBytes) : phone && f.size > settings.app.phone.maxPdfBytes ? text.refused.phoneBytes(settings.app.phone.maxPdfBytes) : undefined;
  if (isVideo(f.kind)) {
    if (!encoder) return text.refused.noEncoder; if (f.error) return text.refused.damaged(f.error.replace(/\.$/, ''));
    return f.size > settings.video.maxFileBytes ? text.refused.videoBytes(settings.video.maxFileBytes) : phone && f.size > settings.video.maxFileBytesPhone ? text.refused.phoneVideoBytes(settings.video.maxFileBytesPhone) : undefined;
  }
  if (!['jpeg', 'png', 'webp', 'gif'].includes(f.kind)) return text.refused.type(f.kind);
  if (f.error) return text.refused.damaged(f.error.replace(/\.$/, ''));
  if (f.kind === 'webp' && f.animated) return text.refused.animatedWebp;
  if (pixels > settings.image.maxPixels) return text.refused.pixels(mp);
  if (phone && f.kind !== 'gif' && pixels > settings.app.phone.maxPixels) return text.refused.phonePixels(mp);
  if (phone && f.kind === 'gif' && (frames(f) > settings.app.phone.maxGifPixels || pixels > settings.app.phone.maxGifFrame)) return text.refused.phoneGif;
}
/** Whether a ZIP is worth trying: a sound file of a type that has no engine here. */
export const zippable = (f: Facts, phone: boolean) => f.size > 0 && !f.error && (['unknown', 'heic', 'mkv'].includes(f.kind) || (f.kind === 'webp' && !!f.animated)) && f.size <= (phone ? settings.zip.maxBytesPhone : settings.zip.maxBytes);
/** Rough memory a job will need, from what was measured: 270 MB for 12 megapixels, 400 MB for a large GIF, and for a PDF several copies of it on top of its largest photo. A video is read a little at a time. */
export const estimate = (f: Facts) => (isVideo(f.kind) ? 700e6 : f.kind === 'pdf' ? 300e6 + f.size * 6 : f.kind === 'gif' ? 150e6 + frames(f) * 5 : 40e6 + (f.width ?? 0) * (f.height ?? 0) * 23);
/** Phones run one job at a time. Computers run as many as fit, up to half the processor cores, and one video. A single job may always run. */
export const mayStart = (running: Facts[], next: Facts, phone: boolean, cores: number) =>
  !running.length || (!phone && !(isVideo(next.kind) && running.some((f) => isVideo(f.kind))) && running.length < Math.min(settings.app.maxJobs, Math.max(1, Math.floor(cores / 2))) && [...running, next].reduce((n, f) => n + estimate(f), 0) <= settings.app.memoryBudget);

/** Things people should know before the work starts. */
export function notes(f: Facts, mode: Mode, firefox = false, phone = false): string[] {
  const n = text.note, out: string[] = [], limited = mode === 'limit';
  if (f.kind === 'pdf') return [f.notes.includes('Digitally signed') && n.signed, f.notes.includes('Has pictures') && (limited ? n.pdfLimit : mode === 'recommended' && n.pdfDpi)].filter((x) => typeof x === 'string');
  if (isVideo(f.kind)) return mode === 'exact' ? [] : f.hdr ? [n.hdrVideo] : [firefox && n.firefox, limited && n.videoLimit, (f.duration ?? 0) * (f.width ?? 0) * (f.height ?? 0) > settings.app.slowVideo && n.slowVideo].filter((x) => typeof x === 'string');
  if (f.kind === 'png' && f.animated) return [n.animatedPng];
  if (limited) { if (f.hdr && f.kind === 'jpeg') out.push(n.hdr); if (f.motionPhoto) out.push(n.motion); out.push(n.dimensions); }
  if (f.kind === 'gif' && frames(f) > (phone ? settings.app.phone : settings.app).slowGifPixels) out.push(n.slow);
  return out;
}

/** A size in pixels the way the picture is seen, not the way it is stored. */
export const seen = (f: Facts, size = `${f.width} x ${f.height}`) => (f.turned ? size.split(' x ').reverse().join(' x ') : size);
/** holiday.JPG becomes holiday-smaller.JPG, so it never replaces the original. */
export function resultName(name: string, ending?: string): string { const m = /^(.+?)(\.[^.]{1,5})?$/s.exec(name); return m ? `${m[1]}-smaller${ending ?? m[2] ?? ''}` : name; }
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
