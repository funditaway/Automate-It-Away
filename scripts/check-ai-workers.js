#!/usr/bin/env node
"use strict";
require("./_env-guard");
// ABL-15 Slice W1: AI Worker records, hashed draft-only keys, pause / resume / shut off (server).
// Drives POST /api/account (api/_account-http.js) in-process on a temp store with fake accounts.
//   setup      two human password sponsors, one ai and one si password account, one desk-code-only account
//   anon       anonymous worker calls: 401, nothing written
//   proof      signed in but not proven by this account's own password sign-in: refused, nothing written
//   human      ai / si accounts refused as sponsors
//   add        record shape per plan section 2; name trimmed, non-empty, up to 40; desk must be the sponsor's own
//   cap        up to 3 AI Workers per sponsor that are not shut off; shut-off workers free a slot
//   key        key shown once, "aia_wk_" prefix, stored hashed only, never listed, never in the store
//   session    a worker key is never a session: personOf and the account door do not accept it
//   isolation  sponsor A never lists, pauses, resumes, shuts off or re-keys sponsor B's workers
//   pause      active <-> paused; shut-off workers can't be paused or resumed
//   shut       shut off is final: every key revoked now, resume / new key refused, listed packs it built go private
//   files      13 public api files, desk.html / _wallets / _packs untouched, package.json wiring
// Usage: node scripts/check-ai-workers.js
//        node scripts/check-ai-workers.js --mutants
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawnSync, execFileSync } = require("child_process");

const MUTANTS_MODE = process.argv.indexOf("--mutants") >= 0;
const REPORT = process.argv.indexOf("--report") >= 0;
const DROP = (process.argv.find(function (a) { return a.indexOf("--drop=") === 0; }) || "").slice(7);
const DROPPED = {};
DROP.split(",").filter(Boolean).forEach(function (g) { DROPPED[g] = true; });
const root = path.join(__dirname, "..");
const TARGET = "api/_account-http.js";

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

function mockRes() {
  return { headers: {}, statusCode: 200, body: null, raw: null, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; this.raw = JSON.stringify(b); return this; }, send(b) { this.raw = b; this.body = b; if (typeof b === "string") { try { this.body = JSON.parse(b); } catch (e) {} } return this; }, end() { return this; } };
}

const shownKeys = [];
function brief(r) {
  let t = r.statusCode + " " + String(r.raw == null ? JSON.stringify(r.body) : r.raw).replace(/\s+/g, " ").slice(0, 400);
  if (r.body && typeof r.body === "object" && typeof r.body.key === "string" && r.body.key) shownKeys.push(r.body.key);
  shownKeys.forEach(function (k) { t = t.split(k).join("<raw key shown once>"); });
  return t;
}
function held(r) { return !!r.body && r.body.charged === false && r.body.collect === "hold"; }
function noLeak(r) {
  const t = String(r.raw == null ? JSON.stringify(r.body) : r.raw);
  return t.indexOf("keyHash") < 0;
}

async function behavior() {
  const store = path.join(os.tmpdir(), "aia-aiw-" + process.pid + "-" + Date.now() + ".json");
  process.env.AIA_STORE_PATH = store;
  process.env.AIA_UPLOAD_DIR = path.join(os.tmpdir(), "aia-aiw-up-" + process.pid);
  ["XAI_API_KEY", "GROK_API_KEY", "AIA_GROK_KEY"].forEach(function (k) { delete process.env[k]; });
  delete global.__aia;
  delete global.__aiaHydrate;
  const lib = require("../api/_lib");
  const auth = require("../api/auth");
  const acct = require("../api/_account-http");
  const { mem, ready, save } = lib;
  await ready();

  async function acctPost(headers, body) {
    const res = mockRes();
    await acct({ method: "POST", headers: headers || {}, body: body || {}, query: {}, url: "/api/account" }, res);
    return res;
  }
  async function acctGet(headers) {
    const res = mockRes();
    await acct({ method: "GET", headers: headers || {}, body: {}, query: {}, url: "/api/account" }, res);
    return res;
  }
  async function authPost(headers, body) {
    const res = mockRes();
    await auth({ method: "POST", headers: headers || {}, body: body || {}, query: {}, url: "/api/auth" }, res);
    return res;
  }
  const H = function (slug, token) { const h = { "x-workspace": slug }; if (token) h["x-session"] = token; return h; };

  const PW = { ann: "ann-worker-pass-1", bea: "bea-worker-pass-2", art: "art-worker-pass-3", sia: "sia-worker-pass-4" };
  const opens = [
    ["aw-ann", "Ann", "3131", "ann@aw.test", PW.ann, ""],
    ["aw-bea", "Bea", "4141", "bea@aw.test", PW.bea, ""],
    ["aw-art", "Art", "5151", "art@aw.test", PW.art, "ai"],
    ["aw-sia", "Sia", "6161", "sia@aw.test", PW.sia, "si"],
    ["aw-code", "Cody", "7171", "", "", ""]
  ];
  for (const [slug, name, pin, email, pw, kind] of opens) {
    const body = Object.assign({ action: "open", slug: slug, biz: slug, name: name, pin: pin }, email ? { email: email, password: pw } : {}, kind ? { accountKind: kind } : {});
    const r = await authPost({ "x-workspace": slug }, body);
    check("setup", r.statusCode === 201 || r.statusCode === 200, "setup: open desk " + slug + ": " + brief(r).slice(0, 160));
  }
  const wsOf = function (slug) { return (mem.workspaces || []).find(function (w) { return w && w.slug === slug; }); };
  const accOfDesk = function (slug) { const w = wsOf(slug); return (mem.accounts || []).find(function (a) { return a && w && (a.id === w.accountId || (a.desks || []).indexOf(slug) >= 0); }); };
  await save();
  const ann = accOfDesk("aw-ann"), bea = accOfDesk("aw-bea"), art = accOfDesk("aw-art"), sia = accOfDesk("aw-sia"), code = accOfDesk("aw-code");
  check("setup", !!(ann && bea && art && sia && code) && !!ann.password && !!bea.password, "setup: accounts exist");
  check("setup", !!art && art.kind === "ai" && !!sia && sia.kind === "si", "setup: ai and si accounts stored with their kind: " + (art && art.kind) + "/" + (sia && sia.kind));
  const pwLogin = async function (email, pw) { const r = await acctPost({}, { action: "login", email: email, password: pw }); return r.body && r.body.session && r.body.session.token; };
  const codeLogin = async function (slug, pin) { const r = await authPost({}, { action: "login", workspace: slug, pin: pin }); return r.body && r.body.session && r.body.session.token; };
  const annPw = await pwLogin("ann@aw.test", PW.ann);
  const beaPw = await pwLogin("bea@aw.test", PW.bea);
  const artPw = await pwLogin("art@aw.test", PW.art);
  const siaPw = await pwLogin("sia@aw.test", PW.sia);
  const annDesk = await codeLogin("aw-ann", "3131");
  const codeDesk = await codeLogin("aw-code", "7171");
  check("setup", !!(annPw && beaPw && artPw && siaPw && annDesk && codeDesk), "setup: password and desk-code sessions");

  const workersOf = function (a) { return a && Array.isArray(a.aiWorkers) ? a.aiWorkers.filter(Boolean) : []; };
  const storeText = function () { try { return fs.readFileSync(store, "utf8"); } catch (e) { return ""; } };
  const ACTIONS = ["ai-worker-add", "ai-worker-list", "ai-worker-pause", "ai-worker-resume", "ai-worker-shut-off", "ai-worker-new-key"];

  // ---- anon
  for (const a of ACTIONS) {
    const before = JSON.stringify(mem.accounts);
    const r = await acctPost({ "x-workspace": "aw-ann" }, { action: a, name: "Anon", id: "wk_x" });
    check("anon", r.statusCode === 401 && r.body && r.body.ok === false && held(r) && noLeak(r), "anonymous " + a + ": 401 with Collect HOLD: " + brief(r));
    check("anon", JSON.stringify(mem.accounts) === before, "anonymous " + a + " writes nothing");
  }
  {
    const r = await acctPost({ "x-workspace": "aw-ann", authorization: "Bearer aia_wk_" + "x".repeat(43) }, { action: "ai-worker-list" });
    check("anon", r.statusCode === 401, "a bearer worker-shaped key with no session: 401: " + brief(r));
  }

  // ---- proof: desk-code session of a password account, and a desk-code-only account
  for (const [label, hdr] of [["desk-code session of Ann's password account", H("aw-ann", annDesk)], ["desk-code-only account", H("aw-code", codeDesk)]]) {
    for (const a of ACTIONS) {
      const before = JSON.stringify(mem.accounts);
      const r = await acctPost(hdr, { action: a, name: "Nope", id: "wk_x" });
      check("proof", r.statusCode === 403 && r.body && r.body.signIn === true && !(r.body && r.body.key), label + " " + a + ": 403 sign in again: " + brief(r));
      check("proof", JSON.stringify(mem.accounts) === before, label + " " + a + " writes nothing");
    }
  }

  // ---- human sponsors only
  for (const [label, slug, tok, acc] of [["ai", "aw-art", artPw, art], ["si", "aw-sia", siaPw, sia]]) {
    for (const a of ACTIONS) {
      const before = JSON.stringify(mem.accounts);
      const r = await acctPost(H(slug, tok), { action: a, name: "Bot worker", id: "wk_x" });
      check("human", r.statusCode === 403 && r.body && r.body.ok === false && !(r.body && r.body.key), label + " account " + a + ": 403: " + brief(r));
      check("human", JSON.stringify(mem.accounts) === before && workersOf(acc).length === 0, label + " account " + a + " writes nothing");
    }
  }
  if (ann) {
    ann.aiWorkers = [];
    const was = ann.kind;
    ann.kind = "bot";
    const r = await acctPost(H("aw-ann", annPw), { action: "ai-worker-add", name: "Odd kind" });
    check("human", r.statusCode === 403 && workersOf(ann).length === 0, "a stored kind that is not human, ai or si counts as non-human: 403: " + brief(r));
    if (was === undefined) delete ann.kind; else ann.kind = was;
  }

  // Start the lifecycle from a clean slate so a refused-caller mutant that wrote cannot skew later groups.
  [ann, bea, art, sia].forEach(function (a) { if (a) a.aiWorkers = []; });

  // ---- add: shape, name, desk
  let w1 = null, w1key = null;
  {
    const r = await acctPost(H("aw-ann", annPw), { action: "ai-worker-add", name: "  Drafter One  " });
    w1 = r.body && r.body.aiWorker; w1key = r.body && r.body.key;
    check("add", r.statusCode === 200 && r.body.ok === true && !!w1 && held(r), "human sponsor adds an AI Worker on a password-proven session: " + brief(r));
    const row = workersOf(ann).find(function (w) { return w1 && w.id === w1.id; });
    check("add", !!w1 && /^wk_[0-9a-f]{16}$/.test(w1.id), "worker id is wk_ + random: " + (w1 && w1.id));
    check("add", !!w1 && w1.name === "Drafter One", "name is trimmed: " + (w1 && JSON.stringify(w1.name)));
    check("add", !!w1 && w1.desk === "aw-ann" && w1.sponsorId === ann.id && w1.status === "active" && !!w1.createdAt, "desk defaults to the sponsor's own desk, sponsorId, status active, createdAt");
    check("add", !!row && row.draftsToday && /^\d{4}-\d{2}-\d{2}$/.test(row.draftsToday.day) && row.draftsToday.n === 0 && Array.isArray(row.calls), "stored record has draftsToday { day, n: 0 } and calls []");
    check("add", !!row && Array.isArray(row.keys) && row.keys.length === 1 && !!row.keys[0].id && !!row.keys[0].keyHash && "lastUsedAt" in row.keys[0] && row.keys[0].revokedAt === "" && !!row.keys[0].createdAt, "stored key row shape { id, keyHash, createdAt, lastUsedAt, revokedAt }");
    check("key", !!w1 && Array.isArray(w1.keys) && w1.keys.length === 1 && !("keyHash" in w1.keys[0]) && noLeak(r), "add reply shows key metadata without keyHash");
    check("key", typeof w1key === "string" && /^aia_wk_[A-Za-z0-9_-]{40,}$/.test(w1key), "key is aia_wk_ + random");
    check("key", !!row && !!w1key && row.keys[0].keyHash === lib.hashPin("ai-worker|" + w1key), "stored keyHash is the session-style hash of the key");
    check("key", !!w1key && storeText().indexOf(w1key) < 0 && JSON.stringify(mem).indexOf(w1key) < 0, "raw key is not stored anywhere");
    check("key", !!w1key && !/^[0-9a-f]+$/.test(w1key), "key prefix differs from session tokens (hex)");
  }
  {
    const r = await acctPost(H("aw-ann", annPw), { action: "ai-worker-add", name: "Own desk named", desk: "aw-ann" });
    check("desk", r.statusCode === 200 && r.body.aiWorker && r.body.aiWorker.desk === "aw-ann", "sponsor's own desk named explicitly accepted: " + brief(r));
  }
  for (const [label, name] of [["empty", ""], ["spaces", "    "], ["41 chars", "x".repeat(41)], ["not a string", 42], ["missing", undefined]]) {
    const before = workersOf(ann).length;
    const body = { action: "ai-worker-add" }; if (name !== undefined) body.name = name;
    const r = await acctPost(H("aw-ann", annPw), body);
    check("name", r.statusCode === 400 && workersOf(ann).length === before, "name " + label + " refused: " + brief(r));
  }
  {
    const r = await acctPost(H("aw-ann", annPw), { action: "ai-worker-add", name: "y".repeat(40) });
    check("name", r.statusCode === 200 && r.body.aiWorker && r.body.aiWorker.name.length === 40, "name of exactly 40 chars accepted: " + brief(r));
  }
  for (const [label, desk] of [["another sponsor's desk", "aw-bea"], ["missing desk", "aw-nowhere"], ["odd desk", "aw bea!"]]) {
    const before = workersOf(ann).length;
    const r = await acctPost(H("aw-ann", annPw), { action: "ai-worker-add", name: "Desk test", desk: desk });
    check("desk", r.statusCode === 404 && workersOf(ann).length === before, label + " refused: " + brief(r));
  }

  // Drop anything a name mutant wrongly created, so the cap group starts from the intended 3.
  if (ann && w1) {
    const want = ["Drafter One", "y".repeat(40), "Own desk named"];
    const keep = workersOf(ann).filter(function (w) { return want.indexOf(w.name) >= 0; });
    want.forEach(function (nm, i) {
      if (!keep.some(function (w) { return w.name === nm; })) keep.push({ id: "wk_f" + String(i).padStart(15, "0"), name: nm, desk: "aw-ann", sponsorId: ann.id, createdAt: new Date().toISOString(), status: "active", keys: [], draftsToday: { day: "", n: 0 }, calls: [] });
    });
    ann.aiWorkers = keep;
    if (!keep.some(function (w) { return w1 && w.id === w1.id; })) w1 = keep.find(function (w) { return w.name === "Drafter One"; });
  }

  // ---- cap: 3 not-shut-off workers
  {
    const live = function () { return workersOf(ann).filter(function (w) { return w.status !== "off"; }).length; };
    check("cap", live() === 3, "Ann has 3 live workers before the cap test: " + live());
    const r = await acctPost(H("aw-ann", annPw), { action: "ai-worker-add", name: "Fourth" });
    check("cap", r.statusCode === 409 && live() === 3, "4th live AI Worker refused: " + brief(r));
    const list = await acctPost(H("aw-ann", annPw), { action: "ai-worker-list" });
    check("add", list.statusCode === 200 && Array.isArray(list.body.aiWorkers) && list.body.aiWorkers.length === workersOf(ann).length && held(list), "list returns the sponsor's workers: " + brief(list));
    check("key", noLeak(list) && !(list.body && list.body.key) && JSON.stringify(list.body).indexOf("aia_wk_") < 0, "list never returns keyHash or a raw key");
  }

  // ---- session: worker key never accepted as a session
  if (w1key) {
    const tries = [
      { "x-workspace": "aw-ann", "x-session": w1key },
      { "x-workspace": "aw-ann", cookie: "aia_session=" + w1key },
      { "x-workspace": "aw-ann", authorization: "Bearer " + w1key }
    ];
    for (const h of tries) {
      const p = lib.personOf({ headers: h, query: {} }, "aw-ann");
      check("session", !p.person, "personOf with the worker key is nobody: " + JSON.stringify(Object.keys(h)));
      const g = await acctGet(h);
      check("session", g.statusCode === 401 || !(g.body && (g.body.account || g.body.email)), "GET /api/account with the worker key reads no account: " + brief(g).slice(0, 120));
      const l = await acctPost(h, { action: "ai-worker-list" });
      check("session", l.statusCode === 401 || l.statusCode === 403, "worker key cannot list workers: " + brief(l).slice(0, 120));
    }
    const sess = (mem.sessions || []).some(function (s) { return s && (s.tokenHash === lib.hashPin("session|" + w1key)); });
    check("session", !sess, "no session row exists for the worker key");
  }

  // ---- isolation
  let beaW = null;
  {
    const r = await acctPost(H("aw-bea", beaPw), { action: "ai-worker-add", name: "Bea worker" });
    beaW = r.body && r.body.aiWorker;
    check("isolation", r.statusCode === 200 && !!beaW, "Bea adds her own worker: " + brief(r));
    const list = await acctPost(H("aw-ann", annPw), { action: "ai-worker-list" });
    check("isolation", list.statusCode === 200 && !(list.body.aiWorkers || []).some(function (w) { return beaW && w.id === beaW.id; }), "Ann's list never shows Bea's worker");
    for (const a of ["ai-worker-pause", "ai-worker-resume", "ai-worker-shut-off", "ai-worker-new-key"]) {
      const before = JSON.stringify(workersOf(bea));
      const packsBefore = JSON.stringify(mem.packs || []);
      const r2 = await acctPost(H("aw-ann", annPw), { action: a, id: beaW && beaW.id });
      check("isolation", r2.statusCode === 404 && !(r2.body && r2.body.key), "Ann " + a + " on Bea's worker: 404: " + brief(r2));
      check("isolation", JSON.stringify(workersOf(bea)) === before && JSON.stringify(mem.packs || []) === packsBefore, "Ann " + a + " on Bea's worker changes nothing");
    }
    const lb = await acctPost(H("aw-bea", beaPw), { action: "ai-worker-list" });
    check("isolation", lb.statusCode === 200 && (lb.body.aiWorkers || []).length === 1 && lb.body.aiWorkers[0].id === beaW.id, "Bea's list shows only her own worker");
  }

  // ---- pause / resume
  const rowOf = function (acc, id) { return workersOf(acc).find(function (w) { return w.id === id; }); };
  if (w1) {
    let r = await acctPost(H("aw-ann", annPw), { action: "ai-worker-pause", id: w1.id });
    check("pause", r.statusCode === 200 && rowOf(ann, w1.id).status === "paused" && r.body.aiWorker.status === "paused", "pause sets paused: " + brief(r));
    r = await acctPost(H("aw-ann", annPw), { action: "ai-worker-resume", id: w1.id });
    check("pause", r.statusCode === 200 && rowOf(ann, w1.id).status === "active", "resume sets active: " + brief(r));
    r = await acctPost(H("aw-ann", annPw), { action: "ai-worker-pause", id: "wk_missing" });
    check("pause", r.statusCode === 404, "pause of an unknown id: 404: " + brief(r));
  }

  // ---- new key
  let w1key2 = null;
  if (w1) {
    const r = await acctPost(H("aw-ann", annPw), { action: "ai-worker-new-key", id: w1.id });
    w1key2 = r.body && r.body.key;
    const row = rowOf(ann, w1.id);
    check("key", r.statusCode === 200 && typeof w1key2 === "string" && w1key2 !== w1key && /^aia_wk_/.test(w1key2), "new key shown once and differs: " + brief(r));
    check("key", !!row && row.keys.length === 2 && !!row.keys[0].revokedAt && row.keys[1].revokedAt === "" && row.keys[1].keyHash === lib.hashPin("ai-worker|" + w1key2), "new key revokes the old key and stores only the new hash");
    check("key", !!w1key2 && JSON.stringify(mem).indexOf(w1key2) < 0 && noLeak(r), "new raw key not stored, no keyHash in reply");
    for (let i = 0; i < 12; i++) await acctPost(H("aw-ann", annPw), { action: "ai-worker-new-key", id: w1.id });
    check("key", rowOf(ann, w1.id).keys.length <= 10, "key rows per worker stay bounded: " + rowOf(ann, w1.id).keys.length);
    check("key", rowOf(ann, w1.id).keys.filter(function (k) { return !k.revokedAt; }).length === 1, "exactly one live key after re-keys");
  }

  // ---- shut off
  if (w1) {
    if (!Array.isArray(mem.packs)) mem.packs = [];
    const mk = function (id, extra) { return Object.assign({ id: id, name: id, workspace: "aw-ann", status: "listed", visibility: "listed" }, extra || {}); };
    mem.packs.push(
      mk("aw-p1", { builtBy: { worker: w1.id, sponsor: ann.id, at: "x" } }),
      mk("aw-p2", { status: "published", visibility: "published", builtBy: { worker: w1.id, sponsor: ann.id, at: "x" } }),
      mk("aw-p3", { status: "draft", visibility: "private", builtBy: { worker: w1.id, sponsor: ann.id, at: "x" } }),
      mk("aw-p4", { builtBy: { worker: beaW && beaW.id, sponsor: bea.id, at: "x" }, workspace: "aw-bea" }),
      mk("aw-p5", {}),
      mk("aw-p6", { builtBy: { worker: "wk_other", sponsor: ann.id, at: "x" } })
    );
    await save();
    const others = function () { return JSON.stringify((mem.packs || []).filter(function (p) { return ["aw-p3", "aw-p4", "aw-p5", "aw-p6"].indexOf(p.id) >= 0; })); };
    const othersBefore = others();
    await acctPost(H("aw-ann", annPw), { action: "ai-worker-pause", id: w1.id });
    const r = await acctPost(H("aw-ann", annPw), { action: "ai-worker-shut-off", id: w1.id });
    const row = rowOf(ann, w1.id);
    const pk = function (id) { return (mem.packs || []).find(function (p) { return p.id === id; }); };
    check("shut", r.statusCode === 200 && row.status === "off" && held(r), "shut off sets status off: " + brief(r));
    check("shut", row.keys.length > 0 && row.keys.every(function (k) { return !!k.revokedAt; }), "shut off revokes every key (revokedAt set)");
    check("shut", pk("aw-p1").status === "private" && pk("aw-p1").visibility === "private" && pk("aw-p2").status === "private" && pk("aw-p2").visibility === "private", "listed packs this worker built are private right away");
    check("shut", others() === othersBefore, "drafts, other workers' packs and unrelated packs untouched");
    rowOf(ann, w1.id).status = "off";
    let r2 = await acctPost(H("aw-ann", annPw), { action: "ai-worker-resume", id: w1.id });
    check("shut", r2.statusCode === 409 && rowOf(ann, w1.id).status === "off", "resume of a shut-off worker refused: " + brief(r2));
    const keysBefore = JSON.stringify(rowOf(ann, w1.id).keys);
    rowOf(ann, w1.id).status = "off";
    r2 = await acctPost(H("aw-ann", annPw), { action: "ai-worker-new-key", id: w1.id });
    check("shut", r2.statusCode === 409 && !(r2.body && r2.body.key) && JSON.stringify(rowOf(ann, w1.id).keys) === keysBefore, "new key on a shut-off worker refused: " + brief(r2));
    rowOf(ann, w1.id).status = "off";
    r2 = await acctPost(H("aw-ann", annPw), { action: "ai-worker-pause", id: w1.id });
    check("pause", r2.statusCode === 409 && rowOf(ann, w1.id).status === "off", "pause of a shut-off worker refused: " + brief(r2));
    rowOf(ann, w1.id).status = "off";
    r2 = await acctPost(H("aw-ann", annPw), { action: "ai-worker-shut-off", id: w1.id });
    check("shut", r2.statusCode === 200 && rowOf(ann, w1.id).status === "off", "shut off again stays off: " + brief(r2));
    // shut-off worker frees a slot
    rowOf(ann, w1.id).status = "off";
    const live = workersOf(ann).filter(function (w) { return w.status !== "off"; }).length;
    r2 = await acctPost(H("aw-ann", annPw), { action: "ai-worker-add", name: "Replacement" });
    check("cap", live === 2 && r2.statusCode === 200, "after shut off the sponsor can add a new worker: " + brief(r2));
    const r3 = await acctPost(H("aw-ann", annPw), { action: "ai-worker-add", name: "Fifth" });
    check("cap", r3.statusCode === 409, "cap still 3 live workers after replacement: " + brief(r3));
    const list = await acctPost(H("aw-ann", annPw), { action: "ai-worker-list" });
    check("shut", (list.body.aiWorkers || []).some(function (w) { return w.id === w1.id && w.status === "off"; }), "list shows the shut-off worker as off");
    check("key", noLeak(list), "list after shut off carries no keyHash");
  }
  try { fs.rmSync(store, { force: true }); } catch (e) {}
}

function git(args) { return execFileSync("git", args, { cwd: root, encoding: "utf8" }); }

function staticChecks() {
  const base = "1e47627871f57e3fb91f1be507064da4dc724d36";
  const pub = fs.readdirSync(path.join(root, "api")).filter(function (f) { return /\.js$/.test(f) && f[0] !== "_"; });
  check("files", pub.length === 13, "13 public api/*.js: " + pub.length);
  const all = git(["ls-files", "api"]).split("\n").filter(function (f) { return /\.js$/.test(f); });
  check("files", all.length === 52, "52 total api js files: " + all.length);
  const want = { "desk.html": "cd1e8013", "api/_wallets.js": "bb6dcad7", "api/_packs.js": "c4d4b65a", "api/auth.js": "8d156a73", "api/_myb-ledger.js": "069569bc", "api/_myb-gate.js": "fd60d879", "account.html": "d1c0e70b" };
  Object.keys(want).forEach(function (f) {
    const h = crypto.createHash("sha1"); const b = fs.readFileSync(path.join(root, f));
    h.update("blob " + b.length + "\0"); h.update(b);
    check("files", h.digest("hex").slice(0, 8) === want[f], f + " untouched (" + want[f] + ")");
  });
  let changed = null;
  try { changed = git(["diff", "--name-only", base]).split("\n").filter(Boolean); } catch (e) { changed = null; }
  if (changed) {
    const allowed = ["api/_account-http.js", "scripts/_api-freeze.js", "scripts/check-ai-workers.js", "package.json"];
    check("files", changed.every(function (f) { return allowed.indexOf(f) >= 0; }), "only the 4 W1 files differ from 1e476278: " + changed.join(","));
  }
  const src = fs.readFileSync(path.join(root, TARGET), "utf8");
  check("source", src.indexOf("_wallets") < 0, "account http does not load the demo wallet module");
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const steps = String(pkg.scripts && pkg.scripts.test || "").split(" && ");
  const at = steps.indexOf("node scripts/check-myb-gate.js --mutants");
  check("files", at > 0 && steps[at + 1] === "node scripts/check-ai-workers.js" && steps[at + 2] === "node scripts/check-ai-workers.js --mutants" && steps[steps.length - 1] === "node scripts/check-header-cls-early.js", "package.json runs the AI Worker check and mutants right after the MYB gate mutants, header-cls-early last");
  check("files", steps.filter(function (s) { return s.indexOf("check-ai-workers") >= 0; }).length === 2, "no duplicate AI Worker steps");
}

async function main() {
  try {
    if (MUTANTS_MODE) mutants();
    else {
      await behavior();
      staticChecks();
      if (failed) console.error("check-ai-workers: " + failed + " failed, " + passed + " passed");
      else console.log("check-ai-workers: ok (" + passed + " passed)");
    }
  } catch (e) {
    failed += 1;
    console.error("FAIL " + (e && e.stack || e));
  }
  if (failed) process.exitCode = 1;
}

// ---- mutants
const MUTS = [
  { name: "anonymous callers allowed", groups: ["anon"], from: "  if (!found.workspace || !found.person || !account) {\n    return res.status(401).json(Object.assign({ ok: false, error: \"Sign in first.\" }, hold));", to: "  if (false) {\n    return res.status(401).json(Object.assign({ ok: false, error: \"Sign in first.\" }, hold));" },
  { name: "password proof not required", groups: ["proof"], from: "  if (!accountMod.provenFor(req, acc)) return res.status(403).json(Object.assign(accountMod.signInAgain(), hold));", to: "" },
  { name: "non-human sponsors allowed", groups: ["human"], from: "  if (require(\"./_account-settings\").kindOf(acc) !== \"human\") {", to: "  if (false) {" },
  { name: "worker cap removed", groups: ["cap"], from: "    if (live >= AI_WORKER_CAP) {", to: "    if (false) {" },
  { name: "shut-off workers still count toward the cap", groups: ["cap"], from: "    const live = rows().filter((w) => w.status !== \"off\").length;", to: "    const live = rows().length;" },
  { name: "long names accepted", groups: ["name"], from: "if (!name || name.length > AI_WORKER_NAME_MAX)", to: "if (!name)" },
  { name: "blank names accepted", groups: ["name"], from: "if (!name || name.length > AI_WORKER_NAME_MAX)", to: "if (name.length > AI_WORKER_NAME_MAX)" },
  { name: "any desk accepted", groups: ["desk"], from: "  return owns ? ws : null;\n}\n\nfunction newAiWorkerKey", to: "  return ws;\n}\n\nfunction newAiWorkerKey" },
  { name: "key stored in plain text", groups: ["key"], from: "    keyHash: aiWorkerHash(key),", to: "    keyHash: key," },
  { name: "list leaks keyHash", groups: ["key"], from: "    lastUsedAt: k.lastUsedAt || \"\"\n  };\n}\n\n// Safe view", to: "    lastUsedAt: k.lastUsedAt || \"\",\n    keyHash: k.keyHash\n  };\n}\n\n// Safe view" },
  { name: "new key leaves the old key live", groups: ["key"], from: "    revokeAiWorkerKeys(hit);\n    const made = newAiWorkerKey(hit);", to: "    const made = newAiWorkerKey(hit);" },
  { name: "key rows unbounded", groups: ["key"], from: "  while (worker.keys.length > AI_WORKER_KEYS_CAP) {", to: "  while (false) {" },
  { name: "worker key prefix dropped", groups: ["key"], from: "  const key = AI_WORKER_KEY_PREFIX + crypto.randomBytes(32)", to: "  const key = crypto.randomBytes(32)" },
  { name: "sponsor isolation removed", groups: ["isolation"], from: "  const hit = id ? rows().find((w) => String(w.id) === id) : null;", to: "  const hit = id ? (mem.accounts || []).reduce((f, a) => f || aiWorkerRows(a).find((w) => String(w.id) === id) || null, null) : null;" },
  { name: "pause does nothing", groups: ["pause"], from: "    hit.status = \"paused\";", to: "" },
  { name: "resume does nothing", groups: ["pause"], from: "    hit.status = \"active\";", to: "" },
  { name: "shut-off worker can be paused", groups: ["pause"], from: "    if (hit.status === \"off\") return res.status(409).json(Object.assign({ ok: false, error: \"That AI Worker is shut off.\" }, hold));\n    hit.status = \"paused\";", to: "    hit.status = \"paused\";" },
  { name: "shut-off worker can be resumed", groups: ["shut"], from: "    if (hit.status === \"off\") return res.status(409).json(Object.assign({ ok: false, error: \"That AI Worker is shut off and can't be turned back on.\" }, hold));", to: "" },
  { name: "shut off leaves keys live", groups: ["shut"], from: "  const revoked = revokeAiWorkerKeys(hit);", to: "  const revoked = 0;" },
  { name: "shut off leaves listed packs listed", groups: ["shut"], from: "  const privatized = privatizeAiWorkerPacks(String(hit.id));", to: "  const privatized = 0;" },
  { name: "shut off privatizes every listed pack", groups: ["shut"], from: "    if (!p || !p.builtBy || typeof p.builtBy !== \"object\" || p.builtBy.worker !== workerId) return;", to: "    if (!p) return;" },
  { name: "shut off does not set off", groups: ["shut"], from: "  hit.status = \"off\";\n  const revoked", to: "  const revoked" },
  { name: "new key allowed on a shut-off worker", groups: ["shut"], from: "    if (hit.status === \"off\") return res.status(409).json(Object.assign({ ok: false, error: \"That AI Worker is shut off.\" }, hold));\n    revokeAiWorkerKeys(hit);", to: "    revokeAiWorkerKeys(hit);" },
  { name: "desk.html changed", groups: ["files"], file: "desk.html", from: "<!DOCTYPE", to: "<!doctype" }
];

function applyMutant(dir, m) {
  const full = path.join(dir, m.file || TARGET);
  const src = fs.readFileSync(full, "utf8");
  if (src.indexOf(m.from) < 0) return "anchor missing: " + m.name;
  if (src.indexOf(m.from) !== src.lastIndexOf(m.from)) return "anchor not unique: " + m.name;
  fs.writeFileSync(full, src.replace(m.from, function () { return m.to; }));
  return "";
}
function runCopy(dir, args) {
  return spawnSync(process.execPath, [path.join(dir, "scripts/check-ai-workers.js")].concat(args), {
    cwd: dir, encoding: "utf8", timeout: 180000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir(), TMPDIR: os.tmpdir() }
  });
}
function mutants() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aiw-mut-"));
  const dir = path.join(tmp, "repo");
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  // Whole tracked tree (api modules also load root files such as aia-register-abi.js).
  execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean).forEach(function (f) {
    const src = path.join(root, f);
    if (!fs.existsSync(src)) return;
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(src, path.join(dir, f));
  });
  fs.copyFileSync(path.join(root, "scripts/check-ai-workers.js"), path.join(dir, "scripts/check-ai-workers.js"));
  try { execFileSync("git", ["init", "-q"], { cwd: dir }); execFileSync("git", ["add", "-A"], { cwd: dir }); } catch (e) {}
  const files = [TARGET, "desk.html"];
  const snaps = {};
  files.forEach(function (f) { snaps[f] = fs.readFileSync(path.join(dir, f), "utf8"); });
  const restore = function () { files.forEach(function (f) { fs.writeFileSync(path.join(dir, f), snaps[f]); }); };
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
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }
  pass("mutants: " + caught + "/" + MUTS.length + " caught, " + exact + " by exactly their groups, " + drops + " drop proofs");
  console.log("check-ai-workers: mutants " + caught + "/" + MUTS.length + " caught, " + exact + " exact, " + drops + " drop proofs");
}
main();
