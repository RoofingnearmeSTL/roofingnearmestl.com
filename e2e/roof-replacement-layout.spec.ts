import { expect, test } from "@playwright/test";
import { blockTags, MO_TEL } from "./qa-helpers";
import { servicePages } from "../src/lib/site-pages";

test("roof replacement mobile reading order, readability and form clearance", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await blockTags(page);
  await page.goto("/roof-replacement");

  const main = page.getByRole("main");
  const form = page.locator("[data-project-request]");
  const bar = page.locator('nav[aria-label="Call for a free estimate"]');
  const first = form.locator('input[name="property_state"]').first();
  await expect(first).toBeInViewport();
  await expect(main.locator('a[href^="tel:"]')).toHaveAttribute("href", MO_TEL);
  await expect(main.locator("[data-start-line]")).toBeInViewport();
  await main.locator("details").first().evaluate((details: HTMLDetailsElement) => { details.open = true; });

  const readability = await main.evaluate((element) => {
    const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const rgb = (color: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return context.getImageData(0, 0, 1, 1).data;
    };
    const luminance = (color: Uint8ClampedArray) => [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
      const value = color[i] / 255;
      return sum + weight * (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    }, 0);
    return Array.from(element.querySelectorAll("p, summary, figcaption, label, legend, h1, h2, h3"))
      .filter((node) => node.getBoundingClientRect().height > 0 && node.textContent?.trim())
      .flatMap((node) => {
        const style = getComputedStyle(node);
        const fontSize = parseFloat(style.fontSize);
        let background: Element | null = node;
        const layers = [];
        while (background) {
          const layer = rgb(getComputedStyle(background).backgroundColor);
          layers.push(layer);
          if (layer[3] === 255) break;
          background = background.parentElement;
        }
        const flat = layers.reverse().reduce((under, layer) => {
          const alpha = layer[3] / 255;
          return under.map((channel, i) => channel * (1 - alpha) + layer[i] * alpha);
        }, new Uint8ClampedArray([255, 255, 255]));
        const light = luminance(rgb(style.color));
        const dark = luminance(flat);
        const ratio = (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05);
        const threshold = fontSize >= 24 || (fontSize >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
        return fontSize < 16 || ratio < threshold ? [{ text: node.textContent!.trim().slice(0, 80), fontSize, ratio }] : [];
      });
  });
  expect(readability).toEqual([]);

  const levels = await main.locator("h1, h2, h3, h4, h5, h6").evaluateAll((headings) => headings.map((heading) => Number(heading.tagName.slice(1))));
  expect(levels[0]).toBe(1);
  expect(levels.filter((level) => level === 1)).toHaveLength(1);
  expect(levels.every((level, i) => i === 0 || level <= levels[i - 1] + 1)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);

  const controls = await form.locator('input:not([name="company"]):visible, select:visible, textarea:visible, button:visible').all();
  expect(controls.length).toBeGreaterThan(5);
  for (const control of controls) {
    await control.evaluate((node) => {
      window.scrollBy({ top: node.getBoundingClientRect().bottom - window.innerHeight + 20, behavior: "instant" });
    });
    await expect(control).toBeInViewport();
    await expect(bar).toBeHidden();
  }
  await main.locator("#faq").scrollIntoViewIfNeeded();
  await expect(bar).toBeVisible();
});

test("roof replacement desktop places the form beside the heading and proof above the estimator", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await blockTags(page);
  await page.goto("/roof-replacement");
  const heading = await page.locator("h1").boundingBox();
  const form = await page.locator("#estimate").boundingBox();
  expect(form!.x).toBeGreaterThan(heading!.x + heading!.width);
  expect(Math.abs(form!.y - heading!.y)).toBeLessThan(8);
  const proof = await page.locator("[data-site-proof]").boundingBox();
  expect(proof!.x).toBe(heading!.x);
  expect(proof!.y).toBeLessThan(form!.y + form!.height);
  const estimator = await page.locator("[data-roof-estimator]").boundingBox();
  expect(estimator!.y).toBeGreaterThan(proof!.y + proof!.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1440);
  await expect(page.locator('nav[aria-label="Call for a free estimate"]')).toBeHidden();
});

test("roof replacement keeps the live page's content: every section, Meet Mike, the report, process and certificates", async ({ page }) => {
  const model = servicePages.find(({ slug }) => slug === "roof-replacement")!;
  await blockTags(page);
  await page.goto("/roof-replacement");
  const main = page.getByRole("main");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Roof Replacement in St. Louis, Missouri");
  for (const sentence of model.intro.split(/(?<=[.!?])\s+/)) await expect(main).toContainText(sentence);
  for (const { heading, body, bullets } of model.sections) {
    const section = main.locator("section").filter({ has: page.getByRole("heading", { name: heading, exact: true }) }).last();
    await expect(section, heading).toContainText(body);
    for (const bullet of bullets ?? []) await expect(section, heading).toContainText(bullet);
  }
  await expect(main.locator("[data-meet-mike]")).toBeVisible();
  await expect(main.locator("[data-report-card]")).toBeVisible();
  await expect(main.locator("#process")).toBeVisible();
  await expect(main.locator("#certifications")).toBeVisible();
  // Phones: the form comes first, then Meet Mike and the report.
  const form = await page.locator("#estimate").boundingBox();
  const proof = await main.locator("[data-intake-proof]").boundingBox();
  if (page.viewportSize()!.width < 1024) expect(proof!.y).toBeGreaterThanOrEqual(form!.y + form!.height);
});

test("the call bar works on phones even when scripts do not run", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false, viewport: { width: 375, height: 812 } });
  const page = await context.newPage();
  await page.goto("/roof-replacement");
  const bar = page.getByRole("navigation", { name: "Call for a free estimate" });
  await expect(bar).toBeVisible();
  await expect(bar.getByRole("link")).toHaveAttribute("href", MO_TEL);
  await context.close();
});
