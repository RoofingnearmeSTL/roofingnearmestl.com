import { expect, test } from "@playwright/test";
import { E2E_DASHBOARD_PASSWORD, E2E_DB_BASE } from "./test-env";

// Gaps found by the Dec 1 2026 QA pass. Each test states what should be true; `test.fail()` marks the ones that are not
// true yet, so the suite stays green and this test turns red (and the marker must be removed) once the gap is fixed.
// Desktop only (one run is enough); nothing here writes to the fake database.

test.skip(({ isMobile }) => isMobile, "desktop project only");
test.use({ httpCredentials: { username: "owner", password: E2E_DASHBOARD_PASSWORD } });

test("the dashboard lets the owner upload a CSV export (docs/automation-setup.md promises it)", async ({ page }) => {
  // docs/automation-setup.md: "A CSV export uploaded in the dashboard works too." and the cockpit says rankings appear
  // "after the first Local Falcon pull or CSV import". /api/dashboard/import exists, but no dashboard page posts to it.
  test.fail(true, "QA Dec 1 2026: no upload control for /api/dashboard/import on any dashboard page");
  const uploads: number[] = [];
  for (const path of ["/dashboard", "/dashboard/cockpit", "/dashboard/cockpit?dept=marketing-data", "/dashboard/brain"]) {
    await page.goto(`${E2E_DB_BASE}${path}`);
    uploads.push(await page.locator('input[type="file"][accept*="csv" i], form[action*="/api/dashboard/import"]').count());
  }
  expect(uploads.some((n) => n > 0)).toBe(true);
});
