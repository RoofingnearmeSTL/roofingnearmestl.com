// Autoship settings in one place. Nothing here is a secret. Changing a limit here is a code change that goes through
// the same gates as any other (and autoship itself may never edit this folder: see DENY below).

export const MODES = ['off', 'shadow', 'on']
export const DEFAULT_MODE = 'shadow'

export const MODELS = {
  implement: 'claude-sonnet-5-5',
  critic: 'claude-opus-5-5',
  analysis: 'claude-opus-5-5',
}

export const LIMITS = {
  maxChangedLines: 300, // added + deleted lines in one change
  maxFiles: 15,
  maxBinaryBytes: 2 * 1024 * 1024,
  maxNewPagesPerWeek: 3,
  maxPagesSimilarity: 0.7, // a new page this similar to an existing one is blocked (Growth Plan v4: 107 pairs were >= 70%)
  oneBotPrAtATime: true,
  maxPerDay: 1,
  pauseAfterRollbacks: 2,
  pauseWindowDays: 7,
  watchMinutes: 120,
  watchIntervalSeconds: 600,
  lighthouseMaxDrop: { performance: 0.1, accessibility: 0.05, 'best-practices': 0.05, seo: 0.05 },
}

// Weekdays, 9:00-15:00 Central Time (the hour the workflow starts counts: 9..14 inclusive).
export const WINDOW = { timeZone: 'America/Chicago', days: [1, 2, 3, 4, 5], fromHour: 9, toHourExclusive: 15 }

// What an automatic content change may touch. Anything not matched by ALLOW, or matched by DENY, fails autoship/scope.
// Globs: ** = any depth, * = one path segment, ? = one character.
export const ALLOW = [
  'src/app/**/page.tsx',
  'src/app/**/layout.tsx',
  'src/app/**/opengraph-image.tsx',
  'src/app/sitemap.ts',
  'src/app/robots.ts',
  'src/components/**',
  'src/lib/site-pages.ts',
  'src/lib/service-grid.ts',
  'src/lib/questions.ts',
  'src/lib/service-areas.ts',
  'src/lib/free-inspection.ts',
  'src/lib/projects.ts',
  'src/lib/reviews.ts',
  'src/lib/site-media.ts',
  'src/lib/job-galleries.ts',
  'public/**',
  'tests/**',
  'e2e/**',
  'docs/plans/**',
]

export const DENY = [
  '.git/**',
  '.claude/**',
  'trusted/**',
  'node_modules/**',
  '.github/**',
  'scripts/**',
  'supabase/**',
  'AGENTS.md',
  'CLAUDE.md',
  'package.json',
  'package-lock.json',
  'vercel.json',
  'next.config.*',
  'tsconfig.json',
  'eslint.config.*',
  'playwright.config.*',
  'lighthouserc.json',
  '.env*',
  '**/.env*',
  '**/*.pem',
  'src/proxy.ts',
  'src/lib/dashboard-auth.ts',
  'src/lib/dashboard/**',
  'src/lib/content-lint.ts',
  'src/lib/illinois-guard.ts',
  'src/lib/business.ts',
  'src/lib/pricing.ts',
  'src/lib/estimate-offer.ts',
  'src/lib/facts.ts',
  'src/lib/data-store/**',
  'src/lib/mcp/**',
  'src/lib/connectors/**',
  'src/lib/reports/**',
  'src/lib/cockpit/**',
  'src/lib/social/**',
  'src/lib/tracking.ts',
  'src/lib/lead-conversion.ts',
  'src/lib/meta-capi.ts',
  'src/lib/supabase.ts',
  'src/app/api/**',
  'src/app/dashboard/**',
  'src/app/.well-known/**',
  // Lead capture, attribution and conversion tracking: an automatic change may never alter how a lead is saved or counted.
  'src/app/layout.tsx', // mounts <GoogleAds /> and the call bar on every page
  'src/app/thank-you/**',
  'src/app/privacy/**', // legal text: what the site shares has to match the code
  'src/components/google-ads.tsx',
  'src/components/phone-link.tsx',
  'src/components/mobile-call-bar.tsx',
  'src/components/lead-form.tsx', // POSTs /api/lead, keeps gclid/gbraid/wbraid/fbclid, fires the conversion
  'src/components/roof-estimator.tsx',
  'src/components/quick-request.tsx',
  'src/components/quick-request-box.tsx',
  'src/components/review-buttons.tsx', // gtag/fbq events
  'src/components/project-request.tsx', // lead form: changes there are Mike's
  'src/components/intake-proof.tsx',
  'src/components/dashboard/**', // owner tools, including the publish-to-website permission form
]

// Only items in these areas are website code autoship can build. Everything else (ads, GBP, brain, data, ops...) is done
// through its own job or by a person, even after Mike says yes. Mirrors AUTOSHIP_AREAS in src/lib/data-store/queue-store.ts.
export const AUTOSHIP_AREAS = ['website']

// The facts-sync PR may change exactly one file.
export const FACTS_FILE = 'src/lib/facts.ts'
export const FACTS_ALLOW = [FACTS_FILE]

// Hosts a change may link to or load from, beyond the site itself (see content-lint ALLOWED_HOSTS).
export const EXTRA_ALLOWED_HOSTS = ['schema.org', 'www.w3.org']

export const SITE_URL = 'https://www.roofingnearmestl.com'
export const SMOKE_PATHS = ['/', '/roof-replacement', '/free-inspection', '/siding-gutters-waterloo-il']
export const LIGHTHOUSE_PATHS = ['/', '/roof-replacement', '/siding-gutters-waterloo-il']
export const PR_LABEL = 'autoship'
export const REVERT_LABEL = 'autoship-revert'
export const FACTS_LABEL = 'autoship-facts'
export const PR_TITLE_PREFIX = 'autoship'
