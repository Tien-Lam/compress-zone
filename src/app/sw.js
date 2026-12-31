/**
 * Keeps the app's own files on the device. It never sees the files people compress: those do not travel over the network.
 *
 * vite.config.ts puts APP in front of this: every file with its fingerprint. Files are stored under that fingerprint, so
 * two versions of the app can share a store, unchanged engines are not downloaded again, and a file that does not match
 * is refused.
 */
/* global APP */
const STORE = 'compress-zone', scope = self.registration.scope, key = (f) => `${scope}__stored/${f.hash}`, WANTED = `${scope}__stored/wanted-offline`;
const byPath = new Map(APP.files.map((f) => [f.path, f]));

async function fetchFile(f) {
  const r = await fetch(scope + f.path, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${r.status} for ${f.path}`);
  const data = await r.arrayBuffer(), sum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((v) => v.toString(16).padStart(2, '0')).join('');
  if (!sum.startsWith(f.hash)) throw new Error(`${f.path} belongs to another version`);
  // The host may not send the security headers, so they are added here.
  return new Response(data, { headers: { 'Content-Type': r.headers.get('Content-Type') ?? 'application/octet-stream', ...APP.headers } });
}
async function store(f) { const c = await caches.open(STORE), had = await c.match(key(f)); if (had) return had; const r = await fetchFile(f); await c.put(key(f), r.clone()); return r; }
const missing = async () => { const c = await caches.open(STORE), out = []; for (const f of APP.files) if (!(await c.match(key(f)))) out.push(f); return out; };

self.addEventListener('install', (e) => e.waitUntil((async () => {
  await Promise.all(APP.files.filter((f) => f.shell).map(store));
  // Someone who asked for the offline copy keeps a complete one. If that fails now, the app says so and offers it again.
  if (await (await caches.open(STORE)).match(WANTED)) await Promise.all(APP.files.map(store)).catch(() => {});
})()));

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  const c = await caches.open(STORE), keep = new Set([WANTED, ...APP.files.map(key)]);
  for (const r of await c.keys()) if (!keep.has(r.url)) await c.delete(r);
  await self.clients.claim();
})()));

self.addEventListener('fetch', (e) => {
  const { request } = e; if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  const url = new URL(request.url), path = (url.origin + url.pathname).slice(scope.length), f = path === '' || path === 'index.html' ? byPath.get('') : byPath.get(path + url.search);
  if (f) e.respondWith(store(f).catch(() => fetch(request)));
});

self.addEventListener('message', (e) => {
  const say = (m) => e.ports[0]?.postMessage(m), sum = (l) => l.reduce((n, f) => n + f.bytes, 0);
  if (e.data === 'activate') return void self.skipWaiting();
  e.waitUntil((async () => {
    if (e.data === 'download') {
      const c = await caches.open(STORE), left = await missing(), total = sum(left); let done = 0;
      await c.put(WANTED, new Response(''));
      try { for (const f of left) { await store(f); done += f.bytes; say({ done, total }); } } catch { say({ failed: true }); }
    }
    const left = await missing();
    say({ state: { ready: !left.length, bytes: sum(left), wanted: !!(await (await caches.open(STORE)).match(WANTED)) } });
  })().catch(() => say({ failed: true })));
});
