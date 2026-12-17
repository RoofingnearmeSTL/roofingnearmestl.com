# Plan: create ads from the brain (draft, approve, create paused, go live)

Status: built on branch `feat/brain-eden-ads` (Dec 11 2026). Not merged, not tried against a real ad account.

## Goal

From any chat connected to the brain: set a budget, pick an image, write the copy and publish an ad on Meta, or a
Search ad on Google. Every step that spends money or publishes waits for Mike.

## Flow

1. `ad_draft` checks the ad and saves it as a queue item (area `ads`, lane `decision`). It calls neither ad platform.
   - Copy, headlines and keywords go through `lintContent` with the target state, the same rules as the site:
     Illinois is exterior-only, no dollar amounts, no invented offers, only our two phone numbers, the never-claim list.
   - Illinois drafts must be `service: exterior`, and their landing page may not be a roofing page.
   - The landing page must be on roofingnearmestl.com.
   - The image (Meta only) must come from our own site, so it is one of our real photos. The draft fetches it once and
     records its SHA-256.
   - The daily budget is capped by `ADS_MAX_DAILY_BUDGET` (default $25, hard ceiling $200). An end date is required,
     at most 60 days away, so the total spend is known before Mike says yes.
   - The whole draft is stored in the item as JSON, with its SHA-256 in `evidence`. The decision question names the
     platform, daily budget, end date and total.
2. Mike says yes (`queue_decide`, owner-only in the cockpit).
3. `ad_create_paused` creates everything on the platform with status PAUSED.
   - It refuses unless the item is a yes, `ADS_AUTOMATION=on` and the platform keys are set.
   - It re-checks the draft hash, the rules and the image hash, so what is created is exactly what Mike approved.
   - It records what it created in the item's note; a second call never creates a duplicate.
   - Meta: image upload, campaign, ad set (radius around St. Louis or Waterloo, the other state excluded, end time),
     creative, ad. Google: one atomic `googleAds:mutate` call with budget, Search campaign (Maximize clicks, end time),
     radius plus the other state excluded, ad group, responsive search ad and phrase-match keywords.
4. Mike looks at it in Ads Manager / Google Ads (the reply gives the ids).
5. `ad_go_live` turns it on. Only when Mike says go live in the conversation; owner-only in the cockpit.
6. `ad_pause` pauses it again at any time.

## Not covered

- Google image (Display, Performance Max, Demand Gen) ads. Google drafts are Search text ads.
- Ads with a Meta lead form (these ads send people to the site's own form). Existing lead ads: docs/plans/brain-facebook-forms.md.
- Editing a created ad. Pause it and draft a new one.
- If Meta ever says these ads are in a special ad category, set `META_SPECIAL_AD_CATEGORY=HOUSING`.

## Settings (Vercel, production)

`ADS_AUTOMATION=on`, `ADS_MAX_DAILY_BUDGET`, `META_SYSTEM_USER_TOKEN`, `META_AD_ACCOUNT_ID`, `META_PAGE_ID`, and the
existing `GOOGLE_ADS_*` keys. See `docs/automation-setup.md`.
