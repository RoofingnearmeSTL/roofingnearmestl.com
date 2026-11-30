# /free-inspection mobile update (Nov 30 2026)

Status: **draft PR for Mike's review.** Approved to build, not to publish.

Goal: the first phone screen matches the ad, with the form higher and the call button in reach.

- Headline, intro and service-area line; form card titled "Request a free inspection". Every form field stays.
- The sticky bar shows on the first screen and hides once the visitor reaches or uses the form.
- Before, during and finished photos of the Missouri roof job (photos already in the repo). Illinois visitors see the
  St. Louis Metro exterior job instead.
- Customer-facing name on this page: RoofingnearmeSTL only.
- Browser tests can no longer reach Google or Meta tags.

Not in this PR (each needs Mike's OK): the Meet Mike clip, the sample report PDF, other pages, ads, database changes.

Checks: `npm run check`; phone tests at 375x812 and 360x740.
