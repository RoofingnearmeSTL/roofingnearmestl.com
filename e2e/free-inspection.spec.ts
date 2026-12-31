import { expect, test, type Locator, type Page, type Route } from "@playwright/test";

// /free-inspection ad landing page. /api/lead and /api/estimate-email are intercepted in every test:
// nothing is saved or emailed. Prices in the mocked replies are pricing.ts numbers for 20 SQ architectural, steep.
const PRICE = { price: 15000, low: 9000, high: 15000 };
const READY = {
  status: "ready",
  estimate: { squares: 20, sizeLabel: "20 SQ (about 2,000 sq ft of roof)", materialLabel: "30-Year Architectural", pitchLabel: "Steep Pitch (8/12 - 12/12+)", ...PRICE },
};

type Calls = { lead: Record<string, unknown>[]; estimate: Record<string, unknown>[] };

async function mock(page: Page, leadReply: { status?: number; body: Record<string, unknown> }, estimateReply: Record<string, unknown> = { ok: true, estimate: READY.estimate, email: "sent" }) {
  const calls: Calls = { lead: [], estimate: [] };
  await page.route("**/api/lead", async (route: Route) => {
    calls.lead.push(route.request().postDataJSON());
    await route.fulfill({ status: leadReply.status ?? 200, contentType: "application/json", body: JSON.stringify(leadReply.body) });
  });
  await page.route("**/api/estimate-email", async (route: Route) => {
    calls.estimate.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(estimateReply) });
  });
  return calls;
}

async function open(page: Page, query = "") {
  await page.goto(`/free-inspection${query}`);
  const form = page.locator("form").filter({ has: page.locator('input[name="property_state"]') });
  await expect(form).toHaveAttribute("novalidate", ""); // hydrated
  return form;
}

const field = (form: Locator, name: string) => form.locator(`[name="${name}"]`);
// Step 2 (email, address, city, notes) is an optional section that starts closed.
async function openMore(form: Locator) {
  const more = form.locator("details[data-more-details]");
  if (!(await more.evaluate((el) => (el as HTMLDetailsElement).open))) await more.locator("summary").click();
}
// The project form area (form, then result): prices may appear here only after a request is saved.
const formArea = (page: Page) => page.locator("#project-form");

async function contact(form: Locator) {
  await field(form, "name").fill("Test Homeowner");
  await field(form, "phone").fill("314-555-2368");
  await openMore(form);
  await field(form, "email").fill("pat@example.com");
  await field(form, "address").fill("123 Example St");
  await field(form, "city").fill("Kirkwood");
  await field(form, "zip").fill("63122");
}

async function moReplacement(form: Locator) {
  await form.getByText("Missouri", { exact: true }).click();
  await form.getByLabel("Service needed").selectOption("Roof Replacement");
}

test.beforeEach(async ({ page }) => {
  // Backstop: nothing reaches a real endpoint.
  await page.route("**/api/lead", (route) => route.abort());
  await page.route("**/api/estimate-email", (route) => route.abort());
});

test("headline, supporting copy and no prices before a request is saved", async ({ page }) => {
  await open(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Free inspection. Clear photos. Straightforward answers.");
  const start = page.locator("h1 + [data-start-line]");
  await expect(start.locator("p").nth(0)).toHaveText("Most projects start about two weeks after signing");
  await expect(start.locator("p").nth(1)).toHaveText("Depending on scope, materials, and weather");
  await expect(page.getByText(/Most projects start/)).toHaveCount(1);
  await expect(page.getByText("We show you what needs attention now, what can wait, and when a repair makes sense.")).toBeVisible();
  await expect(formArea(page)).not.toContainText(/\$\d/);
  await expect(page.locator("video")).toHaveCount(0); // no ad video yet: no empty player
});

test("a Missouri roof replacement saves once, then shows the server's rough estimate", async ({ page }) => {
  const calls = await mock(page, { body: { ok: true, ref: "ref-1", email: "sent", estimate: READY, estimate_token: "v1.test-token" } });
  const form = await open(page);
  await moReplacement(form);
  await expect(form.getByText("Submit your contact and roof details to see your free rough estimate. If we need more information, we’ll reach out.")).toBeVisible();
  await form.getByLabel("Roof size in squares").fill("20");
  await form.getByLabel("Material").selectOption("architectural");
  await form.getByLabel("Roof pitch").selectOption("steep");
  await contact(form);
  await expect(formArea(page)).not.toContainText(/\$\d/);
  await form.getByRole("button", { name: "Get My Free Rough Estimate" }).click();

  await expect(page.getByText("Your project request is received. Here's your free rough estimate.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your Free Rough Estimate" })).toBeVisible();
  await expect(page.getByText("$15,000").first()).toBeVisible();
  await expect(page.getByText(/This is a free rough estimate based on the information you entered/)).toBeVisible();
  await expect(page.getByText("A copy of this estimate was sent to the email address on your request.")).toBeVisible();
  expect(calls.lead).toHaveLength(1);
  const sent = calls.lead[0];
  expect(sent).toMatchObject({ form: "project-request", property_state: "MO", service_type: "Roof Replacement", address: "123 Example St", zip: "63122" });
  expect(sent.estimate_request).toEqual({ size: 20, material: "architectural", pitch: "steep" });
  expect(sent).not.toHaveProperty("est_price");

  // A refresh keeps the result, re-checks it with the server token and never sends another lead.
  await page.reload();
  await expect(page.getByText("$15,000").first()).toBeVisible();
  expect(calls.lead).toHaveLength(1);
  expect(calls.estimate.at(-1)).toMatchObject({ token: "v1.test-token", send: false });

  // Adjusting doesn't create a lead; emailing the update uses the token.
  await page.getByText("Adjust your estimate").click();
  await page.getByRole("slider").fill("24");
  await page.getByRole("button", { name: "Email My Updated Estimate" }).click();
  await expect(page.getByText("Your updated estimate was sent to the email address on your request.")).toBeVisible();
  expect(calls.estimate.at(-1)).toMatchObject({ token: "v1.test-token", send: true, inputs: { size: 24, material: "architectural", pitch: "steep" } });
  expect(calls.lead).toHaveLength(1);
});

test("a failed save keeps every answer and shows no price", async ({ page }) => {
  await mock(page, { status: 500, body: { error: "Unable to submit lead" } });
  const form = await open(page);
  await moReplacement(form);
  await form.getByLabel("Roof size in squares").fill("20");
  await form.getByLabel("Material").selectOption("architectural");
  await form.getByLabel("Roof pitch").selectOption("steep");
  await contact(form);
  await form.getByRole("button", { name: "Get My Free Rough Estimate" }).click();
  await expect(form.getByRole("alert")).toContainText("Your answers are still filled in");
  await expect(field(form, "address")).toHaveValue("123 Example St");
  await expect(form.getByLabel("Roof size in squares")).toHaveValue("20");
  await expect(formArea(page)).not.toContainText(/\$\d/);
});

test("I don't know my roof size: sends without a guess and gets the right message", async ({ page }) => {
  const calls = await mock(page, { body: { ok: true, ref: "ref-2", email: "sent", estimate: { status: "needs_measurements" } } });
  const form = await open(page);
  await moReplacement(form);
  await form.getByText("I don't know my roof size").click();
  await contact(form);
  await form.getByRole("button", { name: "Get My Free Inspection →" }).click();
  await expect(page.getByText("Your project request is received. We'll contact you to arrange the next step and confirm the details needed for your quote.")).toBeVisible();
  expect((calls.lead[0].estimate_request as { size: unknown }).size).toBeNull();
  await expect(formArea(page)).not.toContainText(/\$\d/);
});

test("Illinois offers exterior services only", async ({ page }) => {
  const calls = await mock(page, { body: { ok: true, ref: "ref-3", area: "il", email: "sent" } });
  const form = await open(page);
  await form.getByText("Illinois", { exact: true }).click();
  const options = await form.getByLabel("Service needed").locator("option").allTextContents();
  expect(options.some((o) => /roof|leak/i.test(o))).toBe(false);
  await expect(form.getByText("Roofing in Missouri. Siding, gutters, soffit, fascia, and window wraps in Missouri and Illinois.")).toHaveCount(1);
  await expect(page.locator("body")).not.toContainText(/coming soon/i);
  await expect(page.getByText("Shingle brands we install in Missouri")).toBeVisible();
  await expect(page.locator("#trust blockquote")).toHaveCount(2);
  await form.getByLabel("Service needed").selectOption("Siding");
  await expect(form.getByLabel("Roof size in squares")).toHaveCount(0);
  await contact(form);
  await field(form, "city").fill("Waterloo");
  await field(form, "zip").fill("62298");
  await form.getByRole("button", { name: "Get My Free Inspection →" }).click();
  await expect(page.getByText("Your project request is received. We'll contact you to discuss the details and arrange the next step.")).toBeVisible();
  await expect(page.getByRole("status").getByRole("link", { name: "618-612-5192" })).toBeVisible();
  expect(calls.lead[0]).toMatchObject({ property_state: "IL", service_type: "Siding" });
  expect(calls.lead[0]).not.toHaveProperty("estimate_request");
});

test("a Missouri roof replacement with an Illinois ZIP shows the license note and no estimator", async ({ page }) => {
  const form = await open(page);
  await moReplacement(form);
  await field(form, "zip").fill("62298");
  await expect(form.getByText(/Roofing in Illinois is pending our IL license/)).toBeVisible();
  await expect(form.getByLabel("Roof size in squares")).toHaveCount(0);
});

test("an empty submit shows inline errors, focuses the first one and sends nothing", async ({ page }) => {
  const calls = await mock(page, { body: { ok: true } });
  const form = await open(page);
  await form.getByRole("button", { name: "Get My Free Inspection →" }).click();
  await expect(form.getByText("Choose the state the property is in.")).toBeVisible();
  await expect(form.getByText("Choose the service you need.")).toBeVisible();
  await expect(form.getByText("This field is required").first()).toBeVisible();
  await expect(form.locator('input[name="property_state"]').first()).toBeFocused();
  expect(calls.lead).toHaveLength(0);
});

test("roof size is required unless the visitor says they don't know it", async ({ page }) => {
  const calls = await mock(page, { body: { ok: true } });
  const form = await open(page);
  await moReplacement(form);
  await contact(form);
  await form.getByRole("button", { name: "Get My Free Rough Estimate" }).click();
  await expect(form.getByText(/Enter a whole number from 10 to 40/)).toBeVisible();
  await expect(form.getByLabel("Roof size in squares")).toBeFocused();
  expect(calls.lead).toHaveLength(0);
});

test("phone: the sticky bar calls the selected state's number and hides over the form", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone layout only");
  const form = await open(page);
  const bar = page.getByRole("navigation", { name: "Call or start your project" });
  await page.getByRole("heading", { name: "Good to know before you start" }).scrollIntoViewIfNeeded();
  await expect(bar.getByRole("link", { name: /314-202-7663/ })).toBeInViewport();
  await bar.getByRole("button", { name: "Request Inspection" }).click();
  await expect(form).toBeInViewport();
  await expect(bar).not.toBeInViewport();
  await form.getByText("Illinois", { exact: true }).click();
  await page.getByRole("heading", { name: "Good to know before you start" }).scrollIntoViewIfNeeded();
  await expect(bar.getByRole("link", { name: /618-612-5192/ })).toBeInViewport();
});

test("Meet Mike and the report sit with the form; galleries in order; Illinois keeps its own gallery and number", async ({ page }, info) => {
  const form = await open(page);
  const roof = page.locator('[data-job-gallery="missouri-roof-replacement"]');
  const ext = page.locator('[data-job-gallery="st-louis-metro-siding-gutters-fascia"]');
  await expect(roof.locator("img")).toHaveCount(8);
  await expect(roof).toContainText("These photos show a real roof replacement we completed. Our sample report includes these same photos on its last page.");
  await expect(page.locator("body")).not.toContainText(/storm chasers|made up|Not the home/i);
  expect(await roof.locator("figure > p").allTextContents()).toEqual(["Home as the job started", "Old roof off, decking exposed", "Shingles off, felt and ridge opening", "Valley membrane down, old flashing removed", "Underlayment down, shingles loaded", "Lower roof finished", "Ridge cap and ridge vent", "Finished roof"]);
  await expect(ext.locator("img")).toHaveCount(5);
  const at = await page.evaluate(() => ["#project-form", "[data-meet-mike]", "[data-report-card]"].map((q) => document.querySelector(q)!.getBoundingClientRect()).map((r) => [r.left, r.top]));
  if (info.project.name === "phone") {
    await expect(page.locator("[data-report-link]")).toBeVisible();
    expect(at[0][1] < at[1][1] && at[1][1] < at[2][1], "form, Meet Mike, report").toBe(true);
  } else expect(Math.abs(at[1][1] - at[2][1]) < 2 && at[1][0] < at[2][0] && at[2][0] < at[0][0], "Meet Mike next to the report, both beside the form").toBe(true);
  const card = page.locator("[data-report-card]");
  await expect(card).toContainText("Photo-Documented Inspection Report");
  await expect(card).toHaveAttribute("href", "/documents/roofingnearmestl-sample-roof-report.pdf");
  // The sample is easy to see (Mike, Dec 11 2026): a large preview and no empty space stretched under it.
  const cardBox = (await card.boundingBox())!;
  const imgBox = (await card.locator("img").boundingBox())!;
  expect(imgBox.width, "preview width").toBeGreaterThanOrEqual(info.project.name === "phone" ? 150 : 240);
  if (info.project.name !== "phone") expect(cardBox.y + cardBox.height - (imgBox.y + imgBox.height), "space under the preview").toBeLessThan(40);
  await form.getByText("Illinois", { exact: true }).click();
  await expect(roof).toHaveCount(0);
  await expect(ext.locator("img")).toHaveCount(5);
  await expect(page.locator("[data-meet-mike]")).toBeVisible();
  await expect(card).toContainText("Example from roofing work in Missouri");
  await expect(page.locator("body")).not.toContainText("Photo-Documented Inspection Report");
  await expect(page.locator("#how-it-works")).toContainText("Example from roofing work in Missouri");
  await form.getByText("Missouri", { exact: true }).click();
  await expect(card).toContainText("Photo-Documented Inspection Report");
  await expect(roof).toBeVisible();
});

test("the bottom inspection button is a yellow button that goes to the form", async ({ page }) => {
  await open(page);
  const cta = page.getByRole("link", { name: "Request a Free Inspection", exact: true });
  await expect(cta).toHaveAttribute("href", "#project-form");
  await expect(cta).toHaveCSS("background-color", "rgb(255, 212, 0)");
  await cta.click();
  await expect(page.locator("#project-form")).toBeInViewport();
  await expect(page.locator('a[href*="function"], [class*="function()"]')).toHaveCount(0);
});

test("the sticky bar calls the chosen state's number, through every switch", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the bar is phone only");
  const form = await open(page);
  const bar = page.locator('nav[aria-label="Call or start your project"]');
  const call = bar.locator("a");
  await expect(call).toHaveAttribute("href", "tel:+13142027663"); // before choosing
  for (const [state, tel, shown] of [["Missouri", "tel:+13142027663", "314-202-7663"], ["Illinois", "tel:+16186125192", "618-612-5192"], ["Missouri", "tel:+13142027663", "314-202-7663"], ["Illinois", "tel:+16186125192", "618-612-5192"]]) {
    await form.getByText(state, { exact: true }).click();
    await expect(bar).not.toBeInViewport();
    await page.locator("#trust").scrollIntoViewIfNeeded();
    await expect(bar).toBeInViewport();
    await expect(call).toHaveAttribute("href", tel);
    await expect(call).toContainText(shown);
  }
});

for (const [w, h] of [[360, 740], [375, 812]]) for (const choice of ["", "Missouri", "Illinois"]) {
  test(`${w}px ${choice || "nothing chosen"}: the call bar never touches a field, and returns after the form`, async ({ page }) => {
    // Scrolls the whole page in 150px steps; the full-size Meet Mike video made the page longer (about 29s locally).
    test.setTimeout(90_000);
    await page.setViewportSize({ width: w, height: h });
    const form = await open(page);
    const bar = page.locator('nav[aria-label="Call or start your project"]');
    if (choice) {
      await form.getByText(choice, { exact: true }).click();
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    }
    const state = (await form.locator("fieldset").first().boundingBox())!;
    const service = (await form.getByLabel("Service needed").boundingBox())!;
    expect(service.y - (state.y + state.height)).toBeLessThan(60);
    expect(service.y + service.height).toBeLessThanOrEqual(h);
    const steps = Math.ceil((await page.evaluate(() => document.documentElement.scrollHeight)) / 150);
    for (let i = 0; i < steps; i++) {
      await page.evaluate((y) => window.scrollTo(0, y), i * 150);
      await page.waitForTimeout(260);
      const hit = await page.evaluate(() => {
        const top = document.querySelector('nav[aria-label="Call or start your project"]')!.getBoundingClientRect().top;
        if (top >= window.innerHeight - 2) return [];
        return [...document.querySelectorAll('#project-form label, #project-form select, #project-form textarea, #project-form input:not([name="company"]), #project-form button')]
          .filter((e) => { const r = e.getBoundingClientRect(); return r.height > 0 && r.bottom > top + 1 && r.top < window.innerHeight; }).map((e) => e.outerHTML.slice(0, 60));
      });
      expect(hit, `at ${i * 150}px`).toEqual([]);
    }
    await page.locator("#trust").scrollIntoViewIfNeeded();
    await expect(bar).toBeInViewport({ ratio: 1 });
    await expect(bar.locator("a")).toHaveAttribute("href", choice === "Illinois" ? "tel:+16186125192" : "tel:+13142027663");
    for (const n of await page.locator('a[href^="tel:"]:visible').all()) expect((await n.boundingBox())!.height, "a phone number wraps").toBeLessThan(60);
  });
}

test("the call bar shows on the first screen when it fits", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 395 });
  await open(page);
  await expect(page.locator('nav[aria-label="Call or start your project"]')).toBeInViewport({ ratio: 1 });

});

test("Meet Mike: the whole 9:16 Short loads nothing until tapped, then plays clear of the call bar", async ({ page }, info) => {
  const loaded: string[] = [];
  page.on("request", (r) => { if (/youtube|ytimg|googlevideo|\.mp4/.test(r.url())) loaded.push(r.url()); });
  await page.route(/youtube-nocookie\.com/, (r) => r.fulfill({ contentType: "text/html", body: "<html><body style='margin:0;background:#000'></body></html>" }));
  await open(page);
  const player = page.locator("[data-meet-mike-player]");
  const play = page.locator("[data-meet-mike]").getByRole("button", { name: /Play video/ });
  await play.scrollIntoViewIfNeeded();
  expect(loaded).toEqual([]);
  const before = (await player.boundingBox())!;
  expect(Math.abs(before.height / before.width - 16 / 9)).toBeLessThan(0.02);
  expect(before.width).toBeLessThanOrEqual(info.project.name === "phone" ? 300 : 320);
  await play.click();
  const frame = page.locator("[data-meet-mike] iframe");
  await expect(frame).toHaveAttribute("src", /^https:\/\/www\.youtube-nocookie\.com\/embed\/gFoph4Q7k_Q\?autoplay=1/);
  await expect(frame).toHaveAttribute("allow", /autoplay/);
  await page.waitForTimeout(700);
  const box = (await frame.boundingBox())!;
  expect(Math.abs(box.height / box.width - 16 / 9)).toBeLessThan(0.02);
  const bar = page.locator('nav[aria-label="Call or start your project"]');
  const barTop = (await bar.boundingBox())?.y ?? Infinity;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(barTop);
});

for (const path of ["/", "/siding", "/roof-repair", "/roofing-kirkwood-mo", "/blog/roof-replacement-cost-st-louis-mo"]) {
  test(`${path}: choosing Illinois relabels the report as a Missouri example`, async ({ page }) => {
    await page.goto(path);
    const form = page.locator("[data-project-request]");
    const card = page.locator("[data-report-card]");
    await form.getByText("Illinois", { exact: true }).click();
    await expect(card).toContainText("Example from roofing work in Missouri");
    await expect(page.locator("body")).not.toContainText("Photo-Documented Inspection Report");
    await form.getByText("Missouri", { exact: true }).click();
    await expect(card).toContainText("Photo-Documented Inspection Report");
  });
}

test("an Illinois town page labels the report as a Missouri example", async ({ page }) => {
  await page.goto("/siding-gutters-waterloo-il");
  await expect(page.locator("[data-report-card]")).toContainText("Example from roofing work in Missouri");
  await expect(page.locator("[data-intake-proof]")).not.toContainText(/roof inspection/i);
});

for (const path of ["/", "/free-inspection", "/siding", "/roof-replacement", "/roofing-kirkwood-mo", "/siding-gutters-waterloo-il", "/blog/roof-replacement-cost-st-louis-mo"]) {
  test(`${path}: form labels are at least 16px and helper text at least 14px`, async ({ page }) => {
    await page.goto(path);
    const form = page.locator("[data-project-request]");
    for (const [state, service] of [["Illinois", "Siding"], ["Missouri", "Roof Replacement"]]) {
      await form.getByText(state, { exact: true }).click();
      await form.getByLabel("Service needed").selectOption(service);
      const small = await form.evaluate((f) => [...f.querySelectorAll("label, legend, p")].filter((e) => (e as HTMLElement).offsetParent && e.textContent!.trim()).map((e) => [e.tagName, parseFloat(getComputedStyle(e).fontSize), e.textContent!.trim().slice(0, 30)] as const).filter(([tag, px]) => px < (tag === "P" ? 14 : 16)));
      expect(small, state).toEqual([]);
      const out = await form.evaluate((f) => [...f.querySelectorAll("label, legend, p, select, input")].filter((e) => (e as HTMLElement).offsetParent && e.getBoundingClientRect().right > f.getBoundingClientRect().right + 1).length);
      expect(out, "past the form edge").toBe(0);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  });
}

// ── Ad arrivals (Mike, Dec 9 2026): ?state= is read on the server, so the first HTML matches the ad ─────────────
test("?state=MO arrives on the Missouri version: title, headline, one 314 line, Missouri preselected", async ({ page, request }) => {
  // The server HTML's visible <h1> (the other states' text also rides in React's hidden payload for a manual switch).
  const h1 = (await (await request.get("/free-inspection?state=MO")).text()).match(/<h1[\s\S]*?<\/h1>/)?.[0] ?? "";
  expect(h1).toContain("Free roof inspection in St. Louis.");
  expect(h1).not.toContain("Free exterior inspection.");
  const form = await open(page, "?state=MO");
  await expect(page).toHaveTitle("Free Roof Inspection in St. Louis, MO | RoofingnearmeSTL");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Free roof inspection in St. Louis. Clear photos. Straight answers.");
  await expect(page.locator("h1 span").first()).toHaveText("Free roof inspection in St. Louis."); // "St." never ends a line
  await expect(page.locator("header [data-phone-state]")).toHaveCount(1);
  await expect(page.locator('header [data-phone-state="MO"]')).toBeVisible();
  await expect(page.locator("header")).toContainText("24/7 emergency roof repair");
  await expect(form.locator('input[name="property_state"][value="MO"]')).toBeChecked();
});

for (const query of ["", "?state=MO", "?state=IL"]) {
  test(`${query || "no tag"}: Mike and the Google rating are above the form on the first screen`, async ({ page }, info) => {
    if (info.project.name === "phone") await page.setViewportSize({ width: 360, height: 740 });
    const form = await open(page, query);
    const mike = page.locator("[data-hero-mike]");
    const photo = mike.getByRole("img", { name: "Mike, owner of RoofingnearmeSTL" });
    if (info.project.name === "phone") await expect(photo).toBeInViewport({ ratio: 1 });
    else await expect(photo).toHaveCount(0); // desktop: the Meet Mike video beside the form shows him already
    await expect(mike).toContainText(/Mike, owner · ★ \d\.\d Google rating/);
    await expect(form.getByLabel("Service needed")).toBeInViewport({ ratio: 1 }); // the form still starts on the first screen
  });
}

test("?state=IL arrives on the Illinois version: no Missouri headline or 314 in the first HTML", async ({ page, request }) => {
  const html = await (await request.get("/free-inspection?state=IL")).text();
  const h1 = html.match(/<h1[\s\S]*?<\/h1>/)?.[0] ?? "";
  expect(h1).toContain("Free exterior inspection.");
  expect(h1).not.toContain("Free roof inspection in St. Louis.");
  expect(html.match(/<header[\s\S]*?<\/header>/)?.[0]).not.toContain('data-phone-state="MO"');
  const form = await open(page, "?state=IL");
  await expect(page).toHaveTitle("Free Exterior Inspection in the Metro East | RoofingnearmeSTL");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Free exterior inspection. Clear photos. Straight answers.");
  await expect(page.locator("header [data-phone-state]")).toHaveCount(1);
  await expect(page.locator('header [data-phone-state="IL"]')).toContainText("Illinois siding, gutters, soffit & fascia");
  await expect(page.locator("header")).not.toContainText("24/7");
  await expect(form.locator('input[name="property_state"][value="IL"]')).toBeChecked();
});

test("an untagged visit stays neutral, and phone lines follow a state the visitor picks", async ({ page }) => {
  const form = await open(page);
  await expect(page).toHaveTitle("Free Inspection | RoofingnearmeSTL");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Free inspection. Clear photos. Straightforward answers.");
  await expect(page.locator("header [data-phone-state]")).toHaveCount(2);
  await expect(form.locator('input[name="property_state"]:checked')).toHaveCount(0);
  await form.getByText("Illinois", { exact: true }).click();
  await expect(page.locator("header [data-phone-state]")).toHaveCount(1);
  await expect(page.locator('header [data-phone-state="IL"]')).toBeVisible();
  await expect(page.locator('main [data-phone-state="MO"]')).toHaveCount(0);
  await expect(page).toHaveTitle("Free Inspection | RoofingnearmeSTL"); // the title stays as loaded
});

test("landing keyword and match type survive navigation to a different form page", async ({ page }) => {
  const calls = await mock(page, { body: { ok: true } });
  await page.goto("/?utm_source=google&utm_medium=cpc&utm_term=gutter%20repair&utm_matchtype=e&gad_campaignid=12345678901");
  await expect.poll(() => page.evaluate(() => !!localStorage.getItem("roofing-lead-source"))).toBe(true);

  const form = await open(page, "?state=MO");
  await form.getByText("Missouri", { exact: true }).click();
  await form.getByLabel("Service needed").selectOption("Gutters / Downspouts");
  await contact(form);
  await form.getByRole("button", { name: /Get My Free Inspection|Request My Free Inspection/i }).click();

  await expect.poll(() => calls.lead.length).toBe(1);
  expect(calls.lead[0]).toMatchObject({ utm_term: "gutter repair", utm_matchtype: "e", gad_campaignid: "12345678901", utm_source: "google" });
  const landing = new URL(String(calls.lead[0].landing_page));
  expect(landing.pathname).toBe("/");
  expect(landing.searchParams.get("utm_term")).toBe("gutter repair");
  expect(new URL(String(calls.lead[0].page)).pathname).toBe("/free-inspection");
});
