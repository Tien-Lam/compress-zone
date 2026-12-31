/** Writes public/licences.txt from the licence files of everything the page ships. Needs npm install, and cargo with the crates fetched. */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
const root = join(import.meta.dirname, '..'), out: string[] = ['Compress Zone is free software under the GNU Affero General Public License, version 3 or later.', 'Its source code, with everything needed to rebuild the engines below: https://github.com/Tien-Lam/compress-zone', 'The page links to the exact version it was built from.', 'It includes the following work by others.', ''];
const read = (dir: string, match = /^(licen[cs]e|copying|copyright|notice)/i) => (existsSync(dir) ? readdirSync(dir).filter((f) => match.test(f)).map((f) => join(dir, f)) : []);
const kept = join(root, 'engines/licences');
const add = (name: string, licence: string, files: string[], note = '') => { if (!files.some((f) => readFileSync(f, 'utf8').trim())) throw new Error(`No licence text for ${name}. Put it in engines/licences`); out.push('='.repeat(78), `${name}  (${licence})`, ...(note ? [note] : []), '', ...files.map((f) => readFileSync(f, 'utf8').trim() + '\n')); };
const npm = (p: string) => JSON.parse(readFileSync(join(root, 'node_modules', p, 'package.json'), 'utf8')) as { version: string; license: string };
for (const p of ['@jsquash/jpeg', '@jsquash/oxipng', '@jsquash/webp', 'preact', '@neslinesli93/qpdf-wasm', 'fflate', 'mediabunny', 'pdfjs-dist']) {
  const d = join(root, 'node_modules', p), extra = p === '@jsquash/jpeg' || p === '@jsquash/oxipng' || p === '@jsquash/webp' ? read(join(d, 'codec')) : p === 'pdfjs-dist' ? ['cmaps', 'wasm', 'standard_fonts', 'iccs'].flatMap((x) => read(join(d, x))) : [];
  add(`${p} ${npm(p).version}`, npm(p).license, [...read(d), ...extra], p.includes('qpdf') ? 'Contains qpdf by Jay Berkenbilt and Manfred Holger (Apache License 2.0, printed under pdfjs-dist), zlib and libjpeg-turbo.' : p === 'mediabunny' ? 'Source: https://github.com/Vanilagy/mediabunny, unmodified.' : '');
}
add('jpegtran from MozJPEG', 'IJG, BSD-3-Clause and zlib', [join(root, 'public/engines/jpegtran.LICENSE')], 'This software is based in part on the work of the Independent JPEG Group.');
add('Archivo typeface', 'OFL-1.1', [join(kept, 'Archivo-font.txt')], 'Cut down to the letters and widths the app uses.');
add('zlib, inside the qpdf build', 'Zlib', [join(kept, 'zlib.txt')]);
for (const f of readdirSync(kept).filter((f) => !/^(zlib|fast-ssim2|Archivo)/.test(f))) add(`${f.replace('.txt', '').replace(/-(?=\d)/, ' ')}, inside the oxipng build`, /apache license/i.test(readFileSync(join(kept, f), 'utf8')) ? 'Apache-2.0' : 'MIT', [join(kept, f)]);
const crates = join(homedir(), '.cargo/registry/src'), registry = join(crates, readdirSync(crates)[0]);
const seen = new Set<string>();
for (const feature of ['score', 'quant']) for (const line of execFileSync('cargo', ['tree', '--offline', '-e', 'normal', '--prefix', 'none', '--features', feature, '--target', 'wasm32-unknown-unknown', '--format', '{p}|{l}'], { cwd: join(root, 'engines/pixels'), encoding: 'utf8' }).split('\n')) {
  const m = /^(\S+) v(\S+?)(?: \(proc-macro\))?(?: \(\*\))?\|(.*?)(?: \(\*\))?$/.exec(line); if (!m || m[1] === 'pixels' || seen.has(m[1] + m[2])) continue;
  seen.add(m[1] + m[2]); let files = read(join(registry, `${m[1]}-${m[2]}`)); if (!files.length) files = read(kept, new RegExp(`^${m[1]}-${m[2]}`.replaceAll('.', '\\.'))); add(`${m[1]} ${m[2]}`, m[3].trim(), files.some((f) => /MIT/i.test(f)) ? files.filter((f) => /MIT/i.test(f)) : files);
}
writeFileSync(join(root, 'public/licences.txt'), out.join('\n')); console.log(`${seen.size} crates, ${out.join('\n').length} characters`);
