import Image from "next/image";
import { MIKE_PHOTO, MIKE_STATEMENT } from "@/lib/site-media";

/** Mike's face, name and own words beside a lead form (Mike, Dec 30 2026). No roofing offer in it, so it is fine for both states. */
export default function MikeStatement({ className = "" }: { className?: string }) {
  return (
    <figure data-mike-statement className={`flex items-center gap-4 ${className}`}>
      <Image src={MIKE_PHOTO.src} alt="Mike, owner of RoofingnearmeSTL" width={MIKE_PHOTO.width} height={MIKE_PHOTO.height} sizes="96px" className="h-20 w-20 shrink-0 rounded-full border-2 border-brand object-cover sm:h-24 sm:w-24" />
      <div className="min-w-0">
        <figcaption className="font-extrabold leading-tight text-black">Meet Mike, Owner</figcaption>
        <blockquote className="mt-1 text-sm leading-snug text-zinc-800">&ldquo;{MIKE_STATEMENT}&rdquo;</blockquote>
      </div>
    </figure>
  );
}
