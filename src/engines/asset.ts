/** The page's own address, taken from this file, because a worker started below has a blob: address of its own. */
const here = import.meta.url;
export const own = (url: string) => new URL(url, new URL(here).origin).href;
/** Address of a file from public/, wherever the page is hosted. GitHub Pages serves it from a folder, not the root. */
export const asset = (path: string) => own(import.meta.env.BASE_URL + path + (ENGINE_VERSIONS[path] ? `?${ENGINE_VERSIONS[path]}` : ''));
/** Filled in by vite.config.ts. The engines keep their names from one version of the app to the next, so their address says which one is meant. */
declare const ENGINE_VERSIONS: Record<string, string>;

const wrappers = new Map<string, string>();
/**
 * Starts a worker that is held to the page's security policy. A worker loaded from an ordinary address only follows headers
 * sent with it, and GitHub Pages sends none. One started from a blob: address takes on the policy of whatever started it.
 */
export function startWorker(url: string): Worker {
  let w = wrappers.get(url);
  if (!w) wrappers.set(url, (w = URL.createObjectURL(new Blob([`import ${JSON.stringify(own(url))};`], { type: 'text/javascript' }))));
  return new Worker(w, { type: 'module' });
}
