# Issue #116 Google tag coverage and Rooflink attribution

1. Audit the built site with Playwright using the sitemap, the additional routes in #116, and the authenticated dashboard. Intercept Google tag requests locally.
2. Update Rooflink campaign and note fields. Keep match type in the note and verify the existing keyword field and cross-page capture.
3. Verify the attribution changes on top of #119. A single test request must carry the appointment preferences and the paid attribution into the same RoofLink job. Keep preferences in the team email and omit them from the database insert.
4. Run the full checks and open a separate draft PR against main. Review the current production commit and preview before Mike approves a release.
