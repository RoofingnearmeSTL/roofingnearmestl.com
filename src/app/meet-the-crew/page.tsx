import type { Metadata } from "next";
import { notFound } from "next/navigation";
import InfoPageView from "@/components/content/info-page";
import { crewMembers } from "@/lib/content-blocks";
import { crewPage } from "@/lib/gated-pages";

// Fact-gated: 404 (and no metadata worth indexing) until Mike's answer is in src/lib/facts.ts.
export async function generateMetadata(): Promise<Metadata> {
  const page = crewPage();
  if (!page) return { robots: { index: false } };
  return { title: page.title, description: page.description, alternates: { canonical: page.path }, openGraph: { title: page.title, description: page.description, url: page.path, siteName: "RoofingnearmeSTL", locale: "en_US", type: "website", images: [{ url: "/og-image.jpg", width: 1200, height: 630 }] } };
}

export default function Page() {
  const page = crewPage();
  if (!page) notFound();
  return <InfoPageView page={page} crew={crewMembers()} />;
}
