/** Which frames to keep for at most `fps` frames a second: the first one in each slot of time. */
export function thin<T extends { t: number }>(frames: T[], fps = Infinity): T[] {
  if (!Number.isFinite(fps) || frames.length < 2 || (frames.length - 1) / (frames.at(-1)!.t - frames[0].t) <= fps * 1.05) return frames;
  let last = -1; return frames.filter((f) => { const slot = Math.floor((f.t - frames[0].t) * fps + 0.01); if (slot <= last) return false; last = slot; return true; });
}
