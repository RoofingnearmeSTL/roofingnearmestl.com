"use client";

import { useEffect, useMemo, useRef, type RefObject } from "react";

// Where people stop on our forms and pages (GA4 only, never an ad conversion):
// - form_seen: the form came into view (once per form and page view)
// - form_error: Send was pressed but boxes need fixing (reason "check"), or the request could not be saved ("send_failed")
// - form_left: someone touched the form and left or switched away before it was saved; last_field is where they stopped
// - scroll_depth: 25, 50 or 75 percent of the page
// GA4 already reports form_start by itself, and generate_lead is the saved request (lead-conversion.ts).
// PRIVACY: only our own box names from FIELDS are ever sent, never what anyone typed or picked.

const FIELDS = new Set([
  "property_state", "service", "name", "phone", "email", "address", "zip", "city", "emergency", "urgent", "best_time",
  "best_day", "roof_size", "roof_material", "roof_pitch", "roof_age", "issue_type", "details",
]);
/** The project request form keeps short names for these errors; report them under the box's own name. */
const ALIASES: Record<string, string> = { state: "property_state", size: "roof_size", material: "roof_material", pitch: "roof_pitch" };

export type TrackedForm = "project_request" | "quick_request";
type EventName = "form_seen" | "form_error" | "form_left" | "scroll_depth";
type TagWindow = Window & { gtag?: (command: "event", name: string, parameters: Record<string, unknown>) => void };

/** One of our box names, or "" for anything else (the spam trap, an unnamed control). */
export function fieldName(name: string | null | undefined): string {
  const known = ALIASES[name ?? ""] ?? name ?? "";
  return FIELDS.has(known) ? known : "";
}

/** The box names that need fixing, in page order, as one short comma list (GA4 keeps 100 characters). */
export const errorFields = (names: string[]): string => names.map(fieldName).filter(Boolean).join(",").slice(0, 100);

/** The 25/50/75 marks reached so far. A page that needs no scrolling has none. */
export function scrollMarks(scrollY: number, viewport: number, pageHeight: number): number[] {
  if (pageHeight <= viewport) return [];
  const percent = ((scrollY + viewport) / pageHeight) * 100;
  return [25, 50, 75].filter((mark) => percent >= mark);
}

/** Sends one GA4 event. The Google tag loads after the page does, so an early event waits up to 10 seconds for it. */
export function sendEvent(name: EventName, parameters: Record<string, string | number>): void {
  const ga4 = process.env.NEXT_PUBLIC_GA4_ID;
  const body = { ...parameters, page_path: window.location.pathname, ...(ga4 ? { send_to: ga4 } : {}), transport_type: "beacon" };
  let tries = 0;
  const attempt = () => {
    try {
      const w = window as TagWindow;
      if (!w.gtag) return false;
      w.gtag("event", name, body);
    } catch {
      // Analytics must never break the page.
    }
    return true;
  };
  if (attempt()) return;
  const timer = setInterval(() => { if (attempt() || ++tries >= 40) clearInterval(timer); }, 250);
}

/** Reports form_seen and form_left for one form; the form calls error() and saved() itself. */
export function useFormTracking(ref: RefObject<HTMLFormElement | null>, formName: TrackedForm, finished: boolean) {
  const progress = useRef({ last: "", seen: false, done: false });
  useEffect(() => {
    const form = ref.current;
    const p = progress.current;
    if (finished || !form) return;
    const onFocus = (e: Event) => { p.last = fieldName((e.target as Element | null)?.getAttribute?.("name")) || p.last; };
    const left = () => {
      if (p.done || !p.last) return;
      p.done = true;
      sendEvent("form_left", { form_name: formName, last_field: p.last });
    };
    const onHide = () => { if (document.visibilityState === "hidden") left(); };
    // Counted once the top of the form is clearly on screen, not just touching the bottom edge.
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => {
      if (p.seen || !entries.some((entry) => entry.isIntersecting)) return;
      p.seen = true;
      observer?.disconnect();
      sendEvent("form_seen", { form_name: formName });
    }, { rootMargin: "0px 0px -20% 0px" });
    observer?.observe(form);
    form.addEventListener("focusin", onFocus);
    form.addEventListener("change", onFocus);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      observer?.disconnect();
      form.removeEventListener("focusin", onFocus);
      form.removeEventListener("change", onFocus);
      document.removeEventListener("visibilitychange", onHide);
      left(); // moved to another page of the site
    };
  }, [ref, formName, finished]);
  return useMemo(() => ({
    error: (reason: "check" | "send_failed", names: string[] = []) =>
      sendEvent("form_error", { form_name: formName, reason, ...(names.length ? { fields: errorFields(names) } : {}) }),
    saved: () => { progress.current.done = true; },
  }), [formName]);
}

/** Reports 25, 50 and 75 percent once per page view. */
export function useScrollDepth(pathname: string | null, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const sent = new Set<number>();
    const onScroll = () => {
      for (const mark of scrollMarks(window.scrollY, window.innerHeight, document.documentElement.scrollHeight)) {
        if (sent.has(mark)) continue;
        sent.add(mark);
        sendEvent("scroll_depth", { percent: mark });
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [pathname, enabled]);
}
