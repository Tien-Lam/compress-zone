import { named } from './asset.ts';
export type Mode = 'exact' | 'recommended' | 'limit' | 'custom';
/** What a person can set by hand, for the type of file at hand. Anything left out works as in Recommended mode. */
export interface Knobs {
  /** Lowest SSIMULACRA2 score to accept. For video this is the average; the weakest tenth may be a little lower. */
  quality?: number;
  /** Largest longer side in pixels, for pictures and GIFs. Nothing is ever enlarged. */
  longSide?: number;
  /** Largest shorter side in pixels, for video: 720 means 720p. */
  shortSide?: number;
  /** JPEG: how finely colour is stored compared with brightness. */
  colourDetail?: 'full' | 'half';
  /** JPEG: false leaves out previews, private camera data, the HDR layer and the motion clip. */
  extras?: boolean;
  /** PNG and GIF: exactly this many colours at most. */
  colours?: number;
  /** PNG and GIF: whether gradients are smoothed with fine dots. A PNG has them unless this is false, a GIF only when it is true. */
  dither?: boolean;
  /** GIF: keep one frame in this many. */
  everyNth?: number;
  /** PDF: photos above this many dots per inch are reduced to it. 0 never reduces. */
  dpi?: number;
  /** Video: most frames a second. */
  fps?: number;
  /** Video: false removes the sound. */
  sound?: boolean;
}
export type Badge = 'No change' | 'Looks the same' | 'High quality' | 'Visible quality loss' | 'Original kept';
export interface Options { mode: Mode; target?: number; limitBytes?: number; knobs?: Knobs; reducePdfImages?: boolean; progressive?: boolean; password?: string;
  /** Save a GIF as an MP4 video. */
  toVideo?: boolean;
  /** Take location, camera and other private data out of the file, whatever else happens to it. */
  removePrivate?: boolean;
  /** Tests only: writes PDF pictures wrongly on purpose, to prove that the damage check notices without help from the entry check. */
  fault?: 'colour setting' | 'inverted' | 'grey as colour' }
export interface Job { bytes: Uint8Array<ArrayBuffer>; file: File; options: Options; deadline: number; progress(text: string): void }
export interface Result {
  output?: Uint8Array<ArrayBuffer> | Blob;
  badge: Badge; reason?: string;
  /** Worst checked area for pictures; average for video. */
  score?: number; p10?: number;
  width?: number; height?: number;
  /** Set when a size limit could not be met. Any output is then the smallest acceptable one, over the limit. */
  missed?: boolean;
  /** The exact route's size, reported even when another route won. */
  exactSize?: number;
  /** Everything else worth measuring in phase 1. */
  detail: Record<string, unknown>;
}
export class Unsupported extends Error {}
/** The file opens only with a password, and none was given or it was wrong. */
export class PasswordNeeded extends Error { static [Symbol.hasInstance](e: unknown) { return named(e, 'PasswordNeeded'); } override name = 'PasswordNeeded'; }
