import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Kind } from '../core/inspect.ts';
import type { Mode } from '../engines/types.ts';
import { settings } from '../settings.ts';
import { tellKnobs } from '../testpage/knobs.ts';
import { canShare, firefox, once, phone, save, share } from './device.ts';
import { familyOf, isVideo, notes, seen } from './plan.ts';
import { remove, resultFile, stop, type Item } from './queue.ts';
import { size, text } from './text.ts';

const TYPE: Partial<Record<Kind, string>> = { jpeg: 'JPEG', png: 'PNG', webp: 'WebP', gif: 'GIF', pdf: 'PDF', heic: 'HEIC', mp4: 'MP4', mov: 'MOV', webm: 'WebM', mkv: 'MKV' };
function Picture({ item }: { item: Item }) {
  const c = useRef<HTMLCanvasElement>(null), p = item.picture;
  useEffect(() => { if (p && c.current) { c.current.width = p.width; c.current.height = p.height; c.current.getContext('2d')!.drawImage(p, 0, 0); } }, [p]);
  return p ? <canvas ref={c} class="thumb" aria-hidden="true" /> : <span class="thumb none" aria-hidden="true">{item.facts ? TYPE[item.facts.kind] : ''}</span>;
}
function Clock({ from }: { from: number }) { const [now, set] = useState(performance.now()); useEffect(() => { const t = setInterval(() => set(performance.now()), 1000); return () => clearInterval(t); }, []); const s = Math.max(0, Math.floor((now - from) / 1000)); return s > 2 ? <span class="clock"> {text.seconds(s)}</span> : null; }

export function Row({ item, mode, cleaning, retry, compare, open }: { item: Item; mode: Mode; cleaning: boolean; retry(): void; compare(): void; open(password: string): boolean }) {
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
      <p class="facts">{[size(file.size), f && TYPE[f.kind], f?.width && seen(f), f && !isVideo(f.kind) && (f.frames ?? 0) > 1 && text.frames(f.frames!), f?.duration && isVideo(f.kind) && text.length(f.duration)].filter(Boolean).join(', ')}{kept && <span class="place">{text.hasLocation}</span>}</p>
      {status === 'looking' && <p>{text.looking}</p>}
      {status === 'refused' && <p class="problem">{item.why}</p>}
      {status === 'refused' && item.zip && <p class="line">{item.zip === 'trying' ? text.zip.trying : item.zip === 'useless' ? text.zip.useless : <>{text.zip.offer(file.size, item.zip.size)}{cleaning && ` ${text.zip.keepsData}`}</>}</p>}
      {status === 'waiting' && <p>{text.waiting}</p>}
      {status === 'stopped' && <p>{text.stopped}</p>}
      {status === 'failed' && <p class="problem">{item.why}</p>}
      {status === 'locked' && <Unlock item={item} open={(p) => { if (open(p)) name.current?.focus({ preventScroll: true }); }} name={name} />}
      {ready && f && notes(f, mode, firefox, phone).map((n) => <p class="note">{n}</p>)}
      {status === 'working' && <><p class="now">{item.progress ?? text.working}<Clock from={item.began!} /></p><div class="press" role="progressbar" aria-label={text.forFile(text.working, file.name)}><i /></div></>}
      {r && status === 'done' && <>{cleaning && !item.outcome!.options.removePrivate && <p class="problem">{text.beforeRemoval}</p>}<Result item={item} /></>}
    </div>
    <div class="acts" ref={acts}>
      {out && r && <>
        {canShare([out]) ? <><button class="button small" {...say(text.share)} onClick={() => share([out])}>{text.share}</button><button class="button plain small" {...say(text.save)} onClick={() => save(out, out.name)}>{text.save}</button></> : r.output && <button class="button small save" {...say(text.save)} onClick={() => save(out, out.name)}>{text.save}</button>}
        {r.output && r.badge !== 'No change' && ((f!.width ?? 0) * (f!.height ?? 0) <= (phone ? settings.app.phone.maxComparePixels : settings.app.maxComparePixels) ? <button class="button plain small" {...say(text.compare)} onClick={compare}>{text.compare}</button> : <p class="hint">{text.compareTooBig}</p>)}
      </>}
      {item.zip instanceof File && <button class="button small zip" {...say(text.zip.save)} onClick={() => { const z = item.zip as File; if (canShare([z])) void share([z]); else save(z, z.name); }}>{text.zip.save}</button>}
      {(status === 'failed' || status === 'stopped') && <button key="retry" class="button plain small" {...say(text.retry)} onClick={once(retry)}>{text.retry}</button>}
      {status === 'working' || status === 'waiting' ? <button key="stop" class="link" {...say(text.stop)} onClick={once(() => stop([item.id]))}>{text.stop}</button> : <button key="remove" class="link" {...say(text.remove)} onClick={once(leave)}>{text.remove}</button>}
    </div>
  </li>;
}

/** Asks for the password of a PDF. It goes to the worker that opens the file and nowhere else. */
function Unlock({ item, open, name }: { item: Item; open(password: string): void; name: { current: HTMLHeadingElement | null } }) {
  const [typed, setTyped] = useState(''), id = `password-${item.id}`, field = useRef<HTMLInputElement>(null);
  // Back to the field after a wrong password, unless the person has moved on. Together with the message, not a moment after it.
  useLayoutEffect(() => { if (item.password && document.activeElement === name.current) field.current?.focus(); }, []);
  return <form class="unlock" onSubmit={(e) => { e.preventDefault(); if (typed) open(typed); }}>
    <p id={`${id}-why`} class={item.password ? 'problem' : ''} role={item.password ? 'alert' : undefined}>{item.why}.</p>
    <label for={id}>{text.password}</label><input ref={field} id={id} class="field" type="password" aria-label={text.forFile(text.password, item.file.name)} autocomplete="off" aria-describedby={`${id}-why`} value={typed} onInput={(e) => setTyped(e.currentTarget.value)} /><button class="button small" aria-label={text.forFile(text.unlock, item.file.name)} disabled={!typed}>{text.unlock}</button>
  </form>;
}

function Result({ item }: { item: Item }) {
  const { file, facts: f, outcome: o } = item, r = o!.result!, after = r.output?.size ?? file.size, percent = Math.round(100 - (100 * after) / file.size), limit = o!.options.limitBytes, family = familyOf(f!.kind);
  const d = r.detail as { reducedFrom?: string; fewerFrames?: string; leftOut?: string[]; pictures?: number; attachmentsKept?: boolean; repacked?: { fonts: number }; converted?: string; codecChanged?: string; cannot?: boolean; facts?: { signed?: boolean } }, pdf = f!.kind === 'pdf', bar = useRef<HTMLElement>(null);
  useEffect(() => { bar.current?.style.setProperty('--left', String(after / file.size)); }, [after]);
  // A reason of its own explains more than advice that could not help.
  const own = r.reason?.replace(/^Could not get under your limit(\. )?/, ''), kept = !r.output && own && `${own}.`;
  const lines = [
    limit && (r.missed ? (r.output ? text.over(after, limit) : text.overKept(limit)) + ' ' + (kept || text.tipOver[family]) : r.output && text.fits(after, limit)),
    r.reason && !r.missed && `${r.reason}.`, r.badge === 'Original kept' && !limit && !d.cannot && !(isVideo(f!.kind) && o!.options.mode === 'exact') && f!.kind !== 'png' && !(pdf && !d.pictures) && text.tipSmaller,
    d.converted && text.converted, r.output && r.badge !== 'No change' && d.codecChanged && text.codecChanged, d.reducedFrom && text.reduced(seen(f!, d.reducedFrom), seen(f!, `${r.width} x ${r.height}`)), d.fewerFrames, d.leftOut?.length && text.leftOut(d.leftOut),
    pdf && r.output && !!d.repacked?.fonts && text.fontParts, pdf && r.output && o!.options.password && text.stillLocked,
    after > file.size && text.grew, o!.options.removePrivate && (pdf ? text.removedPdf : text.removed), d.attachmentsKept && text.attachmentsKept,
  ].filter(Boolean);
  return <div class="result">
    <p class="sum"><strong>{percent > 0 ? text.smaller(percent) : r.output ? text.fromTo(file.size, after) : text.same}</strong>{percent > 0 && <span>{text.fromTo(file.size, after)}</span>}</p>
    <div class="squash" aria-hidden="true"><i ref={bar} /></div>
    <p class={`badge ${r.badge === 'Visible quality loss' || r.missed ? 'warn' : r.badge === 'Original kept' ? 'kept' : ''}`} data-badge={r.badge}>{r.badge}</p>
    {lines.map((l) => <p class="line">{l}</p>)}
    <details><summary>{text.details}</summary><p>{pdf && r.badge === 'No change' ? text.sameLook : text.badge[r.badge]}</p>{r.score !== undefined && <p>{r.p10 !== undefined ? text.scoreVideo(r.score, r.p10) : text.score(r.score)}</p>}{tellKnobs(o!.options) && <p>{text.settingsUsed(tellKnobs(o!.options)!)}</p>}{r.exactSize && r.badge !== 'No change' && <p>{text.noChangeSize(r.exactSize)}</p>}<p>{text.took(o!.ms / 1000)}</p></details>
  </div>;
}
