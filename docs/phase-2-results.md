# Phase 2 results

31 December 2026. This answers the phase 2 gate in [the plan](plan.md), section 8. Every measurement is in `results/phase-2/`, by file.

**In short:** Compress Zone now works as an app for JPEG, PNG, WebP and GIF files. It passes every part of the gate that a computer can test. No real phone has been tried, so the phone budgets are **untested**.

## The gate

| Needed | Measured | Verdict |
|---|---|---|
| Phase 1 savings hold | Medians: photos **37.6%** over 37 (the same as phase 1), screenshots **50.8%** over 24 (was 50.9%), GIF **27.5%** over 12 (was 28.2%, target 8%) | **Pass** |
| WebP never larger or weaker than its badge, median reported | Median **12.4%** over 16. 4 of them were kept as they were. 9 of the 16 were made by us, 5 from screenshots and 4 from phone photos | **Pass** |
| Every badge matches an independent check | `scripts/check-results.py` shares no code with the app. It decodes with Pillow and scores with another build of SSIMULACRA2. No faults in any of the 13 sets | **Pass** |
| No location left when "Remove location" is on | ExifTool found none in photos and HDR photos in all three modes (at most 42 files each), nor in GIF and WebP with "No change" | **Pass** on these files. See "Known limits" |
| No output larger than its input | None, in any set | **Pass** |
| Size limits kept, or said not to be, with 80% fitting | See below: 90 of 91 fitted. The other was offered at its smallest size, and the app says that it is over | **Pass** |
| No cross-origin requests, no file data sent | `npm run leak-test` tried 15 ways out from the page and 7 from a worker, on the app and the test page. All were stopped | **Pass** |
| Full use offline | Tested in Chrome, Firefox and Safari's engine, with the network off after the first visit. The download is 1.9 MB | **Pass** |
| Budgets met on the Android phone | No phone here. On this computer some files go over 300 MB, see below | **Untested** |

With location removed, the median for 41 photos, HDR photos included, is 42.4%.

### Under a size limit

| Files | Limit | Fitted | Labelled "Visible quality loss" |
|---|---|---|---|
| Phone and HDR photos, location removed | 100 KB | 39 of 39 | 37 |
| Screenshots | 100 KB | 24 of 24 | 16 |
| WebP | 100 KB | 15 of 16 | 11 |
| GIF | Half the original | 12 of 12 | 6 |

### "No change", median saving

Screenshots 16.1%, photos 9.9%, WebP 1.0% and GIF 0.6%. Location was removed in the last three, which is part of the photo saving.

### Time and memory

Linux, 4 cores, Chrome, three files at once. Three at once makes each file slower than it would be alone.

| Files, Recommended | Slowest | Most memory for one file |
|---|---|---|
| Photos | 26 seconds | 402 MB |
| Screenshots | 31 seconds | 392 MB, or 497 MB under a size limit |
| WebP | 8 seconds | 376 MB |
| GIF | 39 seconds | 449 MB |

The app runs one file at a time on a phone, and refuses pictures over 24 megapixels and very large GIFs there. Those limits are guesses until a phone has been tried.

One photo of the 38, from a Sony phone, is damaged. The app refuses it and says so.

The same code was also run through the test page on GitHub's Mac and Windows computers and simulated phones. A simulated phone shows that the page works. It says nothing about a real phone's speed or memory.

## Where the app differs from the plan

- **Our own service worker** replaces vite-plugin-pwa. It is short, it names every file by its contents, and it adds the security policy to workers, which the plugin does not.
- **The stricter setting** is reached with "My settings", by moving the quality slider to 90. There is no separate button.
- **Videos and PDFs** get a "not supported yet" message, as the plan says. They still work on the test page.
- **The first test on phones** can use either the app or the test page, which moved to [`/test/`](https://tien-lam.github.io/compress-zone/test/).

## Known limits

- **Data hidden on purpose inside the picture itself is not removed.** "Remove location" keeps only the parts of a file that are known to be safe, so ordinary location and camera data goes.
- **Apple HDR photos** lose their brightness setting when private data is removed, so they may look a little different on an iPhone. The app says so.
- **Safari's engine** sometimes fails to load one part of the app the first time when offline. The cause is not known. The app tries once more, and that worked every time here.
- **GIFs in Safari:** still only the first frame is confirmed, as in phase 1.

## What GitHub Pages cannot do

Nothing is missing that the app needs. Two protections are weaker than the plan wanted, because Pages does not let a site set its own headers:

- On the very first visit, another site could show the app inside a frame. `frame-ancestors` works only as a header. After that visit the service worker adds it.
- `X-Content-Type-Options` is also added only from the second visit.

The rule that stops file data leaving is in the page itself, so it holds from the first visit.
