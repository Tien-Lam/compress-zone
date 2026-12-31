/**
 * Drives the built test page in Chrome and records what it reports.
 * node scripts/measure.ts <output name> <mode> [--limit bytes | --share part-of-original] [--pages n] [--keep dir] [--engine firefox] [--ms n] files...
 * On another computer: --base address-of-a-published-page --channel msedge --device "its name"
 */
import { spawn } from 'node:child_process';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';

const { values: v, positionals: [name, mode, ...files] } = parseArgs({ allowPositionals: true, options: { limit: { type: 'string' }, share: { type: 'string' }, pages: { type: 'string', default: '3' }, keep: { type: 'string' }, engine: { type: 'string', default: 'chrome' }, ms: { type: 'string' }, extra: { type: 'string', default: '{}' }, port: { type: 'string', default: '4173' }, phase: { type: 'string', default: 'phase-1' }, base: { type: 'string' }, channel: { type: 'string' }, device: { type: 'string', default: 'Linux, 4 cores' } } });
const root = join(import.meta.dirname, '..'), pw = createRequire(import.meta.url)('playwright');
const base = v.base ?? `http://localhost:${v.port}/`, running = await fetch(base).then(() => true, () => false);
const server = running ? undefined : spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'preview', '--port', v.port!, '--strictPort'], { cwd: root, stdio: 'ignore', detached: true });
for (let i = 0; ; i++) { try { await fetch(base); break; } catch { if (i > 150) throw new Error('No server: run npm run build first'); await new Promise((r) => setTimeout(r, 100)); } }
const browser = await (v.channel ? pw.chromium.launch({ channel: v.channel }) : v.engine === 'chrome' ? pw.chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }) : pw[v.engine!].launch());
const results: Record<string, unknown>[] = [], queue = [...files]; let options: Record<string, unknown> = { mode, ...(v.limit ? { limitBytes: Number(v.limit) } : {}), ...JSON.parse(v.extra!) };
if (v.keep) mkdirSync(v.keep, { recursive: true });
try {
  await Promise.all(Array.from({ length: Math.min(Number(v.pages), files.length) }, async () => {
    const page = await browser.newPage(); page.on('console', (m: { type(): string; text(): string }) => { if (m.type() === 'error') console.log('  page:', m.text().slice(0, 300)); });
    await page.goto(base + 'test/'); await page.evaluate(() => { const i = document.createElement('input'); i.type = 'file'; i.id = 'feed'; document.body.append(i); });
    for (let f = queue.shift(); f; f = queue.shift()) {
      await page.setInputFiles('#feed', f);
      if (v.share) options = { ...options, limitBytes: Math.floor(statSync(f).size * Number(v.share)) };
      const r = await page.evaluate(async ([options, keep, ms]: [object, boolean, number | undefined]) => {
        const t = (self as unknown as { testpage: { runJob(f: File, o: object, p: () => void, ms?: number): Promise<{ result?: { output?: Blob | number } }> } }).testpage, file = (document.getElementById('feed') as HTMLInputElement).files![0];
        const o = await t.runJob(file, options, () => {}, ms), out = o.result?.output as Blob | undefined; let data = '';
        if (out && keep) data = await new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok((r.result as string).split(',')[1]); r.readAsDataURL(out); });
        if (o.result) o.result.output = out?.size;
        return { ...o, data };
      }, [options, !!v.keep, v.ms ? Number(v.ms) : undefined]);
      if (v.keep && r.data) writeFileSync(join(v.keep, basename(f)), Buffer.from(r.data, 'base64'));
      delete r.data; results.push(r);
      const out = r.result?.output ?? r.size, x = r.result;
      console.log(`${basename(f).slice(0, 40).padEnd(40)} ${(r.size / 1e6).toFixed(2).padStart(6)} MB  ${r.failed ? `FAILED ${r.failed}` : `${(100 - (100 * out) / r.size).toFixed(1).padStart(5)}%  ${x.badge}${x.reason ? ` (${x.reason})` : ''}  score ${x.score?.toFixed(1) ?? '-'}${x.p10 !== undefined ? `/${x.p10.toFixed(1)}` : ''}  exact ${x.exactSize ? (100 - (100 * x.exactSize) / r.size).toFixed(1) : '-'}%`}  ${(r.ms / 1000).toFixed(1)} s  ${(r.memory / 1e6).toFixed(0)} MB`);
    }
  }));
} finally { await browser.close(); if (server) { if (process.platform === 'win32') server.kill(); else process.kill(-server.pid!); } }
results.sort((a, b) => String(a.name).localeCompare(String(b.name)));
const saving = results.filter((r) => !r.failed).map((r) => { const x = r.result as { output?: number }; return 100 - (100 * (x.output ?? Number(r.size))) / Number(r.size); }).sort((a, b) => a - b);
const median = saving.length ? (saving[(saving.length - 1) >> 1] + saving[saving.length >> 1]) / 2 : NaN;
console.log(`${results.length} files, ${results.length - saving.length} failed, median saving ${median.toFixed(1)}%, slowest ${(Math.max(...results.map((r) => Number(r.ms))) / 1000).toFixed(1)} s, most memory ${(Math.max(...results.map((r) => Number(r.memory))) / 1e6).toFixed(0)} MB`);
writeFileSync(join(root, 'results', v.phase!, `${name}.json`), JSON.stringify({ measured: new Date().toISOString(), device: `${v.device}, ${v.channel ?? v.engine}, ${v.pages} at once`, options, medianSaving: Number(median.toFixed(2)), files: results }, null, 1));
