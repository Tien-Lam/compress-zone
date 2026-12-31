/**
 * Runs the built page in any browser that can open an address, without a driver: Safari, a phone simulator, an emulator.
 * The page asks this server for one file after the other, compresses it, checks that this browser can open the result, and
 * reports back. Everything stays on this computer. The page gets the same policy as the planned host sends.
 *
 * node scripts/anywhere.ts <output name> --device "its name" --open "command that opens an address" [options] files...
 *   --open      URL in the command is replaced by the address. Without --open, the address is printed.
 *   --keep dir  saves every compressed file     --limit bytes  uses a size limit     --ms n  time for one file (180000)
 * With COMPRESS_SETTINGS=mine it uses settings chosen by hand, one set per type, and tries the page's own sliders and menus first.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename, extname, join, normalize } from 'node:path';
import { parseArgs } from 'node:util';

const { values: v, positionals: [name, ...files] } = parseArgs({ allowPositionals: true, options: { device: { type: 'string', default: 'unnamed' }, open: { type: 'string' }, keep: { type: 'string' }, limit: { type: 'string' }, ms: { type: 'string', default: '180000' }, port: { type: 'string', default: '4321' } } });
// Not every port will do: browsers refuse some, 4190 among them, without a word.
const root = join(import.meta.dirname, '..'), dist = join(root, 'dist'), url = `http://localhost:${v.port}/`, limitMs = Number(v.ms);
const mine = process.env.COMPRESS_SETTINGS === 'mine';
/** Every setting is used by at least one type. */
const video = { quality: 55, shortSide: 540, fps: 15, sound: false }, byHand: Record<string, object> = { '.jpg': { quality: 60, longSide: 1600, colourDetail: 'half', extras: false }, '.png': { colours: 32, dither: false, longSide: 1280 }, '.gif': { quality: 70, colours: 64, dither: true, everyNth: 2, longSide: 480 }, '.pdf': { quality: 60, dpi: 150 }, '.mp4': video, '.mov': video };
const optionsFor = (file: string) => (mine ? { mode: 'custom', knobs: byHand[extname(file).toLowerCase()] ?? {} } : options);
const options = v.limit ? { mode: 'limit', limitBytes: Number(v.limit) } : { mode: 'recommended' };
const headers = Object.fromEntries(readFileSync(join(dist, '_headers'), 'utf8').split('\n').filter((l) => /^\s+\S+: /.test(l)).map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.heic': 'image/heic', '.pdf': 'application/pdf', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm' };
if (v.keep) mkdirSync(v.keep, { recursive: true });

/** Runs inside the page. */
const drive = async (limitMs: number, keep: boolean, mine: boolean) => {
  const t = (self as unknown as { testpage: { runJob(f: File, o: object, p: (s: string) => void, ms: number): Promise<{ failed?: string; result?: { output?: Blob | number; width?: number } }>; inspect(f: File): Promise<{ frames?: number }> } }).testpage;
  const me = String(Math.random()), post = (path: string, body: BodyInit) => fetch(path, { method: 'POST', body, headers: { 'x-page': me } });
  const video = (b: Blob) => new Promise<string>((ok) => {
    const e = document.createElement('video'); let last = 'nothing'; e.muted = true; e.playsInline = true; e.src = URL.createObjectURL(b); document.body.append(e);
    const end = (s: string) => { e.remove(); URL.revokeObjectURL(e.src); ok(s); };
    for (const n of ['loadedmetadata', 'loadeddata', 'playing']) e.addEventListener(n, () => { last = n; });
    e.onerror = () => end(`BAD: ${e.error?.message || 'does not play'}`); e.onended = () => end(`plays to the end, ${e.videoWidth} x ${e.videoHeight}, ${e.duration.toFixed(2)} s`);
    e.play().catch((x) => { if (last === 'nothing') end(`BAD: ${x}`); }); setTimeout(() => end(`${last === 'playing' ? 'plays' : 'BAD'}: last event was ${last} after 25 s, at ${e.currentTime.toFixed(1)} s`), 25_000);
  });
  const opens = async (b: Blob, frames?: number): Promise<string> => {
    if (b.type.startsWith('video/')) return video(b);
    if (b.type === 'image/gif' && 'ImageDecoder' in self) {
      const d = new ImageDecoder({ data: await b.arrayBuffer(), type: b.type }); await d.tracks.ready; await d.completed; const n = d.tracks.selectedTrack!.frameCount;
      for (let i = 0; i < n; i++) (await d.decode({ frameIndex: i })).image.close();
      return `${n === frames ? '' : 'BAD: '}${n} of ${frames} frames decode`;
    }
    if (b.type.startsWith('image/')) { const i = await createImageBitmap(b), s = `opens, ${i.width} x ${i.height}${frames ? ', first frame only' : ''}`; i.close(); return s; }
    return 'not checked here';
  };
  const encoders: string[] = [];
  if ('VideoEncoder' in self) for (const [n, codec] of [['H.264', 'avc1.640028'], ['HEVC', 'hvc1.1.6.L123.B0'], ['VP9', 'vp09.00.40.08'], ['AV1', 'av01.0.08M.08']]) for (const hardwareAcceleration of ['prefer-hardware', 'prefer-software'] as const) {
    if ((await VideoEncoder.isConfigSupported({ codec, width: 1920, height: 1080, bitrate: 8e6, framerate: 30, hardwareAcceleration }).catch(() => undefined))?.supported) encoders.push(`${n} (${hardwareAcceleration.slice(7)})`);
  }
  // The browser's own video support, with none of our code: 90 frames in and out again. If this fails, no page can compress video here.
  const plainVideo = async (): Promise<string> => {
    if (!('VideoEncoder' in self)) return 'missing';
    const w = 1280, h = 720; let config: VideoEncoderConfig | undefined, fault = '', out = 0, chunks = 0;
    for (const codec of ['avc1.640028', 'vp09.00.40.08']) { const c = { codec, width: w, height: h, bitrate: 4e6, framerate: 30 }; if (!config && (await VideoEncoder.isConfigSupported(c)).supported) config = c; }
    if (!config) return 'no encoder';
    const note = (where: string) => (e: Error) => { fault ||= `${where}: ${e.message}`; };
    const dec = new VideoDecoder({ output: (f) => { out++; f.close(); }, error: note('decoder') });
    const enc = new VideoEncoder({ output: (c, m) => { chunks++; if (fault) return; if (m?.decoderConfig) dec.configure(m.decoderConfig); dec.decode(c); }, error: note('encoder') });
    const c = new OffscreenCanvas(w, h), x = c.getContext('2d', { willReadFrequently: true })!, began = performance.now();
    const work = (async () => {
      enc.configure(config!);
      for (let i = 0; i < 90 && !fault; i++) { x.fillStyle = `hsl(${i * 4} 60% 50%)`; x.fillRect(0, 0, w, h); x.fillStyle = '#fff'; x.fillRect(i * 10, 200, 200, 200); const f = new VideoFrame(c, { timestamp: Math.round((i * 1e6) / 30) }); enc.encode(f, { keyFrame: i % 30 === 0 }); f.close(); while (enc.encodeQueueSize > 4 && !fault) await new Promise((r) => setTimeout(r, 1)); }
      await enc.flush(); await dec.flush();
    })().catch(note('call'));
    await Promise.race([work, new Promise((r) => setTimeout(r, 30_000))]);
    return !fault && out === 90 ? `works, ${((performance.now() - began) / 1000).toFixed(1)} s` : `FAILS: ${chunks} of 90 frames encoded, ${out} decoded, ${fault || 'then silence for 30 s'}`;
  };
  /** Picks a file on the page itself, moves a slider and a menu, and presses the button, as a person would. */
  const controls = async (): Promise<string> => {
    const c = document.createElement('canvas'), id = <T extends HTMLElement>(x: string) => document.getElementById(x) as T; c.width = 1500; c.height = 1000; const x = c.getContext('2d')!;
    for (let i = 0; i < 4000; i++) { x.fillStyle = `hsl(${(i * 47) % 360} 50% ${20 + (i % 60)}%)`; x.fillRect((i * 379) % 1500, (i * 211) % 1000, 60, 40); }
    const blob = await new Promise<Blob>((ok) => c.toBlob((b) => ok(b!), 'image/jpeg', 0.98)), d = new DataTransfer(); d.items.add(new File([blob], 'made-here.jpg', { type: 'image/jpeg' }));
    const until = async (f: () => unknown, what: string) => { for (let i = 0; !f(); i++) { if (i > 100) throw new Error(`${what} never came. Files given: ${d.files.length}, in the field: ${id<HTMLInputElement>('any').files?.length}, status: ${id('status').textContent}, list: ${id('files').textContent!.slice(0, 300)}`); await new Promise((r) => setTimeout(r, 200)); } };
    const input = id<HTMLInputElement>('any'); input.files = d.files; input.dispatchEvent(new Event('change', { bubbles: true })); await until(() => id('knob-photo-quality'), 'The slider');
    if (!document.querySelector<HTMLInputElement>('input[value=recommended]')!.checked) return 'BAD: Recommended is not the default';
    const set = (e: HTMLInputElement | HTMLSelectElement, v: string) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }; set(id<HTMLInputElement>('knob-photo-quality'), '50'); set(id<HTMLSelectElement>('knob-photo-longSide'), '1024 pixels');
    if (!document.querySelector<HTMLInputElement>('input[value=custom]')!.checked) return 'BAD: moving the slider did not choose My settings';
    id('run').click(); await until(() => document.querySelector('.outcome'), 'A result'); const said = document.querySelector('.outcome')!.textContent!; await until(() => id('stop').hidden, 'The end'); id('clear').click();
    return /quality 50, longest side 1024 pixels/.test(said) && /^Visible quality loss/.test(said) ? 'work' : `BAD: ${said.slice(0, 200)}`;
  };
  const tried = mine ? await controls().catch((e) => `BAD: ${e}`) : undefined;
  const plain = await plainVideo().catch((e) => `FAILS: ${e}`);
  await post('/drive/hello', JSON.stringify({ browser: navigator.userAgent, cores: navigator.hardwareConcurrency, screen: `${screen.width} x ${screen.height} at ${devicePixelRatio}`, encoders, plainVideo: plain, controls: tried }));
  for (;;) {
    const next = (await (await post('/drive/next', '')).json()) as { i: number; name: string; type: string; options: object } | null;
    if (!next) { document.getElementById('status')!.textContent = 'Finished'; return; }
    let report: Record<string, unknown>;
    try {
      const file = new File([await (await fetch(`/drive/file/${next.i}`)).blob()], next.name, { type: next.type }), facts = await t.inspect(file);
      let last = 0;
      const o = await t.runJob(file, next.options, (s) => { document.getElementById('status')!.textContent = `${next.name}: ${s}`; if (Date.now() - last > 2000) { last = Date.now(); void post('/drive/progress', s); } }, limitMs), out = o.result?.output as Blob | undefined;
      const opened = out && (await opens(out, facts.frames && Math.ceil(facts.frames / ((next.options as { knobs?: { everyNth?: number } }).knobs?.everyNth ?? 1))).catch((e) => `BAD: ${e}`));
      if (out && keep) await post(`/drive/output/${next.i}`, out);
      if (o.result) o.result.output = out?.size;
      report = { ...o, opened };
    } catch (e) { report = { name: next.name, failed: `Page: ${e}` }; }
    await post('/drive/report', JSON.stringify(report));
  }
};

interface Report { name: string; size: number; ms?: number; memory?: number; failed?: string; opened?: string; result?: { output?: number; badge: string; reason?: string; score?: number; p10?: number; detail?: { stuck?: string[] } } }
/** The label must be the one the score earns. Every set of settings here reduces something, so "Looks the same" is out unless the file was small already. */
const mislabelled = ({ result: x }: Report) => !!x && x.score !== undefined && ((x.badge === 'Looks the same' && x.score < 85) || (x.badge !== 'Visible quality loss' && (x.p10 !== undefined ? x.score < 70 || x.p10 < 65 : x.score < 70)));
/** A browser without HEVC says so, and so does one whose own video support fails without our code. That is the right answer, not a fault. */
const refused = (r: Report) => /cannot read this video|not supported/i.test(r.failed ?? '') || (device?.plainVideo?.startsWith('FAILS') && /video support stopped working/.test(r.failed ?? '')), isBad = (r: Report) => (!!r.failed && !refused(r)) || !!r.opened?.startsWith('BAD') || mislabelled(r);
const reports: Report[] = [], again = new Set<number>(); let page: string | undefined, current = -1, at = -1, heard = Date.now(), device: { plainVideo?: string; controls?: string } | undefined, lastWord = 'opening the page', opened = 0;
const add = (r: Report) => {
  if (r.failed && !r.failed.includes('Last heard')) r.failed += `. Last heard: ${lastWord}`;
  reports.push(r); current = -1; const x = r.result, out = x?.output ?? r.size;
  console.log(`${isBad(r) ? 'BAD' : refused(r) ? 'no ' : 'ok '} ${r.name.slice(0, 36).padEnd(36)} ${(r.size / 1e6).toFixed(2).padStart(6)} MB  ${r.failed ? `FAILED ${r.failed}` : `${(100 - (100 * out) / r.size).toFixed(1).padStart(5)}%  ${x!.badge}${x!.reason ? ` (${x!.reason})` : ''}  score ${x!.score?.toFixed(1) ?? '-'}${x!.p10 !== undefined ? `/${x!.p10.toFixed(1)}` : ''}  ${(r.ms! / 1000).toFixed(1)} s  ${(r.memory! / 1e6).toFixed(0)} MB${r.opened ? `  ${r.opened}` : ''}${x!.detail?.stuck ? `  STARTED AFRESH: ${x!.detail.stuck}` : ''}`}`);
};
/** The page was reloaded, or went silent, while it had a file: count that file as lost and go on with the next. */
const lose = (why: string) => { if (current >= 0) add({ name: basename(files[current]), size: statSync(files[current]).size, failed: `${why}. Last heard: ${lastWord}` }); };
let finish = (_: void) => {}; const finished = new Promise<void>((ok) => { finish = ok; });

const server = createServer((q, a) => {
  const path = decodeURIComponent(new URL(q.url!, url).pathname), chunks: Buffer[] = [];
  q.on('data', (c) => chunks.push(c)); q.on('end', () => {
    const body = Buffer.concat(chunks), send = (data: Buffer | string, type: string) => { a.writeHead(200, { ...headers, 'Content-Type': type, 'Cache-Control': 'no-store' }); a.end(data); };
    // Android's Chrome sometimes opens the address twice. Only the newest page gets files, and what an older one says is ignored.
    const from = q.headers['x-page'] as string | undefined;
    if (from && path !== '/drive/hello' && from !== page) return send('null', types['.json']);
    if (path.startsWith('/drive')) heard = Date.now();
    if (path === '/drive.js') return send(`(${drive})(${limitMs}, ${!!v.keep}, ${mine});`, types['.js']);
    if (path === '/drive/hello') { page = from;
      if (current >= 0 && !again.has(current)) { console.log(`The page opened anew during ${basename(files[current])}. Giving it that file once more.`); again.add(current); at = current - 1; current = -1; }
      else lose('The page was reloaded twice on this file, probably after running out of memory');
      device ??= JSON.parse(body.toString()); if (opened++ === 0) console.log(JSON.stringify(device)); return send('', 'text/plain'); }
    if (path === '/drive/next') { if (++at >= files.length) { send('null', types['.json']); return void setTimeout(finish, 300); } current = at; lastWord = 'start'; return send(JSON.stringify({ i: at, name: basename(files[at]), type: types[extname(files[at]).toLowerCase()] ?? '', options: optionsFor(files[at]) }), types['.json']); }
    if (path.startsWith('/drive/file/')) return send(readFileSync(files[Number(path.slice(12))]), 'application/octet-stream');
    if (path.startsWith('/drive/output/')) { writeFileSync(join(v.keep!, basename(files[Number(path.slice(14))])), body); return send('', 'text/plain'); }
    if (path === '/drive/progress') { lastWord = body.toString(); return send('', 'text/plain'); }
    if (path === '/drive/report') { const r = JSON.parse(body.toString()) as Report; r.size ??= statSync(files[at]).size; add(r); return send('', 'text/plain'); }
    try {
      const file = join(dist, normalize(path === '/' ? '/index.html' : path)); if (!file.startsWith(dist)) throw new Error('outside');
      let data: Buffer | string = readFileSync(file); if (path === '/') data = data.toString().replace('</head>', '<script type="module" src="/drive.js"></script></head>');
      send(data, types[extname(file)] ?? 'application/octet-stream');
    } catch { a.writeHead(404); a.end(); }
  });
});
// A browser that tries HTTPS first, or that cannot get through, shows up here.
server.on('clientError', (e, s) => { console.log(`Unreadable request: ${e.message.slice(0, 80)}`); s.destroy(); });
let calls = 0; server.on('connection', (s) => { if (calls++ < 3) console.log(`Connection from ${s.remoteAddress}`); });
await new Promise<void>((ok) => server.listen(Number(v.port), ok));
const open = () => { if (!v.open) return void console.log(`Open ${url}`); const p = spawn(v.open.replaceAll('URL', url), { shell: true, stdio: ['ignore', 'ignore', 'inherit'], detached: process.platform !== 'win32' }); started.push(p.pid!); };
const started: number[] = []; let retries = 0; open();
function closeAll() { for (const p of started.splice(0)) try { if (process.platform !== 'win32') process.kill(-p); else spawnSync('taskkill', ['/pid', String(p), '/t', '/f']); } catch { /* it has ended already */ } }
const watch = setInterval(() => {
  const patience = device ? limitMs + 45_000 : 90_000; if (Date.now() - heard < patience) return;
  lose('The page stopped answering'); if (++retries > 3) { console.log(device ? 'Gave up on the page' : 'The page never opened'); return finish(); }
  heard = Date.now(); closeAll(); open(); // a browser that started badly stays bad, so it is started afresh
}, 2000);
await finished; clearInterval(watch); server.closeAllConnections(); server.close();
closeAll();
const bad = reports.filter(isBad).length + (mine && device?.controls !== 'work' ? 1 : 0);
console.log(`${reports.length} of ${files.length} files done, ${bad} bad`);
mkdirSync(join(root, 'results/phase-1'), { recursive: true });
writeFileSync(join(root, 'results/phase-1', `${name}.json`), JSON.stringify({ measured: new Date().toISOString(), device: v.device, ...device, options: mine ? { mode: 'custom', byHand } : options, files: reports }, null, 1));
process.exit(bad || reports.length < files.length ? 1 : 0);
