// Supporting proof under the main request: real job photos and the sample report link. The request button stays the
// main action. Roofing photos and the roof report never show on Illinois or exterior pages.
import Image from "next/image";
import EstimateLink from "@/components/estimate-link";
import { PHONES } from "@/lib/business";
import { visibleProjects } from "@/lib/projects";
import { EXTERIOR_HEADING, EXTERIOR_NOTE } from "@/lib/job-galleries";
import { ShowForState } from "@/components/project-request";
import { IL_REPORT_LABEL, PAGE_PHOTOS, SAMPLE_REPORT, type TeachingPhoto } from "@/lib/site-media";
import type { Scope } from "@/lib/site-pages";
import { PhoneLink } from "@/components/phone-link";

/** Above real roof photos (Mike, Nov 30 2026). */
export const ROOF_PHOTOS_NOTE = "These photos show a real roof replacement we completed. Our sample report includes these same photos on its last page.";

export function SampleReportLink({ dark = false }: { dark?: boolean }) {
  return (
    <p className={`text-base leading-relaxed ${dark ? "text-zinc-200" : "text-zinc-700"}`}>
      <a href={SAMPLE_REPORT} target="_blank" rel="noopener" className={`font-bold underline ${dark ? "text-[#1CA3D8]" : "text-brand-ink"}`}>View the sample roof report</a> (PDF, opens in a new tab)
      <ShowForState illinois={<span className="block">{IL_REPORT_LABEL}</span>}>{null}</ShowForState>
    </p>
  );
}

function Photos({ photos }: { photos: TeachingPhoto[] }) {
  const single = photos.length === 1;
  return (
    <div className={`mt-6 grid gap-5 ${photos.length === 3 ? "md:grid-cols-3" : photos.length === 2 ? "md:grid-cols-2" : "mx-auto max-w-md"}`}>
      {photos.map((p) => (
        <figure key={p.src}>
          <Image src={p.src} alt={p.alt} width={p.width} height={p.height} sizes={single ? "28rem" : "(min-width: 768px) 25rem, 100vw"} className={`w-full rounded-xl object-cover ${single ? "" : "aspect-[4/3]"}`} />
          <figcaption className="mt-2 text-base leading-snug text-zinc-700"><b className="text-brand-ink">{p.label}.</b> {p.caption}</figcaption>
        </figure>
      ))}
    </div>
  );
}

export default function SiteProof({ scope, photoKey }: { scope: Scope; photoKey?: string }) {
  const roofing = scope === "roofing" || scope === "mo-all";
  const job = visibleProjects().find((p) => p.state === "METRO");
  const before = job?.pairs[1]?.before;
  const after = job?.pairs[1]?.after;
  const exterior: TeachingPhoto[] = before && after
    ? [{ ...before, label: "Before", caption: "Original beige siding, rear view." }, { ...after, label: "Finished", caption: "Finished siding, gutters, and downspouts." }]
    : [];
  const photos = roofing ? PAGE_PHOTOS[photoKey ?? ""] ?? [] : exterior;
  return (
    <section data-site-proof={roofing ? "roofing" : "exterior"} aria-label="See how we work" className="bg-white px-6 pt-12">
      <div className={`mx-auto text-center ${photos.length > 0 ? "max-w-5xl" : "max-w-3xl"}`}>
        {photos.length > 0 && (
          <>
            <h2 className="text-2xl font-extrabold text-black sm:text-3xl">{roofing ? "Photos from our own work" : EXTERIOR_HEADING}</h2>
            {!roofing && <p className="mt-2 text-base leading-relaxed text-zinc-700">{EXTERIOR_NOTE}</p>}
            {roofing && <p className="mt-2 text-base leading-relaxed text-zinc-700">{photos.length === 1 ? "This photo shows a real roof replacement we completed. Our sample report includes this same photo on its last page." : ROOF_PHOTOS_NOTE}</p>}
            <div className="text-left"><Photos photos={photos} /></div>
          </>
        )}
        <p className={photos.length > 0 ? "mt-6" : ""}><EstimateLink className="inline-block rounded-full bg-brand-ink px-6 py-3 font-bold text-white hover:bg-brand-ink-dark">Request a free inspection</EstimateLink></p>
        {scope === "il-exterior" && <p className="mt-3 text-base text-zinc-700">Or call our Illinois line: <PhoneLink state="IL" className="font-bold text-brand-ink underline">{PHONES.IL.display}</PhoneLink></p>}
        {roofing && <div className="mt-4"><SampleReportLink /></div>}
      </div>
    </section>
  );
}
