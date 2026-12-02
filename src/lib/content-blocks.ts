// Reusable content blocks for the service pages (WP-I): warranty, repair-or-replace questions, emergency and
// insurance-inspection coverage, "when the estimate arrives", and the blocks that stay hidden until Mike supplies a fact.
//
// Rules this file keeps (AGENTS.md sections 1-3, automation plan section 1):
// - Only verified wording. Nothing here invents a price, discount, time, guarantee or review count.
// - Fact blocks render nothing until the fact is set in src/lib/facts.ts AND its wording passes lintContent
//   (no written prices, no outside links, no Illinois roofing, no never-claim wording). A fact that fails is skipped,
//   never shown, and factProblems() says why so the cockpit can ask Mike to reword it. Fail closed.
// - Roofing blocks are for Missouri roofing pages only; nothing in this file is added to an Illinois page.
import { SITE_FACTS, hasFact, type FactKey, type SiteFacts } from "./facts";
import { lintContent, type LintOptions } from "./content-lint";
import { PHONES } from "./business";
import { ESTIMATE_OFFER_TEXT } from "./estimate-offer";

export type Section = { heading: string; body: string; bullets?: string[] };

// ---------- 24/7 wording ----------
// AGENTS.md verifies "24/7 emergency roof repair and tarping (Missouri)". Mike was asked (Growth Plan v4 question 3) whether he
// still covers calls around the clock. covers_24_7 null = keep the verified wording; false = say "emergency" with no hours.
export const coversAllHours = (facts: SiteFacts = SITE_FACTS): boolean => facts.covers_24_7 !== false;
/** "24/7 emergency" while verified, plain "emergency" if Mike says he no longer covers it. */
export const emergencyPhrase = (facts: SiteFacts = SITE_FACTS): string => (coversAllHours(facts) ? "24/7 emergency" : "emergency");
export const EMERGENCY = emergencyPhrase();
/** "emergency tarping is available 24/7" / "emergency tarping is available". */
export const emergencyAvailable = (facts: SiteFacts = SITE_FACTS): string => `emergency tarping is available${coversAllHours(facts) ? " 24/7" : ""}`;

// ---------- title length (GP-13) ----------
export const MAX_TITLE = 60;
export const BRAND_SUFFIX = " | RoofingnearmeSTL";
/** A title over 60 characters loses its brand suffix first (the page keeps the words people search for); `short` is the last resort. */
export function fitTitle(title: string, short?: string): string {
  if (title.length <= MAX_TITLE) return title;
  const noBrand = title.endsWith(BRAND_SUFFIX) ? title.slice(0, -BRAND_SUFFIX.length) : title;
  if (noBrand.length <= MAX_TITLE) return noBrand;
  return short && short.length <= MAX_TITLE ? short : noBrand;
}

// ---------- fact gating ----------
const FACT_LINT: Partial<Record<FactKey, LintOptions>> = {
  senior_discount: { allow: ["discount"] },
  veteran_discount: { allow: ["discount"] },
  repair_coupon: { allow: ["discount", "coupon"] },
};
const MAX_FACT_CHARS = 700;
// Reg Z / Truth in Lending trigger terms: a payment amount, a number of payments, a finance charge or a down payment. If any shows,
// the wording must also carry the repayment term and the APR, or it is not shown.
const TRIGGER = /\bper month\b|\/\s?mo\b|\bmonthly\b|down\s+payment|\bpayments?\s+of\b|\b\d+\s*(?:-|\s)?(?:months?|years?|yrs?)\b|\bfinance charge\b|\d\s*%/i;
const HAS_APR = /\bAPR\b|annual percentage rate/i;
const HAS_TERM = /\b\d+\s*(?:-|\s)?(?:months?|years?|yrs?)\b|\bterms?\b/i;
const HAS_DOWN = /down\s+payment/i;

const clean = (v: string) => v.replace(/\s+/g, " ").trim();

/** Why a set fact text cannot be shown, or [] when it can. Pure. */
export function factTextProblems(key: FactKey, value: unknown): string[] {
  if (typeof value !== "string" || value.trim() === "") return [];
  const text = clean(value);
  const problems: string[] = [];
  if (text.length > MAX_FACT_CHARS) problems.push(`longer than ${MAX_FACT_CHARS} characters`);
  if (/[<>]/.test(text)) problems.push("contains markup");
  const lint = lintContent(text, FACT_LINT[key] ?? {});
  problems.push(...lint.errors);
  if (key === "financing_terms" && TRIGGER.test(text)) {
    const missing = [!HAS_APR.test(text) && "APR", !HAS_TERM.test(text) && "repayment term"].filter(Boolean);
    if (missing.length) problems.push(`financing trigger terms need the full disclosure next to them (missing: ${missing.join(", ")})`);
    if (/down\s+payment/i.test(text) && !HAS_DOWN.test(text)) problems.push("down payment disclosure missing");
  }
  return problems;
}

/** The wording of a text fact if it is set and safe, else null. */
export function factText(key: FactKey, facts: SiteFacts = SITE_FACTS): string | null {
  const value = facts[key];
  if (!hasFact(key, facts) || typeof value !== "string") return null;
  return factTextProblems(key, value).length === 0 ? clean(value) : null;
}

export type CrewMember = { name: string; role: string; bio?: string; photo?: string };
/** Only photos Mike's team uploads to public/crew/ are shown (no outside URLs, no paths that climb). */
export const CREW_PHOTO = /^\/crew\/[a-z0-9][a-z0-9-]{0,60}\.(?:jpg|jpeg|png|webp)$/;

/** Crew members that are safe to publish. A member whose name or role fails the lint is dropped; a bad bio or photo is dropped alone. */
export function crewMembers(facts: SiteFacts = SITE_FACTS): CrewMember[] {
  if (!hasFact("crew", facts) || !Array.isArray(facts.crew)) return [];
  const out: CrewMember[] = [];
  for (const m of facts.crew) {
    const name = typeof m?.name === "string" ? clean(m.name) : "";
    const role = typeof m?.role === "string" ? clean(m.role) : "";
    if (!name || !role || name.length > 80 || role.length > 120) continue;
    if (!lintContent(`${name} ${role}`).ok || /[<>]/.test(name + role)) continue;
    const member: CrewMember = { name, role };
    const bio = typeof m.bio === "string" ? clean(m.bio) : "";
    if (bio && bio.length <= 500 && !/[<>]/.test(bio) && lintContent(bio).ok) member.bio = bio;
    if (typeof m.photo === "string" && CREW_PHOTO.test(m.photo)) member.photo = m.photo;
    out.push(member);
  }
  return out;
}

/** Every fact that is set but not shown, with the reason. The cockpit and the weekly report can show this to Mike. */
export function factProblems(facts: SiteFacts = SITE_FACTS): Partial<Record<FactKey, string[]>> {
  const out: Partial<Record<FactKey, string[]>> = {};
  for (const key of ["senior_discount", "veteran_discount", "repair_coupon", "checkup_plan", "financing_terms", "typical_install_time", "estimate_turnaround"] as FactKey[]) {
    const p = factTextProblems(key, facts[key]);
    if (p.length) out[key] = p;
  }
  if (hasFact("crew", facts) && Array.isArray(facts.crew) && crewMembers(facts).length < facts.crew.length) out.crew = ["one or more crew entries were dropped (name, role, bio or photo path failed the checks)"];
  return out;
}

// ---------- always-on blocks (verified wording only) ----------
export const warrantyBlock: Section = {
  heading: "Our 10-Year Workmanship Warranty",
  body: "Our work is backed by a 10-Year Workmanship Warranty, and the manufacturer's warranty applies to the shingles and materials we install. Workmanship is how the roof is put on; the manufacturer stands behind the product itself.",
  bullets: [
    "10-Year Workmanship Warranty on our installation work",
    "Manufacturer warranty on the materials we install (Owens Corning, CertainTeed, TAMKO and IKO)",
    "Ask how it applies to your roof during your free inspection",
  ],
};

/** The three questions from page 6 of the sample report (Mike: keep its wording). */
export const repairOrReplaceBlock: Section = {
  heading: "Repair or replace? Three questions we answer with photos",
  body: "If your roof has plenty of life left, a repair is usually the smart move. Before we recommend either one, we check three things:",
  bullets: [
    "Does it match? Size, exposure, thickness and color next to the existing shingle",
    "Can you still get it? Whether that shingle, or one that works with it, is available",
    "Can it be repaired? Whether nearby shingles can be lifted and sealed again without more damage",
    "A repair may be the right answer. Photos show why.",
  ],
};

/** GP-14: emergency coverage lives inside /roof-repair (no new page). */
export function emergencyRepairBlock(facts: SiteFacts = SITE_FACTS): Section {
  return {
    heading: "Emergency roof repair and tarping",
    body: `Water coming in? Call ${PHONES.MO.display}. We offer ${emergencyPhrase(facts)} roof repair and tarping across the St. Louis area in Missouri, so the opening is covered until a permanent repair can be made.`,
    bullets: [
      "A tarp over the damaged area to stop more water getting in",
      "Photos of the damage before and after, yours to keep",
      "A permanent repair, or honest options if the damage is wider than it looks",
    ],
  };
}

/** GP-14: insurance-inspection coverage inside /roof-repair. No coverage promises (AGENTS.md section 2, lint rules). */
export const repairInsuranceBlock: Section = {
  heading: "Storm damage or an insurance claim?",
  body: "If hail or wind caused the damage, our inspection documents it with photos you can share with your insurance carrier. We're roofing contractors, not public adjusters, so we don't negotiate claims or decide coverage. Your policy and your insurer do.",
};

/** GP-14: what an insurance inspection documents, inside /storm-damage-insurance. */
export const insuranceInspectionBlock: Section = {
  heading: "Before you file: what an insurance inspection documents",
  body: "A photo-documented inspection shows what damage actually exists, so you can decide whether to file with facts in hand:",
  bullets: [
    "Photos of every slope, with the damage we find marked",
    "Shingle identification: brand, style and approximate age",
    "Hail bruising, creased or missing shingles, and damage to vents, flashing, gutters and siding",
    "Repair vs Replace options in plain words",
    "A report that's yours to keep, whether or not you hire us",
  ],
};

export const insuranceLimitsBlock: Section = {
  heading: "What the report does not do",
  body: "It is a construction report. It does not interpret an insurance policy or decide coverage. Those decisions belong to your insurer, and we can't promise what a claim will pay.",
};

/**
 * WW-001: when the estimate arrives. Only wording already on the site (business-hours callback, estimate shown right after a
 * Missouri roof replacement request, written estimate after the photo look). A time is added only when Mike sets estimate_turnaround.
 */
export function estimateArrivesBlock(kind: "roofing" | "exterior", facts: SiteFacts = SITE_FACTS): Section {
  const turnaround = factText("estimate_turnaround", facts);
  const callback = "During business hours, we call as soon as your request comes in.";
  const body = kind === "roofing"
    ? `${ESTIMATE_OFFER_TEXT} ${callback} After the free inspection you get the photos, honest options and a written estimate.${turnaround ? ` ${turnaround}` : ""}`
    : `${callback} After we photograph the work you get the photos, honest options and a written estimate.${turnaround ? ` ${turnaround}` : ""}`;
  return { heading: "When your estimate arrives", body };
}

export function estimateArrivesFaq(kind: "roofing" | "exterior", facts: SiteFacts = SITE_FACTS): [string, string] {
  return ["When will I get my estimate?", estimateArrivesBlock(kind, facts).body];
}

// ---------- fact-gated blocks (render nothing until Mike answers) ----------
const SLUG_BLOCKS = {
  discounts: ["roof-replacement", "roof-repair"],
  coupon: ["roof-repair"],
  installTime: ["roof-replacement"],
  financing: ["roof-replacement", "siding", "gutters-downspouts", "soffit-fascia"],
} as const;

/** Sections for a core service page that depend on a fact. Empty array while every fact is unset (today). */
export function factBlocks(slug: string, facts: SiteFacts = SITE_FACTS): Section[] {
  const out: Section[] = [];
  const has = (list: readonly string[]) => list.includes(slug);
  if (has(SLUG_BLOCKS.discounts)) {
    const senior = factText("senior_discount", facts);
    const veteran = factText("veteran_discount", facts);
    const bullets = [senior && `Seniors: ${senior}`, veteran && `Veterans: ${veteran}`].filter((x): x is string => Boolean(x));
    if (bullets.length) out.push({ heading: bullets.length === 2 ? "Senior and veteran discounts" : senior ? "Senior discount" : "Veteran discount", body: "Ask about it when you request your free inspection.", bullets });
  }
  if (has(SLUG_BLOCKS.coupon)) {
    const coupon = factText("repair_coupon", facts);
    if (coupon) out.push({ heading: "Roof repair offer", body: coupon });
  }
  if (has(SLUG_BLOCKS.installTime)) {
    const time = factText("typical_install_time", facts);
    if (time) out.push({ heading: "How long a roof replacement takes", body: time });
  }
  if (has(SLUG_BLOCKS.financing)) {
    const terms = factText("financing_terms", facts);
    if (terms) out.push({ heading: "Financing terms", body: terms });
  }
  return out;
}
