import type { Options, Result } from '../engines/types.ts';

export interface Outcome { name: string; size: number; options: Options; ms: number; memory: number; result?: Omit<Result, 'output'> & { output?: Blob }; failed?: string }

export function runJob(file: File, options: Options, onProgress: (t: string) => void, limitMs?: number): Promise<Outcome> {
  return new Promise((resolve) => {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }), base = { name: file.name, size: file.size, options };
    const end = (o: Partial<Outcome>) => { w.terminate(); resolve({ ...base, ms: 0, memory: 0, ...o }); };
    w.onmessage = ({ data }) => {
      if (data.progress) onProgress(data.progress);
      else end({ ms: Math.round(data.ms), memory: data.memory, result: data.done, failed: data.failed });
    };
    w.onerror = (e) => end({ failed: e.message || 'The engine stopped, probably because it ran out of memory' });
    w.postMessage({ file, options, limitMs });
  });
}
