import { MetadataRoute } from 'next';
import { SITE_URL, sitePages } from '@/lib/site-pages';
import { gridPages } from '@/lib/service-grid';
import { questions } from '@/lib/questions';
import { hasRealProjects } from '@/lib/projects';
import { liveGatedPaths } from '@/lib/gated-pages';
import { serverSupabase } from '@/lib/data-store/server-client';
import { loadPublishedProjects } from '@/lib/proof-package/public';

// Generated from the same lists that build the pages, so every URL here is a real page and new
// pages (cities, city + service pages, questions) are added automatically.
// No lastModified: it used to be the build time, so every deploy told Google all pages changed and
// Google learns to ignore dates that are always "now". Google only trusts lastmod when it's accurate.
// Fact-gated pages (meet the crew, claim denied, check-up plan) are listed only once their fact is set (they 404 until
// then). Published job pages are read from Supabase (site_projects); without a database (CI, tests) the list is empty.
// Re-generated at most once an hour so a newly published project appears without a deploy.
export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const entry = (path: string, priority: number, changeFrequency: 'weekly' | 'monthly' = 'monthly') => ({ url: `${SITE_URL}${path}`, changeFrequency, priority });
  const published = await loadPublishedProjects(serverSupabase(process.env));
  return [
    entry('', 1, 'weekly'),
    entry('/services', 0.9),
    entry('/areas-we-serve', 0.9),
    entry('/blog/roof-replacement-cost-st-louis-mo', 0.9),
    ...sitePages.map((page) => entry(`/${page.slug}`, page.kind === 'service' ? 0.9 : 0.8)),
    ...gridPages.map((page) => entry(page.path, 0.7)),
    entry('/blog', 0.6),
    entry('/questions', 0.6),
    ...questions.map((q) => entry(`/questions/${q.slug}`, 0.7)),
    entry('/accreditation', 0.5),
    ...liveGatedPaths().map((path) => entry(path, 0.5)),
    // Only once a real project exists (sample layouts never reach the live site).
    ...(hasRealProjects() || published.length > 0 ? [entry('/our-work', 0.7)] : []),
    ...published.map((p) => entry(`/projects/${p.slug}`, 0.6)),
  ];
}
