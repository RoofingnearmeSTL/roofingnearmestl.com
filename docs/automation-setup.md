# Automation system: setup checklist

Everything the automation system (plan: `docs/plans/2026-12-01-automation-system.md`) needs from outside this repo,
grouped by service. Every connector is **off until its keys exist**: nothing breaks while a row below is still empty, the
feature just stays quiet. The cockpit chat (or any connected AI app) can tell you what is still missing: ask it to run
`connections_status`. That list comes from `src/lib/connectors/registry.ts`, and `tests/connectors-registry.test.mjs`
checks that every setting it names is listed here.

Where a value goes:

- **Vercel**: Project, Settings, Environment Variables, **Production** (add Preview too if you test on preview links).
  Redeploy after adding. `NEXT_PUBLIC_*` values are baked in at build time, so they need a redeploy to take effect.
- **GitHub website repo**: Settings, Secrets and variables, Actions (secrets and repository variables).
- **GitHub Brain-Data repo**: the same place in the Brain-Data repo.
- **Terminal**: the two ad scripts (`scripts/ads/*.mjs`) read keys from your shell, never from Vercel.

Never paste a key into chat, a commit, a PR, a queue item or a brain note.

## Start here (in this order)

1. **Supabase**: run the migration (section 1). Until then the cockpit says "Not set up yet" and the new tools answer
   `tables_not_set_up`.
2. **Vercel core** (section 2): `DASHBOARD_STAFF_PASSWORD`, `OWNER_EMAIL`, `ANTHROPIC_API_KEY`, `OAUTH_SIGNING_SECRET`,
   `GITHUB_DISPATCH_TOKEN`. Redeploy. The cockpit, its chat, the Monday report and AI-app sign-in now work.
3. **Brain-Data**: merge the `auto/queue` branch (section 9) AFTER this website PR, so the single queue reaches the site on
   the next daily brain copy with the items this release built already marked done.
4. **Autoship** (section 8): GitHub App, secrets, branch protection. It starts in `shadow` (builds, never merges).
5. Then any service below, in any order. Each one switches itself on at the next run.

## 1. Supabase (database and file storage)

| Step | What it unlocks |
| --- | --- |
| Run `supabase/migrations/20261201120000_automation_system.sql` once in the Supabase SQL Editor (after the v1 file `20261109120000_data_store_dashboard_v1.sql`, which is already applied). It is additive and safe to re-run. | Creates `work_queue`, `site_facts`, `departments` (12 seeded folders), `brain_memory`, `brain_skills`, `brain_files`, `site_projects`, `social_posts`, `weekly_reports`, `autoship_runs`; the private storage buckets `brain-files` and `site-projects`; and the `leads` columns `gbraid`, `wbraid`, `referrer`, `zip`, `is_test`, `completion`. Everything in this system reads or writes these. |
| Check afterwards: Table Editor shows the tables above; Storage shows both buckets as **private**. | The ad click IDs and ZIP that the lead form already sends are saved (GP-04); quick requests are marked `completion = quick`; "Mark as test" sets `is_test`. |

Existing settings used: `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (already in Vercel).

## 2. Vercel: core settings

| Setting | Value | What it unlocks |
| --- | --- | --- |
| `CRON_SECRET` | already set | Every scheduled job. Also add the same value as a GitHub Actions secret (section 8). |
| `DASHBOARD_PASSWORD` | already set | Owner login for the dashboard and cockpit; also the password typed on the AI-app approval page. |
| `DASHBOARD_STAFF_PASSWORD` | new; 12+ characters, different from the owner password | A second login for staff: cockpit chat, answering non-money facts, approving social drafts, publishing job photos. Staff cannot decide money/legal items, undo changes or mark test leads. Unset = no staff login. |
| `OWNER_EMAIL` | new; your inbox | Where the Monday report is emailed (falls back to `LEAD_TO_EMAIL`). |
| `RESEND_API_KEY`, `LEAD_TO_EMAIL` | already set | Lead alerts (unchanged), the Monday report email and the Meta lead-ad alert. |
| `ANTHROPIC_API_KEY` (or `VERCEL_ANTHROPIC_API_KEY`) | new | The cockpit chat (`claude-sonnet-5-5`) and the analyzer + critic pass in the Monday report (`claude-opus-5-5`). Without it the chat answers "not configured" and the report is numbers only. The Anthropic organisation must allow both models; set a monthly spend limit. |
| `GITHUB_DISPATCH_TOKEN` | new; fine-grained GitHub token, repository = this website repo only, permission Actions: read and write | The cockpit's **Undo** and **Run now** buttons. |
| `OAUTH_SIGNING_SECRET` | new; `openssl rand -base64 48` | Sign-in from Claude.ai, ChatGPT, Gemini and Perplexity (`docs/mcp-connect.md`). Changing it signs every AI app out. |
| `MCP_AUTH_TOKEN` | already set | Bearer-token access for Claude Desktop / Claude Code (unchanged). |
| `TESSERACT_CONNECTOR_URL`, `TESSERACT_CONNECTOR_TOKEN` | optional; both from the Agents page of your Tesseract workspace: the connector address (it ends in `/connect/<workspace>/mcp`) and a static token made there (shown once) | The `tesseract_agent_*` tools: any chat connected to the Brain can start a long research, audit or report job in Tesseract and read the result. Without both, those tools answer "Agents are not set up yet". The token is a password: Vercel only, never in the repo or a chat. To rotate it, revoke it on the Agents page, make a new one and update Vercel. |
| `SOCIAL_POSTING` (Vercel) | optional; `on` only when Mike wants automatic posts | Automatic posts to the Facebook Page, Instagram and Google Business Profile: newly published jobs and one tip a week, with no approval per post. Without it nothing is posted, even when the Meta and Google settings are there. |
| `EDEN_API_KEY` | optional; made in Eden (eden.so) under Settings, API. Choose Custom and give it read access to ads only (shown once) | The `eden_search_ads` and `eden_brand_ads` tools: any chat connected to the Brain can pull real Meta and TikTok ad copy examples from Eden's ad library. Without it those tools answer "Eden is not connected yet". The key is a password: Vercel only, never in the repo or a chat. To rotate it, delete it in Eden, make a new one and update Vercel. |
| `ADS_AUTOMATION` (Vercel) | optional; `on` only when Mike wants the brain to create ads | The `ad_create_paused` and `ad_go_live` tools (docs/plans/brain-ad-launch.md), and `fb_form_create` and `fb_ad_form_switch` (docs/plans/brain-facebook-forms.md). Without it they refuse, even after Mike's yes. `ad_draft` and `ad_pause` work either way. Separate from the same name in your terminal for the ad scripts. |
| `ADS_MAX_DAILY_BUDGET` | optional; whole dollars, default 25, never above 200 | The highest daily budget `ad_draft` accepts. Every ad also needs an end date at most 60 days away. |
| `META_SPECIAL_AD_CATEGORY` | optional; `HOUSING` only if Meta says these ads belong in that category | Brain-created Meta campaigns are then made in that category. |
| `OAUTH_ISSUER_URL` | leave unset in production | Only for testing OAuth on localhost or a preview domain. |

## 3. Google (Analytics, Search Console, Ads, Business Profile)

### 3a. Service account: GA4 + Search Console, pulled daily (T-07)

1. Google Cloud console: create a project (or use one), enable **Google Analytics Data API** and **Google Search Console API**.
2. Create a service account, add a JSON key, and base64 it: `base64 -i key.json | tr -d '\n'`.
3. GA4 Admin, Property access management: add the service account email as **Viewer**.
4. Search Console, Settings, Users and permissions: add the service account email (Restricted is enough).

| Setting | Value | What it unlocks |
| --- | --- | --- |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | the base64 text from step 2 | Both connectors below. |
| `GA4_PROPERTY_ID` | the numeric property id (GA4 Admin, Property details) | Daily landing pages, channels, source/medium, pages, events, devices, regions in `metrics_daily`. |
| `GSC_SITE_URL` | `sc-domain:roofingnearmestl.com` (or the URL-prefix property exactly as shown in Search Console) | Daily search queries and pages. A 90-day backfill: call `/api/sync/metrics?days=90` once with the cron secret. |

### 3b. GA4 Admin (by hand, GP-16)

- Mark `generate_lead` as a **key event**.
- Link GA4 to Google Ads (Admin, Product links). Remarketing lists (3c) fill only after this link exists.

### 3c. Google Ads API: numbers, Keyword Planner, negatives, remarketing (T-08, T-15, GP-05)

1. Google Cloud Console, in the project that will own the OAuth client: enable the **Google Ads API** and apply for an
   access level on its Overview page (Explorer is granted quickly; Keyword Planner may need Basic). Google retired
   developer tokens on Sept 9 2026, so there is nothing to request in Google Ads' API Center any more.
2. Google Cloud: an OAuth client in that project; get a **refresh token** for the `https://www.googleapis.com/auth/adwords` scope
   while signed in as a user with access to the Ads account.

| Setting | Value | What it unlocks |
| --- | --- | --- |
| `GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET` | the OAuth client | Ads metrics daily, the `keyword_ideas` tool, the apply script. Also reused to refresh the Business Profile token (3e). |
| `GOOGLE_ADS_REFRESH_TOKEN` | from step 2 | Same. |
| `GOOGLE_ADS_CUSTOMER_ID` | the Ads account id, digits only | Same. |
| `GOOGLE_ADS_LOGIN_CUSTOMER_ID` | only if you reach the account through a manager (MCC) account: its id, digits only | Same. |
| `GOOGLE_ADS_DEVELOPER_TOKEN` | optional. Google retired developer tokens on Sept 9 2026; access now belongs to the Google Cloud project behind the OAuth client (apply on the Google Ads API page in Cloud Console). Leave it unset. A real token that is set is still sent; a filler such as `unused` is ignored. | Nothing by itself. |
| `ADS_AUTOMATION` | `on` in your terminal only when you mean to change the ad account | Without it every ad script is a dry run. |

The ad-account changes (GP-05: phrase + exact negatives on both campaigns, the four Search keywords, Presence targeting,
read-only PMax Illinois check; T-15: two website-visitor remarketing lists) are a script you run, never a cron:

```
node scripts/ads/google-apply.mjs            # dry run: prints the plan
node scripts/ads/google-apply.mjs --validate # Google checks the changes without saving (run this first with real keys)
ADS_AUTOMATION=on node scripts/ads/google-apply.mjs --apply
ADS_AUTOMATION=on node scripts/ads/google-apply.mjs --apply --steps remarketing   # T-15 lists are opt-in
```

Before `--apply`, confirm the campaign names in `src/lib/connectors/google/ads-plan.ts` still match the account
("MO Roofing - Search - Missouri Only", "Born & Raised in St. Louis!", ad group "Roofing Key words"). Attach the
remarketing lists only to Missouri-targeted campaigns (Illinois is exterior only).

### 3d. Google Ads conversions (T-14), by hand in Google Ads

| Step / setting | What it unlocks |
| --- | --- |
| Create two conversion actions of type "Phone number clicks" (website calls): one for the Missouri line, one for the Illinois line. | Phone taps on the site count as Ads conversions. Decide first whether a tap should count: the old tap conversion was removed on purpose on Oct 28; the Dec 1 call asked for call conversions. |
| `NEXT_PUBLIC_GOOGLE_ADS_CALL_SEND_TO_MO`, `NEXT_PUBLIC_GOOGLE_ADS_CALL_SEND_TO_IL` = each action's `AW-.../label`, then **redeploy** | Until set, phone links are plain links (nothing breaks). |
| Turn on **Enhanced conversions for leads** on the "Website estimate form" conversion action (Google tag method). | The site already sends hashed contact details with each saved request. |

### 3e. Google Business Profile posts (T-16)

1. Get Business Profile API access approved for the Google Cloud project (the API access request form).
2. Mint a refresh token with the `https://www.googleapis.com/auth/business.manage` scope using the **same OAuth client** as 3c.

| Setting | What it unlocks |
| --- | --- |
| `GBP_ACCOUNT_ID`, `GBP_LOCATION_ID`, `GOOGLE_BUSINESS_REFRESH_TOKEN` (+ `GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET`) | Automatic Business Profile posts of newly published jobs and one weekly tip. |

### 3f. Business Profile and listings (decisions, by hand)

- GP-17 / US-001: primary category, service areas and hours (decide with the attorney; Illinois stays exterior only).
- US-003: claim the free listings: Yelp, BBB, Angi, Nextdoor, Houzz, Bing Places, Apple Business Connect.

## 4. Meta (Facebook, Instagram, ads, lead forms)

One **system user** in Meta Business Settings with these permissions covers everything: `ads_read`, `ads_management`,
`pages_show_list`, `pages_read_engagement`, `pages_manage_metadata`, `pages_manage_posts`, `pages_manage_ads`, `leads_retrieval`, `instagram_content_publish`, with the
Facebook Page, the Instagram professional account and the ad account assigned to it.

| Setting | Value | What it unlocks |
| --- | --- | --- |
| `META_SYSTEM_USER_TOKEN` | the system user token | Weekly Meta ad insights, lead-ad lookups, Facebook and Instagram posting, the Meta ad script. |
| `META_AD_ACCOUNT_ID` | `act_...` or the digits | Meta ad insights and the ad script. |
| `META_PAGE_ID` | the Facebook Page id | Facebook posts (only with `SOCIAL_POSTING=on`); lead ads from other Pages are ignored. |
| `META_IG_USER_ID` | the Instagram professional account id | Instagram posts (needs photos; the site serves them from published jobs). |
| `META_CAPI_TOKEN` | Events Manager, pixel 1445098534241466, Settings, Conversions API, Generate access token | A server-side Lead event for every saved request (hashed contact only, deduplicated with the browser pixel). |
| `META_CAPI_TEST_CODE` | optional, from Events Manager, Test Events | Sends events to Test Events while you check them; remove afterwards. |
| `META_APP_SECRET` | Meta developer app, Settings, Basic | Verifies the lead-ad webhook signature. |
| `META_WEBHOOK_VERIFY_TOKEN` | any long random string you choose | The webhook subscription handshake. |

Then, by hand:

1. Meta developer app, Webhooks: subscribe the Page to the `leadgen` field, callback URL
   `https://www.roofingnearmestl.com/api/meta/leads`, verify token = `META_WEBHOOK_VERIFY_TOKEN`. Meta lead-form leads then
   land in the leads table and are emailed to the team (GP-15). A homeowner who gave an email also gets the same one
   follow-up email as a website request (reply-to `LEAD_TO_EMAIL`), so the form must ask for an email. Test entries
   (Meta's testing tool, or the name "test") are saved but get no follow-up and don't go to Rooflink.
   - **Install the app on the Page too**, or Meta sends nothing: with a Page access token, POST to
     `/{page-id}/subscribed_apps?subscribed_fields=leadgen` (Graph API Explorer works).
   - **Rooflink:** the lead also goes to the same n8n webhook as website leads (`LEAD_WEBHOOK_URL`), filed under
     Facebook Ads. Rooflink needs a phone, ZIP and state, so the instant form must ask for phone, ZIP and email. Without
     them n8n emails the owner to add the lead by hand.
   - **End-to-end test:** submit the form's preview as "TEST DO NOT CALL" with your own phone, ZIP and email. Rooflink
     gets a job marked TEST; delete it afterwards. Leads sent before this setup are not imported.
2. Accept the Custom Audience terms once in Ads Manager (the first audience call fails until you do).
3. GP-01 (Missouri-only roofing ad, new copy, Illinois excluded, automatic descriptions off) and T-15 (website-visitor
   audience): `node scripts/ads/meta-apply.mjs targeting|copy|audience` (dry run), then add `--apply` with
   `ADS_AUTOMATION=on`. Swapping the creative restarts ad review.
4. GP-02 (instant form with Missouri/Illinois branching): `node scripts/ads/meta-apply.mjs form --apply` creates the form
   without branching, because the public API does not document conditional questions. Add the branching in Ads Manager
   (the script prints the exact steps), then attach it: `node scripts/ads/meta-apply.mjs copy --ad-id <id> --lead-form-id <id> --apply`.

`NEXT_PUBLIC_META_PIXEL_ID` (already set) is also used by the audience script.

## 5. Market and competitor data (weekly, Sundays 08:00 UTC, before the Monday report)

| Setting | Where to get it | What it unlocks |
| --- | --- | --- |
| `LOCAL_FALCON_API_KEY` | Local Falcon account, API | Map rankings by area in the cockpit and `rankings_local`. It only reads existing reports; scans (which cost credits) stay with you. A CSV export uploaded on the cockpit (Local rankings, "Upload a report export"; owner only) works too. |
| `AHREFS_API_KEY` | Ahrefs API key for public endpoints (free: Ahrefs account settings, API keys) | Ahrefs Domain Rating for us and each competitor, in one free call a day. Wherever a DR value is shown, "Domain Rating by Ahrefs" must sit next to it, linked to https://ahrefs.com/ (Ahrefs' licence). |
| `BUILTWITH_API_KEY` | BuiltWith API | Competitor technology stacks (forms, chat, review widgets, tracking). |
| `APIFY_TOKEN` | Apify, Settings, Integrations | Competitor Google Maps listings (services, categories, review counts). Default actor `compass~google-maps-extractor`; its input fields are unverified until the first run. |
| `FIRECRAWL_API_KEY` | Firecrawl dashboard | The competitor page breakdown: section order, photo placement, form field count, video, citations (T-10). |
| `PLEPER_API_KEY`, `PLEPER_API_BASE` | PlePer account; the API base URL from PlePer's docs (shown only after you register; must be an https pleper.com URL) | Business Profile data by CID. **Unverified**: paste PlePer's API docs into a chat so the connector can be checked before relying on it. |
| `PERPLEXITY_API_KEY` | Perplexity API settings | Weekly web research notes. |
| `MARKET_COMPETITOR_DOMAINS` | optional, comma list, e.g. `competitor1.com,competitor2.com`, up to 15 (more are counted as `competitors_dropped` in the `MARKET SYNC` log and skipped) | Which competitor sites Firecrawl, Ahrefs and BuiltWith look at. Each site costs 1 BuiltWith lookup and 1 Firecrawl scrape on every market run; Ahrefs is one free call for all of them. |
| `MARKET_OWN_DOMAIN` | optional, default `roofingnearmestl.com` | Our own row in the comparisons. |
| `MARKET_PLEPER_CIDS` | optional, comma list of Google Business Profile CIDs | Which listings PlePer reads. |

Raw output goes to the private `brain-files` bucket (never to your laptop); totals go to `metrics_daily`; one short,
names-free summary goes to the brain memory. The run needs a Vercel plan that allows 300-second functions; if it times
out, split it with `?only=local_falcon,ahrefs` style calls.

## 6. Anthropic

- One key for the site (Vercel, section 2) and one **separate key with a spend limit** for GitHub Actions (autoship
  implement + critic, Brain-Data weekly analysis). Models used: `claude-sonnet-5-5` (chat, implementation),
  `claude-opus-5-5` (critic, weekly analysis).

## 7. Facts and decisions you answer in the cockpit

These pages and blocks are already built and stay hidden until you answer. An answer the website could not show (a dollar
amount, another phone number, an outside link, a competitor name, Illinois roofing wording, over 700 characters) is refused
when you save it, with the reason, so you can reword it right away. Discounts and the coupon may use discount wording and a
percentage ("10% off labor for homeowners 65 and older"). Dollar figures stay off the site (AGENTS.md section 3); if you want
the coupon, discount or check-up plan to show your own dollar figure, say so and it is a one-line switch
(`FACT_LINT_ALLOW` in `src/lib/content-lint.ts`). Financing that names a payment, a rate or a term must also give the APR and
the repayment term (federal Truth in Lending rule). Each answer ships on its own, so one refused answer never holds up the others.

| Fact key | Shows |
| --- | --- |
| `senior_discount`, `veteran_discount` | Discount block on /roof-replacement and /roof-repair (CR-001) |
| `repair_coupon` | Coupon block on /roof-repair (BD-001) |
| `typical_install_time` | Install-time block on /roof-replacement (AP-001) |
| `estimate_turnaround` | The time in "When your estimate arrives" (WW-001) |
| `financing_terms` | Financing block (must include APR and term if it names a payment) (TR-002) |
| `checkup_plan` | /check-up-plan page (TS-001) |
| `crew` (+ approved photos in `public/crew/<name>.jpg`) | /meet-the-crew page (JB-006) |
| `claim_denied_page_approved` (yes/no) | /insurance-claim-denied page (JB-001) |
| `covers_24_7` | 24/7 wording on the repair and storm pages (GP-14) |

Once answered, the facts job turns them into a small site change that goes through the same gates and ships by itself.

## 8. Autoship (the site updates itself from the queue)

Full detail: `docs/autoship.md`.

1. Create a GitHub App named `autoship` with repository permissions Contents: write, Pull requests: write, Metadata: read.
   Install it on this repo.
2. Repository settings: enable **Allow auto-merge**; branch protection on `main` requiring the "PR checks" job plus
   `autoship/scope`, `autoship/content`, `autoship/seo`, `autoship/critic`, `autoship/preview`; let the App bypass the
   required review.

| GitHub (website repo) | Kind | What it unlocks |
| --- | --- | --- |
| `AUTOSHIP_APP_ID`, `AUTOSHIP_APP_PRIVATE_KEY` | secrets | Bot branches and PRs that start the required checks. |
| `ANTHROPIC_API_KEY` | secret (the spend-limited key) | Implementing queue items and the critic check. |
| `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | secrets | Waiting for deployments, promote and rollback. |
| `CRON_SECRET` | secret (same value as Vercel) | The Monday report backup trigger. |
| `AUTOSHIP_SUPABASE_URL`, `AUTOSHIP_SUPABASE_SERVICE_KEY` | secrets (the Supabase URL and service role key) | Reading the queue and facts, recording runs. |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | secret, optional | Smoke tests on protected preview links. |
| `AUTOSHIP` | variable: `off`, `shadow` (default), `on` | `shadow` builds and checks but never merges. Run a week in shadow, read the `autoship-result-<ID>` artifacts, then set `on`. |
| `AUTOSHIP_PROMOTE` | variable: `auto` (default) or `staged` | `staged` waits for its own smoke test before going live (needs Vercel "Auto-assign Custom Production Domains" off, which affects every merge). |
| `SITE_URL` | variable, optional | Defaults to `https://www.roofingnearmestl.com`. |

Town x service pages (TOWN) stay held by the similarity gate (70% max) and the 3-new-pages-a-week cap.

## 9. Brain-Data repo

| Step / setting | What it unlocks |
| --- | --- |
| Merge the website PR first. Then open a PR for the `auto/queue` branch and merge it. Afterwards delete the three merged scan branches (`market-watch/2026-11-24`, `market-watch/2026-12-01`, `review/market-watch-2026-11-17`). | The single queue (`queue/queue.json`), department folders, ROUTING and the Dec 1 decision record. The site loads the queue at the next daily brain copy (11:00 UTC). `queue.json` already marks every item this release built as `done` (with the file that does it), so autoship does not build them again. |
| Before `AUTOSHIP` leaves `shadow` (section 8): open the cockpit queue ("Coming up in the queue") and check that nothing already live is listed. If something is, set its `status` to `done` with the evidence in Brain-Data `queue/queue.json` (the next daily copy updates the site). | Autoship never rebuilds a feature that is already live. |
| Settings, Actions: allow GitHub Actions to create pull requests (or install the `autoship` App on Brain-Data too). | The weekly scan and analysis open their own PRs. |
| `ANTHROPIC_API_KEY` (Actions secret) | The weekly analysis that adds new queue items, with a critic pass. Skipped without it. |
| `AUTOSHIP_APP_ID`, `AUTOSHIP_APP_PRIVATE_KEY` (optional) | Bot PRs that can auto-merge. |
| `BROWSERBASE_API_KEY`, `BROWSERBASE_PROJECT_ID` (optional) | A normal headless browser for JavaScript-only competitor pages (robots.txt respected, no stealth, no proxies, CAPTCHA solving switched off on every session: Browserbase turns it on by default; blocked pages stay blocked). The Fetch API request (`url`, `allowRedirects`, `proxies: false`) was checked against Browserbase's API reference on Dec 1 2026. |

## 10. Things that stay manual

- **GP-06 sample report PDF** (`public/documents/roofingnearmestl-sample-roof-report.pdf`) is a finished file, not built from
  this repo. Regenerate it outside the repo with the legal name "Roofing Near Me STL LLC" in the contact block, images
  compressed to under 1.5 MB (it is 2.2 MB), and the street address removed if you do not want it public. The link label
  "Request a free inspection" is already right.
- **GP-02** Missouri/Illinois branching in the Meta instant form (section 4).
- **PlePer** connector check (section 5).
- First Google Ads and Meta script runs: dry run, then `--validate`, then `--apply` (sections 3c and 4).
- After the first real keys: a phone-tap test on iPhone and Android for the call conversions.

## When each job runs (UTC)

| Job | When | Where |
| --- | --- | --- |
| Metrics (GA4, Search Console, Google Ads) | daily 10:30 | Vercel Cron, `/api/sync/metrics` |
| Brain copy (notes + queue) | daily 11:00 | Vercel Cron, `/api/sync/brain` |
| Missed Facebook lead alarm | hourly, at :10 | Vercel Cron, `/api/meta/lead-watch` |
| Lead check / n8n usage | daily 13:00 / 14:00 | Vercel Cron (unchanged) |
| Social posting (only with `SOCIAL_POSTING=on`) | daily 15:00 | Vercel Cron, `/api/social/cron` |
| Market + competitor breakdown | Sundays 08:00 | Vercel Cron, `/api/sync/market` |
| Monday report | Mondays 11:00 (backup 11:45) | Vercel Cron + GitHub `autoship-report.yml`, `/api/report/weekly` |
| Facts to site | every 30 minutes | GitHub `autoship-facts.yml` |
| Autoship pick | weekdays 9:00-15:00 Central, at most one change a day | GitHub `autoship.yml` |
| Weekly scan + analysis | weekly | Brain-Data `market-watch.yml`, `analyze.yml` |
