"""Checks what the app made with programs that share no code with it: Pillow decodes, the ssimulacra2 package scores, exiftool reads metadata.
python3 -I scripts/check-results.py <results.json> <folder with outputs> <folders with originals...>   Needs: pip install pillow numpy ssimulacra2, and exiftool."""
import json, os, subprocess, sys, tempfile
import multiprocessing as mp
import numpy as np
from PIL import Image, ImageSequence
Image.MAX_IMAGE_PIXELS = None
report, outputs, sources = json.load(open(sys.argv[1])), sys.argv[2], sys.argv[3:]
ALLOWED = 'ExifToolVersion FileName Directory FileSize FileModifyDate FileAccessDate FileInodeChangeDate FilePermissions FileType FileTypeExtension MIMEType'.split()

def frames(p):
    im = Image.open(p); out = []
    for f in ImageSequence.Iterator(im): out.append((np.asarray(f.convert('RGBA')).copy(), f.info.get('duration')))
    return out, im.info.get('loop')
def score(a, b):
    from ssimulacra2 import compute_ssimulacra2_with_alpha, compute_ssimulacra2
    d = tempfile.mkdtemp(); pa, pb = d + '/a.png', d + '/b.png'; clear = (a[..., 3] < 255).any() or (b[..., 3] < 255).any(); worst = 100
    for back in ((0, 255) if clear else (None,)):
        for x, p in ((a, pa), (b, pb)):
            rgb = x[..., :3] if back is None else np.rint((x[..., :3].astype(float) * x[..., 3:] + back * (255.0 - x[..., 3:])) / 255).astype('uint8')
            Image.fromarray(rgb).save(p, compress_level=1)
        worst = min(worst, compute_ssimulacra2(pa, pb))
    os.remove(pa); os.remove(pb); os.rmdir(d); return worst
def tiles(a, b, n=1024):
    # Large pictures are scored on four parts of a megapixel each, four times the size of the areas the app checks, and at other places.
    h, w = a.shape[:2]
    if h * w <= 2.5e6: return score(a, b)
    return min(score(a[y:y + n, x:x + n], b[y:y + n, x:x + n]) for y, x in (((h - min(n, h)) * i // 3, (w - min(n, w)) * j // 3) for i, j in ((0, 1), (1, 3), (2, 0), (3, 2))))
def visible(x):  # what shows: colour under full transparency does not count
    x = x.copy(); x[x[..., 3] == 0] = 0; return x
def check(f):
    name, r, bad = f['name'], f.get('result'), []
    if not r: return name, 'no file: ' + f['failed'], bad
    out = os.path.join(outputs, name)
    if not r.get('output'): return name, r['badge'], ([] if r['badge'] == 'Original kept' else ['label without a file'])
    src = next(os.path.join(s, name) for s in sources if os.path.exists(os.path.join(s, name))); size, limit = os.path.getsize(out), f['options'].get('limitBytes')
    if size != r['output'] or size > os.path.getsize(src): bad.append(f'size {size}')
    if limit and size > limit and not r.get('missed'): bad.append('over the limit without saying so')
    (a, la), (b, lb) = frames(src), frames(out); same = a[0][0].shape == b[0][0].shape; s = None
    if len(a) != len(b) or la != lb or [d for _, d in a] != [d for _, d in b]: bad.append(f'frames, times or loops: {len(a)} {len(b)} {la} {lb}')
    if r['badge'] == 'No change':
        if not all(x.shape == y.shape and np.array_equal(visible(x), visible(y)) for (x, _), (y, _) in zip(a, b)): bad.append('pixels differ')
    elif same:
        pick = sorted({0, len(a) // 2, len(a) - 1}); s = min(tiles(a[i][0], b[i][0]) for i in pick)
        need = {'Looks the same': 85, 'High quality': 70}.get(r['badge'], -1000)
        if s < need - 2: bad.append(f'{r["badge"]} but an independent score is {s:.1f}')
    if f['options'].get('removePrivate'):
        t = json.loads(subprocess.run(['exiftool', '-j', '-a', '-G1', '-u', '-ee', out], capture_output=True, text=True).stdout)[0]
        for k, v in t.items():
            tag = k.split(':')[-1]
            if any(w in tag for w in ('GPS', 'Latitude', 'Longitude', 'Make', 'Model', 'Serial', 'Software', 'Artist', 'Comment', 'Owner', 'Creator', 'Location', 'City', 'MakerNote', 'Lens')) and v not in ('', 'none') and not str(v).startswith('(Binary'): bad.append(f'{k}={str(v)[:40]}')
        if Image.open(src).getexif().get(274, 1) != Image.open(out).getexif().get(274, 1): bad.append('rotation lost')
    return name, f"{r['badge']}{'' if s is None else f', independent score {s:.1f}, ours {r.get(chr(115)+chr(99)+chr(111)+chr(114)+chr(101)):.1f}'}", bad
if __name__ == '__main__':
    faults = 0
    with mp.Pool(2, maxtasksperchild=4) as pool:
        for name, said, bad in pool.imap(check, report['files']): faults += bool(bad); print('BAD' if bad else 'ok ', name[:44], '|', said, '|', '; '.join(bad))
    print(f"{len(report['files'])} files, {faults} with faults, median saving {report['medianSaving']}%"); sys.exit(bool(faults))
