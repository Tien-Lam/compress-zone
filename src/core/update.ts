import type { Dict, Doc, Value } from './pdf.ts';

/** A new value for a plain object, or a new dictionary for a stream. A stream without new data keeps its own, packed as it was. */
export type Change = { value: Value } | { dict: Dict; data?: Uint8Array };

/** A number the way a PDF writes it. JavaScript would write very small ones as 1e-7, which PDF does not know, and qpdf cannot hold very large whole ones. */
const plain = (n: number) => (Number.isSafeInteger(n) ? undefined : Number.isInteger(n) ? `${BigInt(n)}.0` : /e/.test(String(n)) ? String(n).replace(/^(-?)(\d)\.?(\d*)e-(\d+)$/, (_, sign, a, b, by) => `${sign}0.${'0'.repeat(by - 1)}${a}${b}`) : undefined);
const MARK = '\u0001number:', write = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === 'number' && plain(x) !== undefined ? MARK + plain(x) : x)).replaceAll(/"\\u0001number:([-\d.]+)"/g, '$1');

/** The changes to a PDF in the form qpdf reads, and the new data as files next to it in the folder `at`. */
export function updates(doc: Doc, changes: Map<string, Change>, at: string): { json: string; files: Record<string, Uint8Array> } {
  const files: Record<string, Uint8Array> = {}, objects: Record<string, object> = {};
  // qpdf puts the old values back when it opens a group of packed objects after one of them was changed. Asking whether each changed
  // object is a stream makes it open them all first. The leading zero is only there because a name may not be used twice.
  for (const [ref, c] of changes) if ('value' in c) objects[`obj:0${ref}`] = { stream: { dict: {}, data: '' } };
  for (const [ref, c] of changes) {
    if ('value' in c) { objects[`obj:${ref}`] = { value: c.value }; continue; }
    if (!c.data) { const s = doc.stored?.get(ref), d = { ...c.dict }; if (s?.filter) d['/Filter'] = s.filter; if (s?.parms) d['/DecodeParms'] = s.parms; objects[`obj:${ref}`] = { stream: { dict: d } }; continue; }
    const name = `n${ref.replaceAll(' ', '-')}`; files[name] = c.data; objects[`obj:${ref}`] = { stream: { dict: c.dict, datafile: `${at}/${name}` } };
  }
  return { json: write({ qpdf: [{ jsonversion: 2, pdfversion: doc.version, pushedinheritedpageresources: false, calledgetallpages: false, maxobjectid: doc.maxId }, objects] }), files };
}
