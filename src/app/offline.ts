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
/** Whether another app has just shared files with this one. The service worker holds them until the page asks. */
const share = new URLSearchParams(location.search).get('shared');
export const wasShared = share !== null;
export async function sharedFiles(): Promise<File[]> {
  history.replaceState(null, '', location.pathname);
  const w = navigator.serviceWorker?.controller; if (!w) return [];
  return new Promise((ok) => { const c = new MessageChannel(), timer = setTimeout(() => ok([]), 10_000); c.port1.onmessage = ({ data }) => { clearTimeout(timer); ok(data.files); }; w.postMessage({ shared: share }, [c.port2]); });
}
/** Whether the site has a newer version than this page. sw.js always comes from the host, and lists the files of the newest. */
export async function replaced(): Promise<boolean> {
  try { const own = document.querySelector<HTMLScriptElement>('script[type=module][src]')!.src.split('/').pop()!, r = await fetch(`${import.meta.env.BASE_URL}sw.js`, { cache: 'no-cache', signal: AbortSignal.timeout(5000) }); return r.ok && !(await r.text()).includes(own); } catch { return false; }
}
/** Looks for a new version. Called when a part of the app is missing, which is what an old page sees after the site was published again. */
export const lookForUpdate = () => void navigator.serviceWorker?.getRegistration(import.meta.env.BASE_URL).then((r) => r?.update()).catch(() => {});

/**
 * Starts the service worker. `idle` says whether the page can be reloaded without losing anything. If it can, a new version
 * takes over by itself. If not, `onUpdate` gets a function that switches to it.
 */
export async function register(idle: () => boolean, onUpdate: (go: () => void) => void): Promise<boolean> {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return false;
  const reload = () => location.reload(); let going = false, had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!had) { had = true; return; } if (going || idle()) reload(); else onUpdate(reload); });
  const tell = (w: ServiceWorker | null) => {
    if (!w || !navigator.serviceWorker.controller) return;
    // Another tab may have switched already. Then there is nothing left to wait for.
    const go = () => { going = true; if (w.state === 'installed') w.postMessage('activate'); else reload(); }; if (!idle()) return onUpdate(go);
    const c = new MessageChannel(); c.port1.onmessage = ({ data }) => { if (data.alone) going = true; else onUpdate(go); }; w.postMessage('activate-if-alone', [c.port2]);
  };
  try {
    const r = await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL });
    tell(r.waiting); r.addEventListener('updatefound', () => { const w = r.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed') tell(w); }); });
    return true;
  } catch { return false; }
}
