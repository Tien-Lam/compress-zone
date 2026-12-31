import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { defineConfig } from 'vitest/config';
import site from './site.json' with { type: 'json' };
import { fill, pages } from './src/pages/pages.ts';

/** The policy every page ships with. public/_headers carries the same text for the host. */
export const policy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' blob:; media-src 'self' blob:; worker-src 'self' blob:; form-action 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
const headers = { 'Content-Security-Policy': policy, 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };

/** Hosts that ignore public/_headers still get the policy from the page itself. A page cannot set frame-ancestors this way. */
const policyInPage = { name: 'policy-in-page', apply: 'build' as const, transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy.replace(/; frame-ancestors.*$/, '') }, injectTo: 'head-prepend' as const }] };

/** The licence asks for a link to the source of the version that is running. */
const commit = (() => { try { return process.env.GITHUB_SHA ?? execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return 'main'; } })();
const sourceLink = { name: 'source-link', transformIndexHtml: (html: string) => html.replaceAll('%COMMIT%', commit) };

const root = import.meta.dirname, hash = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex').slice(0, 32);
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));
/** Files whose names stay the same from one version to the next. A page and its PDF reader must be of the same version. */
const fixedNames = [...walk(join(root, 'public/engines')).filter((f) => /\.(js|wasm)$/.test(f)), join(root, 'public/pdfjs/pdf.worker.min.mjs')].filter(existsSync);
const engineVersions = Object.fromEntries(fixedNames.map((f) => [relative(join(root, 'public'), f).replaceAll('\\', '/'), hash(readFileSync(f)).slice(0, 8)]));

/** Parts that only the test page needs, and what pdf.js would only use for scripts or without WebAssembly. The app leaves them out of its offline copy until it uses them. */
const NOT_IN_APP = /^(test\/|pdfjs\/wasm\/(quickjs|LICENSE|.*nowasm)|_headers$|robots\.txt$|sitemap\.xml$|sw\.js$|assets\/(test|stress))/;
/**
 * Lets Android's share menu send files to the installed app. Off until the owner decides, because Android sends them as a form to
 * this site's address. Our service worker takes the form before it leaves the device, but if the service worker is gone, for example
 * after the site's data was cleared, the browser sends the files to the host.
 */
const shareTarget = { action: './share', method: 'POST', enctype: 'multipart/form-data', params: { files: [{ name: 'files', accept: ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf', 'video/mp4', 'video/quicktime', 'video/webm', '.jpg', '.jpeg', '.png', '.webp', '.gif', '.pdf', '.mp4', '.mov', '.webm'] }] } };
/** Writes the page for each type of file, and sw.js with a list of the app's files, so that the app works without a connection. */
const offline = { name: 'offline', apply: 'build' as const, writeBundle(o: { dir?: string }, bundle: object) {
  const dir = o.dir!; if (!('index.html' in bundle)) return;
  const page = readFileSync(join(dir, 'index.html'), 'utf8'), folders = pages.map((p) => join(p.path, 'index.html').replaceAll('\\', '/'));
  for (const p of pages) { mkdirSync(join(dir, p.path), { recursive: true }); writeFileSync(join(dir, p.path, 'index.html'), fill(page, p, site)); }
  if (site.sharing) { const m = join(dir, 'manifest.webmanifest'); writeFileSync(m, JSON.stringify({ ...JSON.parse(readFileSync(m, 'utf8')), share_target: shareTarget })); }
  // Only a site that is open to search engines tells them what there is.
  if (site.listed) {
    writeFileSync(join(dir, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${site.url}sitemap.xml\n`);
    writeFileSync(join(dir, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map((p) => `<url><loc>${site.url}${p.path && `${p.path}/`}</loc></url>`).join('\n')}\n</urlset>\n`);
    writeFileSync(join(dir, '_headers'), readFileSync(join(dir, '_headers'), 'utf8').replace(/^ *X-Robots-Tag:.*\n/m, ''));
  }
  const files = walk(dir).map((f) => relative(dir, f).replaceAll('\\', '/')).filter((f) => !NOT_IN_APP.test(f));
  const list = files.map((f) => { const data = readFileSync(join(dir, f)); return { path: folders.includes(f) ? f.slice(0, -'index.html'.length) : f + (engineVersions[f] ? `?${engineVersions[f]}` : ''), hash: hash(data), bytes: data.length, shell: folders.includes(f) || page.includes(f) || /\.(woff2|webmanifest)$|^icons\/|^assets\/worker-/.test(f) }; });
  const code = readFileSync(join(root, 'src/app/sw.js'), 'utf8');
  writeFileSync(join(dir, 'sw.js'), `const APP = ${JSON.stringify({ version: hash(JSON.stringify(list) + code + policy).slice(0, 12), headers, sharing: site.sharing, files: list })};\n${code}`);
} };

export default defineConfig({
  // PUBLISH builds for the address in site.json. Everything else runs at the root.
  base: process.env.PUBLISH ? new URL(site.url).pathname : '/',
  define: { ENGINE_VERSIONS: JSON.stringify(engineVersions), COMMIT: JSON.stringify(commit) },
  plugins: [policyInPage, sourceLink, offline],
  build: { target: 'es2022', assetsInlineLimit: 0, modulePreload: { polyfill: false }, rollupOptions: { input: { app: join(root, 'index.html'), test: join(root, 'test/index.html') } } },
  worker: { format: 'es' },
  preview: { headers },
  test: { include: ['tests/*.test.ts'] },
});
