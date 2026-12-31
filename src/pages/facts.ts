/** The numbers the public pages show. They are read from the measurements when the site is built, so a page cannot say anything else. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface Measured { files: { name: string; size: number; failed?: string; result?: { output?: number; badge: string; missed?: boolean } }[] }
const files = (...names: string[]) => names.flatMap((n) => (JSON.parse(readFileSync(join(import.meta.dirname, '../../results', `${n}.json`), 'utf8')) as Measured).files).filter((f) => f.result && !f.failed);
/** Every file that came back counts. One that was kept as it was counts as 0% saved. */
export function facts(...names: string[]) { return sum(files(...names)); }
function sum(all: ReturnType<typeof files>) {
  const kept = all.filter((f) => f.result!.badge === 'Original kept').length, one = (f: (typeof all)[number]) => 100 - (100 * (f.result!.output ?? f.size)) / f.size;
  const saved = all.map(one).sort((a, b) => a - b), middle = (v: number[]) => (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2;
  return { count: all.length, kept, smaller: all.length - kept, middle: Math.round(middle(saved)), low: Math.round(saved[Math.floor(saved.length / 4)]), high: Math.round(saved[Math.floor((saved.length * 3) / 4)]),
    /** Among the files that got smaller, for videos: the rest are kept as they were. */
    middleSmaller: Math.round(middle(saved.slice(kept))), tenOrMore: saved.filter((v) => v >= 10).length, fitted: all.filter((f) => !f.result!.missed).length, /** Made by scripts/make-testfiles.sh and for phase 2, from other test files. */ own: all.filter((f) => /^(clip-|lossless-|lossy95-)/.test(f.name)).length, visible: all.filter((f) => f.result!.badge === 'Visible quality loss').length };
}
export const measured = {
  photo: facts('phase-2/photos'), /** Without the files that were under 100 KB from the start. */ photo100: sum(files('phase-2/photos-100kb-private').filter((f) => f.size > 100_000)), png: facts('phase-2/screenshots'), pngExact: facts('phase-2/screenshots-exact'), webp: facts('phase-2/webp'),
  gif: facts('phase-5/gif'), gifHalf: facts('phase-2/gif-half'), gifVideo: facts('phase-4/gif-to-mp4'),
  pdf: facts('phase-3/real-held-1', 'phase-3/real-held-2'), pdfExact: facts('phase-3/real-held-exact-1', 'phase-3/real-held-exact-2'),
  mac: facts('phase-4/macbook'), surface: facts('phase-4/surface-e403e1c'), linux: facts('phase-4/linux'), macHalf: facts('phase-4/macbook-half'),
};
