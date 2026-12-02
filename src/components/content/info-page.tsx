// Plain information page (headline, sections, optional crew grid, FAQ, request button). Used by the fact-gated pages.
import Image from "next/image";
import ContentShell, { crumbSchema } from "@/components/content-shell";
import EstimateLink from "@/components/estimate-link";
import { PHONES } from "@/lib/business";
import type { CrewMember } from "@/lib/content-blocks";
import type { InfoPage } from "@/lib/gated-pages";
import { SITE_URL, businessSchema, faqSchema } from "@/lib/site-pages";

export default function InfoPageView({ page, crew = [] }: { page: InfoPage; crew?: CrewMember[] }) {
  const crumbs = [{ name: page.h1, href: page.path }];
  const schema = {
    "@context": "https://schema.org",
    "@graph": [
      businessSchema,
      { "@type": "WebPage", "@id": `${SITE_URL}${page.path}`, url: `${SITE_URL}${page.path}`, name: page.title, description: page.description, inLanguage: "en-US" },
      ...(page.faqs.length ? [faqSchema(page.faqs)] : []),
      crumbSchema(SITE_URL, crumbs),
    ],
  };
  return (
    <ContentShell breadcrumbs={crumbs} schema={schema}>
      <article>
        <h1 className="text-4xl font-black tracking-tight text-black">{page.h1}</h1>
        <p className="mt-5 rounded-2xl border-l-4 border-brand bg-brand-light p-5 text-lg leading-relaxed text-black">{page.intro}</p>
        {crew.length > 0 && (
          <ul data-crew className="mt-8 grid gap-6 sm:grid-cols-2">
            {crew.map((m) => (
              <li key={m.name} className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
                {m.photo && <Image src={m.photo} alt={`${m.name}, ${m.role}`} width={400} height={400} className="mb-4 aspect-square w-full rounded-xl object-cover" />}
                <h2 className="text-xl font-extrabold text-black">{m.name}</h2>
                <p className="font-bold text-brand-ink">{m.role}</p>
                {m.bio && <p className="mt-2 leading-relaxed text-zinc-700">{m.bio}</p>}
              </li>
            ))}
          </ul>
        )}
        {page.sections.map((section) => (
          <section key={section.heading} className="mt-8">
            <h2 className="text-2xl font-extrabold text-black">{section.heading}</h2>
            <p className="mt-2 leading-relaxed text-zinc-700">{section.body}</p>
            {section.bullets && <ul className="mt-3 list-disc space-y-1 pl-6 text-zinc-700">{section.bullets.map((b) => <li key={b}>{b}</li>)}</ul>}
          </section>
        ))}
        {page.faqs.length > 0 && (
          <section className="mt-10">
            <h2 className="text-2xl font-extrabold text-black">Common questions</h2>
            <div className="mt-4 space-y-4">
              {page.faqs.map(([q, a]) => (
                <details key={q} className="rounded-xl border border-zinc-200 bg-white p-5"><summary className="cursor-pointer font-bold text-black">{q}</summary><p className="mt-3 text-sm leading-relaxed text-zinc-600">{a}</p></details>
              ))}
            </div>
          </section>
        )}
        <p className="mt-8 flex flex-wrap items-center gap-4">
          <EstimateLink className="inline-block rounded-full bg-brand-ink px-6 py-3 font-bold text-white hover:bg-brand-ink-dark">Request a free inspection</EstimateLink>
          <a href={PHONES.MO.href} className="font-bold text-brand-ink underline">Missouri: {PHONES.MO.display}</a>
        </p>
      </article>
    </ContentShell>
  );
}
