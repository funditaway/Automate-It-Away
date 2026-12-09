/**
 * Hosted MCP (Streamable HTTP) for Grok Bot custom connectors.
 *
 * URL: https://automateitaway.com/mcp  (and /api/mcp)
 * Connector display name: AIA 🤖 - Automate It Away
 *
 * Auth headers (optional; tools also accept workspace/pin/session args):
 *   X-Workspace, X-Pin, X-Session
 *   Authorization: Bearer <session>  → X-Session
 *
 * Stateless JSON responses (application/json). SSE also accepted when requested.
 * No auto-ship. Collect stays HOLD.
 */
"use strict";

const crypto = require("crypto");
const { cors, readBody } = require("./_lib");
const {
  SERVER_INFO,
  handleJsonRpc,
  clean,
  DEFAULT_BASE,
  hostedOutboundBase,
} = require("./_mcp-tools");

function mcpCors(res) {
  cors(res);
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, Accept, X-Workspace, X-Pin, X-Session, Mcp-Session-Id, Last-Event-ID"
  );
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS,DELETE");
  res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id");
}

function headerOf(req, name) {
  const headers = (req && req.headers) || {};
  const key = String(name || "").toLowerCase();
  const raw = headers[key] || headers[name] || "";
  return Array.isArray(raw) ? String(raw[0] || "") : String(raw || "");
}

function authFromReq(req) {
  const workspace = clean(headerOf(req, "x-workspace"));
  const pin = clean(headerOf(req, "x-pin"));
  let session = clean(headerOf(req, "x-session"));
  const auth = headerOf(req, "authorization");
  if (!session && /^Bearer\s+/i.test(auth)) {
    session = clean(auth.replace(/^Bearer\s+/i, ""));
  }
  // Public MCP: never derive fetch origin from Host / X-Forwarded-*.
  // Preview uses VERCEL_URL (same deploy); production uses live AIA.
  // Never inherit deploy-env desk credentials (allowEnv:false).
  const base = hostedOutboundBase(process.env);
  return { workspace, pin, session, base, allowEnv: false, hosted: true };
}

function wantsSse(req) {
  const accept = headerOf(req, "accept").toLowerCase();
  return accept.includes("text/event-stream") && !accept.includes("application/json");
}

function sendJson(res, status, body, sessionId) {
  mcpCors(res);
  if (sessionId) res.setHeader("Mcp-Session-Id", sessionId);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.status(status).json(body);
}

function sendSse(res, status, body, sessionId) {
  mcpCors(res);
  if (sessionId) res.setHeader("Mcp-Session-Id", sessionId);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache");
  res.status(status);
  const payload = "event: message\ndata: " + JSON.stringify(body) + "\n\n";
  if (typeof res.send === "function") return res.send(payload);
  res.end(payload);
}

function rpcBody(handled) {
  if (handled.error && handled.id === undefined && !Object.prototype.hasOwnProperty.call(handled, "id")) {
    return { jsonrpc: "2.0", error: handled.error, id: null };
  }
  if (handled.error) {
    return { jsonrpc: "2.0", id: handled.id == null ? null : handled.id, error: handled.error };
  }
  return { jsonrpc: "2.0", id: handled.id == null ? null : handled.id, result: handled.result };
}

module.exports = async function mcp(req, res) {
  mcpCors(res);
  const method = String((req && req.method) || "GET").toUpperCase();

  if (method === "OPTIONS") {
    return res.status(204).end();
  }

  if (method === "GET") {
    // Stateless: no server→client SSE stream. MCP clients that Accept
    // text/event-stream must see 405 so they skip GET and use POST only.
    const accept = headerOf(req, "accept").toLowerCase();
    if (accept.includes("text/event-stream")) {
      res.setHeader("Allow", "POST, OPTIONS, DELETE");
      return sendJson(res, 405, {
        jsonrpc: "2.0",
        error: { code: -32000, message: "SSE not supported on GET; use POST" },
        id: null,
      });
    }
    // Browser / human probe only (no event-stream Accept).
    return sendJson(res, 200, {
      ok: true,
      connector: SERVER_INFO.title,
      name: SERVER_INFO.name,
      version: SERVER_INFO.version,
      transport: "streamable-http",
      endpoint: "/mcp",
      note: "POST JSON-RPC (initialize, tools/list, tools/call). Grok Bot → Connect apps → Add custom connector → name AIA 🤖 - Automate It Away → URL https://automateitaway.com/mcp",
      auth: {
        headers: ["X-Workspace", "X-Pin", "X-Session", "Authorization: Bearer <session>"],
      },
    });
  }

  if (method === "DELETE") {
    // Session teardown — stateless, always OK.
    return res.status(204).end();
  }

  if (method !== "POST") {
    res.setHeader("Allow", "GET, POST, OPTIONS, DELETE");
    return sendJson(res, 405, {
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed: " + method },
      id: null,
    });
  }

  let body = req.body;
  if (body == null || typeof body === "string" || Buffer.isBuffer(body)) {
    try {
      body = await readBody(req);
    } catch (e) {
      return sendJson(res, 400, {
        jsonrpc: "2.0",
        error: { code: -32700, message: "Parse error" },
        id: null,
      });
    }
  }
  if (typeof body === "string") {
    try {
      body = body ? JSON.parse(body) : null;
    } catch (e) {
      return sendJson(res, 400, {
        jsonrpc: "2.0",
        error: { code: -32700, message: "Parse error" },
        id: null,
      });
    }
  }

  const ctx = authFromReq(req);
  const sessionId =
    clean(headerOf(req, "mcp-session-id")) ||
    (body && body.method === "initialize" ? crypto.randomBytes(16).toString("hex") : "");

  const handled = await handleJsonRpc(body, ctx);

  if (handled.notification) {
    return res.status(202).end();
  }

  const out = rpcBody(handled);
  if (wantsSse(req)) return sendSse(res, 200, out, sessionId || undefined);
  return sendJson(res, 200, out, sessionId || undefined);
};

module.exports = require("./_lib").guardStore(module.exports);
