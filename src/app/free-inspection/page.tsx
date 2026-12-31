// /free-inspection: advertising landing page for exterior projects in Missouri and Illinois (Mike's brief, Nov 14 2026).
// Rules: Missouri = roofing + exterior; Illinois = exterior only ("coming soon" wording left off here for now, Mike Nov 30 2026). Roofing calls go
// to the Missouri number. Prices come only from pricing.ts, as whole-roof totals, and only after a request is saved.
// Unconfirmed claims (two-week starts, cleanup practices) and missing media (ad video, before/after photos) are switched
// off in src/lib/free-inspection.ts and never shown.
import { Fragment } from "react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { INSURANCE, INSURANCE_SHORT, PHONES } from "@/lib/business";
import JobGallery from "@/components/job-gallery";
import { JOB_GALLERIES, type GalleryKey } from "@/lib/job-galleries";
import { AD_VIDEO, CLEANUP_CONFIRMED, CLEANUP_PRACTICES, FORM_ID, TWO_WEEK_START_CONDITIONS, TWO_WEEK_START_CONFIRMED, TWO_WEEK_START_TEXT, yellowButton } from "@/lib/free-inspection";
import IntakeProof, { ReportLink } from "@/components/intake-proof";
import { IL_REPORT_LABEL, MIKE_PHOTO, SAMPLE_REPORT } from "@/lib/site-media";
import { publicTown, quoteFor, reviews } from "@/lib/reviews";
import { GOOGLE_BUSINESS_URL } from "@/lib/site-pages";
import { AdVideo, ForState, ProjectPageProvider, ProjectRequest, ProjectStickyBar, ShowForState } from "@/components/project-request";
import { PhoneLink } from "@/components/phone-link";

// The ad links carry ?state=MO (Missouri roofing and siding ads) or ?state=IL (Illinois siding ads). It is read on the
// server so the first HTML, the browser title and the form all match the ad (Mike, Dec 9 2026). No tag = neutral page
// with both phone lines, and the form asks for the state first. A visitor can still switch state in the form.
type ArrivalState = "" | "MO" | "IL";
type SearchParams = Promise<Record<string, string | string[] | undefined>>;
async function arrivalState(searchParams: SearchParams): Promise<ArrivalState> {
  const raw = (await searchParams).state;
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim().toUpperCase();
  return value === "MO" || value === "IL" ? value : "";
}

const META: Record<ArrivalState, { title: string; description: string }> = {
  "": {
    title: "Free Inspection | RoofingnearmeSTL",
    description: "Free inspection, clear photos, straightforward answers. Roofing in Missouri. Siding, gutters, soffit, fascia and wraps in Missouri and Illinois.",
  },
  MO: {
    title: "Free Roof Inspection in St. Louis, MO | RoofingnearmeSTL",
    description: "Free roof inspection in St. Louis, MO with clear photos and a written quote before any work. Roofing, siding, gutters, soffit and fascia in Missouri.",
  },
  IL: {
    title: "Free Exterior Inspection in the Metro East | RoofingnearmeSTL",
    description: "Free exterior inspection in the Illinois Metro East with clear photos and a written quote. Siding, gutters, soffit and fascia.",
  },
};

export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  return {
    ...META[await arrivalState(searchParams)],
    alternates: { canonical: "/free-inspection" },
    // Ad landing page: kept out of search so it doesn't compete with the service and city pages.
    robots: { index: false, follow: true },
  };
}

const HEADLINE = "Free inspection. Clear photos. Straightforward answers.";
const MO_HEADLINE = "Free roof inspection in St. Louis. Clear photos. Straight answers.";
const IL_HEADLINE = "Free exterior inspection. Clear photos. Straight answers.";
// Split after a sentence's full stop only, never after an abbreviation such as "St." (St. Louis stays on one line).
const headlineLines = (text: string) => text.split(/(?<!\bSt\.)(?<=\.) /).map((line, i) => <Fragment key={line}>{i > 0 && " "}<span className="block">{line}</span></Fragment>);

const moPhone = (className: string) => <PhoneLink state="MO" className={className}>Missouri roofing &amp; exterior <span className="text-[#1CA3D8]">{PHONES.MO.display}</span></PhoneLink>;
const ilPhone = (className: string, label: string) => <PhoneLink state="IL" className={className}>{label} <span className="text-[#1CA3D8]">{PHONES.IL.display}</span></PhoneLink>;
const headerLink = "block font-bold text-white hover:text-[#1CA3D8]";

const money = (n: number) => `$${n.toLocaleString("en-US")}`;

// Real Google reviews only. A roofing review from an Illinois job stays off this page (it serves Illinois visitors too).
const shownReviews = reviews.filter((r) => !(r.work === "roofing" && r.town?.state === "IL")).slice(0, 2);
const average = reviews.length ? (reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length).toFixed(1) : null;

const STEPS = [
  { title: "We look and take photos.", text: "We check what you asked about and photograph what we find." },
  { title: "We show you what we found.", text: "What needs attention now, what can wait, and when a repair makes sense." },
  { title: "You get your options.", text: "A written quote for your project. Nothing is scheduled until you're ready and we've agreed a time." },
];

const FAQS: { q: string; a: string }[] = [
  { q: "Which services do you offer in each state?", a: `Missouri: roofing, plus siding, gutters and downspouts, gutter cleaning and guards, soffit and fascia, trim wraps, porch and patio decks, house and siding soft washing, gable and wall vents, and Christmas lights. Illinois: the same exterior services.` },
  { q: "What happens after I submit?", a: "Your request is saved and sent to our team right away. During business hours, we call as soon as your request comes in to talk through the project and arrange the next step." },
  { q: "How are appointments confirmed?", a: "We agree a time with you by phone or email. Nothing is booked until we've confirmed a time together." },
  { q: "Which projects qualify for a preliminary estimate?", a: "Only roof replacements on Missouri homes, in 3-Tab or 30-Year Architectural shingles, when you know your roof size. Clay, metal and slate are custom quotes. Other services get a project-specific quote after we review the details." },
  { q: "Why is the estimate only preliminary?", a: "It's based only on the roof size, material and pitch you enter. The real cost depends on verified roof measurements, roof condition, materials and project scope. Your inspection determines the final quote." },
  { q: "What if I don't know my roof size?", a: "Check \"I don't know my roof size\" and send your request anyway. We won't guess a number for you: we measure the roof and then quote it. Roof area isn't the same as your home's floor area, because slopes and overhangs add surface." },
  { q: "How is a project-specific quote worked out?", a: "We look at the work in person, measure, check the condition of what's there, and price the materials and scope you choose. You get the quote before anything is scheduled." },
];

function Section({ id, title, eyebrow, children }: { id?: string; title: string; eyebrow?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="border-t border-white/10 px-4 py-14 sm:px-6">
      <div className="mx-auto max-w-6xl">
        {eyebrow && <p className="text-sm font-bold uppercase tracking-[0.14em] text-[#1CA3D8]">{eyebrow}</p>}
        <h2 className="mt-1 text-3xl font-extrabold text-white">{title}</h2>
        <div className="mt-6">{children}</div>
      </div>
    </section>
  );
}

const whatToExpect = (
  <div className="rounded-2xl border border-white/10 bg-zinc-900 p-5">
    <p className="font-bold text-white">What to expect</p>
    <ul className="mt-3 space-y-2 text-base leading-relaxed text-zinc-200">
      <li>✓ A local team that answers your questions plainly</li>
      <li>✓ Photos of what we find, so you see what we see</li>
      <li>✓ A clear quote before anything is scheduled</li>
    </ul>
  </div>
);

const requestButton = <a href={`#${FORM_ID}`} className={`${yellowButton} px-4 text-sm`}>Request a free inspection</a>;

function Gallery({ job, columns }: { job: GalleryKey; columns?: 2 | 3 }) {
  return (
    <section aria-label={JOB_GALLERIES[job].title} data-project={job}>
      <h2 className="mb-3 text-2xl font-extrabold">{JOB_GALLERIES[job].title}</h2>
      <JobGallery job={job} tone="dark" columns={columns} action={requestButton} />
    </section>
  );
}

export default async function FreeInspectionPage({ searchParams }: { searchParams: SearchParams }) {
  const arrival = await arrivalState(searchParams);
  return (
    <ProjectPageProvider initialState={arrival}>
      <div className="min-h-screen bg-black text-white">
        <header className="border-b border-white/10 px-4 py-2 sm:px-6 sm:py-3">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
            <Link href="/" aria-label="RoofingnearmeSTL home" className="flex items-center">
              <Image src="/logo-white.png" alt="RoofingnearmeSTL" width={1400} height={1085} sizes="96px" priority className="h-12 w-auto sm:h-16" />
            </Link>
            <div className="text-right text-xs leading-tight sm:text-sm">
              {/* Once a state is known (ad tag or the visitor's choice), only that state's line shows. */}
              <ForState
                mo={<>{moPhone(headerLink)}<span className="mt-1 block text-zinc-300">24/7 emergency roof repair</span></>}
                il={ilPhone(headerLink, "Illinois siding, gutters, soffit & fascia")}
                none={<>{moPhone(headerLink)}{ilPhone(`mt-1 ${headerLink}`, "Illinois exterior")}</>}
              />
            </div>
          </div>
        </header>

        <main>
          <section className="px-4 pt-3 pb-12 sm:px-6 lg:pt-12">
            {/* Mobile: headline, short copy, then the form. Desktop: copy and media on the left, form on the right. */}
            <div className="mx-auto grid max-w-6xl gap-4 lg:gap-8 lg:grid-cols-[1fr_minmax(0,30rem)] lg:grid-rows-[auto_1fr] lg:gap-x-12">
              <div>
                <p className="text-[0.7rem] font-bold uppercase tracking-[0.1em] text-[#1CA3D8] sm:text-sm sm:tracking-[0.14em]">RoofingnearmeSTL · <ForState mo="St. Louis, MO" il="Illinois Metro East" none="St. Louis Metro Area" /></p>
                <h1 className="mt-1 text-[1.5rem] font-black leading-[1.15] tracking-tight sm:mt-2 sm:text-5xl lg:text-[2.6rem]"><ForState mo={headlineLines(MO_HEADLINE)} il={headlineLines(IL_HEADLINE)} none={headlineLines(HEADLINE)} /></h1>
                {TWO_WEEK_START_CONFIRMED && (
                  <div data-start-line className="mt-2 sm:mt-4">
                    <p className="text-lg font-extrabold leading-snug text-[#FFD400] sm:text-[1.35rem]">{TWO_WEEK_START_TEXT}</p>
                    <p className="text-base leading-snug text-zinc-100 sm:text-lg">{TWO_WEEK_START_CONDITIONS}</p>
                  </div>
                )}
                {/* The ad is a video of Mike: his face and the rating are on the first screen, so visitors know they're in the right place.
                    Desktop skips the small photo: the Meet Mike video is right below. */}
                <div data-hero-mike className="mt-2 flex items-center gap-3 sm:mt-4 sm:gap-4">
                  <Image src={MIKE_PHOTO.src} alt="Mike, owner of RoofingnearmeSTL" width={MIKE_PHOTO.width} height={MIKE_PHOTO.height} sizes="96px" loading="eager" className="h-20 w-20 shrink-0 rounded-full border-2 border-[#1CA3D8] object-cover sm:h-24 sm:w-24 lg:hidden" />
                  <div className="min-w-0">
                    <p className="text-base leading-snug text-zinc-200 sm:text-lg sm:leading-relaxed">We show you what needs attention now, what can wait, and when a repair makes sense.</p>
                    <p className="mt-1 text-sm font-bold leading-snug text-white sm:text-base">Mike, owner{average && <> · <span className="whitespace-nowrap"><span aria-hidden="true" className="text-[#FFD400]">★</span> {average} Google rating</span></>}</p>
                  </div>
                </div>
              </div>

              {/* Right column on desktop. Phones: the form comes straight after the headline. */}
              <div className="space-y-4 lg:row-span-2 lg:self-start">
                <div id={FORM_ID} className="scroll-mt-4 rounded-2xl border border-white/15 bg-zinc-900 p-4 shadow-xl sm:p-6">
                  <h2 className="text-xl font-extrabold sm:text-2xl">Request a free inspection</h2>
                  <p className="mb-2 hidden text-sm sm:mt-1 sm:mb-4 sm:block sm:text-base text-zinc-300">Tell us about the property first, then how to reach you.</p>
                  <ReportLink tone="dark" />
                  <ProjectRequest defaultState={arrival} />
                </div>
                <div className="hidden lg:block">{whatToExpect}</div>
              </div>

              {/* Desktop: beside the form. Phones: straight after it. The report is labelled as a roof inspection example. */}
              <div className="space-y-4 lg:self-start">
                {AD_VIDEO && <AdVideo video={AD_VIDEO} />}
                <IntakeProof tone="dark" />
                <div className="lg:hidden">{whatToExpect}</div>
              </div>
            </div>

            {/* Every approved photo of both jobs. Illinois: the exterior gallery only. */}
            <div className="mx-auto mt-8 max-w-6xl space-y-12 lg:mt-12">
              <ShowForState illinois={<Gallery job="st-louis-metro-siding-gutters-fascia" />}>
                <div className="space-y-12"><Gallery job="missouri-roof-replacement" /><Gallery job="st-louis-metro-siding-gutters-fascia" /></div>
              </ShowForState>
              <p className="text-sm"><a href="/our-work" target="_blank" rel="noopener" className="font-bold text-[#1CA3D8] underline">See more of our work</a> <span className="text-zinc-400">(opens in a new tab)</span></p>
            </div>
          </section>

          <Section id="how-it-works" eyebrow="How it works" title="Three steps, no pressure">
            <ol className="grid gap-4 md:grid-cols-3">
              {STEPS.map((step, i) => (
                <li key={step.title} className="rounded-2xl border border-white/10 bg-zinc-900 p-5">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#1CA3D8] font-black text-black">{i + 1}</span>
                  <p className="mt-3 font-extrabold">{step.title}</p>
                  <p className="mt-1 text-base leading-relaxed text-zinc-300">{step.text}</p>
                  {i === 1 && <p className="mt-2 text-base"><a href={SAMPLE_REPORT} target="_blank" rel="noopener" className="font-bold text-[#1CA3D8] underline">View the sample roof report</a><span className="block text-sm"><ShowForState illinois={IL_REPORT_LABEL}>Roof inspection example</ShowForState></span></p>}
                </li>
              ))}
            </ol>
          </Section>

          <Section id="trust" eyebrow="Why homeowners choose us" title="Straight answers, backed up">
            <div className="grid gap-4 md:grid-cols-3">
              <div className="rounded-2xl border border-white/10 bg-zinc-900 p-5">
                <p className="font-extrabold">10-Year Workmanship Warranty</p>
                <p className="mt-1 text-sm text-zinc-300">Covers our workmanship on the work we do. The manufacturer warranty applies to the materials we install. Ask us how it applies to your project.</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-zinc-900 p-5">
                <p className="font-extrabold">{INSURANCE_SHORT}</p>
                <p className="mt-1 text-sm text-zinc-300">General liability coverage of {money(INSURANCE.eachOccurrence)} per occurrence and {money(INSURANCE.generalAggregate)} aggregate. <Link href="/accreditation" className="underline">See our insurance and certificates</Link>.</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-zinc-900 p-5">
                <p className="font-extrabold">Building Experts Institute certificates</p>
                <p className="mt-1 text-sm text-zinc-300">Mike Williamson completed Building Experts Institute certification in hail and wind damage identification, installation, and building code for asphalt shingle roofs.</p>
              </div>
            </div>
            {shownReviews.length > 0 && (
              <div className="mt-8">
                <p className="text-zinc-200"><span className="text-[#FFD400]">★★★★★</span> {average} Google rating · <a href={GOOGLE_BUSINESS_URL} target="_blank" rel="noopener noreferrer" className="font-bold text-[#1CA3D8] underline">Read our reviews on Google</a></p>
                <ul className="mt-4 grid gap-4 md:grid-cols-2">
                  {shownReviews.map((review) => (
                    <li key={`${review.author}-${review.date}`} className="rounded-2xl border border-white/10 bg-zinc-900 p-5">
                      <blockquote className="text-zinc-100">&ldquo;{quoteFor(review)}&rdquo;</blockquote>
                      <p className="mt-3 text-sm font-bold">{review.author}{publicTown(review) ? <span className="font-normal text-zinc-400">, {publicTown(review)}</span> : null}</p>
                      <p className="text-xs text-zinc-400">Google review · {review.work === "roofing" ? (review.town?.state === "MO" ? "Missouri roofing customer" : "Roofing customer") : "Exterior project"}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Section>

          {CLEANUP_CONFIRMED && (
            <Section id="cleanup" eyebrow="Respect for your property" title="How we clean up">
              <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {CLEANUP_PRACTICES.map((item) => (
                  <li key={item.title} className="rounded-2xl border border-[#1CA3D8]/40 bg-zinc-900 p-5">
                    <p className="font-extrabold">{item.title}</p>
                    <p className="mt-1 text-sm text-zinc-300">{item.text}</p>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <Section id="missouri-roofing" eyebrow="Missouri roofing" title="Shingle brands we install in Missouri">
            <p className="max-w-3xl text-zinc-200">For Missouri roofing projects we install shingles from Owens Corning, CertainTeed, TAMKO and IKO. The manufacturer warranty applies to the materials we install.</p>
          </Section>

          <Section id="faq" eyebrow="Questions" title="Good to know before you start">
            <div className="space-y-3">
              {FAQS.map((item) => (
                <details key={item.q} className="rounded-2xl border border-white/10 bg-zinc-900 p-4">
                  <summary className="cursor-pointer font-bold">{item.q}</summary>
                  <p className="mt-2 text-zinc-300">{item.a}</p>
                </details>
              ))}
            </div>
          </Section>

          <section className="border-t border-white/10 px-4 py-14 text-center sm:px-6">
            <h2 className="text-3xl font-extrabold">Let&apos;s Talk About Your Project.</h2>
            <p className="mt-2 text-zinc-300">One short form, then a real person gets back to you.</p>
            <a href={`#${FORM_ID}`} className={`${yellowButton} mt-6`}>Request a Free Inspection</a>
            <p className="mt-4 text-base leading-relaxed text-zinc-300"><ForState
              mo={<>Or call <PhoneLink state="MO" className="font-bold whitespace-nowrap text-[#1CA3D8]">{PHONES.MO.display}</PhoneLink></>}
              il={<>Or call <PhoneLink state="IL" className="font-bold whitespace-nowrap text-[#1CA3D8]">{PHONES.IL.display}</PhoneLink></>}
              none={<>Or call Missouri <PhoneLink state="MO" className="font-bold whitespace-nowrap text-[#1CA3D8]">{PHONES.MO.display}</PhoneLink> · Illinois exterior <PhoneLink state="IL" className="font-bold whitespace-nowrap text-[#1CA3D8]">{PHONES.IL.display}</PhoneLink></>}
            /></p>
          </section>
        </main>

        <footer className="border-t border-white/10 px-4 py-10 text-sm text-zinc-400 sm:px-6">
          <div className="mx-auto flex max-w-6xl flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div>
              <p className="font-bold text-white">RoofingnearmeSTL</p>
              <p>421 Janice Dr, Waterloo, IL 62298</p>
              <p>Roofing in Missouri · Siding, gutters, soffit &amp; fascia in MO + IL</p>
            </div>
            <nav aria-label="Company" className="flex flex-wrap gap-x-5 gap-y-2">
              <Link href="/" className="hover:text-white">Home</Link>
              <Link href="/services" className="hover:text-white">Services</Link>
              <Link href="/areas-we-serve" className="hover:text-white">Areas We Serve</Link>
              <Link href="/accreditation" className="hover:text-white">Insurance &amp; Certifications</Link>
              <Link href="/questions" className="hover:text-white">Questions</Link>
              <Link href="/privacy" className="hover:text-white">Privacy Policy</Link>
            </nav>
          </div>
          <p className="mx-auto mt-6 max-w-6xl text-xs">© {new Date().getFullYear()} RoofingnearmeSTL</p>
        </footer>
        <ProjectStickyBar />
      </div>
    </ProjectPageProvider>
  );
}
