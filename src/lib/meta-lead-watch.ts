import { withHint, type FormLead } from "./ads-launch/form";
import { leadKey } from "./meta-leads";

// The missed Facebook lead alarm (/api/meta/lead-watch). The daily lead check only looks at leads we already saved, so it
// cannot see a lead that Meta never sent us. This compares Meta's own list with ours, lead by lead.
// It answers one question: is this Meta lead SAVED in our leads table? It does not check what happens after saving:
// - team email: /api/lead-check compares daily totals of saved leads and Resend team emails (totals, not lead by lead)
// - RoofLink: the site only knows that n8n accepted the lead ("LEAD WEBHOOK SENT"), not that a job was made
// Other limits: a lead is noticed 15 to 75 minutes after it is sent, it looks back seven days, and it needs Vercel Cron,
// Meta access and Resend to be working. If the cron never runs or Resend refuses the email, nobody is told.
// Pure helpers: no network, no contact details. Emails name the form and the time, never the person.

const HOUR = 60 * 60 * 1000;
/** A lead this new may still be on its way to us. */
export const GRACE_MS = 15 * 60 * 1000;

/** Start of the UTC day seven days back, so an outage of a few days still lists every lead once access is back. It moves once a day, so the same gap makes the same email all day. */
export const watchSince = (now: number): number => Math.floor(now / (24 * HOUR)) * 24 * HOUR - 7 * 24 * HOUR;

/** The leads Meta has that are not in our table (matched on the key the webhook saves with every Facebook lead). */
export function missedLeads(leads: FormLead[], savedKeys: Iterable<string>, now: number): FormLead[] {
  const saved = new Set(savedKeys);
  return leads.filter((lead) => lead.at <= now - GRACE_MS && !saved.has(leadKey(lead.id)));
}

const central = (at: number) =>
  new Date(at).toLocaleString("en-US", { timeZone: "America/Chicago", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const WHERE = "Open Meta Business Suite, then Leads Center, to see their names and numbers.";

export function missedEmail(missed: FormLead[]): { subject: string; text: string } {
  const one = missed.length === 1;
  return {
    subject: `CALL NOW: ${missed.length} Facebook lead${one ? "" : "s"} not saved in our system`,
    text: [
      `Facebook has ${missed.length} form lead${one ? "" : "s"} from the last seven days that ${one ? "is" : "are"} not in our leads table. Our lead email and RoofLink handoff only run after a lead is saved, so don't count on either. Check RoofLink before adding anyone, in case ${one ? "it was" : "they were"} added by hand.`,
      "",
      WHERE,
      "",
      "Sent to Facebook (Central time):",
      ...missed.map((lead) => `- ${central(lead.at)} | ${lead.form.replace(/[\r\n]+/g, " ") || "Unnamed form"}`),
      "",
      "If this keeps happening, the Facebook connection needs fixing. Steps: docs/automation-setup.md, section 4.",
      "You get this again each day until the lead is saved or is more than seven days old. A new missed lead sends a new email.",
    ].join("\n"),
  };
}

export function blockedEmail(problem: string): { subject: string; text: string } {
  return {
    subject: "CHECK FACEBOOK LEADS: the missed lead check could not run",
    text: [
      "We could not check for missed Facebook leads. New form leads may not be reaching us either.",
      "",
      `Until this is fixed, look for new leads by hand every day. ${WHERE}`,
      "",
      `What went wrong: ${withHint(problem)}`,
    ].join("\n"),
  };
}

/** A short hiccup at Meta (timeout, server error, rate limit). It is logged, and emailed only if the 13:00 UTC run hits it too. */
export const isHiccup = (problem: string): boolean =>
  /too long|Could not reach|HTTP 5\d\d|code (?:1|2|4|17|32|613)\b/.test(problem);

export const emailNow = (problem: string, now: number): boolean => !isHiccup(problem) || new Date(now).getUTCHours() === 13;
