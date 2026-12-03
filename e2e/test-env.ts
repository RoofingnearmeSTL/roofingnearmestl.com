// Test-only value used by playwright.config.ts (dashboard server) and the dashboard spec. Not a real password.
export const E2E_DASHBOARD_PASSWORD = "e2e-dashboard-password-only-for-local-tests";
// Staff (limited cockpit role) password for the same server. Not a real password.
export const E2E_STAFF_PASSWORD = "e2e-staff-password-only-for-local-tests";
// The "with database" test server (3202) talks to e2e/fake-supabase.mjs on 127.0.0.1:3299, an in-memory stand-in with
// synthetic rows only. Its OAuth signing secret is test-only too. Nothing here is a real key.
export const E2E_DB_PORT = 3202;
export const E2E_FAKE_SUPABASE_PORT = 3299;
export const E2E_DB_BASE = `http://localhost:${E2E_DB_PORT}`;
export const E2E_FAKE_SUPABASE = `http://127.0.0.1:${E2E_FAKE_SUPABASE_PORT}`;
export const E2E_OAUTH_SIGNING_SECRET = "e2e-oauth-signing-secret-only-for-local-tests";
