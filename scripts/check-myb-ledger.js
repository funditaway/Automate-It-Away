#!/usr/bin/env node
"use strict";
require("./_env-guard");
// MYB practice ledger (Slice M1). api/_myb-ledger.js is a pure helper: no route, no store, no file,
// no network, no real money. This check proves, with the helper loaded straight from api/:
//   units       whole positive safe-integer cents only; "12.50 MYB"; no floats, NaN, Infinity, strings, 0, negatives
//   flags       every state and result says practice: true, charged: false, mint: false, collect: "hold", frozen
//   copy        the approved lines (plan section 7: 12, 20, 21, 23, 24) word for word, and no other wording
//   keys        __proto__, constructor, prototype, blank and odd keys are refused (accounts, idempotency keys, fields)
//   fields      unknown, misplaced and null fields are refused
//   accounts    kinds, sponsors, kinds never change, the 50-account practice cap
//   entry       double entry (lines add to 0), deep-frozen, sequential ids, SHA-256 hash chain
//   idem        same key + same body replays the first entry; same key + other body refused; no cap used
//   balance     never negative, available = balance - held, the approved "Not enough MYB" line
//   holds       buy-pending / buy-settled / buy-reversed / hold-release rules
//   sale        creator earns minus the AIA fee, fee in aia-earnings
//   refund      reversing entries only, once, sale or spend only
//   approver    only the owner (or an artificial account's human sponsor) can say Yes
//   artificial  ai, si and bot accounts: no cash-out, no off-platform, Fund It Away only, sponsor Yes
//   cap         200 entries at most; the 201st is refused; a replay still works when full
//   conservation user balances + holds + fees + aia-earnings = -reserve after every kind of move
//   tamper      every kind of edit to a saved ledger pauses it on restore
//   breaker     a paused ledger refuses every call with the approved line and stays paused
//   fuzz        400 seeded random moves never break an invariant or pause the ledger
//   files       13 public api files, the helper is not one, nothing else loads it
//   source      the helper uses only crypto: no _wallets, fs, network, env, Blob, route or store
// Usage: node scripts/check-myb-ledger.js
//        node scripts/check-myb-ledger.js --mutants   (breaks the helper each way; each break is caught by exactly its groups)
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");

const MUTANTS_MODE = process.argv.indexOf("--mutants") >= 0;
const REPORT = process.argv.indexOf("--report") >= 0;
const DROP = (process.argv.find(function (a) { return a.indexOf("--drop=") === 0; }) || "").slice(7);
const DROPPED = {};
DROP.split(",").filter(Boolean).forEach(function (g) { DROPPED[g] = true; });
const root = path.join(__dirname, "..");
const HELPER = "api/_myb-ledger.js";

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
  added: "Your MYB was added.",
  notEnough: "Not enough MYB. Nothing moved.",
  onlyYou: "Only you can move your MYB.",
  sentBack: "That payment was sent back. The MYB from it was removed.",
  paused: "MYB is paused for now. Your MYB is safe. Nothing moved."
};
const GENESIS = "0".repeat(64);
const MAX = Number.MAX_SAFE_INTEGER;

function sha(e) {
  return crypto.createHash("sha256").update(JSON.stringify([e.id, e.time, e.kind, e.account, e.to, e.lines.map(function (l) { return [l.account, l.cents]; }), e.idempotencyKey, e.approvedBy, e.reference, e.venue, e.reverses, e.prevHash])).digest("hex");
}
function rehash(entries) {
  let prev = GENESIS;
  entries.forEach(function (e, i) {
    e.id = "myb-" + String(i + 1).padStart(6, "0");
    e.prevHash = prev;
    e.hash = sha(e);
    prev = e.hash;
  });
}
function plain(x) { return JSON.parse(JSON.stringify(x)); }

function run(name, fn) {
  if (DROPPED[name]) return;
  try { fn(); } catch (e) { fail("group " + name + " threw: " + String(e && e.message || e).slice(0, 200), name); }
}

function behavior() {
  const L = require(path.join(root, HELPER));
  const CLOCK = Date.UTC(2026, 11, 23, 12, 0, 0);
  let n = 0;
  const key = function () { n += 1; return "k" + n; };
  function fresh(opts) {
    const l = L.createLedger(Object.assign({ now: function () { return CLOCK; } }, opts || {}));
    l.openAccount("jim");
    l.openAccount("ann");
    l.openAccount("ben");
    l.openAccount("bot1", { kind: "bot", sponsor: "jim" });
    l.openAccount("ai1", { kind: "ai", sponsor: "ann" });
    l.openAccount("si1", { kind: "si", sponsor: "ben" });
    return l;
  }
  function withTo(k, f) { const g = Object.assign({}, f); if (k === "sale" || k === "transfer") { if (g.to === undefined) g.to = g.account === "ann" ? "ben" : "ann"; } else delete g.to; return g; }
  function mv(l, kind, f) { return l[kind.replace(/-([a-z])/g, function (m, c) { return c.toUpperCase(); })](Object.assign({ idempotencyKey: key() }, f)); }
  const owner = { jim: "jim", ann: "ann", ben: "ben", bot1: "jim", ai1: "ann", si1: "ben" };
  function buy(l, account, cents) { return mv(l, "buy", { account: account, cents: cents, approvedBy: owner[account] }); }
  function codeOf(r) { return r && r.ok === false ? r.code : r && r.ok ? "ok" : "none"; }
  function sums(l) {
    const bal = {};
    l.entries().forEach(function (e) { e.lines.forEach(function (x) { bal[x.account] = (bal[x.account] || 0) + x.cents; }); });
    return bal;
  }

  run("units", function () {
  check("units", L.isCents(1) && L.isCents(100) && L.isCents(MAX), "isCents takes positive safe integers");
  const badCents = [0, -1, -100, 1.5, 0.1, 12.5, NaN, Infinity, -Infinity, MAX + 1, 2 ** 53, 1e21, "100", "1", "", null, undefined, true, false, {}, [], [100], { valueOf: function () { return 5; } }, function () { return 5; }, 10n];
  check("units", badCents.every(function (v) { return L.isCents(v) === false; }), "isCents refuses floats, NaN, Infinity, strings, booleans, objects, 0, negatives and unsafe integers");
  check("units", L.formatMyb(1250) === "12.50 MYB" && L.formatMyb(0) === "0.00 MYB" && L.formatMyb(100) === "1.00 MYB" && L.formatMyb(5) === "0.05 MYB" && L.formatMyb(99) === "0.99 MYB" && L.formatMyb(-5) === "-0.05 MYB" && L.formatMyb(123456789) === "1234567.89 MYB", "formatMyb prints two decimals");
  check("units", ["1", 1.5, NaN, Infinity, null, undefined, {}].every(function (v) { try { L.formatMyb(v); return false; } catch (e) { return e instanceof TypeError; } }), "formatMyb throws on anything but a safe integer");
  const u = fresh();
  const wrong = badCents.map(function (v) { return [v, codeOf(mv(u, "buy", { account: "jim", cents: v, approvedBy: "jim" }))]; });
  check("units", wrong.every(function (p) { return p[0] === null || p[0] === undefined ? p[1] === "bad-field" : p[1] === "bad-amount"; }) && u.entries().length === 0, "buy refuses every bad amount (bad-amount; a missing or null amount is bad-field) and writes nothing");
  check("units", codeOf(mv(u, "buy", { account: "jim", cents: 10n, approvedBy: "jim" })) === "bad-amount", "buy refuses a BigInt");
  check("units", ["spend", "transfer", "sale", "fee", "cash-out", "buy-pending", "buy-settled", "buy-reversed", "hold-release"].every(function (k) { return codeOf(mv(u, k, withTo(k, { account: "jim", cents: 1.5, approvedBy: "jim" }))) === "bad-amount"; }), "no kind takes 1.5 cents");
  check("units", codeOf(mv(u, "sale", { account: "jim", to: "ann", cents: 100, feeCents: 0.5, approvedBy: "jim" })) === "bad-amount" && codeOf(mv(u, "sale", { account: "jim", to: "ann", cents: 100, feeCents: 100, approvedBy: "jim" })) === "bad-amount" && codeOf(mv(u, "sale", { account: "jim", to: "ann", cents: 100, feeCents: -1, approvedBy: "jim" })) === "bad-amount", "feeCents is a whole number below cents");
  const big = fresh();
  check("units", buy(big, "jim", MAX).ok === true && codeOf(buy(big, "jim", 1)) === "bad-amount" && big.balanceOf("jim") === MAX && big.verify().ok && !big.isPaused(), "an amount that would pass the largest safe integer is refused and does not pause");

  });
  run("flags", function () {
  const fl = fresh();
  const r1 = buy(fl, "jim", 1000);
  const rBad = mv(fl, "spend", { account: "jim", cents: 99999, approvedBy: "jim" });
  const flagged = [r1, rBad, fl.status(), fl.verify(), fl.snapshot(), fl.openAccount("zed"), fl.openAccount("__proto__"), mv(fl, "buy", { account: "jim", cents: 5, approvedBy: "jim" })];
  const isFlags = function (r) { return r.practice === true && r.charged === false && r.mint === false && r.collect === "hold"; };
  check("flags", flagged.every(isFlags), "every result, status, verify and snapshot says practice true, charged false, mint false, collect hold");
  const sneaky = L.createLedger({ practice: false, charged: true, mint: true, collect: "on", now: function () { return CLOCK; } });
  sneaky.openAccount("jim");
  check("flags", isFlags(sneaky.status()) && isFlags(sneaky.buy({ idempotencyKey: "s1", account: "jim", cents: 5, approvedBy: "jim" })), "options cannot switch the flags");
  const spoof = mv(fl, "buy", { account: "jim", cents: 5, approvedBy: "jim", practice: false, charged: true });
  check("flags", codeOf(spoof) === "bad-field", "a request cannot carry its own flags");
  check("flags", Object.isFrozen(r1) && Object.isFrozen(rBad) && Object.isFrozen(fl.status()) && Object.isFrozen(L.FLAGS) && L.FLAGS.collect === "hold", "results and FLAGS are frozen");
  try { r1.charged = true; } catch (e) {}
  check("flags", r1.charged === false && L.FLAGS.practice === true && L.MAX_PRACTICE_ENTRIES === 200, "a frozen result cannot be edited");
  const L2 = require(path.join(root, HELPER));
  check("flags", typeof L2.createLedger === "function" && Object.keys(L2).every(function (k) { return !/live|charge|mint|wallet|collect(On|Live)/i.test(k); }), "no export can turn money on");

  });
  run("copy", function () {
  check("copy", L.COPY.notEnough === LINE.notEnough && L.COPY.onlyYou === LINE.onlyYou && L.COPY.paused === LINE.paused && L.COPY.sentBack === LINE.sentBack && L.COPY.added === LINE.added && Object.keys(L.COPY).length === 5 && Object.isFrozen(L.COPY), "COPY holds exactly the five approved lines");
  const cp = fresh();
  buy(cp, "jim", 500);
  mv(cp, "buy-pending", { account: "ann", cents: 300, approvedBy: "ann" });
  check("copy", mv(cp, "spend", { account: "jim", cents: 501, approvedBy: "jim" }).message === LINE.notEnough, "line 20 on a spend that is too big");
  check("copy", mv(cp, "spend", { account: "jim", cents: 5, approvedBy: "ann" }).message === LINE.onlyYou, "line 21 when someone else says Yes");
  check("copy", mv(cp, "buy-reversed", { account: "ann", cents: 300, approvedBy: "ann" }).message === LINE.sentBack, "line 23 when a held payment is sent back");
  check("copy", buy(cp, "ben", 100).message === LINE.added, "line 12 when MYB is added");
  const cpSnap = cp.snapshot();
  cpSnap.entries[0].lines[0].cents = -1;
  check("copy", mv(L.restore(cpSnap), "buy", { account: "jim", cents: 5, approvedBy: "jim" }).message === LINE.paused, "line 24 from a paused ledger");
  check("copy", mv(cp, "spend", { account: "jim", cents: 5, approvedBy: "jim" }).message === null && codeOf(mv(cp, "spend", { account: "jim", cents: -5, approvedBy: "jim" })) === "bad-amount" && mv(cp, "spend", { account: "jim", cents: -5, approvedBy: "jim" }).message === null, "no made-up wording: other results carry no message");

  });
  run("keys", function () {
  const ky = fresh();
  const evil = ["__proto__", "constructor", "prototype", "", " ", "   ", "\t", " jim", "jim ", "a b\nc", "toolong".repeat(20), "reserve", "fees", "holds", "aia-earnings", "RESERVE", "Holds", "-x", ".x", "a\u0000b", "é", 5, null, undefined, {}, [], true];
  check("keys", evil.every(function (id) { return ky.openAccount(id).ok === false; }) && ky.status().accounts === 6, "openAccount refuses proto, blank, system, odd and non-string ids");
  check("keys", ["__proto__", "constructor", "prototype", "", " ", "\t", " k", "k ", "a\nb", "x".repeat(129), 5, null, undefined, {}].every(function (k) { return ky.buy({ idempotencyKey: k, account: "jim", cents: 5, approvedBy: "jim" }).ok === false; }) && ky.entries().length === 0, "idempotencyKey refuses proto, blank, long and non-string keys");
  check("keys", ["__proto__", "constructor", "prototype"].every(function (id) { return codeOf(ky.buy({ idempotencyKey: key(), account: id, cents: 5, approvedBy: "jim" })) === "bad-account" && codeOf(ky.transfer({ idempotencyKey: key(), account: "jim", to: id, cents: 5, approvedBy: "jim" })) === "bad-account"; }), "account and to refuse proto keys");
  const polluted = JSON.parse("{\"idempotencyKey\":\"pp\",\"account\":\"jim\",\"cents\":5,\"approvedBy\":\"jim\",\"__proto__\":{\"approvedBy\":\"ann\"}}");
  check("keys", codeOf(ky.buy(polluted)) === "bad-field" && ({}).approvedBy === undefined && ky.entries().length === 0, "an own __proto__ field in a request is refused");
  const inherited = Object.create({ account: "jim", cents: 5, approvedBy: "jim" });
  inherited.idempotencyKey = "inh";
  check("keys", codeOf(ky.buy(inherited)) === "bad-field", "inherited fields are not read");
  check("keys", ky.balanceOf("__proto__") === null && ky.balanceOf("constructor") === null && ky.availableOf("prototype") === null && ky.heldOf("toString") === null && ky.hasAccount("constructor") === false && ky.kindOf("__proto__") === null && ky.balanceOf("hasOwnProperty") === null, "balance reads for proto keys give null");
  check("keys", codeOf(ky.openAccount("toString")) === "ok" && ky.hasAccount("toString") && ky.balanceOf("toString") === 0 && ky.balanceOf("valueOf") === null, "ordinary object method names are plain accounts, not special");
  const snapKeys = ky.snapshot();
  snapKeys.accounts.push({ id: "constructor", kind: "human", sponsor: null });
  check("keys", L.restore(snapKeys).isPaused() === true, "restore refuses a proto-key account");
  check("keys", L.safeAccountId("jim") && L.safeAccountId("ann.b-2:c@x") && !L.safeAccountId("__proto__") && !L.safeAccountId("reserve") && !L.safeAccountId(""), "safeAccountId");

  });
  run("fields", function () {
  const fd = fresh();
  check("fields", [null, undefined, 5, "x", [], function () {}].every(function (r) { return codeOf(fd.buy(r)) === "bad-request"; }), "a request must be an object");
  check("fields", codeOf(mv(fd, "buy", { account: "jim", cents: 5, approvedBy: "jim", extra: 1 })) === "bad-field" && codeOf(mv(fd, "buy", { account: "jim", cents: 5, approvedBy: "jim", to: "ann" })) === "bad-field" && codeOf(mv(fd, "buy", { account: "jim", cents: 5, approvedBy: "jim", feeCents: 1 })) === "bad-field" && codeOf(mv(fd, "buy", { account: "jim", cents: 5, approvedBy: "jim", reverses: "myb-000001" })) === "bad-field", "unknown and misplaced fields are refused");
  check("fields", codeOf(mv(fd, "transfer", { account: "jim", cents: 5, approvedBy: "jim" })) === "bad-field" && codeOf(mv(fd, "buy", { cents: 5, approvedBy: "jim" })) === "bad-field" && codeOf(mv(fd, "refund", { approvedBy: "jim" })) === "bad-field", "missing required fields are refused");
  check("fields", codeOf(mv(fd, "transfer", { account: "jim", to: null, cents: 5, approvedBy: "jim" })) === "bad-field" && codeOf(mv(fd, "buy", { account: null, cents: 5, approvedBy: "jim" })) === "bad-field" && codeOf(mv(fd, "refund", { reverses: null, approvedBy: "jim" })) === "bad-field", "null in a required field is refused, and never pauses");
  check("fields", codeOf(mv(fd, "buy", { account: "jim", cents: 5, approvedBy: "jim", venue: "moon" })) === "bad-venue" && codeOf(mv(fd, "buy", { account: "jim", cents: 5, approvedBy: "jim", reference: 5 })) === "bad-field" && codeOf(mv(fd, "buy", { account: "jim", cents: 5, approvedBy: "jim", reference: "x".repeat(201) })) === "bad-field" && codeOf(mv(fd, "buy", { account: "jim", cents: 5, approvedBy: "jim", reference: "a\nb" })) === "bad-field", "venue and reference are checked");
  check("fields", codeOf(mv(fd, "buy", { account: "jim", cents: 5 })) === "approver" && codeOf(mv(fd, "buy", { account: "jim", cents: 5, approvedBy: "nobody" })) === "approver" && codeOf(mv(fd, "buy", { account: "ghost", cents: 5, approvedBy: "jim" })) === "unknown-account" && codeOf(mv(fd, "buy", { account: "jim", cents: 5, approvedBy: 7 })) === "approver", "approvedBy is required and must be a registered human; unknown accounts are refused");
  check("fields", fd.entries().length === 0 && !fd.isPaused(), "refused requests write nothing and do not pause");

  });
  run("accounts", function () {
  const ac = L.createLedger({ now: function () { return CLOCK; } });
  check("accounts", ac.openAccount("h1").kind === "human" && ac.openAccount("h1", { kind: "human" }).replayed === true, "an account is human by default and reopening the same is a replay");
  check("accounts", codeOf(ac.openAccount("b1", { kind: "bot" })) === "sponsor" && codeOf(ac.openAccount("b1", { kind: "bot", sponsor: "nobody" })) === "sponsor" && codeOf(ac.openAccount("h2", { kind: "human", sponsor: "h1" })) === "sponsor", "ai, si and bot need a registered human sponsor; a human has none");
  ac.openAccount("b1", { kind: "bot", sponsor: "h1" });
  check("accounts", codeOf(ac.openAccount("b2", { kind: "ai", sponsor: "b1" })) === "sponsor", "a bot cannot sponsor");
  check("accounts", codeOf(ac.openAccount("b1", { kind: "human" })) === "account-exists" && codeOf(ac.openAccount("h1", { kind: "bot", sponsor: "h1" })) === "account-exists" && ac.kindOf("b1") === "bot" && ac.sponsorOf("b1") === "h1" && ac.kindOf("h1") === "human", "an account's kind never changes");
  check("accounts", codeOf(ac.openAccount("x1", { kind: "robot" })) === "bad-kind" && codeOf(ac.openAccount("x1", { kind: "human", extra: 1 })) === "bad-field" && codeOf(ac.openAccount("x1", 5)) === "bad-field", "bad kinds and fields are refused");
  check("accounts", ["ai", "si", "bot"].every(function (k, i) { return ac.openAccount("art" + i, { kind: k, sponsor: "h1" }).ok === true && ac.kindOf("art" + i) === k; }), "ai, si and bot accounts open with a sponsor");
  let opened = ac.status().accounts;
  for (let i = 0; opened < L.MAX_PRACTICE_ACCOUNTS; i++) { ac.openAccount("fill" + i); opened = ac.status().accounts; }
  check("accounts", L.MAX_PRACTICE_ACCOUNTS === 50 && ac.status().accounts === 50 && codeOf(ac.openAccount("one-more")) === "practice-full" && ac.hasAccount("one-more") === false && ac.openAccount("h1").replayed === true, "practice accounts are capped at 50");
  check("accounts", ac.balanceOf("reserve") === 0 && ac.balanceOf("fees") === 0 && ac.balanceOf("holds") === 0 && ac.balanceOf("aia-earnings") === 0 && ac.balanceOf("nobody") === null && ac.availableOf("reserve") === null && ac.systemBalance("reserve") === 0 && ac.systemBalance("jim") === null, "system accounts start at zero");
  check("accounts", L.SYSTEM_ACCOUNTS.join(",") === "reserve,fees,holds,aia-earnings" && L.KINDS.join(",") === "buy,buy-pending,buy-settled,buy-reversed,sale,spend,transfer,refund,cash-out,fee,hold-release" && L.ARTIFICIAL_KINDS.join(",") === "ai,si,bot", "system accounts and entry kinds are the planned ones");

  });
  run("entry", function () {
  const en = fresh();
  const b1 = buy(en, "jim", 1250);
  const e1 = b1.entry;
  check("entry", b1.ok && e1.id === "myb-000001" && e1.kind === "buy" && e1.time === "2026-12-23T12:00:00.000Z" && e1.prevHash === GENESIS && e1.idempotencyKey === "k" + (n) && e1.approvedBy === "jim" && e1.reference === "" && e1.lines.length === 2, "the first entry has id, time, kind, lines, key, approver, reference and the genesis prevHash");
  check("entry", e1.lines[0].account === "reserve" && e1.lines[0].cents === -1250 && e1.lines[1].account === "jim" && e1.lines[1].cents === 1250, "a buy debits reserve and credits the buyer");
  const refd = mv(en, "transfer", { account: "jim", to: "ann", cents: 300, approvedBy: "jim", reference: "pack-1" });
  check("entry", refd.entry.reference === "pack-1" && refd.entry.id === "myb-000002" && refd.entry.prevHash === e1.hash && refd.entry.to === "ann", "reference is kept and the next entry chains to the first");
  check("entry", en.entries().every(function (e) { return e.hash === sha(e) && /^[0-9a-f]{64}$/.test(e.hash) && e.lines.reduce(function (s, l) { return s + l.cents; }, 0) === 0 && e.lines.every(function (l) { return Number.isSafeInteger(l.cents) && l.cents !== 0; }); }), "each hash is the SHA-256 of its fields and each entry adds to exactly 0");
  check("entry", Object.isFrozen(e1) && Object.isFrozen(e1.lines) && Object.isFrozen(e1.lines[0]) && Object.isFrozen(refd.entry) && Object.isFrozen(refd.entry.lines[1]), "entries are deep-frozen");
  try { e1.lines[1].cents = 99999; e1.hash = "x"; e1.lines.push({ account: "jim", cents: 1 }); } catch (e) {}
  check("entry", e1.lines[1].cents === 1250 && e1.lines.length === 2 && en.balanceOf("jim") === 950 && en.verify().ok, "a frozen entry cannot be edited");
  const listed = en.entries();
  listed.pop();
  check("entry", en.entries().length === 2 && en.status().head === refd.entry.hash, "entries() hands out a copy of the list, status().head is the last hash");
  check("entry", mv(en, "buy", { account: "jim", cents: 5, approvedBy: "jim" }).entry.time === "2026-12-23T12:00:00.000Z" && codeOf(L.createLedger({ now: function () { return NaN; } }).openAccount("q")) === "ok", "time comes from the clock option");
  const badClock = L.createLedger({ now: function () { return "soon"; } });
  badClock.openAccount("jim");
  check("entry", codeOf(badClock.buy({ idempotencyKey: "t1", account: "jim", cents: 5, approvedBy: "jim" })) === "bad-time" && !badClock.isPaused(), "a clock with no valid time is refused");
  check("entry", L.entryHash(e1) === e1.hash && L.verifyState(en.entries(), (function () { const m = Object.create(null); m.jim = { kind: "human", sponsor: null }; return m; })()).ok === false, "entryHash matches, and verifyState refuses a book whose accounts are not registered");
  // one entry per kind, all balanced, all chained
  const all = fresh();
  buy(all, "jim", 5000);
  mv(all, "buy-pending", { account: "ann", cents: 700, approvedBy: "ann" });
  mv(all, "buy-settled", { account: "ann", cents: 300, approvedBy: "ann" });
  mv(all, "hold-release", { account: "ann", cents: 100, approvedBy: "ann" });
  mv(all, "buy-reversed", { account: "ann", cents: 300, approvedBy: "ann" });
  const sl = mv(all, "sale", { account: "jim", to: "ben", cents: 1000, feeCents: 100, approvedBy: "jim" });
  mv(all, "spend", { account: "jim", cents: 200, approvedBy: "jim" });
  mv(all, "transfer", { account: "jim", to: "ann", cents: 100, approvedBy: "jim" });
  mv(all, "refund", { reverses: sl.entry.id, approvedBy: "ben" });
  mv(all, "fee", { account: "ann", cents: 50, approvedBy: "ann" });
  mv(all, "cash-out", { account: "ann", cents: 100, approvedBy: "ann" });
  check("entry", L.KINDS.every(function (k) { return all.entries().some(function (e) { return e.kind === k; }); }) && all.entries().length === 11 && all.verify().ok, "all eleven kinds were written and the book verifies");

  });
  run("idem", function () {
  const id = fresh();
  const f = { idempotencyKey: "same-1", account: "jim", cents: 700, approvedBy: "jim", reference: "pay-9" };
  const first = id.buy(f);
  const again = id.buy(Object.assign({}, f));
  check("idem", first.ok && first.replayed === false && again.ok && again.replayed === true && again.entry === first.entry && id.entries().length === 1 && id.balanceOf("jim") === 700, "the same key and body returns the first entry and writes nothing more");
  check("idem", codeOf(id.buy(Object.assign({}, f, { cents: 701 }))) === "idempotency-conflict" && codeOf(id.buy(Object.assign({}, f, { reference: "pay-10" }))) === "idempotency-conflict" && codeOf(id.buy(Object.assign({}, f, { account: "ann", approvedBy: "ann" }))) === "idempotency-conflict" && codeOf(id.buy(Object.assign({}, f, { venue: "fund-it-away" }))) === "idempotency-conflict" && id.entries().length === 1, "the same key with a different body is refused");
  check("idem", codeOf(id.spend({ idempotencyKey: "same-1", account: "jim", cents: 700, approvedBy: "jim", reference: "pay-9" })) === "idempotency-conflict", "the same key on another kind is refused");
  const fieldOrder = id.buy({ approvedBy: "jim", reference: "pay-9", cents: 700, account: "jim", idempotencyKey: "same-1" });
  check("idem", fieldOrder.replayed === true && fieldOrder.entry === first.entry, "field order does not matter");
  check("idem", id.buy({ idempotencyKey: "same-1", account: "jim", cents: 700, approvedBy: "jim", reference: "pay-9", venue: "aia", feeCents: undefined }).replayed === true, "a default venue and an undefined field count as the same body");
  const refused = { idempotencyKey: "same-2", account: "jim", cents: 99999, approvedBy: "jim" };
  mv(id, "spend", { account: "jim", cents: 1, approvedBy: "jim" });
  check("idem", codeOf(id.spend(refused)) === "not-enough" && codeOf(id.spend(refused)) === "not-enough", "a refused request is not remembered as done");
  const rs = L.restore(id.snapshot(), { now: function () { return CLOCK; } });
  const rr = rs.buy(f);
  check("idem", rr.replayed === true && rr.entry.hash === first.entry.hash && rs.entries().length === 2 && codeOf(rs.buy(Object.assign({}, f, { cents: 1 }))) === "idempotency-conflict", "a restored ledger still replays and still refuses a changed body");
  const sale1 = { idempotencyKey: "sale-1", account: "jim", to: "ann", cents: 100, feeCents: 10, approvedBy: "jim" };
  id.sale(sale1);
  const refund1 = { idempotencyKey: "ref-1", reverses: id.entries()[id.entries().length - 1].id, approvedBy: "ann" };
  id.refund(refund1);
  const rs2 = L.restore(id.snapshot(), { now: function () { return CLOCK; } });
  check("idem", rs2.sale(sale1).replayed === true && rs2.refund(refund1).replayed === true && rs2.entries().length === id.entries().length, "restored sale and refund keys replay too");

  });
  run("balance", function () {
  const ba = fresh();
  buy(ba, "jim", 1000);
  const bal0 = ba.entries().length;
  check("balance", ["spend", "fee", "cash-out"].every(function (k) { const r = mv(ba, k, { account: "jim", cents: 1001, approvedBy: "jim" }); return r.ok === false && r.code === "not-enough"; }) && codeOf(mv(ba, "transfer", { account: "jim", to: "ann", cents: 1001, approvedBy: "jim" })) === "not-enough" && codeOf(mv(ba, "sale", { account: "jim", to: "ann", cents: 1001, approvedBy: "jim" })) === "not-enough", "spend, fee, cash-out, transfer and sale refuse more than the balance");
  check("balance", ba.entries().length === bal0 && ba.balanceOf("jim") === 1000 && !ba.isPaused(), "a refused move writes nothing and does not pause");
  check("balance", mv(ba, "spend", { account: "jim", cents: 1000, approvedBy: "jim" }).ok === true && ba.balanceOf("jim") === 0 && codeOf(mv(ba, "spend", { account: "jim", cents: 1, approvedBy: "jim" })) === "not-enough", "the exact balance can be spent and not one cent more");
  check("balance", codeOf(mv(ba, "spend", { account: "ann", cents: 1, approvedBy: "ann" })) === "not-enough" && ba.balanceOf("ann") === 0, "a new account starts at zero");
  check("balance", codeOf(mv(ba, "transfer", { account: "jim", to: "jim", cents: 1, approvedBy: "jim" })) !== "ok" && codeOf(mv(ba, "transfer", { account: "jim", to: "ghost", cents: 1, approvedBy: "jim" })) === "unknown-account", "no transfer to yourself or to an unknown account");
  const tr = fresh();
  buy(tr, "jim", 1000);
  const t1 = mv(tr, "transfer", { account: "jim", to: "ann", cents: 400, approvedBy: "jim" });
  check("balance", t1.ok && tr.balanceOf("jim") === 600 && tr.balanceOf("ann") === 400 && tr.availableOf("ann") === 400 && tr.heldOf("ann") === 0 && tr.systemBalance("reserve") === -1000, "transfer moves MYB between accounts");
  const fe = mv(tr, "fee", { account: "ann", cents: 25, approvedBy: "ann" });
  const sp = mv(tr, "spend", { account: "ann", cents: 75, approvedBy: "ann" });
  const co = mv(tr, "cash-out", { account: "ann", cents: 100, approvedBy: "ann" });
  check("balance", fe.ok && sp.ok && co.ok && tr.balanceOf("ann") === 200 && tr.systemBalance("fees") === 25 && tr.systemBalance("aia-earnings") === 75 && tr.systemBalance("reserve") === -900, "fee goes to fees, spend to aia-earnings, cash-out gives reserve back");
  const sums1 = sums(tr);
  check("balance", Object.keys(sums1).every(function (a) { return a === "reserve" ? sums1[a] <= 0 : sums1[a] >= 0; }) && tr.balanceOf("jim") === sums1.jim, "balances are the sums of the entries");

  });
  run("holds", function () {
  const ho = fresh();
  const pend = mv(ho, "buy-pending", { account: "ann", cents: 900, approvedBy: "ann", reference: "card-1" });
  check("holds", pend.ok && pend.entry.lines[0].account === "reserve" && pend.entry.lines[0].cents === -900 && pend.entry.lines[1].account === "holds" && pend.entry.lines[1].cents === 900, "buy-pending debits reserve and credits holds");
  check("holds", ho.balanceOf("ann") === 900 && ho.heldOf("ann") === 900 && ho.availableOf("ann") === 0 && ho.systemBalance("holds") === 900 && ho.balanceOf("holds") === 900, "balance shows the held MYB, available does not");
  check("holds", ["spend", "transfer", "cash-out", "fee", "sale"].every(function (k) { return codeOf(mv(ho, k, withTo(k, { account: "ann", to: "jim", cents: 1, approvedBy: "ann" }))) === "not-enough"; }), "held MYB cannot be spent, sent, cashed out or used for a fee or sale");
  check("holds", ho.heldOf("jim") === 0 && codeOf(mv(ho, "buy-settled", { account: "jim", cents: 1, approvedBy: "jim" })) === "no-hold" && codeOf(mv(ho, "buy-reversed", { account: "jim", cents: 1, approvedBy: "jim" })) === "no-hold" && codeOf(mv(ho, "hold-release", { account: "ben", cents: 1, approvedBy: "ben" })) === "no-hold", "no release or reverse on an account with nothing held");
  check("holds", codeOf(mv(ho, "buy-settled", { account: "ann", cents: 901, approvedBy: "ann" })) === "no-hold" && codeOf(mv(ho, "buy-reversed", { account: "ann", cents: 901, approvedBy: "ann" })) === "no-hold", "no release or reverse of more than is held");
  const st = mv(ho, "buy-settled", { account: "ann", cents: 400, approvedBy: "ann" });
  check("holds", st.ok && st.entry.lines[0].account === "holds" && st.entry.lines[0].cents === -400 && st.entry.lines[1].account === "ann" && ho.heldOf("ann") === 500 && ho.availableOf("ann") === 400 && ho.balanceOf("ann") === 900 && ho.systemBalance("holds") === 500, "buy-settled moves held MYB to available");
  check("holds", mv(ho, "spend", { account: "ann", cents: 400, approvedBy: "ann" }).ok === true && codeOf(mv(ho, "spend", { account: "ann", cents: 1, approvedBy: "ann" })) === "not-enough" && ho.heldOf("ann") === 500, "only the released part can be spent");
  const rel = mv(ho, "hold-release", { account: "ann", cents: 200, approvedBy: "ann" });
  check("holds", rel.ok && ho.availableOf("ann") === 200 && ho.heldOf("ann") === 300, "hold-release works the same way");
  const rv = mv(ho, "buy-reversed", { account: "ann", cents: 300, approvedBy: "ann" });
  check("holds", rv.ok && rv.entry.lines[0].account === "holds" && rv.entry.lines[1].account === "reserve" && rv.entry.lines[1].cents === 300 && ho.heldOf("ann") === 0 && ho.balanceOf("ann") === 200 && ho.systemBalance("holds") === 0 && ho.systemBalance("reserve") === -600, "buy-reversed returns held MYB to the reserve; spent MYB is untouched");
  check("holds", ho.verify().ok && !ho.isPaused(), "the book verifies after holds");

  });
  run("sale", function () {
  const sa = fresh();
  buy(sa, "jim", 2000);
  const s1 = mv(sa, "sale", { account: "jim", to: "ben", cents: 1000, feeCents: 150, approvedBy: "jim", reference: "pack-7" });
  check("sale", s1.ok && s1.entry.lines.length === 3 && s1.entry.lines[0].cents === -1000 && s1.entry.lines[1].account === "ben" && s1.entry.lines[1].cents === 850 && s1.entry.lines[2].account === "aia-earnings" && s1.entry.lines[2].cents === 150, "a sale pays the creator minus the fee and the fee goes to aia-earnings");
  check("sale", sa.balanceOf("jim") === 1000 && sa.balanceOf("ben") === 850 && sa.systemBalance("aia-earnings") === 150, "sale balances");
  const s2 = mv(sa, "sale", { account: "jim", to: "ann", cents: 100, approvedBy: "jim" });
  check("sale", s2.ok && s2.entry.lines.length === 2 && sa.balanceOf("ann") === 100 && codeOf(mv(sa, "sale", { account: "jim", to: "jim", cents: 5, approvedBy: "jim" })) !== "ok", "a sale with no fee has two lines; no sale to yourself");

  });
  run("refund", function () {
  const rf = fresh();
  buy(rf, "jim", 2000);
  const rsale = mv(rf, "sale", { account: "jim", to: "ben", cents: 1000, feeCents: 100, approvedBy: "jim" });
  const rspend = mv(rf, "spend", { account: "jim", cents: 300, approvedBy: "jim" });
  const rtrans = mv(rf, "transfer", { account: "jim", to: "ann", cents: 50, approvedBy: "jim" });
  check("refund", codeOf(mv(rf, "refund", { reverses: rtrans.entry.id, approvedBy: "ann" })) === "bad-refund" && codeOf(mv(rf, "refund", { reverses: "myb-000001", approvedBy: "jim" })) === "bad-refund" && codeOf(mv(rf, "refund", { reverses: "myb-000099", approvedBy: "jim" })) === "bad-refund", "only a sale or a spend can be refunded (sent MYB cannot be pulled back)");
  const spendBefore = rf.entries().length;
  const refSpend = mv(rf, "refund", { reverses: rspend.entry.id, approvedBy: "jim" });
  check("refund", refSpend.ok && refSpend.entry.reverses === rspend.entry.id && refSpend.entry.kind === "refund" && refSpend.entry.lines[1].account === "aia-earnings" && refSpend.entry.lines[1].cents === -300 && refSpend.entry.lines[0].account === "jim" && refSpend.entry.lines[0].cents === 300 && rf.entries().length === spendBefore + 1, "a refund of a spend is the exact opposite entry");
  check("refund", codeOf(mv(rf, "refund", { reverses: rspend.entry.id, approvedBy: "jim" })) === "bad-refund", "an entry is refunded once");
  const refSale = mv(rf, "refund", { reverses: rsale.entry.id, approvedBy: "ben" });
  check("refund", refSale.ok && rf.balanceOf("ben") === 0 && rf.balanceOf("jim") === 1950 && rf.systemBalance("aia-earnings") === 0, "a refund of a sale takes the pay and the fee back");
  const rf2 = fresh();
  buy(rf2, "jim", 1000);
  const q = mv(rf2, "sale", { account: "jim", to: "ann", cents: 1000, feeCents: 100, approvedBy: "jim" });
  mv(rf2, "spend", { account: "ann", cents: 900, approvedBy: "ann" });
  check("refund", codeOf(mv(rf2, "refund", { reverses: q.entry.id, approvedBy: "ann" })) === "not-enough" && !rf2.isPaused(), "a refund the creator cannot cover is refused with line 20");
  check("refund", codeOf(mv(rf, "refund", { reverses: rsale.entry.id, approvedBy: "jim" })) === "bad-refund", "a refunded sale cannot be refunded again");

  });
  run("approver", function () {
  const ap = fresh();
  buy(ap, "jim", 1000);
  check("approver", ["ann", "ben", "bot1", "ai1", "si1"].every(function (who) { return codeOf(mv(ap, "spend", { account: "jim", cents: 5, approvedBy: who })) === "approver"; }) && ap.balanceOf("jim") === 1000, "nobody but the owner can say Yes for an account");
  check("approver", codeOf(mv(ap, "buy", { account: "ann", cents: 5, approvedBy: "jim" })) === "approver" && codeOf(mv(ap, "transfer", { account: "jim", to: "ann", cents: 5, approvedBy: "ann" })) === "approver", "the sender's owner says Yes, not the receiver or another person");
  check("approver", ["buy", "buy-pending", "buy-settled", "buy-reversed", "hold-release", "cash-out", "fee", "spend"].every(function (k) { return codeOf(mv(ap, k, { account: "jim", cents: 5, approvedBy: "ann" })) === "approver"; }), "every kind needs the owner's Yes");
  check("approver", codeOf(mv(ap, "buy", { account: "jim", cents: 5, approvedBy: "bot1" })) === "approver" && codeOf(mv(ap, "buy", { account: "bot1", cents: 5, approvedBy: "bot1" })) === "approver", "an artificial account can never say Yes, not even for itself");
  const apS = fresh();
  buy(apS, "jim", 100);
  const rsp = mv(apS, "spend", { account: "jim", cents: 10, approvedBy: "jim" });
  check("approver", codeOf(mv(apS, "refund", { reverses: rsp.entry.id, approvedBy: "bot1" })) === "approver", "an artificial account cannot approve a refund");
  apS.openAccount("bob");
  const apBefore = apS.entries().length, apBal = apS.balanceOf("jim"), apEarn = apS.systemBalance("aia-earnings");
  check("approver", codeOf(mv(apS, "refund", { reverses: rsp.entry.id, approvedBy: "bob" })) === "approver" && codeOf(mv(apS, "refund", { reverses: rsp.entry.id, approvedBy: "ann" })) === "approver" && codeOf(mv(apS, "refund", { reverses: rsp.entry.id, approvedBy: "ben" })) === "approver" && apS.entries().length === apBefore && apS.balanceOf("jim") === apBal && apS.systemBalance("aia-earnings") === apEarn && !apS.isPaused(), "an unrelated human cannot refund another account spend, and nothing moves");
  const apSok = mv(apS, "refund", { reverses: rsp.entry.id, approvedBy: "jim" });
  check("approver", apSok.ok === true && apSok.entry.approvedBy === "jim" && apS.balanceOf("jim") === 100 && apS.systemBalance("aia-earnings") === 0 && codeOf(mv(apS, "refund", { reverses: rsp.entry.id, approvedBy: "jim" })) === "bad-refund", "the spender own Yes refunds their spend, once");
  const apB = fresh();
  apB.openAccount("carol");
  apB.openAccount("bob");
  apB.openAccount("bot2", { kind: "bot", sponsor: "carol" });
  mv(apB, "buy", { account: "bot2", cents: 1000, approvedBy: "carol" });
  const bsp = mv(apB, "spend", { account: "bot2", cents: 300, approvedBy: "carol", venue: "fund-it-away" });
  const apBBefore = apB.entries().length;
  check("approver", bsp.ok === true && ["bob", "ann", "jim", "bot2", "ai1"].every(function (who) { return codeOf(mv(apB, "refund", { reverses: bsp.entry.id, approvedBy: who })) === "approver"; }) && apB.entries().length === apBBefore && apB.balanceOf("bot2") === 700 && apB.systemBalance("aia-earnings") === 300 && !apB.isPaused(), "an unrelated human (or the bot itself) cannot refund a bot spend without its sponsor");
  const bref = mv(apB, "refund", { reverses: bsp.entry.id, approvedBy: "carol" });
  check("approver", bref.ok === true && bref.entry.approvedBy === "carol" && apB.balanceOf("bot2") === 1000 && apB.systemBalance("aia-earnings") === 0 && apB.verify().ok, "the human sponsor of a bot can refund the bot spend");
  const apR = fresh();
  buy(apR, "jim", 500);
  const rsl = mv(apR, "sale", { account: "jim", to: "ben", cents: 100, approvedBy: "jim" });
  check("approver", codeOf(mv(apR, "refund", { reverses: rsl.entry.id, approvedBy: "jim" })) === "approver" && codeOf(mv(apR, "refund", { reverses: rsl.entry.id, approvedBy: "ben" })) === "ok", "a refund of a sale is approved by the creator who gives the money back");

  });
  run("artificial", function () {
  const ar = fresh();
  buy(ar, "bot1", 3000);
  buy(ar, "ai1", 3000);
  buy(ar, "si1", 3000);
  check("artificial", ar.balanceOf("bot1") === 3000 && ar.balanceOf("ai1") === 3000 && ar.balanceOf("si1") === 3000, "a human sponsor's Yes can fund an artificial account");
  const owners = { bot1: "jim", ai1: "ann", si1: "ben" };
  check("artificial", ["bot1", "ai1", "si1"].every(function (a) { return ["aia", "fund-it-away", "off-platform"].every(function (v) { return codeOf(mv(ar, "cash-out", { account: a, cents: 5, approvedBy: owners[a], venue: v })) !== "ok"; }); }) && codeOf(mv(ar, "cash-out", { account: "bot1", cents: 5, approvedBy: "jim", venue: "fund-it-away" })) === "artificial-cash-out", "ai, si and bot accounts can never cash out");
  check("artificial", ["bot1", "ai1", "si1"].every(function (a) { return ["spend", "transfer", "sale", "fee", "cash-out", "buy"].every(function (k) { return codeOf(mv(ar, k, withTo(k, { account: a, cents: 5, approvedBy: owners[a], venue: "off-platform" }))) === "artificial-off-platform"; }); }), "no off-platform send for ai, si or bot");
  check("artificial", ["bot1", "ai1", "si1"].every(function (a) { return ["spend", "transfer", "sale", "fee"].every(function (k) { return codeOf(mv(ar, k, withTo(k, { account: a, to: "ben", cents: 5, approvedBy: owners[a] }))) === "artificial-venue"; }); }), "ai, si and bot accounts use MYB only on Fund It Away (the default venue is refused)");
  const okFia = ["spend", "transfer", "sale", "fee"].map(function (k) { return mv(ar, k, withTo(k, { account: "bot1", to: "ann", cents: 100, approvedBy: "jim", venue: "fund-it-away" })); });
  check("artificial", okFia.every(function (r) { return r.ok === true && r.entry.venue === "fund-it-away" && r.entry.approvedBy === "jim"; }) && ar.balanceOf("bot1") === 2600, "with the sponsor's Yes, spend, transfer, sale and fee on Fund It Away work");
  check("artificial", codeOf(mv(ar, "transfer", { account: "bot1", to: "ai1", cents: 10, approvedBy: "jim", venue: "fund-it-away" })) === "ok" && codeOf(mv(ar, "transfer", { account: "bot1", to: "ghost", cents: 10, approvedBy: "jim", venue: "fund-it-away" })) === "unknown-account", "a bot can send to another account on Fund It Away, never to someone with no account");
  check("artificial", codeOf(mv(ar, "spend", { account: "bot1", cents: 10, approvedBy: "ann", venue: "fund-it-away" })) === "approver" && codeOf(mv(ar, "spend", { account: "bot1", cents: 10, approvedBy: "bot1", venue: "fund-it-away" })) === "approver" && codeOf(mv(ar, "spend", { account: "ai1", cents: 10, approvedBy: "jim", venue: "fund-it-away" })) === "approver", "only the sponsor of that account can say Yes");
  const humanOff = mv(ar, "transfer", { account: "jim", to: "ann", cents: 1, approvedBy: "jim", venue: "off-platform" });
  check("artificial", codeOf(humanOff) === "venue-unsupported" && codeOf(mv(ar, "cash-out", { account: "ben", cents: 1, approvedBy: "ben" })) === "not-enough", "off-platform sends are not available to anyone in M1, and a human's cash-out is judged by balance only");
  check("artificial", ar.verify().ok && !ar.isPaused(), "the book verifies after artificial-account moves");

  });
  run("cap", function () {
  const cap = fresh();
  let made = 0;
  for (let i = 0; i < 200; i++) { if (cap.buy({ idempotencyKey: "cap-" + i, account: "jim", cents: 1, approvedBy: "jim" }).ok) made += 1; }
  check("cap", made === 200 && cap.entries().length === 200 && cap.status().cap === 200 && L.MAX_PRACTICE_ENTRIES === 200 && cap.balanceOf("jim") === 200, "200 entries fit");
  const over = cap.buy({ idempotencyKey: "cap-over", account: "jim", cents: 1, approvedBy: "jim" });
  check("cap", over.ok === false && over.code === "practice-full" && cap.entries().length === 200 && cap.balanceOf("jim") === 200 && !cap.isPaused(), "the 201st entry is refused cleanly and does not pause");
  check("cap", ["spend", "transfer", "sale", "refund", "buy-pending", "fee", "cash-out"].every(function (k) { return codeOf(mv(cap, k, k === "refund" ? { reverses: "myb-000001", approvedBy: "jim" } : withTo(k, { account: "jim", cents: 1, approvedBy: "jim" }))) === "practice-full"; }) && cap.entries().length === 200, "no kind gets past the cap");
  const rep = cap.buy({ idempotencyKey: "cap-7", account: "jim", cents: 1, approvedBy: "jim" });
  check("cap", rep.ok && rep.replayed === true && cap.entries().length === 200, "a replay still works when the ledger is full");
  const bigSnap = cap.snapshot();
  const e201 = plain(bigSnap.entries[199]);
  e201.idempotencyKey = "cap-201";
  bigSnap.entries.push(e201);
  rehash(bigSnap.entries);
  check("cap", L.restore(bigSnap).isPaused() === true && /^cap/.test(L.restore(bigSnap).status().why), "a saved ledger with more than 200 entries comes back paused");

  });
  run("conservation", function () {
  const co2 = fresh();
  buy(co2, "jim", 5000);
  mv(co2, "buy-pending", { account: "ann", cents: 700, approvedBy: "ann" });
  mv(co2, "buy-settled", { account: "ann", cents: 200, approvedBy: "ann" });
  mv(co2, "sale", { account: "jim", to: "ben", cents: 1000, feeCents: 100, approvedBy: "jim" });
  mv(co2, "spend", { account: "jim", cents: 300, approvedBy: "jim" });
  mv(co2, "fee", { account: "ben", cents: 25, approvedBy: "ben" });
  mv(co2, "cash-out", { account: "ben", cents: 75, approvedBy: "ben" });
  mv(co2, "buy-reversed", { account: "ann", cents: 500, approvedBy: "ann" });
  const sm = sums(co2);
  const users = ["jim", "ann", "ben", "bot1", "ai1", "si1"].reduce(function (s, a) { return s + (sm[a] || 0); }, 0);
  check("conservation", users + sm.holds + sm.fees + sm["aia-earnings"] === -sm.reserve && sm.reserve === -(5000 + 700 - 500 - 75), "user balances + holds + fees + aia-earnings = -reserve after every kind of move");
  check("conservation", co2.entries().every(function (e) { return e.lines.reduce(function (s, l) { return s + l.cents; }, 0) === 0; }) && co2.verify().ok && co2.verify().problems.length === 0, "every entry adds to 0 and verify() is clean");
  check("conservation", sm.fees === 25 && sm["aia-earnings"] === 400 && sm.holds === 0 && co2.systemBalance("fees") === 25, "fees and aia-earnings hold what was charged");

  });
  run("tamper", function () {
  function pausedBy(snap, prefix) {
    const r = L.restore(snap, { now: function () { return CLOCK; } });
    const w = mv(r, "buy", { account: "jim", cents: 5, approvedBy: "jim" });
    return r.isPaused() === true && r.status().message === LINE.paused && new RegExp("^" + prefix).test(r.status().why) && w.ok === false && w.code === "paused" && w.message === LINE.paused && (prefix === "snapshot" || r.entries().length === snapSize(snap));
  }
  function snapSize(s) { return Array.isArray(s && s.entries) ? s.entries.length : 0; }
  const base = fresh();
  buy(base, "jim", 3000);
  buy(base, "ann", 1000);
  mv(base, "transfer", { account: "jim", to: "ann", cents: 500, approvedBy: "jim" });
  mv(base, "spend", { account: "ann", cents: 200, approvedBy: "ann" });
  const good = base.snapshot();
  const goodR = L.restore(good, { now: function () { return CLOCK; } });
  check("tamper", goodR.isPaused() === false && goodR.verify().ok && JSON.stringify(goodR.snapshot()) === JSON.stringify(good) && goodR.balanceOf("ann") === 1300 && mv(goodR, "buy", { account: "jim", cents: 5, approvedBy: "jim" }).ok === true, "an untouched snapshot restores, verifies and takes new entries");
  function edit(fn) { const s = plain(good); fn(s); return s; }
  check("tamper", pausedBy(edit(function (s) { s.entries[2].lines[0].cents -= 1; s.entries[2].lines[1].cents += 1; }), "hash-chain"), "an amount edited in place (still adding to 0) breaks the hash");
  check("tamper", pausedBy(edit(function (s) { const l = s.entries[2].lines; const a = l[1].account; l[1].account = "ben"; l[0].account = l[0].account; s.entries[2].to = "ben"; void a; }), "hash-chain"), "a moved receiver breaks the hash");
  check("tamper", pausedBy(edit(function (s) { s.entries[0].reference = "edited"; }), "hash-chain") && pausedBy(edit(function (s) { s.entries[1].approvedBy = "jim"; }), "hash-chain") && pausedBy(edit(function (s) { s.entries[1].time = "2020-01-01T00:00:00.000Z"; }), "hash-chain") && pausedBy(edit(function (s) { s.entries[1].venue = "fund-it-away"; }), "hash-chain") && pausedBy(edit(function (s) { s.entries[1].kind = "buy-pending"; }), "hash-chain"), "reference, approver, time, venue and kind are all in the hash");
  check("tamper", pausedBy(edit(function (s) { s.entries[1].idempotencyKey = "other-key"; }), "hash-chain"), "the idempotency key is in the hash");
  check("tamper", pausedBy(edit(function (s) { s.entries[1].lines[0].cents -= 1; s.entries[1].lines[1].cents += 1; s.entries[1].hash = sha(s.entries[1]); }), "hash-chain"), "an entry rewritten with its own hash fixed still breaks the next prevHash");
  check("tamper", pausedBy(edit(function (s) { s.entries[3].prevHash = s.entries[1].hash; }), "hash-chain"), "a wrong prevHash is caught");
  check("tamper", pausedBy(edit(function (s) { s.entries.splice(1, 1); }), "entry-shape") && pausedBy(edit(function (s) { s.entries.reverse(); }), "entry-shape") && pausedBy(edit(function (s) { s.entries.pop(); s.entries.push(s.entries[0]); }), "entry-shape"), "a deleted, reordered or repeated entry is caught");
  check("tamper", pausedBy(edit(function (s) { s.entries[1].extra = "x"; }), "entry-shape") && pausedBy(edit(function (s) { delete s.entries[1].reference; }), "entry-shape") && pausedBy(edit(function (s) { s.entries[1].lines[0].memo = 1; }), "entry-shape") && pausedBy(edit(function (s) { s.entries[1].lines = []; }), "entry-shape"), "extra or missing fields are caught");
  check("tamper", pausedBy(edit(function (s) { s.entries[1].lines[0].cents = 1.5; rehash(s.entries); }), "entry-shape") && pausedBy(edit(function (s) { s.entries[1].lines[0].cents = "5"; rehash(s.entries); }), "entry-shape") && pausedBy(edit(function (s) { s.entries[1].lines[0].cents = 0; rehash(s.entries); }), "entry-shape") && pausedBy(edit(function (s) { s.entries[1].lines[0].account = "nobody"; rehash(s.entries); }), "entry-shape") && pausedBy(edit(function (s) { s.entries[1].kind = "mint"; rehash(s.entries); }), "entry-shape") && pausedBy(edit(function (s) { s.entries[1].venue = "moon"; rehash(s.entries); }), "entry-shape"), "forged entries with good hashes but bad shapes are caught");
  check("tamper", pausedBy(edit(function (s) { s.entries[1].lines[0].cents -= 50; s.entries[2].lines[0].cents += 50; rehash(s.entries); }), "entry-sum"), "forged entries that each fail to add to 0 (even if they cancel) are caught");
  check("tamper", pausedBy(edit(function (s) { s.entries[1].lines[1].cents += 7; rehash(s.entries); }), "(entry-sum|conservation)"), "an entry that mints MYB with no reserve line is caught");
  check("tamper", pausedBy(edit(function (s) { s.entries.push({ id: "", time: "2026-12-23T12:00:00.000Z", kind: "transfer", account: "ben", to: "jim", lines: [{ account: "ben", cents: -100 }, { account: "jim", cents: 100 }], idempotencyKey: "forge-1", approvedBy: "ben", reference: "", venue: "aia", reverses: null, prevHash: "", hash: "" }); rehash(s.entries); }), "negative-balance"), "a forged entry that sends MYB from an empty account is caught");
  check("tamper", pausedBy(edit(function (s) { s.entries.push({ id: "", time: "2026-12-23T12:00:00.000Z", kind: "fee", account: "jim", to: null, lines: [{ account: "reserve", cents: 100 }, { account: "fees", cents: -100 }], idempotencyKey: "forge-2", approvedBy: "jim", reference: "", venue: "aia", reverses: null, prevHash: "", hash: "" }); rehash(s.entries); }), "negative-balance"), "a forged entry with a system account on the wrong side is caught");
  check("tamper", pausedBy(edit(function (s) { s.entries.push({ id: "", time: "2026-12-23T12:00:00.000Z", kind: "spend", account: "jim", to: null, lines: [{ account: "jim", cents: -100 }, { account: "holds", cents: 100 }], idempotencyKey: "forge-3", approvedBy: "jim", reference: "", venue: "aia", reverses: null, prevHash: "", hash: "" }); rehash(s.entries); }), "hold-tag"), "a holds line on a kind that never touches holds is caught");
  check("tamper", pausedBy(edit(function (s) { s.entries.push({ id: "", time: "2026-12-23T12:00:00.000Z", kind: "buy-settled", account: "ben", to: null, lines: [{ account: "holds", cents: -100 }, { account: "ben", cents: 100 }], idempotencyKey: "forge-4", approvedBy: "ben", reference: "", venue: "aia", reverses: null, prevHash: "", hash: "" }); rehash(s.entries); }), "(hold-tag|negative-balance)"), "a release of a hold nobody holds is caught");
  check("tamper", pausedBy(edit(function (s) { s.entries[1].idempotencyKey = s.entries[0].idempotencyKey; rehash(s.entries); }), "duplicate-key"), "a repeated idempotency key is caught");
  check("tamper", pausedBy(edit(function (s) { s.practice = false; }), "snapshot") && pausedBy(edit(function (s) { s.charged = true; }), "snapshot") && pausedBy(edit(function (s) { s.mint = true; }), "snapshot") && pausedBy(edit(function (s) { s.collect = "on"; }), "snapshot") && pausedBy(edit(function (s) { delete s.collect; }), "snapshot"), "changed practice flags in a saved ledger are caught");
  check("tamper", pausedBy(edit(function (s) { s.accounts.find(function (a) { return a.id === "bot1"; }).kind = "human"; }), "registry") && pausedBy(edit(function (s) { s.accounts.find(function (a) { return a.id === "bot1"; }).sponsor = "ai1"; }), "registry") && pausedBy(edit(function (s) { s.accounts.find(function (a) { return a.id === "bot1"; }).sponsor = null; }), "registry"), "a changed account kind or sponsor is caught");
  check("tamper", pausedBy(edit(function (s) { s.accounts.push({ id: "jim", kind: "human", sponsor: null }); }), "snapshot") && pausedBy(edit(function (s) { s.accounts.push({ id: "__proto__", kind: "human", sponsor: null }); }), "snapshot") && pausedBy(edit(function (s) { s.accounts = {}; }), "snapshot") && pausedBy(edit(function (s) { s.entries = {}; }), "snapshot"), "a bad account list or entry list is caught");
  check("tamper", [null, undefined, 5, "x", [], {}, { entries: [], accounts: [] }, JSON.parse("{\"__proto__\":{\"entries\":[]}}")].every(function (s) { const r = L.restore(s); return r.isPaused() === true && mv(r, "buy", { account: "jim", cents: 5, approvedBy: "jim" }).code === "paused"; }), "garbage snapshots come back paused and never throw");
  const pausedGood = plain(good);
  pausedGood.paused = true;
  pausedGood.why = "saved pause";
  const pg = L.restore(pausedGood, { now: function () { return CLOCK; } });
  check("tamper", pg.isPaused() === true && pg.status().why === "saved pause" && pg.verify().ok === true && mv(pg, "buy", { account: "jim", cents: 5, approvedBy: "jim" }).code === "paused", "a ledger saved while paused stays paused");

  run("breaker", function () {
  check("breaker", pg.status().message === LINE.paused && pg.openAccount("zed").code === "paused" && pg.openAccount("zed").message === LINE.paused && KINDS_ALL().every(function (k) { const r = pg[k]({ idempotencyKey: key() }); return r.ok === false && r.code === "paused" && r.message === LINE.paused && r.paused === true; }), "a paused ledger refuses openAccount and every kind with line 24");
  check("breaker", pg.entries().length === 4 && pg.balanceOf("jim") === 2500 && pg.balanceOf("ann") === 1300 && pg.availableOf("jim") === 2500, "a paused ledger still shows balances (your MYB is safe)");
  const replayPaused = mv(pg, "buy", { account: "jim", cents: 5, approvedBy: "jim" });
  check("breaker", replayPaused.ok === false && !pg.hasAccount("zed"), "a paused ledger writes nothing");
  const tampered = L.restore(edit(function (s) { s.entries[2].lines[0].cents -= 1; s.entries[2].lines[1].cents += 1; }), { now: function () { return CLOCK; } });
  check("breaker", tampered.isPaused() && tampered.verify().ok === false && tampered.verify().code === "invariant" && tampered.verify().problems.length >= 1 && tampered.verify().message === LINE.paused && tampered.isPaused(), "verify() reports the break and a paused ledger stays paused");
  check("breaker", L.verifyState(good.entries, (function () { const m = Object.create(null); good.accounts.forEach(function (a) { m[a.id] = { kind: a.kind, sponsor: a.sponsor }; }); return m; })()).ok === true && L.verifyState("no", {}).ok === false, "verifyState on a good book is ok and on garbage is not");
  function KINDS_ALL() { return ["buy", "buyPending", "buySettled", "buyReversed", "sale", "spend", "transfer", "refund", "cashOut", "fee", "holdRelease"]; }

  });
  });
  run("fuzz", function () {
  let seed = 20261223;
  const rnd = function () { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = function (a) { return a[Math.floor(rnd() * a.length)]; };
  const fz = fresh();
  const accts = ["jim", "ann", "ben", "bot1", "ai1", "si1"];
  const kinds = ["buy", "buyPending", "buySettled", "buyReversed", "sale", "spend", "transfer", "cashOut", "fee", "holdRelease", "refund"];
  let okCount = 0, brokeAt = "";
  for (let i = 0; i < 400 && !brokeAt; i++) {
    const k = pick(kinds);
    const a = pick(accts);
    const to = pick(accts);
    const cents = pick([1, 5, 10, 50, 100, 250, 1000, 5000]);
    const good = rnd() < 0.8;
    const req = { idempotencyKey: "fz-" + i, approvedBy: good ? owner[a] : pick(accts), venue: pick(["aia", "fund-it-away", "fund-it-away", "off-platform"]) };
    if (k === "refund") req.reverses = "myb-" + String(1 + Math.floor(rnd() * Math.max(1, fz.entries().length))).padStart(6, "0");
    else { req.account = a; req.cents = cents; }
    if (k === "sale" || k === "transfer") req.to = to;
    if (k === "sale" && rnd() < 0.5) req.feeCents = Math.floor(rnd() * cents);
    const r = fz[k](req);
    if (r.ok) okCount += 1;
    const v = fz.verify();
    const sm2 = sums(fz);
    const neg = Object.keys(sm2).some(function (x) { return x !== "reserve" && sm2[x] < 0; });
    if (!v.ok || fz.isPaused() || neg || r.paused) brokeAt = k + " #" + i + " " + (v.problems[0] || r.code);
    if (i % 7 === 0) { const rep2 = fz[k](req); if (r.ok && !(rep2.ok && rep2.replayed)) brokeAt = "replay " + k + " #" + i; }
  }
  check("fuzz", brokeAt === "", "400 seeded random moves never break an invariant or pause the ledger" + (brokeAt ? " (" + brokeAt + ")" : ""));
  check("fuzz", okCount > 60 && fz.entries().length === okCount && fz.entries().length <= 200, "the fuzz run made real moves (" + okCount + ") within the cap");
  const kindsSeen = {};
  fz.entries().forEach(function (e) { kindsSeen[e.kind] = true; });
  check("fuzz", ["buy", "buy-pending", "sale", "spend", "transfer", "fee"].every(function (k) { return kindsSeen[k]; }), "the fuzz run used most kinds");
  const fzSnap = fz.snapshot();
  check("fuzz", L.restore(fzSnap).isPaused() === false && JSON.stringify(L.restore(fzSnap).snapshot()) === JSON.stringify(fzSnap), "the fuzz ledger saves and restores exactly");
  const fzArt = fz.entries().filter(function (e) { return ["bot1", "ai1", "si1"].indexOf(e.account) >= 0 && e.kind !== "refund" && ["spend", "transfer", "sale", "fee", "cash-out"].indexOf(e.kind) >= 0; });
  check("fuzz", fzArt.every(function (e) { return e.venue === "fund-it-away" && e.kind !== "cash-out"; }) && fz.entries().every(function (e) { return e.venue !== "off-platform"; }), "random artificial moves only ever happened on Fund It Away; nothing went off-platform");  });

}

function staticChecks() {
  const apiDir = path.join(root, "api");
  const pub = fs.readdirSync(apiDir).filter(function (f) { return /\.js$/.test(f) && f.charAt(0) !== "_"; });
  check("files", pub.length === 13 && pub.indexOf("_myb-ledger.js") < 0 && !pub.some(function (f) { return /myb/i.test(f); }), "13 public api/*.js files, none of them MYB: " + pub.length);
  check("files", fs.existsSync(path.join(apiDir, "_myb-ledger.js")), "api/_myb-ledger.js exists as an underscore helper");
  const users = fs.readdirSync(apiDir).filter(function (f) { return /\.js$/.test(f) && f !== "_myb-ledger.js" && /_myb-ledger|myb-ledger/.test(fs.readFileSync(path.join(apiDir, f), "utf8")); });
  check("files", users.length <= 1 && users.every(function (f) { return f === "auth.js"; }), "only api/auth.js (M3 practice route) may load the ledger: " + users.join(","));
  const vercel = fs.readFileSync(path.join(root, "vercel.json"), "utf8");
  check("files", !/myb/i.test(vercel), "vercel.json has no MYB route or cron");
  const src = fs.readFileSync(path.join(root, HELPER), "utf8");
  const requires = (src.match(/require\(\s*["'][^"']+["']\s*\)/g) || []).map(function (s) { return s.replace(/require\(\s*["']|["']\s*\)/g, ""); });
  check("source", requires.length === 1 && requires[0] === "crypto", "the helper requires only crypto: " + requires.join(","));
  check("source", !/_wallets|chargeWallet|wallet/i.test(src), "the helper does not mention or load the demo wallet module");
  check("source", !/\b(fs|http|https|net|child_process|process\.env|fetch|XMLHttpRequest|WebSocket|@vercel|Blob|localStorage)\b/.test(src.replace(/\/\/[^\n]*/g, "")), "no file, network, env, Blob or store use");
  check("source", !/module\.exports\s*=\s*(async\s+)?function|export\s+default|\bhandler\b|req\.method|res\.status/.test(src), "the helper is not a route");
  check("source", !/Math\.random|Date\.now\(\)\s*\+|setTimeout|setInterval/.test(src), "no randomness or timers (the clock comes in as an option)");
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const steps = String(pkg.scripts && pkg.scripts.test || "").split(" && ");
  const at = steps.indexOf("node scripts/check-myb-ledger.js");
  check("source", at > 0 && steps[at + 1] === "node scripts/check-myb-ledger.js --mutants" && steps[steps.length - 1] === "node scripts/check-header-cls-early.js", "package.json test runs the ledger check and its mutants, and check-header-cls-early.js stays last");
}

// ---- mutants
const A = "const MAX_PRACTICE_ENTRIES = 200;";
const MUTS = [
  { name: "floats pass for cents", groups: ["units"], from: "const isCents = (n) => typeof n === \"number\" && Number.isSafeInteger(n) && n > 0;", to: "const isCents = (n) => typeof n === \"number\" && Number.isFinite(n) && n > 0;" },
  { name: "zero passes for cents", groups: ["units"], from: "Number.isSafeInteger(n) && n > 0;", to: "Number.isSafeInteger(n) && n >= 0;" },
  { name: "unsafe integers pass for cents", groups: ["units"], from: "const isCents = (n) => typeof n === \"number\" && Number.isSafeInteger(n) && n > 0;", to: "const isCents = (n) => typeof n === \"number\" && Number.isInteger(n) && n > 0;" },
  { name: "formatter drops the zero pad", groups: ["units"], from: "String(abs % 100).padStart(2, \"0\")", to: "String(abs % 100)" },
  { name: "overflow guard removed", groups: ["units"], from: "if (lines.some((l) => !Number.isSafeInteger((bal[l.account] || 0) + l.cents))) return refuse(\"bad-amount\", null, \"that would pass the largest safe whole number\");", to: "" },
  { name: "practice flag turned off", groups: ["breaker", "cap", "flags", "fuzz", "idem", "tamper"], from: "const FLAGS = Object.freeze({ practice: true,", to: "const FLAGS = Object.freeze({ practice: false," },
  { name: "charged flag turned on", groups: ["breaker", "cap", "flags", "fuzz", "idem", "tamper"], from: "charged: false, mint: false, collect: \"hold\" });\nconst SYSTEM", to: "charged: true, mint: false, collect: \"hold\" });\nconst SYSTEM" },
  { name: "results are not frozen", groups: ["flags"], from: "const pack = (extra) => deepFreeze(Object.assign({}, extra, FLAGS, { paused }));", to: "const pack = (extra) => Object.assign({}, extra, FLAGS, { paused });" },
  { name: "line 20 reworded", groups: ["copy"], from: "notEnough: \"Not enough MYB. Nothing moved.\"", to: "notEnough: \"Not enough MYB.\"" },
  { name: "line 24 reworded", groups: ["breaker", "copy", "tamper"], from: "paused: \"MYB is paused for now. Your MYB is safe. Nothing moved.\"", to: "paused: \"MYB is paused.\"" },
  { name: "line 21 reworded", groups: ["copy"], from: "onlyYou: \"Only you can move your MYB.\"", to: "onlyYou: \"Not allowed.\"" },
  { name: "line 23 reworded", groups: ["copy"], from: "sentBack: \"That payment was sent back. The MYB from it was removed.\"", to: "sentBack: \"Sent back.\"" },
  { name: "proto keys allowed", groups: ["keys"], from: "const BLOCKED_KEYS = Object.freeze([\"__proto__\", \"constructor\", \"prototype\"]);", to: "const BLOCKED_KEYS = Object.freeze([]);" },
  { name: "system account names allowed as user ids", groups: ["keys"], from: "&& !isSystem(v.toLowerCase());", to: ";" },
  { name: "any printable-or-not text passes as a key", groups: ["keys"], from: "return /^[\\x21-\\x7e]+(?: [\\x21-\\x7e]+)*$/.test(v);", to: "return true;" },
  { name: "unknown request fields allowed", groups: ["fields", "flags", "keys"], from: "if (stray.length) return { err: refuse(\"bad-field\", null, \"unknown field \" + JSON.stringify(stray[0]).slice(0, 40)) };", to: "" },
  { name: "null fields allowed", groups: ["fields", "units"], from: "      if (given && req[f] === null) return { err: refuse(\"bad-field\", null, f + \" cannot be null\") };\n", to: "" },
  { name: "misplaced fields allowed", groups: ["fields"], from: "if (given && !has(need, f)) return { err: refuse(\"bad-field\", null, f + \" does not belong on a \" + kind) };", to: "" },
  { name: "account kind can change on reopen", groups: ["accounts"], from: "const same = accounts[id].kind === kind && accounts[id].sponsor === sponsor;", to: "const same = true;" },
  { name: "artificial account needs no sponsor", groups: ["accounts"], from: "if (artificial && !(typeof sponsor === \"string\" && has(accounts, sponsor) && accounts[sponsor].kind === \"human\")) return", to: "if (false) return" },
  { name: "account cap off", groups: ["accounts"], from: "if (Object.keys(accounts).length >= MAX_PRACTICE_ACCOUNTS) return refuse(\"practice-full\"", to: "if (false) return refuse(\"practice-full\"" },
  { name: "hash leaves out the lines", groups: ["breaker", "entry", "tamper"], from: "e.lines.map((l) => [l.account, l.cents]), e.idempotencyKey", to: "e.idempotencyKey" },
  { name: "hash leaves out the approver", groups: ["entry", "tamper"], from: "e.idempotencyKey, e.approvedBy, e.reference", to: "e.idempotencyKey, e.reference" },
  { name: "prevHash not chained to the entry before", groups: ["approver", "artificial", "balance", "cap", "conservation", "copy", "entry", "flags", "fuzz", "holds", "idem", "refund", "sale", "tamper"], from: "prevHash: entries.length ? entries[entries.length - 1].hash : GENESIS_HASH, hash: \"\"", to: "prevHash: GENESIS_HASH, hash: \"\"" },
  { name: "replay writes a second entry", groups: ["cap", "fuzz", "idem"], from: "    if (has(idem, key)) {\n      const first = idem[key];", to: "    if (false) {\n      const first = idem[key];" },
  { name: "same key with another body replays instead of refusing", groups: ["idem"], from: "if (first.body !== canon) return refuse(", to: "if (false) return refuse(" },
  { name: "restore forgets the body behind each key", groups: ["idem"], from: "idem[e.idempotencyKey] = { body: bodyOf(e), entry: e }", to: "idem[e.idempotencyKey] = { body: null, entry: e }" },
  { name: "balance check removed", groups: ["artificial", "balance", "copy", "flags", "fuzz", "holds", "idem"], from: "      if (settled(body.account) < c) return poor();\n", to: "" },
  { name: "held MYB counts as available", groups: ["holds", "fuzz"], from: "const settled = (id) => bal[id] || 0;", to: "const settled = (id) => (bal[id] || 0) + (held[id] || 0);" },
  { name: "buy-pending credits the account at once", groups: ["conservation", "copy", "entry", "holds"], from: "else if (kind === \"buy-pending\") lines = [{ account: \"reserve\", cents: -c }, { account: \"holds\", cents: c }];", to: "else if (kind === \"buy-pending\") lines = [{ account: \"reserve\", cents: -c }, { account: body.account, cents: c }];" },
  { name: "release without a hold", groups: ["holds", "fuzz"], from: "if (heldOf(body.account) < c) return refuse(\"no-hold\", null, \"not that much is on hold for this account\");\n      lines = [{ account: \"holds\", cents: -c }, { account: body.account, cents: c }];", to: "lines = [{ account: \"holds\", cents: -c }, { account: body.account, cents: c }];" },
  { name: "reverse without a hold", groups: ["holds", "fuzz"], from: "if (heldOf(body.account) < c) return refuse(\"no-hold\", null, \"not that much is on hold for this account\");\n      lines = [{ account: \"holds\", cents: -c }, { account: \"reserve\", cents: c }];", to: "lines = [{ account: \"holds\", cents: -c }, { account: \"reserve\", cents: c }];" },
  { name: "sale fee not taken from the creator", groups: ["conservation", "entry", "fuzz", "idem", "refund", "sale"], from: "{ account: body.to, cents: c - body.feeCents }", to: "{ account: body.to, cents: c }" },
  { name: "a spend refund takes any human Yes", groups: ["approver"], from: "const owner = ownerOf(kind === \"refund\" && body.to !== null ? body.to : body.account);", to: "const owner = kind === \"refund\" && body.to === null ? body.approvedBy : ownerOf(kind === \"refund\" ? body.to : body.account);" },
  { name: "a transfer can be refunded", groups: ["refund"], from: "(refundOf.kind !== \"sale\" && refundOf.kind !== \"spend\")", to: "(refundOf.kind !== \"sale\" && refundOf.kind !== \"spend\" && refundOf.kind !== \"transfer\")" },
  { name: "an entry can be refunded twice", groups: ["approver", "refund"], from: "if (entries.some((e) => e.reverses === refundOf.id)) return", to: "if (false) return" },
  { name: "refund ignores the creator's balance", groups: ["refund"], from: "if (l.cents < 0 && have < -l.cents) return poor();", to: "" },
  { name: "anyone can say Yes", groups: ["approver", "artificial", "copy"], from: "if (body.approvedBy !== owner) return refuse(", to: "if (false) return refuse(" },
  { name: "an artificial account is its own owner", groups: ["approver", "artificial", "fuzz"], from: "const ownerOf = (id) => (ARTIFICIAL_KINDS.indexOf(accounts[id].kind) >= 0 ? accounts[id].sponsor : id);", to: "const ownerOf = (id) => id;" },
  { name: "artificial accounts can cash out", groups: ["artificial", "fuzz"], from: "if (artificial && kind === \"cash-out\") return", to: "if (false) return" },
  { name: "artificial accounts can use any venue", groups: ["artificial", "fuzz"], from: "if (artificial && [\"spend\", \"transfer\", \"sale\", \"fee\"].indexOf(kind) >= 0 && body.venue !== \"fund-it-away\") return", to: "if (false) return" },
  { name: "artificial accounts can send off the platform", groups: ["artificial", "fuzz"], from: "if (body.venue === \"off-platform\") return refuse(artificial ? \"artificial-off-platform\" : \"venue-unsupported\"", to: "if (false) return refuse(artificial ? \"artificial-off-platform\" : \"venue-unsupported\"" },
  { name: "entry cap is 201", groups: ["cap", "flags"], from: A, to: "const MAX_PRACTICE_ENTRIES = 201;" },
  { name: "cap check off by one", groups: ["cap"], from: "if (entries.length >= MAX_PRACTICE_ENTRIES) return refuse(\"practice-full\"", to: "if (entries.length > MAX_PRACTICE_ENTRIES) return refuse(\"practice-full\"" },
  { name: "restore ignores the cap", groups: ["cap"], from: "if (entries.length > MAX_PRACTICE_ENTRIES) problems.push(", to: "if (false) problems.push(" },
  { name: "conservation leaves out aia-earnings", groups: ["approver", "artificial", "balance", "conservation", "copy", "entry", "fuzz", "holds", "idem", "refund", "sale", "tamper"], from: "users + sys(\"holds\") + sys(\"fees\") + sys(\"aia-earnings\") !== -sys(\"reserve\")", to: "users + sys(\"holds\") + sys(\"fees\") !== -sys(\"reserve\")" },
  { name: "entry sums not checked", groups: ["tamper"], from: "if (sum !== 0) problems.push(", to: "if (false) problems.push(" },
  { name: "negative balances not checked", groups: ["tamper"], from: "if (b < 0) problems.push(", to: "if (false) problems.push(" },
  { name: "hash not recomputed", groups: ["breaker", "tamper"], from: "if (entryHash(e) !== e.hash) problems.push(", to: "if (false) problems.push(" },
  { name: "prevHash link not checked", groups: ["tamper"], from: "if (e.prevHash !== prev) problems.push(", to: "if (false) problems.push(" },
  { name: "extra entry fields allowed", groups: ["tamper"], from: "Object.keys(e).sort().join(\",\") !== ENTRY_KEYS", to: "false" },
  { name: "holds on other kinds allowed", groups: ["tamper"], from: "&& HOLD_KINDS.indexOf(e.kind) < 0) problems.push(", to: "&& false) problems.push(" },
  { name: "duplicate keys allowed", groups: ["tamper"], from: "if (has(keys, e.idempotencyKey)) problems.push(", to: "if (false) problems.push(" },
  { name: "restore skips the check", groups: ["breaker", "cap", "tamper"], from: "const v = verifyState(s.entries, accounts);\n  return", to: "const v = { ok: true, problems: [] };\n  return" },
  { name: "restore accepts changed flags", groups: ["tamper"], from: "if (s.practice !== true || s.charged !== false || s.mint !== false || s.collect !== \"hold\") return bad(", to: "if (false) return bad(" },
  { name: "registry not checked", groups: ["tamper"], from: "if (ARTIFICIAL_KINDS.indexOf(a.kind) >= 0 && !(known(a.sponsor) && reg[a.sponsor].kind === \"human\")) problems.push(", to: "if (false) problems.push(" },
  { name: "a saved pause is dropped", groups: ["tamper", "breaker"], from: "paused: s.paused === true || !v.ok", to: "paused: !v.ok" },
  { name: "a paused ledger still writes", groups: ["breaker", "tamper"], from: "  function submit(kind, req) {\n    if (paused) return pausedResult();", to: "  function submit(kind, req) {\n    if (false) return pausedResult();" },
  { name: "a paused ledger still opens accounts", groups: ["breaker"], from: "  function openAccount(id, a) {\n    if (paused) return pausedResult();", to: "  function openAccount(id, a) {\n    if (false) return pausedResult();" },
  { name: "the helper loads the demo wallet module", groups: ["source"], from: "const crypto = require(\"crypto\");", to: "const crypto = require(\"crypto\");\nvoid function () { try { return require(\"./_wallets\"); } catch (e) { return null; } };" },
  { name: "the helper reads a file", groups: ["source"], from: "const crypto = require(\"crypto\");", to: "const crypto = require(\"crypto\");\nconst fs = require(\"fs\");" }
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
  return spawnSync(process.execPath, [path.join(dir, "scripts/check-myb-ledger.js")].concat(args), {
    cwd: dir, encoding: "utf8", timeout: 180000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir(), TMPDIR: os.tmpdir() }
  });
}

function mutants() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "myb-mut-"));
  const dir = path.join(tmp, "repo");
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.cpSync(path.join(root, "api"), path.join(dir, "api"), { recursive: true });
  ["_env-guard.js", "check-myb-ledger.js"].forEach(function (f) { fs.copyFileSync(path.join(root, "scripts", f), path.join(dir, "scripts", f)); });
  ["vercel.json", "package.json"].forEach(function (f) { fs.copyFileSync(path.join(root, f), path.join(dir, f)); });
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
  console.log("check-myb-ledger: mutants " + caught + "/" + MUTS.length + " caught, " + exact + " exact, " + drops + " drop proofs");
}

function main() {
  try {
    if (MUTANTS_MODE) mutants();
    else {
      behavior();
      staticChecks();
      if (failed) console.error("check-myb-ledger: " + failed + " failed, " + passed + " passed");
      else console.log("check-myb-ledger: ok (" + passed + " passed)");
    }
  } catch (e) {
    failed += 1;
    console.error("FAIL " + (e && e.stack || e));
  }
  if (failed) process.exitCode = 1;
}
main();
process.exit(process.exitCode || 0);
