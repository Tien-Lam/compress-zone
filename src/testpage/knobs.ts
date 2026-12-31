import type { Kind } from '../core/inspect.ts';
import type { Knobs, Options } from '../engines/types.ts';
import { settings } from '../settings.ts';

/** The settings a person can change by hand, per type of file. The first choice of every menu, and the marked place on every slider, is what Recommended does. */
export type Group = 'photo' | 'png' | 'webp' | 'gif' | 'pdf' | 'video';
type Choice = [label: string, value: Knobs[keyof Knobs]];
type Knob = { key: keyof Knobs; label: string; hint?: string } & ({ from: number; to: number; usual: number } | { choices: Choice[] });

const sides = (...n: number[]): Choice[] => [['As in the original', undefined], ...n.map((v): Choice => [`${v} pixels`, v])];
const colours = (usual: string, ...n: number[]): Choice[] => [[usual, undefined], ...n.map((v): Choice => [`${v} colours`, v])];
const quality = (usual: number, hint?: string, label = 'Quality to keep'): Knob => ({ key: 'quality', label, from: 30, to: 95, usual, hint });
const { target, badge, pdf } = settings;

export const groups: Record<Group, { title: string; knobs: Knob[] }> = {
  photo: { title: 'Photos (JPEG)', knobs: [
    quality(target.image),
    { key: 'longSide', label: 'Longest side, at most', choices: sides(4000, 3000, 2560, 1920, 1600, 1280, 1024, 800) },
    { key: 'colourDetail', label: 'Colour detail', choices: [['As in the original', undefined], ['Full', 'full'], ['Halved, smaller', 'half']] },
    { key: 'extras', label: 'Hidden extras', hint: 'Previews, private camera data, the HDR layer and the clip of a motion photo. The date, camera and location stay in the file.', choices: [['Keep', undefined], ['Leave out', false]] },
  ] },
  png: { title: 'PNG and screenshots', knobs: [
    quality(target.image, 'Not used when you pick a number of colours.'),
    { key: 'colours', label: 'Colours', choices: colours('Fewest that keep the quality', 256, 128, 64, 32, 16, 8) },
    { key: 'dither', label: 'Gradients', choices: [['Smoothed with fine dots', undefined], ['Flat bands, smaller', false]] },
    { key: 'longSide', label: 'Longest side, at most', choices: sides(2560, 1920, 1600, 1280, 1024, 800, 512) },
  ] },
  webp: { title: 'WebP', knobs: [
    quality(target.image),
    { key: 'longSide', label: 'Longest side, at most', choices: sides(4000, 2560, 1920, 1600, 1280, 1024, 800, 512) },
  ] },
  gif: { title: 'GIF', knobs: [
    quality(target.gif, 'Fewer colours, frames or pixels come on top of this.'),
    { key: 'colours', label: 'Colours', choices: colours('As in the original', 128, 64, 32, 16) },
    { key: 'dither', label: 'Gradients', hint: 'Matters only with fewer colours or pixels.', choices: [['Flat bands, smaller', undefined], ['Smoothed with fine dots', true]] },
    { key: 'everyNth', label: 'Frames', hint: 'The animation keeps its length.', choices: [['Keep all', undefined], ['Every second one', 2], ['Every third one', 3], ['Every fourth one', 4]] },
    { key: 'longSide', label: 'Longest side, at most', choices: sides(800, 640, 480, 320, 240) },
  ] },
  pdf: { title: 'PDF', knobs: [
    quality(target.pdfImage, 'Text and drawings never change.', 'Quality of photos to keep'),
    { key: 'dpi', label: 'Sharpness of photos', hint: 'Fewer dots per inch (DPI) means less detail when zoomed or printed large.', choices: [[`Recommended: ${pdf.reduceToDpi} DPI if above ${pdf.reduceAboveDpi}`, undefined], ['Never reduce', 0], ...[300, 200, 150, 100, 72].map((v): Choice => [`At most ${v} DPI`, v])] },
  ] },
  video: { title: 'Video', knobs: [
    quality(target.videoAverage, 'Video is scored more gently than pictures: 70 is already high quality.'),
    { key: 'shortSide', label: 'Resolution, at most', choices: [['As in the original', undefined], ...[1080, 720, 540, 480, 360].map((v): Choice => [`${v}p`, v])] },
    { key: 'fps', label: 'Frames a second, at most', choices: [['As in the original', undefined], ...[30, 24, 15, 10].map((v): Choice => [String(v), v])] },
    { key: 'sound', label: 'Sound', choices: [['Keep', undefined], ['Remove', false]] },
  ] },
};
export const groupOf = (kind: Kind): Group | undefined => (kind === 'jpeg' ? 'photo' : kind === 'png' || kind === 'webp' || kind === 'gif' || kind === 'pdf' ? kind : ['mp4', 'mov', 'webm'].includes(kind) ? 'video' : undefined);

/** The label a score leads to, in the same words as the results use. */
export function meaning(group: Group, score: number): string {
  if (group === 'video') return score >= target.videoAverage ? 'High quality' : 'Visible quality loss';
  return score < badge.high ? 'Visible quality loss' : score >= badge.looksSame && group !== 'gif' ? 'Looks the same' : 'High quality';
}

/** The settings of a result in a few words, so that several tries can be compared. */
export function tellKnobs(o: Options): string | undefined {
  if (o.mode !== 'custom') return;
  const k = o.knobs ?? {}, parts = [k.quality !== undefined && `quality ${k.quality}`, k.longSide && `longest side ${k.longSide} pixels`, k.shortSide && `${k.shortSide}p`, k.fps && `${k.fps} frames a second`, k.colours && `${k.colours} colours`, k.dither !== undefined && (k.dither ? 'dotted gradients' : 'flat bands'), k.everyNth && `one frame in ${k.everyNth}`,
    k.dpi !== undefined && (k.dpi ? `at most ${k.dpi} DPI` : 'photos never reduced'), k.colourDetail && `${k.colourDetail === 'full' ? 'full' : 'halved'} colour detail`, k.extras === false && 'without hidden extras', k.sound === false && 'without sound'].filter(Boolean);
  return parts.join(', ') || 'the usual ones';
}

const id = (g: Group, k: Knob) => `knob-${g}-${k.key}`, field = (g: Group, k: Knob) => document.getElementById(id(g, k)) as HTMLInputElement | HTMLSelectElement | null;
/** Only what differs from the usual is passed on, apart from the quality. */
export function readKnobs(group: Group): Knobs {
  const out: Record<string, unknown> = {};
  for (const k of groups[group].knobs) { const f = field(group, k); if (!f) continue; const v = 'choices' in k ? k.choices[(f as HTMLSelectElement).selectedIndex][1] : Number(f.value); if (v !== undefined) out[k.key] = v; }
  return out as Knobs;
}

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, set: Record<string, unknown> = {}, ...inside: (Node | string)[]) => { const e = Object.assign(document.createElement(tag), set); e.append(...inside); return e; };
function build(group: Group): HTMLElement {
  const box = make('section', { className: 'knobs' }), refresh: (() => void)[] = [];
  const reset = make('button', { type: 'button', className: 'plain small', textContent: 'Back to usual' }); reset.setAttribute('aria-label', `Back to the usual settings for ${groups[group].title}`);
  box.append(make('div', { className: 'knobs-head' }, make('h2', { textContent: groups[group].title }), reset)); box.id = `knobs-${group}`;
  for (const k of groups[group].knobs) {
    const name = id(group, k), row = make('div', { className: 'knob' }, make('label', { htmlFor: name, textContent: k.label }));
    let control: HTMLInputElement | HTMLSelectElement;
    if ('choices' in k) { control = make('select', { id: name }, ...k.choices.map(([label]) => make('option', { textContent: label }))); row.append(control); }
    else {
      const input = control = make('input', { id: name, type: 'range', min: String(k.from), max: String(k.to), step: '5', value: String(k.usual) }), said = make('output', { htmlFor: name });
      refresh.push(() => { const v = Number(input.value), text = `${v}: ${meaning(group, v)}${v === k.usual ? ' (recommended)' : ''}`; said.textContent = text; input.setAttribute('aria-valuetext', text); });
      input.addEventListener('input', () => refresh.forEach((f) => f())); row.append(input, said, make('div', { className: 'ends' }, make('span', { textContent: 'Smaller file' }), make('span', { textContent: 'Better quality' })));
    }
    if (k.hint) { const hint = make('p', { className: 'hint', id: `${name}-hint`, textContent: k.hint }); control.setAttribute('aria-describedby', hint.id); row.append(hint); }
    box.append(row);
  }
  reset.onclick = () => { for (const k of groups[group].knobs) { const f = field(group, k)!; if ('choices' in k) (f as HTMLSelectElement).selectedIndex = 0; else f.value = String(k.usual); } refresh.forEach((f) => f()); };
  refresh.forEach((f) => f()); return box;
}

/** Shows the settings for the types that were picked, and keeps what was already set. */
export function showKnobs(kinds: Kind[]) {
  const place = document.getElementById('knobs')!, wanted = new Set(kinds.map(groupOf));
  for (const g of Object.keys(groups) as Group[]) { let box = document.getElementById(`knobs-${g}`); if (!box && wanted.has(g)) place.append(box = build(g)); if (box) box.hidden = !wanted.has(g); }
  // Always in the same order, whatever was picked first.
  for (const g of Object.keys(groups) as Group[]) { const box = document.getElementById(`knobs-${g}`); if (box) place.append(box); }
}
