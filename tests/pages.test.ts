import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import site from '../site.json' with { type: 'json' };
import { measured } from '../src/pages/facts.ts';
import { fill, pages } from '../src/pages/pages.ts';

const read = (f: string) => readFileSync(join(import.meta.dirname, '..', f), 'utf8'), html = read('index.html');
describe('the public pages', () => {
  it('agree with the results documents', () => {
    expect(measured).toMatchObject({ photo: { count: 37, middle: 38 }, png: { count: 24, middle: 51 }, gif: { count: 12, middle: 28, own: 7 }, webp: { count: 16, middle: 12, kept: 4, own: 9 }, pdf: { count: 60, middle: 14, tenOrMore: 36 }, mac: { count: 11, smaller: 7, middleSmaller: 58 }, surface: { count: 11, smaller: 6, middleSmaller: 37 }, linux: { smaller: 4 }, photo100: { count: 37, fitted: 37, visible: 37 }, gifHalf: { fitted: 12, visible: 6 }, gifVideo: { count: 7, smaller: 7 }, macHalf: { fitted: 11 } });
  });
  it('take every percentage from the measurements, never from a typed number', () => expect(read('src/pages/pages.ts').replace('at least 10%', '').match(/\d\s*(%|percent)/g)).toBeNull());
  it('never promise more than was tested, and name no other tool', () => { for (const p of pages) expect(`${p.title} ${p.description} ${p.body}`).not.toMatch(/lossless|without losing|best|fastest|better than|#1|compress1mb|squoosh|smallpdf|ilovepdf|adobe|tinypng|nanofile|sqz/i); });
  it('have a title, heading, description and address of their own', () => { for (const k of ['path', 'title', 'heading', 'description'] as const) expect(new Set(pages.map((p) => p[k])).size).toBe(pages.length); for (const p of pages) expect(p.description.length).toBeLessThanOrEqual(170); });
  it('stay out of search engines until the site is listed', () => {
    for (const p of pages) { expect(fill(html, p, { ...site, listed: false })).toContain('<meta name="robots" content="noindex">'); expect(fill(html, p, { url: 'https://compress.zone/', listed: true })).not.toContain('noindex'); }
    expect(fill(html, pages[1], { url: 'https://compress.zone/', listed: true })).toContain('<link rel="canonical" href="https://compress.zone/compress-pdf/">');
  });
  it('find their icons and each other from their own folder', () => { const page = fill(html, pages[1], site); expect(page).toContain('href="../manifest.webmanifest"'); expect(page).toContain('href="../"'); expect(page).toContain('href="../gif-compressor/"'); expect(fill(html, pages[0], site)).toContain('href="./compress-pdf/"'); });
});
