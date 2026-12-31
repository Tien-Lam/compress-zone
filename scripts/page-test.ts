/** Uses the built page the way a person does: node scripts/page-test.ts [address]. Needs testfiles/large and Playwright. */
import { createRequire } from 'node:module';
import { join } from 'node:path';
const pw = createRequire(import.meta.url)('playwright'), base = process.argv[2] ?? 'http://localhost:4173/', large = join(import.meta.dirname, '../testfiles/large'), photo = join(large, 'photos/Apple-iPhone-6.jpg'), clip = join(large, 'video/iphone-1080p.mov');
const browser = await pw.chromium.launch(); let bad = 0;
const ok = (what: string, good: boolean, more = '') => { if (!good) bad++; console.log(`${good ? 'ok ' : 'BAD'} ${what}${good || !more ? '' : `: ${more}`}`); };
const open = async (size = { width: 390, height: 800 }) => { const c = await browser.newContext({ viewport: size, acceptDownloads: true }), p = await c.newPage(); p.errors = []; p.on('pageerror', (e: Error) => p.errors.push(e.message)); await p.goto(base); return p; };
const status = (p: any) => p.textContent('#status') as Promise<string>, done = (p: any) => p.waitForFunction(() => /^(Finished|Stopped)/.test(document.getElementById('status')!.textContent!), undefined, { timeout: 60_000 });
const saved = async (p: any) => { const [d] = await Promise.all([p.waitForEvent('download'), p.click('#export')]); const s = await d.createReadStream(); let t = ''; for await (const x of s) t += x; return JSON.parse(t); };
await Promise.all([
  (async () => {
    const p = await open(); await p.setInputFiles('#media', photo); await p.waitForSelector('#controls:not([hidden])'); ok('adding a file is announced', (await status(p)) === '1 file added', await status(p));
    for (const v of ['', '0', '-5']) { await p.fill('#limit', v); await p.click('#run'); ok(`limit "${v}" is refused`, /above zero/.test(await status(p)), await status(p)); }
    await p.fill('#limit', '100'); ok('typing a limit selects it', await p.isChecked('input[value=limit]')); await p.click('#run'); await done(p);
    const r = await saved(p), o = r.files[0].outcomes[0]; ok('the limit is used', o.options.limitBytes === 100_000 && o.result.output <= 100_000, JSON.stringify(o).slice(0, 300)); ok('no location in the results', typeof r.files[0].location === 'boolean' || r.files[0].location === undefined);
    await p.reload(); ok('results survive a reload', /1 earlier file/.test(await p.textContent('#earlier'))); ok('and are saved', (await saved(p)).earlier[0].files[0].outcomes.length === 1);
    await p.click('#clear'); ok('clear forgets them', await p.isHidden('#controls') && (await p.evaluate(() => localStorage.length)) === 0); ok('no page errors', !p.errors.length, p.errors.join());
  })(),
  (async () => {
    const p = await open(); await p.setInputFiles('#media', clip); await p.click('#run'); await p.waitForFunction(() => /Testing quality/.test(document.getElementById('status')!.textContent!));
    const at = Date.now(); await p.click('#stop'); await done(p); ok('stop works at once', Date.now() - at < 1500 && (await status(p)) === 'Stopped'); ok('and can start again', await p.isEnabled('#run') && await p.isHidden('#stop'));
    await p.click('#run'); await p.waitForFunction(() => /Testing quality/.test(document.getElementById('status')!.textContent!)); await p.reload(); ok('a page closed midway names the file', /while working on iphone-1080p.mov/.test(await p.textContent('#earlier')), await p.textContent('#earlier'));
  })(),
  (async () => {
    const p = await open(); await p.context().setOffline(true); await p.setInputFiles('#media', photo); await p.click('#run'); await done(p); const t = await p.textContent('.outcome'); ok('offline is not called a memory failure', /Could not load the compressor/.test(t), t);
    await p.click('summary'); await p.click('#stress'); await p.waitForFunction(() => /Could not make/.test(document.getElementById('status')!.textContent!), undefined, { timeout: 10_000 }).then(() => ok('offline test files say so', true), () => ok('offline test files say so', false));
  })(),
  (async () => {
    for (const [width, zoom] of [[320, 2], [390, 3], [280, 1]]) { const p = await open({ width, height: 700 }); await p.addStyleTag({ content: `html{font-size:${zoom * 100}%}` }).catch(() => p.evaluate((z: number) => { document.documentElement.style.fontSize = `${z * 100}%`; }, zoom)); await p.setInputFiles('#media', [photo]); await p.waitForSelector('#files li'); const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(`fits ${width} pixels at ${zoom} times text size`, wide <= 0, `${wide} too wide`); if (zoom === 2) await p.screenshot({ path: '/tmp/zoom.png' }); }
  })(),
]);
await browser.close(); console.log(bad ? `${bad} bad` : 'all good'); process.exit(bad ? 1 : 0);
