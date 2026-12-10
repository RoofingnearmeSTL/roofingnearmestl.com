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
 Vercel Cron /api/autoship/cron (weekdays 15:30 + 18:30 UTC) -> workflow_dispatch
 autoship.yml                     v
   pick          trusted job: window + limits + next item                   (holds the Supabase key)
   implement     model edits files (no shell); the change leaves as a diff made by git alone   (Anthropic key)
   verify        fresh runner, clean main + the diff: gates first (trusted scripts), then lint/types/tests  (no secret)
   repair        only when lint/types/tests failed: one model repair round on a fresh runner      (Anthropic key)
   verify_again  the same checks on the repaired diff                                             (no secret)
   critic        fresh runner: claude-opus-5-5 reviews the diff                                   (Anthropic key)
   pr            fresh runner, AUTOSHIP=on only: clean main, gates again, apply the diff, commit with hooks off,
                 App token, branch autoship/item-<id>, PR, auto-merge on                         (App key)
   record        trusted job: writes autoship_runs and the queue row
                                  |
 autoship-gates.yml (every autoship/** PR)   five required checks, run from the base commit's scripts
   autoship/scope  autoship/content  autoship/seo  autoship/critic  autoship/preview
                                  |  all green + the normal PR checks -> GitHub auto-merges
 autoship-release.yml (push to main)
   wait for the Vercel production deployment -> smoke -> (staged mode: promote) -> watch 2 hours
   -> smoke or watch failure: promote the previous deployment (auto mode), open a revert PR, record rolled_back
   -> a revert commit lands (Undo or rollback): record rolled_back once, so the cockpit shows the change as undone
 autoship-undo.yml      the cockpit's Undo button (or you): opens a revert PR for a shipped change (refuses when the
                        newest autoship commit for that id is already a revert)
 autoship-facts.yml     every 30 min: site_facts -> src/lib/facts.ts through a one-file PR (facts gate profile)
 autoship-report.yml    Mondays 11:45 UTC: backup call of /api/report/weekly (Vercel Cron calls it at 11:00; section 6)
```

### Limits (all in `scripts/autoship/config.mjs`, all tested)

- Weekdays 9:00 to 15:00 Central Time (a clock check in `pick`; daylight saving handled). Vercel Cron starts the workflow
  twice each weekday, at 15:30 and 18:30 UTC (morning and early afternoon Central, summer or winter; on a Vercel plan with
  hourly cron precision, any time in those hours, which is still inside the window). The second start only builds when the
  first could not (a bot PR still open, GitHub unreachable). GitHub's own schedule is not used: in the first week it fired
  4 of about 40 hourly runs, none inside the window, so nothing was ever built.
- One bot PR open at a time (facts PRs and revert PRs do not count). At most one change per day: only builds autoship
  itself started count (merge, promote, rollback and facts records do not use up the slot). "Run now" (workflow dispatch
  with an item id) skips the clock and the daily limit, never the pause and never the one-PR rule.
- At most 300 changed lines and 15 files per change.
- Pause: two rollbacks in seven days stops autoship until someone looks (reset by waiting out the window or by
  recording a newer run; the Monday report says "paused").
- Only website code is built (`AUTOSHIP_AREAS` = `website`): a yes on a Google Business Profile or ads decision is done in
  that dashboard (or by its own script), never by autoship.
- Items never picked automatically: lane `external`, a declined item, an item waiting for a fact or a decision, an item
  whose fact is answered but not yet written into `src/lib/facts.ts`, anything already tried and failed, and `TOWN`
  (more town x service pages: held until local proof exists, Growth Plan v4). A yes is needed on the decision lane (and on
  an auto item that carries a question); on the fact lane the question is answered by the fact itself. An auto item that
  lists facts ships once they are set. A "no" can be changed to "yes" later.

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
| `autoship/content` | the ADDED lines contain: a roof price or dollar figure, a per-square rate, an invented offer, discount or coupon (allowed only when the matching fact is set in `facts.ts`), roofing wording on an Illinois page, a phone number other than the two business lines, a "never claim" item, an invented review count or rating, a competitor name, a `<script>` (except inline JSON-LD), iframe, embed, a script/pixel/beacon created in code (`createElement("script"/"img"/...)`, `new Image(`, `sendBeacon`, `importScripts`), `dangerouslySetInnerHTML` (except through `jsonLd()`), an outside link (`https://other.site` or protocol-relative `//other.site`), a real email address, a secret, `eval`, `process.env` (except `NEXT_PUBLIC_*`), `child_process`, or anything that names the repository's or runner's machinery (`.git/`, `core.hooksPath`, `trusted/`, `node_modules/`, `/home/runner`, `GITHUB_OUTPUT`...); or it removes an Illinois guard. It reuses `src/lib/content-lint.ts`; it judges the wording a visitor reads, not code. Facts profile: the `SITE_FACTS` block is read from the PR as data (never run) and each value is judged with the owner-fact rules for its key (`lintFact`, the same table the site uses before showing a fact): discount and coupon wording is allowed for those keys, dollar amounts are not; financing that names a payment, rate or term must include the APR and the term. |
| `autoship/seo` | a page is removed or moved without a redirect FROM its address in `next.config` (only redirect sources count; being a redirect destination does not); a slug entry is removed from `site-pages.ts`, `service-areas.ts` or `questions.ts`, or a city or service key from the `/services/<service>/<city>` grid in `service-grid.ts`, without such a redirect; `noindex`, `index: false`, `X-Robots-Tag` or a robots `Disallow` is added; a new page is 70% or more similar (5-word shingles) to an existing one; more than 3 new pages in a rolling 7 days (new `page.tsx` files and new `slug:` entries; earlier autoship pages count). |
| `autoship/critic` | `claude-opus-5-5` reads the diff against AGENTS.md and says fail. It sees only the diff, AGENTS.md and the item's id, title, area and "verify" line: never the evidence, detail, links or source, which can quote scraped pages. It has no tools and treats the diff as data. Uses adaptive thinking, JSON-schema output and the server-side refusal fallback. Fails closed: with `AUTOSHIP=on` a missing key, a refusal, a truncation or a network error fails the gate. In shadow it is skipped when there is no key. |
| `autoship/preview` | the Vercel preview of the PR commit fails the smoke check (status, title, h1, error page, noindex, an unknown `tel:` link, roofing wording in an Illinois page's main content, a failed first-party request, sideways scroll on a phone, an uncaught page error) or loses more than 10 Lighthouse performance points (5 for accessibility, best practices, SEO) against the live site. It only reads public pages and never submits a lead. |

Branch protection should require: the normal "PR checks" jobs plus `autoship/scope`, `autoship/content`, `autoship/seo`,
`autoship/critic`, `autoship/preview`. For pull requests that are not autoship branches these five jobs are skipped, and a
skipped required check counts as passing.

## 4. Security model (why the pieces are split)

- The jobs where the model edits code (`implement`, `repair`) have the Anthropic key and read/edit tools only. No shell, no
  Supabase, Vercel or deploy secret, and nothing the model wrote runs there: the change leaves as a diff made by git, with the
  checkout's own `.git/config` restored and hooks off first.
- Code from the change (its tests, components) runs only in `verify` / `verify_again`: fresh runners with no secret at all,
  where the change is applied to a clean `main` checkout in `work/` and the gates run first from a separate `trusted/`
  checkout (so the change cannot plant files next to the judge). The gate verdict is fixed by its own step before any change
  code runs; lint, types and tests are the last step of the job, with a stripped environment.
- Every job after that starts on a fresh runner: the critic reads the diff as text; the `pr` job checks out `main`, runs the
  static gates again on the exact diff from `main`'s scripts BEFORE applying it, applies it with `git apply` (which refuses
  paths inside `.git`), commits with `core.hooksPath=/dev/null --no-verify`, and only then mints the App token. A test that
  writes `.git/hooks/pre-commit` or edits the trusted scripts therefore never reaches a job that holds a secret.
- `scripts/**` and `.github/**` are on the deny list, so a change can never edit its own judge. Lead capture, attribution
  and conversion tracking are denied too (`layout.tsx`, the lead form, the call bar, the quick request, thank-you, privacy,
  review buttons, dashboard components).
- Content branches are always `autoship/item-<id>`; the gate workflow maps `autoship/facts-<run id>` to the facts profile and
  `autoship/revert-*` to the revert profile, so a queue id can never pick a weaker profile.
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
- Failure (the smoke of the new deployment or the 2-hour watch): in `auto` mode the deployment is already live, so the
  previous production deployment is promoted (immediate); in `staged` mode a failed smoke never went live. Either way
  `autoship/revert-<id>-<sha>` is opened with the revert commit (labels `autoship` and `autoship-revert`, auto-merge on, same
  gates minus the critic) and `rolled_back` is recorded. Deployments are found with `GET /v7/deployments?sha=<commit>` and
  the answer is checked against the commit, so a smoke or rollback never acts on another commit's deployment.
- Undo from the cockpit: it dispatches `autoship-undo.yml` (inputs `pr_number` or `queue_id`) using `GITHUB_DISPATCH_TOKEN`.
  The result is a revert PR that goes through the gates; nothing is rolled back in Vercel until it merges. When the revert
  merges, the release job records `rolled_back` (once), so the cockpit shows the change as undone and hides Undo. A manual
  Undo counts toward the two-rollbacks pause like an automatic one.
- Facts: `autoship-facts.yml` checks each answer on its own. An answer the site cannot show is left out of `facts.ts` and
  gets a note in the cockpit; the other answers still ship. The cockpit and the MCP tool refuse such an answer right away.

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
   `RESEND_API_KEY`, `GITHUB_DISPATCH_TOKEN` (the weekday autoship start, cockpit Undo / Run now; a fine-grained token with
   Actions: write on this repo). Without `GITHUB_DISPATCH_TOKEN` autoship never starts on its own.
6. ~~Add the package `@anthropic-ai/sdk` to the website's dependencies~~ (done at integration, Dec 1 2026).
7. Merge the website PR first, then the Brain-Data `auto/queue` PR (its `queue.json` already marks what this release built as
   `done`). Before leaving shadow mode, open the cockpit queue and check that nothing already live is still listed as
   queued (mark any such item `done` in Brain-Data `queue/queue.json`).
8. Start in `shadow`. Look at the build artifacts for a week (`autoship-change-1` / `-2`: the diff; `autoship-result-<ID>`:
   the diff and `autoship-critic.json`; the job summaries show the gate and check results). When the diffs look right, set `AUTOSHIP=on`.
9. Optional: pin `anthropics/claude-code-action` and the other actions to commit SHAs.

## 8. Variables and secrets, in one place

Repository variables: `AUTOSHIP` (off | shadow | on), `AUTOSHIP_PROMOTE` (auto | staged), `SITE_URL` (optional).
Actions secrets: listed in step 4 above plus `AUTOSHIP_APP_ID`, `AUTOSHIP_APP_PRIVATE_KEY`.
Site (Vercel) env: `CRON_SECRET`, `OWNER_EMAIL`, `RESEND_API_KEY`, `ANTHROPIC_API_KEY`, `GITHUB_DISPATCH_TOKEN`, plus the
existing Supabase settings.

## 9. When something looks wrong

- "Nothing happens" and no Autoship run shows in GitHub Actions: the start failed. The site's Vercel logs show
  `AUTOSHIP CRON FAILED` with the reason (`not_configured`: `GITHUB_DISPATCH_TOKEN` or `CRON_SECRET` is missing;
  `rejected`: the token has expired or lacks Actions: write).
- "Nothing happens" but the run is there: open the `pick` job summary. It prints why it did not start (outside the window, daily limit, a bot PR is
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
