import { loaded, own } from './asset.ts';

/**
 * Counts the memory a job uses: every WebAssembly heap that is still alive, plus the pixel buffers we hold.
 * That is how the plan defines its 300 MB budget, because browsers do not report a page's real use.
 */
const heaps = new Set<WebAssembly.Memory>();
let held = 0, peak = 0;
const now = () => { let n = held; for (const m of heaps) n += m.buffer.byteLength; return n; };
export const sample = () => (peak = Math.max(peak, now()));
export const hold = (bytes: number) => { held += bytes; sample(); };
export const release = (bytes: number) => { sample(); held -= bytes; };
export const peakMemory = () => sample();
export const resetPeak = () => { peak = 0; sample(); };

export function watch(exports: WebAssembly.Exports): WebAssembly.Memory[] {
  const found = Object.values(exports).filter((v): v is WebAssembly.Memory => v instanceof WebAssembly.Memory);
  for (const m of found) heaps.add(m);
  sample(); return found;
}
/** Forget an engine's heap once nothing refers to it any more, so the browser can free it. */
export const unwatch = (m: WebAssembly.Memory[]) => { sample(); for (const x of m) heaps.delete(x); };

const compiled = new Map<string, Promise<WebAssembly.Module>>();
export function compile(url: string): Promise<WebAssembly.Module> {
  let m = compiled.get(url);
  if (!m) { m = loaded(fetch(own(url)).then((r) => { if (!r.ok) throw new Error(`${r.status}`); return r.arrayBuffer(); }), url.split('/').pop()).then((b) => WebAssembly.compile(b)); compiled.set(url, m); }
  return m;
}

/** Starts an Emscripten engine and returns it with a way to drop its memory. */
export async function start<T>(factory: (o: object) => Promise<T>, url: string, options: object = {}): Promise<{ engine: T; stop(): void }> {
  const module = await compile(url); let memory: WebAssembly.Memory[] = [];
  const engine = await factory({
    noInitialRun: true, ...options,
    instantiateWasm(imports: WebAssembly.Imports, done: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) {
      WebAssembly.instantiate(module, imports).then((i) => { memory = watch(i.exports); for (const group of Object.values(imports)) memory.push(...watch(group as WebAssembly.Exports)); done(i, module); });
      return {};
    },
  });
  return { engine, stop: () => unwatch(memory) };
}
