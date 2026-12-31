# Phase 4 results: video

31 December 2026. This answers the phase 4 gate in [the plan](plan.md), section 8. Every measurement is in `results/phase-4/`, by file.

**In short:** Compress Zone now handles MP4, MOV and WebM videos, and can save a GIF as an MP4. It passes every part of the gate that a computer can test. On a MacBook, 7 of 11 clips got smaller, by **58%** in the middle. On a Surface it was 6 of 11, by 37%. The rest keep their original, with the reason. **No real phone has been tried, so those parts are untested.**

## The gate

| Needed | Measured | Verdict |
|---|---|---|
| Phase 1 savings hold: at least half the clips reach the quality marks, 25% saved in the middle | MacBook, Safari: 7 of 11, middle 58%. Surface, Edge: 6 of 11, middle 37% | **Pass** |
| Sound, subtitles, chapters, date and location survive | Every delivered file, in every mode, checked with ffmpeg. The MacBook files were also checked with Apple's own reader | **Pass** |
| With "Remove location" on, no video holds a location | 15 clips and the review's difficult files. Data inside the pictures goes too | **Pass** |
| Copied sound is identical and plays | Every packet compared | **Pass** |
| 80% fit under a size limit (half of each file) | MacBook 11 of 11, Surface 11 of 11 | **Pass** |
| A 2 GB file finishes on a laptop, with less than 200 MB more memory between 10% and 90% | 2,054 MB, 53 seconds of video, in Chrome on Linux: done in 75 seconds. Memory went from 477 to 566 MB. The clip is made of noise, so it could not fit its 100 MB limit, and the app said so | **Pass** |
| A 500 MB clip finishes on both phones | No phones here | **Untested** |
| iPhone HDR clips behave as decided | HDR is not supported yet, and the app says so. The original is kept | **As decided** |
| Private windows work or explain why not | Smaller results are held in memory. Larger ones are refused with the reason. Tried by switching the storage off, not in a real private window | **Pass, by simulation** |
| GIF to MP4 | 7 of 7 converted, 81% smaller in the middle | **Pass** |

Emulated Android phones and an iPhone simulator were also tried. Their video parts break down by themselves, so they show only that the app fails politely there.

## What each browser does

| Browser | Result |
|---|---|
| Safari 27 on a MacBook | 1 to 5 seconds a clip. HEVC takes 25 seconds |
| Edge on a Surface | 7 to 47 seconds a clip. The same computer once took 3 minutes. It had almost no free memory, so these times are rough |
| Chrome on Mac | All 6 clips tried got smaller |
| Chrome on Linux and in our Windows test, with no video chip | Few clips get smaller. The app keeps the rest |
| Firefox on Windows | Kept every original. The app says so before the start, and names browsers that do better |

After those runs, two things were changed that were not measured there again: which picture size is chosen under a limit, and how fast the quality search closes in.

## How it works now

- **Only the picture is made again.** Everything else in an MP4 or MOV is copied as it stands by a writer of our own. So sound, subtitles, chapters, dates and tags cannot be lost because a library does not know them. WebM files, and MP4 files stored in many small parts, are written from scratch, and parts that would be lost keep the original or are listed.
- **Every finished file is read again.** The number of frames, tracks, languages, length, rotation, shape, date, location and camera name must match, and the picture is scored again.
- **Large files go to the browser's private storage,** not to memory. Results under 50 MB (30 MB on a phone) stay in memory. Stored ones are removed when the row is removed, when a job stops, and at the next start after a crash.
- **Under a size limit,** the app looks for the picture size that looks best, and makes the file once more when room is left.

## What was found and fixed

- **The phase 1 faults stay fixed:** wrong scores in Safari on large pictures, squashed shapes, and lost sound, location, subtitles and chapters.
- **The last frame of an iPhone clip** no longer goes missing in Safari: 85 of 85 frames. A clip with a skipped frame is never delivered.
- **The app's score was too kind** on some clips, because it looked at the same few spots. It now moves over the whole picture. This lowers some savings, honestly.
- **An independent review found faults in 9 areas.** The worst: clips of half an hour and more failed at the very end, old QuickTime sound was damaged without a warning, a location inside Motion JPEG pictures survived "Remove location", and a small hostile file could crash the page. All were fixed. Small notes on single tracks of a WebM can still be lost without a word.
- **Copying a long clip without its location** took 84 seconds and now takes 1.

`scripts/check-videos.py` shares no code with the app. It also looks for flicker and stuck motion in every frame. It found none.

## Known limits

- **Not supported yet:** HDR, transparent and spatial video, and MKV. The original is kept, with the reason.
- **MOV stays MOV and WebM stays WebM.** Saving them as MP4 is not offered yet.
- **HEVC becomes H.264** where the browser cannot make HEVC, as in Edge on the Surface. The app says so.
- **Largest file:** 4 GB on a computer, 500 MB on a phone.
- **"No change" saves nothing on video.** It can still remove the location.
- **Under a tight limit** the first tenth of a second can look worse than the rest, because the device's encoder starts slowly.
- **"Remove location"** leaves out subtitles, timecodes and measurements, because they can hold a location, and lists them. It refuses a file whose picture format it cannot look into.
