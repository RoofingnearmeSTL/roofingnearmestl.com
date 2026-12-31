import Image from "next/image";
import type { ReactNode } from "react";
import { MIKE_PHOTO, MIKE_STATEMENT } from "@/lib/site-media";

/** Mike's face, name and own words beside a lead form (Mike, Dec 30 2026). No roofing offer in it, so it is fine for both states. */
export default function MikeStatement({ className = "", quote = MIKE_STATEMENT }: { className?: string; quote?: string }) {
  return (
    <figure data-mike-statement className={`flex items-center gap-4 ${className}`}>
      <Image src={MIKE_PHOTO.src} alt="Mike, owner of RoofingnearmeSTL" width={MIKE_PHOTO.width} height={MIKE_PHOTO.height} sizes="96px" className="h-20 w-20 shrink-0 rounded-full border-2 border-brand object-cover sm:h-24 sm:w-24" />
      <div className="min-w-0">
        <figcaption className="font-extrabold leading-tight text-black">Meet Mike, Owner</figcaption>
        <blockquote className="mt-1 text-sm leading-snug text-zinc-800">&ldquo;{quote}&rdquo;</blockquote>
      </div>
    </figure>
  );
}

/**
 * Homepage intro (Mike, Dec 30 2026): it starts with his face. Wide screens put the photo to the left of the headline with his
 * words under both; smaller screens keep the headline on one line, so the photo sits under it beside his words.
 */
export function MikeIntro({ children }: { children: ReactNode }) {
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-4 xl:gap-x-6">
      <div className="col-span-2 xl:col-span-1 xl:col-start-2 xl:row-start-1">{children}</div>
      <figure data-mike-intro className="contents">
        <Image src={MIKE_PHOTO.src} alt="Mike, owner of RoofingnearmeSTL" width={MIKE_PHOTO.width} height={MIKE_PHOTO.height} sizes="(min-width: 1280px) 176px, 112px" className="h-24 w-24 rounded-full border-2 border-brand object-cover sm:h-28 sm:w-28 xl:col-start-1 xl:row-start-1 xl:h-44 xl:w-44" />
        <div className="min-w-0 xl:col-span-2">
          <figcaption className="text-lg font-extrabold leading-tight text-white">Meet Mike, Owner</figcaption>
          <blockquote className="mt-1 text-sm leading-snug text-zinc-100 sm:text-lg sm:leading-relaxed">&ldquo;{MIKE_STATEMENT}&rdquo;</blockquote>
        </div>
      </figure>
    </div>
  );
}
