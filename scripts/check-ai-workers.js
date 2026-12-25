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
//   files      13 public api files, desk.html / _wallets / _account-http untouched, package.json wiring
// W2 adds: worker key auth (Bearer header only), worker-draft-save / worker-drafts, forced draft+private,
//   server-owned builtBy kept on every edit, caps (60/10min, 20/day, 10 open, refuse at 80 packs).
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

  // ---- ABL-15 Slice W2: draft-only saves by worker key + server-owned builtBy ----
  {
    const packsMod = require("../api/_packs");
    async function packPost(headers, body, query) {
      const res = mockRes();
      await packsMod({ method: "POST", headers: headers || {}, body: body || {}, query: query || { packs: "1" }, url: "/api/desks?packs=1" }, res);
      return res;
    }
    async function packGet(headers, query) {
      const res = mockRes();
      await packsMod({ method: "GET", headers: headers || {}, body: {}, query: query || {}, url: "/api/desks?packs=1" }, res);
      return res;
    }
    const B = function (key) { return key ? { authorization: "Bearer " + key } : {}; };
    const stored = function (id, ws) { return (mem.packs || []).find(function (p) { return p && p.id === id && (!ws || p.workspace === ws); }); };
    const packsJson = function () { return JSON.stringify(mem.packs || []); };
    const wrow = function (acc, id) { return workersOf(acc).find(function (w) { return w.id === id; }); };
    const text = function (r) { return String(r.raw == null ? JSON.stringify(r.body) : r.raw); };
    const noSponsor = function (r, acc) { const t = text(r); return !!acc && t.indexOf(String(acc.id)) < 0 && t.indexOf("keyHash") < 0 && t.indexOf("aia_wk_") < 0; };
    const isDraftPrivate = function (p) { return !!p && p.status === "draft" && p.visibility === "private"; };

    // Fresh workers for W2 (W1 left Drafter One shut off).
    [ann, bea].forEach(function (a) { if (a) a.aiWorkers = []; });
    mem.packs = [];
    await save();
    const mkWorker = async function (slug, tok, name) { const r = await acctPost(H(slug, tok), { action: "ai-worker-add", name: name }); return { w: r.body && r.body.aiWorker, key: r.body && r.body.key }; };
    const A1 = await mkWorker("aw-ann", annPw, "W2 Ann one");
    const A2 = await mkWorker("aw-ann", annPw, "W2 Ann two");
    const BW = await mkWorker("aw-bea", beaPw, "W2 Bea");
    check("w2save", !!(A1.key && A2.key && BW.key && A1.w && A2.w && BW.w), "W2 setup: three workers with keys");

    // key in URL / body / cookie only: 401
    for (const [label, hdr, body, query] of [
      ["key in query", {}, { action: "worker-draft-save", name: "Q" }, { packs: "1", key: A1.key }],
      ["key in body", {}, { action: "worker-draft-save", name: "Q", key: A1.key }, { packs: "1" }],
      ["key in cookie", { cookie: "aia_session=" + A1.key }, { action: "worker-draft-save", name: "Q" }, { packs: "1" }],
      ["key in x-session", { "x-session": A1.key }, { action: "worker-draft-save", name: "Q" }, { packs: "1" }],
      ["no key", {}, { action: "worker-drafts" }, { packs: "1" }],
      ["unknown key", B("aia_wk_" + "z".repeat(43)), { action: "worker-draft-save", name: "Q" }, { packs: "1" }]
    ]) {
      const before = packsJson();
      const r = await packPost(hdr, body, query);
      check("w2key", r.statusCode === 401 && held(r) && packsJson() === before, label + " refused 401, nothing saved: " + brief(r));
    }

    // save: forced draft/private, desk bound, builtBy + review server-owned, no install
    const shopAnn = wsOf("aw-ann");
    const deskPackBefore = JSON.stringify(shopAnn && shopAnn.pack || null);
    let d1 = null;
    {
      const k0 = wrow(ann, A1.w.id); if (k0) { k0.calls = []; k0.draftsToday = { day: new Date().toISOString().slice(0, 10), n: 0 }; }
      const r = await packPost(B(A1.key), { action: "worker-draft-save", name: "Worker Draft One", does: "Drafts.", visibility: "listed", status: "listed", submit: true, share: "listed", listed: true, public: true, desk: "aw-bea", workspace: "aw-bea", builtBy: { worker: "wk_forged", sponsor: "forged" }, aiWorker: true, verified: true, review: { state: "published" } }, { packs: "1", desk: "aw-bea", workspace: "aw-bea" });
      d1 = r.body && r.body.draft;
      const p = d1 && stored(d1.id);
      check("w2save", r.statusCode === 200 && r.body.ok === true && !!d1 && held(r), "worker saves a draft with its Bearer key: " + brief(r));
      check("w2force", isDraftPrivate(p), "visibility/status/submit/share listed forced to draft + private after normalize: " + JSON.stringify(p && [p.status, p.visibility]));
      check("w2desk", !!p && p.workspace === "aw-ann", "draft bound to the worker's stored desk, body/query desk ignored: " + (p && p.workspace));
      check("w2tag", !!p && !!p.builtBy && p.builtBy.worker === A1.w.id && p.builtBy.sponsor === ann.id && !!p.builtBy.at, "server sets builtBy { worker, sponsor, at }: " + JSON.stringify(p && p.builtBy && p.builtBy.worker));
      check("w2tag", !!p && !!p.review && p.review.state === "waiting" && !!p.review.at && !p.aiWorker && !p.verified, "server sets review waiting; client aiWorker/verified dropped");
      check("w2save", JSON.stringify(shopAnn && shopAnn.pack || null) === deskPackBefore && r.body.installed === false, "worker draft never installs on any desk");
      check("w2leak", noSponsor(r, ann) && noSponsor(r, bea), "save reply carries no sponsor account id, key hash or key");
      const k = wrow(ann, A1.w.id);
      check("w2save", !!k && k.keys.some(function (x) { return x && x.lastUsedAt; }), "lastUsedAt recorded on the key");
      check("w2save", !!k && k.draftsToday && k.draftsToday.n === 1, "draftsToday counted: " + JSON.stringify(k && k.draftsToday));
      check("w2key", !!k && JSON.stringify(mem).indexOf(A1.key) < 0, "raw worker key never stored");
    }

    // session: worker key never a session for owner pack actions
    {
      const before = packsJson();
      for (const h of [{ "x-workspace": "aw-ann", authorization: "Bearer " + A1.key }, { "x-workspace": "aw-ann", "x-session": A1.key }, { "x-workspace": "aw-ann", cookie: "aia_session=" + A1.key }]) {
        const r = await packPost(h, { action: "list-pack", name: "Session try", visibility: "listed" });
        check("w2session", r.statusCode !== 200 && !stored("aw-ann-session-try"), "worker key is not a session for list-pack: " + brief(r).slice(0, 140));
        const u = await packPost(h, { action: "unlist-pack", id: d1 && d1.id });
        check("w2session", u.statusCode !== 200, "worker key is not a session for unlist-pack: " + brief(u).slice(0, 140));
      }
      check("w2session", packsJson() === before, "session attempts with the worker key change no pack");
    }

    // sponsor's own pack, then ownership refusals
    {
      const r = await packPost(H("aw-ann", annPw), { action: "private-pack", id: "ann-own", name: "Ann own", builtBy: { worker: A1.w.id, sponsor: ann.id, at: "x" }, review: { state: "waiting" } });
      const own = stored("ann-own");
      check("w2forge", r.statusCode === 200 && !!own && !own.builtBy && !own.review, "sponsor save with body builtBy/review stores none: " + brief(r).slice(0, 120));
    }
    {
      const r2 = await packPost(B(A2.key), { action: "worker-draft-save", name: "Ann two draft" });
      check("w2save", r2.statusCode === 200 && r2.body.draft, "second worker of Ann saves its own draft: " + brief(r2).slice(0, 120));
    }
    const a2draft = (mem.packs || []).find(function (p) { return p && p.builtBy && p.builtBy.worker === A2.w.id; });
    for (const [label, id] of [["sponsor's own pack", "ann-own"], ["another worker's draft", a2draft && a2draft.id]]) {
      const before = packsJson();
      const r = await packPost(B(A1.key), { action: "worker-draft-save", id: id, name: "Hijack" });
      check("w2own", (r.statusCode === 403 || r.statusCode === 404) && packsJson() === before, "worker update of " + label + " refused: " + brief(r).slice(0, 140));
    }
    // update own draft keeps tag
    if (d1) {
      const origAt = stored(d1.id).builtBy.at;
      const r = await packPost(B(A1.key), { action: "worker-draft-save", id: d1.id, name: "Worker Draft One", does: "Updated.", visibility: "listed", builtBy: { worker: A2.w.id, sponsor: bea.id } });
      const p = stored(d1.id);
      check("w2save", r.statusCode === 200 && p.does === "Updated." && isDraftPrivate(p), "worker updates its own draft, still draft/private: " + brief(r).slice(0, 140));
      check("w2tag", p.builtBy && p.builtBy.worker === A1.w.id && p.builtBy.sponsor === ann.id && p.builtBy.at === origAt, "update keeps the original builtBy");
      check("w2save", (mem.packs || []).filter(function (p2) { return p2.id === d1.id; }).length === 1, "update does not duplicate the draft");
    }

    // sponsor edit / publish keeps builtBy; listed pack can't be updated by worker
    if (d1) {
      let r = await packPost(H("aw-ann", annPw), { action: "private-pack", id: d1.id, name: "Worker Draft One", does: "Sponsor edit.", builtBy: null });
      let p = stored(d1.id);
      check("w2keep", r.statusCode === 200 && p && p.builtBy && p.builtBy.worker === A1.w.id && p.does === "Sponsor edit.", "sponsor edit keeps builtBy: " + brief(r).slice(0, 120));
      r = await packPost(H("aw-ann", annPw), { action: "publish-pack", id: d1.id, name: "Worker Draft One", builtBy: { worker: "wk_forged" } });
      p = stored(d1.id);
      check("w2keep", r.statusCode === 200 && p && p.builtBy && p.builtBy.worker === A1.w.id && p.builtBy.sponsor === ann.id, "sponsor publish keeps builtBy and cannot forge it: " + brief(r).slice(0, 120));
      const g = await packGet({}, { packs: "1", id: d1.id });
      check("w2leak", g.statusCode === 200 && noSponsor(g, ann), "public pack read never leaks builtBy.sponsor: " + brief(g).slice(0, 160));
      const before = packsJson();
      const u = await packPost(B(A1.key), { action: "worker-draft-save", id: d1.id, name: "Worker Draft One", does: "After publish" });
      check("w2own", (u.statusCode === 403 || u.statusCode === 404) && packsJson() === before, "worker update of its listed pack refused: " + brief(u).slice(0, 140));
      const un = await packPost(H("aw-ann", annPw), { action: "unlist-pack", id: d1.id });
      p = stored(d1.id);
      check("w2keep", un.statusCode === 200 && p.builtBy && p.builtBy.worker === A1.w.id, "unlist keeps builtBy");
    }

    // .aia import cannot set builtBy; import over a worker pack keeps stored builtBy
    {
      const r = await packPost(H("aw-ann", annPw), { action: "import-pack", filename: "imp.aia", pack: { name: "Imported", id: "imp-forged", builtBy: { worker: A1.w.id, sponsor: ann.id }, review: { state: "waiting" }, aiWorker: true, verified: true } });
      const p = stored("imp-forged");
      check("w2forge", r.statusCode === 200 && !!p && !p.builtBy && !p.review && !p.aiWorker && !p.verified, ".aia import with builtBy stores none: " + brief(r).slice(0, 140));
      if (d1) {
        const r2 = await packPost(H("aw-ann", annPw), { action: "import-pack", filename: "imp2.aia", pack: { name: "Worker Draft One", id: d1.id, builtBy: { worker: "wk_forged" } } });
        const p2 = stored(d1.id);
        check("w2keep", r2.statusCode === 200 && p2 && p2.builtBy && p2.builtBy.worker === A1.w.id, ".aia import over a worker pack keeps stored builtBy: " + brief(r2).slice(0, 120));
      }
    }

    // worker-drafts isolation
    {
      const r = await packPost(B(A1.key), { action: "worker-drafts" });
      const ids = ((r.body && r.body.drafts) || []).map(function (d) { return d.id; });
      check("w2drafts", r.statusCode === 200 && held(r) && !!d1 && ids.indexOf(d1.id) >= 0, "worker-drafts returns this worker's drafts: " + brief(r).slice(0, 160));
      check("w2drafts", !a2draft || ids.indexOf(a2draft.id) < 0, "worker-drafts never shows another worker's drafts");
      check("w2drafts", ids.indexOf("ann-own") < 0 && ids.indexOf("imp-forged") < 0, "worker-drafts never shows the sponsor's own packs");
      check("w2drafts", ((r.body && r.body.drafts) || []).every(function (d) { return d && "review" in d; }), "worker-drafts includes review state");
      check("w2leak", noSponsor(r, ann) && noSponsor(r, bea), "worker-drafts leaks no sponsor account id or key hash");
      const rb = await packPost(B(BW.key), { action: "worker-drafts" });
      check("w2drafts", rb.statusCode === 200 && ((rb.body && rb.body.drafts) || []).length === 0, "Bea's worker sees none of Ann's drafts: " + brief(rb).slice(0, 120));
    }

    // paused / off / non-human / revoked
    {
      await acctPost(H("aw-ann", annPw), { action: "ai-worker-pause", id: A2.w.id });
      let before = packsJson();
      let r = await packPost(B(A2.key), { action: "worker-draft-save", name: "Paused save" });
      check("w2state", r.statusCode === 403 && packsJson() === before, "paused worker key refused 403: " + brief(r).slice(0, 120));
      r = await packPost(B(A2.key), { action: "worker-drafts" });
      check("w2state", r.statusCode === 403, "paused worker key cannot read drafts: " + brief(r).slice(0, 120));
      await acctPost(H("aw-ann", annPw), { action: "ai-worker-resume", id: A2.w.id });
      const row2 = wrow(ann, A2.w.id);
      row2.status = "off";
      before = packsJson();
      r = await packPost(B(A2.key), { action: "worker-draft-save", name: "Off save" });
      check("w2state", r.statusCode === 403 && packsJson() === before, "shut-off worker with a live key refused 403: " + brief(r).slice(0, 120));
      row2.status = "active";
      const wasKind = ann.kind;
      ann.kind = "ai";
      before = packsJson();
      r = await packPost(B(A2.key), { action: "worker-draft-save", name: "Non human" });
      check("w2state", r.statusCode === 403 && packsJson() === before, "non-human sponsor's worker key refused 403: " + brief(r).slice(0, 120));
      if (wasKind === undefined) delete ann.kind; else ann.kind = wasKind;
      const nk = await acctPost(H("aw-ann", annPw), { action: "ai-worker-new-key", id: A2.w.id });
      before = packsJson();
      r = await packPost(B(A2.key), { action: "worker-draft-save", name: "Revoked" });
      check("w2state", nk.statusCode === 200 && r.statusCode === 401 && packsJson() === before, "revoked key refused 401: " + brief(r).slice(0, 120));
      A2.key = nk.body && nk.body.key;
      r = await packPost(B(A2.key), { action: "worker-drafts" });
      check("w2state", r.statusCode === 200, "the new key works: " + brief(r).slice(0, 120));
    }

    // open-draft cap 10
    {
      const rowB = wrow(bea, BW.w.id);
      rowB.calls = []; rowB.draftsToday = { day: new Date().toISOString().slice(0, 10), n: 0 };
      let okN = 0;
      for (let i = 0; i < 10; i++) {
        rowB.calls = [];
        const r = await packPost(B(BW.key), { action: "worker-draft-save", name: "Bea open " + i });
        if (r.statusCode === 200) okN += 1;
      }
      const openN = (mem.packs || []).filter(function (p) { return p && p.builtBy && p.builtBy.worker === BW.w.id; }).length;
      rowB.calls = [];
      const r11 = await packPost(B(BW.key), { action: "worker-draft-save", name: "Bea open 11" });
      check("w2open", okN === 10 && openN === 10 && r11.statusCode === 429 && held(r11), "11th open draft refused 429: " + okN + " " + brief(r11).slice(0, 120));
      const first = (mem.packs || []).find(function (p) { return p && p.builtBy && p.builtBy.worker === BW.w.id; }) || { id: "bea-missing", name: "Bea missing" };
      rowB.calls = [];
      const ru = await packPost(B(BW.key), { action: "worker-draft-save", id: first.id, name: first.name, does: "edit at cap" });
      check("w2open", ru.statusCode === 200 && (stored(first.id) || {}).does === "edit at cap", "updating an existing open draft still works at the open cap: " + brief(ru).slice(0, 120));
    }

    // daily cap 20
    {
      const rowB = wrow(bea, BW.w.id);
      const today = new Date().toISOString().slice(0, 10);
      rowB.draftsToday = { day: today, n: 20 };
      rowB.calls = [];
      const first = (mem.packs || []).find(function (p) { return p && p.builtBy && p.builtBy.worker === BW.w.id; }) || { id: "bea-missing", name: "Bea missing" };
      const before = packsJson();
      const r = await packPost(B(BW.key), { action: "worker-draft-save", id: first.id, name: first.name, does: "over daily" });
      check("w2daily", r.statusCode === 429 && held(r) && packsJson() === before, "21st draft save today refused 429: " + brief(r).slice(0, 120));
      rowB.draftsToday = { day: "2000-01-01", n: 20 };
      rowB.calls = [];
      const r2 = await packPost(B(BW.key), { action: "worker-draft-save", id: first.id, name: first.name, does: "new day" });
      check("w2daily", r2.statusCode === 200 && rowB.draftsToday.day === today && rowB.draftsToday.n === 1, "daily count resets on a new day: " + brief(r2).slice(0, 120));
    }

    // rate cap 60 / 10 min
    {
      const row1 = wrow(ann, A1.w.id);
      row1.calls = [];
      for (let i = 0; i < 60; i++) row1.calls.push(Date.now());
      const before = packsJson();
      const r = await packPost(B(A1.key), { action: "worker-drafts" });
      check("w2rate", r.statusCode === 429 && held(r) && packsJson() === before, "61st key call in 10 minutes refused 429: " + brief(r).slice(0, 120));
      row1.calls = [];
      for (let i = 0; i < 60; i++) row1.calls.push(Date.now() - 11 * 60 * 1000);
      const r2 = await packPost(B(A1.key), { action: "worker-drafts" });
      check("w2rate", r2.statusCode === 200 && row1.calls.length === 1, "calls older than 10 minutes are pruned: " + brief(r2).slice(0, 120));
    }


    // ---- ABL-15 W3b: owner mine=1 worker metadata + unlist-pack sent-back ----
    {
      mem.packs = (mem.packs || []).filter(function (p) { return p && String(p.id || "").indexOf("fill-") !== 0; });
      const row1 = wrow(ann, A1.w.id);
      if (row1) { row1.calls = []; row1.draftsToday = { day: new Date().toISOString().slice(0, 10), n: 0 }; row1.status = "active"; }
      const made = await packPost(B(A1.key), { action: "worker-draft-save", name: "W3b review draft", does: "Needs review." });
      const wid = made.body && made.body.draft && made.body.draft.id;
      const wp = wid && stored(wid);
      check("w3bmine", made.statusCode === 200 && !!wp && wp.builtBy && wp.builtBy.worker === A1.w.id, "W3b setup: worker draft saved: " + brief(made).slice(0, 140));
      const iso = function (v) { return typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(v) && !isNaN(Date.parse(v)); };
      const findPub = function (r, id) { return ((r.body && r.body.packs) || []).find(function (p) { return p && p.id === id; }); };
      const safeBuilt = function (b, workerId, name) {
        return !!b && typeof b === "object" && b.worker === workerId && !!b.at && b.name === name && !("sponsor" in b);
      };
      const walkClean = function (v) {
        if (!v || typeof v !== "object") return true;
        if (Array.isArray(v)) return v.every(walkClean);
        if (Object.prototype.hasOwnProperty.call(v, "builtBy") || Object.prototype.hasOwnProperty.call(v, "review") || Object.prototype.hasOwnProperty.call(v, "sponsor")) return false;
        return Object.keys(v).every(function (k) { return walkClean(v[k]); });
      };
      const noPrivate = function (r) {
        return noSponsor(r, ann) && noSponsor(r, bea) && walkClean(r.body);
      };

      const mine = await packGet(H("aw-ann", annPw), { packs: "1", mine: "1" });
      const mineRow = wid && findPub(mine, wid);
      check("w3bmine", mine.statusCode === 200 && !!mineRow, "owner mine=1 lists the worker draft: " + brief(mine).slice(0, 160));
      check("w3bmine", !!mineRow && safeBuilt(mineRow.builtBy, A1.w.id, "W2 Ann one") && iso(mineRow.builtBy.at), "mine=1 exposes builtBy.worker, builtBy.at and worker name: " + JSON.stringify(mineRow && mineRow.builtBy));
      check("w3bmine", !!mineRow && mineRow.review && mineRow.review.state === "waiting" && iso(mineRow.review.at) && Object.keys(mineRow.review).sort().join(",") === "at,state", "mine=1 exposes review { state, at }: " + JSON.stringify(mineRow && mineRow.review));
      check("w3bmine", noSponsor(mine, ann) && noSponsor(mine, bea) && text(mine).indexOf('"sponsor"') < 0, "mine=1 never leaks builtBy.sponsor");
      const ownRow = findPub(mine, "ann-own");
      check("w3bmine", !ownRow || (!ownRow.builtBy && !ownRow.review), "mine=1 does not invent worker metadata on the sponsor's own pack");

      const one = await packGet(H("aw-ann", annPw), { packs: "1", mine: "1", id: wid });
      const onePack = one.body && (one.body.pack || one.body.listing);
      check("w3bmine", one.statusCode === 200 && !!onePack && safeBuilt(onePack.builtBy, A1.w.id, "W2 Ann one") && onePack.review && onePack.review.state === "waiting" && iso(onePack.review.at), "owner mine=1&id exposes builtBy and review: " + brief(one).slice(0, 180));
      check("w3bmine", noSponsor(one, ann) && text(one).indexOf('"sponsor"') < 0, "owner mine=1&id never leaks builtBy.sponsor");

      const anonMine = await packGet({ "x-workspace": "aw-ann" }, { packs: "1", mine: "1" });
      const anonRow = wid && findPub(anonMine, wid);
      check("w3bmine", !anonRow || (!anonRow.builtBy && !anonRow.review), "unsigned mine=1 does not expose worker metadata or private review");
      check("w3bpublic", noSponsor(anonMine, ann) && text(anonMine).indexOf('"sponsor"') < 0, "unsigned mine=1 never leaks builtBy.sponsor");

      const beaMine = await packGet(H("aw-bea", beaPw), { packs: "1", mine: "1" });
      const beaSees = wid && findPub(beaMine, wid);
      check("w3bmine", !beaSees || (!beaSees.builtBy && !beaSees.review), "another sponsor's mine=1 does not expose Ann's worker metadata");
      check("w3bpublic", noSponsor(beaMine, ann) && text(beaMine).indexOf(String(ann.id)) < 0, "another sponsor's mine=1 never leaks Ann's sponsor id");

      const pub = await packGet({}, { packs: "1" });
      check("w3bpublic", pub.statusCode === 200 && noPrivate(pub), "public list never leaks builtBy, review or sponsor id: " + brief(pub).slice(0, 140));
      const pubId = await packGet({}, { packs: "1", id: wid });
      check("w3bpublic", noSponsor(pubId, ann) && walkClean(pubId.body), "public pack read of a worker draft never leaks builtBy, review or sponsor id: " + brief(pubId).slice(0, 140));

      if (wid) {
        const listed = await packPost(H("aw-ann", annPw), { action: "publish-pack", id: wid, name: "W3b review draft" });
        const pubListed = await packGet({}, { packs: "1" });
        const pubListedRow = findPub(pubListed, wid);
        check("w3bpublic", listed.statusCode === 200 && !!pubListedRow && !pubListedRow.builtBy && !pubListedRow.review && noPrivate(pubListed), "public list of a listed worker pack has no builtBy, review or sponsor id: " + brief(pubListed).slice(0, 140));
        const pubListedId = await packGet({}, { packs: "1", id: wid });
        const pubListedPack = pubListedId.body && (pubListedId.body.pack || pubListedId.body.listing);
        check("w3bpublic", pubListedId.statusCode === 200 && !!pubListedPack && !pubListedPack.builtBy && !pubListedPack.review && noSponsor(pubListedId, ann) && text(pubListedId).indexOf('"sponsor"') < 0, "public id read of a listed worker pack has no builtBy, review or sponsor id");

        const dl = await packGet(H("aw-ann", annPw), { packs: "1", mine: "1", download: wid });
        check("w3bpublic", text(dl).indexOf('"review"') < 0 && text(dl).indexOf('"builtBy"') < 0 && noSponsor(dl, ann), "owner download does not carry builtBy, review or sponsor id");

        const mineListed = await packGet(H("aw-ann", annPw), { packs: "1", mine: "1" });
        const mineListedRow = findPub(mineListed, wid);
        check("w3bmine", !!mineListedRow && safeBuilt(mineListedRow.builtBy, A1.w.id, "W2 Ann one"), "owner mine=1 still shows worker metadata after publish: " + JSON.stringify(mineListedRow && mineListedRow.builtBy));

        const un = await packPost(H("aw-ann", annPw), { action: "unlist-pack", id: wid });
        const after = stored(wid);
        check("w3bsend", un.statusCode === 200 && !!after && after.visibility === "private" && (after.status === "private" || after.status === "draft"), "owner unlist-pack keeps the worker pack private: " + JSON.stringify(after && [after.status, after.visibility]));
        check("w3bsend", !!after && after.review && after.review.state === "sent-back" && iso(after.review.at), "owner unlist-pack sets review.state sent-back with ISO at: " + JSON.stringify(after && after.review));
        check("w3bsend", !!after && after.builtBy && after.builtBy.worker === A1.w.id && after.builtBy.sponsor === ann.id, "send back keeps server-owned builtBy");
        check("w3bpublic", noSponsor(un, ann) && text(un).indexOf('"sponsor"') < 0 && !(un.body && un.body.pack && (un.body.pack.builtBy || un.body.pack.review)), "unlist reply publicPack stays free of builtBy, review and sponsor id");

        const drafts = await packPost(B(A1.key), { action: "worker-drafts" });
        const seen = ((drafts.body && drafts.body.drafts) || []).find(function (d) { return d && d.id === wid; });
        check("w3bsend", drafts.statusCode === 200 && !!seen && seen.review && seen.review.state === "sent-back" && iso(seen.review.at), "worker-drafts sees review.state sent-back: " + JSON.stringify(seen && seen.review));
        check("w3bsend", noSponsor(drafts, ann) && text(drafts).indexOf('"sponsor"') < 0, "worker-drafts after send back leaks no sponsor id");

        const mineBack = await packGet(H("aw-ann", annPw), { packs: "1", mine: "1", id: wid });
        const backPack = mineBack.body && (mineBack.body.pack || mineBack.body.listing);
        check("w3bmine", mineBack.statusCode === 200 && !!backPack && backPack.review && backPack.review.state === "sent-back" && safeBuilt(backPack.builtBy, A1.w.id, "W2 Ann one"), "owner mine=1 shows sent-back review without sponsor id: " + JSON.stringify(backPack && backPack.review));
        check("w3bmine", noSponsor(mineBack, ann) && text(mineBack).indexOf('"sponsor"') < 0, "owner mine=1 after send back never leaks builtBy.sponsor");
      }

      const ownBefore = stored("ann-own");
      const ownUn = await packPost(H("aw-ann", annPw), { action: "unlist-pack", id: "ann-own" });
      const ownAfter = stored("ann-own");
      check("w3bsend", ownUn.statusCode === 200 && !!ownAfter && !ownAfter.review && !ownAfter.builtBy && ownAfter.visibility === "private", "unlist of a pack with no builtBy.worker does not add review: " + brief(ownUn).slice(0, 120) + " " + JSON.stringify(ownBefore && ownBefore.id));

      const workerUn = await packPost({ "x-workspace": "aw-ann", authorization: "Bearer " + A1.key }, { action: "unlist-pack", id: wid });
      check("w3bsend", workerUn.statusCode !== 200, "worker key cannot unlist / send back: " + brief(workerUn).slice(0, 120));
    }

    // 80-pack store cap: refuse, never drop
    {
      const row1 = wrow(ann, A1.w.id);
      row1.calls = []; row1.draftsToday = { day: new Date().toISOString().slice(0, 10), n: 0 };
      // free open-draft slots for A1
      (mem.packs || []).forEach(function (p) { if (p && p.builtBy && p.builtBy.worker === A1.w.id && p.review) p.review = { state: "sent-back", at: "x" }; });
      while ((mem.packs || []).length < 80) mem.packs.push({ id: "fill-" + mem.packs.length, name: "fill", workspace: "aw-code", status: "draft", visibility: "private" });
      const before = packsJson();
      const oldest = mem.packs[mem.packs.length - 1].id;
      const r = await packPost(B(A1.key), { action: "worker-draft-save", name: "At eighty" });
      check("w2full", r.statusCode === 409 && held(r) && mem.packs.length === 80 && packsJson() === before && mem.packs.some(function (p) { return p.id === oldest; }), "new worker draft at 80 packs refused, all 80 kept: " + mem.packs.length + " " + brief(r).slice(0, 120));
    }
  }
  try { fs.rmSync(store, { force: true }); } catch (e) {}
}

function git(args) { return execFileSync("git", args, { cwd: root, encoding: "utf8" }); }

function staticChecks() {
  const pub = fs.readdirSync(path.join(root, "api")).filter(function (f) { return /\.js$/.test(f) && f[0] !== "_"; });
  check("files", pub.length === 13, "13 public api/*.js: " + pub.length);
  const all = git(["ls-files", "api"]).split("\n").filter(function (f) { return /\.js$/.test(f); });
  check("files", all.length === 52, "52 total api js files: " + all.length);
  const want = { "desk.html": "cd1e8013", "api/_wallets.js": "bb6dcad7", "api/auth.js": "8d156a73", "api/_myb-ledger.js": "069569bc", "api/_myb-gate.js": "fd60d879", "account.html": "d1c0e70b" };
  Object.keys(want).forEach(function (f) {
    const h = crypto.createHash("sha1"); const b = fs.readFileSync(path.join(root, f));
    h.update("blob " + b.length + "\0"); h.update(b);
    check("files", h.digest("hex").slice(0, 8) === want[f], f + " untouched (" + want[f] + ")");
  });
  const src = fs.readFileSync(path.join(root, TARGET), "utf8");
  check("source", src.indexOf("_wallets") < 0, "account http does not load the demo wallet module");
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const steps = String(pkg.scripts && pkg.scripts.test || "").split(" && ");
  const at = steps.indexOf("node scripts/check-myb-gate.js --mutants");
  check("files", at > 0 && steps[at + 1] === "node scripts/check-ai-workers.js" && steps[at + 2] === "node scripts/check-ai-workers.js --mutants" && steps[steps.length - 1] === "node scripts/check-header-cls-early.js", "package.json runs the AI Worker check and mutants right after the MYB gate mutants, header-cls-early last");
  check("files", steps.filter(function (s) { return s.indexOf("check-ai-workers.js") >= 0; }).length === 2, "no duplicate AI Worker steps");
  const pkgBlob = crypto.createHash("sha1");
  const pkgBytes = fs.readFileSync(path.join(root, "package.json"));
  pkgBlob.update("blob " + pkgBytes.length + "\0");
  pkgBlob.update(pkgBytes);
  check("files", pkgBlob.digest("hex").slice(0, 8) === "79073f0f", "package.json blob untouched (79073f0f)");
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
  { name: "key stored in plain text", groups: ["key", "w2daily", "w2desk", "w2drafts", "w2force", "w2full", "w2key", "w2open", "w2own", "w2rate", "w2save", "w2state", "w2tag", "w3bmine"], from: "    keyHash: aiWorkerHash(key),", to: "    keyHash: key," },
  { name: "list leaks keyHash", groups: ["key"], from: "    lastUsedAt: k.lastUsedAt || \"\"\n  };\n}\n\n// Safe view", to: "    lastUsedAt: k.lastUsedAt || \"\",\n    keyHash: k.keyHash\n  };\n}\n\n// Safe view" },
  { name: "new key leaves the old key live", groups: ["key", "w2state"], from: "    revokeAiWorkerKeys(hit);\n    const made = newAiWorkerKey(hit);", to: "    const made = newAiWorkerKey(hit);" },
  { name: "key rows unbounded", groups: ["key"], from: "  while (worker.keys.length > AI_WORKER_KEYS_CAP) {", to: "  while (false) {" },
  { name: "worker key prefix dropped", groups: ["key"], from: "  const key = AI_WORKER_KEY_PREFIX + crypto.randomBytes(32)", to: "  const key = crypto.randomBytes(32)" },
  { name: "sponsor isolation removed", groups: ["isolation"], from: "  const hit = id ? rows().find((w) => String(w.id) === id) : null;", to: "  const hit = id ? (mem.accounts || []).reduce((f, a) => f || aiWorkerRows(a).find((w) => String(w.id) === id) || null, null) : null;" },
  { name: "pause does nothing", groups: ["pause", "w2state"], from: "    hit.status = \"paused\";", to: "" },
  { name: "resume does nothing", groups: ["pause"], from: "    hit.status = \"active\";", to: "" },
  { name: "shut-off worker can be paused", groups: ["pause"], from: "    if (hit.status === \"off\") return res.status(409).json(Object.assign({ ok: false, error: \"That AI Worker is shut off.\" }, hold));\n    hit.status = \"paused\";", to: "    hit.status = \"paused\";" },
  { name: "shut-off worker can be resumed", groups: ["shut"], from: "    if (hit.status === \"off\") return res.status(409).json(Object.assign({ ok: false, error: \"That AI Worker is shut off and can't be turned back on.\" }, hold));", to: "" },
  { name: "shut off leaves keys live", groups: ["shut"], from: "  const revoked = revokeAiWorkerKeys(hit);", to: "  const revoked = 0;" },
  { name: "shut off leaves listed packs listed", groups: ["shut"], from: "  const privatized = privatizeAiWorkerPacks(String(hit.id));", to: "  const privatized = 0;" },
  { name: "shut off privatizes every listed pack", groups: ["shut"], from: "    if (!p || !p.builtBy || typeof p.builtBy !== \"object\" || p.builtBy.worker !== workerId) return;", to: "    if (!p) return;" },
  { name: "shut off does not set off", groups: ["shut"], from: "  hit.status = \"off\";\n  const revoked", to: "  const revoked" },
  { name: "new key allowed on a shut-off worker", groups: ["shut"], from: "    if (hit.status === \"off\") return res.status(409).json(Object.assign({ ok: false, error: \"That AI Worker is shut off.\" }, hold));\n    revokeAiWorkerKeys(hit);", to: "    revokeAiWorkerKeys(hit);" },
  { name: "desk.html changed", groups: ["files"], file: "desk.html", from: "<!DOCTYPE", to: "<!doctype" },
  { name: "W2 body builtBy kept on sponsor save", groups: ["w2drafts", "w2forge", "w2own", "w3bmine", "w3bsend"], file: "api/_packs.js", from: "    else rows.unshift(keepServerOwnedPackFields(row, null));\n    mem.packs = rows.slice(0, 80);\n    const listed", to: "    else { if (body.builtBy) row.builtBy = body.builtBy; rows.unshift(row); }\n    mem.packs = rows.slice(0, 80);\n    const listed" },
  { name: "W2 .aia import builtBy kept", groups: ["w2drafts", "w2forge"], file: "api/_packs.js", from: "    else rows.unshift(keepServerOwnedPackFields(row, null));\n    mem.packs = rows.slice(0, 80);\n    const added = installPackOnDesk", to: "    else { if (parsed.pack && parsed.pack.builtBy) row.builtBy = parsed.pack.builtBy; rows.unshift(row); }\n    mem.packs = rows.slice(0, 80);\n    const added = installPackOnDesk" },
  { name: "W2 sponsor edit clears builtBy", groups: ["w2drafts", "w2keep", "w3bmine", "w3bsend"], file: "api/_packs.js", from: "    if (idx >= 0) rows[idx] = keepServerOwnedPackFields(Object.assign({}, rows[idx], row), priorSaved);", to: "    if (idx >= 0) { rows[idx] = Object.assign({}, rows[idx], row); delete rows[idx].builtBy; }" },
  { name: "W2 .aia import over worker pack clears builtBy", groups: ["w2drafts", "w2keep"], file: "api/_packs.js", from: "    if (idx >= 0) rows[idx] = keepServerOwnedPackFields(Object.assign({}, rows[idx], row), priorRow);", to: "    if (idx >= 0) { rows[idx] = Object.assign({}, rows[idx], row); delete rows[idx].builtBy; }" },
  { name: "W2 worker save with visibility listed lists", groups: ["w2force", "w2save"], file: "api/_packs.js", from: "  row.status = \"draft\";\n  row.visibility = \"private\";\n  delete row.builtBy;", to: "  delete row.builtBy;" },
  { name: "W2 key accepted from URL query", groups: ["w2key"], file: "api/_packs.js", from: "  const key = workerBearerKey(req);", to: "  const key = workerBearerKey(req) || String((req.query && (req.query.key || req.query.workerKey)) || \"\");" },
  { name: "W2 key accepted from body", groups: ["w2key"], file: "api/_packs.js", from: "  const key = workerBearerKey(req);", to: "  const key = workerBearerKey(req) || String((body && body.key) || \"\");" },
  { name: "W2 revoked key accepted", groups: ["w2state"], file: "api/_packs.js", from: "  if (!hit || hit.key.revokedAt) return", to: "  if (!hit) return" },
  { name: "W2 paused or shut-off worker key accepted", groups: ["w2state"], file: "api/_packs.js", from: "  if (worker.status !== \"active\") return", to: "  if (false) return" },
  { name: "W2 non-human sponsor worker key accepted", groups: ["w2state"], file: "api/_packs.js", from: "  if (require(\"./_account-settings\").kindOf(sponsor) !== \"human\") return", to: "  if (false) return" },
  { name: "W2 worker updates a pack it did not build", groups: ["w2drafts", "w2own", "w3bmine", "w3bsend"], file: "api/_packs.js", from: "    if (!b || b.worker !== worker.id) { await save();", to: "    if (false) { await save();" },
  { name: "W2 worker updates its listed pack", groups: ["w2own"], file: "api/_packs.js", from: "    if (workerPackListed(existing)) { await save();", to: "    if (false) { await save();" },
  { name: "W2 worker save at 80 packs drops an old pack", groups: ["w2full"], file: "api/_packs.js", from: "    if (rows.length >= PACK_STORE_CAP) { await save();", to: "    if (false) { await save();" },
  { name: "W2 daily 20 cap removed", groups: ["w2daily"], file: "api/_packs.js", from: "  if ((Number(worker.draftsToday.n) || 0) >= WORKER_DRAFTS_PER_DAY) {", to: "  if (false) {" },
  { name: "W2 open-draft 10 cap removed", groups: ["w2open"], file: "api/_packs.js", from: "    if (open >= WORKER_OPEN_DRAFTS_CAP) { await save();", to: "    if (false) { await save();" },
  { name: "W2 60 calls / 10 min cap removed", groups: ["w2rate"], file: "api/_packs.js", from: "  if (recent.length >= WORKER_CALL_CAP) {", to: "  if (false) {" },
  { name: "W2 worker-drafts returns every pack", groups: ["w2drafts"], file: "api/_packs.js", from: "return b && b.worker === worker.id; }).map(workerDraftView);", to: "return true; }).map(workerDraftView);" },
  { name: "W2 worker drafts view leaks sponsor id", groups: ["w2leak", "w3bsend"], file: "api/_packs.js", from: "builtBy: b ? { worker: String(b.worker), at: b.at || \"\" } : null,", to: "builtBy: b ? { worker: String(b.worker), sponsor: b.sponsor, at: b.at || \"\" } : null," },
  { name: "W2 worker draft bound to desk named in body", groups: ["w2desk", "w2save", "w2tag"], file: "api/_packs.js", from: "  const desk = String(worker.desk || \"\");", to: "  const desk = String((body && (body.desk || body.workspace)) || worker.desk || \"\");" },

  { name: "W3b mine=1 omits builtBy.worker", groups: ["w3bmine"], file: "api/_packs.js", from: "  const builtBy = { worker: String(b.worker), at: b.at || \"\" };", to: "  const builtBy = { at: b.at || \"\" };" },
  { name: "W3b mine=1 leaks builtBy.sponsor", groups: ["w3bmine"], file: "api/_packs.js", from: "  const builtBy = { worker: String(b.worker), at: b.at || \"\" };", to: "  const builtBy = { worker: String(b.worker), sponsor: b.sponsor, at: b.at || \"\" };" },
  { name: "W3b mine=1 omits worker name", groups: ["w3bmine"], file: "api/_packs.js", from: "  if (w && w.name) builtBy.name = String(w.name);", to: "  if (false && w && w.name) builtBy.name = String(w.name);" },
  { name: "W3b mine=1 omits review", groups: ["w3bmine"], file: "api/_packs.js", from: "  if (meta.review) out.review = meta.review;", to: "  if (false && meta.review) out.review = meta.review;" },
  { name: "W3b unsigned mine=1 exposes private review", groups: ["w3bmine"], file: "api/_packs.js", from: "function ownerMineSignedIn(req, workspace) {\n  if (!workspace) return false;", to: "function ownerMineSignedIn(req, workspace) {\n  if (workspace) return true;\n  if (!workspace) return false;" },
  { name: "W3b publicPack leaks review", groups: ["w2leak", "w3bmine", "w3bpublic"], file: "api/_packs.js", from: "    charged: false,\n    href: p.href || (p.type === \"wanted\" ? \"/create?kind=pack&idea=\" + p.id : \"/market?pack=\" + p.id),", to: "    charged: false,\n    review: p.review || undefined,\n    builtBy: p.builtBy || undefined,\n    href: p.href || (p.type === \"wanted\" ? \"/create?kind=pack&idea=\" + p.id : \"/market?pack=\" + p.id)," },
  { name: "W3b unlist does not set sent-back", groups: ["w3bmine", "w3bsend"], file: "api/_packs.js", from: "    if (workerBuiltBy(row)) row.review = { state: \"sent-back\", at: new Date().toISOString() };", to: "    if (false && workerBuiltBy(row)) row.review = { state: \"sent-back\", at: new Date().toISOString() };" },
  { name: "W3b unlist leaves worker pack listed", groups: ["w3bsend"], file: "api/_packs.js", from: "    row.status = \"private\";\n    row.visibility = \"private\";\n    if (workerBuiltBy(row)) row.review = { state: \"sent-back\", at: new Date().toISOString() };", to: "    if (workerBuiltBy(row)) row.review = { state: \"sent-back\", at: new Date().toISOString() };" },
  { name: "W3b package.json changed", groups: ["files"], file: "package.json", from: "\"name\":", to: "\"name\": " },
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
  const files = [TARGET, "desk.html", "api/_packs.js"];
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
