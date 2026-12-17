import Image from "next/image";
import Link from "next/link";
import CostFallback from "@/components/cost-fallback";
import type { LandingModel } from "@/components/landing-page";
import { PhoneLink } from "@/components/phone-link";
import { EstimatePrompt, ProjectRequest } from "@/components/project-request";
import { ROOF_PHOTOS_NOTE, SampleReportLink } from "@/components/site-proof";
import { INSURANCE_SHORT, PHONES } from "@/lib/business";
import { TWO_WEEK_START_SENTENCE } from "@/lib/free-inspection";
import { visibleProjects } from "@/lib/projects";

const title = "text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl";
const body = "text-base leading-relaxed text-zinc-700";

export default function RoofReplacementContent({ model }: { model: LandingModel }) {
  const [inspection, installation, brands, signs, cost, ...details] = model.sections;
  const pair = visibleProjects().find(({ slug }) => slug === "missouri-roof-replacement")?.pairs[0];
  return (
    <main className="text-base leading-normal text-zinc-900 [&_.text-sm]:text-base">
      <div data-roof-trust className="border-b border-zinc-200 bg-zinc-50 px-4 py-2">
        <div className="mx-auto flex max-w-6xl flex-wrap gap-x-4 gap-y-1 text-base font-semibold leading-tight text-zinc-700">
          <span>✓ 10-Yr Workmanship Warranty</span>
          <span>✓ 5.0★ Google Reviews</span>
          <Link href="/accreditation" className="hidden underline lg:inline">✓ {INSURANCE_SHORT}</Link>
        </div>
      </div>

      <div className="bg-black px-4 pt-5 text-white sm:px-6 lg:py-10">
        <div className="mx-auto grid max-w-6xl items-start gap-5 lg:grid-cols-[1fr_minmax(0,30rem)] lg:grid-rows-[auto_1fr] lg:gap-x-12 lg:gap-y-6">
          <div>
            <h1 className="text-balance text-[1.875rem] font-extrabold leading-[1.12] tracking-tight sm:text-5xl">{model.h1}</h1>
            <p className="mt-2 text-base leading-relaxed text-zinc-100 sm:text-xl">{model.intro}</p>
            <p className="mt-2 text-base font-semibold leading-snug text-zinc-100" data-start-line>{TWO_WEEK_START_SENTENCE}</p>
            <PhoneLink state="MO" className="mt-3 inline-flex min-h-11 items-center rounded-full bg-white px-5 font-bold text-black hover:bg-zinc-200">
              Call {PHONES.MO.display}
            </PhoneLink>
          </div>

          <div id="estimate" className="min-w-0 scroll-mt-20 rounded-2xl border border-brand/30 bg-brand-light p-4 text-black shadow-xl sm:p-6 md:scroll-mt-24 lg:col-start-2 lg:row-span-2">
            <h2 className="mb-2 text-xl font-extrabold leading-tight sm:text-2xl">Request a free roof inspection</h2>
            <ProjectRequest tone="light" defaultState="MO" defaultService={model.defaultService} defaultCity={model.city} />
          </div>
          <section data-site-proof="roofing" aria-labelledby="replacement-proof" className="-mx-4 bg-white px-4 py-6 text-zinc-900 sm:-mx-6 sm:px-6 lg:mx-0 lg:rounded-2xl">
            <h2 id="replacement-proof" className={title}>{inspection.heading}</h2>
            <p className={`mt-2 ${body}`}>{inspection.body}</p>
            <div className="mt-3"><SampleReportLink /></div>
            {pair?.before && pair.after && (
              <div className="mt-5">
                <h3 className="text-xl font-bold">Photos from our own work</h3>
                <p className={`mt-1 ${body}`}>{ROOF_PHOTOS_NOTE}</p>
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

      <div className="mx-auto max-w-5xl space-y-10 px-4 py-10 sm:px-6 sm:py-14">
        <section aria-labelledby="replacement-cost">
          <h2 id="replacement-cost" className={title}>What a roof replacement costs</h2>
          <p className={`mt-2 ${body}`}>{cost.body}</p>
          <Link href="/blog/roof-replacement-cost-st-louis-mo" className="mt-3 inline-block font-bold text-brand-ink underline">St. Louis roof replacement cost guide</Link>
          <div className="mt-5" data-roof-estimator>
            <EstimatePrompt headingLevel="h3" />
            <CostFallback headingLevel="h3" />
          </div>
        </section>

        <section>
          <h2 className={title}>{installation.heading}</h2>
          <p className={`mt-2 ${body}`}>{installation.body}</p>
          <ul className={`mt-2 list-disc space-y-2 pl-5 ${body}`}>
            {installation.bullets?.map((bullet) => <li key={bullet}>{bullet}</li>)}
          </ul>
          <h3 className="mt-5 text-xl font-bold">{brands.heading}</h3>
          <p className={`mt-2 ${body}`}>{brands.body}</p>
        </section>

        <section>
          <h2 className={title}>{signs.heading}</h2>
          <p className={`mt-2 ${body}`}>{signs.body}</p>
        </section>

        {details.map((section) => (
          <section key={section.heading}>
            <h2 className={title}>{section.heading}</h2>
            <p className={`mt-2 ${body}`}>{section.body}</p>
            {section.bullets && (
              <ul className={`mt-2 list-disc space-y-2 pl-5 ${body}`}>
                {section.bullets.map((bullet) => <li key={bullet}>{bullet}</li>)}
              </ul>
            )}
          </section>
        ))}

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
