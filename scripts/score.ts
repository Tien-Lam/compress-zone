/** Scores pictures in Node with the same engine the page uses. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface Api { memory: WebAssembly.Memory; alloc(n: number): number; dealloc(p: number, n: number): void; reference_new(p: number, w: number, h: number): number; reference_score(r: number, p: number): number; reference_free(r: number): void }
const api = (await WebAssembly.instantiate(readFileSync(join(import.meta.dirname, '../public/engines/ssim2.wasm')), {})).instance.exports as unknown as Api;
const put = (d: Uint8Array) => { const p = api.alloc(d.length); new Uint8Array(api.memory.buffer).set(d, p); return p; };
export function score(a: Uint8Array, b: Uint8Array, w: number, h: number): number {
  const pa = put(a), r = api.reference_new(pa, w, h), pb = put(b), s = api.reference_score(r, pb);
  api.reference_free(r); api.dealloc(pa, a.length); api.dealloc(pb, b.length); return s;
}
