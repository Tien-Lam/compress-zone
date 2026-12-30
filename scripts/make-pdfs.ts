/** Photo PDFs, as a phone or office app makes them: each phone photo on a page of its own, at print size. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { parseJpeg } from '../src/core/jpeg.ts';

const large = join(import.meta.dirname, '../testfiles/large'), tmp = mkdtempSync('/tmp/pdfs-');
const sets = [['Apple-iPhone-4S', 'Nexus-4'], ['Apple-iPhone-6', 'HTC-One'], ['Google-Pixel-2'], ['Samsung-GT-I9300-Galaxy-SIII', 'Oppo-R7-Plus'], ['Sony-D6603-Xperia-Z3'],
  ['Nokia-Lumia-800', 'Blackberry-Z10', 'iPhone-5s'], ['Samsung-SM-G900F-Galaxy-S5'], ['OnePlus8'], ['Samsung-SM-J327T1', 'LG-G3'], ['Apple-iPhone-5', 'Samsung-GT-I9505-Galaxy-S4']];
async function make(names: string[], out: string, dpi: number | undefined) {
  const doc = await PDFDocument.create();
  for (const name of names) {
    let file = join(large, 'photos', `${name}.jpg`);
    const { width, height } = parseJpeg(readFileSync(file)), fit = Math.min(523 / Math.min(width, height), 770 / Math.max(width, height)) / 72;
    if (dpi) { // scaled to a chosen resolution at the same size on the page
      const w = Math.round(width * fit * dpi), to = join(tmp, `${name}-${dpi}.jpg`);
      execFileSync('python3', ['-c', `from PIL import Image;import sys;i=Image.open(sys.argv[1]).convert('RGB');i.resize((${w},round(i.height*${w}/i.width)),Image.LANCZOS).save(sys.argv[2],quality=90)`, file, to]); file = to;
    }
    const image = await doc.embedJpg(readFileSync(file)), w = width * fit * 72, h = height * fit * 72;
    const page = doc.addPage(w > h ? [842, 595] : [595, 842]);
    page.drawText(name, { x: 36, y: 14, size: 10 });
    page.drawImage(image, { x: 36, y: 30, width: w, height: h });
  }
  writeFileSync(join(large, 'pdf', out), await doc.save());
}
try { await Promise.all(sets.flatMap((s, i) => [make(s, `photos-full-${i + 1}.pdf`, undefined), make(s, `photos-${[150, 200, 220, 300][i % 4]}dpi-${i + 1}.pdf`, [150, 200, 220, 300][i % 4])])); }
finally { rmSync(tmp, { recursive: true }); }
