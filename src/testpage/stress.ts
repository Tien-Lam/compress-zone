import { BufferTarget, CanvasSource, Mp4OutputFormat, Output } from 'mediabunny';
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
  const big = await photo(4000, 3000).convertToBlob({ type: 'image/jpeg', quality: 0.95 });
  files.push(new File([big], 'stress-12-megapixels.jpg', { type: 'image/jpeg' }));
  const s = new OffscreenCanvas(1440, 3200), x = s.getContext('2d')!; x.fillStyle = '#fff'; x.fillRect(0, 0, 1440, 3200); x.drawImage(photo(1440, 1000), 0, 300);
  x.fillStyle = '#222'; x.font = '42px sans-serif'; for (let y = 1400; y < 3150; y += 62) x.fillText('The quick brown fox jumps over the lazy dog, again and again.', 60, y);
  files.push(new File([await s.convertToBlob({ type: 'image/png' })], 'stress-screenshot.png', { type: 'image/png' }));
  const w = 480, h = 360, gif: Gif = { width: w, height: h, background: 0, aspect: 0, loops: 0, extras: [], frames: [], palette: new Uint8Array(768).map((_, i) => [(i / 3 >> 5) * 36, (i / 3 >> 2 & 7) * 36, (i / 3 & 3) * 85][i % 3]) };
  for (let f = 0; f < 40; f++) gif.frames.push({ x: 0, y: 0, width: w, height: h, delay: 8, disposal: 1, interlaced: false, indices: new Uint8Array(w * h).map((_, i) => { const px = i % w, py = (i / w) | 0; return (((px + f * 6) >> 4) * 7 + ((py + f * 3) >> 5) * 3 + ((px * py + f) % 11 === 0 ? 1 : 0)) & 255; }) });
  files.push(new File([encodeGif(gif, 0)], 'stress-animation.gif', { type: 'image/gif' }));
  files.push(new File([photoPdf(new Uint8Array(await big.arrayBuffer()), 4000, 3000, 4)], 'stress-4-photos.pdf', { type: 'application/pdf' }));
  const clip = await video(photo(2400, 1500)).catch(() => undefined); if (clip) files.push(new File([clip], 'stress-video.mp4', { type: 'video/mp4' }));
  return files;
}

/** One photo per A4 page. Each page has a copy of its own, so every one costs time and memory. */
function photoPdf(jpeg: Uint8Array<ArrayBuffer>, w: number, h: number, count: number): Blob {
  const parts: (string | Uint8Array<ArrayBuffer>)[] = ['%PDF-1.5\n'], offsets: number[] = []; let at = 9;
  const push = (...p: (string | Uint8Array<ArrayBuffer>)[]) => { for (const x of p) { parts.push(x); at += x.length; } }, object = (n: number, ...body: (string | Uint8Array<ArrayBuffer>)[]) => { offsets[n] = at; push(`${n} 0 obj\n`, ...body, '\nendobj\n'); };
  object(1, '<</Type/Catalog/Pages 2 0 R>>'); object(2, `<</Type/Pages/Count ${count}/Kids[${Array.from({ length: count }, (_, i) => `${3 + i * 3} 0 R`).join(' ')}]>>`);
  for (let i = 0; i < count; i++) {
    const n = 3 + i * 3, draw = 'q 560 0 0 420 17 200 cm /P Do Q';
    object(n, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents ${n + 1} 0 R/Resources<</XObject<</P ${n + 2} 0 R>>>>>>`); object(n + 1, `<</Length ${draw.length}>>stream\n${draw}\nendstream`);
    object(n + 2, `<</Type/XObject/Subtype/Image/Width ${w}/Height ${h}/BitsPerComponent 8/ColorSpace/DeviceRGB/Filter/DCTDecode/Length ${jpeg.length}>>stream\n`, jpeg, '\nendstream');
  }
  const total = 3 + count * 3, start = at;
  push(`xref\n0 ${total}\n0000000000 65535 f \n${offsets.slice(1).map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${total}/Root 1 0 R>>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(parts);
}

/** Twenty seconds of a slowly moving picture at a phone's bitrate, encoded on the device. */
async function video(picture: OffscreenCanvas): Promise<ArrayBuffer> {
  const canvas = new OffscreenCanvas(1920, 1080), x = canvas.getContext('2d')!, target = new BufferTarget(), output = new Output({ format: new Mp4OutputFormat(), target }), source = new CanvasSource(canvas, { codec: 'avc', bitrate: 16e6 });
  output.addVideoTrack(source, { frameRate: 30 }); await output.start();
  for (let i = 0; i < 600; i++) { x.drawImage(picture, -240 + 240 * Math.sin(i / 60), -200 + 200 * Math.cos(i / 45)); await source.add(i / 30, 1 / 30); }
  await output.finalize(); return target.buffer!;
}
