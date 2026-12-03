// A published job page (JB-002): photos from one real job with the homeowner's written OK. Rendered from the
// site_projects table; unpublished or unknown slugs are a plain 404. Revalidated every 5 minutes.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import ContentShell, { crumbSchema } from "@/components/content-shell";
import QuickRequestBox from "@/components/quick-request-box";
import { serverSupabase } from "@/lib/data-store/server-client";
import { loadPublishedProject } from "@/lib/proof-package/public";
import { BRAND_PROMISE } from "@/lib/business";
import { SITE_URL, businessSchema } from "@/lib/site-pages";

export const revalidate = 300;
type Props = { params: Promise<{ slug: string }> };
const STAGE_STYLE: Record<string, string> = { Before: "bg-[#475566] text-white", During: "bg-[#0b76a8] text-white", After: "bg-black text-white" };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const p = await loadPublishedProject(serverSupabase(process.env), slug);
  if (!p) return { title: "Project not found | RoofingnearmeSTL", robots: { index: false, follow: false } };
  const title = `${p.title} | RoofingnearmeSTL`.slice(0, 60);
  const description = (p.summary || `Photos from a real ${p.service.toLowerCase()} project in ${p.stateLabel}.`).slice(0, 155);
  const path = `/projects/${p.slug}`;
  return {
    title, description, alternates: { canonical: path },
    openGraph: { title, description, url: path, siteName: "RoofingnearmeSTL", locale: "en_US", type: "website", images: p.cover ? [{ url: p.cover.src }] : [{ url: "/og-image.jpg", width: 1200, height: 630 }] },
  };
}

export default async function ProjectPage({ params }: Props) {
  const { slug } = await params;
  const p = await loadPublishedProject(serverSupabase(process.env), slug);
  if (!p) notFound();
  const path = `/projects/${p.slug}`;
  const crumbs = [{ name: "Our Work", href: "/our-work" }, { name: p.title, href: path }];
  const schema = {
    "@context": "https://schema.org",
    "@graph": [businessSchema, { "@type": "WebPage", "@id": `${SITE_URL}${path}`, url: `${SITE_URL}${path}`, name: p.title, about: { "@id": businessSchema["@id"] } }, crumbSchema(SITE_URL, crumbs)],
  };
  return (
    <ContentShell breadcrumbs={crumbs} schema={schema}>
      <h1 className="text-4xl font-black tracking-tight text-black">{p.title}</h1>
      <p className="mt-2 text-sm font-bold uppercase tracking-wide text-zinc-600">{p.service} · {p.stateLabel}</p>
      {p.summary && <p className="mt-4 text-lg text-zinc-700">{p.summary}</p>}
      <p className="mt-2 text-zinc-600">{BRAND_PROMISE} Every photo is from our own job, shared with the homeowner&apos;s OK.</p>
      <ol className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2">
        {p.photos.map((photo, i) => (
          <li key={photo.src}>
            <figure>
              <div className="mb-1 flex items-center gap-2 text-sm font-bold uppercase">
                <span className={`flex h-6 w-6 items-center justify-center rounded-full ${STAGE_STYLE[photo.stage] ?? "bg-black text-white"}`}>{i + 1}</span>
                {photo.stage}
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo.src} alt={photo.caption || `${p.title}, photo ${i + 1} (${photo.stage.toLowerCase()})`} loading={i < 2 ? "eager" : "lazy"} className="w-full rounded-lg border border-zinc-200" />
              {photo.caption && <figcaption className="mt-1 text-sm text-zinc-700">{photo.caption}</figcaption>}
            </figure>
          </li>
        ))}
      </ol>
      <div className="mt-10 rounded-2xl border border-brand/30 bg-brand-light p-6 text-center">
        <p className="text-xl font-extrabold text-black">Want results like these on your home?</p>
        <p className="mt-1 text-zinc-700">One short form, then a real person gets back to you. <Link href="/our-work" className="underline">See more of our work</Link>.</p>
        <QuickRequestBox framed={false} className="mx-auto mt-6 max-w-md text-left" heading="Request a free inspection" defaultState={p.state === "MO" || p.state === "IL" ? p.state : ""} defaultService={p.service} />
      </div>
    </ContentShell>
  );
}
