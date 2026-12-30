/**
 * Runs the built page in Firefox through geckodriver: node scripts/firefox.ts <url> <geckodriver> <firefox> gifs|jobs files...
 * "gifs" decodes finished GIFs with Firefox's own decoder and compares every frame count. "jobs" runs Recommended on each file.
 */
import { spawn } from 'node:child_process';
import { basename, resolve } from 'node:path';
const [url, driver, firefox, what, ...files] = process.argv.slice(2), at = 'http://127.0.0.1:4445';
const g = spawn(driver, ['--port', '4445', '--binary', firefox], { stdio: 'ignore' });
const call = async (method: string, path: string, body?: object) => { const r = await fetch(at + path, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }), j = (await r.json()) as { value: never }; if (!r.ok) throw new Error(JSON.stringify(j.value)); return j.value; };
for (let i = 0; !(await fetch(at + '/status').then(() => true, () => false)); i++) { if (i > 50) throw new Error('geckodriver did not start'); await new Promise((r) => setTimeout(r, 100)); }
let bad = 0;
try {
  const { sessionId, capabilities } = (await call('POST', '/session', { capabilities: { alwaysMatch: { 'moz:firefoxOptions': { args: ['-headless'] } } } })) as { sessionId: string; capabilities: { browserVersion: string } }, s = `/session/${sessionId}`;
  console.log(`Firefox ${capabilities.browserVersion}`);
  await call('POST', s + '/timeouts', { script: 180_000 }); await call('POST', s + '/url', { url });
  await call('POST', s + '/execute/sync', { args: [], script: "const i = document.createElement('input'); i.type = 'file'; i.id = 'feed'; document.body.append(i);" });
  const input = Object.values((await call('POST', s + '/element', { using: 'css selector', value: '#feed' })) as object)[0];
  for (const f of files) {
    await call('POST', s + '/execute/sync', { args: [], script: "document.getElementById('feed').value = ''" }); await call('POST', `${s}/element/${input}/value`, { text: resolve(f) });
    const r = (await call('POST', s + '/execute/async', { args: [what], script: `const [what, end] = arguments, file = document.getElementById('feed').files[0];
      (async () => {
        if (what === 'jobs') { const o = await testpage.runJob(file, { mode: 'recommended' }, () => {}); return { ok: !o.failed, text: o.failed || o.result.badge + ', ' + Math.round(100 - 100 * (o.result.output ? o.result.output.size : o.size) / o.size) + '% smaller, ' + (o.ms / 1000).toFixed(1) + ' s' + (o.result.reason ? ' (' + o.result.reason + ')' : '') }; }
        const facts = await testpage.inspect(file), d = new ImageDecoder({ data: await file.arrayBuffer(), type: 'image/gif' }); await d.tracks.ready; await d.completed;
        const n = d.tracks.selectedTrack.frameCount; for (let i = 0; i < n; i++) (await d.decode({ frameIndex: i })).image.close();
        return { ok: n === facts.frames, text: n + ' of ' + facts.frames + ' frames decoded' };
      })().then(end, (e) => end({ ok: false, text: String(e) }));` })) as { ok: boolean; text: string };
    if (!r.ok) bad++; console.log(`${r.ok ? 'ok ' : 'BAD'} ${basename(f)}: ${r.text}`);
  }
  await call('DELETE', s);
} finally { g.kill(); }
process.exit(bad ? 1 : 0);
