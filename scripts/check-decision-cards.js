#!/usr/bin/env node
"use strict";
require("./_env-guard");
// Decision cards (ABL-14 Slice D1): mem.decisions in api/_lib.js, the write-once record helper, the rollback helper,
// the card shape check, the retention caps and the recommendation rule. Plan: decision-cards/plan.md sections 2-4, 7.
// No route yet. Fake ids only.
//   api       the helpers and limits are exported; mem.decisions starts as an array
//   store     mem.decisions goes through payload(), the store file, a restart and applyStore(); moves and trash stay
//   desk      the record names a desk only by the #639 scrambled id "d" + sha256("aia-desk:" + slug)[0:16]
//   record    the row is exactly the 13 keys; match is true, false or null; a bad record is refused
//   once      one record per card id: a second write returns the first and changes nothing
//   rollback  after a failed save the new row is taken out and nothing else changes
//   shape     2-6 options, q up to 140, labels up to 40, unique ids, rec empty or an option, why up to 120
//   cap       2,000 records or 1 MB per customer, 4 MB total: refuse with line 15, never drop a row
//   rec       >= 3 past records and strictly more than half picked one option; only this desk and account
//   words     line 2, line 3 and line 15 word for word
// Usage: node scripts/check-decision-cards.js
//        node scripts/check-decision-cards.js --mutants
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
const J = "api/_lib.js";

let failed = 0;
const failedGroups = {};
function fail(msg, group) {
  failed += 1;
  const g = group || "_";
  if (REPORT && !failedGroups[g]) console.log("GROUPFAIL " + g);
  failedGroups[g] = true;
  console.error("FAIL " + msg);
}
function pass(msg) { console.log("ok   " + msg); }
function check(group, cond, msg) {
  if (DROPPED[group]) return;
  if (cond) pass(msg); else fail(msg, group);
}

const LINE2 = function (n, of) { return "Why: this desk picked it " + n + " of the last " + of + " times."; };
const LINE3 = "No recommendation yet.";
const LINE15 = "The decision log is full. Nothing was saved.";
const KEYS = ["id", "desk", "acct", "seat", "role", "at", "q", "opt", "optLabel", "rec", "recLabel", "match", "why"];
const scramble = function (slug) { return "d" + crypto.createHash("sha256").update("aia-desk:" + slug).digest("hex").slice(0, 16); };
const bytes = function (rows) { return Buffer.byteLength(JSON.stringify(rows), "utf8"); };

async function behavior() {
  const store = path.join(os.tmpdir(), "aia-decisions-" + process.pid + "-" + Date.now() + ".json");
  process.env.AIA_STORE_PATH = store;
  ["XAI_API_KEY", "GROK_API_KEY", "AIA_GROK_KEY"].forEach(function (k) { delete process.env[k]; });
  delete global.__aia;
  delete global.__aiaHydrate;
  const lib = require("../api/_lib");
  await lib.ready();
  const mem = lib.mem;
  const reset = function () { mem.decisions = []; };
  const rows = function () { return Array.isArray(mem.decisions) ? mem.decisions : []; };
  const rec = function (o) {
    return Object.assign({ id: "job_d1", desk: "demo-desk", acct: "acct_a", seat: "p_h1", role: "helper", q: "Which supplier?", opt: "b", optLabel: "Beta", rec: "a", recLabel: "Alpha", why: "" }, o || {});
  };
  async function group(name, fn) {
    if (DROPPED[name]) return;
    reset();
    try { await fn(function (cond, msg) { check(name, cond, msg); }); } catch (e) { fail(name + " threw: " + (e && e.stack || e), name); }
  }
  const call = function (name) {
    const args = Array.prototype.slice.call(arguments, 1);
    if (typeof lib[name] !== "function") return { missing: true };
    try { return lib[name].apply(lib, args); } catch (e) { return { threw: String(e && e.message || e) }; }
  };
  function childRead(file) {
    const code = 'const lib=require("./api/_lib");(async()=>{await lib.ready();console.log("@@"+JSON.stringify({decisions:lib.mem.decisions,moves:lib.mem.moves}));process.exit(0)})().catch(function(e){console.log("ERR "+e.message);process.exit(1)})';
    const r = spawnSync(process.execPath, ["-e", code], { cwd: root, encoding: "utf8", timeout: 60000, env: { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir(), TMPDIR: os.tmpdir(), AIA_STORE_PATH: file } });
    const line = String(r.stdout || "").split("\n").filter(function (l) { return l.indexOf("@@") === 0; })[0];
    return line ? JSON.parse(line.slice(2)) : { error: String(r.stderr || r.stdout).slice(0, 200) };
  }
  const fill = function (acct, n, desk, prefix) {
    const out = [];
    for (let i = 0; i < n; i++) out.push({ id: (prefix || acct) + "_" + i, desk: scramble(desk || "demo-desk"), acct: acct, seat: "p_h1", role: "helper", at: "2026-12-01T00:00:00.000Z", q: "Q", opt: "a", optLabel: "A", rec: "", recLabel: "", match: null, why: "" });
    return out;
  };
  // Grow the q of rows until the list is exactly target UTF-8 JSON bytes.
  const padTo = function (list, target) {
    let size = bytes(list);
    for (let i = 0; i < list.length && size < target; i++) {
      const room = target - size;
      const was = bytes(list[i].q);
      list[i].q = "Q" + "x".repeat(Math.min(room, 6000));
      size += bytes(list[i].q) - was;
    }
    return list;
  };

  await group("api", function (ok) {
    ["decisionDeskId", "validateDecisionCard", "decisionCapCheck", "decisionCardRoom", "recordDecision", "dropDecision", "recommendDecision"].forEach(function (n) { ok(typeof lib[n] === "function", "lib." + n + " is exported"); });
    const Lm = lib.DECISION_LIMITS || {};
    ok(Lm.acctMax === 2000 && Lm.acctBytes === 1048576 && Lm.totalBytes === 4194304, "caps: 2,000 records or 1 MB per customer, 4 MB total");
    ok(Lm.qMax === 140 && Lm.optMin === 2 && Lm.optMax === 6 && Lm.labelMax === 40 && Lm.whyMax === 120, "card limits: q 140, 2-6 options, label 40, why 120");
    ok(Array.isArray(mem.decisions), "mem.decisions starts as an array");
  });

  await group("store", async function (ok) {
    lib.applyStore({ jobs: [] });
    ok(Array.isArray(mem.decisions) && mem.decisions.length === 0, "a store file from before this change loads with empty decisions");
    lib.applyStore({ jobs: [], decisions: "nope" });
    ok(Array.isArray(mem.decisions) && mem.decisions.length === 0, "a decisions value that is not an array loads as []");
    reset();
    mem.moves = []; mem.trash = [];
    const mv = lib.noteMove({ who: "owner", did: "kill", kind: "card", id: "job_77", from: "desk:demo-desk", to: "" });
    const w = call("recordDecision", rec());
    ok(!!mv && w.ok === true && rows().length === 1, "a move and a decision record are written");
    const pay = lib.__dbg.payload();
    ok(Array.isArray(pay.decisions) && pay.decisions.length === 1 && JSON.stringify(pay.decisions) === JSON.stringify(rows()), "payload() carries decisions");
    ok(Array.isArray(pay.moves) && pay.moves.length === 1 && Array.isArray(pay.trash), "payload() still carries moves and trash");
    await lib.save();
    const disk = JSON.parse(fs.readFileSync(store, "utf8"));
    ok(JSON.stringify(disk.decisions) === JSON.stringify(rows()) && rows().length === 1, "the store file on disk holds decisions");
    ok(JSON.stringify(disk.moves) === JSON.stringify(mem.moves), "the store file on disk still holds moves");
    const cold = childRead(store);
    ok(!cold.error && JSON.stringify(cold.decisions) === JSON.stringify(rows()) && rows().length === 1, "a fresh process (a restart) reads the same decisions" + (cold.error ? " (" + cold.error + ")" : ""));
    mem.decisions = [];
    lib.applyStore(disk);
    ok(rows().length === 1 && rows()[0].id === "job_d1" && mem.moves.length === 1, "applyStore() puts decisions back into memory and keeps moves");
    mem.moves = [];
  });

  await group("desk", function (ok) {
    ok(call("decisionDeskId", "key-west-bakery") === scramble("key-west-bakery"), "decisionDeskId is the #639 scramble");
    const w = call("recordDecision", rec({ desk: "key-west-bakery" }));
    const r = rows()[0] || {};
    ok(w.ok === true && r.desk === scramble("key-west-bakery"), "the record stores the scrambled desk id");
    ok(/^d[0-9a-f]{16}$/.test(String(r.desk)) && JSON.stringify(rows()).indexOf("key-west-bakery") < 0, "the log never carries the shop name or slug");
    const w2 = call("recordDecision", rec({ id: "job_d2", desk: scramble("key-west-bakery") }));
    ok(w2.ok === true && rows()[1] && rows()[1].desk === scramble("key-west-bakery"), "a desk already scrambled stays the same id");
    ["a", "a", "b"].forEach(function (o, i) { call("recordDecision", rec({ id: "job_r" + i, desk: "key-west-bakery", opt: o, rec: "" })); });
    const rr = call("recommendDecision", scramble("key-west-bakery"), "Which supplier?");
    ok(rr && rr.rec === "b" && rr.recFrom && rr.recFrom.n === 3 && rr.recFrom.of === 5, "the scrambled desk id works as the desk for a recommendation");
    const w3 = call("recordDecision", rec({ id: "job_d3", desk: "" }));
    ok(w3.ok === false && rows().length === 5, "a record with no desk is refused");
  });

  await group("record", function (ok) {
    const w = call("recordDecision", rec({ at: "2026-12-02T03:04:05.000Z" }));
    const r = rows()[0] || {};
    ok(w.ok === true && w.wrote === true, "a record is written");
    ok(JSON.stringify(Object.keys(r)) === JSON.stringify(KEYS), "the record is exactly the 13 keys in order (" + Object.keys(r).join(",") + ")");
    ok(r.id === "job_d1" && r.acct === "acct_a" && r.seat === "p_h1" && r.role === "helper" && r.at === "2026-12-02T03:04:05.000Z" && r.q === "Which supplier?" && r.opt === "b" && r.optLabel === "Beta" && r.rec === "a" && r.recLabel === "Alpha", "the record keeps who, when, question, pick and recommendation");
    ok(r.match === false, "match is false when the pick differs from the recommendation");
    call("recordDecision", rec({ id: "job_m2", opt: "a" }));
    ok(rows()[1] && rows()[1].match === true, "match is true when the pick is the recommendation");
    call("recordDecision", rec({ id: "job_m3", rec: "", recLabel: "Alpha" }));
    ok(rows()[2] && rows()[2].match === null && rows()[2].rec === "" && rows()[2].recLabel === "", "match is null when there was no recommendation");
    const t = call("recordDecision", rec({ id: "job_m4", at: undefined }));
    ok(t.ok === true && rows()[3] && isFinite(Date.parse(rows()[3].at)), "time is set by the server when none is given");
    const before = JSON.stringify(rows());
    [["no id", { id: "" }], ["no account", { acct: "" }], ["no pick", { opt: "" }], ["a question over 140", { q: "x".repeat(141) }], ["a label over 40", { optLabel: "y".repeat(41) }], ["a why over 120", { why: "z".repeat(121) }]].forEach(function (c) {
      const b = call("recordDecision", rec(Object.assign({ id: "job_bad" }, c[1])));
      ok(b.ok === false && b.code === "bad" && JSON.stringify(rows()) === before, "a record with " + c[0] + " is refused and nothing changes");
    });
    if (w.row) { w.row.opt = "zzz"; }
    ok(rows()[0] && rows()[0].opt === "b", "the returned row is a copy, not the stored row");
  });

  await group("once", function (ok) {
    const a = call("recordDecision", rec());
    const snap = JSON.stringify(rows());
    const b = call("recordDecision", rec({ opt: "a", seat: "p_owner", role: "owner" }));
    ok(a.ok === true && b.ok === true && b.existing === true && b.wrote === false, "a second write for the same card returns the first record");
    ok(rows().length === 1 && JSON.stringify(rows()) === snap, "and does not overwrite or duplicate it");
    ok(b.row && b.row.opt === "b" && b.row.seat === "p_h1", "the returned record is the one already stored");
    for (let i = 0; i < 5; i++) call("recordDecision", rec());
    ok(rows().length === 1, "five more writes still leave one record");
    call("recordDecision", rec({ id: "job_other" }));
    ok(rows().length === 2, "another card gets its own record");
  });

  await group("rollback", function (ok) {
    call("recordDecision", rec({ id: "job_keep1" }));
    call("recordDecision", rec({ id: "job_keep2", acct: "acct_b" }));
    const snap = JSON.stringify(rows());
    const w = call("recordDecision", rec({ id: "job_new" }));
    ok(w.wrote === true && rows().length === 3, "a record is written");
    const d = call("dropDecision", w);
    ok(d === true && JSON.stringify(rows()) === snap, "dropDecision takes out only that new row; the others stay byte-identical");
    const again = call("recordDecision", rec({ id: "job_keep1", opt: "a" }));
    const d2 = call("dropDecision", again);
    ok(again.existing === true && d2 === false && JSON.stringify(rows()) === snap, "a rollback of a write that returned an existing record removes nothing");
    ok(call("dropDecision", null) === false && JSON.stringify(rows()) === snap, "a rollback with nothing removes nothing");
  });

  await group("shape", function (ok) {
    const opts = function (n) { const o = []; for (let i = 0; i < n; i++) o.push({ id: "o" + i, label: "Option " + i }); return o; };
    const card = function (o) { return Object.assign({ q: "Which supplier?", options: opts(3), rec: "o1", why: "Why not" }, o || {}); };
    const v = function (c) { return call("validateDecisionCard", c); };
    [2, 3, 6].forEach(function (n) { ok(v(card({ options: opts(n), rec: "o1" })).ok === true, n + " options are accepted"); });
    const good = v(card({ q: "  Which supplier?  " }));
    ok(good.ok === true && good.card && good.card.q === "Which supplier?" && good.card.options.length === 3 && good.card.rec === "o1", "a valid card comes back cleaned");
    ok(v(card({ rec: "" })).ok === true && v(card({ rec: undefined, why: undefined })).ok === true, "an empty or missing rec is accepted");
    [["0 options", { options: [] }], ["1 option", { options: opts(1), rec: "" }], ["7 options", { options: opts(7) }], ["options not a list", { options: "a,b" }],
     ["an empty question", { q: "" }], ["a blank question", { q: "   " }], ["a question over 140", { q: "q".repeat(141) }], ["a question that is not text", { q: 5 }],
     ["duplicate option ids", { rec: "", options: [{ id: "a", label: "A" }, { id: "a", label: "B" }] }], ["an empty option id", { rec: "", options: [{ id: "", label: "A" }, { id: "b", label: "B" }] }],
     ["an empty label", { rec: "", options: [{ id: "a", label: " " }, { id: "b", label: "B" }] }], ["a label over 40", { rec: "", options: [{ id: "a", label: "L".repeat(41) }, { id: "b", label: "B" }] }],
     ["a rec that is not an option", { rec: "zz" }], ["a why over 120", { why: "w".repeat(121) }]].forEach(function (c) {
      const r = v(card(c[1]));
      ok(r.ok === false && r.code === "bad", c[0] + " is refused");
    });
    ok(v(card({ q: "q".repeat(140) })).ok === true && v(card({ why: "w".repeat(120), options: [{ id: "a", label: "L".repeat(40) }, { id: "b", label: "B" }], rec: "a" })).ok === true, "q 140, label 40 and why 120 are accepted");
    ok(v(null).ok === false && v([]).ok === false, "a missing card is refused");
    ok(rows().length === 0, "checking a card writes no record");
  });

  await group("cap", function (ok) {
    const refused = function (r) { return r && r.ok === false && r.code === "decisions-full" && r.error === LINE15; };
    const count = function (acct) { return rows().filter(function (r) { return r.acct === acct; }).length; };
    // 2,000 records per customer
    mem.decisions = fill("acct_a", 1999).concat(fill("acct_b", 3, "other-desk"));
    const w = call("recordDecision", rec({ id: "job_2000" }));
    ok(w.ok === true && count("acct_a") === 2000, "the 2,000th record of a customer is written");
    let snap = JSON.stringify(rows());
    ok(refused(call("recordDecision", rec({ id: "job_2001" }))) && JSON.stringify(rows()) === snap, "the 2,001st record is refused with line 15 and every record stays byte-identical");
    ok(refused(call("decisionCardRoom", "acct_a")), "a new decision card for that customer is refused too");
    ok(call("decisionCardRoom", "acct_b").ok === true, "another customer still has room");
    const wb = call("recordDecision", rec({ id: "job_b4", acct: "acct_b" }));
    ok(wb.ok === true, "another customer can still record");
    // 1 MB per customer
    mem.decisions = padTo(fill("acct_c", 400, "demo-desk", "c"), 1048576 - 2000).concat(fill("acct_b", 3, "other-desk"));
    ok(bytes(rows().filter(function (r) { return r.acct === "acct_c"; })) === 1048576 - 2000 && count("acct_c") < 2000, "a customer 2,000 bytes under 1 MB");
    ok(call("decisionCardRoom", "acct_c").ok === true, "a new card is allowed while under 1 MB");
    ok(call("recordDecision", rec({ id: "job_c_small", acct: "acct_c" })).ok === true, "a record that still fits under 1 MB is written");
    mem.decisions = padTo(fill("acct_c", 400, "demo-desk", "c"), 1048576 - 20).concat(fill("acct_b", 3, "other-desk"));
    snap = JSON.stringify(rows());
    ok(refused(call("recordDecision", rec({ id: "job_c_over", acct: "acct_c" }))) && JSON.stringify(rows()) === snap, "a record that would pass 1 MB for its customer is refused with line 15; nothing is dropped");
    ok(call("recordDecision", rec({ id: "job_b5", acct: "acct_b" })).ok === true, "another customer's small record still fits");
    mem.decisions = padTo(fill("acct_c", 400, "demo-desk", "c"), 1048576).concat(fill("acct_b", 3, "other-desk"));
    ok(bytes(rows().filter(function (r) { return r.acct === "acct_c"; })) === 1048576, "a customer at exactly 1 MB");
    ok(refused(call("decisionCardRoom", "acct_c")), "at exactly 1 MB a new card is refused with line 15");
    ok(call("decisionCardRoom", "acct_b").ok === true, "another customer still has room at 1 MB");
    // 4 MB total
    const four = function (target) {
      let all = [];
      for (let k = 0; k < 5; k++) all = all.concat(fill("acct_t" + k, 300, "demo-desk", "t" + k));
      return padTo(all, target);
    };
    mem.decisions = four(4194304 - 20);
    snap = JSON.stringify(rows());
    ok(refused(call("recordDecision", rec({ id: "job_t_new", acct: "acct_new" }))) && JSON.stringify(rows()) === snap, "a record that would pass 4 MB in total is refused with line 15; nothing is dropped");
    mem.decisions = four(4194304);
    ok(bytes(rows()) === 4194304, "the log is at exactly 4 MB");
    ok(refused(call("decisionCardRoom", "acct_new")), "at 4 MB total a new card for any customer is refused with line 15");
    snap = JSON.stringify(rows());
    ok(refused(call("recordDecision", rec({ id: "job_t_new2", acct: "acct_t1" }))) && JSON.stringify(rows()) === snap, "at 4 MB total a new record is refused and every record stays byte-identical");
    // the oldest row and other customers' rows are never dropped to make room
    mem.decisions = fill("acct_a", 2000).concat(fill("acct_b", 3, "other-desk"));
    const first = JSON.stringify(rows()[0]);
    const others = JSON.stringify(rows().filter(function (r) { return r.acct === "acct_b"; }));
    call("recordDecision", rec({ id: "job_full_again" }));
    ok(JSON.stringify(rows()[0]) === first && rows().length === 2003, "the oldest record is still there after a refusal");
    ok(JSON.stringify(rows().filter(function (r) { return r.acct === "acct_b"; })) === others, "another customer's records are still there after a refusal");
    const dup = call("recordDecision", rec({ id: "acct_a_5" }));
    ok(dup.ok === true && dup.existing === true && rows().length === 2003, "a card already recorded still gets its record back when full");
  });

  await group("rec", function (ok) {
    let seq = 0;
    const past = function (list, desk, acct, q) {
      return list.map(function (o) { seq += 1; return { id: "p_" + seq, desk: (lib.decisionDeskId ? lib.decisionDeskId(desk || "demo-desk") : ""), acct: acct || "acct_a", seat: "p_h1", role: "helper", at: "2026-12-01T00:00:00.000Z", q: q || "Which supplier?", opt: o, optLabel: o.toUpperCase(), rec: "", recLabel: "", match: null, why: "" }; });
    };
    const R = function (desk, q, acct) { return call("recommendDecision", desk || "demo-desk", q === undefined ? "Which supplier?" : q, acct); };
    const none = function (r) { return r && r.rec === "" && r.why === LINE3 && r.recFrom === null; };
    const some = function (r, o, n, of) { return r && r.rec === o && r.why === LINE2(n, of) && r.recFrom && r.recFrom.n === n && r.recFrom.of === of; };
    mem.decisions = [];
    ok(none(R()), "0 past records: no recommendation (line 3)");
    mem.decisions = past(["a"]);
    ok(none(R()), "1 past record: no recommendation (line 3)");
    mem.decisions = past(["a", "a"]);
    ok(none(R()), "2 past records: no recommendation (line 3)");
    mem.decisions = past(["a", "a", "b"]);
    ok(some(R(), "a", 2, 3), "2 of 3: recommend a with line 2");
    mem.decisions = past(["b", "a", "b", "b"]);
    ok(some(R(), "b", 3, 4), "3 of 4: recommend b with line 2");
    mem.decisions = past(["a", "a", "b", "b"]);
    ok(none(R()), "2 of 4 (exactly half): no recommendation");
    mem.decisions = past(["a", "b", "c"]);
    ok(none(R()), "1/1/1 of 3: no recommendation");
    mem.decisions = past(["a", "a", "a", "b", "b", "c"]);
    ok(none(R()), "3 of 6 (exactly half): no recommendation");
    mem.decisions = past(["a", "a", "a", "a", "b", "c", "c"]);
    ok(some(R(), "a", 4, 7), "4 of 7: recommend a");
    mem.decisions = past(["a", "a", "b"], "demo-desk", "acct_a", "  Which   SUPPLIER? ").concat(past(["a"], "demo-desk", "acct_a", "which supplier?"));
    ok(some(R("demo-desk", "WHICH supplier?"), "a", 3, 4), "questions match trimmed, lower case, spaces squeezed");
    ok(none(R("demo-desk", "Which vendor?")), "a different question does not count");
    mem.decisions = past(["a", "a"], "demo-desk").concat(past(["a", "a", "a", "a", "a"], "other-desk"));
    ok(none(R()), "another desk's records never count");
    mem.decisions = past(["a", "a"], "demo-desk", "acct_a").concat(past(["a", "a", "a"], "demo-desk", "acct_b"));
    ok(none(R("demo-desk", undefined, "acct_a")), "the same desk id under another account never counts when the account is given");
    mem.decisions = past(["b", "b", "b"], "demo-desk", "acct_a");
    const snap = JSON.stringify(rows());
    R();
    ok(JSON.stringify(rows()) === snap, "recommending changes no record");
    // Option ids named like Object.prototype members are allowed ids and count like any other id.
    ["__proto__", "constructor", "hasOwnProperty", "toString", "valueOf"].forEach(function (pid) {
      mem.decisions = past([pid, pid, pid, "a"]);
      ok(some(R(), pid, 3, 4), "3 of 4 picked " + pid + ": recommend " + pid + " with line 2");
      mem.decisions = past([pid, pid, pid]);
      ok(some(R(), pid, 3, 3), "3 of 3 picked " + pid + ": recommend " + pid + " with line 2");
      mem.decisions = past([pid, pid, "a", "a"]);
      ok(none(R()), "2 of 4 picked " + pid + " (exactly half): no recommendation");
      mem.decisions = past([pid, pid]);
      ok(none(R()), "2 picked " + pid + ": no recommendation (fewer than 3 records)");
      const v = call("validateDecisionCard", { q: "Which supplier?", options: [{ id: pid, label: "P" }, { id: "a", label: "A" }], rec: pid, why: "" });
      ok(v && v.ok === true && v.card && v.card.rec === pid, "the card shape check accepts option id " + pid);
    });
    mem.decisions = past(["__proto__", "__proto__", "constructor", "constructor"]);
    ok(none(R()), "__proto__ and constructor 2 v 2 of 4: no recommendation");
    mem.decisions = past(["__proto__", "__proto__", "__proto__"], "demo-desk").concat(past(["a", "a", "a"], "other-desk"));
    ok(some(R(), "__proto__", 3, 3), "__proto__ picks on this desk are recommended");
    ok(some(R("other-desk"), "a", 3, 3), "another desk that picked a 3 of 3 recommends a, not this desk's __proto__");
  });

  await group("words", function (ok) {
    mem.decisions = fill("acct_a", 2000);
    const r = call("recordDecision", rec({ id: "job_w" }));
    ok(r && r.error === LINE15, "line 15 is word for word");
    const c = call("decisionCardRoom", "acct_a");
    ok(c && c.error === LINE15, "line 15 is word for word for a new card");
    mem.decisions = [];
    const n = call("recommendDecision", "demo-desk", "Which supplier?");
    ok(n && n.why === LINE3, "line 3 is word for word");
    mem.decisions = ["a", "a", "b"].map(function (o, i) { return { id: "w" + i, desk: lib.decisionDeskId ? lib.decisionDeskId("demo-desk") : "", acct: "acct_a", seat: "s", role: "helper", at: "2026-12-01T00:00:00.000Z", q: "Which supplier?", opt: o, optLabel: o, rec: "", recLabel: "", match: null, why: "" }; });
    const y = call("recommendDecision", "demo-desk", "Which supplier?");
    ok(y && y.why === "Why: this desk picked it 2 of the last 3 times.", "line 2 is word for word");
  });

  try { fs.unlinkSync(store); } catch (e) { /* none */ }
  if (failed) { console.error("check-decision-cards: " + failed + " failed"); process.exitCode = 1; } else console.log("check-decision-cards: ok");
}

const MUTS = [
  { name: "payload omits decisions", groups: ["store"], from: "    decisions: Array.isArray(mem.decisions) ? mem.decisions : [],\n    migrations: mem.migrations", to: "    migrations: mem.migrations" },
  { name: "applyStore drops decisions", groups: ["store"], from: "  mem.decisions = next.decisions;\n", to: "" },
  { name: "shape drops decisions", groups: ["store"], from: "    decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],\n    migrations: parsed.migrations", to: "    migrations: parsed.migrations" },
  { name: "raw desk slug stored instead of scrambled desk id", groups: ["desk"], from: "  return \"d\" + crypto.createHash(\"sha256\").update(\"aia-desk:\" + s).digest(\"hex\").slice(0, 16);\n}\n\nfunction decisionRows", to: "  return s;\n}\n\nfunction decisionRows" },
  { name: "write-once disabled (duplicate)", groups: ["cap", "once", "rollback"], from: "  if (old) return { ok: true, row: Object.assign({}, old), wrote: false, existing: true };\n", to: "" },
  { name: "write-once overwrites the first record", groups: ["once", "rollback"], from: "  if (old) return { ok: true, row: Object.assign({}, old), wrote: false, existing: true };", to: "  if (old) { Object.assign(old, row); return { ok: true, row: Object.assign({}, old), wrote: false, existing: true }; }" },
  { name: "match is inverted", groups: ["record"], from: "match: r ? opt.trim() === r : null,", to: "match: r ? opt.trim() !== r : null," },
  { name: "match is false instead of null with no recommendation", groups: ["record"], from: "match: r ? opt.trim() === r : null,", to: "match: r ? opt.trim() === r : false," },
  { name: "rollback removes nothing", groups: ["rollback"], from: "  rows.splice(i, 1);\n  return true;\n}\n\nfunction decisionNormQ", to: "  return true;\n}\n\nfunction decisionNormQ" },
  { name: "rollback also removes a record that already existed", groups: ["rollback"], from: "  if (!written || written.wrote !== true || !written.row) return false;\n  const rows = decisionRows();\n  const i = rows.findIndex", to: "  if (!written || !written.row) return false;\n  const rows = decisionRows();\n  const i = rows.findIndex" },
  { name: "card shape accepts 1 option", groups: ["shape"], from: "card.options.length < DECISION_LIMITS.optMin", to: "card.options.length < 1" },
  { name: "card shape accepts 7 options", groups: ["shape"], from: "card.options.length > DECISION_LIMITS.optMax", to: "card.options.length > 7" },
  { name: "card shape accepts an empty question", groups: ["shape"], from: "  if (!q || q.length > DECISION_LIMITS.qMax) return bad(\"q\");", to: "  if (q.length > DECISION_LIMITS.qMax) return bad(\"q\");" },
  { name: "card shape accepts a rec outside the options", groups: ["shape"], from: "(rec !== \"\" && ids.indexOf(rec) < 0)", to: "false" },
  { name: "card shape accepts duplicate option ids", groups: ["shape"], from: " || ids.indexOf(id) >= 0)", to: ")" },
  { name: "card shape accepts a label over 40", groups: ["shape"], from: "label.length > DECISION_LIMITS.labelMax ||", to: "" },
  { name: "card shape accepts a why over 120", groups: ["shape"], from: "why.length > DECISION_LIMITS.whyMax) return bad(\"why\");", to: "false) return bad(\"why\");" },
  { name: "cap drops the oldest row", groups: ["cap", "words"], from: "  const cap = decisionCapCheck(row.acct, row);\n  if (!cap.ok) return cap;", to: "  let cap = decisionCapCheck(row.acct, row);\n  if (!cap.ok) { rows.shift(); cap = decisionCapCheck(row.acct, row); if (!cap.ok) return cap; }" },
  { name: "cap drops another customer's row", groups: ["cap"], from: "  const cap = decisionCapCheck(row.acct, row);\n  if (!cap.ok) return cap;", to: "  let cap = decisionCapCheck(row.acct, row);\n  if (!cap.ok) { const j = rows.findIndex((r) => r && r.acct !== row.acct); if (j >= 0) rows.splice(j, 1); cap = decisionCapCheck(row.acct, row); if (!cap.ok) return cap; }" },
  { name: "cap raised: per-customer count", groups: ["api", "cap", "words"], from: "  acctMax: 2000,\n", to: "  acctMax: 2001,\n" },
  { name: "cap raised: per-customer bytes", groups: ["api", "cap"], from: "  acctBytes: 1024 * 1024,\n", to: "  acctBytes: 1024 * 1024 + 4096,\n" },
  { name: "cap raised: total 4 MB", groups: ["api", "cap"], from: "  totalBytes: 4 * 1024 * 1024,\n", to: "  totalBytes: 4 * 1024 * 1024 + 4096,\n" },
  { name: "per-customer byte cap not applied", groups: ["cap"], from: "  if (over(decisionBytes(mine.concat(add)), DECISION_LIMITS.acctBytes)) return full;\n", to: "" },
  { name: "total 4 MB cap not applied", groups: ["cap"], from: "  if (over(decisionBytes(rows.concat(add)), DECISION_LIMITS.totalBytes)) return full;\n", to: "" },
  { name: "wrong line 15 wording", groups: ["cap", "words"], from: "const DECISION_FULL_LINE = \"The decision log is full. Nothing was saved.\";", to: "const DECISION_FULL_LINE = \"The decision log is full.\";" },
  { name: "wrong line 2 wording", groups: ["rec", "words"], from: "why: \"Why: this desk picked it \" + n + \" of the last \" + of + \" times.\"", to: "why: \"Why: this desk picked it \" + n + \" of \" + of + \" times.\"" },
  { name: "wrong line 3 wording", groups: ["rec", "words"], from: "const DECISION_WHY_NONE = \"No recommendation yet.\";", to: "const DECISION_WHY_NONE = \"No recommendation.\";" },
  { name: "recommendation counts other desks", groups: ["rec"], from: "r.desk === d && (!useAcct", to: "(!useAcct" },
  { name: "recommendation counts other accounts", groups: ["rec"], from: "(!useAcct || String(r.acct) === String(acct))", to: "true" },
  { name: "recommendation recommends with 1 record", groups: ["rec"], from: "  recMin: 3\n", to: "  recMin: 1\n" },
  { name: "recommendation recommends with 2 records", groups: ["rec"], from: "  recMin: 3\n", to: "  recMin: 2\n" },
  { name: "recommendation recommends at exactly 50%", groups: ["rec"], from: "  if (!(n * 2 > of)) return none;", to: "  if (!(n * 2 >= of)) return none;" },
  { name: "recommendation counts picks in a plain object (prototype-named option ids)", groups: ["rec"], from: "  const counts = new Map();\n  mine.forEach((r) => { const o = String(r.opt); counts.set(o, (counts.get(o) || 0) + 1); });\n  let best = \"\";\n  let n = 0;\n  counts.forEach((c, o) => { if (c > n) { n = c; best = o; } });", to: "  const counts = {};\n  mine.forEach((r) => { const o = String(r.opt); counts[o] = (counts[o] || 0) + 1; });\n  let best = \"\";\n  let n = 0;\n  Object.keys(counts).forEach((o) => { if (counts[o] > n) { n = counts[o]; best = o; } });" },
  { name: "recommendation does not normalize the question", groups: ["rec"], from: "  return String(q == null ? \"\" : q).trim().toLowerCase().replace(/\\s+/g, \" \");\n}", to: "  return String(q == null ? \"\" : q);\n}" }
];

function applyMutant(dir, m) {
  const full = path.join(dir, J);
  const src = fs.readFileSync(full, "utf8");
  if (src.indexOf(m.from) < 0) return "anchor missing: " + m.name;
  if (src.indexOf(m.from) !== src.lastIndexOf(m.from)) return "anchor not unique: " + m.name;
  if (m.from === m.to) return "mutant changes nothing: " + m.name;
  fs.writeFileSync(full, src.split(m.from).join(m.to));
  return "";
}
function runCopy(dir, args) {
  return spawnSync(process.execPath, [path.join(dir, "scripts/check-decision-cards.js")].concat(args), {
    cwd: dir, encoding: "utf8", timeout: 240000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir(), TMPDIR: os.tmpdir() }
  });
}

async function mutants() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aia-decisions-mut-"));
  const dir = path.join(tmp, "repo");
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.cpSync(path.join(root, "api"), path.join(dir, "api"), { recursive: true });
  ["_env-guard.js", "check-decision-cards.js"].forEach(function (f) { fs.copyFileSync(path.join(root, "scripts", f), path.join(dir, "scripts", f)); });
  const snap = fs.readFileSync(path.join(dir, J), "utf8");
  const restore = function () { fs.writeFileSync(path.join(dir, J), snap); };
  let caught = 0, exact = 0, drops = 0;
  try {
    const control = runCopy(dir, []);
    if (control.status === 0) pass("control: the unmodified copy passes"); else fail("control: the unmodified copy failed: " + String((control.stderr || "").split("\n").find(function (l) { return l.indexOf("FAIL") === 0; }) || control.stderr).slice(0, 300));
    if (failed) return;
    for (let i = 0; i < MUTS.length; i++) {
      const m = MUTS[i];
      restore();
      const why = applyMutant(dir, m);
      if (why) { fail(why); continue; }
      const r = runCopy(dir, ["--report"]);
      const d = runCopy(dir, ["--drop=" + m.groups.join(",")]);
      restore();
      const text = (r.stdout || "") + "\n" + (r.stderr || "");
      const got = Array.from(new Set(text.split("\n").filter(function (l) { return l.indexOf("GROUPFAIL ") === 0; }).map(function (l) { return l.slice(10).trim(); }))).sort().join(",");
      const want = m.groups.slice().sort().join(",");
      if (r.status) { caught += 1; pass("mutant caught: " + m.name + " [" + got + "]"); } else fail("mutant survived: " + m.name);
      if (r.status && got === want) exact += 1; else if (r.status) fail("mutant " + m.name + " caught by [" + got + "], declared [" + want + "]");
      if (!d.status) { drops += 1; pass("drop " + want + " lets " + m.name + " survive"); } else fail("drop " + want + " still catches " + m.name);
    }
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* none */ }
  }
  pass("mutants: " + caught + "/" + MUTS.length + " caught, " + exact + " by exactly their groups, " + drops + " drop proofs");
  console.log("check-decision-cards: mutants " + caught + "/" + MUTS.length + " caught, " + exact + " exact, " + drops + " drop proofs");
  if (failed) process.exitCode = 1;
}

async function main() {
  try {
    if (MUTANTS_MODE) await mutants();
    else await behavior();
  } catch (e) {
    failed += 1;
    console.error("FAIL " + (e && e.stack || e));
  }
  if (MUTANTS_MODE && failed) { console.error("check-decision-cards: mutants " + failed + " failed"); process.exitCode = 1; }
}
main().then(function () { process.exit(process.exitCode || 0); });
