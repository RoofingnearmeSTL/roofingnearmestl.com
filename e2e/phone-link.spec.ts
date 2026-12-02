import { expect, test } from "@playwright/test";
import { blockTags, dialed, IL_TEL, MO_TEL, phoneTaps, recordTags, tagCalls } from "./qa-helpers";

// Website call conversions (T-14): every phone link is the right line for its state, and a tap reports the call.
// Call destinations are baked in at build time (NEXT_PUBLIC_GOOGLE_ADS_CALL_SEND_TO_MO / _IL). CI builds without them,
// so a tap must then only send click_to_call and let the phone dial normally. Build and test with both variables set
// (e.g. AW-111111111/e2eMo and AW-111111111/e2eIl) to test callback mode: the tap is held, one conversion goes out with
// event_callback for that line, and the callback starts the call. The recorder never lets the browser dial.

const SEND_TO = { MO: process.env.NEXT_PUBLIC_GOOGLE_ADS_CALL_SEND_TO_MO ?? "", IL: process.env.NEXT_PUBLIC_GOOGLE_ADS_CALL_SEND_TO_IL ?? "" };
const callbackMode = !!SEND_TO.MO && !!SEND_TO.IL;
const TEL = { MO: MO_TEL, IL: IL_TEL } as const;
const DIGITS = { MO: "3142027663", IL: "6186125192" } as const;

const PAGES = ["/", "/services", "/areas-we-serve", "/privacy", "/accreditation", "/roof-repair", "/roofing-kirkwood-mo", "/siding-gutters-waterloo-il", "/free-inspection", "/questions/signs-you-need-new-gutters", "/blog/roof-replacement-cost-st-louis-mo"];

test("every phone link dials one of the two business lines, and the line matches its label", async ({ page }) => {
  await blockTags(page);
  for (const path of PAGES) {
    await page.goto(path);
    const links = await page.locator('a[href^="tel:"]').evaluateAll((els) => els.map((a) => ({ href: a.getAttribute("href"), state: a.getAttribute("data-phone-state"), text: a.textContent ?? "" })));
    expect(links.length, path).toBeGreaterThan(0);
    for (const l of links) {
      expect([MO_TEL, IL_TEL], `${path}: ${l.href}`).toContain(l.href);
      if (l.state) expect(l.href, `${path}: PhoneLink ${l.state}`).toBe(TEL[l.state as "MO" | "IL"]);
      // A link that shows a number must dial that same number.
      const shown = l.text.replace(/\D/g, "");
      if (shown.length >= 10) expect(l.href!.replace(/\D/g, "").slice(-10), `${path}: "${l.text}"`).toBe(shown.slice(-10));
    }
  }
});

test("Missouri pages lead with the Missouri line and Illinois pages with the Illinois line", async ({ page }) => {
  await blockTags(page);
  await page.goto("/siding-gutters-waterloo-il");
  await expect(page.locator('a[href^="tel:"]').first()).toHaveAttribute("href", IL_TEL);
  await expect(page.getByRole("link", { name: "Illinois: 618-612-5192" }).first()).toHaveAttribute("data-phone-state", "IL");
  await page.goto("/roofing-kirkwood-mo");
  await expect(page.locator('a[href^="tel:"]').first()).toHaveAttribute("href", MO_TEL);
});

test("a tap on each line is reported for the right line", async ({ page }) => {
  await blockTags(page);
  await recordTags(page);
  await page.goto("/areas-we-serve");
  for (const state of ["MO", "IL"] as const) {
    await page.locator(`main a[data-phone-state="${state}"]`).first().click();
  }
  const taps = await phoneTaps(page);
  expect(taps.map((t) => t.href)).toEqual([MO_TEL, IL_TEL]);
  const calls = await tagCalls(page);
  const clicks = calls.filter((c) => c[0] === "event" && c[1] === "click_to_call").map((c) => (c[2] as { phone_number: string }).phone_number);
  expect(clicks).toEqual([`+1${DIGITS.MO}`, `+1${DIGITS.IL}`]);
  const conversions = calls.filter((c) => c[0] === "event" && c[1] === "conversion").map((c) => c[2] as { send_to: string; event_callback?: string });

  if (!callbackMode) {
    // No call destination built in: the tap is not held and no Google Ads conversion is sent.
    expect(taps.every((t) => !t.prevented)).toBe(true);
    expect(conversions).toEqual([]);
    return;
  }
  // Callback mode: each tap is held and one conversion goes to that line's own destination.
  expect(taps.every((t) => t.prevented)).toBe(true);
  expect(conversions).toEqual([{ send_to: SEND_TO.MO, event_callback: "[function]" }, { send_to: SEND_TO.IL, event_callback: "[function]" }]);
});

test("callback mode: a second tap on the same line within 30 seconds is not counted again", async ({ page }) => {
  test.skip(!callbackMode, "needs a build with NEXT_PUBLIC_GOOGLE_ADS_CALL_SEND_TO_MO and _IL");
  await blockTags(page);
  await recordTags(page);
  await page.goto("/areas-we-serve");
  const mo = page.locator('main a[data-phone-state="MO"]').first();
  await mo.click();
  await mo.click();
  const taps = await phoneTaps(page);
  expect(taps.map((t) => t.prevented)).toEqual([true, false]);
  expect((await tagCalls(page)).filter((c) => c[1] === "conversion")).toHaveLength(1);
});

test("callback mode: the call starts from the Google tag callback, or after a short wait if the tag never answers", async ({ page }) => {
  test.skip(!callbackMode, "needs a build with NEXT_PUBLIC_GOOGLE_ADS_CALL_SEND_TO_MO and _IL");
  await blockTags(page);
  await recordTags(page);
  await page.goto("/areas-we-serve");
  // Illinois: the tag answers, so the call starts at once (well before the 1 s fallback).
  await page.locator('main a[data-phone-state="IL"]').first().click();
  expect(await dialed(page), "held until the tag answers").toEqual([]);
  await page.evaluate(() => (window as unknown as { __callbacks: (() => void)[] }).__callbacks[0]());
  expect(await dialed(page)).toEqual([IL_TEL]);
  // Missouri: the tag never answers (blocked), so the call still starts after the short wait.
  await page.locator('main a[data-phone-state="MO"]').first().click();
  await expect.poll(() => dialed(page), { timeout: 3000 }).toEqual([IL_TEL, MO_TEL]);
  // Each tap dials exactly once, even after both the callback and the fallback timer have fired.
  await page.waitForTimeout(1200);
  expect(await dialed(page)).toEqual([IL_TEL, MO_TEL]);
});
