/**
 * Fetches the large test files into testfiles/large (not committed), at pinned commits, and checks every checksum.
 * Run: node scripts/fetch-testfiles.ts [start of a name...]   for example "video", to fetch only that part
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

interface Entry { file: string; repo: string; path: string; sha256: string }
const root = join(import.meta.dirname, '..', 'testfiles');
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')) as { repositories: Record<string, { repo: string; commit: string }>; files: Entry[] };
const good = (path: string, sha: string) => existsSync(path) && createHash('sha256').update(readFileSync(path)).digest('hex') === sha;

for (const [name, { repo, commit }] of Object.entries(manifest.repositories)) {
  const wanted = manifest.files.filter((f) => f.repo === name && (process.argv.length < 3 || process.argv.slice(2).some((p) => f.file.startsWith(p))) && !good(join(root, 'large', f.file), f.sha256));
  if (!wanted.length) continue;
  const dir = mkdtempSync(join(tmpdir(), 'testfiles-')), git = (...a: string[]) => execFileSync('git', ['-C', dir, ...a], { stdio: ['ignore', 'ignore', 'inherit'] });
  try {
    try {
      git('init', '-q'); git('remote', 'add', 'origin', `https://github.com/${repo}`);
      git('config', 'remote.origin.promisor', 'true'); git('config', 'remote.origin.partialclonefilter', 'blob:none');
      git('fetch', '-q', '--depth', '1', '--filter=blob:none', 'origin', commit);
      git('checkout', '-q', commit, '--', ...wanted.map((f) => f.path));
    } catch {
      // Git 2.55 on Windows can't check out from a partial fetch. The checksums below hold for either way.
      console.log(`${repo}: git failed, downloading the files one by one`);
      for (const f of wanted) {
        const url = `https://raw.githubusercontent.com/${repo}/${commit}/${f.path.split('/').map(encodeURIComponent).join('/')}`, answer = await fetch(url);
        if (!answer.ok) throw new Error(`${answer.status} for ${url}`);
        mkdirSync(dirname(join(dir, f.path)), { recursive: true }); writeFileSync(join(dir, f.path), Buffer.from(await answer.arrayBuffer()));
      }
    }
    for (const f of wanted) {
      const to = join(root, 'large', f.file); mkdirSync(dirname(to), { recursive: true });
      copyFileSync(join(dir, f.path), to);
      if (!good(to, f.sha256)) throw new Error(`Checksum mismatch: ${f.file}`);
    }
    console.log(`${repo}: ${wanted.length} files`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
