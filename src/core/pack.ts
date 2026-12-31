import { Unzip, UnzipInflate, UnzipPassThrough, Zip, ZipDeflate } from 'fflate';
import { same } from './bytes.ts';
const STEP = 4e6;

/** Puts one file in a ZIP, packed, for types that have no engine. Reads a little at a time, then unpacks the ZIP again and compares it with the file. */
export async function packFile(file: Blob, name: string, modified: number): Promise<Blob> {
  const parts: BlobPart[] = []; let failed: Error | null = null;
  const zip = new Zip((e, data) => { failed ??= e; if (data) parts.push(new Uint8Array(data)); }), entry = new ZipDeflate(name.replace(/[\\/]/g, '-'), { level: 6 });
  entry.mtime = new Date(Math.min(Math.max(modified, Date.UTC(1981, 0)), Date.UTC(2098, 0))); zip.add(entry);
  for (let at = 0; at < file.size; at += STEP) entry.push(new Uint8Array(await file.slice(at, at + STEP).arrayBuffer()), at + STEP >= file.size);
  zip.end(); if (failed) throw failed;
  const out = new Blob(parts, { type: 'application/zip' });
  if (!(await holds(out, file))) throw new Error('The ZIP did not match the file');
  return out;
}
async function holds(zip: Blob, file: Blob): Promise<boolean> {
  let got: Uint8Array[] = [], at = 0, ended = false, failed: Error | null = null, entries = 0;
  const z = new Unzip((f) => { entries++; f.ondata = (e, data, final) => { failed ??= e; if (data?.length) got.push(data); ended ||= final; }; f.start(); }); z.register(UnzipInflate); z.register(UnzipPassThrough);
  for (let from = 0; from < zip.size; from += STEP) {
    z.push(new Uint8Array(await zip.slice(from, from + STEP).arrayBuffer()), from + STEP >= zip.size); if (failed) return false;
    for (const g of got) { if (!same(g, new Uint8Array(await file.slice(at, at + g.length).arrayBuffer()))) return false; at += g.length; } got = [];
  }
  return ended && entries === 1 && at === file.size;
}
