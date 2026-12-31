# /free-inspection: Mike and the Google rating on the first phone screen (Dec 29 2026)

Status: **built on a branch, waiting for Mike's review.** Not live.

Why: the only ad running is a video of Mike that sends people here. The first phone screen showed no face, photo or
rating. GA4, Dec 10-28: 95 visits from the ad, 17 counted as engaged. People who start the form nearly always finish it, so
the form is not changed.

What changed: Mike's photo (his own new photo, sent Dec 30 2026, kept at the zoom he sent) and "Mike, owner · 5.0 Google rating" beside the
existing intro line. Phones and tablets show the photo; desktop already shows the Meet Mike video next to the form. No wording
was removed, no form field changed, and the form still starts on the first screen of a 360x740 phone.

Check one to two weeks after it ships: form starts and leads per visit from `facebook / paid_social`, against the numbers above.

## Added Dec 30 2026 (Mike)

- Review counts: Google 7 (read from the live Google listing Dec 30 2026), Facebook 5 (Mike), both five stars. One place to
  update them: `GOOGLE_REVIEW_COUNT` and `FACEBOOK_REVIEW_COUNT` in `src/lib/site-pages.ts`. Before, the homepage and city
  sections counted only the reviews copied into `src/lib/reviews.ts` (3).
- Homepage form: Sherry Daly's review, word for word, under "Why Your Neighbors Chose Us". It hides when a visitor picks
  Illinois, because it is about a roof.
- Homepage intro starts with Mike: his photo beside the headline on wide screens (under it on phones), "Meet Mike, Owner" and his
  quote (`MIKE_STATEMENT` in `src/lib/site-media.ts`). The form has him too, with a different line (`MIKE_FORM_LINE`).
  It shows for both states. Component: `src/components/mike-statement.tsx`.
- Same block beside the form on city and service pages, the roof cost guide and every short form (Our Work, projects, questions and
  info pages) (Mike, Dec 30 2026). /free-inspection keeps its shorter version, so the ad's form stays on the first phone screen.
- Homepage badges on phones and small laptops: reviews get their own row, so "WORKMANSHIP" fits inside its box.
- Business name: people see the DBA, RoofingnearmeSTL, everywhere (Mike, Dec 30 2026). `LEGAL_NAME` is only in the data search
  engines read.
- Every dropdown: one arrow style in `src/app/globals.css`, set in from the right edge.
- New photo in `public/video/mike-owner.webp`, replacing the video still. Trimmed at the bottom to a square and resized, no
  retouching. Mike wants the zoom kept as he sent it: do not crop tighter.

PR 127 is merged and is included in this branch as it is. None of the files it changed are edited here, except that both add
tests to `e2e/free-inspection.spec.ts`.

## Dec 31 2026: the state button no longer jumps on the homepage

Found in review of PR 129, fix approved by Mike. The review above the homepage form is about a roof, so it hides for Illinois; that moved
the button the visitor had just tapped up 237px on a phone. `HideForIllinois` (`src/components/project-request.tsx`) now scrolls the page
by the same amount before the screen is drawn, both ways. At the very top of the page on a big monitor there is nothing to scroll back, so
only the missing part of the space stays, with our Illinois services in it when they fit (wording from the Illinois pages). Test:
"the state button stays under the finger" in `e2e/reviews-and-dropdowns.spec.ts`.
