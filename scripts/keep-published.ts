/**
 * Puts the parts of versions that were published before next to the new one: node scripts/keep-published.ts <address of the site> [folder]
 * A page fetches the part for each type of file when it needs it. Without this, a page that was open while a new version was published
 * would ask for parts that are gone. Parts stay for a week after their version was replaced. Runs in the publish workflow, after the build.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const DAYS = 7, NAME = /^assets\/[\w.-]+$/;
interface Kept { path: string; hash: string; until: number }
/** What is missing is undefined. Anything else that goes wrong is an error, because then the parts could be lost unnoticed. */
async function get(url: string): Promise<Uint8Array | undefined> {
  // The question mark asks for a fresh copy: the host's stores may still have the version before.
  for (let left = 3; ; left--) try { const r = await fetch(`${url}?${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(30_000) }); if (r.status === 404) return; if (!r.ok) throw new Error(`${r.status} for ${url}`); return new Uint8Array(await r.arrayBuffer()); } catch (e) { if (!left) throw e; await new Promise((ok) => setTimeout(ok, 1000)); }
}
const text = (b: Uint8Array) => new TextDecoder().decode(b);
export async function keep(site: string, dir: string, now = Date.now()): Promise<Kept[]> {
  const sw = await get(`${site}sw.js`); if (!sw) return [];
  const list = /^const APP = (\{.*\});$/m.exec(text(sw)); if (!list) throw new Error(`${site}sw.js holds no list of files`);
  const earlier = await get(`${site}kept.json`), until = now + DAYS * 86_400_000;
  const all: Kept[] = [...(JSON.parse(list[1]).files as Kept[]).map(({ path, hash }) => ({ path, hash, until })), ...(earlier ? (JSON.parse(text(earlier)) as Kept[]) : [])], kept = new Map<string, Kept>();
  for (const f of all) if (NAME.test(f.path) && f.until > now && !kept.has(f.path) && !existsSync(join(dir, f.path))) {
    // One part that fails must not cost the others.
    try {
      const data = await get(site + f.path); if (!data) throw new Error('gone already');
      if (!createHash('sha256').update(data).digest('hex').startsWith(f.hash)) throw new Error('not what its version published');
      mkdirSync(dirname(join(dir, f.path)), { recursive: true }); writeFileSync(join(dir, f.path), data); kept.set(f.path, { path: f.path, hash: f.hash, until: f.until });
    } catch (e) { console.log(`::warning::${f.path} was not kept: ${(e as Error).message}`); }
  }
  writeFileSync(join(dir, 'kept.json'), JSON.stringify([...kept.values()])); return [...kept.values()];
}
if (process.argv[1] === import.meta.filename) {
  // A site that cannot be reached must not stop the new version. That is so on the first day at a new address.
  try { const k = await keep(process.argv[2], process.argv[3] ?? 'dist'); console.log(`${k.length} parts of earlier versions kept`); } catch (e) { console.log(`::warning::Parts of earlier versions were not kept, so pages that are open now have to be reloaded: ${(e as Error).message}`); }
}
