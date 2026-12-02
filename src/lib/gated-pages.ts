// Pages that exist only after Mike answers (WP-I): meet-the-crew (JB-006), claim denied (JB-001), yearly check-up plan (TS-001).
// Each route calls notFound() while its fact is unset, so it returns 404 and stays out of the sitemap
// (the sitemap should add liveGatedPaths(); see integrator notes). Wording is verified wording only; Mike's own text comes from facts.
import { SITE_FACTS, hasFact, type FactKey, type SiteFacts } from "./facts";
import { BRAND_PROMISE, PHONES, SERVICE_AREA_LINE } from "./business";
import { EMERGENCY, crewMembers, factText, fitTitle, type Section } from "./content-blocks";

export type InfoPage = {
  path: string;
  title: string;
  description: string;
  h1: string;
  intro: string;
  sections: Section[];
  faqs: [string, string][];
};

export const GATED: { path: string; fact: FactKey }[] = [
  { path: "/meet-the-crew", fact: "crew" },
  { path: "/insurance-claim-denied", fact: "claim_denied_page_approved" },
  { path: "/check-up-plan", fact: "checkup_plan" },
];

/** Paths of gated pages that are live right now (fact set and safe to show). Empty today. */
export function liveGatedPaths(facts: SiteFacts = SITE_FACTS): string[] {
  return GATED.filter((g) => (g.fact === "crew" ? crewMembers(facts).length > 0 : g.fact === "checkup_plan" ? factText("checkup_plan", facts) !== null : hasFact(g.fact, facts))).map((g) => g.path);
}

export function crewPage(facts: SiteFacts = SITE_FACTS): InfoPage | null {
  if (crewMembers(facts).length === 0) return null;
  return {
    path: "/meet-the-crew",
    title: fitTitle("Meet the Crew | RoofingnearmeSTL"),
    description: "Meet the people behind RoofingnearmeSTL: a local crew based in Waterloo, IL, serving the St. Louis Metro.",
    h1: "Meet the Crew Behind RoofingnearmeSTL",
    intro: BRAND_PROMISE,
    sections: [],
    faqs: [],
  };
}

export function claimDeniedPage(facts: SiteFacts = SITE_FACTS): InfoPage | null {
  if (!hasFact("claim_denied_page_approved", facts)) return null;
  return {
    path: "/insurance-claim-denied",
    title: fitTitle("Insurance Denied Your Roof Claim? | RoofingnearmeSTL"),
    description: "Roof claim denied in Missouri? We document the damage with a free photo report you can share with your insurer. We don't negotiate claims.",
    h1: "Insurance Denied Your Roof Claim in Missouri?",
    intro: "A denial isn't always the end of the conversation, but we want to be straight about what we do. We're roofing contractors, not public adjusters, so we don't negotiate claims. What we do is document your roof with photos.",
    sections: [
      {
        heading: "What we do, and what we don't",
        body: "We don't negotiate claims, interpret your policy or decide coverage. Those decisions belong to you, your insurer and the adjuster. What we provide is the documentation:",
        bullets: [
          "An inspection and photos of every slope",
          "Shingle identification: brand, style and approximate age",
          "The hail, wind or other damage we find, marked on the photos",
          "Repair vs Replace options in plain words",
          "A Free Photo-Documented Report that's yours to keep and share with your carrier if you choose",
        ],
      },
      {
        heading: "Steps to take after a denial",
        body: "A simple order that protects you:",
        bullets: [
          "Read the denial letter and note the reason it gives",
          "If the reason isn't clear, ask your insurance company to explain it in writing",
          "Get a photo-documented inspection so you know what damage actually exists",
          "Share the report with your carrier if you'd like a second look",
          `If water is coming in, protect the home now: we offer ${EMERGENCY} tarping in Missouri, ${PHONES.MO.display}`,
        ],
      },
      {
        heading: "Good to know",
        body: "This is general information, not insurance or legal advice. Your policy, your insurer and the adjuster's findings decide what's paid. A photo report doesn't change a denial by itself, and we can't promise a different outcome. Roofing is offered in Missouri.",
      },
    ],
    faqs: [
      ["Can you fight the denial for me?", "No. We're roofing contractors, not public adjusters, so we don't negotiate claims on your behalf."],
      ["Do I have to hire you after the report?", "No. The Free Photo-Documented Report is yours to keep, whether you hire us, get other quotes, or share it with your insurance carrier."],
      ["What if the roof needs work anyway?", "We can repair or replace roofs in Missouri, and our work is backed by a 10-Year Workmanship Warranty. You decide after you've seen the photos."],
    ],
  };
}

export function checkupPlanPage(facts: SiteFacts = SITE_FACTS): InfoPage | null {
  const plan = factText("checkup_plan", facts);
  if (!plan) return null;
  return {
    path: "/check-up-plan",
    title: fitTitle("Yearly Gutter & Roof Check-Up Plan | RoofingnearmeSTL"),
    description: "A yearly gutter and roof check-up plan from a local crew based in Waterloo, IL. Roofing in Missouri; gutters in Missouri and Illinois.",
    h1: "Yearly Gutter & Roof Check-Up Plan",
    intro: "A once-a-year look at the parts of your home that keep water out, from the crew that would fix them.",
    sections: [
      { heading: "What the plan includes", body: plan },
      { heading: "Where it's offered", body: SERVICE_AREA_LINE },
    ],
    faqs: [["How do I sign up?", `Call Missouri ${PHONES.MO.display} or Illinois ${PHONES.IL.display}, or request a free inspection online and ask about the plan.`]],
  };
}
