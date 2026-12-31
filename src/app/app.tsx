import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Facts } from '../core/inspect.ts';
import { groupOf, readKnobs } from '../testpage/knobs.ts';
import { canShare, ios, once, save, share } from './device.ts';
import type { Options } from '../engines/types.ts';
import { Compare } from './compare.tsx';
import { tidy } from '../jobs/run.ts';
import { familyOf, type Family } from './plan.ts';
import { add, closedDuring, list, lookAgain, remove, resultFile, start, stop, subscribe, unlock, type Item } from './queue.ts';
import { Foot, Report } from './foot.tsx';
import { register, sharedFiles, wasShared } from './offline.ts';
import { Row } from './row.tsx';
import { Settings, readSettings, type Choice } from './settings.tsx';
import { text } from './text.ts';
import { zipFiles } from './zip.ts';

const useItems = () => { const [items, set] = useState(list); useEffect(() => subscribe(() => set(list())), []); return items; };
const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');

/** What the page itself says, written when the site was built: its heading, the types it is for, and the words below the tool. */
export interface Around { title: string; accept?: string; about: HTMLElement | null; home: boolean }

export function App({ around }: { around: Around }) {
  const items = useItems(), [choice, setChoice] = useState<Choice>(readSettings), [over, setOver] = useState(false), [said, say] = useState(''), [problem, setProblem] = useState('');
  const [compared, setCompared] = useState<number>(), [reporting, setReporting] = useState(false), [zipping, setZipping] = useState(false), [update, setUpdate] = useState<{ go: () => void }>(), [online, setOnline] = useState(false), [lost, setLost] = useState(false);
  const input = useRef<HTMLInputElement>(null), bar = useRef<HTMLDivElement>(null);

  const bring = (files: FileList | File[] | null | undefined) => { const f = [...(files ?? [])]; if (f.length) { add(f); say(text.added(f.length)); } };
  useEffect(() => {
    let depth = 0; const on = <K extends keyof DocumentEventMap>(t: K, f: (e: DocumentEventMap[K]) => void) => { document.addEventListener(t, f); return () => document.removeEventListener(t, f); };
    const off = [
      on('dragenter', (e) => { if (hasFiles(e)) { depth++; setOver(true); } }), on('dragleave', (e) => { if (hasFiles(e) && --depth <= 0) { depth = 0; setOver(false); } }),
      on('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); }), on('drop', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; setOver(false); bring(e.dataTransfer!.files); }),
      on('paste', (e) => bring(e.clipboardData?.files)),
    ];
    return () => off.forEach((f) => f());
  }, []);
  // With nothing on the page yet, a new version can take over without anyone noticing.
  useEffect(tidy, []);
  // Shared files are fetched first, because a new version taking over would lose them.
  useEffect(() => { void (async () => { if (wasShared) { const files = await sharedFiles(); if (files.length) { bring(files); say(text.sharedIn(files.length)); } else setLost(true); } setOnline(await register(() => !list().length, (go) => setUpdate({ go }))); })(); }, []);

  /** The words that came with the page move in here, once. */
  const words = useCallback((e: HTMLElement | null) => { if (e && around.about) e.append(around.about); }, []);
  const usable = items.filter((i) => i.facts && i.status !== 'refused'), locked = items.filter((i) => i.status === 'locked').length, busy = items.filter((i) => i.status === 'working' || i.status === 'waiting'), done = items.filter((i) => i.status === 'done');
  const kinds = [...new Set(usable.map((i) => i.facts!.kind))], looking = items.some((i) => i.status === 'looking');
  const results = done.map(resultFile).filter((f) => !!f), saved = done.reduce((n, i) => n + i.file.size - (i.outcome!.result!.output?.size ?? i.file.size), 0), left = done.reduce((n, i) => n + (i.outcome!.result!.output?.size ?? i.file.size), 0);

  const options = (f: Facts): Options => {
    const removePrivate = choice.removePrivate || undefined, toVideo = (f.kind === 'gif' && choice.gifToVideo && choice.mode !== 'exact' && 'VideoEncoder' in window) || undefined;
    if (choice.mode === 'limit') return { mode: choice.mode, limitBytes: choice.limits[familyOf(f.kind)]!, removePrivate, toVideo };
    if (choice.mode === 'custom') { const g = groupOf(f.kind); return { mode: choice.mode, knobs: g ? readKnobs(g) : {}, removePrivate, toVideo }; }
    return { mode: choice.mode, removePrivate, toVideo };
  };
  // What is left to do: files not done yet, and those that were done, or failed, with other settings than the ones chosen now.
  const changed = (i: Item) => { const { password: _, ...was } = i.options ?? ({} as Options); return JSON.stringify(was) !== JSON.stringify(options(i.facts!)); };
  const fresh = usable.filter((i) => i.status === 'ready' || i.status === 'stopped'), pending = [...fresh, ...usable.filter((i) => (i.status === 'done' || i.status === 'failed') && changed(i))], failed = usable.filter((i) => i.status === 'failed'), target = pending.length ? pending : failed.length ? failed : usable;
  const ready = (which: Item[]) => {
    const wrong = choice.mode === 'limit' && which.map((i) => familyOf(i.facts!.kind)).find((f) => !choice.limits[f]);
    if (wrong) { setProblem(text.badLimit); document.getElementById(`limit-${wrong satisfies Family}`)?.focus(); return false; }
    setProblem(''); return true;
  };
  const go = (which: Item[]) => { if (ready(which)) start(which.map((i) => i.id), options); };
  const saveAll = async () => { setZipping(true); try { save(await zipFiles(results), 'compress-zone.zip'); } catch (e) { setProblem((e as Error).message); } setZipping(false); };
  // The summary is read out by screen readers when a batch ends, and when files come in.
  const wasBusy = useRef(false); useEffect(() => { if (busy.length) { wasBusy.current = true; say(text.progress(done.length, done.length + busy.length)); } else if (wasBusy.current) { wasBusy.current = false; say(text.finished(saved, left, locked, items.filter((i) => i.status === 'failed').length)); } }, [busy.length, done.length]);

  // So are files that cannot be compressed, and the ZIPs offered for them: their rows only show it.
  const refused = items.filter((i) => i.status === 'refused').length, zips = items.filter((i) => i.zip instanceof File).length, told = useRef({ refused: 0, zips: 0 });
  useEffect(() => { if (looking) return; const t = told.current, more = refused > t.refused, zip = zips > t.zips; told.current = { refused, zips }; if (more || zip) say([more && text.cannot(refused), zip && text.zip.ready(zips)].filter(Boolean).join(' ')); }, [looking, refused, zips]);

  // A button that had the focus and is gone leaves it on the summary, never on a button that does something else.
  const status = useRef<HTMLParagraphElement>(null), held = !!bar.current?.contains(document.activeElement);
  useLayoutEffect(() => { if (held && !bar.current?.contains(document.activeElement) && items.length) status.current?.focus({ preventScroll: true }); }, [!busy.length]);

  const shown = compared === undefined ? undefined : items.find((i) => i.id === compared);
  return <>
    <header class={`zone${items.length ? ' pressed' : ''}${over ? ' over' : ''}`}>
      <p class="brand">{around.home ? 'Compress Zone' : <a href={import.meta.env.BASE_URL}>Compress Zone</a>}</p>
      <h1>{around.title}</h1>
      <div class="pick">
        <label class="button big">{items.length ? text.addMore : text.choose}<input ref={input} id="pick" type="file" multiple accept={around.accept ?? 'image/jpeg,image/png,image/webp,image/gif,application/pdf,video/mp4,video/quicktime,video/webm,.mov,.mp4,.webm'} onChange={(e) => { bring(e.currentTarget.files); e.currentTarget.value = ''; }} /></label>
        <span class="drop">{text.drop}</span>
      </div>
      <p class="promise">{text.privacy} <span>{text.types}</span></p>
    </header>
    <main class={items.length ? 'busy' : ''}>
      {closedDuring && !items.length && <p class="notice">{text.crashed(closedDuring)}</p>}
      {lost && !items.length && <p class="notice" role="alert">{text.sharedLost}</p>}
      {update && <p class="notice" role="status">{text.update} {items.length > 0 && text.updateLoses} <button class="link" onClick={update.go}>{text.updateNow}</button></p>}
      {ios && <p class="hint">{text.iosHint}</p>}
      <div hidden={!!items.length} ref={words} />
      <div class="bench" hidden={!items.length}>
        <Settings choice={choice} change={(c) => { setChoice(c); setProblem(''); }} kinds={kinds} />
        <section class="files" aria-label="Files">
          <div class="bar" ref={bar}>
            {busy.length ? <button key="stop" class="button plain" onClick={once(() => stop())}>{text.stopAll}</button>
              : (looking || usable.length > 0) && <button key="start" id="start" class="button" disabled={!target.length || looking} onClick={once(() => go(target))}>{looking ? text.looking : target.some((i) => i.status !== 'done') || !usable.length ? text.start(target.length) : text.again(target.length)}</button>}
            {results.length > 1 && !busy.length && <button class="button plain" id="save-all" disabled={zipping} onClick={saveAll}>{zipping ? text.zipping : text.saveAll(results.length)}</button>}
            {results.length > 1 && !busy.length && canShare(results) && <button class="button plain" onClick={() => share(results)}>{text.shareAll}</button>}
            {!busy.length && <button class="link" id="clear" onClick={once(() => { remove(items.map((i) => i.id)); input.current?.focus(); })}>{text.clear}</button>}
          </div>
          <p class="status" role="status" id="status" tabIndex={-1} ref={status}>{said}</p>
          {problem && <p class="problem" role="alert">{problem}</p>}
          <ol class="rows">{items.map((i) => <Row key={i.id} item={i} mode={choice.mode} cleaning={choice.removePrivate} retry={() => (i.facts ? go([i]) : lookAgain(i.id))} compare={() => setCompared(i.id)} open={(password) => ready([i]) && (unlock(i.id, password, options), true)} />)}</ol>
        </section>
      </div>
    </main>
    <Foot offline={online} report={() => setReporting(true)} />
    {shown && <Compare item={shown} close={() => setCompared(undefined)} />}
    {reporting && <Report items={items} close={() => setReporting(false)} />}
  </>;
}
