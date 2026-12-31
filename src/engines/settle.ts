import { settings } from '../settings.ts';
import type { Badge, Result } from './types.ts';

/** `asked` says the user chose "No change", so getting it needs no explanation. The rule every type follows: Recommended must earn its place over "No change", and nothing may grow. */
export function settle(original: number, exact: Uint8Array<ArrayBuffer> | undefined, best: Result | undefined, why: string, detail: Record<string, unknown>, asked: boolean, least = settings.minExtraSaving): Result {
  const size = (r?: Result) => (r?.output instanceof Blob ? r.output.size : r?.output?.length) ?? Infinity;
  const floor = Math.min(original, exact?.length ?? Infinity), exactSize = exact?.length;
  if (best && size(best) < original && floor - size(best) > 0 && floor - size(best) >= least * original) return { ...best, exactSize, detail: { ...detail, ...best.detail } };
  const reason = best && !least ? 'Already small: these settings would not make it smaller' : best ? 'Already small: a smaller version would save too little to be worth any loss' : why;
  if (exact && exact.length < original) return { output: exact, badge: 'No change', reason: asked ? undefined : reason, exactSize, detail };
  return { badge: 'Original kept', reason, exactSize, detail };
}

/** The label a result has earned. It comes from the measured score alone, never from the settings that were asked for. */
export const grade = (score: number, reduced: boolean): Badge => (!(score >= settings.badge.high) ? 'Visible quality loss' : reduced || score < settings.badge.looksSame ? 'High quality' : 'Looks the same');
/** Dimensions with the longer side at most `side`. Never larger than they were. */
export const fit = (width: number, height: number, side = Infinity): [number, number] => { const k = Math.min(1, side / Math.max(width, height)); return [Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))]; };
/** The first setting to try for a wanted score, given the one that suits a score of 85. */
export const startFor = (usual: number, target: number) => (target < 85 ? Math.round(usual - (85 - target) * 0.9) : usual);

/** What a size limit ends with: a file that fits, or the smallest one that still looks acceptable, marked as over the limit. */
export function finishLimit(original: number, exact: Uint8Array<ArrayBuffer> | undefined, closest: Result | undefined, { leftOut: _, ...detail }: Record<string, unknown>): Result {
  const size = (closest?.output as Uint8Array | undefined)?.length ?? Infinity;
  if (closest && !closest.missed) return closest;
  if (closest && size < Math.min(original, exact?.length ?? Infinity)) return { ...closest, reason: 'Could not get under your limit' };
  if (exact && exact.length < original) return { output: exact, badge: 'No change', reason: 'Could not get under your limit', exactSize: exact.length, missed: true, detail };
  return { badge: 'Original kept', reason: 'Could not get under your limit', exactSize: exact?.length, missed: true, detail };
}
