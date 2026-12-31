import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { text } from './text.ts';
/** The browser's own dialog: it holds the focus, closes with Escape, and gives the focus back afterwards. */
export function Dialog({ title, name, close, children }: { title: string; name: string; close(): void; children: ComponentChildren }) {
  const d = useRef<HTMLDialogElement>(null), outside = useRef(false);
  useLayoutEffect(() => { const back = document.activeElement as HTMLElement | null; d.current!.showModal(); return () => back?.focus?.(); }, []);
  return <dialog ref={d} class={name} aria-labelledby={`${name}-title`} onClose={close} onPointerDown={(e) => { outside.current = e.target === d.current; }} onClick={(e) => { if (outside.current && e.target === d.current) d.current!.close(); }}>
    <div class="inside"><div class="head"><h2 id={`${name}-title`}>{title}</h2><button class="button plain small" onClick={() => d.current!.close()}>{text.close}</button></div>{children}</div>
  </dialog>;
}
