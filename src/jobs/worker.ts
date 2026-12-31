import { inspect } from '../core/inspect.ts';
import { compressFile } from '../engines/compress.ts';
import { peakMemory, resetPeak } from '../engines/meter.ts';
import type { Options } from '../engines/types.ts';
import { thumbnail } from './thumbnail.ts';

/** One worker runs one file and is then ended, because WebAssembly memory never shrinks. */
self.onmessage = async (e: MessageEvent<{ file: File; options: Options; limitMs?: number; look?: boolean; picture?: number }>) => {
  const { file, options, limitMs, look, picture } = e.data, began = performance.now();
  self.postMessage({ started: true });
  if (look) { const facts = await inspect(file), small = picture ? await thumbnail(file, facts, picture) : undefined; return void self.postMessage({ facts, picture: small }, { transfer: small ? [small] : [] }); }
  resetPeak();
  try { const done = await compressFile(file, options, began, (text) => self.postMessage({ progress: text }), limitMs); self.postMessage({ done, ms: performance.now() - began, memory: peakMemory() }); }
  catch (err) { self.postMessage({ failed: (err as Error).message || String(err), what: (err as { what?: string }).what, ms: performance.now() - began, memory: peakMemory() }); }
};
