// Browser only. Reports a tap on a site phone number: always the plain "click_to_call" analytics event, and, when a
// Google Ads "Calls from your website" destination is set for that phone line, one conversion in "callback" mode:
// the tap is held for a moment, the conversion is sent with event_callback, and the call starts from the callback
// (or after a short timeout if the tag is slow or blocked), so the conversion is never lost to the dialer opening.
// Pure and injectable so it can be tested without a browser. It never throws: analytics must not break a phone link.
import { ADS_CALL_SEND_TO } from "./tracking";
import { claimCallConversion, phoneStateFromHref, type PhoneState } from "./phone-store";

export type CallWindow = {
  gtag?: (command: "event", name: string, parameters: Record<string, unknown>) => void;
};

export type CallTapInput = {
  href: string;
  pagePath: string;
  w: CallWindow;
  /** Ctrl/Cmd/Shift/Alt/middle click: leave the browser alone. */
  modified?: boolean;
  /** Starts the call (window.location.href = href in the browser). */
  navigate: (href: string) => void;
  sendTo?: Record<PhoneState, string>;
  now?: number;
  timeoutMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
};

/** How long a held tap waits for the Google tag before the call starts anyway. */
export const CALL_CALLBACK_TIMEOUT_MS = 1000;

/**
 * Returns { prevented: true } when the caller must call event.preventDefault() (the call is started by the callback).
 * Returns { prevented: false } in every other case, including "no destination set" and "tag blocked": the browser then
 * follows the tel: link by itself.
 */
export function reportPhoneTap(input: CallTapInput): { prevented: boolean; state: PhoneState | null } {
  const state = phoneStateFromHref(input.href);
  try {
    const phone = input.href.replace(/^tel:/i, "");
    input.w.gtag?.("event", "click_to_call", { phone_number: phone, page_path: input.pagePath });
    const sendTo = (input.sendTo ?? ADS_CALL_SEND_TO)[state ?? "MO"];
    if (!state || !sendTo || !input.w.gtag || input.modified) return { prevented: false, state };
    if (!claimCallConversion(state, input.now)) return { prevented: false, state };
    let started = false;
    const go = () => {
      if (started) return;
      started = true;
      input.navigate(input.href);
    };
    input.w.gtag("event", "conversion", { send_to: sendTo, event_callback: go });
    (input.setTimer ?? setTimeout)(go, input.timeoutMs ?? CALL_CALLBACK_TIMEOUT_MS);
    return { prevented: true, state };
  } catch {
    return { prevented: false, state };
  }
}
