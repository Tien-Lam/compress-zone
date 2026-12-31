# compress-zone
Compress Zone (compress.zone): a web app that compresses files on your own device.

- [The plan](docs/plan.md)
- [Phase 1 results](docs/phase-1-results.md): what was measured, and which gates passed

At this stage the repository holds the phase 1 test page, not the product. It is published for testing at https://tien-lam.github.io/compress-zone/ by `.github/workflows/pages.yml`.

## Run the test page

Needs Node 22.18 or newer.

```
npm install
npm run build
npm run preview
```

Pick files, choose a mode, press the button, then save the results. "My settings" shows every setting for the types of files you picked.

## Check a change

```
npm run check          types
npm test               unit tests
npm run page-test      uses the page the way a person would (needs Playwright, after npm run build)
npm run knobs-test     tries settings chosen by hand on real files, and checks sizes and labels (needs npm run testfiles)
npm run leak-test      tries to send files off the device, from the page and from its workers
```

## Measure

```
npm run testfiles      downloads the large test files and checks their checksums
scripts/make-testfiles.sh && node scripts/make-pdfs.ts
npm run measure -- photos recommended testfiles/large/photos/*
```

Results go to `results/phase-1/`. `npm run firefox` does the same job in Firefox.

To try the page in any other browser, including Safari and phone emulators:

```
node scripts/anywhere.ts my-browser --device "what it runs on" files...
```

It prints an address to open. `.github/workflows/devices.yml` runs it on Android emulators, an iPhone simulator, Mac and Windows.

## Layout

| Folder | Contents |
|---|---|
| `src/core` | Readers and writers for each format, with no browser needed |
| `src/engines` | One module per file type, plus scoring and memory counting |
| `src/settings.ts` | Every target, floor and limit |
| `src/testpage/knobs.ts` | The settings a person can change, per type |
| `src/testpage` | The test page. Each file runs in a worker of its own |
| `engines` | Source and build scripts for our own WebAssembly |
| `public/engines` | The built WebAssembly. Rebuild with `npm run engines` |

## Licence

[AGPL-3.0-or-later](LICENSE). Work by others is listed in [public/licences.txt](public/licences.txt).
