// ─────────────────────────────────────────────────────────────────────────────
// OUR WORK: before & after projects (Mike, Nov 15 2026)
//
// HOW TO ADD A REAL PROJECT
// 1. Put the photos in public/projects/<slug>/ (e.g. before-1.jpg, after-1.jpg), straight from the phone is fine.
//    Same angle before and after. Crop or blur house numbers, street signs, plates and people first.
//    A photo taken while the work was under way goes in the before slot with `stage: "During"` (badge "During"),
//    paired with the finished shot from the same spot.
// 2. Add an entry below with `permission.photos: true` (the homeowner said yes, in writing).
//    Set `town` only if the homeowner also OK'd naming the town (`permission.town: true`). Never a street address.
// 3. `featured: true` puts it on the homepage. Placeholders (sample layouts) never show on the live site.
//
// Rules (checked when the site builds and by tests/projects.test.mjs):
// - Real photos of our own work only. No stock, no AI images, no editing beyond brightness and cropping.
// - Roofing projects are Missouri only (no Illinois roofing license yet). Illinois projects are exterior work only.
// - state "METRO" (Mike, Nov 15 2026): a universal St. Louis Metro example shown for both states. Exterior work only,
//   no roofing wording, no state-specific phone number; labelled "St. Louis Metro".
// - `review` names a real review in reviews.ts from the same customer, for the same kind of work.
// ─────────────────────────────────────────────────────────────────────────────
import { reviews, type Review } from "./reviews";

export type ProjectPhoto = {
  src: string;
  alt: string;
  width: number;
  height: number;
  /** "During" = taken while the work was under way. Before slot only; shown with a "During" badge. */
  stage?: "During";
  /** One plain line shown under the photo. */
  caption?: string;
};

export type Project = {
  slug: string;
  /** Sample layout until Mike sends real photos. Shown only on local and preview builds, never on the live site. */
  placeholder?: true;
  service: string;
  work: "roofing" | "exterior";
  /** "METRO" = universal St. Louis Metro example for both states (exterior work only). */
  state: "MO" | "IL" | "METRO";
  /** Only with the homeowner's OK (permission.town). */
  town?: string;
  /** One line: what was wrong. */
  problem: string;
  /** One line: what we did, with the material or brand installed. */
  solution: string;
  pairs: { before: ProjectPhoto | null; after: ProjectPhoto | null }[];
  /** Extra after photos (detail shots with no matching before). Shown on /our-work only. */
  extras?: ProjectPhoto[];
  /** Filters on /our-work this project appears under. Default: worked out from `service`. */
  filters?: ServiceFilter[];
  permission: { photos: boolean; town: boolean };
  /** Author of the same customer's review in reviews.ts, word for word as listed there. */
  review?: string;
  featured?: boolean;
};

export const SERVICE_FILTERS = ["Roofing", "Siding", "Gutters", "Soffit & Fascia"] as const;
export type ServiceFilter = (typeof SERVICE_FILTERS)[number];

const metro = "/projects/st-louis-metro-siding-gutters-fascia";
const roof = "/projects/missouri-roof-replacement";

export const projects: Project[] = [
  {
    // Mike, Nov 15 2026: one real job, used as the universal before & after for both states until more jobs arrive.
    // Homeowner gave permission for the photos. No street address, homeowner name or price, ever.
    slug: "st-louis-metro-siding-gutters-fascia",
    service: "Siding, Gutters, Fascia & Window Wraps",
    work: "exterior",
    state: "METRO",
    problem: "Original beige vinyl siding on a two-story home.",
    solution: "We installed dark gray vinyl lap siding with board & batten on the front. We installed gutters, fascia and window wraps.",
    pairs: [
      {
        before: { src: `${metro}/before-1.jpg`, alt: "Side of a two-story home with beige vinyl siding before the project", caption: "The original beige vinyl siding.", width: 1536, height: 1152 },
        after: { src: `${metro}/after-1.jpg`, alt: "The same side of the home with dark gray siding, board & batten on the front, and black gutters and downspouts", caption: "The same side with dark gray siding.", width: 1152, height: 1536 },
      },
      {
        before: { src: `${metro}/before-2.jpg`, alt: "Back of the home with beige siding before the project", caption: "The original beige vinyl siding, from the back.", width: 1536, height: 1152 },
        after: { src: `${metro}/after-2.jpg`, alt: "Back corner of the home with dark gray siding and black gutters and downspouts", caption: "The back corner with dark gray siding, black gutters and downspouts.", width: 1536, height: 1152 },
      },
    ],
    extras: [{ src: `${metro}/after-front.jpg`, alt: "Front of the home with board & batten siding and black gutters", caption: "Board & batten siding and black gutters on the front.", width: 1170, height: 1565 }],
    filters: ["Siding", "Gutters", "Soffit & Fascia"],
    permission: { photos: true, town: false },
    featured: true,
  },
  {
    // Mike, Nov 15 2026: hail and wind roof replacement paid through the homeowner's insurance claim. Homeowner's
    // written OK for the photos and for mentioning the insurance claim (Mike confirmed in chat). Missouri, no town.
    // A walkthrough: the house as the job started, the work under way ("During"), then the finished roof from the
    // same spots. No street address, homeowner name or price, ever. Two people in after-2.jpg are blurred.
    slug: "missouri-roof-replacement",
    service: "Roof Replacement",
    work: "roofing",
    state: "MO",
    problem: "Hail and wind damage to the old shingles; the homeowner's insurance claim paid for a full replacement.",
    solution: "Tore the old roof off down to the decking, then installed RhinoRoof synthetic underlayment, Owens Corning TruDefinition Duration shingles in Onyx Black, ridge cap and a ridge vent.",
    pairs: [
      {
        before: { src: `${roof}/before-1.jpg`, alt: "Front of the two-story brick home as the job started, with the old roof still on", caption: "The home as the job started. Hail and wind had damaged the old shingles.", width: 1600, height: 1200 },
        after: { src: `${roof}/after-1.jpg`, alt: "The finished roof from the top: new dark shingles with ridge cap and a ridge vent", caption: "New shingles, with a ridge cap and a vent along the peak.", width: 1600, height: 1200 },
      },
      {
        before: { src: `${roof}/during-1.jpg`, alt: "Old shingles torn off down to the wood decking on the lower roof by the driveway", caption: "With the old roof off, we can see the wood decking underneath.", width: 1600, height: 1200, stage: "During" },
        after: { src: `${roof}/after-2.jpg`, alt: "The same lower roof by the driveway finished with new Owens Corning shingles", caption: "The lower roof by the driveway, finished.", width: 1600, height: 1200 },
      },
      {
        before: { src: `${roof}/during-2.jpg`, alt: "Synthetic underlayment down and Owens Corning Duration shingle bundles loaded along the ridge", caption: "Underlayment goes on before shingles.", width: 1600, height: 1200, stage: "During" },
        after: { src: `${roof}/after-3.jpg`, alt: "The same ridge finished with ridge cap shingles over the ridge vent", caption: "The ridge cap covers the peak and lets the attic vent.", width: 1600, height: 1200 },
      },
    ],
    permission: { photos: true, town: false },
    featured: true,
  },
];

/**
 * Placeholders show only where no customer sees them: on this PC and on Vercel preview links. Never on a production
 * build (VERCEL_ENV=production) and never on a build of the main branch, so a promoted deployment cannot leak them.
 */
export function samplesAllowed(env: Record<string, string | undefined> = process.env): boolean {
  if (typeof window !== "undefined") return false; // in a browser bundle the env is unknown: assume live
  return env.VERCEL_ENV !== "production" && env.VERCEL_GIT_COMMIT_REF !== "main";
}

export function showProject(project: Project, env?: Record<string, string | undefined>): boolean {
  if (project.placeholder) return samplesAllowed(env);
  return project.permission.photos && project.pairs.every((pair) => pair.before && pair.after);
}

export const visibleProjects = (env?: Record<string, string | undefined>) => projects.filter((p) => showProject(p, env));
/** True when the live site has at least one real project: the Our Work page, menu link and sections show. */
export const hasRealProjects = () => projects.some((p) => !p.placeholder && showProject(p));

export function serviceFilter(project: Project): ServiceFilter {
  if (project.work === "roofing") return "Roofing";
  if (/gutter/i.test(project.service)) return "Gutters";
  if (/soffit|fascia/i.test(project.service)) return "Soffit & Fascia";
  return "Siding";
}

export const serviceFilters = (project: Project): ServiceFilter[] => project.filters ?? [serviceFilter(project)];

export function projectTown(p: Project): string {
  if (p.state === "METRO") return "St. Louis Metro";
  return p.town && p.permission.town ? `${p.town}, ${p.state}` : p.state === "MO" ? "Missouri" : "Illinois";
}
export const projectReview = (p: Project): Review | undefined => (p.review ? reviews.find((r) => r.author === p.review) : undefined);

/** Build-time guard, same idea as assertIllinoisExteriorOnly: a bad entry stops the build. */
export function assertProjectRules(list: Project[] = projects): void {
  const slugs = new Set<string>();
  for (const p of list) {
    if (slugs.has(p.slug)) throw new Error(`Duplicate project slug: ${p.slug}`);
    slugs.add(p.slug);
    if (p.work === "roofing" && p.state !== "MO") throw new Error(`Project ${p.slug}: roofing projects are Missouri only`);
    if (p.state === "IL" && /roof/i.test(`${p.service} ${p.solution}`)) throw new Error(`Project ${p.slug}: Illinois projects are exterior work only`);
    if (p.state === "METRO" && (p.work !== "exterior" || /roof/i.test(`${p.service} ${p.problem} ${p.solution}`))) throw new Error(`Project ${p.slug}: St. Louis Metro projects show in both states, so exterior work only`);
    if (p.state === "METRO" && p.town) throw new Error(`Project ${p.slug}: a St. Louis Metro project names no town`);
    if (p.town && !p.permission.town) throw new Error(`Project ${p.slug}: a town needs the homeowner's OK (permission.town)`);
    if (/\d+\s+\w+\s+(st|street|ave|avenue|rd|road|dr|drive|ln|lane|ct|court)\b/i.test(`${p.town ?? ""} ${p.problem} ${p.solution}`)) throw new Error(`Project ${p.slug}: no street addresses`);
    if (/\$\d/.test(`${p.problem} ${p.solution}`)) throw new Error(`Project ${p.slug}: no prices on project cards`);
    if (!p.placeholder) {
      if (!p.permission.photos) throw new Error(`Project ${p.slug}: needs the homeowner's written OK for photos`);
      for (const pair of p.pairs) {
        for (const photo of [pair.before, pair.after, ...(pair === p.pairs[0] ? p.extras ?? [] : [])]) {
          if (!photo) throw new Error(`Project ${p.slug}: every pair needs a before and an after photo`);
          if (!photo.src.startsWith(`/projects/${p.slug}/`)) throw new Error(`Project ${p.slug}: photos live in public/projects/${p.slug}/`);
          if (!photo.alt.trim()) throw new Error(`Project ${p.slug}: every photo needs alt text`);
          if (photo.stage && photo !== pair.before) throw new Error(`Project ${p.slug}: only a before photo can be marked "During"`);
        }
      }
    }
    if (p.review) {
      const review = projectReview(p);
      if (!review) throw new Error(`Project ${p.slug}: review "${p.review}" is not in reviews.ts`);
      if (review.work !== p.work) throw new Error(`Project ${p.slug}: the linked review is for different work`);
    }
  }
}

assertProjectRules();
