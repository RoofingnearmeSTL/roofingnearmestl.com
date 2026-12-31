// Step 1 of the two-step request (T-17) on pages that used to offer only a link to a form: name, phone, ZIP and service
// here, saved as a quick lead; the full request form on /free-inspection stays optional. Server component around the
// client-side QuickRequest, so pages stay static. Illinois homes are offered exterior work only (QuickRequest + /api/lead).
import Link from "next/link";
import MikeStatement from "@/components/mike-statement";
import { QuickRequest } from "@/components/quick-request";
import type { QuickState } from "@/lib/quick-request";

export default function QuickRequestBox({ heading = "Get your free estimate", defaultState = "", defaultService = "", framed = true, className = "" }: {
  heading?: string;
  defaultState?: QuickState;
  defaultService?: string;
  framed?: boolean;
  className?: string;
}) {
  return (
    <div data-quick-request className={(framed ? "rounded-2xl border border-brand/30 bg-brand-light p-6 " : "") + className}>
      <MikeStatement className="mb-5" />
      <QuickRequest tone="light" heading={heading} defaultState={defaultState} defaultService={defaultService} />
      <p className="mt-4 text-sm text-zinc-600">
        Prefer to send every detail now? <Link href="/free-inspection" className="font-bold text-brand-ink underline">Use the full request form</Link>.
      </p>
    </div>
  );
}
