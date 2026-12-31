import { detect, inspect } from '../core/inspect.ts';
import { loaded } from '../engines/asset.ts';
import { compressFile } from '../engines/compress.ts';
import { peakMemory, resetPeak } from '../engines/meter.ts';
import { useFolder } from '../engines/storage.ts';
import { PasswordNeeded, type Options } from '../engines/types.ts';
import { thumbnail } from './thumbnail.ts';

/** One worker runs one file and is then ended, because WebAssembly memory never shrinks. */
self.onmessage = async (e: MessageEvent<{ file: File; options: Options; limitMs?: number; look?: boolean; pack?: boolean; picture?: number; page?: { number: number; password?: string }; folder?: string[] }>) => {
  const { file, options, limitMs, look, pack, picture, page, folder } = e.data, began = performance.now();
  self.postMessage({ started: true });
  if (look) { const facts = await inspect(file), small = picture ? await thumbnail(file, facts, picture) : undefined; return void self.postMessage({ facts, picture: small }, { transfer: small ? [small] : [] }); }
  if (pack) { try { const { packFile } = await loaded(import('../core/pack.ts')); self.postMessage({ packed: (await packFile(file, file.name, file.lastModified)) ?? null }); } catch (err) { self.postMessage({ failed: (err as Error).message || String(err) }); } return; }
  if (page) { try { const { pageImage } = await loaded(import('../engines/pdf-render.ts')), done = await pageImage(new Uint8Array(await file.arrayBuffer()), page.number, page.password); self.postMessage({ page: done }); } catch (err) { self.postMessage({ failed: (err as Error).message || String(err) }); } return; }
  resetPeak(); useFolder(folder);
  // A video can take as long as it needs, provided that it goes on reporting.
  if (['mp4', 'mov', 'webm'].includes(detect(new Uint8Array(await file.slice(0, 1024).arrayBuffer().catch(() => new ArrayBuffer(0)))))) self.postMessage({ long: true });
  try { const done = await compressFile(file, options, began, (text) => self.postMessage({ progress: text }), limitMs); self.postMessage({ done, ms: performance.now() - began, memory: peakMemory() }); }
  catch (err) { self.postMessage({ failed: (err as Error).message || String(err), what: (err as { what?: string }).what, locked: err instanceof PasswordNeeded || undefined, ms: performance.now() - began, memory: peakMemory() }); }
};
