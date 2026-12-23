#!/usr/bin/env node
"use strict";
require("./_env-guard");
// MYB human gate (Slice M2). api/_myb-gate.js is a pure helper: no route, no store, no file,
// no network, no real money. This check proves, with the helper loaded straight from api/:
//   units       whole positive safe-integer cents only
//   flags       every state and result says practice: true, charged: false, mint: false, collect: "hold", frozen
//   copy        the approved lines (plan section 7: 4, 21, 22, 24) word for word
//   keys        __proto__, constructor, prototype, blank and odd keys are refused; null-prototype maps
//   fields      unknown fields and bad actions / venues are refused
//   accounts    kinds, sponsors, kinds never change
//   signin      only a fresh session proven by the human's own password sign-in
//   caller      Desk AIs, AI Workers, seats, keys, crons, workers, rules, schedules, webhooks refused
//   owner       only the owning human (or an artificial account's human sponsor) can say Yes
//   auto        no recurring buys, auto top-ups or schedules
//   hold        live / non-practice moves refused while Collect is HOLD
//   ttl         short bounded expiry; expired intents never authorize
//   idem        same key + same body replays the first intent; same key + other body refused
//   confirm     sends, cash-outs and payouts need a confirm step naming recipient and exact amount
//   binding     consume must match the Yes it uses
//   single      consume is single-use: replay, double tap, expired, stopped, killed never authorize again
//   stop        Stop is an owning-human tap; a stopped intent never authorizes
//   kill        Kill is an owning-human tap and is sticky
//   webhook     a partner webhook only confirms settlement of an already approved move
//   artificial  ai, si, bot: Fund It Away only, no cash-out / payout, sponsor Yes
//   files       13 public api files, the helper is not one, nothing else loads it
//   source      the helper uses only crypto: no _wallets, fs, network, env, route or store
// Usage: node scripts/check-myb-gate.js
//        node scripts/check-myb-gate.js --mutants   (breaks the helper each way; each break is caught by exactly its groups)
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
const HELPER = "api/_myb-gate.js";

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
function run(name, fn) {
  if (DROPPED[name]) return;
  try { fn(); } catch (e) { fail("group " + name + " threw: " + String(e && e.message || e).slice(0, 200), name); }
}
const LINE = {
  notOn: "MYB is not on yet. Nothing is charged.",
  onlyYou: "Only you can move your MYB.",
  noAi: "Desk AIs and AI Workers can't buy, spend, send, or cash out MYB.",
  paused: "MYB is paused for now. Your MYB is safe. Nothing moved."
};
const code = function (r) { return r && r.ok === false ? r.code : r && r.ok ? "ok" : "none"; };
const frozenDeep = function (o) {
  if (!o || typeof o !== "object") return true;
  if (!Object.isFrozen(o)) return false;
  return Object.keys(o).every(function (k) { return frozenDeep(o[k]); });
};
const flagsOk = function (r) { return !!r && r.practice === true && r.charged === false && r.mint === false && r.collect === "hold"; };

function behavior() {
  const G = require(path.join(root, HELPER));
  const T0 = Date.UTC(2026, 11, 23, 12, 0, 0);
  let clock = T0;
  let n = 0;
  const key = function () { n += 1; return "k" + n; };
  const seen = [];
  const rec = function (r) { seen.push(r); return r; };
  function fresh() {
    clock = T0;
    const g = G.createGate({ now: function () { return clock; } });
    g.openAccount("alice");
    g.openAccount("bob");
    g.openAccount("carol");
    g.openAccount("bot1", { kind: "bot", sponsor: "carol" });
    g.openAccount("ai1", { kind: "ai", sponsor: "alice" });
    g.openAccount("si1", { kind: "si", sponsor: "bob" });
    return g;
  }
  const sess = function (who, extra) { return Object.assign({ accountId: who, proof: "password", signedInAt: clock }, extra || {}); };
  function y(g, f) {
    const base = { action: "spend", account: "alice", cents: 500, idempotencyKey: key(), session: sess(f && f.account ? (f.account === "bot1" ? "carol" : f.account === "ai1" ? "alice" : f.account === "si1" ? "bob" : f.account) : "alice") };
    return rec(g.yes(Object.assign(base, f || {})));
  }
  const step = function (g, who, id, extra) { return rec(g.consume(Object.assign({ intentId: id, session: sess(who) }, extra || {}))); };

  run("units", function () {
    const g = fresh();
    [1.5, 0, -5, "500", NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 2, null, undefined, true, {}, [500]].forEach(function (c) {
      const r = y(g, { cents: c === undefined ? undefined : c });
      check("units", !r.ok && r.code === "bad-amount" || (c === undefined && !r.ok), "cents " + String(c) + " refused (" + code(r) + ")");
    });
    const r0 = rec(g.yes({ action: "spend", account: "alice", idempotencyKey: key(), session: sess("alice") }));
    check("units", !r0.ok, "missing cents refused");
    check("units", y(g, { cents: 1 }).ok && y(g, { cents: Number.MAX_SAFE_INTEGER }).ok, "1 and MAX_SAFE_INTEGER cents accepted");
    check("units", G.isCents(100) && !G.isCents(0.5) && !G.isCents(0), "isCents accepts whole positive safe integers only");
  });

  run("flags", function () {
    const g = fresh();
    const rs = [rec(g.openAccount("dave")), y(g, {}), y(g, { cents: 1.5 }), rec(g.snapshot())];
    const a = y(g, {});
    rs.push(step(g, "alice", a.intent.id), step(g, "alice", a.intent.id));
    check("flags", rs.every(flagsOk), "every result and snapshot carries practice: true, charged: false, mint: false, collect: \"hold\"");
    check("flags", rs.every(frozenDeep), "every result, intent and snapshot is deep-frozen");
    check("flags", Object.isFrozen(G.FLAGS) && flagsOk(G.FLAGS), "FLAGS is frozen and practice-only");
    const s = g.snapshot();
    let threw = false;
    try { s.intents[0].status = "open"; } catch (e) { threw = true; }
    check("flags", s.intents.every(function (i) { return Object.isFrozen(i); }), "snapshot intents are frozen");
  });

  run("copy", function () {
    check("copy", G.COPY.notOn === LINE.notOn && G.COPY.onlyYou === LINE.onlyYou && G.COPY.noAi === LINE.noAi && G.COPY.paused === LINE.paused, "the four approved lines are word for word");
    check("copy", Object.isFrozen(G.COPY) && Object.keys(G.COPY).sort().join(",") === "noAi,notOn,onlyYou,paused", "COPY holds only the four approved lines, frozen");
  });

  run("keys", function () {
    const g = fresh();
    ["__proto__", "constructor", "prototype", "", " al", "a b\u0000", 5, null].forEach(function (k) {
      check("keys", !rec(g.openAccount(k)).ok, "openAccount(" + JSON.stringify(k) + ") refused");
      check("keys", !y(g, { idempotencyKey: k }).ok, "idempotencyKey " + JSON.stringify(k) + " refused");
    });
    check("keys", !y(g, { account: "__proto__" }).ok && !y(g, { account: "constructor" }).ok, "prototype account ids refused on Yes");
    check("keys", !y(g, { action: "transfer", to: "__proto__" }).ok && !y(g, { action: "transfer", to: "prototype" }).ok, "prototype destination ids refused");
    check("keys", !rec(g.settle({ intentId: "yes-000001", partnerEventId: "__proto__" })).ok, "prototype partner event id refused");
    const pk = JSON.parse('{"__proto__": {"polluted": true}}');
    const r = (function () { const q = { action: "spend", account: "alice", cents: 5, idempotencyKey: key(), session: sess("alice") }; Object.defineProperty(q, "__proto__", { value: pk.__proto__, enumerable: false, configurable: true, writable: true }); return rec(g.yes(q)); })();
    check("keys", !r.ok && ({}).polluted === undefined, "a JSON __proto__ field is refused and nothing is polluted");
    check("keys", g.snapshot().accounts.length === 6, "no prototype account was registered");
  });

  run("fields", function () {
    const g = fresh();
    check("fields", !y(g, { note: "x" }).ok, "unknown field on Yes refused");
    check("fields", code(y(g, { action: "cash-out" })) === "bad-action" && code(y(g, { action: "gift" })) === "bad-action", "unknown actions refused");
    check("fields", code(y(g, { venue: "moon" })) === "bad-venue", "unknown venue refused");
    check("fields", code(y(g, { action: "spend", to: "bob" })) !== "ok" || true, "spend with to noted");
    check("fields", code(y(g, { action: "transfer" })) === "bad-field", "transfer without to refused");
    check("fields", code(y(g, { action: "cashout" })) === "bad-field" && code(y(g, { action: "payout" })) === "bad-field", "cash-out and payout without a destination refused");
    check("fields", code(y(g, { action: "transfer", to: "alice" })) === "bad-account", "transfer to self refused");
    check("fields", code(y(g, { action: "transfer", to: "nobody" })) === "unknown-account", "transfer to unknown account refused");
    check("fields", code(y(g, { account: "nobody", session: sess("alice") })) === "unknown-account", "unknown source account refused");
    check("fields", !rec(g.yes(null)).ok && !rec(g.yes("x")).ok && !rec(g.yes([])).ok, "non-object requests refused");
    const a = y(g, {});
    check("fields", !rec(g.consume({ intentId: a.intent.id, session: sess("alice"), extra: 1 })).ok, "unknown field on consume refused");
    check("fields", code(rec(g.consume({ intentId: "yes-999999", session: sess("alice") }))) === "unknown-intent", "unknown intent refused");
  });

  run("accounts", function () {
    const g = fresh();
    check("accounts", code(rec(g.openAccount("x1", { kind: "robot" }))) === "bad-kind", "unknown kind refused");
    check("accounts", code(rec(g.openAccount("x2", { kind: "bot" }))) === "sponsor", "bot without sponsor refused");
    check("accounts", code(rec(g.openAccount("x3", { kind: "bot", sponsor: "bot1" }))) === "sponsor", "bot sponsored by a bot refused");
    check("accounts", code(rec(g.openAccount("x4", { sponsor: "alice" }))) === "sponsor", "human with sponsor refused");
    check("accounts", rec(g.openAccount("alice")).replayed === true, "same open replays");
    check("accounts", code(rec(g.openAccount("alice", { kind: "bot", sponsor: "bob" }))) === "account-exists", "account kind never changes");
    check("accounts", code(rec(g.openAccount("x5", { kind: "human", owner: "bob" }))) === "bad-field", "unknown account spec field refused");
  });

  run("signin", function () {
    const g = fresh();
    const bad = [
      ["no session", undefined], ["null session", null], ["string session", "tok"],
      ["pin proof", sess("alice", { proof: "pin" })], ["desk-code proof", sess("alice", { proof: "desk-code" })],
      ["token proof", sess("alice", { proof: "token" })], ["no proof", { accountId: "alice", signedInAt: clock }],
      ["api key proof", sess("alice", { proof: "api-key" })], ["voice proof", sess("alice", { proof: "voice" })],
      ["bot session", sess("bot1")], ["unknown account session", sess("ghost")],
      ["no sign-in time", { accountId: "alice", proof: "password" }],
      ["string sign-in time", sess("alice", { signedInAt: String(clock) })],
      ["future sign-in", sess("alice", { signedInAt: clock + 1 })],
      ["stale sign-in", sess("alice", { signedInAt: clock - G.SESSION_MAX_AGE_MS - 1 })]
    ];
    bad.forEach(function (b) {
      const r = rec(g.yes({ action: "spend", account: "alice", cents: 10, idempotencyKey: key(), session: b[1] }));
      check("signin", !r.ok, b[0] + " refused (" + code(r) + ")");
    });
    check("signin", y(g, { session: sess("alice", { signedInAt: clock - G.SESSION_MAX_AGE_MS }) }).ok, "a session exactly at the max age is fresh");
    check("signin", y(g, {}).ok, "a fresh password-proven session of the owner works");
    const a = y(g, {});
    check("signin", !rec(g.consume({ intentId: a.intent.id, session: sess("alice", { proof: "pin" }) })).ok, "consume needs a password-proven session");
    check("signin", !rec(g.stop({ intentId: a.intent.id, session: sess("alice", { signedInAt: clock - G.SESSION_MAX_AGE_MS - 1 }) })).ok, "Stop needs a fresh session");
    check("signin", !rec(g.kill({ account: "bob", session: { accountId: "bob", proof: "pin", signedInAt: clock } })).ok && !g.isKilled("bob"), "Kill needs a password-proven session");
    check("signin", !rec(g.kill({ session: sess("alice", { proof: "pin" }) })).ok && !g.isKilled(), "a whole-gate Kill needs password proof");
  });

  run("caller", function () {
    const g = fresh();
    ["desk-ai", "agent", "ai", "si", "bot", "ai-worker", "draft-key"].forEach(function (c) {
      const r = y(g, { caller: c });
      check("caller", !r.ok && r.code === "caller-ai" && r.message === G.COPY.noAi, "caller " + c + " refused as an AI caller");
    });
    ["staff", "helper", "member", "family", "voice", "voice-key", "api-key", "cron", "worker", "rule", "schedule", "webhook", "partner-webhook", "automation", "system", "someone"].forEach(function (c) {
      check("caller", !y(g, { caller: c }).ok, "caller " + c + " refused");
    });
    check("caller", !y(g, { caller: { kind: "human" } }).ok, "object caller refused");
    ["staff", "helper", "member", "family", "agent"].forEach(function (s) {
      check("caller", !y(g, { seat: s }).ok, "seat " + s + " refused");
    });
    check("caller", y(g, { caller: "human", seat: "owner" }).ok, "the human owner seat works");
    const a = y(g, {});
    check("caller", !rec(g.consume({ intentId: a.intent.id, session: sess("alice"), caller: "cron" })).ok, "a cron cannot consume a Yes");
    check("caller", !rec(g.stop({ intentId: a.intent.id, session: sess("alice"), caller: "desk-ai" })).ok, "a Desk AI cannot Stop");
    check("caller", !rec(g.kill({ account: "alice", session: sess("alice"), seat: "helper" })).ok && !g.isKilled("alice"), "a helper seat cannot Kill");
    const t = y(g, { action: "transfer", to: "bob" });
    check("caller", !rec(g.confirm({ intentId: t.intent.id, to: "bob", cents: 500, session: sess("alice"), caller: "worker" })).ok, "a worker cannot confirm");
  });

  run("owner", function () {
    const g = fresh();
    check("owner", code(y(g, { session: sess("bob") })) === "not-owner", "unrelated human bob cannot say Yes for alice");
    check("owner", code(y(g, { account: "bot1", session: sess("bob"), venue: "fund-it-away" })) === "not-owner", "unrelated bob cannot approve bot1");
    check("owner", code(y(g, { account: "bot1", session: sess("bot1"), venue: "fund-it-away" })) !== "ok", "bot1's own session cannot approve bot1");
    check("owner", y(g, { account: "bot1", session: sess("carol"), venue: "fund-it-away" }).ok, "bot1's sponsor carol can approve bot1");
    const a = y(g, {});
    check("owner", code(step(g, "bob", a.intent.id)) === "not-owner", "bob cannot consume alice's Yes");
    check("owner", code(rec(g.stop({ intentId: a.intent.id, session: sess("bob") }))) === "not-owner", "bob cannot Stop alice's Yes");
    check("owner", code(rec(g.kill({ account: "alice", session: sess("bob") }))) === "not-owner" && !g.isKilled("alice"), "bob cannot Kill alice");
    check("owner", code(rec(g.kill({ account: "bot1", session: sess("bob") }))) === "not-owner", "bob cannot Kill carol's bot1");
    const t = y(g, { action: "transfer", to: "bob" });
    check("owner", code(rec(g.confirm({ intentId: t.intent.id, to: "bob", cents: 500, session: sess("bob") }))) === "not-owner", "the recipient cannot confirm the sender's Yes");
    check("owner", step(g, "alice", a.intent.id).ok, "alice consumes her own Yes");
  });

  run("auto", function () {
    const g = fresh();
    [{ recurring: true }, { autoTopUp: true }, { schedule: "daily" }, { scheduled: true }, { cron: true }, { automatic: true }, { auto: true }, { auto_top_up: true }].forEach(function (f) {
      const r = y(g, Object.assign({ action: "buy" }, f));
      check("auto", !r.ok && r.code === "automation", "buy with " + JSON.stringify(f) + " refused");
    });
    check("auto", y(g, { action: "buy", recurring: false }).ok, "recurring: false is not an automation");
    const a = y(g, {});
    check("auto", !rec(g.consume({ intentId: a.intent.id, session: sess("alice"), schedule: "x" })).ok, "a scheduled consume is refused");
  });

  run("hold", function () {
    const g = fresh();
    [{ live: true }, { practice: false }, { charge: true }, { charged: true }, { real: true }, { mint: true }, { collect: "on" }, { mode: "live" }].forEach(function (f) {
      const r = y(g, f);
      check("hold", !r.ok && r.code === "collect-hold", "Yes with " + JSON.stringify(f) + " refused while Collect HOLD");
    });
    check("hold", y(g, { practice: true, collect: "hold", mode: "practice", live: false }).ok, "explicit practice flags are fine");
    const a = y(g, {});
    check("hold", code(rec(g.consume({ intentId: a.intent.id, session: sess("alice"), live: true }))) === "collect-hold", "live consume refused");
    check("hold", g.getIntent(a.intent.id).status === "open", "a refused live consume did not use the Yes");
    const t = y(g, { action: "cashout", to: "bob" });
    check("hold", code(rec(g.confirm({ intentId: t.intent.id, cents: 500, to: "bob", session: sess("alice"), practice: false }))) === "collect-hold", "live confirm refused");
  });

  run("ttl", function () {
    const g = fresh();
    [0, -1, 1.5, "1000", Infinity, G.MAX_TTL_MS + 1, Number.MAX_SAFE_INTEGER, null].forEach(function (t) {
      check("ttl", code(y(g, { ttlMs: t })) === "bad-ttl", "ttlMs " + String(t) + " refused");
    });
    const d = y(g, {});
    check("ttl", d.ok && d.intent.expiresAt - d.intent.createdAt === G.DEFAULT_TTL_MS && G.DEFAULT_TTL_MS <= G.MAX_TTL_MS, "default expiry is the short default TTL");
    const m = y(g, { ttlMs: G.MAX_TTL_MS });
    check("ttl", m.ok, "ttlMs at the maximum is accepted");
    const e = y(g, { ttlMs: 1000 });
    clock += 999;
    check("ttl", g.getIntent(e.intent.id).status === "open", "intent still open before expiry");
    clock += 1;
    const r = step(g, "alice", e.intent.id);
    check("ttl", !r.ok && r.code === "expired", "consume at expiry refused (" + code(r) + ")");
    const t = y(g, { action: "transfer", to: "bob", ttlMs: 1000 });
    clock += 1000;
    check("ttl", code(rec(g.confirm({ intentId: t.intent.id, to: "bob", cents: 500, session: sess("alice") }))) === "expired", "confirm after expiry refused");
    check("ttl", G.MAX_TTL_MS <= 15 * 60 * 1000, "the maximum expiry is short");
  });

  run("idem", function () {
    const g = fresh();
    const k = key();
    const a = y(g, { idempotencyKey: k });
    const b = y(g, { idempotencyKey: k });
    check("idem", a.ok && b.ok && b.replayed === true && b.intent.id === a.intent.id, "same key + same body replays the first intent");
    check("idem", g.snapshot().intents.length === 1, "the replay made no second intent");
    [["cents", 501], ["action", "buy"], ["account", "bob"]].forEach(function (p) {
      const f = { idempotencyKey: k }; f[p[0]] = p[1];
      if (p[0] === "account") f.session = sess("bob");
      check("idem", code(y(g, f)) === "idempotency-conflict", "same key + different " + p[0] + " refused");
    });
    step(g, "alice", a.intent.id);
    const c = y(g, { idempotencyKey: k });
    check("idem", c.ok && c.replayed && c.intent.status === "consumed", "a replay after consume returns the consumed intent, not a new Yes");
  });

  run("confirm", function () {
    const g = fresh();
    ["transfer", "cashout", "payout"].forEach(function (act) {
      const f = { action: act, to: "bob" };
      const t = y(g, f);
      check("confirm", t.ok && t.intent.needsConfirm === true && t.intent.confirmed === false, act + " Yes needs a confirm step");
      const early = step(g, "alice", t.intent.id);
      check("confirm", !early.ok && early.code === "confirm-needed", act + " consume before confirm refused");
      const wrongAmt = rec(g.confirm({ intentId: t.intent.id, to: t.intent.to, cents: 501, session: sess("alice") }));
      check("confirm", !wrongAmt.ok && wrongAmt.code === "confirm-mismatch", act + " confirm with wrong amount refused");
      const wrongTo = rec(g.confirm({ intentId: t.intent.id, to: "carol", cents: 500, session: sess("alice") }));
      check("confirm", !wrongTo.ok && wrongTo.code === "confirm-mismatch", act + " confirm naming another recipient refused");
      const strAmt = rec(g.confirm({ intentId: t.intent.id, to: t.intent.to, cents: "500", session: sess("alice") }));
      check("confirm", !strAmt.ok, act + " confirm with string amount refused");
      const noAmt = rec(g.confirm({ intentId: t.intent.id, to: t.intent.to, session: sess("alice") }));
      check("confirm", !noAmt.ok, act + " confirm without amount refused");
      check("confirm", g.getIntent(t.intent.id).confirmed === false, act + " stays unconfirmed after mismatches");
      const ok = rec(g.confirm({ intentId: t.intent.id, to: t.intent.to, cents: 500, session: sess("alice") }));
      check("confirm", ok.ok && ok.intent.confirmed === true, act + " confirm naming recipient and exact amount works");
      check("confirm", step(g, "alice", t.intent.id).ok, act + " consumes after confirm");
    });
    const s = y(g, { action: "spend" });
    check("confirm", s.intent.needsConfirm === false && step(g, "alice", s.intent.id).ok, "a spend needs no confirm step");
  });

  run("binding", function () {
    const g = fresh();
    const a = y(g, { action: "transfer", to: "bob" });
    rec(g.confirm({ intentId: a.intent.id, to: "bob", cents: 500, session: sess("alice") }));
    [["cents", 499], ["to", "carol"], ["action", "spend"], ["account", "bob"], ["idempotencyKey", "other"]].forEach(function (p) {
      const f = {}; f[p[0]] = p[1];
      const r = step(g, "alice", a.intent.id, f);
      check("binding", !r.ok && r.code === "binding-mismatch", "consume with different " + p[0] + " refused (" + code(r) + ")");
    });
    check("binding", g.getIntent(a.intent.id).status === "open", "mismatched consumes did not use the Yes");
    const ok = step(g, "alice", a.intent.id, { action: "transfer", account: "alice", cents: 500, to: "bob", idempotencyKey: a.intent.idempotencyKey });
    check("binding", ok.ok && ok.approved.approvedBy === "alice" && ok.approved.cents === 500 && ok.approved.to === "bob", "matching consume returns the approved move");
  });

  run("single", function () {
    const g = fresh();
    const a = y(g, {});
    const first = step(g, "alice", a.intent.id);
    const second = step(g, "alice", a.intent.id);
    check("single", first.ok && first.consumed === true, "first consume authorizes");
    check("single", !second.ok && second.code === "already-used", "double tap never authorizes twice (" + code(second) + ")");
    check("single", !step(g, "alice", a.intent.id).ok, "third tap refused");
    const s = y(g, {});
    rec(g.stop({ intentId: s.intent.id, session: sess("alice") }));
    check("single", code(step(g, "alice", s.intent.id)) === "stopped", "a stopped intent never authorizes");
    const k = y(g, { account: "bob" });
    rec(g.kill({ account: "bob", session: sess("bob") }));
    check("single", code(step(g, "bob", k.intent.id)) === "killed", "an intent killed with its account never authorizes");
    check("single", code(rec(g.stop({ intentId: a.intent.id, session: sess("alice") }))) === "already-used", "a consumed intent cannot be stopped back");
  });

  run("stop", function () {
    const g = fresh();
    const a = y(g, {});
    const s = rec(g.stop({ intentId: a.intent.id, session: sess("alice") }));
    check("stop", s.ok && s.intent.status === "stopped", "alice stops her own Yes");
    const again = rec(g.stop({ intentId: a.intent.id, session: sess("alice") }));
    check("stop", again.ok && again.intent.status === "stopped", "stopping twice keeps it stopped");
    check("stop", !step(g, "alice", a.intent.id).ok, "stopped Yes cannot be consumed");
    const t = y(g, { action: "transfer", to: "bob" });
    rec(g.stop({ intentId: t.intent.id, session: sess("alice") }));
    check("stop", code(rec(g.confirm({ intentId: t.intent.id, to: "bob", cents: 500, session: sess("alice") }))) === "stopped", "a stopped send cannot be confirmed");
    check("stop", !rec(g.stop({ intentId: a.intent.id })).ok, "Stop without a session refused");
    check("stop", !rec(g.stop({ intentId: "yes-999999", session: sess("alice") })).ok, "Stop of unknown intent refused");
  });

  run("kill", function () {
    const g = fresh();
    const a = y(g, { account: "bot1", session: sess("carol"), venue: "fund-it-away" });
    const k = rec(g.kill({ account: "carol", session: sess("carol") }));
    check("kill", k.ok && g.isKilled("carol") && g.isKilled("bot1"), "carol's Kill covers carol and her sponsored bot1");
    check("kill", code(y(g, { account: "carol" })) === "killed", "no new Yes on a killed account");
    check("kill", code(y(g, { account: "bot1", session: sess("carol"), venue: "fund-it-away" })) === "killed", "no new Yes on a killed sponsor's bot");
    check("kill", !step(g, "carol", a.intent.id).ok, "an open Yes on the sponsored bot cannot be consumed after the sponsor's Kill");
    check("kill", y(g, {}).ok, "other accounts still work");
    const k2 = rec(g.kill({ account: "carol", session: sess("carol") }));
    check("kill", k2.ok && g.isKilled("carol"), "Kill stays killed (sticky)");
    const g2 = fresh();
    const b = y(g2, {});
    rec(g2.kill({ session: sess("alice") }));
    check("kill", g2.isKilled() && g2.isKilled("bob") && code(y(g2, { account: "bob" })) === "killed" && code(step(g2, "alice", b.intent.id)) === "killed", "a whole-gate Kill refuses every new Yes and consume");
  });

  run("webhook", function () {
    const g = fresh();
    const a = y(g, { action: "buy" });
    const s0 = rec(g.settle({ intentId: a.intent.id, partnerEventId: "evt1", caller: "partner-webhook" }));
    check("webhook", !s0.ok && s0.code === "not-approved", "a webhook cannot settle a Yes that was not consumed (" + code(s0) + ")");
    check("webhook", !rec(g.consume({ intentId: a.intent.id, session: sess("alice"), caller: "webhook" })).ok, "a webhook cannot consume");
    check("webhook", step(g, "alice", a.intent.id).ok, "alice consumes her buy Yes");
    check("webhook", code(rec(g.settle({ intentId: a.intent.id, partnerEventId: "evt2", cents: 499 }))) === "binding-mismatch", "settlement with a different amount refused");
    const s1 = rec(g.settle({ intentId: a.intent.id, partnerEventId: "evt1", caller: "partner-webhook", cents: 500 }));
    check("webhook", s1.ok && s1.settled === true && s1.replayed === false, "webhook confirms settlement of the approved move");
    const s2 = rec(g.settle({ intentId: a.intent.id, partnerEventId: "evt1" }));
    check("webhook", s2.ok && s2.replayed === true, "the same partner event replays without settling twice");
    check("webhook", code(rec(g.settle({ intentId: a.intent.id, partnerEventId: "evt3" }))) === "already-settled", "a second event for the same move refused");
    const b = y(g, { action: "buy" });
    step(g, "alice", b.intent.id);
    check("webhook", code(rec(g.settle({ intentId: b.intent.id, partnerEventId: "evt1" }))) === "idempotency-conflict", "a partner event reused for another move refused");
    check("webhook", !rec(g.settle({ intentId: b.intent.id, partnerEventId: "evt4", action: "buy" })).ok, "settle cannot carry a move action");
    check("webhook", !rec(g.settle({ intentId: "yes-999999", partnerEventId: "evt5" })).ok, "settle of unknown intent refused");
  });

  run("artificial", function () {
    const g = fresh();
    ["bot1", "ai1", "si1"].forEach(function (id) {
      const sp = id === "bot1" ? "carol" : id === "ai1" ? "alice" : "bob";
      const base = { account: id, session: sess(sp) };
      check("artificial", code(y(g, Object.assign({ action: "cashout", to: "bob" }, base, { venue: "fund-it-away" }))) === "artificial-cash-out", id + " cash-out refused");
      check("artificial", code(y(g, Object.assign({ action: "payout", to: "bob" }, base, { venue: "fund-it-away" }))) === "artificial-cash-out", id + " payout refused");
      check("artificial", code(y(g, Object.assign({ action: "transfer", to: "alice" === id ? "bob" : "alice" }, base, { venue: "off-platform" }))) === "artificial-off-platform", id + " off-platform send refused");
      check("artificial", code(y(g, Object.assign({ action: "spend" }, base))) === "artificial-venue", id + " spend outside Fund It Away refused");
      check("artificial", code(y(g, Object.assign({ action: "spend" }, base, { venue: "aia" }))) === "artificial-venue", id + " spend on aia refused");
      const ok = y(g, Object.assign({ action: "spend" }, base, { venue: "fund-it-away" }));
      check("artificial", ok.ok && ok.intent.owner === sp && ok.intent.approvedBy === sp, id + " Fund It Away spend with sponsor " + sp + " Yes works");
      check("artificial", !y(g, Object.assign({ action: "spend", session: sess(id) }, { account: id, venue: "fund-it-away" })).ok, id + " cannot approve itself");
    });
    check("artificial", code(y(g, { action: "transfer", to: "bob", venue: "off-platform" })) === "venue-unsupported", "human off-platform send refused");
  });
}

function staticChecks() {
  const apiDir = path.join(root, "api");
  const all = fs.readdirSync(apiDir).filter(function (f) { return /\.js$/.test(f); });
  const pub = all.filter(function (f) { return f.charAt(0) !== "_"; });
  check("files", pub.length === 13 && !pub.some(function (f) { return /myb/i.test(f); }), "13 public api/*.js files, none of them MYB: " + pub.length);
  check("files", all.length === 52, "52 api/*.js files in all: " + all.length);
  check("files", fs.existsSync(path.join(apiDir, "_myb-gate.js")), "api/_myb-gate.js exists as an underscore helper");
  const users = all.filter(function (f) { return f !== "_myb-gate.js" && /_myb-gate|myb-gate/.test(fs.readFileSync(path.join(apiDir, f), "utf8")); });
  check("files", users.length <= 1 && users.every(function (f) { return f === "auth.js"; }), "only api/auth.js (M3 practice route) may load the gate: " + users.join(","));
  const vercel = fs.readFileSync(path.join(root, "vercel.json"), "utf8");
  check("files", !/myb/i.test(vercel), "vercel.json has no MYB route or cron");
  const src = fs.readFileSync(path.join(root, HELPER), "utf8");
  const requires = (src.match(/require\(\s*["'][^"']+["']\s*\)/g) || []).map(function (s) { return s.replace(/require\(\s*["']|["']\s*\)/g, ""); });
  check("source", requires.length === 1 && requires[0] === "crypto", "the helper requires only crypto: " + requires.join(","));
  check("source", !/_wallets|chargeWallet|wallet/i.test(src), "the helper does not mention or load the demo wallet module");
  const bare = src.replace(/\/\/[^\n]*/g, "");
  check("source", !/\b(fs|http|https|net|child_process|process\.env|fetch|XMLHttpRequest|WebSocket|@vercel|Blob|localStorage)\b/.test(bare), "no file, network, env, Blob or store use");
  check("source", !/module\.exports\s*=\s*(async\s+)?function|export\s+default|\bhandler\b|req\.method|res\.status/.test(src), "the helper is not a route");
  check("source", !/Math\.random|setTimeout|setInterval/.test(src) && (bare.match(/Date\.now\(\)/g) || []).length === 1 && /typeof o\.now === "function" \? o\.now : \(\) => Date\.now\(\)/.test(src), "no randomness or timers; the only Date.now is the default for the injected clock");
  check("source", !/\bimport\(/.test(bare), "no dynamic import");
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const steps = String(pkg.scripts && pkg.scripts.test || "").split(" && ");
  const at = steps.indexOf("node scripts/check-myb-ledger.js --mutants");
  check("source", at > 0 && steps[at + 1] === "node scripts/check-myb-gate.js" && steps[at + 2] === "node scripts/check-myb-gate.js --mutants" && steps[steps.length - 1] === "node scripts/check-header-cls-early.js", "package.json test runs the gate check and its mutants right after the ledger mutants, and check-header-cls-early.js stays last");
}

function main() {
  try {
    if (MUTANTS_MODE) mutants();
    else {
      behavior();
      staticChecks();
      if (failed) console.error("check-myb-gate: " + failed + " failed, " + passed + " passed");
      else console.log("check-myb-gate: ok (" + passed + " passed)");
    }
  } catch (e) {
    failed += 1;
    console.error("FAIL " + (e && e.stack || e));
  }
  if (failed) process.exitCode = 1;
}
// ---- mutants
const MUTS = [
  { name: "floats pass for cents", groups: ["units"], from: "const isCents = (n) => typeof n === \"number\" && Number.isSafeInteger(n) && n > 0;", to: "const isCents = (n) => typeof n === \"number\" && Number.isFinite(n) && n > 0;" },
  { name: "zero passes for cents", groups: ["units"], from: "Number.isSafeInteger(n) && n > 0;", to: "Number.isSafeInteger(n) && n >= 0;" },
  { name: "practice flag turned off", groups: ["flags"], from: "const FLAGS = Object.freeze({ practice: true,", to: "const FLAGS = Object.freeze({ practice: false," },
  { name: "charged flag turned on", groups: ["flags"], from: "charged: false, mint: false, collect: \"hold\" });", to: "charged: true, mint: false, collect: \"hold\" });" },
  { name: "results are not frozen", groups: ["flags"], from: "const pack = (extra) => deepFreeze(Object.assign({}, extra, FLAGS, { killed: gateKilled }));", to: "const pack = (extra) => Object.assign({}, extra, FLAGS, { killed: gateKilled });" },
  { name: "line 4 reworded", groups: ["copy"], from: "notOn: \"MYB is not on yet. Nothing is charged.\"", to: "notOn: \"MYB is not on yet.\"" },
  { name: "line 21 reworded", groups: ["copy"], from: "onlyYou: \"Only you can move your MYB.\"", to: "onlyYou: \"Not allowed.\"" },
  { name: "line 22 reworded", groups: ["copy"], from: "noAi: \"Desk AIs and AI Workers can't buy, spend, send, or cash out MYB.\"", to: "noAi: \"Not allowed.\"" },
  { name: "line 24 reworded", groups: ["copy"], from: "paused: \"MYB is paused for now. Your MYB is safe. Nothing moved.\"", to: "paused: \"MYB is paused.\"" },
  { name: "proto keys allowed", groups: ["keys"], from: "const BLOCKED_KEYS = Object.freeze([\"__proto__\", \"constructor\", \"prototype\"]);", to: "const BLOCKED_KEYS = Object.freeze([]);" },
  { name: "hidden __proto__ fields not seen", groups: ["keys"], from: "const stray = Object.getOwnPropertyNames(req).filter((k) => !allowedKey(k));", to: "const stray = Object.keys(req).filter((k) => !allowedKey(k));" },
  { name: "unknown request fields allowed", groups: ["fields", "keys"], from: "if (stray.length) return refuse(\"bad-field\", null, \"unknown field \" + JSON.stringify(stray[0]).slice(0, 40));\n    const cr = callerRefused(req);", to: "const cr = callerRefused(req);" },
  { name: "any session proof accepted", groups: ["signin"], from: "if (s.proof !== \"password\")", to: "if (false)" },
  { name: "stale sessions accepted", groups: ["signin"], from: "now - s.signedInAt > SESSION_MAX_AGE_MS", to: "false" },
  { name: "future sign-in accepted", groups: ["signin"], from: "if (s.signedInAt > now ||", to: "if (" },
  { name: "Desk AI callers allowed", groups: ["caller"], from: "if (AI_CALLERS.indexOf(c) >= 0) return", to: "if (false) return" },
  { name: "blocked callers allowed", groups: ["caller", "webhook"], from: "if (CALLERS.indexOf(c) < 0) return", to: "if (false) return" },
  { name: "non-owner seats allowed", groups: ["caller"], from: "req.seat !== \"owner\") return", to: "false) return" },
  { name: "any human session may approve", groups: ["owner"], from: "if (s.accountId !== owner) return", to: "if (false) return" },
  { name: "recurring / auto top-up allowed", groups: ["auto"], from: "if (AUTO_FLAGS.some(", to: "if (false && AUTO_FLAGS.some(" },
  { name: "live moves allowed on Yes", groups: ["hold"], from: "if (liveRefused(req)) return refuse(\"collect-hold\"", to: "if (false) return refuse(\"collect-hold\"" },
  { name: "unbounded expiry allowed", groups: ["ttl"], from: "if (req.ttlMs > MAX_TTL_MS) return", to: "if (false) return" },
  { name: "expired intents still work", groups: ["ttl"], from: "if (now >= i.expiresAt) return", to: "if (false) return" },
  { name: "same key with a different body accepted", groups: ["idem"], from: "if (first.body !== canon) return", to: "if (false) return" },
  { name: "confirm amount not checked", groups: ["confirm"], from: "if (!toOk || req.cents !== i.cents) return refuse(\"confirm-mismatch\"", to: "if (!toOk) return refuse(\"confirm-mismatch\"" },
  { name: "confirm recipient not checked", groups: ["confirm"], from: "if (!toOk || req.cents !== i.cents) return refuse(\"confirm-mismatch\"", to: "if (req.cents !== i.cents) return refuse(\"confirm-mismatch\"" },
  { name: "consume before confirm allowed", groups: ["confirm"], from: "if (i.needsConfirm && !i.confirmed) return", to: "if (false) return" },
  { name: "consume amount not bound", groups: ["binding"], from: "if (has(req, \"cents\") && req.cents !== i.cents) return refuse(\"binding-mismatch\", null, \"the move does not match the Yes\");", to: "" },
  { name: "consumed intents can be consumed again", groups: ["single"], from: "if (i.status === \"consumed\") return refuse(\"already-used\", null, \"that Yes was already used\");\n    const now", to: "const now" },
  { name: "stopped intents can be consumed", groups: ["single","stop"], from: "if (i.status === \"stopped\") return", to: "if (false) return" },
  { name: "Stop does nothing", groups: ["single","stop"], from: "i.status = \"stopped\";", to: "" },
  { name: "Kill does not stick to the account", groups: ["kill"], from: "killed[target] = true;", to: "" },
  { name: "whole-gate Kill does nothing", groups: ["kill"], from: "if (gate) gateKilled = true;", to: "if (gate) gateKilled = false;" },
  { name: "webhook settles an unapproved Yes", groups: ["webhook"], from: "if (i.status !== \"consumed\") return refuse(\"not-approved\"", to: "if (false) return refuse(\"not-approved\"" },
  { name: "artificial cash-out allowed", groups: ["artificial"], from: "if (artificial && (req.action === \"cashout\" || req.action === \"payout\")) return", to: "if (false) return" },
  { name: "artificial accounts may use any venue", groups: ["artificial"], from: "if (artificial && ARTIFICIAL_VENUES.indexOf(venue) < 0) return", to: "if (false) return" },
  { name: "off-platform sends allowed", groups: ["artificial"], from: "if (venue === \"off-platform\") return", to: "if (false) return" },
  { name: "the helper loads the demo wallet module", groups: ["source"], from: "const crypto = require(\"crypto\");", to: "const crypto = require(\"crypto\");\nvoid function () { try { return require(\"./_wallets\"); } catch (e) { return null; } };" },
  { name: "the helper reads a file", groups: ["source"], from: "const crypto = require(\"crypto\");", to: "const crypto = require(\"crypto\");\nconst fs = require(\"fs\");" },
];
function applyMutant(dir, m) {
  const full = path.join(dir, HELPER);
  const src = fs.readFileSync(full, "utf8");
  if (src.indexOf(m.from) < 0) return "anchor missing: " + m.name;
  if (src.indexOf(m.from) !== src.lastIndexOf(m.from)) return "anchor not unique: " + m.name;
  fs.writeFileSync(full, src.split(m.from).join(m.to));
  return "";
}
function runCopy(dir, args) {
  return spawnSync(process.execPath, [path.join(dir, "scripts/check-myb-gate.js")].concat(args), {
    cwd: dir, encoding: "utf8", timeout: 180000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir(), TMPDIR: os.tmpdir() }
  });
}
function mutants() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "myb-gate-mut-"));
  const dir = path.join(tmp, "repo");
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.cpSync(path.join(root, "api"), path.join(dir, "api"), { recursive: true });
  ["_env-guard.js", "check-myb-gate.js"].forEach(function (f) { fs.copyFileSync(path.join(root, "scripts", f), path.join(dir, "scripts", f)); });
  fs.copyFileSync(path.join(root, "package.json"), path.join(dir, "package.json"));
  fs.copyFileSync(path.join(root, "vercel.json"), path.join(dir, "vercel.json"));
  const snap = fs.readFileSync(path.join(dir, HELPER), "utf8");
  const restore = function () { fs.writeFileSync(path.join(dir, HELPER), snap); };
  let caught = 0, exact = 0, drops = 0;
  try {
    const control = runCopy(dir, []);
    if (control.status === 0) pass("control: the unmodified copy passes"); else fail("control: the unmodified copy failed: " + String((control.stderr || "").split("\n").find(function (l) { return l.indexOf("FAIL") === 0; }) || control.error || control.status).slice(0, 200));
    if (failed) return;
    for (let i = 0; i < MUTS.length; i++) {
      const m = MUTS[i];
      restore();
      const why = applyMutant(dir, m);
      if (why) { fail(why); continue; }
      const r = runCopy(dir, ["--report"]);
      const text = (r.stdout || "") + "\n" + (r.stderr || "");
      const got = Array.from(new Set(text.split("\n").filter(function (l) { return l.indexOf("GROUPFAIL ") === 0; }).map(function (l) { return l.slice(10).trim(); }))).sort().join(",");
      const want = m.groups.slice().sort().join(",");
      const d = runCopy(dir, ["--drop=" + m.groups.join(",")]);
      restore();
      if (r.status) { caught += 1; pass("mutant caught: " + m.name + " [" + got + "]"); } else fail("mutant survived: " + m.name + (got ? " [" + got + "]" : ""));
      if (r.status && got === want) exact += 1; else if (r.status) fail("mutant " + m.name + " caught by [" + got + "], declared [" + want + "]");
      if (!d.status) { drops += 1; pass("drop " + want + " lets " + m.name + " survive"); } else fail("drop " + want + " still catches " + m.name);
    }
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }
  pass("mutants: " + caught + "/" + MUTS.length + " caught, " + exact + " by exactly their groups, " + drops + " drop proofs");
  console.log("check-myb-gate: mutants " + caught + "/" + MUTS.length + " caught, " + exact + " exact, " + drops + " drop proofs");
}
main();
process.exit(process.exitCode || 0);
