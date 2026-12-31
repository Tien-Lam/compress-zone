"""Scores what several tools made of the same videos: python3 -I scripts/compare-videos.py <folder with originals> <tool name>=<folder>...
Six frames of each, whole, average and worst. The frame count must be the same. Needs ffmpeg, and: pip install pillow numpy ssimulacra2"""
import os, subprocess, sys, tempfile
def frames(path, wanted, to):
    pick = '+'.join(f'eq(n\\,{n})' for n in wanted)
    subprocess.run(['ffmpeg', '-nostdin', '-y', '-v', 'error', '-i', path, '-vf', f'select={pick},scale=in_color_matrix=bt709:in_range=tv,format=rgb24', '-map', '0:v:0', '-fps_mode', 'passthrough', f'{to}/%d.png'], check=True)
def count(path): return int(subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', path], check=True, capture_output=True, text=True).stdout.strip().strip(','))
if __name__ == '__main__':
    from ssimulacra2 import compute_ssimulacra2
    src, tools = sys.argv[1], dict(a.split('=', 1) for a in sys.argv[2:])
    for name in sorted({n for d in tools.values() for n in os.listdir(d) if n.endswith(('.mp4', '.mov'))}):
        a = f'{src}/{name}'; n = count(a); wanted = [int((i + 0.4) / 6 * n) for i in range(6)]
        for tool, d in tools.items():
            b = f'{d}/{name}'
            if not os.path.exists(b): continue
            if count(b) != n: print(name, tool, f'{n} frames became {count(b)}'); continue
            with tempfile.TemporaryDirectory() as x, tempfile.TemporaryDirectory() as y:
                frames(a, wanted, x); frames(b, wanted, y); v = [compute_ssimulacra2(f'{x}/{i}.png', f'{y}/{i}.png') for i in range(1, 7)]
            print(name, tool, f'{100 - 100 * os.path.getsize(b) / os.path.getsize(a):.1f}% smaller, average {sum(v) / 6:.1f}, worst {min(v):.1f}', flush=True)
