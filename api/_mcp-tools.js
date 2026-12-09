/**
 * Shared Automate It Away MCP tool surface for Grok Bot (HTTPS) and Grok Build (stdio).
 * Proxies only to the AIA HTTPS API. Auth via X-Workspace / X-Pin / X-Session.
 * Desk AIs draft only. Collect stays HOLD. One job per reply.
 */
"use strict";

const PROTOCOL_VERSION = "2024-11-05";
const SERVER_INFO = {
  name: "automate-it-away",
  title: "AIA 🤖 - Automate It Away",
  version: "1.2.0",
};
const DEFAULT_BASE = "https://automateitaway.com";

function compactJob(job) {
  if (!job || typeof job !== "object") return null;
  return {
    id: job.id,
    title: job.title || "",
    status: job.status || "",
    pack: job.pack || "",
    kind: job.kind || "",
    waitingOn: job.waitingOn || job.wait || "",
    draft: job.draft || "",
    next: job.next || "",
    recs: Array.isArray(job.recs) ? job.recs.slice(0, 3) : [],
    needs: job.needs || job.why || "",
    amount: job.amount != null ? job.amount : null,
  };
}

function sortOpenJobs(jobs) {
  const rank = (j) => {
    const w = String((j && (j.waitingOn || j.wait)) || "").toLowerCase();
    if (w === "owner") return 0;
    if (j && j.priority) return 1;
    if (w === "helper") return 2;
    return 3;
  };
  return jobs.slice().sort((a, b) => rank(a) - rank(b));
}

function clean(v) {
  const s = String(v == null ? "" : v).trim();
  if (!s || /^\$\{[A-Z0-9_]+\}$/.test(s)) return "";
  return s;
}

/** AIA live hosts + loopback. Never trust request Host / X-Forwarded-*. */
function allowedApiBase(raw) {
  const s = clean(raw);
  if (!s) return "";
  try {
    const u = new URL(s.includes("://") ? s : "https://" + s);
    if (u.protocol !== "https:" && u.protocol !== "http:") return "";
    const host = String(u.hostname || "").toLowerCase();
    if (host === "automateitaway.com" || host === "www.automateitaway.com") return u.origin;
    if (host === "localhost" || host === "127.0.0.1" || host === "[::1]") return u.origin;
    return "";
  } catch (e) {
    return "";
  }
}

function isLiveOrigin(origin) {
  const o = String(origin || "").replace(/\/+$/, "");
  return o === DEFAULT_BASE || o === "https://www.automateitaway.com";
}

/**
 * Outbound API origin for the public hosted MCP.
 * Production → live AIA. Preview → this deployment's VERCEL_URL (never live).
 * Never uses request Host / X-Forwarded-*. Preview ignores AIA_BASE_URL when it
 * points at production so isolation cannot be bypassed by a pinned env var.
 */
function hostedOutboundBase(env) {
  const e = env || process.env;
  const isProd = String(e.VERCEL_ENV || "") === "production";
  const pinned = allowedApiBase(e.AIA_BASE_URL);
  if (isProd) return pinned || DEFAULT_BASE;

  const vercelHost = String(e.VERCEL_URL || "")
    .replace(/^https?:\/\//i, "")
    .split("/")[0]
    .trim()
    .toLowerCase();
  const selfPreview =
    vercelHost && /\.vercel\.app$/i.test(vercelHost) ? "https://" + vercelHost : "";
  const selfLocal =
    vercelHost && /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(vercelHost)
      ? "http://" + vercelHost
      : "";
  const self = selfPreview || selfLocal;

  // Off production: only honor AIA_BASE_URL when it is this preview or loopback.
  if (pinned && !isLiveOrigin(pinned) && (pinned === self || /localhost|127\.0\.0\.1/.test(pinned))) {
    return pinned;
  }
  if (self) return self;
  // Local / non-Vercel smoke without VERCEL_URL.
  return pinned && !isLiveOrigin(pinned) ? pinned : DEFAULT_BASE;
}

function previewOrigin(raw) {
  const s = clean(raw);
  if (!s) return "";
  try {
    const u = new URL(s.includes("://") ? s : "https://" + s);
    const host = String(u.hostname || "").toLowerCase();
    if (u.protocol === "https:" && /\.vercel\.app$/i.test(host)) return u.origin;
    return "";
  } catch (e) {
    return "";
  }
}

function baseUrl(override, opts = {}) {
  const allowEnvBase = opts.allowEnvBase !== false;
  // Hosted path may pass a Vercel preview origin (from VERCEL_URL, not request Host).
  const fromOverride = allowedApiBase(override) || previewOrigin(override);
  const fromEnv = allowEnvBase ? allowedApiBase(process.env.AIA_BASE_URL) : "";
  return (fromOverride || fromEnv || DEFAULT_BASE).replace(/\/+$/, "");
}

/**
 * Build AIA API headers.
 * allowEnv (default false): when true, fill missing workspace/pin/session from
 * process.env — for local stdio only. Hosted /mcp must pass allowEnv:false.
 */
function authHeaders(extra = {}, opts = {}) {
  const allowEnv = opts.allowEnv === true;
  const headers = { Accept: "application/json", "Content-Type": "application/json" };
  const workspace = clean(extra.workspace) || (allowEnv ? clean(process.env.AIA_WORKSPACE) : "");
  const pin = clean(extra.pin) || (allowEnv ? clean(process.env.AIA_PIN) : "");
  const session = clean(extra.session) || (allowEnv ? clean(process.env.AIA_SESSION) : "");
  if (workspace) headers["X-Workspace"] = workspace;
  if (pin) headers["X-Pin"] = pin;
  if (session) headers["X-Session"] = session;
  return { headers, workspace, pin, session };
}

async function aia(method, path, { workspace, pin, session, body, query, base, allowEnv } = {}) {
  const { headers } = authHeaders({ workspace, pin, session }, { allowEnv: allowEnv === true });
  // Preview self-fetch: Standard Protection needs the automation bypass secret.
  const bypass = clean(process.env.VERCEL_AUTOMATION_BYPASS_SECRET);
  if (bypass) headers["x-vercel-protection-bypass"] = bypass;
  const url = new URL(baseUrl(base, { allowEnvBase: allowEnv === true }) + path);
  if (query && typeof query === "object") {
    for (const [k, v] of Object.entries(query)) {
      if (v != null && v !== "") url.searchParams.set(k, String(v));
    }
  }
  const init = { method, headers };
  if (body != null && method !== "GET" && method !== "HEAD") {
    init.body = JSON.stringify(body);
  }
  const res = await fetch(url, init);
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text.slice(0, 2000) };
  }
  if (!res.ok) {
    const err = new Error((data && (data.error || data.message)) || "HTTP " + res.status);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function ok(obj) {
  return {
    content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj, null, 2) }],
  };
}

function fail(e) {
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify(
          { error: e.message, status: e.status || null, detail: e.data || null },
          null,
          2
        ),
      },
    ],
  };
}

const TOOLS = [
  {
    name: "aia_health",
    description: "Check Automate It Away engine health (GET /api/health).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "aia_status",
    description: "Desk status snapshot (GET /api/health?view=status).",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string" },
        pin: { type: "string" },
        session: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "aia_open_desk",
    description:
      "Open a desk session (POST /api/auth). Hosted Grok Bot allows only open/login — never invite/remove/password/approve/create or other owner admin actions.",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string" },
        pin: { type: "string" },
        name: { type: "string" },
        action: { type: "string", description: "Local stdio may pass auth actions. Hosted connector only accepts open or login." },
      },
      required: ["workspace"],
      additionalProperties: false,
    },
  },
  {
    name: "aia_list_jobs",
    description:
      "List desk queue cards. Default compact=true returns short one-job rows for Grok (id/title/draft/next/waitingOn). Use compact=false for full payloads. Optional audit/money/inbox views.",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string" },
        pin: { type: "string" },
        session: { type: "string" },
        view: { type: "string", enum: ["queue", "audit", "money", "inbox"] },
        compact: { type: "boolean" },
        limit: { type: "number" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "aia_capture",
    description: "Capture a new exception/card (POST /api/jobs action=capture).",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string" },
        pin: { type: "string" },
        session: { type: "string" },
        title: { type: "string" },
        notes: { type: "string" },
        pack: { type: "string" },
        contactName: { type: "string" },
        phone: { type: "string" },
        kind: { type: "string" },
      },
      required: ["title"],
      additionalProperties: false,
    },
  },
  {
    name: "aia_qualify",
    description: "Qualify an existing card (POST /api/jobs action=qualify).",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string" },
        pin: { type: "string" },
        session: { type: "string" },
        id: { type: "string" },
        notes: { type: "string" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "aia_ship",
    description:
      "Owner-ship a card (POST /api/jobs action=ship). Local stdio only. Hosted Grok Bot connector refuses this — tap Yes on the desk.",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string" },
        pin: { type: "string" },
        session: { type: "string" },
        id: { type: "string" },
        text: { type: "string" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "aia_kill",
    description:
      "Kill a card. Local stdio only (confirm=true). Hosted Grok Bot connector refuses this — tap Kill on the desk.",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string" },
        pin: { type: "string" },
        session: { type: "string" },
        id: { type: "string" },
        killReason: { type: "string" },
        confirm: { type: "boolean" },
      },
      required: ["id", "confirm"],
      additionalProperties: false,
    },
  },
  {
    name: "aia_recommend",
    description: "Refresh Grok/desk draft on a card (POST /api/jobs action=recommend). Draft only.",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string" },
        pin: { type: "string" },
        session: { type: "string" },
        id: { type: "string" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "aia_execute_job",
    description:
      "Prepare ONE desk job to Draft Ready via recommend. Returns compact {id,title,draft,next,recs,note}. Prepare-only — never ships. After owner Yes on the desk, use aia_ship.",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string" },
        pin: { type: "string" },
        session: { type: "string" },
        id: { type: "string" },
        mode: { type: "string", enum: ["triage", "draft", "execute", "followup"] },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "aia_run_queue",
    description:
      "Prepare the next open desk job(s) to Draft Ready. Default limit=1 (Grok: one job per reply). Owner-waiting jobs first. Never ships.",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string" },
        pin: { type: "string" },
        session: { type: "string" },
        limit: { type: "number" },
        mode: { type: "string", enum: ["triage", "draft", "execute"] },
      },
      additionalProperties: false,
    },
  },
  {
    name: "aia_list_rules",
    description: "List When→If→Then rules (GET /api/rules).",
    inputSchema: {
      type: "object",
      properties: {
        workspace: { type: "string" },
        pin: { type: "string" },
        session: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "aia_list_packs",
    description: "Fetch public pack JSON from /packs/{id}.json.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
];

function listOpenJobs(payload) {
  const jobs = Array.isArray(payload)
    ? payload
    : Array.isArray(payload && payload.jobs)
      ? payload.jobs
      : Array.isArray(payload && payload.queue)
        ? payload.queue
        : [];
  return jobs.filter((j) => j && j.status !== "shipped" && j.status !== "killed");
}

function mergeAuth(args, ctx) {
  return {
    workspace: clean(args && args.workspace) || clean(ctx && ctx.workspace),
    pin: clean(args && args.pin) || clean(ctx && ctx.pin),
    session: clean(args && args.session) || clean(ctx && ctx.session),
    base: clean(ctx && ctx.base),
    // Hosted MCP must set allowEnv:false. Default false so public callers never inherit deploy env.
    allowEnv: !!(ctx && ctx.allowEnv === true),
    hosted: !!(ctx && ctx.hosted === true),
  };
}

const HOSTED_OPEN_DESK_ACTIONS = new Set(["", "open", "login"]);

function toolsFor(ctx) {
  // Hosted Grok Bot: draft/capture/qualify only. Ship/Kill stay on the desk UI.
  if (ctx && ctx.hosted === true) {
    return TOOLS.filter((t) => t.name !== "aia_ship" && t.name !== "aia_kill").map((t) => {
      if (t.name !== "aia_open_desk") return t;
      const properties = { ...t.inputSchema.properties };
      delete properties.action;
      return {
        ...t,
        description:
          "Open a desk session (POST /api/auth action=login with workspace + pin). Hosted connector never runs owner admin auth actions.",
        inputSchema: { ...t.inputSchema, properties },
      };
    });
  }
  return TOOLS;
}

async function callTool(name, args, ctx) {
  const auth = mergeAuth(args || {}, ctx || {});
  try {
    if (auth.hosted && (name === "aia_ship" || name === "aia_kill")) {
      return fail(
        new Error(
          name +
            " is blocked on the hosted Grok Bot connector. Tap Yes / Kill on the desk. Collect stays HOLD."
        )
      );
    }
    switch (name) {
      case "aia_health":
        return ok(await aia("GET", "/api/health", auth));
      case "aia_status":
        return ok(
          await aia("GET", "/api/health", {
            ...auth,
            query: { view: "status" },
          })
        );
      case "aia_open_desk": {
        // Prefer tool args, else connector headers (auth) — never wipe header desk creds.
        const workspace = clean(args && args.workspace) || auth.workspace;
        const pin = clean(args && args.pin) || auth.pin;
        if (!workspace) return fail(new Error("aia_open_desk requires workspace (arg or X-Workspace)"));
        const requested = clean(args && args.action).toLowerCase();
        if (auth.hosted) {
          // Owner admin switches (invite/remove/password/…) stay on the desk /admin UI.
          if (requested && !HOSTED_OPEN_DESK_ACTIONS.has(requested)) {
            return fail(
              new Error(
                "aia_open_desk action='" +
                  requested +
                  "' is blocked on the hosted Grok Bot connector. Use the desk UI for owner admin."
              )
            );
          }
        }
        const body = { workspace };
        if (pin) body.pin = pin;
        if (args.name) body.name = String(args.name).trim().slice(0, 80);
        // /api/auth "open" reads slug|biz|name (create-or-sign-in), not workspace.
        // Always use "login" so required workspace + pin actually open that desk.
        if (auth.hosted) body.action = "login";
        else if (requested) body.action = requested;
        else body.action = "login";
        return ok(await aia("POST", "/api/auth", { ...auth, workspace, pin, body }));
      }
      case "aia_list_jobs": {
        const view = args.view || "queue";
        const query =
          view === "audit"
            ? { audit: "1" }
            : view === "money"
              ? { money: "1" }
              : view === "inbox"
                ? { inbox: "1" }
                : {};
        const listed = await aia("GET", "/api/jobs", { ...auth, query });
        const compact = args.compact !== false;
        if (!compact || view !== "queue") return ok(listed);
        const open = sortOpenJobs(listOpenJobs(listed));
        const limit = Math.max(1, Math.min(Number(args.limit) || 8, 25));
        return ok({
          ok: true,
          compact: true,
          note: "One job per reply. Show the next owner decision — not a dashboard.",
          jobs: open.slice(0, limit).map(compactJob).filter(Boolean),
        });
      }
      case "aia_capture":
        return ok(
          await aia("POST", "/api/jobs", {
            ...auth,
            body: {
              action: "capture",
              title: args.title,
              notes: args.notes,
              pack: args.pack,
              contactName: args.contactName,
              phone: args.phone,
              kind: args.kind,
            },
          })
        );
      case "aia_qualify":
        return ok(
          await aia("POST", "/api/jobs", {
            ...auth,
            body: { action: "qualify", id: args.id, notes: args.notes },
          })
        );
      case "aia_ship":
        return ok(
          await aia("POST", "/api/jobs", {
            ...auth,
            body: { action: "ship", id: args.id, text: args.text },
          })
        );
      case "aia_kill":
        if (args.confirm !== true) return fail(new Error("aia_kill requires confirm=true"));
        return ok(
          await aia("POST", "/api/jobs", {
            ...auth,
            body: {
              action: "kill",
              id: args.id,
              confirm: true,
              killReason: args.killReason || "Owner kill",
            },
          })
        );
      case "aia_recommend":
        return ok(
          await aia("POST", "/api/jobs", {
            ...auth,
            body: { action: "recommend", id: args.id },
          })
        );
      case "aia_execute_job": {
        const recommended = await aia("POST", "/api/jobs", {
          ...auth,
          body: { action: "recommend", id: args.id },
        });
        const job = compactJob((recommended && recommended.job) || { id: args.id });
        return ok({
          ok: true,
          mode: args.mode || "execute",
          status: "needs_review",
          note: "DRAFT READY. Human Yes still required on the desk. Collect stays HOLD. Hosted connector never ships.",
          pack: "grok",
          aia: "grok.aia",
          job,
          grok: recommended && recommended.grok,
        });
      }
      case "aia_run_queue": {
        const listed = await aia("GET", "/api/jobs", auth);
        const open = sortOpenJobs(listOpenJobs(listed));
        const limit = Math.max(1, Math.min(Number(args.limit) || 1, 25));
        const selected = open.slice(0, limit);
        const results = [];
        for (const job of selected) {
          const recommended = await aia("POST", "/api/jobs", {
            ...auth,
            body: { action: "recommend", id: job.id },
          });
          results.push(
            compactJob((recommended && recommended.job) || job) || {
              id: job.id,
              title: job.title,
              status: "needs_review",
            }
          );
        }
        return ok({
          ok: true,
          automation: "aia-desk-job-queue",
          pack: "grok",
          aia: "grok.aia",
          processed: results.length,
          note:
            results.length <= 1
              ? "Next job is DRAFT READY. Show this one decision. Human Yes still required. Collect stays HOLD."
              : "Jobs prepared to DRAFT READY. Prefer one job per reply. Human Yes still required. Collect stays HOLD.",
          mode: args.mode || "execute",
          next: results[0] || null,
          results,
        });
      }
      case "aia_list_rules":
        return ok(await aia("GET", "/api/rules", auth));
      case "aia_list_packs": {
        const id = String(args.id || "")
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, "")
          .slice(0, 40);
        if (!id) return fail(new Error("pack id required"));
        return ok(await aia("GET", "/packs/" + id + ".json", auth));
      }
      default:
        return fail(new Error("Unknown tool: " + name));
    }
  } catch (e) {
    return fail(e);
  }
}

async function handleJsonRpc(msg, ctx) {
  if (!msg || typeof msg !== "object") {
    return { error: { code: -32600, message: "Invalid Request" } };
  }
  const { id, method, params } = msg;
  const isNotification = msg.method && msg.id === undefined;
  try {
    if (isNotification) {
      if (method === "notifications/initialized" || method === "initialized") {
        return { notification: true };
      }
      return { notification: true };
    }
    if (method === "initialize") {
      return {
        id,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
          instructions:
            "AIA 🤖 - Automate It Away. One job per reply. Desk AIs draft to Draft Ready. Humans Yes / Stop / Kill. Collect stays HOLD. Pass workspace (and pin/session when needed) as tool args or as X-Workspace / X-Pin / X-Session headers.",
        },
      };
    }
    if (method === "ping") return { id, result: {} };
    if (method === "tools/list") return { id, result: { tools: toolsFor(ctx) } };
    if (method === "tools/call") {
      const result = await callTool(params && params.name, (params && params.arguments) || {}, ctx);
      return { id, result };
    }
    return { id, error: { code: -32601, message: "Method not found: " + method } };
  } catch (e) {
    return { id, error: { code: -32000, message: e.message || String(e) } };
  }
}

module.exports = {
  PROTOCOL_VERSION,
  SERVER_INFO,
  TOOLS,
  DEFAULT_BASE,
  compactJob,
  callTool,
  toolsFor,
  handleJsonRpc,
  authHeaders,
  baseUrl,
  allowedApiBase,
  hostedOutboundBase,
  clean,
};
