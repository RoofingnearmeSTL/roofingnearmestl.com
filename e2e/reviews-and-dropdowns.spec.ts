import { expect, test } from "@playwright/test";
import { MIKE_FORM_LINE, MIKE_STATEMENT } from "../src/lib/site-media";
import { FACEBOOK_REVIEW_COUNT, GOOGLE_REVIEW_COUNT } from "../src/lib/site-pages";

// Review counts, the top review and the dropdown arrows (Mike, Dec 30 2026).
test("homepage: the same review counts everywhere, and a real review above the form", async ({ page }) => {
  await page.goto("/");
  const badges = page.locator("[data-form-badges]:visible");
  await expect(badges).toContainText(`5.0★ Google${GOOGLE_REVIEW_COUNT} reviews`);
  await expect(badges).toContainText(`5.0★ Facebook${FACEBOOK_REVIEW_COUNT} reviews`);
  const totals = page.locator("[data-review-totals]");
  await expect(totals).toContainText(`5.0 from ${GOOGLE_REVIEW_COUNT} Google reviews`);
  await expect(totals).toContainText(`5.0 from ${FACEBOOK_REVIEW_COUNT} Facebook reviews`);
  const top = page.locator("[data-top-review]");
  await expect(top).toContainText("Sherry Daly");
  const form = page.locator("[data-project-request]");
  expect((await top.boundingBox())!.y).toBeLessThan((await form.boundingBox())!.y);
  await form.getByText("Illinois", { exact: true }).click();
  await expect(top).toHaveCount(0); // a roofing review never sits above an Illinois request
  await form.getByText("Missouri", { exact: true }).click();
  await expect(top).toBeVisible();
});

// Codex review of PR 129, Dec 31 2026: hiding the roofing review above the form moved the tapped button up 237px on a phone.
test("homepage: the state button stays under the finger when the top review hides for Illinois and comes back", async ({ page }, info) => {
  await page.goto("/");
  const review = page.locator("[data-top-review]");
  await expect(page.locator("[data-project-request]")).toHaveAttribute("novalidate"); // the page is ready for taps
  const pick = (name: string) => page.locator("[data-project-request]").getByText(name, { exact: true });
  const y = async (name: string) => (await pick(name).boundingBox())!.y;
  // A real tap where the button is: Playwright's own click() may scroll the page first, which would hide a jump.
  const tap = async (name: string) => { const box = (await pick(name).boundingBox())!; await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); };
  for (const [width, height] of info.project.name === "phone" ? [[360, 740], [390, 664], [412, 915]] : [[768, 1024], [1024, 768], [1280, 900], [1440, 900], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    // Low on the screen (on a computer that is the very top of the page, with nothing to scroll back; on a phone, above the
    // call bar), in the middle, and high up.
    for (const at of [info.project.name === "phone" ? 0.65 : 0.8, 0.5, 0.3]) {
      await pick("Illinois").evaluate((el, target) => window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - target, behavior: "instant" }), height * at);
      const label = `${width}px, button at ${at} of the screen`;
      const start = await y("Illinois");
      await tap("Illinois");
      await expect(review, label).toHaveCount(0);
      expect(Math.abs((await y("Illinois")) - start), `${label}: Missouri to Illinois`).toBeLessThanOrEqual(1);
      // Phones close up; a computer never keeps more room than the review took, and nothing about roofing goes in it.
      const kept = page.locator("[data-kept-space]");
      if (info.project.name === "phone") await expect(kept, label).toBeHidden();
      else if (await kept.isVisible()) await expect(kept, label).not.toContainText(/roof|shingle/i);
      const back = await y("Missouri");
      await tap("Missouri");
      await expect(review).toBeVisible();
      expect(Math.abs((await y("Missouri")) - back), `${label}: Illinois to Missouri`).toBeLessThanOrEqual(1);
    }
  }
});

test("homepage intro starts with Mike: photo, Meet Mike, Owner and his own words, for both states", async ({ page }) => {
  await page.goto("/");
  const mike = page.locator("[data-mike-intro]");
  const beside = page.locator("#estimate [data-mike-statement]"); // beside the form too, with a different line
  await expect(beside).toContainText("Meet Mike, Owner");
  await expect(beside).toContainText(MIKE_FORM_LINE);
  await expect(beside).not.toContainText(MIKE_STATEMENT);
  await expect(mike).toContainText("Meet Mike, Owner");
  await expect(mike).toContainText(MIKE_STATEMENT);
  const photo = mike.getByAltText("Mike, owner of RoofingnearmeSTL");
  await expect(photo).toBeVisible();
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  const headline = page.getByRole("heading", { level: 1 });
  const at = async () => ({ photo: (await photo.boundingBox())!, head: (await headline.boundingBox())! });
  for (const width of [360, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const { photo: p, head: h } = await at();
    if (width >= 1280) expect(p.x + p.width < h.x && p.y < h.y, `${width}px: photo to the left of the headline`).toBe(true);
    else expect(p.y >= h.y + h.height, `${width}px: photo under the headline`).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width}px: nothing runs off the side`).toBe(true);
  }
  await page.locator("[data-project-request]").getByText("Illinois", { exact: true }).click();
  await expect(photo).toBeVisible();
  await expect(beside).toBeVisible();
});

for (const [name, path] of [
  ["a Missouri city page", "/roofing-kirkwood-mo"],
  ["an Illinois page", "/siding-gutters-waterloo-il"],
  ["a service page", "/roof-replacement"],
  ["the roof cost guide", "/blog/roof-replacement-cost-st-louis-mo"],
  ["a short form", "/our-work"],
]) {
  test(`${name}: Meet Mike, Owner sits with the lead form, once`, async ({ page }) => {
    await page.goto(path);
    const mike = page.locator("#estimate [data-mike-statement], [data-quick-request] [data-mike-statement]");
    await expect(mike).toHaveCount(1);
    await expect(mike).toContainText("Meet Mike, Owner");
    await expect(mike).toContainText(MIKE_STATEMENT);
    await mike.scrollIntoViewIfNeeded();
    await expect(mike.getByAltText("Mike, owner of RoofingnearmeSTL")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test("homepage badges: every word fits inside its box", async ({ page }, info) => {
  await page.goto("/");
  for (const width of info.project.name === "phone" ? [320, 360, 390, 412] : [768, 1024, 1152, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const spills = await page.locator("[data-form-badges]:visible > div").evaluateAll((all) => all.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent));
    expect(spills, `at ${width}px`).toEqual([]);
  }
});

test("a Missouri city page shows the full Google count", async ({ page }) => {
  await page.goto("/roofing-kirkwood-mo");
  await expect(page.locator("#reviews")).toContainText(`5.0 on Google from ${GOOGLE_REVIEW_COUNT} reviews`);
});

for (const path of ["/", "/free-inspection", "/siding", "/roof-replacement", "/roofing-kirkwood-mo", "/siding-gutters-waterloo-il", "/blog/roof-replacement-cost-st-louis-mo"]) {
  test(`${path}: every dropdown has the inset arrow, with room for it`, async ({ page }, info) => {
    await page.goto(path);
    const styles = await page.locator("select").evaluateAll((all) => all.map((e) => { const s = getComputedStyle(e); return { appearance: s.appearance, arrow: s.backgroundImage.includes("svg"), room: parseFloat(s.paddingRight) }; }));
    expect(styles.length).toBeGreaterThan(0);
    // "Choose one" is never cut off, on a small phone either.
    if (info.project.name === "phone") await page.setViewportSize({ width: 360, height: 740 });
    const cut = await page.locator('select[name="best_time"], select[name="best_day"]').evaluateAll((all) => all.filter((e) => {
      const s = getComputedStyle(e), pen = document.createElement("canvas").getContext("2d")!;
      pen.font = s.font;
      return pen.measureText("Choose one").width > e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
    }).length);
    expect(cut).toBe(0);
    for (const s of styles) expect(s).toEqual({ appearance: "none", arrow: true, room: info.project.name === "phone" ? 36 : 48 });
  });
}
