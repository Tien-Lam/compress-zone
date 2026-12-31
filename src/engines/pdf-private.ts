import { compareDocs, dict, get, isDict, isRef, jpegInside, list, summary, type Dict, type Doc, type PdfObject, type Value } from '../core/pdf.ts';
import { removePrivate } from '../core/private.ts';
import { openPdf, writePdf } from './qpdf.ts';
import type { Change } from '../core/update.ts';

/** Details about the document that say what it is, not who made it or with what. */
const MAY_STAY = new Set(['/Title', '/CreationDate', '/ModDate', '/Trapped']);
/**
 * Takes location, camera, author and program names out of a PDF: from the photos in it, from the descriptions attached to its
 * parts, and from the document's own. What the pages show is not touched, and neither are files attached to it.
 */
export async function cleanPdf(bytes: Uint8Array, password?: string): Promise<{ bytes: Uint8Array<ArrayBuffer>; leftOut: string[] }> {
  const source = await openPdf(bytes, password), { doc } = source;
  try {
    const facts = summary(doc); if (facts.signed) throw new Error('This PDF is digitally signed, and any change would break the signature');
    const changes = new Map<string, Change>(), info = doc.trailer['/Info']; if (info && !isRef(info)) throw new Error('This PDF could not be cleaned safely');
    /** The same value without descriptions (/Metadata) and private data of programs (/PieceInfo), however deep they are. */
    const strip = (v: Value): Value => {
      if (Array.isArray(v)) { const n = v.map(strip); return n.some((x, i) => x !== v[i]) ? n : v; } if (!isDict(v)) return v;
      let changed = false; const n: Dict = {}; for (const [k, x] of Object.entries(v)) { if (k === '/PieceInfo' || (k === '/Metadata' && isRef(x) && doc.objects.get(x)?.stream)) { changed = true; continue; } n[k] = strip(x); if (n[k] !== x) changed = true; } return changed ? n : v;
    };
    for (const [ref, o] of doc.objects) {
      if (ref === info) { changes.set(ref, { value: Object.fromEntries(Object.entries(dict(doc, info)).filter(([k]) => MAY_STAY.has(k))) }); continue; }
      const was = o.stream ? o.stream.dict : o.value ?? null, now = strip(was);
      if (o.stream && o.stream.dict['/Subtype'] === '/Image') {
        const filters = list(doc, o.stream.dict['/Filter']).map((f) => get(doc, f));
        // Only a photo's own file format can hold such data. A photo that cannot be read cannot be cleaned, so the whole job stops.
        if (filters.at(-1) === '/DCTDecode' || filters.at(-1) === '/DCT') { const jpeg = jpegInside(doc, ref), { '/DecodeParms': _, ...d } = now as Dict; if (!jpeg) throw new Error('A photo in this PDF is damaged'); changes.set(ref, { dict: { ...d, '/Filter': '/DCTDecode', ...(jpeg.parms === undefined ? {} : { '/DecodeParms': jpeg.parms }) }, data: removePrivate('jpeg', jpeg.data).bytes }); continue; }
        if (filters.includes('/JPXDecode')) throw new Error('This PDF has a JPEG 2000 photo, which cannot be cleaned yet');
      }
      if (now !== was) changes.set(ref, o.stream ? { dict: now as Dict } : { value: now });
    }
    const out = await writePdf(bytes, doc, changes, !!facts.pdfa, password);
    // The written file is read again and compared with what it should be: the original without those parts, and nothing else different.
    const objects = new Map([...doc.objects].map(([ref, o]): [string, PdfObject] => { const c = changes.get(ref); return [ref, !c ? o : 'value' in c ? { value: c.value } : { stream: { ...o.stream, dict: c.dict } }]; }));
    const wanted: Doc = { ...doc, objects, data: (ref) => { const c = changes.get(ref); return (c && 'data' in c && c.data) || doc.data(ref); } }, again = await openPdf(out, password);
    try { if (compareDocs(wanted, again.doc, new Map()).differences.length || again.protection !== source.protection) throw new Error('This PDF could not be cleaned safely'); } finally { again.close(); }
    return { bytes: out, leftOut: ['author and program names', ...(facts.pdfa ? ['the PDF/A mark'] : []), ...(facts.attachments ? ['nothing from the files attached to it, which were not searched'] : [])] };
  } finally { source.close(); }
}
