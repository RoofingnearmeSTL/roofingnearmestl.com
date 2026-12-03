import type { AnchorHTMLAttributes, ReactNode } from "react";
import { PHONES, type State } from "@/lib/business";

/**
 * Every phone link on the site. It renders a plain tel: link for one of the two business lines (PHONES in
 * business.ts), so it works with JavaScript off. Call conversions and the click_to_call event are reported by the
 * one click listener in google-ads.tsx, which recognises the number, so no page has to wire tracking by hand.
 * With no children it shows the number itself.
 */
export function PhoneLink({ state, children, ...rest }: { state: State; children?: ReactNode } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  const phone = PHONES[state];
  return <a {...rest} href={phone.href} data-phone-state={state}>{children ?? phone.display}</a>;
}
