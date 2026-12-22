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


  // ---- Slice D2: "decide-card" and "decide" on /api/jobs ----
  const auth = require("../api/auth");
  const jobsH = require("../api/jobs");
  function mockRes() {
    return { headers: {}, statusCode: 200, body: null,
      setHeader(k, v) { this.headers[k] = v; }, getHeader(k) { return this.headers[k]; },
      status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; },
      send(b) { this.body = b; return this; }, end(b) { if (b !== undefined && this.body == null) this.body = b; return this; } };
  }
  async function post(handler, headers, body) {
    const res = mockRes();
    await handler({ method: "POST", headers: headers || {}, body: body || {}, query: {}, url: "/api/jobs" }, res);
    return { status: res.statusCode, body: res.body || {} };
  }
  async function get(headers, query) {
    const res = mockRes();
    await jobsH({ method: "GET", headers: headers || {}, body: {}, query: query || {}, url: "/api/jobs" }, res);
    return { status: res.statusCode, body: res.body || {} };
  }
  const wsOf = function (slug) { return (mem.workspaces || []).find(function (w) { return w && w.slug === slug; }); };
  const pinHdr = function (slug, pin) { return { "x-workspace": slug, "x-pin": pin }; };
  const desks = {};
  async function openDesk(slug) {
    const pin = "4821";
    const o = await post(auth, { "x-workspace": slug }, { action: "open", slug: slug, biz: "Desk " + slug, name: "Owner", pin: pin });
    if (o.status !== 201) throw new Error("open " + slug + " got " + o.status + " " + JSON.stringify(o.body));
    desks[slug] = { owner: pinHdr(slug, pin), acct: String(wsOf(slug).accountId || "") };
    return desks[slug];
  }
  function addSeat(slug, seat, pin) {
    wsOf(slug).people.push(Object.assign({ pin: lib.hashPin(pin), createdAt: "2026-12-01T00:00:00.000Z" }, seat));
    return pinHdr(slug, pin);
  }
  const OPTS = [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }];
  const mkCard = function (h, o) { return post(jobsH, h, Object.assign({ action: "decide-card", q: "Which supplier?", options: OPTS }, o || {})); };
  const pickOn = function (h, id, opt) { return post(jobsH, h, { action: "decide", id: id, opt: opt }); };
  const jobOf = function (id) { return (mem.jobs || []).find(function (j) { return j && j.id === id; }) || null; };
  const decOf = function (id) { const j = jobOf(id); return j && j.custom && j.custom.decide; };
  const recsFor = function (id) { return rows().filter(function (r) { return r && r.id === id; }); };
  const trailsFor = function (id) { return (mem.moves || []).filter(function (m) { return m && m.id === id && m.to === "decide"; }); };
  const decisionBytesOk = function (list) { return bytes(list); };
  const state = function () { return JSON.stringify({ jobs: mem.jobs, decisions: mem.decisions, moves: mem.moves, money: mem.money, audit: mem.audit }); };
  const cardId = function (r) { return r && r.body && r.body.job && r.body.job.id; };
  const LINE5 = function (label) { return "Saved. You picked " + label + "."; };
  const LINE14 = "This card was already answered.";
  const pastFor = function (slug, acct, picks, q) {
    return picks.map(function (o, i) { return { id: "past_" + slug + "_" + acct + "_" + i + "_" + Math.random().toString(36).slice(2, 6), desk: scramble(slug), acct: acct, seat: "p_h1", role: "helper", at: "2026-12-01T00:00:00.000Z", q: q || "Which supplier?", opt: o, optLabel: o.toUpperCase(), rec: "", recLabel: "", match: null, why: "" }; });
  };
  async function d2setup() {
    await openDesk("dec-a");
    await openDesk("dec-b");
    const A = desks["dec-a"];
    A.helper = addSeat("dec-a", { id: "p_help", name: "Helper", role: "helper", kind: "helper", status: "approved" }, "1111");
    A.staff = addSeat("dec-a", { id: "p_staff", name: "Staff", role: "employee", kind: "staff", status: "approved" }, "2222");
    A.ai = addSeat("dec-a", { id: "ai_one", name: "Desk AI", role: "agent", kind: "agent", deskAi: true, status: "approved" }, "3333");
    A.ownerai = addSeat("dec-a", { id: "ai_owner", name: "Owner AI", role: "owner", kind: "agent", deskAi: true, status: "approved" }, "7777");
    A.waiting = addSeat("dec-a", { id: "p_wait", name: "Waiting", role: "helper", kind: "helper", status: "pending" }, "4444");
    A.denied = addSeat("dec-a", { id: "p_deny", name: "Denied", role: "helper", kind: "helper", status: "denied" }, "5555");
    A.stranger = { "x-workspace": "dec-a" };
    A.wrongpin = pinHdr("dec-a", "0000");
    desks["dec-b"].helper = addSeat("dec-b", { id: "p_bhelp", name: "B helper", role: "helper", kind: "helper", status: "approved" }, "6666");
  }
  async function d2group(name, fn) {
    if (DROPPED[name]) return;
    mem.decisions = [];
    try { await fn(function (cond, msg) { check(name, cond, msg); }); } catch (e) { fail(name + " threw: " + (e && e.stack || e), name); }
  }
  await d2setup();
  const A = desks["dec-a"], B = desks["dec-b"];

  await d2group("card", async function (ok) {
    const jobsSrc = fs.readFileSync(path.join(root, "api/jobs.js"), "utf8");
    ok(jobsSrc.indexOf('action === "decide-card"') >= 0 && jobsSrc.indexOf('action === "decide"') >= 0, "api/jobs.js has the decide-card and decide actions");
    const before = (mem.jobs || []).length;
    const r = await mkCard(A.owner);
    const id = cardId(r);
    const d = id && decOf(id);
    ok(r.status === 201 && !!d, "the owner makes a decision card (201): " + r.status);
    ok(!!d && jobOf(id).status === "waiting", "the new decision card is waiting");
    ok(!!d && d.pick === null, "no auto-pick: a new card has pick null");
    ok(!!d && d.q === "Which supplier?" && JSON.stringify(d.options) === JSON.stringify(OPTS), "the card stores the question and the options in the owner's order");
    ok(!!d && d.rec === "" && d.why === LINE3 && d.recFrom === null, "with no past decisions: rec empty, line 3, recFrom null");
    ok(!!d && d.by === "p_owner" && typeof d.at === "string", "the card records the owner seat that made it");
    ok(rows().length === 0, "making a card writes no decision record");
    ok((mem.jobs || []).length === before + 1, "making a card adds exactly one card");
    const refusedBy = [["a helper seat", A.helper], ["a staff seat", A.staff], ["a Desk AI", A.ai], ["a Desk AI with the owner role", A.ownerai], ["a stranger", A.stranger], ["a wrong code", A.wrongpin], ["a waiting seat", A.waiting], ["a denied seat", A.denied]];
    for (let i = 0; i < refusedBy.length; i++) {
      const snap = state();
      const x = await mkCard(refusedBy[i][1]);
      ok(x.status >= 400 && x.status < 500 && state() === snap, refusedBy[i][0] + " cannot make a decision card (" + x.status + ") and nothing is written");
    }
    const bad = [
      ["1 option", { options: [{ id: "a", label: "Alpha" }] }],
      ["7 options", { options: [1, 2, 3, 4, 5, 6, 7].map(function (n) { return { id: "o" + n, label: "O" + n }; }) }],
      ["an empty question", { q: "   " }],
      ["a question over 140", { q: "q".repeat(141) }],
      ["duplicate option ids", { options: [{ id: "a", label: "Alpha" }, { id: "a", label: "Again" }] }],
      ["a label over 40", { options: [{ id: "a", label: "x".repeat(41) }, { id: "b", label: "Beta" }] }]
    ];
    for (let i = 0; i < bad.length; i++) {
      const snap = state();
      const x = await mkCard(A.owner, bad[i][1]);
      ok(x.status === 400 && state() === snap, "decide-card refuses " + bad[i][0] + " (400) and writes nothing");
    }
    const nested = await post(jobsH, A.owner, { action: "decide-card", decide: { q: "Nested?", options: OPTS } });
    ok(nested.status === 201 && !!decOf(cardId(nested)), "decide-card accepts the card under decide");
  });

  await d2group("rec", async function (ok) {
    mem.decisions = pastFor("dec-a", A.acct, ["a", "a", "b"]);
    let r = await mkCard(A.owner);
    let d = decOf(cardId(r));
    ok(!!d && d.rec === "a" && d.why === LINE2(2, 3) && d.recFrom && d.recFrom.n === 2 && d.recFrom.of === 3, "2 of 3 past picks of a: the card stores rec a, line 2, recFrom {2,3}");
    ok(!!d && d.pick === null, "a recommendation never sets pick");
    const id = cardId(r);
    mem.decisions = pastFor("dec-a", A.acct, ["b", "b", "b"]);
    const g = await get(A.owner);
    const shown = ((g.body && g.body.jobs) || []).find(function (j) { return j && j.id === id; });
    ok(!!shown && shown.custom && shown.custom.decide && shown.custom.decide.rec === "a", "reading the queue does not recompute the stored recommendation");
    ok(decOf(id).rec === "a", "the stored recommendation stays as saved");
    const p = await pickOn(A.helper, id, "b");
    ok(p.status === 200 && decOf(id).rec === "a" && recsFor(id).length === 1 && recsFor(id)[0].rec === "a", "picking does not recompute the recommendation; the record keeps the saved rec");
    ok(recsFor(id).length === 1 && recsFor(id)[0].match === false, "match is false when the pick differs from the saved recommendation");
  });

  await d2group("clientrec", async function (ok) {
    let r = await mkCard(A.owner, { rec: "b", why: "Owner says so", recFrom: { n: 9, of: 9 } });
    let d = decOf(cardId(r));
    ok(r.status === 201 && !!d && d.rec === "" && d.why === LINE3 && d.recFrom === null, "client-supplied rec, why and recFrom are ignored when there is no past majority");
    r = await mkCard(A.owner, { decide: { q: "Which supplier?", options: OPTS, rec: "b", why: "Typed" } });
    d = decOf(cardId(r));
    ok(r.status === 201 && !!d && d.rec === "" && d.why === LINE3, "client-supplied rec and why under decide are ignored");
    mem.decisions = pastFor("dec-a", A.acct, ["a", "a", "a"]);
    r = await mkCard(A.owner, { rec: "b", why: "Owner says so" });
    d = decOf(cardId(r));
    ok(!!d && d.rec === "a" && d.why === LINE2(3, 3), "the server's own recommendation wins over a client-supplied rec");
    r = await mkCard(A.owner, { rec: "zz-not-an-option" });
    ok(r.status === 201, "a client rec outside the options does not refuse the card (it is ignored)");
  });

  await d2group("acct", async function (ok) {
    // A desk name reused by another account: the old account's records sit under the same scrambled desk id.
    mem.decisions = pastFor("dec-a", "acct_old_customer", ["b", "b", "b"]);
    let r = await mkCard(A.owner);
    let d = decOf(cardId(r));
    ok(!!d && d.rec === "" && d.why === LINE3 && d.recFrom === null, "another account's records for the same desk name never count (acct is passed)");
    mem.decisions = pastFor("dec-a", "acct_old_customer", ["b", "b", "b"]).concat(pastFor("dec-a", A.acct, ["a", "a", "a"]));
    r = await mkCard(A.owner);
    d = decOf(cardId(r));
    ok(!!d && d.rec === "a" && d.recFrom && d.recFrom.of === 3, "only this account's records for this desk count");
    mem.decisions = pastFor("dec-b", B.acct, ["b", "b", "b"]);
    r = await mkCard(A.owner);
    d = decOf(cardId(r));
    ok(!!d && d.rec === "", "another desk's records never count");
  });

  await d2group("fallback", async function (ok) {
    mem.decisions = pastFor("dec-a", A.acct, ["c", "c", "c"]);
    const r = await mkCard(A.owner);
    const d = decOf(cardId(r));
    ok(!!d && d.rec === "" && d.why === LINE3 && d.recFrom === null, "a past winner that is not one of this card's options falls back to no recommendation, line 3, recFrom null");
    mem.decisions = pastFor("dec-a", A.acct, ["__proto__", "__proto__", "__proto__"]);
    const r2 = await mkCard(A.owner, { options: [{ id: "__proto__", label: "Proto" }, { id: "a", label: "Alpha" }] });
    const d2 = decOf(cardId(r2));
    ok(!!d2 && d2.rec === "__proto__", "a prototype-named past winner that is on the card is recommended");
    const r3 = await mkCard(A.owner);
    ok(decOf(cardId(r3)) && decOf(cardId(r3)).rec === "", "a prototype-named past winner not on the card falls back to no recommendation");
  });

  await d2group("full", async function (ok) {
    mem.decisions = fill(A.acct, 2000);
    let snap = state();
    let r = await mkCard(A.owner);
    ok(r.status === 409 && r.body.error === LINE15 && state() === snap, "decide-card at the log cap is refused with line 15 and writes nothing");
    mem.decisions = [];
    const c = await mkCard(A.owner);
    const id = cardId(c);
    mem.decisions = fill(A.acct, 2000);
    snap = state();
    r = await pickOn(A.helper, id, "a");
    ok(r.status === 409 && r.body.error === LINE15 && state() === snap, "decide at the log cap is refused with line 15 and writes nothing");
    ok(decOf(id) && decOf(id).pick === null, "the card stays unanswered when the log is full");
    mem.decisions = fill(B.acct, 2000);
    r = await pickOn(A.helper, id, "a");
    ok(r.status === 200, "another customer's full log does not block this customer's pick");
    mem.decisions = [];
    const cByte = await mkCard(A.owner); const idByte = cardId(cByte);
    mem.decisions = padTo(fill(A.acct, 400), 1024 * 1024 - 40);
    ok(decisionBytesOk(mem.decisions) < 1024 * 1024, "byte-cap fixture is just under 1 MB (" + decisionBytesOk(mem.decisions) + ")");
    snap = state();
    r = await pickOn(A.helper, idByte, "a");
    ok(r.status === 409 && r.body.error === LINE15 && state() === snap && decOf(idByte).pick === null, "decide when the next record would pass 1 MB for this customer is refused with line 15 and writes nothing (" + r.status + ")");
  });

  await d2group("pick", async function (ok) {
    let c = await mkCard(A.owner);
    let id = cardId(c);
    const money0 = JSON.stringify(mem.money || []);
    let r = await pickOn(A.helper, id, "b");
    ok(r.status === 200 && r.body.message === LINE5("Beta"), "an open helper seat on the desk picks (200) with line 5: " + r.status + " " + JSON.stringify(r.body.message));
    const d = decOf(id);
    ok(!!d && d.pick && d.pick.opt === "b" && d.pick.seat === "p_help" && d.pick.role === "helper", "the card keeps its own pick with the seat id and role");
    ok(!!d && d.pick && d.pick.match === null, "match is null when there was no recommendation");
    const rec = recsFor(id);
    ok(rec.length === 1 && rec[0].desk === scramble("dec-a") && rec[0].acct === A.acct && rec[0].seat === "p_help" && rec[0].role === "helper" && rec[0].opt === "b" && rec[0].optLabel === "Beta", "one decision record is written with the scrambled desk, account, seat, role and option");
    ok(rec.length === 1 && JSON.stringify(Object.keys(rec[0])) === JSON.stringify(KEYS), "the record has exactly the 13 keys");
    ok(jobOf(id).status === "waiting", "picking does not change the card status (Yes, Stop and Kill stay human)");
    ok(JSON.stringify(mem.money || []) === money0 && jobOf(id).charged !== true, "picking writes no money and charges nothing");
    const tr = trailsFor(id);
    ok(tr.length === 1 && tr[0].who === "helper" && tr[0].did === "edit" && tr[0].kind === "card" && tr[0].from === "desk:" + scramble("dec-a") && tr[0].to === "decide", "one #639 trail line {who: helper, did: edit, kind: card, from: desk:<scrambled>, to: decide}");
    ok(JSON.stringify(mem.moves || []).indexOf("dec-a") < 0, "the trail never carries the raw desk name");
    c = await mkCard(A.owner); id = cardId(c);
    r = await pickOn(A.owner, id, "a");
    ok(r.status === 200 && r.body.message === LINE5("Alpha") && trailsFor(id).length === 1 && trailsFor(id)[0].who === "owner", "the owner picks with line 5 and a trail line who owner");
    c = await mkCard(A.owner); id = cardId(c);
    r = await pickOn(A.staff, id, "a");
    ok(r.status === 200 && recsFor(id).length === 1 && trailsFor(id).length === 1, "an open staff seat picks");
    const refusedBy = [["a Desk AI", A.ai], ["a Desk AI with the owner role", A.ownerai], ["a stranger", A.stranger], ["a wrong code", A.wrongpin], ["a waiting seat", A.waiting], ["a denied seat", A.denied], ["another account's owner", B.owner], ["another account's helper", B.helper]];
    for (let i = 0; i < refusedBy.length; i++) {
      c = await mkCard(A.owner); id = cardId(c);
      const snap = state();
      r = await pickOn(refusedBy[i][1], id, "a");
      ok(r.status >= 400 && r.status < 500 && state() === snap && decOf(id).pick === null, refusedBy[i][0] + " cannot pick (" + r.status + ") and nothing is written");
    }
    c = await mkCard(A.owner); id = cardId(c);
    const snap = state();
    r = await pickOn(A.helper, id, "zz");
    ok(r.status === 400 && state() === snap, "an option that is not on the card is refused and writes nothing");
    r = await pickOn(A.helper, id, "");
    ok(r.status === 400 && state() === snap, "no option is refused and writes nothing");
    r = await post(jobsH, A.helper, { action: "decide", id: "job_missing", opt: "a" });
    ok(r.status === 404, "a missing card is 404");
    mem.jobs.unshift({ id: "job_plain", workspace: "dec-a", title: "Plain", status: "waiting", createdAt: new Date().toISOString() });
    r = await pickOn(A.helper, "job_plain", "a");
    ok(r.status === 404 && recsFor("job_plain").length === 0, "a card that is not a decision card is refused");
  });

  await d2group("once", async function (ok) {
    let c = await mkCard(A.owner); let id = cardId(c);
    await pickOn(A.helper, id, "a");
    let snap = state();
    let r = await pickOn(A.owner, id, "b");
    ok(r.status === 409 && r.body.error === LINE14 && state() === snap, "a second tap is 409 with line 14 and writes nothing");
    ok(decOf(id).pick.opt === "a" && recsFor(id).length === 1, "the first answer stays");
    for (const st of ["shipped", "killed"]) {
      c = await mkCard(A.owner); id = cardId(c);
      jobOf(id).status = st;
      snap = state();
      r = await pickOn(A.helper, id, "a");
      ok(r.status === 409 && r.body.error === LINE14 && state() === snap, "a " + st + " decision card is 409 with line 14 and writes nothing");
    }
    c = await mkCard(A.owner); id = cardId(c);
    mem.decisions.push({ id: id, desk: scramble("dec-a"), acct: A.acct, seat: "p_help", role: "helper", at: "2026-12-01T00:00:00.000Z", q: "Which supplier?", opt: "a", optLabel: "Alpha", rec: "", recLabel: "", match: null, why: "" });
    snap = state();
    r = await pickOn(A.helper, id, "b");
    ok(r.status === 409 && r.body.error === LINE14 && state() === snap, "a card that already has a record is 409 with line 14 and writes nothing");
    c = await mkCard(A.owner); id = cardId(c);
    const rs = await Promise.all([pickOn(A.helper, id, "a"), pickOn(A.owner, id, "b"), pickOn(A.staff, id, "a"), pickOn(A.helper, id, "b"), pickOn(A.owner, id, "a")]);
    const wins = rs.filter(function (x) { return x.status === 200; });
    const lost = rs.filter(function (x) { return x.status === 409 && x.body.error === LINE14; });
    ok(wins.length === 1 && lost.length === 4, "5 parallel taps: exactly one 200 and four 409 with line 14 (" + rs.map(function (x) { return x.status; }).join(",") + ")");
    ok(recsFor(id).length === 1 && trailsFor(id).length === 1, "5 parallel taps write exactly one record and one trail line");
    ok(wins.length === 1 && decOf(id).pick && recsFor(id)[0] && decOf(id).pick.opt === recsFor(id)[0].opt, "the card pick and the record agree after parallel taps");
    r = await pickOn(A.helper, id, "a");
    ok(r.status === 409 && r.body.error === LINE14, "after parallel taps the card stays answered");
  });

  await d2group("save", async function (ok) {
    const store = process.env.AIA_STORE_PATH;
    const blockStore = function () { try { fs.unlinkSync(store); } catch (e) {} fs.mkdirSync(store, { recursive: true }); };
    const freeStore = function () { try { fs.rmdirSync(store); } catch (e) {} };
    let c = await mkCard(A.owner); let id = cardId(c);
    let snap = state();
    const jobsN = mem.jobs.length;
    blockStore();
    let r;
    try { r = await pickOn(A.helper, id, "b"); } finally { freeStore(); }
    ok(r.status === 503, "a failed save on decide answers 503 (" + r.status + ")");
    ok(state() === snap, "a failed save rolls back the pick, the decision record and the trail line");
    ok(decOf(id) && decOf(id).pick === null && recsFor(id).length === 0 && trailsFor(id).length === 0, "nothing of the failed pick is left in memory");
    r = await pickOn(A.helper, id, "b");
    ok(r.status === 200 && recsFor(id).length === 1, "after the failed save the card can still be answered once");
    snap = state();
    blockStore();
    try { r = await mkCard(A.owner, { q: "Rollback card?" }); } finally { freeStore(); }
    ok(r.status === 503, "a failed save on decide-card answers 503 (" + r.status + ")");
    ok(state() === snap && mem.jobs.length === jobsN, "a failed save on decide-card takes the new card back out");
  });

  await d2group("words2", async function (ok) {
    const c = await mkCard(A.owner, { options: [{ id: "a", label: "Alpha" }, { id: "b", label: "Keep it as is" }] });
    const id = cardId(c);
    let r = await pickOn(A.helper, id, "b");
    ok(r.body && r.body.message === "Saved. You picked Keep it as is.", "line 5 is word for word with the option label");
    r = await pickOn(A.helper, id, "a");
    ok(r.body && r.body.error === "This card was already answered.", "line 14 is word for word");
    mem.decisions = fill(A.acct, 2000);
    r = await mkCard(A.owner);
    ok(r.body && r.body.error === "The decision log is full. Nothing was saved.", "line 15 is word for word on decide-card");
    mem.decisions = [];
  });


  await d2group("pick", async function (ok) {
    const legacy = addSeat("dec-a", { id: "p_legacy_emp", name: "Legacy Emp", role: "employee", status: "approved" }, "8888");
    const c = await mkCard(A.owner);
    const id = cardId(c);
    const r = await pickOn(legacy, id, "b");
    ok(r.status === 200 && r.body.message === LINE5("Beta"), "a legacy open employee seat { role: employee } with no kind picks (200) with line 5: " + r.status + " " + JSON.stringify(r.body.error || r.body.message));
    const d = decOf(id);
    ok(!!d && !!d.pick && d.pick.opt === "b" && d.pick.seat === "p_legacy_emp", "the legacy seat's pick is kept on the card");
    const rec = recsFor(id);
    ok(rec.length === 1 && rec[0].seat === "p_legacy_emp" && rec[0].role === "staff", "the legacy seat writes one decision record with role staff");
    const tr = trailsFor(id);
    ok(tr.length === 1 && tr[0].who === "staff" && tr[0].did === "edit" && tr[0].kind === "card" && tr[0].to === "decide", "the legacy seat writes one #639 trail line with who staff");
    ok(!!jobOf(id) && jobOf(id).status === "waiting", "the legacy seat's pick does not change the card status");
  });

  await d2group("once", async function (ok) {
    const settle = {
      kill: function (id) { return post(jobsH, A.owner, { action: "kill", id: id, confirm: true }); },
      ship: function (id) { return post(jobsH, A.owner, { action: "ship", id: id }); }
    };
    const settledAs = { kill: "killed", ship: "shipped" };
    for (const act of ["kill"]) {
      for (const order of ["decide first", act + " first"]) {
        const c = await mkCard(A.owner);
        const id = cardId(c);
        let dp, sp;
        if (order === "decide first") { dp = pickOn(A.helper, id, "b"); sp = settle[act](id); }
        else { sp = settle[act](id); dp = pickOn(A.helper, id, "b"); }
        const both = await Promise.all([dp, sp]);
        const r = both[0], s = both[1];
        const j = jobOf(id), d = decOf(id);
        const tag = "concurrent decide + " + act + " (" + order + "): ";
        ok(!!s && s.status === 200 && !!j && j.status === settledAs[act], tag + "the card ends " + settledAs[act] + " (" + (s && s.status) + ", " + (j && j.status) + ")");
        ok(!!r && r.status === 409 && r.body.error === LINE14, tag + "decide is 409 with line 14 (" + (r && r.status) + " " + JSON.stringify(r && (r.body.error || r.body.message)) + ")");
        ok(!!d && !d.pick, tag + "no pick is written on the settled card");
        ok(recsFor(id).length === 0, tag + "no decision record is written (" + recsFor(id).length + ")");
        ok(trailsFor(id).length === 0, tag + "no decide trail line is written (" + trailsFor(id).length + ")");
      }
    }
  });

  // ---- Slice D3: action "history" with decisions: true on /api/desks ----
  const desksH = require("../api/_desks-http");
  const LINE6 = "Your decisions on this desk are saved, with what was recommended. The desk owner can see them.";
  const LINE13 = "No decisions yet.";
  async function dpost(headers, body, query) {
    const res = mockRes();
    await desksH({ method: "POST", headers: headers || {}, body: body || {}, query: query || {}, url: "/api/desks" }, res);
    return { status: res.statusCode, body: res.body || {} };
  }
  const hist = function (h, o) { return dpost(h, Object.assign({ action: "history", decisions: true }, o || {})); };
  const ids = function (r) { return ((r.body && r.body.items) || []).map(function (x) { return x && x.id; }).sort().join(","); };
  const text = function (r) { return JSON.stringify(r.body || {}); };
  const fullState = function () { return JSON.stringify({ jobs: mem.jobs, decisions: mem.decisions, moves: mem.moves, workspaces: mem.workspaces, audit: mem.audit, money: mem.money }); };
  const d3 = {};
  async function d3setup() {
    // Account A: desks dec-a and dec-a2 (same account). Account B: dec-b. Fake names only.
    await openDesk("dec-a2");
    wsOf("dec-a2").accountId = A.acct;
    const a2own = (wsOf("dec-a2").people || []).find(function (p) { return p && p.id === "p_owner"; });
    if (a2own) a2own.name = "Owner Two";
    d3.a2owner = desks["dec-a2"].owner;
    await openDesk("dec-b2");
    wsOf("dec-b2").accountId = B.acct;
    d3.legacy = addSeat("dec-a", { id: "p_legacy", name: "Legacy Person", role: "employee", status: "approved" }, "8989");
    d3.member = addSeat("dec-a", { id: "p_member", name: "Member Person", role: "member", kind: "member", status: "approved" }, "1212");
    d3.removed = addSeat("dec-a", { id: "p_gone", name: "Removed Person", role: "helper", kind: "helper", status: "removed" }, "1313");
    d3.a2helper = addSeat("dec-a2", { id: "p_a2help", name: "Second Helper", role: "helper", kind: "helper", status: "approved" }, "1414");
    d3.ann = addSeat("dec-a", { id: "p_same", name: "Helper Ann", role: "helper", kind: "helper", status: "approved" }, "5151");
    d3.bob = addSeat("dec-a2", { id: "p_same", name: "Helper Bob", role: "helper", kind: "helper", status: "approved" }, "5252");
    d3.b1same = addSeat("dec-b", { id: "p_bsame", name: "B Helper One", role: "helper", kind: "helper", status: "approved" }, "6161");
    d3.b2same = addSeat("dec-b2", { id: "p_bsame", name: "B Helper Two", role: "helper", kind: "helper", status: "approved" }, "6262");
    B.owner2 = B.owner;
    // Records: A/dec-a by helper, staff, legacy, member, owner; A/dec-a2 by its helper; A deleted desk; B/dec-b by owner and helper.
    const mk = d3.mk = function (id, slug, acct, seat, role, at, extra) {
      return Object.assign({ id: id, desk: scramble(slug), acct: acct, seat: seat, role: role, at: at, q: "Which supplier?", opt: "b", optLabel: "Beta", rec: "a", recLabel: "Alpha", match: false, why: LINE2(2, 3) }, extra || {});
    };
    d3.deletedSlug = "dec-a-closed-shop";
    d3.deletedName = "Closed Shop Name";
    d3.rows = function () {
      return [
        mk("d3_help", "dec-a", A.acct, "p_help", "helper", "2026-12-10T01:00:00.000Z", { customer: "Fixture Person", amount: 12, notes: "fixture note" }),
        mk("d3_staff", "dec-a", A.acct, "p_staff", "staff", "2026-12-10T02:00:00.000Z"),
        mk("d3_legacy", "dec-a", A.acct, "p_legacy", "staff", "2026-12-10T03:00:00.000Z"),
        mk("d3_member", "dec-a", A.acct, "p_member", "member", "2026-12-10T04:00:00.000Z"),
        mk("d3_owner", "dec-a", A.acct, "p_owner", "owner", "2026-12-10T05:00:00.000Z"),
        mk("d3_a2help", "dec-a2", A.acct, "p_a2help", "helper", "2026-12-10T06:00:00.000Z"),
        mk("d3_deleted", d3.deletedSlug, A.acct, "p_old", "helper", "2026-12-10T07:00:00.000Z"),
        mk("d3_bowner", "dec-b", B.acct, "p_owner", "owner", "2026-12-10T08:00:00.000Z"),
        mk("d3_bhelp", "dec-b", B.acct, "p_bhelp", "helper", "2026-12-10T09:00:00.000Z"),
        mk("d3_noacct", "dec-a", "", "p_help", "helper", "2026-12-10T10:00:00.000Z")
      ];
    };
    d3.A_ALL = "d3_a2help,d3_deleted,d3_help,d3_legacy,d3_member,d3_owner,d3_staff";
  }
  await d3setup();
  async function d3group(name, fn) {
    if (DROPPED[name]) return;
    mem.decisions = d3.rows();
    try { await fn(function (cond, msg) { check(name, cond, msg); }); } catch (e) { fail(name + " threw: " + (e && e.stack || e), name); }
  }

  await d3group("d3owner", async function (ok) {
    const r = await hist({}, { slug: "dec-a", pin: "4821" });
    ok(r.status === 200 && r.body.ok === true && r.body.decisions === true, "owner A reads the decision list (200): " + r.status + " " + JSON.stringify(r.body.error || ""));
    ok(ids(r) === d3.A_ALL, "owner A sees every team record of account A, deleted desk included: " + ids(r));
    ok(r.body.count === 7 && r.body.scope === "team", "owner A count is 7 and scope is team: " + r.body.count + " " + r.body.scope);
    const items = r.body.items || [];
    const liveItems = items.filter(function (x) { return x.id !== "d3_deleted"; });
    ok(liveItems.length === 6 && liveItems.every(function (x) { return typeof x.seatName === "string" && x.seatName.length > 0; }), "owner A live-desk rows carry non-empty seatName");
    const help = items.find(function (x) { return x.id === "d3_help"; }) || {};
    ok(help.seatName === "Helper" && help.deskName === "Desk dec-a", "owner A sees the seat display name and the live desk label: " + JSON.stringify([help.seatName, help.deskName]));
    const gone = items.find(function (x) { return x.id === "d3_deleted"; }) || {};
    ok(gone.desk === scramble(d3.deletedSlug) && gone.deskName === undefined && gone.seatName === undefined, "a deleted desk's record stays under its scrambled desk id with no desk label or seatName");
    ok(text(r).indexOf(d3.deletedSlug) < 0 && text(r).indexOf(d3.deletedName) < 0, "no deleted desk slug or shop name is in the owner response");
    ok(items.length > 1 && String(items[0].at) >= String(items[items.length - 1].at), "rows are newest first");
    const seat = await hist({}, { slug: "dec-a", pin: "4821", seat: "p_staff" });
    ok(ids(seat) === "d3_staff", "owner A narrows to one seat with seat=<id>: " + ids(seat));
    const desk = await hist({}, { slug: "dec-a", pin: "4821", desks: [{ slug: "dec-a", pin: "4821" }, { slug: "dec-a2", pin: "4821" }], desk: "dec-a2" });
    ok(ids(desk) === "d3_a2help", "owner A narrows to one opened desk with desk=<slug>: " + ids(desk));
    const a2 = await hist({}, { slug: "dec-a2", pin: "4821" });
    ok(ids(a2) === d3.A_ALL, "owner A on the second desk of account A sees the same account A records: " + ids(a2));
    ok(r.body.notice === undefined && r.body.empty === undefined, "owner A with rows gets no staff notice and no empty label");
  });

  await d3group("d3acct", async function (ok) {
    const a = await hist({}, { slug: "dec-a", pin: "4821" });
    ok(a.status === 200 && ids(a).indexOf("d3_b") < 0 && text(a).indexOf(B.acct) < 0, "owner A never sees account B records or account B id: " + ids(a));
    const b = await hist({}, { slug: "dec-b", pin: "4821" });
    ok(b.status === 200 && ids(b) === "d3_bhelp,d3_bowner", "owner B sees only account B records: " + ids(b));
    const mix = await hist({}, { desks: [{ slug: "dec-a", pin: "4821" }, { slug: "dec-b", pin: "4821" }] });
    ok(ids(mix) === [d3.A_ALL, "d3_bhelp", "d3_bowner"].join(",").split(",").sort().join(","), "a caller who opened both A and B desks sees both accounts' records: " + ids(mix));
    const foreign = await hist({}, { slug: "dec-a", pin: "4821", desks: [{ slug: "dec-a", pin: "4821" }, { slug: "dec-b" }, { slug: "dec-b", pin: "0000" }] });
    ok(foreign.status === 200 && ids(foreign) === d3.A_ALL && foreign.body.count === 7, "another customer's desk named without its code is ignored (same 7 rows): " + ids(foreign));
    ok(text(foreign).indexOf("dec-b") < 0 && text(foreign).indexOf(B.acct) < 0 && (foreign.body.desks || []).length === 1, "that foreign desk is never listed, counted or named");
    const onlyForeign = await hist({}, { desks: [{ slug: "dec-b" }] });
    ok(onlyForeign.status === 401 && onlyForeign.body.items === undefined && text(onlyForeign).indexOf("dec-b") < 0, "naming only another customer's desk without its code is refused (401) and names nothing: " + onlyForeign.status);
    const q = await dpost({}, { action: "history", decisions: true, slug: "dec-a", pin: "4821", desk: "dec-b", acct: B.acct }, { desk: "dec-b", acct: B.acct });
    ok(ids(q) === d3.A_ALL && text(q).indexOf("dec-b") < 0, "a foreign desk or account in body.desk/query is ignored and never named: " + ids(q));
    ok(ids(a).indexOf("d3_noacct") < 0, "a record with no account is never returned");
    const keep = wsOf("dec-a").accountId;
    wsOf("dec-a").accountId = "";
    const none = await hist({}, { slug: "dec-a", pin: "4821" });
    const noneS = await hist({}, { slug: "dec-a", pin: "1111" });
    wsOf("dec-a").accountId = keep;
    ok(none.status === 200 && none.body.count === 0 && (none.body.items || []).length === 0, "a desk with no account reads no records for its owner: " + none.status + " " + none.body.count);
    ok(noneS.status === 200 && noneS.body.count === 0, "a desk with no account reads no records for staff: " + noneS.status + " " + noneS.body.count);
  });

  await d3group("d3staff", async function (ok) {
    const cases = [["helper", "1111", "d3_help"], ["staff", "2222", "d3_staff"], ["legacy { role: employee }", "8989", "d3_legacy"], ["member", "1212", "d3_member"], ["second desk helper", "1414", "d3_a2help"]];
    for (const c of cases) {
      const slug = c[0] === "second desk helper" ? "dec-a2" : "dec-a";
      const r = await hist({}, { slug: slug, pin: c[1] });
      ok(r.status === 200 && ids(r) === c[2] && r.body.count === 1 && r.body.scope === "mine", c[0] + " sees only their own seat's decision: " + r.status + " " + ids(r));
      const items = r.body.items || [];
      ok(items.every(function (x) { return x.seatName === undefined && x.deskName === undefined; }), c[0] + " rows carry no seat display name and no desk label");
      const other = await hist({}, { slug: slug, pin: c[1], seat: "p_owner", seatId: "p_member" });
      ok(ids(other) === c[2], c[0] + " asking for another seat still gets only their own: " + ids(other));
      const team = await hist({}, { slug: slug, pin: c[1], desks: [{ slug: slug, pin: c[1] }, { slug: "dec-b", pin: "0000" }, { slug: "dec-b" }, { slug: slug === "dec-a" ? "dec-a2" : "dec-a", pin: "0000" }] });
      ok(ids(team) === c[2] && text(team).indexOf("dec-b") < 0, c[0] + " naming other desks without their codes gets only their own: " + ids(team));
      const s = text(r);
      const others = ["Helper", "Staff", "Owner", "Member Person", "Legacy Person", "Second Helper", "B helper"].filter(function (n) { return !(c[0] === "legacy { role: employee }" && n === "Legacy Person"); });
      ok(others.every(function (n) { return s.indexOf('"' + n + '"') < 0; }), c[0] + " response names no other seat");
    }
    const own = await hist({}, { slug: "dec-a", pin: "4821" });
    const staffOwnerSeat = (own.body.items || []).filter(function (x) { return x.id === "d3_owner"; })[0] || {};
    ok(staffOwnerSeat.seatName === "Owner", "only the owner gets seat display names (owner sees the owner seat name)");
  });

  await d3group("d3notice", async function (ok) {
    for (const c of [["helper", "1111"], ["staff", "2222"], ["legacy { role: employee }", "8989"], ["member", "1212"]]) {
      const r = await hist({}, { slug: "dec-a", pin: c[1] });
      ok(r.body.notice === LINE6, c[0] + " decision list carries line 6 word for word: " + JSON.stringify(r.body.notice));
    }
    mem.decisions = d3.rows().filter(function (x) { return x.seat !== "p_member"; });
    const e = await hist({}, { slug: "dec-a", pin: "1212" });
    ok(e.status === 200 && e.body.count === 0 && e.body.empty === LINE13 && e.body.notice === LINE6, "a staff seat with no decisions gets line 13 and line 6: " + JSON.stringify([e.body.empty, e.body.notice]));
    mem.decisions = [];
    const eo = await hist({}, { slug: "dec-a", pin: "4821" });
    ok(eo.status === 200 && eo.body.count === 0 && eo.body.empty === LINE13 && eo.body.notice === undefined, "an owner with no decisions gets line 13 and no staff notice: " + JSON.stringify([eo.body.empty, eo.body.notice]));
    ok(LINE13 === "No decisions yet." && LINE6 === "Your decisions on this desk are saved, with what was recommended. The desk owner can see them.", "lines 6 and 13 are the approved wording");
  });

  await d3group("d3refuse", async function (ok) {
    const ai = await hist(A.ai, { slug: "dec-a" });
    const ai2 = await hist(A.ownerai, { slug: "dec-a" });
    ok(ai.status === 403 && ai.body.items === undefined, "a Desk AI seat is refused (403): " + ai.status);
    ok(ai2.status === 403 && ai2.body.items === undefined, "a Desk AI seat with the owner role is refused (403): " + ai2.status);
    const stranger = await hist(A.stranger, { slug: "dec-a" });
    const wrong = await hist({}, { slug: "dec-a", pin: "0000" });
    ok(stranger.status === 401 && stranger.body.items === undefined, "a stranger is refused (401): " + stranger.status);
    ok(wrong.status === 401 && wrong.body.items === undefined, "a wrong desk code is refused (401): " + wrong.status);
    for (const c of [["pending", "4444"], ["denied", "5555"], ["removed", "1313"]]) {
      const r = await hist({}, { slug: "dec-a", pin: c[1] });
      ok(r.status === 401 && r.body.items === undefined && r.body.notice === undefined, "a " + c[0] + " seat is refused (401) with no rows: " + r.status);
    }
    const none = await hist({}, {});
    ok(none.status === 401 && none.body.items === undefined, "no desk named is refused (401): " + none.status);
  });

  await d3group("d3read", async function (ok) {
    const before = fullState();
    const rs = [await hist({}, { slug: "dec-a", pin: "4821" }), await hist({}, { slug: "dec-a", pin: "1111" }), await hist({}, { slug: "dec-b", pin: "4821" }), await hist(A.ai, { slug: "dec-a" }), await hist({}, { slug: "dec-a", pin: "0000" })];
    ok(fullState() === before, "reading decisions never changes mem.decisions, jobs, moves, desks, audit or money");
    const allowed = KEYS.concat(["seatName", "deskName"]);
    const rowsAll = rs.reduce(function (acc, r) { return acc.concat(r.body.items || []); }, []);
    ok(rowsAll.length > 0 && rowsAll.every(function (x) { return Object.keys(x).every(function (k) { return allowed.indexOf(k) >= 0; }); }), "decision rows carry only the 13 record keys plus owner-only seatName/deskName");
    const leak = ["customer", "phone", "email", "amount", "notes", "contact", "address"];
    ok(rowsAll.every(function (x) { return leak.every(function (k) { return !(k in x); }); }), "decision rows carry no customer, contact, notes or amount fields");
    const again = await hist({}, { slug: "dec-a", pin: "4821" });
    if (again.body.items && again.body.items[0]) { again.body.items[0].q = "changed"; }
    ok(fullState() === before, "changing a returned row does not change the stored record (rows are copies)");
    // A real pick through the D2 route shows up for the owner and that seat only.
    mem.decisions = [];
    const c = await mkCard(A.owner, { q: "Which courier?" });
    const p = await pickOn(A.staff, cardId(c), "a");
    const o = await hist({}, { slug: "dec-a", pin: "4821" });
    const st = await hist({}, { slug: "dec-a", pin: "2222" });
    const hp = await hist({}, { slug: "dec-a", pin: "1111" });
    ok(p.status === 200 && ids(o) === cardId(c) && ids(st) === cardId(c) && hp.body.count === 0, "a pick saved by the D2 route shows for the owner and the picking seat, not another staff seat");
  });

  await d3group("d3plain", async function (ok) {
    const plain = await dpost({}, { action: "history", slug: "dec-a", pin: "4821" });
    const off = await dpost({}, { action: "history", decisions: false, slug: "dec-a", pin: "4821" });
    const str = await dpost({}, { action: "history", decisions: "0", slug: "dec-a", pin: "4821" });
    const shape = function (r) { return r.status === 200 && Array.isArray(r.body.items) && r.body.counts && r.body.facets && r.body.decisions === undefined && (r.body.items || []).every(function (x) { return KEYS.every(function (k) { return k === "id" || !(k in x) || k === "at"; }) || x.kind; }); };
    ok(shape(plain), "history without the decisions flag keeps its normal shape: " + plain.status);
    ok(shape(off) && JSON.stringify(off.body) === JSON.stringify(plain.body), "decisions: false keeps the normal history response byte for byte");
    ok(shape(str), "decisions: \"0\" keeps the normal history response");
    const foreign = await dpost({}, { action: "history", desks: [{ slug: "dec-b", pin: "0000" }] });
    ok(foreign.status === 200 && (foreign.body.desks || []).some(function (d) { return d && d.ok === false; }), "normal history still lists a desk that did not open as not ok (unchanged)");
    const on = await hist({}, { slug: "dec-a", pin: "4821", decisions: "1" });
    ok(on.status === 200 && on.body.decisions === true && ids(on) === d3.A_ALL, "decisions: \"1\" reads the decision list");
  });

  await d3group("d3multi", async function (ok) {
    mem.decisions = [
      d3.mk("m_ann", "dec-a", A.acct, "p_same", "helper", "2026-12-11T01:00:00.000Z"),
      d3.mk("m_bob", "dec-a2", A.acct, "p_same", "helper", "2026-12-11T02:00:00.000Z"),
      d3.mk("m_own1", "dec-a", A.acct, "p_owner", "owner", "2026-12-11T03:00:00.000Z"),
      d3.mk("m_own2", "dec-a2", A.acct, "p_owner", "owner", "2026-12-11T04:00:00.000Z"),
      d3.mk("m_del_own", d3.deletedSlug, A.acct, "p_owner", "owner", "2026-12-11T05:00:00.000Z"),
      d3.mk("m_del_same", d3.deletedSlug, A.acct, "p_same", "helper", "2026-12-11T06:00:00.000Z"),
      d3.mk("m_b1", "dec-b", B.acct, "p_bsame", "helper", "2026-12-11T07:00:00.000Z"),
      d3.mk("m_b2", "dec-b2", B.acct, "p_bsame", "helper", "2026-12-11T08:00:00.000Z")
    ];
    // 1. Same-account colliding staff seat ids across two desks
    const ann = await hist({}, { slug: "dec-a", pin: "5151" });
    ok(ann.status === 200 && ids(ann) === "m_ann" && ann.body.scope === "mine" && ann.body.notice === LINE6, "Helper Ann (dec-a, p_same) sees only m_ann, never Helper Bob (dec-a2, p_same) or deleted desk: " + ids(ann));
    const bob = await hist({}, { slug: "dec-a2", pin: "5252" });
    ok(bob.status === 200 && ids(bob) === "m_bob" && bob.body.scope === "mine" && bob.body.notice === LINE6, "Helper Bob (dec-a2, p_same) sees only m_bob, never Helper Ann (dec-a, p_same) or deleted desk: " + ids(bob));
    // 2. Mixed-role request with colliding seat id across desks (scope: "mixed")
    const mixed = await hist({}, { desks: [{ slug: "dec-a", pin: "4821" }, { slug: "dec-b", pin: "6161" }] });
    ok(mixed.status === 200 && mixed.body.scope === "mixed" && mixed.body.notice === LINE6, "mixed-role request (owner on A + helper on B/dec-b) returns scope mixed + line 6: " + mixed.body.scope);
    ok(ids(mixed) === "m_ann,m_b1,m_bob,m_del_own,m_del_same,m_own1,m_own2", "mixed-role request includes A team + own m_b1 on dec-b, never colliding m_b2 on dec-b2: " + ids(mixed));
    const mb1 = (mixed.body.items || []).find(function (x) { return x.id === "m_b1"; }) || {};
    ok(mb1.seatName === undefined && mb1.deskName === undefined, "staff row inside mixed-role response carries no seatName or deskName");
    // 3. Multi-desk owner seatName attribution (p_owner + colliding p_same) and deleted-desk omission
    const own = await hist({}, { slug: "dec-a", pin: "4821" });
    ok(own.status === 200 && ids(own) === "m_ann,m_bob,m_del_own,m_del_same,m_own1,m_own2", "owner A sees all 6 account A rows: " + ids(own));
    const byId = {};
    (own.body.items || []).forEach(function (x) { byId[x.id] = x; });
    ok(byId.m_ann && byId.m_ann.seatName === "Helper Ann" && byId.m_ann.deskName === "Desk dec-a", "m_ann resolves Helper Ann on Desk dec-a: " + JSON.stringify(byId.m_ann && [byId.m_ann.seatName, byId.m_ann.deskName]));
    ok(byId.m_bob && byId.m_bob.seatName === "Helper Bob" && byId.m_bob.deskName === "Desk dec-a2", "m_bob resolves Helper Bob on Desk dec-a2: " + JSON.stringify(byId.m_bob && [byId.m_bob.seatName, byId.m_bob.deskName]));
    ok(byId.m_own1 && byId.m_own1.seatName === "Owner" && byId.m_own1.deskName === "Desk dec-a", "m_own1 resolves Owner on Desk dec-a: " + JSON.stringify(byId.m_own1 && [byId.m_own1.seatName, byId.m_own1.deskName]));
    ok(byId.m_own2 && byId.m_own2.seatName === "Owner Two" && byId.m_own2.deskName === "Desk dec-a2", "m_own2 resolves Owner Two on Desk dec-a2: " + JSON.stringify(byId.m_own2 && [byId.m_own2.seatName, byId.m_own2.deskName]));
    ok(byId.m_del_own && byId.m_del_own.seatName === undefined && byId.m_del_own.deskName === undefined, "deleted desk p_owner record omits seatName and deskName even when live desks have p_owner: " + JSON.stringify(byId.m_del_own && [byId.m_del_own.seatName, byId.m_del_own.deskName]));
    ok(byId.m_del_same && byId.m_del_same.seatName === undefined && byId.m_del_same.deskName === undefined, "deleted desk p_same record omits seatName and deskName even when live desks have p_same: " + JSON.stringify(byId.m_del_same && [byId.m_del_same.seatName, byId.m_del_same.deskName]));
  });

  try { fs.unlinkSync(store); } catch (e) { /* none */ }
  if (failed) { console.error("check-decision-cards: " + failed + " failed"); process.exitCode = 1; } else console.log("check-decision-cards: ok");
}

const MUTS = [
  { name: "payload omits decisions", groups: ["store"], from: "    decisions: Array.isArray(mem.decisions) ? mem.decisions : [],\n    migrations: mem.migrations", to: "    migrations: mem.migrations" },
  { name: "applyStore drops decisions", groups: ["store"], from: "  mem.decisions = next.decisions;\n", to: "" },
  { name: "shape drops decisions", groups: ["store"], from: "    decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],\n    migrations: parsed.migrations", to: "    migrations: parsed.migrations" },
  { name: "raw desk slug stored instead of scrambled desk id", groups: ["acct", "clientrec", "d3multi", "d3owner", "d3staff", "desk", "fallback", "pick", "rec"], from: "  return \"d\" + crypto.createHash(\"sha256\").update(\"aia-desk:\" + s).digest(\"hex\").slice(0, 16);\n}\n\nfunction decisionRows", to: "  return s;\n}\n\nfunction decisionRows" },
  { name: "write-once disabled (duplicate)", groups: ["cap", "once", "rollback"], from: "  if (old) return { ok: true, row: Object.assign({}, old), wrote: false, existing: true };\n", to: "" },
  { name: "write-once overwrites the first record", groups: ["once", "rollback"], from: "  if (old) return { ok: true, row: Object.assign({}, old), wrote: false, existing: true };", to: "  if (old) { Object.assign(old, row); return { ok: true, row: Object.assign({}, old), wrote: false, existing: true }; }" },
  { name: "match is inverted", groups: ["rec", "record"], from: "match: r ? opt.trim() === r : null,", to: "match: r ? opt.trim() !== r : null," },
  { name: "match is false instead of null with no recommendation", groups: ["record"], from: "match: r ? opt.trim() === r : null,", to: "match: r ? opt.trim() === r : false," },
  { name: "rollback removes nothing", groups: ["rollback", "save"], from: "  rows.splice(i, 1);\n  return true;\n}\n\nfunction decisionNormQ", to: "  return true;\n}\n\nfunction decisionNormQ" },
  { name: "rollback also removes a record that already existed", groups: ["rollback"], from: "  if (!written || written.wrote !== true || !written.row) return false;\n  const rows = decisionRows();\n  const i = rows.findIndex", to: "  if (!written || !written.row) return false;\n  const rows = decisionRows();\n  const i = rows.findIndex" },
  { name: "card shape accepts 1 option", groups: ["card", "shape"], from: "card.options.length < DECISION_LIMITS.optMin", to: "card.options.length < 1" },
  { name: "card shape accepts 7 options", groups: ["card", "shape"], from: "card.options.length > DECISION_LIMITS.optMax", to: "card.options.length > 7" },
  { name: "card shape accepts an empty question", groups: ["card", "shape"], from: "  if (!q || q.length > DECISION_LIMITS.qMax) return bad(\"q\");", to: "  if (q.length > DECISION_LIMITS.qMax) return bad(\"q\");" },
  { name: "card shape accepts a rec outside the options", groups: ["shape"], from: "(rec !== \"\" && ids.indexOf(rec) < 0)", to: "false" },
  { name: "card shape accepts duplicate option ids", groups: ["card", "shape"], from: " || ids.indexOf(id) >= 0)", to: ")" },
  { name: "card shape accepts a label over 40", groups: ["card", "shape"], from: "label.length > DECISION_LIMITS.labelMax ||", to: "" },
  { name: "card shape accepts a why over 120", groups: ["shape"], from: "why.length > DECISION_LIMITS.whyMax) return bad(\"why\");", to: "false) return bad(\"why\");" },
  { name: "cap drops the oldest row", groups: ["cap", "full", "words"], from: "  const cap = decisionCapCheck(row.acct, row);\n  if (!cap.ok) return cap;", to: "  let cap = decisionCapCheck(row.acct, row);\n  if (!cap.ok) { rows.shift(); cap = decisionCapCheck(row.acct, row); if (!cap.ok) return cap; }" },
  { name: "cap drops another customer's row", groups: ["cap"], from: "  const cap = decisionCapCheck(row.acct, row);\n  if (!cap.ok) return cap;", to: "  let cap = decisionCapCheck(row.acct, row);\n  if (!cap.ok) { const j = rows.findIndex((r) => r && r.acct !== row.acct); if (j >= 0) rows.splice(j, 1); cap = decisionCapCheck(row.acct, row); if (!cap.ok) return cap; }" },
  { name: "cap raised: per-customer count", groups: ["api", "cap", "full", "words", "words2"], from: "  acctMax: 2000,\n", to: "  acctMax: 2001,\n" },
  { name: "cap raised: per-customer bytes", groups: ["api", "cap", "full"], from: "  acctBytes: 1024 * 1024,\n", to: "  acctBytes: 1024 * 1024 + 4096,\n" },
  { name: "cap raised: total 4 MB", groups: ["api", "cap"], from: "  totalBytes: 4 * 1024 * 1024,\n", to: "  totalBytes: 4 * 1024 * 1024 + 4096,\n" },
  { name: "per-customer byte cap not applied", groups: ["cap", "full"], from: "  if (over(decisionBytes(mine.concat(add)), DECISION_LIMITS.acctBytes)) return full;\n", to: "" },
  { name: "total 4 MB cap not applied", groups: ["cap"], from: "  if (over(decisionBytes(rows.concat(add)), DECISION_LIMITS.totalBytes)) return full;\n", to: "" },
  { name: "wrong line 15 wording", groups: ["cap", "words"], from: "const DECISION_FULL_LINE = \"The decision log is full. Nothing was saved.\";", to: "const DECISION_FULL_LINE = \"The decision log is full.\";" },
  { name: "wrong line 2 wording", groups: ["clientrec", "rec", "words"], from: "why: \"Why: this desk picked it \" + n + \" of the last \" + of + \" times.\"", to: "why: \"Why: this desk picked it \" + n + \" of \" + of + \" times.\"" },
  { name: "wrong line 3 wording", groups: ["rec", "words"], from: "const DECISION_WHY_NONE = \"No recommendation yet.\";", to: "const DECISION_WHY_NONE = \"No recommendation.\";" },
  { name: "recommendation counts other desks", groups: ["rec"], from: "r.desk === d && (!useAcct", to: "(!useAcct" },
  { name: "recommendation counts other accounts", groups: ["acct", "rec"], from: "(!useAcct || String(r.acct) === String(acct))", to: "true" },
  { name: "recommendation recommends with 1 record", groups: ["rec"], from: "  recMin: 3\n", to: "  recMin: 1\n" },
  { name: "recommendation recommends with 2 records", groups: ["rec"], from: "  recMin: 3\n", to: "  recMin: 2\n" },
  { name: "recommendation recommends at exactly 50%", groups: ["rec"], from: "  if (!(n * 2 > of)) return none;", to: "  if (!(n * 2 >= of)) return none;" },
  { name: "recommendation counts picks in a plain object (prototype-named option ids)", groups: ["fallback", "rec"], from: "  const counts = new Map();\n  mine.forEach((r) => { const o = String(r.opt); counts.set(o, (counts.get(o) || 0) + 1); });\n  let best = \"\";\n  let n = 0;\n  counts.forEach((c, o) => { if (c > n) { n = c; best = o; } });", to: "  const counts = {};\n  mine.forEach((r) => { const o = String(r.opt); counts[o] = (counts[o] || 0) + 1; });\n  let best = \"\";\n  let n = 0;\n  Object.keys(counts).forEach((o) => { if (counts[o] > n) { n = counts[o]; best = o; } });" },
  { name: "recommendation does not normalize the question", groups: ["rec"], from: "  return String(q == null ? \"\" : q).trim().toLowerCase().replace(/\\s+/g, \" \");\n}", to: "  return String(q == null ? \"\" : q);\n}" },
  // ---- Slice D2 route mutants (api/jobs.js) ----
  { name: "D2 decide-card rollback leaves the audit line", file: "api/jobs.js", groups: ["save"], from: "    mem.audit = auditBefore;\n", to: "" },
  { name: "D2 Desk AI allowed to make a decision card", file: "api/jobs.js", groups: ["card"], from: "  if (actorBlocked(person)) return res.status(403).json({ ok: false, error: \"Desk AIs never make decision cards. The owner writes them.\" });\n", to: "" },
  { name: "D2 non-owner seat allowed to make a decision card", file: "api/jobs.js", groups: ["card"], from: "  if (!isOwner(person)) return res.status(403).json({ ok: false, error: \"Only the owner can make a decision card.\" });\n", to: "" },
  { name: "D2 pick set from rec on save", file: "api/jobs.js", groups: ["pick", "rec"], from: "    by: actorId(person),\n    at: now,\n    pick: null\n", to: "    by: actorId(person),\n    at: now,\n    pick: kept ? { opt: guess.rec } : null\n" },
  { name: "D2 client-supplied rec trusted", file: "api/jobs.js", groups: ["clientrec"], from: "  const shape = validateDecisionCard({ q: src.q, options: src.options, rec: \"\", why: \"\" });", to: "  const shape = validateDecisionCard({ q: src.q, options: src.options, rec: \"\", why: \"\" });\n  if (typeof src.rec === \"string\" && shape.ok && shape.card.options.some((o) => o.id === src.rec)) { guess = { rec: src.rec, why: typeof src.why === \"string\" ? src.why : \"\", recFrom: null }; }" },
  { name: "D2 acct omitted in recommendDecision (slug reuse bleeds)", file: "api/jobs.js", groups: ["acct"], from: "  const guess = recommendDecision(workspace, shape.card.q, acct);", to: "  const guess = recommendDecision(workspace, shape.card.q);" },
  { name: "D2 removed-option fallback omitted", file: "api/jobs.js", groups: ["fallback"], from: "  const kept = !!(guess && guess.rec && opts.some((o) => o.id === guess.rec));", to: "  const kept = !!(guess && guess.rec);" },
  { name: "D2 decide-card skips the log cap", file: "api/jobs.js", groups: ["full", "words2"], from: "  const room = decisionCardRoom(acct);\n  if (!room.ok) return res.status(409).json({ ok: false, error: DECISION_FULL_LINE });\n", to: "" },
  { name: "D2 decide saves the pick even when the record is refused as full", file: "api/jobs.js", groups: ["full"], from: "    if (!wrote.ok || wrote.wrote !== true) {\n      undo();", to: "    if ((!wrote.ok && wrote.code !== \"decisions-full\") || (wrote.ok && wrote.wrote !== true)) {\n      undo();" },
  { name: "D2 Desk AI allowed to pick", file: "api/jobs.js", groups: ["pick"], from: "  if (actorBlocked(person)) return res.status(403).json({ ok: false, error: \"Desk AIs never pick. A person picks.\" });\n", to: "" },
  { name: "D2 pick auto-ships (sets status shipped)", file: "api/jobs.js", groups: ["pick"], from: "    job.updatedAt = at;\n    const wrote = recordDecision({", to: "    job.updatedAt = at;\n    job.status = \"shipped\";\n    const wrote = recordDecision({" },
  { name: "D2 pick writes a money row", file: "api/jobs.js", groups: ["full", "pick", "save"], from: "    job.updatedAt = at;\n    const wrote = recordDecision({", to: "    job.updatedAt = at;\n    mem.money.unshift({ workspace: workspace, amount: 1 });\n    const wrote = recordDecision({" },
  { name: "D2 trail line omitted", file: "api/jobs.js", groups: ["once", "pick"], from: "    const trail = writeMove({ who: role, did: \"edit\", kind: \"card\", id: job.id, from: \"desk:\" + decisionDeskId(workspace), to: \"decide\" });", to: "    const trail = { ok: true };" },
  { name: "D2 raw desk name in the trail line", file: "api/jobs.js", groups: ["pick"], from: "from: \"desk:\" + decisionDeskId(workspace), to: \"decide\"", to: "from: \"desk:\" + workspace, to: \"decide\"" },
  { name: "D2 second tap overwrites and returns 200", file: "api/jobs.js", groups: ["once"], from: "  if (!d) return res.status(404).json({ ok: false, error: \"Job not found\" });\n  if (d.pick || job.status === \"shipped\" || job.status === \"killed\" || decisionHasRecord(job.id)) return answered();\n", to: "  if (!d) return res.status(404).json({ ok: false, error: \"Job not found\" });\n", also: ["    // A kill, ship or other tap may have settled or answered this card while this tap waited.\n    if (d.pick || job.status === \"shipped\" || job.status === \"killed\" || decisionHasRecord(job.id)) return answered();\n", ""] },
  { name: "D2 settled card accepts a pick", file: "api/jobs.js", groups: ["once"], from: "  if (!d) return res.status(404).json({ ok: false, error: \"Job not found\" });\n  if (d.pick || job.status === \"shipped\" || job.status === \"killed\" || decisionHasRecord(job.id)) return answered();", to: "  if (!d) return res.status(404).json({ ok: false, error: \"Job not found\" });\n  if (d.pick || decisionHasRecord(job.id)) return answered();", also: ["    // A kill, ship or other tap may have settled or answered this card while this tap waited.\n    if (d.pick || job.status === \"shipped\" || job.status === \"killed\" || decisionHasRecord(job.id)) return answered();\n", "    // A kill, ship or other tap may have settled or answered this card while this tap waited.\n    if (d.pick || decisionHasRecord(job.id)) return answered();\n"] },
  { name: "D2 no guard against parallel taps", file: "api/jobs.js", groups: ["once"], from: "  if (decisionPicking.has(key)) return answered();\n", to: "", also: ["    // A kill, ship or other tap may have settled or answered this card while this tap waited.\n    if (d.pick || job.status === \"shipped\" || job.status === \"killed\" || decisionHasRecord(job.id)) return answered();\n", ""] },
  { name: "D2 second tap answers 200 instead of 409", file: "api/jobs.js", groups: ["once"], from: "  const answered = () => res.status(409).json({ ok: false, error: DECISION_ANSWERED_LINE });", to: "  const answered = () => res.status(200).json({ ok: false, error: DECISION_ANSWERED_LINE });" },
  { name: "D2 wrong line 14 wording", file: "api/jobs.js", groups: ["once", "words2"], from: "const DECISION_ANSWERED_LINE = \"This card was already answered.\";", to: "const DECISION_ANSWERED_LINE = \"Already answered.\";" },
  { name: "D2 wrong line 5 wording", file: "api/jobs.js", groups: ["pick", "words2"], from: "message: \"Saved. You picked \" + chosen.label + \".\"", to: "message: \"Saved \" + chosen.label" },
  { name: "D2 rollback on save failure leaves partial state", file: "api/jobs.js", groups: ["save"], from: "    if (!(await save())) {\n      undo();\n      return res.status(503)", to: "    if (!(await save())) {\n      return res.status(503)" },
  { name: "D2 rollback forgets the trail line", file: "api/jobs.js", groups: ["save"], from: "      dropDecision(wrote);\n      mem.moves = movesBefore;\n", to: "      dropDecision(wrote);\n" },
  { name: "D2 rollback forgets the decision record", file: "api/jobs.js", groups: ["save"], from: "      dropDecision(wrote);\n      mem.moves = movesBefore;\n", to: "      mem.moves = movesBefore;\n" },
  { name: "D2 decide-card rollback on save failure omitted", file: "api/jobs.js", groups: ["save"], from: "    const i = mem.jobs.indexOf(job);\n    if (i >= 0) mem.jobs.splice(i, 1);\n", to: "" },
  { name: "D2 r2 legacy seat trails an unrecognized role (employee)", file: "api/jobs.js", groups: ["pick"], from: "  return \"staff\";\n}\nfunction decisionCardOf", to: "  return role || kind || \"staff\";\n}\nfunction decisionCardOf" },
  { name: "D2 r2 no settled re-check after the wait (decide + kill race)", file: "api/jobs.js", groups: ["once"], from: "    if (d.pick || job.status === \"shipped\" || job.status === \"killed\" || decisionHasRecord(job.id)) return answered();\n    const room = decisionCapCheck(acct, null);\n", to: "    const room = decisionCapCheck(acct, null);\n" },
  // ---- Slice D3 history read mutants (api/_desks-http.js) ----
  { name: "D3 decisions flag ignored (falls through to normal history)", file: "api/_desks-http.js", groups: ["d3acct", "d3multi", "d3notice", "d3owner", "d3plain", "d3read", "d3refuse", "d3staff"], from: "    return decisionHistory(req, res, body);\n", to: "" },
  { name: "D3 acct check dropped (owner sees every account)", file: "api/_desks-http.js", groups: ["d3acct", "d3multi", "d3owner", "d3plain"], from: "    const owner = ownerAccts.has(acct);\n", to: "    const owner = ownerAccts.size > 0;\n" },
  { name: "D3 staff sees the team", file: "api/_desks-http.js", groups: ["d3multi", "d3notice", "d3read", "d3staff"], from: "    if (!owner && !staffKeys.has(acct + \"\\u0000\" + desk + \"\\u0000\" + seat)) return;\n", to: "    if (!owner && ![...staffKeys].some((k) => k.indexOf(acct + \"\\u0000\") === 0)) return;\n" },
  { name: "D3 staff seat filter taken from the request", file: "api/_desks-http.js", groups: ["d3staff"], from: "    if (!owner && !staffKeys.has(acct + \"\\u0000\" + desk + \"\\u0000\" + seat)) return;\n", to: "    if (!owner && !staffKeys.has(acct + \"\\u0000\" + desk + \"\\u0000\" + seat) && !(body.seat && [...staffKeys].some((k) => k.indexOf(acct + \"\\u0000\") === 0))) return;\n" },
  { name: "D3 legacy seat or staff treated as owner", file: "api/_desks-http.js", groups: ["d3notice", "d3staff"], from: "    if (isOwner(o.person)) ownerAccts.add(acct);\n", to: "    if (isOwner(o.person) || o.person.role === \"employee\") ownerAccts.add(acct);\n" },
  { name: "D3 staff notice dropped", file: "api/_desks-http.js", groups: ["d3multi", "d3notice"], from: "  if (staff) out.notice = DECISION_NOTICE_LINE;\n", to: "" },
  { name: "D3 staff notice altered", file: "api/_desks-http.js", groups: ["d3multi", "d3notice"], from: "The desk owner can see them.\";\nconst DECISION_EMPTY_LINE", to: "The desk owner can see them\";\nconst DECISION_EMPTY_LINE" },
  { name: "D3 empty label dropped", file: "api/_desks-http.js", groups: ["d3notice"], from: "  if (!items.length) out.empty = DECISION_EMPTY_LINE;\n", to: "" },
  { name: "D3 seat names shown to staff", file: "api/_desks-http.js", groups: ["d3multi", "d3staff"], from: "    if (x.owner) {\n      const sname = nameOf", to: "    if (true) {\n      const sname = nameOf" },
  { name: "D3 whole stored row returned (extra customer/amount/notes fields leak)", file: "api/_desks-http.js", groups: ["d3read"], from: "    DECISION_ROW_KEYS.forEach((k) => { if (x.r[k] !== undefined) out[k] = x.r[k]; });\n", to: "    Object.assign(out, x.r);\n" },
  { name: "D3 returned row is the stored row (not a copy)", file: "api/_desks-http.js", groups: ["d3multi", "d3owner", "d3read", "d3staff"], from: "    DECISION_ROW_KEYS.forEach((k) => { if (x.r[k] !== undefined) out[k] = x.r[k]; });\n", to: "    return x.r;\n" },
  { name: "D3 read writes to mem.decisions", file: "api/_desks-http.js", groups: ["d3read"], from: "  const all = Array.isArray(mem.decisions) ? mem.decisions : [];\n  const ownerAccts", to: "  const all = Array.isArray(mem.decisions) ? mem.decisions : [];\n  all.push({ id: \"d3_read_wrote\" });\n  const ownerAccts" },
  { name: "D3 Desk AI allowed to read decisions", file: "api/_desks-http.js", groups: ["d3refuse"], from: "    if (require(\"./_ais\").actorIsDeskAi(person)) { sawAi = true; return; }\n", to: "" },
  { name: "D3 unopened foreign desk listed", file: "api/_desks-http.js", groups: ["d3acct", "d3staff"], from: "    if (!row || !person) return;\n    if (require(\"./_ais\").actorIsDeskAi(person))", to: "    if (!row || !person) { desks.push({ slug: slug, ok: false, error: \"Desk name or code does not match.\" }); return; }\n    if (require(\"./_ais\").actorIsDeskAi(person))" },
  { name: "D3 desk with no account reads records with no account", file: "api/_desks-http.js", groups: ["d3acct"], from: "    if (!acct) return; // a desk with no account reads nothing\n", to: "", also: ["    if (!acct) return;\n    const seat", "    const seat"] },
  { name: "D3 deleted desk record dropped for the owner", file: "api/_desks-http.js", groups: ["d3acct", "d3multi", "d3owner", "d3plain"], from: "    picked.push({ r: r, owner: owner });\n", to: "    if (!(mem.workspaces || []).some((w) => w && lib.decisionDeskId(w.slug) === String(r.desk))) return;\n    picked.push({ r: r, owner: owner });\n" },
  { name: "D3 decisions: false also reads decisions", file: "api/_desks-http.js", groups: ["d3plain"], from: "(body.decisions === true || body.decisions === \"1\" || body.decisions === \"true\")", to: "(body.decisions != null)" },
  { name: "D3 staff scope ignores desk (colliding seat id leaks across desks)", file: "api/_desks-http.js", groups: ["d3multi"], from: "      if (deskId && seatId) staffKeys.add(acct + \"\\u0000\" + deskId + \"\\u0000\" + seatId);", to: "      if (seatId) staffKeys.add(acct + \"\\u0000\" + seatId);", also: ["!staffKeys.has(acct + \"\\u0000\" + desk + \"\\u0000\" + seat)", "!staffKeys.has(acct + \"\\u0000\" + seat)"] },
  { name: "D3 owner seatName ignores desk (misattributes across desks)", file: "api/_desks-http.js", groups: ["d3multi", "d3staff"], from: "  const nameOf = function (acct, desk, seat) {\n    const live = (mem.workspaces || []).find((w) => w && String(w.accountId || \"\") === acct && lib.decisionDeskId(w.slug) === desk);\n    if (!live) return \"\";\n    const p = (live.people || []).find((x) => x && String(x.id) === seat);\n    return p && p.name ? String(p.name).slice(0, 40) : \"\";\n  };", to: "  const nameOf = function (acct, desk, seat) {\n    const live = (mem.workspaces || []).filter((w) => w && String(w.accountId || \"\") === acct);\n    for (let i = 0; i < live.length; i++) {\n      const p = (live[i].people || []).find((x) => x && String(x.id) === seat);\n      if (p && p.name) return String(p.name).slice(0, 40);\n    }\n    return \"\";\n  };" },
  { name: "D3 deleted desk record sets empty seatName instead of omitting", file: "api/_desks-http.js", groups: ["d3multi", "d3owner"], from: "      const sname = nameOf(String(x.r.acct), String(x.r.desk || \"\"), String(x.r.seat || \"\"));\n      if (sname) out.seatName = sname;", to: "      out.seatName = nameOf(String(x.r.acct), String(x.r.desk || \"\"), String(x.r.seat || \"\"));" },
];

function applyMutant(dir, m) {
  const full = path.join(dir, m.file || J);
  let src = fs.readFileSync(full, "utf8");
  if (src.indexOf(m.from) < 0) return "anchor missing: " + m.name;
  if (src.indexOf(m.from) !== src.lastIndexOf(m.from)) return "anchor not unique: " + m.name;
  if (m.from === m.to) return "mutant changes nothing: " + m.name;
  src = src.split(m.from).join(m.to);
  if (m.also) {
    if (src.indexOf(m.also[0]) < 0) return "second anchor missing: " + m.name;
    if (src.indexOf(m.also[0]) !== src.lastIndexOf(m.also[0])) return "second anchor not unique: " + m.name;
    src = src.split(m.also[0]).join(m.also[1]);
  }
  fs.writeFileSync(full, src);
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
  const snapJobs = fs.readFileSync(path.join(dir, "api/jobs.js"), "utf8");
  const snapDesks = fs.readFileSync(path.join(dir, "api/_desks-http.js"), "utf8");
  const restore = function () { fs.writeFileSync(path.join(dir, J), snap); fs.writeFileSync(path.join(dir, "api/jobs.js"), snapJobs); fs.writeFileSync(path.join(dir, "api/_desks-http.js"), snapDesks); };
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
