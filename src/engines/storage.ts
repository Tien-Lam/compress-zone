import { Unsupported } from './types.ts';
import { settings } from '../settings.ts';

/** Somewhere to put a large result while it is being made: the browser's private storage, or memory where there is none. */
export interface Store { size: number; write(b: Uint8Array, at?: number): void; done(): Promise<Blob>; drop(): Promise<void> }
export const ROOM = 'compress-zone-video';
type Handle = { write(b: Uint8Array, o: { at: number }): number; flush(): void; close(): void };

let folder: string[] | undefined, made = 0;
/** Each job has a folder of its own, so that the page can remove it whatever happened to the worker. */
export const useFolder = (path?: string[]) => { folder = path; made = 0; };

export async function openStore(expected: number, phone: boolean): Promise<Store> {
  // Small results do not need the disk. In an emulated phone, videos kept there sometimes did not load at all.
  if (expected <= (phone ? settings.video.smallBytesPhone : settings.video.smallBytes)) return inMemory();
  const dir = await place(); if (!dir) { if (expected > (phone ? settings.video.memoryBytesPhone : settings.video.memoryBytes)) throw new Unsupported('This browser offers no storage for a video this large, which is usual in a private window. Try a normal window'); return inMemory(); }
  // The finished file and the copy that is saved have to fit.
  const e = await navigator.storage.estimate?.().catch(() => undefined); if (e?.quota !== undefined && e.quota - (e.usage ?? 0) < expected * 2) throw new Unsupported(`Not enough free space on this device. This needs about ${Math.ceil((expected * 2) / 1e6)} MB`);
  const name = `${++made}`, file = await dir.getFileHandle(name, { create: true }), h = (await (file as unknown as { createSyncAccessHandle(): Promise<Handle> }).createSyncAccessHandle()); let open = true;
  // Files hold tens of thousands of small pieces, and each write takes a moment of its own, so pieces that follow each other are written together.
  const put = (b: Uint8Array, at: number) => { for (let from = 0; from < b.length;) { let n = 0; try { n = h.write(from ? b.subarray(from) : b, { at: at + from }); } catch (err) { throw full(err); } if (!n) throw full(); from += n; } };
  const waiting = new Uint8Array(1 << 20); let held = 0, start = 0; const empty = () => { if (held) { const n = held; held = 0; put(waiting.subarray(0, n), start); } };
  const close = () => { if (open) { open = false; try { h.flush(); } finally { h.close(); } } };
  const s: Store = { size: 0,
    write(b, at = s.size) { if (at !== start + held || held + b.length > waiting.length) empty(); if (b.length > waiting.length / 2) put(b, at); else { if (!held) start = at; waiting.set(b, held); held += b.length; } s.size = Math.max(s.size, at + b.length); },
    async done() { try { empty(); close(); } catch (err) { throw full(err); } return file.getFile(); }, async drop() { try { close(); } catch { /* it goes anyway */ } await dir.removeEntry(name).catch(() => {}); } };
  return s;
}
const full = (e?: unknown) => (!e || /quota|space/i.test(`${(e as Error).name} ${(e as Error).message}`) ? new Unsupported('This device ran out of free space') : e);
async function place(): Promise<FileSystemDirectoryHandle | undefined> {
  if (!folder || !navigator.storage?.getDirectory || !('createSyncAccessHandle' in (globalThis.FileSystemFileHandle?.prototype ?? {}))) return;
  try { let d = await navigator.storage.getDirectory(); for (const f of [ROOM, ...folder]) d = await d.getDirectoryHandle(f, { create: true }); return d; } catch { return; }
}
function inMemory(): Store {
  const PAGE = 4e6; let pages: Uint8Array<ArrayBuffer>[] = [];
  const s: Store = { size: 0,
    write(b, at = s.size) { for (let from = 0; from < b.length;) { const p = Math.floor((at + from) / PAGE), o = (at + from) % PAGE, n = Math.min(b.length - from, PAGE - o); while (pages.length <= p) pages.push(new Uint8Array(PAGE)); pages[p].set(b.subarray(from, from + n), o); from += n; } s.size = Math.max(s.size, at + b.length); },
    async done() { const b = new Blob(pages.map((p, i) => p.subarray(0, Math.min(PAGE, s.size - i * PAGE)))); pages = []; return b; }, async drop() { pages = []; } };
  return s;
}
