"use client";

import Link from "next/link";
import { useId, useRef, useState, useEffect } from "react";
import { attributionFields, useLandingUtm } from "@/components/lead-form";
import { PhoneLink } from "@/components/phone-link";
import { useFormTracking } from "@/lib/form-tracking";
import { reportLeadConversion } from "@/lib/lead-conversion";
import { BEST_DAYS, BEST_DAY_LABEL, BEST_TIMES, BEST_TIME_LABEL } from "@/lib/visit-preference";
import { quickErrors, quickNotice, quickPayload, quickServices, quickState, type QuickErrors, type QuickState } from "@/lib/quick-request";

type Result = { state: "MO" | "IL"; ilPending: boolean };
const msSince = (start: number | null) => (start ? Date.now() - start : null);

const TONES = {
  light: {
    label: "block text-base leading-snug font-bold text-black",
    input: "mt-1 w-full rounded-xl border border-zinc-300 bg-white px-4 py-3 text-base text-black placeholder:text-zinc-500 shadow-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20",
    invalid: " border-red-600 ring-2 ring-red-600/20",
    error: "mt-1 text-sm font-semibold text-red-700",
    hint: "text-sm leading-snug text-zinc-600",
    notice: "rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-black",
    failure: "rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-black",
    submit: "inline-flex w-full items-center justify-center rounded-full bg-brand-ink px-6 py-3 font-extrabold text-white shadow-md shadow-brand/20 hover:bg-brand-ink-dark disabled:opacity-50",
    card: "rounded-2xl border border-brand bg-white p-5 text-black",
    link: "font-bold text-brand-ink underline",
    heading: "text-xl font-extrabold text-black",
  },
  dark: {
    label: "block text-base leading-snug font-bold text-white",
    input: "mt-1 w-full rounded-xl border border-zinc-300 bg-white px-4 py-3 text-base text-black placeholder:text-zinc-500 outline-none focus:border-[#1CA3D8] focus:ring-2 focus:ring-[#1CA3D8]/40",
    invalid: " border-red-500 ring-2 ring-red-500/40",
    error: "mt-1 text-sm font-semibold text-red-300",
    hint: "text-sm leading-snug text-zinc-300",
    notice: "rounded-xl border border-amber-300/60 bg-amber-300/10 p-3 text-sm text-amber-100",
    failure: "rounded-xl border border-red-400 bg-red-500/10 p-3 text-sm text-white",
    submit: "inline-flex w-full items-center justify-center rounded-full bg-[#FFD400] px-6 py-3 font-extrabold text-black shadow-md hover:bg-[#FFE04D] disabled:opacity-60",
    card: "rounded-2xl border border-[#1CA3D8] bg-black p-5 text-white",
    link: "font-bold text-[#7FD3F2] underline",
    heading: "text-xl font-extrabold text-white",
  },
} as const;

/**
 * Short request (same boxes as the main form since Mike, Dec 11 2026): service, name, street address + ZIP and phone
 * are required; email and the best time/day are optional. It is saved as a "quick" lead. Step 2 (shown after saving) says it is received and offers
 * the full request form for anyone who wants to add details; that form is the existing ProjectRequest on
 * /free-inspection, which this component links to rather than copies.
 */
export function QuickRequest({ tone = "light", defaultState = "", defaultService = "", defaultCity = "", heading = "Get your free estimate" }: {
  tone?: keyof typeof TONES;
  defaultState?: QuickState;
  defaultService?: string;
  defaultCity?: string;
  heading?: string;
}) {
  const t = TONES[tone];
  const uid = useId();
  const id = (name: string) => `${uid}-${name}`;
  const utm = useLandingUtm();
  const shownAt = useRef<number | null>(null);
  useEffect(() => { shownAt.current = Date.now(); }, []);
  const resultRef = useRef<HTMLDivElement>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [zip, setZip] = useState("");
  const [address, setAddress] = useState("");
  const [email, setEmail] = useState("");
  const [bestTime, setBestTime] = useState("");
  const [bestDay, setBestDay] = useState("");
  const [service, setService] = useState(defaultService);
  const [errors, setErrors] = useState<QuickErrors>({});
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const tracking = useFormTracking(formRef, "quick_request", !!result);

  const state = quickState(zip, defaultState);
  const services = quickServices(state);
  const chosen = services.includes(service) ? service : "";
  const notice = quickNotice(state, chosen, zip);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const found = quickErrors({ name, phone, zip, address, email, service: chosen });
    setErrors(found);
    if (Object.keys(found).length > 0) {
      const order = ["service", "name", "address", "zip", "phone", "email"] as const;
      tracking.error("check", order.filter((k) => found[k]));
      document.getElementById(id(order.find((k) => found[k]) ?? "name"))?.focus();
      return;
    }
    setSending(true);
    setFailure("");
    const company = String(new FormData(event.currentTarget).get("company") ?? "");
    try {
      const res = await fetch("/api/lead", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(quickPayload({
          name, phone, zip, address, email, service: chosen, state, city: defaultCity, company, bestTime, bestDay,
          formMs: msSince(shownAt.current),
          attribution: attributionFields(utm),
        })),
      });
      const data: { ok?: boolean; ref?: string; area?: string; suspected?: boolean } = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error("not saved");
      const ilPending = data.area === "il-pending";
      tracking.saved();
      setResult({ state: data.area === "il" || ilPending ? "IL" : state === "IL" ? "IL" : "MO", ilPending });
      // One lead conversion per saved request. License-pending Illinois roofing and suspected bots are not ad
      // conversions. The contact details go to the Google tag only for enhanced conversions (hashed in the browser).
      reportLeadConversion(typeof data.ref === "string" ? data.ref : crypto.randomUUID(), ilPending || data.suspected === true, "Quick request", { phone, name, zip, email });
      requestAnimationFrame(() => resultRef.current?.focus());
    } catch {
      tracking.error("send_failed");
      setFailure("We couldn't send your request just now. Your answers are still filled in, so please try again.");
    } finally {
      setSending(false);
    }
  }

  if (result) {
    return (
      <div ref={resultRef} tabIndex={-1} role="status" className={t.card + " outline-none"}>
        <p className={t.heading}>Request received</p>
        <p className="mt-2 text-base">
          {result.ilPending
            ? "We'll call you, and we can help now with siding, gutters, soffit, fascia and other exterior work."
            : "We'll call you to talk through what you need."}
        </p>
        <p className="mt-2 text-base">Need us sooner? Call <PhoneLink state={result.state} className={t.link} />.</p>
        <p className="mt-4 text-base">
          Want to add more details now? <Link href="/free-inspection" className={t.link}>Open the full request form</Link> (optional).
        </p>
      </div>
    );
  }

  const optional = <span className="font-normal opacity-80">(optional)</span>;
  const field = (name_: keyof QuickErrors, label: React.ReactNode, input: React.ReactNode) => (
    <div>
      <label htmlFor={id(name_)} className={t.label}>{label}</label>
      {input}
      {errors[name_] && <p id={id(name_ + "-error")} className={t.error}>{errors[name_]}</p>}
    </div>
  );
  const aria = (n: keyof QuickErrors) => ({ "aria-invalid": errors[n] ? true : undefined, "aria-describedby": errors[n] ? id(n + "-error") : undefined });

  return (
    <form ref={formRef} onSubmit={submit} noValidate className="space-y-4" aria-label={heading}>
      <p className={t.heading}>{heading}</p>
      {field("service", "What do you need?", (
        <select id={id("service")} name="service" required value={chosen} onChange={(e) => setService(e.target.value)} className={t.input + (errors.service ? t.invalid : "")} {...aria("service")}>
          <option value="">Choose one</option>
          {services.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
      ))}
      {field("name", "Your name", <input id={id("name")} name="name" autoComplete="name" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} className={t.input + (errors.name ? t.invalid : "")} {...aria("name")} />)}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_8rem]">
        {field("address", "Property address", <input id={id("address")} name="address" autoComplete="street-address" required maxLength={200} placeholder="Street address" value={address} onChange={(e) => setAddress(e.target.value)} className={t.input + (errors.address ? t.invalid : "")} {...aria("address")} />)}
        {field("zip", "ZIP code", <input id={id("zip")} name="zip" inputMode="numeric" autoComplete="postal-code" maxLength={5} required value={zip} onChange={(e) => setZip(e.target.value.replace(/\D/g, ""))} className={t.input + (errors.zip ? t.invalid : "")} {...aria("zip")} />)}
      </div>
      {field("phone", "Phone number", <input id={id("phone")} name="phone" type="tel" inputMode="tel" autoComplete="tel" required maxLength={30} value={phone} onChange={(e) => setPhone(e.target.value)} className={t.input + (errors.phone ? t.invalid : "")} {...aria("phone")} />)}
      {field("email", <>Email {optional}</>, <input id={id("email")} name="email" type="email" inputMode="email" autoComplete="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} className={t.input + (errors.email ? t.invalid : "")} {...aria("email")} />)}
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label htmlFor={id("best_time")} className={t.label}>{BEST_TIME_LABEL} {optional}</label>
          <select id={id("best_time")} name="best_time" value={bestTime} onChange={(e) => setBestTime(e.target.value)} className={t.input}>
            <option value="">Choose one</option>
            {BEST_TIMES.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={id("best_day")} className={t.label}>{BEST_DAY_LABEL} {optional}</label>
          <select id={id("best_day")} name="best_day" value={bestDay} onChange={(e) => setBestDay(e.target.value)} className={t.input}>
            <option value="">Choose one</option>
            {BEST_DAYS.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        </div>
      </div>
      {notice && <p className={t.notice}>{notice}</p>}
      {/* Spam trap: invisible to people; a value means a bot (the server saves nothing and answers like a success). */}
      <input name="company" tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[9999px] h-px w-px opacity-0" />
      {failure && <p role="alert" className={t.failure}>{failure}</p>}
      <button type="submit" disabled={sending} className={t.submit}>{sending ? "Sending..." : "Request my free estimate"}</button>
      <p className={t.hint}>Service, name, address, ZIP and phone are required. You can add more details afterwards if you like.</p>
    </form>
  );
}
