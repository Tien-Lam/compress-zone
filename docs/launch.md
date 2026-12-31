# Launching at compress.zone

31 December 2026. Only the comparison is done. The site is still at https://tien-lam.github.io/compress-zone/ and search engines are asked not to list it.

The switches are in [`site.json`](../site.json):

| Switch | What it does |
|---|---|
| `url` | The address the site is built for. Links, addresses for search engines, and the test after each publish follow it |
| `sharing` | `true` lets Android's share menu send files to the installed app. Off, because it can break the promise that nothing is uploaded. See [phase 5](phase-5-results.md) |
| `listed` | `false` asks search engines to stay away. `true` removes that request and adds `robots.txt` and `sitemap.xml` |

They are separate on purpose. The domain can move first and be tried on phones, and the site can be opened to search engines later.

## Before the launch

- [ ] An Android phone and an iPhone pass a full run (see "The run on a phone")
- [ ] The sentence `phones` in `src/pages/pages.ts` says what was tried
- [x] The comparison with the hosted tools is done
- [ ] The domain has moved
- [ ] `listed` is `true`

## Moving the domain

Steps 1 to 3 and step 5 need Tien's accounts. Step 4 is for Claude, and comes right after step 3. The domain is registered at Cloudflare and uses its nameservers, so all records are set in Cloudflare's dashboard, under **DNS**, then **Records**, for compress.zone. On 31 December 2026 it had no public A, AAAA, MX, TXT or CAA record, and none for `www`. GitHub's part was checked against its documentation: [verifying a domain](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/verifying-your-custom-domain-for-github-pages), [setting it up](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site) and [HTTPS](https://docs.github.com/en/pages/getting-started-with-github-pages/securing-your-github-pages-site-with-https).

**1. Prove to GitHub that the domain is yours.** This stops anyone else from using it on GitHub Pages.

1. On GitHub, click your picture, then **Settings**, then **Pages** in the side menu. These are the settings of your account, not of the repository.
2. Click **Add a domain**, type `compress.zone`, and click **Add domain**. GitHub shows a name and a code.
3. In the DNS records at Cloudflare, add this one. Leave it there for good.

   | Type | Name | Value |
   |---|---|---|
   | TXT | `_github-pages-challenge-Tien-Lam` | the code from GitHub |

   Cloudflare adds `.compress.zone` to the name by itself.
4. Back on GitHub, click **Verify**. It can take up to 24 hours before GitHub sees the record.

**2. Tell the repository about the domain.** Do this before step 3, as GitHub advises. Open [the Pages settings of compress-zone](https://github.com/Tien-Lam/compress-zone/settings/pages), type `compress.zone` under **Custom domain**, and click **Save**.

From this moment the site may not load until the steps below are done and the new records are known everywhere, which can take up to 24 hours. Nothing is lost.

**3. Point the domain at GitHub.** At Cloudflare, add these. If there are other records for `@` or `www` by then, such as a parking page, remove them first. Leave any mail (MX) records alone.

Set **every one of them to "DNS only"** (grey cloud), and leave them so. Cloudflare may switch the orange cloud on by default, and then the world [sees Cloudflare's addresses](https://developers.cloudflare.com/dns/proxy-status/) instead of GitHub's. GitHub says that records which do not point to its own addresses [can stop the certificate](https://docs.github.com/en/pages/getting-started-with-github-pages/securing-your-github-pages-site-with-https). It has to be renewed later too, and with the grey cloud no second company handles the visits.

| Type | Name | Value |
|---|---|---|
| A | `@` | `185.199.108.153` |
| A | `@` | `185.199.109.153` |
| A | `@` | `185.199.110.153` |
| A | `@` | `185.199.111.153` |
| AAAA | `@` | `2606:50c0:8000::153` |
| AAAA | `@` | `2606:50c0:8001::153` |
| AAAA | `@` | `2606:50c0:8002::153` |
| AAAA | `@` | `2606:50c0:8003::153` |
| CNAME | `www` | `tien-lam.github.io` |

No CAA record is needed. If one is ever added, one must allow `letsencrypt.org`, [or HTTPS stops working](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/troubleshooting-custom-domains-and-github-pages).

Do not add a record for `*`. GitHub warns that it lets others take over parts of the domain.

**4. Claude does this, as soon as step 3 is done.** Change `url` in `site.json` to `https://compress.zone/`, change the address in `README.md`, and merge. The last part of the publish workflow tries the app at the new address, so it fails until HTTPS works. Run that part again after step 5.

**5. Turn on HTTPS.** On the same Pages settings, wait for the check mark beside the domain, then tick **Enforce HTTPS**. The box can take up to 24 hours to appear. If nothing happens long after the records are right, GitHub's advice is to click **Remove** beside the domain, type it again and click **Save**. The app needs HTTPS to work offline and to be installed.

To go back: remove the custom domain in the Pages settings and undo the change to `site.json`.

### Good to know

- **Copies already installed from the old address do not move by themselves.** They belong to that address. One that was made available offline keeps running its stored version, and any other may stop working. Remove the old app from the device and install it again from compress.zone. This matters only to people who tried the early version.
- **Settings do not move either**, for the same reason.
- **GitHub Pages has a soft limit of 100 GB a month** ([limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)). The complete offline copy is about 8 MB, so that is some 12,000 complete downloads.
- **Two protections stay weaker on GitHub Pages** until a visitor's second page load, as [phase 2](phase-2-results.md) explains. Cloudflare Pages, which the plan first named, would fix that. The domain [is already at Cloudflare](https://developers.cloudflare.com/pages/configuration/custom-domains/), which that needs. `public/_headers` is ready for it. It can be done later without changing the address.

## The run on a phone

About ten minutes for each phone. Use your own files. They stay on the phone.

1. Open the app and add two photos, a screenshot, a short GIF, a PDF and a short video. Press Compress. Everything should finish, or say why not.
2. Save one result, share one to another app, and open both. Does the video play with sound, without flicker?
3. Set a limit of 200 KB on a photo and look at Compare.
4. Tick "Remove location and camera data" and compress a photo again. The phone's gallery should show no place for it.
5. Lock the phone during a video of a minute or more, then unlock it. The job should go on or say what happened.
6. Press "Make available offline", turn on airplane mode, close the app and open it again. Compress one photo.
7. **Android only, and only if `sharing` was turned on:** install the app. In the gallery, share two photos to Compress Zone. They should be in the list. Compress them, do not save, and share a third. Are the first results still there?
8. Turn on the phone's screen reader (TalkBack or VoiceOver) and compress one photo with it. Is each of the four options read with its name?
9. Press "Report a problem", copy the details, and send them with anything that looked wrong.

Also try one video of about 500 MB, and one PDF scan of about 20 MB on the Android phone. The plan asks for both.
