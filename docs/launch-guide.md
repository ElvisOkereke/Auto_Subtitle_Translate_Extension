# Launch guide: what's left for you to do

Everything that can be done in the repo is done: the free tier, the store
package, the listing text and images, a draft privacy policy, and a deployable
hosted service. What's left needs your accounts, your money or your decisions.
Do part 1 now; part 2 (subscriptions) can wait until after launch.

## Part 1: Chrome Web Store

Status (2026-12-11): the website is live at https://35-223-1-63.sslip.io with
the privacy policy at `/privacy` (reviewed against the code) and terms at
`/terms`; subscriptions work end to end in Stripe test mode; the store package
builds with `npm run package`.

Left, in order:

1. **License.** `package.json` says MIT but there's no LICENSE file. Pick one
   (MIT, or "all rights reserved, source visible" since the hosted tier is the
   business) and I'll add it.
2. **A contact email** for the store listing. The privacy policy sends private
   requests to "the developer contact email on the store page", so it must be
   one you're happy to publish (a new free Gmail like translucent.support@ is fine).
3. **Developer account:** https://chrome.google.com/webstore/devconsole, the
   Google account you want as publisher, **one-time $5 fee**, verify the
   contact email. Charging EU users makes you a "trader": the dashboard then
   asks for an address and phone number that EU users can see.
4. **Upload** `release/translucent-<version>.zip` (`npm run package`) with
   **New item**, fill the tabs from [store/listing.md](../store/listing.md)
   (privacy URL and data usage are filled in there), distribution **Unlisted**.
5. **Submit.** Days to a few weeks (tab capture and all-sites access get a
   closer look). Paste me any reviewer message and I'll draft the answer.
6. **Test the Unlisted link** in a fresh Chrome profile, then switch to Public.

Free alternatives to the $5: Microsoft Edge Add-ons (free account) runs the
same package, though Edge has no built-in translator, so its users need a plan
or their own key; or a GitHub release that people load unpacked (developer
mode, no automatic updates). Firefox can't run it (no tab capture or
offscreen documents).

Updates later: bump `version` in `manifest.json`, `npm run package`, upload
the new zip in the dashboard.

## Part 2: Subscriptions (the hosted service), when you want income

Needed only for "sign in and subscribe" (Claude quality without keys). The
code, tests and deploy script exist; the checklist with exact commands is in
[server/README.md](../server/README.md#deploy-google-compute-engine-vm--checklist).
What you need to sign up for:

| Account | Why | Rough cost |
|---|---|---|
| A domain (e.g. Cloudflare, Namecheap) | the service's HTTPS address | ~$12 / year |
| Google Cloud project with billing | one small VM (e2-small) + Secret Manager | ~$15 / month |
| Stripe | subscriptions ($9.99 Standard, $19.99 Premium) | 2.9% + 30¢ per charge |
| Resend (or similar) | sign-in code emails | free up to 3,000 / month |
| Anthropic API | Claude translations | ~$3.40 per hour of video (Opus) |
| DeepL API Pro | fallback when Claude is busy or erroring (and subscribers who pick the fast engine) | $5.49 / month + $25 per million characters |

Then: run Stripe in test mode first, `server/deploy/gce.sh`, point the domain
at the VM, and tell me the domain: I'll set `DEFAULT_SERVER_URL`, rebuild, run
the end-to-end checks against it, and you upload the new package.

## What I can do next, on your word

- Rename to your chosen name everywhere; add the license.
- A GitHub Pages page for the privacy policy.
- Recapture the store screenshots after the rename.
- Draft answers to store reviewers.
- Help with the hosted deployment once you have the accounts (I can't create
  accounts or enter payment details for you).
