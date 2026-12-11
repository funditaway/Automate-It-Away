#!/usr/bin/env node
/**
 * Meta.aia + Grok Build worker — draft / prepare desk jobs only.
 *
 * POST /aia/card.created   → triage + draft → PUT draft back
 * POST /aia/job.execute    → prepare execution plan → never ships
 * POST /aia/card.nudge.due → one follow-up draft → never loops
 * GET  /health
 *
 * Rails:
 * - Desk AIs draft. Humans Yes / Stop / Kill.
 * - Never auto-ship from this worker.
 * - Collect stays HOLD.
 */
"use strict";

const http = require("http");
const crypto = require("crypto");
const path = require("path");
const { pathToFileURL } = require("url");

const PORT = Number(process.env.PORT || 8788);
const AIA_API = String(process.env.AIA_API_BASE || "https://www.automateitaway.com/api").replace(/\/$/, "");
const AIA_ACCOUNT_SIG = process.env.AIA_ACCOUNT_SIG || "";
const WEBHOOK_SECRET = process.env.AIA_WEBHOOK_SECRET || "";

function readBody(req) {
  return new Promise(function (resolve, reject) {
    const chunks = [];
    req.on("data", function (c) { chunks.push(c); });
    req.on("end", function () { resolve(Buffer.concat(chunks)); });
    req.on("error", reject);
  });
}

function json(res, code, body) {
  const raw = JSON.stringify(body);
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(raw);
}

function verifySignature(raw, req) {
  if (!WEBHOOK_SECRET) return { ok: true, mode: "open" };
  const header = String(req.headers["x-aia-signature"] || req.headers["x-signature"] || "");
  const got = header.replace(/^sha256=/i, "").trim();
  if (!got) return { ok: false, error: "Missing signature." };
  const want = crypto.createHmac("sha256", WEBHOOK_SECRET).update(raw).digest("hex");
  const a = Buffer.from(got, "utf8");
  const b = Buffer.from(want, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, error: "Bad signature." };
  }
  return { ok: true, mode: "hmac" };
}

async function runCard(cardId, input) {
  const modPath = path.join(__dirname, "..", "plugins", "grok-build-aia-pack", "deploy_grok_build_aia_pack.mjs");
  const mod = await import(pathToFileURL(modPath).href);
  return mod.runGrokBuildCard(cardId, { input: input || "", dry_run: process.env.AIA_GROK_BUILD_DRY_RUN === "1" });
}

async function putDraft(cardId, payload) {
  if (!cardId) return { ok: false, error: "No card id." };
  if (!AIA_ACCOUNT_SIG) return { ok: false, error: "AIA_ACCOUNT_SIG not set.", skipped: true };
  try {
    const r = await fetch(AIA_API + "/jobs", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + AIA_ACCOUNT_SIG
      },
      body: JSON.stringify({
        action: "say",
        id: cardId,
        text: payload.draft || payload.short_text || "",
        kind: "rec"
      }),
      signal: AbortSignal.timeout(12000)
    });
    const data = await r.json().catch(function () { return {}; });
    return { ok: r.ok, status: r.status, data: data };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

async function handleCreated(card) {
  const triage = await runCard("grok-triage-card", card);
  let nextCard = "grok-draft-card";
  try {
    const parsed = JSON.parse(triage.output || "{}");
    if (parsed.next_card_id) nextCard = parsed.next_card_id;
  } catch (e) { /* keep draft */ }
  const draft = await runCard(nextCard === "grok-execute-card" ? "grok-execute-card" : "grok-draft-card", card);
  const put = await putDraft(card && (card.id || card.jobId), {
    draft: draft.output,
    short_text: draft.output
  });
  return {
    ok: true,
    status: "DRAFT_READY",
    triage: triage,
    draft: draft,
    put: put,
    note: "Draft Ready. Human Yes still required. Collect stays HOLD."
  };
}

async function handleExecute(card) {
  const plan = await runCard("grok-execute-card", card);
  const put = await putDraft(card && (card.id || card.jobId), { draft: plan.output });
  return {
    ok: true,
    status: "NEEDS_REVIEW",
    plan: plan,
    put: put,
    note: "Execution prepared. Never auto-ship from worker."
  };
}

async function handleNudge(card) {
  const nudge = await runCard("grok-followup-card", card);
  const put = await putDraft(card && (card.id || card.jobId), { draft: nudge.output });
  return { ok: true, status: "DRAFT_READY", nudge: nudge, put: put, note: "One nudge. Then stop." };
}

const server = http.createServer(async function (req, res) {
  try {
    if (req.method === "GET" && (req.url === "/health" || req.url === "/")) {
      return json(res, 200, {
        ok: true,
        worker: "aia-grok-build-worker",
        pack: "grok",
        aia: "grok.aia",
        rails: ["draft-only", "no-auto-ship", "collect-hold"]
      });
    }
    if (req.method !== "POST") return json(res, 405, { ok: false, error: "Method not allowed" });

    const raw = await readBody(req);
    const sig = verifySignature(raw, req);
    if (!sig.ok) return json(res, 401, { ok: false, error: sig.error });

    let body = {};
    try { body = JSON.parse(raw.toString("utf8") || "{}"); } catch (e) {
      return json(res, 400, { ok: false, error: "Invalid JSON" });
    }
    const card = body.card || body.job || body;

    if (req.url === "/aia/card.created" || req.url === "/aia/job.created") {
      return json(res, 200, await handleCreated(card));
    }
    if (req.url === "/aia/job.execute" || req.url === "/aia/card.execute") {
      return json(res, 200, await handleExecute(card));
    }
    if (req.url === "/aia/card.nudge.due") {
      return json(res, 200, await handleNudge(card));
    }
    return json(res, 404, { ok: false, error: "Not found" });
  } catch (e) {
    return json(res, 500, { ok: false, error: e.message || String(e) });
  }
});

server.listen(PORT, "127.0.0.1", function () {
  console.log("aia-grok-build-worker on http://127.0.0.1:" + PORT);
});
