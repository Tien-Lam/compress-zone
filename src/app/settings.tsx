import { useEffect, useRef, useState } from 'preact/hooks';
import type { Kind } from '../core/inspect.ts';
import type { Mode } from '../engines/types.ts';
import { settings, KB, MB } from '../settings.ts';
import { groupOf, showKnobs } from '../testpage/knobs.ts';
import { familyOf, readLimit, type Family } from './plan.ts';
import { size, text } from './text.ts';

export interface Choice { mode: Mode; limits: Partial<Record<Family, number>>; removePrivate: boolean; gifToVideo: boolean }
const KEY = 'settings', usual: Choice = { mode: 'recommended', limits: { picture: 200 * KB, gif: 5 * MB, pdf: 1 * MB, video: 10 * MB }, removePrivate: false, gifToVideo: false };
/** The last used settings, if this browser kept them. */
export function readSettings(): Choice {
  try { const s = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Choice>, n = (v: unknown, d: number) => (typeof v === 'number' && v > 0 ? v : d); return { mode: text.modeOrder.includes(s.mode!) && s.mode !== 'custom' ? s.mode! : usual.mode, limits: { picture: n(s.limits?.picture, 200 * KB), gif: n(s.limits?.gif, 5 * MB), pdf: n(s.limits?.pdf, 1 * MB), video: n(s.limits?.video, 10 * MB) }, removePrivate: s.removePrivate === true, gifToVideo: s.gifToVideo === true }; } catch { return usual; }
}

export function Settings({ choice, change, kinds }: { choice: Choice; change(c: Choice): void; kinds: Kind[] }) {
  const effects = [...new Set(kinds.map(groupOf))].map((g) => (g ? (text.effect as Record<string, string>)[g] : undefined)).filter(Boolean), families = (['picture', 'gif', 'pdf', 'video'] as Family[]).filter((f) => kinds.some((k) => familyOf(k) === f));
  // Only what the person changed is kept, not what a page starts with.
  const first = useRef(choice); useEffect(() => { if (choice === first.current) return; try { localStorage.setItem(KEY, JSON.stringify(choice)); } catch { /* not allowed here */ } }, [choice]);
  useEffect(() => showKnobs(kinds), [kinds.join()]);
  return <section class="settings" aria-label={text.settings}>
    <fieldset><legend>{text.settings}</legend>
      {text.modeOrder.map((m) => <div class="mode" key={m}>
        <label><input type="radio" name="mode" value={m} checked={choice.mode === m} onChange={() => change({ ...choice, mode: m })} /><span><b>{text.modes[m].name}</b><small>{text.modes[m].says}</small></span></label>
        {m === 'recommended' && choice.mode === m && effects.length > 0 && <ul class="effects">{effects.map((e) => <li>{e}</li>)}</ul>}
        {m === 'limit' && choice.mode === m && families.map((f) => <Limit key={f} family={f} value={choice.limits[f]} change={(v) => change({ ...choice, limits: { ...choice.limits, [f]: v } })} />)}
        {/* The settings by hand are shared with the test page, which builds them without Preact. */}
        {m === 'custom' && <div id="knobs" hidden={choice.mode !== m} />}
      </div>)}
    </fieldset>
    {kinds.includes('gif') && choice.mode !== 'exact' && 'VideoEncoder' in window && <label class="check"><input type="checkbox" id="gif-video" checked={choice.gifToVideo} onChange={(e) => change({ ...choice, gifToVideo: e.currentTarget.checked })} /><span>{text.gifToVideo}<small>{text.gifToVideoHint}</small></span></label>}
    <label class="check"><input type="checkbox" id="private" checked={choice.removePrivate} onChange={(e) => change({ ...choice, removePrivate: e.currentTarget.checked })} /><span>{text.removePrivate}<small>{text.removePrivateHint}</small></span></label>
  </section>;
}

function Limit({ family, value, change }: { family: Family; value?: number; change(v?: number): void }) {
  const taps = settings.sizeLimit.oneTap[family === 'picture' ? 'image' : family], own = value !== undefined && !taps.includes(value), [unit, setUnit] = useState(value && value >= MB ? MB : family === 'picture' ? KB : MB), [typed, setTyped] = useState(own ? String(value! / unit) : ''), id = `limit-${family}`;
  return <div class="limit" role="group" aria-labelledby={`${id}-name`}>
    <p id={`${id}-name`}>{text.limitFor[family]}</p>
    <div class="taps">{taps.map((t) => <button type="button" aria-pressed={!typed && value === t} onClick={() => { setTyped(''); change(t); }}>{size(t).replace('.0', '')}</button>)}</div>
    <div class="other"><label for={id}>{text.otherSize}</label><input id={id} inputMode="decimal" autocomplete="off" value={typed} onInput={(e) => { setTyped(e.currentTarget.value); change(readLimit(e.currentTarget.value, unit)); }} />
      <select aria-label={text.unit} value={unit} onChange={(e) => { const u = Number(e.currentTarget.value); setUnit(u); if (typed) change(readLimit(typed, u)); }}><option value={KB}>KB</option><option value={MB}>MB</option></select></div>
  </div>;
}
