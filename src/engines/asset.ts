/** The page's own address, taken from this file, because a worker started below has a blob: address of its own. */
const here = import.meta.url;
export const own = (url: string) => new URL(url, new URL(here).origin).href;
/** Address of a file from public/, wherever the page is hosted. GitHub Pages serves it from a folder, not the root. */
export const asset = (path: string) => own(import.meta.env.BASE_URL + path + (ENGINE_VERSIONS[path] ? `?${ENGINE_VERSIONS[path]}` : ''));
/** Filled in by vite.config.ts. The engines keep their names from one version of the app to the next, so their address says which one is meant. */
declare const ENGINE_VERSIONS: Record<string, string>;

/** Safari can load the file a worker starts from twice, once more when another part imports it. There are then two classes of each kind, so errors are told apart by name. */
export const named = (e: unknown, name: string) => e instanceof Error && e.name === name;
/** Part of the app could not be fetched. That says nothing about the file being worked on, so no engine may treat it as a reason. */
export class NotLoaded extends Error { static [Symbol.hasInstance](e: unknown) { return named(e, 'NotLoaded'); } override name = 'NotLoaded'; constructor(what = '') { super('Could not load the compressor. Check your connection and reload the page'); this.what = what; } readonly what: string; }
export const loaded = <T>(p: Promise<T>, what = 'part'): Promise<T> => p.catch((e) => { throw new NotLoaded(`${what}: ${(e as Error)?.message ?? e}`); });

const wrappers = new Map<string, string>();
/**
 * Starts a worker that is held to the page's security policy. A worker loaded from an ordinary address only follows headers
 * sent with it, and GitHub Pages sends none. One started from a blob: address takes on the policy of whatever started it.
 */
export function startWorker(url: string): Worker {
  // Once our service worker looks after the page, it sends the policy along with every worker, and serves it without a connection.
  // Firefox needs this, because it does not ask the service worker for what a blob: worker imports.
  // A worker cannot ask whether that is so, but one that came from an ordinary address was only started that way because it is.
  if (globalThis.navigator?.serviceWorker?.controller || (!('document' in globalThis) && !self.location.protocol.startsWith('blob'))) return new Worker(own(url), { type: 'module' });
  let w = wrappers.get(url);
  if (!w) wrappers.set(url, (w = URL.createObjectURL(new Blob([`import ${JSON.stringify(own(url))};`], { type: 'text/javascript' }))));
  return new Worker(w, { type: 'module' });
}
