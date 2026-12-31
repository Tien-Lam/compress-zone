# compress-zone
Compress Zone (compress.zone): a web app that compresses files on your own device.

- [The plan](docs/plan.md)
- [Phase 1 results](docs/phase-1-results.md): what was measured, and which gates passed
- [Phase 2 results](docs/phase-2-results.md): the same for the app
- [Phase 3 results](docs/phase-3-results.md): the same for PDFs
- [Phase 4 results](docs/phase-4-results.md): the same for video
- [Phase 5 results](docs/phase-5-results.md): preparing the launch, and the comparison with other tools
- [Launching at compress.zone](docs/launch.md): what is left to do, step by step

The app is at https://tien-lam.github.io/compress-zone/. It handles JPEG, PNG, WebP, GIF, PDF, MP4, MOV and WebM, works offline, and never sends your files anywhere. It is an early version, and search engines are asked not to list it.

The test page, which shows every measurement, is at https://tien-lam.github.io/compress-zone/test/. Both are published by `.github/workflows/pages.yml`.

## Run it

Needs Node 22.18 or newer.

```
npm install
npm run build
npm run preview
```

The app opens at `/` and the test page at `/test/`.

## Check a change

```
npm run check          types
npm test               unit tests
npm run app-test       uses the app the way a person would, offline included (add -- firefox or -- webkit)
npm run page-test      uses the test page the way a person would (needs Playwright, after npm run build)
node scripts/live-test.ts <url>  uses the published app, as the publish workflow does each time
npm run knobs-test     tries settings chosen by hand on real files, and checks sizes and labels (needs npm run testfiles)
npm run leak-test      tries to send files off the device, from the page and from its workers
```

## Measure

```
npm run testfiles      downloads the large test files and checks their checksums
scripts/make-testfiles.sh && node scripts/make-pdfs.ts
npm run measure -- photos recommended testfiles/large/photos/*
```

Results go to `results/phase-1/`, or elsewhere with `--phase phase-2`. Add `--keep folder` to keep the output files, then `scripts/check-results.py`, `scripts/check-pdfs.py` for PDFs or `scripts/check-videos.py` for videos, checks them with programs that share no code with the app. `npm run firefox` does the same job in Firefox.

To try the page in any other browser, including Safari and phone emulators:

```
node scripts/anywhere.ts my-browser --device "what it runs on" files...
```

It prints an address to open. `.github/workflows/devices.yml` runs it on Android emulators, an iPhone simulator, Mac and Windows.

## Layout

| Folder | Contents |
|---|---|
| `src/app` | The app: queue, results, compare, saving, offline. All its words are in `text.ts` |
| `src/pages` | The words of the home page and of the page for each type. Numbers are read from `results/` |
| `site.json` | The address the site is built for, and whether search engines may list it |
| `scripts/keep-published.ts` | Keeps the parts of earlier versions on the site for a week, for pages that are still open |
| `src/jobs` | Runs each file in a worker of its own |
| `src/core` | Readers and writers for each format, with no browser needed |
| `src/engines` | One module per file type, plus scoring and memory counting |
| `src/settings.ts` | Every target, floor and limit |
| `src/testpage/knobs.ts` | The settings a person can change, per type |
| `src/testpage` | The test page, served at `/test/` |
| `engines` | Source and build scripts for our own WebAssembly |
| `public/engines` | The built WebAssembly. Rebuild with `npm run engines` |

## Licence

[AGPL-3.0-or-later](LICENSE). Work by others is listed in [public/licences.txt](public/licences.txt).
