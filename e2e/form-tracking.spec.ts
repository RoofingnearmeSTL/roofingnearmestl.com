import { expect, test, type Page } from "@playwright/test";
import { blockTags, recordTags, tagCalls } from "./qa-helpers";

// Where people stop: form_seen, form_error, form_left and scroll_depth. /api/lead is intercepted; contact details are made up.
const SHORT = "/questions/signs-you-need-new-gutters";
const events = async (page: Page, name: string) => (await tagCalls(page)).filter((c) => c[0] === "event" && c[1] === name).map((c) => c[2] as Record<string, unknown>);
const setVisible = (page: Page, value: "hidden" | "visible") => page.evaluate((v) => {
  Object.defineProperty(document, "visibilityState", { value: v, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
}, value);
const leave = (page: Page) => page.evaluate(() => { window.dispatchEvent(new PageTransitionEvent("pagehide")); });
async function open(page: Page, path: string) {
  await blockTags(page);
  await recordTags(page);
  await page.goto(path, { waitUntil: "networkidle" });
}

test("a form is counted as seen once it is on screen, and only once", async ({ page }) => {
  await open(page, SHORT);
  const form = page.locator("[data-quick-request] form").first();
  await form.scrollIntoViewIfNeeded();
  await form.getByRole("button").scrollIntoViewIfNeeded();
  await expect.poll(async () => (await events(page, "form_seen")).length).toBe(1);
  expect((await events(page, "form_seen"))[0]).toMatchObject({ form_name: "quick_request", page_path: SHORT });
  await page.evaluate(() => window.scrollTo(0, 0));
  await form.scrollIntoViewIfNeeded();
  expect(await events(page, "form_seen")).toHaveLength(1);
});

test("missing boxes are reported by name, then leaving reports the last box, never what was typed", async ({ page }) => {
  await open(page, "/free-inspection?state=MO");
  const form = page.locator("[data-project-request]").first();
  await form.locator('input[name="name"]').fill("Pat Example");
  await form.locator('button[type="submit"]').click();
  await expect.poll(async () => (await events(page, "form_error")).length).toBe(1);
  const [error] = await events(page, "form_error");
  expect(error).toMatchObject({ form_name: "project_request", reason: "check" });
  expect(String(error.fields).split(",")).toEqual(expect.arrayContaining(["service", "address", "zip", "phone"]));
  expect(String(error.fields).split(",")).not.toContain("name");
  await form.locator('input[name="phone"]').fill("3145550101");
  await leave(page);
  await leave(page);
  await expect.poll(async () => (await events(page, "form_left")).length).toBe(1);
  expect((await events(page, "form_left"))[0]).toMatchObject({ form_name: "project_request", last_field: "phone" });
  expect(JSON.stringify(await tagCalls(page))).not.toMatch(/Pat|3145550101/);
});

test("a visitor who never touched the form is not counted as leaving it", async ({ page }) => {
  await open(page, SHORT);
  await leave(page);
  expect(await events(page, "form_left")).toHaveLength(0);
});

test("a failed send is an error; a saved request is not a visitor who left", async ({ page }) => {
  let status = 500;
  await page.route("**/api/lead", (r) => r.fulfill({ status, json: status === 200 ? { ok: true, ref: "e2e-track-1" } : {} }));
  await open(page, SHORT);
  const form = page.locator("[data-quick-request] form").first();
  await form.locator('select[name="service"]').selectOption("Gutters / Downspouts");
  for (const [name, value] of [["name", "Pat Example"], ["address", "1 Example St"], ["zip", "63122"], ["phone", "3145552368"]]) await form.locator(`input[name="${name}"]`).fill(value);
  await form.getByRole("button").click();
  await expect.poll(async () => (await events(page, "form_error")).map((e) => e.reason)).toEqual(["send_failed"]);
  status = 200;
  await form.getByRole("button").click();
  await expect(page.getByText("Request received")).toBeVisible();
  await leave(page);
  expect(await events(page, "form_left")).toHaveLength(0);
});

test("switching tab or app is not leaving: they come back, send it, and form_left never fires", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/lead", async (r) => { await held; await r.fulfill({ status: 200, json: { ok: true, ref: "e2e-track-2" } }); });
  await open(page, SHORT);
  const form = page.locator("[data-quick-request] form").first();
  await form.locator('input[name="name"]').fill("Pat Example");
  await setVisible(page, "hidden");
  await setVisible(page, "visible");
  expect(await events(page, "form_left")).toHaveLength(0);
  await form.locator('select[name="service"]').selectOption("Gutters / Downspouts");
  for (const [name, value] of [["address", "1 Example St"], ["zip", "63122"], ["phone", "3145552368"]]) await form.locator(`input[name="${name}"]`).fill(value);
  const sent = page.waitForRequest("**/api/lead");
  await form.getByRole("button").click();
  await sent;
  await leave(page); // the request is on its way
  release();
  await expect(page.getByText("Request received")).toBeVisible();
  await leave(page);
  expect(await events(page, "form_left")).toHaveLength(0);
});

test("going to another page of the site counts as leaving, once", async ({ page }) => {
  await open(page, "/free-inspection?state=MO");
  await page.locator('[data-project-request] input[name="name"]').first().fill("Pat Example");
  await page.evaluate(() => { (window as unknown as { samePage: boolean }).samePage = true; });
  await page.locator('header a[href="/"]').first().click();
  await expect(page).toHaveURL(/\/$/);
  expect(await page.evaluate(() => (window as unknown as { samePage?: boolean }).samePage)).toBe(true);
  await expect.poll(async () => (await events(page, "form_left")).length).toBe(1);
  expect((await events(page, "form_left"))[0]).toMatchObject({ form_name: "project_request", last_field: "name" });
});

test("scroll depth is reported once per mark", async ({ page }) => {
  await open(page, "/roof-replacement");
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
    await page.waitForTimeout(150);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.waitForTimeout(150);
  }
  expect((await events(page, "scroll_depth")).map((e) => e.percent)).toEqual([25, 50, 75]);
});
