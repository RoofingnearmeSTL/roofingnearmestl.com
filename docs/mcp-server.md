# Business brain MCP server

A single remote **MCP** (Model Context Protocol) endpoint so Mike can connect Claude, ChatGPT or Gemini to the
RoofingnearmeSTL business brain and ask questions about it in plain language.

- **Endpoint:** `https://www.roofingnearmestl.com/api/mcp`
- **Auth:** either `Authorization: Bearer <MCP_AUTH_TOKEN>` (one shared token you set in Vercel, for Claude Desktop /
  Claude Code) or an OAuth 2.1 access token (Claude.ai, ChatGPT, Gemini, Perplexity sign in through the owner consent page;
  see `docs/mcp-connect.md`)
- **Transport:** stateless Streamable-HTTP / JSON-RPC 2.0, POST only. No dependency — the handler is hand-rolled in
  `src/app/api/mcp/route.ts` so it is easy to read and audit in this public repo.
- **Mostly read; a few writes.** The read tools only *read* the data that already lives in Supabase (the same tables
  the owner dashboard uses, plus the `leads` table). The write tools (second table below) save memory, skills, files and
  queue answers into the automation tables; they never touch leads, the public site or any outside service. Everything
  goes through the server-only service-role client (`serverSupabase()`), exactly like the dashboard and the lead API.
  The cockpit chat in the dashboard uses the same tools (`toolList()` / `callTool()` in `src/lib/mcp/server.ts`); staff
  logins cannot use `queue_decide` or answer money/legal facts there.

## What it can answer (the tools)

Read tools:

| Tool | What it returns |
| --- | --- |
| `context_pack()` | **Call first.** Saved company facts, decisions, pending changes, preferences, answered site facts, what the queue is waiting on, and the rules every chat follows |
| `brain_search(query, limit=8)` | Full-text search of the Brain-Data notes; path, title, folder, snippet |
| `brain_note(path)` | The full body of one note by path |
| `brain_recent(days=14, limit=20)` | Most recently changed notes |
| `competitor_intel(company?, limit=20)` | Recent competitor scan changes (added/removed pages and offer lines) |
| `competitor_analyze(url)` | Structure of one competitor page (single page, on demand) |
| `recommendations_list(status?, open_only=true, company?, limit=50)` | Growth/SEO recommendations |
| `metrics(source?, metric?, since?)` | Daily numbers from `metrics_daily` |
| `ad_metrics_summary()` | Today and 7-day totals per ad source and metric |
| `leads_recent(days=14, limit=50)` | Recent leads from the site (Mike's own CRM data); leads marked as tests are left out |
| `business_snapshot()` | Open-recommendation count, 14-day lead count (tests left out), latest scan date, latest sync-run status |
| `memory_list(kind?, department?, tag?, include_archived?, limit=30)` | Saved memory entries |
| `skill_list(department?)` / `skill_get(name)` | Saved skills / one skill with its steps (also exposed as MCP prompts, one per skill) |
| `folder_list()` | Department folders with memory, skill and file counts |
| `file_list(department?, with_links?, limit=30)` | Saved files; optional 10-minute signed download links |
| `queue_list(status?, lane?, area?, open_only=true, limit=60)` | The single work queue |
| `facts_list()` | Site facts Mike must supply, which are set, which are missing |
| `report_latest(include_data?)` | The latest Monday report |
| `autoship_status(limit=10)` | Recent autoship runs, rollbacks in the last 7 days, next item to build |
| `rankings_local(days=30, metric?, limit=200)` | Local Falcon map rankings by area (from `metrics_daily`: the weekly API pull and dashboard CSV imports) |
| `keyword_ideas(seeds, geo?)` | Google Keyword Planner ideas (needs the Google Ads keys; says so when missing) |
| `connections_status(only_missing?)` | Which outside services are switched on and the setting names still missing (names only, never values; see `docs/automation-setup.md`) |
| `roof_report_build(kind, address, city_state_zip, ...)` | Builds a roof report as one self-contained HTML document: `kind: "homeowner"` is the Roof System Report in the look of the public sample, `kind: "evidence"` is the insurance Roof System Evidence Package. Stores and logs nothing; never shows a price in the homeowner report; refuses roof work for Illinois addresses. Photos are attachment ids held by the calling app and are written as `/__attachment__/{id}` image paths. The result has two parts: a text summary `{ ok, kind, title, photos, pages_hint, notes }` and a `resource` part (`uri: report://roofingnearmestl/{filename}`, `mimeType: text/html`, `title`, `text`: the HTML) |

Write tools (annotated `readOnlyHint: false`; they refuse anything that looks like a key, token or password):

| Tool | What it does |
| --- | --- |
| `memory_save(kind, title, body?, department?, tags?)` | Save a fact, decision, pending change, preference or note; same kind + title twice returns the existing entry |
| `memory_archive(id)` | Retire an entry that is no longer true |
| `skill_save(name, steps, description?, when_to_use?, department?)` | Save or replace a named skill |
| `file_save(department, title, content, mime?, filename?)` | Save a text file (about 1 MB max) into a department folder in the private `brain-files` bucket |
| `queue_add(title, area, lane, priority?, ...)` | Add an item to the queue (ids `MCP-1`, `MCP-2`...; origin `mcp`) |
| `queue_answer_fact(key, value, note?)` | Record a fact Mike stated; items waiting only on it become ready and ship automatically |
| `queue_decide(id, decision)` | Record Mike's yes or no on a decision item |

`initialize` returns `instructions` telling the client to call `context_pack` first and listing the hard rules
(Illinois exterior-only, no invented facts or prices, no customer data or secrets in the brain, no visitor
de-anonymisation, no bot-detection evasion). The protocol version is negotiated (2025-06-18, 2025-03-26 or 2024-11-05).

Every tool returns its result as MCP text content (`[{ "type": "text", "text": "<json>" }]`).

If the data-store tables have not been created yet (run
`supabase/migrations/20261109120000_data_store_dashboard_v1.sql` and then
`supabase/migrations/20261201120000_automation_system.sql` once in the Supabase SQL Editor), the tools return a
clear `"tables_not_set_up"` message instead of failing.

## Privacy / security

- The endpoint is **closed by default**: with neither `MCP_AUTH_TOKEN` nor `OAUTH_SIGNING_SECRET` set, *every* request
  is denied (401 with a `WWW-Authenticate` challenge pointing at the OAuth metadata). The static token is compared in
  constant time and is never logged or echoed back. OAuth tokens are HMAC-signed with `OAUTH_SIGNING_SECRET`, bound to
  this endpoint (audience), and issued only after the owner enters `DASHBOARD_PASSWORD` on the consent page; rotating
  `OAUTH_SIGNING_SECRET` signs every AI app out.
- Write tools refuse text that looks like a key, token or password, and the server instructions tell every chat never
  to store customer data or secrets in the brain.
- `leads_recent` returns the owner's own lead details (name, phone, email, address, city, service, message). This is
  Mike's private CRM data, returned only to whoever holds the bearer token, and it is never cached or published. Only
  an explicit allow-list of columns is selected (no `select *`, no ad click-IDs).
- The token is a secret: keep it only in Vercel environment variables, never in the repo. Treat it like a password.
  To rotate it, set a new value in Vercel, redeploy, then update the connector header.

## Go live (owner steps)

1. **Create the token.** Generate a long random string, e.g. in a terminal:
   ```
   openssl rand -hex 32
   ```
2. **Set it in Vercel.** Project → Settings → Environment Variables → add `MCP_AUTH_TOKEN` = that value for the
   **Production** environment (add Preview too if you want to test on a preview URL).
3. **Redeploy** so the new variable is picked up (Deployments → redeploy latest, or push any change).
4. **Add the connector in Claude.** Settings → Connectors → *Add custom connector*:
   - **URL:** `https://www.roofingnearmestl.com/api/mcp`
   - **Header:** `Authorization: Bearer <the MCP_AUTH_TOKEN value>`

   Claude.ai, ChatGPT, Gemini and Perplexity can instead sign in with OAuth (no header to paste): follow
   `docs/mcp-connect.md` after setting `OAUTH_SIGNING_SECRET`.
5. Ask it something, e.g. *"Give me a business snapshot"* or *"Any open SEO recommendations?"*

## How it works (for the next agent)

- `src/lib/mcp/tools.ts` — the read tool definitions (name, description, JSON-Schema) and their queries against
  the existing tables; `tools-memory.ts`, `tools-skills.ts`, `tools-files.ts`, `tools-queue.ts` and `tools-data.ts` hold
  the automation tools. Pure functions of a Supabase client, so they unit-test with a mocked client.
- `src/lib/mcp/oauth.ts` + `src/app/api/oauth/**` + `src/app/.well-known/**` — OAuth 2.1 (PKCE, dynamic client
  registration, protected-resource and authorization-server metadata).
- `src/lib/mcp/server.ts` — the JSON-RPC dispatcher (`initialize`, `ping`, `tools/list`, `tools/call`, notifications)
  and the constant-time bearer check.
- `src/app/api/mcp/route.ts` — the thin Next App Router route handler (auth → parse → dispatch → `application/json`).
  `GET` returns 405; notifications return 202.
- `tests/mcp.test.mjs` — covers auth (401 / closed-by-default), `tools/list`, `tools/call` dispatch and shaping, the
  "not set up" paths, and method/tool errors. No real network or Supabase.
