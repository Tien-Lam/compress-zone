/** The page's side of sw.js. */
export interface OfflineState { ready: boolean; bytes: number; wanted: boolean }
type Answer = { state?: OfflineState; done?: number; total?: number; failed?: boolean };

function ask(w: ServiceWorker, what: string, hear: (a: Answer) => void) {
  return new Promise<OfflineState | undefined>((ok) => {
    const c = new MessageChannel(); let timer = 0; const wait = () => { clearTimeout(timer); timer = window.setTimeout(() => ok(undefined), 60_000); }; wait();
    c.port1.onmessage = ({ data }: MessageEvent<Answer>) => { wait(); hear(data); if (data.state) { clearTimeout(timer); ok(data.state); } }; w.postMessage(what, [c.port2]);
  });
}
const active = async () => (await navigator.serviceWorker.ready).active!;
export const offlineState = async () => ask(await active(), 'state', () => {});
/** Fetches whatever is missing, and asks the browser not to clear it. */
export async function download(progress: (share: number) => void): Promise<OfflineState | undefined> {
  void navigator.storage?.persist?.().catch(() => {});
  return ask(await active(), 'download', (a) => { if (a.total) progress(a.done! / a.total); });
}
/** `onUpdate` gets a function that switches to the new version. */
export async function register(onUpdate: (go: () => void) => void): Promise<boolean> {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return false;
  let going = false; navigator.serviceWorker.addEventListener('controllerchange', () => { if (going) location.reload(); });
  const tell = (w: ServiceWorker | null) => { if (w && navigator.serviceWorker.controller) onUpdate(() => { going = true; w.postMessage('activate'); }); };
  try {
    const r = await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL });
    tell(r.waiting); r.addEventListener('updatefound', () => { const w = r.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed') tell(w); }); });
    return true;
  } catch { return false; }
}
