# Phase 1 results

31 December 2026. This answers the gates in [the plan](plan.md), section 8. Every measurement is in `results/phase-1/`, by file and device.

**In short:** photos, screenshots, PDF and GIF pass their savings targets on a computer, by a wide margin. Video passes on a Windows laptop with a hardware encoder, though only 6 of 11 camera clips got smaller there. Nothing has been tried on a phone or in Safari yet, so no gate that names a phone is fully passed.

## The gates

| Type | Needed | Measured | Verdict |
|---|---|---|---|
| Photos | 15% median, 30 seconds and 300 MB on the Android phone | **37.6%** over 37 photos. Here it took 6 seconds typically and 18 at worst, with about 270 MB for 12 megapixels. Photos of 14 to 19 megapixels went over, to 345 to 402 MB | **Savings pass. Phone time and memory not tested** |
| Phone screenshots | 30% median, 30 seconds and 300 MB on the Android phone | **50.9%** over 23 screenshots. Memory was 243 MB or less at normal phone sizes, but 392 MB for one of 2160 x 3840 | **Savings pass. Phone not tested**, and very tall or 4K screenshots are over the memory budget |
| Ultra HDR and motion photos | HDR layer and motion clip intact | The HDR layer in 3 files, and the motion clip in 1, came out identical byte for byte in both modes. Two of the HDR files are small samples and one was made by us | **Pass on 4 files.** The plan wants more from real phones |
| PDF, photos up to 300 DPI | 12% median, checks pass on all | **20.6%** over 10 files. Checks passed on all | **Pass** |
| PDF, photos above 300 DPI | 40% median, checks pass on all | **75.2%** over 10 files. Checks passed on all | **Pass** |
| Video, Windows laptop (Surface Pro 7+, Edge, hardware H.264) | Half the clips reach the marks, with a 25% median among them | **9 of 14**, saving 16 to 89% with a median of 46% (43% if the first run of one clip counts, see below). That is 6 of 11 camera clips and all 3 screen recordings, which we made from screenshots | **Pass on this device**, narrowly for camera clips. Slow: up to 170 seconds a clip |
| Video, Linux, information only | The same | With Chrome's software encoder: 0 of 13 clips at the first marks of 80 and 70. At the chosen marks of 70 and 65, 5 of 14, saving 24 to 47% with a median of 38% | Does not count. Phones and a Mac are **not tested** |
| HDR and HEVC video | 15% | No work started, as the plan orders | **Not tested** |
| GIF | 8% median, every frame decodes in three browsers | **34.5%** over 12 files. Every frame decodes in Chrome and Firefox | **Savings pass. Safari not tested** |
| Under a size limit | 80% of files fit | See below. Every photo, screenshot, PDF and GIF fitted | **Pass** for images, PDF and GIF. The one video fitted too, at half the width and height and with clear loss |

### Under a size limit

| Files | Limit | Fitted | Labelled "Visible quality loss" |
|---|---|---|---|
| Phone photos | 100 KB | 37 of 37 | 37 |
| Phone photos | 200 KB | 37 of 37 | 35 |
| Phone screenshots | 100 KB | 23 of 23 | 16 |
| Phone screenshots | 200 KB | 23 of 23 | 5 |
| PDFs with photos | 200 KB | 20 of 20 | 20 |
| PDFs with photos | 1 MB | 20 of 20 | 1 |
| GIF | Half the original | 12 of 12 | 5 |
| One-minute 1080p video | 10 MB | 1 of 1 | 1 |

A limit of 100 KB nearly always shows on a 12-megapixel photo. That is honest for this mode, and the label says so.

## What needs a decision or a device

1. **Video marks: settled at 70 average and 65 for the weakest tenth.** See the next section.
2. **Phones.** One Android phone and one iPhone have to open the page. The page is published on GitHub Pages for this, at https://tien-lam.github.io/compress-zone/.
3. **A Mac**, if one is available, for video. The Windows laptop is done.

## Why the video mark is 70

The owner asked Claude to judge this. Claude compared still frames of two phone clips, saved at 80, 75 and 70, with their originals. The frames were the fastest-moving, the stillest and one more from each clip. Each was viewed at double size, in the area that changed most and in the darkest area. Three clips made by the page itself at the new marks were checked the same way, at three times size.

| Mark | What could be seen | Size, good encoder (x264) |
|---|---|---|
| 80 | No difference found | 58% larger on one clip, 9% larger on the other |
| 75 | No difference found without hunting for it | 2% and 25% smaller |
| 70 | Slight softening of soil, wood grain and dark mesh at double size. No blocks, smearing or banding seen, in motion or in the dark | 30% and 41% smaller |

- **Why not 80 or 75:** they mostly pay to copy the phone's own compression noise. On ordinary phone clips that leaves little or no saving.
- **Why not lower:** 70 is where the score's own scale puts "high quality", which is what the badge says. Nothing below it was looked at.
- **Why 65 for the weakest tenth:** the frames that were looked at came from clips whose weakest tenth scored 67 to 73. A mark of 60 would have allowed frames worse than any seen.
- At 70 and 65, x264 made 7 of 8 short clips smaller, by 12 to 78%.

**What this could not judge:** flicker, shimmer, pulsing at regular points and jerky motion, because stills do not show them. Hardware encoders on phones may also fail in ways x264 does not. Play some results on a phone before launch. The dark areas checked were small, and no night clip was included.

## Settings after phase 1

All values live in `src/settings.ts`.

| Setting | Value | Status |
|---|---|---|
| Photo, PDF photo and GIF score | 85 | Confirmed. Savings are well above the targets at this mark |
| Video marks | 70 average, 65 for the weakest tenth | **Chosen by eye**, see "Why the video mark is 70" |
| Size-limit floor | Score of 50, and the smallest dimensions in the plan | Confirmed. Everything fitted without going lower |
| PDF damage limit | 5 | **Confirmed.** Correct files gave 0.07 to 2.5. Files broken on purpose gave 33 to 123 |
| Reduce PDF photos above | 300 DPI, to 200 DPI | Confirmed |
| Extra saving needed over "No change" | 5% of the original | Kept |

**Limits for a job.** These are starting values from this computer. Phones will lower them.

| Limit | Value | Reason |
|---|---|---|
| Photo time | 30 seconds | Slowest here was 18 seconds |
| PDF time | 120 seconds | About 1 to 2 seconds per megapixel of photos. Pages not checked in time keep their original pictures |
| PDF file size | 100 MB | The file is held several times over while it is read, written and compared |
| PDF decoded pixels | 100 megapixels in all, 25 in one picture | 100 megapixels is about 120 seconds of work here. One picture of 8 megapixels already peaks near 320 MB |
| Time to look inside a PDF before starting (phase 3) | 3 seconds | Reading took under 0.7 seconds for all but the largest file |
| Time to choose a video bitrate | 30 seconds | **Not met on the Surface.** It took 5 to 24 seconds here, but whole runs on the Surface took 9 to 170 seconds, most of it choosing and checking rather than writing the file. Phase 4 has to make this faster. It does not grow with length, because only three short sections are tried |
| Test clip before the first video (phase 4) | 2 seconds | Judgement, to be checked on phones |

**"Typical effect" text for Recommended**

| Type | Text |
|---|---|
| Photos | "Usually a third to a half smaller" |
| Screenshots and graphics | "Usually about half the size" |
| PDF | "PDFs with photos: usually 15 to 45% smaller, more if the photos are very sharp. Text-only PDFs: a few percent" |
| GIF | "Usually 10 to 50% smaller" |
| Video | "Depends on the clip and your device" |

## What else was learned

**PDF**
- 42 output files were compared with an independent reader (Poppler). Text matched in all, every page looked the same, and `qpdf --check` was clean except for two files whose originals already had the same faults.
- Forms, links, bookmarks, tags, attachments and language are compared object by object after every write. Signed files are refused. Files with a password work with 40, 128 and 256-bit protection, and keep it.
- The check inside the picture's entry is needed. A grey photo written as colour passed the damage check, because pdf.js repairs it silently. The entry check caught it.
- **Many real PDFs save little.** Of 21 unsigned, readable files from the pdf.js test collection, 8 hold pictures with transparency masks, which version 1 leaves alone. Handling pictures that have a mask is the most useful next step for PDF.
- **The ready-made qpdf build cannot repair damaged files.** Three slightly damaged PDFs that desktop qpdf repairs were refused. Phase 3 should build qpdf itself, which also lets us measure its memory properly.

**Photos and GIF**
- Phone photos often carry more hidden data than a 100 KB limit allows: one had 18 MB of motion clip, another 151 KB of private camera data. Under a size limit only the camera, date, orientation, location and colour profile are kept when the rest would take over a tenth of the limit, and the result says what was left out.
- The camera data that some Samsung S8 files hold breaks `jpegtran`, so "No change" returns those untouched.
- GIFs above about 1 megapixel per frame are slow (over 60 seconds for 55 frames) and use up to about 400 MB. They need a size cap or a progress estimate.

**Video**
- Mediabunny lost the location and marked an "English" sound track as undetermined. Phase 4 should replace only the picture track and keep the rest of the file's own structure.

- **Clips that are already compressed well stay as they are.** On the Surface, 5 of 11 camera clips would not shrink at the marks, and it took 12 to 170 seconds to find that out. Phase 4 should stop as soon as the first trials show it.
- Location was lost in 2 of the finished files there without being named in the list of dropped parts, only in the structure comparison. The page must tell people until that is fixed.
- In one run on the Surface, a single frame of ten scored hundreds of points too low, so that file came out at 974 KB. The same setting passed in a second run, at 379 KB. The cause is not known. A trial with such a frame is now repeated once. The repeat was tested by forcing it, not on a real case.

**Everything**
- The quality score was compared with a separate implementation on 12 pictures. From a score of 80 up they agree within 0.6 points. Below 65 ours reads up to 1.7 points higher.
- Files stay on the device: 15 ways of sending data out were tried from inside the page, and the page's policy stopped all of them. Without the policy, 14 got through. A policy cannot stop a page from navigating to another address, so our own code still has to be reviewed for that.
- **GitHub Pages is weaker than the planned host.** It ignores `public/_headers`, so the policy is written into the page instead. That covers the page but not its workers, which are the parts that read the files. The workers were seen to request only the page's own parts. The public app needs a host that sends the headers.
- The page ran in Firefox 162 for a photo, a screenshot, two PDFs, a video and GIFs.

## Changes from the plan

- PNG uses our own small colour adjustments and libimagequant. sqz saved about as much but took 36 to 55 seconds.
- Raw pictures inside a PDF, not only JPEG ones, are turned into JPEG when they pass the same checks.
- "No change" also repacks the JPEG photos inside a PDF without altering a pixel.

## Not done, and why

- **Comparison with compress1mb and a PDF site.** This work environment is not allowed to reach those sites. It needs that access, or someone to run ten files by hand.
- **What an iPhone hands over, all phone timings, Safari, video on a Mac.** These wait for the devices.
- **HDR.** Not started, as ordered.
- **WebP.** Recognised but not compressed yet. It has no gate, and it is part of phase 2.
