export type Mode = 'exact' | 'recommended' | 'limit';
export type Badge = 'No change' | 'Looks the same' | 'High quality' | 'Visible quality loss' | 'Original kept';
export interface Options { mode: Mode; target?: number; limitBytes?: number; reducePdfImages?: boolean; progressive?: boolean; password?: string;
  /** Tests only: writes PDF pictures wrongly on purpose, to prove that the damage check notices without help from the entry check. */
  fault?: 'colour setting' | 'inverted' | 'grey as colour' }
export interface Job { bytes: Uint8Array<ArrayBuffer>; file: File; options: Options; deadline: number; progress(text: string): void }
export interface Result {
  output?: Uint8Array<ArrayBuffer> | Blob;
  badge: Badge; reason?: string;
  /** Worst checked area for pictures; average for video. */
  score?: number; p10?: number;
  width?: number; height?: number;
  /** The exact route's size, reported even when another route won. */
  exactSize?: number;
  /** Everything else worth measuring in phase 1. */
  detail: Record<string, unknown>;
}
export class Unsupported extends Error {}
