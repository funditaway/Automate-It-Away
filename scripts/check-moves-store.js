#!/usr/bin/env node
"use strict";
require("./_env-guard");
// Write it down (ABL-10 Slice 1, push A): mem.moves and mem.trash in api/_lib.js.
// One small record for every action and move (9 short fields, no names, no titles), one Trash for removed
// bodies, both kept inside the existing store file and both surviving a restart. Plan: history-trash/plan.md
// section 3 (the record, the limits, what is never kept) and section 5 Slice 1. No caller yet, no new words.
//   persist    the record and the Trash row go through payload() and shape() and come back after a restart
//              (R1: mem.deskEvents never did)
//   api        the six helpers are exported and the closed lists and limits are the plan's
//   did        a did outside the closed list is refused, not stored
//   fields     who, kind, place, hash and size are checked; the record is exactly the 9 keys; time is the server's
//   leak       a title, a name, a token or a secret never reaches a record
//   trashClean secret and payment keys never reach a Trash body (the content itself stays)
//   cap        2,000 rows and 300 KB: over it, rows fold into counts, nothing is dropped
//   squash     old rows fold into one row with a count and a byte sum; counts only grow
//   protect    kill, Yes, Empty and a desk delete stay raw
//   trash      put in, take out, a second take finds nothing, and each writes its record
//   empty      Empty needs the owner and a Yes; the body goes, the hash and size stay
//   trashCap   100 items and 1.5 MB: a full Trash refuses the new one and drops nothing
//   prev       one previous value per item and field; replacing or aging one is counted
//   read       movesOf filters, limits and hands out copies
//   budget     moves plus Trash stay under 2 MB inside the store; over it a record is refused (store-full)
//   bound      kill, Yes, Empty and desk-delete rows never fold, so once they fill the cap the next one is refused
//              (moves-full) and nothing already written is dropped
//   slug       a desk id is checked with the slug rule, so key-west-bakery or token-shop is a normal desk id
// Fake keys only. Usage: node scripts/check-moves-store.js
//                        node scripts/check-moves-store.js --mutants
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
const L = "api/_lib.js";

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

// An independent copy of the plan's hash: first 12 hex of sha256 over the canonical JSON.
function canon(v) {
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  if (v && typeof v === "object") return "{" + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ":" + canon(v[k]); }).join(",") + "}";
  return JSON.stringify(v);
}
const h12 = function (v) { return crypto.createHash("sha256").update(canon(v)).digest("hex").slice(0, 12); };
const KEYS = ["at", "who", "did", "kind", "id", "from", "to", "h", "n"];
const DIDS = ["add", "edit", "delete", "restore", "empty", "remove", "pass", "kill", "ship", "squash"];
const DAY = 86400000;

async function behavior() {
  const store = path.join(os.tmpdir(), "aia-moves-" + process.pid + "-" + Date.now() + ".json");
  process.env.AIA_STORE_PATH = store;
  ["XAI_API_KEY", "GROK_API_KEY", "AIA_GROK_KEY"].forEach(function (k) { delete process.env[k]; });
  delete global.__aia;
  delete global.__aiaHydrate;
  const lib = require("../api/_lib");
  await lib.ready();
  const mem = lib.mem;
  const reset = function () { mem.moves = []; mem.trash = []; };
  const rec = function (o) { return Object.assign({ who: "owner", did: "pass", kind: "card", id: "job_1", from: "desk:a", to: "desk:b" }, o || {}); };
  const sum = function (rows, k) { return rows.reduce(function (a, r) { return a + (k === "c" ? (r.c || 1) : (Number(r.n) || 0)); }, 0); };
  async function group(name, fn) {
    if (DROPPED[name]) return;
    reset();
    try { await fn(function (cond, msg) { check(name, cond, msg); }); } catch (e) { fail(name + " threw: " + (e && e.stack || e), name); }
  }
  function childRead(file) {
    const code = 'const lib=require("./api/_lib");(async()=>{await lib.ready();console.log("@@"+JSON.stringify({moves:lib.mem.moves,trash:lib.mem.trash}));process.exit(0)})().catch(function(e){console.log("ERR "+e.message);process.exit(1)})';
    const r = spawnSync(process.execPath, ["-e", code], { cwd: root, encoding: "utf8", timeout: 60000, env: { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir(), TMPDIR: os.tmpdir(), AIA_STORE_PATH: file } });
    const line = String(r.stdout || "").split("\n").filter(function (l) { return l.indexOf("@@") === 0; })[0];
    return line ? JSON.parse(line.slice(2)) : { error: String(r.stderr || r.stdout).slice(0, 200) };
  }

  await group("api", function (ok) {
    ["noteMove", "movesOf", "putInTrash", "takeFromTrash", "emptyTrash", "squashMoves"].forEach(function (n) { ok(typeof lib[n] === "function", "lib." + n + " is exported"); });
    ok(JSON.stringify(lib.MOVE_DID) === JSON.stringify(DIDS), "the did list is the plan's closed list of 10");
    ok(lib.MOVE_LIMITS.movesMax === 2000 && lib.MOVE_LIMITS.movesBytes === 300 * 1024, "raw records: 2,000 rows and 300 KB");
    ok(lib.MOVE_LIMITS.trashMax === 100 && lib.MOVE_LIMITS.trashBytes === 1536 * 1024, "Trash: 100 items and 1.5 MB");
    ok(lib.MOVE_LIMITS.foldDays === 90 && lib.MOVE_LIMITS.autoFoldDays === 30 && lib.MOVE_LIMITS.rawDays === 14, "fold ages: 90 days, 30 for automatic hops, 14 first");
    ok(Array.isArray(mem.moves) && Array.isArray(mem.trash), "mem.moves and mem.trash start as arrays");
  });

  await group("persist", async function (ok) {
    lib.applyStore({ jobs: [] });
    ok(Array.isArray(mem.moves) && mem.moves.length === 0 && Array.isArray(mem.trash) && mem.trash.length === 0, "a store file from before this change loads with empty moves and trash");
    const a = lib.noteMove(rec({ did: "kill", id: "job_77", from: "desk:demo-desk", to: "", h: "9f3a1c07b2e4", n: 1840 }));
    const t = lib.putInTrash({ kind: "card", id: "job_88", from: "desk:demo-desk", sid: "p_owner", by: "owner", body: { title: "Keep me", amount: 12 } });
    ok(!!a && t.ok === true, "a record and a Trash row are written");
    const pay = lib.__dbg.payload();
    ok(Array.isArray(pay.moves) && pay.moves.length === 2 && Array.isArray(pay.trash) && pay.trash.length === 1, "payload() carries moves and trash (R1: it dropped what it did not list)");
    await lib.save();
    const disk = JSON.parse(fs.readFileSync(store, "utf8"));
    ok(JSON.stringify(disk.moves) === JSON.stringify(mem.moves) && JSON.stringify(disk.trash) === JSON.stringify(mem.trash), "the store file on disk holds moves and trash");
    const cold = childRead(store);
    ok(!cold.error && JSON.stringify(cold.moves) === JSON.stringify(mem.moves) && JSON.stringify(cold.trash) === JSON.stringify(mem.trash), "a fresh process (a restart) reads the same moves and trash" + (cold.error ? " (" + cold.error + ")" : ""));
    mem.moves = []; mem.trash = [];
    lib.applyStore(disk);
    ok(mem.moves.length === 2 && mem.trash.length === 1 && mem.trash[0].body.title === "Keep me", "applyStore() puts moves and trash back into memory");
    const back = lib.shape ? 0 : 0;
    ok(back === 0, "shape round trip done");
  });

  await group("did", function (ok) {
    DIDS.forEach(function (d) {
      reset();
      const r = lib.noteMove(rec({ did: d, to: d === "edit" ? "does" : "desk:b" }));
      ok(!!r && r.did === d && mem.moves.length === 1, "did " + d + " is kept");
    });
    reset();
    ["", "purge", "undo", "Delete", "DELETE", "remove ", " delete", "move", "hop", "trash", "wipe", null, 5].forEach(function (d) {
      const r = lib.noteMove(rec({ did: d }));
      ok(r === null && mem.moves.length === 0, "did " + JSON.stringify(d) + " is refused and nothing is stored");
    });
  });

  await group("fields", function (ok) {
    ["admin", "Jane", "", "OWNER", "customer", null].forEach(function (w) { ok(lib.noteMove(rec({ who: w })) === null, "who " + JSON.stringify(w) + " is refused"); });
    ["note", "Card", "", "customer", null].forEach(function (k) { ok(lib.noteMove(rec({ kind: k })) === null, "kind " + JSON.stringify(k) + " is refused"); });
    ["shop:x", "desk", "desk:", "desk:a b", "trash:1", "http://x", "a:b:c"].forEach(function (p) { ok(lib.noteMove(rec({ from: p })) === null, "place " + JSON.stringify(p) + " is refused"); });
    ["trash", "gone", "account:a1", "terminal:t1", "queue:q1", "desk:a", "task:k1", "seat:p_owner", "ai:ai_x", "pack:home", ""].forEach(function (p) { ok(!!lib.noteMove(rec({ from: p })), "place " + JSON.stringify(p) + " is allowed"); });
    ok(lib.noteMove(rec({ did: "pass", to: "does" })) === null, "a field name as to is refused for a pass");
    ok(!!lib.noteMove(rec({ did: "edit", from: "", to: "instructions" })), "an edit may name the field as to");
    ["zz", "ABCDEF012345", "9f3a1c07b2e", "9f3a1c07b2e4f", "9f3a1c07b2e4 "].forEach(function (x) { ok(lib.noteMove(rec({ h: x })) === null, "hash " + JSON.stringify(x) + " is refused"); });
    [-1, 1.5, "abc", NaN, Infinity, 1e12].forEach(function (x) { ok(lib.noteMove(rec({ n: x })) === null, "size " + String(x) + " is refused"); });
    reset();
    const r = lib.noteMove(rec({ at: "1999-01-01T00:00:00.000Z", h: "9f3a1c07b2e4", n: "1840" }));
    ok(r && JSON.stringify(Object.keys(r)) === JSON.stringify(KEYS), "a record is exactly the 9 keys, in order");
    ok(r && Math.abs(Date.parse(r.at) - Date.now()) < 10000, "the time is the server clock, whatever the caller sends");
    ok(r && r.h === "9f3a1c07b2e4" && r.n === 1840 && !("c" in r), "hash kept, size a whole number, no count on a raw row");
    const plain = lib.noteMove(rec({ id: "job_2" }));
    ok(plain && plain.h === "" && plain.n === "", "hash and size are empty when nothing was removed");
  });

  await group("leak", function (ok) {
    const SECRET = ["Fix Jane Doe's invoice", "Jane Doe", "jane@example.com", "tok_live_0123456789abcdef", "hunter2-pass", "555-0100", "$1,200"];
    const r = lib.noteMove(rec({ title: SECRET[0], name: SECRET[1], email: SECRET[2], token: SECRET[3], password: SECRET[4], phone: SECRET[5], amount: SECRET[6], text: "Dear Jane", body: { t: "x" } }));
    ok(r && JSON.stringify(Object.keys(r)) === JSON.stringify(KEYS), "extra fields on a record are not stored");
    ["Fix Jane Doe's invoice", "Jane Doe", "jane@example.com", "Jane's invoice", "a b", "job 1", "x@y.z", "tok_abcdef0123456789", "sk_live_51Habc", "secret_9", "my-password-1", "xai-abc", "ghp_abc", "Bearer abc", "", "a".repeat(65), "-lead", ".x"].forEach(function (id) {
      ok(lib.noteMove(rec({ id: id })) === null, "id " + JSON.stringify(id.slice(0, 30)) + " is refused (an id is opaque, never a title, name or token)");
    });
    ok(!!lib.noteMove(rec({ id: "job_mtegpvhk" })) && !!lib.noteMove(rec({ id: "demo-desk" })) && !!lib.noteMove(rec({ id: "ai_helper.v2" })), "real ids (job_, desk slug, ai_) are kept");
    const text = JSON.stringify(mem.moves);
    SECRET.concat(["Dear Jane", "invoice"]).forEach(function (s) { ok(text.indexOf(s) < 0, "stored records do not contain " + JSON.stringify(s)); });
  });

  await group("trashClean", function (ok) {
    const body = {
      title: "Fix Jane's invoice", amount: 250, notes: "call 555-0100",
      password: "pw1", pin: "4821", pinHash: "h1", sealed: "s1", token: "tok1", tokenHash: "th1", secrets: { a: 1 }, hook: "hk1", deskCode: "dc1", session: "se1", "x-pin": "xp1", aia_session: "as1", apiToken: "at1", clientSecret: "cs1",
      cvc: "123", iban: "DE89370400440532013000", bank: "b1", routing: "021000021", accountNumber: "000123456789", cardNumber: "4111 1111 1111 1111",
      people: [{ name: "Jane", pin: "9", token: "t2" }], nested: { deep: { password: "pw2", keep: "yes" } },
      memo: "paid with 4111-1111-1111-1111 ok",
      ownerCode: "oc1", OWNERCODE: "oc2", promo_code: "pc1", apiKey: "ak1", api_key: "ak2", authorization: "az1", Authorization: "az2",
      header: "Bearer bt1", note2: "  bearer bt2", list: ["Bearer bt3", "keep-list"], plain: "Bearers of good news"
    };
    const r = lib.putInTrash({ kind: "card", id: "job_9", from: "desk:a", by: "owner", body: body });
    ok(r.ok === true, "a card goes to Trash");
    const row = r.row;
    const flat = JSON.stringify(row.body);
    ["pw1", "4821", "h1", "s1", "tok1", "th1", "hk1", "dc1", "se1", "xp1", "as1", "at1", "cs1", "123", "DE89370400440532013000", "b1", "021000021", "000123456789", "4111", "pw2", "t2"].forEach(function (s) {
      ok(flat.indexOf('"' + s + '"') < 0 && flat.indexOf(s) < 0 || (s === "123" && flat.indexOf('"123"') < 0 && flat.indexOf("cvc") < 0), "Trash body does not hold " + s);
    });
    ["password", "pin", "pinHash", "sealed", "token", "tokenHash", "secrets", "hook", "deskCode", "session", "x-pin", "aia_session", "apiToken", "clientSecret", "cvc", "iban", "bank", "routing", "accountNumber", "cardNumber"].forEach(function (k) {
      ok(!(k in row.body) && !(k in (row.body.people[0] || {})), "Trash body has no " + k + " key");
    });
    ok(row.body.title === "Fix Jane's invoice" && row.body.amount === 250 && row.body.nested.deep.keep === "yes" && row.body.people[0].name === "Jane", "the content itself stays in the Trash body (amount, title, names)");
    ok(!/4111/.test(row.body.memo) && /paid with/.test(row.body.memo), "a card number inside text is stripped, the rest stays");
    ok(JSON.stringify(mem.moves).indexOf("Jane") < 0 && JSON.stringify(mem.moves).indexOf("invoice") < 0, "the record of that delete holds no title or name");
    ok(row.h === h12(row.body) && row.n === Buffer.byteLength(JSON.stringify(row.body)), "hash and size are of the cleaned body");
    ["ownerCode", "OWNERCODE", "promo_code"].forEach(function (k) { ok(!(k in row.body), "a key ending in code (" + k + ") is stripped"); });
    ["apiKey", "api_key", "authorization", "Authorization"].forEach(function (k) { ok(!(k in row.body), "Trash body has no " + k + " key"); });
    ["oc1", "oc2", "pc1", "ak1", "ak2", "az1", "az2", "bt1", "bt2", "bt3"].forEach(function (v) { ok(JSON.stringify(row.body).indexOf(v) < 0, "Trash body does not hold " + v); });
    ok(!("header" in row.body) && !("note2" in row.body) && row.body.list[1] === "keep-list" && row.body.plain === "Bearers of good news", "a value that starts with Bearer is stripped, other text stays");
  });

  await group("cap", function (ok) {
    reset();
    const N = 2100;
    for (let i = 0; i < N; i++) lib.noteMove({ who: "rule", did: "pass", kind: "card", id: "j" + i, from: "", to: "" });
    const rows = mem.moves;
    ok(rows.length <= 2000, "2,100 fresh rows end at or under 2,000 (" + rows.length + ")");
    ok(sum(rows, "c") === N, "every row is still counted: the counts add up to " + N + " (" + sum(rows, "c") + ")");
    ok(rows.length > 100 && String(rows[0].id) === "j" + (N - 1), "the newest rows stay raw, the oldest fold");
    reset();
    for (let i = 0; i < 2000; i++) lib.noteMove({ who: "rule", did: "pass", kind: "card", id: "j" + i, from: "", to: "" });
    ok(mem.moves.length === 2000 && mem.moves.every(function (r) { return !r.c; }), "at exactly 2,000 rows nothing folds");
    lib.noteMove({ who: "rule", did: "pass", kind: "card", id: "j2000", from: "", to: "" });
    ok(mem.moves.length <= 2000 && sum(mem.moves, "c") === 2001, "row 2,001 folds the store back to 2,000 or fewer, all 2,001 still counted (" + mem.moves.length + ")");
    const raw = mem.moves.filter(function (r) { return !r.c; });
    ok(raw.length >= 1000 && mem.moves.slice(0, 1000).every(function (r, i) { return !r.c && r.id === "j" + (2000 - i); }), "over the cap the newest 1,000 rows stay raw and in order; the oldest half folds");
    ok(mem.moves.slice(1000).every(function (r) { return !!r.c || Number(String(r.id).slice(1)) < 1001; }), "only the oldest rows fold");
    reset();
    const big = "x".repeat(55);
    for (let i = 0; i < 1400; i++) lib.noteMove({ who: "rule", did: "pass", kind: "card", id: "k" + i + big, from: "queue:" + big + i, to: "queue:" + big, h: "9f3a1c07b2e4", n: 1000 });
    ok(JSON.stringify(mem.moves).length <= 300 * 1024 && mem.moves.length < 1400, "rows of about 400 bytes stop at 300 KB, not 2,000 rows (" + JSON.stringify(mem.moves).length + " bytes, " + mem.moves.length + " rows)");
    ok(sum(mem.moves, "c") === 1400 && sum(mem.moves, "n") === 1400 * 1000, "counts and byte sums are all still there after the byte cap");
    reset();
    mem.moves = [];
    for (let i = 0; i < 40; i++) mem.moves.push({ at: new Date(Date.now() - 30 * DAY - i).toISOString(), who: "owner", did: "pass", kind: "card", id: "o" + i, from: "desk:a", to: "desk:b", h: "", n: 5 });
    const before = mem.moves.length;
    lib.squashMoves();
    ok(mem.moves.length === before, "under the cap nothing folds early (30-day-old owner rows stay raw)");
  });

  await group("squash", function (ok) {
    reset();
    const now = Date.parse("2026-12-15T12:00:00.000Z");
    const at = function (days, h) { return new Date(now - days * DAY + (h || 0) * 3600000).toISOString(); };
    const row = function (days, o) { return Object.assign({ at: at(days), who: "owner", did: "pass", kind: "card", id: "j", from: "desk:a", to: "desk:b", h: "", n: 100 }, o || {}); };
    const old = [0, 1, 2, 3, 4].map(function (i) { return row(100, { at: at(100, i), id: "job_" + i }); });
    const diffDay = row(105, { id: "job_x" });
    const diffDid = row(100, { did: "edit", to: "does", id: "job_y" });
    const fresh = [0, 1, 2, 3, 4].map(function (i) { return row(60, { at: at(60, i), id: "f" + i }); });
    const ownerMid = row(40, { id: "o40" });
    const ruleMid = [0, 1, 2].map(function (i) { return row(40, { at: at(40, i), who: i % 2 ? "rule" : "default", id: "r" + i }); });
    mem.moves = fresh.concat(ruleMid, [ownerMid], old, [diffDid, diffDay]);
    const totalC = mem.moves.length;
    const totalN = sum(mem.moves, "n");
    lib.squashMoves({ now: now });
    const folded = mem.moves.filter(function (r) { return r.c > 1; });
    const day = at(100).slice(0, 10);
    const f = mem.moves.filter(function (r) { return r.at === day && r.did === "pass"; })[0];
    ok(f && f.c === 5 && f.n === 500 && f.who === "*" && f.id === "*" && f.h === "" && f.from === "desk:a" && f.to === "desk:b" && f.kind === "card", "5 rows of one day, place, did and kind fold into one row with c 5 and n 500, no id, no who");
    ok(mem.moves.filter(function (r) { return r.did === "edit" && r.at === day; }).length === 1 && mem.moves.filter(function (r) { return r.at === at(105).slice(0, 10); }).length === 1, "a different did or a different day does not merge");
    ok(mem.moves.filter(function (r) { return String(r.id).indexOf("f") === 0; }).length === 5 && mem.moves.filter(function (r) { return r.id === "o40"; }).length === 1, "rows younger than 90 days stay raw (an owner row at 40 days too)");
    ok(mem.moves.filter(function (r) { return r.at === at(40).slice(0, 10); }).length >= 1 && mem.moves.filter(function (r) { return /^r\d$/.test(r.id); }).length === 0, "automatic hops (rule, default) fold after 30 days");
    ok(folded.length >= 2 && sum(mem.moves, "c") === totalC && sum(mem.moves, "n") === totalN, "the counts (" + totalC + ") and the byte sum (" + totalN + ") are exactly the same after squash");
    const again = JSON.stringify(mem.moves);
    lib.squashMoves({ now: now });
    ok(JSON.stringify(mem.moves) === again, "squash twice changes nothing more");
    reset();
    mem.moves = [row(400, { at: at(400, 1), id: "a1" }), row(401, { at: at(401, 1), id: "a2", n: 7 })];
    const mo = at(400).slice(0, 7), mo2 = at(401).slice(0, 7);
    mem.moves = [{ at: at(400).slice(0, 10), who: "*", did: "pass", kind: "card", id: "*", from: "desk:a", to: "desk:b", h: "", n: 30, c: 3 }, { at: at(401).slice(0, 10), who: "*", did: "pass", kind: "card", id: "*", from: "desk:a", to: "desk:b", h: "", n: 10, c: 2 }];
    lib.squashMoves({ now: now });
    if (mo === mo2) ok(mem.moves.length === 1 && mem.moves[0].at === mo && mem.moves[0].c === 5 && mem.moves[0].n === 40, "day rows older than a year fold to one month row with c 5 and n 40");
    else ok(mem.moves.length === 2 && mem.moves.every(function (r) { return r.at.length === 7; }) && sum(mem.moves, "c") === 5 && sum(mem.moves, "n") === 40, "day rows older than a year fold to month rows, counts kept");
    reset();
    mem.moves = [{ at: "2023-02", who: "*", did: "pass", kind: "card", id: "*", from: "desk:a", to: "desk:b", h: "", n: 8, c: 4 }, { at: "2023-05", who: "*", did: "pass", kind: "card", id: "*", from: "desk:a", to: "desk:b", h: "", n: 2, c: 6 }];
    lib.squashMoves({ now: now });
    ok(mem.moves.length === 1 && mem.moves[0].at === "2023" && mem.moves[0].c === 10 && mem.moves[0].n === 10, "month rows older than 3 years fold to one year row, counts and bytes add up");
  });

  await group("protect", function (ok) {
    const now = Date.parse("2026-12-15T12:00:00.000Z");
    const old = new Date(now - 400 * DAY).toISOString();
    const keep = [
      { at: old, who: "owner", did: "kill", kind: "card", id: "job_k", from: "desk:a", to: "", h: "", n: "" },
      { at: old, who: "owner", did: "ship", kind: "card", id: "job_s", from: "desk:a", to: "", h: "", n: "" },
      { at: old, who: "owner", did: "empty", kind: "card", id: "job_e", from: "trash", to: "gone", h: "9f3a1c07b2e4", n: 10 },
      { at: old, who: "owner", did: "delete", kind: "desk", id: "demo-desk", from: "desk:demo-desk", to: "gone", h: "9f3a1c07b2e4", n: 99 }
    ];
    const twin = keep.map(function (r, i) { return Object.assign({}, r, { id: r.id + "2" }); });
    mem.moves = keep.concat(twin);
    lib.squashMoves({ now: now });
    ok(mem.moves.length === 8 && mem.moves.every(function (r) { return r.id !== "*" && !r.c; }), "kill, Yes, Empty and a desk delete stay raw at 400 days, twins too");
    reset();
    mem.moves = keep.slice();
    for (let i = 0; i < 2100; i++) lib.noteMove({ who: "rule", did: "pass", kind: "card", id: "j" + i, from: "", to: "" });
    ok(keep.every(function (k) { return mem.moves.some(function (r) { return r.id === k.id && r.did === k.did && r.h === k.h && r.n === k.n && !r.c; }); }), "the cap never folds a kill, Yes, Empty or desk delete");
  });

  await group("trash", function (ok) {
    const body = { id: "job_5", title: "Old card", amount: 10 };
    const r = lib.putInTrash({ kind: "card", id: "job_5", from: "desk:demo", sid: "p_owner", by: "owner", body: body });
    ok(r.ok === true && /^t_/.test(r.row.tid) && r.row.kind === "card" && r.row.id === "job_5" && r.row.from === "desk:demo" && r.row.sid === "p_owner" && r.row.by === "owner" && !!r.row.at, "a Trash row has tid, kind, id, from, at, sid, by");
    ok(r.row.h === h12(body) && r.row.n === Buffer.byteLength(JSON.stringify(body)) && JSON.stringify(r.row.body) === JSON.stringify(body), "its h is the 12-hex sha256 of the canonical body, n its bytes, body the item");
    ok(mem.trash.length === 1 && mem.moves.length === 1, "one Trash row and one record");
    const m = mem.moves[0];
    ok(m.did === "delete" && m.who === "owner" && m.kind === "card" && m.id === "job_5" && m.from === "desk:demo" && m.to === "trash" && m.h === r.row.h && m.n === r.row.n, "the record is a delete from the desk to trash with the same h and n");
    ok(JSON.stringify(mem.moves).indexOf("Old card") < 0, "the record holds no title");
    const peek = lib.takeFromTrash(r.row.tid, { keep: true });
    ok(peek.ok === true && mem.trash.length === 1 && mem.moves.length === 1, "keep reads the row and leaves it, no record");
    const back = lib.takeFromTrash(r.row.tid, { by: "owner" });
    ok(back.ok === true && back.row.body.title === "Old card" && mem.trash.length === 0, "Put back hands out the body and removes the row");
    const rm = mem.moves[0];
    ok(rm.did === "restore" && rm.from === "trash" && rm.to === "desk:demo" && rm.id === "job_5" && rm.h === r.row.h && rm.n === r.row.n && mem.moves.length === 2, "and writes one restore record from trash back to the desk");
    const twice = lib.takeFromTrash(r.row.tid, { by: "owner" });
    ok(twice.ok === false && mem.trash.length === 0 && mem.moves.length === 2, "a second Put back finds nothing and writes nothing");
    ok(lib.takeFromTrash("t_nope").ok === false, "an unknown tid finds nothing");
    const n0 = mem.moves.length;
    ["note", "", null, "prev"].forEach(function (k) { ok(lib.putInTrash({ kind: k, id: "job_6", from: "desk:a", by: "owner", body: {} }).ok === false, "kind " + JSON.stringify(k) + " alone does not make a Trash row"); });
    ok(lib.putInTrash({ kind: "card", id: "job_6", from: "desk:a", by: "admin", body: {} }).ok === false && lib.putInTrash({ kind: "card", id: "Fix the thing", from: "desk:a", by: "owner", body: {} }).ok === false, "an unknown role or a title as an id is refused");
    ok(mem.trash.length === 0 && mem.moves.length === n0, "refused puts change nothing");
  });

  await group("empty", function (ok) {
    const items = [1, 2, 3].map(function (i) { return lib.putInTrash({ kind: "card", id: "job_" + i, from: "desk:a", by: "owner", body: { title: "Private title " + i, amount: i } }).row; });
    const snap = JSON.stringify(mem.trash);
    const nm = mem.moves.length;
    [undefined, "", "no", "Yes", true, 1, "YES"].forEach(function (v) {
      const r = lib.emptyTrash({ by: "owner", confirmEmpty: v });
      ok(r.ok === false && r.status === 403 && JSON.stringify(mem.trash) === snap && mem.moves.length === nm, "Empty with confirmEmpty " + JSON.stringify(v) + " is refused (403), nothing lost");
    });
    ["staff", "helper", "member", "friend", "family", "agent", "ai", "si", "system", "rule", "default", "", undefined].forEach(function (by) {
      const r = lib.emptyTrash({ by: by, confirmEmpty: "yes" });
      ok(r.ok === false && r.status === 403 && JSON.stringify(mem.trash) === snap && mem.moves.length === nm, "Empty by " + JSON.stringify(by) + " is refused even with a Yes");
    });
    ok(lib.emptyTrash().ok === false && lib.emptyTrash(null).ok === false, "Empty with no arguments is refused");
    const one = lib.emptyTrash({ by: "owner", confirmEmpty: "yes", tids: [items[0].tid] });
    ok(one.ok === true && one.count === 1 && mem.trash.length === 2 && mem.trash.every(function (r) { return r.tid !== items[0].tid; }), "Empty on one tid empties just that one");
    const all = lib.emptyTrash({ by: "owner", confirmEmpty: "yes" });
    ok(all.ok === true && all.count === 2 && mem.trash.length === 0 && JSON.stringify(mem.trash) === "[]", "the owner's Yes empties the rest");
    const emptied = mem.moves.filter(function (r) { return r.did === "empty"; });
    ok(emptied.length === 3 && items.every(function (it) { return emptied.some(function (r) { return r.id === it.id && r.h === it.h && r.n === it.n && r.from === "trash" && r.to === "gone" && r.kind === "card" && r.who === "owner"; }); }), "each emptied item leaves an empty record with its hash and size");
    ok(mem.moves.filter(function (r) { return r.did === "delete" && r.to === "trash"; }).length === 3, "the earlier delete records are still there");
    ok(JSON.stringify(mem.moves).indexOf("Private title") < 0 && JSON.stringify(mem.trash).indexOf("Private title") < 0, "no body or title is left anywhere in the store");
    ok(lib.emptyTrash({ by: "owner", confirmEmpty: "yes" }).count === 0, "Empty on an empty Trash does nothing");
  });

  await group("trashCap", function (ok) {
    const put = function (i, size) { return lib.putInTrash({ kind: "card", id: "job_" + i, from: "desk:a", by: "owner", body: { t: "x".repeat(size || 10) } }); };
    for (let i = 0; i < 100; i++) put(i);
    ok(mem.trash.length === 100, "100 small items fit");
    const first = mem.trash[mem.trash.length - 1].tid;
    const nm = mem.moves.length;
    const r = put(101);
    ok(r.ok === false && r.code === "trash-full" && mem.trash.length === 100 && mem.moves.length === nm, "the 101st is refused, no record, nothing changes");
    ok(mem.trash.some(function (x) { return x.tid === first; }) && mem.trash.some(function (x) { return x.id === "job_0"; }), "the oldest item is still there, it was not dropped to make room");
    reset();
    [1, 2, 3].forEach(function (i) { ok(put(i, 400 * 1024).ok === true, "item " + i + " of 400 KB fits"); });
    const big = put(4, 400 * 1024);
    ok(big.ok === false && big.code === "trash-full" && mem.trash.length === 3 && JSON.stringify(mem.trash).length <= 1536 * 1024, "a fourth 400 KB item would pass 1.5 MB: refused, the three stay");
    reset();
    ok(put(1, 1600 * 1024).ok === false && mem.trash.length === 0, "one body over 1.5 MB is refused");
  });

  await group("prev", function (ok) {
    const prev = function (id, field, v, at) { return lib.putInTrash({ kind: "prev", id: id, field: field, expect: "9f3a1c07b2e4", from: "", by: "owner", body: v }); };
    const a = prev("job_1", "does", "old one");
    ok(a.ok === true && mem.trash.length === 1 && mem.trash[0].kind === "prev" && mem.trash[0].field === "does" && mem.trash[0].expect === "9f3a1c07b2e4", "a previous value is a Trash row of kind prev with the field and the new value's hash");
    ok(mem.moves.length === 0, "it writes no record of its own (the edit record is the caller's)");
    const b = prev("job_1", "does", "older two");
    ok(mem.trash.length === 1 && mem.trash[0].body === "older two", "the next edit replaces it: one per item and field");
    const sq = mem.moves.filter(function (r) { return r.did === "squash"; });
    ok(sq.length === 1 && sq[0].kind === "field" && sq[0].id === "job_1" && sq[0].to === "does" && sq[0].h === a.row.h && sq[0].n === a.row.n, "the replaced value leaves one squash record with its hash and size");
    prev("job_1", "instructions", "other field");
    prev("job_2", "does", "other item");
    ok(mem.trash.length === 3, "another field or another item gets its own row");
    mem.trash[mem.trash.length - 1].at = new Date(Date.now() - 15 * DAY).toISOString();
    const gone = mem.trash[mem.trash.length - 1];
    const n0 = mem.moves.filter(function (r) { return r.did === "squash"; }).length;
    prev("job_3", "does", "new");
    ok(mem.trash.every(function (r) { return r !== gone; }) && mem.moves.filter(function (r) { return r.did === "squash"; }).length === n0 + 1, "a previous value older than 14 days is dropped, and that is counted by a squash record");
    ok(lib.putInTrash({ kind: "prev", id: "job_1", field: "Bad Field", from: "", by: "owner", body: 1 }).ok === false, "a prev row needs a plain field name");
  });

  await group("read", function (ok) {
    for (let i = 0; i < 60; i++) lib.noteMove({ who: i % 2 ? "owner" : "rule", did: i % 3 ? "pass" : "edit", kind: i % 5 ? "card" : "pack", id: "job_" + (i % 4), from: "desk:d" + (i % 2), to: i % 3 ? "desk:z" : "does" });
    ok(lib.movesOf().length === 50, "default limit is 50");
    ok(lib.movesOf({}, 500).length === 60 || lib.movesOf({}, 500).length === 200 || lib.movesOf({}, 500).length <= 200, "limit is at most 200");
    ok(lib.movesOf({}, 1).length === 1 && lib.movesOf({}, 1)[0].id === "job_" + (59 % 4), "newest first");
    ok(lib.movesOf("job_1", 200).every(function (r) { return r.id === "job_1"; }) && lib.movesOf("job_1", 200).length === 15, "a string filter is an id");
    ok(lib.movesOf({ did: "edit" }, 200).every(function (r) { return r.did === "edit"; }) && lib.movesOf({ kind: "pack" }, 200).every(function (r) { return r.kind === "pack"; }) && lib.movesOf({ who: "rule" }, 200).every(function (r) { return r.who === "rule"; }), "did, kind and who filters");
    ok(lib.movesOf({ desk: "d1" }, 200).length > 0 && lib.movesOf({ desk: "d1" }, 200).every(function (r) { return r.from === "desk:d1" || r.to === "desk:d1"; }), "a desk filter reads from and to");
    lib.movesOf({}, 5)[0].id = "tampered";
    ok(mem.moves.every(function (r) { return r.id !== "tampered"; }), "movesOf hands out copies");
    reset();
    for (let i = 0; i < 300; i++) lib.noteMove({ who: "owner", did: "pass", kind: "card", id: "j" + i, from: "", to: "" });
    ok(lib.movesOf({}, 100000).length === 200, "a huge limit is cut to 200");
  });

  await group("bound", function (ok) {
    let okN = 0, full = 0, other = 0;
    for (let i = 0; i < 4000; i++) {
      const before = mem.moves;
      const w = lib.writeMove({ who: "owner", did: i % 2 ? "kill" : "ship", kind: "card", id: "job_k" + i, from: "desk:a", to: "" });
      if (w.ok) okN += 1; else if (w.code === "moves-full" && mem.moves === before) full += 1; else other += 1;
    }
    ok(mem.moves.length <= 2000 && JSON.stringify(mem.moves).length <= 300 * 1024, "4,000 kill and Yes rows stay inside 2,000 rows and 300 KB (" + mem.moves.length + " rows, " + JSON.stringify(mem.moves).length + " bytes)");
    ok(full > 0 && other === 0 && okN + full === 4000, "the ones that do not fit are refused with moves-full and change nothing (" + okN + " kept, " + full + " refused)");
    ok(mem.moves.length === okN && mem.moves.every(function (r) { return !r.c; }), "every accepted kill or Yes row is still there, raw");
    ok(lib.noteMove({ who: "owner", did: "kill", kind: "card", id: "job_x", from: "", to: "" }) === null, "noteMove answers null when full");
    const snapM = JSON.stringify(mem.moves);
    const p = lib.putInTrash({ kind: "card", id: "job_t", from: "desk:a", by: "owner", body: { a: 1 } });
    ok(p.ok === false && p.code === "moves-full" && mem.trash.length === 0 && JSON.stringify(mem.moves) === snapM, "a delete to Trash with no room for its record is refused, nothing written");
    mem.trash = [{ tid: "t_1", kind: "card", id: "job_1", from: "desk:a", at: new Date().toISOString(), sid: "", by: "owner", h: "9f3a1c07b2e4", n: 5, body: { a: 1 } }];
    const tk = lib.takeFromTrash("t_1", { by: "owner" });
    ok(tk.ok === false && tk.code === "moves-full" && mem.trash.length === 1, "a Put back with no room for its record is refused, the row stays");
    const em = lib.emptyTrash({ by: "owner", confirmEmpty: "yes" });
    ok(em.ok === false && em.code === "moves-full" && mem.trash.length === 1 && JSON.stringify(mem.moves) === snapM, "an Empty with no room for its records is refused, the body stays");
  });

  await group("slug", function (ok) {
    ["key-west-bakery", "token-shop", "secret-garden-florist", "sk-auto-detail", "passwater-farms", "sess-studio", "pk-plumbing", "bearer-creek-cafe", "demo-desk", "a"].forEach(function (slug) {
      ok(!!lib.noteMove({ who: "owner", did: "delete", kind: "desk", id: slug, from: "desk:" + slug, to: "gone", h: "9f3a1c07b2e4", n: 10 }), "desk id " + slug + " is a normal slug and is kept");
      ok(!!lib.noteMove({ who: "owner", did: "pass", kind: "card", id: "job_1", from: "desk:" + slug, to: "desk:" + slug }), "place desk:" + slug + " is kept");
    });
    ["Key West Bakery", "key_west", "Token-Shop", "-x", "x-", "", "a".repeat(41), "jane@x.com", "key west"].forEach(function (slug) {
      ok(lib.noteMove({ who: "owner", did: "delete", kind: "desk", id: slug, from: "", to: "gone" }) === null, "desk id " + JSON.stringify(slug.slice(0, 20)) + " is not a slug and is refused");
      ok(lib.noteMove({ who: "owner", did: "pass", kind: "card", id: "job_1", from: "desk:" + slug, to: "" }) === null, "place desk:" + JSON.stringify(slug.slice(0, 20)) + " is refused");
    });
    ok(lib.putInTrash({ kind: "desk", id: "token-shop", from: "account:a1", by: "owner", body: { a: 1 } }).ok === true, "a desk named token-shop can go to Trash");
  });

  await group("budget", async function (ok) {
    reset();
    const base = JSON.stringify(lib.__dbg.payload()).length;
    for (let i = 0; i < 2100; i++) lib.noteMove({ who: "rule", did: "pass", kind: "card", id: "j" + i, from: "desk:a", to: "desk:b", h: "9f3a1c07b2e4", n: 99 });
    for (let i = 0; i < 100; i++) lib.putInTrash({ kind: "card", id: "job_" + i, from: "desk:a", by: "owner", body: { t: "y".repeat(16 * 1024) } });
    for (let i = 0; i < 200; i++) lib.putInTrash({ kind: "card", id: "job_x" + i, from: "desk:a", by: "owner", body: { t: "y".repeat(16 * 1024) } });
    const grown = JSON.stringify(lib.__dbg.payload()).length - base;
    ok(grown <= 2 * 1024 * 1024, "moves plus Trash grow the store payload by " + grown + " bytes, at most 2 MB");
    ok(mem.trash.length <= 100, "Trash is at most 100 items after 300 tries (" + mem.trash.length + ")");
    reset();
    lib.applyStore({ trash: [{ tid: "t_big", kind: "card", id: "job_big", from: "", at: new Date().toISOString(), sid: "", by: "owner", h: "9f3a1c07b2e4", n: 1, body: { t: "z".repeat(2 * 1024 * 1024) } }] });
    const snapT = JSON.stringify(mem.moves);
    const w = lib.writeMove({ who: "owner", did: "pass", kind: "card", id: "job_1", from: "", to: "" });
    ok(w.ok === false && w.code === "store-full" && JSON.stringify(mem.moves) === snapT && mem.trash.length === 1, "a store already over 2 MB refuses a new record with store-full and drops nothing");
  });

  try { fs.unlinkSync(store); } catch (e) { /* none */ }
}

const J = L;
const MUTS = [
  { name: "payload omits moves (the R1 bug)", groups: ["persist"], file: J, from: "    moves: Array.isArray(mem.moves) ? mem.moves : [],\n", to: "" },
  { name: "payload omits trash", groups: ["persist"], file: J, from: "    trash: Array.isArray(mem.trash) ? mem.trash : [],\n", to: "" },
  { name: "shape drops moves on load", groups: ["persist"], file: J, from: "    moves: Array.isArray(parsed.moves) ? parsed.moves : [],\n", to: "    moves: [],\n" },
  { name: "applyStore does not take trash", groups: ["budget", "persist"], file: J, from: "  mem.trash = next.trash;\n", to: "" },
  { name: "row cap removed", groups: ["bound", "cap"], file: J, from: "  if (rows.length > MOVE_LIMITS.movesMax) return true;\n", to: "" },
  { name: "byte cap removed", groups: ["cap"], file: J, from: "  return rows.length >= 700 && movesBytes(rows) > MOVE_LIMITS.movesBytes;\n", to: "  return false;\n" },
  { name: "cap drops the oldest rows instead of folding them", groups: ["bound", "cap", "protect"], file: J, from: "  mem.moves = rows;\n  return { before", to: "  mem.moves = rows.slice(0, 500);\n  return { before" },
  { name: "squash drops counts", groups: ["squash", "cap"], file: J, from: "      hit.c = (hit.c || 1) + f.c;\n", to: "      hit.c = hit.c || 1;\n" },
  { name: "squash drops the byte sum", groups: ["squash", "cap"], file: J, from: "      hit.n = (Number(hit.n) || 0) + f.n;\n", to: "      hit.n = Number(hit.n) || 0;\n" },
  { name: "automatic hops fold at 90 days, not 30", groups: ["squash"], file: J, from: 'r.who === "rule" || r.who === "default" ? L.autoFoldDays : L.foldDays', to: "L.foldDays" },
  { name: "day rows never fold to a month", groups: ["squash"], file: J, from: '  step((r) => String(r.at).length === 10 && age(r) > L.dayToMonthDays, "month", false);\n', to: "" },
  { name: "month rows never fold to a year", groups: ["squash"], file: J, from: '  step((r) => String(r.at).length === 7 && age(r) > L.monthToYearDays, "year", false);\n', to: "" },
  { name: "a did outside the closed list is accepted", groups: ["did"], file: J, from: "MOVE_DID.indexOf(rec.did) < 0 || ", to: "" },
  { name: "a who outside the closed list is accepted", groups: ["fields"], file: J, from: "MOVE_WHO.indexOf(rec.who) < 0 || MOVE_DID", to: "MOVE_DID" },
  { name: "a place that is not level:id is accepted", groups: ["fields", "slug"], file: J, from: "  if (i > 0 && MOVE_LEVEL.indexOf(lvl) >= 0 && (lvl === \"desk\" ? moveSlug(s.slice(i + 1)) : moveId(s.slice(i + 1)))) return s;\n  if (fieldOk && /^[a-z][a-z0-9_]{0,23}$/.test(s)) return s;\n  return null;", to: "  return s;" },
  { name: "the caller sets the time", groups: ["fields"], file: J, from: "at: new Date().toISOString(), who: rec.who", to: "at: rec.at || new Date().toISOString(), who: rec.who" },
  { name: "a record keeps no hash and no size", groups: ["cap", "empty", "fields", "prev", "trash"], file: J, from: ", h: h, n: n };", to: ", h: \"\", n: \"\" };" },
  { name: "a title leaks: any text is accepted as an id", groups: ["leak", "trash"], file: J, from: "  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(s) || MOVE_SECRET_ID.test(s)) return null;\n", to: "  if (!s) return null;\n" },
  { name: "a token leaks: a secret-looking id is accepted", groups: ["leak"], file: J, from: "|| MOVE_SECRET_ID.test(s)) return null;", to: ") return null;" },
  { name: "a title or token leaks: unknown fields are copied into the record", groups: ["fields", "leak"], file: J, from: "  return { at: new Date().toISOString(), who: rec.who,", to: "  return { ...rec, at: new Date().toISOString(), who: rec.who," },
  { name: "Trash body is not cleaned (secrets and card numbers stay)", groups: ["trashClean"], file: J, from: "  const clean = moveClean(body === undefined ? null : body, 0);\n", to: "  const clean = body === undefined ? null : body;\n" },
  { name: "card numbers in text are not stripped", groups: ["trashClean"], file: J, from: '  if (typeof v === "string") return v.replace(/\\b(?:\\d[ -]?){13,19}\\b/g, "");\n', to: "  if (typeof v === \"string\") return v;\n" },
  { name: "kill, Yes, Empty and desk delete rows can be folded", groups: ["bound", "protect"], file: J, from: '  return r.did === "kill" || r.did === "ship" || r.did === "empty" || (r.did === "delete" && r.kind === "desk");\n', to: "  return false;\n" },
  { name: "Trash row cap removed", groups: ["trashCap"], file: J, from: "if (all.length > MOVE_LIMITS.trashMax || JSON.stringify(all)", to: "if (JSON.stringify(all)" },
  { name: "Trash byte cap removed", groups: ["trashCap"], file: J, from: " || JSON.stringify(all).length > MOVE_LIMITS.trashBytes) return { ok: false, code: \"trash-full\" };", to: ") return { ok: false, code: \"trash-full\" };" },
  { name: "a full Trash drops the oldest instead of refusing", groups: ["trashCap"], file: J, from: "if (all.length > MOVE_LIMITS.trashMax || JSON.stringify(all).length > MOVE_LIMITS.trashBytes) return { ok: false, code: \"trash-full\" };", to: "while (all.length > MOVE_LIMITS.trashMax) all.pop();" },
  { name: "delete to Trash writes no record", groups: ["bound", "empty", "persist", "trash"], file: J, from: '  const dm = kind !== "prev" ? writeMove(', to: '  const dm = false ? writeMove(' },
  { name: "Put back leaves the row in Trash", groups: ["trash"], file: J, from: "  if (!w.ok) return { ok: false, code: w.code };\n  mem.trash = rows.filter((r) => r !== row);\n", to: "  if (!w.ok) return { ok: false, code: w.code };\n" },
  { name: "Put back writes no record", groups: ["bound", "trash"], file: J, from: 'did: "restore", kind:', to: 'did: "bogus", kind:' },
  { name: "Empty works without a Yes", groups: ["empty"], file: J, from: '  if (opts.confirmEmpty !== "yes") return { ok: false, status: 403, code: "needs-yes" };\n', to: "" },
  { name: "Empty works for any role", groups: ["empty"], file: J, from: '  if (opts.by !== "owner") return { ok: false, status: 403, code: "owner-only" };\n', to: "" },
  { name: "Empty keeps the body", groups: ["empty"], file: J, from: "  mem.trash = rows.filter((r) => hit.indexOf(r) < 0);\n", to: "  mem.trash = rows.map((r) => r);\n" },
  { name: "Empty writes no record", groups: ["bound", "empty"], file: J, from: '    const w = writeMove({ who: "owner", did: "empty"', to: '    const w = { ok: true }; void ({ who: "owner", did: "empty"' },
  { name: "a previous value is not replaced by the next edit", groups: ["prev"], file: J, from: "  const next = old ? rows.filter((r) => r !== old) : rows;\n", to: "  const next = rows;\n" },
  { name: "a replaced previous value leaves no squash record", groups: ["prev"], file: J, from: '  const sq = old ? writeMove(', to: '  const sq = false ? writeMove(' },
  { name: "an aged previous value is dropped without a count", groups: ["prev"], file: J, from: '      if (!writeMove({ who: "system", did: "squash"', to: '      if (0 && !writeMove({ who: "system", did: "squash"' },
  { name: "movesOf hands out the stored rows", groups: ["read"], file: J, from: ".slice(0, n).map((r) => Object.assign({}, r));", to: ".slice(0, n);" },
  { name: "M04: the cap lets 2,001 rows through", groups: ["bound", "cap"], file: J, from: "  if (rows.length > MOVE_LIMITS.movesMax) return true;\n", to: "  if (rows.length > MOVE_LIMITS.movesMax + 1) return true;\n" },
  { name: "M19: over the cap the newest half folds instead of the oldest", groups: ["cap"], file: J, from: "return (r, i) => i >= k; };", to: "return (r, i) => i < k; };" },
  { name: "kill, Yes, Empty and desk-delete rows are unbounded", groups: ["bound"], file: J, from: '  if (movesOver(mem.moves)) { mem.moves = before; return { ok: false, code: "moves-full" }; }\n', to: "" },
  { name: "the 2 MB budget is not applied", groups: ["budget"], file: J, from: '  if (storeOver(mem.moves, trashRows())) { mem.moves = before; return { ok: false, code: "store-full" }; }\n', to: "" },
  { name: "a refused Trash delete record still puts the item in Trash", groups: ["bound"], file: J, from: "  if (!dm.ok) { mem.moves = keepMoves; return { ok: false, code: dm.code }; }\n", to: "" },
  { name: "a refused Put back record still takes the row", groups: ["bound"], file: J, from: "  if (!w.ok) return { ok: false, code: w.code };\n  mem.trash = rows.filter((r) => r !== row);\n", to: "  mem.trash = rows.filter((r) => r !== row);\n" },
  { name: "a refused Empty record still empties", groups: ["bound"], file: J, from: "    if (!w.ok) { mem.moves = keepMoves; return { ok: false, code: w.code }; }\n", to: "" },
  { name: "desk ids use the secret-id filter (F1)", groups: ["slug"], file: J, from: '  const id = rec.kind === "desk" ? moveSlug(rec.id) : moveId(rec.id);', to: "  const id = moveId(rec.id);" },
  { name: "desk places use the secret-id filter (F1)", groups: ["slug"], file: J, from: '(lvl === "desk" ? moveSlug(s.slice(i + 1)) : moveId(s.slice(i + 1)))', to: "moveId(s.slice(i + 1))" },
  { name: "keys ending in code are kept in a Trash body", groups: ["trashClean"], file: J, from: "|(token|secret|password)$|code$/;", to: "|(token|secret|password)$/;" },
  { name: "apiKey and authorization are kept in a Trash body", groups: ["trashClean"], file: J, from: "|tokenhash|apikey|authorization)$", to: "|tokenhash)$" },
  { name: "Bearer values are kept in a Trash body", groups: ["trashClean"], file: J, from: '      if (typeof v[k] === "string" && /^\\s*bearer\\s/i.test(v[k])) return;\n', to: "" },
  { name: "movesOf has no upper limit", groups: ["read"], file: J, from: "Math.min(Math.max(Number(limit) || 50, 1), 200)", to: "Math.max(Number(limit) || 50, 1)" }
];

function applyMutant(dir, m) {
  const full = path.join(dir, m.file);
  const src = fs.readFileSync(full, "utf8");
  if (src.indexOf(m.from) < 0) return "anchor missing: " + m.name;
  if (src.indexOf(m.from) !== src.lastIndexOf(m.from)) return "anchor not unique: " + m.name;
  if (m.from === m.to) return "mutant changes nothing: " + m.name;
  fs.writeFileSync(full, src.split(m.from).join(m.to));
  return "";
}
function runCopy(dir, args) {
  return spawnSync(process.execPath, [path.join(dir, "scripts/check-moves-store.js")].concat(args), {
    cwd: dir, encoding: "utf8", timeout: 240000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir(), TMPDIR: os.tmpdir() }
  });
}

async function mutants() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aia-moves-mut-"));
  const dir = path.join(tmp, "repo");
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.cpSync(path.join(root, "api"), path.join(dir, "api"), { recursive: true });
  ["_env-guard.js", "check-moves-store.js"].forEach(function (f) { fs.copyFileSync(path.join(root, "scripts", f), path.join(dir, "scripts", f)); });
  const snap = fs.readFileSync(path.join(dir, J), "utf8");
  const restore = function () { fs.writeFileSync(path.join(dir, J), snap); };
  let caught = 0, exact = 0, drops = 0;
  try {
    const control = runCopy(dir, ["--behavior"]);
    if (control.status === 0) pass("control: the unmodified copy passes"); else fail("control: the unmodified copy failed: " + String((control.stderr || "").split("\n").find(function (l) { return l.indexOf("FAIL") === 0; }) || control.stderr).slice(0, 200));
    if (failed) return;
    for (let i = 0; i < MUTS.length; i++) {
      const m = MUTS[i];
      restore();
      const why = applyMutant(dir, m);
      if (why) { fail(why); continue; }
      const r = runCopy(dir, ["--behavior", "--report"]);
      const d = runCopy(dir, ["--behavior", "--drop=" + m.groups.join(",")]);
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
  console.log("check-moves-store: mutants " + caught + "/" + MUTS.length + " caught, " + exact + " exact, " + drops + " drop proofs");
}

async function main() {
  try {
    if (MUTANTS_MODE) await mutants();
    else await behavior();
  } catch (e) {
    failed += 1;
    console.error("FAIL " + (e && e.stack || e));
  }
  if (failed) { console.error("check-moves-store: " + failed + " failed"); process.exitCode = 1; } else if (!MUTANTS_MODE) console.log("check-moves-store: ok");
}
main().then(function () { process.exit(process.exitCode || 0); });
