// One list of every outside service the automation system can use, what it needs and what it unlocks. Used by the
// `connections_status` MCP tool (and through it the cockpit chat) to say which keys are still missing, and by the tests
// that keep docs/automation-setup.md complete. Only env var NAMES live here; values are never read out, only checked for
// presence. Every connector stays inactive (skipped: not_configured) until its keys exist.
import { METRIC_CONNECTORS } from './google/sync'
import { CONNECTORS as MARKET_CONNECTORS } from '../competitor/market-sync'
import type { Connector } from './types'

export type Env = Record<string, string | undefined>

export type IntegrationGroup = 'core' | 'daily_metrics' | 'weekly_market' | 'tracking' | 'social' | 'automation'

export type Integration = {
  name: string
  label: string
  group: IntegrationGroup
  /** Every entry must be set; an array entry means "any one of these". */
  env: (string | string[])[]
  /** Optional settings that change behaviour but are not needed to switch it on. */
  optional?: string[]
  unlocks: string
}

export { LOCAL_FALCON_SOURCES } from './sources'

const ADS = ['GOOGLE_ADS_CLIENT_ID', 'GOOGLE_ADS_CLIENT_SECRET', 'GOOGLE_ADS_REFRESH_TOKEN', 'GOOGLE_ADS_CUSTOMER_ID']
const ANTHROPIC = ['ANTHROPIC_API_KEY', 'VERCEL_ANTHROPIC_API_KEY']

export const INTEGRATIONS: Integration[] = [
  // Core: nothing else works without these.
  { name: 'database', label: 'Supabase database + storage', group: 'core', env: ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'], unlocks: 'Leads, the queue, facts, memory, skills, files, reports, social posts and published projects.' },
  { name: 'crons', label: 'Scheduled jobs', group: 'core', env: ['CRON_SECRET'], unlocks: 'Every Vercel cron (brain copy, metrics, market, Monday report, social) and the GitHub report trigger.' },
  { name: 'dashboard_owner', label: 'Dashboard owner login', group: 'core', env: ['DASHBOARD_PASSWORD'], unlocks: 'The dashboard, the cockpit and the MCP OAuth consent page.' },
  { name: 'dashboard_staff', label: 'Dashboard staff login', group: 'core', env: ['DASHBOARD_STAFF_PASSWORD'], unlocks: 'A second, limited login for the cockpit (chat, facts, social drafts, publishing jobs).' },

  // Daily metrics (/api/sync/metrics) and Google Ads tools.
  { name: 'ga4', label: 'Google Analytics 4', group: 'daily_metrics', env: ['GOOGLE_SERVICE_ACCOUNT_JSON', 'GA4_PROPERTY_ID'], unlocks: 'Landing pages, channels, pages, events, devices and locations every day (T-07).' },
  { name: 'search_console', label: 'Google Search Console', group: 'daily_metrics', env: ['GOOGLE_SERVICE_ACCOUNT_JSON', 'GSC_SITE_URL'], unlocks: 'Search queries and pages every day.' },
  { name: 'google_ads', label: 'Google Ads', group: 'daily_metrics', env: ADS, optional: ['GOOGLE_ADS_LOGIN_CUSTOMER_ID'], unlocks: 'Campaign and search-term numbers every day (T-08); the negatives/keywords script (GP-05) and remarketing lists (T-15).' },
  { name: 'keyword_planner', label: 'Google Keyword Planner', group: 'daily_metrics', env: ADS, optional: ['GOOGLE_ADS_LOGIN_CUSTOMER_ID'], unlocks: 'The keyword_ideas tool (search volume and bids).' },

  // Weekly market run (/api/sync/market).
  { name: 'meta_ads', label: 'Meta ads insights', group: 'weekly_market', env: ['META_SYSTEM_USER_TOKEN', 'META_AD_ACCOUNT_ID'], unlocks: 'Meta ad results by day and region; the Meta ad/audience script (GP-01, GP-02, T-15).' },
  { name: 'local_falcon', label: 'Local Falcon', group: 'weekly_market', env: ['LOCAL_FALCON_API_KEY'], unlocks: 'Map rankings by area in the cockpit and the rankings_local tool.' },
  { name: 'ahrefs', label: 'Ahrefs', group: 'weekly_market', env: ['AHREFS_API_KEY'], optional: ['MARKET_COMPETITOR_DOMAINS', 'MARKET_OWN_DOMAIN'], unlocks: 'Free Ahrefs Domain Rating for us and every competitor, once a day (a free API key is enough).' },
  { name: 'builtwith', label: 'BuiltWith', group: 'weekly_market', env: ['BUILTWITH_API_KEY'], unlocks: 'Competitor technology stacks (forms, chat, review widgets, tracking).' },
  { name: 'apify', label: 'Apify (Google Maps listings)', group: 'weekly_market', env: ['APIFY_TOKEN'], unlocks: 'Competitor Google Business Profile services, categories and review counts.' },
  { name: 'firecrawl', label: 'Firecrawl', group: 'weekly_market', env: ['FIRECRAWL_API_KEY'], optional: ['MARKET_COMPETITOR_DOMAINS'], unlocks: 'Competitor page breakdown: section order, photos, form fields, video, citations (T-10).' },
  { name: 'pleper', label: 'PlePer', group: 'weekly_market', env: ['PLEPER_API_KEY', 'PLEPER_API_BASE'], optional: ['MARKET_PLEPER_CIDS'], unlocks: 'Google Business Profile data by CID (unverified until the PlePer docs are checked).' },
  { name: 'perplexity', label: 'Perplexity', group: 'weekly_market', env: ['PERPLEXITY_API_KEY'], unlocks: 'Weekly web research notes for the market run.' },

  // Conversion tracking (T-14, GP-15).
  { name: 'call_conversions', label: 'Google Ads call conversions', group: 'tracking', env: ['NEXT_PUBLIC_GOOGLE_ADS_CALL_SEND_TO_MO', 'NEXT_PUBLIC_GOOGLE_ADS_CALL_SEND_TO_IL'], unlocks: 'Phone taps on the site count as Google Ads conversions (build-time: redeploy after setting).' },
  { name: 'meta_capi', label: 'Meta Conversions API', group: 'tracking', env: ['META_CAPI_TOKEN'], optional: ['META_CAPI_TEST_CODE'], unlocks: 'Server-side Lead events to Meta for every saved request (hashed contact only).' },
  { name: 'meta_lead_ads', label: 'Meta Lead Ads webhook', group: 'tracking', env: ['META_APP_SECRET', 'META_WEBHOOK_VERIFY_TOKEN', 'META_SYSTEM_USER_TOKEN'], optional: ['META_PAGE_ID'], unlocks: 'Meta instant-form leads saved straight into the leads table and emailed (GP-15).' },

  // Social posting (/api/social/cron, T-16). SOCIAL_POSTING must be 'on': nothing is posted without it.
  { name: 'facebook', label: 'Facebook Page posts', group: 'social', env: ['SOCIAL_POSTING', 'META_SYSTEM_USER_TOKEN', 'META_PAGE_ID'], unlocks: 'Automatic posts of published jobs and the weekly tip.' },
  { name: 'instagram', label: 'Instagram posts', group: 'social', env: ['SOCIAL_POSTING', 'META_SYSTEM_USER_TOKEN', 'META_IG_USER_ID'], unlocks: 'Automatic posts of published jobs (photos needed).' },
  { name: 'gbp', label: 'Google Business Profile posts', group: 'social', env: ['SOCIAL_POSTING', 'GBP_ACCOUNT_ID', 'GBP_LOCATION_ID', 'GOOGLE_BUSINESS_REFRESH_TOKEN', 'GOOGLE_ADS_CLIENT_ID', 'GOOGLE_ADS_CLIENT_SECRET'], unlocks: 'Automatic Business Profile posts of published jobs and the weekly tip.' },

  // Automation (cockpit, Monday report, MCP from other AI apps).
  { name: 'cockpit_chat', label: 'Cockpit chat + Monday analysis', group: 'automation', env: [ANTHROPIC], unlocks: 'The cockpit chat panel and the analyzer/critic pass in the Monday report.' },
  { name: 'report_email', label: 'Monday report email', group: 'automation', env: ['RESEND_API_KEY', ['OWNER_EMAIL', 'LEAD_TO_EMAIL']], unlocks: 'The Monday report emailed to the owner (it is always saved in the dashboard).' },
  { name: 'cockpit_undo', label: 'Cockpit Undo / Run now', group: 'automation', env: ['GITHUB_DISPATCH_TOKEN'], unlocks: 'The Undo and Run now buttons for automatic site changes.' },
  { name: 'mcp_oauth', label: 'MCP sign-in for Claude.ai, ChatGPT, Gemini, Perplexity', group: 'automation', env: ['OAUTH_SIGNING_SECRET', 'DASHBOARD_PASSWORD'], unlocks: 'Adding the Brain as a connector in other AI apps (T-05).' },
  { name: 'tesseract_agents', label: 'Tesseract agents', group: 'automation', env: ['TESSERACT_CONNECTOR_URL', 'TESSERACT_CONNECTOR_TOKEN'], unlocks: 'The tesseract_agent_run tools: start long research, audits and reports as background jobs from any chat connected to the Brain.' },
  { name: 'eden_ads', label: 'Eden ad library', group: 'automation', env: ['EDEN_API_KEY'], unlocks: 'The eden_search_ads and eden_brand_ads tools: real Meta and TikTok ad copy examples for any chat connected to the Brain.' },
  { name: 'mcp_token', label: 'MCP static token', group: 'automation', env: ['MCP_AUTH_TOKEN'], unlocks: 'Claude Desktop / Claude Code access to the Brain with a bearer token.' },
]

const isSet = (env: Env, key: string) => typeof env[key] === 'string' && env[key]!.trim() !== ''

/** The env names (or alternatives, joined with " or ") still missing for one integration. */
export function missingEnv(i: Integration, env: Env): string[] {
  return i.env.flatMap((e) => (Array.isArray(e) ? (e.some((k) => isSet(env, k)) ? [] : [e.join(' or ')]) : isSet(env, e) ? [] : [e]))
}

export type IntegrationStatus = { name: string; label: string; group: IntegrationGroup; configured: boolean; missing: string[]; unlocks: string }

/** Which integrations are switched on. Names only: no value is ever returned. */
export function integrationStatus(env: Env): IntegrationStatus[] {
  return INTEGRATIONS.map((i) => {
    const missing = missingEnv(i, env)
    return { name: i.name, label: i.label, group: i.group, configured: missing.length === 0, missing, unlocks: i.unlocks }
  })
}

/** Every env var name the registry mentions (required, alternatives and optional). */
export function allEnvNames(): string[] {
  const out = new Set<string>()
  for (const i of INTEGRATIONS) {
    for (const e of i.env) for (const k of Array.isArray(e) ? e : [e]) out.add(k)
    for (const k of i.optional ?? []) out.add(k)
  }
  return [...out].sort()
}

/** The data connectors that run in the two sync jobs, by name (daily metrics + weekly market). */
export const DATA_CONNECTORS: Connector[] = [...METRIC_CONNECTORS, ...MARKET_CONNECTORS]
