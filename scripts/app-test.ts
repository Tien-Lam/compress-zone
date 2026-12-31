/**
 * Uses the built app the way a person does: node scripts/app-test.ts [chromium|firefox|webkit]. Needs Playwright, npm run build
 * and a few files: node scripts/fetch-testfiles.ts photos/Apple-iPhone-6.jpg screenshots/NewPipe-00.png webp/ hdr/
 * The pages are served without any headers, as GitHub Pages does.
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { unzipSync } from 'fflate';
import { inspect } from '../src/core/inspect.ts';
import { decodePng, parsePng } from '../src/core/png.ts';

const which = process.argv[2] ?? 'chromium', pw = createRequire(import.meta.url)('playwright'), root = join(import.meta.dirname, '..'), dist = join(root, 'dist'), tmp = mkdtempSync(join(tmpdir(), 'app-'));
const large = (f: string) => join(root, 'testfiles/large', f), photo = large('photos/Apple-iPhone-6.jpg'), shot = large('screenshots/NewPipe-00.png'), webp = large('webp/webpvp8l.webp'), animated = large('webp/Animation-Lossy.webp'), hdr = large('hdr/apple_gainmap_new.jpg'), gif = join(root, 'testfiles/small/gif/local-palettes-loop3.gif'), pdf = join(root, 'testfiles/small/pdf/actual.pdf');
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
/** Every part of this test has a site of its own, so that switching one off does not disturb the others. */
function site() {
  const changed = new Map<string, string>(), asked: string[] = [], s = createServer((q, r) => {
    const path = new URL(q.url!, 'http://x').pathname, f = path.endsWith('/') ? `${path}index.html` : path; asked.push(`${q.method} ${path}`);
    try { const d = changed.get(f) ?? readFileSync(join(dist, f)); r.setHeader('Content-Type', types[extname(f)] ?? 'application/octet-stream'); r.end(d); } catch { r.statusCode = 404; r.end(); }
  });
  return new Promise<{ url: string; changed: Map<string, string>; asked: string[]; off(): Promise<void> }>((ok) => s.listen(0, () => ok({ url: `http://localhost:${(s.address() as { port: number }).port}/`, changed, asked, off: () => new Promise((done) => { s.close(() => done()); s.closeAllConnections(); }) })));
}
const browser = await pw[which].launch(); let bad = 0;
const ok = (what: string, good: unknown, more: unknown = '') => { if (!good) bad++; console.log(`${good ? 'ok ' : 'BAD'} ${what}${good || more === '' ? '' : `: ${String(more).slice(0, 3000)}`}`); };
const pages: any[] = [];
const open = async (url: string, size = { width: 1200, height: 900 }) => {
  const c = await browser.newContext({ viewport: size, acceptDownloads: true }), p = await c.newPage(); p.setDefaultTimeout(30_000); p.errors = []; p.on('pageerror', (e: Error) => p.errors.push(e.message)); p.sent = [];
  c.on('request', (q: any) => { const u = new URL(q.url()); if (!['blob:', 'data:'].includes(u.protocol) && u.origin !== new URL(url).origin || q.method() !== 'GET' || q.postData()) p.sent.push(`${q.method()} ${q.url()}`); });
  await p.goto(url); pages.push(p); return p;
};
const add = async (p: any, files: string[]) => { await p.setInputFiles('#pick', files); await p.waitForFunction(() => !document.querySelector('[data-status=looking]')); };
const run = async (p: any) => { await p.click('#start'); await p.waitForFunction(() => !document.querySelector('[data-status=working],[data-status=waiting]') && document.querySelector('[data-status=done],[data-status=failed]'), undefined, { timeout: 90_000 }); };
/** Presses or focuses a button in the page the moment work begins. On a busy Mac, Playwright's own click came seconds later, after the photo was done. */
const catchIt = (p: any, label: string, press: boolean) => p.waitForFunction(([l, c]: [string, boolean]) => { const b = document.querySelector('[data-status=working]') && [...document.querySelectorAll('button')].find((x) => (l === 'Stop' ? x.closest('.row') : true) && x.textContent!.trim().startsWith(l)); if (!b) return false; if (c) b.click(); else b.focus(); return true; }, [label, press]);
const row = (p: any, name: string) => p.locator('.row', { hasText: name }), badge = async (p: any, name: string) => row(p, name).locator('.badge').textContent();
const got = async (p: any, click: () => Promise<void>) => { const [d] = await Promise.all([p.waitForEvent('download'), click()]), to = join(tmp, `${Math.random()}-${d.suggestedFilename()}`); await d.saveAs(to); return { name: d.suggestedFilename() as string, data: new Uint8Array(readFileSync(to)) }; };
/** The technical details from the app's own problem report. */
const said = async (p: any) => { await p.getByRole('button', { name: 'Report a problem' }).click(); const t = await p.locator('.report textarea').inputValue(); await p.keyboard.press('Escape'); await p.waitForSelector('dialog', { state: 'detached' }); return (t as string).split('\n').slice(4).join('\n'); };
const facts = (d: Uint8Array) => inspect(new File([d as Uint8Array<ArrayBuffer>], 'x'));
const part = async (name: string, f: () => Promise<void>) => { try { await f(); } catch (e) { ok(name, false, `${(e as Error).message}\n${(await Promise.all(pages.map((p) => p.locator('.rows').innerText({ timeout: 1000 }).catch(() => 'no files')))).map((t, i) => `  page ${i + 1}, ${pages[i].viewportSize().width} wide: ${t.replaceAll('\n', ' | ')}`).join('\n')}`); } };

await Promise.all([
  part('adding, compressing and saving', async () => {
    const s = await site(), p = await open(s.url), same = join(tmp, 'Apple-iPhone-6.jpg'), wrong = join(tmp, 'really-a-png.jpg'), empty = join(tmp, 'empty.jpg'), broken = join(tmp, 'broken.png'); writeFileSync(same, readFileSync(photo)); writeFileSync(wrong, readFileSync(shot)); writeFileSync(empty, ''); writeFileSync(broken, readFileSync(shot).subarray(0, 9000));
    ok('nothing but the drop zone at first', await p.isHidden('.bench')); await add(p, [photo, same, gif, wrong, pdf, animated, empty, broken]);
    ok('the button counts what can be compressed', (await p.textContent('#start')) === 'Compress 4 files', await p.textContent('#start'));
    for (const [n, t] of [['actual.pdf', 'PDF is not supported yet'], ['Animation-Lossy', 'Animated WebP is not supported yet'], ['empty.jpg', 'This file is empty'], ['broken.png', 'could not be read'], ['really-a-png', 'PNG']]) ok(`${n} says "${t}"`, (await row(p, n).textContent()).includes(t), await row(p, n).textContent());
    ok('a location is pointed out', (await row(p, 'Apple-iPhone-6').first().textContent()).includes('Contains a location'));
    await run(p); ok('a photo looks the same', (await row(p, 'Apple-iPhone-6').first().locator('.badge').textContent()) === 'Looks the same'); ok('a GIF never claims that', (await badge(p, 'local-palettes')) !== 'Looks the same');
    const one = await got(p, () => row(p, 'Apple-iPhone-6').first().locator('.save').click()), f = await facts(one.data); ok('the saved photo is smaller, whole and keeps its location', one.name === 'Apple-iPhone-6-smaller.jpg' && one.data.length < readFileSync(photo).length && f.width === 3264 && f.location, `${one.name} ${one.data.length} ${JSON.stringify(f)}`);
    const all = unzipSync((await got(p, () => p.click('#save-all'))).data); ok('the ZIP holds every file under its own name', Object.keys(all).length === 4 && 'Apple-iPhone-6-smaller (2).jpg' in all, Object.keys(all).join());
    await row(p, 'local-palettes').getByRole('button', { name: /^Compare/ }).click(); const slide = p.locator('.slide'); await slide.press('ArrowRight'); ok('the comparison opens and its slider works', (await p.locator('.top').evaluate((e: HTMLElement) => e.style.clipPath)).startsWith('inset(0'));
    await p.keyboard.press('Escape'); await p.waitForSelector('dialog', { state: 'detached', timeout: 2000 }); ok('Escape closes it', true);
    await p.getByRole('button', { name: 'Report a problem' }).click(); const t = await p.locator('.report textarea').inputValue(); ok('the report holds no file names', /Looks the same/.test(t) && !/iPhone-6|palettes|really/.test(t), t); await p.keyboard.press('Escape');
    await p.click('#clear'); ok('everything can be removed', await p.isHidden('.bench')); ok('nothing was sent anywhere', !p.sent.length && s.asked.every((a) => a.startsWith('GET')), p.sent.join()); ok('no errors on the page', !p.errors.length, p.errors.join()); await s.off();
  }),
  part('limits and privacy', async () => {
    const s = await site(), p = await open(s.url); await add(p, [photo, shot, webp, gif, hdr]); await p.click('input[value=limit]');
    await p.fill('#limit-picture', '0'); await p.click('#start'); ok('a limit of 0 is refused', (await p.textContent('.problem[role=alert]')) === 'Type a size above zero');
    await p.fill('#limit-picture', '60'); await p.fill('#limit-gif', '0,001'); await p.check('#private'); await run(p); ok('files are under the limit', /under your 60 KB limit/.test(await row(p, 'Apple-iPhone-6').textContent()), await row(p, 'Apple-iPhone-6').textContent());
    const over = await row(p, 'local-palettes').textContent(); ok('a limit that cannot be met is admitted, with the smallest file on offer', /Could not get under 1 KB. The smallest/.test(over) && (await row(p, 'local-palettes').locator('.save').count()) === 1, over);
    const files = unzipSync((await got(p, () => p.click('#save-all'))).data);
    for (const [n, d] of Object.entries(files)) { const f = await facts(d); ok(`${n}: no location or camera left`, !f.location && !f.camera && !f.error, JSON.stringify(f)); if (!n.includes('palettes')) ok(`${n}: under 60 KB`, d.length <= 60_000, d.length); }
    await p.click('input[value=exact]'); await run(p); const exact = unzipSync((await got(p, () => p.click('#save-all'))).data), f = await facts(exact['Apple-iPhone-6-smaller.jpg']);
    ok('No change can remove the location too', (await badge(p, 'Apple-iPhone-6')) === 'No change' && f.location === false && !f.camera && f.date !== undefined, JSON.stringify(f));
    const px = (d: Uint8Array) => Buffer.from(decodePng(parsePng(d))!); ok('and leaves the pixels alone', px(exact['NewPipe-00-smaller.png']).equals(px(readFileSync(shot))));
    await p.reload(); await add(p, [gif]); ok('the choice is remembered', (await p.isChecked('input[value=exact]')) && (await p.isChecked('#private'))); ok('no errors on the page', !p.errors.length, p.errors.join()); await s.off();
  }),
  part('stopping, settings by hand and small screens', async () => {
    const s = await site(), p = await open(s.url, { width: 320, height: 640 }); await add(p, [photo, shot]);
    await p.click('#start'); await catchIt(p, 'Stop all', true); await p.waitForFunction(() => document.querySelectorAll('[data-status=stopped]').length === 2); ok('stopping works', true);
    await row(p, 'NewPipe').getByRole('button', { name: /^Try again/ }).click(); await p.waitForSelector('[data-status=done]', { timeout: 60_000 }); ok('and one file can go again', (await p.locator('[data-status=stopped]').count()) === 1);
    await p.locator('#start').dblclick(); await p.waitForTimeout(300); ok('a double click does not stop what it started', (await p.locator('[data-status=stopped]').count()) === 0); await p.waitForFunction(() => !document.querySelector('[data-status=working],[data-status=waiting]'), undefined, { timeout: 60_000 });
    await p.check('#private'); ok('results made before ticking the box say so', /Compress it again to remove/.test(await row(p, 'Apple-iPhone-6').textContent())); await p.uncheck('#private');
    await p.locator('#start').focus(); await p.keyboard.press('Enter'); await catchIt(p, 'Stop', false); await p.waitForSelector('.row:first-child[data-status=done]', { timeout: 60_000 }); await p.waitForTimeout(100); await p.keyboard.press('Enter'); ok('Enter on a Stop button that has just gone does not remove the file', (await p.locator('.row').count()) === 2); await p.waitForFunction(() => !document.querySelector('[data-status=working],[data-status=waiting]'), undefined, { timeout: 60_000 });
    await p.click('input[value=custom]'); await p.selectOption('#knob-photo-longSide', { label: '1024 pixels' }); await run(p); ok('settings by hand are used', /Reduced from 3264 x 2448 to 1024 x 768/.test(await row(p, 'Apple-iPhone-6').textContent()), await row(p, 'Apple-iPhone-6').textContent());
    for (const zoom of [100, 200]) { await p.evaluate((z: number) => { document.documentElement.style.fontSize = `${z}%`; }, zoom); const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(`fits 320 pixels at ${zoom}% text size`, wide <= 0, `${wide} too wide: ${await p.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > document.documentElement.clientWidth + 0.5 || e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'visible' && e.clientWidth).map((e) => `${e.tagName}.${e.className}#${e.id} ${Math.round(e.getBoundingClientRect().right)} ${e.scrollWidth}/${e.clientWidth}`).join(' '))}`); }
    ok('no errors on the page', !p.errors.length, p.errors.join()); await s.off();
  }),
  part('without a connection', async () => {
    const s = await site(), p = await open(s.url); await p.locator('#offline button').click(); await p.waitForFunction(() => document.querySelector('#offline')!.textContent === 'Works offline'); await s.off();
    await p.reload(); ok('the app opens with the network gone', await p.isVisible('h1')); await add(p, [photo, shot, webp, gif]); await run(p); ok('and compresses every type', (await p.locator('[data-status=done]').count()) === 4, await said(p));
    console.log('  ' + (await said(p)).replaceAll('\n', '\n  '));
    await p.click('input[value=limit]'); await run(p); ok('under a limit as well', (await p.locator('[data-status=done]').count()) === 4, await p.locator('.rows').textContent()); await p.click('input[value=exact]'); await run(p); ok('and without change', (await p.locator('[data-status=done]').count()) === 4, await said(p));
  }),
  part('engines that are missing, and new versions', async () => {
    const s = await site(), p = await open(s.url); await p.waitForFunction(() => navigator.serviceWorker.controller); await add(p, [gif]);
    const other = await p.context().newPage(); // a second tab, with nothing in it
    const page = readFileSync(join(dist, 'index.html'), 'utf8'), next = page.replace('<title>Compress Zone', '<title>New Compress Zone'), hash = (t: string) => createHash('sha256').update(t).digest('hex').slice(0, 32);
    s.changed.set('/index.html', next); s.changed.set('/sw.js', readFileSync(join(dist, 'sw.js'), 'utf8').replace(hash(page), hash(next)));
    await other.goto(s.url); await other.waitForTimeout(1500); ok('an empty tab leaves a tab with files alone', (await p.title()) === 'Compress Zone' && (await p.locator('.row').count()) === 1); await run(p); ok('which goes on working', (await p.locator('[data-status=done]').count()) === 1); await other.getByRole('button', { name: 'Update now' }).click(); await other.waitForFunction(() => document.title === 'New Compress Zone'); await add(p, [webp]); await run(p); ok('even after the other tab has switched', (await p.locator('[data-status=done]').count()) === 2, await p.locator('.rows').textContent()); await p.getByRole('button', { name: 'Update now' }).click(); await p.waitForFunction(() => document.title === 'New Compress Zone'); ok('a new version waits until it is wanted, then takes over', true);
    const bare = await browser.newContext({ serviceWorkers: 'block' }), z = await bare.newPage(); await z.goto(s.url); await z.route('**/worker-*', (r: any) => r.abort()); await add(z, [photo]); ok('a page that cannot load its own code says so, not that the file is wrong', /Could not load the compressor/.test(await z.locator('.row').textContent()), await z.locator('.row').textContent()); await z.unroute('**/worker-*'); await z.getByRole('button', { name: /^Try again/ }).click(); await z.waitForSelector('[data-status=ready]'); ok('and can try again', true); await bare.close();
    const q = await open(s.url); await q.waitForFunction(() => navigator.serviceWorker.controller); await add(q, [webp]); await s.off(); await q.click('#start'); await q.waitForSelector('[data-status=failed]'); ok('a missing engine is explained', /Could not load the compressor/.test(await row(q, 'webpvp8l').textContent()), await row(q, 'webpvp8l').textContent());
  }),
]);
await browser.close(); console.log(bad ? `${bad} bad` : 'all good'); process.exit(bad ? 1 : 0);
