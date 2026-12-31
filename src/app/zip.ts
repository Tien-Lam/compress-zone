import { Zip, ZipPassThrough } from 'fflate';
import { distinct } from './plan.ts';
const STEP = 8e6;
/** Puts files in a ZIP one at a time. They are small already, so they are stored as they are. */
export async function zipFiles(files: File[]): Promise<Blob> {
  if (files.reduce((n, f) => n + f.size + 1000, 0) > 4e9) throw new Error('Too much for one ZIP');
  const names = distinct(files.map((f) => f.name.replace(/[\\/]/g, '-'))); let out = new Blob([], { type: 'application/zip' }), parts: BlobPart[] = [], piece: { data: Uint8Array<ArrayBuffer>; from: Blob } | undefined, failed: Error | null = null;
  const z = new Zip((e, data) => { failed ??= e; if (data) parts.push(data === piece?.data ? piece.from : (data as Uint8Array<ArrayBuffer>)); });
  for (const [i, f] of files.entries()) {
    const entry = new ZipPassThrough(names[i]); entry.mtime = new Date(Math.min(Math.max(f.lastModified, Date.UTC(1981, 0)), Date.UTC(2098, 0))); z.add(entry);
    // Read a little at a time to add it up. The ZIP then refers to the file itself, so a large video is never held in memory.
    for (let at = 0; at === 0 || at < f.size; at += STEP) { const from = f.slice(at, at + STEP), data = new Uint8Array(await from.arrayBuffer()); piece = { data, from }; entry.push(data, at + STEP >= f.size); }
    piece = undefined;
    out = new Blob([out, ...parts], { type: out.type }); parts = [];
  }
  z.end(); if (failed) throw failed; return new Blob([out, ...parts], { type: out.type });
}
