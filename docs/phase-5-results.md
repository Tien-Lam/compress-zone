# Phase 5 results: preparing the launch

31 December 2026. This answers the phase 5 gate in [the plan](plan.md), section 8. The site is **not launched**. What is left, step by step, is in [launch.md](launch.md).

**In short:** the pages, the accessibility pass and the ZIP offer are done, the comparison with other tools is done, and the move to compress.zone is a small change. **One part of the gate is still open:** no real phone has been tried.

## The gate

| Needed | State | Verdict |
|---|---|---|
| Both phones pass a full manual run | No phone has been tried. The list for phones was run on two simulated phones and in windows the size of a phone, see below | **Open** |
| Published claims match the comparison results | Every number on the pages is read from `results/` when the site is built, and a test compares them with these documents. No page compares the app with another tool, or says it is the smallest, the best or the fastest | **Met** for the tools below |

## Comparison with other tools

The same public test files went through each tool, with the settings each tool starts with, unless the table says otherwise. A separate build of the quality score judged every result. By file: [`results/phase-5/compare.json`](../results/phase-5/compare.json). Pictures and the GIF were scored with `scripts/compare-tools.py`, which takes the worst area. The videos were scored with `scripts/compare-videos.py`, which takes the average of six whole frames, so do not compare the two kinds of score. Compress Zone's photo and screenshot numbers were measured on Linux, and the live app on the MacBook saved the same on all twelve.

[Nanofile](https://nanofile.io/), [compress1mb](https://compress1mb.pages.dev/) and [Vidshift](https://vidshift.io/) were run on their own sites on 31 December 2026, on a MacBook Pro with Chrome 159. They may change at any time.

### Six phone photos and six phone screenshots

| | Photos: saved, middle | Photos: score, middle | Screenshots: saved, middle | Screenshots: score, middle |
|---|---|---|---|---|
| Compress Zone, Recommended | 38% | 86 | 52% | 90 |
| [Squoosh](https://github.com/GoogleChromeLabs/squoosh), its defaults | 70% | 75 | 18% | 100 |
| [sqz](https://joseprio.github.io/sqz/) 1.1.0, set to a score of 85 | 47% | 85 | 57%, of 5 | 88 |
| Nanofile | 57% | 78 | 18% | 100 |
| compress1mb, target 1 MB | 81% | fewer pixels in 5 of 6 | 52% | fewer pixels in 5 of 6 |
| compress1mb, reduce by 50% | 56% | fewer pixels in 6 of 6 | 54% | fewer pixels in 6 of 6 |

- **sqz makes smaller files than we do.** On all 11 files that it finished, its result was as small as ours or smaller, at about the score we also aim for. It took 76 to 177 seconds a file here, and ours took 2 to 11. It ran out of our 7 minutes on the twelfth. It was run from the command line, two files at once, so its times are rough. Its 57% for screenshots leaves out the one it did not finish, which is our best. On the same five, ours saved **49%**.
- **Squoosh and Nanofile make photos much smaller, with more change.** Their screenshots look exactly like the originals, and are larger than ours.
- **compress1mb aims at a size, not at a quality.** It made most pictures smaller in pixels, which is a fair way to reach a size. With the target of 1 MB it also did that to three screenshots that were under 1 MB from the start. Its scores are not in the table, because they compare a smaller picture with a shrunken original. They are in the results file.
- **Private data:** photos from Squoosh, Nanofile and compress1mb came out without location, camera and date. Ours keep them unless "Remove location and camera data" is ticked.
- **Some of our photos land above the mark.** Three of the six scored 87 or more where 85 is enough, and on those sqz saved 10 to 21 points more. That is room to improve, after the launch.

### Two PDFs without large pictures

| | 14 pages, 1.2 MB | 352 pages, 2.6 MB | Text can still be selected |
|---|---|---|---|
| Compress Zone | 12% | 8% | Yes |
| Nanofile | 15% | 12% | Yes |
| compress1mb, target 1 MB | 17% | 60% | No, pages become pictures |
| compress1mb, reduce by 50% | 50% | 54% | No, pages become pictures |

**Nanofile saved more than we did on both.** The page of compress1mb says that text may stop being selectable. Two files are too few to say more, and neither is a scan.

### Two videos

| | iPhone clip, 1080p | Phone clip, 720p |
|---|---|---|
| Compress Zone | 55%, score 71 | 78%, score 68 |
| Vidshift, at the size it suggests | 52%, score 72 | 53%, score 78 |

On the first clip they are about equal. On the second, ours is half the size and scores lower. Vidshift suggests half the original size, and ours looks for the smallest file that passes our check. Both kept every frame and the sound. Vidshift removed the location from the first clip and kept it in the second. Ours kept both.

### One GIF

Compress Zone saved 69% at a score of 87, in about 32 seconds. Nanofile saved 19% at 94, in about 4. The GIF page of compress1mb, set to 1 MB, kept the file as it was and said that it was already under 1 MB.

**No result, so nothing is claimed**

| Tool | What happened |
|---|---|
| compress1mb for video, and for the GIF at 50% | It did not finish within the 4 minutes we waited on that MacBook. The GIF was still going, at 14%, and the page expected about 24 minutes more. The video stood at 5%. The cause is not known. That network blocks some advertising addresses, which may matter |
| sqz for GIFs | Four of the five GIFs from the web were tried. Each time it reported that GIF cannot store partial transparency, and made no file |
| FileFork | Its source could not be fetched here |
| Pressly | Its source was fetched, but building it was not permitted here |

## The list for phones, at the size of a phone

On the MacBook, Chrome was set to the size of a Pixel 7, and Safari's engine to that of an iPhone 15. **This is neither a phone nor a simulator.** It shows the layout and the steps, not the memory, the video chip or the share menu of a phone.

| Step | Chrome | Safari's engine |
|---|---|---|
| Photos, a screenshot, a GIF, a PDF and a video together | All done except the GIF, refused as too large for a phone | The video stopped with "This device's video support stopped working" |
| Save a result | Works | Works |
| Limit of 200 KB on a photo, then Compare | 172 KB, opens | 172 KB, opens |
| Remove location and camera data | Both gone. The date stays | Both gone. The date stays |
| Work without a connection, report a problem | Work | No result |
| Share to another app, lock the phone, screen reader | Not tried | Not tried |

No page errors, and no request to another address. The video in Safari's engine is put down to that test browser, which is not Safari. That is a guess until a real iPhone is tried.

Three things came out of it and the comparison:

- **Videos filmed upright were described on their side,** as 1280 x 720. MP4 and MOV videos now say 720 x 1280, and photos that are stored turned are right too. A turned WebM is still described on its side.
- **Large GIFs were cut short on slower computers.** The search for a smaller file stopped after 30 seconds, so one GIF saved 17% here and 69% on the MacBook. It may now take 90 seconds, and the app says before the start that a large animation can be slow, on phones also for smaller ones. Over the 12 test GIFs the middle saving went from 28% to **31%**, and the slowest took 59 seconds on 4 cores ([`gif.json`](../results/phase-5/gif.json)). That one GIF made the difference: the rest finish within the old limit when they run alone, as they did here.
- **That GIF is no longer refused on phones.** It has 75 million pixels in all its frames, and the limit for phones was 60 million. The limit is now 80 million, and 4 million for a single frame. We counted 449 MB of memory for this GIF on a computer, which leaves out some of what the browser uses, so this is a careful try and not a measured limit. In Chrome set to the size of a phone it now finishes. Whether a real phone manages it is **untested**.

## The list for phones, on simulated phones

Run on the MacBook on 31 December 2026 with the live app and the public test files. **These are programs that imitate a phone, not phones.**

| Step | Android 16 emulator, Chrome 133 | iPhone 17 simulator, iOS 27.3, Safari |
|---|---|---|
| Photos | 47% and 40% smaller | 47% and 40% smaller |
| Screenshot | 39% smaller | 39% smaller |
| GIF | 66% smaller | 69% smaller (the GIF that was refused before) |
| PDF | 12% smaller | 21% smaller (another file) |
| A video of 1 second | Once kept as it was, once "video support stopped working" | "Video support stopped working" |
| Save | Works | Works |
| Share | The share menu opened. Nothing was sent on | Works, into the photo library |
| Limit of 200 KB, then Compare | 172 KB, opens | 200 KB, opens |
| Remove location and camera data | Both gone. The date stays | Both gone. The date stays |
| Lock during a video | **No result:** a video of 47 seconds stops without the lock too | Not tried, for the same reason |
| Work without a connection | Works, also after closing Chrome | "Works offline" appeared. Not tried without a network |
| Screen reader | TalkBack: add, compress, hear the result and save all work. The file was put in by a script, so the file picker was not tried | Not tried |
| Report a problem | Opens and is read out. Copy was not pressed | Opens with the right details |

**Only a real phone can show** whether video works at all, what a lock does to it, speed, heat and memory, the 500 MB video and the 20 MB scan, an iPhone without a connection, and what the iPhone's own camera hands over.

Two things came out of it:

- **A page that was open while a new version was published could not compress any more.** It asked for parts that were gone, and blamed the connection. The site now keeps the parts of earlier versions for a week (`scripts/keep-published.ts`), so such a page goes on working. If a part is missing all the same, the app says that it was updated. The engines whose file names never change are not kept. If one of those changes, an open page may still have to be reloaded. The same goes for pages that are open when the site moves to another address.
- **TalkBack read the name of an option only after its state,** on the next swipe. That was seen once and could not be repeated. The page gives each option its full name, so nothing was changed. "Choose files" was read twice, as text and as the button, which does no harm. The option names are on the list for a real phone.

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

Fixed on the way: buttons whose spoken name did not match the words on them, and refused or failed files that screen readers were not told about. VoiceOver on a MacBook (macOS 27.2, the live app) read the headings, options with name and state, buttons with the file's name, progress, Compare, Save and the problem report clearly, in Chrome and in a test build of Safari's engine. Files were put in by a script, so the Mac's file dialog was not tried. In Chrome, "1 file added" and "Finished" were spoken by themselves. The test build of Safari's engine spoke neither, and not a plain message made as a check either, so **those messages are unconfirmed in Safari itself**, which was not tried. In that build two presses of Tab did not reach the slider in Compare, and it was not looked into further. How much a file shrank is plain text, so it is heard with VoiceOver's reading keys and not with Tab. TalkBack was tried on a simulated phone, see above. **No person has tried it with a screen reader yet.** That is part of the run on a phone.

## Sharing from Android is switched off

Android sends shared files as a form to the site's address. The app's service worker takes the form before it leaves the phone. But if the service worker is gone, for example after someone clears the site's data and keeps the installed app, the browser sends the files to the host. The review proved it: a 2.6 MB photo went out. That breaks "Nothing is uploaded", and there is no way to prevent it completely. `sharing` in `site.json` turns it on, if Tien wants it anyway. Then the promise on the pages has to say so.

It was tested with a form that acts like Android's. No real share from Android was tried.

## What the review found

An independent review made 19 points. Besides the one above, the main ones were: the GIF page started on a size limit of 5 MB, which left ordinary GIFs untouched, and carried that setting to other pages. Large unsupported files used far too much memory. Two claims were too kind. All of these are fixed.

## Where this differs from the plan

- **The GIF page starts on Recommended,** not on "Under a size limit". The plan expected a saving of 8%, and it is 31%.
- **GitHub Pages stays the host for now,** because moving the domain there needs no new account. [launch.md](launch.md) says what that costs.
