import Image from "next/image";
import Link from "next/link";
import Certifications from "@/components/certifications";
import CostFallback from "@/components/cost-fallback";
import IntakeProof, { ReportLink } from "@/components/intake-proof";
import type { LandingModel } from "@/components/landing-page";
import { PhoneLink } from "@/components/phone-link";
import ProcessSteps from "@/components/process-steps";
import { EstimatePrompt, ProjectRequest } from "@/components/project-request";
import { ROOF_PHOTOS_NOTE } from "@/components/site-proof";
import { INSURANCE_SHORT, PHONES } from "@/lib/business";
import { TWO_WEEK_START_SENTENCE } from "@/lib/free-inspection";
import { visibleProjects } from "@/lib/projects";
import { PAGE_PHOTOS } from "@/lib/site-media";

const title = "text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl";
const body = "text-base leading-relaxed text-zinc-700";

const PLACED = ["inspection", "installation", "brands", "signs", "cost"];

// Same copy, form and trust content as the shared landing page, with the form near the top on phones. Sections are found
// by key, never by position, so editing or reordering the copy can't put text under the wrong heading.
export default function RoofReplacementContent({ model }: { model: LandingModel }) {
  const section = (key: string) => model.sections.find((item) => item.key === key);
  const [inspection, installation, brands, signs, cost] = PLACED.map(section);
  const details = model.sections.filter((item) => !item.key || !PLACED.includes(item.key));
  // The first two sentences sit above the form; the rest of the intro opens the section after it.
  const sentences = model.intro.split(/(?<=[.!?])\s+/);
  const lead = sentences.slice(0, 2).join(" ");
  const rest = sentences.slice(2).join(" ");
  const jobPhotos = PAGE_PHOTOS[model.photoKey ?? ""] ?? [];
  const pair = visibleProjects().find(({ slug }) => slug === "missouri-roof-replacement")?.pairs[0];
  return (
    <main className="text-base leading-normal text-zinc-900 [&_.text-sm]:text-base [&_p.text-xs]:text-base">
      <div data-roof-trust className="border-b border-zinc-200 bg-zinc-50 px-4 py-2">
        <div className="mx-auto flex max-w-6xl flex-wrap gap-x-4 gap-y-1 text-base font-semibold leading-tight text-zinc-700">
          <span>✓ 10-Yr Workmanship Warranty</span>
          <span>✓ 5.0★ Google Reviews</span>
          <span className="hidden lg:inline">✓ BEI Certified: Hail &amp; Wind Damage</span>
          <Link href="/accreditation" className="hidden underline lg:inline">✓ {INSURANCE_SHORT}</Link>
          <span className="hidden lg:inline">✓ Roofing in Missouri</span>
        </div>
      </div>

      <div className="bg-black px-4 pt-5 text-white sm:px-6 lg:py-10">
        <nav aria-label="Breadcrumb" className="mx-auto mb-4 hidden max-w-6xl text-base text-zinc-300 lg:block">
          <Link href="/" className="underline hover:text-white">Home</Link>
          {model.breadcrumbs.map((crumb, index) => (
            <span key={crumb.href}> / {index === model.breadcrumbs.length - 1 ? <span className="text-white">{crumb.name}</span> : <Link href={crumb.href} className="underline hover:text-white">{crumb.name}</Link>}</span>
          ))}
        </nav>
        <div className="mx-auto grid max-w-6xl items-start gap-5 lg:grid-cols-[1fr_minmax(0,30rem)] lg:grid-rows-[auto_1fr] lg:gap-x-12 lg:gap-y-6">
          <div>
            <h1 className="text-balance text-[1.875rem] font-extrabold leading-[1.12] tracking-tight sm:text-5xl">{model.h1}</h1>
            <p className="mt-2 text-base leading-relaxed text-zinc-100 sm:text-xl">{lead}</p>
            <p className="mt-2 text-base font-semibold leading-snug text-zinc-100" data-start-line>{TWO_WEEK_START_SENTENCE}</p>
            <PhoneLink state="MO" className="mt-3 inline-flex min-h-11 items-center rounded-full bg-white px-5 font-bold text-black hover:bg-zinc-200">
              Call {PHONES.MO.display}
            </PhoneLink>
          </div>

          <div id="estimate" className="min-w-0 scroll-mt-20 rounded-2xl border border-brand/30 bg-brand-light p-4 text-black shadow-xl sm:p-6 md:scroll-mt-24 lg:col-start-2 lg:row-span-2">
            <h2 className="mb-2 text-xl font-extrabold leading-tight sm:text-2xl">Request a free roof inspection</h2>
            <div className="mb-3"><ReportLink /></div>
            <ProjectRequest tone="light" defaultState="MO" defaultService={model.defaultService} defaultCity={model.city} footer={<p className="text-center text-base text-zinc-700">During business hours, we call as soon as we receive your request with your free photo-documented options. No spam. ★★★★★ 5.0 Google Rated</p>} />
          </div>
          <div className="min-w-0 space-y-5">
          <IntakeProof />
          <section data-site-proof="roofing" aria-label="See how we work" className="-mx-4 bg-white px-4 py-6 text-zinc-900 sm:-mx-6 sm:px-6 lg:mx-0 lg:rounded-2xl">
            {inspection && <h2 className={title}>{inspection.heading}</h2>}
            {rest && <p className={`mt-2 ${body}`}>{rest}</p>}
            {inspection && <p className={`mt-2 ${body}`}>{inspection.body}</p>}
            {pair?.before && pair.after && (
              <div className="mt-5">
                <h3 className="text-xl font-bold">Photos from our own work</h3>
                <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-6">
                  {[{ ...pair.before, label: "Before" }, { ...pair.after, label: "After" }].map((photo) => (
                    <figure key={photo.src}>
                      <Image src={photo.src} alt={photo.alt} width={photo.width} height={photo.height} sizes="(min-width: 1024px) 290px, 46vw" className="w-full rounded-xl" />
                      <figcaption className={`mt-2 ${body}`}><strong>{photo.label}.</strong> {photo.caption}</figcaption>
                    </figure>
                  ))}
                </div>
              </div>
            )}
          </section>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-5xl space-y-10 px-4 py-10 sm:px-6 sm:py-14">
        <section aria-label="Preliminary estimate">
          {cost && <><h2 className={title}>{cost.heading}</h2><p className={`mt-2 ${body}`}>{cost.body}</p></>}
          <Link href="/blog/roof-replacement-cost-st-louis-mo" className="mt-3 inline-block font-bold text-brand-ink underline">St. Louis roof replacement cost guide</Link>
          <div className="mt-5" data-roof-estimator>
            <EstimatePrompt headingLevel="h3" />
            <CostFallback headingLevel="h3" />
          </div>
        </section>

        {[installation, brands, signs, ...details].map((item) => item && (
          <section key={item.heading}>
            <h2 className={title}>{item.heading}</h2>
            <p className={`mt-2 ${body}`}>{item.body}</p>
            {item.bullets && (
              <ul className={`mt-2 list-disc space-y-2 pl-5 ${body}`}>
                {item.bullets.map((bullet) => <li key={bullet}>{bullet}</li>)}
              </ul>
            )}
            {item === installation && jobPhotos.length > 0 && (
              <div className="mt-5">
                <p className={body}>{ROOF_PHOTOS_NOTE}</p>
                <div className="mt-4 grid gap-5 md:grid-cols-3">
                  {jobPhotos.map((photo) => (
                    <figure key={photo.src}>
                      <Image src={photo.src} alt={photo.alt} width={photo.width} height={photo.height} sizes="(min-width: 768px) 20rem, 100vw" className="aspect-[4/3] w-full rounded-xl object-cover" />
                      <figcaption className={`mt-2 ${body}`}><strong>{photo.label}.</strong> {photo.caption}</figcaption>
                    </figure>
                  ))}
                </div>
              </div>
            )}
          </section>
        ))}
      </div>

      <ProcessSteps variant="roofing" />
      <Certifications />

      <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 sm:py-14">
        <section id="faq" className="scroll-mt-20">
          <h2 className={title}>{model.faqHeading}</h2>
          <div className="mt-4 space-y-3">
            {model.faqs.map(([question, answer]) => (
              <details key={question} className="rounded-xl border border-zinc-200 p-4">
                <summary className="cursor-pointer font-bold">{question}</summary>
                <p className={`mt-2 ${body}`}>{answer}</p>
              </details>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
