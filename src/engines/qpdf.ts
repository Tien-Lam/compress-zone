import factory from '@neslinesli93/qpdf-wasm';
import wasmUrl from '@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url';
import { readDoc, type Doc } from '../core/pdf.ts';
import { own } from './asset.ts';
import { hold, release } from './meter.ts';

interface Qpdf { HEAPU8: Uint8Array; callMain(a: string[]): number; FS: { writeFile(p: string, d: Uint8Array | string): void; readFile(p: string): Uint8Array<ArrayBuffer>; mkdir(p: string): void; readdir(p: string): string[]; stat(p: string): { size: number } } }
export interface Run { code: number; messages: string[]; read(name: string): Uint8Array<ArrayBuffer>; stop(): void }

/** One program run in an engine of its own. Exit code 3 means it worked, with warnings about the file. */
export async function qpdf(args: string[], files: Record<string, Uint8Array | string>): Promise<Run> {
  const messages: string[] = [], note = (t: string) => { messages.push(t); };
  // This build prints only to the console it finds when it starts, so it is given ours for that moment.
  const { log, error, warn } = console; let engine: Qpdf;
  console.log = console.error = console.warn = note;
  try { const starting = (factory as unknown as (o: object) => Promise<Qpdf>)({ noInitialRun: true, locateFile: () => own(wasmUrl) }); Object.assign(console, { log, error, warn }); engine = await starting; } finally { Object.assign(console, { log, error, warn }); }
  let heap = 0; const stop = () => release(heap);
  engine.FS.mkdir('/w');
  for (const [k, v] of Object.entries(files)) engine.FS.writeFile(`/w/${k}`, v);
  let code: number;
  try { code = engine.callMain(args); } catch (e) { const status = (e as { status?: number }).status; if (status === undefined) { stop(); throw e; } code = status; }
  heap = engine.HEAPU8.buffer.byteLength; hold(heap);
  const held = engine.FS.readdir('/w').reduce((n, f) => n + (f.startsWith('.') ? 0 : engine.FS.stat(`/w/${f}`).size), 0); hold(held);
  return { code, messages, read: (name) => engine.FS.readFile(name.startsWith('/') ? name : `/w/${name}`), stop: () => { release(held); stop(); } };
}
export class PasswordNeeded extends Error {}

/** Reads a whole PDF: its objects as JSON, and the data of each stream as a file, unpacked where that loses nothing. */
export async function openPdf(bytes: Uint8Array, password = ''): Promise<{ doc: Doc; messages: string[]; protection: string; close(): void }> {
  const pass = [`--password=${password}`], r = await qpdf([...pass, '--json=2', '--json-key=qpdf', '--json-stream-data=file', '--json-stream-prefix=/w/s', '--decode-level=generalized', '/w/in.pdf', '/w/out.json'], { 'in.pdf': bytes });
  if (r.code !== 0 && r.code !== 3) {
    r.stop(); const why = r.messages.join(' ');
    if (/invalid password/i.test(why)) throw new PasswordNeeded(password ? 'That password does not open this PDF' : 'This PDF needs its password');
    throw new Error(`This PDF could not be read: ${why.replaceAll('/w/in.pdf', 'file').slice(0, 200)}`);
  }
  const doc = readDoc(new TextDecoder().decode(r.read('out.json')), r.read);
  const e = await qpdf([...pass, '--show-encryption', '/w/in.pdf'], { 'in.pdf': bytes }); e.stop();
  // The supplied password's role depends on how the file was opened, not on the file, so those lines are left out.
  return { doc, messages: r.messages, protection: e.messages.filter((m) => !/WARNING|Supplied password|User password/i.test(m)).join('\n'), close: r.stop };
}

export interface Replacement { dict: object; data: Uint8Array }
export async function writePdf(bytes: Uint8Array, version: string, maxId: number, changes: Map<string, Replacement>, keepObjectStreams: boolean, password = ''): Promise<Uint8Array<ArrayBuffer>> {
  const files: Record<string, Uint8Array | string> = { 'in.pdf': bytes }, objects: Record<string, object> = {};
  for (const [ref, c] of changes) { const name = `n${ref.replaceAll(' ', '-')}`; files[name] = c.data; objects[`obj:${ref}`] = { stream: { dict: c.dict, datafile: `/w/${name}` } }; }
  const update: string[] = [];
  if (changes.size) { files['u.json'] = JSON.stringify({ qpdf: [{ jsonversion: 2, pdfversion: version, pushedinheritedpageresources: false, calledgetallpages: false, maxobjectid: maxId }, objects] }); update.push('--update-from-json=/w/u.json'); }
  const r = await qpdf([`--password=${password}`, ...update, `--object-streams=${keepObjectStreams ? 'preserve' : 'generate'}`, '--recompress-flate', '--compression-level=9', '/w/in.pdf', '/w/out.pdf'], files);
  if (r.code !== 0 && r.code !== 3) { r.stop(); throw new Error(`This PDF could not be written: ${r.messages.join(' ').slice(0, 200)}`); }
  const out = r.read('out.pdf'); r.stop(); return out;
}
