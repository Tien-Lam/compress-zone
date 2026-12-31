#!/usr/bin/env bash
# Makes the test files that could not be found under a free licence, from the ones that were.
# Run after fetch-testfiles.ts. Needs ffmpeg (x264, x265, vp9), Python with Pillow, qpdf, and npm install.
set -euo pipefail
cd "$(dirname "$0")/../testfiles/large"
v=video; mkdir -p made "$v" gif pdf special
ff() { ffmpeg -nostdin -y -v error "$@"; }
gifit() { # clip start seconds width fps name
  ff -ss "$2" -t "$3" -i "$1" -vf "fps=$5,scale=$4:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=$6" "gif/$7.gif"; }
gifit $v/iphone-1080p.mov 0 3 480 12 bayer:bayer_scale=4 clip-iphone &
gifit $v/phone-1080p-a.mp4 1 3 400 12 sierra2_4a clip-phone-a &
gifit $v/phone-1080p-portrait.mp4 2 3 270 12 bayer:bayer_scale=3 clip-portrait &
gifit $v/phone-720p-a.mp4 0 3 480 10 none clip-720p &
wait
gifit $v/phone-1440x1080.mp4 0 2.5 360 12 sierra2_4a clip-1440 &
gifit $v/flir-low-bitrate.mp4 1 4 240 10 bayer:bayer_scale=5 clip-thermal &
gifit $v/iphone-live-photo-h264.mov 0 2.5 320 15 floyd_steinberg clip-live &
wait
# Screen recordings: real app screenshots scrolled and paused, encoded at a phone recorder's bitrate.
i=0; for app in StreetComplete Omni-Notes mastodon-android; do i=$((i+1))
  ls screenshots/$app-*.png | head -4 | xargs -I{} echo "file '$PWD/{}'" > made/$app.txt
  ff $(ls screenshots/$app-*.png | head -4 | sed 's/^/-i /') -filter_complex \
    "[0]scale=1080:1920,setsar=1,format=rgb24[a];[1]scale=1080:1920,setsar=1,format=rgb24[b];[2]scale=1080:1920,setsar=1,format=rgb24[c];[3]scale=1080:1920,setsar=1,format=rgb24[d];[a][b][c][d]vstack=4,loop=-1:1,fps=30,trim=duration=12,crop=1080:1920:0:'1920*(floor(t/4)+clip((mod(t,4)-2)/1.2,0,1))'" \
    -c:v libx264 -preset fast -b:v 8M -minrate 6M -maxrate 10M -bufsize 8M -x264-params nal-hrd=cbr -pix_fmt yuv420p -t 12 $v/screen-recording-$i.mp4 &
done; wait
# One minute at a phone's bitrate, from two real clips repeated.
ff -stream_loop 9 -i $v/phone-1080p-a.mp4 -t 60 -c copy $v/one-minute-1080p.mp4 &
# Extra tracks, dates and places.
printf '1\n00:00:00,000 --> 00:00:02,000\nHello\n' > made/s.srt
ff -i $v/phone-720p-a.mp4 -f lavfi -i "sine=440:d=3.6" -i made/s.srt -map 0:v -map 0:a -map 1:a -map 2 -c:v copy -c:a aac -c:s mov_text -timecode 01:00:00:00 \
  -metadata:s:a:0 language=eng -metadata:s:a:1 language=fra -metadata creation_time=2024-05-06T07:08:09Z -metadata location=+48.8584+002.2945/ special/two-audio-subtitle-timecode.mov &
ff -t 4 -i $v/iphone-1080p.mov -vf scale=1280:-2 -c:v libvpx-vp9 -b:v 6M -deadline realtime -cpu-used 5 -c:a libopus $v/clip-vp9.webm &
ff -t 2 -i $v/iphone-1080p.mov -map 0:v -vf scale=1280:-2,format=yuv420p10le -c:v libx265 -preset fast -x265-params log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc -color_primaries bt2020 -color_trc arib-std-b67 -colorspace bt2020nc -tag:v hvc1 special/hdr-hlg.mov &
wait
head -c 600000 $v/phone-720p-a.mp4 > special/broken.mp4
python3 - <<'P'
from PIL import Image
import struct
a=Image.open('photos/Google-Pixel-2.jpg'); g=a.convert('L').resize((a.width//4,a.height//4))
xmp=b'<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description hdrgm:Version="1.0" xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/"/></rdf:RDF></x:xmpmeta>'
a.save('special/ultra-hdr-style.jpg','MPO',save_all=True,append_images=[g],quality=93,exif=a.getexif(),xmp=xmp)
a.resize((1600,1200)).convert('CMYK').save('special/cmyk.jpg',quality=90)
a.resize((1600,1200)).convert('L').save('special/grey.jpg',quality=92)
b=open('photos/Apple-iPhone-5.jpg','rb').read(); open('special/broken.jpg','wb').write(b[:len(b)//2])
s=Image.open('screenshots/NewPipe-03.png').convert('RGB').resize((540,960))
s.save('special/animated.png',save_all=True,append_images=[s.rotate(k) for k in (2,4)],duration=100)
r=Image.open('graphics/Issue-280-dotnet.png').convert('RGBA'); r.save('special/transparent.webp',lossless=True,exact=True)
import os; os.makedirs('../small/gif',exist_ok=True)
fr=[Image.open('photos/Google-Pixel-2.jpg').resize((120,160)).rotate(k*3).quantize(64) for k in range(4)]
fr[0].save('../small/gif/play-once-interlaced.gif',save_all=True,append_images=fr[1:],duration=80,interlace=1)
fr[0].save('../small/gif/local-palettes-loop3.gif',save_all=True,append_images=fr[1:],duration=[50,100,150,200],loop=3,disposal=2)
P
for q in 40:special/encrypted-40.pdf 128:special/encrypted-128.pdf 256:special/encrypted-256.pdf; do
  w=; [ "${q%%:*}" = 256 ] || w=--allow-weak-crypto
  qpdf $w --encrypt secret owner ${q%%:*} -- pdf/perf_images_jpeg_large.pdf ${q#*:}; done
rm -rf made
cd ../.. && node scripts/make-pdfs.ts
