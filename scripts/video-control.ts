/**
 * What a good encoder reaches on the same clips: native x264, searched to the plan's marks. A ceiling, not a product result.
 * [KEEP=folder] node scripts/video-control.ts preset average/p10 clips...   KEEP saves the smallest version that passes.
 */
import { execFile } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import { score } from './score.ts';

const run = promisify(execFile), [preset, marks, ...clips] = process.argv.slice(2), [wantAverage, wantP10] = marks.split('/').map(Number), tmp = mkdtempSync('/tmp/control-');
const video = async (f: string) => (await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', f])).stdout.trim().replace(/,.*/, '');
async function frames(f: string, n: number): Promise<Uint8Array[]> {
  const step = Math.max(1, Math.floor(n / 24)), select = `select='eq(mod(n,${step}),${step >> 1})',crop=512:512:floor((iw-512)/2):floor((ih-512)*mod(n\\,3)/2),scale=in_range=auto:out_range=pc,format=rgb24`;
  const { stdout } = await run('ffmpeg', ['-v', 'error', '-noautorotate', '-i', f, '-vf', select, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], { encoding: 'buffer', maxBuffer: 1e9 });
  return Array.from({ length: stdout.length / 786432 }, (_, i) => stdout.subarray(i * 786432, (i + 1) * 786432));
}
const sizeOf = async (f: string) => Number((await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=size', '-of', 'csv=p=0', f], { maxBuffer: 1e8 })).stdout.split('\n').reduce((a, b) => a + (parseInt(b) || 0), 0));
const queue = [...clips];
await Promise.all([0, 1].map(async () => {
  for (let clip = queue.shift(); clip; clip = queue.shift()) {
    const n = Number(await video(clip)), original = await frames(clip, n), before = await sizeOf(clip), rest = statSync(clip).size - before;
    let low = 12, high = 34, best = 'does not pass at CRF 12';
    while (high - low >= 1) {
      const crf = Math.round((low + high) / 2), out = join(tmp, `${basename(clip)}-${crf}.mp4`);
      await run('ffmpeg', ['-v', 'error', '-y', '-noautorotate', '-i', clip, '-map', '0:v:0', '-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-threads', '4', '-fps_mode', 'passthrough', out]);
      const s = (await frames(out, n)).map((b, i) => score(original[i], b, 512, 512)).sort((a, b) => a - b), average = s.reduce((a, b) => a + b) / s.length, p10 = s[Math.floor(s.length / 10)];
      if (average >= wantAverage && p10 >= wantP10) { low = crf; if (process.env.KEEP) copyFileSync(out, join(process.env.KEEP, `${basename(clip).replace(/\.\w+$/, '')}-mark-${wantAverage}.mp4`)); best = `CRF ${crf}, ${(100 - (100 * (await sizeOf(out) + rest)) / (before + rest)).toFixed(0)}% smaller, ${average.toFixed(1)} / ${p10.toFixed(1)}`; if (high - low === 1) break; } else high = crf - (high - crf === 0 ? 1 : 0);
      if (high <= low) break;
    }
    console.log(`${basename(clip).padEnd(30)} ${best}`);
  }
}));
rmSync(tmp, { recursive: true });
