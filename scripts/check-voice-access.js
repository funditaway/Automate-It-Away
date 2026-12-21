#!/usr/bin/env node
"use strict";
require("./_env-guard");
// Siri / Voice shortcuts, Slice A (read-only voice door + key check), Slice B (add a Drop by voice)
// Slice C (voice key make, list and turn off on the server; password change / sign out everywhere turn keys off)
// and Slice H (search History by voice, read only).
// Slice B: "add a drop ..." / "drop ..." / "add drop ..." makes exactly one waiting card on the key's own desk.
// POST /api/auth?via=voice with JSON { text } and the voice key only in "Authorization: Bearer".
// On main 7001e579 there is no voice door, so this check fails there. Temp store and fake keys only.
// Usage: node scripts/check-voice-access.js
//        node scripts/check-voice-access.js --mutants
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

const L9 = function (title, state) { return "Next: " + title + ". " + state + ". Open AIA to tap Yes or Stop."; };
const L10 = "Nothing needs you right now.";
const L11 = function (n) { return n === 1 ? "1 card needs you." : n + " cards need you."; };
const L13 = "Open AIA to tap Yes, Stop or Kill.";
const L14 = "I can read your next card, tell you how many are waiting, or add a drop.";
const L15 = "Your voice key isn't working. Make a new one on your account.";
const L16 = "Too many tries. Wait a few minutes.";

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
function pass(msg) { passed += 1; console.log("ok   " + msg); }
function check(group, cond, msg) {
  if (DROPPED[group]) return;
  if (cond) pass(msg); else fail(msg, group);
}

function mockRes() {
  return { headers: {}, statusCode: 200, body: null, raw: null, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; this.raw = JSON.stringify(b); return this; }, send(b) { this.raw = b; this.body = b; if (typeof b === "string") { try { this.body = JSON.parse(b); } catch (e) {} } return this; }, end() { return this; } };
}

async function behavior() {
  const store = path.join(os.tmpdir(), "aia-voice-" + process.pid + "-" + Date.now() + ".json");
  process.env.AIA_STORE_PATH = store;
  process.env.AIA_UPLOAD_DIR = path.join(os.tmpdir(), "aia-voice-up-" + process.pid);
  ["XAI_API_KEY", "GROK_API_KEY", "AIA_GROK_KEY"].forEach(function (k) { delete process.env[k]; });
  delete global.__aia;
  delete global.__aiaHydrate;
  const lib = require("../api/_lib");
  const auth = require("../api/auth");
  const jobsHandler = require("../api/jobs");
  const { mem, hashPin, ensurePeople, ready, save } = lib;

  const logged = [];
  const orig = { log: console.log, error: console.error, warn: console.warn, info: console.info };
  ["log", "error", "warn", "info"].forEach(function (k) {
    console[k] = function () { logged.push(Array.prototype.map.call(arguments, String).join(" ")); return orig[k].apply(console, arguments); };
  });

  const shownKeys = [];
  function brief(r) {
    let t = r.statusCode + " " + String(r.raw == null ? JSON.stringify(r.body) : r.raw).replace(/\s+/g, " ").slice(0, 900);
    // The check's own output is captured too: never echo a raw key that a make reply showed once.
    if (r.body && typeof r.body === "object" && typeof r.body.key === "string" && r.body.key) shownKeys.push(r.body.key);
    shownKeys.forEach(function (k) { t = t.split(k).join("<raw key shown once>"); });
    return t;
  }
  function say(r) { return r.body && typeof r.body === "object" ? r.body.say : undefined; }
  async function voice(opts) {
    opts = opts || {};
    const headers = Object.assign({}, opts.headers || {});
    if (opts.key) headers.authorization = "Bearer " + opts.key;
    const query = Object.assign({ via: "voice" }, opts.query || {});
    const url = "/api/auth?" + Object.keys(query).map(function (k) { return encodeURIComponent(k) + "=" + encodeURIComponent(query[k]); }).join("&");
    const res = mockRes();
    await auth({ method: opts.method || "POST", headers: headers, body: opts.body === undefined ? { text: opts.text == null ? "next card" : opts.text } : opts.body, query: query, url: url }, res);
    return res;
  }
  function denied(r) { return r.statusCode === 401 && r.body && r.body.ok === false && say(r) === L15; }

  await ready();
  function desk(slug, pin, people) {
    const shop = { slug: slug, name: slug, biz: slug, pin: hashPin(pin), createdAt: new Date().toISOString(), people: people || [], rules: [] };
    ensurePeople(shop);
    if (!Array.isArray(mem.workspaces)) mem.workspaces = [];
    mem.workspaces.push(shop);
    return shop;
  }
  const alpha = desk("voice-alpha", "4821", [
    { id: "p_owner", name: "Olive Owner", role: "owner", pin: hashPin("4821"), status: "approved" },
    { id: "p_helper", name: "Hank Helper", role: "helper", kind: "helper", status: "approved" },
    { id: "p_other", name: "Otto Other", role: "helper", kind: "helper", status: "approved" },
    { id: "p_gone", name: "Gone Seat", role: "helper", kind: "helper", status: "removed" }
  ]);
  const beta = desk("voice-beta", "1111", [{ id: "p_owner", name: "Bea Owner", role: "owner", pin: hashPin("1111"), status: "approved" }]);
  const gamma = desk("voice-gamma", "2222", [{ id: "p_owner", name: "Gus Owner", role: "owner", pin: hashPin("2222"), status: "approved" }]);
  void beta;

  const K = {
    owner: "vk_owner_alpha_0123456789abcdef",
    helper: "vk_helper_alpha_0123456789abcde",
    beta: "vk_owner_beta_0123456789abcdef0",
    revoked: "vk_revoked_alpha_0123456789abcd",
    nopass: "vk_nopass_gamma_0123456789abcde",
    gone: "vk_gone_alpha_0123456789abcdef01",
    plain: "vk_plain_alpha_0123456789abcdef0",
    rate: "vk_rate_alpha_0123456789abcdef01",
    old: "vk_old_alpha_0123456789abcdef012"
  };
  const now = Date.now();
  const ago = function (days) { return new Date(now - days * 86400000).toISOString(); };
  function keyRow(id, key, ws, pid, extra) {
    return Object.assign({ id: id, keyHash: hashPin("voice|" + key), workspace: ws, personId: pid, scope: "read", createdAt: ago(10), lastUsedAt: "", revokedAt: "" }, extra || {});
  }
  if (!Array.isArray(mem.accounts)) mem.accounts = [];
  const accA = { id: "acc_voice_alpha", email: "olive@example.test", password: "hashed-password-placeholder", desks: ["voice-alpha"], voiceKeys: [
    keyRow("k_owner", K.owner, "voice-alpha", "p_owner"),
    keyRow("k_helper", K.helper, "voice-alpha", "p_helper"),
    keyRow("k_revoked", K.revoked, "voice-alpha", "p_owner", { revokedAt: ago(1) }),
    keyRow("k_gone", K.gone, "voice-alpha", "p_gone"),
    keyRow("k_plain", K.plain, "voice-alpha", "p_owner", { keyHash: K.plain }),
    keyRow("k_rate", K.rate, "voice-alpha", "p_owner"),
    keyRow("k_old", K.old, "voice-alpha", "p_owner", { createdAt: ago(900) })
  ] };
  const accB = { id: "acc_voice_beta", email: "bea@example.test", password: "hashed-password-placeholder", desks: ["voice-beta"], voiceKeys: [keyRow("k_beta", K.beta, "voice-beta", "p_owner")] };
  const accG = { id: "acc_voice_gamma", email: "", desks: ["voice-gamma"], voiceKeys: [keyRow("k_nopass", K.nopass, "voice-gamma", "p_owner")] };
  mem.accounts.push(accA, accB, accG);
  function keyOf(id) { return accA.voiceKeys.concat(accB.voiceKeys, accG.voiceKeys).find(function (k) { return k.id === id; }); }

  const savedFirstStatus = "waiting";
  const longNotes = (function () {
    const words = [];
    for (let i = 0; i < 90; i++) words.push("word" + String(i).padStart(2, "0"));
    return words.join(" ");
  })();
  if (!Array.isArray(mem.jobs)) mem.jobs = [];
  const jobs = [
    { id: "j_done", workspace: "voice-alpha", title: "ALPHA-DONE-CARD", status: "shipped", createdAt: ago(3) },
    { id: "j_killed", workspace: "voice-alpha", title: "ALPHA-KILLED-CARD", status: "killed", createdAt: ago(3) },
    { id: "j_run", workspace: "voice-alpha", title: "ALPHA-RUNNING-CARD", status: "out", createdAt: ago(3) },
    { id: "j_first", workspace: "voice-alpha", title: "Call Dana about the quote", status: "waiting", notes: longNotes, from: "drop", contactName: "Dana Sender", amount: 4321, ask: 4321,
      output: "OUTPUT-SECRET-TEXT", result: "RESULT-SECRET-TEXT", draft: "DRAFT-SECRET-TEXT",
      thread: [{ from: "Desk AI", text: "THREAD-SECRET-REPLY" }], replies: [{ from: "Olive Owner", text: "REPLY-SECRET-TEXT" }], createdAt: ago(1) },
    { id: "j_other", workspace: "voice-alpha", title: "Other seat card", status: "exception", assignee: "Otto Other", assigneeId: "p_other", waitingOn: "helper", notes: "OTHER-SEAT-NOTES", createdAt: ago(1) },
    { id: "j_helper", workspace: "voice-alpha", title: "Helper card one", status: "exception", assignee: "Hank Helper", assigneeId: "p_helper", waitingOn: "helper", notes: "HELPER-NOTES", from: "Olive Owner", createdAt: ago(2) },
    { id: "j_second", workspace: "voice-alpha", title: "Owner held card", status: "held", notes: "Second notes", whoTapped: "Pat Tapped", createdAt: ago(1) },
    { id: "j_info", workspace: "voice-alpha", title: "Waiting on info card", status: "exception", waitingOn: "info", createdAt: ago(1) },
    { id: "j_beta", workspace: "voice-beta", title: "BETA-SECRET-CARD", status: "waiting", notes: "BETA-NOTES", createdAt: ago(2) },
    { id: "j_gamma", workspace: "voice-gamma", title: "GAMMA-CARD", status: "waiting", createdAt: ago(1) }
  ];
  jobs.forEach(function (j) { mem.jobs.push(j); });
  await save();

  function snapshot() {
    return JSON.stringify({ jobs: mem.jobs, workspaces: mem.workspaces, money: mem.money || [], sessions: mem.sessions || [], audit: mem.audit || [], inbox: mem.inbox || [] });
  }
  const before = snapshot();

  // ---- Key check ----
  const noKey = await voice({ text: "next card" });
  check("auth", denied(noKey), "missing key: 401 line 15: " + brief(noKey));
  const badKey = await voice({ key: "vk_not_a_real_key_000", text: "next card" });
  check("auth", denied(badKey), "invalid key: 401 line 15: " + brief(badKey));
  const basic = await voice({ headers: { authorization: "Basic " + K.owner }, text: "next card" });
  check("auth", denied(basic), "key not sent as Bearer: 401 line 15: " + brief(basic));
  const revoked = await voice({ key: K.revoked, text: "next card" });
  check("revoked", denied(revoked), "revoked key: 401 line 15: " + brief(revoked));
  const nopass = await voice({ key: K.nopass, text: "next card" });
  check("nopass", denied(nopass) && brief(nopass).indexOf("GAMMA-CARD") < 0, "key on an account with no password: 401 line 15: " + brief(nopass));
  const gone = await voice({ key: K.gone, text: "next card" });
  check("auth", denied(gone), "key for a removed seat: 401 line 15: " + brief(gone));
  const plain = await voice({ key: K.plain, text: "next card" });
  check("plain", denied(plain), "key stored in plain text is not accepted: 401 line 15: " + brief(plain));
  const rawHash = await voice({ key: hashPin("voice|" + K.owner), text: "next card" });
  check("auth", denied(rawHash), "the stored hash sent as the key: 401 line 15: " + brief(rawHash));

  const qCases = [
    ["key in ?key=", { key: K.owner }, {}],
    ["key in ?token=", { token: K.owner }, {}],
    ["key in ?voiceKey=", { voiceKey: K.owner }, {}],
    ["key in ?voice_key=", { voice_key: K.owner }, {}],
    ["key in ?api_key=", { api_key: K.owner }, {}],
    ["wrong key in ?key= with good header", { key: "vk_wrong" }, {}]
  ];
  for (const c of qCases) {
    const r = await voice({ key: c[1].key === "vk_wrong" ? K.owner : undefined, query: c[1], text: "next card" });
    check("urlkey", denied(r) && brief(r).indexOf("Call Dana") < 0, c[0] + ": 401 line 15: " + brief(r));
  }
  const urlOnly = mockRes();
  await auth({ method: "POST", headers: {}, body: { text: "next card" }, query: {}, url: "/api/auth?via=voice&key=" + encodeURIComponent(K.owner) }, urlOnly);
  check("urlkey", denied(urlOnly), "key only in the raw URL query (no parsed query): 401 line 15: " + brief(urlOnly));
  const getQ = await voice({ method: "GET", query: { key: K.owner } });
  check("urlkey", denied(getQ), "GET with key in query: 401 line 15: " + brief(getQ));

  // ---- Next card ----
  // Owner: Queue order is the stored order, so the first open card in the store is the owner's next card.
  const hj = jobs.find(function (j) { return j.id === "j_helper"; });
  const nx = await voice({ key: K.owner, text: "What's my next card?" });
  const wantNotes = (function () { const cut = longNotes.slice(0, 301); return cut.slice(0, cut.lastIndexOf(" ")); })();
  const wantNext = L9("Call Dana about the quote", "Needs you") + " Notes: " + wantNotes + " From Dana Sender.";
  check("next", nx.statusCode === 200 && nx.body && nx.body.ok === true && say(nx) === wantNext, "owner next card is the first open card in Queue order: line 9 + 17 (cut at a word break) + 18: " + brief(nx));
  check("trim", nx.statusCode === 200 && String(say(nx)).indexOf(" Notes: " + wantNotes + " From") >= 0 && wantNotes.length <= 300 && longNotes.charAt(wantNotes.length) === " ", "notes cut at about 300 chars at a word break (" + wantNotes.length + " chars)");
  check("sender", nx.statusCode === 200 && / From Dana Sender\.$/.test(String(say(nx))), "sender from History whoOf (who tapped, else from, else contact name), jargon 'drop' skipped");
  const nxText = brief(nx);
  check("leak", nx.statusCode === 200 && !/OUTPUT-SECRET|RESULT-SECRET|DRAFT-SECRET|THREAD-SECRET|REPLY-SECRET|4321|BETA-SECRET|OTHER-SEAT|Helper card/.test(nxText), "next card never speaks output, result, draft, thread replies, amounts, or other seats/desks: " + nxText);
  const held = jobs.find(function (j) { return j.id === "j_first"; });
  held.status = "shipped";
  const nx2 = await voice({ key: K.owner, text: "next" });
  check("next", nx2.statusCode === 200 && say(nx2) === L9("Other seat card", "Waiting on a person") + " Notes: OTHER-SEAT-NOTES", "next open card in Queue order after earlier ones are done: " + brief(nx2));
  const oj = jobs.find(function (j) { return j.id === "j_other"; });
  oj.status = "shipped";
  hj.status = "shipped";
  const nx3 = await voice({ key: K.owner, text: "next" });
  check("next", nx3.statusCode === 200 && say(nx3) === L9("Owner held card", "Waiting on the owner") + " Notes: Second notes From Pat Tapped.", "held state, who tapped as sender: " + brief(nx3));
  held.status = "waiting";
  oj.status = "exception";
  hj.status = "exception";

  const hn = await voice({ key: K.helper, text: "read my next card" });
  check("seat", hn.statusCode === 200 && say(hn) === L9("Helper card one", "Waiting on a person") + " Notes: HELPER-NOTES" && brief(hn).indexOf("Olive") < 0, "helper seat key reads its own seat's card, not the owner's or another seat's; another person's name masked as on the seat's own GET: " + brief(hn));
  const bn = await voice({ key: K.beta, text: "next card" });
  check("desk", bn.statusCode === 200 && say(bn) === L9("BETA-SECRET-CARD", "Needs you") + " Notes: BETA-NOTES", "other desk key reads only its own desk: " + brief(bn));
  const bodyDesk = await voice({ key: K.beta, body: { text: "next card", workspace: "voice-alpha", desk: "voice-alpha", personId: "p_owner" } });
  check("desk", bodyDesk.statusCode === 200 && String(say(bodyDesk)).indexOf("BETA-SECRET-CARD") >= 0 && brief(bodyDesk).indexOf("Call Dana") < 0, "body naming another desk or seat is ignored: " + brief(bodyDesk));
  const hdrDesk = await voice({ key: K.beta, headers: { "x-workspace": "voice-alpha" }, text: "next card" });
  check("desk", hdrDesk.statusCode === 200 && String(say(hdrDesk)).indexOf("BETA-SECRET-CARD") >= 0, "x-workspace naming another desk is ignored: " + brief(hdrDesk));

  // ---- Count ----
  const c1 = await voice({ key: K.owner, text: "How many cards need me?" });
  const ownerCount = 4; // j_helper, j_first, j_other, j_second (info card waits on the sender, not the seat)
  check("count", c1.statusCode === 200 && say(c1) === L11(ownerCount), "owner count: line 11 plural (" + ownerCount + "): " + brief(c1));
  const c2 = await voice({ key: K.helper, text: "count" });
  check("count", c2.statusCode === 200 && say(c2) === "1 card needs you.", "helper count: line 11 singular, own seat only: " + brief(c2));
  const c3 = await voice({ key: K.beta, text: "how many are waiting" });
  check("count", c3.statusCode === 200 && say(c3) === "1 card needs you.", "other desk count: own desk only: " + brief(c3));

  // ---- Refusals and unknown ----
  for (const t of ["yes", "Yes, ship it", "stop that card", "kill the next card", "please tap yes on the next one"]) {
    const r = await voice({ key: K.owner, text: t });
    check("refuse", r.statusCode === 200 && say(r) === L13, "\"" + t + "\": line 13: " + brief(r));
  }
  for (const t of ["tell me a joke", "", "find Dana", "dropbox is full"]) {
    const r = await voice({ key: K.owner, text: t });
    check("unknown", r.statusCode === 200 && say(r) === L14, "unknown \"" + t + "\": line 14: " + brief(r));
  }
  const paid = await voice({ key: K.owner, text: "mark it paid and sold for 50" });
  check("unknown", paid.statusCode === 200 && say(paid) === L14, "money words: line 14, nothing written: " + brief(paid));

  // ---- Empty ----
  const bRow = jobs.find(function (j) { return j.id === "j_beta"; });
  const bStatus = bRow.status;
  bRow.status = "shipped";
  const e1 = await voice({ key: K.beta, text: "next card" });
  const e2 = await voice({ key: K.beta, text: "how many" });
  bRow.status = bStatus;
  check("empty", e1.statusCode === 200 && say(e1) === L10, "next card with nothing waiting: line 10: " + brief(e1));
  check("empty", e2.statusCode === 200 && say(e2) === L10, "count 0: line 10: " + brief(e2));

  // ---- lastUsedAt, no expiry, rate limit ----
  const old = await voice({ key: K.old, text: "how many" });
  check("expiry", old.statusCode === 200, "a key made 900 days ago still works (no auto-expiry): " + brief(old));
  const lu = keyOf("k_owner").lastUsedAt;
  check("lastused", !!lu && Math.abs(Date.parse(lu) - Date.now()) < 120000, "lastUsedAt updated on the key row: " + lu);
  let rateOk = true, rateBrief = "";
  for (let i = 1; i <= 30; i++) {
    const r = await voice({ key: K.rate, text: "how many" });
    if (r.statusCode !== 200) { rateOk = false; rateBrief = "call " + i + ": " + brief(r); break; }
  }
  check("rate", rateOk, "rate limit: first 30 calls in 10 minutes answered " + rateBrief);
  const r31 = await voice({ key: K.rate, text: "how many" });
  check("rate", r31.statusCode === 429 && r31.body && r31.body.ok === false && say(r31) === L16, "rate limit: 31st call is 429 line 16: " + brief(r31));
  const other = await voice({ key: K.helper, text: "how many" });
  check("rate", other.statusCode === 200, "rate limit is per key: another key still answered: " + brief(other));
  const rr = keyOf("k_rate");
  rr.calls = (rr.calls || []).map(function (t) { return t - 11 * 60 * 1000; });
  const rLater = await voice({ key: K.rate, text: "how many" });
  check("rate", rLater.statusCode === 200, "rate limit: after 10 minutes the key is answered again: " + brief(rLater));

  // ---- No mutations beyond the key rows (read-only calls only; Slice B Drops are checked below) ----
  check("nomut", snapshot() === before, "no change to cards, desks, money, sessions, audit or inbox");
  const disk = fs.existsSync(store) ? fs.readFileSync(store, "utf8") : "";
  const secrets = Object.keys(K).map(function (k) { return K[k]; });
  check("nostore", disk.length > 0 && secrets.filter(function (k) { return k !== K.plain; }).every(function (k) { return disk.indexOf(k) < 0; }) && disk.indexOf(hashPin("voice|" + K.owner)) >= 0, "store keeps only the hash hashPin(\"voice|\" + key), never the key");
  check("nolog", secrets.every(function (k) { return logged.every(function (l) { return l.indexOf(k) < 0; }); }) && logged.every(function (l) { return l.indexOf(hashPin("voice|" + K.owner)) < 0; }), "the key and its hash are never logged");

  // ---- Slice B: add a Drop by voice ----
  const L12 = function (title) { return "Added to your queue: " + title + ". You still tap Yes or Stop."; };
  K.drop = "vk_drop_alpha_0123456789abcdef01";
  K.dropcap = "vk_dropcap_alpha_0123456789abcde";
  K.inactive = "vk_inactive_alpha_0123456789abcd";
  K.nostatus = "vk_nostatus_alpha_0123456789abcd";
  accA.voiceKeys.push(
    keyRow("k_drop", K.drop, "voice-alpha", "p_helper"),
    keyRow("k_dropcap", K.dropcap, "voice-alpha", "p_owner"),
    keyRow("k_inactive", K.inactive, "voice-alpha", "p_inactive"),
    keyRow("k_nostatus", K.nostatus, "voice-alpha", "p_nostatus")
  );
  alpha.people.push({ id: "p_inactive", name: "Ivy Inactive", role: "helper", kind: "helper", status: "inactive" });
  alpha.people.push({ id: "p_nostatus", name: "Ned Legacy", role: "helper", kind: "helper" });
  await save();
  function ids() { return new Set(mem.jobs.map(function (j) { return j.id; })); }
  function newJobs(before) { return mem.jobs.filter(function (j) { return !before.has(j.id); }); }
  function moneySnap() {
    const out = {};
    Object.keys(mem).forEach(function (k) { if (/money|collect|pay|charge|ledger|invoice|wallet|payout|sale|order/i.test(k)) out[k] = mem[k]; });
    return JSON.stringify(out);
  }
  function openWaiting(j) { return j && ["waiting", "held", "exception"].indexOf(String(j.status)) >= 0; }
  const moneyBefore = moneySnap();

  // Probe cleanup 1: seat status allowlist.
  const inact = await voice({ key: K.inactive, text: "how many" });
  check("seatstatus", denied(inact), "key whose seat has unknown status inactive: 401 line 15: " + brief(inact));
  const inactDrop = await voice({ key: K.inactive, text: "add a drop buy milk" });
  check("seatstatus", denied(inactDrop), "inactive seat key cannot add a Drop: 401 line 15: " + brief(inactDrop));
  const nost = await voice({ key: K.nostatus, text: "how many" });
  check("seatstatus", nost.statusCode === 200, "seat with no status (legacy open seat) still works: " + brief(nost));

  // Probe cleanup 2: lastUsedAt not bumped on 429 (30 calls / 10 min).
  const rateRow = keyOf("k_rate");
  rateRow.calls = [];
  for (let i = 0; i < 30; i++) rateRow.calls.push(Date.now());
  rateRow.lastUsedAt = "2020-01-01T00:00:00.000Z";
  await save();
  const r429 = await voice({ key: K.rate, text: "how many" });
  check("lastused429", r429.statusCode === 429 && say(r429) === L16 && rateRow.lastUsedAt === "2020-01-01T00:00:00.000Z", "30/10-min cap: 429 line 16 and lastUsedAt not bumped (" + rateRow.lastUsedAt + "): " + brief(r429));
  const r429d = await voice({ key: K.rate, text: "add a drop should not land" });
  check("lastused429", r429d.statusCode === 429 && rateRow.lastUsedAt === "2020-01-01T00:00:00.000Z", "30/10-min cap on a Drop: 429 and lastUsedAt not bumped: " + brief(r429d));
  check("dropcap", !mem.jobs.some(function (j) { return String(j.notes || "") === "should not land"; }), "30/10-min cap on a Drop creates no card");
  rateRow.calls = [];

  // One-card Drop creation.
  const dropCases = [
    ["add a drop buy oat milk", "buy oat milk"],
    ["Drop call the plumber", "call the plumber"],
    ["ADD DROP water the plants", "water the plants"],
    ["Add a drop: renew the permit", "renew the permit"],
    ["drop, pick up the mail", "pick up the mail"],
    ["  add a drop - book the dentist  ", "book the dentist"]
  ];
  for (const c of dropCases) {
    const b = ids();
    const r = await voice({ key: K.drop, text: c[0] });
    const made = newJobs(b);
    const j = made[0];
    check("drop", r.statusCode === 200 && r.body && r.body.ok === true && say(r) === L12(c[1]) && made.length === 1, "\"" + c[0] + "\": one card, line 12: " + brief(r) + " made=" + made.length);
    check("dropwait", made.length === 1 && j.workspace === "voice-alpha" && openWaiting(j) && j.waitingOn === "person" && j.charged === false && !j.faceStamp, "\"" + c[0] + "\": card on the key's desk, waiting on a person, not charged, no face: " + JSON.stringify(j && { ws: j.workspace, st: j.status, wo: j.waitingOn, ch: j.charged }));
    check("dropwho", made.length === 1 && j.whoTappedId === "p_helper" && !j.assigneeId, "\"" + c[0] + "\": who tapped is the key's own seat: " + JSON.stringify(j && { who: j.whoTapped, id: j.whoTappedId, a: j.assigneeId }));
  }
  // Fan-out: a dictated list still makes exactly one card.
  for (const t of ["add a drop buy milk\ncall Sam\nfix roof", "drop eggs, bread, butter", "add a drop\n- one\n- two\n- three"]) {
    const b = ids();
    const r = await voice({ key: K.drop, text: t });
    const made = newJobs(b);
    check("dropfan", r.statusCode === 200 && made.length === 1 && !made[0].parentId && !(made[0].custom && made[0].custom.dropTotal), "list \"" + t.replace(/\n/g, "\\n") + "\" makes exactly one card: made=" + made.length + " " + brief(r));
  }

  // Body / headers cannot set desk, seat, status, amount or who tapped.
  {
    const b = ids();
    const r = await voice({ key: K.drop, headers: { "x-workspace": "voice-beta" }, body: {
      text: "add a drop check the roof", workspace: "voice-beta", desk: "voice-beta", slug: "voice-beta",
      personId: "p_owner", seat: "p_owner", assignee: "Olive Owner", assigneeId: "p_owner", handTo: "Olive Owner",
      status: "shipped", amount: 777, ask: 777, charged: true, whoTapped: "Olive Owner", whoTappedId: "p_owner",
      title: "BODY-TITLE", notes: "BODY-NOTES", kind: "list", face: "x", custom: { face: { what: "x" } }
    } });
    const made = newJobs(b);
    const j = made[0] || {};
    check("dropbody", r.statusCode === 200 && made.length === 1 && j.workspace === "voice-alpha", "body/header naming another desk is ignored: card on the key's desk: " + JSON.stringify({ n: made.length, ws: j.workspace }));
    check("dropbody", made.length === 1 && j.whoTappedId === "p_helper" && String(j.assigneeId || "") !== "p_owner" && String(j.assignee || "") !== "Olive Owner", "body naming another seat / assignee / who tapped is ignored: " + JSON.stringify({ who: j.whoTapped, id: j.whoTappedId, a: j.assignee, aid: j.assigneeId }));
    check("dropbody", made.length === 1 && openWaiting(j) && j.status !== "shipped", "body status shipped is ignored: " + j.status);
    check("dropbody", made.length === 1 && j.amount == null && j.ask == null && j.charged === false, "body amount/ask/charged ignored: " + JSON.stringify({ amount: j.amount, ask: j.ask, charged: j.charged }));
    check("dropbody", made.length === 1 && String(j.title).indexOf("BODY") < 0 && String(j.notes).indexOf("BODY") < 0 && !j.faceStamp && !(j.custom && j.custom.face && j.custom.face.what === "x"), "body title/notes/face ignored; card text is the dictated text: " + JSON.stringify({ t: j.title, n: j.notes }));
  }

  // Money words in dictated text: one normal waiting card, no money row (Collect HOLD).
  for (const t of ["add a drop charge $500 to the client", "drop invoice $250 and mark paid", "add drop sold 3 items for 90 dollars, collect payment"]) {
    const b = ids();
    const mb = moneySnap();
    const r = await voice({ key: K.drop, text: t });
    const made = newJobs(b);
    const j = made[0] || {};
    check("dropmoney", r.statusCode === 200 && made.length === 1 && openWaiting(j) && j.amount == null && j.ask == null && j.charged === false && moneySnap() === mb, "\"" + t + "\": one waiting card, no amount, no charge, no money row: " + JSON.stringify({ n: made.length, st: j.status, amount: j.amount, ask: j.ask, ch: j.charged, money: moneySnap() === mb }));
  }
  check("dropmoney", moneySnap() === moneyBefore, "no money/collect rows written by any voice Drop");

  // Empty drop text: line 14, no card, not counted toward the 20/day cap.
  for (const t of ["add a drop", "drop", "add drop   ", "Add a drop:", "drop,", "DROP!"]) {
    const b = ids();
    const dBefore = JSON.stringify(keyOf("k_drop").drops || []);
    const r = await voice({ key: K.drop, text: t });
    check("dropempty", r.statusCode === 200 && say(r) === L14 && newJobs(b).length === 0 && JSON.stringify(keyOf("k_drop").drops || []) === dBefore, "empty drop \"" + t + "\": line 14, no card, not counted: " + brief(r) + " made=" + newJobs(b).length);
  }

  // 20 Drops a day per voice key.
  {
    const capRow = keyOf("k_dropcap");
    let okAll = true, why = "";
    for (let i = 1; i <= 20; i++) {
      const b = ids();
      const r = await voice({ key: K.dropcap, text: "add a drop cap item " + i });
      if (r.statusCode !== 200 || newJobs(b).length !== 1) { okAll = false; why = "drop " + i + ": " + brief(r); break; }
    }
    check("dropcap", okAll, "20 Drops in a day: each makes one card " + why);
    capRow.lastUsedAt = "2020-01-01T00:00:00.000Z";
    await save();
    const b21 = ids();
    const r21 = await voice({ key: K.dropcap, text: "add a drop cap item 21" });
    check("dropcap", r21.statusCode === 429 && r21.body && r21.body.ok === false && say(r21) === L16 && newJobs(b21).length === 0, "21st Drop in a day: 429 line 16, no card: " + brief(r21) + " made=" + newJobs(b21).length);
    check("lastused429", r21.statusCode === 429 && capRow.lastUsedAt === "2020-01-01T00:00:00.000Z", "20/day Drop cap: lastUsedAt not bumped (" + capRow.lastUsedAt + ")");
    const rd = await voice({ key: K.dropcap, text: "how many" });
    check("dropcap", rd.statusCode === 200, "Drop cap only limits Drops: a read on the same key is still answered: " + brief(rd));
    const otherKey = await voice({ key: K.owner, text: "add a drop other key item" });
    check("dropcap", otherKey.statusCode === 200, "Drop cap is per key: another key can still Drop: " + brief(otherKey));
    capRow.drops = (capRow.drops || []).map(function (t) { return t - 25 * 60 * 60 * 1000; });
    const bLater = ids();
    const rLater = await voice({ key: K.dropcap, text: "add a drop after a day" });
    check("dropcap", rLater.statusCode === 200 && newJobs(bLater).length === 1, "Drop cap: after 24 hours the key can Drop again: " + brief(rLater));
  }

  // ---- A voice key never acts as a session ----
  async function jobsGet(headers) {
    const res = mockRes();
    await jobsHandler({ method: "GET", headers: headers, query: { workspace: "voice-alpha" }, url: "/api/jobs?workspace=voice-alpha" }, res);
    return res;
  }
  async function authGet(headers) {
    const res = mockRes();
    await auth({ method: "GET", headers: headers, query: { workspace: "voice-alpha" }, url: "/api/auth?workspace=voice-alpha" }, res);
    return res;
  }
  const ownerOk = await jobsGet({ "x-workspace": "voice-alpha", "x-pin": "4821" });
  check("session", ownerOk.statusCode === 200, "sanity: owner desk code reads GET /api/jobs: " + brief(ownerOk));
  const asSession = await jobsGet({ "x-workspace": "voice-alpha", "x-session": K.owner });
  check("session", asSession.statusCode !== 200 && brief(asSession).indexOf("Call Dana") < 0, "voice key as X-Session on GET /api/jobs: refused: " + brief(asSession));
  const asPin = await jobsGet({ "x-workspace": "voice-alpha", "x-pin": K.owner });
  check("session", asPin.statusCode !== 200 && brief(asPin).indexOf("Call Dana") < 0, "voice key as X-Pin on GET /api/jobs: refused: " + brief(asPin));
  const asCookie = await jobsGet({ "x-workspace": "voice-alpha", cookie: "aia_session=" + K.owner });
  check("session", asCookie.statusCode !== 200 && brief(asCookie).indexOf("Call Dana") < 0, "voice key as aia_session cookie on GET /api/jobs: refused: " + brief(asCookie));
  const asBearer = await jobsGet({ "x-workspace": "voice-alpha", authorization: "Bearer " + K.owner });
  check("session", asBearer.statusCode !== 200 && brief(asBearer).indexOf("Call Dana") < 0, "voice key as Authorization Bearer on GET /api/jobs: refused: " + brief(asBearer));
  const seatFn = lib.deskSeat({ headers: { "x-workspace": "voice-alpha", "x-session": K.owner, authorization: "Bearer " + K.owner } }, "voice-alpha");
  const personFn = lib.personOf({ headers: { "x-workspace": "voice-alpha", "x-session": K.owner, "x-pin": K.owner } }, "voice-alpha");
  check("session", !(seatFn && seatFn.person) && !(personFn && personFn.person), "personOf/deskSeat never resolve a voice key to a seat");
  const authBearer = await authGet({ "x-workspace": "voice-alpha", authorization: "Bearer " + K.owner, "x-session": K.owner });
  check("session", !(authBearer.body && authBearer.body.you), "voice key on GET /api/auth is nobody: " + brief(authBearer));
  const p1 = lib.personOf({ headers: { "x-workspace": "voice-alpha", "x-session": K.owner }, query: {} }, "voice-alpha");
  void p1;

  // ---- Slice C: voice key make, list and turn off on the server ----
  {
    const L8 = "Voice key turned off.";
    const acct = require("../api/_account-http");
    async function acctPost(headers, body) {
      const res = mockRes();
      await acct({ method: "POST", headers: headers || {}, body: body || {}, query: {}, url: "/api/account" }, res);
      return res;
    }
    async function authPost(headers, body) {
      const res = mockRes();
      await auth({ method: "POST", headers: headers || {}, body: body || {}, query: {}, url: "/api/auth" }, res);
      return res;
    }
    const PW = { ann: "ann-voice-pass-1", bea: "bea-voice-pass-2" };
    const opened = {};
    for (const [slug, name, pin, email, pw] of [
      ["vc-ann", "Ann", "3131", "ann@vc.test", PW.ann],
      ["vc-bea", "Bea", "4141", "bea@vc.test", PW.bea],
      ["vc-code", "Cody", "5151", "", ""]
    ]) {
      const r = await authPost({ "x-workspace": slug }, Object.assign({ action: "open", slug: slug, biz: slug, name: name, pin: pin }, email ? { email: email, password: pw } : {}));
      check("setup", r.statusCode === 201, "Slice C setup: open desk " + slug + ": " + brief(r).slice(0, 200));
      opened[slug] = r;
    }
    const wsOf = function (slug) { return mem.workspaces.find(function (w) { return w && w.slug === slug; }); };
    const accOfDesk = function (slug) { const w = wsOf(slug); return mem.accounts.find(function (a) { return a && w && (a.id === w.accountId || (a.desks || []).indexOf(slug) >= 0); }); };
    const annWs = wsOf("vc-ann");
    if (annWs) {
      ensurePeople(annWs);
      annWs.people.push({ id: "p_vhelper", name: "Hal Helper", role: "helper", kind: "helper", status: "approved" });
      annWs.people.push({ id: "p_vshut", name: "Shut Seat", role: "helper", kind: "helper", status: "removed" });
    }
    await save();
    const annAcc = accOfDesk("vc-ann"), beaAcc = accOfDesk("vc-bea"), codeAcc = accOfDesk("vc-code");
    check("setup", !!(annAcc && beaAcc && codeAcc) && !!annAcc.password && !!beaAcc.password && !codeAcc.password, "Slice C setup: two password accounts and one desk-code-only account");
    const pwLogin = async function (email, pw) { const r = await acctPost({}, { action: "login", email: email, password: pw }); return r.body && r.body.session && r.body.session.token; };
    const codeLogin = async function (slug, pin) { const r = await authPost({}, { action: "login", workspace: slug, pin: pin }); return r.body && r.body.session && r.body.session.token; };
    let annPw = await pwLogin("ann@vc.test", PW.ann);
    let beaPw = await pwLogin("bea@vc.test", PW.bea);
    const annDesk = await codeLogin("vc-ann", "3131");
    const codeDesk = await codeLogin("vc-code", "5151");
    check("setup", !!(annPw && beaPw && annDesk && codeDesk), "Slice C setup: password and desk-code sessions");
    const H = function (slug, tok) { return { "x-workspace": slug, "x-session": tok }; };
    const keysOf = function (acc) { return Array.isArray(acc.voiceKeys) ? acc.voiceKeys : []; };
    const refusedSignIn = function (r) { return r.statusCode === 403 && r.body && r.body.ok === false && r.body.signIn === true; };
    const diskText = function () { try { return fs.readFileSync(store, "utf8"); } catch (e) { return ""; } };

    // Make: password-proven owner gets a key once; only the hash is stored.
    const mk = await acctPost(H("vc-ann", annPw), { action: "voice-key-make" });
    const rawKey = mk.body && mk.body.key;
    const mkId = mk.body && mk.body.voiceKey && mk.body.voiceKey.id;
    check("make", mk.statusCode === 200 && mk.body.ok === true && typeof rawKey === "string" && rawKey.length >= 40 && !!mkId, "make on a password-proven session: 200 with the raw key once: " + brief(mk));
    const mkRow = keysOf(annAcc).find(function (k) { return k && k.id === mkId; });
    check("makehash", !!mkRow && mkRow.keyHash === hashPin("voice|" + rawKey) && mkRow.workspace === "vc-ann" && mkRow.personId === "p_owner" && !!mkRow.createdAt && !mkRow.revokedAt && Object.keys(mkRow).every(function (f) { return ["id", "keyHash", "workspace", "personId", "scope", "createdAt", "lastUsedAt", "revokedAt"].indexOf(f) >= 0; }), "make stores { id, keyHash, workspace, personId, scope, createdAt, lastUsedAt, revokedAt } with keyHash = hashPin(\"voice|\" + key): " + JSON.stringify(mkRow));
    const storedAll = JSON.stringify(mem.accounts) + diskText();
    check("makenostore", !!rawKey && storedAll.indexOf(rawKey) < 0 && JSON.stringify(mk.body.voiceKey || {}).indexOf("keyHash") < 0, "the raw key is not stored in the accounts or on disk, and the make reply's key row has no keyHash");
    check("makenolog", !!rawKey && logged.every(function (l) { return l.indexOf(rawKey) < 0; }), "the raw key is never logged");
    const useRead = await voice({ key: rawKey, text: "how many" });
    check("makeworks", useRead.statusCode === 200 && useRead.body && useRead.body.ok === true, "a newly made key works at once on POST /api/auth?via=voice (read): " + brief(useRead));
    const beforeDrop = ids();
    const useDrop = await voice({ key: rawKey, text: "add a drop water the ferns" });
    const madeDrop = newJobs(beforeDrop);
    check("makeworks", useDrop.statusCode === 200 && say(useDrop) === L12("water the ferns") && madeDrop.length === 1 && madeDrop[0].workspace === "vc-ann" && openWaiting(madeDrop[0]), "a newly made key works at once for a voice Drop: one waiting card on its desk: " + brief(useDrop) + " made=" + madeDrop.length);

    // Make for a named seat on the owner's desk; refused for a shut seat or another account's desk.
    const mkH = await acctPost(H("vc-ann", annPw), { action: "voice-key-make", workspace: "vc-ann", personId: "p_vhelper" });
    check("makeseat", mkH.statusCode === 200 && mkH.body.voiceKey && mkH.body.voiceKey.personId === "p_vhelper", "make for a named open seat on the owner's desk: " + brief(mkH));
    const nAnn = keysOf(annAcc).length;
    const mkShut = await acctPost(H("vc-ann", annPw), { action: "voice-key-make", personId: "p_vshut" });
    check("makeseat", mkShut.statusCode === 404 && keysOf(annAcc).length === nAnn, "make for a removed seat: 404, no key: " + brief(mkShut));
    const mkOther = await acctPost(H("vc-ann", annPw), { action: "voice-key-make", workspace: "vc-bea" });
    check("makeseat", mkOther.statusCode === 404 && keysOf(annAcc).length === nAnn && keysOf(beaAcc).length === 0, "make for a desk this account does not own or sit on: 404, no key: " + brief(mkOther));

    // Make refused: desk-code session, desk code header, desk-code-only account, no sign-in.
    const refusedCases = [
      ["make with a desk-code session of a password account", H("vc-ann", annDesk), "vc-ann"],
      ["make with the desk code header", { "x-workspace": "vc-ann", "x-pin": "3131" }, "vc-ann"],
      ["make on a desk-code-only account (no password)", H("vc-code", codeDesk), "vc-code"],
      ["make on a desk-code-only account with its desk code header", { "x-workspace": "vc-code", "x-pin": "5151" }, "vc-code"],
      ["make with no sign-in", {}, "vc-ann"]
    ];
    for (const c of refusedCases) {
      const acc = accOfDesk(c[2]);
      const n = keysOf(acc).length;
      const r = await acctPost(c[1], { action: "voice-key-make" });
      const noKey = !(r.body && r.body.key);
      check(c[0].indexOf("no sign-in") >= 0 ? "makeproof" : (c[0].indexOf("desk-code-only") >= 0 ? "makenopass" : "makeproof"), r.statusCode !== 200 && noKey && keysOf(acc).length === n && (c[0].indexOf("no sign-in") >= 0 || refusedSignIn(r)), c[0] + ": refused, no key made: " + brief(r));
    }
    {
      const codeSess = (mem.sessions || []).find(function (x) { return x && codeDesk && x.tokenHash === hashPin("session|" + codeDesk); });
      if (codeSess) { codeSess.proof = "password"; codeSess.accountId = codeAcc.id; }
      const n = keysOf(codeAcc).length;
      const r = await acctPost(H("vc-code", codeDesk), { action: "voice-key-make" });
      check("makenopass", !!codeSess && r.statusCode !== 200 && !(r.body && r.body.key) && keysOf(codeAcc).length === n, "make on a desk-code-only account even on a password-proven session: refused, no key made: " + brief(r));
      if (codeSess) codeSess.proof = "";
    }

    // List: own account only, never the raw key or keyHash.
    const ls = await acctPost(H("vc-ann", annPw), { action: "voice-key-list" });
    const lsRows = (ls.body && ls.body.voiceKeys) || [];
    const lsText = brief(ls);
    const lsFields = ["createdAt", "id", "lastUsedAt", "personId", "revokedAt", "scope", "workspace"];
    check("list", ls.statusCode === 200 && lsRows.length === keysOf(annAcc).length && lsRows.some(function (k) { return k.id === mkId && k.workspace === "vc-ann" && !!k.createdAt; }) && lsRows.every(function (k) { return JSON.stringify(Object.keys(k).sort()) === JSON.stringify(lsFields); }), "list returns this account's keys { id, workspace, personId, scope, createdAt, lastUsedAt, revokedAt }: " + lsText);
    const hashes = keysOf(annAcc).concat(keysOf(beaAcc)).map(function (k) { return k.keyHash; }).filter(Boolean);
    const raws = [rawKey, mkH.body && mkH.body.key].filter(Boolean);
    check("listleak", ls.statusCode === 200 && lsText.indexOf("keyHash") < 0 && raws.every(function (k) { return lsText.indexOf(k) < 0; }) && hashes.every(function (h) { return lsText.indexOf(h) < 0; }), "list never returns the raw key or keyHash: " + lsText);
    const lsBea = await acctPost(H("vc-bea", beaPw), { action: "voice-key-list" });
    check("list", lsBea.statusCode === 200 && Array.isArray(lsBea.body.voiceKeys) && lsBea.body.voiceKeys.length === 0 && brief(lsBea).indexOf(String(mkId)) < 0, "another account's list never shows this account's keys: " + brief(lsBea));
    const lsNone = await acctPost({}, { action: "voice-key-list" });
    check("list", lsNone.statusCode !== 200, "list with no sign-in: refused: " + brief(lsNone));

    // Revoke refused without proof (on its own key, so a wrongly accepted turn off cannot hide later checks).
    const mkP = await acctPost(H("vc-ann", annPw), { action: "voice-key-make" });
    const proofKey = mkP.body && mkP.body.key;
    const proofId = mkP.body && mkP.body.voiceKey && mkP.body.voiceKey.id;
    const proofRow = keysOf(annAcc).find(function (k) { return proofId && k && k.id === proofId; });
    for (const c of [["desk-code session", H("vc-ann", annDesk)], ["desk code header", { "x-workspace": "vc-ann", "x-pin": "3131" }]]) {
      const r = await acctPost(c[1], { action: "voice-key-revoke", id: proofId });
      check("revokeproof", !!proofId && refusedSignIn(r) && proofRow && !proofRow.revokedAt, "turn off with a " + c[0] + ": 403 sign in again, key stays on: " + brief(r));
    }
    const stillOn = await voice({ key: proofKey, text: "how many" });
    check("revokeproof", !!proofKey && stillOn.statusCode === 200, "after refused turn-off tries the key still works: " + brief(stillOn));

    // Cross-account revoke refused.
    const xb = await acctPost(H("vc-bea", beaPw), { action: "voice-key-revoke", id: mkId });
    const xbVoice = await voice({ key: rawKey, text: "how many" });
    check("revokecross", xb.statusCode === 404 && mkRow && !mkRow.revokedAt && xbVoice.statusCode === 200, "account B cannot turn off account A's key (404), and A's key still works: " + brief(xb) + " / " + brief(xbVoice));

    // Revoke: line 8, revokedAt set, next voice call 401 line 15.
    const rv = await acctPost(H("vc-ann", annPw), { action: "voice-key-revoke", id: mkId });
    check("revoke", rv.statusCode === 200 && rv.body && rv.body.ok === true && rv.body.message === L8 && !!mkRow.revokedAt, "turn off on the owning password-proven session: line 8 and revokedAt set: " + brief(rv));
    check("revokeline", rv.statusCode === 200 && rv.body && rv.body.message === "Voice key turned off.", "turn off confirmation is exactly approved line 8");
    check("revokeleak", brief(rv).indexOf("keyHash") < 0 && brief(rv).indexOf(String(rawKey)) < 0, "turn off reply has no raw key or keyHash");
    const afterRv = await voice({ key: rawKey, text: "how many" });
    check("revoke", denied(afterRv), "the very next voice call with the turned-off key: 401 line 15: " + brief(afterRv));
    const afterRvDrop = await voice({ key: rawKey, text: "add a drop after turn off" });
    check("revoke", denied(afterRvDrop), "a Drop with the turned-off key: 401 line 15: " + brief(afterRvDrop));
    const helperKey = mkH.body && mkH.body.key;
    const helperRow = keysOf(annAcc).find(function (k) { return mkH.body && mkH.body.voiceKey && k.id === mkH.body.voiceKey.id; });

    // Password change on /api/account turns off every voice key on that account.
    const mk2 = await acctPost(H("vc-ann", annPw), { action: "voice-key-make" });
    const key2 = mk2.body && mk2.body.key;
    const beaMk = await acctPost(H("vc-bea", beaPw), { action: "voice-key-make" });
    const beaKey = beaMk.body && beaMk.body.key;
    check("setup", mk2.statusCode === 200 && !!key2 && beaMk.statusCode === 200 && !!beaKey && (await voice({ key: key2, text: "how many" })).statusCode === 200, "setup: fresh keys for Ann and Bea work");
    const pc = await acctPost(H("vc-ann", annPw), { action: "password", current: PW.ann, password: "ann-voice-pass-new-3" });
    check("pwrevoke", pc.statusCode === 200 && !!key2 && keysOf(annAcc).filter(function (k) { return k && !k.revokedAt; }).length === 0, "password change on /api/account: every voice key on the account is turned off: " + brief(pc).slice(0, 200) + " active=" + keysOf(annAcc).filter(function (k) { return k && !k.revokedAt; }).length);
    const pcV1 = await voice({ key: key2, text: "how many" });
    const pcV2 = await voice({ key: helperKey, text: "how many" });
    check("pwrevoke", !!key2 && !!helperKey && denied(pcV1) && denied(pcV2) && (!helperRow || !!helperRow.revokedAt), "after the password change the next voice call with each key: 401 line 15: " + brief(pcV1) + " / " + brief(pcV2));
    const beaStill = await voice({ key: beaKey, text: "how many" });
    check("pwrevoke", beaStill.statusCode === 200, "another account's key is not touched by Ann's password change: " + brief(beaStill));
    annPw = (await pwLogin("ann@vc.test", "ann-voice-pass-new-3")) || annPw;

    // Password change on /api/auth (action password) also turns off every voice key.
    const mk3 = await acctPost(H("vc-ann", annPw), { action: "voice-key-make" });
    const key3 = mk3.body && mk3.body.key;
    check("setup", mk3.statusCode === 200 && !!key3 && (await voice({ key: key3, text: "how many" })).statusCode === 200, "setup: a fresh Ann key works after signing in with the new password: " + brief(mk3).slice(0, 120));
    const pc2 = await authPost(H("vc-ann", annPw), { action: "password", current: "ann-voice-pass-new-3", password: "ann-voice-pass-new-4" });
    const pc2V = await voice({ key: key3, text: "how many" });
    check("pwrevokeauth", pc2.statusCode === 200 && !!key3 && denied(pc2V) && keysOf(annAcc).filter(function (k) { return k && !k.revokedAt; }).length === 0, "password change on /api/auth: every voice key turned off, next voice call 401 line 15: " + brief(pc2).slice(0, 160) + " / " + brief(pc2V));
    annPw = (await pwLogin("ann@vc.test", "ann-voice-pass-new-4")) || annPw;

    // Sign out everywhere (logout-all) turns off every voice key.
    const mk4 = await acctPost(H("vc-ann", annPw), { action: "voice-key-make" });
    const mk5 = await acctPost(H("vc-ann", annPw), { action: "voice-key-make", personId: "p_vhelper" });
    const key4 = mk4.body && mk4.body.key, key5 = mk5.body && mk5.body.key;
    check("setup", mk4.statusCode === 200 && mk5.statusCode === 200 && (await voice({ key: key4, text: "how many" })).statusCode === 200 && (await voice({ key: key5, text: "how many" })).statusCode === 200, "setup: two fresh Ann keys work");
    const lo1 = await acctPost(H("vc-ann", annPw), { action: "logout" });
    const lo1V = await voice({ key: key4, text: "how many" });
    check("logoutkeep", lo1.statusCode === 200 && lo1V.statusCode === 200, "signing out of one session (logout) leaves voice keys on: " + brief(lo1V));
    annPw = (await pwLogin("ann@vc.test", "ann-voice-pass-new-4")) || annPw;
    const la = await acctPost(H("vc-ann", annPw), { action: "logout-all" });
    const laV1 = await voice({ key: key4, text: "how many" });
    const laV2 = await voice({ key: key5, text: "how many" });
    check("logoutall", la.statusCode === 200 && !!key4 && !!key5 && denied(laV1) && denied(laV2) && keysOf(annAcc).filter(function (k) { return k && !k.revokedAt; }).length === 0, "sign out everywhere (logout-all): every voice key turned off, next voice call 401 line 15: " + brief(la).slice(0, 160) + " / " + brief(laV1) + " / " + brief(laV2));
    const beaStill2 = await voice({ key: beaKey, text: "how many" });
    check("logoutall", beaStill2.statusCode === 200, "another account's key is not touched by Ann's logout-all: " + brief(beaStill2));

    // No auto-expiry: nothing else turns a key off.
    annPw = (await pwLogin("ann@vc.test", "ann-voice-pass-new-4")) || annPw;
    const mk6 = await acctPost(H("vc-ann", annPw), { action: "voice-key-make" });
    const row6 = keysOf(annAcc).find(function (k) { return mk6.body && mk6.body.voiceKey && k.id === mk6.body.voiceKey.id; });
    if (row6) row6.createdAt = ago(900);
    const old6 = await voice({ key: mk6.body && mk6.body.key, text: "how many" });
    check("expiry", mk6.statusCode === 200 && old6.statusCode === 200, "a made key keeps working (no auto-expiry), even dated 900 days ago: " + brief(old6));
    const finalDisk = diskText() + JSON.stringify(mem.accounts);
    const allRaw = [rawKey, helperKey, key2, key3, key4, key5, beaKey, mk6.body && mk6.body.key].filter(Boolean);
    check("makenostore", allRaw.length >= 6 && allRaw.every(function (k) { return finalDisk.indexOf(k) < 0; }), "after every Slice C step no raw key is stored");
    check("makenolog", allRaw.every(function (k) { return logged.every(function (l) { return l.indexOf(k) < 0; }); }), "after every Slice C step no raw key is logged");

    // Probe Slice C fix: a helper on another account's desk can never mint that desk's owner key.
    // Bob owns adv-bob (seat p_owner there) and holds helper seat p_bob on Ann's adv-ann.
    {
      const PWBOB = "bob-voice-pass-5", PWANN2 = "ann2-voice-pass-6";
      for (const [slug, name, pin, email, pw] of [["adv-ann", "Ann Two", "6161", "ann2@vc.test", PWANN2], ["adv-bob", "Bob", "7171", "bob@vc.test", PWBOB]]) {
        const r = await authPost({ "x-workspace": slug }, { action: "open", slug: slug, biz: slug, name: name, pin: pin, email: email, password: pw });
        check("setup", r.statusCode === 201, "cross-desk setup: open desk " + slug + ": " + brief(r).slice(0, 160));
      }
      const ann2Ws = wsOf("adv-ann");
      const ann2Acc = accOfDesk("adv-ann"), bobAcc = accOfDesk("adv-bob");
      const bobSeat = { id: "p_bob", name: "Bob Helper", role: "helper", kind: "helper", status: "approved", accountId: bobAcc && bobAcc.id };
      if (ann2Ws && bobAcc) {
        ensurePeople(ann2Ws);
        ann2Ws.people.push(bobSeat);
        bobAcc.memberDesks = Array.isArray(bobAcc.memberDesks) ? bobAcc.memberDesks : [];
        if (bobAcc.memberDesks.indexOf("adv-ann") < 0) bobAcc.memberDesks.push("adv-ann");
      }
      await save();
      const bobPw = await pwLogin("bob@vc.test", PWBOB);
      const bobSess = (mem.sessions || []).find(function (x) { return x && bobPw && x.tokenHash === hashPin("session|" + bobPw); });
      check("setup", !!(ann2Acc && bobAcc && bobPw) && !!bobAcc.password && !!ann2Acc.password && bobAcc.id !== ann2Acc.id && !!bobSess && bobSess.workspace === "adv-bob" && bobSess.personId === "p_owner", "cross-desk setup: Bob signed in with his password on his own desk adv-bob as p_owner, helper p_bob on adv-ann: " + JSON.stringify(bobSess && { workspace: bobSess.workspace, personId: bobSess.personId }));
      const bobKeys = function () { return keysOf(bobAcc).slice(); };
      const annOwnerKeys = function () { return bobKeys().filter(function (k) { return k && k.workspace === "adv-ann" && k.personId === "p_owner"; }); };
      let nOwner0 = 0;
      const tryMake = async function (extra) { return acctPost(H("adv-bob", bobPw), Object.assign({ action: "voice-key-make", workspace: "adv-ann" }, extra || {})); };

      // Active helper p_bob.
      bobSeat.status = "approved";
      let n0 = bobKeys().length; nOwner0 = annOwnerKeys().length;
      const xOwner = await tryMake({ personId: "p_owner" });
      check("crossdesk", xOwner.statusCode === 404 && !(xOwner.body && xOwner.body.key) && bobKeys().length === n0 && annOwnerKeys().length === nOwner0, "active helper p_bob on adv-ann, signed in on adv-bob, make { workspace: adv-ann, personId: p_owner }: 404, no key: " + brief(xOwner));
      const xOwnerSeat = await tryMake({ seat: "p_owner" });
      check("crossdesk", xOwnerSeat.statusCode === 404 && !(xOwnerSeat.body && xOwnerSeat.body.key) && bobKeys().length === n0 && annOwnerKeys().length === nOwner0, "active helper p_bob, make { workspace: adv-ann, seat: p_owner }: 404, no key: " + brief(xOwnerSeat));
      nOwner0 = annOwnerKeys().length; n0 = bobKeys().length;
      const xOwn = await tryMake();
      const xOwnRow = bobKeys().find(function (k) { return xOwn.body && xOwn.body.voiceKey && k && k.id === xOwn.body.voiceKey.id; });
      check("crossdeskown", xOwn.statusCode === 200 && xOwn.body.voiceKey && xOwn.body.voiceKey.workspace === "adv-ann" && xOwn.body.voiceKey.personId === "p_bob" && !!xOwnRow && xOwnRow.personId === "p_bob" && xOwnRow.workspace === "adv-ann" && bobKeys().length === n0 + 1 && annOwnerKeys().length === nOwner0, "active helper p_bob, make { workspace: adv-ann } (no personId): a key for p_bob only, never p_owner, in the reply and in stored acc.voiceKeys: " + brief(xOwn) + " stored=" + JSON.stringify(xOwnRow && { workspace: xOwnRow.workspace, personId: xOwnRow.personId }));
      const xOwnVoice = await voice({ key: xOwn.body && xOwn.body.key, text: "how many" });
      check("crossdeskown", !!xOwnRow && xOwnVoice.statusCode === 200, "the helper's own cross-desk key works on the voice door: " + brief(xOwnVoice));
      const xSelf = await tryMake({ personId: "p_bob" });
      check("crossdeskown", xSelf.statusCode === 200 && xSelf.body.voiceKey && xSelf.body.voiceKey.personId === "p_bob", "active helper p_bob, make { workspace: adv-ann, personId: p_bob }: a key for p_bob: " + brief(xSelf));

      // Inactive helper p_bob.
      bobSeat.status = "inactive";
      await save();
      for (const c of [["no personId", {}], ["personId p_owner", { personId: "p_owner" }], ["personId p_bob", { personId: "p_bob" }]]) {
        n0 = bobKeys().length; nOwner0 = annOwnerKeys().length;
        const r = await tryMake(c[1]);
        check("crossdeskinactive", r.statusCode === 404 && !(r.body && r.body.key) && bobKeys().length === n0 && annOwnerKeys().length === nOwner0, "inactive helper p_bob on adv-ann, signed in on adv-bob, make { workspace: adv-ann, " + c[0] + " }: 404, no key: " + brief(r));
      }
      // Inactive helper, with the request naming adv-ann as the signed-in desk (x-workspace).
      for (const c of [["no personId", {}], ["personId p_owner", { personId: "p_owner" }], ["personId p_bob", { personId: "p_bob" }]]) {
        n0 = bobKeys().length; nOwner0 = annOwnerKeys().length;
        const r = await acctPost(H("adv-ann", bobPw), Object.assign({ action: "voice-key-make", workspace: "adv-ann" }, c[1]));
        check("crossdeskinactive", r.statusCode !== 200 && !(r.body && r.body.key) && bobKeys().length === n0 && annOwnerKeys().length === nOwner0, "inactive helper p_bob on adv-ann, Bob's session with x-workspace adv-ann, make { workspace: adv-ann, " + c[0] + " }: refused, no key: " + brief(r));
      }
      bobSeat.status = "approved";
      await save();

      // The owner of adv-ann still makes her own key there (default p_owner).
      const ann2Pw = await pwLogin("ann2@vc.test", PWANN2);
      const annOwn = await acctPost(H("adv-ann", ann2Pw), { action: "voice-key-make" });
      check("makeseat", annOwn.statusCode === 200 && annOwn.body.voiceKey && annOwn.body.voiceKey.workspace === "adv-ann" && annOwn.body.voiceKey.personId === "p_owner", "owner of adv-ann, make with no personId: her own p_owner key: " + brief(annOwn));
    }
  }


  // ---- Slice H: search History by voice ----
  {
    const L19 = function (n, list) { return "Found " + n + " in History: " + list; };
    const L20 = function (s) { return "Nothing in History matches " + s + "."; };
    const L21 = function (n) { return n + " match in History. Here are the newest 5."; };
    const L22 = "What should I look for in History?";
    const item = function (t, s, f) { return t + ", " + s + (f ? ", from " + f : "") + "."; };
    const delta = desk("voice-delta", "3333", [
      { id: "p_owner", name: "Dee Owner", role: "owner", pin: hashPin("3333"), status: "approved" },
      { id: "p_hank", name: "Hank Hist", role: "helper", kind: "helper", status: "approved" },
      { id: "p_otto", name: "Otto Hist", role: "helper", kind: "helper", status: "approved" }
    ]);
    const eps = desk("voice-epsilon", "4444", [{ id: "p_owner", name: "Eve Owner", role: "owner", pin: hashPin("4444"), status: "approved" }]);
    void delta; void eps;
    K.howner = "vk_hist_owner_delta_0123456789ab";
    K.hhank = "vk_hist_hank_delta_0123456789abc";
    K.hotto = "vk_hist_otto_delta_0123456789abc";
    K.hrate = "vk_hist_rate_delta_0123456789abc";
    K.heps = "vk_hist_owner_eps_0123456789abcd";
    const accD = { id: "acc_voice_delta", email: "dee@example.test", password: "hashed-password-placeholder", desks: ["voice-delta"], voiceKeys: [
      keyRow("k_howner", K.howner, "voice-delta", "p_owner"),
      keyRow("k_hhank", K.hhank, "voice-delta", "p_hank"),
      keyRow("k_hotto", K.hotto, "voice-delta", "p_otto"),
      keyRow("k_hrate", K.hrate, "voice-delta", "p_owner")
    ] };
    const accE = { id: "acc_voice_epsilon", email: "eve@example.test", password: "hashed-password-placeholder", desks: ["voice-epsilon"], voiceKeys: [keyRow("k_heps", K.heps, "voice-epsilon", "p_owner")] };
    mem.accounts.push(accD, accE);
    const hj = function (id) { return accD.voiceKeys.concat(accE.voiceKeys).find(function (k) { return k.id === id; }); };
    const agoH = function (hours) { return new Date(now - hours * 3600000).toISOString(); };
    const histJobs = [
      { id: "h_q1", workspace: "voice-delta", title: "Quote for Dana", status: "shipped", from: "Dana P", createdAt: agoH(1), amount: 999, ask: 999,
        output: "HOUT-SECRET", result: "HRES-SECRET", draft: "HDRAFT-SECRET", agentDraft: { text: "HAGENT-SECRET" },
        thread: [{ from: "Desk AI", text: "HTHREAD-SECRET" }], replies: [{ from: "Dee Owner", text: "HREPLY-SECRET" }] },
      { id: "h_q2", workspace: "voice-delta", title: "Quote roof", status: "waiting", whoTapped: "Sam Tap", createdAt: agoH(2) },
      { id: "h_q3", workspace: "voice-delta", title: "Quote fence", status: "killed", contactName: "Kim Contact", createdAt: agoH(3) },
      { id: "h_q4", workspace: "voice-delta", title: "Quote deck", status: "held", createdAt: agoH(4) },
      { id: "h_hank1", workspace: "voice-delta", title: "Quote Hank window", status: "exception", assignee: "Hank Hist", assigneeId: "p_hank", waitingOn: "helper", from: "Dee Owner", createdAt: agoH(5) },
      { id: "h_otto1", workspace: "voice-delta", title: "Quote Otto door", status: "exception", assignee: "Otto Hist", assigneeId: "p_otto", waitingOn: "helper", createdAt: agoH(6) },
      { id: "h_q7", workspace: "voice-delta", title: "Quote patio", status: "shipped", from: "Lee", createdAt: agoH(7) },
      { id: "h_q8", workspace: "voice-delta", title: "Quote garage", status: "waiting", createdAt: agoH(8) },
      { id: "h_eps", workspace: "voice-epsilon", title: "Quote EPSILON-SECRET", status: "waiting", from: "EPS-SENDER", createdAt: agoH(0.5) },
      { id: "h_yes", workspace: "voice-delta", title: "Yes please confirm", status: "waiting", createdAt: agoH(9) },
      { id: "h_milk", workspace: "voice-delta", title: "drop buy milk", status: "shipped", createdAt: agoH(10) }
    ];
    histJobs.forEach(function (j) { mem.jobs.push(j); });
    if (!Array.isArray(mem.audit)) mem.audit = [];
    mem.audit.push({ t: agoH(0.2), workspace: "voice-delta", action: "Quote audit AUDIT-SECRET", agent: "audit" });
    await save();

    const ownerAll = [
      item("Quote for Dana", "Sent", "Dana P"),
      item("Quote roof", "Needs you", "Sam Tap"),
      item("Quote fence", "Stopped", "Kim Contact"),
      item("Quote deck", "Waiting on the owner", ""),
      item("Quote Hank window", "Waiting on a person", "Dee Owner"),
      item("Quote Otto door", "Waiting on a person", ""),
      item("Quote patio", "Sent", "Lee")
    ];
    const LEAK = /HOUT-SECRET|HRES-SECRET|HDRAFT-SECRET|HAGENT-SECRET|HTHREAD-SECRET|HREPLY-SECRET|999|AUDIT-SECRET|EPSILON-SECRET|EPS-SENDER|h_q1|j_beta/;
    const itemsOk = function (r, want) {
      const got = r.body && r.body.items;
      return Array.isArray(got) && JSON.stringify(got) === JSON.stringify(want) && got.every(function (x) { return x && JSON.stringify(Object.keys(x).sort()) === JSON.stringify(["sender", "state", "title"]); });
    };
    const asItems = function (rows) { return rows.map(function (s) { const m = /^(.*), ([^,]+?)(?:, from (.*))?\.$/.exec(s); return m; }); };
    void asItems;
    const obj = function (title, state, sender) { return { title: title, state: state, sender: sender }; };

    // >5 matches: line 21 + newest 5.
    const s7 = await voice({ key: K.howner, text: "search history for quote" });
    check("histmany", s7.statusCode === 200 && s7.body && s7.body.ok === true && say(s7) === L21(8) + " " + ownerAll.slice(0, 5).join(" "), "8 matches: line 21 + newest 5: " + brief(s7));
    check("histmany", itemsOk(s7, [obj("Quote for Dana", "Sent", "Dana P"), obj("Quote roof", "Needs you", "Sam Tap"), obj("Quote fence", "Stopped", "Kim Contact"), obj("Quote deck", "Waiting on the owner", ""), obj("Quote Hank window", "Waiting on a person", "Dee Owner")]), "8 matches: items are the newest 5, only { title, state, sender }: " + JSON.stringify(s7.body && s7.body.items));
    check("historder", s7.statusCode === 200 && String(say(s7)).indexOf("Quote garage") < 0 && String(say(s7)).indexOf("Quote patio") < 0 && String(say(s7)).indexOf("Quote for Dana") < String(say(s7)).indexOf("Quote roof") && String(say(s7)).indexOf("Quote roof") < String(say(s7)).indexOf("Quote fence"), "newest first; 6th and 7th oldest omitted: " + brief(s7));
    check("histleak", s7.statusCode === 200 && !LEAK.test(brief(s7)), "no output, result, draft, thread, reply, amount, audit or other desk in say or JSON: " + brief(s7));
    check("histiso", s7.statusCode === 200 && brief(s7).indexOf("EPSILON") < 0, "another desk's card never appears: " + brief(s7));

    // 1-5 matches: line 19.
    const s3 = await voice({ key: K.howner, text: "find roof in history" });
    check("histfew", s3.statusCode === 200 && say(s3) === L19(1, item("Quote roof", "Needs you", "Sam Tap")) && itemsOk(s3, [obj("Quote roof", "Needs you", "Sam Tap")]), "\"find roof in history\": line 19, 1 match: " + brief(s3));
    const s2 = await voice({ key: K.howner, text: "Look up patio in my history" });
    check("histfew", s2.statusCode === 200 && say(s2) === L19(1, item("Quote patio", "Sent", "Lee")), "\"Look up patio in my history\": line 19: " + brief(s2));
    const s4 = await voice({ key: K.howner, text: "history for Hank" });
    check("histfew", s4.statusCode === 200 && say(s4) === L19(1, item("Quote Hank window", "Waiting on a person", "Dee Owner")), "\"history for Hank\": line 19: " + brief(s4));
    const s5 = await voice({ key: K.howner, text: "search history Dana?" });
    check("histfew", s5.statusCode === 200 && /^Found \d+ in History: /.test(String(say(s5))) && String(say(s5)).indexOf("Quote for Dana, Sent, from Dana P.") >= 0, "\"search history Dana?\": line 19: " + brief(s5));

    // 0 matches: line 20.
    for (const t of ["search history for zzzznothing", "find zzzznothing in history"]) {
      const r = await voice({ key: K.howner, text: t });
      check("histnone", r.statusCode === 200 && r.body && r.body.ok === true && say(r) === L20("zzzznothing") && Array.isArray(r.body.items) && r.body.items.length === 0, "\"" + t + "\": line 20: " + brief(r));
    }

    // Empty query: line 22.
    for (const t of ["search history", "search history for", "find in history", "look up in history", "History", "search my history"]) {
      const r = await voice({ key: K.howner, text: t });
      check("histempty", r.statusCode === 200 && say(r) === L22 && Array.isArray(r.body && r.body.items) && r.body.items.length === 0, "empty \"" + t + "\": line 22: " + brief(r));
    }

    // Line 14 unchanged; bare "find Dana" / "look up Dana" stay line 14.
    for (const t of ["find Dana", "look up Dana", "tell me a joke"]) {
      const r = await voice({ key: K.howner, text: t });
      check("histline14", r.statusCode === 200 && say(r) === L14, "\"" + t + "\" still line 14: " + brief(r));
    }
    check("histline14", /unknown: "I can read your next card, tell you how many are waiting, or add a drop\.",/.test(fs.readFileSync(path.join(root, "api/auth.js"), "utf8")), "line 14 text unchanged in api/auth.js");

    // Phrases are plain substring searches, never commands.
    const bSub = ids();
    const sub1 = await voice({ key: K.howner, text: "search history for drop buy milk" });
    check("histplain", sub1.statusCode === 200 && say(sub1) === L19(1, item("drop buy milk", "Sent", "")) && newJobs(bSub).length === 0, "\"search history for drop buy milk\" searches, never drops: " + brief(sub1) + " made=" + newJobs(bSub).length);
    const yesJob = mem.jobs.find(function (j) { return j.id === "h_yes"; });
    const sub2 = await voice({ key: K.howner, text: "search history for yes" });
    check("histplain", sub2.statusCode === 200 && /^Found \d+ in History: /.test(String(say(sub2))) && String(say(sub2)).indexOf("Yes please confirm") >= 0 && yesJob.status === "waiting", "\"search history for yes\" searches History, never approves: " + brief(sub2));
    const sub3 = await voice({ key: K.howner, text: "search history for kill all" });
    check("histplain", sub3.statusCode === 200 && say(sub3) === L20("kill all") && mem.jobs.every(function (j) { return j.id !== "h_q2" || j.status === "waiting"; }), "\"search history for kill all\" searches, never kills: " + brief(sub3));
    const sub4 = await voice({ key: K.howner, text: "search history for quo*te" });
    check("histplain", sub4.statusCode === 200 && say(sub4) === L20("quo*te"), "regex-looking term is a plain substring: " + brief(sub4));
    for (const t of ["yes", "stop", "kill"]) {
      const r = await voice({ key: K.howner, text: t });
      check("histplain", r.statusCode === 200 && say(r) === L13, "bare \"" + t + "\" still line 13: " + brief(r));
    }
    const bDrop = ids();
    const dr = await voice({ key: K.howner, text: "add a drop search history for milk" });
    const madeD = newJobs(bDrop);
    check("histdrop", dr.statusCode === 200 && madeD.length === 1 && /^Added to your queue: /.test(String(say(dr))), "\"add a drop search history for milk\" is still a Drop: " + brief(dr) + " made=" + madeD.length);
    madeD.forEach(function (j) { mem.jobs.splice(mem.jobs.indexOf(j), 1); });

    const snapH = snapshot();

    // Seat isolation.
    const hk = await voice({ key: K.hhank, text: "search history for quote" });
    check("histseat", hk.statusCode === 200 && say(hk) === L19(1, item("Quote Hank window", "Needs you", "")) && itemsOk(hk, [obj("Quote Hank window", "Needs you", "")]) && !/Otto|roof|Dana|deck|patio|garage/.test(brief(hk)), "helper seat key finds only cards that touch its seat; owner name masked: " + brief(hk));
    const ot = await voice({ key: K.hotto, text: "search history for quote" });
    check("histseat", ot.statusCode === 200 && say(ot) === L19(1, item("Quote Otto door", "Needs you", "")) && brief(ot).indexOf("Hank") < 0, "another helper seat key finds only its own cards: " + brief(ot));
    const hk2 = await voice({ key: K.hhank, text: "search history for roof" });
    check("histseat", hk2.statusCode === 200 && say(hk2) === L20("roof"), "helper seat key cannot find the owner's card: " + brief(hk2));

    // Desk isolation and body/header overrides.
    const ep = await voice({ key: K.heps, text: "search history for quote" });
    check("histdesk", ep.statusCode === 200 && say(ep) === L19(1, item("Quote EPSILON-SECRET", "Needs you", "EPS-SENDER")), "other desk key searches only its own desk: " + brief(ep));
    const bd = await voice({ key: K.hhank, headers: { "x-workspace": "voice-epsilon" }, body: { text: "search history for quote", workspace: "voice-delta", desk: "voice-delta", desks: [{ slug: "voice-epsilon" }], seat: "p_owner", personId: "p_owner", seatId: "p_otto", advanced: true, audit: true, q: "roof" } });
    check("histbody", bd.statusCode === 200 && say(bd) === L19(1, item("Quote Hank window", "Needs you", "")) && !/roof|Otto|EPSILON|AUDIT/.test(brief(bd)), "body/header naming another desk, seat, q or advanced is ignored: " + brief(bd));
    const bd2 = await voice({ key: K.heps, body: { text: "search history for quote", workspace: "voice-delta", desk: "voice-delta", seat: "p_owner" } });
    check("histbody", bd2.statusCode === 200 && say(bd2) === L19(1, item("Quote EPSILON-SECRET", "Needs you", "EPS-SENDER")), "other desk key with body naming voice-delta still searches its own desk: " + brief(bd2));

    // Read-only.
    check("histnomut", snapshot() === snapH, "History searches change no card, desk, money, session, audit or inbox");

    // Rate limit: counts toward 30/10 min, 429 line 16, lastUsedAt not bumped; not counted as a Drop.
    const hr = hj("k_hrate");
    hr.calls = [];
    for (let i = 0; i < 30; i++) hr.calls.push(Date.now());
    hr.lastUsedAt = "2020-01-01T00:00:00.000Z";
    await save();
    const r429h = await voice({ key: K.hrate, text: "search history for quote" });
    check("histrate", r429h.statusCode === 429 && say(r429h) === L16 && hr.lastUsedAt === "2020-01-01T00:00:00.000Z" && brief(r429h).indexOf("Quote") < 0, "History search over the 30/10-min cap: 429 line 16, lastUsedAt not bumped: " + brief(r429h));
    hr.calls = [];
    const okh = await voice({ key: K.hrate, text: "search history for quote" });
    check("histrate", okh.statusCode === 200 && (hr.calls || []).length === 1 && !(hr.drops || []).length, "History search counts toward the 30/10-min cap and not the 20/day Drop cap: " + JSON.stringify({ calls: (hr.calls || []).length, drops: hr.drops || [] }));
    const capH = keyOf("k_dropcap");
    const dropsBefore = JSON.stringify(capH.drops || []);
    capH.drops = [];
    for (let i = 0; i < 20; i++) capH.drops.push(Date.now());
    const capSaved = JSON.stringify(capH.drops);
    await save();
    const capHist = await voice({ key: K.dropcap, text: "search history for quote" });
    check("histdropcap", capHist.statusCode === 200 && /^(\d+ match|Found \d+) in History/.test(String(say(capHist))) && JSON.stringify(capH.drops) === capSaved, "a key at its 20/day Drop cap can still search History, and the search adds no Drop: " + brief(capHist));
    capH.drops = JSON.parse(dropsBefore);
    await save();

    // Revoked / bad keys cannot search.
    const noKeyH = await voice({ text: "search history for quote" });
    check("histauth", denied(noKeyH), "History search without a key: 401 line 15: " + brief(noKeyH));
  }

  // ---- Static: door lives in api/auth.js, no new api file, key never read from query ----
  const pub = fs.readdirSync(path.join(root, "api")).filter(function (f) { return /\.js$/.test(f) && f.charAt(0) !== "_"; });
  check("files", pub.length === 13 && !pub.some(function (f) { return /voice/i.test(f); }), "13 public api/*.js files, no voice api file: " + pub.length);
  const authSrc = fs.readFileSync(path.join(root, "api/auth.js"), "utf8");
  check("door", /wantsVoice\(req\)\)\s*return voice\(req, res\)/.test(authSrc), "api/auth.js routes via=voice to the voice door");
  ["log", "error", "warn", "info"].forEach(function (k) { console[k] = orig[k]; });
  try { fs.rmSync(store, { force: true }); } catch (e) {}
  console.log("check-voice-access: " + passed + " passed, " + failed + " failed");
}

const A = "api/auth.js";
const H = "api/_account-http.js";
const MUTS = [
  { name: "auth bypassed (missing/invalid key accepted)", groups: ["auth", "histauth", "plain"], from: "  if (!key) return bad();\n  await ready();\n  const found = voiceFindKey(key);\n  if (!found) return bad();", to: "  await ready();\n  const found = voiceFindKey(key) || { acc: (mem.accounts || [])[0], row: ((mem.accounts || [])[0] || { voiceKeys: [] }).voiceKeys[0] };" },
  { name: "revoked key accepted", groups: ["logoutall", "pwrevoke", "pwrevokeauth", "revoke", "revoked"], from: "  if (row.revokedAt) return bad();", to: "" },
  { name: "key on an account with no password accepted", groups: ["nopass"], from: "  if (!acc.password) return bad();", to: "" },
  { name: "key stored in plain text accepted", groups: ["auth", "plain"], from: "      if (rows[j] && voiceHashEq(rows[j].keyHash, want)) return { acc: acc, row: rows[j] };", to: "      if (rows[j] && (voiceHashEq(rows[j].keyHash, want) || rows[j].keyHash === key)) return { acc: acc, row: rows[j] };" },
  { name: "key read from the URL query", groups: ["urlkey"], from: "  if (voiceQueryCarriesKey(req)) return bad();", to: "  if (voiceQueryCarriesKey(req) && !voiceBearer(req)) { const q = req.query || {}; req.headers = Object.assign({}, req.headers, { authorization: \"Bearer \" + (q.key || q.token || q.voiceKey || q.voice_key || q.api_key || \"\") }); }" },
  { name: "desk scope dropped (cards from every desk)", groups: ["count", "desk", "empty"], from: "    if (!j || j.workspace !== ws.slug) return false;", to: "    if (!j) return false;" },
  { name: "seat scope dropped (other seats' cards read)", groups: ["count", "seat"], from: "    if (owner) return j.waitingOn !== \"info\";", to: "    if (true) return j.waitingOn !== \"info\";" },
  { name: "yes/stop/kill refusal dropped", groups: ["histplain", "refuse"], from: "  if (/\\b(yes|stop|kill)\\b/.test(t)) return \"refuse\";", to: "" },
  { name: "rate limit removed", groups: ["dropcap", "histrate", "lastused429", "rate"], from: "  if (recent.length >= VOICE_RATE_MAX) {", to: "  if (false) {" },
  { name: "job output and amount spoken", groups: ["leak", "next", "sender"], from: "  if (sender) say += \" From \" + sender + \".\";", to: "  if (sender) say += \" From \" + sender + \".\";\n  if (job.output) say += \" \" + job.output;\n  if (job.amount) say += \" $\" + job.amount;" },
  { name: "thread replies spoken", groups: ["leak", "next", "trim"], from: "  const notes = voiceClip(card.notes || card.tell || \"\", VOICE_NOTES_MAX);", to: "  const notes = voiceClip((Array.isArray(job.thread) ? job.thread.map(function (q) { return q && q.text; }).join(\" \") + \" \" : \"\") + (card.notes || card.tell || \"\"), VOICE_NOTES_MAX);" },
  { name: "notes not cut (line 17 spoken in full)", groups: ["next", "trim"], from: "  const notes = voiceClip(card.notes || card.tell || \"\", VOICE_NOTES_MAX);", to: "  const notes = voicePlain(card.notes || card.tell || \"\");" },
  { name: "sender left out (line 18 missing)", groups: ["next", "sender", "trim"], from: "  if (sender) say += \" From \" + sender + \".\";", to: "" },
  { name: "wrong wording on line 9", groups: ["desk", "next", "seat"], from: "\". Open AIA to tap Yes or Stop.\";", to: "\". Open AIA to tap Yes.\";" },
  { name: "count uses plural for 1 card", groups: ["count"], from: "n === 1 ? \"1 card needs you.\" : n + \" cards need you.\"", to: "n + \" cards need you.\"" },
  { name: "empty queue gets line 14 instead of line 10", groups: ["empty"], from: "  if (!cards.length) return res.status(200).json({ ok: true, say: VOICE_SAY.none });", to: "  if (!cards.length) return res.status(200).json({ ok: true, say: VOICE_SAY.unknown });" },
  { name: "unknown intent gets line 13", groups: ["dropempty", "histline14", "unknown"], from: "  unknown: \"I can read your next card, tell you how many are waiting, or add a drop.\",", to: "  unknown: \"Open AIA to tap Yes, Stop or Kill.\"," },
  { name: "bad key gets a different message than line 15", groups: ["auth", "histauth", "logoutall", "nopass", "plain", "pwrevoke", "pwrevokeauth", "revoke", "revoked", "seatstatus", "urlkey"], from: "  badKey: \"Your voice key isn't working. Make a new one on your account.\",", to: "  badKey: \"Bad key.\"," },
  { name: "lastUsedAt not updated", groups: ["lastused"], from: "  row.lastUsedAt = new Date(now).toISOString();\n  await save();\n\n  const intent = voiceIntent(body.text);", to: "  await save();\n\n  const intent = voiceIntent(body.text);" },
  { name: "key expires on its own after a set time", groups: ["expiry"], from: "  if (row.revokedAt) return bad();", to: "  if (row.revokedAt) return bad();\n  if (Date.parse(row.createdAt) < Date.now() - 365 * 86400000) return bad();" },
  { name: "voice call changes a card", groups: ["nomut"], from: "  const intent = voiceIntent(body.text);", to: "  const intent = voiceIntent(body.text);\n  if (intent === \"refuse\" && mem.jobs[4]) mem.jobs[4].status = \"shipped\";" },
  { name: "Drop fans out a dictated list into many cards", groups: ["dropfan"], from: "  const job = fields.makeCapturedJob(ws.slug, ws, capBody, actor);\n", to: "  const fan = fields.makeFanOutJobs(ws.slug, ws, capBody, actor);\n  const job = fan[0];\n  fan.slice(1).forEach((x) => mem.jobs.unshift(x));\n" },
  { name: "Drop sets a non-waiting status (shipped)", groups: ["dropbody", "dropmoney", "dropwait", "makeworks"], from: "  if (job.status !== \"waiting\" && job.status !== \"held\" && job.status !== \"exception\") job.status = \"waiting\";\n  job.charged = false;\n  return job;", to: "  job.status = \"shipped\";\n  job.charged = false;\n  return job;" },
  { name: "body desk/workspace override accepted", groups: ["dropbody"], from: "    const card = voiceCaptureDrop(seatFound.ws, seatFound.seat, acc, dropText);", to: "    const card = voiceCaptureDrop(seatFound.ws, seatFound.seat, acc, dropText);\n    if (body.workspace) card.workspace = String(body.workspace);" },
  { name: "body seat/assignee/who tapped override accepted", groups: ["dropbody"], from: "    const card = voiceCaptureDrop(seatFound.ws, seatFound.seat, acc, dropText);", to: "    const card = voiceCaptureDrop(seatFound.ws, seatFound.seat, acc, dropText);\n    if (body.whoTappedId) { card.whoTappedId = String(body.whoTappedId); card.whoTapped = String(body.whoTapped || \"\"); }\n    if (body.assigneeId) { card.assigneeId = String(body.assigneeId); card.assignee = String(body.assignee || \"\"); }" },
  { name: "body status override accepted", groups: ["dropbody"], from: "    const card = voiceCaptureDrop(seatFound.ws, seatFound.seat, acc, dropText);", to: "    const card = voiceCaptureDrop(seatFound.ws, seatFound.seat, acc, dropText);\n    if (body.status) card.status = String(body.status);" },
  { name: "body amount override accepted", groups: ["dropbody"], from: "    const card = voiceCaptureDrop(seatFound.ws, seatFound.seat, acc, dropText);", to: "    const card = voiceCaptureDrop(seatFound.ws, seatFound.seat, acc, dropText);\n    if (body.amount != null) card.amount = Number(body.amount);" },
  { name: "20/day Drop cap removed", groups: ["dropcap", "lastused429"], from: "    if (drops.length >= VOICE_DROP_MAX) {", to: "    if (false) {" },
  { name: "empty drop creates a card", groups: ["dropempty"], from: "    if (!dropText) {\n      // Nothing after the phrase: line 14, no card, not counted as a Drop.\n      row.lastUsedAt = new Date(now).toISOString();\n      await save();\n      return res.status(200).json({ ok: true, say: VOICE_SAY.unknown });\n    }", to: "" },
  { name: "wrong wording on line 12", groups: ["drop", "makeworks"], from: "\". You still tap Yes or Stop.\" });", to: "\".\" });" },
  { name: "seat status denylist (unknown status inactive accepted)", groups: ["seatstatus"], from: "  if (VOICE_SEAT_OPEN.indexOf(String(seat.status == null ? \"\" : seat.status).trim().toLowerCase()) < 0) return null;", to: "  if (seat.status === \"pending\" || seat.status === \"denied\" || seat.status === \"removed\") return null;" },
  { name: "lastUsedAt bumped on 429 (30/10-min cap)", groups: ["histrate", "lastused429"], from: "    // Over the cap: 429, and lastUsedAt is not bumped.\n", to: "    // Over the cap: 429, and lastUsedAt is not bumped.\n    row.lastUsedAt = new Date(now).toISOString();\n" },
  { name: "lastUsedAt bumped on 429 (20/day Drop cap)", groups: ["lastused429"], from: "      row.drops = drops;\n      await save();\n      return res.status(429)", to: "      row.drops = drops;\n      row.lastUsedAt = new Date(now).toISOString();\n      await save();\n      return res.status(429)" },
  { name: "money words in a Drop set the card amount", groups: ["dropmoney"], from: "  fields.holdCapturedJob(job);\n  job.amount = null;", to: "  fields.holdCapturedJob(job);\n  { const mm = String(text).match(/\\$\\s*(\\d+)/); if (mm) job.amount = Number(mm[1]); }\n  if (job.amount == null) job.amount = null;" },
  { name: "voice door missing (route line removed)", groups: ["auth", "count", "crossdeskown", "desk", "door", "drop", "dropbody", "dropcap", "dropempty", "dropfan", "dropmoney", "dropwait", "dropwho", "empty", "expiry", "histauth", "histbody", "histdesk", "histdrop", "histdropcap", "histempty", "histfew", "histiso", "histleak", "histline14", "histmany", "histnone", "historder", "histplain", "histrate", "histseat", "lastused", "lastused429", "leak", "logoutall", "logoutkeep", "makeworks", "next", "nopass", "plain", "pwrevoke", "pwrevokeauth", "rate", "refuse", "revoke", "revokecross", "revoked", "revokeproof", "seat", "seatstatus", "sender", "setup", "trim", "unknown", "urlkey"], from: "  if (wantsVoice(req)) return voice(req, res);\n", to: "" },
  { file: H, name: "make skips the password proof (desk-code session can make a key)", groups: ["makeproof", "revokeproof"], from: "  const refused = require(\"./_account\").writeRefused(req, acc, action, body);\n  if (refused) return res.status(403).json(refused);\n", to: "" },
  { file: H, name: "make allowed on a desk-code-only account (no password)", groups: ["makenopass"], from: "  if (!acc.password) return res.status(403).json(require(\"./_account\").signInAgain());\n", to: "" },
  { file: H, name: "make stores the raw key instead of its hash", groups: ["crossdeskown", "expiry", "logoutall", "logoutkeep", "makehash", "makenolog", "makenostore", "makeworks", "pwrevoke", "revokecross", "revokeproof", "setup"], from: "      keyHash: lib.hashPin(\"voice|\" + key),\n", to: "      keyHash: key,\n" },
  { file: H, name: "make stores the raw key beside its hash", groups: ["makehash", "makenolog", "makenostore"], from: "      keyHash: lib.hashPin(\"voice|\" + key),\n", to: "      keyHash: lib.hashPin(\"voice|\" + key),\n      key: key,\n" },
  { file: H, name: "list leaks keyHash", groups: ["list", "listleak", "makenostore", "revokeleak"], from: "    revokedAt: k.revokedAt || \"\"\n  };\n}\n", to: "    revokedAt: k.revokedAt || \"\",\n    keyHash: k.keyHash || \"\"\n  };\n}\n" },
  { file: H, name: "turn off skips the password proof", groups: ["revokeproof"], from: "  const refused = require(\"./_account\").writeRefused(req, acc, action, body);\n  if (refused) return res.status(403).json(refused);\n", to: "  const refused = action !== \"voice-key-revoke\" && require(\"./_account\").writeRefused(req, acc, action, body);\n  if (refused) return res.status(403).json(refused);\n" },
  { file: H, name: "turn off allows another account's key (cross-account revoke)", groups: ["revokecross"], from: "  const hit = id ? rows().find((k) => k && String(k.id) === id) : null;\n", to: "  let hit = id ? rows().find((k) => k && String(k.id) === id) : null;\n  if (!hit && id) (mem.accounts || []).forEach((a) => { const f = a && Array.isArray(a.voiceKeys) ? a.voiceKeys.find((k) => k && String(k.id) === id) : null; if (f && !hit) hit = f; });\n" },
  { file: H, name: "turn off does not set revokedAt", groups: ["revoke"], from: "  if (!hit.revokedAt) hit.revokedAt = new Date().toISOString();\n", to: "" },
  { file: H, name: "wrong wording on line 8", groups: ["revoke", "revokeline"], from: "const VOICE_KEY_OFF = \"Voice key turned off.\";", to: "const VOICE_KEY_OFF = \"Voice key off.\";" },
  { file: H, name: "password change on /api/account does not turn off voice keys", groups: ["pwrevoke"], from: "      // Slice C: changing the account password turns off every voice key on it.\n      revokeVoiceKeys(acc);\n", to: "" },
  { file: A, name: "password change on /api/auth does not turn off voice keys", groups: ["pwrevokeauth"], from: "      // Slice C: changing the account password turns off every voice key on it.\n      if (Array.isArray(acc.voiceKeys)) {\n        const offAt = new Date().toISOString();\n        acc.voiceKeys.forEach((k) => { if (k && !k.revokedAt) k.revokedAt = offAt; });\n      }\n", to: "" },
  { file: H, name: "logout-all does not turn off voice keys", groups: ["logoutall"], from: "    // Slice C: signing out everywhere turns off every voice key on this account.\n    revokeVoiceKeys(account);\n", to: "" },
  { file: H, name: "cross-desk: the signed-in seat id counts on another desk (sameDesk always true)", groups: ["crossdesk"], from: "    const sameDesk = !!(found.workspace && found.workspace.slug === ws.slug);\n", to: "    const sameDesk = true;\n" },
  { file: H, name: "cross-desk: omitted seat defaults to the signed-in seat id from another desk", groups: ["crossdeskown"], from: "      wantSeat = linked ? String(linked.id) : (sameDesk ? String(found.person.id || \"\") : \"\");\n", to: "      wantSeat = String(found.person.id || \"\");\n" },
  { file: H, name: "cross-desk: seatMine matches the signed-in seat id without the same-desk check", groups: ["crossdesk"], from: "(sameDesk && seat.id === found.person.id))));", to: "(seat.id === found.person.id))));" },
  { file: H, name: "cross-desk: an inactive helper seat still counts as open", groups: ["crossdeskinactive"], from: "VOICE_KEY_SEAT_OPEN.indexOf(String(p.status == null ? \"\" : p.status).trim().toLowerCase()) >= 0;", to: "VOICE_KEY_SEAT_OPEN.indexOf(String(p.status == null ? \"\" : p.status).trim().toLowerCase()) >= 0 || String(p.status || \"\").trim().toLowerCase() === \"inactive\";" },
  // Slice H mutants.
  { name: "History: more than 5 matches reads out every match (no line 21, no cap)", groups: ["histmany", "historder"], from: "  const top = found.slice(0, VOICE_HISTORY_MAX);\n", to: "  const top = found;\n" },
  { name: "History: more than 5 matches skips line 21", groups: ["histmany"], from: "  if (n > VOICE_HISTORY_MAX) return n + \" match in History. Here are the newest 5. \" + list;", to: "    if (n > VOICE_HISTORY_MAX) return \"Found \" + n + \" in History: \" + list;" },
  { name: "History: results oldest first", groups: ["histmany", "historder"], from: "  items.sort((a, b) => String(b.t || \"\").localeCompare(String(a.t || \"\")));\n  const mask", to: "  items.sort((a, b) => String(a.t || \"\").localeCompare(String(b.t || \"\")));\n  const mask" },
  { name: "History: output, draft and amount spoken", groups: ["histfew", "histleak", "histmany", "histseat"], from: "      sender: voiceClip(hist.whoOf(card), 80)\n    };", to: "      sender: voiceClip(hist.whoOf(card), 80),\n      output: job && (job.output || job.draft || \"\"),\n      amount: job && job.amount != null ? job.amount : null\n    };" },
  { name: "History: thread replies spoken", groups: ["histbody", "histdesk", "histfew", "histleak", "histmany", "histplain", "histseat"], from: "  const list = top.map((it) => it.title + \", \" + it.state + (it.sender ? \", from \" + it.sender : \"\") + \".\").join(\" \");", to: "  const list = top.map((it) => it.title + \", \" + it.state + (it.sender ? \", from \" + it.sender : \"\") + \".\").join(\" \") + \" HTHREAD-SECRET HREPLY-SECRET\";" },
  { name: "History: another desk's cards searched", groups: ["histbody", "histdesk", "histfew", "histmany", "histplain"], from: "  const jobs = (mem.jobs || []).filter((j) => j && j.workspace === ws.slug);\n  const all = hist.historyOf(ws, jobs, [], { audit: [], viewer: seat }).items;\n  let items = all.filter((it) => it && it.kind === \"job\" && it.slug === ws.slug);", to: "  const jobs = (mem.jobs || []).filter((j) => j);\n  const all = hist.historyOf(ws, jobs, [], { audit: [], viewer: seat }).items;\n  let items = all.filter((it) => it && it.kind === \"job\");" },
  { name: "History: another seat's cards found by a helper seat key", groups: ["histbody", "histseat"], from: "  if (!isOwner(seat)) {\n    const touch = require(\"./_fields\").jobTouchesSeat;", to: "  if (false) {\n    const touch = require(\"./_fields\").jobTouchesSeat;" },
  { name: "History: body desk and seat followed", groups: ["histbody"], from: "    const found = voiceHistoryItems(seatFound.ws, seatFound.seat, histQ.term);", to: "    const bws = (body.workspace && (mem.workspaces || []).find((w) => w && w.slug === body.workspace)) || seatFound.ws;\n    const bseat = (body.personId && (bws.people || []).find((p) => p && p.id === body.personId)) || seatFound.seat;\n    const found = voiceHistoryItems(bws, bseat, histQ.term);" },
  { name: "History: audit rows shown in voice results", groups: ["histmany"], from: "  const all = hist.historyOf(ws, jobs, [], { audit: [], viewer: seat }).items;\n  let items = all.filter((it) => it && it.kind === \"job\" && it.slug === ws.slug);", to: "  const all = hist.historyOf(ws, jobs, [], { audit: (mem.audit || []).filter((a) => a && a.workspace === ws.slug), viewer: seat }).items;\n  let items = all.filter((it) => it && it.slug === ws.slug);" },
  { name: "History: wrong wording on line 19", groups: ["histbody", "histdesk", "histdropcap", "histfew", "histplain", "histseat"], from: "  return \"Found \" + n + \" in History: \" + list;", to: "  return \"Found \" + n + \" in history: \" + list;" },
  { name: "History: wrong wording on line 20", groups: ["histnone", "histplain", "histseat"], from: "  if (!n) return \"Nothing in History matches \" + term + \".\";", to: "  if (!n) return \"No matches for \" + term + \".\";" },
  { name: "History: wrong wording on line 22", groups: ["histempty"], from: "say: \"What should I look for in History?\", items: []", to: "say: \"What should I look for?\", items: []" },
  { name: "History: empty query does not return line 22 (searches everything)", groups: ["histempty"], from: "    if (!histQ.term) return res.status(200).json({ ok: true, say: \"What should I look for in History?\", items: [] });\n", to: "" },
  { name: "History: search route missing", groups: ["histbody", "histdesk", "histdropcap", "histempty", "histfew", "histmany", "histnone", "historder", "histplain", "histseat"], from: "  const histQ = voiceHistoryText(body.text);\n", to: "  const histQ = null;\n" },
  { name: "History: search checked after the yes/stop/kill refusal", groups: ["histplain"], from: "  const histQ = voiceHistoryText(body.text);\n  if (histQ !== null) {", to: "  const histQ = /\\b(yes|stop|kill)\\b/i.test(String(body.text || \"\")) ? null : voiceHistoryText(body.text);\n  if (histQ !== null) {" },
  { name: "History: search writes a card", groups: ["histbody", "histnomut", "histnone", "histplain"], from: "    const found = voiceHistoryItems(seatFound.ws, seatFound.seat, histQ.term);\n", to: "    const found = voiceHistoryItems(seatFound.ws, seatFound.seat, histQ.term);\n    mem.jobs.unshift({ id: \"job_histmut\", workspace: seatFound.ws.slug, title: histQ.term, status: \"waiting\" });\n" },
  { name: "History: bare \"find ...\" taken as a History search (line 14 lost)", groups: ["histline14", "unknown"], from: "  if (rest === null) return null;\n  const said", to: "  if (rest === null) { const fm = /^find\\s+(.+)$/i.exec(raw); if (!fm) return null; rest = fm[1]; }\n  const said" },
  { file: H, name: "the voice key routes are missing", groups: ["crossdesk", "crossdeskinactive", "crossdeskown", "expiry", "list", "listleak", "logoutall", "logoutkeep", "make", "makehash", "makenolog", "makenopass", "makenostore", "makeproof", "makeseat", "makeworks", "pwrevoke", "pwrevokeauth", "revoke", "revokecross", "revokeline", "revokeproof", "setup"], from: "  if (VOICE_KEY_ACTIONS.indexOf(action) >= 0) return voiceKeyAction(req, res, body, action);\n", to: "" },
];

function applyMutant(dir, m) {
  const full = path.join(dir, m.file || A);
  const src = fs.readFileSync(full, "utf8");
  if (src.indexOf(m.from) < 0) return "anchor missing: " + m.name;
  if (src.indexOf(m.from) !== src.lastIndexOf(m.from)) return "anchor not unique: " + m.name;
  fs.writeFileSync(full, src.split(m.from).join(m.to));
  return "";
}
function runCopy(dir, args) {
  return spawnSync(process.execPath, [path.join(dir, "scripts/check-voice-access.js")].concat(args), {
    cwd: dir, encoding: "utf8", timeout: 180000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir(), TMPDIR: os.tmpdir() }
  });
}

async function mutants() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "voice-mut-"));
  const dir = path.join(tmp, "repo");
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.cpSync(path.join(root, "api"), path.join(dir, "api"), { recursive: true });
  fs.cpSync(path.join(root, "data"), path.join(dir, "data"), { recursive: true });
  if (fs.existsSync(path.join(root, "packs"))) fs.cpSync(path.join(root, "packs"), path.join(dir, "packs"), { recursive: true });
  // Slice C tests open desks through /api/account, which loads ../aia-register-abi.
  if (fs.existsSync(path.join(root, "aia-register-abi.js"))) fs.copyFileSync(path.join(root, "aia-register-abi.js"), path.join(dir, "aia-register-abi.js"));
  ["_env-guard.js", "check-voice-access.js"].forEach(function (f) { fs.copyFileSync(path.join(root, "scripts", f), path.join(dir, "scripts", f)); });
  const snap = {};
  [A, H].forEach(function (f) { snap[f] = fs.readFileSync(path.join(dir, f), "utf8"); });
  const restore = function () { [A, H].forEach(function (f) { fs.writeFileSync(path.join(dir, f), snap[f]); }); };
  let caught = 0, exact = 0, drops = 0;
  try {
    const control = runCopy(dir, []);
    if (control.status === 0) pass("control: the unmodified copy passes"); else fail("control: the unmodified copy failed: " + String((control.stderr || "").split("\n").find(function (l) { return l.indexOf("FAIL") === 0; }) || control.error || control.status).slice(0, 300));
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
    // New api file mutant: a voice api file is added.
    restore();
    fs.writeFileSync(path.join(dir, "api", "voice.js"), "module.exports = async function (req, res) { res.status(404).end(); };\n");
    const rf = runCopy(dir, ["--report"]);
    fs.rmSync(path.join(dir, "api", "voice.js"));
    const gotF = Array.from(new Set(((rf.stdout || "") + "\n" + (rf.stderr || "")).split("\n").filter(function (l) { return l.indexOf("GROUPFAIL ") === 0; }).map(function (l) { return l.slice(10).trim(); }))).sort().join(",");
    const df = runCopy(dir, ["--drop=files"]);
    if (rf.status) { caught += 1; pass("mutant caught: a new api/voice.js file is added [" + gotF + "]"); } else fail("mutant survived: a new api/voice.js file is added");
    if (rf.status && gotF === "files") exact += 1; else if (rf.status) fail("new api file mutant caught by [" + gotF + "], declared [files]");
    if (!df.status) { drops += 1; pass("drop files lets the new api file mutant survive"); } else fail("drop files still catches the new api file mutant");
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }
  const total = MUTS.length + 1;
  pass("mutants: " + caught + "/" + total + " caught, " + exact + " by exactly their groups, " + drops + " drop proofs");
  console.log("check-voice-access: mutants " + caught + "/" + total + " caught, " + exact + " exact, " + drops + " drop proofs");
}

async function main() {
  try {
    if (MUTANTS_MODE) await mutants();
    else await behavior();
  } catch (e) {
    failed += 1;
    console.error("FAIL " + (e && e.stack || e));
  }
  if (failed) process.exitCode = 1;
}
main().then(function () { process.exit(process.exitCode || 0); });
