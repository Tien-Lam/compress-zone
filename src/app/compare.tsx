import { useEffect, useRef, useState } from 'preact/hooks';
import { drawPage } from '../jobs/run.ts';
import { phone } from './device.ts';
import { Dialog } from './dialog.tsx';
import type { Item } from './queue.ts';
import { size, text } from './text.ts';

/** The original on the left of a line that moves, the result on the right. Both are drawn at the original's size. */
export function Compare({ item, close }: { item: Item; close(): void }) {
  const stage = useRef<HTMLDivElement>(null), top = useRef<HTMLImageElement>(null), line = useRef<HTMLDivElement>(null), under = useRef<HTMLImageElement>(null), at = useRef(50), [zoom, setZoom] = useState<'fit' | 'one' | 'two'>('fit'), [src, setSrc] = useState<[string, string]>(), out = item.outcome!.result!.output!;
  // A PDF is shown a page at a time, starting with the first one that changed.
  const pdf = item.facts!.kind === 'pdf', [page, setPage] = useState((item.outcome!.result!.detail.changedPages as number[] | undefined)?.[0] ?? 1), [pages, setPages] = useState(0), [problem, setProblem] = useState('');
  useEffect(() => {
    let gone = false; const urls: string[] = [], show = (a: Blob, b: Blob) => { if (gone) return; urls.push(URL.createObjectURL(a), URL.createObjectURL(b)); setSrc(urls as [string, string]); }, stop = new AbortController();
    if (!pdf) show(item.file, out);
    else { setSrc(undefined); setProblem(''); const draw = (f: Blob) => drawPage(f, page, item.outcome!.options.password, stop.signal); (phone ? draw(item.file).then(async (a) => [a, await draw(out)]) : Promise.all([draw(item.file), draw(out)])).then(([a, b]) => { if (!gone) setPages(a.pages); show(a.image, b.image); }, (e: Error) => { if (!gone) setProblem(`${e.message}.`); }); }
    return () => { gone = true; stop.abort(); urls.forEach((x) => URL.revokeObjectURL(x)); };
  }, [page]);
  /** The line stays put in the window while the picture scrolls under it. */
  const place = () => {
    const s = stage.current, a = top.current, l = line.current; if (!s || !a || !l) return;
    const box = s.getBoundingClientRect(), pic = a.getBoundingClientRect(), left = Math.max(box.left, pic.left), right = Math.min(box.left + s.clientWidth, pic.right), x = left + ((right - left) * at.current) / 100;
    a.style.clipPath = `inset(0 ${Math.max(0, pic.right - x)}px 0 0)`; l.style.left = `${x - box.left}px`; l.style.height = `${s.clientHeight}px`;
  };
  useEffect(() => {
    const a = top.current, b = under.current, s = stage.current; if (!a || !b || !s) return;
    const lay = () => {
      if (!a.naturalWidth) return; const w = a.naturalWidth, h = a.naturalHeight, k = zoom === 'fit' ? Math.min(1, s.clientWidth / w, s.clientHeight / h) : zoom === 'one' ? 1 : 2;
      for (const i of [a, b]) { i.style.width = `${Math.round(w * k)}px`; i.style.height = `${Math.round(h * k)}px`; } place();
    };
    lay(); if (zoom !== 'fit') s.scrollTo((s.scrollWidth - s.clientWidth) / 2, (s.scrollHeight - s.clientHeight) / 2);
    a.addEventListener('load', lay); addEventListener('resize', lay); return () => { a.removeEventListener('load', lay); removeEventListener('resize', lay); };
  }, [zoom, src]);
  const slide = useRef<HTMLInputElement>(null), drag = (e: PointerEvent) => { if (e.pointerType !== 'mouse' || !(e.buttons & 1)) return; const s = stage.current!.getBoundingClientRect(), p = top.current!.getBoundingClientRect(), l = Math.max(s.left, p.left), r = Math.min(s.right, p.right); at.current = Math.max(0, Math.min(100, (100 * (e.clientX - l)) / (r - l))); slide.current!.value = String(at.current); place(); };
  return <Dialog title={text.compareTitle} name="compare" close={close}>
    <div class="sides"><span>{text.original}, {size(item.file.size)}</span><span>{text.result}, {size(out.size)}</span></div>
    <div class="window"><div class="stage" ref={stage} tabIndex={0} aria-label={text.compareTitle} role="group" onScroll={place} onPointerDown={(e) => { if (e.pointerType === 'mouse' && e.target instanceof HTMLImageElement) stage.current!.setPointerCapture(e.pointerId); drag(e); }} onPointerMove={drag}>
      {pdf && !src && <p class={`wait${problem ? ' problem' : ''}`} role="status">{problem || text.drawing}</p>}
      <div class="pair">{src && <><img ref={under} src={src[1]} alt={text.result} draggable={false} /><img ref={top} class="top" src={src[0]} alt={text.original} draggable={false} /></>}</div>
    </div><div class="divider" ref={line} /></div>
    <input ref={slide} class="slide" type="range" min="0" max="100" step="0.5" defaultValue="50" aria-label={text.slider} onInput={(e) => { at.current = Number(e.currentTarget.value); place(); }} />
    {pdf && pages !== 1 && <div class="taps pages"><button type="button" aria-disabled={page <= 1} onClick={() => page > 1 && setPage(page - 1)}>{text.before}</button><span role="status">{pages > 0 && text.page(page, pages)}</span><button type="button" aria-disabled={!pages || page >= pages} onClick={() => page < pages && setPage(page + 1)}>{text.after}</button></div>}
    <div class="taps">{(['fit', 'one', 'two'] as const).map((z) => <button type="button" aria-pressed={zoom === z} onClick={() => setZoom(z)}>{text.zoom[z]}</button>)}</div>
  </Dialog>;
}
