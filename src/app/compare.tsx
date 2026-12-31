import { useEffect, useRef, useState } from 'preact/hooks';
import { drawPage } from '../jobs/run.ts';
import { phone } from './device.ts';
import { Dialog } from './dialog.tsx';
import { replaced } from './offline.ts';
import { isVideo } from './plan.ts';
import type { Item } from './queue.ts';
import { size, text } from './text.ts';

type Shown = HTMLImageElement | HTMLVideoElement;
const wide = (e: Shown) => (e instanceof HTMLVideoElement ? e.videoWidth : e.naturalWidth), high = (e: Shown) => (e instanceof HTMLVideoElement ? e.videoHeight : e.naturalHeight);
/** The original on the left of a line that moves, the result on the right. Both are drawn at the original's size. */
export function Compare({ item, close }: { item: Item; close(): void }) {
  const stage = useRef<HTMLDivElement>(null), top = useRef<Shown>(null), line = useRef<HTMLDivElement>(null), under = useRef<Shown>(null), at = useRef(50), [zoom, setZoom] = useState<'fit' | 'one' | 'two'>('fit'), [src, setSrc] = useState<[string, string]>(), out = item.outcome!.result!.output!;
  const film = isVideo(item.facts!.kind);
  // A PDF is shown a page at a time, starting with the first one that changed.
  const pdf = item.facts!.kind === 'pdf', [page, setPage] = useState((item.outcome!.result!.detail.changedPages as number[] | undefined)?.[0] ?? 1), [pages, setPages] = useState(0), [problem, setProblem] = useState('');
  useEffect(() => {
    let gone = false; const urls: string[] = [], show = (a: Blob, b: Blob) => { if (gone) return; urls.push(URL.createObjectURL(a), URL.createObjectURL(b)); setSrc(urls as [string, string]); }, stop = new AbortController();
    if (!pdf) show(item.file, out);
    else { setSrc(undefined); setProblem(''); const draw = (f: Blob) => drawPage(f, page, item.outcome!.options.password, stop.signal); (phone ? draw(item.file).then(async (a) => [a, await draw(out)]) : Promise.all([draw(item.file), draw(out)])).then(([a, b]) => { if (!gone) setPages(a.pages); show(a.image, b.image); }, async (e: Error) => { const why = /^Could not load the compressor/.test(e.message) && (await replaced()) ? text.replaced : e.message; if (!gone) setProblem(`${why}.`); }); }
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
      if (!wide(a)) return; const w = wide(a), h = high(a), k = zoom === 'fit' ? Math.min(1, s.clientWidth / w, s.clientHeight / h) : zoom === 'one' ? 1 : 2;
      for (const i of [a, b]) { i.style.width = `${Math.round(w * k)}px`; i.style.height = `${Math.round(h * k)}px`; } place();
    };
    lay(); if (zoom !== 'fit') s.scrollTo((s.scrollWidth - s.clientWidth) / 2, (s.scrollHeight - s.clientHeight) / 2);
    const ready = film ? 'loadedmetadata' : 'load'; a.addEventListener(ready, lay); addEventListener('resize', lay); return () => { a.removeEventListener(ready, lay); removeEventListener('resize', lay); };
  }, [zoom, src]);
  const slide = useRef<HTMLInputElement>(null), drag = (e: PointerEvent) => { if (e.pointerType !== 'mouse' || !(e.buttons & 1)) return; const s = stage.current!.getBoundingClientRect(), p = top.current!.getBoundingClientRect(), l = Math.max(s.left, p.left), r = Math.min(s.right, p.right); at.current = Math.max(0, Math.min(100, (100 * (e.clientX - l)) / (r - l))); slide.current!.value = String(at.current); place(); };
  return <Dialog title={text.compareTitle} name="compare" close={close}>
    <div class="sides"><span>{text.original}, {size(item.file.size)}</span><span>{text.result}, {size(out.size)}</span></div>
    <div class="window"><div class="stage" ref={stage} tabIndex={0} aria-label={text.compareTitle} role="group" onScroll={place} onPointerDown={(e) => { if (e.pointerType === 'mouse' && (e.target instanceof HTMLImageElement || e.target instanceof HTMLVideoElement)) stage.current!.setPointerCapture(e.pointerId); drag(e); }} onPointerMove={drag}>
      {pdf && !src && <p class={`wait${problem ? ' problem' : ''}`} role="status">{problem || text.drawing}</p>}
      <div class="pair">{src && film && <Film under={under} top={top} src={src} />}{src && !film && <><img ref={under as { current: HTMLImageElement | null }} src={src[1]} alt={text.result} draggable={false} /><img ref={top as { current: HTMLImageElement | null }} class="top" src={src[0]} alt={text.original} draggable={false} /></>}</div>
    </div><div class="divider" ref={line} /></div>
    <input ref={slide} class="slide" type="range" min="0" max="100" step="0.5" defaultValue="50" aria-label={text.slider} onInput={(e) => { at.current = Number(e.currentTarget.value); place(); }} />
    {film && src && <Player under={under} top={top} />}
    {pdf && pages !== 1 && <div class="taps pages"><button type="button" aria-disabled={page <= 1} onClick={() => page > 1 && setPage(page - 1)}>{text.before}</button><span role="status">{pages > 0 && text.page(page, pages)}</span><button type="button" aria-disabled={!pages || page >= pages} onClick={() => page < pages && setPage(page + 1)}>{text.after}</button></div>}
    <div class="taps">{(['fit', 'one', 'two'] as const).map((z) => <button type="button" aria-pressed={zoom === z} onClick={() => setZoom(z)}>{text.zoom[z]}</button>)}</div>
  </Dialog>;
}

type Both = { under: { current: Shown | null }; top: { current: Shown | null } };
function Film({ under, top, src }: Both & { src: [string, string] }) {
  return <><video ref={under as { current: HTMLVideoElement | null }} src={src[1]} aria-label={text.result} muted playsInline preload="auto" /><video ref={top as { current: HTMLVideoElement | null }} class="top" src={src[0]} aria-label={text.original} muted playsInline preload="auto" /></>;
}
/** Keeps the two videos at the same moment. Only one of them is asked for the time, and the other follows. */
function Player({ under, top }: Both) {
  const [playing, setPlaying] = useState(false), [now, setNow] = useState(0), [length, setLength] = useState(0), [problem, setProblem] = useState(false);
  const pair = () => [top.current, under.current] as [HTMLVideoElement, HTMLVideoElement], go = (t: number) => { for (const v of pair()) v.currentTime = t; setNow(t); };
  useEffect(() => {
    const [a, b] = pair(); if (!a || !b) return; const known = () => { setLength(Math.min(a.duration, b.duration) || 0); if (!a.currentTime) go(0.001); }, wrong = () => setProblem(true), end = () => { a.pause(); b.pause(); setPlaying(false); };
    const step = () => { setNow(a.currentTime); if (!a.paused && Math.abs(a.currentTime - b.currentTime) > 0.08) b.currentTime = a.currentTime; };
    if (a.error || b.error) wrong(); if (a.readyState && b.readyState) known();
    const all: [HTMLVideoElement, string, () => void][] = [[a, 'loadedmetadata', known], [b, 'loadedmetadata', known], [a, 'error', wrong], [b, 'error', wrong], [a, 'timeupdate', step], [a, 'ended', end]]; for (const [v, e, f] of all) v.addEventListener(e, f);
    return () => { for (const [v, e, f] of all) v.removeEventListener(e, f); for (const v of [a, b]) v.pause(); };
  }, []);
  const toggle = async () => { const [a, b] = pair(); if (playing) { a.pause(); b.pause(); b.currentTime = a.currentTime; setPlaying(false); return; } if (a.ended || a.currentTime >= length - 0.05) go(0); b.currentTime = a.currentTime; try { await Promise.all([a.play(), b.play()]); setPlaying(true); } catch { setPlaying(false); } };
  if (problem) return <p class="problem" role="alert">{text.cannotPlay}</p>;
  return <div class="taps player"><button type="button" onClick={toggle} disabled={!length}>{playing ? text.pause : text.play}</button><input class="slide" type="range" min="0" max={length || 1} step="0.01" value={now} aria-label={text.moment} aria-valuetext={text.length(now)} onInput={(e) => { const [a, b] = pair(); a.pause(); b.pause(); setPlaying(false); go(Number(e.currentTarget.value)); }} /><span>{text.length(now)}</span></div>;
}
