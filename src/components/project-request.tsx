"use client";

// The site's project request form (Mike's brief Nov 14 2026; sitewide Nov 15 2026): property state and service first,
// then (Missouri roof replacement only) the rough-estimate inputs, then contact details. Prices appear only after the
// request is saved, and only from the server's answer. Same endpoint, checks, attribution, spam trap and lead delivery
// as before. Used on the homepage, every service and city page, the roof cost guide and /free-inspection.
// Fields (Mike, Dec 11 2026, replacing the Dec 1 two-step layout): state and service, then name, property address
// (street + ZIP), phone and email, all shown. Required: service, name, address, ZIP, phone. Email is shown but optional.
// The rough-estimate settings (Missouri roof replacement only) come below the address and contact boxes. City, issue,
// roof age and notes stay in an optional section.
import Link from "next/link";
import { Component, createContext, createRef, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { attributionFields, useLandingUtm } from "@/components/lead-form";
import { contactFieldError, suggestEmail, type ContactField } from "@/lib/contact-check";
import { ILLINOIS_ROOFING_NOTICE, isIllinoisRoofingRequest } from "@/lib/illinois-guard";
import { PHONES, SERVICE_AREA_LINE } from "@/lib/business";
import { PITCHES, SHINGLE_OPTIONS, SQ_MAX, SQ_MIN, isCustom, usd, type PitchKey, type ShingleKey } from "@/lib/pricing";
import {
  ESTIMATE_OFFER_TEXT, ESTIMATE_SERVICE, PRICE_FACTORS, PRICE_FACTORS_HEADING, SCREEN_ESTIMATE_HEADLINE, SCREEN_ESTIMATE_NOTICE, SUCCESS_MESSAGES,
  canShowNumber, roughEstimate, type EstimateInputs, type EstimateOutcome, type RoughEstimate,
} from "@/lib/estimate-offer";
import { FORM_ID, yellowButton, MO_ROOFING_SERVICES, SERVICES_BY_STATE, issueChoices } from "@/lib/free-inspection";
import { useFormTracking } from "@/lib/form-tracking";
import { reportEngagement, reportLeadConversion } from "@/lib/lead-conversion";
import { BEST_DAYS, BEST_DAY_LABEL, BEST_TIMES, BEST_TIME_LABEL } from "@/lib/visit-preference";

type PropertyState = "" | "MO" | "IL";
type EmailStatus = "sent" | "failed" | "not_sent";
type ResultKind = "estimate" | "needs_details" | "custom_quote" | "project" | "il_pending";

/** What survives a refresh (sessionStorage, this tab, this page only): no contact details and no prices, just the sealed token. */
type StoredResult = {
  v: 1;
  path: string;
  kind: ResultKind;
  state: "MO" | "IL";
  email: EmailStatus;
  token?: string;
  inputs?: EstimateInputs;
  materialLabel?: string;
};

const STORE_KEY = "project-request";
const RESULT_ID = "project-request-result";
/** The estimator boxes elsewhere on a page fill the form in with this event. */
export const PREFILL_EVENT = "project-request:prefill";
type PrefillDetail = { state?: "MO" | "IL"; service?: string; inputs?: EstimateInputs; silent?: boolean };

// ── Shared page state: the property state picks the phone number in /free-inspection's sticky bar ─────────────
type PageState = { state: PropertyState; setState: (s: PropertyState) => void; done: boolean; setDone: (d: boolean) => void };
const PageContext = createContext<PageState>({ state: "", setState: () => {}, done: false, setDone: () => {} });

/** `initialState` comes from the ad link's ?state= (read on the server), so the first HTML already matches the ad. */
export function ProjectPageProvider({ initialState = "", children }: { initialState?: PropertyState; children: ReactNode }) {
  const [state, setState] = useState<PropertyState>(initialState);
  const [done, setDone] = useState(false);
  return <PageContext.Provider value={{ state, setState, done, setDone }}>{children}</PageContext.Provider>;
}

const phoneFor = (state: PropertyState) => (state === "IL" ? PHONES.IL : PHONES.MO);

function readStored(): StoredResult | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(STORE_KEY) ?? "null") as StoredResult | null;
    if (!value || value.v !== 1 || typeof value.kind !== "string" || (value.state !== "MO" && value.state !== "IL")) return null;
    return value.path === window.location.pathname ? value : null; // a request sent on another page stays there
  } catch {
    return null;
  }
}
const subscribeNever = () => () => {};
const getStoredRaw = () => {
  try {
    return sessionStorage.getItem(STORE_KEY) ?? "";
  } catch {
    return "";
  }
};

// ── Two looks: "dark" (/free-inspection: black, #1CA3D8, yellow buttons) and "light" (the rest of the site) ─────
const THEMES = {
  dark: {
    label: "block text-base leading-snug font-bold text-white",
    input: "mt-1 w-full rounded-xl border border-zinc-300 bg-white px-4 py-3 text-base text-black placeholder:text-zinc-500 outline-none focus:border-[#1CA3D8] focus:ring-2 focus:ring-[#1CA3D8]/40",
    invalid: " border-red-500 ring-2 ring-red-500/40",
    error: "mt-1 text-sm font-semibold text-red-300",
    hint: "mt-1 text-sm leading-snug text-zinc-300",
    star: "text-[#FFD400]",
    text: "text-white",
    muted: "text-zinc-300",
    body: "text-zinc-200",
    link: "font-bold text-[#7FD3F2] underline",
    tileOn: "border-[#1CA3D8] bg-[#1CA3D8]/15 text-white",
    tileOff: "border-zinc-600 text-zinc-100",
    box: "border-zinc-600",
    estimator: "border-[#1CA3D8]/50 bg-[#1CA3D8]/10",
    notice: "border-amber-300/60 bg-amber-300/10 text-amber-100",
    failure: "border-red-400 bg-red-500/10 text-white",
    accent: "accent-[#1CA3D8]",
    submit: yellowButton,
    badge: "bg-[#1CA3D8]/20 text-[#7FD3F2]",
    card: "border-[#1CA3D8] bg-black",
    price: "text-[#FFD400]",
    details: "border-zinc-700 text-white",
  },
  light: {
    label: "block text-base leading-snug font-bold text-black",
    input: "mt-1 w-full rounded-xl border border-zinc-300 bg-white px-4 py-3 text-base text-black placeholder:text-zinc-500 shadow-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20",
    invalid: " border-red-600 ring-2 ring-red-600/20",
    error: "mt-1 text-sm font-semibold text-red-700",
    hint: "mt-1 text-sm leading-snug text-zinc-600",
    star: "text-red-600",
    text: "text-black",
    muted: "text-zinc-600",
    body: "text-zinc-700",
    link: "font-bold text-brand-ink underline",
    tileOn: "border-brand bg-white text-black ring-2 ring-brand/30",
    tileOff: "border-zinc-300 bg-white text-black",
    box: "border-zinc-300 bg-white",
    estimator: "border-brand/40 bg-white",
    notice: "border-amber-300 bg-amber-50 text-black",
    failure: "border-red-300 bg-red-50 text-black",
    accent: "accent-brand",
    submit: "inline-flex items-center justify-center rounded-full bg-brand-ink px-6 py-3 font-extrabold text-white shadow-md shadow-brand/20 hover:bg-brand-ink-dark disabled:opacity-50",
    badge: "bg-green-100 text-green-800",
    card: "border-brand bg-white",
    price: "text-brand-ink",
    details: "border-zinc-300 bg-white text-black",
  },
} as const;
type Tone = keyof typeof THEMES;
type Theme = (typeof THEMES)[Tone];

type FieldName = "state" | "service" | "size" | "material" | "pitch" | ContactField;
const CONTACT_FIELDS: ContactField[] = ["name", "address", "zip", "phone", "email", "city"];
/** Optional. An empty value is fine; an email that is given must still look like an email. */
const OPTIONAL_CONTACT: ContactField[] = ["email", "city"];
const contactError = (field: ContactField, value: string) =>
  OPTIONAL_CONTACT.includes(field) && !String(value ?? "").trim() ? undefined : contactFieldError(field, value);
const ROOF_AGES = ["<5 years", "5-10 years", "10-15 years", "15-20 years", "20+ years", "Not sure"];

export function ProjectRequest({ tone = "dark", defaultState = "", defaultService = "", defaultCity = "", footer }: {
  tone?: Tone;
  /** Start on a state (Illinois city pages: IL; Missouri roofing pages: MO). The visitor can still change it. */
  defaultState?: PropertyState;
  /** Preselected once a state that offers it is chosen. */
  defaultService?: string;
  defaultCity?: string;
  footer?: ReactNode;
}) {
  const t = THEMES[tone];
  const page = useContext(PageContext);
  const utm = useLandingUtm();
  const uid = useId();
  const id = (name: string) => `${uid}-${name}`;
  const errorId = (name: FieldName) => `${uid}-${name}-error`;
  // False on the server and during hydration, so the browser's own checks still work without JavaScript.
  const hydrated = useSyncExternalStore(subscribeNever, () => true, () => false);
  const storedRaw = useSyncExternalStore(subscribeNever, getStoredRaw, () => "");
  const restored = useMemo(() => (storedRaw ? readStored() : null), [storedRaw]);

  const offers = (s: PropertyState, service: string) => !!s && (SERVICES_BY_STATE[s] as readonly string[]).includes(service);
  const [state, setStateLocal] = useState<PropertyState>(defaultState);
  const [service, setService] = useState(offers(defaultState, defaultService) ? defaultService : "");
  const [issue, setIssue] = useState("");
  const [size, setSize] = useState("");
  const [sizeUnknown, setSizeUnknown] = useState(false);
  const [material, setMaterial] = useState<ShingleKey | "">("");
  const [pitch, setPitch] = useState<PitchKey | "">("");
  const [zipText, setZipText] = useState("");
  const [cityText, setCityText] = useState(defaultCity);
  const [emailSuggestion, setEmailSuggestion] = useState<string | null>(null);
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState("");
  const [submitted, setSubmitted] = useState<{ stored: StoredResult; estimate: RoughEstimate | null } | null>(null);
  const shownAt = useRef(0);
  const formRef = useRef<HTMLFormElement>(null);
  const moreRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => { shownAt.current = Date.now(); }, []);

  const result = submitted ?? (restored ? { stored: restored, estimate: null } : null);
  const tracking = useFormTracking(formRef, "project_request", !!result);
  const { setDone, setState: setPageState } = page;
  const hasResult = !!result;
  useEffect(() => { setDone(hasResult); }, [hasResult, setDone]);
  useEffect(() => { setPageState(state); }, [state, setPageState]);

  function chooseState(next: "MO" | "IL") {
    setStateLocal(next);
    if (service && !offers(next, service)) { setService(""); setIssue(""); }
    if (!service && offers(next, defaultService)) setService(defaultService);
    setErrors((prev) => ({ ...prev, state: undefined }));
  }

  // The estimator boxes elsewhere on the page (EstimateBoxes): Missouri + Roof Replacement plus the size, material and
  // pitch picked there. "silent" = a box changed (no focus move); otherwise focus the first empty field.
  useEffect(() => {
    function prefill(e: Event) {
      const detail = (e as CustomEvent<PrefillDetail>).detail ?? {};
      if (detail.state) setStateLocal(detail.state);
      if (detail.state && detail.service && offers(detail.state, detail.service)) {
        setService(detail.service);
        if (!detail.silent) setIssue("");
      }
      if (detail.inputs) {
        const { size: s, material: m, pitch: p } = detail.inputs;
        setSizeUnknown(s === null);
        setSize(s === null ? "" : String(s));
        setMaterial(m ?? "");
        setPitch(p ?? "");
      }
      setErrors({});
      if (detail.silent) return;
      requestAnimationFrame(() => {
        const empty = [...(formRef.current?.querySelectorAll<HTMLInputElement>('input[name="name"], input[name="address"], input[name="zip"], input[name="phone"]') ?? [])].find((el) => !el.value.trim());
        (empty ?? formRef.current?.querySelector<HTMLElement>('[name="service"]'))?.focus({ preventScroll: true });
      });
    }
    window.addEventListener(PREFILL_EVENT, prefill);
    return () => window.removeEventListener(PREFILL_EVENT, prefill);
  }, []);

  const services = state ? SERVICES_BY_STATE[state] : [];
  const roofing = MO_ROOFING_SERVICES.includes(service);
  // Typed ZIP or town says Illinois: no estimate, the license-pending note instead.
  const ilRoofing = state === "MO" && isIllinoisRoofingRequest({ service, zip: zipText, city: cityText, state });
  const showEstimator = state === "MO" && service === ESTIMATE_SERVICE && !ilRoofing;
  const inputs: EstimateInputs = {
    size: sizeUnknown || !size.trim() ? null : Number(size),
    material: material || null,
    pitch: pitch || null,
  };
  const numberPossible = showEstimator && !sizeUnknown && Number.isInteger(inputs.size) && canShowNumber(inputs);
  // Roof replacement is the estimate path, unless the homeowner already said it needs measuring or a custom quote.
  const estimatePath = showEstimator && !sizeUnknown && !(material && isCustom(material));
  const submitLabel = estimatePath ? "Get My Free Rough Estimate" : "Get My Free Inspection →";

  // Read the value right away: React clears e.currentTarget once the handler returns, before a state updater runs.
  function contactBlur(e: React.FocusEvent<HTMLInputElement>) {
    const field = e.currentTarget.name as ContactField;
    const value = e.currentTarget.value;
    const message = contactError(field, value);
    setErrors((prev) => ({ ...prev, [field]: message }));
    if (field === "email") setEmailSuggestion(suggestEmail(value));
  }
  function contactChange(e: React.ChangeEvent<HTMLInputElement>) {
    const field = e.currentTarget.name as ContactField;
    const value = e.currentTarget.value;
    if (field === "zip") setZipText(value);
    if (field === "city") setCityText(value);
    if (field === "email" && emailSuggestion) setEmailSuggestion(null);
    if (errors[field]) setErrors((prev) => ({ ...prev, [field]: contactError(field, value) }));
  }
  function applySuggestion() {
    const input = formRef.current?.elements.namedItem("email");
    if (!(input instanceof HTMLInputElement) || !emailSuggestion) return;
    input.value = emailSuggestion;
    setEmailSuggestion(null);
    setErrors((prev) => ({ ...prev, email: contactError("email", input.value) }));
    input.focus();
  }

  function check(form: HTMLFormElement): Partial<Record<FieldName, string>> {
    const found: Partial<Record<FieldName, string>> = {};
    if (!state) found.state = "Choose the state the property is in.";
    if (!service) found.service = "Choose the service you need.";
    if (showEstimator && !sizeUnknown) {
      const n = Number(size);
      if (!size.trim() || !Number.isInteger(n) || n < SQ_MIN || n > SQ_MAX) {
        found.size = `Enter a whole number from ${SQ_MIN} to ${SQ_MAX}, or check "I don't know my roof size".`;
      }
      if (!material) found.material = "Choose a roofing material.";
      if (!pitch && !(material && isCustom(material))) found.pitch = "Choose your roof pitch.";
    }
    for (const field of CONTACT_FIELDS) {
      const el = form.elements.namedItem(field);
      const message = contactError(field, el instanceof HTMLInputElement ? el.value : "");
      if (message) found[field] = message;
    }
    return found;
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (sending) return;
    const form = e.currentTarget;
    let found: Partial<Record<FieldName, string>> = {};
    try {
      found = check(form);
    } catch {
      found = {}; // if the checking itself ever crashes, the request is sent anyway
    }
    const order: FieldName[] = ["state", "service", ...CONTACT_FIELDS, "size", "material", "pitch"];
    const first = order.find((field) => found[field]);
    if (first) {
      tracking.error("check", order.filter((field) => found[field]));
      // A problem in the optional section (a city) opens it so the message and the field can be seen.
      if (first === "city" && moreRef.current) moreRef.current.open = true;
      flushSync(() => setErrors(found));
      const inputName: Partial<Record<FieldName, string>> = { state: "property_state", size: "roof_size", material: "roof_material", pitch: "roof_pitch" };
      const target = form.querySelector(`[name="${inputName[first] ?? first}"]`);
      if (target instanceof HTMLElement) target.focus();
      return;
    }
    setErrors({});
    setFailure("");
    setSending(true);
    tracking.sending();
    const fd = new FormData(form);
    const estimateRequest = showEstimator ? { size: inputs.size, material: inputs.material, pitch: inputs.pitch } : undefined;
    // The street address is required now (Mike, Dec 11 2026), so this form no longer sends quick requests.
    const payload = {
      form: "project-request",
      property_state: state,
      name: fd.get("name"),
      phone: fd.get("phone"),
      email: fd.get("email"),
      address: fd.get("address"),
      city: fd.get("city"),
      zip: fd.get("zip"),
      best_time: fd.get("best_time") || null,
      best_day: fd.get("best_day") || null,
      service_type: service,
      issue_type: issue || null,
      roof_age: roofing ? fd.get("roof_age") || null : null,
      emergency: roofing && state === "MO" && fd.get("emergency") === "on",
      urgent: !roofing && fd.get("urgent") === "on",
      message: fd.get("details"),
      company: fd.get("company"),
      form_ms: shownAt.current ? Date.now() - shownAt.current : null,
      ...(estimateRequest ? { estimate_request: estimateRequest } : {}),
      ...attributionFields(utm),
    };
    try {
      const res = await fetch("/api/lead", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const data: {
        ok?: boolean; ref?: string; area?: string; suspected?: boolean; email?: EmailStatus;
        estimate?: EstimateOutcome; estimate_token?: string;
      } = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error("not saved");
      const ilPending = data.area === "il-pending";
      const outcome = ilPending ? undefined : data.estimate;
      const kind: ResultKind = ilPending ? "il_pending"
        : outcome?.status === "ready" ? "estimate"
          : outcome?.status === "custom_quote" ? "custom_quote"
            : outcome || service === ESTIMATE_SERVICE ? "needs_details"
              : "project";
      const stored: StoredResult = {
        v: 1, path: window.location.pathname, kind, state: state === "IL" ? "IL" : "MO",
        email: data.email === "sent" || data.email === "failed" ? data.email : "not_sent",
        ...(data.estimate_token ? { token: data.estimate_token } : {}),
        ...(kind === "estimate" && estimateRequest ? { inputs: estimateRequest } : {}),
        ...(outcome?.status === "custom_quote" ? { materialLabel: outcome.materialLabel } : {}),
      };
      try {
        sessionStorage.setItem(STORE_KEY, JSON.stringify(stored));
      } catch {
        // Blocked storage: the result still shows; it just won't survive a refresh.
      }
      setSubmitted({ stored, estimate: outcome?.status === "ready" ? outcome.estimate : null });
      // One lead conversion per saved request, here and never again (a refresh restores the result without it).
      // License-pending Illinois roofing and suspected bots are not ad conversions.
      // The contact details go to the Google tag only for enhanced conversions (hashed in the browser, never for a
      // license-pending or suspected request).
      const text = (key: string) => String(fd.get(key) ?? "");
      reportLeadConversion(typeof data.ref === "string" ? data.ref : crypto.randomUUID(), ilPending || data.suspected === true, "Project request",
        { email: text("email"), phone: text("phone"), name: text("name"), zip: text("zip") });
      if (kind === "estimate") reportEngagement("estimate_view", "first");
      requestAnimationFrame(() => document.getElementById(RESULT_ID)?.focus());
    } catch {
      tracking.error("send_failed");
      setFailure("We couldn't send your request just now. Your answers are still filled in, so please try again.");
    } finally {
      setSending(false);
    }
  }

  if (result) return <ResultPanel t={t} stored={result.stored} initialEstimate={result.estimate} />;

  const fieldError = (name: FieldName) => errors[name] ? <p id={errorId(name)} className={t.error}>{errors[name]}</p> : null;
  const aria = (name: FieldName) => ({ "aria-invalid": errors[name] ? true : undefined, "aria-describedby": errors[name] ? errorId(name) : undefined });
  const star = <span aria-hidden="true" className={t.star}>*</span>;
  const optional = <span className={`font-normal ${t.muted}`}>(optional)</span>;
  const contact = (name: ContactField, text: string, props: React.InputHTMLAttributes<HTMLInputElement>, help?: ReactNode) => (
    <div>
      <label htmlFor={id(name)} className={t.label}>{text} {OPTIONAL_CONTACT.includes(name) ? optional : star}</label>
      <input id={id(name)} name={name} required={!OPTIONAL_CONTACT.includes(name)} onBlur={contactBlur} onChange={contactChange} {...props} {...aria(name)} className={t.input + (errors[name] ? t.invalid : "")} />
      {help && <p className={t.hint}>{help}</p>}
      {fieldError(name)}
    </div>
  );

  return (
    <form ref={formRef} noValidate={hydrated} onSubmit={onSubmit} className={tone === "dark" ? "space-y-3 sm:space-y-4" : "space-y-4"} data-project-request="">
      <p className={`text-sm ${t.muted}`}>Fields marked {star} are required.</p>

      <fieldset {...aria("state")}>
        <legend className={t.label}>Where is the property? {star}</legend>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {(["MO", "IL"] as const).map((s) => (
            <label key={s} className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-3 text-base leading-snug font-bold ${state === s ? t.tileOn : t.tileOff}`}>
              <input type="radio" name="property_state" value={s} required checked={state === s} onChange={() => chooseState(s)} className={`h-5 w-5 ${t.accent}`} />
              {s === "MO" ? "Missouri" : "Illinois"}
            </label>
          ))}
        </div>
        {/* Shared pages (no preset state) say what we do where, once. Missouri and Illinois pages already lead with it. */}
        {!defaultState && <p className={t.hint}>{SERVICE_AREA_LINE}</p>}
        {fieldError("state")}
      </fieldset>

      <div>
        <label htmlFor={id("service")} className={t.label}>Service needed {star}</label>
        <select id={id("service")} name="service" required value={service} disabled={!state} onChange={(e) => { setService(e.target.value); setIssue(""); setErrors((p) => ({ ...p, service: undefined })); }} {...aria("service")} className={t.input + (errors.service ? t.invalid : "") + " disabled:bg-zinc-200"}>
          <option value="">{state ? "Choose a service" : "Choose the state first"}</option>
          {services.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        {fieldError("service")}
      </div>

      {roofing && state === "MO" && !ilRoofing && (
        <label className={`flex items-center gap-2 rounded-xl border border-red-400/60 px-3 py-3 text-base leading-snug font-bold ${t.text}`}>
          <input name="emergency" type="checkbox" className="h-5 w-5 accent-[#FFD400]" />
          Active leak? Need an emergency tarp now (Missouri)
        </label>
      )}
      {service && !roofing && (
        <label className={`flex items-center gap-2 rounded-xl border px-3 py-3 text-base leading-snug font-bold ${t.box} ${t.text}`}>
          <input name="urgent" type="checkbox" className="h-5 w-5 accent-[#FFD400]" />
          Storm damage to siding, gutters or trim? Call me back fast
        </label>
      )}

      {ilRoofing && <p role="status" className={`rounded-xl border p-3 text-sm ${t.notice}`}>{ILLINOIS_ROOFING_NOTICE}</p>}

      {service && !showEstimator && !ilRoofing && (
        <p className={`text-sm ${t.muted}`}>{service === ESTIMATE_SERVICE
          ? "Roof replacement estimates are for Missouri homes."
          : "We'll give you a project-specific quote after reviewing the details with you. There's no instant price for this service."}</p>
      )}

      {/* The main boxes, always shown (Mike, Dec 11 2026): name, property address, phone, email (optional). */}
      {contact("name", "Your name", { autoComplete: "name", maxLength: 100 })}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_9rem]">
        {contact("address", "Property address", { autoComplete: "street-address", maxLength: 200, placeholder: "Street address" })}
        {contact("zip", "ZIP code", { inputMode: "numeric", autoComplete: "postal-code", maxLength: 5, pattern: "\\d{5}" })}
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {contact("phone", "Phone", { type: "tel", inputMode: "tel", autoComplete: "tel", maxLength: 30 })}
        {contact("email", "Email", { type: "email", inputMode: "email", autoComplete: "email", maxLength: 254 }, numberPossible ? "We email a copy of your estimate here." : undefined)}
      </div>
      {emailSuggestion && (
        <p className={`-mt-2 text-sm ${t.body}`}>
          Did you mean <strong>{emailSuggestion}</strong>?{" "}
          <button type="button" onClick={applySuggestion} className={t.link}>Use {emailSuggestion}</button>
        </p>
      )}
      {/* When suits them: optional, plain choices (Mike, Dec 11 2026). */}
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label htmlFor={id("best_time")} className={t.label}>{BEST_TIME_LABEL} {optional}</label>
          <select id={id("best_time")} name="best_time" defaultValue="" className={t.input}>
            <option value="">Choose one</option>
            {BEST_TIMES.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={id("best_day")} className={t.label}>{BEST_DAY_LABEL} {optional}</label>
          <select id={id("best_day")} name="best_day" defaultValue="" className={t.input}>
            <option value="">Choose one</option>
            {BEST_DAYS.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        </div>
      </div>

      {/* Rough-estimate settings: below the property address (Mike, Dec 11 2026). */}
      {showEstimator && (
        <div className={`space-y-3 rounded-2xl border p-4 ${t.estimator}`}>
          <p className={`text-sm font-bold ${t.text}`}>{ESTIMATE_OFFER_TEXT}</p>
          <div>
            <label htmlFor={id("size")} className={t.label}>Roof size in squares</label>
            <div className="flex items-center gap-3">
              <input id={id("size")} name="roof_size" type="number" inputMode="numeric" min={SQ_MIN} max={SQ_MAX} step={1} placeholder="e.g. 18" value={size} disabled={sizeUnknown}
                onChange={(e) => { setSize(e.target.value); setErrors((p) => ({ ...p, size: undefined })); }} {...aria("size")} className={t.input + " max-w-32" + (errors.size ? t.invalid : "") + " disabled:bg-zinc-200"} />
              <input type="range" aria-label="Roof size slider" min={SQ_MIN} max={SQ_MAX} step={1} value={size ? Number(size) || SQ_MIN : SQ_MIN} disabled={sizeUnknown}
                onChange={(e) => { setSize(e.target.value); setErrors((p) => ({ ...p, size: undefined })); }} className={`mt-1 w-full ${t.accent}`} />
            </div>
            <p className={t.hint}>1 square = 100 sq ft of roof surface. Roof area is not your home&apos;s floor area: slopes and overhangs usually make the roof larger than the floor plan. Entering your address does not measure your roof.</p>
            <label className={`mt-2 flex items-center gap-2 text-base leading-snug font-bold ${t.text}`}>
              <input type="checkbox" checked={sizeUnknown} onChange={(e) => { setSizeUnknown(e.target.checked); setErrors((p) => ({ ...p, size: undefined, pitch: undefined, material: undefined })); }} className={`h-5 w-5 ${t.accent}`} />
              I don&apos;t know my roof size
            </label>
            {sizeUnknown && <p className={t.hint}>That&apos;s fine. A number needs real roof measurements, so we won&apos;t guess. Send your request and we&apos;ll measure and quote it properly.</p>}
            {fieldError("size")}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={id("material")} className={t.label}>Material</label>
              <select id={id("material")} name="roof_material" value={material} onChange={(e) => { setMaterial(e.target.value as ShingleKey | ""); setErrors((p) => ({ ...p, material: undefined, pitch: undefined })); }} {...aria("material")} className={t.input + (errors.material ? t.invalid : "")}>
                <option value="">Choose a material</option>
                {SHINGLE_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
              </select>
              {fieldError("material")}
            </div>
            <div>
              <label htmlFor={id("pitch")} className={t.label}>Roof pitch</label>
              <select id={id("pitch")} name="roof_pitch" value={pitch} onChange={(e) => { setPitch(e.target.value as PitchKey | ""); setErrors((p) => ({ ...p, pitch: undefined })); }} {...aria("pitch")} className={t.input + (errors.pitch ? t.invalid : "")}>
                <option value="">Choose a pitch</option>
                {(Object.keys(PITCHES) as PitchKey[]).map((key) => <option key={key} value={key}>{PITCHES[key].label}</option>)}
              </select>
              {fieldError("pitch")}
            </div>
          </div>
          {material && isCustom(material) && <p className={t.hint}>Clay, metal and slate are custom quotes: no instant number. We&apos;ll quote them after looking at your roof.</p>}
        </div>
      )}

      {/* Optional extras. Closed by default so the form stays short; the request can be sent without opening it. */}
      <details ref={moreRef} data-more-details="" className={`rounded-2xl border p-4 ${t.details}`}>
        <summary className={`cursor-pointer text-base leading-snug font-bold ${t.text}`}>
          Add your city, roof details or notes {optional}
        </summary>
        <div className="mt-3 space-y-4">
          {contact("city", "City", { autoComplete: "address-level2", maxLength: 80, defaultValue: defaultCity })}
          {service && (
            <div className={roofing ? "grid grid-cols-1 gap-4 sm:grid-cols-2" : ""}>
              <div>
                <label htmlFor={id("issue")} className={t.label}>What&apos;s going on? {optional}</label>
                <select id={id("issue")} name="issue_type" value={issue} onChange={(e) => setIssue(e.target.value)} className={t.input}>
                  <option value="">Choose one</option>
                  {issueChoices(service).map((choice) => <option key={choice} value={choice}>{choice}</option>)}
                </select>
              </div>
              {roofing && (
                <div>
                  <label htmlFor={id("roof_age")} className={t.label}>Age of roof {optional}</label>
                  <select id={id("roof_age")} name="roof_age" defaultValue="" className={t.input}>
                    <option value="">Choose one</option>
                    {ROOF_AGES.map((age) => <option key={age} value={age}>{age}</option>)}
                  </select>
                </div>
              )}
            </div>
          )}
          <div>
            <label htmlFor={id("details")} className={t.label}>Anything else we should know? {optional}</label>
            <textarea id={id("details")} name="details" rows={3} maxLength={2000} className={t.input} />
          </div>
        </div>
      </details>
      {/* Spam trap: hidden from people, bots fill it in. */}
      <input name="company" tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[9999px] h-px w-px opacity-0" />

      {failure && (
        <div role="alert" className={`rounded-xl border p-3 text-sm ${t.failure}`}>
          {failure} Or call {state === "IL" ? <a href={PHONES.IL.href} className="font-bold underline">{PHONES.IL.display}</a> : <>Missouri <a href={PHONES.MO.href} className="font-bold underline">{PHONES.MO.display}</a> · Illinois <a href={PHONES.IL.href} className="font-bold underline">{PHONES.IL.display}</a></>}.
        </div>
      )}
      <button type="submit" disabled={sending} className={`${t.submit} w-full py-4 text-base`}>
        {sending ? "Sending your request..." : submitLabel}
      </button>
      <p className={`text-center text-sm leading-relaxed ${t.muted}`}>We use your details only to respond to this request. We call during business hours as soon as your request comes in. <Link href="/privacy" className="underline">Privacy Policy</Link></p>
      {footer}
    </form>
  );
}

// ── After the request is saved ─────────────────────────────────────────────────────────────────────────────────
function ResultPanel({ t, stored, initialEstimate }: { t: Theme; stored: StoredResult; initialEstimate: RoughEstimate | null }) {
  const phone = stored.kind === "estimate" || stored.kind === "needs_details" || stored.kind === "custom_quote" ? PHONES.MO : phoneFor(stored.state);
  const message = stored.kind === "estimate" ? SUCCESS_MESSAGES.estimate
    : stored.kind === "needs_details" || stored.kind === "custom_quote" ? SUCCESS_MESSAGES.needsDetails
      : stored.kind === "il_pending" ? "Your request is saved. Roofing in Illinois is pending our Illinois roofing license, so we don't quote, schedule or do roof work on Illinois homes."
        : SUCCESS_MESSAGES.exterior;
  return (
    <div id={RESULT_ID} tabIndex={-1} role="status" className="space-y-4 outline-none">
      <p className={`inline-flex rounded-full px-3 py-1 text-sm font-bold ${t.badge}`}>✓ Request received</p>
      <p className={`text-xl font-extrabold ${t.text}`}>{message}</p>
      {stored.kind === "estimate" && <EstimateBlock t={t} stored={stored} initialEstimate={initialEstimate} />}
      {stored.kind === "custom_quote" && <p className={`text-sm ${t.body}`}>{stored.materialLabel ?? "This material"} is a custom quote, so there&apos;s no instant number. We&apos;ll price it after looking at your roof.</p>}
      {stored.kind === "il_pending" && (
        <p className={`text-sm ${t.body}`}>We&apos;ll call you, and we can help now with siding, gutters, soffit, fascia and other exterior work. Water coming in? Call <a href={PHONES.IL.href} className={t.link}>{PHONES.IL.display}</a> and we&apos;ll point you to a licensed Illinois roofer.</p>
      )}
      {stored.kind !== "il_pending" && (
        <p className={`text-sm ${t.body}`}>Nothing is booked yet: we&apos;ll contact you to agree a time that works. Need us sooner? Call <a href={phone.href} className={t.link}>{phone.display}</a>.</p>
      )}
    </div>
  );
}

const inputsKey = (i: EstimateInputs) => `${i.size}-${i.material}-${i.pitch}`;

function EstimateBlock({ t, stored, initialEstimate }: { t: Theme; stored: StoredResult; initialEstimate: RoughEstimate | null }) {
  const start = stored.inputs ?? { size: null, material: null, pitch: null };
  const [size, setSize] = useState(start.size ?? 18);
  const [material, setMaterial] = useState<ShingleKey>(start.material ?? "architectural");
  const [pitch, setPitch] = useState<PitchKey>(start.pitch ?? "medium");
  // After a refresh the price is shown again only once the server accepts the sealed token for this request.
  const [verified, setVerified] = useState<"yes" | "checking" | "no">(initialEstimate ? "yes" : stored.token && stored.inputs ? "checking" : "no");
  const [emailNote, setEmailNote] = useState(
    stored.email === "sent" ? "A copy of this estimate was sent to the email address on your request."
      : "Your project request was received, but we couldn't send the email copy. Your estimate stays available on this page.",
  );
  const [emailing, setEmailing] = useState(false);
  const [lastEmailed, setLastEmailed] = useState(stored.email === "sent" && stored.inputs ? inputsKey(stored.inputs) : "");

  useEffect(() => {
    if (verified !== "checking") return;
    let live = true;
    fetch("/api/estimate-email", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: stored.token, inputs: stored.inputs, send: false }) })
      .then((res) => { if (live) setVerified(res.ok ? "yes" : "no"); })
      .catch(() => { if (live) setVerified("no"); });
    return () => { live = false; };
  }, [verified, stored.token, stored.inputs]);

  const current: EstimateInputs = { size, material, pitch };
  const outcome = roughEstimate(current);
  const canEmail = !!stored.token && outcome.status === "ready" && !emailing;

  async function emailUpdate() {
    if (!canEmail) return;
    setEmailing(true);
    try {
      const res = await fetch("/api/estimate-email", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: stored.token, inputs: current, send: true }) });
      const data: { email?: string } = await res.json().catch(() => ({}));
      const status = res.status === 401 ? "expired" : data.email ?? "failed";
      reportEngagement("estimate_email", status);
      setEmailNote(
        status === "sent" ? "Your updated estimate was sent to the email address on your request."
          : status === "duplicate" ? "We already sent this exact estimate to your email."
            : status === "too_soon" ? "Please wait a minute before sending another update."
              : status === "limit" ? `You've reached the limit for updated estimate emails. Call ${PHONES.MO.display} and we'll help.`
                : status === "expired" ? `Your estimate session has ended. Call ${PHONES.MO.display} for an updated estimate.`
                  : "We couldn't send the email just now. Your estimate is still shown here.",
      );
      if (status === "sent" || status === "duplicate") setLastEmailed(inputsKey(current));
    } catch {
      setEmailNote("We couldn't send the email just now. Your estimate is still shown here.");
    } finally {
      setEmailing(false);
    }
  }

  if (verified === "checking") return <p className={`text-sm ${t.muted}`}>Loading your estimate...</p>;
  if (verified === "no") {
    return <p className={`text-sm ${t.body}`}>Your request is saved. To see your estimate again, call <a href={PHONES.MO.href} className={t.link}>{PHONES.MO.display}</a> and we&apos;ll go over it with you.</p>;
  }
  // The first view shows exactly the server's numbers; adjusting recalculates with the same pricing.ts logic.
  const shown = outcome.status === "ready" ? outcome.estimate : null;
  const sameAsSubmitted = stored.inputs && inputsKey(current) === inputsKey(stored.inputs);
  const display = sameAsSubmitted && initialEstimate ? initialEstimate : shown;

  return (
    <div className="space-y-4">
      <div className={`rounded-2xl border-2 p-4 ${t.card}`}>
        <h3 className={`text-lg font-extrabold ${t.text}`}>{SCREEN_ESTIMATE_HEADLINE}</h3>
        <div className="mt-3 grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div className="space-y-3">
          <div aria-live="polite">
            {display ? (
              <>
                <p className={`text-sm ${t.muted}`}>{display.sizeLabel} · {display.materialLabel} · {display.pitchLabel}</p>
                <p className={`mt-1 text-4xl font-black ${t.price}`}>{usd(display.price)}</p>
                <p className={`text-sm ${t.body}`}>Whole roof. Range {usd(display.low)} - {usd(display.high)}.</p>
              </>
            ) : (
              <p className={`text-base font-bold ${t.text}`}>{outcome.status === "custom_quote" ? `${outcome.materialLabel} is a custom quote: no instant number.` : "Choose a size, material and pitch to see a number."}</p>
            )}
          </div>
          <p className="rounded-xl bg-[#FFD400] p-3 text-sm font-bold leading-snug text-black">{SCREEN_ESTIMATE_NOTICE}</p>
          </div>
          <div data-price-factors className={`space-y-2 text-sm leading-relaxed ${t.body}`}>
            <h4 className={`text-base font-extrabold leading-snug ${t.text}`}>{PRICE_FACTORS_HEADING}</h4>
            {PRICE_FACTORS.map((text) => <p key={text}>{text}</p>)}
          </div>
        </div>
      </div>

      <details className={`rounded-2xl border p-4 ${t.details}`}>
        <summary className="cursor-pointer font-bold">Adjust your estimate</summary>
        <div className="mt-3 space-y-3">
          <label className="block text-base leading-snug font-bold">Roof size: {size} squares
            <input type="range" min={SQ_MIN} max={SQ_MAX} step={1} value={size} onChange={(e) => setSize(Number(e.target.value))} className={`mt-2 w-full ${t.accent}`} aria-valuetext={`${size} squares`} />
          </label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-base leading-snug font-bold">Material
              <select value={material} onChange={(e) => setMaterial(e.target.value as ShingleKey)} className={t.input}>
                {SHINGLE_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
              </select>
            </label>
            <label className="block text-base leading-snug font-bold">Roof pitch
              <select value={pitch} onChange={(e) => setPitch(e.target.value as PitchKey)} className={t.input}>
                {(Object.keys(PITCHES) as PitchKey[]).map((key) => <option key={key} value={key}>{PITCHES[key].label}</option>)}
              </select>
            </label>
          </div>
          <p className={t.hint}>Adjusting doesn&apos;t send a new request. Email yourself the new numbers if you want a copy.</p>
          {stored.token && (
            <button type="button" onClick={emailUpdate} disabled={!canEmail || lastEmailed === inputsKey(current)} className={t.submit}>
              {emailing ? "Sending..." : "Email My Updated Estimate"}
            </button>
          )}
        </div>
      </details>
      <p className={`text-sm ${t.body}`} role="status">{emailNote}</p>
    </div>
  );
}

// ── Estimator boxes (Mike, Nov 15): where the old instant-price estimator was. Roof size, material and pitch are
// picked here and carried into the request form as they change; no price is shown until the form is sent and saved.
export function EstimatePrompt({ headingLevel = "h2", targetId = "estimate", wide = false }: {
  headingLevel?: "h2" | "h3"; targetId?: string;
  /** Homepage: size, material and pitch across one row where there is room. */
  wide?: boolean;
}) {
  const Heading = headingLevel;
  const uid = useId();
  const [size, setSize] = useState("");
  const [unknown, setUnknown] = useState(false);
  const [material, setMaterial] = useState<ShingleKey | "">("");
  const [pitch, setPitch] = useState<PitchKey | "">("");
  const custom = !!material && isCustom(material);

  function send(next: { size?: string; unknown?: boolean; material?: ShingleKey | ""; pitch?: PitchKey | "" }, silent: boolean) {
    const s = next.size ?? size, u = next.unknown ?? unknown, m = next.material ?? material, p = next.pitch ?? pitch;
    const n = Number(s);
    const inputs: EstimateInputs = { size: u || !s.trim() || !Number.isInteger(n) ? null : n, material: m || null, pitch: p || null };
    window.dispatchEvent(new CustomEvent<PrefillDetail>(PREFILL_EVENT, { detail: { state: "MO", service: ESTIMATE_SERVICE, inputs, silent } }));
  }
  function change(next: { size?: string; unknown?: boolean; material?: ShingleKey | ""; pitch?: PitchKey | "" }) {
    if (next.size !== undefined) setSize(next.size);
    if (next.unknown !== undefined) setUnknown(next.unknown);
    if (next.material !== undefined) setMaterial(next.material);
    if (next.pitch !== undefined) setPitch(next.pitch);
    send(next, true);
  }
  function goToForm() {
    send({}, false);
    document.getElementById(targetId)?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }
  const select = "mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-3 font-medium text-black";
  return (
    <div className={`rounded-2xl border-2 border-brand/25 bg-white text-black shadow-sm ${wide ? "p-5" : "p-6"}`} data-estimate-boxes="">
      <Heading className="text-xl font-bold">Free Rough Roof Replacement Estimate</Heading>
      <p className="mt-1 text-sm text-zinc-600">Missouri roof replacement. Pick your roof size, material and pitch.</p>
      <div className={wide ? "mt-4 grid gap-4 lg:grid-cols-3" : "contents"}>
      <div className={wide ? "" : "mt-4"}>
        <label htmlFor={`${uid}-size`} className="flex items-baseline justify-between gap-3 text-base leading-snug font-bold">
          <span>Roof size in squares</span>
          {size && !unknown && <span className="text-sm font-semibold text-zinc-600">≈ {(Number(size) * 100 || 0).toLocaleString("en-US")} sq ft of roof</span>}
        </label>
        <div className="mt-1 flex items-center gap-3">
          <input id={`${uid}-size`} type="number" inputMode="numeric" min={SQ_MIN} max={SQ_MAX} step={1} placeholder="e.g. 18" value={size} disabled={unknown}
            onChange={(e) => change({ size: e.target.value })} className="w-28 rounded-xl border border-zinc-300 bg-white px-3 py-3 font-bold disabled:bg-zinc-200" />
          <input type="range" aria-label="Roof size slider" min={SQ_MIN} max={SQ_MAX} step={1} value={size ? Number(size) || SQ_MIN : SQ_MIN} disabled={unknown}
            onChange={(e) => change({ size: e.target.value })} className="w-full accent-brand" />
        </div>
        <p className="mt-1 text-sm leading-snug text-zinc-600">1 square = 100 sq ft of roof surface (not your home&apos;s floor area). Range {SQ_MIN}-{SQ_MAX}.</p>
        <label className="mt-2 flex items-center gap-2 text-base leading-snug font-bold">
          <input type="checkbox" checked={unknown} onChange={(e) => change({ unknown: e.target.checked })} className="h-5 w-5 accent-brand" />
          I don&apos;t know my roof size
        </label>
      </div>
      <div className={wide ? "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:contents" : "mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2"}>
        <label className="text-base leading-snug font-bold">Material
          <select value={material} onChange={(e) => change({ material: e.target.value as ShingleKey | "" })} className={select}>
            <option value="">Choose a material</option>
            {SHINGLE_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
        </label>
        <label className="text-base leading-snug font-bold">Roof pitch
          <select value={pitch} disabled={custom} onChange={(e) => change({ pitch: e.target.value as PitchKey | "" })} className={select + " disabled:bg-zinc-200"}>
            <option value="">Choose a pitch</option>
            {(Object.keys(PITCHES) as PitchKey[]).map((key) => <option key={key} value={key}>{PITCHES[key].label}</option>)}
          </select>
        </label>
      </div>
      </div>
      <div className="mt-4 rounded-xl border border-brand/20 bg-brand-light p-4 text-center">
        <p className="text-sm font-bold">{custom ? "Clay, metal and slate are custom quotes: we price them after looking at your roof." : unknown ? "No problem: we measure your roof and quote it properly. Send the request form to get started." : ESTIMATE_OFFER_TEXT}</p>
        <button type="button" onClick={goToForm} className="mt-3 rounded-full bg-brand-ink px-6 py-3 font-bold text-white shadow-md shadow-brand/20 hover:bg-brand-ink-dark">Continue to the Request Form</button>
      </div>
      <p className="mt-2 text-sm leading-snug text-zinc-600">Rough estimate only. Your free inspection sets the final price.</p>
    </div>
  );
}

// ── State-aware content for /free-inspection: Illinois visitors see `illinois`, everyone else the default ──────────
export function ShowForState({ illinois, children }: { illinois: ReactNode; children: ReactNode }) {
  const { state } = useContext(PageContext);
  return <>{state === "IL" ? illinois : children}</>;
}

// ── Default content above the form that Illinois visitors don't see, without moving the button they just tapped ────
// Taking it away (or putting it back) would shift everything below it, so the page scrolls by the same amount before the
// screen is drawn. Near the top of the page (big monitors) there may not be enough to scroll: only then is the missing part
// kept, with `illinois` in it when it fits.
export function HideForIllinois({ illinois, children }: { illinois: ReactNode; children: ReactNode }) {
  const { state } = useContext(PageContext);
  return <SteadyHide hidden={state === "IL"} instead={illinois}>{children}</SteadyHide>;
}

class SteadyHide extends Component<{ hidden: boolean; instead: ReactNode; children: ReactNode }> {
  space = createRef<HTMLDivElement>();

  /** Where the chosen state button is on the screen, or null when it isn't on the screen (then nothing needs holding). */
  buttonTop() {
    const button = document.querySelector('[data-project-request] input[name="property_state"]:checked');
    if (!button) return null;
    const { top, bottom } = button.getBoundingClientRect();
    return bottom > 0 && top < window.innerHeight ? top : null;
  }

  getSnapshotBeforeUpdate(before: { hidden: boolean }) {
    return before.hidden === this.props.hidden ? null : this.buttonTop();
  }

  componentDidUpdate(_props: unknown, _state: unknown, top: number | null) {
    if (top === null) return;
    const button = document.querySelector('[data-project-request] input[name="property_state"]:checked')!;
    const moved = () => button.getBoundingClientRect().top - top;
    window.scrollBy({ top: moved(), behavior: "instant" });
    const short = -moved();
    const space = this.space.current;
    if (short <= 0.5 || !space) return;
    space.hidden = false;
    space.style.height = `${short}px`;
    // With a height, the space no longer lets the margins above and below it overlap: take that difference back out.
    space.style.marginBottom = `${-moved()}px`;
    if (space.scrollHeight > space.clientHeight) space.style.visibility = "hidden";
  }

  render() {
    return this.props.hidden ? <div ref={this.space} hidden data-kept-space className="overflow-hidden">{this.props.instead}</div> : this.props.children;
  }
}

// ── Three-way version for /free-inspection: Missouri, Illinois, or no state chosen yet (both phone lines) ─────────
export function ForState({ mo, il, none }: { mo: ReactNode; il: ReactNode; none: ReactNode }) {
  const { state } = useContext(PageContext);
  return <>{state === "IL" ? il : state === "MO" ? mo : none}</>;
}

// ── Sticky mobile bar for /free-inspection: Call (the selected state's number) + Request Inspection ─────────────────
export function ProjectStickyBar() {
  const { state, done } = useContext(PageContext);
  // Starts hidden, so it never flashes over the form before the first visibility check.
  const [formInView, setFormInView] = useState(true);
  const barRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const target = document.getElementById(FORM_ID);
    if (!target || typeof IntersectionObserver === "undefined") return;
    // The form starts on the first phone screen. There the bar shows only if it fits: it may not touch any field or
    // label, so on a short phone it waits. It also leaves once the visitor scrolls into the form or uses a field, and is
    // always back once the form is off screen. Both phone numbers stay at the top of the page.
    let onScreen = true;
    const touchesField = () => {
      const top = window.innerHeight - (barRef.current?.offsetHeight ?? 0);
      return [...target.querySelectorAll('label, legend, select, textarea, button, input:not([name="company"])')].some((el) => {
        const r = el.getBoundingClientRect();
        return r.height > 0 && r.bottom > top && r.top < window.innerHeight;
      });
    };
    const update = () => setFormInView(onScreen && (window.scrollY > 8 || target.contains(document.activeElement) || touchesField()));
    const later = () => setTimeout(update, 0); // after focusout, activeElement is not updated yet
    const screenObserver = new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; update(); });
    screenObserver.observe(target);
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    target.addEventListener("focusin", update);
    target.addEventListener("focusout", later);
    return () => {
      screenObserver.disconnect();
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      target.removeEventListener("focusin", update);
      target.removeEventListener("focusout", later);
    };
  }, []);
  const phone = phoneFor(state);
  function startProject() {
    const target = document.getElementById(FORM_ID);
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
    const first = target?.querySelector<HTMLElement>(done ? `#${RESULT_ID}` : 'input[name="property_state"]');
    first?.focus({ preventScroll: true });
  }
  return (
    <>
      <div aria-hidden="true" className="h-[calc(5rem+env(safe-area-inset-bottom))] md:hidden" />
      <nav ref={barRef} aria-label="Call or start your project" className={`fixed inset-x-0 bottom-0 z-50 border-t border-white/10 bg-black px-3 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] transition-transform md:hidden ${formInView ? "translate-y-full" : ""}`} aria-hidden={formInView || undefined}>
        <div className="grid grid-cols-2 gap-2">
          <a href={phone.href} tabIndex={formInView ? -1 : undefined} className="flex min-h-12 items-center justify-center whitespace-nowrap rounded-full border-2 border-[#1CA3D8] px-1 text-sm font-extrabold text-white">
            Call {phone.display}
          </a>
          <button type="button" onClick={startProject} tabIndex={formInView ? -1 : undefined} className={`${yellowButton.replace("px-6", "px-1")} min-h-12 whitespace-nowrap text-[0.8rem]`}>
            {done ? "View My Request" : "Request Inspection"}
          </button>
        </div>
      </nav>
    </>
  );
}

// ── Ad video: poster first, the video loads only when tapped, never autoplays with sound ───────────────────────
type VideoSource = { poster: string; width: number; height: number; title: string } & ({ src: string; captions?: string; youtubeId?: undefined } | { youtubeId: string; src?: undefined; captions?: undefined });

/** Tap to play. A YouTube video loads its player only after the tap (no-cookie domain), shown whole with sound available. */
export function AdVideo({ video }: { video: VideoSource }) {
  const [playing, setPlaying] = useState(false);
  const ref = useRef<HTMLVideoElement & HTMLIFrameElement>(null);
  useEffect(() => {
    if (!playing) return;
    void ref.current?.play?.().catch(() => {});
    ref.current?.scrollIntoView({ block: "center" }); // clear of the phone call bar and the page header
  }, [playing]);
  return (
    <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-zinc-900" style={{ aspectRatio: `${video.width} / ${video.height}` }}>
      {playing && video.youtubeId ? (
        <iframe ref={ref} src={`https://www.youtube-nocookie.com/embed/${video.youtubeId}?autoplay=1&playsinline=1&rel=0&cc_load_policy=0`} title={video.title} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" className="absolute inset-0 h-full w-full border-0" />
      ) : playing ? (
        <video ref={ref} controls playsInline preload="none" poster={video.poster} width={video.width} height={video.height} className="h-full w-full" title={video.title}>
          <source src={video.src} type="video/mp4" />
          {video.captions && <track kind="captions" src={video.captions} srcLang="en" label="English" default />}
        </video>
      ) : (
        <button type="button" onClick={() => setPlaying(true)} className="group absolute inset-0 h-full w-full" aria-label={`Play video: ${video.title}`}>
          {/* eslint-disable-next-line @next/next/no-img-element -- small poster, dimensions reserved by the box */}
          <img src={video.poster} alt="" width={video.width} height={video.height} loading="lazy" className="h-full w-full object-cover" />
          <span className="absolute bottom-2 left-2 flex h-12 w-12 items-center justify-center rounded-full bg-[#FFD400] text-xl text-black shadow-lg group-hover:scale-105">▶</span>
        </button>
      )}
    </div>
  );
}
