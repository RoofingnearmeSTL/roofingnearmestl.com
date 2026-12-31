<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Project rules for every AI agent (Claude Code, Codex, Copilot, ChatGPT)

Website for **RoofingnearmeSTL** (legal name RoofingnearmeSTL LLC, Waterloo, IL), live at
https://www.roofingnearmestl.com. Owner: Mike Williamson. These rules apply to every change.
This repo is public: never add anything here you would not publish.

## 1. Service area rule (never break)

- **Missouri:** roofing, siding, gutters, soffit and fascia.
- **Illinois:** siding, gutters, soffit and fascia **only**. No roofing offers, prices, CTAs or roofing
  service URLs for Illinois until the Illinois roofing license is issued. No "roofing coming soon" or license-promise
  wording either (Mike, Dec 1 2026; `scripts/compliance-scan.mjs` and `src/lib/content-lint.ts` check it): Illinois
  roofing is added only when Mike confirms the license.
- The build enforces this (`assertIllinoisExteriorOnly` in `src/lib/site-pages.ts` and the guards in
  `src/lib/service-grid.ts`). Never weaken or bypass these checks to make a build pass.
- Phones: Illinois 618-612-5192, Missouri 314-202-7663 (`src/lib/business.ts`). Roofing CTAs use the
  Missouri number.

## 2. Claims (only what is verified)

- **True, OK to use:** 10-Year Workmanship Warranty; 24/7 emergency roof repair and tarping (Missouri);
  financing available; metal roofing installs; same-day evaluations "when our schedule allows";
  5.0★ Google rating; shingle brands **we install** (Owens Corning, CertainTeed, TAMKO, IKO);
  Building Experts Institute certificates; general liability $1M per occurrence / $2M aggregate
  (`INSURANCE` in `src/lib/business.ts`).
  Added by Mike Nov 15 2026: "Born & raised in St. Louis. Local, not storm chasers." and "no waiting, no runarounds"
  (`BRAND_PROMISE` in `src/lib/business.ts`); "most projects start about two weeks after signing", always with its
  conditions (scope, materials, weather), never as a guarantee (`TWO_WEEK_START_TEXT` in `src/lib/free-inspection.ts`).
- **Before & after photos** (`src/lib/projects.ts`): real photos of our own jobs only, with the homeowner's written OK;
  no stock or AI images; no street addresses; roofing projects Missouri only. Sample layouts never show on the live site.
  A "St. Louis Metro" project (`state: "METRO"`, Mike Nov 15 2026) is the universal example for both states: exterior
  work only, no town, no state-specific phone number.
- **Never claim:** GAF Certified, Owens Corning Preferred (or any "certified/preferred" manufacturer
  status), BBB A+, "500+ roofs", workers' compensation coverage, or anything not listed above.
  Ask the owner before adding any new fact.
- Reviews are quoted word for word from real Google reviews only.

## 3. Pricing

- All prices come from `src/lib/pricing.ts` (30yr Architectural $450-$750/SQ, 3-Tab $350-$550/SQ,
  clay/metal/slate = custom quote; low pitch = low end, medium = middle, steep = high end).
- **No written roof prices on pages** (Mike, Nov 15 2026): no dollar figures or price ranges for roofing in page text,
  FAQs, metadata or llms.txt. Pages explain how pricing works (`ROOF_PRICE_HOW` / `ROOF_PRICE_GET` in
  `src/lib/estimate-offer.ts`). A visitor sees a number only after their request is saved, worked out on the server
  from `pricing.ts`. Never hard-code a dollar amount. Tests in `tests/pricing.test.mjs` must keep passing.
- Do not remove the adjustable roof estimator. Since Nov 15 2026 (Mike) it is the estimator boxes plus the project
  request form (`src/components/project-request.tsx`) on every page that had an estimator: Missouri roof replacement
  only, form first, and the price appears only after the request is saved. The old instant-price
  `src/components/roof-estimator.tsx` is no longer on any page.
- Show whole-roof totals only. Never publish per-square rates ("$X/SQ", "per square") or a
  "Premium from" price anywhere on the site, in metadata or in llms.txt (owner decision, Oct 29 2026).
  Premium, clay, metal and slate are custom quotes. `tests/pricing.test.mjs` checks this.

## 4. How changes ship

1. Work on a new branch from `main`; one agent per branch, never two agents on the same files.
2. Before opening a PR run `npm run check` (eslint, `next typegen` + `tsc --noEmit`, `node --test tests/*.mjs`,
   `next build`, `scripts/compliance-scan.mjs`, then the Playwright lead-form tests in `e2e/`). All must pass. GitHub Actions runs the same checks
   plus a secret scan on every PR (`.github/workflows/pr-checks.yml`); never merge with a red check.
3. Open a pull request; the owner reviews and merges. Never push to `main` directly
   (it is protected), never force-push, never merge your own PR.
   Exception (decision Dec 1 2026, recorded in Brain-Data `docs/memory/decisions.md`): the autoship bot's own PRs
   (`autoship/item-<queue id>`, `docs/autoship.md`) merge automatically once the five `autoship/*` checks and the PR checks
   pass. They can only touch the files `scripts/autoship/config.mjs` allows; the rules in sections 1-3 and 5 still apply.
4. Save multi-step plans in `docs/plans/` so the next agent can pick up the work.
5. After a merge, confirm the change on the live site (pages load, Google/Meta tags fire).

## 5. Security

- Never put API keys, tokens, passwords or webhook URLs in code, commits, PR text or chat.
  Secrets live in Vercel environment variables (see `docs/security-and-recovery.md`).
- Server-only secrets (`SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `TWILIO_*`, `LEAD_WEBHOOK_URL`)
  must never be read from a `"use client"` file or exposed as `NEXT_PUBLIC_*`.
- `.env*` and `.codex/` stay git-ignored. Do not commit local tool settings.
- Do not change or delete production data in Supabase; the `leads` table is server-write only (RLS on).
- Lead handling must never fail a saved lead: email, text and webhook steps are best-effort.

## 6. Scripts and tools

- `scripts/crawl4ai/`: polite competitor crawler (respects robots.txt, page caps). Its output stays
  git-ignored. It never runs inside the website.
- Do not use automation to bypass CAPTCHAs, logins or sites that block bots.

## 7. Style

- Plain, clear wording for homeowners. Brand name is always "RoofingnearmeSTL": it is the DBA, and the only
  name people see and read on pages, emails and reports, never "LLC" (Mike, Dec 30 2026).
- Keep page titles under ~60 characters and meta descriptions under 160 (the build checks this).

## 8. Check memory before you act (every AI tool)

The project memory lives in the private Brain-Data repo (a folder next to this one, if you have it). Its
`ROUTING.md` names the source of truth for everything, including the pinned roadmap and the task board
(GitHub issues in Brain-Data, not in this repo). Before answering, planning, listing to-dos or changing anything:

1. Read Brain-Data `AGENTS.md`, `CONTEXT.md`, `ROUTING.md`, `docs/memory/lessons.md` and
   `docs/memory/decisions.md`, and the playbook for the task (e.g. `docs/playbooks/local-pages.md` before
   touching any city or service page).
2. Check what is already done: the roadmap's "Pick up here" line, the open Brain-Data issues, and the live
   site. Never re-list work that is finished.
3. When Mike says something is done, record every part of it as done (including parts only he can see:
   "Mike confirmed in chat, <date>") in the Brain-Data roadmap and board issue, following that repo's rules.
   Never copy private notes, customer data or secrets into this public repo, its commits or PR text.
4. If a source you need is unavailable, or something still isn't clear, say so and ask Mike in one line
   instead of guessing or adding a to-do. Review-only work needs no production access.

No access to Brain-Data? Say so and ask Mike before acting, rather than working from memory alone.

## Verification of lead alerts and GA4

Agents cannot see Vercel, Supabase, Resend or GA4 dashboards. Read `docs/verification.md` for what is
built and for the owner's recorded test results. Slack is not part of this project; do not flag it as
unverified or propose it unless asked. Do not report email or GA4 delivery as unverified when that file
shows PASS; if rows are blank, ask the owner to run the test there instead of guessing.
