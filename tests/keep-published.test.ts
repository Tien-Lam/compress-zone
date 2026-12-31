import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { keep } from '../scripts/keep-published.ts';

const DAY = 86_400_000, hash = (t: string) => createHash('sha256').update(t).digest('hex').slice(0, 32), live = new Map<string, string>(); let url = '', dir = '';
const server = createServer((q, r) => { const t = live.get(new URL(q.url!, 'http://x').pathname.slice(1)); r.statusCode = t === undefined ? 404 : 200; r.end(t); });
beforeAll(() => new Promise<void>((ok) => server.listen(0, () => { url = `http://localhost:${(server.address() as AddressInfo).port}/`; ok(); }))); afterAll(() => { server.close(); });
beforeEach(() => { live.clear(); dir = mkdtempSync(join(tmpdir(), 'keep-')); mkdirSync(join(dir, 'assets')); });
const publish = (files: Record<string, string>) => { for (const [p, t] of Object.entries(files)) live.set(p, t); live.set('sw.js', `const APP = ${JSON.stringify({ files: Object.entries(files).map(([path, t]) => ({ path, hash: hash(t) })) })};\nrest`); };

describe('parts of versions published before', () => {
  it('stay next to the new ones for a week, across several releases', async () => {
    publish({ 'assets/gif-1.js': 'one', 'assets/same.js': 'same', 'index.html': 'page' }); writeFileSync(join(dir, 'assets/same.js'), 'same');
    expect((await keep(url, dir, 1000)).map((k) => k.path)).toEqual(['assets/gif-1.js']); expect(readFileSync(join(dir, 'assets/gif-1.js'), 'utf8')).toBe('one'); expect(existsSync(join(dir, 'index.html'))).toBe(false);
    publish({ 'assets/gif-2.js': 'two' }); live.set('kept.json', readFileSync(join(dir, 'kept.json'), 'utf8')); const next = mkdtempSync(join(tmpdir(), 'keep-'));
    expect((await keep(url, next, 1000 + DAY)).map((k) => k.path)).toEqual(['assets/gif-2.js', 'assets/gif-1.js']);
    expect((await keep(url, mkdtempSync(join(tmpdir(), 'keep-')), 1001 + 7 * DAY)).map((k) => k.path)).toEqual(['assets/gif-2.js']);
  });
  it('are refused if they are not what was published, or lie elsewhere', async () => {
    publish({ 'assets/gif-1.js': 'one', 'assets/../../out.js': 'out' }); expect((await keep(url, dir)).map((k) => k.path)).toEqual(['assets/gif-1.js']);
    publish({ 'assets/gif-1.js': 'one', 'assets/png-1.js': 'png' }); live.set('assets/gif-1.js', 'changed'); const next = mkdtempSync(join(tmpdir(), 'keep-')); expect((await keep(url, next)).map((k) => k.path)).toEqual(['assets/png-1.js']); expect(existsSync(join(next, 'assets/gif-1.js'))).toBe(false); expect(JSON.parse(readFileSync(join(next, 'kept.json'), 'utf8'))).toHaveLength(1);
  });
  it('are not needed on a new site', async () => expect(await keep(url, dir)).toEqual([]));
});
