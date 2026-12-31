import { deflateSync, Unzip, UnzipInflate, UnzipPassThrough, Zip, ZipDeflate } from 'fflate';
import { same } from './bytes.ts';
const STEP = 4e6, BITE = 64e3, SAMPLES = 8;

/** Puts one file in a ZIP, packed, for types that have no engine. Reads a little at a time, then unpacks the ZIP again and compares it with the file. Gives nothing back when samples of a large file say that it is no use. */
export async function packFile(file: Blob, name: string, modified: number): Promise<Blob | undefined> {
  if (file.size > SAMPLES * STEP && !(await promising(file))) return;
  let parts: BlobPart[] = [], out = new Blob([], { type: 'application/zip' }); let failed: Error | null = null;
  const zip = new Zip((e, data) => { failed ??= e; if (data) parts.push(new Uint8Array(data)); }), entry = new ZipDeflate(name.replace(/[\\/]/g, '-'), { level: 6 });
  entry.mtime = new Date(Math.min(Math.max(modified, Date.UTC(1981, 0)), Date.UTC(2098, 0))); zip.add(entry);
  for (let at = 0; at < file.size; at += STEP) entry.push(new Uint8Array(await file.slice(at, at + STEP).arrayBuffer()), at + STEP >= file.size), out = new Blob([out, ...parts], { type: out.type }), parts = [];
  zip.end(); if (failed) throw failed; out = new Blob([out, ...parts], { type: out.type });
  if (!(await holds(out, file))) throw new Error('The ZIP did not match the file');
  return out;
}
/** Parts from all over the file, packed by themselves. */
async function promising(file: Blob): Promise<boolean> {
  let before = 0, after = 0; for (let i = 0; i < SAMPLES; i++) { const at = Math.floor((file.size - 1e6) * (i / (SAMPLES - 1))), d = new Uint8Array(await file.slice(at, at + 1e6).arrayBuffer()); before += d.length; after += deflateSync(d, { level: 6 }).length; }
  return after < before * 0.98;
}
async function holds(zip: Blob, file: Blob): Promise<boolean> {
  let got: Uint8Array[] = [], at = 0, ended = false, failed: Error | null = null, entries = 0;
  const z = new Unzip((f) => { entries++; f.ondata = (e, data, final) => { failed ??= e; if (data?.length) got.push(data); ended ||= final; }; f.start(); }); z.register(UnzipInflate); z.register(UnzipPassThrough);
  for (let from = 0; from < zip.size; from += STEP) {
    const part = new Uint8Array(await zip.slice(from, from + STEP).arrayBuffer());
    // In small bites, because a few bytes can unpack to a thousand times as many.
    for (let b = 0; b < part.length; b += BITE) {
      z.push(part.subarray(b, b + BITE), from + b + BITE >= zip.size); if (failed) return false;
      for (const g of got) { if (!same(g, new Uint8Array(await file.slice(at, at + g.length).arrayBuffer()))) return false; at += g.length; } got = [];
    }
  }
  return ended && entries === 1 && at === file.size;
}
