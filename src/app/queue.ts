import type { Facts } from '../core/inspect.ts';
import type { Options } from '../engines/types.ts';
import { discard, inspectFile, pack, runJob, type Outcome } from '../jobs/run.ts';
import { cores, phone } from './device.ts';
import { lookForUpdate, replaced } from './offline.ts';
import { mayStart, refusal, resultName, zippable } from './plan.ts';
import { text } from './text.ts';
import { settings } from '../settings.ts';

export type Status = 'looking' | 'refused' | 'ready' | 'waiting' | 'working' | 'done' | 'failed' | 'stopped' | 'locked';
export interface Item { id: number; file: File; status: Status; facts?: Facts; picture?: ImageBitmap; why?: string; options?: Options; /** Kept only while the page is open. */ password?: string; progress?: string; began?: number; /** For a type that has no engine: a ZIP of the file, or whether one is being tried or was no use. */ zip?: File | 'trying' | 'useless'; outcome?: Outcome; stop?: AbortController }

/** The list of files and what is happening to them. It knows nothing about how they are shown. */
let items: Item[] = [], next = 1, lookingAt = 0;
const listeners = new Set<() => void>(), MARK = 'working-on';
export const list = () => items;
export const subscribe = (f: () => void) => { listeners.add(f); return () => void listeners.delete(f); };
const tell = () => { for (const f of listeners) f(); };
const set = (id: number, change: Partial<Item>) => { items = items.map((i) => (i.id === id ? { ...i, ...change } : i)); tell(); };
const get = (id: number) => items.find((i) => i.id === id);

export function add(files: Iterable<File>) { items = [...items, ...[...files].map((file): Item => ({ id: next++, file, status: 'looking' }))]; tell(); void look(); }
async function look() {
  if (lookingAt >= (phone ? 1 : 2)) return; lookingAt++;
  for (let i; (i = items.find((x) => x.status === 'looking' && !x.began));) {
    const { id, file } = i; set(id, { began: performance.now() });
    const { picture, ...facts } = await inspectFile(file, 128); if (!get(id)) { picture?.close(); continue; }
    if (facts.notLoaded) { set(id, { began: undefined, status: 'failed', why: (await replaced()) ? text.replaced : facts.error }); lookForUpdate(); continue; }
    const why = refusal(facts, phone, 'VideoEncoder' in window); set(id, { facts, picture, began: undefined, status: why ? 'refused' : 'ready', why, zip: why && zippable(facts, phone) ? 'trying' : undefined }); void packNext();
  }
  lookingAt--;
}

let packing = false;
/** One at a time, and only as an offer: the person decides whether to take the ZIP. */
async function packNext() {
  // A phone does one thing at a time.
  const wait = () => phone && items.some((x) => x.status === 'working' || x.status === 'waiting');
  if (packing || wait()) return; packing = true;
  for (let i; !wait() && (i = items.find((x) => x.zip === 'trying'));) {
    const { id, file } = i, stop = new AbortController(); set(id, { stop });
    const zip = await pack(file, stop.signal); set(id, { stop: undefined, zip: zip && zip.size <= file.size * (1 - settings.zip.minSaving) ? new File([zip], `${file.name}.zip`, { type: zip.type, lastModified: file.lastModified }) : zip === undefined ? undefined : 'useless' });
  }
  packing = false; pump();
}

/** For a file that could not be looked at because part of the app was missing. */
export function lookAgain(id: number) { set(id, { status: 'looking', why: undefined }); void look(); }

/** Settings are taken as they are when the button is pressed, so changing one midway does not split the batch. */
export function start(ids: number[], options: (f: Facts) => Options) {
  for (const i of items) if (ids.includes(i.id) && i.facts && i.status !== 'refused' && i.status !== 'working') discard(i.outcome);
  items = items.map((i) => (ids.includes(i.id) && i.facts && i.status !== 'refused' && i.status !== 'working' ? { ...i, status: 'waiting', options: { ...options(i.facts), ...(i.password ? { password: i.password } : {}) }, outcome: undefined, why: undefined, progress: undefined } : i)); tell(); pump();
}
/** Tries a PDF again with its password. */
export function unlock(id: number, password: string, options: (f: Facts) => Options) { set(id, { password }); start([id], options); }
export function stop(ids = items.map((i) => i.id)) {
  for (const i of items.filter((x) => ids.includes(x.id))) { if (i.status === 'waiting') set(i.id, { status: 'stopped' }); if (i.status === 'working') i.stop?.abort(); }
}
export function remove(ids: number[]) { stop(ids); for (const i of items) if (ids.includes(i.id)) { if (i.zip === 'trying') i.stop?.abort(); i.picture?.close(); discard(i.outcome); } items = items.filter((i) => !ids.includes(i.id)); tell(); }

const running = () => items.filter((i) => i.status === 'working');
function pump() {
  if (phone && packing) return;
  for (;;) { const i = items.find((x) => x.status === 'waiting'); if (!i || !mayStart(running().map((r) => r.facts!), i.facts!, phone, cores)) break; void work(i); }
  void stayAwake();
}
async function work(i: Item) {
  const stop = new AbortController(); set(i.id, { status: 'working', stop, began: performance.now(), progress: undefined }); mark();
  const o = await runJob(i.file, i.options!, (progress) => set(i.id, { progress }), undefined, stop.signal);
  if (!get(i.id)) discard(o);
  if (o.notLoaded) { if (await replaced()) o.failed = text.replaced; lookForUpdate(); }
  set(i.id, { status: o.stopped ? 'stopped' : o.locked ? 'locked' : o.failed ? 'failed' : 'done', outcome: o, why: o.failed, stop: undefined, began: undefined, progress: undefined }); mark(); pump(); void packNext();
}

let lock: Promise<WakeLockSentinel | undefined> | undefined;
/** Phones pause a page when the screen turns off. */
async function stayAwake() {
  const busy = running().length > 0;
  if (busy && !lock) lock = navigator.wakeLock?.request('screen').catch(() => undefined); else if (!busy && lock) { const l = lock; lock = undefined; await (await l)?.release().catch(() => {}); }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && lock) { lock = undefined; void stayAwake(); } });

/** If the browser closes the page for using too much memory, the next start can say what it was doing. Holds a type and a size, never a name. */
function mark() { try { const r = running().map((i) => `a ${i.facts!.kind.toUpperCase()} of ${i.facts!.width ? `${i.facts!.width} x ${i.facts!.height} pixels` : `${Math.ceil(i.file.size / 1e6)} MB`}`); if (r.length) sessionStorage.setItem(MARK, r.join(' and ')); else sessionStorage.removeItem(MARK); } catch { /* not allowed here */ } }
/** Leaving on purpose is not a crash. */
addEventListener('pagehide', () => { try { sessionStorage.removeItem(MARK); } catch { /* not allowed here */ } });
export const closedDuring = (() => { try { const s = sessionStorage.getItem(MARK); sessionStorage.removeItem(MARK); return s ?? undefined; } catch { return; } })();

/** The file a person gets for this row: the compressed one, or their own when nothing smaller was good enough. */
export function resultFile(i: Item): File | undefined {
  const r = i.outcome?.result; if (!r) return;
  return r.output ? new File([r.output], resultName(i.file.name, r.detail.converted ? '.mp4' : undefined), { type: r.output.type, lastModified: i.file.lastModified }) : i.file;
}
