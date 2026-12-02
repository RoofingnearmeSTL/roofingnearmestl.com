import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { basic, dbRows, dbWrites, png, resetDb, type Write } from "./qa-helpers";
import { E2E_DASHBOARD_PASSWORD, E2E_DB_BASE, E2E_FAKE_SUPABASE, E2E_STAFF_PASSWORD } from "./test-env";

// The cockpit and "Publish to website" against data: the 3202 test server talks to e2e/fake-supabase.mjs (in memory,
// synthetic rows only; reset before every test). Serial and desktop-only, because every test here shares that one fake
// database. The chat API is faked in the browser; GITHUB_DISPATCH_TOKEN and ANTHROPIC_API_KEY are empty on this server.

test.describe.configure({ mode: "serial" });
test.skip(({ isMobile }) => isMobile, "shares one fake database: desktop project only");
test.beforeEach(async ({ request }) => { await resetDb(request); });

const COCKPIT = `${E2E_DB_BASE}/dashboard/cockpit`;
const card = (page: Page, heading: string) => page.getByRole("heading", { level: 3, name: heading, exact: true }).locator("xpath=..");
const writesTo = (writes: Write[], table: string) => writes.filter((w) => w.table === table);

test.describe("cockpit as the owner", () => {
  test.use({ httpCredentials: { username: "owner", password: E2E_DASHBOARD_PASSWORD }, viewport: { width: 375, height: 812 } });

  test("the inbox shows questions, decisions, posts, shipped changes, the report, rankings and leads", async ({ page }) => {
    const res = await page.goto(COCKPIT);
    expect(res?.status()).toBe(200);
    await expect(card(page, "Typical install time")).toContainText("2 changes are waiting on this");
    await expect(card(page, "Claim-denied page")).toContainText("Publish a claim-denied page");
    await expect(card(page, "Senior and veteran discount block")).toContainText("Evidence: Two competitors show one.");
    await expect(page.getByText("Fresh seamless gutters on a finished job this week.")).toBeVisible();
    const shipped = card(page, "10-Year Workmanship Warranty block");
    await expect(shipped.getByRole("link", { name: "See exactly what changed (#101)" })).toHaveAttribute("href", "https://github.com/example/example/pull/101");
    await expect(page.getByText("One change shipped on its own.")).toBeVisible();
    await expect(page.getByText("roof repair", { exact: true })).toBeVisible();
    const lead = page.getByRole("listitem").filter({ hasText: "Roof repair · Kirkwood · 63122" });
    await expect(lead.getByRole("link", { name: "Call (314) 555-0142" })).toHaveAttribute("href", "tel:+13145550142");
    await expect(page.getByText("Not set up yet")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test("answering a question saves the fact and releases every change waiting on it", async ({ page, request }) => {
    await page.goto(COCKPIT);
    const q = card(page, "Typical install time");
    await q.getByLabel("Your answer").fill("Most roofs take one to two days, depending on size and weather.");
    await q.getByRole("button", { name: "Save answer (releases 2 changes)" }).click();
    await expect(page.getByRole("heading", { level: 3, name: "Typical install time", exact: true })).toHaveCount(0);
    const facts = await dbRows(request, "site_facts");
    expect(facts).toEqual([expect.objectContaining({ key: "typical_install_time", value: "Most roofs take one to two days, depending on size and weather.", set_by: "owner" })]);
    const queue = await dbRows<{ id: string; runtime_status: string | null }>(request, "work_queue");
    expect(queue.filter((r) => r.runtime_status === "ready").map((r) => r.id).sort()).toEqual(["AP-001", "AP-002"]);
    await expect(page.getByText("ready, goes out soon")).toHaveCount(2);
  });

  test("an empty or one-word crew answer is refused with a plain message", async ({ page, request }) => {
    // Crew answers need "Name | Role"; the cockpit shows the server's own wording and saves nothing.
    const res = await page.request.post(`${E2E_DB_BASE}/api/dashboard/facts`, { headers: { "x-cockpit": "1" }, data: { key: "crew", value: "Mike" } });
    expect(res.status()).toBe(422);
    expect((await res.json()).message).toContain("Add a role after the name");
    expect(writesTo(await dbWrites(request), "site_facts")).toEqual([]);
  });

  test("Yes on a decision is recorded and the item is ready to build", async ({ page, request }) => {
    await page.goto(COCKPIT);
    await card(page, "Claim-denied page").getByRole("button", { name: "Yes, go ahead" }).click();
    await expect(page.getByRole("heading", { level: 3, name: "Claim-denied page", exact: true })).toHaveCount(0);
    const row = (await dbRows<Record<string, unknown>>(request, "work_queue")).find((r) => r.id === "JB-001");
    expect(row).toMatchObject({ decision: "yes", decided_by: "owner", runtime_status: "ready" });
  });

  test("No on a decision declines it: it leaves the inbox, its question and the queue list", async ({ page, request }) => {
    await page.goto(COCKPIT);
    await expect(card(page, "Senior discount")).toBeVisible();
    await card(page, "Senior and veteran discount block").getByRole("button", { name: "No" }).click();
    await expect(page.getByRole("heading", { level: 3, name: "Senior and veteran discount block", exact: true })).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 3, name: "Senior discount", exact: true })).toHaveCount(0);
    await expect(page.getByText("CR-001", { exact: true })).toHaveCount(0);
    const row = (await dbRows<Record<string, unknown>>(request, "work_queue")).find((r) => r.id === "CR-001");
    expect(row).toMatchObject({ decision: "no", runtime_status: "declined" });
  });

  test("Mark as test flags the lead, hides its call button, and can be undone", async ({ page, request }) => {
    await page.goto(COCKPIT);
    const lead = page.getByRole("listitem").filter({ hasText: "Roof repair · Kirkwood · 63122" });
    await lead.getByRole("button", { name: "Mark as test" }).click();
    await expect(lead.getByText("test", { exact: true })).toBeVisible();
    await expect(lead.getByRole("link", { name: /^Call / })).toHaveCount(0);
    expect((await dbRows(request, "leads"))[0]).toMatchObject({ is_test: true, status: "test" });
    await lead.getByRole("button", { name: "Not a test" }).click();
    await expect(lead.getByRole("link", { name: /^Call / })).toBeVisible();
    expect((await dbRows(request, "leads"))[0]).toMatchObject({ is_test: false, status: "new" });
  });

  test("Undo asks first, then says plainly that it is not set up (no GitHub token here)", async ({ page, request }) => {
    await page.goto(COCKPIT);
    const shipped = card(page, "10-Year Workmanship Warranty block");
    await shipped.getByRole("button", { name: "Undo this change" }).click();
    await expect(shipped.getByText("Put the site back the way it was?")).toBeVisible();
    await shipped.getByRole("button", { name: "Yes, undo" }).click();
    await expect(shipped.getByRole("status")).toHaveText("This is not set up yet (a setting is missing in Vercel).");
    expect(writesTo(await dbWrites(request), "work_queue")).toEqual([]);
  });

  test("approving a social draft schedules it and takes it out of the inbox", async ({ page, request }) => {
    await page.goto(COCKPIT);
    await page.getByRole("button", { name: "Approve and post" }).click();
    await expect(page.getByText("Fresh seamless gutters on a finished job this week.")).toHaveCount(0);
    expect((await dbRows(request, "social_posts"))[0]).toMatchObject({ status: "scheduled", lint_errors: [] });
  });

  test("a Local Falcon CSV export sent to the import endpoint shows up as cockpit rankings", async ({ page, request }) => {
    await request.delete(`${E2E_FAKE_SUPABASE}/rest/v1/metrics_daily?source=eq.local_falcon`); // drop the seeded pull
    await page.goto(COCKPIT);
    await expect(page.getByText("No ranking data yet")).toBeVisible();
    // The synthetic fixture's own listing is "Example Near Me"; the importer keeps only our business's rows.
    const csv = Buffer.from(readFileSync("tests/fixtures/import/local-falcon.csv").toString("utf16le").replace("Example Near Me Roofing LLC", "RoofingnearmeSTL Example"), "utf16le");
    const res = await request.post(`${E2E_DB_BASE}/api/dashboard/import`, { headers: { Authorization: basic(E2E_DASHBOARD_PASSWORD), "x-cockpit": "1" }, multipart: { file: { name: "local-falcon.csv", mimeType: "text/csv", buffer: csv } } });
    expect(res.status()).toBe(200);
    const out = await res.json();
    expect(out).toMatchObject({ ok: true });
    expect(out.upserted).toBeGreaterThan(0);
    expect((await dbRows<{ source: string }>(request, "metrics_daily")).filter((r) => r.source === "local_falcon_import").length).toBe(out.upserted);
    await page.reload();
    await expect(page.getByText("No ranking data yet")).toHaveCount(0);
    await expect(page.getByText(/roofing company near me/).first()).toBeVisible();
  });

  test("the owner uploads a Local Falcon export with the cockpit's upload card and sees the rankings", async ({ page, request }) => {
    await request.delete(`${E2E_FAKE_SUPABASE}/rest/v1/metrics_daily?source=eq.local_falcon`);
    const csv = Buffer.from(readFileSync("tests/fixtures/import/local-falcon.csv").toString("utf16le").replace("Example Near Me Roofing LLC", "RoofingnearmeSTL Example"), "utf16le");
    await page.goto(COCKPIT);
    await page.getByLabel("Export files").setInputFiles({ name: "local-falcon.csv", mimeType: "text/csv", buffer: csv });
    await page.getByRole("button", { name: "Upload", exact: true }).click();
    await expect(page.getByText(/rows saved\./)).toBeVisible();
    await expect(page.getByText(/local-falcon\.csv: /)).toBeVisible();
    await page.reload();
    await expect(page.getByText("No ranking data yet")).toHaveCount(0);
  });

  test("the Ads department shows only ads work", async ({ page }) => {
    await page.goto(`${COCKPIT}?dept=ads`);
    await expect(page.getByRole("link", { name: "Ads", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.getByText("GP-05", { exact: true })).toBeVisible();
    await expect(page.getByText("AP-001", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 3, name: "Typical install time", exact: true })).toHaveCount(0);
  });

  test("the chat keeps the conversation, shows tool problems and can start over", async ({ page }) => {
    const bodies: { messages: { role: string; content: string }[]; department: string }[] = [];
    await page.route("**/api/dashboard/chat", async (route) => {
      bodies.push(route.request().postDataJSON());
      const turn = bodies.length;
      const lines = turn === 1
        ? [{ type: "tool", name: "queue_list", state: "start" }, { type: "tool", name: "queue_list", state: "done" }, { type: "text", text: "Two questions wait on you." }, { type: "done" }]
        : [{ type: "tool", name: "queue_decide", state: "start" }, { type: "tool", name: "queue_decide", state: "error" }, { type: "text", text: "I could not record that." }, { type: "done" }];
      await route.fulfill({ status: 200, contentType: "application/x-ndjson", body: lines.map((l) => JSON.stringify(l)).join("\n") + "\n" });
    });
    await page.goto(`${COCKPIT}?dept=website`);
    await page.getByRole("button", { name: "What needs me today?" }).click();
    await expect(page.getByText("Two questions wait on you.")).toBeVisible();
    await page.getByLabel("Message").fill("Say yes to JB-001");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByText("I could not record that.")).toBeVisible();
    await expect(page.getByText("Problem with: queue decide")).toBeVisible();
    expect(bodies[1]).toEqual({
      department: "website",
      messages: [{ role: "user", content: "What needs me today?" }, { role: "assistant", content: "Two questions wait on you." }, { role: "user", content: "Say yes to JB-001" }],
    });
    await page.getByRole("button", { name: "New chat" }).click();
    await expect(page.getByText("Two questions wait on you.")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "What needs me today?" })).toBeVisible();
  });
});

test.describe("cockpit as staff", () => {
  test.use({ httpCredentials: { username: "staff", password: E2E_STAFF_PASSWORD }, viewport: { width: 375, height: 812 } });

  test("staff can answer ordinary questions but not money ones, and cannot decide, undo or mark tests", async ({ page, request }) => {
    await page.goto(COCKPIT);
    await expect(card(page, "Senior discount")).toContainText("only the owner can answer it");
    await expect(card(page, "Claim-denied page")).toContainText("Waiting for the owner to decide.");
    await expect(page.getByRole("button", { name: "Undo this change" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Mark as test" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Run the next change now" })).toHaveCount(0);
    const q = card(page, "Typical install time");
    await q.getByLabel("Your answer").fill("One to two days for most homes, weather permitting.");
    await q.getByRole("button", { name: /Save answer/ }).click();
    await expect(page.getByRole("heading", { level: 3, name: "Typical install time", exact: true })).toHaveCount(0);
    expect((await dbRows(request, "site_facts"))[0]).toMatchObject({ key: "typical_install_time", set_by: "staff" });
  });
});

test.describe("Publish to website with a database", () => {
  test.use({ httpCredentials: { username: "owner", password: E2E_DASHBOARD_PASSWORD } });

  test("the server refuses to publish without the homeowner's OK and writes nothing", async ({ page, request }) => {
    const res = await page.request.post(`${E2E_DB_BASE}/api/dashboard/proof-package/publish`, {
      headers: { "x-cockpit": "1" },
      data: { action: "publish", slug: "gutters-mo-abc123", title: "Seamless gutters on a two-story home", state: "MO", service: "Gutters & downspouts", summary: "", permission_confirmed: false, permission_note: "", photos: [{ path: "gutters-mo-abc123/1-abcdef12.jpg", caption: "", stage: "After" }] },
    });
    expect(res.status()).toBe(400);
    expect((await res.json()).errors.join(" ")).toContain("Tick the box to confirm the homeowner said yes");
    expect(await dbWrites(request)).toEqual([]);
    expect(await dbRows(request, "site_projects")).toEqual([]);
  });

  test("another website cannot publish, take down or upload: posts without the cockpit header are refused", async ({ page, request }) => {
    // what a cross-site form can send: the saved password, a text/plain or multipart body, no custom header
    const takeDown = await page.request.post(`${E2E_DB_BASE}/api/dashboard/proof-package/publish`, { headers: { "content-type": "text/plain" }, data: JSON.stringify({ action: "unpublish", slug: "gutters-mo-abc123" }) });
    expect(takeDown.status()).toBe(403);
    const photo = await page.request.post(`${E2E_DB_BASE}/api/dashboard/proof-package/publish/photo?slug=gutters-mo-abc123&n=1`, { headers: { "content-type": "image/jpeg" }, data: Buffer.from([0xff, 0xd8, 0xff]) });
    expect(photo.status()).toBe(403);
    const imp = await page.request.post(`${E2E_DB_BASE}/api/dashboard/import`, { multipart: { file: { name: "x.csv", mimeType: "text/csv", buffer: Buffer.from("a,b\n1,2\n") } } });
    expect(imp.status()).toBe(403);
    expect(await dbWrites(request)).toEqual([]);
  });

  test("a full publish: photo stored without metadata, page live, photo served; take down removes it", async ({ page, request }) => {
    await page.goto(`${E2E_DB_BASE}/dashboard/proof-package/publish`);
    await page.getByLabel("1. Add photos").setInputFiles({ name: "after.png", mimeType: "image/png", buffer: png(64, 48) });
    await page.getByLabel("Short caption").fill("New seamless gutters");
    await page.getByLabel("3. What kind of work?").selectOption("Gutters & downspouts");
    await page.getByLabel("4. Title").fill("Seamless gutters on a two-story home");
    const publish = page.getByRole("button", { name: "6. Publish to website" });
    await expect(publish).toBeDisabled();
    await page.getByLabel(/5\. The homeowner said yes/).check();
    await publish.click();
    const done = page.getByText(/^Published\. See it at/);
    await expect(done).toBeVisible({ timeout: 15_000 });
    const url = await done.getByRole("link").getAttribute("href");
    expect(url).toMatch(/^\/projects\/[a-z0-9-]+$/);

    const [project] = await dbRows<Record<string, unknown> & { photos: { path: string }[] }>(request, "site_projects");
    expect(project).toMatchObject({ title: "Seamless gutters on a two-story home", state: "MO", service: "Gutters & downspouts", published: true, permission_confirmed: true });
    expect(project.photos).toHaveLength(1);

    const pageRes = await request.get(`${E2E_DB_BASE}${url}`);
    expect(pageRes.status()).toBe(200);
    expect(await pageRes.text()).toContain("Seamless gutters on a two-story home");
    const photo = await request.get(`${E2E_DB_BASE}${url}/photo/0`);
    expect(photo.status()).toBe(200);
    expect(photo.headers()["content-type"]).toBe("image/jpeg");
    const bytes = await photo.body();
    expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
    expect(bytes.includes(Buffer.from("Exif"))).toBe(false);

    const listed = page.getByRole("listitem").filter({ hasText: "Seamless gutters on a two-story home" });
    await expect(listed).toContainText("on the website");
    page.once("dialog", (d) => d.accept());
    await listed.getByRole("button", { name: "Take down" }).click();
    await expect(listed).toContainText("not published");
    expect((await dbRows(request, "site_projects"))[0]).toMatchObject({ published: false });
    expect((await request.get(`${E2E_DB_BASE}${url}/photo/0`)).status()).toBe(404);
    expect((await request.get(`${E2E_DB_BASE}${url}`)).status(), "the job page after Take down").toBe(404);
  });
});
