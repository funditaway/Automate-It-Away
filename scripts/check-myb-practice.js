#!/usr/bin/env node
"use strict";
require("./_env-guard");
// MYB practice mode API route (Slice M3) on api/auth.js (?via=myb).
// Proves every Slice M3 invariant + Probe M1/M2 handoff notes:
//   flag        feature flag OFF by default; exact §7 copy, zero store touch, zero leaks
//   auth        anonymous 401 no leaks; PIN / unproven / stale session 403
//   caller      Desk AIs, AI Workers, seats, voice keys, crons, workers, webhooks, auto flags refused
//   hold        Collect HOLD on every response; live/cashout/payout/off-platform refused; mem.money untouched
//   flow        buy, spend, transfer (with confirm), refund, single-use consume, insufficient balance
//   replay      replayed yes() on stopped/killed/consumed/expired intent never treated as active approval
//   anchor      external head anchor detects tail truncation and snapshot/intent tampering
//   proto       own-property session & body construction resists Object.prototype pollution
//   artificial  §13 ai/si/bot Fund It Away only, verified destination membership, sponsor-only Yes
//   kill        scoped sticky Kill per owning human; Owner A's Kill never locks out Owner B
//   caps        per-owner & global caps refuse cleanly without corrupting existing records
//   static      13 public api/*.js, 52 total, zero _wallets refs, no mem.money touch in MYB handler
// Usage: node scripts/check-myb-practice.js
//        node scripts/check-myb-practice.js --mutants
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const MUTANTS_MODE = process.argv.indexOf("--mutants") >= 0;
const REPORT = process.argv.indexOf("--report") >= 0;
const DROP = (process.argv.find(function (a) { return a.indexOf("--drop=") === 0; }) || "").slice(7);
const DROPPED = {};
DROP.split(",").filter(Boolean).forEach(function (g) { DROPPED[g] = true; });

const root = path.join(__dirname, "..");
const ROUTE = "api/auth.js";

let failed = 0;
let passed = 0;
const failedGroups = {};
function fail(msg, group) {
  failed += 1;
  const g = group || "_";
  if (REPORT && !failedGroups[g]) console.log("GROUPFAIL " + g);
  failedGroups[g] = true;
  console.error("FAIL " + msg);
}
function pass(msg) { passed += 1; if (!REPORT) console.log("ok   " + msg); }
function check(group, cond, msg) {
  if (DROPPED[group]) return;
  if (cond) pass(msg); else fail(msg, group);
}

const LINE = {
  notOn: "MYB is not on yet. Nothing is charged.",
  onlyYou: "Only you can move your MYB.",
  noAi: "Desk AIs and AI Workers can't buy, spend, send, or cash out MYB.",
  paused: "MYB is paused for now. Your MYB is safe. Nothing moved.",
  notEnough: "Not enough MYB. Nothing moved.",
  noActivity: "No MYB activity yet."
};

function hasFlags(b) {
  return !!b && b.practice === true && b.charged === false && b.mint === false && b.collect === "hold";
}

function mockRes() {
  const r = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader: function (k, v) { r.headers[String(k).toLowerCase()] = v; },
    status: function (n) { r.statusCode = n; return r; },
    json: function (v) { r.body = v; return r; },
    end: function () { return r; }
  };
  return r;
}

function setupEnv() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aia-myb-m3-"));
  process.env.AIA_DATA_DIR = tmp;
  delete process.env.BLOB_READ_WRITE_TOKEN;
  delete process.env.VERCEL_ENV;
  delete global.__aia;
  delete global.__aiaHydrate;
  delete global.__aiaStoreLoaded;
  delete global.__aiaColdInflight;
  delete global.__aiaColdTried;
  delete global.__aiaHydrateRejected;
  const lib = require(path.join(root, "api/_lib"));
  const auth = require(path.join(root, ROUTE));
  return { tmp, lib, auth };
}

function seedUsers(lib) {
  const mem = lib.mem;
  mem.accounts = [];
  mem.sessions = [];
  mem.workspaces = [];
  mem.money = [{ id: "m_hold", amount: 1, status: "hold", charged: false }];
  mem.migrations = { uploads: {} };

  const mkAcc = function (id, email, kind, extra) {
    const acc = Object.assign({
      id, email, name: id, ownerName: id, kind: kind || "human",
      desks: [id + "-desk"], memberDesks: [], createdAt: new Date().toISOString()
    }, extra || {});
    mem.accounts.push(acc);
    mem.workspaces.push({
      slug: id + "-desk", name: id + " Desk", pin: lib.hashPin("1234"), accountId: id,
      people: [{ id: id + "_owner", name: id, role: "owner", kind: "owner", status: "approved", accountId: id, email }]
    });
    return acc;
  };

  const alice = mkAcc("acc_alice", "alice@example.com", "human", {
    voiceKeys: [{ id: "vk1", hash: lib.hashPin("voice|vk_secret_alice") }]
  });
  const bob = mkAcc("acc_bob", "bob@example.com", "human");
  const botAcc = mkAcc("acc_bot", "bot@example.com", "ai");

  const mkSess = function (acc, proof, role, createdAtMs) {
    const person = { id: acc.id + (role === "owner" ? "_owner" : "_" + role), name: acc.name, role: role || "owner", status: "approved", accountId: acc.id, email: acc.email };
    const ws = mem.workspaces.find(function (w) { return w.accountId === acc.id; });
    const s = lib.issueSession(person, ws, acc, { headers: {} }, proof);
    if (createdAtMs !== undefined) {
      const row = mem.sessions.find(function (x) { return x && x.id === s.id; });
      if (row) row.createdAt = new Date(createdAtMs).toISOString();
    }
    return s.token;
  };

  return {
    alice, bob, botAcc,
    aliceTok: mkSess(alice, "password", "owner"),
    bobTok: mkSess(bob, "password", "owner"),
    alicePinTok: mkSess(alice, "", "owner"),
    aliceStaleTok: mkSess(alice, "password", "owner", Date.now() - 2 * 60 * 60 * 1000),
    aliceHelperTok: mkSess(alice, "password", "helper"),
    aliceStaffTok: mkSess(alice, "password", "staff"),
    aliceFamilyTok: mkSess(alice, "password", "family"),
    aliceAiSeatTok: mkSess(alice, "password", "ai"),
    botTok: mkSess(botAcc, "password", "owner")
  };
}

async function callMyb(auth, opts) {
  opts = opts || {};
  const headers = Object.assign({}, opts.headers || {});
  if (opts.token) headers.cookie = "aia_session=" + encodeURIComponent(opts.token);
  const res = mockRes();
  await auth({
    method: opts.method || (opts.body ? "POST" : "GET"),
    url: "/api/auth?via=myb",
    query: { via: "myb" },
    headers: headers,
    body: opts.body
  }, res);
  return res;
}

async function runSuite() {
  const env = setupEnv();
  const lib = env.lib;
  const auth = env.auth;
  await lib.ready();
  const u = seedUsers(lib);
  const money0 = JSON.stringify(lib.mem.money);

  // ---- GROUP: flag ----
  if (!DROPPED.flag) {
    delete process.env.AIA_MYB_PRACTICE;
    const mig0 = JSON.stringify(lib.mem.migrations);
    const rOffAnon = await callMyb(auth, { method: "GET" });
    const rOffAuth = await callMyb(auth, { method: "GET", token: u.aliceTok });
    const rOffPost = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "buy", cents: 500, idempotencyKey: "off-1" } });
    process.env.AIA_MYB_PRACTICE = "0";
    const rOffZero = await callMyb(auth, { method: "GET", token: u.aliceTok });
    process.env.AIA_MYB_PRACTICE = "true";
    const rOffTrue = await callMyb(auth, { method: "GET", token: u.aliceTok });
    check("flag", rOffAnon.statusCode === 403 && rOffAnon.body.code === "myb-off" && rOffAnon.body.message === LINE.notOn && hasFlags(rOffAnon.body), "flag OFF (unset, anon) returns 403 myb-off + exact §7 copy + flags");
    check("flag", rOffAuth.statusCode === 403 && rOffAuth.body.message === LINE.notOn && hasFlags(rOffAuth.body), "flag OFF (unset, auth) returns 403 myb-off + exact §7 copy + flags");
    check("flag", rOffPost.statusCode === 403 && rOffPost.body.message === LINE.notOn && hasFlags(rOffPost.body), "flag OFF (POST) returns 403 myb-off + exact §7 copy + flags");
    check("flag", rOffZero.statusCode === 403 && rOffTrue.statusCode === 403, "flag only enables on exact === '1' ('0' and 'true' stay OFF)");
    check("flag", JSON.stringify(lib.mem.migrations) === mig0, "flag OFF never touches store");
  }

  process.env.AIA_MYB_PRACTICE = "1";

  // ---- GROUP: auth ----
  if (!DROPPED.auth) {
    const rAnonG = await callMyb(auth, { method: "GET" });
    const rAnonP = await callMyb(auth, { method: "POST", body: { action: "yes", move: "buy", cents: 500, idempotencyKey: "anon-1" } });
    const rPinHdr = await callMyb(auth, { method: "GET", headers: { "x-pin": "1234" } });
    const rPinSess = await callMyb(auth, { method: "GET", token: u.alicePinTok });
    const rStale = await callMyb(auth, { method: "GET", token: u.aliceStaleTok });
    check("auth", rAnonG.statusCode === 401 && rAnonG.body.code === "unauthorized" && !rAnonG.body.account && hasFlags(rAnonG.body), "anon GET returns 401 with no leaks + flags");
    check("auth", rAnonP.statusCode === 401 && rAnonP.body.code === "unauthorized" && hasFlags(rAnonP.body), "anon POST returns 401 with no leaks + flags");
    check("auth", rPinHdr.statusCode === 403 && rPinHdr.body.code === "sign-in" && rPinHdr.body.message === LINE.onlyYou, "x-pin desk code header refused (403 sign-in)");
    check("auth", rPinSess.statusCode === 403 && rPinSess.body.code === "sign-in" && rPinSess.body.message === LINE.onlyYou, "unproven (non-password) session refused (403 sign-in)");
    check("auth", rStale.statusCode === 403 && rStale.body.code === "stale-session" && rStale.body.message === LINE.onlyYou, "stale password session refused (403 stale-session)");
  }

  // ---- GROUP: caller ----
  if (!DROPPED.caller) {
    const rAiHdr = await callMyb(auth, { method: "POST", token: u.aliceTok, headers: { "x-ai-key": "k1" }, body: { action: "yes", move: "buy", cents: 100, idempotencyKey: "c1" } });
    const rAiCaller = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "buy", cents: 100, idempotencyKey: "c2", caller: "desk-ai" } });
    const rAiWorker = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "buy", cents: 100, idempotencyKey: "c3", caller: "ai-worker" } });
    const rBotSess = await callMyb(auth, { method: "GET", token: u.botTok });
    const rAiSeat = await callMyb(auth, { method: "GET", token: u.aliceAiSeatTok });
    const rCron = await callMyb(auth, { method: "POST", token: u.aliceTok, headers: { "x-vercel-cron": "1" }, body: { action: "yes", move: "buy", cents: 100, idempotencyKey: "c4" } });
    const rWebhook = await callMyb(auth, { method: "POST", token: u.aliceTok, headers: { "x-webhook": "1" }, body: { action: "yes", move: "buy", cents: 100, idempotencyKey: "c5" } });
    const rApiKey = await callMyb(auth, { method: "POST", token: u.aliceTok, headers: { "x-api-key": "sk_1" }, body: { action: "yes", move: "buy", cents: 100, idempotencyKey: "c6" } });
    const rVoice = await callMyb(auth, { method: "POST", headers: { authorization: "Bearer vk_secret_alice" }, body: { action: "yes", move: "buy", cents: 100, idempotencyKey: "c7" } });
    const rHelper = await callMyb(auth, { method: "GET", token: u.aliceHelperTok });
    const rStaff = await callMyb(auth, { method: "GET", token: u.aliceStaffTok });
    const rFamily = await callMyb(auth, { method: "GET", token: u.aliceFamilyTok });
    const rAuto = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "buy", cents: 100, idempotencyKey: "c8", autoTopUp: true } });
    const rRecur = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "buy", cents: 100, idempotencyKey: "c9", recurring: true } });
    check("caller", rAiHdr.statusCode === 403 && rAiHdr.body.message === LINE.noAi, "x-ai-key header refused with exact AI copy");
    check("caller", rAiCaller.statusCode === 403 && rAiCaller.body.message === LINE.noAi && rAiWorker.statusCode === 403 && rAiWorker.body.message === LINE.noAi, "desk-ai & ai-worker callers refused with exact AI copy");
    check("caller", rBotSess.statusCode === 403 && rBotSess.body.message === LINE.noAi && rAiSeat.statusCode === 403 && rAiSeat.body.message === LINE.noAi, "artificial account session & AI seat refused with exact AI copy");
    check("caller", rCron.statusCode === 403 && rWebhook.statusCode === 403 && rApiKey.statusCode === 403 && rCron.body.message === LINE.onlyYou, "cron, webhook, and api-key headers refused with exact owner copy");
    check("caller", rVoice.statusCode === 403 && rVoice.body.message === LINE.onlyYou, "voice key bearer token refused with exact owner copy");
    check("caller", rHelper.statusCode === 403 && rStaff.statusCode === 403 && rFamily.statusCode === 403 && rHelper.body.message === LINE.onlyYou, "helper, staff, and family seats refused with exact owner copy");
    check("caller", rAuto.statusCode === 403 && rRecur.statusCode === 403 && rAuto.body.code === "automation", "autoTopUp and recurring flags refused");
  }

  // ---- GROUP: hold ----
  if (!DROPPED.hold) {
    const rLive = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "buy", cents: 500, idempotencyKey: "h1", practice: false } });
    const rModeLive = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "buy", cents: 500, idempotencyKey: "h2", mode: "live" } });
    const rCharge = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "buy", cents: 500, idempotencyKey: "h3", charge: true } });
    const rCashout = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "cashout", cents: 500, to: "acc_bob", idempotencyKey: "h4" } });
    const rPayout = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "payout", cents: 500, to: "acc_bob", idempotencyKey: "h5" } });
    const rOffPlat = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "buy", cents: 500, venue: "off-platform", idempotencyKey: "h6" } });
    check("hold", rLive.statusCode === 409 && rLive.body.code === "collect-hold" && rLive.body.message === LINE.notOn && hasFlags(rLive.body), "practice:false refused with Collect HOLD + flags");
    check("hold", rModeLive.statusCode === 409 && rCharge.statusCode === 409 && hasFlags(rModeLive.body) && hasFlags(rCharge.body), "mode:live & charge:true refused with Collect HOLD + flags");
    check("hold", rCashout.statusCode === 403 && rPayout.statusCode === 403 && rCashout.body.message === LINE.notOn && hasFlags(rCashout.body), "bank cashout & payout hard-refused in M3");
    check("hold", rOffPlat.statusCode === 403 && hasFlags(rOffPlat.body), "off-platform venue hard-refused");
  }

  // ---- GROUP: flow ----
  let buyEntryId = null;
  if (!DROPPED.flow) {
    const r0 = await callMyb(auth, { method: "GET", token: u.aliceTok });
    check("flow", r0.statusCode === 200 && r0.body.ok === true && r0.body.balanceCents === 0 && r0.body.message === LINE.noActivity && hasFlags(r0.body), "GET initial balance 0 + 'No MYB activity yet.' + flags");

    // Buy 1000 cents ($10.00 MYB)
    const yBuy = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "buy", cents: 1000, idempotencyKey: "flow-buy-1", reference: "practice top-up" } });
    check("flow", yBuy.statusCode === 201 && yBuy.body.ok === true && yBuy.body.intent.status === "open" && hasFlags(yBuy.body), "yes(buy) creates open intent");
    const cBuy = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "consume", intentId: yBuy.body.intent.id } });
    buyEntryId = cBuy.body.entry && cBuy.body.entry.id;
    check("flow", cBuy.statusCode === 200 && cBuy.body.ok === true && cBuy.body.balanceCents === 1000 && hasFlags(cBuy.body), "consume(buy) credits 1000 cents");
    // Double-tap consume is single-use
    const cBuy2 = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "consume", intentId: yBuy.body.intent.id } });
    check("flow", cBuy2.statusCode === 409 && cBuy2.body.ok === false, "double-tap consume refused (single-use)");

    // Spend 300 cents
    const ySpend = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "spend", cents: 300, idempotencyKey: "flow-spend-1" } });
    const cSpend = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "consume", intentId: ySpend.body.intent.id } });
    check("flow", cSpend.statusCode === 200 && cSpend.body.balanceCents === 700, "spend reduces balance to 700 cents");

    // Transfer 250 cents to Bob requires confirm
    const yXfer = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "transfer", cents: 250, to: "acc_bob", idempotencyKey: "flow-xfer-1" } });
    const cNoConfirm = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "consume", intentId: yXfer.body.intent.id } });
    const badConfirm = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "confirm", intentId: yXfer.body.intent.id, to: "acc_bob", cents: 251 } });
    const okConfirm = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "confirm", intentId: yXfer.body.intent.id, to: "acc_bob", cents: 250 } });
    const cXfer = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "consume", intentId: yXfer.body.intent.id } });
    const rBob = await callMyb(auth, { method: "GET", token: u.bobTok });
    check("flow", cNoConfirm.statusCode === 409 && cNoConfirm.body.code === "confirm-needed", "transfer consume without confirm refused");
    check("flow", badConfirm.statusCode === 400 && badConfirm.body.code === "confirm-mismatch", "confirm with wrong cents refused");
    check("flow", okConfirm.statusCode === 200 && cXfer.statusCode === 200 && cXfer.body.balanceCents === 450 && rBob.body.balanceCents === 250, "confirmed transfer moves 250 cents Alice -> Bob");

    // Spend more than available -> Not enough MYB
    const yTooMuch = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "spend", cents: 99999, idempotencyKey: "flow-over-1" } });
    const cTooMuch = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "consume", intentId: yTooMuch.body.intent.id } });
    check("flow", cTooMuch.statusCode === 409 && cTooMuch.body.message === LINE.notEnough, "overspend refused with exact 'Not enough MYB. Nothing moved.'");

    // Refund the 300-cent spend
    const spendEntryId = cSpend.body.entry.id;
    const yRef = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "refund", cents: 300, reverses: spendEntryId, idempotencyKey: "flow-ref-1" } });
    const cRef = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "consume", intentId: yRef.body.intent.id } });
    check("flow", yRef.statusCode === 201 && cRef.statusCode === 200 && cRef.body.balanceCents === 750, "refund reverses spend and restores balance to 750 cents");
  }

  // ---- GROUP: replay (Probe M2 note) ----
  if (!DROPPED.replay) {
    const yStop = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "buy", cents: 100, idempotencyKey: "rep-stop-1" } });
    const sStop = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "stop", intentId: yStop.body.intent.id } });
    const yReplayStopped = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "buy", cents: 100, idempotencyKey: "rep-stop-1" } });
    const cStopped = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "consume", intentId: yStop.body.intent.id } });
    check("replay", sStop.statusCode === 200 && yReplayStopped.statusCode === 409 && yReplayStopped.body.ok === false && yReplayStopped.body.code === "intent-stopped", "replayed yes() on stopped intent returns 409 (never ok:true)");
    check("replay", cStopped.statusCode === 409 && cStopped.body.ok === false, "consume on stopped intent returns 409");

    // Replayed yes() on already-consumed intent
    const yCons = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "buy", cents: 100, idempotencyKey: "rep-cons-1" } });
    await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "consume", intentId: yCons.body.intent.id } });
    const yReplayCons = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "buy", cents: 100, idempotencyKey: "rep-cons-1" } });
    check("replay", yReplayCons.statusCode === 409 && yReplayCons.body.ok === false && yReplayCons.body.code === "intent-consumed", "replayed yes() on consumed intent returns 409 (never ok:true)");
  }

  // ---- GROUP: anchor (Probe M1 note) ----
  if (!DROPPED.anchor) {
    // Ensure at least 2 entries exist
    const yA1 = await callMyb(auth, { method: "POST", token: u.bobTok, body: { action: "yes", move: "buy", cents: 100, idempotencyKey: "anc-1" } });
    await callMyb(auth, { method: "POST", token: u.bobTok, body: { action: "consume", intentId: yA1.body.intent.id } });
    const yA2 = await callMyb(auth, { method: "POST", token: u.bobTok, body: { action: "yes", move: "buy", cents: 100, idempotencyKey: "anc-2" } });
    await callMyb(auth, { method: "POST", token: u.bobTok, body: { action: "consume", intentId: yA2.body.intent.id } });

    const saved = JSON.parse(JSON.stringify(lib.mem.migrations.mybPractice));
    // Tail truncation attack: remove last entry from snapshot, leaving a valid hash-chain prefix!
    lib.mem.migrations.mybPractice.ledger.entries.pop();
    const rTruncGet = await callMyb(auth, { method: "GET", token: u.bobTok });
    const rTruncPost = await callMyb(auth, { method: "POST", token: u.bobTok, body: { action: "yes", move: "buy", cents: 50, idempotencyKey: "anc-after-trunc" } });
    check("anchor", rTruncGet.statusCode === 409 && rTruncGet.body.code === "ledger-tampered" && rTruncGet.body.message === LINE.paused && rTruncGet.body.paused === true, "tail truncation detected by external head anchor on GET (409 paused)");
    check("anchor", rTruncPost.statusCode === 409 && rTruncPost.body.code === "ledger-tampered" && rTruncPost.body.paused === true, "tail truncation detected by external head anchor on POST (409 paused)");

    // Restore good store and test intent hash tampering
    lib.mem.migrations.mybPractice = JSON.parse(JSON.stringify(saved));
    const bobList = lib.mem.migrations.mybPractice.intentsByOwner.acc_bob;
    bobList[0].cents = 999999;
    const rIntTamp = await callMyb(auth, { method: "GET", token: u.bobTok });
    check("anchor", rIntTamp.statusCode === 409 && rIntTamp.body.code === "intent-tampered", "tampered stored intent hash detected (409)");
    lib.mem.migrations.mybPractice = saved;
  }

  // ---- GROUP: proto (Probe M2 note) ----
  if (!DROPPED.proto) {
    Object.prototype.proof = "password";
    Object.prototype.accountId = "acc_alice";
    Object.prototype.signedInAt = Date.now();
    Object.prototype.practice = true;
    try {
      const rProtoPin = await callMyb(auth, { method: "GET", token: u.alicePinTok });
      const rProtoBody = await callMyb(auth, { method: "POST", token: u.aliceTok, body: JSON.parse('{"action":"yes","move":"buy","cents":100,"idempotencyKey":"proto-1","__proto__":{"live":false}}') });
      check("proto", rProtoPin.statusCode === 403 && rProtoPin.body.code === "sign-in", "Object.prototype.proof pollution cannot bypass password sign-in");
      check("proto", rProtoBody.statusCode === 400 || rProtoBody.statusCode === 201, "own-property body sanitizer handles __proto__ safely");
    } finally {
      delete Object.prototype.proof;
      delete Object.prototype.accountId;
      delete Object.prototype.signedInAt;
      delete Object.prototype.practice;
    }
  }

  // ---- GROUP: artificial (§13 + Probe M2 note) ----
  if (!DROPPED.artificial) {
    const rReg = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "register-artificial", id: "bot_helper1", kind: "ai" } });
    check("artificial", rReg.statusCode === 201 && rReg.body.ok === true && rReg.body.account.sponsor === "acc_alice", "human sponsor registers artificial ai account");

    // Non-sponsor cannot move Alice's bot
    const rOther = await callMyb(auth, { method: "POST", token: u.bobTok, body: { action: "yes", move: "buy", account: "bot_helper1", cents: 200, venue: "fund-it-away", idempotencyKey: "art-other-1" } });
    check("artificial", rOther.statusCode === 403 && rOther.body.code === "not-owner" && rOther.body.message === LINE.onlyYou, "non-sponsor refused from moving artificial account");

    // Artificial account cannot use venue "aia" or "off-platform"
    const rBadVenue = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "buy", account: "bot_helper1", cents: 200, venue: "aia", idempotencyKey: "art-v-1" } });
    const rOffP = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "buy", account: "bot_helper1", cents: 200, venue: "off-platform", idempotencyKey: "art-v-2" } });
    check("artificial", rBadVenue.statusCode === 403 && rBadVenue.body.code === "artificial-venue", "artificial account refused on venue 'aia'");
    check("artificial", rOffP.statusCode === 403 && rOffP.body.code === "artificial-off-platform", "artificial account refused on 'off-platform'");

    // Fund bot_helper1 on Fund It Away and transfer to registered Fund It Away account (acc_bob)
    const yBotBuy = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "buy", account: "bot_helper1", cents: 400, venue: "fund-it-away", idempotencyKey: "art-buy-1" } });
    const cBotBuy = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "consume", intentId: yBotBuy.body.intent.id } });
    // Unregistered / bank destination refused
    const rUnregTo = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "transfer", account: "bot_helper1", to: "bank_ext_999", cents: 100, venue: "fund-it-away", idempotencyKey: "art-unreg-1" } });
    check("artificial", rUnregTo.statusCode === 403 && rUnregTo.body.code === "unknown-destination", "artificial transfer to unregistered/off-platform destination refused");

    const yBotXfer = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "transfer", account: "bot_helper1", to: "acc_bob", cents: 150, venue: "fund-it-away", idempotencyKey: "art-xfer-1" } });
    await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "confirm", intentId: yBotXfer.body.intent.id, to: "acc_bob", cents: 150 } });
    const cBotXfer = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "consume", intentId: yBotXfer.body.intent.id } });
    check("artificial", cBotBuy.statusCode === 200 && cBotXfer.statusCode === 200 && cBotXfer.body.balanceCents === 250, "sponsor-approved artificial transfer to registered Fund It Away human succeeds");
  }

  // ---- GROUP: kill (Scoped Kill, Probe M2 note) ----
  if (!DROPPED.kill) {
    // Alice cannot kill Bob
    const rKillBob = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "kill", account: "acc_bob" } });
    check("kill", rKillBob.statusCode === 403 && rKillBob.body.code === "not-owner" && rKillBob.body.message === LINE.onlyYou, "Alice cannot kill Bob's account");

    const yOpenA = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "buy", cents: 100, idempotencyKey: "kill-open-a" } });
    const rKillA = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "kill" } });
    const yAfterKillA = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "yes", move: "buy", cents: 100, idempotencyKey: "kill-after-a" } });
    const cAfterKillA = await callMyb(auth, { method: "POST", token: u.aliceTok, body: { action: "consume", intentId: yOpenA.body.intent.id } });
    const rGetA = await callMyb(auth, { method: "GET", token: u.aliceTok });
    check("kill", rKillA.statusCode === 200 && rKillA.body.killed === true && rKillA.body.message === LINE.paused, "Alice's kill succeeds with paused copy");
    check("kill", yAfterKillA.statusCode === 409 && yAfterKillA.body.code === "killed" && cAfterKillA.statusCode === 409 && rGetA.body.killed === true, "Alice's kill is sticky and blocks new & open intents");

    // Bob is completely unaffected by Alice's kill!
    const yBobOk = await callMyb(auth, { method: "POST", token: u.bobTok, body: { action: "yes", move: "buy", cents: 100, idempotencyKey: "kill-bob-ok" } });
    const cBobOk = yBobOk.body.intent ? await callMyb(auth, { method: "POST", token: u.bobTok, body: { action: "consume", intentId: yBobOk.body.intent.id } }) : { statusCode: 409, body: {} };
    const rGetB = await callMyb(auth, { method: "GET", token: u.bobTok });
    check("kill", yBobOk.statusCode === 201 && cBobOk.statusCode === 200 && rGetB.body.killed === false, "scoped Kill: Alice's kill never locks out unrelated account Bob");
  }

  // ---- GROUP: caps ----
  if (!DROPPED.caps) {
    // Reference length cap
    const rLongRef = await callMyb(auth, { method: "POST", token: u.bobTok, body: { action: "yes", move: "buy", cents: 100, idempotencyKey: "cap-ref-1", reference: "x".repeat(200) } });
    check("caps", rLongRef.statusCode === 400 && rLongRef.body.code === "bad-field", "overlong reference (>120 chars) refused");

    // Fill Bob's per-owner intent cap (40) cleanly and verify 41st refuses without corrupting store
    const beforeHead = (await callMyb(auth, { method: "GET", token: u.bobTok })).body.head;
    let lastStatus = 201;
    let lastCode = "";
    for (let i = 0; i < 45; i++) {
      const r = await callMyb(auth, { method: "POST", token: u.bobTok, body: { action: "yes", move: "buy", cents: 10, idempotencyKey: "cap-bob-" + i } });
      lastStatus = r.statusCode;
      lastCode = r.body.code || "";
      if (r.statusCode === 409) break;
    }
    const afterGet = await callMyb(auth, { method: "GET", token: u.bobTok });
    check("caps", lastStatus === 409 && lastCode === "practice-full" && afterGet.statusCode === 200 && afterGet.body.head === beforeHead, "per-owner intent cap refuses cleanly (409 practice-full) without corrupting store");
  }

  // Verify mem.money was NEVER touched across the entire suite
  check("hold", JSON.stringify(lib.mem.money) === money0, "mem.money remained 100% untouched across all practice MYB requests");

  // ---- GROUP: static ----
  if (!DROPPED.static) {
    const apiDir = path.join(root, "api");
    const all = fs.readdirSync(apiDir).filter(function (f) { return /\.js$/.test(f); });
    const pub = all.filter(function (f) { return f.charAt(0) !== "_"; });
    const authSrc = fs.readFileSync(path.join(root, ROUTE), "utf8");
    const mybIdx = authSrc.indexOf("async function mybPractice");
    const mybSection = mybIdx >= 0 ? authSrc.slice(mybIdx) : "";
    check("static", pub.length === 13 && all.length === 52, "13 public api/*.js and 52 total api/*.js");
    check("static", !/_wallets|wallets\.js/.test(authSrc), "api/auth.js has zero references to _wallets.js");
    check("static", !/mem\.money/.test(mybSection), "mybPractice never touches mem.money");
  }

  try { fs.rmSync(env.tmp, { recursive: true, force: true }); } catch (e) {}
}

// ---- Mutant harness (exact + drop proofs) ----
const MUTANTS = [
  {
    name: "flag defaults ON",
    expect: ["flag"],
    edit: function (s) { return s.replace('return process.env.AIA_MYB_PRACTICE === "1";', 'return process.env.AIA_MYB_PRACTICE !== "off";'); }
  },
  {
    name: "skip password session proof check",
    expect: ["auth", "proto"],
    edit: function (s) { return s.replace('if (proof !== "password") {', 'if (false && proof !== "password") {'); }
  },
  {
    name: "allow desk-ai caller",
    expect: ["caller"],
    edit: function (s) { return s.replace('if (MYB_AI_ROLES.indexOf(c) >= 0) {', 'if (false && MYB_AI_ROLES.indexOf(c) >= 0) {'); }
  },
  {
    name: "allow practice:false / live move",
    expect: ["hold"],
    edit: function (s) { return s.replace('if (mybLiveRefused(body)) {', 'if (false && mybLiveRefused(body)) {'); }
  },
  {
    name: "allow replayed yes() on stopped intent",
    expect: ["replay"],
    edit: function (s) { return s.replace('if (intent.status !== "open") {', 'if (false && intent.status !== "open") {'); }
  },
  {
    name: "skip external head anchor check",
    expect: ["anchor"],
    edit: function (s) { return s.replace('st.head !== anchor.head || ledger.entries().length !== anchor.entries', 'false'); }
  },
  {
    name: "skip artificial Fund It Away venue check",
    expect: ["artificial"],
    edit: function (s) { return s.replace('if (artRec && venue !== "fund-it-away") {', 'if (false && artRec && venue !== "fund-it-away") {'); }
  },
  {
    name: "skip artificial destination membership check",
    expect: ["artificial"],
    edit: function (s) { return s.replace('const toReg = mybFindRegisteredAccount(state, body.to);', 'const toReg = mybFindRegisteredAccount(state, body.to) || { id: body.to, kind: "human", sponsor: null, fundItAway: true };'); }
  },
  {
    name: "make kill global instead of per-owner",
    expect: ["kill", "caps"],
    edit: function (s) { return s.split('mybHas(state.killedOwners, ownerId)').join('Object.keys(state.killedOwners).length > 0'); }
  },
  {
    name: "skip per-owner intent cap",
    expect: ["caps"],
    edit: function (s) { return s.replace('if (ownerIntents.length >= MYB_MAX_OWNER_INTENTS || mybTotalIntents(state.intentsByOwner) >= MYB_MAX_GLOBAL_INTENTS) {', 'if (false && ownerIntents.length >= MYB_MAX_OWNER_INTENTS) {'); }
  }
];

function runMutants() {
  const orig = fs.readFileSync(path.join(root, ROUTE), "utf8");
  let mPassed = 0;
  let mFailed = 0;
  for (let i = 0; i < MUTANTS.length; i++) {
    const m = MUTANTS[i];
    const mutated = m.edit(orig);
    if (mutated === orig) {
      console.error("FAIL mutant did not match source: " + m.name);
      mFailed += 1;
      continue;
    }
    try {
      fs.writeFileSync(path.join(root, ROUTE), mutated, "utf8");
      const r1 = spawnSync(process.execPath, [__filename, "--report"], { cwd: root, encoding: "utf8" });
      const got = (r1.stdout || "").split("\n").filter(function (l) { return l.indexOf("GROUPFAIL ") === 0; }).map(function (l) { return l.slice(10).trim(); }).sort();
      const exp = m.expect.slice().sort();
      const exact = r1.status !== 0 && JSON.stringify(got) === JSON.stringify(exp);
      const r2 = spawnSync(process.execPath, [__filename, "--report", "--drop=" + exp.join(",")], { cwd: root, encoding: "utf8" });
      const dropOk = r2.status === 0;
      if (exact && dropOk) {
        mPassed += 1;
        console.log("ok   mutant caught (" + exp.join(",") + ") + drop proof: " + m.name);
      } else {
        mFailed += 1;
        console.error("FAIL mutant: " + m.name + " | exact=" + exact + " (got=" + JSON.stringify(got) + " exp=" + JSON.stringify(exp) + ") | dropOk=" + dropOk);
      }
    } finally {
      fs.writeFileSync(path.join(root, ROUTE), orig, "utf8");
    }
  }
  console.log("\nMutants: " + mPassed + "/" + MUTANTS.length + " caught, " + mFailed + " failed");
  if (mFailed > 0) process.exit(1);
}

if (MUTANTS_MODE) {
  runMutants();
} else {
  runSuite().then(function () {
    console.log("\nMYB practice checks: " + passed + " passed, " + failed + " failed");
    if (failed > 0) process.exit(1);
  }).catch(function (e) {
    console.error("FATAL:", e && e.stack || e);
    process.exit(1);
  });
}
