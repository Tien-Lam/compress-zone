import { zip } from 'fflate';
import type { Facts, Kind } from '../core/inspect.ts';
import { startWorker } from '../engines/asset.ts';
import type { Mode, Options } from '../engines/types.ts';
import { groupOf, readKnobs, showKnobs, tellKnobs } from './knobs.ts';
import { inspectFile, runJob, type Outcome } from '../jobs/run.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
interface Row { file: File; via: string; facts: Facts; li: HTMLLIElement; outcomes: Outcome[] }
const rows: Row[] = [];
let running: AbortController | undefined;
const supported = ['jpeg', 'png', 'gif', 'webp', 'pdf', 'mp4', 'mov', 'webm'];

const size = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n < 1e7 ? 2 : 1)} MB` : n >= 1000 ? `${(n / 1000).toFixed(n < 1e4 ? 1 : 0)} KB` : `${n} bytes`);
const element = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') => { const e = document.createElement(tag); e.textContent = text; if (className) e.className = className; return e; };
const list = (pairs: [string, unknown][]) => { const dl = element('dl'); for (const [k, v] of pairs) if (v !== undefined && v !== '') dl.append(element('dt', k), element('dd', String(v))); return dl; };
const save = (data: Blob, name: string) => { const a = element('a'); a.href = URL.createObjectURL(data); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60_000); };

async function add(files: Iterable<File>, via: string) {
  const before = rows.length;
  for (const file of files) {
    const facts = await inspectFile(file), li = element('li'), t = facts.tracks;
    li.append(element('h2', file.name), list([
      ['Size', `${size(facts.size)} (${facts.size.toLocaleString('en')} bytes)`], ['Type', facts.codec ? `${facts.kind.toUpperCase()}: ${facts.codec}` : facts.kind === 'unknown' ? 'Not recognised' : facts.kind.toUpperCase()],
      ['Browser says', facts.claimed || 'nothing'], ['Dimensions', facts.width && `${facts.width} x ${facts.height}`], ['Length', facts.duration && `${facts.duration.toFixed(2)} s`], ['Frames', facts.frames],
      ['HDR', facts.kind === 'pdf' || facts.kind === 'gif' ? undefined : facts.hdr ?? 'No'], ['Location inside', facts.location === undefined ? undefined : facts.location ? 'Yes' : 'No'], ['Camera', facts.camera], ['Taken', facts.date],
      ['Tracks', t?.map((x) => [x.kind, x.codec, x.language, x.bits && x.bits > 8 && `${x.bits}-bit`, x.rotation && `turned ${x.rotation} degrees`].filter(Boolean).join(' ')).join('; ')],
      ['Compression', supported.includes(facts.kind) ? undefined : 'Not supported yet'], ['Notes', facts.notes.join('; ')], ['Problem', facts.error],
    ]));
    rows.push({ file, via, facts, li, outcomes: [] }); $('files').append(li);
  }
  $('controls').hidden = rows.length === 0; showKnobs(rows.map((r) => r.facts.kind));
  const n = rows.length - before; if (n && !running) $('status').textContent = `${n} ${n === 1 ? 'file' : 'files'} added`;
}

function options(kind: Kind): Options {
  const mode = (document.querySelector('input[name=mode]:checked') as HTMLInputElement).value as Mode;
  if (mode === 'custom') { const group = groupOf(kind); return { mode, knobs: group ? readKnobs(group) : {} }; }
  return mode === 'limit' ? { mode, limitBytes: Math.round(Number($<HTMLInputElement>('limit').value) * Number($<HTMLSelectElement>('unit').value)) } : { mode };
}

function show(o: Outcome): HTMLElement {
  const box = element('div', '', 'outcome'), r = o.result;
  if (!r) { box.append(element('strong', 'Did not finish', 'warn'), list([['Reason', o.failed], ['Time', `${(o.ms / 1000).toFixed(1)} s`]])); return box; }
  const after = r.output?.size ?? o.size, d = r.detail as { reducedFrom?: string; fewerFrames?: string; encoder?: string; structure?: string[]; leftOut?: string[] };
  const badge = r.badge + (d.reducedFrom && r.badge === 'High quality' ? ` at ${r.width} x ${r.height}` : '') + (d.fewerFrames && r.badge === 'High quality' ? ', with fewer frames' : '');
  box.append(element('strong', badge, r.badge === 'Original kept' || r.badge === 'Visible quality loss' ? 'warn' : ''), list([
    ['Size', r.output ? `${size(o.size)} to ${size(after)}, ${Math.round(100 - (100 * after) / o.size)}% smaller` : size(o.size)], ['Reason', r.reason],
    ['Score', r.score !== undefined ? `${r.score.toFixed(1)}${r.p10 !== undefined ? ` average, ${r.p10.toFixed(1)} for the weakest tenth` : ' on the weakest checked area'}` : undefined],
    ['No change alone', r.exactSize && size(r.exactSize)], ['Reduced from', d.reducedFrom], ['Frames', d.fewerFrames], ['Settings', tellKnobs(o.options)], ['Not carried over', r.output && [...(d.leftOut ?? []), ...(r.p10 !== undefined ? d.structure ?? [] : [])].join('; ')], ['Encoder', d.encoder], ['Time', `${(o.ms / 1000).toFixed(1)} s`], ['Memory', size(o.memory)],
  ]));
  return box;
}

/** Saved results carry no file names, because a name can say a lot about a person. */
const label = (r: Row) => `File ${rows.indexOf(r) + 1} (${r.facts.kind})`;
const record = () => rows.map((r) => ({ via: r.via, ...r.facts, name: label(r), outcomes: r.outcomes.map((o) => ({ ...o, name: undefined, result: o.result && { ...o.result, output: o.result.output?.size } })) }));
/** Results outlive a reload, and so does the name of the file being worked on, because a phone may close a page that uses too much memory. */
const KEY = 'phase-1-results';
let earlier: { files: object[]; during?: string }[] = [];
try { const s = JSON.parse(localStorage.getItem(KEY) ?? '[]'); if (Array.isArray(s)) earlier = s; } catch { /* unreadable: start afresh */ }
const keep = (during?: string) => { try { localStorage.setItem(KEY, JSON.stringify([...earlier, { files: record(), during }])); } catch { /* full or not allowed: the results are still on the page */ } };
const showEarlier = () => {
  const n = earlier.reduce((k, e) => k + e.files.length, 0), lost = earlier.flatMap((e) => e.during ?? []); $('earlier').hidden = !n;
  $('earlier').textContent = `Results of ${n} earlier ${n === 1 ? 'file' : 'files'} are kept and will be saved too.${lost.length ? ` The page closed while working on ${lost.join(', ')}.` : ''}`;
  if (n) $('controls').hidden = false;
};
showEarlier();

const pick = (mode: Mode) => { (document.querySelector(`input[value=${mode}]`) as HTMLInputElement).checked = true; }, wanted = () => pick('limit');
$('knobs').addEventListener('input', () => pick('custom'));
for (const id of ['limit', 'unit']) for (const e of ['input', 'change', 'click']) $(id).addEventListener(e, wanted);

$('run').onclick = async () => {
  if (running) return; const o = options('unknown');
  if (o.mode === 'limit' && !(o.limitBytes! > 0)) { $('status').textContent = 'Type a size limit above zero'; $('limit').focus(); return; }
  if (!rows.length) { $('status').textContent = 'Pick some files first'; return; }
  const chosen = rows.map((r) => options(r.facts.kind));
  running = new AbortController(); const { signal } = running; let failed = 0;
  $<HTMLButtonElement>('run').disabled = $<HTMLButtonElement>('clear').disabled = true; $('stop').hidden = false; $('stop').focus();
  let wake: WakeLockSentinel | undefined; try { wake = await navigator.wakeLock?.request('screen'); } catch { /* not available */ }
  for (const [i, row] of rows.entries()) {
    if (signal.aborted) break;
    const status = (t: string) => { $('status').textContent = `File ${i + 1} of ${rows.length}: ${t}`; };
    status('Starting'); keep(label(row));
    // Settings as they were when the button was pressed, so changing one midway does not split the batch.
    const outcome = await runJob(row.file, chosen[i] ?? options(row.facts.kind), status, undefined, signal);
    if (outcome.failed && !outcome.stopped) failed++;
    row.outcomes.push(outcome); row.li.append(show(outcome)); keep();
    $('outputs').hidden = !rows.some((r) => r.outcomes.some((x) => x.result?.output));
  }
  $('status').textContent = signal.aborted ? 'Stopped' : failed ? `Finished. ${failed} of ${rows.length} did not work, see below` : 'Finished';
  running = undefined; void wake?.release();
  $<HTMLButtonElement>('run').disabled = $<HTMLButtonElement>('clear').disabled = false; $('run').focus(); $('stop').hidden = true;
};
$('stop').onclick = () => running?.abort();
$('clear').onclick = () => {
  rows.length = 0; earlier = []; try { localStorage.removeItem(KEY); } catch { /* nothing was kept */ }
  $('files').replaceChildren(); showKnobs([]); showEarlier(); $('controls').hidden = $('outputs').hidden = true; $('status').textContent = 'Cleared'; $('media').focus();
};
for (const id of ['media', 'any']) $<HTMLInputElement>(id).onchange = async (e) => { const t = e.target as HTMLInputElement; await add(t.files ?? [], id === 'media' ? 'photos or videos picker' : 'files picker'); t.value = ''; };

const device = async () => {
  const video: string[] = [];
  if ('VideoEncoder' in self) for (const [name, codec] of [['H.264', 'avc1.640028'], ['HEVC', 'hvc1.1.6.L123.B0'], ['HEVC 10-bit', 'hvc1.2.4.L123.B0'], ['VP9', 'vp09.00.40.08'], ['AV1', 'av01.0.08M.08']]) {
    for (const hardwareAcceleration of ['prefer-hardware', 'prefer-software'] as const) {
      const r = await VideoEncoder.isConfigSupported({ codec, width: 1920, height: 1080, bitrate: 8e6, framerate: 30, hardwareAcceleration }).catch(() => undefined);
      if (r?.supported) video.push(`${name} (${hardwareAcceleration.slice(7)})`);
    }
  }
  return { browser: navigator.userAgent, screen: `${screen.width} x ${screen.height} at ${devicePixelRatio}`, cores: navigator.hardwareConcurrency, memoryGB: (navigator as { deviceMemory?: number }).deviceMemory, videoEncoders: video };
};
$('export').onclick = async () => {
  const data = { page: 'phase 1', saved: new Date().toISOString(), device: await device(), files: record(), earlier };
  save(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }), 'compress-zone-results.json');
};
$('outputs').onclick = async () => {
  const out: Record<string, Uint8Array> = {};
  for (const [i, r] of rows.entries()) for (const [k, o] of r.outcomes.entries()) if (o.result?.output) out[`${i + 1}-${k + 1}-${o.options.mode === 'limit' ? `limit-${o.options.limitBytes! / 1000}KB` : o.options.mode === 'custom' ? 'my-settings' : o.options.mode}-${r.file.name}`] = new Uint8Array(await o.result.output.arrayBuffer());
  zip(out, { level: 0 }, (e, z) => { if (e) $('status').textContent = 'Could not save the files'; else save(new Blob([z as Uint8Array<ArrayBuffer>]), 'compress-zone-files.zip'); });
};
$('stress').onclick = async () => {
  const b = $<HTMLButtonElement>('stress'); b.disabled = true; $('status').textContent = 'Making test files';
  try { const m = await import('./stress.ts'); await add(await m.makeStressFiles(), 'made on this device'); $('status').textContent = 'Test files added'; }
  catch (e) { $('status').textContent = `Could not make the test files. Check your connection and reload the page (${(e as Error).message})`; }
  b.disabled = false;
};
void device().then((d) => $('device').append(...list([['Browser', d.browser], ['Screen', d.screen], ['Processor cores', d.cores], ['Memory', d.memoryGB && `${d.memoryGB} GB or more`], ['Video encoders', d.videoEncoders.join(', ') || 'None']]).children));

/** Used by scripts/measure.ts, which drives this same page. */
(self as unknown as { testpage: object }).testpage = { runJob, inspect: inspectFile, startWorker };
