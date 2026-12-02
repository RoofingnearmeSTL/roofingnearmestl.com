import type { QueueArea } from '../data-store/automation-types'

// Department switcher. Slugs match the seeded `departments` table. `areas` decides which queue items a department shows.
export type Department = { slug: string; name: string; areas: QueueArea[]; blurb: string }

export const DEPARTMENTS: readonly Department[] = [
  { slug: 'all', name: 'Everything', areas: [], blurb: 'The whole business.' },
  { slug: 'marketing', name: 'Marketing', areas: ['ads', 'social', 'data', 'reports'], blurb: 'Ads, social posts, research and numbers.' },
  { slug: 'marketing-research', name: 'Marketing research', areas: ['data', 'reports'], blurb: 'Competitor and market research.' },
  { slug: 'marketing-data', name: 'Marketing data', areas: ['data', 'tracking'], blurb: 'Analytics, ads and tracking data.' },
  { slug: 'marketing-scrapes', name: 'Scrapes', areas: ['data'], blurb: 'Raw scrape output.' },
  { slug: 'marketing-insights', name: 'Insights', areas: ['reports', 'data'], blurb: 'What the data means.' },
  { slug: 'website', name: 'Website', areas: ['website', 'tracking'], blurb: 'Pages, forms and tracking.' },
  { slug: 'website-repairs', name: 'Website repairs', areas: ['website'], blurb: 'Fixes to live pages.' },
  { slug: 'seo', name: 'SEO', areas: ['website', 'gbp'], blurb: 'Search rankings and listings.' },
  { slug: 'seo-audits', name: 'SEO audits', areas: ['website'], blurb: 'Audit findings.' },
  { slug: 'ads', name: 'Ads', areas: ['ads', 'tracking'], blurb: 'Google and Meta ads.' },
  { slug: 'operations', name: 'Operations', areas: ['ops', 'brain'], blurb: 'Systems and internal work.' },
  { slug: 'field', name: 'Field work', areas: ['reports', 'social'], blurb: 'Job reports and project photos.' },
]

export const DEPARTMENT_SLUGS: readonly string[] = DEPARTMENTS.map((d) => d.slug)

export function getDepartment(slug: unknown): Department {
  return DEPARTMENTS.find((d) => d.slug === slug) ?? DEPARTMENTS[0]
}

export function inDepartment(dept: Department, area: string): boolean {
  return dept.areas.length === 0 || (dept.areas as string[]).includes(area)
}
