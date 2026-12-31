import type { Facts } from '../core/inspect.ts';
import { NotLoaded, startWorker } from '../engines/asset.ts';
import type { Options, Result } from '../engines/types.ts';
import { settings } from '../settings.ts';
import { ROOM } from '../engines/storage.ts';
import workerUrl from './worker.ts?worker&url';

export interface Outcome { name: string; size: number; options: Options; ms: number; memory: number; result?: Omit<Result, 'output'> & { output?: Blob }; failed?: string; stopped?: boolean; /** It needs its password. */ locked?: boolean; notLoaded?: boolean; /** Which part, for a problem report. */ what?: string; /** Where a large result is kept until it is thrown away. */ folder?: string[] }

const notLoaded = new NotLoaded().message;
/** What browsers say when a part of the page could not be fetched: offline, or the page was published again while open. */
const loading = /dynamically imported module|importing a module script|failed to fetch|load failed|networkerror/i;

/** Large results stay in the browser's private storage. Each open page has a folder there, and a lock that says it is still open. */
const room = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`, lockName = (r: string) => `${ROOM}-${r}`; let jobs = 0, ours: Promise<void> | undefined;
type Folder = FileSystemDirectoryHandle & { keys(): AsyncIterable<string> };
/** Takes our lock, then removes what pages that are gone have left behind. */
const settleIn = () => (ours ??= (async () => {
  if (!navigator.locks || !navigator.storage?.getDirectory) return;
  await new Promise<void>((ok) => { navigator.locks.request(lockName(room), () => { ok(); return new Promise<void>(() => {}); }).catch(() => ok()); });
  try { const all = (await (await navigator.storage.getDirectory()).getDirectoryHandle(ROOM)) as Folder, open = new Set((await navigator.locks.query()).held?.map((l) => l.name)); for await (const r of all.keys()) if (!open.has(lockName(r))) await all.removeEntry(r, { recursive: true }).catch(() => {}); } catch { /* nothing there, or not allowed */ }
})());
/** Called when the app starts, so that a crash does not leave gigabytes behind. */
export const tidy = () => void settleIn();
/** Removes a job's files. A worker that was just ended may hold them a little longer. */
async function clear(folder: string[], tries = 5): Promise<void> {
  try { const all = await (await (await navigator.storage.getDirectory()).getDirectoryHandle(ROOM)).getDirectoryHandle(folder[0]); await all.removeEntry(folder[1], { recursive: true }); } catch (e) { if ((e as Error).name !== 'NotFoundError' && tries > 0) { await new Promise((ok) => setTimeout(ok, 1000)); return clear(folder, tries - 1); } }
}
/** For a result nobody needs any more. It waits, because the browser may still be saving it. */
export function discard(o: Outcome | undefined) { if (o?.folder) setTimeout(() => void clear(o.folder!), settings.video.discardMs); }

const pause = () => new Promise((ok) => setTimeout(ok, 300));
/** Runs a job in a worker of its own. Loading a part can fail once for no lasting reason (Safari does it without a connection, although the part is stored), so that is tried again. */
export async function runJob(file: File, options: Options, onProgress: (t: string) => void, limitMs?: number, stop?: AbortSignal): Promise<Outcome> {
  const first = await runOnce(file, options, onProgress, limitMs, stop); if (!first.notLoaded || stop?.aborted) return first;
  await pause(); if (stop?.aborted) return { ...first, failed: 'Stopped', stopped: true, notLoaded: undefined };
  const again = await runOnce(file, options, onProgress, limitMs, stop); return { ...again, what: again.what ?? `second try, after ${first.what}` };
}
async function runOnce(file: File, options: Options, onProgress: (t: string) => void, limitMs?: number, stop?: AbortSignal): Promise<Outcome> {
  await settleIn(); if (stop?.aborted) return { name: file.name, size: file.size, options, ms: 0, memory: 0, failed: 'Stopped', stopped: true };
  return new Promise((resolve) => {
    const folder = [room, String(++jobs)], w = startWorker(workerUrl), base = { name: file.name, size: file.size, options }, began = performance.now(); let started = false;
    const tooLong = () => end({ failed: 'This took too long, so it was ended' }), whole = setTimeout(tooLong, settings.hardStop.jobMs); let long = false, silence = setTimeout(tooLong, settings.hardStop.silenceMs);
    const end = (o: Partial<Outcome>) => { const keep = !!o.result?.output && (long || options.toVideo); if (keep) setTimeout(() => w.terminate(), 300); else { w.terminate(); if (long || options.toVideo) void clear(folder); } clearTimeout(whole); clearTimeout(silence); stop?.removeEventListener('abort', cancel); resolve({ ...base, ms: Math.round(performance.now() - began), memory: 0, ...o, ...(keep ? { folder } : {}) }); };
    const cancel = () => end({ failed: 'Stopped', stopped: true });
    stop?.addEventListener('abort', cancel);
    w.onmessage = ({ data }) => {
      clearTimeout(silence); silence = setTimeout(tooLong, settings.hardStop.silenceMs);
      if (data.started) started = true;
      else if (data.long) { long = true; clearTimeout(whole); }
      else if (data.progress) onProgress(data.progress);
      else end({ ms: Math.round(data.ms), memory: data.memory, result: data.done, ...(data.failed && (data.failed === notLoaded || loading.test(data.failed)) ? { failed: notLoaded, notLoaded: true, what: data.what ?? data.failed } : { failed: data.failed, locked: data.locked }) });
    };
    // A worker that never started was not loaded. One that started and then died without a word most likely ran out of memory.
    w.onerror = (e) => end(started ? { failed: e.message || 'The engine stopped, probably because it ran out of memory' } : { failed: notLoaded, notLoaded: true });
    w.postMessage({ file, options, limitMs, folder });
  });
}

/** Looks at a file in a worker too, because the file may be damaged or made to cause trouble. */
export async function inspectFile(file: File, picture?: number): Promise<Facts & { picture?: ImageBitmap }> { const f = await inspectOnce(file, picture); if (!f.notLoaded) return f; await pause(); return inspectOnce(file, picture); }
function inspectOnce(file: File, picture?: number): Promise<Facts & { picture?: ImageBitmap }> {
  return new Promise((resolve) => {
    const w = startWorker(workerUrl), none = (error: string): Facts => ({ name: file.name, size: file.size, claimed: file.type, kind: 'unknown', notes: [], error });
    const end = (f: Facts & { picture?: ImageBitmap }) => { clearTimeout(timer); w.terminate(); resolve(f); }, timer = setTimeout(() => end(none('Reading this file took too long')), settings.hardStop.inspectMs);
    w.onmessage = ({ data }) => { if (data.facts) end(picture ? { ...data.facts, picture: data.picture } : data.facts); }; w.onerror = () => end({ ...none(notLoaded), notLoaded: true });
    w.postMessage({ file, look: true, picture });
  });
}

/** Puts a file in a ZIP, in a worker. Null when it is no use, and nothing when it fails, because it is only an offer. */
export function pack(file: File, stop: AbortSignal): Promise<Blob | null | undefined> {
  return new Promise((resolve) => {
    const w = startWorker(workerUrl), end = (b?: Blob | null) => { clearTimeout(timer); w.terminate(); stop.removeEventListener('abort', cancel); resolve(b); }, cancel = () => end(), timer = setTimeout(cancel, settings.hardStop.jobMs);
    stop.addEventListener('abort', cancel); w.onmessage = ({ data }) => { if (data.packed !== undefined) end(data.packed); else if (data.failed) end(); }; w.onerror = cancel; w.postMessage({ file, pack: true });
  });
}

/** Draws one page of a PDF as a picture, in a worker like everything else that reads files. */
export async function drawPage(file: Blob, number: number, password?: string, stop?: AbortSignal): Promise<{ image: Blob; pages: number }> {
  try { return await drawOnce(file, number, password, stop); } catch (e) { const why = (e as Error).message; if (stop?.aborted || !(why === notLoaded || loading.test(why))) throw e; await pause(); return drawOnce(file, number, password, stop); }
}
function drawOnce(file: Blob, number: number, password?: string, stop?: AbortSignal): Promise<{ image: Blob; pages: number }> {
  return new Promise((ok, no) => {
    const w = startWorker(workerUrl), end = () => { clearTimeout(timer); w.terminate(); }, timer = setTimeout(() => { end(); no(new Error('Drawing this page took too long')); }, settings.pdf.drawMs);
    stop?.addEventListener('abort', () => { end(); no(new Error('Stopped')); });
    w.onmessage = ({ data }) => { if (data.page) { end(); ok(data.page); } else if (data.failed) { end(); no(new Error(data.failed)); } }; w.onerror = () => { end(); no(new Error(notLoaded)); };
    w.postMessage({ file, page: { number, password } });
  });
}
