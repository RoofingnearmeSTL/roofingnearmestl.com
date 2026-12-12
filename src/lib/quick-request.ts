// Logic for the short "quick request" form (QuickRequest component). Since Dec 11 2026 (Mike) it matches the main form:
// service, name, street address + ZIP, phone (required), email and the best time/day (optional). Plain functions so the
// browser form and the tests use the same rules. The server (/api/lead, completion = "quick") checks ZIP and service
// again and still saves a lead without a street address (it says so in the lead note).
import { contactFieldError, stateFromZip } from "./contact-check";
import { IL_LEAD_SERVICES } from "./business";
import { ILLINOIS_ROOFING_NOTICE, isIllinoisRoofingRequest } from "./illinois-guard";
import { MO_ROOFING_SERVICES, NOT_SURE_SERVICE } from "./free-inspection";

export type QuickState = "" | "MO" | "IL";
export type QuickValues = { name: string; phone: string; zip: string; service: string; address: string; email: string };
export type QuickErrors = Partial<Record<keyof QuickValues, string>>;

/** The state the ZIP says (600xx-629xx Illinois, 630xx-658xx Missouri), else the page's default. */
export function quickState(zip: string, fallback: QuickState = ""): QuickState {
  return stateFromZip(zip.trim()) || fallback;
}

/** Illinois homes are offered exterior work only; Missouri (and a ZIP not known yet) gets roofing too. */
export function quickServices(state: QuickState): string[] {
  return state === "IL"
    ? [NOT_SURE_SERVICE, ...IL_LEAD_SERVICES]
    : [NOT_SURE_SERVICE, ...MO_ROOFING_SERVICES, ...IL_LEAD_SERVICES];
}

export function quickErrors(values: QuickValues): QuickErrors {
  const errors: QuickErrors = {};
  for (const field of ["name", "address", "zip", "phone"] as const) {
    const message = contactFieldError(field, values[field]);
    if (message) errors[field] = message;
  }
  // Email is optional; one that is given must still look like an email.
  if (values.email.trim()) {
    const message = contactFieldError("email", values.email);
    if (message) errors.email = message;
  }
  if (!values.service.trim()) errors.service = "Please choose what you need.";
  return errors;
}

/** The notice shown before sending when the choice is roofing for an Illinois home; the request is still accepted. */
export function quickNotice(state: QuickState, service: string, zip: string): string | null {
  return isIllinoisRoofingRequest({ service, zip: zip.trim(), state: state || undefined }) ? ILLINOIS_ROOFING_NOTICE : null;
}

export type QuickPayloadInput = QuickValues & {
  state: QuickState;
  city?: string;
  bestTime?: string;
  bestDay?: string;
  company?: string;
  formMs: number | null;
  attribution: Record<string, unknown>;
};

/** The body sent to /api/lead. completion = "quick" is what makes the server save it as a quick lead. */
export function quickPayload(input: QuickPayloadInput) {
  return {
    completion: "quick",
    form: "quick-request",
    name: input.name.trim(),
    phone: input.phone.trim(),
    address: input.address.trim(),
    ...(input.email.trim() ? { email: input.email.trim() } : {}),
    zip: input.zip.trim(),
    ...(input.bestTime ? { best_time: input.bestTime } : {}),
    ...(input.bestDay ? { best_day: input.bestDay } : {}),
    service_type: input.service,
    ...(input.state ? { property_state: input.state } : {}),
    ...(input.city ? { city: input.city } : {}),
    company: input.company ?? "",
    form_ms: input.formMs,
    ...input.attribution,
  };
}
