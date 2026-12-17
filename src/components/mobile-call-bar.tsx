import { PhoneLink } from "@/components/phone-link";
import { PHONES, type State } from "@/lib/business";
import CallBarClearance from "./call-bar-clearance";

const labels = { MO: "Missouri · Roofing", IL: "Illinois · Siding & Gutters" };

export default function MobileCallBar({ state, keepClearOf }: { state?: State; keepClearOf?: string }) {
  const states: State[] = state ? [state] : ["MO", "IL"];
  const bar = (
      <nav aria-label="Call for a free estimate" className="fixed inset-x-0 bottom-0 z-50 border-t border-zinc-100 bg-white px-3 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] text-black shadow-lg md:hidden">
        {!state && <p className="mb-2 text-center text-sm font-black">Tap to Call - Free Estimate</p>}
        <div className={state ? "grid" : "grid grid-cols-2 gap-2"}>
          {states.map((line) => (
            <PhoneLink key={line} state={line} className={`flex items-center justify-center rounded-xl border border-brand/20 bg-brand-light px-2 py-2 text-center text-sm font-bold text-brand-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${state ? "min-h-11 gap-2" : "min-h-12 flex-col"}`}>
              <span>{state ? "Tap to Call" : labels[line]}</span>
              <span className="whitespace-nowrap">{PHONES[line].display}</span>
            </PhoneLink>
          ))}
        </div>
      </nav>
  );
  return (
    <>
      <div aria-hidden="true" className={state ? "h-[calc(4.25rem+1px+env(safe-area-inset-bottom))] md:hidden" : "h-[calc(6rem+env(safe-area-inset-bottom))] md:hidden"} />
      {keepClearOf ? <CallBarClearance targetId={keepClearOf}>{bar}</CallBarClearance> : bar}
    </>
  );
}
