// Meta Conversions API (server side) for one saved lead. The browser Pixel already reports "Lead" with the same
// eventID (src/lib/lead-conversion.ts); sending it from the server too lets Meta match the person better and survive
// ad blockers, and Meta merges the two copies because event_id matches (the lead's ref, returned to the browser).
//
// Rules (plan section 1): it only ever describes a person who just submitted a request, with the details hashed
// (SHA-256) the way Meta asks; best-effort with a timeout, never throws, never blocks or fails a saved lead; the
// live site only (local runs, tests and preview links are not counted); nothing is logged except fixed words.
import { createHash } from "node:crypto";
import { LIVE_HOST, META_PIXEL_ID } from "./tracking";

export const META_GRAPH_VERSION = "v21.0";
export const CAPI_TIMEOUT_MS = 4000;

export type CapiContact = { email?: string | null; phone?: string | null; name?: string | null; zip?: string | null };

export type CapiInput = {
  /** Same id the browser sends as the Pixel eventID: the lead's ref. */
  eventId: string;
  contact: CapiContact;
  /** The page the form was on (full URL). Must be on the live site or nothing is sent. */
  sourceUrl?: string | null;
  contentName?: string;
  fbclid?: string | null;
  /** Raw Cookie header, to pick up _fbp and _fbc. */
  cookieHeader?: string | null;
  clientIp?: string | null;
  userAgent?: string | null;
  /** Seconds since 1970; defaults to now. */
  eventTimeSec?: number;
};

export type CapiResult = { ok: boolean; skipped?: "not_configured" | "not_live_host" | "no_contact"; status?: number };

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** Trim and lower-case, then hash. Empty input gives nothing to send. */
export function hashValue(value: string | null | undefined): string | null {
  const text = (value ?? "").trim().toLowerCase();
  return text ? sha256(text) : null;
}

export function normalizePhone(value: string | null | undefined): string | null {
  const digits = (value ?? "").replace(/\D/g, "");
  const national = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  return national.length === 10 ? `1${national}` : null; // Meta wants country code + number, digits only
}

export function cookieValue(header: string | null | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=") || null;
  }
  return null;
}

const FBP = /^fb\.\d\.\d{10,13}\.\d+$/;
const FBC = /^fb\.\d\.\d{10,13}\.[A-Za-z0-9_-]+$/;
const FBCLID = /^[A-Za-z0-9_-]{8,300}$/;

/** _fbc from the cookie, else built from the ad click ID in the landing URL, as Meta documents. */
export function fbcFor(cookieHeader: string | null | undefined, fbclid: string | null | undefined, nowMs: number): string | null {
  const cookie = cookieValue(cookieHeader, "_fbc");
  if (cookie && FBC.test(cookie)) return cookie;
  return fbclid && FBCLID.test(fbclid) ? `fb.1.${nowMs}.${fbclid}` : null;
}

export function buildCapiEvent(input: CapiInput, nowMs: number = Date.now()) {
  const parts = (input.contact.name ?? "").trim().split(/\s+/).filter(Boolean);
  const phone = normalizePhone(input.contact.phone);
  const zip = /^(\d{5})/.exec((input.contact.zip ?? "").trim())?.[1] ?? null;
  const fbp = cookieValue(input.cookieHeader, "_fbp");
  const fbc = fbcFor(input.cookieHeader, input.fbclid, nowMs);
  const list = (value: string | null) => (value ? [value] : undefined);
  const userData: Record<string, unknown> = {
    em: list(hashValue(input.contact.email)),
    ph: list(phone ? sha256(phone) : null),
    fn: list(hashValue(parts[0])),
    ln: list(parts.length > 1 ? hashValue(parts.slice(1).join(" ")) : null),
    zp: list(hashValue(zip)),
    country: list(sha256("us")),
    fbp: fbp && FBP.test(fbp) ? fbp : undefined,
    fbc: fbc ?? undefined,
    client_ip_address: input.clientIp || undefined,
    client_user_agent: input.userAgent || undefined,
  };
  for (const key of Object.keys(userData)) if (userData[key] === undefined) delete userData[key];
  return {
    event_name: "Lead",
    event_time: input.eventTimeSec ?? Math.floor(nowMs / 1000),
    event_id: input.eventId,
    action_source: "website",
    ...(input.sourceUrl ? { event_source_url: input.sourceUrl } : {}),
    user_data: userData,
    custom_data: { content_name: input.contentName ?? "Quick request" },
  };
}

function onLiveHost(url: string | null | undefined): boolean {
  try {
    return !!url && LIVE_HOST.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * Sends one Lead event. Never throws. Skipped (not an error) without META_CAPI_TOKEN, off the live site, or when there
 * is no usable contact detail. META_CAPI_TEST_CODE (optional) routes events to Meta's "Test events" tab.
 */
export async function sendLeadToMeta(
  input: CapiInput,
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<CapiResult> {
  try {
    const token = env.META_CAPI_TOKEN?.trim();
    if (!token || !META_PIXEL_ID || !input.eventId) return { ok: true, skipped: "not_configured" };
    if (!onLiveHost(input.sourceUrl)) return { ok: true, skipped: "not_live_host" };
    const event = buildCapiEvent(input);
    const matched = ["em", "ph", "fn", "zp"].some((key) => key in event.user_data);
    if (!matched) return { ok: true, skipped: "no_contact" };
    const testCode = env.META_CAPI_TEST_CODE?.trim();
    const res = await fetchImpl(`https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(META_PIXEL_ID)}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // The token goes in the body, never in the URL, so it cannot end up in a request log.
      body: JSON.stringify({ data: [event], access_token: token, ...(testCode ? { test_event_code: testCode } : {}) }),
      signal: AbortSignal.timeout(CAPI_TIMEOUT_MS),
    });
    if (!res.ok) console.error("META CAPI FAILED", { status: res.status });
    return { ok: res.ok, status: res.status };
  } catch (error) {
    console.error("META CAPI CRASH", { name: error instanceof Error ? error.name : "UnknownError" });
    return { ok: false };
  }
}
