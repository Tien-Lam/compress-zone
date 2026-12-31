# Phase 5 results: preparing the launch

31 December 2026. This answers the phase 5 gate in [the plan](plan.md), section 8. The site is **not launched**. What is left, step by step, is in [launch.md](launch.md).

**In short:** the pages, the accessibility pass and the ZIP offer are done, and the move to compress.zone is a small change. **Both parts of the gate are still open.** No real phone has been tried, and the hosted tools could not be reached from here.

## The gate

| Needed | State | Verdict |
|---|---|---|
| Both phones pass a full manual run | No phone has been tried | **Open** |
| Published claims match the comparison results | Every number on the pages is read from `results/` when the site is built, and a test compares them with these documents. No page compares the app with another tool. compress1mb, Nanofile and Vidshift were not run | **Open** for those tools, met for the rest |

## Comparison with other tools

Twelve test files, six phone photos and six phone screenshots, went through each tool. A separate build of the quality score, used by none of the tools' runs, judged every result. By file: [`results/phase-5/compare.json`](../results/phase-5/compare.json). Made with `scripts/compare-tools.py`.

| | Photos: saved, middle | Photos: score, middle | Screenshots: saved, middle | Screenshots: score, middle |
|---|---|---|---|---|
| Compress Zone, Recommended | 38% | 86 | 52% | 90 |
| [Squoosh](https://github.com/GoogleChromeLabs/squoosh), its defaults | 70% | 75 | 18% | 100 (no change) |
| [sqz](https://joseprio.github.io/sqz/) 1.1.0, set to a score of 85 | 47% | 85 | 57%, of 5 | 88 |

- **sqz makes smaller files than we do.** On all 11 files that it finished, its result was as small as ours or smaller, at about the score we also aim for. It took 76 to 177 seconds a file here, and ours took 2 to 11. It ran out of our 7 minutes on the twelfth. It was run from the command line, two files at once, so its times are rough.
- **Squoosh aims at something else.** Its default for photos is a much smaller file with more visible change. For PNG we picked OxiPNG, which changes no pixel. It is made for choosing settings by eye, one picture at a time. Its photos came out without date, camera or location.
- **Our photos often land above the mark.** Four of six scored 85.7 to 89.5 where 85 is enough, and those are the ones where sqz won by most. That is room to improve, after the launch.
- **So the pages do not say that the app is the smallest, the best or the fastest.** They could not.

**Not run**

| Tool | Why |
|---|---|
| compress1mb, Nanofile, Vidshift | The network settings of this workspace do not allow their addresses. Tien has been asked how to go on. The terms of compress1mb, as read on 31 December 2026, do not forbid tests like this |
| FileFork | Its source could not be fetched here |
| Pressly | Its source was fetched, but building it was not permitted here |
| Any other PDF or video tool | None could be run, so PDF and video have **no comparison** with other tools in this phase. Phase 3 compares PDFs with Ghostscript |
| sqz for GIFs | Four of the five GIFs were tried. The three reports that were read say that GIF cannot store partial transparency, so no file was made |

## What was built

- **A page for each type:** [PDF](https://tien-lam.github.io/compress-zone/compress-pdf/), video, images, JPEG, PNG, GIF and WebP. Each is the working tool with that type chosen, and can be read without scripts. It says how much was saved in tests, the weak results too, and what the app cannot do.
- **Unsupported files:** the app packs them in the background and offers a ZIP only if it saves at least 5%, with the real size. The ZIP is unpacked again and compared with the file. HEIC and MKV files usually save nothing, and the app says that.
- **Android's share menu:** built and tested, but **switched off**. See below.
- **`site.json`** holds the address and whether search engines may list the site.

## Accessibility

The target is WCAG 2.2 AA. `npm run app-test` now checks, in Chrome, Firefox and Safari's engine:

- the automatic rules of axe-core on every page, and on the app with files, settings, results and dialogs, in light and dark
- that the keyboard reaches everything, that the focus can be seen and is not covered, and that nothing is under 24 pixels
- 320 pixels wide, text at twice the size, and wider text spacing

Fixed on the way: buttons whose spoken name did not match the words on them, and refused or failed files that screen readers were not told about. **No person has tried it with a screen reader yet.** That is part of the run on a phone.

## Sharing from Android is switched off

Android sends shared files as a form to the site's address. The app's service worker takes the form before it leaves the phone. But if the service worker is gone, for example after someone clears the site's data and keeps the installed app, the browser sends the files to the host. The review proved it: a 2.6 MB photo went out. That breaks "Nothing is uploaded", and there is no way to prevent it completely. `sharing` in `site.json` turns it on, if Tien wants it anyway. Then the promise on the pages has to say so.

It was tested with a form that acts like Android's. No real share from Android was tried.

## What the review found

An independent review made 19 points. Besides the one above, the main ones were: the GIF page started on a size limit of 5 MB, which left ordinary GIFs untouched, and carried that setting to other pages. Large unsupported files used far too much memory. Two claims were too kind. All of these are fixed.

## Where this differs from the plan

- **The GIF page starts on Recommended,** not on "Under a size limit". The plan expected a saving of 8%, and it is 28%.
- **GitHub Pages stays the host for now,** because moving the domain there needs no new account. [launch.md](launch.md) says what that costs.
