const ua = navigator.userAgent, data = (navigator as { userAgentData?: { mobile: boolean } }).userAgentData;
/** iPads call themselves Macs, but no Mac has a touch screen. */
export const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
export const phone = data?.mobile || /Android|Mobile/.test(ua) || ios;
export const firefox = /Firefox\//.test(ua);
export const cores = navigator.hardwareConcurrency || 2;
/** Where a phone keeps "Save to Photos". On computers a plain download is quicker. */
export const canShare = (files: File[]) => { try { return phone && !!navigator.canShare?.({ files }); } catch { return false; } };
export function save(blob: Blob, name: string) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60_000); }
export async function share(files: File[]) { try { await navigator.share({ files }); } catch (e) { if ((e as Error).name !== 'AbortError') for (const f of files) save(f, f.name); } }
/** Leaves out the second click of a double click, which would otherwise hit whatever button has just taken the first one's place. */
export const once = (f: () => void) => (e: MouseEvent) => { if (e.detail < 2) f(); };
