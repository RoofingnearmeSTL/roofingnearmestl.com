import { createHash, randomBytes } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { E2E_DASHBOARD_PASSWORD, E2E_DB_BASE } from "./test-env";

// MCP over OAuth 2.1 (T-05): discovery documents, the 401 challenge, and the full sign-in a remote AI app does
// (register, owner consent with the dashboard password, code + PKCE for tokens, then MCP calls). The 3200 server has no
// OAUTH_SIGNING_SECRET; the 3202 server has a test-only one and an in-memory fake database. The "app" redirect URI is a
// loopback address the test intercepts, so nothing leaves the machine.

const DEFAULT_ISSUER = "https://www.roofingnearmestl.com";
const REDIRECT = "http://127.0.0.1:4599/callback";
const b64u = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

test.describe("discovery (no signing secret on this server)", () => {
  test("protected-resource and authorization-server metadata are served where MCP clients look", async ({ request }) => {
    for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/api/mcp"]) {
      const res = await request.get(path);
      expect(res.status(), path).toBe(200);
      expect(res.headers()["access-control-allow-origin"], path).toBe("*");
      expect(await res.json(), path).toMatchObject({ resource: `${DEFAULT_ISSUER}/api/mcp`, authorization_servers: [DEFAULT_ISSUER], scopes_supported: ["mcp"] });
    }
    for (const path of ["/.well-known/oauth-authorization-server", "/.well-known/oauth-authorization-server/api/mcp", "/.well-known/openid-configuration"]) {
      const res = await request.get(path);
      expect(res.status(), path).toBe(200);
      expect(await res.json(), path).toMatchObject({
        issuer: DEFAULT_ISSUER,
        authorization_endpoint: `${DEFAULT_ISSUER}/api/oauth/authorize`,
        token_endpoint: `${DEFAULT_ISSUER}/api/oauth/token`,
        registration_endpoint: `${DEFAULT_ISSUER}/api/oauth/register`,
        code_challenge_methods_supported: ["S256"],
      });
    }
    expect((await request.fetch("/.well-known/oauth-authorization-server", { method: "OPTIONS" })).status()).toBe(204);
  });

  test("/api/mcp answers 401 with a challenge that points at the metadata", async ({ request }) => {
    const anon = await request.post("/api/mcp", { data: { jsonrpc: "2.0", id: 1, method: "tools/list" } });
    expect(anon.status()).toBe(401);
    expect(anon.headers()["www-authenticate"]).toBe(`Bearer resource_metadata="${DEFAULT_ISSUER}/.well-known/oauth-protected-resource/api/mcp", scope="mcp"`);
    const get = await request.get("/api/mcp");
    expect(get.status()).toBe(401);
    const bad = await request.post("/api/mcp", { headers: { Authorization: "Bearer not-a-real-token" }, data: { jsonrpc: "2.0", id: 1, method: "tools/list" } });
    expect(bad.status()).toBe(401);
    expect(bad.headers()["www-authenticate"]).toContain('error="invalid_token"');
  });

  test("registration says plainly that OAuth is not set up", async ({ request }) => {
    const res = await request.post("/api/oauth/register", { data: { client_name: "x", redirect_uris: [REDIRECT] } });
    expect(res.status()).toBe(503);
    expect((await res.json()).error).toBe("server_error");
  });
});

async function register(request: APIRequestContext, name = "E2E test client") {
  const res = await request.post(`${E2E_DB_BASE}/api/oauth/register`, { data: { client_name: name, redirect_uris: [REDIRECT] } });
  expect(res.status()).toBe(201);
  return (await res.json()) as { client_id: string; token_endpoint_auth_method: string };
}

function authorizeUrl(clientId: string, challenge: string, state: string) {
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state, resource: `${E2E_DB_BASE}/api/mcp`, scope: "mcp" });
  return `${E2E_DB_BASE}/api/oauth/authorize?${q}`;
}

test.describe("full sign-in from an AI app (server with a test signing secret)", () => {
  // One project is enough: the flow is server-side and shares the consent page's wrong-password throttle.
  test.skip(({ isMobile }) => isMobile, "desktop project only");

  test("register, approve with the owner password, swap the code for tokens, then use MCP", async ({ page, request }) => {
    const client = await register(request);
    expect(client.token_endpoint_auth_method).toBe("none");
    const verifier = b64u(randomBytes(48));
    const challenge = b64u(createHash("sha256").update(verifier).digest());
    const state = b64u(randomBytes(12));

    await page.route("http://127.0.0.1:4599/**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<p>back in the app</p>" }));
    await page.goto(authorizeUrl(client.client_id, challenge, state));
    await expect(page.getByRole("heading", { name: "Connect an AI app to your business brain" })).toBeVisible();
    await expect(page.getByText("E2E test client")).toBeVisible();
    await expect(page.getByText("returns to 127.0.0.1:4599")).toBeVisible();

    await page.getByLabel("Dashboard password").fill("wrong-password-for-e2e");
    await page.getByRole("button", { name: "Approve" }).click();
    await expect(page.getByRole("alert")).toHaveText("That password is not right.");

    await page.getByLabel("Dashboard password").fill(E2E_DASHBOARD_PASSWORD);
    await page.getByRole("button", { name: "Approve" }).click();
    await page.waitForURL(/^http:\/\/127\.0\.0\.1:4599\/callback\?/);
    const back = new URL(page.url());
    expect(back.searchParams.get("state")).toBe(state);
    expect(back.searchParams.get("iss")).toBe(E2E_DB_BASE);
    const code = back.searchParams.get("code")!;
    expect(code).toBeTruthy();

    const wrongVerifier = await request.post(`${E2E_DB_BASE}/api/oauth/token`, { form: { grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: client.client_id, code_verifier: b64u(randomBytes(48)) } });
    expect(wrongVerifier.status()).toBe(400);
    expect((await wrongVerifier.json()).error).toBe("invalid_grant");

    const tokenRes = await request.post(`${E2E_DB_BASE}/api/oauth/token`, { form: { grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: client.client_id, code_verifier: verifier } });
    expect(tokenRes.status()).toBe(200);
    const tokens = await tokenRes.json();
    expect(tokens).toMatchObject({ token_type: "Bearer", scope: "mcp" });

    const mcp = (token: string, body: unknown) => request.post(`${E2E_DB_BASE}/api/mcp`, { headers: { Authorization: `Bearer ${token}` }, data: body });
    const init = await mcp(tokens.access_token, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } } });
    expect(init.status()).toBe(200);
    expect((await init.json()).result.instructions).toContain("context_pack");
    const list = await (await mcp(tokens.access_token, { jsonrpc: "2.0", id: 2, method: "tools/list" })).json();
    const names = (list.result.tools as { name: string }[]).map((t) => t.name);
    for (const n of ["context_pack", "queue_list", "memory_save", "skill_save", "facts_list"]) expect(names, n).toContain(n);
    const queue = await (await mcp(tokens.access_token, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "queue_list", arguments: {} } })).json();
    expect(queue.result.isError ?? false).toBe(false);
    expect(JSON.stringify(queue.result.content)).toContain("AP-001");

    const refreshed = await request.post(`${E2E_DB_BASE}/api/oauth/token`, { form: { grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: client.client_id } });
    expect(refreshed.status()).toBe(200);
    expect((await mcp((await refreshed.json()).access_token, { jsonrpc: "2.0", id: 4, method: "tools/list" })).status()).toBe(200);
  });

  test("Deny sends the app back with access_denied and no code", async ({ page, request }) => {
    const client = await register(request, "Denied app");
    const challenge = b64u(createHash("sha256").update(b64u(randomBytes(48))).digest());
    await page.route("http://127.0.0.1:4599/**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<p>back</p>" }));
    await page.goto(authorizeUrl(client.client_id, challenge, "s1"));
    await page.getByRole("button", { name: "Deny" }).click();
    await page.waitForURL(/^http:\/\/127\.0\.0\.1:4599\/callback\?/);
    const back = new URL(page.url());
    expect(back.searchParams.get("error")).toBe("access_denied");
    expect(back.searchParams.get("code")).toBeNull();
  });

  test("an unregistered redirect URI gets an error page, never a redirect", async ({ page, request }) => {
    const client = await register(request, "Mismatch app");
    const q = new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: "https://evil.example/cb", code_challenge: "a".repeat(43), code_challenge_method: "S256", state: "s" });
    const res = await page.goto(`${E2E_DB_BASE}/api/oauth/authorize?${q}`);
    expect(res?.status()).toBe(400);
    expect(page.url()).toContain(E2E_DB_BASE);
    await expect(page.getByText("redirect_uri does not match")).toBeVisible();
  });
});
