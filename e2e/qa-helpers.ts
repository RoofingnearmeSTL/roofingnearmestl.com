import zlib from "node:zlib";
import type { APIRequestContext, Page } from "@playwright/test";
import { E2E_FAKE_SUPABASE } from "./test-env";

// Shared helpers for the automation-system browser tests (QA, Dec 1 2026). Synthetic data only.

export const MO_TEL = "tel:+13142027663";
export const IL_TEL = "tel:+16186125192";

export const basic = (password: string) => "Basic " + Buffer.from("u:" + password).toString("base64");

/** A small solid-colour PNG (no metadata), for photo inputs. */
export function png(width: number, height: number): Buffer {
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x60)]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** Never let a test page reach an ad or analytics host (the config also maps them to nothing). */
export async function blockTags(page: Page) {
  await page.route(/googletagmanager\.com|google-analytics\.com|googleadservices\.com|doubleclick\.net|connect\.facebook\.net|facebook\.com\/tr/, (r) => r.abort());
}

/**
 * Replaces the Google tag with a recorder before any page script runs (the site keeps an existing window.gtag), and
 * records every tap on a tel: link (whether the site's listener held it) without letting the browser dial.
 */
export async function recordTags(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __calls: unknown[][]; __callbacks: (() => void)[]; __taps: { href: string | null; prevented: boolean }[]; __nav: string[]; gtag: (...a: unknown[]) => void };
    w.__calls = [];
    w.__callbacks = [];
    w.__taps = [];
    w.__nav = [];
    // Navigation API (Chromium): records where the page itself tries to go, e.g. window.location.href = "tel:...".
    (window as unknown as { navigation?: EventTarget }).navigation?.addEventListener("navigate", (e) => {
      const url = (e as unknown as { destination?: { url?: string } }).destination?.url;
      if (url && url.startsWith("tel:")) w.__nav.push(url);
    });
    w.gtag = function (...args: unknown[]) {
      const p = args[2] as { event_callback?: unknown } | undefined;
      if (p && typeof p.event_callback === "function") w.__callbacks.push(p.event_callback as () => void);
      w.__calls.push(JSON.parse(JSON.stringify(args, (_k, v) => (typeof v === "function" ? "[function]" : v))));
    };
    window.addEventListener("click", (e) => {
      const a = (e.target as Element | null)?.closest?.('a[href^="tel:"]');
      if (!a) return;
      w.__taps.push({ href: a.getAttribute("href"), prevented: e.defaultPrevented });
      e.preventDefault();
    });
  });
}

export const tagCalls = (page: Page) => page.evaluate(() => (window as unknown as { __calls: unknown[][] }).__calls);
export const dialed = (page: Page) => page.evaluate(() => (window as unknown as { __nav: string[] }).__nav);
export const phoneTaps = (page: Page) => page.evaluate(() => (window as unknown as { __taps: { href: string; prevented: boolean }[] }).__taps);

// ---- the in-memory fake Supabase (e2e/fake-supabase.mjs) ----
export type Write = { method: string; table: string; query: Record<string, string>; body: unknown };
export const resetDb = async (request: APIRequestContext) => { await request.post(`${E2E_FAKE_SUPABASE}/__reset`); };
export const dbWrites = async (request: APIRequestContext): Promise<Write[]> => (await request.get(`${E2E_FAKE_SUPABASE}/__log`)).json();
export const dbRows = async <T = Record<string, unknown>>(request: APIRequestContext, table: string): Promise<T[]> => (await request.get(`${E2E_FAKE_SUPABASE}/__db/${table}`)).json();
