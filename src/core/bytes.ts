export const ascii = (b: Uint8Array, at: number, n: number) => {
  let s = '';
  for (let i = at; i < at + n && i < b.length; i++) s += String.fromCharCode(b[i]);
  return s;
};
export const u16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
export const u32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
export const u64 = (b: Uint8Array, at: number) => u32(b, at) * 2 ** 32 + u32(b, at + 4);
export const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
export function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
export function indexOf(b: Uint8Array, text: string, from = 0, to = b.length): number {
  const c = text.charCodeAt(0);
  for (let i = b.indexOf(c, from); i >= 0 && i <= to - text.length; i = b.indexOf(c, i + 1)) if (ascii(b, i, text.length) === text) return i;
  return -1;
}
export const same = (a: Uint8Array, b: Uint8Array) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};
/** Reads part of a file. Lets the same readers work on a File in the browser and on bytes in tests. */
export interface Source { size: number; read(at: number, length: number): Promise<Uint8Array> }
export const fromBytes = (b: Uint8Array): Source => ({ size: b.length, read: async (at, n) => b.subarray(at, at + n) });
export const fromBlob = (f: Blob): Source => ({ size: f.size, read: async (at, n) => new Uint8Array(await f.slice(at, at + n).arrayBuffer()) });
