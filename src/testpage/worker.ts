import { settings } from '../settings.ts';
import { detect, inspect } from '../core/inspect.ts';
import { peakMemory, resetPeak } from '../engines/meter.ts';
import type { Job, Options, Result } from '../engines/types.ts';

/** One worker runs one file and is then ended, because WebAssembly memory never shrinks. */
self.onmessage = async (e: MessageEvent<{ file: File; options: Options; limitMs?: number; look?: boolean }>) => {
  const { file, options, limitMs, look } = e.data, began = performance.now();
  self.postMessage({ started: true });
  if (look) return void inspect(file).then((facts) => self.postMessage({ facts }));
  try {
    const kind = detect(new Uint8Array(await file.slice(0, 1024).arrayBuffer()));
    resetPeak();
    const run: ((j: Job) => Promise<Result>) | undefined =
      kind === 'jpeg' ? (await import('../engines/jpeg.ts')).compressJpeg
      : kind === 'png' ? (await import('../engines/png.ts')).compressPng
      : kind === 'gif' ? (await import('../engines/gif.ts')).compressGif
      : kind === 'pdf' ? (await import('../engines/pdf.ts')).compressPdf
      : ['mp4', 'mov', 'webm'].includes(kind) ? (await import('../engines/video.ts')).compressVideo
      : undefined;
    if (!file.size) throw new Error('This file is empty');
    if (!run) throw new Error(kind === 'unknown' ? 'This is not a kind of file this page knows' : 'Not supported yet');
    const media = kind === 'mp4' || kind === 'mov' || kind === 'webm';
    const bytes = new Uint8Array(media ? new ArrayBuffer(0) : await file.arrayBuffer());
    const result = await run({ file, bytes, options, deadline: began + (limitMs ?? (kind === 'pdf' ? settings.pdf.limitMs : options.mode === 'limit' ? settings.sizeLimit.limitMs : options.mode === 'custom' ? settings.custom.limitMs : settings.image.hardLimitMs)), progress: (text) => self.postMessage({ progress: text }) });
    const made = result.output instanceof Blob ? result.output.size : result.output?.length;
    if (options.mode === 'limit' && made !== undefined && made > options.limitBytes!) { Object.assign(result, { output: undefined, badge: 'Original kept', reason: `Could not get under your limit${result.reason ? `. ${result.reason}` : ''}` }); }
    const output = result.output && new Blob([result.output], { type: file.type });
    self.postMessage({ done: { ...result, output }, ms: performance.now() - began, memory: peakMemory() });
  } catch (err) {
    self.postMessage({ failed: (err as Error).message || String(err), ms: performance.now() - began, memory: peakMemory() });
  }
};
