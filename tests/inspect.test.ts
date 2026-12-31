import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { describe, expect, it } from 'vitest';
import { inspect } from '../src/core/inspect.ts';

const at = (p: string) => new URL(`../testfiles/${p}`, import.meta.url);
const look = (p: string) => inspect(new File([readFileSync(at(p))], basename(p)));

describe('inspecting small files', () => {
  it('reads a GIF', async () => expect(await look('small/gif/local-palettes-loop3.gif')).toMatchObject({ kind: 'gif', width: 120, height: 160, frames: 4, duration: 0.5 }));
  it('notices forms and signatures', async () => {
    expect((await look('small/pdf/signed_verified.pdf')).notes).toContain('Digitally signed');
    expect((await look('small/pdf/160F-2019.pdf')).notes).toContain('Has a form');
  });
  it('survives rubbish', async () => {
    expect((await inspect(new File(['hello'], 'x.jpg'))).kind).toBe('unknown');
    expect((await inspect(new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9])], 'x.jpg'))).error).toBeTruthy();
    expect((await inspect(new File([], 'empty'))).kind).toBe('unknown');
  });
});

describe.skipIf(!existsSync(at('large/special')))('inspecting fetched files', () => {
  it('finds a motion photo and its trailing video', async () => {
    const f = await look('large/photos/Samsung-SM-N950F-Note-8.jpg');
    expect(f).toMatchObject({ width: 4032, height: 3024, camera: 'samsung SM-N950F' }); expect(f.notes).toContain('Motion photo');
  });
  it('finds an HDR layer', async () => expect(await look('large/special/ultra-hdr-style.jpg')).toMatchObject({ hdr: 'gain map' }));
  it('finds location in an iPhone photo', async () => expect(await look('large/photos/Apple-iPhone-5.jpg')).toMatchObject({ location: true, camera: 'Apple iPhone 5' }));
  it('lists every track, including ones media libraries skip', async () => {
    const f = await look('large/special/two-audio-subtitle-timecode.mov');
    expect(f.tracks!.map((t) => t.kind)).toEqual(['video', 'audio', 'audio', 'subtitle', 'timecode']);
    expect(f.tracks!.map((t) => t.language).slice(1, 3)).toEqual(['eng', 'fra']);
    expect(f.location).toBe(true);
  });
  it('reads real iPhone clips', async () => {
    const f = await look('large/video/iphone-live-photo-hevc.mov');
    expect(f).toMatchObject({ kind: 'mov', codec: 'hvc1' }); expect(f.tracks!.filter((t) => t.kind === 'timed metadata').length).toBeGreaterThan(0);
  });
  it('recognises HDR video', async () => expect(await look('large/special/hdr-hlg.mov')).toMatchObject({ hdr: 'HLG', codec: 'hvc1' }));
  it('reads WebM', async () => expect(await look('large/video/clip-vp9.webm')).toMatchObject({ kind: 'webm', codec: 'V_VP9', width: 1280 }));
  it('recognises HEIC', async () => expect((await look('large/other/IMG_1034.heic')).kind).toBe('heic'));
  it('reports damage plainly', async () => {
    expect((await look('large/special/broken.jpg')).error).toBeTruthy(); expect((await look('large/special/broken.mp4')).error).toBe('The file is cut short');
  });
});
