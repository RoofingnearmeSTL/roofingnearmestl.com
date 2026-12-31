import BrandHeader from "@/components/brand-header";
import BrandFooter from "@/components/brand-footer";
import EmergencyBar from "@/components/emergency-bar";
import HeroBackground from "@/components/hero-background";
import ProcessSteps from "@/components/process-steps";
import Certifications from "@/components/certifications";
import Link from "next/link";
import { FACEBOOK_REVIEWS_URL, FACEBOOK_REVIEW_COUNT, GOOGLE_REVIEWS_URL, GOOGLE_REVIEW_COUNT, businessSchema, faqSchema, homeFaqs, jsonLd, sitePages, websiteSchema } from "@/lib/site-pages";
import ReviewsSection, { Stars } from "@/components/reviews-section";
import { TOP_REVIEW } from "@/lib/reviews";
import MikeStatement, { MikeIntro } from "@/components/mike-statement";
import { MIKE_FORM_LINE } from "@/lib/site-media";
import HomeProjects from "@/components/home-projects";
import ServiceAreaDirectory from "@/components/service-area-directory";
import CostFallback from "@/components/cost-fallback";
import { EstimatePrompt, HideForIllinois, ProjectPageProvider, ProjectRequest } from "@/components/project-request";
import IntakeProof, { ReportLink } from "@/components/intake-proof";
import { EXTERIOR_SERVICE_BULLETS, INSURANCE_SHORT } from "@/lib/business";
import { TWO_WEEK_START_CONDITIONS, TWO_WEEK_START_CONFIRMED, TWO_WEEK_START_TEXT } from "@/lib/free-inspection";

/** Reviews, warranty and same-day evaluation. Desktop: a compact row at the top of the form. Phones: under the form fields.
 * Phones and small laptops: the reviews get their own row, so every word fits inside its box. */
function FormBadges({ className }: { className: string }) {
  const tile = "rounded-xl border border-brand bg-brand px-2 py-2.5 text-center text-white shadow-sm";
  const big = "block text-base font-extrabold leading-tight sm:text-lg";
  const review = "block text-[15px] font-extrabold leading-tight tracking-tight"; // both site names fit on one line on desktop
  const small = "block text-[11px] font-semibold uppercase leading-snug tracking-wide text-white/90 sm:text-xs";
  return (
    <div data-form-badges className={`grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3 ${className}`}>
      <div className={`${tile} col-span-2 grid grid-cols-2 sm:col-span-1 sm:block lg:col-span-2 lg:grid xl:col-span-1 xl:block`}>
        <div>
          <a href={GOOGLE_REVIEWS_URL} target="_blank" rel="noopener noreferrer" className={`${review} underline`}>5.0★ Google</a>
          <span className={small}>{GOOGLE_REVIEW_COUNT} reviews</span>
        </div>
        <div className="sm:mt-1.5 lg:mt-0 xl:mt-1.5">
          <a href={FACEBOOK_REVIEWS_URL} target="_blank" rel="noopener noreferrer" className={`${review} underline`}>5.0★ Facebook</a>
          <span className={small}>{FACEBOOK_REVIEW_COUNT} reviews</span>
        </div>
      </div>
      <div className={tile}><span className={big}>10-Yr</span><span className={small}>Workmanship Warranty</span></div>
      <div className={tile}><span className={big}>Same Day</span><span className={small}>Free Honest Evaluation</span><span className="mt-0.5 block text-[11px] leading-snug text-white/85">When our schedule allows</span></div>
    </div>
  );
}

/** One real review under "Why Your Neighbors Chose Us". It's about a roof, so it hides when a visitor picks Illinois, without moving the form.
 * On a big monitor at the top of the page its space stays, with our Illinois services in it (the wording of our Illinois pages). */
function TopReview() {
  if (!TOP_REVIEW?.highlight) return null;
  return (
    <HideForIllinois illinois={
      <div className="flex min-h-full flex-col justify-center rounded-xl border border-brand/30 bg-white px-4 py-3 text-sm leading-snug text-zinc-800 shadow-sm">
        <p className="font-bold text-black">One local crew for the outside of your home:</p>
        <ul className="mt-1 list-disc space-y-1 pl-5">{EXTERIOR_SERVICE_BULLETS.slice(0, 3).map((service) => <li key={service}>{service}</li>)}</ul>
      </div>
    }>
      <figure data-top-review className="mb-4 rounded-xl border border-brand/30 bg-white p-4 shadow-sm">
        <blockquote className="text-sm leading-relaxed text-zinc-800">&ldquo;{TOP_REVIEW.highlight}&rdquo;</blockquote>
        <figcaption className="mt-2 text-sm text-zinc-600"><Stars rating={TOP_REVIEW.rating} /> <b className="text-black">{TOP_REVIEW.author}</b> · <span className="whitespace-nowrap">Google review</span></figcaption>
      </figure>
    </HideForIllinois>
  );
}

export default function Home() {
  // Server page: only the project request form (with the form-first rough estimate) runs in the browser.
  return (
    <ProjectPageProvider>
    <div className="min-h-screen bg-white text-zinc-900">
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd({ "@context": "https://schema.org", "@graph": [websiteSchema, businessSchema, faqSchema(homeFaqs)] })} />
      <EmergencyBar />
      <BrandHeader />

      <div className="bg-[#f9fafb] border-b border-zinc-200 py-2">
        <div className="max-w-7xl mx-auto px-6 flex flex-wrap justify-center lg:justify-between gap-3 text-xs font-bold text-zinc-600">
          <Link href="/accreditation" className="hover:text-black">✓ {INSURANCE_SHORT}</Link>
          <span>✓ 10-Yr Workmanship Warranty</span>
          <span>✓ 5.0★ Google Reviews</span>
          <span>✓ BEI Certified: Hail &amp; Wind Damage</span>
          <span>✓ Roofing in Missouri · Siding &amp; Gutters in MO + IL</span>
        </div>
      </div>

      <main id="main">
      <section className="relative isolate bg-black">
        <HeroBackground />
        <div className="max-w-[90rem] mx-auto px-6 py-6 lg:py-12 grid lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] gap-6 lg:gap-8 items-start">
        <div className="lg:col-start-1 lg:row-start-1">
          <MikeIntro>
          <div className="inline-flex bg-brand-light text-black border border-brand/20 px-4 py-1.5 rounded-full text-sm font-bold mb-4">✓ RoofingnearmeSTL · St. Louis Metro Area</div>
          <h1 className="text-white tracking-tight leading-[1.1]">
            <span className="font-extrabold text-4xl sm:text-5xl">Don&apos;t Replace Yet!</span><br/>
            <span className="font-bold text-2xl sm:text-3xl">Get a Free Photo-Documented</span><br/>
            <span className="font-bold text-2xl sm:text-3xl">Roof Report.</span>
          </h1>
          </MikeIntro>
          {TWO_WEEK_START_CONFIRMED && (
            <div data-start-line className="mt-4">
              <p className="text-lg font-extrabold leading-snug text-[#FFD400] sm:text-[1.35rem]">{TWO_WEEK_START_TEXT}</p>
              <p className="text-base leading-snug text-zinc-100 sm:text-lg">{TWO_WEEK_START_CONDITIONS}</p>
            </div>
          )}
          <p className="text-zinc-200 text-base sm:text-lg leading-snug sm:leading-relaxed mt-3 sm:mt-4">{"RoofingnearmeSTL is a local crew based in Waterloo, IL. During business hours, we call as soon as we receive your request — with the right information to help you take the next step. Fill out what's needed below and we look forward to talking soon and sharing your free photo-documented options."}</p>
        </div>

        <div id="estimate" className="lg:col-start-2 lg:row-start-1 lg:row-span-2 bg-brand-light border-2 border-brand/30 rounded-2xl p-7 shadow-xl scroll-mt-40">
          <FormBadges className="mb-5 hidden lg:grid" />
          <h2 className="text-black font-bold text-2xl leading-tight">Get Your Free Honest Evaluation in 30 Seconds</h2>
          <MikeStatement className="mt-4" quote={MIKE_FORM_LINE} />
          <p className="text-zinc-600 text-sm mt-4 mb-3"><span className="text-brand-ink font-bold">★★★★★ 5.0 Google Reviews</span> - Why Your Neighbors Chose Us</p>
          <TopReview />
          <div className="mb-4"><ReportLink /></div>
          <ProjectRequest tone="light" footer={<p className="text-sm text-zinc-600 text-center">No spam. ★★★★★ 5.0 Google Rated</p>} />
          <FormBadges className="mt-5 lg:hidden" />
        </div>

        <div className="lg:col-start-1 lg:row-start-2">
          <IntakeProof wide />
        </div>

        {/* Desktop: across both columns, under the video, report and form. */}
        <div className="lg:col-span-2 lg:row-start-3">
          <EstimatePrompt wide />
        </div>
        </div>
      </section>

      <section aria-label="Roof replacement cost" className="bg-white px-6 pt-4">
        <div className="max-w-4xl mx-auto">
          <CostFallback />
          <p className="mt-2 text-sm text-center"><Link href="/blog/roof-replacement-cost-st-louis-mo" className="font-bold text-brand-ink underline">Full 2026 St. Louis roof cost guide →</Link></p>
        </div>
      </section>

      <section id="services" className="bg-brand-light/50 py-16 scroll-mt-40">
        <div className="max-w-7xl mx-auto px-6">
          <h2 className="text-black font-extrabold text-3xl text-center">We Document Damage. We Don&apos;t Just Sell Roofs.</h2>
          <p className="text-zinc-600 text-center max-w-3xl mx-auto mt-4 leading-relaxed">Free Photo-Documented: Shingle ID + Damage Evidence + Repair vs Replace Options. That&apos;s Why Your Neighbors Chose Us.</p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-10">
            {[["DON'T REPLACE YET!", "Free Honest Evaluation - Should you repair or replace? We show you the photos."], ["Storm Damage? Aging Roof?", "Free Photo-Documented Report - We photograph what we see. Shingle ID + Damage Photos + Repair vs Replace options you keep. We document damage, we don't just sell roofs."], ["Aging Roof?", "Is it time? We document granular loss, seal strip failure, and remaining life."], ["Roof Repair", "Leak stopped today. No pushy replacement pitch unless photos prove you need it."], ["Retail Upgrades Welcome - F&I Available", "Roof • Siding • Gutters • Soffit & Fascia. One local crew."], ["Why Your Neighbors Chose Us", "Serving the St. Louis Metro Area: roofing in Missouri; siding, gutters, soffit, fascia and more exterior work on both sides of the river. Local. Reliable. Protecting What Matters."]].map(([title, description]) => (
              <article key={title} className="bg-white border-2 border-zinc-200 rounded-2xl p-6 shadow-sm hover:border-brand/40 transition-colors">
                <h3 className="text-black font-bold text-lg">{title}</h3>
                <p className="text-zinc-600 text-sm leading-relaxed mt-2">{description}</p>
              </article>
            ))}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-10">
            <nav aria-label="Roofing Services" className="bg-white border-2 border-zinc-200 rounded-2xl p-6 shadow-sm">
              <h3 className="text-black font-bold text-lg"><Link href="/services" className="hover:text-brand-ink">Roofing &amp; Exterior Services</Link></h3>
              <ul className="mt-3 flex flex-wrap gap-2">
                {sitePages.filter((page) => page.kind === "service").map((page) => (
                  <li key={page.slug}><Link href={`/${page.slug}`} className="inline-block bg-brand-light border border-brand/20 text-black hover:border-brand rounded-full px-4 py-2 text-sm font-bold">{page.navLabel} →</Link></li>
                ))}
              </ul>
            </nav>
            <nav aria-label="Areas We Serve" className="bg-white border-2 border-zinc-200 rounded-2xl p-6 shadow-sm">
              <h3 className="text-black font-bold text-lg"><Link href="/areas-we-serve" className="hover:text-brand-ink">Areas We Serve</Link></h3>
              <ServiceAreaDirectory compact />
              <Link href="/areas-we-serve" className="mt-3 inline-block text-sm font-bold text-brand-ink underline">All service areas →</Link>
            </nav>
          </div>
        </div>
      </section>

      <HomeProjects />
      <ReviewsSection />
      <ProcessSteps />
      <Certifications />

      <section id="faq" className="max-w-4xl mx-auto px-6 py-16 scroll-mt-40">
        <h2 className="text-black font-extrabold text-3xl text-center">Free Honest Evaluation: Repair or Replace?</h2>
        <div className="mt-8 space-y-4">
          {homeFaqs.map(([question, answer]) => (
            <details key={question} className="bg-white border border-zinc-200 rounded-xl p-5">
              <summary className="text-black font-bold cursor-pointer focus-visible:outline-brand">{question}</summary>
              <p className="text-zinc-600 text-sm leading-relaxed mt-3 whitespace-pre-line">{answer}</p>
            </details>
          ))}
        </div>
      </section>

      </main>

      <BrandFooter />
    </div>
    </ProjectPageProvider>
  );
}
