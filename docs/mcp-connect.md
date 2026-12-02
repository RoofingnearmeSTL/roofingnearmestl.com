# Connect an AI app to the business brain (MCP + OAuth)

The brain is one remote MCP server: `https://www.roofingnearmestl.com/api/mcp`. Two ways to sign in:

1. **OAuth (recommended).** The AI app registers itself, opens a page on roofingnearmestl.com, and you approve by typing
   the owner dashboard password once. No token to paste. Works in Claude.ai, ChatGPT, Gemini CLI and Perplexity.
2. **Static token (fallback).** `Authorization: Bearer <MCP_AUTH_TOKEN>` still works exactly as before
   (see `docs/mcp-server.md`). Use it for scripts or any app that only offers a "bearer token / API key" box.

## One-time setup (owner, in Vercel)

Add this environment variable (Production), then redeploy:

| Name | Value |
| --- | --- |
| `OAUTH_SIGNING_SECRET` | A long random string (32+ characters). Generate: `openssl rand -base64 48`. Keep it secret. |

`DASHBOARD_PASSWORD` (already set) is the password you type on the approval page. `MCP_AUTH_TOKEN` (already set) keeps
the static bearer working. Optional: `OAUTH_ISSUER_URL` only for local testing or a preview domain; leave it unset in production.

If `OAUTH_SIGNING_SECRET` or `DASHBOARD_PASSWORD` is missing, OAuth is switched off (the approval page says "not set up")
and only the static token works. Check it is live: open
`https://www.roofingnearmestl.com/.well-known/oauth-authorization-server`; you should see JSON.

## What you will see when connecting

1. The AI app sends you to a page on **www.roofingnearmestl.com** titled "Connect an AI app to your business brain".
2. It shows the app's name and the site it returns to (for example `claude.ai`). If you did not just start connecting
   that app yourself, press **Deny**.
3. Type the dashboard password and press **Approve**. You are sent back to the AI app, which is now connected.

Sessions last 1 hour and renew themselves for up to 30 days; after that you approve again. Wrong passwords: 8 tries per
15 minutes, then it locks for that period.

## Claude.ai (web, desktop, mobile)

1. Claude.ai, Settings, **Connectors**, **Add custom connector** (on Team/Enterprise plans an owner adds it under
   Organization settings, Connectors).
2. Name: `RoofingnearmeSTL brain`. URL: `https://www.roofingnearmestl.com/api/mcp`. Leave any "OAuth client ID / secret"
   fields under Advanced empty (the site registers the app itself). Press **Add**.
3. Press **Connect**, approve on the roofingnearmestl.com page (above).
4. In a chat, open the **+** or tools menu and switch the connector on. First message: "Call context_pack, then summarise what is waiting for me."

Claude Code (terminal): `claude mcp add --transport http brain https://www.roofingnearmestl.com/api/mcp`, then run `/mcp` and choose **Authenticate**.

## ChatGPT

1. Settings, **Apps & Connectors** (called Connectors on some plans), **Advanced settings**, turn on **Developer mode**.
   (Custom MCP connectors need a plan that has Developer mode; Business/Enterprise admins must allow it.)
2. Back in Apps & Connectors, **Create**. Name `RoofingnearmeSTL brain`, MCP server URL
   `https://www.roofingnearmestl.com/api/mcp`, Authentication **OAuth**. Tick the box that you trust this app. **Create**.
3. ChatGPT opens the approval page; enter the dashboard password and approve.
4. Start a chat, press **+**, **More**, **Developer mode**, pick the connector. Write actions in ChatGPT may ask you to
   confirm each call; that is ChatGPT, not this server.

## Gemini CLI

1. Install Gemini CLI, then register the server (HTTP transport):
   `gemini mcp add --transport http brain https://www.roofingnearmestl.com/api/mcp`
   (or put it in `~/.gemini/settings.json` under `mcpServers`: `"brain": { "httpUrl": "https://www.roofingnearmestl.com/api/mcp" }`).
2. Start `gemini`, type `/mcp auth brain`. It opens your browser on the approval page and listens on `http://localhost:<port>`
   for the return (this loopback address is allowed). Approve with the dashboard password.
3. `/mcp` should list `brain` as connected with its tools.
4. No browser on the machine (SSH)? Use the static token instead: add `"headers": { "Authorization": "Bearer <MCP_AUTH_TOKEN>" }`
   to the server entry in settings.json (keep that file out of git).

## Perplexity

1. Perplexity (web or Mac app), Settings, **Connectors**, **Add custom connector** (remote MCP needs a paid plan).
2. Name `RoofingnearmeSTL brain`, MCP server URL `https://www.roofingnearmestl.com/api/mcp`, authentication **OAuth**
   (or "OAuth 2.0 / auto"). Save.
3. Approve on the roofingnearmestl.com page. Enable the connector for the thread from the sources/connectors menu.
4. If your plan only offers API-key style auth, choose API key / bearer and paste `MCP_AUTH_TOKEN`.

These menus change often. If a label differs, look for "custom connector" or "remote MCP server" and give it the URL above;
the connect flow itself (register, open approval page, return) is standard MCP and does not change.

## Fixing problems

| Symptom | Fix |
| --- | --- |
| App says it cannot connect / no authorization endpoint | `OAUTH_SIGNING_SECRET` not set or deploy not redone. Open the `.well-known` URL above. |
| Approval page says "not set up" | `OAUTH_SIGNING_SECRET` (16+ chars) or `DASHBOARD_PASSWORD` missing in Vercel. |
| "redirect_uri does not match" / "Unknown client" | Remove the connector in the AI app and add it again (it re-registers). Also happens after the signing secret is changed. |
| Connected earlier, now 401 | Session over 30 days, or the secret was rotated. Press Connect again. |
| Want to disconnect everything | Change `OAUTH_SIGNING_SECRET` in Vercel and redeploy: every app, token and session stops at once. The static token is separate: change `MCP_AUTH_TOKEN` too if needed. |

## How it works (for developers)

- Code: `src/lib/mcp/oauth.ts` (logic), `src/app/.well-known/{oauth-protected-resource,oauth-authorization-server,openid-configuration}`,
  `src/app/api/oauth/{register,authorize,token}`, and the auth check in `src/app/api/mcp/route.ts`. Tests: `tests/mcp-oauth.test.mjs`.
- Follows the MCP authorization spec: protected-resource metadata (RFC 9728), authorization-server metadata (RFC 8414),
  dynamic client registration (RFC 7591), authorization code + PKCE with **S256 only**, `resource` binding and audience
  check (RFC 8707), `iss` on redirects (RFC 9207). Unauthenticated calls to `/api/mcp` return 401 with
  `WWW-Authenticate: Bearer resource_metadata="https://www.roofingnearmestl.com/.well-known/oauth-protected-resource/api/mcp"`.
- Stateless: client ids, codes (60 s), access tokens (1 h) and refresh tokens (30 d) are HMAC-SHA256 signed values keyed by
  `OAUTH_SIGNING_SECRET` with a separate derived key per type. No database. Trade-offs: a code cannot be burned after use
  (PKCE + 60 s lifetime bound the risk), tokens cannot be revoked individually, refresh tokens are not rotated.
- Tokens are only accepted when their audience is exactly `https://www.roofingnearmestl.com/api/mcp`.
- Not implemented: OAuth Client ID Metadata Documents (the spec's newer preferred method; DCR is still supported and is what
  Claude.ai, ChatGPT, Gemini CLI and Perplexity use today). Fetching client URLs server-side needs SSRF protection; add later if a client requires it.
