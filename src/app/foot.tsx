import { useEffect, useState } from 'preact/hooks';
import { cores, phone } from './device.ts';
import { Dialog } from './dialog.tsx';
import { download, offlineState, type OfflineState } from './offline.ts';
import type { Item } from './queue.ts';
import { text } from './text.ts';

declare const COMMIT: string;
const REPOSITORY = 'https://github.com/Tien-Lam/compress-zone';
type InstallEvent = Event & { prompt(): Promise<unknown> };

export function Foot({ offline, report }: { offline: boolean; report(): void }) {
  const [state, setState] = useState<OfflineState>(), [share, setShare] = useState<number>(), [failed, setFailed] = useState(false), [install, setInstall] = useState<InstallEvent>();
  useEffect(() => { if (offline) void offlineState().then(setState); }, [offline]);
  useEffect(() => { const f = (e: Event) => { e.preventDefault(); setInstall(e as InstallEvent); }; addEventListener('beforeinstallprompt', f); return () => removeEventListener('beforeinstallprompt', f); }, []);
  const get = async () => { setFailed(false); setShare(0); const s = await download(setShare); setShare(undefined); setFailed(!s?.ready); if (s) setState(s); };
  return <footer>
    {state && <p class="offline" id="offline" role="status">{state.ready ? text.offline.ready : share !== undefined ? text.offline.getting(Math.round(share * 100)) : <button class="button plain small" onClick={get}>{state.wanted && !failed ? text.offline.lost(state.bytes) : text.offline.get(state.bytes)}</button>}{failed && share === undefined && <span class="problem"> {text.offline.failed}</span>}</p>}
    {install && <p><button class="button plain small" onClick={() => { void install.prompt(); setInstall(undefined); }}>{text.install}</button></p>}
    <nav aria-label="About">
      <a href={`${REPOSITORY}/tree/${COMMIT}`} target="_blank" rel="noopener">{text.source}</a><a href={`${import.meta.env.BASE_URL}licences.txt`} target="_blank" rel="noopener">{text.licences}</a><a href={`${import.meta.env.BASE_URL}test/`}>{text.testPage}</a><button class="link" onClick={report}>{text.report}</button>
    </nav>
  </footer>;
}

/** What helps to find a fault, without anything that says whose files these are. */
const technical = (items: Item[]) => [
  `Version: ${COMMIT.slice(0, 12)}`, `Browser: ${navigator.userAgent}`, `Screen: ${screen.width} x ${screen.height} at ${devicePixelRatio}`, `Cores: ${cores}${phone ? ', phone' : ''}`,
  ...items.map((i, n) => { const f = i.facts, o = i.outcome, r = o?.result; return `File ${n + 1}: ${[f?.kind ?? 'not read', `${i.file.size} bytes`, f?.width && `${f.width} x ${f.height}`, f?.frames && `${f.frames} frames`, i.status, i.options && `mode ${i.options.mode}${i.options.limitBytes ? ` ${i.options.limitBytes}` : ''}${i.options.knobs ? ` ${JSON.stringify(i.options.knobs)}` : ''}${i.options.removePrivate ? ', private data removed' : ''}`, r && `${r.badge}, ${r.output?.size ?? 'no'} bytes out`, r?.score !== undefined && `score ${r.score.toFixed(1)}`, r?.reason ?? i.why, o?.what, o && `${o.ms} ms`, o && `${Math.round(o.memory / 1e6)} MB`].filter(Boolean).join('; ')}`; }),
].join('\n');
export function Report({ items, close }: { items: Item[]; close(): void }) {
  const [copied, setCopied] = useState(false), said = technical(items);
  return <Dialog title={text.reportTitle} name="report" close={close}>
    <p>{text.reportSays}</p><textarea readOnly rows={8} aria-label={text.reportTitle} value={said} onFocus={(e) => e.currentTarget.select()} />
    <p class="taps"><button class="button" onClick={async () => { try { await navigator.clipboard.writeText(said); setCopied(true); } catch { (document.querySelector('.report textarea') as HTMLTextAreaElement).select(); setCopied(document.execCommand('copy')); } }}>{copied ? text.copied : text.copy}</button><a class="button plain" href={`${REPOSITORY}/issues/new`} target="_blank" rel="noopener noreferrer">{text.openReport}</a></p><p class="hint">{text.reportNote}</p>
  </Dialog>;
}
