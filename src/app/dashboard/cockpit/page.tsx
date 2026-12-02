import Link from "next/link";
import { headers } from "next/headers";
import { serverSupabase } from "@/lib/data-store/server-client";
import { checkRole } from "@/lib/dashboard-auth";
import { loadCockpit, type Part } from "@/lib/cockpit/data";
import { DEPARTMENTS, getDepartment } from "@/lib/cockpit/departments";
import { parseMarkdown } from "@/lib/brain/markdown";
import { formatCentral } from "@/lib/dashboard/time";
import { Card, NotSetUp, Section, SourceNote, Stat } from "@/components/dashboard/ui";
import MarkdownView from "@/components/dashboard/markdown-view";
import ChatPanel from "@/lib/cockpit/ui/chat-panel";
import ImportUpload from "@/lib/cockpit/ui/import-upload";
import { DecisionButtons, FactForm, LeadTestButton, RunNowButton, SocialDraftActions, UndoButton } from "@/lib/cockpit/ui/inbox-actions";

export const dynamic = "force-dynamic";

type SP = { [key: string]: string | string[] | undefined };
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

function Unavailable({ part, what }: { part: Part<unknown>; what: string }) {
  if (part.state === "not_set_up") return <NotSetUp>run the automation SQL file in Supabase (supabase/migrations/20261201120000_automation_system.sql) so {what} can show here.</NotSetUp>;
  return <p className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900">Could not load {what}. Try again in a minute.</p>;
}

const LANE: Record<string, string> = { auto: "ships on its own", fact: "waiting on your answer", decision: "waiting on your yes or no", external: "needs setup outside the site" };

export default async function CockpitPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const h = await headers();
  const role = checkRole(h.get("authorization"), process.env.DASHBOARD_PASSWORD, process.env.DASHBOARD_STAFF_PASSWORD).role ?? "staff";
  const isOwner = role === "owner";
  const data = await loadCockpit(serverSupabase(process.env), first(sp.dept));
  // The department comes from the link even before the database is set up, so the switcher and chat focus always follow it.
  const dept = "department" in data ? data.department : getDepartment(first(sp.dept));

  const switcher = (
    <nav aria-label="Departments" className="mt-4 flex gap-2 overflow-x-auto pb-1">
      {DEPARTMENTS.map((d) => (
        <Link key={d.slug} href={d.slug === "all" ? "/dashboard/cockpit" : `/dashboard/cockpit?dept=${d.slug}`} aria-current={d.slug === dept.slug ? "page" : undefined}
          className={`inline-flex min-h-11 shrink-0 items-center rounded-full border px-4 text-sm font-bold ${d.slug === dept.slug ? "border-brand-ink bg-brand-ink text-white" : "border-zinc-300 bg-white text-brand-ink hover:bg-brand-light"}`}>{d.name}</Link>
      ))}
    </nav>
  );

  const head = (
    <>
      <h1 className="text-3xl font-black tracking-tight">Cockpit</h1>
      <p className="mt-1 text-sm text-zinc-600">{isOwner ? "Everything that needs you, in one place. The rest runs on its own." : "Staff view: you can answer questions, approve posts and use the assistant. The owner decides money and legal items."}</p>
      {switcher}
      <p className="mt-2 text-sm text-zinc-700">{dept.blurb}</p>
    </>
  );

  if ("state" in data) {
    return (
      <>
        {head}
        <div className="mt-6"><NotSetUp>add NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel, then redeploy.</NotSetUp></div>
        <Section title="Ask the assistant"><ChatPanel department={dept.slug} departmentName={dept.name} /></Section>
      </>
    );
  }

  const { inbox, report, rankings, leads, queue } = data;
  const now = new Date().toISOString();
  const inboxData = inbox.state === "ok" ? inbox.data : null;
  const needs = inboxData ? inboxData.questions.length + inboxData.decisions.length + inboxData.social.length : 0;
  const upNext = queue.state === "ok" ? queue.data.filter((q) => !["done", "shipped", "declined"].includes(q.status) && q.decision !== "no" && (dept.areas.length === 0 || (dept.areas as string[]).includes(q.area))).slice(0, 10) : [];

  return (
    <>
      {head}

      {inboxData && (
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Needs you" value={needs} />
          <Stat label="Building / ready" value={`${inboxData.counts.building} / ${inboxData.counts.ready}`} />
          <Stat label="Shipped" value={inboxData.counts.shipped} />
          <Stat label="In the queue" value={inboxData.counts.queued} />
        </div>
      )}

      <Section title="Needs you">
        {inbox.state !== "ok" ? <Unavailable part={inbox} what="the inbox" /> : needs === 0 ? <Card><p className="text-base">Nothing needs you right now.</p></Card> : (
          <>
            {inbox.data.questions.map((q) => (
              <Card key={q.key}>
                <p className="text-xs font-bold uppercase tracking-wide text-zinc-600">Question</p>
                <h3 className="mt-1 text-lg font-black">{q.label}</h3>
                <p className="mt-1 text-sm text-zinc-700">{q.items.length === 1 ? "Waiting on this:" : `${q.items.length} changes are waiting on this:`} {q.items.slice(0, 3).map((i) => i.title).join("; ")}{q.items.length > 3 ? "..." : ""}</p>
                <FactForm factKey={q.key} help={q.help} kind={q.kind} locked={q.ownerOnly && !isOwner} waiting={q.items.length} />
              </Card>
            ))}
            {inbox.data.decisions.map((d) => (
              <Card key={d.id}>
                <p className="text-xs font-bold uppercase tracking-wide text-zinc-600">Decision ({d.id})</p>
                <h3 className="mt-1 text-lg font-black">{d.title}</h3>
                <p className="mt-1 text-base">{d.question}</p>
                {d.evidence && <p className="mt-2 text-sm text-zinc-700"><strong>Evidence:</strong> {d.evidence}</p>}
                {d.detail && <p className="mt-1 text-sm text-zinc-700">{d.detail}</p>}
                <DecisionButtons id={d.id} canDecide={isOwner} />
              </Card>
            ))}
            {inbox.data.social.map((p) => (
              <Card key={p.id}>
                <p className="text-xs font-bold uppercase tracking-wide text-zinc-600">Post to approve ({p.channel})</p>
                <p className="mt-2 whitespace-pre-wrap break-words text-base">{p.body}</p>
                {p.lintErrors.length > 0 && <ul className="mt-2 list-disc pl-5 text-sm text-red-800">{p.lintErrors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
                <SocialDraftActions id={p.id} hasErrors={p.lintErrors.length > 0} />
              </Card>
            ))}
          </>
        )}
      </Section>

      <Section title="Ask the assistant">
        <ChatPanel department={dept.slug} departmentName={dept.name} />
      </Section>

      <Section title="Shipped changes">
        {inbox.state !== "ok" ? <Unavailable part={inbox} what="shipped changes" /> : (
          <>
            {inbox.data.paused && <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"><strong>Automatic shipping is paused.</strong> Two changes were rolled back in the last 7 days. It starts again on its own after a week, or when the owner turns it on.</p>}
            {inbox.data.shipped.length === 0 ? <Card><p className="text-base">Nothing has shipped on its own yet.{inbox.data.shadow > 0 ? ` ${inbox.data.shadow} change${inbox.data.shadow === 1 ? "" : "s"} ${inbox.data.shadow === 1 ? "was" : "were"} built in test mode and not published.` : ""}</p></Card> : (
              <ul className="space-y-3">
                {inbox.data.shipped.map((s) => (
                  <li key={s.queueId}>
                    <Card>
                      <p className="text-xs font-bold uppercase tracking-wide text-zinc-600">{s.queueId} · {s.undone ? "undone" : "live"} · {formatCentral(s.at)}</p>
                      <h3 className="mt-1 text-lg font-black">{s.title}</h3>
                      {s.prUrl && /^https:\/\/github\.com\//.test(s.prUrl) && <p className="mt-1 text-sm"><a className="font-bold text-brand-ink underline" href={s.prUrl} target="_blank" rel="noopener noreferrer">See exactly what changed{s.prNumber ? ` (#${s.prNumber})` : ""}</a></p>}
                      <UndoButton queueId={s.queueId} canUndo={isOwner && s.canUndo} />
                    </Card>
                  </li>
                ))}
              </ul>
            )}
            {isOwner && <RunNowButton />}
          </>
        )}
      </Section>

      <Section title="Monday report">
        {report.state !== "ok" ? <Unavailable part={report} what="the Monday report" /> : !report.data ? <Card><p className="text-base">The first report arrives on the next Monday morning.</p></Card> : (
          <Card>
            <p className="text-xs text-zinc-600">Week of {report.data.week_start}{report.data.emailed_at ? " · emailed" : ""}</p>
            <div className="mt-3"><MarkdownView blocks={parseMarkdown(report.data.summary_md, "report.md")} /></div>
          </Card>
        )}
      </Section>

      <Section title="Local rankings">
        {rankings.state !== "ok" ? <Unavailable part={rankings} what="rankings" /> : rankings.data.length === 0 ? <Card><p className="text-base">No ranking data yet. It appears after the first Local Falcon pull or CSV import.</p></Card> : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {rankings.data.map((r, i) => (
              <li key={i}><Stat label={r.label} value={Number.isInteger(r.latest) ? r.latest : r.latest.toFixed(1)} sub={<>{r.metric} · {r.date}{r.previous !== null && <> · before: {Number.isInteger(r.previous) ? r.previous : r.previous.toFixed(1)}{r.better === true ? " (better)" : r.better === false ? " (worse)" : ""}</>}</>} /></li>
            ))}
          </ul>
        )}
        {isOwner && <div className="mt-3"><ImportUpload /></div>}
      </Section>

      <Section title="Latest leads">
        {leads.state !== "ok" ? <Unavailable part={leads} what="leads" /> : leads.data.length === 0 ? <Card><p className="text-base">No leads yet.</p></Card> : (
          <ul className="space-y-3">
            {leads.data.map((l) => (
              <li key={l.id}>
                <Card>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-lg font-black">{l.name}{l.isTest && <span className="ml-2 rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-bold text-zinc-700">test</span>}</h3>
                      <p className="text-sm text-zinc-700">{[l.service, l.city, l.zip].filter(Boolean).join(" · ") || "No details"}</p>
                      <p className="text-xs text-zinc-600">{formatCentral(l.createdAt)} · {l.source} · {l.status}</p>
                    </div>
                    {l.telHref && !l.isTest && <a href={l.telHref} className="inline-flex min-h-11 items-center rounded-full bg-brand-ink px-5 text-sm font-bold text-white hover:bg-brand-ink-dark">Call {l.phone}</a>}
                  </div>
                  <div className="mt-2"><LeadTestButton id={l.id} isTest={l.isTest} canMark={isOwner} /></div>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Coming up in the queue">
        {queue.state !== "ok" ? <Unavailable part={queue} what="the queue" /> : upNext.length === 0 ? <Card><p className="text-base">The queue is empty here.</p></Card> : (
          <ul className="space-y-2">
            {upNext.map((q) => (
              <li key={q.id} className="rounded-xl border border-zinc-200 bg-white p-3 text-sm">
                <span className="font-bold">{q.id}</span> {q.title}
                <p className="text-xs text-zinc-600">{q.runtime_status === "ready" ? "ready, goes out soon" : LANE[q.lane] ?? q.lane}</p>
              </li>
            ))}
          </ul>
        )}
        <SourceNote>Checked {formatCentral(now)}.</SourceNote>
      </Section>
    </>
  );
}
