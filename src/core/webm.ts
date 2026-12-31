import { type Source } from './bytes.ts';
import type { Track } from './isobmff.ts';

const KINDS: Record<number, string> = { 1: 'video', 2: 'audio', 17: 'subtitle' };

/** Reads the track list and length from the start of a WebM or Matroska file. */
export async function readWebm(src: Source): Promise<{ doc: string; duration: number; tracks: Track[]; title?: string; /** Other parts the file says it holds. */ extras: string[] }> {
  const b = await src.read(0, Math.min(src.size, 1 << 20)), out = { doc: '', duration: 0, tracks: [] as Track[], extras: [] as string[], title: undefined as string | undefined };
  const vint = (at: number, keep: boolean): [number, number] => {
    let n = 1; while (n <= 8 && !(b[at] & (0x80 >> (n - 1)))) n++;
    let v = keep ? b[at] : b[at] & (0xff >> n), ones = v === (0xff >> n);
    for (let i = 1; i < n; i++) { v = v * 256 + b[at + i]; ones &&= b[at + i] === 255; }
    return [!keep && ones ? Infinity : v, n];
  };
  const uint = (at: number, end: number) => { let v = 0; while (at < end) v = v * 256 + b[at++]; return v; };
  const float = (at: number, end: number) => { const d = new DataView(b.buffer, b.byteOffset + at, end - at); return end - at === 4 ? d.getFloat32(0) : d.getFloat64(0); };
  const text = (at: number, end: number) => new TextDecoder().decode(b.subarray(at, end)).replace(/\0+$/, '');
  const add = (what: string) => { if (!out.extras.includes(what)) out.extras.push(what); };
  let scale = 1e6, ticks = 0;
  const walk = (at: number, stop: number, t?: Track) => {
    while (at < stop && at < b.length - 2) {
      const [id, a] = vint(at, true), [size, c] = vint(at + a, false), from = at + a + c, end = Math.min(from + size, stop);
      if (id === 0x1f43b675) return; // first cluster: headers are over
      if (id === 0x4282) out.doc = text(from, end);
      // The list of contents names parts that come after the pictures.
      if (id === 0x1043a770 || (id === 0x53ab && uint(from, end) === 0x1043a770)) add('chapters');
      if (id === 0x1941a469 || (id === 0x53ab && uint(from, end) === 0x1941a469)) add('attached files');
      if (id === 0x7ba9) out.title = text(from, end);
      if (id === 0x2ad7b1) scale = uint(from, end);
      if (id === 0x4489) ticks = float(from, end);
      if (id === 0xae) { const n: Track = { id: 0, kind: '?', codec: '?', language: '', duration: 0, samples: 0 }; out.tracks.push(n); walk(from, end, n); }
      if (t) {
        if (id === 0xd7) t.id = uint(from, end);
        if (id === 0x83) t.kind = KINDS[uint(from, end)] ?? '?';
        if (id === 0x86) t.codec = text(from, end);
        if (id === 0x22b59c) t.language = text(from, end);
        if (id === 0xb0) t.width = uint(from, end);
        if (id === 0xba) t.height = uint(from, end);
        if (id === 0x55ba) { const v = uint(from, end); if (v === 16) t.hdr = 'HDR10 (PQ)'; if (v === 18) t.hdr = 'HLG'; }
      }
      if ([0x1a45dfa3, 0x18538067, 0x1549a966, 0x1654ae6b, 0x114d9b74, 0x4dbb, 0xe0, 0x55b0].includes(id)) walk(from, end, t);
      at = end;
    }
  };
  walk(0, b.length);
  out.duration = (ticks * scale) / 1e9;
  return out;
}
