import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { defineConfig } from 'vitest/config';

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

/** Parts that only the test page or video need, and what pdf.js would only use for scripts or without WebAssembly. The app leaves them out of its offline copy until it uses them. */
const NOT_IN_APP = /^(test\/|pdfjs\/wasm\/(quickjs|LICENSE|.*nowasm)|_headers$|sw\.js$|assets\/(test|video|stress|mediabunny|webm-|isobmff))/;
/** Writes sw.js with a list of the app's files, so that the app works without a connection. */
const offline = { name: 'offline', apply: 'build' as const, writeBundle(o: { dir?: string }, bundle: object) {
  const dir = o.dir!; if (!('index.html' in bundle)) return;
  const page = readFileSync(join(dir, 'index.html'), 'utf8'), files = walk(dir).map((f) => relative(dir, f).replaceAll('\\', '/')).filter((f) => !NOT_IN_APP.test(f));
  const list = files.map((f) => { const data = readFileSync(join(dir, f)); return { path: f === 'index.html' ? '' : f + (engineVersions[f] ? `?${engineVersions[f]}` : ''), hash: hash(data), bytes: data.length, shell: f === 'index.html' || page.includes(f) || /\.(woff2|webmanifest)$|^icons\/|^assets\/worker-/.test(f) }; });
  const code = readFileSync(join(root, 'src/app/sw.js'), 'utf8');
  writeFileSync(join(dir, 'sw.js'), `const APP = ${JSON.stringify({ version: hash(JSON.stringify(list) + code + policy).slice(0, 12), headers, files: list })};\n${code}`);
} };

export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  define: { ENGINE_VERSIONS: JSON.stringify(engineVersions), COMMIT: JSON.stringify(commit) },
  plugins: [policyInPage, sourceLink, offline],
  build: { target: 'es2022', assetsInlineLimit: 0, modulePreload: { polyfill: false }, rollupOptions: { input: { app: join(root, 'index.html'), test: join(root, 'test/index.html') } } },
  worker: { format: 'es' },
  preview: { headers },
  test: { include: ['tests/*.test.ts'] },
});
