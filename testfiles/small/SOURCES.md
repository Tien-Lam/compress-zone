# Where these files come from

| Files | Source | Licence |
|---|---|---|
| `gif/local-palettes-loop3.gif`, `gif/play-once-interlaced.gif` | Made by `scripts/make-testfiles.sh` from `Google-Pixel-2.jpg` in [metadata-extractor-images](https://github.com/drewnoakes/metadata-extractor-images) | Its README allows any use |
| All other files in `gif/` | [Pillow](https://github.com/python-pillow/Pillow) `Tests/images`, commit `b9a0a0e88e20` | MIT-CMU |
| All files in `pdf/` | [pdf.js](https://github.com/mozilla/pdf.js) `test/pdfs`, commit `f64d50377478` | Apache-2.0, the licence of the repository. `160F-2019.pdf` is a public tax form of Luxembourg, kept there as a test |
| `video/everything.mov` | Made with ffmpeg from a second of `phone-1440x1080.mp4`, listed in `testfiles/manifest.json`, with invented subtitles, chapters, location and camera name added | as listed there |

Large files are not kept here. `testfiles/manifest.json` lists each one with its source, licence, commit and checksum, and `scripts/fetch-testfiles.ts` downloads them.
Never add the owner's own files, or anything made from them.
