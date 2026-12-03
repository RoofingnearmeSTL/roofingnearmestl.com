import { expect, test } from "@playwright/test";

// Site content from the Dec 1 2026 automation queue (WP-I): fact-gated pages and blocks stay hidden until Mike answers
// (every fact in src/lib/facts.ts is null today), the verified blocks show, and the two new redirects work.

const GATED = ["/meet-the-crew", "/insurance-claim-denied", "/check-up-plan"];

test("fact-gated pages are a 404 until their fact is set", async ({ request }) => {
  for (const path of GATED) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(404);
    expect(await res.text(), path).not.toMatch(/Meet the Crew Behind|Insurance Denied Your Roof Claim|Gutter &amp; Roof Check-Up Plan/);
  }
});

test("a visitor who opens a gated page sees the not-found page, not the content", async ({ page }) => {
  const res = await page.goto("/meet-the-crew");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: /Meet the Crew/i })).toHaveCount(0);
});

test("the sitemap leaves the gated pages out and lists the new siding inspection page", async ({ request }) => {
  const xml = await (await request.get("/sitemap.xml")).text();
  for (const path of GATED) expect(xml, path).not.toContain(`${path}<`);
  expect(xml).toContain("/free-siding-inspection<");
});

test("the free siding inspection page (AL-001) is live", async ({ page }) => {
  const res = await page.goto("/free-siding-inspection");
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("roof pages show the verified blocks and none of the fact-gated offers", async ({ page }) => {
  await page.goto("/roof-replacement");
  await expect(page.getByRole("heading", { name: "Our 10-Year Workmanship Warranty" })).toBeVisible();
  for (const name of ["Senior and veteran discounts", "Senior discount", "Veteran discount", "Financing terms", "How long a roof replacement takes"]) {
    await expect(page.getByRole("heading", { name, exact: true }), name).toHaveCount(0);
  }
  await page.goto("/roof-repair");
  await expect(page.getByRole("heading", { name: "Repair or replace? Three questions we answer with photos" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Roof repair offer", exact: true })).toHaveCount(0);
});

test("new redirects: /gutter-cleaning and /about go to the page that answers", async ({ request }) => {
  for (const [from, to] of [["/gutter-cleaning", "/gutters-downspouts"], ["/about", "/"]] as const) {
    const res = await request.get(from, { maxRedirects: 0 });
    expect(res.status(), from).toBe(308);
    expect(new URL(res.headers()["location"], "http://localhost").pathname, from).toBe(to);
    expect((await request.get(to)).status(), to).toBe(200);
  }
});
