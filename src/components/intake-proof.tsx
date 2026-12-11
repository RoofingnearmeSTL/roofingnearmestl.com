// Meet Mike and the sample report, shown together at every intake form (Mike, Nov 30 2026). Desktop: side by side,
// beside the form. Phones: straight after the form, Meet Mike first, then the report card. The form's own button stays
// the main action.
//
// Illinois town and service pages (variant "illinois") may not say "roof inspection": the build and the compliance scan
// refuse it until the Illinois roofing license (AGENTS.md section 1). They use IL_REPORT_LABEL, and so does every other page
// once the visitor chooses Illinois.
import Image from "next/image";
import { AdVideo, ShowForState } from "@/components/project-request";
import { TWO_WEEK_START_CONFIRMED, TWO_WEEK_START_SENTENCE } from "@/lib/free-inspection";
import { IL_REPORT_LABEL, MEET_MIKE, MEET_MIKE_TEXT, SAMPLE_REPORT, SAMPLE_REPORT_PREVIEW } from "@/lib/site-media";

type Tone = "dark" | "light";
type Variant = "standard" | "illinois";

const box = (tone: Tone) => (tone === "dark" ? "border-white/15 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-black shadow-sm");
const body = (tone: Tone) => (tone === "dark" ? "text-zinc-100" : "text-zinc-700");
const link = (tone: Tone) => (tone === "dark" ? "text-[#1CA3D8]" : "text-brand-ink");

// Card title and link text: Mike, Dec 2 2026. Illinois keeps its own label (no roof inspection offer there).
const LABEL: Record<Variant, string> = { standard: "Photo-Documented Inspection Report", illinois: IL_REPORT_LABEL };
const VIEW: Record<Variant, string> = { standard: "View the sample inspection report", illinois: "View the sample report" };
const NOTE: Record<Variant, string> = {
  standard: "The inspection findings are examples. The last page shows photos from a roof replacement we completed.",
  illinois: "It shows how we report what we find, with example findings. In Illinois we do siding, gutters, soffit, fascia and wraps.",
};

/** The whole 9:16 Short, tap to play (nothing loads before the tap): up to 300px wide on phones, 320px on desktop. */
function MeetMike({ tone, wide, startLine }: { tone: Tone; wide: boolean; startLine: boolean }) {
  return (
    <section data-meet-mike aria-label="Meet Mike" className={`rounded-2xl border p-4 ${wide ? "lg:p-3" : ""} ${box(tone)}`}>
      <div data-meet-mike-player className="mx-auto mb-3 w-full max-w-[300px] lg:max-w-[320px]"><AdVideo video={MEET_MIKE} /></div>
      {startLine && TWO_WEEK_START_CONFIRMED && (
        <p data-start-line className={`mb-3 text-center text-base font-extrabold leading-snug ${tone === "dark" ? "text-[#FFD400]" : "text-brand-ink"}`}>{TWO_WEEK_START_SENTENCE}</p>
      )}
      <h2 className="text-xl font-extrabold">Meet Mike</h2>
      <p className={`mt-2 text-base leading-relaxed ${body(tone)}`}>{MEET_MIKE_TEXT}</p>
    </section>
  );
}

// The preview is the main thing on the card (Mike, Dec 11 2026: the small picture with white space below was hard to
// see). Phones: a bigger thumbnail beside the text. Desktop: the title and link first, then the page at full card width.
function ReportCard({ tone, variant, wide = false }: { tone: Tone; variant: Variant; wide?: boolean }) {
  return (
    <a href={SAMPLE_REPORT} target="_blank" rel="noopener" data-report-card className={`flex items-start gap-4 self-start rounded-2xl border p-4 hover:border-[#1CA3D8] lg:flex-col-reverse ${wide ? "lg:gap-3 lg:p-3" : ""} ${box(tone)}`}>
      <Image src={SAMPLE_REPORT_PREVIEW.src} alt="Last photo page of the sample report" width={SAMPLE_REPORT_PREVIEW.width} height={SAMPLE_REPORT_PREVIEW.height} sizes={wide ? "(min-width: 1024px) 26rem, 10rem" : "(min-width: 1024px) 22rem, 10rem"} className="w-40 shrink-0 rounded-md border border-zinc-300 shadow-sm lg:w-full" />
      <span className="min-w-0">
        <span data-text className="block text-base leading-snug font-extrabold">{LABEL[variant]}</span>
        <span data-text className={`mt-1 block text-base leading-snug font-bold underline ${link(tone)}`}>{VIEW[variant]}</span>
        <span data-text className={`mt-2 block text-sm leading-relaxed ${body(tone)}`}>{NOTE[variant]} PDF, opens in a new tab.</span>
      </span>
    </a>
  );
}

/** wide (homepage, desktop): the video sits at the left edge and the report preview gets more room. Phones are the same.
 * startLine: the two-week start line under the video, for pages that do not already show it (once per page). */
export default function IntakeProof({ tone = "light", variant = "standard", wide = false, startLine = false }: { tone?: Tone; variant?: Variant; wide?: boolean; startLine?: boolean }) {
  return (
    <div data-intake-proof={variant} className={wide ? "grid items-start gap-4 lg:grid-cols-2 xl:grid-cols-[22rem_minmax(0,1fr)]" : "grid items-start gap-4 lg:grid-cols-2"}>
      <MeetMike tone={tone} wide={wide} startLine={startLine} />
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
