import type { Facts } from '../core/inspect.ts';
/** A small copy of the picture for its row. Very large pictures go without, because opening them takes a lot of memory. */
export async function thumbnail(file: File, f: Facts, side: number): Promise<ImageBitmap | undefined> {
  if (f.error || !f.width || !f.height || f.width * f.height > 30e6 || !['jpeg', 'png', 'webp', 'gif', 'heic'].includes(f.kind)) return;
  try {
    const all = await createImageBitmap(file), k = Math.max(side / all.width, side / all.height), c = new OffscreenCanvas(side, side), x = c.getContext('2d')!;
    x.imageSmoothingQuality = 'high'; x.drawImage(all, (side - all.width * k) / 2, (side - all.height * k) / 2, all.width * k, all.height * k); all.close();
    return c.transferToImageBitmap();
  } catch { return; }
}
