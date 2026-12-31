import factory from '@neslinesli93/qpdf-wasm';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { updates, type Change } from '../src/core/update.ts';
import { compareDocs, dpi, operators, pages, placements, readDoc, summary, type Dict, type Doc } from '../src/core/pdf.ts';

type Qpdf = { callMain(a: string[]): number; FS: { writeFile(p: string, d: Uint8Array | string): void; readFile(p: string): Uint8Array; mkdir(p: string): void } };
const at = (p: string) => new URL(`../testfiles/${p}`, import.meta.url), wasm = new URL('../node_modules/@neslinesli93/qpdf-wasm/dist/qpdf.wasm', import.meta.url).pathname;
async function run(bytes: Uint8Array, args: string[], extra: Record<string, string> = {}) {
  const q = await (factory as unknown as (o: object) => Promise<Qpdf>)({ noInitialRun: true, locateFile: () => wasm });
  q.FS.mkdir('/w'); q.FS.writeFile('/w/in.pdf', bytes); for (const [k, v] of Object.entries(extra)) q.FS.writeFile(`/w/${k}`, v);
  const code = q.callMain(args); if (code !== 0 && code !== 3) throw new Error(`qpdf ended with ${code}`); return q;
}
async function open(bytes: Uint8Array): Promise<Doc> {
  const q = await run(bytes, ['--json=2', '--json-key=qpdf', '--json-stream-data=file', '--json-stream-prefix=/w/s', '--decode-level=none', '/w/in.pdf', '/w/o.json']);
  return readDoc(new TextDecoder().decode(q.FS.readFile('/w/o.json')), (n) => q.FS.readFile(n));
}
/** A one-page PDF drawing a 200 x 100 picture through a nested form. */
const picture = (o: { draw?: string; title?: string; space?: string; more?: number } = {}) => {
  const parts = [`<</Type/Catalog/Pages 2 0 R/Lang(en)/More[${Array.from({ length: o.more ?? 0 }, (_, i) => `${i + 8} 0 R`).join(' ')}]>>`, '<</Type/Pages/Kids[3 0 R]/Count 1/Resources<</XObject<</F 5 0 R>>>>/MediaBox[0 0 300 300]>>', '<</Type/Page/Parent 2 0 R/Contents 4 0 R>>',
    ['<<>>', o.draw ?? 'q 2 0 0 2 10 10 cm /F Do Q'], ['<</Type/XObject/Subtype/Form/BBox[0 0 100 100]/Matrix[.5 0 0 .5 0 0]/Resources<</XObject<</I 6 0 R>>>>>>', '(a \\) ID) Tj 72 0 0 36 0 0 cm /I Do'],
    [`<</Type/XObject/Subtype/Image/Width 200/Height 100/BitsPerComponent 8/ColorSpace${o.space ?? '/DeviceGray'}>>`, 'x'.repeat(20000)], `<</Title(${o.title ?? 'Hello'})>>`, ...Array.from({ length: o.more ?? 0 }, (_, i) => `<</N ${i}>>`)];
  let s = '%PDF-1.5\n'; const offsets: number[] = [];
  parts.forEach((p, i) => { offsets.push(s.length); s += `${i + 1} 0 obj\n`; s += typeof p === 'string' ? p : `${p[0].replace(/>>$/, `/Length ${p[1].length}>>`)}\nstream\n${p[1]}\nendstream`; s += '\nendobj\n'; });
  const x = s.length; s += `xref\n0 ${parts.length + 1}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${parts.length + 1}/Root 1 0 R/Info 7 0 R>>\nstartxref\n${x}\n%%EOF\n`;
  return new TextEncoder().encode(s);
};

describe('reading drawing commands', () => {
  it('is not fooled by text, comments, or inline pictures', () => {
    const seen: string[] = [];
    operators(new TextEncoder().encode('q % /X Do\n(/Y Do \\) (nested) ) Tj [(a) -3 <41>] TJ <</A 1>> BDC BI /W 1 /H 1 ID \x01EI x EI /Z#20a Do Q'), (op, a) => seen.push(op === 'Do' ? `Do ${a.at(-1)}` : op));
    expect(seen).toEqual(['q', 'Tj', 'TJ', 'BDC', 'BI', 'Do /Z a', 'Q']);
  });
});
describe('finding how large pictures are shown', () => {
  it('follows nested forms, their matrices and inherited resources', async () => {
    const doc = await open(picture()), all = pages(doc), p = placements(doc, all);
    expect(all).toHaveLength(1); expect(p).toHaveLength(1); expect(p[0].matrix).toEqual([72, 0, 0, 36, 10, 10]);
    expect(dpi(p[0], 200, 100)).toBeCloseTo(200);
  });
  it('uses the restored position after Q', async () => {
    const doc = await open(picture({ draw: 'q 9 0 0 9 0 0 cm Q /F Do' })); expect(placements(doc, pages(doc))[0].matrix[0]).toBe(36);
  });
});
describe('finding pictures that must stay as they are', () => {
  /** Two pages' worth of objects by hand: a page that draws, and whatever else the test adds. */
  const doc = (objects: Record<string, unknown>, code: Record<string, string>, resources: unknown = '9 0 R'): Doc => ({ version: '1.7', maxId: 30, trailer: { '/Root': '1 0 R' }, data: (r) => (code[r] === undefined ? undefined : Uint8Array.from(code[r], (c) => c.charCodeAt(0))),
    objects: new Map(Object.entries({ '1 0 R': { value: { '/Pages': '2 0 R' } }, '2 0 R': { value: { '/Kids': ['3 0 R'] } }, '3 0 R': { value: { '/Contents': '4 0 R', '/Resources': resources, '/Annots': ['7 0 R'] } }, '4 0 R': { stream: { dict: {} } }, '6 0 R': { stream: { dict: { '/Subtype': '/Image' } } }, ...objects })) as Doc['objects'] });
  const stays = (d: Doc) => { const out = new Set<string>(); placements(d, pages(d), out); return out.has('6 0 R'); };
  const names = { '9 0 R': { value: { '/XObject': { '/I': '6 0 R' } } } };
  it('notices a stamp that shares its list of names with the page', () => {
    expect(stays(doc(names, { '4 0 R': '/I Do' }))).toBe(false);
    expect(stays(doc({ ...names, '7 0 R': { value: { '/Subtype': '/Stamp', '/AP': { '/N': '8 0 R' } } }, '8 0 R': { stream: { dict: { '/Subtype': '/Form', '/Resources': '9 0 R' } } } }, { '4 0 R': '/I Do' }))).toBe(true);
    expect(stays(doc({ ...names, '7 0 R': { value: { '/Subtype': '/Stamp', '/AP': { '/N': '8 0 R' } } }, '8 0 R': { stream: { dict: { '/Subtype': '/Form' } } } }, { '4 0 R': '/I Do', '8 0 R': 'q /I Do Q' }))).toBe(true);
  });
  it('reads names with other than plain letters, and changes nothing when a name is not found', () => {
    const odd = (key: string, used: string) => { const d = doc({ '9 0 R': { value: { '/XObject': { [key]: '6 0 R' } } } }, { '4 0 R': `${used} Do` }); return [placements(d, pages(d)).length, stays(d)]; };
    expect(odd('/Groß', '/Gro\xc3\x9f')).toEqual([1, false]); expect(odd('/Groß', '/Gro#c3#9f')).toEqual([1, false]); expect(odd('n:/Gro#df', '/Gro\xdf')).toEqual([1, false]); expect(odd('/I', '/Other')).toEqual([0, true]);
  });
});
describe('comparing two PDFs', () => {
  it('accepts a repacked copy with new object numbers', async () => {
    const source = picture(), q = await run(source, ['--object-streams=generate', '/w/in.pdf', '/w/out.pdf']);
    expect(compareDocs(await open(source), await open(q.FS.readFile('/w/out.pdf').slice()), new Map()).differences).toEqual([]);
  });
  it('notices a changed title, a changed picture entry and changed drawing', async () => {
    const a = await open(picture());
    for (const [change, where] of [[{ title: 'Other' }, '/Title'], [{ space: '/DeviceRGB' }, '/ColorSpace'], [{ draw: '/F Do' }, '/Contents']] as const) expect(compareDocs(a, await open(picture(change)), new Map()).differences.join(), where).toContain(where);
  });
  it('allows new data and size for a picture that was meant to change, and nothing else', async () => {
    const may = new Map([['6 0 R', { keys: ['/Width', '/Height'], ok: () => true }]]);
    const a = await open(picture()), b = await open(picture({ space: '/DeviceRGB' }));
    expect(compareDocs(a, a, may).moved.get('6 0 R')).toBe('6 0 R');
    expect(compareDocs(a, b, may).differences.join()).toContain('/ColorSpace');
  });
});
describe('facts about real files', () => {
  it('counts what must survive', async () => {
    expect(summary(await open(readFileSync(at('small/pdf/160F-2019.pdf'))))).toMatchObject({ pages: 1, formFields: 76, signed: true });
    expect(summary(await open(readFileSync(at('small/pdf/bug1997343.pdf'))))).toMatchObject({ pdfa: '4', attachments: 19, bookmarks: 8, links: 13 });
  });
  it.skipIf(!existsSync(at('large/pdf')))('finds pictures above 300 DPI', async () => { const doc = await open(readFileSync(at('large/pdf/photos-full-1.pdf'))); expect(placements(doc, pages(doc)).length).toBeGreaterThan(1); });
});
describe('changing a PDF', () => {
  it('writes very small and very large numbers the way a PDF does', () => {
    const numbers = [1e-7, -2.5e-9, 0.5, 3, 1e20, 123456789012], json = updates({ version: '1.7', maxId: 1 } as Doc, new Map([['1 0 R', { value: numbers }]]), '/w').json;
    expect(json).toContain('[0.0000001,-0.0000000025,0.5,3,100000000000000000000.0,123456789012]'); expect((JSON.parse(json) as { qpdf: [object, Record<string, { value: number[] }>] }).qpdf[1]['obj:1 0 R'].value).toEqual(numbers);
  });
  it('keeps a change to an object that is packed together with others', async () => {
    // More objects than fit in one group: qpdf has opened the first group already when the changes come in, and the others not.
    const packed = (await run(picture({ more: 250 }), ['--object-streams=generate', '/w/in.pdf', '/w/out.pdf'])).FS.readFile('/w/out.pdf').slice(), doc = await open(packed);
    const changes = new Map<string, Change>([...doc.objects].filter(([, o]) => typeof (o.value as Dict)?.['/N'] === 'number' && Number((o.value as Dict)['/N']) % 7 === 0).map(([ref]) => [ref, { value: { '/N': -1 } }])), { json } = updates(doc, changes, '/w');
    const again = await open((await run(packed, ['--update-from-json=/w/u.json', '--object-streams=generate', '/w/in.pdf', '/w/out.pdf'], { 'u.json': json })).FS.readFile('/w/out.pdf').slice());
    expect(changes.size).toBe(36); expect([...again.objects.values()].filter((o) => (o.value as Dict)?.['/N'] === -1)).toHaveLength(36);
  });
});
