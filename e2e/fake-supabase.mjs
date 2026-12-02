// A tiny in-memory stand-in for Supabase (PostgREST + Storage) used only by the browser tests (playwright.config.ts
// starts it on 127.0.0.1:3299 and points the "with database" test server at it). Nothing here talks to the internet.
// Every row is synthetic: 555-01xx phone numbers, example names, no real customer data.
//
// Supports what the site's store modules use: select with eq/neq/in/cs/gte/gt/lte/lt filters, order, limit; insert and
// upsert (POST, on_conflict); update (PATCH); Storage upload/list/download for the private "site-projects" bucket.
// Test helpers: POST /__reset (reseed), GET /__log (every write since the last reset), GET /__db/<table>.
import http from "node:http";

const PORT = Number(process.env.FAKE_SUPABASE_PORT || 3299);
const DAY = 86_400_000;

function seed() {
  const now = Date.now();
  const iso = (msAgo) => new Date(now - msAgo).toISOString();
  const date = (daysAgo) => new Date(now - daysAgo * DAY).toISOString().slice(0, 10);
  const item = (id, extra) => ({
    id, title: id, detail: null, evidence: null, source: "e2e", area: "website", lane: "auto", priority: 3, status: "queued",
    facts_needed: [], decision_question: null, target_files: [], verify: null, metric: null, links: [], wp: "I",
    decision: null, decided_by: null, decided_at: null, runtime_status: null, pr_url: null, shipped_at: null, note: null,
    origin: "brain-data", synced_at: iso(DAY), updated_at: iso(DAY), ...extra,
  });
  return {
    work_queue: [
      item("AP-001", { title: "Typical install time on the replacement page", lane: "fact", status: "needs_fact", facts_needed: ["typical_install_time"], priority: 2 }),
      item("AP-002", { title: "Install time line on town pages", lane: "fact", status: "needs_fact", facts_needed: ["typical_install_time"], priority: 3 }),
      item("CR-001", { title: "Senior and veteran discount block", lane: "decision", status: "needs_decision", facts_needed: ["senior_discount"], decision_question: "Do you want to offer a senior and veteran discount?", evidence: "Two competitors show one.", priority: 2 }),
      item("JB-001", { title: "Claim-denied page", lane: "decision", status: "needs_decision", decision_question: "Publish a claim-denied page once your attorney is fine with the wording?", priority: 1 }),
      item("GP-08", { title: "10-Year Workmanship Warranty block", status: "shipped", runtime_status: "shipped", pr_url: "https://github.com/example/example/pull/101", priority: 1 }),
      item("GP-05", { title: "Google Ads negative keywords", area: "ads", lane: "external", status: "queued", priority: 2 }),
      item("WW-001", { title: "When the estimate arrives", status: "queued", priority: 4 }),
    ],
    site_facts: [],
    autoship_runs: [
      { id: "00000000-0000-4000-8000-000000000101", queue_id: "GP-08", branch: "autoship/GP-08", pr_number: 101, state: "promoted", detail: null, created_at: iso(2 * DAY), updated_at: iso(2 * DAY) },
    ],
    social_posts: [
      { id: "00000000-0000-4000-8000-000000000201", channel: "facebook", body: "Fresh seamless gutters on a finished job this week.", media: [], source_ref: "e2e", status: "draft", lint_errors: [], scheduled_for: null, posted_at: null, external_id: null, created_at: iso(DAY) },
    ],
    weekly_reports: [
      { id: "00000000-0000-4000-8000-000000000301", week_start: date(1), summary_md: "## This week\n\nOne change shipped on its own.", data: {}, emailed_at: iso(DAY), created_at: iso(DAY) },
    ],
    metrics_daily: [
      { metric_date: date(1), source: "local_falcon", metric: "avg_rank", dimension: "roof repair", value: 4.2 },
      { metric_date: date(8), source: "local_falcon", metric: "avg_rank", dimension: "roof repair", value: 5.0 },
    ],
    leads: [
      { id: 9001, created_at: iso(3600_000), name: "Pat Example", phone: "(314) 555-0142", service_type: "Roof repair", city: "Kirkwood", zip: "63122", status: "new", utm_source: null, gclid: null, fbclid: null, is_test: false },
    ],
    site_projects: [],
    brain_memory: [],
    brain_skills: [],
    brain_files: [],
    departments: [],
    sync_runs: [],
  };
}

let db = seed();
let files = new Map();
let log = [];

const json = (res, status, body, headers = {}) => {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(body === undefined ? "" : JSON.stringify(body));
};

const readBody = (req) => new Promise((resolve) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => resolve(Buffer.concat(chunks)));
});

const asString = (v) => (v === null || v === undefined ? "null" : typeof v === "object" ? JSON.stringify(v) : String(v));

function parseList(raw) {
  return raw.replace(/^[({]|[)}]$/g, "").split(",").map((s) => s.trim().replace(/^"|"$/g, "")).filter((s) => s !== "");
}

function matches(row, col, expr) {
  const dot = expr.indexOf(".");
  let op = expr.slice(0, dot);
  let val = expr.slice(dot + 1);
  let negate = false;
  if (op === "not") {
    negate = true;
    const d2 = val.indexOf(".");
    op = val.slice(0, d2);
    val = val.slice(d2 + 1);
  }
  const cell = row[col];
  let ok;
  switch (op) {
    case "eq": ok = asString(cell) === val; break;
    case "neq": ok = asString(cell) !== val; break;
    case "is": ok = val === "null" ? cell === null || cell === undefined : asString(cell) === val; break;
    case "in": ok = parseList(val).includes(asString(cell)); break;
    case "cs": ok = Array.isArray(cell) && parseList(val).every((v) => cell.map(asString).includes(v)); break;
    case "gte": ok = cell !== null && cell !== undefined && String(cell) >= val; break;
    case "gt": ok = cell !== null && cell !== undefined && String(cell) > val; break;
    case "lte": ok = cell !== null && cell !== undefined && String(cell) <= val; break;
    case "lt": ok = cell !== null && cell !== undefined && String(cell) < val; break;
    default: ok = true;
  }
  return negate ? !ok : ok;
}

const RESERVED = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);

function filterRows(rows, params) {
  let out = rows;
  for (const [key, value] of params) {
    if (RESERVED.has(key)) continue;
    out = out.filter((r) => matches(r, key, value));
  }
  return out;
}

function sortRows(rows, order) {
  if (!order) return rows;
  const keys = order.split(",").map((part) => {
    const [col, dir] = part.split(".");
    return { col, desc: dir === "desc" };
  });
  return [...rows].sort((a, b) => {
    for (const { col, desc } of keys) {
      const x = a[col];
      const y = b[col];
      if (x === y) continue;
      const cmp = typeof x === "number" && typeof y === "number" ? x - y : String(x) < String(y) ? -1 : 1;
      return desc ? -cmp : cmp;
    }
    return 0;
  });
}

async function rest(req, res, table, params) {
  if (!(table in db)) return json(res, 404, { code: "PGRST205", message: "Could not find the table", details: null, hint: null });
  const prefer = String(req.headers.prefer || "");
  const wantRows = prefer.includes("return=representation");
  if (req.method === "GET" || req.method === "HEAD") {
    let rows = sortRows(filterRows(db[table], params), params.get("order"));
    const limit = Number(params.get("limit"));
    if (Number.isFinite(limit) && limit > 0) rows = rows.slice(0, limit);
    return json(res, 200, rows);
  }
  const raw = (await readBody(req)).toString("utf8");
  const body = raw ? JSON.parse(raw) : null;
  if (req.method === "POST") {
    const conflict = (params.get("on_conflict") || "").split(",").filter(Boolean);
    const merge = prefer.includes("resolution=merge-duplicates");
    const written = [];
    for (const incoming of Array.isArray(body) ? body : [body]) {
      const hit = conflict.length && merge ? db[table].find((r) => conflict.every((c) => asString(r[c]) === asString(incoming[c]))) : null;
      if (hit) { Object.assign(hit, incoming); written.push(hit); }
      else {
        const row = { ...incoming };
        if (table !== "site_facts" && table !== "work_queue" && table !== "site_projects" && table !== "metrics_daily" && row.id === undefined) row.id = crypto.randomUUID();
        if (row.created_at === undefined) row.created_at = new Date().toISOString();
        db[table].push(row);
        written.push(row);
      }
    }
    log.push({ method: "POST", table, query: Object.fromEntries(params), body });
    return wantRows ? json(res, 201, written) : json(res, 201, undefined);
  }
  if (req.method === "PATCH") {
    const rows = filterRows(db[table], params);
    for (const r of rows) Object.assign(r, body);
    log.push({ method: "PATCH", table, query: Object.fromEntries(params), body });
    return wantRows ? json(res, 200, rows) : json(res, 204, undefined);
  }
  if (req.method === "DELETE") {
    const rows = filterRows(db[table], params);
    db[table] = db[table].filter((r) => !rows.includes(r));
    log.push({ method: "DELETE", table, query: Object.fromEntries(params), body: null });
    return wantRows ? json(res, 200, rows) : json(res, 204, undefined);
  }
  return json(res, 405, { message: "method not allowed" });
}

async function storage(req, res, rest) {
  // rest = "object/list/<bucket>" | "object/<bucket>/<path>"
  const list = /^object\/list\/([^/]+)$/.exec(rest);
  if (list && req.method === "POST") {
    const bucket = list[1];
    const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
    const prefix = String(body.prefix || "").replace(/\/+$/, "");
    const names = [...files.keys()].filter((k) => k.startsWith(`${bucket}/${prefix}/`)).map((k) => k.slice(`${bucket}/${prefix}/`.length)).filter((n) => !n.includes("/"));
    return json(res, 200, names.map((name) => ({ name, id: name, metadata: {} })));
  }
  const obj = /^object\/(?:authenticated\/)?([^/]+)\/(.+)$/.exec(rest);
  if (obj && req.method === "POST") {
    const key = `${obj[1]}/${decodeURIComponent(obj[2])}`;
    if (files.has(key) && req.headers["x-upsert"] !== "true") return json(res, 409, { statusCode: "409", error: "Duplicate", message: "The resource already exists" });
    files.set(key, await readBody(req));
    log.push({ method: "UPLOAD", table: obj[1], query: { path: decodeURIComponent(obj[2]) }, body: null });
    return json(res, 200, { Key: key, Id: crypto.randomUUID() });
  }
  if (obj && req.method === "GET") {
    const key = `${obj[1]}/${decodeURIComponent(obj[2])}`;
    const data = files.get(key);
    if (!data) return json(res, 400, { statusCode: "404", error: "not_found", message: "Object not found" });
    res.writeHead(200, { "content-type": "image/jpeg" });
    return res.end(data);
  }
  return json(res, 404, { message: "not found" });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const path = url.pathname;
    if (path === "/health") return json(res, 200, { ok: true });
    if (path === "/__reset" && req.method === "POST") { db = seed(); files = new Map(); log = []; return json(res, 200, { ok: true }); }
    if (path === "/__log") return json(res, 200, log);
    if (path.startsWith("/__db/")) return json(res, 200, db[path.slice(6)] ?? null);
    if (path.startsWith("/rest/v1/")) return await rest(req, res, decodeURIComponent(path.slice(9)), url.searchParams);
    if (path.startsWith("/storage/v1/")) return await storage(req, res, path.slice(12));
    return json(res, 404, { message: "not found" });
  } catch {
    return json(res, 500, { code: "XX000", message: "fake supabase error" });
  }
});

server.listen(PORT, "127.0.0.1");
