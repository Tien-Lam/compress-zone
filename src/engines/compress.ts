import { settings } from '../settings.ts';
import { loaded, NotLoaded } from './asset.ts';
import { same } from '../core/bytes.ts';
import { detect, type Kind } from '../core/inspect.ts';
import { removePrivate } from '../core/private.ts';
import { PasswordNeeded, type Job, type Options, type Result } from './types.ts';

export const MIME: Partial<Record<Kind, string>> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', pdf: 'application/pdf', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };
const engines: Partial<Record<Kind, () => Promise<(j: Job) => Promise<Result>>>> = {
  jpeg: async () => (await loaded(import('./jpeg.ts'))).compressJpeg,
  png: async () => (await loaded(import('./png.ts'))).compressPng,
  webp: async () => (await loaded(import('./webp.ts'))).compressWebp,
  gif: async () => (await loaded(import('./gif.ts'))).compressGif,
  pdf: async () => (await loaded(import('./pdf.ts'))).compressPdf,
  mp4: async () => (await loaded(import('./video.ts'))).compressVideo,
  mov: async () => (await loaded(import('./video.ts'))).compressVideo,
  webm: async () => (await loaded(import('./video.ts'))).compressVideo,
};
const sentence = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const sizeOf = (r: Result) => (r.output instanceof Blob ? r.output.size : r.output?.length);

/** Runs one file through the engine for its type, and holds the result to the rules that every type shares. */
export async function compressFile(file: File, options: Options, began: number, progress: (text: string) => void, limitMs?: number): Promise<Result & { output?: Blob }> {
  const kind = detect(new Uint8Array(await file.slice(0, 1024).arrayBuffer())), media = kind === 'mp4' || kind === 'mov' || kind === 'webm'; let load = engines[kind];
  if (!file.size) throw new Error('This file is empty');
  if (options.toVideo && kind === 'gif') load = async () => (await loaded(import('./video.ts'))).gifToVideo;
  if (!load) throw new Error(kind === 'unknown' ? 'This is not a kind of file this page knows' : 'Not supported yet');
  if (options.mode === 'limit' && !(options.limitBytes! > 0)) throw new Error('The size limit is missing');
  const limit = options.mode === 'limit' ? options.limitBytes! : Infinity;
  const ms = limitMs ?? (kind === 'pdf' ? settings.pdf.limitMs : options.mode === 'limit' ? settings.sizeLimit.limitMs : kind === 'gif' ? settings.gif.limitMs : options.mode === 'custom' ? settings.custom.limitMs : settings.image.hardLimitMs);
  let bytes = new Uint8Array(media ? new ArrayBuffer(0) : await file.arrayBuffer()), cleaned: { bytes: Uint8Array<ArrayBuffer>; leftOut: string[]; attachments?: boolean } | undefined;
  // A video is far too large to hold, so its engine leaves the data out while it writes, and a copy without it is made only when the engine gives nothing back.
  if (options.removePrivate && !media) {
    progress('Taking out location and camera data');
    try { cleaned = kind === 'pdf' ? await (await loaded(import('./pdf-private.ts'))).cleanPdf(bytes, options.password) : removePrivate(kind, bytes); } catch (e) { if (e instanceof NotLoaded || e instanceof PasswordNeeded) throw e; throw new Error(`Location and camera data could not be removed. ${sentence((e as Error).message)}`); }
    // Every engine, and every way back when one fails, works from the cleaned file. The picked one is not used again.
    bytes = cleaned.bytes;
  }
  let result: Result;
  try { result = await (await load())({ file, bytes, options, deadline: began + ms, progress }); }
  catch (e) { if (!(cleaned || (media && options.removePrivate)) || e instanceof NotLoaded || e instanceof PasswordNeeded) throw e; result = { badge: 'Original kept', reason: (e as Error).message || String(e), detail: {} }; }
  if (media && options.removePrivate && !result.output) {
    progress('Taking out location and camera data'); const { cleanCopy } = await loaded(import('./clips.ts')), copy = await cleanCopy(file, progress).catch((e) => { throw new Error(`Location and camera data could not be removed. ${sentence((e as Error).message)}`); });
    result = { ...result, output: copy.file, badge: 'No change', detail: { ...result.detail, leftOut: copy.leftOut } };
  }
  // Types that cannot be made any smaller than "No change" can still end up over the limit. The result says so.
  if ((sizeOf(result) ?? bytes.length) > limit && !result.missed) result = { ...result, reason: `Could not get under your limit${result.reason ? `. ${result.reason}` : ''}`, missed: true };
  if (cleaned) {
    const nothing = !result.output && bytes.length === file.size && same(bytes, new Uint8Array(await file.arrayBuffer()));
    if (!nothing) result = { ...result, ...(result.output ? {} : { output: bytes, badge: 'No change' as const, missed: bytes.length > limit || undefined }), detail: { ...result.detail, attachmentsKept: cleaned.attachments || undefined, leftOut: [...((result.detail.leftOut as string[] | undefined) ?? []), ...cleaned.leftOut] } };
  }
  return { ...result, output: result.output && new Blob([result.output], { type: result.detail.converted ? 'video/mp4' : MIME[kind] }) };
}
