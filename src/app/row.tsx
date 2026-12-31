import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Kind } from '../core/inspect.ts';
import { settings } from '../settings.ts';
import { tellKnobs } from '../testpage/knobs.ts';
import { canShare, once, phone, save, share } from './device.ts';
import { familyOf, notes } from './plan.ts';
import { remove, resultFile, stop, type Item } from './queue.ts';
import { size, text } from './text.ts';

const TYPE: Partial<Record<Kind, string>> = { jpeg: 'JPEG', png: 'PNG', webp: 'WebP', gif: 'GIF', pdf: 'PDF', heic: 'HEIC' };
function Picture({ item }: { item: Item }) {
  const c = useRef<HTMLCanvasElement>(null), p = item.picture;
  useEffect(() => { if (p && c.current) { c.current.width = p.width; c.current.height = p.height; c.current.getContext('2d')!.drawImage(p, 0, 0); } }, [p]);
  return p ? <canvas ref={c} class="thumb" aria-hidden="true" /> : <span class="thumb none" aria-hidden="true">{item.facts ? TYPE[item.facts.kind] : ''}</span>;
}
function Clock({ from }: { from: number }) { const [now, set] = useState(performance.now()); useEffect(() => { const t = setInterval(() => set(performance.now()), 1000); return () => clearInterval(t); }, []); const s = Math.max(0, Math.floor((now - from) / 1000)); return s > 2 ? <span class="clock"> {text.seconds(s)}</span> : null; }

export function Row({ item, limited, cleaning, retry, compare }: { item: Item; limited: boolean; cleaning: boolean; retry(): void; compare(): void }) {
  const { file, facts: f, status } = item, r = item.outcome?.result, ready = status === 'ready' || status === 'stopped' || status === 'failed';
  const say = (what: string) => ({ 'aria-label': text.forFile(what, file.name) }), out = status === 'done' ? resultFile(item) : undefined;
  // When a button goes away while it has the focus, the focus moves to the file's name, not to a button that does something else.
  const name = useRef<HTMLHeadingElement>(null), acts = useRef<HTMLDivElement>(null), held = !!acts.current?.contains(document.activeElement);
  useLayoutEffect(() => { if (held && !acts.current?.contains(document.activeElement)) name.current?.focus({ preventScroll: true }); }, [status]);
  const leave = () => { const li = name.current!.closest('li')!, near = (li.nextElementSibling ?? li.previousElementSibling)?.querySelector('h2') ?? document.getElementById('pick'); remove([item.id]); near?.focus(); };
  const kept = f?.location && !(r && item.outcome!.options.removePrivate);
  return <li class={`row ${status}`} data-status={status}>
    <Picture item={item} />
    <div class="what">
      <h2 title={file.name} ref={name} tabIndex={-1}>{file.name}</h2>
      <p class="facts">{[size(file.size), f && TYPE[f.kind], f?.width && `${f.width} x ${f.height}`, f && (f.frames ?? 0) > 1 && text.frames(f.frames!)].filter(Boolean).join(', ')}{kept && <span class="place">{text.hasLocation}</span>}</p>
      {status === 'looking' && <p>{text.looking}</p>}
      {status === 'refused' && <p class="problem">{item.why}</p>}
      {status === 'waiting' && <p>{text.waiting}</p>}
      {status === 'stopped' && <p>{text.stopped}</p>}
      {status === 'failed' && <p class="problem">{item.why}</p>}
      {ready && f && notes(f, limited).map((n) => <p class="note">{n}</p>)}
      {status === 'working' && <><p class="now">{item.progress ?? text.working}<Clock from={item.began!} /></p><div class="press" role="progressbar" aria-label={text.forFile(text.working, file.name)}><i /></div></>}
      {r && status === 'done' && <>{cleaning && !item.outcome!.options.removePrivate && <p class="problem">{text.beforeRemoval}</p>}<Result item={item} /></>}
    </div>
    <div class="acts" ref={acts}>
      {out && r && <>
        {canShare([out]) ? <><button class="button small" {...say(text.share)} onClick={() => share([out])}>{text.share}</button><button class="button plain small" {...say(text.save)} onClick={() => save(out, out.name)}>{text.save}</button></> : r.output && <button class="button small save" {...say(text.save)} onClick={() => save(out, out.name)}>{text.save}</button>}
        {r.output && r.badge !== 'No change' && (f!.width! * f!.height! <= (phone ? settings.app.phone.maxComparePixels : settings.app.maxComparePixels) ? <button class="button plain small" {...say(text.compare)} onClick={compare}>{text.compare}</button> : <p class="hint">{text.compareTooBig}</p>)}
      </>}
      {(status === 'failed' || status === 'stopped') && <button key="retry" class="button plain small" {...say(text.retry)} onClick={once(retry)}>{text.retry}</button>}
      {status === 'working' || status === 'waiting' ? <button key="stop" class="link" {...say(text.stop)} onClick={once(() => stop([item.id]))}>{text.stop}</button> : <button key="remove" class="link" {...say(text.remove)} onClick={once(leave)}>{text.remove}</button>}
    </div>
  </li>;
}

function Result({ item }: { item: Item }) {
  const { file, facts: f, outcome: o } = item, r = o!.result!, after = r.output?.size ?? file.size, percent = Math.round(100 - (100 * after) / file.size), limit = o!.options.limitBytes, family = familyOf(f!.kind);
  const d = r.detail as { reducedFrom?: string; fewerFrames?: string; leftOut?: string[] }, bar = useRef<HTMLElement>(null);
  useEffect(() => { bar.current?.style.setProperty('--left', String(after / file.size)); }, [after]);
  const lines = [
    limit && (r.missed ? (r.output ? text.over(after, limit) : text.overKept(limit)) + ' ' + text.tipOver[family] : r.output && text.fits(after, limit)),
    r.reason && !r.missed && `${r.reason}.`, r.badge === 'Original kept' && !limit && f!.kind !== 'png' && text.tipSmaller,
    d.reducedFrom && text.reduced(d.reducedFrom, `${r.width} x ${r.height}`), d.fewerFrames, d.leftOut?.length && text.leftOut(d.leftOut),
    o!.options.removePrivate && text.removed,
  ].filter(Boolean);
  return <div class="result">
    <p class="sum"><strong>{percent > 0 ? text.smaller(percent) : r.output ? text.fromTo(file.size, after) : text.same}</strong>{percent > 0 && <span>{text.fromTo(file.size, after)}</span>}</p>
    <div class="squash" aria-hidden="true"><i ref={bar} /></div>
    <p class={`badge ${r.badge === 'Visible quality loss' || r.missed ? 'warn' : r.badge === 'Original kept' ? 'kept' : ''}`} data-badge={r.badge}>{r.badge}</p>
    {lines.map((l) => <p class="line">{l}</p>)}
    <details><summary>{text.details}</summary><p>{text.badge[r.badge]}</p>{r.score !== undefined && <p>{text.score(r.score)}</p>}{tellKnobs(o!.options) && <p>{text.settingsUsed(tellKnobs(o!.options)!)}</p>}{r.exactSize && r.badge !== 'No change' && <p>{text.noChangeSize(r.exactSize)}</p>}<p>{text.took(o!.ms / 1000)}</p></details>
  </div>;
}
