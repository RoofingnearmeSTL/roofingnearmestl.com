// Every approved photo of one job, laid out like the last page of the sample report: numbered, labelled, a short
// caption under each, three across on desktop and two across on phones, always in number order (Mike, Nov 30 2026).
// The last tile is the inspection request, so the rows come out even. Each photo opens full size in a new tab.
import Image from "next/image";
import type { ReactNode } from "react";
import { JOB_GALLERIES, type GalleryKey } from "@/lib/job-galleries";

const LABEL = {
  light: { Before: "text-[#475566]", During: "text-[#0b76a8]", Finished: "text-black" },
  dark: { Before: "text-zinc-300", During: "text-[#1CA3D8]", Finished: "text-[#FFD400]" },
} as const;
const DOT = {
  light: { Before: "bg-[#475566] text-white", During: "bg-[#0b76a8] text-white", Finished: "bg-black text-white" },
  dark: { Before: "bg-zinc-300 text-black", During: "bg-[#1CA3D8] text-black", Finished: "bg-[#FFD400] text-black" },
} as const;

export default function JobGallery({ job, tone = "light", columns = 3, action }: { job: GalleryKey; tone?: "light" | "dark"; columns?: 2 | 3; action: ReactNode }) {
  const gallery = JOB_GALLERIES[job];
  const dark = tone === "dark";
  return (
    <div data-job-gallery={job}>
      <p className={`rounded-lg border-l-4 border-[#1CA3D8] px-4 py-3 text-base leading-relaxed ${dark ? "bg-zinc-900 text-zinc-100" : "bg-brand-light text-zinc-800"}`}>{gallery.note}</p>
      <ol className={`mt-4 grid grid-cols-2 gap-x-3 gap-y-5 sm:gap-x-4 ${columns === 3 ? "lg:grid-cols-3" : ""}`}>
        {gallery.photos.map((photo, i) => (
          <li key={photo.src}>
            <figure>
              <figcaption className={`mb-1 flex items-center gap-1.5 text-sm font-bold uppercase ${LABEL[tone][photo.label]}`}>
                <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${DOT[tone][photo.label]}`}>{i + 1}</span>
                {photo.label}
                <span aria-hidden="true" className="h-0.5 flex-1 bg-[#26a9e0]" />
              </figcaption>
              <a href={photo.src} target="_blank" rel="noopener" aria-label={`Photo ${i + 1}, ${photo.label}: ${photo.caption} (opens full size in a new tab)`} className="block overflow-hidden rounded-md">
                <Image src={photo.src} alt={photo.alt} width={photo.width} height={photo.height} sizes={columns === 3 ? "(min-width: 1024px) 24rem, 50vw" : "(min-width: 1024px) 18rem, 50vw"} className="aspect-[4/3] w-full object-cover" />
              </a>
              <p className={`mt-1.5 text-base leading-snug ${dark ? "text-zinc-100" : "text-zinc-700"}`}>{photo.caption}</p>
            </figure>
          </li>
        ))}
        <li className={`flex flex-col items-center justify-center rounded-md bg-black p-2 text-center sm:p-3 text-white ${dark ? "border border-white/15" : ""} ${gallery.photos.length % 2 === 0 ? `col-span-2 ${columns === 3 ? "lg:col-span-1" : ""}` : ""}`}>
          <p className="text-sm font-extrabold text-[#1CA3D8] sm:text-base">RoofingnearmeSTL</p>
          <div className="mt-3">{action}</div>
        </li>
      </ol>
    </div>
  );
}
