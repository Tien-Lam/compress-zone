import { settings } from '../settings.ts';
import type { Result } from './types.ts';

/** `asked` says the user chose "No change", so getting it needs no explanation. The rule every type follows: Recommended must earn its place over "No change", and nothing may grow. */
export function settle(original: number, exact: Uint8Array<ArrayBuffer> | undefined, best: Result | undefined, why: string, detail: Record<string, unknown>, asked: boolean): Result {
  const size = (r?: Result) => (r?.output instanceof Blob ? r.output.size : r?.output?.length) ?? Infinity;
  const floor = Math.min(original, exact?.length ?? Infinity), exactSize = exact?.length;
  if (best && size(best) < original && floor - size(best) >= settings.minExtraSaving * original) return { ...best, exactSize, detail };
  const reason = best ? 'Already small: a smaller version would save too little to be worth any loss' : why;
  if (exact && exact.length < original) return { output: exact, badge: 'No change', reason: asked ? undefined : reason, exactSize, detail };
  return { badge: 'Original kept', reason, exactSize, detail };
}
