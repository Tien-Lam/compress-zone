# Phase 3 results: PDF

31 December 2026. This answers the phase 3 gate in [the plan](plan.md), section 8. Every measurement is in `results/phase-3/`, by file.

**In short:** Compress Zone now handles PDFs in every mode. It passes every part of the gate that a computer can test. Real PDFs get about **14% smaller** in the middle, and half of them between 6% and 43%. Before this phase that was 3%. PDFs made of large photos still save much more. No real phone has been tried, so that part is **untested**.

## The gate

| Needed | Measured | Verdict |
|---|---|---|
| Phase 1 saving holds, photos up to 300 DPI: 12% median | **20.6%** over 10 files made by us (the same as phase 1) | **Pass** |
| The same above 300 DPI: 40% median | **75.2%** over 10 files made by us (the same) | **Pass** |
| The structure check passes on every file | All results, in every mode. Files that cannot be read are refused | **Pass** |
| Recommended: every changed picture scores 85 or more | Lowest score 85.0 | **Pass** |
| Every changed picture agrees with its entry, and no page fails the damage check | No entry faults. The largest difference on a delivered page was 2.4 of 255 in Recommended and 4.6 under a size limit, against a mark of 5 | **Pass** |
| 80% fit under a size limit | Files made by us: 20 of 20 under 200 KB, 16 of 16 under 1 MB. Real files: 13 of 16 under 1 MB, leaving out 10 whose text and drawings alone are larger, as the plan says. Counting those too, 13 of 26 | **Pass**, narrowly for real files |
| A 20 MB scan finishes on the Android phone | No phone here. A 42 MB PDF of photos took 54 seconds and 393 MB on this computer | **Untested** |

## Real files and files made by us

The real files are PDFs that a web crawl found on public sites: 120 of them, 300 KB to 20 MB, from the SafeDocs collection. 60 were used while building. The other 60 were kept aside, but they did show faults that were then fixed, so they are not fully fresh. **The kept-aside number is the honest one.**

| Files, Recommended | Quarter, middle, three quarters | Save 10% or more |
|---|---|---|
| Real, kept aside | 6%, **14%**, 43% | 36 of 60 |
| The same files before phase 3 | 2%, 3%, 14% | 18 of 60 |
| Real, used while building | 12%, 24%, 48% | 46 of 60 |
| Test files of the pdf.js project | 0%, 9%, 24% | 12 of 26 |
| Made by us from phone photos | 21%, 48%, 77% | 20 of 20 |

With "No change", the kept-aside files get 13% smaller in the middle. Most of what a typical PDF can save changes nothing that is shown. The app therefore says "usually 5 to 40% smaller, more with large photos".

`scripts/check-pdfs.py` shares no code with the app. It drew pages from every result with Poppler and MuPDF, and compared text and structure. There were no faults. With "No change", every page drawn was identical.

## Ghostscript, and what we do instead

**Ghostscript is not needed.** It was tried on the same 120 files.

| | Used while building | Kept aside | What it cost |
|---|---|---|---|
| Ghostscript, "ebook" | 49% | 55% | Photos cut to 150 DPI with no quality check. Accessibility tags lost in 45 of the 120 files, form fields in 1 |
| Ghostscript, "printer" | 20% | 21% | The same losses |
| Compress Zone | 24% | 14% | Tags, forms, links and text all kept |
| qpdf alone | 2% | 3% | Nothing |

What gives real files their saving now:

- **Fonts** take the most space in real PDFs, 22 to 28% of all bytes. Much of that is tables for laying out text, which a PDF has already done. They are left out. Fonts that a form offers for typing keep them.
- **Black-and-white scans** are packed as lossless JBIG2, which saves 23 to 46% of them. Each is unpacked again and compared dot by dot.
- **Repeated parts**, such as a logo stored once a page, are kept once.
- **Photos with a see-through mask** can now be compressed too.

## What was found and fixed

- **The phase 1 review faults stay fixed.** A photo that a stamp or pattern also uses is left alone, the file that hung the page ends in 2 seconds, and a page check that gets stuck starts afresh.
- **qpdf lost some changes** when it wrote them into packed groups of objects. The comparison with the original stopped any wrong file. Now the changes are kept.
- **One file used 2.3 GB.** Streams are now unpacked one at a time. The most for any file is 1.1 GB, for a 10 MB file with hundreds of pictures.
- **Two independent reviews found 18 more faults.** The worst made a photo far too small when a stamp shared the page's list of names, or when its name had unusual letters. All are fixed. Neither fault was seen in a real file.
- **Safari** did not ask for the password, because it can load a part of the app twice. Fixed.

## Known limits

- **Damaged PDFs are refused.** The ready-made qpdf cannot repair them. This was 3 of 26 in the pdf.js collection, which has broken files on purpose, and none of the 120 from the web.
- **Signed PDFs are left alone,** because any change breaks the signature.
- **Left as they are:** JPEG 2000 photos, photos with their own colour mapping, and photos mixed with a background. CMYK photos are only packed better.
- **"Remove location and camera data"** does not search files attached to the PDF, and says so. It refuses PDFs with JPEG 2000 photos or photos stored among the drawing commands. A cleaned file can end up slightly larger than the original, and the app says so.
- **Editing the text** of a compressed PDF in another program may need the original, because of the font parts left out.
- **Time:** the middle file took 11 seconds, the slowest 91, with two at once. A file that runs out of time keeps its other pictures as they were.
- **Acrobat and Apple Preview** were not tried.
- **Offline:** the download for offline use grew from 1.9 MB to 7.6 MB, most of it the PDF reader that checks the pages.
