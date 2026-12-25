# Open pull requests: one clean package (Dec 25, 2026)

Status: built and tested locally on live version `cc178a3`. Waiting for Mike's decision. Nothing here is live.

## Package 1: tracking, review wording, tool updates

- PR 118: campaign, keyword and match type go to RoofLink from the quick and full forms. Added here: the forms send the
  Google campaign ID as its own field, and the server ignores an ID read from a page address that hit the 500-character
  cut. The saved lead, owner email and steps after saving stay the same.
- PR 120: review labels removed, headings simplified, review quotes unchanged.
- Homepage services line: "Every free inspection includes a photo report." Mike confirmed on Dec 25, 2026 (passed on by
  Codex) that every inspection is free and includes a photo report. No new shingle-specific promise is added.
- PRs 99 and 100: cross-spawn 7.1.2 and minimatch 11.0.10. Lockfile only.

## Package 2: roof replacement page (PR 117), separate and later

Full heading, Meet Mike, the sample report, process, certificates and the call path stay. See
`115-roof-replacement-layout.md` on that branch.

## Still open

- Mike's yes for each package. Merging to `main` appears to publish right away.
- How the new note looks inside RoofLink. It needs one test lead that Mike approves.
- The rest of the wording work is not in this package: "in 30 Seconds" headings, review count, form note, privacy page.

## After a merge

Check that pages load and the Google and Meta tags fire, then send the approved test lead and confirm it saves, emails and
reaches RoofLink. To undo, revert the merge in a new pull request.
