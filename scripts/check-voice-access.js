#!/usr/bin/env node
"use strict";
require("./_env-guard");
// Siri / Voice shortcuts, Slice A: read-only voice door + key check.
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

  function brief(r) { return r.statusCode + " " + String(r.raw == null ? JSON.stringify(r.body) : r.raw).replace(/\s+/g, " ").slice(0, 900); }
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
  for (const t of ["add a drop buy milk", "tell me a joke", "", "find Dana"]) {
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

  // ---- No mutations beyond the key rows ----
  check("nomut", snapshot() === before, "no change to cards, desks, money, sessions, audit or inbox");
  const disk = fs.existsSync(store) ? fs.readFileSync(store, "utf8") : "";
  const secrets = Object.keys(K).map(function (k) { return K[k]; });
  check("nostore", disk.length > 0 && secrets.filter(function (k) { return k !== K.plain; }).every(function (k) { return disk.indexOf(k) < 0; }) && disk.indexOf(hashPin("voice|" + K.owner)) >= 0, "store keeps only the hash hashPin(\"voice|\" + key), never the key");
  check("nolog", secrets.every(function (k) { return logged.every(function (l) { return l.indexOf(k) < 0; }); }) && logged.every(function (l) { return l.indexOf(hashPin("voice|" + K.owner)) < 0; }), "the key and its hash are never logged");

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
const MUTS = [
  { name: "auth bypassed (missing/invalid key accepted)", groups: ["auth", "plain"], from: "  if (!key) return bad();\n  await ready();\n  const found = voiceFindKey(key);\n  if (!found) return bad();", to: "  await ready();\n  const found = voiceFindKey(key) || { acc: (mem.accounts || [])[0], row: ((mem.accounts || [])[0] || { voiceKeys: [] }).voiceKeys[0] };" },
  { name: "revoked key accepted", groups: ["revoked"], from: "  if (row.revokedAt) return bad();", to: "" },
  { name: "key on an account with no password accepted", groups: ["nopass"], from: "  if (!acc.password) return bad();", to: "" },
  { name: "key stored in plain text accepted", groups: ["auth", "plain"], from: "      if (rows[j] && voiceHashEq(rows[j].keyHash, want)) return { acc: acc, row: rows[j] };", to: "      if (rows[j] && (voiceHashEq(rows[j].keyHash, want) || rows[j].keyHash === key)) return { acc: acc, row: rows[j] };" },
  { name: "key read from the URL query", groups: ["urlkey"], from: "  if (voiceQueryCarriesKey(req)) return bad();", to: "  if (voiceQueryCarriesKey(req) && !voiceBearer(req)) { const q = req.query || {}; req.headers = Object.assign({}, req.headers, { authorization: \"Bearer \" + (q.key || q.token || q.voiceKey || q.voice_key || q.api_key || \"\") }); }" },
  { name: "desk scope dropped (cards from every desk)", groups: ["count", "desk", "empty"], from: "    if (!j || j.workspace !== ws.slug) return false;", to: "    if (!j) return false;" },
  { name: "seat scope dropped (other seats' cards read)", groups: ["count", "seat"], from: "    if (owner) return j.waitingOn !== \"info\";", to: "    if (true) return j.waitingOn !== \"info\";" },
  { name: "yes/stop/kill refusal dropped", groups: ["refuse"], from: "  if (/\\b(yes|stop|kill)\\b/.test(t)) return \"refuse\";", to: "" },
  { name: "rate limit removed", groups: ["rate"], from: "  if (recent.length >= VOICE_RATE_MAX) {", to: "  if (false) {" },
  { name: "job output and amount spoken", groups: ["leak", "next", "sender"], from: "  if (sender) say += \" From \" + sender + \".\";", to: "  if (sender) say += \" From \" + sender + \".\";\n  if (job.output) say += \" \" + job.output;\n  if (job.amount) say += \" $\" + job.amount;" },
  { name: "thread replies spoken", groups: ["leak", "next", "trim"], from: "  const notes = voiceClip(card.notes || card.tell || \"\", VOICE_NOTES_MAX);", to: "  const notes = voiceClip((Array.isArray(job.thread) ? job.thread.map(function (q) { return q && q.text; }).join(\" \") + \" \" : \"\") + (card.notes || card.tell || \"\"), VOICE_NOTES_MAX);" },
  { name: "notes not cut (line 17 spoken in full)", groups: ["next", "trim"], from: "  const notes = voiceClip(card.notes || card.tell || \"\", VOICE_NOTES_MAX);", to: "  const notes = voicePlain(card.notes || card.tell || \"\");" },
  { name: "sender left out (line 18 missing)", groups: ["next", "sender", "trim"], from: "  if (sender) say += \" From \" + sender + \".\";", to: "" },
  { name: "wrong wording on line 9", groups: ["desk", "next", "seat"], from: "\". Open AIA to tap Yes or Stop.\";", to: "\". Open AIA to tap Yes.\";" },
  { name: "count uses plural for 1 card", groups: ["count"], from: "n === 1 ? \"1 card needs you.\" : n + \" cards need you.\"", to: "n + \" cards need you.\"" },
  { name: "empty queue gets line 14 instead of line 10", groups: ["empty"], from: "  if (!cards.length) return res.status(200).json({ ok: true, say: VOICE_SAY.none });", to: "  if (!cards.length) return res.status(200).json({ ok: true, say: VOICE_SAY.unknown });" },
  { name: "unknown intent gets line 13", groups: ["unknown"], from: "  unknown: \"I can read your next card, tell you how many are waiting, or add a drop.\",", to: "  unknown: \"Open AIA to tap Yes, Stop or Kill.\"," },
  { name: "bad key gets a different message than line 15", groups: ["auth", "nopass", "plain", "revoked", "urlkey"], from: "  badKey: \"Your voice key isn't working. Make a new one on your account.\",", to: "  badKey: \"Bad key.\"," },
  { name: "lastUsedAt not updated", groups: ["lastused"], from: "  row.lastUsedAt = new Date(now).toISOString();", to: "" },
  { name: "key expires on its own after a set time", groups: ["expiry"], from: "  if (row.revokedAt) return bad();", to: "  if (row.revokedAt) return bad();\n  if (Date.parse(row.createdAt) < Date.now() - 365 * 86400000) return bad();" },
  { name: "voice call changes a card", groups: ["nomut"], from: "  const intent = voiceIntent(body.text);", to: "  const intent = voiceIntent(body.text);\n  if (intent === \"refuse\" && mem.jobs[4]) mem.jobs[4].status = \"shipped\";" },
  { name: "voice door missing (route line removed)", groups: ["auth", "count", "desk", "door", "empty", "expiry", "lastused", "leak", "next", "nopass", "plain", "rate", "refuse", "revoked", "seat", "sender", "trim", "unknown", "urlkey"], from: "  if (wantsVoice(req)) return voice(req, res);\n", to: "" }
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
  ["_env-guard.js", "check-voice-access.js"].forEach(function (f) { fs.copyFileSync(path.join(root, "scripts", f), path.join(dir, "scripts", f)); });
  const snap = fs.readFileSync(path.join(dir, A), "utf8");
  const restore = function () { fs.writeFileSync(path.join(dir, A), snap); };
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
