import { expect, test } from "@playwright/test";
import { E2E_DASHBOARD_PASSWORD } from "./test-env";

// The cockpit home inside /dashboard. The test server holds no database or Anthropic key, so nothing real is called:
// the chat reply is faked in the browser. Staff-role tests run only when the dashboard test server also has
// DASHBOARD_STAFF_PASSWORD set to STAFF_PASSWORD below and E2E_STAFF_CONFIGURED=1 is exported (see the report notes).

const STAFF_PASSWORD = "e2e-staff-password-only-for-local-tests";
const basic = (pw: string) => "Basic " + Buffer.from("u:" + pw).toString("base64");

test("the cockpit asks for a password and is not indexed", async ({ request }) => {
  const res = await request.get("/dashboard/cockpit");
  expect(res.status()).toBe(401);
  expect(res.headers()["x-robots-tag"]).toContain("noindex");
});

test("with no dashboard password set the cockpit is a 404", async ({ request }) => {
  expect((await request.get("http://localhost:3201/dashboard/cockpit")).status()).toBe(404);
  expect((await request.get("http://localhost:3201/api/dashboard/queue")).status()).toBe(404);
});

test("cockpit API: needs a login, and changes need the cockpit header", async ({ request }) => {
  expect((await request.get("/api/dashboard/queue")).status()).toBe(401);
  const auth = { Authorization: basic(E2E_DASHBOARD_PASSWORD) };
  expect((await request.get("/api/dashboard/queue", { headers: auth })).status()).toBe(503);
  const noHeader = await request.post("/api/dashboard/facts", { headers: auth, data: { key: "crew", value: "A | B" } });
  expect(noHeader.status()).toBe(403);
  const noKey = await request.post("/api/dashboard/chat", { headers: { ...auth, "x-cockpit": "1" }, data: { messages: [{ role: "user", content: "hi" }] } });
  expect(noKey.status()).toBe(503);
  expect((await noKey.json()).error).toBe("not_configured");
});

test.describe("signed in as owner", () => {
  test.use({ httpCredentials: { username: "owner", password: E2E_DASHBOARD_PASSWORD }, viewport: { width: 375, height: 812 } });

  test("home shows the department switcher, says what is not set up and has no sideways scroll", async ({ page }) => {
    const res = await page.goto("/dashboard/cockpit");
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "Cockpit" })).toBeVisible();
    const nav = page.getByRole("navigation", { name: "Departments" });
    await expect(nav.getByRole("link", { name: "Marketing", exact: true })).toBeVisible();
    await expect(page.getByText("Not set up yet").first()).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Ask the assistant" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test("department links switch the focus", async ({ page }) => {
    await page.goto("/dashboard/cockpit?dept=ads");
    await expect(page.getByRole("link", { name: "Ads", exact: true })).toHaveAttribute("aria-current", "page");
  });

  test("the chat streams a reply and sends the cockpit header", async ({ page }) => {
    let header: string | undefined;
    let sent: { messages: { role: string; content: string }[]; department: string } | undefined;
    await page.route("**/api/dashboard/chat", async (route) => {
      header = route.request().headers()["x-cockpit"];
      sent = route.request().postDataJSON();
      const lines = [{ type: "tool", name: "queue_list", state: "start" }, { type: "tool", name: "queue_list", state: "done" }, { type: "text", text: "Two things need you " }, { type: "text", text: "today." }, { type: "done" }];
      await route.fulfill({ status: 200, contentType: "application/x-ndjson", body: lines.map((l) => JSON.stringify(l)).join("\n") + "\n" });
    });
    await page.goto("/dashboard/cockpit?dept=website");
    await page.getByLabel("Message").fill("What needs me today?");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByText("Two things need you today.")).toBeVisible();
    await expect(page.getByText("Used: queue list")).toBeVisible();
    expect(header).toBe("1");
    expect(sent?.department).toBe("website");
    expect(sent?.messages).toEqual([{ role: "user", content: "What needs me today?" }]);
  });

  test("a chat error is shown in plain words", async ({ page }) => {
    await page.route("**/api/dashboard/chat", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "not_configured" }) }));
    await page.goto("/dashboard/cockpit");
    await page.getByLabel("Message").fill("hello");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByRole("alert")).toContainText("ANTHROPIC_API_KEY");
  });
});

test.describe("signed in as staff", () => {
  test.skip(process.env.E2E_STAFF_CONFIGURED !== "1", "needs DASHBOARD_STAFF_PASSWORD on the dashboard test server");
  test.use({ httpCredentials: { username: "staff", password: STAFF_PASSWORD } });

  test("staff land on the cockpit and cannot decide, undo or mark tests", async ({ page, request }) => {
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/dashboard\/cockpit$/);
    await expect(page.getByText("Staff view")).toBeVisible();
    const headers = { Authorization: basic(STAFF_PASSWORD), "x-cockpit": "1" };
    for (const [url, data] of [
      ["/api/dashboard/queue", { action: "decide", id: "CR-001", decision: "yes" }],
      ["/api/dashboard/autoship", { action: "undo", queue_id: "GP-08" }],
      ["/api/dashboard/leads", { id: "1", is_test: true }],
    ] as const) {
      expect((await request.post(url, { headers, data })).status()).toBe(403);
    }
  });
});
