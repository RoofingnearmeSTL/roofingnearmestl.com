import EstimateLink from "./estimate-link";
import Image from "next/image";
import Link from "next/link";
import { FACEBOOK_URL, GOOGLE_BUSINESS_URL, SITE_URL, servicePages } from "@/lib/site-pages";
import ReviewButtons from "./review-buttons";
import { visibleProjects } from "@/lib/projects";
import MobileCallBar from "./mobile-call-bar";
import { PHONES, type State } from "@/lib/business";
import { PhoneLink } from "@/components/phone-link";

// Facebook's own share dialog via a plain link: no Facebook SDK, no tracking script, no like-gating.
const FACEBOOK_SHARE_URL = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(`${SITE_URL}/?utm_source=facebook&utm_medium=social&utm_campaign=share`)}`;

export default function BrandFooter({ state, showCallBar = true, keepCallBarClearOf }: { state?: State; showCallBar?: boolean; keepCallBarClearOf?: string }) {
  const illinois = state === "IL";
  const phones: State[] = state ? [state] : ["MO", "IL"];
  return <>
    <footer className="bg-black px-6 py-12 text-white">
    <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-8 text-center md:flex-row md:text-left">
      <div><Link href="/"><Image src="/logo-white.png" alt="RoofingnearmeSTL" width={180} height={135} className="mx-auto w-[180px] h-auto md:mx-0" /></Link><p className="mt-4 text-sm text-zinc-400">Local. Reliable. Protecting what matters.</p></div>
      <div className="space-y-3 text-sm">
        <p>{illinois ? "Siding, Gutters, Soffit & Fascia in Illinois" : "Roofing in Missouri • Siding, Gutters, Soffit & Fascia in MO + IL"} • 10-Yr Workmanship Warranty</p>
        {phones.map((line) => <p key={line}><PhoneLink state={line} className="font-bold text-brand">{PHONES[line].label}</PhoneLink></p>)}
        <div className="flex flex-wrap justify-center gap-x-5 gap-y-2 md:justify-start"><Link href="/services" className="text-zinc-400 hover:text-white">Services</Link><Link href="/areas-we-serve" className="text-zinc-400 hover:text-white">Areas We Serve</Link>{visibleProjects().length > 0 && <Link href="/our-work" className="text-zinc-400 hover:text-white">Our Work</Link>}{!illinois && <Link href="/blog/roof-replacement-cost-st-louis-mo" className="text-zinc-400 hover:text-white">Roof Cost</Link>}<Link href="/questions" className="text-zinc-400 hover:text-white">Questions</Link><Link href="/accreditation" className="text-zinc-400 hover:text-white">Insurance &amp; Certifications</Link><EstimateLink className="text-zinc-400 hover:text-white">Free Estimate</EstimateLink></div><nav aria-label="Services" className="flex flex-wrap justify-center gap-x-4 gap-y-2 md:justify-start">{servicePages.filter((page) => !illinois || page.scope === "exterior").map((page) => <Link key={page.slug} href={`/${page.slug}`} className="text-zinc-400 hover:text-white">{page.navLabel}</Link>)}</nav><div className="flex flex-wrap items-center justify-center gap-3 md:justify-start"><span className="text-zinc-400">Find us on:</span><a href={FACEBOOK_URL} target="_blank" rel="noopener noreferrer" aria-label="Follow RoofingnearmeSTL on Facebook" className="inline-flex min-h-10 items-center gap-2 rounded-full bg-[#1877F2] px-3 py-1.5 font-bold text-white hover:opacity-90"><svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4"><path d="M14 8.5V6.6c0-.8.2-1.3 1.4-1.3H17V2.2C16.7 2.1 15.7 2 14.6 2 12.2 2 10.6 3.4 10.6 6.1v2.4H8v3.4h2.6V22H14v-10.1h2.7l.4-3.4H14Z" /></svg>Follow us</a><a href={FACEBOOK_SHARE_URL} target="_blank" rel="noopener noreferrer" aria-label="Share RoofingnearmeSTL on Facebook" className="inline-flex min-h-10 items-center gap-2 rounded-full border border-[#1877F2] px-3 py-1.5 font-bold text-white hover:bg-[#1877F2]"><svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4"><path d="M14 8.5V6.6c0-.8.2-1.3 1.4-1.3H17V2.2C16.7 2.1 15.7 2 14.6 2 12.2 2 10.6 3.4 10.6 6.1v2.4H8v3.4h2.6V22H14v-10.1h2.7l.4-3.4H14Z" /></svg>Share</a><a href={GOOGLE_BUSINESS_URL} target="_blank" rel="noopener noreferrer" aria-label="RoofingnearmeSTL on Google Maps" className="inline-flex min-h-10 items-center gap-2 rounded-full bg-white px-3 py-1.5 font-bold text-black hover:bg-zinc-200"><span aria-hidden="true" className="font-black text-[#4285F4]">G</span>Google</a></div><div><p className="mb-2 text-zinc-400">Worked with us? We&apos;d appreciate a review:</p><ReviewButtons placement="footer" size="sm" className="justify-center md:justify-start" /></div><p className="text-xs text-zinc-400">© {new Date().getFullYear()} RoofingnearmeSTL · <Link href="/privacy" className="underline hover:text-white">Privacy Policy</Link></p></div>
    </div>
  </footer>
    {showCallBar && <MobileCallBar state={state} keepClearOf={keepCallBarClearOf} />}
  </>;
}
