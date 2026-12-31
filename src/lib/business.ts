// Owner-confirmed business facts used across the site. No imports, so any file can use it.
//
// BUSINESS RULES (do not break):
// - Missouri: roofing + siding + gutters + soffit/fascia.
// - Illinois: siding + gutters + soffit/fascia ONLY. No roofing services, prices, inspections or tarping
//   are offered or advertised for Illinois until the Illinois roofing license, and no "coming soon" or license-promise
//   wording (Mike, Dec 1 2026; see AGENTS.md section 1).

export type State = "IL" | "MO";

/** The name people see and read everywhere: the DBA, never "LLC" (Mike, Dec 30 2026). */
export const BUSINESS_NAME = "RoofingnearmeSTL";
/** Legal name, for the business data search engines read. Never shown on a page, email or report. */
export const LEGAL_NAME = "RoofingnearmeSTL LLC";

export const PHONES: Record<State, { display: string; href: string; e164: string; label: string }> = {
  IL: { display: "618-612-5192", href: "tel:+16186125192", e164: "+1-618-612-5192", label: "Illinois: 618-612-5192" },
  MO: { display: "314-202-7663", href: "tel:+13142027663", e164: "+1-314-202-7663", label: "Missouri: 314-202-7663" },
};

/** States where roofing is offered. */
export const ROOFING_STATES: readonly State[] = ["MO"];
export const offersRoofing = (state: State) => ROOFING_STATES.includes(state);

/** Lead form choices offered in Illinois (exterior only; trade list confirmed by the owner Oct 29, 2026). */
export const IL_LEAD_SERVICES = [
  "Siding", "Siding Repair", "Gutters / Downspouts", "Gutter Cleaning", "Gutter Guards", "Soffit & Fascia",
  "Trim Wraps", "Porch & Patio Decks", "House & Siding Soft Wash", "Gable & Wall Vents", "Christmas Lights",
];

/**
 * Exterior trades as shown on pages. Illinois limits until the IL roofing license (225 ILCS 335): decks are
 * porch/patio decks (never roof decking), soft washing is siding and the house (never the roof), and ventilation
 * work is gable and wall vents only (no vents cut into the roof).
 */
export const EXTERIOR_SERVICE_BULLETS = [
  "Siding repair and replacement",
  "Gutters and downspouts: new, repaired or re-routed, plus gutter cleaning and gutter guards",
  "Soffit and fascia repair and replacement",
  "Aluminum trim wraps for windows, doors, garage doors and porch beams",
  "Porch and patio decks",
  "House and siding soft washing",
  "Attic ventilation correction with gable and wall vents, checked with the Lomanco ventilation calculator",
  "Christmas light installation",
  "Storm damage to siding, gutters and trim, documented with photos",
];

// Certificate of liability insurance (ACORD 25) dated 03/17/2026. Workers' compensation is NOT listed on it,
// so the site does not claim workers' comp until a certificate for it is provided.
export const INSURANCE = {
  insured: BUSINESS_NAME,
  carrier: "Sutton Specialty Insurance Company",
  type: "Commercial general liability (occurrence)",
  eachOccurrence: 1_000_000,
  generalAggregate: 2_000_000,
  productsCompletedOps: 1_000_000,
  personalAdvertisingInjury: 1_000_000,
  damageToRentedPremises: 50_000,
  medicalExpense: 5_000,
  effective: "March 17, 2026",
  expires: "March 17, 2027",
};
export const INSURANCE_SHORT = "Fully Insured: $1M/$2M General Liability";
export const INSURANCE_SENTENCE = "Fully insured with general liability coverage of $1,000,000 per occurrence and $2,000,000 aggregate";

/**
 * Mike's brand line, confirmed true by Mike in chat on Nov 15 2026 ("Born & Raised in St. Louis" and
 * "No waiting, no runarounds"). Use these exact words; no timed promise is added to them.
 */
export const BRAND_ORIGIN = "Born & raised in St. Louis.";
export const BRAND_PROMISE = `${BRAND_ORIGIN} Straightforward answers, great communication, no waiting, no runarounds.`;

/** The one service-area line, near the form on pages that serve both states (Mike, Dec 1 2026). */
export const SERVICE_AREA_LINE = "Roofing in Missouri. Siding, gutters, soffit, fascia, and window wraps in Missouri and Illinois.";
