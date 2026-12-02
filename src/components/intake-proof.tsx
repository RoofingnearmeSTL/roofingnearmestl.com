// Meet Mike and the sample report, shown together at every intake form (Mike, Nov 30 2026). Desktop: side by side,
// beside the form. Phones: straight after the form, Meet Mike first, then the report card. The form's own button stays
// the main action.
//
// Illinois town and service pages (variant "illinois") may not say "roof inspection": the build and the compliance scan
// refuse it until the Illinois roofing license (AGENTS.md section 1). They use IL_REPORT_LABEL, and so does every other page
// once the visitor chooses Illinois.
import Image from "next/image";
import { AdVideo, ShowForState } from "@/components/project-request";
import { IL_REPORT_LABEL, MEET_MIKE, MEET_MIKE_TEXT, SAMPLE_REPORT, SAMPLE_REPORT_PREVIEW } from "@/lib/site-media";

type Tone = "dark" | "light";
type Variant = "standard" | "illinois";

const box = (tone: Tone) => (tone === "dark" ? "border-white/15 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-black shadow-sm");
const body = (tone: Tone) => (tone === "dark" ? "text-zinc-100" : "text-zinc-700");
const link = (tone: Tone) => (tone === "dark" ? "text-[#1CA3D8]" : "text-brand-ink");

const LABEL: Record<Variant, string> = { standard: "Roof inspection example", illinois: IL_REPORT_LABEL };
const VIEW: Record<Variant, string> = { standard: "View the sample roof report", illinois: "View the sample report" };
const NOTE: Record<Variant, string> = {
  standard: "The inspection findings are examples. The last page shows photos from a roof replacement we completed.",
  illinois: "It shows how we report what we find, with example findings. In Illinois we do siding, gutters, soffit, fascia and wraps.",
};

/** Thumbnail, tap to play (nothing loads before the tap). While it plays the video grows so it is easy to watch. */
function MeetMike({ tone, wide }: { tone: Tone; wide: boolean }) {
  return (
    <section data-meet-mike aria-label="Meet Mike" className={`flow-root rounded-2xl border p-4 ${wide ? "lg:p-3" : ""} ${box(tone)}`}>
      <div className={`float-left mr-4 mb-1 w-28 lg:float-none lg:mb-3 ${wide ? "lg:mr-0 lg:w-48" : "lg:mx-auto lg:mb-4 lg:w-40 xl:float-left xl:mr-4 xl:ml-0 xl:mb-1 xl:w-32"} has-[video]:float-none has-[video]:mx-auto has-[video]:mb-4 has-[video]:w-64 has-[video]:max-w-full`}><AdVideo video={MEET_MIKE} /></div>
      <h2 className="text-xl font-extrabold">Meet Mike</h2>
      <p className={`mt-2 text-base leading-relaxed ${body(tone)}`}>{MEET_MIKE_TEXT}</p>
    </section>
  );
}

function ReportCard({ tone, variant, wide = false }: { tone: Tone; variant: Variant; wide?: boolean }) {
  return (
    <a href={SAMPLE_REPORT} target="_blank" rel="noopener" data-report-card className={`flex items-start gap-4 rounded-2xl border p-4 hover:border-[#1CA3D8] lg:flex-col ${wide ? "lg:gap-3 lg:p-3" : ""} ${box(tone)}`}>
      <Image src={SAMPLE_REPORT_PREVIEW.src} alt="Last photo page of the sample report" width={SAMPLE_REPORT_PREVIEW.width} height={SAMPLE_REPORT_PREVIEW.height} sizes={wide ? "(min-width: 1024px) 26rem, 8rem" : "(min-width: 1024px) 14rem, 8rem"} className="w-32 shrink-0 rounded-md border border-zinc-300 lg:w-full" />
      <span className="min-w-0">
        <span data-text className="block text-base leading-snug font-extrabold">{LABEL[variant]}</span>
        <span data-text className={`mt-1 block text-base leading-snug font-bold underline ${link(tone)}`}>{VIEW[variant]}</span>
        <span data-text className={`mt-2 block text-sm leading-relaxed ${body(tone)}`}>{NOTE[variant]} PDF, opens in a new tab.</span>
      </span>
    </a>
  );
}

/** wide (homepage, desktop): the video sits at the left edge and the report preview gets more room. Phones are the same. */
export default function IntakeProof({ tone = "light", variant = "standard", wide = false }: { tone?: Tone; variant?: Variant; wide?: boolean }) {
  return (
    <div data-intake-proof={variant} className={wide ? "grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]" : "grid items-stretch gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"}>
      <MeetMike tone={tone} wide={wide} />
      {variant === "illinois" ? <ReportCard tone={tone} variant="illinois" /> : (
        <ShowForState illinois={<ReportCard tone={tone} variant="illinois" wide={wide} />}><ReportCard tone={tone} variant="standard" wide={wide} /></ShowForState>
      )}
    </div>
  );
}

function ShortLink({ tone, variant }: { tone: Tone; variant: Variant }) {
  return <p className="lg:hidden"><a href={SAMPLE_REPORT} target="_blank" rel="noopener" data-report-link className={`text-sm font-bold underline ${link(tone)}`}>{VIEW[variant]}</a>{variant === "illinois" && <span className={`block text-sm ${body(tone)}`}>{IL_REPORT_LABEL}</span>}</p>;
}

/** Phones: the short link by the form heading, so the form itself stays first. */
export function ReportLink({ tone = "light", variant = "standard" }: { tone?: Tone; variant?: Variant }) {
  if (variant === "illinois") return <ShortLink tone={tone} variant="illinois" />;
  return <ShowForState illinois={<ShortLink tone={tone} variant="illinois" />}><ShortLink tone={tone} variant="standard" /></ShowForState>;
}
