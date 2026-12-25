import { expect, test } from "@playwright/test";
import { blockTags, IL_TEL, MO_TEL } from "./qa-helpers";

const callBarLabel = "Call for a free estimate";
const cases = [
  { path: "/roof-replacement", headline: "Roof Replacement in St. Louis, Missouri", phones: [MO_TEL], illinois: false },
  { path: "/services/roof-replacement/kirkwood-mo", headline: /Roof Replacement.*Kirkwood/i, phones: [MO_TEL], illinois: false },
  { path: "/siding-gutters-waterloo-il", headline: "Siding, Gutters, Soffit & Fascia in Waterloo, IL", phones: [IL_TEL], illinois: true },
  { path: "/services/siding/waterloo-il", headline: /Siding.*Waterloo/i, phones: [IL_TEL], illinois: true },
  { path: "/", headline: /Get a Free Photo-Documented/, phones: [MO_TEL, IL_TEL], illinois: false },
  { path: "/free-siding-inspection?state=IL", headline: "Free Siding Inspection in the Metro East", phones: [IL_TEL], illinois: true },
  { path: "/free-siding-inspection?state=MO", headline: "Free Siding Inspection in St. Louis, Missouri", phones: [MO_TEL], illinois: false },
  { path: "/free-siding-inspection", headline: "Free Siding Inspection in St. Louis & the Metro East", phones: [MO_TEL, IL_TEL], illinois: false },
];

test.use({ viewport: { width: 375, height: 812 } });

for (const { path, headline, phones, illinois } of cases) {
  test(`${path} serves the right phones before and after hydration`, async ({ page, request }) => {
    const response = await request.get(path);
    expect(response.ok()).toBe(true);
    const html = (await response.text()).replace(/<script\b[\s\S]*?<\/script>/gi, "");
    const firstHeadline = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "";
    const text = firstHeadline.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
    if (typeof headline === "string") expect(text).toBe(headline);
    else expect(text).toMatch(headline);
    const bar = html.match(/<nav aria-label="Call for a free estimate"[\s\S]*?<\/nav>/)?.[0] ?? "";
    expect([...bar.matchAll(/href="(tel:[^"]+)"/g)].map((match) => match[1])).toEqual(phones);

    await blockTags(page);
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(headline);
    const sticky = page.getByRole("navigation", { name: callBarLabel });
    if (path === "/roof-replacement") await page.locator("#faq").scrollIntoViewIfNeeded();
    await expect(sticky).toBeVisible();
    const phoneRegions = [page.getByRole("region", { name: "Phone lines" }), sticky, page.getByRole("contentinfo")];
    for (const region of phoneRegions) {
      const links = region.locator('a[href^="tel:"]');
      await expect(links).toHaveCount(phones.length);
      for (const [index, phone] of phones.entries()) {
        await expect(links.nth(index)).toBeVisible();
        await expect(links.nth(index)).toHaveAttribute("href", phone);
      }
    }
    if (illinois) {
      await expect(page.getByText("Illinois Siding & Gutters:", { exact: true })).toBeVisible();
      await expect(page.getByText(/24\/7 Emergency Roof Repair in Missouri/)).toHaveCount(0);
      await expect(page.locator('a[href="/roof-repair"], a[href="/roof-replacement"]')).toHaveCount(0);
      await expect(page.getByLabel("Service needed").locator("option").filter({ hasText: /Roof Repair|Roof Replacement/i })).toHaveCount(0);
    }
    if (path.startsWith("/free-siding-inspection")) {
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://www.roofingnearmestl.com/free-siding-inspection");
      await expect(page).toHaveTitle("Free Siding Inspection in St. Louis | RoofingnearmeSTL");
      if (phones.length === 1) {
        const otherPhone = phones[0] === MO_TEL ? IL_TEL : MO_TEL;
        expect(html).not.toContain(otherPhone);
        expect(html).not.toContain(otherPhone === IL_TEL ? "618-612-5192" : "314-202-7663");
        await expect(page.locator(`a[href="${otherPhone}"]`)).toHaveCount(0);
        await expect(page.getByRole("radio", { name: illinois ? "Illinois" : "Missouri" })).toBeChecked();
      }
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
    if (phones.length === 1) {
      const rows = await sticky.locator("a span").evaluateAll((spans) =>
        spans.map((span) => span.getBoundingClientRect().top));
      expect(rows).toHaveLength(2);
      expect(rows[0]).toBe(rows[1]);
    }
  });
}
