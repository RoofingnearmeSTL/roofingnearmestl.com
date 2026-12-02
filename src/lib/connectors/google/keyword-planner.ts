import { notConfigured, type ConnectorResult } from '../types'

// Google Ads Keyword Planner ideas. STUB from WP-A so parallel packages compile against the final signature:
// WP-D replaces the BODY (never the signature or the export name). Today it reports not_configured.
// Env (WP-D): GOOGLE_ADS_DEVELOPER_TOKEN, GOOGLE_ADS_CLIENT_ID, GOOGLE_ADS_CLIENT_SECRET, GOOGLE_ADS_REFRESH_TOKEN,
// GOOGLE_ADS_CUSTOMER_ID (+ GOOGLE_ADS_LOGIN_CUSTOMER_ID).

export type KeywordIdea = { keyword: string; avg_monthly_searches: number | null; low_bid_usd: number | null; high_bid_usd: number | null }

export async function keywordIdeas(
  env: Record<string, string | undefined>,
  input: { seeds: string[]; geo?: string },
  fetchImpl?: typeof fetch,
): Promise<ConnectorResult & { ideas?: KeywordIdea[] }> {
  void env
  void input
  void fetchImpl
  return notConfigured()
}
