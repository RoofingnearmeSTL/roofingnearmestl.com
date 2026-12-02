import { expect, test } from "@playwright/test";
import { png } from "./qa-helpers";
import { E2E_DASHBOARD_PASSWORD } from "./test-env";

// "Publish to website" (WP-J, T-13) in the owner dashboard: nothing can go out without the homeowner's written OK.
// The photo and publish calls are intercepted in the browser here (no database on this server); the real server path is
// tested in with-database.spec.ts.

test.use({ httpCredentials: { username: "owner", password: E2E_DASHBOARD_PASSWORD } });

test("the Publish button stays off until a photo, a title and the homeowner's OK are all there", async ({ page }) => {
  let calls = 0;
  await page.route("**/api/dashboard/proof-package/publish**", (r) => { if (r.request().method() === "POST") calls++; return r.fulfill({ status: 503, json: { ok: false, errors: ["x"] } }); });
  await page.goto("/dashboard/proof-package/publish");
  const publish = page.getByRole("button", { name: "6. Publish to website" });
  const ok = page.getByLabel(/5\. The homeowner said yes/);
  await expect(publish).toBeDisabled();
  await ok.check();
  await expect(publish, "no photo, no title").toBeDisabled();
  await page.getByLabel("1. Add photos").setInputFiles({ name: "after.png", mimeType: "image/png", buffer: png(40, 30) });
  await expect(page.getByRole("checkbox", { name: "Use this photo" })).toBeChecked();
  await expect(publish, "no title").toBeDisabled();
  await page.getByLabel("4. Title").fill("Seamless gutters on a two-story home");
  await expect(publish).toBeEnabled();
  await ok.uncheck();
  await expect(publish, "no homeowner OK").toBeDisabled();
  await page.getByRole("checkbox", { name: "Use this photo" }).uncheck();
  await ok.check();
  await expect(publish, "no photo chosen").toBeDisabled();
  expect(calls).toBe(0);
});

test("publishing sends a re-drawn JPEG and the homeowner's OK, and Illinois offers no roofing", async ({ page }) => {
  const photos: Buffer[] = [];
  let body: Record<string, unknown> | undefined;
  await page.route("**/api/dashboard/proof-package/publish/photo**", async (r) => {
    photos.push(r.request().postDataBuffer()!);
    const slug = new URL(r.request().url()).searchParams.get("slug");
    await r.fulfill({ status: 200, json: { ok: true, path: `${slug}/1-abcdef12.jpg` } });
  });
  await page.route("**/api/dashboard/proof-package/publish", async (r) => {
    if (r.request().method() !== "POST") return r.fulfill({ status: 200, json: { ok: true, projects: [] } });
    body = r.request().postDataJSON();
    await r.fulfill({ status: 200, json: { ok: true, url: `/projects/${String(body?.slug)}` } });
  });
  await page.goto("/dashboard/proof-package/publish");
  await page.getByLabel("2. Where was the job?").selectOption("IL");
  const services = await page.getByLabel("3. What kind of work?").locator("option").allTextContents();
  expect(services.some((s) => /roof/i.test(s))).toBe(false);
  await page.getByLabel("1. Add photos").setInputFiles({ name: "after.png", mimeType: "image/png", buffer: png(40, 30) });
  await page.getByLabel("4. Title").fill("New siding on a ranch home");
  await page.getByLabel(/5\. The homeowner said yes/).check();
  await page.getByLabel("Where the written OK is kept").fill("Text message, Nov 30");
  await page.getByRole("button", { name: "6. Publish to website" }).click();
  await expect(page.getByText(/^Published\. See it at/)).toBeVisible();
  expect(photos).toHaveLength(1);
  expect([photos[0][0], photos[0][1]]).toEqual([0xff, 0xd8]);
  expect(body).toMatchObject({ action: "publish", state: "IL", title: "New siding on a ranch home", permission_confirmed: true, permission_note: "Text message, Nov 30" });
  expect((body?.photos as unknown[]).length).toBe(1);
});
