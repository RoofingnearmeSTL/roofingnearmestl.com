import { defineConfig, devices } from "@playwright/test";
import { E2E_DASHBOARD_PASSWORD, E2E_DB_BASE, E2E_DB_PORT, E2E_FAKE_SUPABASE, E2E_FAKE_SUPABASE_PORT, E2E_OAUTH_SIGNING_SECRET, E2E_STAFF_PASSWORD } from "./e2e/test-env";

// Browser tests of the lead form, the thank-you page and the owner dashboard (e2e/). They run against the built site
// (`next build` first) and intercept /api/lead, so no real lead is ever saved or emailed.
// Two servers: 3200 has a test-only dashboard password and an https intro video; 3201 has no dashboard password and an
// http (so invalid) intro video. Every secret is set to '' in both: Next never overrides a variable that is already
// defined, so `next start` here holds none of the real .env.local secrets and the dashboard can make no database call.
// CI uses Playwright's Chromium; on Mike's PC they use the installed Microsoft Edge, so nothing extra is downloaded.
export { E2E_DASHBOARD_PASSWORD };
const PORT = 3200;
const PORT_NO_DASHBOARD = 3201;
const local = !process.env.CI;

const noSecrets = {
  LEAD_FAILURE_TO: "", LEAD_WATCH_HEARTBEAT_URL: "", LEAD_RECEIPT_SECRET: "", LEAD_DELIVERY_TRACKING: "",
  LEAD_CRM_CONFIRMATION: "", META_WATCH_FORM_ID: "",
  SUPABASE_SERVICE_ROLE_KEY: "", RESEND_API_KEY: "", RESEND_LEAD_CHECK_KEY: "", LEAD_TO_EMAIL: "",
  LEAD_WEBHOOK_URL: "", LEAD_WEBHOOK_SECRET: "", TWILIO_ACCOUNT_SID: "", TWILIO_AUTH_TOKEN: "",
  TWILIO_FROM_NUMBER: "", LEAD_ALERT_PHONE: "", BRAIN_GITHUB_TOKEN: "", CRON_SECRET: "",
  N8N_API_URL: "", N8N_API_KEY: "", N8N_MONTHLY_EXECUTION_LIMIT: "", ESTIMATE_TOKEN_SECRET: "",
  // Automation system (Dec 1 2026): chat, OAuth, dispatch, Meta, Google and market keys. Empty, so a local run with a
  // filled .env.local can never call Anthropic, GitHub, Meta, Google or a data vendor from a test.
  ANTHROPIC_API_KEY: "", VERCEL_ANTHROPIC_API_KEY: "", GITHUB_DISPATCH_TOKEN: "", OAUTH_SIGNING_SECRET: "", MCP_AUTH_TOKEN: "",
  OWNER_EMAIL: "", META_CAPI_TOKEN: "", META_CAPI_TEST_CODE: "", META_APP_SECRET: "", META_WEBHOOK_VERIFY_TOKEN: "",
  META_SYSTEM_USER_TOKEN: "", META_AD_ACCOUNT_ID: "", META_PAGE_ID: "", META_IG_USER_ID: "",
  GOOGLE_SERVICE_ACCOUNT_JSON: "", GA4_PROPERTY_ID: "", GSC_SITE_URL: "", GOOGLE_ADS_DEVELOPER_TOKEN: "", GOOGLE_ADS_CLIENT_ID: "",
  GOOGLE_ADS_CLIENT_SECRET: "", GOOGLE_ADS_REFRESH_TOKEN: "", GOOGLE_ADS_CUSTOMER_ID: "", GOOGLE_ADS_LOGIN_CUSTOMER_ID: "",
  GBP_ACCOUNT_ID: "", GBP_LOCATION_ID: "", GOOGLE_BUSINESS_REFRESH_TOKEN: "", ADS_AUTOMATION: "",
  LOCAL_FALCON_API_KEY: "", AHREFS_API_KEY: "", BUILTWITH_API_KEY: "", APIFY_TOKEN: "", FIRECRAWL_API_KEY: "",
  PLEPER_API_KEY: "", PLEPER_API_BASE: "", PERPLEXITY_API_KEY: "",
};

export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  retries: local ? 0 : 1,
  reporter: local ? "list" : [["github"], ["list"]],
  // Ad and analytics hosts resolve to nothing, so a mocked form submit can never reach Google Ads, GA4 or Meta.
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    launchOptions: { args: ["--host-resolver-rules=" + ["googletagmanager.com", "google-analytics.com", "googleadservices.com", "doubleclick.net", "facebook.net", "facebook.com"].flatMap((h) => [`MAP ${h} ~NOTFOUND`, `MAP *.${h} ~NOTFOUND`]).join(",")] },
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], ...(local ? { channel: "msedge" } : {}) } },
    { name: "phone", use: { ...devices["Pixel 7"], ...(local ? { channel: "msedge" } : {}) } },
  ],
  webServer: [
    {
      command: `npx next start -p ${PORT}`,
      url: `http://localhost:${PORT}`,
      reuseExistingServer: local,
      timeout: 120_000,
      env: { ...noSecrets, DASHBOARD_PASSWORD: E2E_DASHBOARD_PASSWORD, DASHBOARD_STAFF_PASSWORD: E2E_STAFF_PASSWORD, INTRO_VIDEO_URL: "https://video.example.invalid/hello" },
    },
    {
      command: `npx next start -p ${PORT_NO_DASHBOARD}`,
      url: `http://localhost:${PORT_NO_DASHBOARD}`,
      reuseExistingServer: local,
      timeout: 120_000,
      env: { ...noSecrets, DASHBOARD_PASSWORD: "", DASHBOARD_STAFF_PASSWORD: "", INTRO_VIDEO_URL: "http://video.example.invalid/hello" },
    },
    // In-memory fake Supabase (synthetic rows, 127.0.0.1 only) and a third site server wired to it, so the cockpit inbox,
    // the publish flow and the MCP OAuth flow can be tested with data. Still no real key: the "service role key" and the
    // OAuth signing secret are test-only strings, and every other secret stays empty.
    {
      command: `node e2e/fake-supabase.mjs`,
      url: `${E2E_FAKE_SUPABASE}/health`,
      reuseExistingServer: local,
      timeout: 30_000,
      env: { FAKE_SUPABASE_PORT: String(E2E_FAKE_SUPABASE_PORT) },
    },
    {
      command: `npx next start -p ${E2E_DB_PORT}`,
      url: E2E_DB_BASE,
      reuseExistingServer: local,
      timeout: 120_000,
      env: {
        ...noSecrets, DASHBOARD_PASSWORD: E2E_DASHBOARD_PASSWORD, DASHBOARD_STAFF_PASSWORD: E2E_STAFF_PASSWORD, INTRO_VIDEO_URL: "https://video.example.invalid/hello",
        NEXT_PUBLIC_SUPABASE_URL: E2E_FAKE_SUPABASE, SUPABASE_SERVICE_ROLE_KEY: "e2e-fake-service-role-key-not-real",
        OAUTH_SIGNING_SECRET: E2E_OAUTH_SIGNING_SECRET, OAUTH_ISSUER_URL: E2E_DB_BASE,
      },
    },
  ],
});
