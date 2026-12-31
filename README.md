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

Pick files, choose a mode, press the button, then save the results.

## Check a change

```
npm run check          types
npm test               unit tests
npm run leak-test      proves in a browser that files stay on the device (needs Playwright, after npm run build)
```

## Measure

```
npm run testfiles      downloads the large test files and checks their checksums
scripts/make-testfiles.sh && node scripts/make-pdfs.ts
npm run measure -- photos recommended testfiles/large/photos/*
```

Results go to `results/phase-1/`. `npm run firefox` does the same job in Firefox.

## Layout

| Folder | Contents |
|---|---|
| `src/core` | Readers and writers for each format, with no browser needed |
| `src/engines` | One module per file type, plus scoring and memory counting |
| `src/settings.ts` | Every target, floor and limit |
| `src/testpage` | The test page. Each file runs in a worker of its own |
| `engines` | Source and build scripts for our own WebAssembly |
| `public/engines` | The built WebAssembly. Rebuild with `npm run engines` |

## Licence

[AGPL-3.0-or-later](LICENSE). Work by others is listed in [public/licences.txt](public/licences.txt).
