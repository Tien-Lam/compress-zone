import { encodeGif, type Gif } from '../core/gif.ts';

/** One heavy file per picture type, made on the device so nothing large has to be downloaded. */
export async function makeStressFiles(): Promise<File[]> {
  const files: File[] = [];
  const photo = (w: number, h: number) => {
    const c = new OffscreenCanvas(w, h), x = c.getContext('2d')!, g = x.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#26547c'); g.addColorStop(0.5, '#ef9f5b'); g.addColorStop(1, '#2f6b3a'); x.fillStyle = g; x.fillRect(0, 0, w, h);
    let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 9000; i++) { x.fillStyle = `hsl(${r() * 360} ${30 + r() * 40}% ${20 + r() * 60}% / .35)`; x.beginPath(); x.ellipse(r() * w, r() * h, 4 + r() * w / 25, 4 + r() * h / 40, r() * 3, 0, 7); x.fill(); }
    const d = x.getImageData(0, 0, w, h); for (let i = 0; i < d.data.length; i += 4) { const n = (r() - 0.5) * 14; d.data[i] += n; d.data[i + 1] += n; d.data[i + 2] += n; }
    x.putImageData(d, 0, 0); return c;
  };
  files.push(new File([await photo(4000, 3000).convertToBlob({ type: 'image/jpeg', quality: 0.95 })], 'stress-12-megapixels.jpg', { type: 'image/jpeg' }));
  const s = new OffscreenCanvas(1440, 3200), x = s.getContext('2d')!; x.fillStyle = '#fff'; x.fillRect(0, 0, 1440, 3200); x.drawImage(photo(1440, 1000), 0, 300);
  x.fillStyle = '#222'; x.font = '42px sans-serif'; for (let y = 1400; y < 3150; y += 62) x.fillText('The quick brown fox jumps over the lazy dog, again and again.', 60, y);
  files.push(new File([await s.convertToBlob({ type: 'image/png' })], 'stress-screenshot.png', { type: 'image/png' }));
  const w = 480, h = 360, gif: Gif = { width: w, height: h, background: 0, aspect: 0, loops: 0, extras: [], frames: [], palette: new Uint8Array(768).map((_, i) => [(i / 3 >> 5) * 36, (i / 3 >> 2 & 7) * 36, (i / 3 & 3) * 85][i % 3]) };
  for (let f = 0; f < 40; f++) gif.frames.push({ x: 0, y: 0, width: w, height: h, delay: 8, disposal: 1, interlaced: false, indices: new Uint8Array(w * h).map((_, i) => { const px = i % w, py = (i / w) | 0; return (((px + f * 6) >> 4) * 7 + ((py + f * 3) >> 5) * 3 + ((px * py + f) % 11 === 0 ? 1 : 0)) & 255; }) });
  files.push(new File([encodeGif(gif, 0)], 'stress-animation.gif', { type: 'image/gif' }));
  return files;
}
