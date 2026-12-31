import { useEffect, useRef, useState } from 'preact/hooks';
import { Dialog } from './dialog.tsx';
import type { Item } from './queue.ts';
import { size, text } from './text.ts';

/** The original on the left of a line that moves, the result on the right. Both are drawn at the original's size. */
export function Compare({ item, close }: { item: Item; close(): void }) {
  const stage = useRef<HTMLDivElement>(null), top = useRef<HTMLImageElement>(null), line = useRef<HTMLDivElement>(null), under = useRef<HTMLImageElement>(null), at = useRef(50), [zoom, setZoom] = useState<'fit' | 'one' | 'two'>('fit'), [src, setSrc] = useState<[string, string]>(), out = item.outcome!.result!.output!;
  useEffect(() => { const u: [string, string] = [URL.createObjectURL(item.file), URL.createObjectURL(out)]; setSrc(u); return () => u.forEach((x) => URL.revokeObjectURL(x)); }, []);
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
      <div class="pair">{src && <><img ref={under} src={src[1]} alt={text.result} draggable={false} /><img ref={top} class="top" src={src[0]} alt={text.original} draggable={false} /></>}</div>
    </div><div class="divider" ref={line} /></div>
    <input ref={slide} class="slide" type="range" min="0" max="100" step="0.5" defaultValue="50" aria-label={text.slider} onInput={(e) => { at.current = Number(e.currentTarget.value); place(); }} />
    <div class="taps">{(['fit', 'one', 'two'] as const).map((z) => <button type="button" aria-pressed={zoom === z} onClick={() => setZoom(z)}>{text.zoom[z]}</button>)}</div>
  </Dialog>;
}
