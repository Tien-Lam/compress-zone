/** Puts the parts of pdf.js that load at run time where the page can fetch them. */
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
const root = join(import.meta.dirname, '..'), from = join(root, 'node_modules/pdfjs-dist'), to = join(root, 'public/pdfjs');
rmSync(to, { recursive: true, force: true }); mkdirSync(to, { recursive: true });
cpSync(join(from, 'legacy/build/pdf.worker.min.mjs'), join(to, 'pdf.worker.min.mjs'));
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) cpSync(join(from, d), join(to, d), { recursive: true });
