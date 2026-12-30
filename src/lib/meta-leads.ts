// Meta (Facebook / Instagram) Lead Ads -> our leads table (GP-15). Pure helpers used by /api/meta/leads: webhook
// signature check, reading the notification, reading the lead from the Graph API, and turning it into a leads row.
// Nothing here logs or returns customer details; the route logs fixed words only.
import { createHmac, timingSafeEqual } from "node:crypto";
import { IL_LICENSE_PENDING, looksIllinois } from "./illinois-guard";
import { checkPhone, checkZip, isEmailSyntax, stateFromZip } from "./contact-check";

export const GRAPH_VERSION = "v21.0";
export const META_LEAD_SOURCE = "meta_lead_ad";

/** Meta signs the raw request body with the app secret: header "sha256=<hex hmac>". */
export function verifySignature(rawBody: string, header: string | null | undefined, appSecret: string): boolean {
  if (!appSecret || !header) return false;
  const match = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!match) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest();
  const given = Buffer.from(match[1], "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export type LeadgenEvent = { leadgenId: string; formId: string; pageId: string; adId: string };

const ID = /^\d{5,30}$/;
const idOf = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value) : "");

/** The leadgen notifications in a webhook body (anything else in it is ignored). */
export function parseLeadgenEvents(payload: unknown): LeadgenEvent[] {
  const out: LeadgenEvent[] = [];
  const entries = (payload as { entry?: unknown })?.entry;
  if (!Array.isArray(entries)) return out;
  for (const entry of entries) {
    const changes = (entry as { changes?: unknown })?.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      if ((change as { field?: unknown })?.field !== "leadgen") continue;
      const value = (change as { value?: Record<string, unknown> }).value ?? {};
      const leadgenId = idOf(value.leadgen_id);
      if (!ID.test(leadgenId)) continue;
      out.push({ leadgenId, formId: idOf(value.form_id), pageId: idOf(value.page_id ?? (entry as { id?: unknown }).id), adId: idOf(value.ad_id) });
    }
  }
  return out;
}

export type GraphLead = { id?: string; created_time?: string; field_data?: { name?: string; values?: unknown[] }[] };

export type MappedLead = {
  name: string; phone: string; email: string; invalidZip?: string; zip: string; city: string; address: string;
  state: "MO" | "IL" | ""; service: string; answers: string;
};

const first = (values: unknown[] | undefined) => (typeof values?.[0] === "string" ? (values[0] as string).trim() : "");

/** Reads Meta's field_data (standard fields plus the form's own questions) into one flat record. */
export function mapGraphLead(graph: GraphLead): MappedLead {
  const fields = new Map<string, string>();
  for (const item of graph.field_data ?? []) {
    if (typeof item?.name === "string") fields.set(item.name.toLowerCase(), first(item.values));
  }
  const get = (...keys: string[]) => keys.map((key) => fields.get(key)).find((value) => !!value) ?? "";
  const findBy = (test: RegExp) => [...fields.entries()].find(([key, value]) => test.test(key) && !!value)?.[1] ?? "";
  const name = get("full_name") || [get("first_name"), get("last_name")].filter(Boolean).join(" ");
  const zipRaw = get("zip_code", "zip", "post_code", "postal_code") || findBy(/zip|postal/);
  const zip = checkZip(zipRaw);
  // The form's own state question (GP-02 branching) wins; the ZIP is the fallback.
  const stateText = (get("state", "state_province") || findBy(/state|where.*(home|property)/)).toLowerCase();
  const fromText = /\bil\b|illinois/.test(stateText) ? "IL" : /\bmo\b|missouri/.test(stateText) ? "MO" : "";
  const known = new Set(["full_name", "first_name", "last_name", "email", "phone_number", "phone", "zip_code", "zip", "post_code", "postal_code", "city", "state", "state_province", "street_address"]);
  const answers = [...fields.entries()].filter(([key, value]) => value && !known.has(key)).map(([key, value]) => `${key.replace(/_/g, " ")}: ${value}`).join("; ");
  return {
    name,
    phone: get("phone_number", "phone"),
    email: get("email"),
    zip: zip.ok ? zip.zip5 : "",
    ...(!zip.ok && zipRaw ? { invalidZip: zipRaw.replace(/[\r\n]/g, " ").slice(0, 16) } : {}),
    city: get("city"),
    address: get("street_address"),
    state: fromText || (zip.ok ? stateFromZip(zip.zip5) : ""),
    service: findBy(/service|work|project|help|need/),
    answers,
  };
}

const ROOF_WORDS = /roof|leak|shingle|storm|hail|insurance/i;
const EXTERIOR_WORDS = /siding|gutter|downspout|soffit|fascia|window|trim|deck|porch|vent/i;

/**
 * Instant forms send their own wording ("Roof repair", "repair", "Not sure"), never the website's exact service names.
 * So a request counts as possible roof work unless it names only exterior work.
 */
export const isExteriorOnly = (service: string) => EXTERIOR_WORDS.test(service) && !ROOF_WORDS.test(service);

/** A clean service name for the homeowner's email, or "" (the answer may be free text or a bare option key). */
export function serviceLabel(service: string): string {
  if (isExteriorOnly(service)) {
    if (/siding/i.test(service)) return "Siding";
    if (/gutter|downspout/i.test(service)) return "Gutters";
    if (/soffit|fascia/i.test(service)) return "Soffit & Fascia";
    return "";
  }
  if (/^\s*(full\s+)?(roof[\s_-]*)?(replacement|replace)\s*$/i.test(service)) return "Roof Replacement";
  if (/^\s*(roof[\s_-]*)?repair\s*$/i.test(service)) return "Roof Repair";
  return "";
}

/** Meta's own "Lead Ads Testing Tool" data, or someone typing "test": saved like any lead, never emailed back. */
export function isTestLead(mapped: Pick<MappedLead, "name" | "email">): boolean {
  if (/<test lead/i.test(mapped.name) || /^test@(fb|meta|facebook)\.com$/i.test(mapped.email.trim())) return true;
  return ["test", "testing", "test test"].includes(mapped.name.toLowerCase().replace(/[^a-z]+/g, " ").trim());
}

export type LeadRowContext = { leadgenId: string; formId: string; adId: string };

/**
 * The leads row for one Meta lead. Same Illinois rule as /api/lead: a roofing request (or one where the service is not
 * known) for an Illinois home is saved as il_license_pending so nobody quotes or schedules roof work. Never rejects a lead
 * for a bad phone or email; those are flagged in the message instead.
 */
export function buildMetaLeadRow(mapped: MappedLead, ctx: LeadRowContext) {
  const illinois = looksIllinois({ city: mapped.city, address: mapped.address, zip: mapped.zip, state: mapped.state });
  const roofing = !isExteriorOnly(mapped.service);
  const ilLicensePending = illinois && roofing;
  const phoneCheck = mapped.phone ? checkPhone(mapped.phone) : null;
  const notes = [
    mapped.answers && `Form answers: ${mapped.answers}`,
    phoneCheck && !phoneCheck.ok ? "Phone check: looks invalid, double-check before calling" : "",
    mapped.email && !isEmailSyntax(mapped.email) ? "Email looks invalid" : "",
    illinois && !mapped.service ? "Illinois home and no service chosen: do not quote or schedule roofing" : "",
  ].filter(Boolean).join("\n");
  const clip = (value: string, max: number) => value.slice(0, max) || null;
  return {
    illinois,
    ilLicensePending,
    roofing,
    row: {
      name: clip(mapped.name, 100),
      phone: clip(mapped.phone, 30),
      email: mapped.email && isEmailSyntax(mapped.email) ? clip(mapped.email, 254) : null,
      city: clip(mapped.city, 80),
      address: clip(mapped.address, 200),
      ...(mapped.zip ? { zip: mapped.zip } : {}),
      service_type: clip(mapped.service, 80),
      message: clip(notes, 2000),
      emergency: false,
      ...(ilLicensePending ? { status: IL_LICENSE_PENDING } : {}),
      utm_source: META_LEAD_SOURCE,
      utm_medium: "lead_ad",
      // One stable key per Meta lead: how a re-delivered notification is recognised and skipped.
      landing_page: leadKey(ctx.leadgenId),
      utm_content: ctx.adId ? `ad_${ctx.adId}` : null,
      utm_campaign: ctx.formId ? `form_${ctx.formId}` : null,
      completion: "quick",
    },
  };
}

/**
 * The body for the n8n CRM webhook (LEAD_WEBHOOK_URL): the same contract as /api/lead, so n8n needs no change. n8n files
 * it under "Facebook Ads" because utm_source contains "meta", and emails the owner instead of creating a RoofLink job when
 * the phone, ZIP or state is missing (RoofLink requires all three).
 */
export function buildMetaRooflinkPayload(mapped: MappedLead, built: ReturnType<typeof buildMetaLeadRow>, emailCheck: string, submittedAt: string) {
  const { row, illinois, ilLicensePending } = built;
  const [firstName = "", ...rest] = (row.name ?? "").split(/\s+/).filter(Boolean);
  const lastName = rest.join(" ");
  const phoneCheck = checkPhone(mapped.phone);
  const phone = phoneCheck.ok ? phoneCheck.digits.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3") : row.phone ?? "";
  const state = illinois ? "IL" : mapped.state;
  const city = row.city ?? "";
  const contact = { first_name: firstName || "Facebook", ...(lastName ? { last_name: lastName } : {}), phone, ...(row.email ? { email: row.email } : {}) };
  const job = {
    name: `${row.name ?? "Facebook lead"} - ${serviceLabel(mapped.service) || "Facebook lead"}`,
    job_type: "r",
    ...(/repair/i.test(mapped.service) ? { bid_type: "r" } : {}),
    // RoofLink needs an address; without a street, the city is used and the note says so.
    address: row.address || [city, state].filter(Boolean).join(", ") || "Address not given",
    ...(city ? { city } : {}),
    state,
    ...(mapped.zip ? { zipcode: mapped.zip } : {}),
    source: "Facebook Ads",
    ...contact,
    customer: contact,
    platform: "Website",
    ...(row.utm_campaign ? { campaign_name: row.utm_campaign } : {}),
    note: {
      message: [
        "Facebook / Instagram instant form lead",
        ilLicensePending && "ILLINOIS LICENSE PENDING - do not quote or schedule roofing",
        row.service_type && `Service: ${row.service_type}`,
        !row.address && "No street address given - call to confirm",
        !mapped.zip && "No ZIP code given - ask for it",
        row.message,
        row.utm_content && `Ad: ${row.utm_content.replace(/^ad_/, "")}`,
      ].filter(Boolean).join("\n"),
    },
  };
  return {
    ...row,
    phone,
    first_name: contact.first_name,
    last_name: lastName,
    state,
    zip: mapped.zip || null,
    zipcode: mapped.zip || null,
    lead_source: "Facebook / Instagram instant form",
    website: "roofingnearmestl.com",
    submitted_at: submittedAt,
    phone_check: phoneCheck.ok ? "ok" : "invalid",
    email_check: emailCheck,
    rooflink_job_json: JSON.stringify(job),
  };
}

export const leadKey = (leadgenId: string) => `${META_LEAD_SOURCE}:${leadgenId}`;

/** Fetches one lead from the Graph API. The token is sent as a Bearer header, never in the URL. */
export async function fetchGraphLead(leadgenId: string, token: string, fetchImpl: typeof fetch = fetch): Promise<GraphLead | null> {
  if (!ID.test(leadgenId)) return null;
  const res = await fetchImpl(`https://graph.facebook.com/${GRAPH_VERSION}/${leadgenId}?fields=field_data,created_time`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) return null;
  return (await res.json()) as GraphLead;
}
