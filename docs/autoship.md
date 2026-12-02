# Autoship and the Monday report

Autoship ships the safe items in the work queue without anyone approving each change. Automatic checks ("gates") replace
the review. Mike still answers facts and decides money and legal items in the cockpit; once he answers, those ship the same
way. This overrides AGENTS.md section 4.3 ("the owner reviews and merges") for autoship pull requests only. Every other
rule in AGENTS.md still binds, and the gates enforce the important ones.

Everything below lives in `.github/workflows/autoship*.yml`, `scripts/autoship/**`, `src/lib/reports/**` and
`src/app/api/report/weekly/route.ts`.

## 1. The three modes (repository variable `AUTOSHIP`)

| Value | What happens |
|---|---|
| `off` | Nothing runs. |
| `shadow` (default when the variable is unset) | Picks the next item, lets the model implement it, runs every gate, and keeps the diff and the gate results as a build artifact. It never pushes a branch, opens a PR or merges. Use it to watch what autoship would do. |
| `on` | Full pipeline: PR, required checks, auto-merge, deploy watch, rollback. |

Switch with GitHub, Settings, Secrets and variables, Actions, Variables, `AUTOSHIP`.
A second variable, `AUTOSHIP_PROMOTE` (`auto` default, or `staged`), is explained in section 5.

## 2. The pipeline

```
 Brain-Data queue.json -> work_queue (existing daily sync) <- Mike answers facts / decides in the cockpit
                                  |
 autoship.yml (hourly, weekdays)  v
   pick      trusted job: window + limits + next item            (holds the Supabase key)
   build     model edits files (no shell), then verify.mjs: gates first, then lint/types/tests, one repair round,
             then the critic. If AUTOSHIP=on: App token, branch autoship/<ID>, PR, auto-merge on.
   record    trusted job: writes autoship_runs and the queue row
                                  |
 autoship-gates.yml (every autoship/** PR)   five required checks, run from the base commit's scripts
   autoship/scope  autoship/content  autoship/seo  autoship/critic  autoship/preview
                                  |  all green + the normal PR checks -> GitHub auto-merges
 autoship-release.yml (push to main)
   wait for the Vercel production deployment -> smoke -> (staged mode: promote) -> watch 2 hours
   -> failure: promote the previous deployment, open a revert PR, record rolled_back
 autoship-undo.yml      the cockpit's Undo button (or you): opens a revert PR for a shipped change
 autoship-facts.yml     every 30 min: site_facts -> src/lib/facts.ts through a one-file PR (facts gate profile)
 autoship-report.yml    Mondays 11:45 UTC: backup call of /api/report/weekly (Vercel Cron calls it at 11:00; section 6)
```

### Limits (all in `scripts/autoship/config.mjs`, all tested)

- Weekdays 9:00 to 15:00 Central Time (the hourly cron plus a clock check; daylight saving handled).
- One bot PR open at a time (facts PRs and revert PRs do not count). At most one change per day. "Run now" (workflow
  dispatch with an item id) skips the clock and the daily limit, never the pause and never the one-PR rule.
- At most 300 changed lines and 15 files per change.
- Pause: two rollbacks in seven days stops autoship until someone looks (reset by waiting out the window or by
  recording a newer run; the Monday report says "paused").
- Items never picked automatically: lane `external`, a declined item, an item waiting for a fact or a decision, an item
  whose fact is answered but not yet written into `src/lib/facts.ts`, anything already tried and failed, and `TOWN`
  (more town x service pages: held until local proof exists, Growth Plan v4).

## 3. The gates

All gates are plain scripts that read a unified diff, so you can run them on any change on your own machine:

```
git diff origin/main...HEAD > change.diff
node scripts/autoship/gate-scope.mjs   --repo . --diff change.diff
node scripts/autoship/gate-content.mjs --repo . --diff change.diff
node scripts/autoship/gate-seo.mjs     --repo . --diff change.diff
node scripts/autoship/run-gates.mjs    --repo . --base origin/main --no-critic 1     # all of them, one verdict
```
Each prints JSON and exits 1 when it fails. `--profile facts` or `--profile revert` selects the other profiles.
Unit tests: `tests/autoship-gates.test.mjs`, `tests/autoship-pipeline.test.mjs`.

| Check | Fails the change when |
|---|---|
| `autoship/scope` | it touches a path outside the allow list or inside the deny list (workflows, scripts, migrations, `facts.ts`, `business.ts`, pricing, API routes, dashboard, lead form, tracking, config, lockfiles, env files, the Illinois guards and the content lint itself); it is empty, over 300 lines or 15 files; it deletes a test; it adds a symlink, an executable or a binary over 2 MB. The facts profile allows exactly `src/lib/facts.ts` (80 lines). |
| `autoship/content` | the ADDED lines contain: a roof price or dollar figure, a per-square rate, an invented offer, discount or coupon (allowed only when the matching fact is set in `facts.ts`), roofing wording on an Illinois page, a phone number other than the two business lines, a "never claim" item, an invented review count or rating, a competitor name, a `<script>` (except inline JSON-LD), iframe, embed, `dangerouslySetInnerHTML` (except through `jsonLd()`), an outside link, a real email address, a secret, `eval`, `process.env` (except `NEXT_PUBLIC_*`) or `child_process`; or it removes an Illinois guard. It reuses `src/lib/content-lint.ts`; it judges the wording a visitor reads, not code. |
| `autoship/seo` | a page is removed or moved without an existing redirect in `next.config`; `noindex`, `index: false`, `X-Robots-Tag` or a robots `Disallow` is added; a new page is 70% or more similar (5-word shingles) to an existing one; more than 3 new pages in a rolling 7 days (new `page.tsx` files and new `slug:` entries; earlier autoship pages count). |
| `autoship/critic` | `claude-opus-5-5` reads the diff against AGENTS.md and says fail. It sees only the diff, AGENTS.md and the item's id, title, area and "verify" line: never the evidence, detail, links or source, which can quote scraped pages. It has no tools and treats the diff as data. Uses adaptive thinking, JSON-schema output and the server-side refusal fallback. Fails closed: with `AUTOSHIP=on` a missing key, a refusal, a truncation or a network error fails the gate. In shadow it is skipped when there is no key. |
| `autoship/preview` | the Vercel preview of the PR commit fails the smoke check (status, title, h1, error page, noindex, an unknown `tel:` link, roofing wording in an Illinois page's main content, a failed first-party request, sideways scroll on a phone, an uncaught page error) or loses more than 10 Lighthouse performance points (5 for accessibility, best practices, SEO) against the live site. It only reads public pages and never submits a lead. |

Branch protection should require: the normal "PR checks" jobs plus `autoship/scope`, `autoship/content`, `autoship/seo`,
`autoship/critic`, `autoship/preview`. For pull requests that are not autoship branches these five jobs are skipped, and a
skipped required check counts as passing.

## 4. Security model (why the pieces are split)

- The job where the model edits code has the Anthropic key and read/edit tools only. No shell, no Supabase, Vercel or deploy
  secret. Lint, types and tests run afterwards through `verify.mjs` with a stripped environment (no keys), and only after the
  scope, content and seo gates passed on the raw diff.
- Gates and verification always run from a fresh checkout of `main` (or the PR's base commit), never from files the change
  could have altered. `scripts/**` and `.github/**` are on the deny list, so a change can never edit its own judge.
- The App private key exists only in the steps that push and open the PR, after the model has finished.
- Queue text can originate from scraped pages (through the analyzer). The builder sees only title, a capped note fenced as
  data, target files, the verify line and the owner's own facts. The critic sees less. The gates do not read queue text at all.
- No `pull_request_target` anywhere. Same-repo PRs only.
- Facts are written with `JSON.stringify` after per-key validation, so a fact can never inject code into `facts.ts`.

## 5. Deploying and rolling back

- `AUTOSHIP_PROMOTE=auto` (default): Vercel makes each merge to `main` live by itself. Autoship waits for the production
  deployment of the merge commit, smokes it, then polls the live site every 10 minutes for 2 hours. Two bad checks in a row
  count as failure.
- `AUTOSHIP_PROMOTE=staged`: the Vercel project must have "Auto-assign Custom Production Domains" turned off. Autoship smokes the
  new deployment and promotes it itself (`POST /v10/projects/{id}/promote/{deployment}`). This then applies to EVERY merge to
  `main`, including Mike's own, because nothing goes live until promoted.
- Failure: promote the previous production deployment (immediate), open `autoship/revert-<id>-<sha>` with the revert commit
  (labels `autoship` and `autoship-revert`, auto-merge on, same gates minus the critic), record `rolled_back`.
- Undo from the cockpit: it dispatches `autoship-undo.yml` (inputs `pr_number` or `queue_id`) using `GITHUB_DISPATCH_TOKEN`.
  The result is a revert PR that goes through the gates; nothing is rolled back in Vercel until it merges.

## 6. The Monday report

`GET /api/report/weekly` (Bearer `CRON_SECRET`, 503 when unset, 401 otherwise), triggered Mondays 11:00 UTC by Vercel Cron
(`vercel.json`) and again at 11:45 UTC by `autoship-report.yml` as a backup (the route skips a week that was already emailed).

1. `src/lib/reports/compile.ts`: numbers for the 7 days before Monday against the 7 before that. Metrics from
   `metrics_daily` (totals only; sums for counts, averages for rates and positions), queue state (questions, decisions,
   ready, external setup, shipped), autoship history, competitor scan counts, lead COUNTS with test leads excluded.
   A source that fails or is empty becomes a "gaps" note, never an error.
2. `analyze.ts`: `claude-opus-5-5` proposes up to six decisions in the Approval Pack format (Decision / Evidence / Cost /
   How we verify). A second `claude-opus-5-5` pass (the critic) rejects items. Then plain code checks every number against
   the data: an unknown number flags the item, an unknown dollar figure drops it. No key set: the report is built without
   the analysis and says so. The analysis only writes words; it cannot change anything.
3. Saved in `weekly_reports` (the dashboard copy), a copy in the private `brain-files` bucket (department
   `marketing-insights`), and emailed to `OWNER_EMAIL` (fallback `LEAD_TO_EMAIL`) through Resend. Storage and email are best
   effort.

Query options: `?week=YYYY-MM-DD`, `?send=0`, `?analyze=0`, `?force=1`. Tests: `tests/weekly-report.test.mjs`.

## 7. Setup checklist (what Mike or the integrator must do once)

The full list for every service (not only autoship) is `docs/automation-setup.md`.

1. Run `supabase/migrations/20261201120000_automation_system.sql` (WP-A) in the Supabase SQL editor.
2. Create a GitHub App (name it autoship) with repository permissions Contents: write, Pull requests: write, Metadata: read.
   Install it on the website repo. Save its id and private key as Actions secrets `AUTOSHIP_APP_ID` and `AUTOSHIP_APP_PRIVATE_KEY`.
   (A GitHub App token is needed because PRs opened with the default `GITHUB_TOKEN` do not start the required-check workflows.)
3. Repository Settings: Actions, allow GitHub Actions to create and approve nothing extra; enable "Allow auto-merge";
   branch protection on `main`: require the checks listed in section 3, and let the App bypass "require a review" (or turn
   "require approvals" off for the autoship PRs).
4. Actions secrets: `ANTHROPIC_API_KEY`, `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `CRON_SECRET`,
   `AUTOSHIP_SUPABASE_URL`, `AUTOSHIP_SUPABASE_SERVICE_KEY`. Optional: `VERCEL_AUTOMATION_BYPASS_SECRET` (Vercel Deployment
   Protection bypass, so smoke tests can read protected previews).
   Use a dedicated Anthropic key with a spend limit for autoship.
5. Vercel environment variables for the site: `CRON_SECRET`, `OWNER_EMAIL`, `ANTHROPIC_API_KEY` (or `VERCEL_ANTHROPIC_API_KEY`),
   `RESEND_API_KEY`, `GITHUB_DISPATCH_TOKEN` (cockpit Undo / Run now; a fine-grained token with Actions: write on this repo).
6. ~~Add the package `@anthropic-ai/sdk` to the website's dependencies~~ (done at integration, Dec 1 2026).
7. Start in `shadow`. Look at the build artifacts for a week (`autoship-result-<ID>`: the diff, `autoship-verify.json`,
   `autoship-critic.json`). When the diffs look right, set `AUTOSHIP=on`.
8. Optional: pin `anthropics/claude-code-action` and the other actions to commit SHAs.

## 8. Variables and secrets, in one place

Repository variables: `AUTOSHIP` (off | shadow | on), `AUTOSHIP_PROMOTE` (auto | staged), `SITE_URL` (optional).
Actions secrets: listed in step 4 above plus `AUTOSHIP_APP_ID`, `AUTOSHIP_APP_PRIVATE_KEY`.
Site (Vercel) env: `CRON_SECRET`, `OWNER_EMAIL`, `RESEND_API_KEY`, `ANTHROPIC_API_KEY`, `GITHUB_DISPATCH_TOKEN`, plus the
existing Supabase settings.

## 9. When something looks wrong

- "Nothing happens": open the `pick` job summary. It prints why it did not start (outside the window, daily limit, a bot PR is
  open, paused, nothing ready with the skipped items and reasons).
- A gate failed: the PR check output lists each error. Fix the cause by hand or decline the item in the cockpit.
- Autoship paused after two rollbacks: read the two revert PRs, fix the cause, then wait out the 7 days or ask for the window to be reset.
- To stop everything immediately: set `AUTOSHIP=off`. Open autoship PRs stay open (close them) and merged changes stay live
  (use Undo).

## 10. Not built, and why

- A second critic on another vendor's model (`OPENAI_API_KEY` in the plan): the single `claude-opus-5-5` critic plus the code
  gates are in place; a second one is a small addition to `gate-critic.mjs` if wanted.
- Similarity is checked for new `page.tsx` files only. New data-driven pages (`slug:` entries) are counted against the weekly cap but not compared
  for similarity; town x service pages stay blocked at pick time.
