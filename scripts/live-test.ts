/**
 * Uses the published app the way a visitor would, right after it is published: node scripts/live-test.ts https://.../
 * The other tests use a copy of the app on the same machine. This one finds what only the real host can get wrong.
 */
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import site from '../site.json' with { type: 'json' };

const url = process.argv[2], pw = createRequire(import.meta.url)('playwright'), root = join(import.meta.dirname, '..'), commit = process.argv[3];
const files = [join(root, 'testfiles/small/gif/local-palettes-loop3.gif'), join(mkdtempSync(join(tmpdir(), 'live-')), 'photo.pdf'), join(root, 'testfiles/small/video/everything.mov')], browser = await pw.chromium.launch(), context = await browser.newContext(), page = await context.newPage(), outside: string[] = [], missing: string[] = [], errors: string[] = [];
context.on('request', (q: any) => { const u = new URL(q.url()); if (!['blob:', 'data:'].includes(u.protocol) && u.origin !== new URL(url).origin) outside.push(q.url()); });
context.on('response', (r: any) => { if (r.status() >= 400 && r.url().startsWith(url)) missing.push(`${r.status()} ${r.url()}`); });
page.on('pageerror', (e: Error) => errors.push(e.message)); page.setDefaultTimeout(60_000);
/** A PDF with one photo, so that pages are drawn and checked as well. The browser makes the photo. */
const photoPdf = async () => {
  const jpeg = Buffer.from(await page.evaluate(async () => { const c = new OffscreenCanvas(900, 600), x = c.getContext('2d')!; for (let i = 0; i < 400; i++) { x.fillStyle = `hsl(${i * 47} 50% ${20 + (i % 60)}%)`; x.beginPath(); x.arc((i * 131) % 900, (i * 79) % 600, 10 + (i % 90), 0, 7); x.fill(); } return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 1 })).arrayBuffer())]; }) as number[]);
  const draw = 'q 500 0 0 333 40 300 cm /I Do Q', objects = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</XObject<</I 5 0 R>>>>>>', `<</Length ${draw.length}>>\nstream\n${draw}\nendstream`, `<</Type/XObject/Subtype/Image/Width 900/Height 600/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpeg.length}>>\nstream\n${jpeg.toString('latin1')}\nendstream`];
  let s = '%PDF-1.4\n'; const at = objects.map((o, i) => { const from = s.length; s += `${i + 1} 0 obj\n${o}\nendobj\n`; return from; }), x = s.length;
  writeFileSync(files[1], Buffer.from(`${s}xref\n0 6\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`, 'latin1'));
};
let bad = 0; const ok = (what: string, good: boolean, more = '') => { if (!good) bad++; console.log(`${good ? 'ok ' : 'BAD'} ${what}${good ? '' : `: ${more}`}`); };
const compress = async () => { await page.setInputFiles('#pick', files); await page.waitForFunction(() => document.querySelectorAll('[data-status=ready]').length === 3); await page.click('#start'); await page.waitForFunction(() => document.querySelectorAll('[data-status=done],[data-status=failed]').length === 3); return (await page.locator('[data-status=done]').count()) === 3 && (await page.locator('.row', { hasText: 'photo.pdf' }).locator('.badge').textContent()) === 'Looks the same'; };
try {
  // The host may go on sending the version before this one for a little while.
  for (let i = 0; ; i++) { await page.goto(`${url}?${i}`); if (!commit || (await page.content()).includes(commit) || (await page.evaluate(async () => (await Promise.all([...document.scripts].filter((s) => s.src).map((s) => fetch(s.src).then((r) => r.text())))).join('')).then((t: string) => t.includes(commit)))) break; if (i > 11) throw new Error(`${commit} is not published yet`); await new Promise((r) => setTimeout(r, 10_000)); }
  await page.goto(url); await photoPdf(); ok('compresses a GIF, a PDF and a video', await compress(), await page.locator('.rows').innerText());
  await page.locator('#offline button').click(); await page.waitForFunction(() => document.querySelector('#offline')!.textContent === 'Works offline'); ok('can be kept for use offline', true);
  await context.setOffline(true); await page.reload(); ok('compresses them without a connection', await compress(), await page.locator('.rows').innerText()); await context.setOffline(false);
  const type = await page.goto(`${url}compress-pdf`); ok('the page for a type is there', !!type?.ok() && (await page.textContent('h1')) === 'Compress PDF files' && await page.locator('#pick').count() > 0, page.url()); ok('search engines are asked to stay away until the launch', site.listed || (await page.locator('meta[name=robots][content=noindex]').count()) === 1);
  await page.goto(`${url}test/`); ok('the test page is there', await page.locator('input[type=file]').count() > 0);
  ok('nothing was asked of another site', !outside.length, outside.join()); ok('nothing was missing', !missing.length, missing.join()); ok('no errors on the page', !errors.length, errors.join());
} catch (e) { ok('the test ran to its end', false, (e as Error).message); }
await browser.close(); console.log(bad ? `${bad} bad` : 'all good'); process.exit(bad ? 1 : 0);
