import type { Options, Result } from '../engines/types.ts';

export interface Outcome { name: string; size: number; options: Options; ms: number; memory: number; result?: Omit<Result, 'output'> & { output?: Blob }; failed?: string; stopped?: boolean }

const notLoaded = 'Could not load the compressor. Check your connection and reload the page';
/** What browsers say when a part of the page could not be fetched: offline, or the page was published again while open. */
const loading = /dynamically imported module|importing a module script|failed to fetch|load failed|networkerror/i;

export function runJob(file: File, options: Options, onProgress: (t: string) => void, limitMs?: number, stop?: AbortSignal): Promise<Outcome> {
  return new Promise((resolve) => {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }), base = { name: file.name, size: file.size, options }, began = performance.now(); let started = false;
    const end = (o: Partial<Outcome>) => { w.terminate(); stop?.removeEventListener('abort', cancel); resolve({ ...base, ms: Math.round(performance.now() - began), memory: 0, ...o }); };
    const cancel = () => end({ failed: 'Stopped', stopped: true });
    stop?.addEventListener('abort', cancel);
    w.onmessage = ({ data }) => {
      if (data.started) started = true;
      else if (data.progress) onProgress(data.progress);
      else end({ ms: Math.round(data.ms), memory: data.memory, result: data.done, failed: data.failed && loading.test(data.failed) ? notLoaded : data.failed });
    };
    // A worker that never started was not loaded. One that started and then died without a word most likely ran out of memory.
    w.onerror = (e) => end({ failed: !started ? notLoaded : e.message || 'The engine stopped, probably because it ran out of memory' });
    w.postMessage({ file, options, limitMs });
  });
}
