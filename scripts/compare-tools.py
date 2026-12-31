"""Puts what several tools made of the same files side by side, scored by a program that is part of none of them.
python3 -I scripts/compare-tools.py <originals> <out.json> <tool name>=<folder>...   Needs: pip install pillow numpy ssimulacra2
sqz makes several versions of a PNG. The one to put in its folder is the smallest that reaches the score.
A folder holds one file for each original, with the same name. Scores are the worst of four areas of a megapixel, and for GIFs the worst of three frames."""
import json, os, statistics, sys, tempfile
import multiprocessing as mp
import numpy as np
from PIL import Image, ImageOps, ImageSequence
Image.MAX_IMAGE_PIXELS = None
def frames(p):
    im = Image.open(p)
    if p.endswith('.gif'): return [np.asarray(f.convert('RGB')).copy() for f in ImageSequence.Iterator(im)]
    return [np.asarray(ImageOps.exif_transpose(im).convert('RGB'))]
def score(a, b):
    from ssimulacra2 import compute_ssimulacra2
    with tempfile.TemporaryDirectory() as d:
        for x, n in ((a, 'a'), (b, 'b')): Image.fromarray(x).save(f'{d}/{n}.png', compress_level=1)
        return compute_ssimulacra2(f'{d}/a.png', f'{d}/b.png')
def tiles(a, b, n=1024):
    h, w = a.shape[:2]
    if h * w <= 1.5e6: return score(a, b)
    return min(score(a[y:y + n, x:x + n], b[y:y + n, x:x + n]) for y, x in (((h - min(n, h)) * i // 3, (w - min(n, w)) * j // 3) for i, j in ((0, 1), (1, 3), (2, 0), (3, 2))))
def look(job):
    tool, name, src, out = job
    if not os.path.exists(out): return tool, name, None
    a, b = frames(src), frames(out); r = {'output': os.path.getsize(out), 'saved': round(100 - 100 * os.path.getsize(out) / os.path.getsize(src), 1)}
    if len(a) == len(b) and a[0].shape == b[0].shape: r['score'] = round(min(tiles(a[i], b[i]) for i in sorted({0, len(a) // 2, len(a) - 1})), 1)
    elif len(a) == len(b) == 1:  # Fewer pixels: compared with the original at the new size, which does not count the detail lost by shrinking.
        h, w = b[0].shape[:2]; r['score'] = round(tiles(np.asarray(Image.fromarray(a[0]).resize((w, h), Image.LANCZOS)), b[0]), 1); r['reduced'] = f'{a[0].shape[1]} x {a[0].shape[0]} to {w} x {h}'
    else: r['note'] = f'{len(a)} frames of {a[0].shape} became {len(b)} of {b[0].shape}'
    return tool, name, r
if __name__ == '__main__':
    src, to, tools = sys.argv[1], sys.argv[2], dict(a.split('=', 1) for a in sys.argv[3:]); names = sorted(os.listdir(src)); files = {n: {'size': os.path.getsize(f'{src}/{n}')} for n in names}
    with mp.Pool(3) as pool:
        for tool, n, r in pool.imap_unordered(look, [(t, n, f'{src}/{n}', f'{d}/{n}') for t, d in tools.items() for n in names]):
            if r: files[n][tool] = r
    for n in names: print(n.ljust(34), ' | '.join(f"{t} {files[n][t]['saved']}% score {files[n][t].get('score', '-')}{' reduced' if 'reduced' in files[n][t] else ''}" if t in files[n] else f'{t} -' for t in tools))
    for kind in ('jpg', 'png', 'gif'):
        for t in tools:
            v = [files[n][t] for n in names if n.endswith(kind) and t in files[n]]
            if v: print(kind, t, len(v), 'middle saving', statistics.median(x['saved'] for x in v), 'middle score', statistics.median(x['score'] for x in v if 'score' in x), 'worst', min(x['score'] for x in v if 'score' in x))
    json.dump({'files': files}, open(to, 'w'), indent=1)
