/** Packs raw picture rows the way PNG does: each row as its difference from a neighbour, whichever leaves the smallest numbers. */
export function filterRows(d: Uint8Array, stride: number, rows: number, bpp: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array((stride + 1) * rows), tries = [0, 1, 2, 3, 4].map(() => new Uint8Array(stride));
  for (let y = 0; y < rows; y++) {
    const at = y * stride, up = at - stride; let best = 0, least = Infinity;
    for (let f = 0; f < 5; f++) {
      const t = tries[f]; let cost = 0;
      for (let x = 0; x < stride; x++) {
        const v = d[at + x], a = x >= bpp ? d[at + x - bpp] : 0, b = y ? d[up + x] : 0; let guess = 0;
        if (f === 1) guess = a; else if (f === 2) guess = b; else if (f === 3) guess = (a + b) >> 1;
        else if (f === 4) { const c = y && x >= bpp ? d[up + x - bpp] : 0, p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); guess = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
        const r = (v - guess) & 255; t[x] = r; cost += r < 128 ? r : 256 - r;
      }
      if (cost < least) { least = cost; best = f; }
    }
    out[y * (stride + 1)] = best; out.set(tries[best], y * (stride + 1) + 1);
  }
  return out;
}
