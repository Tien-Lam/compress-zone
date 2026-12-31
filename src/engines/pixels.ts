import { asset } from './asset.ts';
import { crop, hasAlpha, toRgb, type Pixels, type Rect } from '../core/crops.ts';
import { compile, sample, unwatch, watch } from './meter.ts';

interface Api { memory: WebAssembly.Memory; alloc(n: number): number; dealloc(p: number, n: number): void }
interface ScoreApi extends Api { reference_new(p: number, w: number, h: number): number; reference_score(r: number, p: number): number }
interface QuantApi extends Api { quantize(p: number, w: number, h: number, colours: number, speed: number, dither: number, out: number, pal: number): number }

const fresh = async <T extends Api>(url: string) => (await WebAssembly.instantiate(await compile(url), {})).exports as unknown as T;
const put = (api: Api, data: Uint8Array | Uint8ClampedArray) => { const p = api.alloc(data.length); new Uint8Array(api.memory.buffer).set(data, p); return p; };

/** SSIMULACRA2 against fixed areas of one original. Give it either the whole result or just the same areas. */
export class Reference {
  private refs: { ref: number; index: number; background?: number }[] = [];
  readonly areas: Rect[]; private api: ScoreApi; private heap: WebAssembly.Memory[];
  private constructor(api: ScoreApi, areas: Rect[]) { this.api = api; this.areas = areas; this.heap = watch(api as unknown as WebAssembly.Exports); }

  static of(original: Pixels, areas: Rect[]): Promise<Reference> { return Reference.ofParts(areas, areas.map((a) => crop(original, a))); }
  static async ofParts(areas: Rect[], parts: Pixels[]): Promise<Reference> {
    const r = new Reference(await fresh<ScoreApi>(asset('engines/ssim2.wasm')), areas);
    areas.forEach((a, index) => {
      const part = parts[index];
      for (const background of hasAlpha(part) ? [0, 255] : [undefined]) {
        const rgb = toRgb(part, background), p = put(r.api, rgb), ref = r.api.reference_new(p, a.width, a.height);
        r.api.dealloc(p, rgb.length);
        if (!ref) throw new Error('This picture is too small to score');
        r.refs.push({ ref, index, background });
      }
    });
    sample(); return r;
  }
  /** The worst area decides. `parts` holds one picture per area. */
  scoreParts(parts: Pixels[]): number {
    let worst = 100;
    for (const { ref, index, background } of this.refs) {
      const rgb = toRgb(parts[index], background), p = put(this.api, rgb);
      worst = Math.min(worst, this.api.reference_score(ref, p)); this.api.dealloc(p, rgb.length);
    }
    sample(); return worst;
  }
  score(result: Pixels): number { return this.scoreParts(this.areas.map((a) => crop(result, a))); }
  /** Each set has an engine of its own, so its memory really goes away. */
  free() { unwatch(this.heap); this.refs = []; this.api = undefined as never; }
}

export async function quantize(p: Pixels, colours: number, dither = 1, speed = 4): Promise<{ indices: Uint8Array; palette: Uint8Array }> {
  const api = await fresh<QuantApi>(asset('engines/quant.wasm')), engine = watch(api as unknown as WebAssembly.Exports), n = p.width * p.height;
  const input = put(api, p.data), out = api.alloc(n), pal = api.alloc(1024);
  const count = api.quantize(input, p.width, p.height, colours, speed, dither, out, pal);
  sample();
  const heap = new Uint8Array(api.memory.buffer), result = { indices: heap.slice(out, out + n), palette: heap.slice(pal, pal + count * 4) };
  unwatch(engine);
  if (!count) throw new Error('Could not build a palette');
  return result;
}

/** Fingerprint of decoded pixels, so two pictures can be compared without holding both. */
export function fingerprint(d: Uint8Array | Uint8ClampedArray): string {
  const w = new Uint32Array(d.buffer, d.byteOffset, d.length >> 2); let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < w.length; i++) { a = Math.imul(a ^ w[i], 0x01000193); b = Math.imul(b ^ w[i], 0x85ebca6b) ^ (b >>> 13); }
  return `${a >>> 0}-${b >>> 0}-${d.length}`;
}
