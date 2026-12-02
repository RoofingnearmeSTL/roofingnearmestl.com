// Phone numbers as the browser tracking code sees them. Pure functions plus one tiny in-memory store (a 30-second
// "already counted" window per phone line), so a double tap or a re-render never counts one call twice.
// The numbers themselves come only from business.ts (PHONES): nothing here invents or swaps a number.
import { PHONES, type State } from "./business";

export type PhoneState = State;

const last10 = (value: string) => {
  const digits = value.replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : "";
};

/** "tel:+13142027663" (or any formatting of a site number) -> "MO"; any other number -> null. */
export function phoneStateFromHref(href: string): PhoneState | null {
  if (!/^tel:/i.test(href)) return null;
  const digits = last10(href);
  if (!digits) return null;
  for (const state of Object.keys(PHONES) as PhoneState[]) {
    if (last10(PHONES[state].e164) === digits) return state;
  }
  return null;
}

export const phoneFor = (state: PhoneState) => PHONES[state];

/** One call conversion per phone line per window. */
export const CALL_DEDUPE_MS = 30_000;
const lastCounted = new Map<PhoneState, number>();

/** True the first time a line is tapped inside the window (and records it); false for the repeats. */
export function claimCallConversion(state: PhoneState, now: number = Date.now()): boolean {
  const previous = lastCounted.get(state);
  if (previous !== undefined && now - previous < CALL_DEDUPE_MS) return false;
  lastCounted.set(state, now);
  return true;
}

export function resetPhoneStore(): void {
  lastCounted.clear();
}
