// Browser only. Reports one saved lead to every configured tag (Google Ads, GA4, Meta Pixel). Each tag reports on its
// own, so one blocked tag never stops the others. Used only by the project request form (every page that has the form;
// it stays on the page with "Request received"). The old /thank-you copy was removed (Mike, Nov 18 2026).
import { ADS_LEAD_SEND_TO, META_PIXEL_ID } from "./tracking";

type AnalyticsWindow = Window & {
  gtag?: (command: "event" | "set", name: string, parameters: Record<string, unknown>) => void;
  fbq?: (command: "track", name: string, parameters: Record<string, string>, options: { eventID: string }) => void;
};

/** What the homeowner typed into the form; used only to build the enhanced-conversions payload, never stored or logged. */
export type LeadContact = { email?: string | null; phone?: string | null; name?: string | null; zip?: string | null };

type EnhancedUserData = {
  email?: string;
  phone_number?: string;
  address?: { first_name?: string; last_name?: string; postal_code?: string; country: "US" };
};

/**
 * Enhanced conversions for leads (Google Ads): the contact details are normalised the way Google asks (email lower
 * case, phone in E.164, name lower case, 5-digit ZIP) and handed to the Google tag, which SHA-256 hashes them in the
 * browser before anything is sent. Returns null when there is nothing usable. Only people who just submitted a request
 * are ever described; there is no way to use it on a visitor who did not.
 */
export function buildUserData(contact: LeadContact | undefined | null): EnhancedUserData | null {
  if (!contact) return null;
  const out: EnhancedUserData = {};
  const email = (contact.email ?? "").trim().toLowerCase();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) out.email = email;
  const digits = (contact.phone ?? "").replace(/\D/g, "");
  const national = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (national.length === 10) out.phone_number = `+1${national}`;
  const parts = (contact.name ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  const zip = /^(\d{5})/.exec((contact.zip ?? "").trim())?.[1];
  const address: NonNullable<EnhancedUserData["address"]> = { country: "US" };
  if (parts[0]) address.first_name = parts[0];
  if (parts.length > 1) address.last_name = parts.slice(1).join(" ");
  if (zip) address.postal_code = zip;
  if (address.first_name || address.postal_code) out.address = address;
  return out.email || out.phone_number || out.address ? out : null;
}

/**
 * leadId is the transaction id, so Google Ads and Meta drop a repeat of the same lead. A license-pending Illinois
 * roofing request (or a suspected bot) is saved but is not an ad conversion: Ads and Meta are skipped, GA4 still counts it.
 * Returns a stop function for React effects.
 */
export function reportLeadConversion(leadId: string, notAnAdConversion: boolean, contentName = "Roof estimate request", contact?: LeadContact): () => void {
  const userData = notAnAdConversion ? null : buildUserData(contact);
  const pendingTags = new Set([
    "ads",
    !!process.env.NEXT_PUBLIC_GA4_ID && "ga4",
    !!META_PIXEL_ID && "meta",
  ].filter((tag): tag is string => !!tag));
  if (notAnAdConversion) {
    pendingTags.delete("ads");
    pendingTags.delete("meta");
  }
  if (!leadId || pendingTags.size === 0) return () => {};
  let tries = 0;
  const track = () => {
    const w = window as AnalyticsWindow;
    if (w.gtag && pendingTags.delete("ads")) {
      // Enhanced conversions: the user_data must be set before the conversion event it belongs to.
      if (userData) w.gtag("set", "user_data", userData);
      w.gtag("event", "conversion", { send_to: ADS_LEAD_SEND_TO, transaction_id: leadId });
    }
    if (w.gtag && pendingTags.delete("ga4")) w.gtag("event", "generate_lead", { lead_id: leadId, lead_status: notAnAdConversion ? "il_license_pending" : "new" });
    if (w.fbq && pendingTags.delete("meta")) w.fbq("track", "Lead", { content_name: contentName }, { eventID: leadId });
    // Stop when every tag has reported, or after ~10 seconds (for example, an ad blocker).
    if (pendingTags.size === 0 || ++tries > 40) clearInterval(timer);
  };
  const timer = setInterval(track, 250);
  track();
  return () => clearInterval(timer);
}

/**
 * GA4-only engagement event (estimate shown, estimate emailed). Never an ad conversion, never a lead, and it carries no
 * contact details or prices: only the event name and a plain status word.
 */
export function reportEngagement(name: "estimate_view" | "estimate_email", status?: string) {
  try {
    const w = window as AnalyticsWindow;
    if (process.env.NEXT_PUBLIC_GA4_ID && w.gtag) w.gtag("event", name, status ? { status } : {});
  } catch {
    // Analytics must never break the page.
  }
}
