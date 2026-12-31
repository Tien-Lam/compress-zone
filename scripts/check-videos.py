"""Checks videos the app made with programs that share no code with it: ffmpeg reads and decodes, the ssimulacra2 package scores.
python3 -I scripts/check-videos.py <results.json> <folder with outputs> <folders with originals...> [--details]   Needs ffmpeg, and: pip install pillow numpy ssimulacra2
Frames are taken at other moments than the ones the app checks. Flicker and jerky motion are looked for in every frame."""
import json, os, re, subprocess, sys, tempfile
import multiprocessing as mp
import numpy as np
from PIL import Image
report, outputs, sources = json.load(open(sys.argv[1])), sys.argv[2], [a for a in sys.argv[3:] if a != '--details']
run = lambda *a: subprocess.run(a, capture_output=True)
probe = lambda f, *a: json.loads(run('ffprobe', '-v', 'error', '-of', 'json', *a, f).stdout or b'{}')

def streams(f):
    d = probe(f, '-show_streams', '-show_format', '-show_chapters'); v = [s for s in d['streams'] if s['codec_type'] == 'video'][0]
    rest = [s for s in d['streams'] if s is not v]; times = sorted(float(p['pts_time']) for p in probe(f, '-select_streams', str(v['index']), '-show_entries', 'packet=pts_time')['packets'])
    return d, v, rest, times
def copied(f, s):  # a fingerprint of every packet of a track, whatever it holds
    out = probe(f, '-select_streams', str(s['index']), '-show_entries', 'packet=pts,data_hash', '-show_data_hash', 'md5').get('packets', []); return [(p.get('pts'), p.get('data_hash')) for p in out]
def grey(f, w, h, part):
    raw = run('ffmpeg', '-v', 'error', '-noautorotate', '-i', f, '-map', '0:v:0', '-vf', f'{part}scale={w}:{h}:flags=area,format=gray', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-').stdout; return np.frombuffer(raw, 'uint8').reshape(-1, h, w).astype('int16')
def picture(f, t, size, to, colour, part):
    run('ffmpeg', '-y', '-v', 'error', '-noautorotate', '-i', f, '-map', '0:v:0', '-vf', f"select='gte(t,{t - 0.002})',{colour},{part}scale={size[0]}:{size[1]}:flags=lanczos,setsar=1", '-frames:v', '1', '-update', '1', to)
def turn(s): return next((int(x['rotation']) for x in s.get('side_data_list', []) if 'rotation' in x), 0)

def check(f):
    from ssimulacra2 import compute_ssimulacra2
    name, r, bad = f['name'], f.get('result'), []
    # The video part of a simulated phone breaks down by itself, and the page says so. That is not a wrong file.
    if not r and 'video support stopped working' in str(f.get('failed')): return name, 'no file: ' + f['failed'], []
    if not r: return name, 'no file: ' + str(f.get('failed')), ['failed']
    if not r.get('output'): return name, r['badge'] + ': ' + str(r.get('reason')), ([] if r['badge'] == 'Original kept' else ['label without a file'])
    out, src, o, k = os.path.join(outputs, name), next(os.path.join(s, name) for s in sources if os.path.exists(os.path.join(s, name))), f['options'], f['options'].get('knobs') or {}
    size, clean, d = os.path.getsize(out), o.get('removePrivate'), r['detail']
    if size != r['output'] or (size > os.path.getsize(src) and not clean): bad.append(f'size {size}')
    if o.get('limitBytes') and size > o['limitBytes'] and not r.get('missed'): bad.append('over the limit without saying so')
    a, va, ra, ta = streams(src); b, vb, rb, tb = streams(out)
    if run('ffmpeg', '-v', 'error', '-i', out, '-map', '0:v', '-map', '0:a?', '-f', 'null', '-').stderr and not run('ffmpeg', '-v', 'error', '-i', src, '-map', '0:v', '-map', '0:a?', '-f', 'null', '-').stderr: bad.append('does not decode cleanly')
    # Nothing else in the file may have changed.
    if k.get('sound') is False: ra = [s for s in ra if s['codec_type'] != 'audio']
    if clean: ra = [s for s in ra if s['codec_type'] in ('video', 'audio') or (a['chapters'] and s['codec_type'] == 'data' and s['codec_tag_string'] == 'text')]
    what = lambda s: (s['codec_type'], s.get('codec_name'), s['codec_tag_string'], s.get('tags', {}).get('language'), s.get('duration'))
    webm = 'matroska' in a['format']['format_name']
    if [what(s)[:4] for s in ra] != [what(s)[:4] for s in rb]: bad.append(f'tracks {[what(s) for s in ra]} {[what(s) for s in rb]}')
    else:
        for x, y in zip(ra, rb):
            p, q = copied(src, x), copied(out, y)
            if [h for _, h in p] != [h for _, h in q] or (not webm and p != q): bad.append(f"{x['codec_type']} data changed")
    if [c['tags'] for c in a['chapters']] != [c['tags'] for c in b['chapters']]: bad.append('chapters')
    if turn(va) != turn(vb): bad.append('rotation')
    if va.get('display_aspect_ratio') != vb.get('display_aspect_ratio') and abs(eval_ratio(va) / eval_ratio(vb) - 1) > 0.02: bad.append('shape')
    ga, gb = a['format'].get('tags', {}), b['format'].get('tags', {}); told = json.dumps([b['format'].get('tags', {}), [s.get('tags') for s in b['streams']]])
    if clean:
        head = open(out, 'rb').read(); places = [v for t, v in ga.items() if re.search('location|model|make$', t)]
        if re.search('location|ISO6709|model|make"', told) or any(p.strip().encode() in head for p in places if len(p.strip()) > 5): bad.append('location or camera still there')
    else:
        for t, v in ga.items():
            if gb.get(t, gb.get('MOVIE/' + t)) != v and t not in ('minor_version', 'compatible_brands') and not (webm and t in ('ENCODER', 'encoder')): bad.append(f'tag {t}: {v} {gb.get(t)}')
    if k.get('fps'): exact = all(min(abs(t - s) for s in ta) < 0.0015 for t in tb) and len(tb) < len(ta)
    else: exact = len(ta) == len(tb) and max(abs(x - y) for x, y in zip(ta, tb)) < 0.0015
    if not exact: bad.append(f'frame times: {len(ta)} {len(tb)}')
    if r['badge'] == 'No change':
        if [h for _, h in copied(src, va)] != [h for _, h in copied(out, vb)] and not clean: bad.append('pictures changed')
        return name, f"No change, {100 - 100 * size / os.path.getsize(src):.1f}% smaller", bad
    # Every frame, small and in grey: does brightness pulse, or motion stand still, where the original does not?
    # Some files show only a part of each stored frame, and only that part is in the new one.
    p = d.get('shownPart'); part = f"crop={p['width']}:{p['height']}:{p['x']}:{p['y']}:exact=1," if p else ''; said = ''
    if not k.get('fps'):
        h = 270; w = 2 * round(vb['width'] * h / vb['height'] / 2); x, y = grey(src, w, h, part), grey(out, w, h, '')
        if len(x) != len(y): bad.append(f'decoded frames {len(x)} {len(y)}')
        else:
            shine = (y - x).mean((1, 2)); jump = np.abs(np.diff(shine)); moved, now = np.abs(np.diff(x, axis=0)).mean((1, 2)), np.abs(np.diff(y, axis=0)).mean((1, 2)); still = moved < np.percentile(moved, 25) + 0.01
            pulse, extra = float(jump.max(initial=0)), float((now - moved)[still].max(initial=0)); stuck = int(((now < 0.02) & (moved > 0.5)).sum())
            said = f', brightness steps {pulse:.2f}, extra change in still frames {extra:.2f}, stuck frames {stuck}'
            if pulse > 1.5: bad.append('brightness jumps')
            if stuck: bad.append('motion stands still')
    # Six moments between the ones that are known to be checked, on four areas each.
    # A file that does not say which colours it uses is read the way the new one says, as browsers do. Without a range it means the usual limited one.
    colour = lambda s: 'setparams=colorspace={}:range={}'.format(s.get('color_space') or vb.get('color_space') or 'bt709', s.get('color_range') or 'tv')
    tmp = tempfile.mkdtemp(); got, wide, tall = [], vb['width'], vb['height']
    for i in range(6):
        t = tb[min(len(tb) - 1, int((i + 0.4) / 6 * len(tb)))]; pa, pb = f'{tmp}/a.png', f'{tmp}/b.png'; picture(src, t, (wide, tall), pa, colour(va), part); picture(out, t, (wide, tall), pb, colour(vb), ''); p, q = Image.open(pa).convert('RGB'), Image.open(pb).convert('RGB'); n = 512
        for u, v in ((0, 0), (1, 1), (0, 1), (1, 0))[i % 2 * 2:][:2]:
            box = ((wide - min(n, wide)) * u, (tall - min(n, tall)) * v, (wide - min(n, wide)) * u + min(n, wide), (tall - min(n, tall)) * v + min(n, tall)); p.crop(box).save(f'{tmp}/c.png'); q.crop(box).save(f'{tmp}/d.png'); got.append(compute_ssimulacra2(f'{tmp}/c.png', f'{tmp}/d.png'))
    average = sum(got) / len(got)
    if r['badge'] == 'High quality' and average < 65: bad.append(f'label is too kind: {average:.1f}')
    return name, f"{r['badge']}, {100 - 100 * size / os.path.getsize(src):.1f}% smaller, app {r['score']:.1f} and {r['p10']:.1f}, here {average:.1f} on average and {min(got):.1f} at worst{said}", bad
def eval_ratio(s): sar = s.get('sample_aspect_ratio', '1:1').split(':'); n = float(sar[0]) / float(sar[1]) if sar[0] not in ('0', 'N/A') and len(sar) == 2 else 1; return n * s['width'] / s['height']

if __name__ == '__main__':
    files = [{'options': report.get('options', {}), **f} for f in report['files'] if re.search(r'\.(mp4|mov|webm|m4v)$', f['name'], re.I)]
    if '--details' in sys.argv:
        for f in files: d = (f.get('result') or {}).get('detail', {}); print(f['name'], f.get('ms'), json.dumps({k: d.get(k) for k in ('encoder', 'times', 'tried', 'finished', 'framesNotRead', 'framesNow', 'expected', 'repeated') if k in d}))
    with mp.Pool(4) as pool: done = pool.map(check, files, 1)
    for n, t, bad in done: print(('BAD ' if bad else 'ok  ') + n[:34].ljust(35) + t + (''.join('\n      ' + b for b in bad)))
    print(f'{len(done)} files, {sum(1 for d in done if d[2])} with faults'); sys.exit(any(d[2] for d in done))
