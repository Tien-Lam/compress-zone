/**
 * Runs the built page with settings chosen by hand, and checks what comes back: node scripts/knobs-test.ts [photo|png|gif|pdf|video...]
 * Needs npm run build, testfiles/large and Playwright. --keep folder saves the files, named after their settings.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';

const { values: v, positionals: only } = parseArgs({ allowPositionals: true, options: { keep: { type: 'string' }, port: { type: 'string', default: '4173' } } });
const root = join(import.meta.dirname, '..'), pw = createRequire(import.meta.url)('playwright'), base = `http://localhost:${v.port}/`, large = join(root, 'testfiles/large');
type Knobs = Record<string, unknown>; type Run = { size?: number; badge: string; score?: number; p10?: number; width?: number; height?: number; reason?: string; frames?: number; delay?: number; tracks?: string[] };
/** Each list goes from the largest file expected to the smallest. */
const plan: Record<string, { files: string[]; steps: Knobs[][] }> = {
  photo: { files: ['photos/Apple-iPhone-6.jpg', 'photos/HMD_Nokia_8.3_5G_hdr.jpg', 'hdr/apple_gainmap_new.jpg'], steps: [[{ quality: 85 }, { quality: 70 }, { quality: 50 }, { quality: 30 }], [{ quality: 85, longSide: 2560 }, { quality: 85, longSide: 1280 }], [{ quality: 75, colourDetail: 'full' }, { quality: 75, colourDetail: 'half' }], [{ quality: 75 }, { quality: 75, extras: false }]] },
  png: { files: ['screenshots/NewPipe-00.png', 'screenshots/StreetComplete-1_quests.png', 'graphics/Issue-280-dotnet.png'], steps: [[{ quality: 85 }, { quality: 50 }], [{ colours: 256 }, { colours: 32 }, { colours: 8 }], [{ colours: 32 }, { colours: 32, dither: false }], [{ quality: 85 }, { quality: 85, longSide: 800 }]] },
  gif: { files: ['gif/terminalizer-install.gif', 'gif/iss634.gif', 'gif/terminalizer-floating.gif'], steps: [[{ quality: 85 }, { quality: 60 }, { quality: 35 }], [{ quality: 85, colours: 64 }, { quality: 85, colours: 16 }], [{ quality: 85, everyNth: 2 }, { quality: 85, everyNth: 4 }], [{ quality: 85, longSide: 480 }, { quality: 85, longSide: 120 }]] },
  pdf: { files: ['pdf/perf_images_jpeg_large.pdf', 'pdf/perf_images_scan_gray.pdf', 'pdf/issue19971.pdf'], steps: [[{ quality: 85 }, { quality: 65 }, { quality: 40 }], [{ quality: 85, dpi: 0 }, { quality: 85, dpi: 150 }, { quality: 85, dpi: 72 }]] },
  video: { files: ['video/phone-720p-b.mp4', 'video/iphone-live-photo-h264.mov', 'video/small-with-location.mov'], steps: [[{ quality: 70 }, { quality: 55 }, { quality: 40 }], [{ quality: 60 }, { quality: 60, shortSide: 360 }], [{ quality: 60 }, { quality: 60, fps: 15 }], [{ quality: 50 }, { quality: 50, sound: false }]] },
};
const up = () => fetch(base).then(() => true, () => false), server = await up() ? undefined : spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'preview', '--port', v.port!, '--strictPort'], { cwd: root, stdio: 'ignore' });
for (let i = 0; !(await up()); i++) { if (i > 100) throw new Error('No server: run npm run build first'); await new Promise((r) => setTimeout(r, 100)); }
const browser = await pw.chromium.launch({ channel: 'chrome' }).catch(() => pw.chromium.launch()); let bad = 0; if (v.keep) mkdirSync(v.keep, { recursive: true });
const say = (k: Knobs) => Object.entries(k).map(([a, b]) => `${a} ${b}`).join(' ');
try {
  // Three lists at a time.
  const queue = Object.entries(plan).flatMap(([type, { files, steps }]) => (only.length && !only.includes(type) ? [] : files.flatMap((f) => steps.map((list) => ({ type, f, list })))));
  await Promise.all([1, 2, 3].map(async () => {
  const page = await browser.newPage(); await page.goto(base + 'test/'); await page.evaluate(() => { const i = document.createElement('input'); i.type = 'file'; i.id = 'feed'; document.body.append(i); });
  for (let job = queue.shift(); job; job = queue.shift()) {
    const { type, f, list } = job, lines: string[] = [], wrong = (t: string) => { bad++; lines.push(`  BAD ${t}`); };
    await page.setInputFiles('#feed', join(large, f)); const seen = new Map<string, Run>(); lines.push(`${type}: ${basename(f)}`);
    {
      let before = Infinity;
      for (const knobs of list) {
        const key = say(knobs);
        if (!seen.has(key)) {
          const r = await page.evaluate(async ([knobs, keep]: [object, boolean]) => {
            const t = (self as any).testpage, file = (document.getElementById('feed') as HTMLInputElement).files![0], o = await t.runJob(file, { mode: 'custom', knobs }, () => {}), out = o.result?.output as Blob | undefined;
            const was = await t.inspect(file), now = out && await t.inspect(new File([out], file.name, { type: file.type })); let data = '';
            if (out && keep) data = await new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok((r.result as string).split(',')[1]); r.readAsDataURL(out); });
            return { original: file.size, failed: o.failed, ms: o.ms, memory: o.memory, size: out?.size ?? file.size, badge: o.result?.badge, reason: o.result?.reason, score: o.result?.score, p10: o.result?.p10, width: o.result?.width, height: o.result?.height, detail: o.result?.detail, was, now, data };
          }, [knobs, !!v.keep]);
          if (v.keep && r.data) writeFileSync(join(v.keep, `${key.replaceAll(' ', '_')}-${basename(f)}`), Buffer.from(r.data, 'base64'));
          seen.set(key, r);
          lines.push(`  ${key.padEnd(34)} ${(100 - (100 * r.size) / r.original).toFixed(1).padStart(5)}%  ${r.failed ?? r.badge}${r.width && r.now ? ` ${r.now.width ?? r.width} x ${r.now.height ?? r.height}` : ''}  ${r.score?.toFixed(1) ?? '-'}${r.p10 !== undefined ? `/${r.p10.toFixed(1)}` : ''}  ${(r.ms / 1000).toFixed(1)} s, ${(r.memory / 1e6).toFixed(0)} MB${r.reason ? `  (${r.reason})` : ''}`);
          if (r.failed) { wrong(r.failed); continue; }
          if (r.size > r.original) wrong('larger than the original');
          const { now, was, badge, score, p10 } = r, k = knobs as Record<string, number | boolean>, lossy = !['No change', 'Original kept'].includes(badge), smaller = now && was.width && now.width * now.height < was.width * was.height * 0.98;
          if (lossy) {
            const deserved = type === 'video' ? (score >= 70 && p10 >= 65 ? 'High quality' : 'Visible quality loss') : score < 70 ? 'Visible quality loss' : score < 85 || smaller || type === 'gif' ? 'High quality' : 'Looks the same';
            // A PDF photo reduced by hand may not be called the same either.
            if (badge !== deserved && !(type === 'pdf' && badge === 'High quality' && /reduced/.test(r.reason ?? ''))) wrong(`labelled ${badge}, deserves ${deserved}`);
            if (k.quality && !k.colours && !k.everyNth && !(type === 'gif' && k.longSide) && score < Number(k.quality)) wrong(`score ${score} is under the quality asked for`);
            const side = k.longSide ? Math.max(now.width, now.height) : k.shortSide ? Math.min(now.width, now.height) : 0; if (side > Number(k.longSide ?? k.shortSide)) wrong(`${side} pixels is over the size asked for`);
            if (now.error) wrong(now.error); if (was.location !== undefined && now.location !== was.location && !r.detail.structure?.some((d: string) => /location/.test(d))) wrong('the location changed, and the page does not say so');
            if (type === 'gif' || type === 'video') if (Math.abs(now.duration - was.duration) > 0.11) wrong(`length ${was.duration} became ${now.duration}`);
            if (k.everyNth && now.frames !== Math.ceil(was.frames / Number(k.everyNth))) wrong(`${now.frames} of ${was.frames} frames`);
            if (k.fps && now.frames / now.duration > Number(k.fps) * 1.1) wrong(`${now.frames / now.duration} frames a second`);
            if (type === 'video') { const sounds = (x: any) => x.tracks.filter((t: any) => t.kind === 'audio').length; if (sounds(now) !== (k.sound === false ? 0 : sounds(was))) wrong('sound'); }
          }
        }
        const { size } = seen.get(key)!; if (size! > before * 1.02) wrong(`${key} is larger than the setting before it`); before = size!;
      }
    }
    console.log(lines.join('\n'));
  }
  }));
} finally { await browser.close(); server?.kill(); }
console.log(bad ? `${bad} bad` : 'all good'); process.exit(bad ? 1 : 0);
