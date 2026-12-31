import { execFileSync } from 'node:child_process';
import { defineConfig } from 'vitest/config';

/** The policy every page ships with. public/_headers carries the same text for the host. */
export const policy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' blob:; media-src 'self' blob:; worker-src 'self' blob:; form-action 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
const headers = { 'Content-Security-Policy': policy, 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };

/** Hosts that ignore public/_headers still get the policy from the page itself. A page cannot set frame-ancestors this way. */
const policyInPage = { name: 'policy-in-page', apply: 'build' as const, transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy.replace(/; frame-ancestors.*$/, '') }, injectTo: 'head-prepend' as const }] };

/** The licence asks for a link to the source of the version that is running. */
const commit = () => { try { return process.env.GITHUB_SHA ?? execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return 'main'; } };
const sourceLink = { name: 'source-link', transformIndexHtml: (html: string) => html.replace('%COMMIT%', commit()) };

export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  plugins: [policyInPage, sourceLink],
  build: { target: 'es2022', assetsInlineLimit: 0, modulePreload: { polyfill: false } },
  worker: { format: 'es' },
  preview: { headers },
  test: { include: ['tests/*.test.ts'] },
});
