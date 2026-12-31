"""Checks PDFs the app made with programs that share no code with it: Poppler and MuPDF draw the pages, Poppler reads the text, qpdf reads the structure.
python3 -I scripts/check-pdfs.py <results.json> <folder with outputs> <folders with originals...>   Needs: poppler-utils, mupdf-tools, qpdf, and pip install pillow numpy."""
import json, os, subprocess, sys, tempfile
import multiprocessing as mp
import numpy as np
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
report, outputs, sources = json.load(open(sys.argv[1])), sys.argv[2], sys.argv[3:]
def run(*a): return subprocess.run(a, capture_output=True, timeout=120)
# These programs skip pixels when they shrink a sharp photo, so busy ones differ at a low resolution for no fault of the file. A changed photo is drawn sharp and averaged down.
def draw(tool, path, page, password, sharp):
    dpi = '200' if sharp else '80'
    with tempfile.TemporaryDirectory() as d:
        if tool == 'poppler': run('pdftoppm', '-r', dpi, '-png', '-upw', password, '-f', str(page), '-l', str(page), path, d + '/p')
        else: run('mutool', 'draw', '-q', '-r', dpi, '-p', password, '-o', d + '/p.png', path, str(page))
        f = os.listdir(d); x = Image.open(d + '/' + f[0]).convert('RGB') if f else None; return None if x is None else np.asarray(x.reduce(5) if sharp else x).astype(int)
def structure(path, password):
    r = run('qpdf', '--password=' + password, '--json=2', '--json-key=qpdf', path); objects = json.loads(r.stdout)['qpdf'][1] if r.stdout else {}; n = dict.fromkeys(('pages', 'links', 'fields', 'tags', 'bookmarks', 'files'), 0)
    def walk(d):
        if isinstance(d, list): [walk(x) for x in d]
        elif isinstance(d, dict):
            n['pages'] += d.get('/Type') == '/Page'; n['links'] += d.get('/Subtype') == '/Link'; n['fields'] += d.get('/Subtype') == '/Widget'; n['tags'] += '/S' in d and '/P' in d and '/K' in d; n['bookmarks'] += '/Title' in d and '/Parent' in d; n['files'] += '/EF' in d; [walk(x) for x in d.values()]
    # Only what the document still uses. Leftovers of old versions of a file are rightly gone.
    seen, todo = set(), [json.dumps(objects.get('trailer', {}).get('value', {}).get('/Root'))]
    import re
    while todo:
        for ref in re.findall(r'"(\d+ \d+ R)"', todo.pop()):
            if ref not in seen:
                seen.add(ref); o = objects.get('obj:' + ref, {}); v = o.get('value', o.get('stream', {}).get('dict')); walk(v); todo.append(json.dumps(v))
    return n
def check(f):
    name, r, bad = f['name'], f.get('result'), []
    if not r: return name, 'no file: ' + f['failed'], bad
    out = os.path.join(outputs, name)
    if not r.get('output'): return name, r['badge'], ([] if r['badge'] == 'Original kept' else ['label without a file'])
    src = next(os.path.join(s, name) for s in sources if os.path.exists(os.path.join(s, name))); size, limit, pw = os.path.getsize(out), f['options'].get('limitBytes'), f['options'].get('password', '')
    if size != r['output'] or size > os.path.getsize(src): bad.append(f'size {size}')
    if limit and size > limit and not r.get('missed'): bad.append('over the limit without saying so')
    a, b = structure(src, pw), structure(out, pw)
    if a != b: bad.append(f'structure {a} became {b}')
    if run('pdftotext', '-upw', pw, src, '-').stdout != run('pdftotext', '-upw', pw, out, '-').stdout: bad.append('text differs')
    new = run('qpdf', '--password=' + pw, '--check', out)
    if new.returncode and not run('qpdf', '--password=' + pw, '--check', src).returncode: bad.append('qpdf: ' + new.stderr.decode(errors='replace')[:100])
    pages, worst = a['pages'], {}
    for tool in ('poppler', 'mupdf'):
        for page in sorted({1, 2, 3, pages // 2, pages} & set(range(1, pages + 1))):
            sharp = r['badge'] != 'No change'; x, y = draw(tool, src, page, pw, sharp), draw(tool, out, page, pw, sharp)
            if x is None: continue
            if y is None or x.shape != y.shape: bad.append(f'{tool} page {page} is gone'); continue
            d = np.abs(x - y); worst[tool] = max(worst.get(tool, 0), d.max() if r['badge'] == 'No change' else d.mean())
    for tool, w in worst.items():
        # A page is mostly empty, so an average over it hides local faults. Those are the job of the score; this looks for pictures that went wrong as a whole.
        if w > (0 if r['badge'] == 'No change' else 12 if r['badge'] == 'Visible quality loss' else 4): bad.append(f'{tool}: {w:.2f} off')
    return name, f"{r['badge']}, {pages} pages, " + ', '.join(f'{t} {w:.2f}' for t, w in worst.items()), bad
if __name__ == '__main__':
    faults = 0
    with mp.Pool(4) as pool:
        for name, said, bad in pool.imap(check, report['files']): faults += bool(bad); print('BAD' if bad else 'ok ', name[:44], '|', said, '|', '; '.join(bad), flush=True)
    print(f"{len(report['files'])} files, {faults} with faults, median saving {report['medianSaving']}%"); sys.exit(bool(faults))
