/**
 * Uses the published app the way a visitor would, right after it is published: node scripts/live-test.ts https://.../
 * The other tests use a copy of the app on the same machine. This one finds what only the real host can get wrong.
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';

const url = process.argv[2], pw = createRequire(import.meta.url)('playwright'), root = join(import.meta.dirname, '..'), commit = process.argv[3];
const files = ['gif/local-palettes-loop3.gif', 'pdf/bug1997343.pdf'].map((f) => join(root, 'testfiles/small', f)), browser = await pw.chromium.launch(), context = await browser.newContext(), page = await context.newPage(), outside: string[] = [], missing: string[] = [], errors: string[] = [];
context.on('request', (q: any) => { const u = new URL(q.url()); if (!['blob:', 'data:'].includes(u.protocol) && u.origin !== new URL(url).origin) outside.push(q.url()); });
context.on('response', (r: any) => { if (r.status() >= 400 && r.url().startsWith(url)) missing.push(`${r.status()} ${r.url()}`); });
page.on('pageerror', (e: Error) => errors.push(e.message)); page.setDefaultTimeout(60_000);
let bad = 0; const ok = (what: string, good: boolean, more = '') => { if (!good) bad++; console.log(`${good ? 'ok ' : 'BAD'} ${what}${good ? '' : `: ${more}`}`); };
const compress = async () => { await page.setInputFiles('#pick', files); await page.waitForFunction(() => document.querySelectorAll('[data-status=ready]').length === 2); await page.click('#start'); await page.waitForFunction(() => document.querySelectorAll('[data-status=done],[data-status=failed]').length === 2); return (await page.locator('[data-status=done]').count()) === 2; };
try {
  // The host may go on sending the version before this one for a little while.
  for (let i = 0; ; i++) { await page.goto(`${url}?${i}`); if (!commit || (await page.content()).includes(commit) || (await page.evaluate(async () => (await Promise.all([...document.scripts].filter((s) => s.src).map((s) => fetch(s.src).then((r) => r.text())))).join('')).then((t: string) => t.includes(commit)))) break; if (i > 11) throw new Error(`${commit} is not published yet`); await new Promise((r) => setTimeout(r, 10_000)); }
  await page.goto(url); ok('compresses a GIF and a PDF', await compress(), await page.locator('.rows').innerText());
  await page.locator('#offline button').click(); await page.waitForFunction(() => document.querySelector('#offline')!.textContent === 'Works offline'); ok('can be kept for use offline', true);
  await context.setOffline(true); await page.reload(); ok('compresses them without a connection', await compress(), await page.locator('.rows').innerText()); await context.setOffline(false);
  await page.goto(`${url}test/`); ok('the test page is there', await page.locator('input[type=file]').count() > 0);
  ok('nothing was asked of another site', !outside.length, outside.join()); ok('nothing was missing', !missing.length, missing.join()); ok('no errors on the page', !errors.length, errors.join());
} catch (e) { ok('the test ran to its end', false, (e as Error).message); }
await browser.close(); console.log(bad ? `${bad} bad` : 'all good'); process.exit(bad ? 1 : 0);
