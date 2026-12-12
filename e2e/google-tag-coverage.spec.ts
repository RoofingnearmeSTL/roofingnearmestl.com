import { expect, test } from "@playwright/test";
import { ADS_TAG_ID } from "../src/lib/tracking";
import { E2E_DASHBOARD_PASSWORD } from "./test-env";

const additionalPages = [
  "/free-inspection?state=MO",
  "/free-inspection?state=IL",
  "/free-siding-inspection?state=MO",
  "/free-siding-inspection?state=IL",
  "/thank-you",
  "/review",
  "/review/print",
  "/privacy",
];

test("Google tag config on sitemap and landing pages, with no tag on the dashboard", async ({ browser, request, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Coverage is measured once per build.");
  test.setTimeout(240_000);
  const sitemap = await request.get("/sitemap.xml");
  expect(sitemap.ok()).toBe(true);
  const urls = Array.from((await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/g), ([, loc]) => new URL(loc).pathname);
  expect(urls).toContain("/");
  const paths = [...new Set([...urls, ...additionalPages]), "/dashboard"];
  const ga4 = process.env.NEXT_PUBLIC_GA4_ID ?? "";
  const publicConfigs = [ADS_TAG_ID, ...(/^G-[A-Z0-9]+$/.test(ga4) ? [ga4] : [])];
  const rows = ["| Page | gtag/js requests | config calls | Result |", "| --- | ---: | --- | --- |"];

  const context = await browser.newContext({
    baseURL,
    httpCredentials: { username: "owner", password: E2E_DASHBOARD_PASSWORD, origin: new URL(baseURL!).origin },
  });
  const origin = new URL(baseURL!).origin;
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "www.googletagmanager.com" && url.pathname === "/gtag/js") {
      return route.fulfill({ contentType: "application/javascript", body: "/* intercepted locally */" });
    }
    return url.origin === origin ? route.continue() : route.abort();
  });

  try {
    for (const path of paths) {
      const expected = path === "/dashboard" ? [] : publicConfigs;
      const page = await context.newPage();
      const loads: string[] = [];
      page.on("request", (req) => {
        const url = new URL(req.url());
        if (url.hostname === "www.googletagmanager.com" && url.pathname === "/gtag/js") loads.push(url.searchParams.get("id") ?? "");
      });
      const configs = () => page.evaluate(() => {
        const layer = (window as Window & { dataLayer?: ArrayLike<unknown>[] }).dataLayer ?? [];
        return layer.map((entry) => Array.from(entry)).filter(([command]) => command === "config").map(([, id]) => id);
      });
      try {
        const response = await page.goto(path, { waitUntil: "networkidle" });
        const calls = await configs();
        const expectedLoads = expected.length ? [ADS_TAG_ID] : [];
        const passes = response?.ok() && JSON.stringify(calls) === JSON.stringify(expected)
          && JSON.stringify(loads) === JSON.stringify(expectedLoads);
        rows.push(`| \`${path}\` | ${loads.length} | ${calls.join(", ") || "None"} | ${passes ? "PASS" : "FAIL"} |`);
        expect.soft(response?.ok(), path).toBe(true);
        expect.soft(loads, path).toEqual(expectedLoads);
        expect.soft(calls, path).toEqual(expected);
      } finally {
        await page.close();
      }
    }
  } finally {
    await context.close();
    console.log(rows.join("\n"));
  }
});
