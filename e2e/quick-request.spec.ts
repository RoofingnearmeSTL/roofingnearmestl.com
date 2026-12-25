import { expect, test, type Page } from "@playwright/test";
import { blockTags, IL_TEL, MO_TEL, recordTags, tagCalls } from "./qa-helpers";

// Short request form (T-17; same boxes as the main form since Mike, Dec 11 2026): service, name, street address + ZIP and
// phone are required, email and best time/day are optional. It saves a "quick" lead; after saving it says the request is
// received and offers the full form on /free-inspection. /api/lead is intercepted in the browser, so nothing is saved.
// Synthetic contact details only (555-01xx).

const PAGE = "/questions/signs-you-need-new-gutters";
const form = (page: Page) => page.getByRole("form", { name: "Get a free estimate" });

async function open(page: Page) {
  await blockTags(page);
  await recordTags(page);
  await page.goto(PAGE);
  await expect(form(page)).toBeVisible();
}

test("the short form shows the main boxes and checks the required ones before anything is sent", async ({ page }) => {
  let sent = 0;
  await page.route("**/api/lead", (r) => { sent++; return r.fulfill({ status: 200, json: { ok: true } }); });
  await open(page);
  const f = form(page);
  for (const label of ["What do you need?", "Your name", "Property address", "ZIP code", "Phone number", "Email (optional)", "Best time for the inspection (optional)", "Best day (optional)"]) {
    await expect(f.getByLabel(label, { exact: true })).toBeVisible();
  }
  await expect(f.getByLabel("Best time for the inspection (optional)", { exact: true }).locator("option")).toHaveText(["Choose one", "Morning", "Afternoon", "Evening"]);
  await expect(f.getByLabel("Best day (optional)", { exact: true }).locator("option")).toHaveText(["Choose one", "Weekday", "Weekend"]);
  await f.getByRole("button", { name: "Request my free estimate" }).click();
  await expect(f.getByLabel("Your name", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await expect(f.getByLabel("Property address", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await expect(f.getByLabel("ZIP code", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await expect(f.getByLabel("Email (optional)", { exact: true })).not.toHaveAttribute("aria-invalid", "true");
  await expect(f.getByText("Please choose what you need.")).toBeVisible();
  expect(sent).toBe(0);
});

test("an Illinois ZIP takes roofing off the list (Illinois is exterior work only)", async ({ page }) => {
  await open(page);
  const f = form(page);
  const service = f.getByLabel("What do you need?", { exact: true });
  await f.getByLabel("ZIP code", { exact: true }).fill("63122");
  await service.selectOption("Roof Repair");
  await expect(service).toHaveValue("Roof Repair");
  await f.getByLabel("ZIP code", { exact: true }).fill("62298");
  await expect(service).toHaveValue("");
  const options = await service.locator("option").allTextContents();
  expect(options.some((o) => /roof/i.test(o))).toBe(false);
  expect(options).toContain("Gutters / Downspouts");
});

test("a Missouri request is saved as a quick lead, then step 2 offers the full form", async ({ page }) => {
  let body: Record<string, unknown> | undefined;
  await page.route("**/api/lead", async (r) => {
    body = r.request().postDataJSON();
    await r.fulfill({ status: 200, json: { ok: true, ref: "e2e-quick-ref-1", completion: "quick" } });
  });
  await open(page);
  const f = form(page);
  await f.getByLabel("Your name", { exact: true }).fill("Pat Example");
  await f.getByLabel("Property address", { exact: true }).fill("123 Example St");
  await f.getByLabel("Phone number", { exact: true }).fill("314-555-2368");
  await f.getByLabel("ZIP code", { exact: true }).fill("63122");
  await f.getByLabel("What do you need?", { exact: true }).selectOption("Roof Repair");
  await f.getByLabel("Best time for the inspection (optional)", { exact: true }).selectOption("Morning");
  await f.getByLabel("Best day (optional)", { exact: true }).selectOption("Weekday");
  await f.getByRole("button", { name: "Request my free estimate" }).click();

  const done = page.getByRole("status").filter({ hasText: "Request received" });
  await expect(done).toBeVisible();
  expect(body).toMatchObject({ completion: "quick", form: "quick-request", name: "Pat Example", phone: "314-555-2368", address: "123 Example St", zip: "63122", service_type: "Roof Repair", property_state: "MO", company: "", best_time: "Morning", best_day: "Weekday" });
  for (const key of ["email", "estimate_request"]) expect(body, key).not.toHaveProperty(key);

  // Step 2: the Missouri line, and the full request form as an optional next step.
  await expect(done.locator('a[href^="tel:"]')).toHaveAttribute("href", MO_TEL);
  const full = done.getByRole("link", { name: "Open the full request form" });
  await expect(full).toHaveAttribute("href", "/free-inspection");

  // One ad conversion for the saved lead, with enhanced-conversion data set first (the tag hashes it in the browser).
  await expect.poll(async () => (await tagCalls(page)).filter((c) => c[0] === "event" && c[1] === "conversion").length).toBe(1);
  const calls = await tagCalls(page);
  const userData = calls.find((c) => c[0] === "set" && c[1] === "user_data");
  expect(userData?.[2]).toMatchObject({ phone_number: "+13145552368", address: { first_name: "pat", last_name: "example", postal_code: "63122", country: "US" } });
  const conversion = calls.find((c) => c[0] === "event" && c[1] === "conversion");
  expect(conversion?.[2]).toMatchObject({ transaction_id: "e2e-quick-ref-1" });
  expect(calls.indexOf(userData!)).toBeLessThan(calls.indexOf(conversion!));

  await full.click();
  await page.waitForURL("**/free-inspection");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("an Illinois request shows the Illinois line after saving", async ({ page }) => {
  let body: Record<string, unknown> | undefined;
  await page.route("**/api/lead", async (r) => {
    body = r.request().postDataJSON();
    await r.fulfill({ status: 200, json: { ok: true, ref: "e2e-quick-ref-2", completion: "quick", area: "il" } });
  });
  await open(page);
  const f = form(page);
  await f.getByLabel("Your name", { exact: true }).fill("Sam Example");
  await f.getByLabel("Property address", { exact: true }).fill("1 Example Rd");
  await f.getByLabel("Phone number", { exact: true }).fill("618-555-2368");
  await f.getByLabel("ZIP code", { exact: true }).fill("62298");
  await f.getByLabel("What do you need?", { exact: true }).selectOption("Gutters / Downspouts");
  await f.getByRole("button", { name: "Request my free estimate" }).click();
  const done = page.getByRole("status").filter({ hasText: "Request received" });
  await expect(done.locator('a[href^="tel:"]')).toHaveAttribute("href", IL_TEL);
  expect(body).toMatchObject({ completion: "quick", property_state: "IL", service_type: "Gutters / Downspouts" });
});

test("if saving fails the answers stay filled in and no conversion is reported", async ({ page }) => {
  await page.route("**/api/lead", (r) => r.fulfill({ status: 500, json: { error: "x" } }));
  await open(page);
  const f = form(page);
  await f.getByLabel("Your name", { exact: true }).fill("Pat Example");
  await f.getByLabel("Property address", { exact: true }).fill("123 Example St");
  await f.getByLabel("Phone number", { exact: true }).fill("314-555-2368");
  await f.getByLabel("ZIP code", { exact: true }).fill("63122");
  await f.getByLabel("What do you need?", { exact: true }).selectOption("Roof Repair");
  await f.getByRole("button", { name: "Request my free estimate" }).click();
  await expect(f.getByRole("alert")).toContainText("couldn't send your request");
  await expect(f.getByLabel("Your name", { exact: true })).toHaveValue("Pat Example");
  expect((await tagCalls(page)).filter((c) => c[1] === "conversion")).toEqual([]);
});

test("the server refuses a quick request without a ZIP or a service (nothing is saved)", async ({ request }) => {
  const base = { completion: "quick", form: "quick-request", name: "Pat Example", phone: "314-555-2368", company: "", form_ms: 9000 };
  const noZip = await request.post("/api/lead", { data: { ...base, service_type: "Roof Repair" } });
  expect(noZip.status()).toBe(400);
  expect((await noZip.json()).error).toContain("ZIP");
  const noService = await request.post("/api/lead", { data: { ...base, zip: "63122" } });
  expect(noService.status()).toBe(400);
});

test("the short form credits the ad that brought the visitor in on another page", async ({ page }) => {
  let body: Record<string, unknown> | undefined;
  await page.route("**/api/lead", async (r) => {
    body = r.request().postDataJSON();
    await r.fulfill({ status: 200, json: { ok: true, ref: "e2e-quick-ref-2", completion: "quick" } });
  });
  await blockTags(page);
  await page.goto("/?utm_source=google&utm_medium=cpc&utm_term=gutter%20repair&utm_matchtype=p&gad_campaignid=12345678901");
  await expect.poll(() => page.evaluate(() => !!localStorage.getItem("roofing-lead-source"))).toBe(true);
  await open(page);
  const f = form(page);
  await f.getByLabel("Your name", { exact: true }).fill("Pat Example");
  await f.getByLabel("Property address", { exact: true }).fill("123 Example St");
  await f.getByLabel("Phone number", { exact: true }).fill("314-555-2368");
  await f.getByLabel("ZIP code", { exact: true }).fill("63122");
  await f.getByLabel("What do you need?", { exact: true }).selectOption("Gutters / Downspouts");
  await f.getByRole("button", { name: "Request my free estimate" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Request received" })).toBeVisible();
  expect(body).toMatchObject({ form: "quick-request", utm_source: "google", utm_term: "gutter repair", utm_matchtype: "p", gad_campaignid: "12345678901" });
});
