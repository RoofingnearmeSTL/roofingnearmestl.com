# Roof replacement draft (#115)

1. Capture the local production-build baseline from PR #114 at 375 × 812 and 1440 px wide.
2. Put the photo-documented decision and Missouri call action before the existing request form. Put sample and project proof before the standalone estimator.
3. Compare the layouts, run the existing checks and Playwright layout checks, and collect mobile Lighthouse results. Open a draft against PR #114's branch and post the evidence on #115.

## Rebuild on current main (Dec 25, 2026)

Status: saved for later on `claude/archive-2026-12-25-roof-replacement`. It ships separately from, and after, the tracking and review-wording package.

- Kept from the draft: small header on phones, form near the top, before and after photos, call bar that stays off the form.
- Put back because the live page has it: full heading and intro, Meet Mike and the sample report card, job photos, 4-step process, certifications, business-hours note, breadcrumb on desktop.
- The call bar now starts visible and hides only while it covers the form.
- Sections are placed by `key` in `src/lib/site-pages.ts`, not by position.
- Not done: moving roof size, material and pitch out of the form. That is a separate decision.
