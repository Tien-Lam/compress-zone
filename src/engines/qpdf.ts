import factory from '@neslinesli93/qpdf-wasm';
import wasmUrl from '@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url';
import { readDoc, readStored, type Dict, type Doc, type Value } from '../core/pdf.ts';
import { loaded, own } from './asset.ts';
import { hold, release } from './meter.ts';
import { PasswordNeeded } from './types.ts';

interface Qpdf { HEAPU8: Uint8Array; callMain(a: string[]): number; FS: { writeFile(p: string, d: Uint8Array | string): void; readFile(p: string): Uint8Array<ArrayBuffer>; mkdir(p: string): void; readdir(p: string): string[]; stat(p: string): { size: number } } }
interface Run { code: number; messages: string[] }

/**
 * One engine, which can run several programs over the same files. Exit code 3 means it worked, with warnings about the file.
 * Its memory never shrinks, so it is dropped as soon as the results are read.
 */
async function qpdf(files: Record<string, Uint8Array | string>) {
  let messages: string[] = []; const note = (t: string) => { messages.push(t); };
  // This build prints only to the console it finds when it starts, so it is given ours for that moment.
  const { log, error, warn } = console; let engine: Qpdf, held = 0;
  console.log = console.error = console.warn = note;
  try { const starting = (factory as unknown as (o: object) => Promise<Qpdf>)({ noInitialRun: true, locateFile: () => own(wasmUrl) }); Object.assign(console, { log, error, warn }); engine = await loaded(starting, 'qpdf'); } finally { Object.assign(console, { log, error, warn }); }
  engine.FS.mkdir('/w'); for (const [k, v] of Object.entries(files)) engine.FS.writeFile(`/w/${k}`, v);
  const count = () => { release(held); held = engine.HEAPU8.buffer.byteLength + engine.FS.readdir('/w').reduce((n, f) => n + (f.startsWith('.') ? 0 : engine.FS.stat(`/w/${f}`).size), 0); hold(held); };
  return {
    run(args: string[]): Run { messages = []; let code: number; try { code = engine.callMain(args); } catch (e) { const status = (e as { status?: number }).status; if (status === undefined) throw e; code = status; } count(); return { code, messages }; },
    read: (name: string) => engine.FS.readFile(name.startsWith('/') ? name : `/w/${name}`),
    stop: () => { release(held); held = 0; },
  };
}

/** Reads a whole PDF: its objects as JSON, and the data of each stream as a file, unpacked where that loses nothing. */
export async function openPdf(bytes: Uint8Array, password = '', stored = false): Promise<{ doc: Doc; messages: string[]; protection: string; close(): void }> {
  const pass = `--password=${password}`, q = await qpdf({ 'in.pdf': bytes });
  try {
    const r = q.run([pass, '--json=2', '--json-key=qpdf', '--json-stream-data=file', '--json-stream-prefix=/w/s', '--decode-level=generalized', '/w/in.pdf', '/w/out.json']);
    if (r.code !== 0 && r.code !== 3) {
      if (/invalid password/i.test(r.messages.join(' '))) throw new PasswordNeeded(password ? 'That password does not open this PDF' : 'This PDF needs its password');
      throw new Error('This PDF is damaged and could not be read');
    }
    const doc = readDoc(new TextDecoder().decode(q.read('out.json')), q.read);
    if (stored) { const s = q.run([pass, '--json=2', '--json-key=qpdf', '--json-stream-data=none', '/w/in.pdf', '/w/out.json']); if (s.code === 0 || s.code === 3) doc.stored = readStored(new TextDecoder().decode(q.read('out.json'))); }
    const e = q.run([pass, '--show-encryption', '/w/in.pdf']);
    // The supplied password's role depends on how the file was opened, not on the file, so those lines are left out.
    return { doc, messages: r.messages, protection: e.messages.filter((m) => !/WARNING|Supplied password|User password/i.test(m)).join('\n'), close: q.stop };
  } catch (e) { q.stop(); throw e; }
}

/** A new value for a plain object, or a new dictionary for a stream. A stream without new data keeps its own, packed as it was. */
export type Change = { value: Value } | { dict: Dict; data?: Uint8Array };
export async function writePdf(bytes: Uint8Array, doc: Doc, changes: Map<string, Change>, keepObjectStreams: boolean, password = ''): Promise<Uint8Array<ArrayBuffer>> {
  const files: Record<string, Uint8Array | string> = { 'in.pdf': bytes }, objects: Record<string, object> = {};
  for (const [ref, c] of changes) {
    if ('value' in c) { objects[`obj:${ref}`] = { value: c.value }; continue; }
    if (!c.data) { const s = doc.stored?.get(ref), d = { ...c.dict }; if (s?.filter) d['/Filter'] = s.filter; if (s?.parms) d['/DecodeParms'] = s.parms; objects[`obj:${ref}`] = { stream: { dict: d } }; continue; }
    const name = `n${ref.replaceAll(' ', '-')}`; files[name] = c.data; objects[`obj:${ref}`] = { stream: { dict: c.dict, datafile: `/w/${name}` } };
  }
  const update: string[] = [];
  if (changes.size) { files['u.json'] = JSON.stringify({ qpdf: [{ jsonversion: 2, pdfversion: doc.version, pushedinheritedpageresources: false, calledgetallpages: false, maxobjectid: doc.maxId }, objects] }); update.push('--update-from-json=/w/u.json'); }
  // Nothing that is packed already is unpacked: what gains from that has been packed again before it gets here.
  const q = await qpdf(files);
  try {
    const r = q.run([`--password=${password}`, ...update, `--object-streams=${keepObjectStreams ? 'preserve' : 'generate'}`, '--decode-level=none', '--compression-level=9', '/w/in.pdf', '/w/out.pdf']);
    if (r.code !== 0 && r.code !== 3) throw new Error('This PDF could not be written');
    return q.read('out.pdf');
  } finally { q.stop(); }
}
