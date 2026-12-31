# Compress Zone project plan

Version 7, 30 December 2026. Written to be read without any other context. This repository copy is the one the build follows. It answers five review rounds. Version 7 makes the small fixes from the two round 5 reviews, both of which judged the plan good to build. The reviews and the `experiments/` scripts named below are kept with the project's planning files, not in this repository.

## 1. The brief

The owner's goal: "compress anything without losing quality", as a PWA (an installable web app). The request for this plan: cover at least images, videos and PDFs, base the coverage on what people actually search for, and do everything locally so there are no server costs.

**In one paragraph:** build a static web app that compresses files inside the browser. Launch with PDF, images (JPEG, PNG, WebP, GIF) and video (MP4, MOV, WebM). Afterwards add HEIC to JPG, then audio, Office files and SVG. Every result says what was promised and what was checked. Compression never returns a file bigger than the original, and nothing is ever uploaded.

**Settled by the owner:** open source under AGPL; and an image quality score of 85 as the default, accepting that differences are very hard to see but not strictly invisible.

## 2. What people search for

US average monthly Google searches. All rows come from one dataset (seodata.dev, Google Ads figures, updated May to December 2026), so they are comparable with each other.

| Type | Main search term | US searches a month | Also searched | Launch order |
|---|---|---|---|---|
| PDF | [compress pdf](https://www.seodata.dev/keyword/compress-pdf) | 110,000 | pdf size reducer 33,100 | 1 |
| Video | [video compressor](https://www.seodata.dev/keyword/video-compressor) | 90,500 | compress video 33,100; [mp4 compressor](https://www.seodata.dev/keyword/compress-mp4) 12,100 | 1 |
| Images, any | [image compressor](https://www.seodata.dev/keyword/image-compressor) | 60,500 | compress image 22,200 | 1 |
| Any file | [file compressor](https://www.seodata.dev/keyword/file-compressor) | 49,500 | file size reducer 9,900 | 1 |
| GIF | [gif compressor](https://www.seodata.dev/keyword/gif-compressor) | 40,500 | gif size reducer 5,400 | 1 |
| PNG | [compress png](https://www.seodata.dev/keyword/compress-png) | 22,200 | reduce png size 2,400 | 1 |
| JPEG | [compress jpeg](https://www.seodata.dev/keyword/compress-jpeg) | 12,100 | jpeg image compressor 12,100 | 1 |
| Audio | [audio compressor](https://www.seodata.dev/keyword/audio-compressor) | 5,400 | [compress mp3](https://www.seodata.dev/keyword/compress-mp3) 2,400 | 2 |
| PowerPoint | [reduce powerpoint file size](https://www.seodata.dev/keyword/compress-powerpoint) | 1,900 | compress powerpoint 1,000 | 2 |
| Word | [compress word document](https://www.seodata.dev/keyword/compress-word-document) | 1,300 | reduce word file size 480 | 2 |
| Excel | [reduce excel file size](https://www.seodata.dev/keyword/compress-excel-file) | 1,000 | compress excel file 720 | 2 |
| SVG | [svg compressor](https://www.seodata.dev/keyword/svg-compressor) | 720 | compress svg 480 | 2 |
| WebP | [webp compressor](https://www.seodata.dev/keyword/compress-webp) | 720 | compress webp 480 | 1 |
| HEIC | [compress heic](https://www.seodata.dev/keyword/compress-heic) | 90 | **heic to jpg 246,000** | 2, first |

Do not add the rows up: Google groups close variants, so the same searches can appear under several terms. "Audio compressor" also includes people looking for music-production gear.

What this changes in the product:

- **Four types carry the compression demand.** PDF, video, images and GIF far outweigh audio, Office and SVG, so all four are in the public launch.
- **Many people have a size limit to meet.** Adobe keeps a [page just for 100 KB PDFs](https://www.adobe.com/in/acrobat/online/compress-pdf-100kb.html), "[gif compressor for discord](https://www.seodata.dev/keyword/gif-compressor)" has 1,900 US searches, and "[compress jpeg to 100kb](https://microsaashq.com/keyword-research/compress-jpeg-to-100kb)" is reported at 40,500 with no country given. A size-limit mode ships with every launch type.
- **India appears much larger than the US** for PDF and image terms: 1.6 million for "compress pdf" and 347,000 for "image compressor" ([Ahrefs](https://ahrefstop.com/websites/compress2go.com), a different source, so not directly comparable). A modest Android phone is therefore a test gate in every phase, and common size limits are one-tap buttons.
- **HEIC to JPG is the largest number in the table, but it is conversion, not compression.** It sits outside the request, so it is the first release after launch. Until then the app recognises HEIC and says it is not supported yet.
- **Search competition is strong.** Adobe, Smallpdf and iLovePDF hold the [top three US results](https://linkdr.com/keyword/compress+pdf) for "compress pdf" (July 2026 snapshot). Traffic will not come quickly.

### Other local tools, and where this one differs

Privacy alone is not a difference, because several free tools already work locally. This table comes from the product reviews, which read each tool's own page or press coverage. Squoosh and sqz were run in phase 5, see [phase-5-results.md](phase-5-results.md). The others were not.

| Tool | Covers | Gap |
|---|---|---|
| [compress1mb](https://compress1mb.pages.dev/) | Images, GIF, PDF, video, audio, archives, with a custom size limit | Turns PDF pages into pictures when needed; no quality check mentioned; has ads |
| [Nanofile](https://peerlist.io/usewok/project/nanofile) and [Vidshift](https://www.fastcompany.com/91616289/best-free-compression-tools-privacy) | Images, PDF, Office, SVG, audio; video on the second site, with a target size | Two separate sites |
| [Squoosh](https://github.com/GoogleChromeLabs/squoosh) | Images | Images only |
| [FileFork](https://github.com/reserban/filefork) | Images, video, audio, PDF | No size limit mentioned |
| [Pressly](https://github.com/nsvk13/pressly) | Video, audio, with a size limit | No images or PDF |
| [sqz](https://joseprio.github.io/sqz/) | Images, with quality scores | Images only; no size limit |
| [ihatepdf](https://dev.to/pranav_mailarpawar_7039f2/i-ran-ghostscript-inside-a-browser-tab-to-build-a-free-pdf-compressor-2hd9) | PDF | Fixed presets |

**Position:** results that are checked, with the check shown, and PDFs that keep their text, links and forms. Covering every type in one place, size limits and local processing are expected features, not differences. No ads and public source support the claim. Before launch we run the same files through these tools, and claim to be better only where the numbers say so.

## 3. The three modes and what they promise

JPEG, MP4 and MP3 files are already compressed. Re-packing them without change saves a few percent at most, and any large saving discards some data.

| Mode, as the user sees it | Promise | Typical effect shown beside it |
|---|---|---|
| **No change** | Every pixel, sample and page is identical | "Small savings, about 0% for video" |
| **Recommended** (default) | Smaller, with a quality check. The badge on each result says how strong the promise is | Per type, from phase 1 results. Until then: "Smaller, by an amount that depends on the file" |
| **Under a size limit** | Gets under your limit if the file allows it | "You choose the size" |

### Pass marks

The image metric is SSIMULACRA2, whose [scale](https://manpages.ubuntu.com/manpages/plucky/man1/ssimulacra2.1.html) puts 70 at "high quality" and 90 at "impossible to distinguish at 1:1". All targets live in one settings file.

| Type | Check in Recommended mode | Badge when it passes |
|---|---|---|
| JPEG, PNG, WebP | Score of 85 or more on every checked crop. Transparent images are scored on a dark and a light background, and the worse result counts | Looks the same |
| Photos inside a PDF | Score of 85 on crops of **each changed image**, under the scoring rule below; damage check on every page with a changed image; structure unchanged | Looks the same |
| Video | Crops of sampled frames: average of 70 and 10th percentile of 65, chosen in phase 1 | High quality |
| GIF | Worst sampled frame scores 85 or more | High quality |
| Audio, Office | Defined when they are built | High quality |

**Scoring rule, for every type and mode.** Both pictures must have the same pixel size, so compare at the size of the result:

- **Dimensions unchanged:** compare crops of the decoded original and the decoded result at their own full resolution. Never compare at a lower resolution, because that hides damage.
- **Dimensions or DPI reduced:** first shrink the original to exactly the result's pixel size, with the same filter that made the result. Then compare crops of the two.
- **All shrinking uses Lanczos or area averaging, fixed in the settings file.** Comparing against an original shrunk with the same filter cannot reveal a poor filter: with nearest-pixel shrinking, files passed at 85 that scored 20 to 83 against a Lanczos original. For video, check what the browser's own resize does before relying on the score.
- **Crops start on multiples of 16 pixels,** because JPEG works in small blocks. Images below about 1 megapixel are scored whole.
- The second case measures compression damage, not the detail lost by shrinking. So the row always shows the old and new dimensions or DPI, and **a file reduced under a size limit never earns "Looks the same"**. "High quality" is the best it can get.
- **One exception:** in Recommended mode, a PDF photo reduced from above 300 DPI to 200 DPI may earn "Looks the same", because it keeps its size on the page. Its row says "photos reduced to 200 DPI; less detail when zoomed or printed large".

Every result carries exactly one of these badges, and size-limit results also show the size reached:

| Badge | Meaning |
|---|---|
| No change | Pixels, samples and pages are identical |
| Looks the same | Differences are very hard to see at normal size. Never used for a file reduced in dimensions or DPI under a size limit |
| High quality | Very good quality, small differences possible. Also used for size-limit results scoring 70 to 84, and for reduced ones scoring 70 or more. A reduced file's badge names its new size, such as "High quality at 800 x 600". Video must meet its Recommended marks (average 70, 10th percentile 65) to earn this badge in any mode |
| Visible quality loss | Scored below 70, or video below its Recommended marks. Only possible under a size limit |
| Original kept | The file was returned untouched, with the reason |

A conversion, such as GIF to MP4, uses the badge its score earns plus "Converted to MP4". Conversions can make a file bigger, so the row shows the expected size change and the user decides.

The details behind a badge say "checked on sample areas", because large files are never scored in full. Video and GIF earn "Looks the same" only if a blind test with at least five people shows they cannot tell the files apart.

A fourth choice, **My settings**, shows the settings themselves for each type of file that was picked (owner's request, 31 December 2026). Recommended stays the default and does not change.

| Type | What can be set |
|---|---|
| JPEG | Quality to keep (score 30 to 95), longest side, colour detail, hidden extras such as previews and the motion clip |
| PNG | Quality to keep, number of colours, dotted or flat gradients, longest side |
| GIF | Quality to keep, number of colours, dotted or flat gradients, one frame in 2, 3 or 4, longest side |
| PDF | Quality of photos to keep, highest DPI of photos or no reduction |
| Video | Quality to keep, resolution, frames a second, sound |

Rules for My settings:

- **The badge comes from the measured score, never from the setting.** The marks are the ones in the tables above, so a file set to 50 says "Visible quality loss". A file with reduced dimensions, DPI or frames never says "Looks the same".
- **Colours, dimensions, DPI and frames chosen by hand are honoured even when the score falls below the quality set,** because they were asked for. The quality slider then limits only the loss added on top. The one exception is a PDF photo that cannot reach the quality at a low DPI: it is tried at a higher DPI, and the row says so.
- **Any saving counts,** not just 5%, but the result is never larger than the original or than "No change".

### What to expect

Measured figures come from the review rounds. The samples were small: photos under 2 megapixels, generated PDFs and short clips. They show direction, not forecasts. Phase 1 replaces them with results from real phone files.

| Type | No change | Recommended |
|---|---|---|
| JPEG | 0.6 to 6% on 30 files | Median 22% in one test (19 of 21 files smaller) and 9% in another, both at a score of 85. At 90 the typical file got **bigger** |
| PNG | [0 to 60%](https://dev.to/convertilo/i-benchmarked-6-wasm-image-codecs-in-the-browser-here-is-what-beats-the-server-1dlb), depending on the file | 44 to 72% on 5 images even at a score of 90, using sqz |
| PDF | 59% on one text PDF; near 0% for scans | 12 to 18% on photos and one scan at 85, before reducing oversized images |
| Video | About 0% | 38 to 82% on 6 clips with a good encoder (x264). Chrome's software encoder on Linux met the marks on only 1 of 11. Phone encoders not measured |
| GIF | About 0% with our prototype; gifsicle managed 4 to 14% | 2 to 22% on 6 clips near a score of 85, median about 8% |

### Rules for every mode

1. If Recommended fails its check, or its extra saving over "No change" is under 5% of the original file size, use the "No change" result. If that is not smaller either, return the original. **Exception:** if the user asked to remove data, never return the untouched original. Return it with only that data removed, or say it could not be removed.
2. The badge describes the result actually delivered, not the mode requested.
3. When the original is kept, give the true reason, which `verify` returns: already small, ran out of time, this device can't do it, or not supported yet. Suggest a size limit where that would help.
4. Keep dimensions, frame rate, page count and file format unless the user chooses otherwise. One exception: Recommended reduces PDF images above 300 DPI to 200 DPI. The row says so before work starts, because it affects printing and zooming, and it can be turned off.
5. Keep colour profile, orientation, date, location and other metadata. "Remove location and camera data" is an option.
6. KB means 1,000 bytes, the stricter reading, so any upload form accepts the result.
7. If a size limit cannot be met, say so plainly, show the smallest size reached, let the user keep that file, and suggest a next step such as fewer pages or a shorter clip.
8. "Original" means the file the browser handed over. Where a phone changes files first (see phase 1), say "compared with the file your phone gave us".

## 4. Engine for each file type

| Type | No change | Recommended | Licence |
|---|---|---|---|
| JPEG | MozJPEG `jpegtran`, **our own WebAssembly build** | [@jsquash/jpeg](https://github.com/jamsinclair/jSquash) (MozJPEG) | IJG, BSD-3-Clause; Apache-2.0 |
| PNG | @jsquash/oxipng, `optimiseAlpha` off | [sqz](https://www.npmjs.com/package/@joseprio/sqz) true-colour lossy PNG, against libimagequant palette; smallest that passes wins | Apache-2.0; MIT; GPL-3.0-or-later |
| WebP | @jsquash/webp lossless with `exact: 1`, only when the source is lossless | @jsquash/webp | Apache-2.0 |
| PDF | [qpdf in WebAssembly](https://www.npmjs.com/package/@neslinesli93/qpdf-wasm), with our own packing of fonts, scans and repeated parts | The same, and photos re-encoded with MozJPEG and put back by qpdf; pages rendered for checks by pdf.js | Apache-2.0, ISC; pdf.js Apache-2.0 |
| Video | Repackage only | [Mediabunny](https://mediabunny.dev/guide/introduction) with the device's own encoder | MPL-2.0 |
| GIF | Our encoder in exact mode | **Our own lossy GIF encoder** (see below) | Ours |
| HEIC (after launch) | Not offered | Decode with libheif, save as JPEG | LGPL-3.0 |
| Audio (after launch) | Return the original | Mediabunny | MPL-2.0 |
| DOCX, PPTX, XLSX (after launch) | Re-zip, with embedded images through the "No change" image route | Same, with the lossy image route | fflate, MIT |
| SVG (after launch) | SVGO, risky plugins off | Same | MIT |

The first review checked the launch engines' licences and found them compatible with AGPL-3.0-or-later. libheif's comes from its npm listing. gifsicle is not: it is GPL version 2 only. Every compiled engine ships its own notice and records the exact source commit, since AGPL requires matching source.

**Not used, and why:**
- **Ghostscript.** It deleted form fields and accessibility tags in both reviewers' tests, and its download is about 11 MB. No option in this plan uses it. Phase 3 tried it again on 120 real files: see [phase-3-results.md](phase-3-results.md).
- **ffmpeg.wasm.** Its own docs call it [significantly slower than native](https://docsearch.algolia.com/mcp/docs/repo/ffmpegwasm/ffmpeg.wasm).
- **sqz for GIF.** Five of six lossy runs failed. It remains a candidate for PNG.
- **JPEG XL.** Too few apps and upload forms accept it.

### JPEG and WebP

1. **Look first.** Detect multi-picture JPEGs, which is how [Android's Ultra HDR](https://developer.android.com/media/platform/hdr-image-format) stores its HDR layer. Rewriting them naively deletes that layer without any visible sign. Phase 1 prototypes processing the main image and re-attaching the others with corrected offsets. Until that passes, return the original and explain. Under a size limit, offer "Make it smaller without the HDR layer", stated before work starts. Treat **any data after the main image** the same way, including the video in [motion photos](https://developer.android.com/media/platform/motion-photo-format): a plain `jpegtran` run deleted one without an error. Animated WebP is not supported yet, and the app says so. CMYK JPEGs make the encoder fail, so detect them and use only `jpegtran`.
2. **Decode in WebAssembly**, not canvas, because canvas converts colours. Put the colour profile and orientation back afterwards.
3. **Search on crops.** Pick up to four 512 by 512 crops, favouring detail, about 1 megapixel in total. Run up to 6 quality steps on those crops only. Scoring a whole 12-megapixel photo took 2.1 GB of memory in testing, so it is never done.
4. **Encode the full image once** and check it on up to four different crops. On failure, raise quality once and retry, then fall back under rule 1.
5. **Budgets for a 12-megapixel photo on the reference Android phone:** under 300 MB, counted as peak WebAssembly memory plus pixel buffers held. The time target is 15 seconds, with a hard limit of 30 seconds and progress shown. A desktop-class test machine needed about 12 seconds before the final check, so the target needs work. In order: start from the source's estimated quality and use fewer steps; score crops in two workers; turn off progressive encoding, which cut the encode from 3.9 to 1.5 seconds for a file 1.5% bigger. Past the hard limit, use the best passing result, or fall back.

The metric is [fast-ssim2](https://docs.rs/crate/fast-ssim2/0.8.2/source/README.md) (BSD-2-Clause). A reviewer compiled it to a 76 KB WebAssembly file.

### PNG

- sqz scores whole images itself, which breaks the crop rule. On a 1080 by 2400 screenshot it took 44 to 95 seconds and about 400 MB, and its palette mode did not finish. Use it only if it can be tuned on crops or patched to accept a fixed step.
- Otherwise use libimagequant with crop scoring, or oxipng alone. This is the default on phones until sqz meets the budgets.
- Animated PNGs always take the lossless route.

### PDF

**The route is proven for plain RGB photos only.** `experiments/pdfa.mjs` read a 3-page photo PDF with qpdf's JSON output, re-encoded each JPEG with MozJPEG, and wrote them back with `--update-from-json`. The file went from 1.19 MB to 0.51 MB at a fixed quality of 80, without scoring. **Do not reuse that script as it is:** it writes grey photos as colour, which leaves the page unreadable while `qpdf --check` and the image score both pass.

- **Make every replaced image agree with its PDF entry.** Channel count and bit depth must match. Width and height must match the new data, so update them when the image is reduced. Rewrite `/Filter` and `/DecodeParms` to describe the new data, since an old colour setting left there shifts the colours. Encode grey photos as one-channel JPEG (`color_space: 1`). On any mismatch, keep the original image.
- **Undo outer filters first.** Images stored with several filters, a `/Decode` array or an ICC profile are handled explicitly or left alone.
- **Images above 300 DPI:** try the version reduced to 200 DPI first, scored against the original reduced to the same pixel size with the same filter. If it fails, or the user turned reduction off, keep the full size and use the next step.
- **Images at or below 300 DPI, or kept at full size:** re-encode, and score crops of the decoded image at its own resolution.
- **If that fails too,** put back that image's original data and carry on with the others. One bad image never spoils the file.
- **Score decoded images, not rendered pages.** The browser's own shrinking made a score of 85 impossible for 600 DPI images in testing, and blank paper raised whole-page scores by up to 16 points.
- **Entry check, after writing:** reopen the output PDF, read each changed image's JPEG header, and compare its channels, bit depth, width and height with its PDF entry. pdf.js quietly corrects channel mismatches that make a page unreadable in Chrome's viewer and Poppler, so this comparison is the guard against them, not the damage check. In automated tests, also render with PDFium or Poppler.
- **Damage check, separate from the score:** render every page that contains a changed image at 200 DPI, before and after, and average both down in 8 by 8 blocks. The starting limit is an average difference of 5 out of 255 inside each changed image's area. Measured this way, correct reductions gave 0.5 to 0.9 and a leftover colour setting gave 42 to 82. If an image fails, put back its original data. Phase 1 must confirm the limit, and measure the time and memory of rendering at 200 DPI on the phone.
- **Rendering in a worker:** pdf.js expects a page, so give it custom `CanvasFactory` and `FilterFactory` options. If the prototype shows that fails, let it draw from the page through its own workers, as a stated exception to section 6. Host its fonts, character maps and WebAssembly files ourselves, and include them in the offline download.
- If time runs out, put the original images back on unchecked pages.
- Handle 8-bit RGB and grey photos. Black-and-white scans are packed as lossless JBIG2, and CMYK photos are only packed better. JPEG 2000 is left alone. A photo with a separate mask can change, unless its colours were mixed with a background (`/Matte`). Skip any image that is itself used as a mask, that a stamp or pattern also uses, or that is not found drawn on a page.
- **Save what nobody sees, in every mode.** Leave out font tables that no PDF reader uses, except in fonts that a form offers for typing. Keep identical pictures, fonts and colour profiles once. Pack streams again.
- **Find each image's displayed size from the page content.** Walk the drawing commands, track the transform, follow nested forms, and look the name up in the page's resources, which qpdf lists with object numbers. pdf.js uses its own labels, so it is used only for rendering. Use the largest placement. If one cannot be resolved, do not reduce that image.
- Never turn pages into pictures.
- If the file is marked PDF/A, keep its own object-stream setting, because the older PDF/A-1 standard does not allow them.
- Ask for the password on encrypted files, and save with the same protection. This worked on the one 256-bit file tested. If it is not possible, say so before starting.
- For large files, use qpdf's option to write streams to separate files. Inline JSON turned a 104 MB PDF into 138 MB of text.
- Refuse digitally signed files by default, because any rewrite breaks the signature.
- Limit by total decoded pixels as well as file size, since a small PDF can hold huge images. Phase 1 sets both limits.
- **Structure check on every file:** page count, text, form fields, links, bookmarks, tags, language, attachments and annotations must match. "No change" also compares decoded image streams.
- **Fallback engine:** MuPDF's image rewriter also kept structure in review tests, but needs our own build. Build it only if the qpdf route fails on structure or on writing images back.

### Video

- **Keep the container.** MP4 stays MP4, MOV stays MOV, WebM stays WebM. MKV waits until after launch, since no search demand was found for it. "Save as MP4" is offered as a choice, and then the audio is converted to AAC, because a report on [Apple's forum](https://developer.apple.com/forums/thread/722399) describes other audio in MP4 playing silently on iPhones. Browsers that cannot encode AAC do not offer it for files with other audio.
- **Copy the audio** untouched in every other case.
- **Structure check on every video, in every mode:** track count and types, languages, rotation, duration, frame count, date, location and camera model. In testing, Mediabunny's defaults dropped location, reset the date and lost a second audio track without an error. Use `metadataFormat: 'mdta'` for MOV, read tags from the input and set them explicitly. Do not rely on Mediabunny's `discardedTracks`: subtitle and timecode tracks vanished in testing while it stayed empty.
- **Count tracks with a separate reader of the file's track headers.** Video, audio and subtitle tracks must survive, or the app asks first. Timecode and timed-metadata tracks, which [iPhone clips may carry](https://developer.apple.com/documentation/quicktime-file-format/timed_metadata_media.md), may be dropped only if the row says so.
- **Codec:** H.264 for MP4 and MOV; VP9 for WebM. If the source is HEVC and the device can encode HEVC, use HEVC, since the user's file already needed it.
- **Choosing the bitrate:** take the three hardest two-second sections (most data per second). Score 512 by 512 crops from about 10 frames in each, avoiding keyframe positions. Use at most 4 bitrate steps within a time budget set in phase 1. Whole frames are never scored: one 4K frame took 9 seconds and 1.4 GB.
- **Score the finished file, not only the trials.** After the full encode, score the same sections again. That result sets the badge and the phase 1 gate. If it fails, raise the bitrate once, then fall back. Trial averages were 2 to 9 points too high in testing.
- **Know when to stop:** if a higher bitrate raises the score by less than 1 point, the encoder is at its limit. Return the original and suggest a size limit.
- **Predicting the size:** use separate, evenly spaced sections, because the hardest ones misjudged some files by up to 82%. Refuse early only when the estimate is clearly larger than the original. Track the real size during the full encode and stop if it is heading past 90% of the original.
- **The device decides.** Encoders differ so much that one may never reach the marks. The self-test records this per device, and there the app offers only "Under a size limit". If ordinary computers prove weak, x264 in WebAssembly is an option for short clips on desktop; confirm its licence first.
- **HDR is common on iPhones,** which [record HDR](https://support.apple.com/guide/iphone/change-video-recording-settings-iphc1827d32f/15.0/ios) unless told not to. But Safari may hand over a changed copy, so phase 1 checks that first. If HDR files do arrive, it tries 10-bit HEVC output that stays HDR. The fallback is a choice the user must make: "Convert to standard colour (may look slightly different)", with a preview. Refuse only if both fail. To score HDR, convert source and output to standard colour the same way, compare those, check that HDR tags match, and confirm by eye.
- **Trust but test the encoder.** `isConfigSupported` is not enough, and [Firefox has open bugs](https://www.remotion.dev/docs/mediabunny/webcodecs-bugs). Before the first job, encode and decode a short clip and check frames and timing.
- **Mediabunny's own worker:** nothing to do. Our security policy allows `blob:` workers, which our own workers need too, so its worker file does not need hosting. In phase 1 everything worked without it.
- **Private windows** may have no private file storage; Firefox [turned it off there](https://bugzilla.mozilla.org/show_bug.cgi?id=1785125). Test for it before starting. Without it, keep short clips in memory up to a limit, and ask the user to open a normal window for larger ones.
- **Phones may pause the page** when locked. Request a wake lock, tell the user to keep the app open, and on return either continue or restart the job cleanly.

### GIF

gifsicle's licence rules it out and sqz fails on ordinary GIFs, so we write our own encoder. The method is public and small: while packing pixels, accept a near-identical colour when it extends a repeated pattern.

The first prototype (`experiments/gif.mjs`) had a bug that let colour errors exceed the limit, so its figures are withdrawn. Start from the corrected `experiments/round-2/gif-fixed.mjs`. On six 1.5-second clips, at settings nearest a score of 85, it saved 2, 3, 6, 9, 13 and 22%. It still lacks a frame-difference step and palette sharing, which should help. A unit test must prove that no decoded pixel exceeds the error limit.

The corrected script still has three known faults to fix first: it crashes when the transparent colour's index lies outside the palette, it scrambles interlaced GIFs, and it always writes "loop forever". The GIF check therefore also compares frame count, frame delays and loop count.

Expect modest savings at this quality. The stronger use for GIF is "Under a size limit", where more loss is the user's choice.

The GIF page opens on "Under a size limit" whatever the gate says. "Convert to MP4" arrives with video in phase 4 and is hidden where the browser cannot encode video, such as Firefox on Android.

### Under a size limit

- **Images:** search quality, then reduce dimensions in steps after telling the user.
- **PDF:** step image quality and DPI down through fixed levels.
- **Video:** check first whether the audio alone exceeds the limit, and say so if it does. Otherwise set the bitrate from the limit, the duration and the audio size; encode; retry once if over. Offer lower resolution when the bitrate gets too low.
- **GIF:** raise the lossy setting, then reduce colours, then dimensions.
- **Where the search stops** (starting values, in the settings file):

| Type | Lowest score | Smallest dimensions | Limits tested in phase 1 |
|---|---|---|---|
| Images | 50 | 800 pixels on the long side | 100 and 200 KB |
| Photos in PDFs | 50 | 100 DPI | 200 KB and 1 MB |
| GIF | 50 | 240 pixels wide | Half the original size |
| Video | 50 on average | 360 pixels on the short side | 10 MB for a one-minute clip |

- Scores follow the scoring rule in section 3. Below these floors, stop and report the smallest size reached. Below a score of 70, show the "Visible quality loss" badge beside the preview.
- One-tap limits differ by type and live in the settings file. Images: 20, 50, 100, 200 KB and 1 MB. PDF: 100, 200, 500 KB, 1, 2 and 5 MB. GIF: 1, 5, 10 and 20 MB. Video: 10, 20, 50 and 100 MB. They are labelled by size, not by service, because services change their limits. Every type also has a field for any size, in KB or MB.

### Unsupported files

Ask first: "We can't shrink this type yet. Put it in a ZIP instead?" Show the real saving, and offer nothing if there is none. The home screen lists supported types.

## 5. Browser support

| Capability | Chrome, Edge | Safari (Mac, iPhone) | Firefox desktop | Firefox Android |
|---|---|---|---|---|
| Images, GIF, PDF | Yes | Yes | Yes | Yes |
| [Video encoding](https://caniuse.com/webcodecs) | Yes | Full from 26 | From 130, needs the self-test | **No** |
| [Audio encoding](https://caniuse.com/mdn-api_audioencoder) | Yes | From 26 | From 130, [no AAC](https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API/Codec_selection) | **No** |
| [Save straight to disk](https://caniuse.com/mdn-api_window_showsavefilepicker) | Yes | No: download or share sheet | No: download | No: download |
| [Receive shared files](https://caniuse.com/mdn-manifests_webapp_share_target) when installed | Yes | No | No | No |

About 92% of users have the full video API. That figure covers the API, not H.264 encoding in particular, so the real share may be lower. On Safari, video needs version 26 or later. Others get a clear message.

## 6. Architecture

```
Drop / pick / share a file
        |
  Detect type from file bytes (not the extension)
        |
  Job queue on the main thread  -- progress, cancel, memory budget
        |
  Worker per engine, loaded only when needed
   image | gif | pdf | video | zip
        |
  Verify: smaller? opens? passes the promised check?
        |
  Result: download, save, share, or original returned
```

- **Stack:** TypeScript, Vite, Preact, our own service worker (first planned with vite-plugin-pwa). Static output, no backend, no accounts.
- **Engine contract:** every engine implements `probe(file)`, `compress(file, options, onProgress, signal)` and `verify(input, output)`. `verify` returns the promise actually met, or the reason it was not, and the badge comes only from that. Cancelling ends the worker and starts a new one, because a running WebAssembly call cannot be interrupted.
- **Jobs at once:** one on phones. On desktop, as many as fit a memory budget, never more than half the processor cores, and only one video. A worker is ended after any large job, because WebAssembly memory never shrinks.
- **Loading:** the page shell stays under 150 KB compressed. Engines load on first use and are cached.
- **Offline:** "Make available offline" downloads all engines and requests persistent storage. Safari can delete site data after [seven days without use](https://developer.mozilla.org/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria), so the app rechecks on start and says if engines must be fetched again.
- **Temporary files:** video streams through the browser's private storage, written with the synchronous handle in a worker. Check free space first, allowing for two copies of the output. Delete leftovers after success, cancel, and on the next start after a crash.
- **Single-threaded WebAssembly at launch**, so no special isolation headers are needed.
- **Untrusted files** are decoded only in workers, apart from the possible pdf.js exception in section 4. A crash or time-out fails that file, not the app.

**Privacy.** Every page ships this policy as a header, starting with the phase 1 test page, with an automated test that tries to leak data by fetch, image, form and beacon:

```
default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' blob:;
media-src 'self' blob:; worker-src 'self'; form-action 'none'; object-src 'none';
base-uri 'none'; frame-ancestors 'none'
```

In Chrome this policy allowed everything the engines need. It blocks workers and fetches from `blob:` addresses, `data:` images and inline styles, so set Vite's `assetsInlineLimit` to 0 and keep inline styles out of prerendered pages.

A policy cannot block every route: page navigation still gets through. So the claim is one people can check: "Nothing is uploaded. Once loaded, it works with the network off, and the source is public." A "Make available offline" button beside it shows the download size and when it is ready. If an engine is missing offline, the app says so. No third-party scripts, fonts or analytics.

**Hosting and cost.** Cloudflare Pages' free plan covers this: [500 builds a month, 20,000 files, 25 MiB per file](https://developers.cloudflare.com/pages/platform/limits/index.md). Cost does not rise with use. The only expected expense is the domain, compress.zone, which the owner has bought.

## 7. Screens

1. **Home:** one large drop area, the supported types, "Files stay on this device. Nothing is uploaded." and a link to the source.
2. **Queue:** a row per file with progress, sizes, percent saved, badge and cancel. Any format change is stated on the row before it starts. "Download all" makes a ZIP. On iPhone, results open the share sheet so videos and photos can go to Photos.
3. **Options:** the three modes with their typical effect, one-tap size limits and a field for any size. Below them, My settings with its sliders and menus in plain view, only for the types that were picked.
4. **Compare:** a slider for images and GIF, a side-by-side page for PDF, a synced frame for video.
5. **A landing page per type**, each being the working tool with that type preselected, prerendered for search engines. Headings use real search phrases, such as "[how to reduce a pdf file size](https://www.seodata.dev/keyword/how-to-make-a-file-smaller)" (27,100 US searches).

Accessibility target is WCAG 2.2 AA. All text sits in one file so it can be translated.

## 8. Build phases

Work does not move on until a gate passes. Each gate has a number and a consequence.

**Reference devices:** one modest Android phone and one iPhone on iOS 26, belonging to or borrowed by the owner. *Models still to be named.* Without an iPhone, the release notes say "not verified on Safari". Without an Android phone, the app makes no public claim about phones and uses conservative size limits there. These exceptions apply to every later gate that names both phones. Video is also judged on one ordinary Windows or Mac computer.

### Phase 1: prove the risky parts

Do these in order, because the early answers can change the later work. Steps 3 and 4, and the prototypes in step 5, may go ahead while step 2 waits for a phone and hosting. HDR work may not.

1. **Test page, first release: file picker only.** For each picked file it shows size, type, codec, HDR, every track type, dimensions and whether location is present. No engine is needed.
2. **Check what an iPhone hands over.** Pick the same HDR clip and the same photo through Photos and through Files, and compare, noting the picker options and the page's accepted types. [Developers report](https://developer.apple.com/forums/thread/731042) that videos from Photos arrive already compressed, and a [WebKit bug](https://bugs.webkit.org/show_bug.cgi?id=207088) records photos converted to JPG with location removed. These reports are old, so test. **No HDR work starts before this.** If Photos always gives standard-colour H.264, HDR waits until after launch. If files are changed, the app tells iPhone users how to supply the untouched file. On the Android phone, note how many of its photos are Ultra HDR or motion photos.
3. **Compile** `jpegtran` and fast-ssim2 to WebAssembly, and **collect at least 80 freely licensed files:** phone photos including Ultra HDR and motion photos; phone screenshots and transparent and animated PNGs; GIFs including interlaced, play-once and out-of-range transparency; scans, text PDFs, forms, tagged, PDF/A, signed and encrypted PDFs; PDFs with grey, ICC-profile, `/Decode` and multiple-filter images; PDFs with colour photos both above and below 300 DPI; CMYK JPEGs; WebP; WebM; one-minute video clips; iPhone HDR and HEVC video; videos with two audio tracks, subtitles, timecode and location; screen recordings; and broken files. Every gate that reports a median needs at least 10 files, or the count is stated beside the result. Small files are kept in the repository with their source and licence. Large ones are fetched by a script that checks their checksums. Never commit the owner's own files or outputs made from them.
4. **Quick comparison.** Run about 10 of the freely licensed files through compress1mb and one leading PDF site, recording size and whether text, links and forms survive. This shows early whether our position holds.
5. **Test page, second release: photos, PNG and video.** Build those prototypes, then time them on the devices. The page reports saving, scores (average and 10th percentile for video), time, encoder used, failures and memory as defined in section 4. It has one stress file per type and a button to export results and output files.
6. **Test page, third release: PDF, then GIF, then "Under a size limit".** Then judge the gates. The owner, and anyone else available, also looks at video and GIF results to catch marks that are plainly too low or too strict.

The owner will be asked to open the page on the phones about three times.

**Phase 1 hands over:**

- a results file with every measurement, by file and device
- the settings file, with confirmed scores, floors and damage limit
- the time budget for choosing a video bitrate
- the PDF limits for file size and decoded pixels
- the time limits for the phase 3 scan and the phase 4 clip
- the "typical effect" text for each type
- a pass, a fail or "not tested" for each gate, with its consequence

| Type | Gate, all at the pass marks in section 3 | If it fails |
|---|---|---|
| Photos | Median saving of 15% on phone photos; memory budget and 30-second limit met. Judged on every photo the app attempts, counting a returned original as 0%. Only Ultra HDR and motion photos returned by design are left out, and their number is reported | Time: the steps in section 4. Savings: show the owner the numbers for 80 |
| PNG phone screenshots and graphics | Median saving of 30%; 30 seconds and 300 MB on the Android phone | Use libimagequant with crop scoring, then oxipng alone |
| Ultra HDR and motion photos | HDR layer and video intact in No change and Recommended | Return the original with an explanation at launch |
| PDF, photos at or below 300 DPI | Median saving of 12%; structure and damage checks pass on all | Same as the next row |
| PDF, photos above 300 DPI | Median saving of 40%; same checks | First see which part failed. Try MuPDF only for structure or write-back failures. For scores or savings, open the PDF page on "Under a size limit" |
| Video, judged separately on the Android phone, the iPhone and the computer | At least half the phone clips and screen recordings reach the marks, with a median saving of 25% among those | On that device, offer only "Under a size limit" |
| HDR and HEVC video, if such files arrive | Median saving of 15%, still HDR | Offer the standard-colour choice; otherwise return the original |
| GIF | Median saving of 8%; every frame decodes in three browsers | Offer only "Under a size limit" until "Convert to MP4" arrives |
| Under a size limit, each type | 80% of files get under the limits listed in section 4, leaving out files whose text and structure alone exceed them | Show the owner the numbers and the main cause. If that is black-and-white scans, bring them forward ahead of audio, Office and SVG |

Linux results are information only for video. Where the targets come from: photos sit between the two measured medians of 9% and 22%. PDF at 12% is the low end of what was measured. The 40% is arithmetic, not a test: going from 400 to 200 DPI removes three quarters of the pixels. PNG at 30% is a cautious step below the 44 to 72% measured on five images. GIF matches the corrected prototype's median. The 80% success rate is a judgement about what users would accept, set before measuring. Video is set below the 38 to 82% a good encoder reached.

### Phase 2: app shell, images and GIF

**Built.** See [phase-2-results.md](phase-2-results.md). The phone budgets are untested.

- A plain "not supported yet" message for every other file type, including PDF and video. The ZIP offer waits for phase 5.
- Queue, workers, all three modes, compare slider, offline install, security policy, then GIF last.
- *Gate, on the test set:* the phase 1 savings hold for photos, PNG and GIF. WebP results are never larger than the input or weaker than their badge, and their median saving is reported. Every badge matches an independent check. With "Remove location" on, no delivered file contains a location in any fallback case. No output larger than its input. Size-limit results are at or under the limit, or say they are not, and the 80% success rate holds. No cross-origin requests and no request carrying file data. Full use offline once engines are cached. Budgets met on the Android phone.
- Then a **quiet public version** goes online, with the source public and the owner's approval, to get real devices testing early. A "Report a problem" link offers technical details the user can read and copy, without file names.

### Phase 3: PDF

**Built.** See [phase-3-results.md](phase-3-results.md). The Android phone part of the gate is untested.

- All three modes, password prompt, signature refusal, structure check.
- *Gate:* the phase 1 saving holds. The structure check passes on every file. In Recommended mode, every changed image scores 85 or more, measured as section 4 describes. In every mode, every changed image passes the entry check and no page fails the damage check. The 80% size-limit success rate holds. A 20 MB scan finishes on the Android phone without a crash, within a time set from phase 1 (starting point: 2 minutes).

### Phase 4: video

**Built.** See [phase-4-results.md](phase-4-results.md). The phone parts of the gate are untested. HDR is deferred to phase 6, and saving MOV or WebM as MP4 is not offered yet.

- All three containers, the structure check, the size-limit mode, self-test, prediction, cancel, wake lock, storage clean-up, the HDR choice.
- *Gate:* the phase 1 savings hold. Tracks, date and location survive, and no delivered video contains a location when "Remove location" is on. Copied audio is byte-identical and plays. The 80% size-limit success rate holds. A 2 GB file completes on a laptop, with memory growing by less than 200 MB between 10% and 90% of the job. A 500 MB clip completes on both phones within a time set from phase 1 (starting point: twice the clip's length). iPhone HDR clips behave as decided in phase 1. Private windows work or explain why not. Opt-in GIF to MP4 works.

### Phase 5: public launch

**Prepared, not launched.** See [phase-5-results.md](phase-5-results.md) and [launch.md](launch.md). Open: both phones, and the tools that could not be reached.

- Landing pages, accessibility pass, Android share target, the ZIP offer for unsupported files, and the full comparison with other local tools, including compress1mb.
- *Gate:* both phones pass a full manual run. Published claims match the comparison results.

### Phase 6: after launch

1. HEIC to JPG. 2. HDR video, if it was deferred. 3. Audio, Office, SVG and MKV, each with its own check defined first.

### Testing

- Unit tests for detection, quality search, badges, the GIF error limit and the "never larger" rule.
- The test set runs on every change in Playwright: the real Chrome channel, Firefox, and WebKit on a macOS runner, which is [the closest to Safari](https://playwright.dev/docs/browsers) but not the same. Real Safari is checked by hand on the reference iPhone at every gate from phase 1.

## 9. What is needed from the owner

1. **Two phones and a computer:** the models of one modest Android phone and one iPhone they can test with, and one ordinary Windows or Mac computer. Needed during phase 1. Without the computer, the app makes no public claim about video on computers.
2. **A hosting account** and approval to publish. Needed for the phase 1 test page and the quiet release after phase 2. The repository exists: [Tien-Lam/compress-zone](https://github.com/Tien-Lam/compress-zone), public since 31 December 2026 with the owner's approval.
3. **The name.** The owner bought the domain **compress.zone** on 30 December 2026. "Compress Zone" is the app's working name, assumed from the domain and not yet confirmed. The project was first called "Conpressor".

Already decided on 30 December 2026: AGPL-3.0-or-later with public source, linked from the app at the version it is running; and a default image score of 85.

## 10. Risks

| Risk | What we do about it |
|---|---|
| Real phone photos behave differently from test images | Phase 1 gate on real files, before any app code |
| "Without losing quality" is read as literally lossless | Badges state the promise met; "lossless" is never used for lossy results |
| Large files crash phones | Crops for scoring, one job at a time, memory budgets, worker restarts, phone tests from phase 1 |
| Our own GIF encoder has bugs | Decode every output and compare; test in three browsers; MP4 as fallback |
| iPhone video gains little | Separate HDR and HEVC gate; size-limit mode still works |
| Video encoders differ, and some may never reach the marks | Judge each device separately; size-limit mode where they fall short |
| An iPhone changes files before the app sees them | Tested first in phase 1; users are told how to supply the original |
| A damaged PDF image passes a check | Match image entries, score inside each image, check every entry again in the written file, and render every changed page |
| Small WebAssembly packages get abandoned | Pin versions, host copies, keep build scripts |
| sqz is very new, from one author | Pin it; libimagequant and oxipng cover PNG without it |
| Little search traffic at first | Specific landing pages; lead with checked results and intact PDFs |
| Others copy the app | Accepted with AGPL; copies must stay open too |

## 11. Not in version 1

Accounts, cloud sync, payments, native apps, batch folders, video editing, OCR, PDF merging, RAR or 7z output, and format conversion beyond the choices above.

## 12. How sure this is

This section is as it stood before phase 1. What phase 1 measured since is in [phase-1-results.md](phase-1-results.md).

- **Measured in review, in Node or desktop Chrome on Linux:** JPEG, PNG, PDF and GIF savings, the effect of resolution and resizing on scores, hidden video tracks, video with software encoders, scoring memory and time, the grey-photo PDF fault, one encrypted PDF, metadata loss in video, and the security policy. Samples were small and mostly not phone files.
- **From cited pages:** search volumes, browser support, hosting limits, other tools.
- **Untested:** every phone, Safari, Firefox, hardware video encoders, HDR, what an iPhone hands over, the `jpegtran` build, signed PDFs, real scans, and the displayed-size step for PDF images.
- **Judgement, to be tuned in phase 1:** the video and GIF marks, crop sizes, DPI levels, the 5% and 10% minimum savings, the time limits, the size-limit floors and success rate, the damage limit, and the gate percentages.
