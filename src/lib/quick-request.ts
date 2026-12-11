// Shared browser validation and payload for QuickRequest. The API also accepts older requests without an address.
import { contactFieldError, stateFromZip } from "./contact-check";
import { IL_LEAD_SERVICES } from "./business";
import { ILLINOIS_ROOFING_NOTICE, isIllinoisRoofingRequest } from "./illinois-guard";
import { MO_ROOFING_SERVICES, NOT_SURE_SERVICE } from "./free-inspection";

export type QuickState = "" | "MO" | "IL";
export type QuickValues = { service: string; name: string; address: string; zip: string; phone: string; email: string };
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
  if (!values.service.trim()) errors.service = "Please choose what you need.";
  for (const field of ["name", "address", "zip", "phone"] as const) {
    const message = contactFieldError(field, values[field]);
    if (message) errors[field] = message;
  }
  if (values.email.trim()) {
    const message = contactFieldError("email", values.email);
    if (message) errors.email = message;
  }
  return errors;
}

/** The notice shown before sending when the choice is roofing for an Illinois home; the request is still accepted. */
export function quickNotice(state: QuickState, service: string, zip: string): string | null {
  return isIllinoisRoofingRequest({ service, zip: zip.trim(), state: state || undefined }) ? ILLINOIS_ROOFING_NOTICE : null;
}

export type QuickPayloadInput = QuickValues & {
  state: QuickState;
  city?: string;
  company?: string;
  bestTime?: string;
  bestDay?: string;
  formMs: number | null;
  attribution: Record<string, unknown>;
};

/** The body sent to /api/lead. completion = "quick" is what makes the server save it as a quick lead. */
export function quickPayload(input: QuickPayloadInput) {
  return {
    completion: "quick",
    form: "quick-request",
    name: input.name.trim(),
    address: input.address.trim(),
    email: input.email.trim(),
    best_time: input.bestTime ?? "",
    best_day: input.bestDay ?? "",
    phone: input.phone.trim(),
    zip: input.zip.trim(),
    service_type: input.service,
    ...(input.state ? { property_state: input.state } : {}),
    ...(input.city ? { city: input.city } : {}),
    company: input.company ?? "",
    form_ms: input.formMs,
    ...input.attribution,
  };
}
