/**
 * Keeps the app's own files on the device. It never sees the files people compress: those do not travel over the network.
 *
 * vite.config.ts puts APP in front of this: every file with its fingerprint. Files are stored under that fingerprint, so
 * two versions of the app can share a store, unchanged engines are not downloaded again, and a file that does not match
 * is refused.
 */
/* global APP */
const STORE = 'compress-zone', scope = self.registration.scope, key = (f) => `${scope}__stored/${f.hash}`, WANTED = `${scope}__stored/wanted-offline`;
const OURS = `${scope}__stored/files-${APP.version}`, LISTS = `${scope}__stored/files-`;
const byPath = new Map(APP.files.map((f) => [f.path, f]));

async function fetchFile(f) {
  const r = await fetch(scope + f.path, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${r.status} for ${f.path}`);
  const data = await r.arrayBuffer(), sum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((v) => v.toString(16).padStart(2, '0')).join('');
  if (!sum.startsWith(f.hash)) throw new Error(`${f.path} belongs to another version`);
  return withHeaders(data, r);
}
/** The host may not send the security headers, so they are added here. Workers follow no other policy than the one sent with them. */
const withHeaders = (body, r) => new Response(body, { status: r.status, headers: { 'Content-Type': r.headers.get('Content-Type') ?? 'application/octet-stream', ...APP.headers } });
async function store(f) { const c = await caches.open(STORE), had = await c.match(key(f)); if (had) return had; const r = await fetchFile(f); await c.put(key(f), r.clone()); return r; }
const missing = async () => { const c = await caches.open(STORE), out = []; for (const f of APP.files) if (!(await c.match(key(f)))) out.push(f); return out; };

self.addEventListener('install', (e) => e.waitUntil((async () => {
  await (await caches.open(STORE)).put(OURS, new Response(JSON.stringify({ at: Date.now(), files: APP.files })));
  await Promise.all(APP.files.filter((f) => f.shell).map(store));
  // Someone who asked for the offline copy keeps a complete one. If that fails now, the app says so and offers it again.
  if (await (await caches.open(STORE)).match(WANTED)) await Promise.all(APP.files.map(store)).catch(() => {});
})()));

/** Lists of files that are stored, newest first. */
const lists = async (c) => { const out = []; for (const r of await c.keys()) if (r.url.startsWith(LISTS)) out.push({ url: r.url, ...(await (await c.match(r)).json()) }); return out.sort((a, b) => b.at - a.at); };
/** A file of an earlier version, for a tab that has not been reloaded. */
async function earlier(path) { const c = await caches.open(STORE); for (const l of await lists(c)) { const f = l.files.find((x) => x.path === path), had = f && (await c.match(key(f))); if (had) return had; } }
const guarded = async (request) => { const r = await fetch(request); return request.destination === 'worker' && r.ok ? withHeaders(await r.arrayBuffer(), r) : r; };

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  // The version before this one stays as well, because another tab may still be using it.
  const c = await caches.open(STORE), before = (await lists(c)).find((l) => l.url !== OURS), keep = new Set([WANTED, OURS, ...APP.files.map(key), ...(before ? [before.url, ...before.files.map(key)] : [])]);
  for (const r of await c.keys()) if (!keep.has(r.url)) await c.delete(r);
  await self.clients.claim();
})()));

/** Files that another app shared, by Android's share menu. They are held in memory for the page that opens next, and never stored. */
const shared = new Map();
async function receive(request, id) {
  let files = []; try { files = (await request.formData()).getAll('files').filter((f) => typeof f !== 'string'); } catch { /* the page says that nothing came */ }
  shared.set(id, { files, taken: () => {} }); return Response.redirect(`${scope}?shared=${id}`, 303);
}

self.addEventListener('fetch', (e) => {
  if (APP.sharing && e.request.method === 'POST' && e.request.url === `${scope}share`) {
    const id = crypto.randomUUID(), answer = receive(e.request, id); e.respondWith(answer);
    // Without this the browser may end the service worker, and the files with it, before the page has opened.
    return void e.waitUntil(answer.then(() => new Promise((ok) => { const s = shared.get(id); if (!s) return ok(); s.taken = ok; setTimeout(ok, 60_000); })).then(() => shared.delete(id)));
  }
  const { request } = e; if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  const url = new URL(request.url), path = (url.origin + url.pathname).slice(scope.length), plain = path.replace(/(^|\/)index\.html$/, '$1'), page = plain === '' || plain.endsWith('/'), f = byPath.get(page ? plain : path + url.search);
  // A page's address without its last stroke, as people type it.
  if (!f && request.mode === 'navigate' && byPath.has(`${path}/`)) return void e.respondWith(Response.redirect(`${scope}${path}/`));
  if (f) e.respondWith(store(f).catch(() => guarded(request)));
  else if (/^(assets|engines|pdfjs)\//.test(path)) e.respondWith(earlier(path + url.search).then((had) => had ?? guarded(request)));
  else if (request.destination === 'worker') e.respondWith(guarded(request));
});

self.addEventListener('message', (e) => {
  const say = (m) => e.ports[0]?.postMessage(m), sum = (l) => l.reduce((n, f) => n + f.bytes, 0);
  if (e.data === 'activate') return void self.skipWaiting();
  if (e.data?.shared) { const s = shared.get(e.data.shared); shared.delete(e.data.shared); say({ files: s?.files ?? [] }); return void s?.taken(); }
  // An empty page may switch to the new version by itself, but only when no other tab would be disturbed.
  if (e.data === 'activate-if-alone') return void e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((all) => { const alone = all.length < 2; if (alone) void self.skipWaiting(); say({ alone }); }));
  e.waitUntil((async () => {
    if (e.data === 'download') {
      const c = await caches.open(STORE), left = await missing(), total = sum(left); let done = 0;
      await c.put(WANTED, new Response(''));
      // A few at a time: PDF needs some two hundred small files for Asian writing.
      try { await Promise.all([1, 2, 3, 4, 5, 6].map(async () => { for (let f; (f = left.shift());) { await store(f); done += f.bytes; say({ done, total }); } })); } catch { say({ failed: true }); }
    }
    const left = await missing();
    say({ state: { ready: !left.length, bytes: sum(left), wanted: !!(await (await caches.open(STORE)).match(WANTED)) } });
  })().catch(() => say({ failed: true })));
});
