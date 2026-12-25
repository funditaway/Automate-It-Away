#!/usr/bin/env node
"use strict";
require("./_env-guard");
// ABL-15 Slice W4: server-owned pack counters.
// Drives POST/GET /api/desks?packs=1 (api/_packs.js) in-process on a temp store with fake desks.
//   setup    creator desk, a second desk on the creator's account, a sponsor desk, other desks
//   count    an install by another desk that saves is counted on the stored pack row
//   own      the creator's own desk, other desks of the creator's account, and the sponsor's desks never count
//   week     the same desk counts again only 7 days after its last counted install
//   days     stats.days keeps the last 60 days only
//   failed   failed installs and rollbacks do not count; no backfill from install history
//   forge    body, .aia import, sponsor edit / publish / unlist and worker-draft-save cannot set, inflate or clear stats
//   leak     publicPack, mine=1, creator replies, worker-drafts and downloads never carry stats, statsSeen or desk keys
//   words    no finance / securities words in the W4 additions
//   files    13 public api files, desk.html / _wallets untouched, package.json wiring, Collect HOLD
// Usage: node scripts/check-creator-scorecard.js
//        node scripts/check-creator-scorecard.js --mutants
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
function brief(r) { return r.statusCode + " " + String(r.raw == null ? JSON.stringify(r.body) : r.raw).replace(/\s+/g, " ").slice(0, 300); }

const DAY = 86400000;
function dayOf(ms) { return new Date(ms).toISOString().slice(0, 10); }
function seenKey(desk) { return crypto.createHash("sha256").update("pack-stats|" + desk).digest("hex").slice(0, 24); }

async function behavior() {
  const store = path.join(os.tmpdir(), "aia-score-" + process.pid + "-" + Date.now() + ".json");
  process.env.AIA_STORE_PATH = store;
  process.env.AIA_UPLOAD_DIR = path.join(os.tmpdir(), "aia-score-up-" + process.pid);
  ["XAI_API_KEY", "GROK_API_KEY", "AIA_GROK_KEY"].forEach(function (k) { delete process.env[k]; });
  delete global.__aia;
  delete global.__aiaHydrate;
  const lib = require("../api/_lib");
  const auth = require("../api/auth");
  const acct = require("../api/_account-http");
  const packsMod = require("../api/_packs");
  const { mem, save } = lib;
  await lib.ready();

  async function call(mod, method, headers, body, query, url) {
    const res = mockRes();
    await mod({ method: method, headers: headers || {}, body: body || {}, query: query || {}, url: url }, res);
    return res;
  }
  const authPost = (h, b) => call(auth, "POST", h, b, {}, "/api/auth");
  const acctPost = (h, b) => call(acct, "POST", h, b, {}, "/api/account");
  const packPost = (h, b) => call(packsMod, "POST", h, b, { packs: "1" }, "/api/desks?packs=1");
  const packGet = (h, q) => call(packsMod, "GET", h, {}, q || {}, "/api/desks?packs=1");
  const H = function (slug, token) { const h = { "x-workspace": slug }; if (token) h["x-session"] = token; return h; };
  const wsOf = function (slug) { return (mem.workspaces || []).find(function (w) { return w && w.slug === slug; }); };
  const accOfDesk = function (slug) { const w = wsOf(slug); return (mem.accounts || []).find(function (a) { return a && w && (a.id === w.accountId || (a.desks || []).indexOf(slug) >= 0); }); };
  const stored = function (id, ws) { return (mem.packs || []).find(function (p) { return p && p.id === id && (!ws || p.workspace === ws); }); };
  const installsOf = function (id, ws) { const p = stored(id, ws); return p && p.stats ? Number(p.stats.installs) || 0 : 0; };

  const PW = { ann: "ann-score-pass-1", bea: "bea-score-pass-2", cat: "cat-score-pass-3", dan: "dan-score-pass-4" };
  const opens = [
    ["sc-ann", "Ann", "3131", "ann@sc.test", PW.ann],
    ["sc-bea", "Bea", "4141", "bea@sc.test", PW.bea],
    ["sc-cat", "Cat", "5151", "cat@sc.test", PW.cat],
    ["sc-dan", "Dan", "6161", "dan@sc.test", PW.dan]
  ];
  for (const [slug, name, pin, email, pw] of opens) {
    const r = await authPost({ "x-workspace": slug }, { action: "open", slug: slug, biz: slug, name: name, pin: pin, email: email, password: pw });
    check("setup", r.statusCode === 201 || r.statusCode === 200, "setup: open desk " + slug + ": " + brief(r).slice(0, 160));
  }
  const codeLogin = async function (slug, pin) { const r = await authPost({}, { action: "login", workspace: slug, pin: pin }); return r.body && r.body.session && r.body.session.token; };
  const pwLogin = async function (email, pw) { const r = await acctPost({}, { action: "login", email: email, password: pw }); return r.body && r.body.session && r.body.session.token; };
  const tok = {
    ann: await codeLogin("sc-ann", "3131"),
    bea: await codeLogin("sc-bea", "4141"),
    cat: await codeLogin("sc-cat", "5151"),
    dan: await codeLogin("sc-dan", "6161")
  };
  const annPw = await pwLogin("ann@sc.test", PW.ann);
  check("setup", !!(tok.ann && tok.bea && tok.cat && tok.dan && annPw), "setup: desk sessions");

  // A second desk on Ann's account, made by copying Ann's desk and linking it on the account.
  {
    const base = wsOf("sc-ann");
    const copy = JSON.parse(JSON.stringify(base));
    copy.slug = "sc-ann2";
    if (copy.id) copy.id = String(copy.id) + "-2";
    mem.workspaces.push(copy);
    const ann = accOfDesk("sc-ann");
    if (ann) { if (!Array.isArray(ann.desks)) ann.desks = []; if (ann.desks.indexOf("sc-ann2") < 0) ann.desks.push("sc-ann2"); }
    if (!copy.accountId && ann) copy.accountId = ann.id;
    await save();
    tok.ann2 = await codeLogin("sc-ann2", "3131");
    const a2 = accOfDesk("sc-ann2");
    check("setup", !!tok.ann2 && !!ann && !!a2 && a2.id === ann.id, "setup: second desk on the creator account");
  }

  // Creator lists a pack.
  let PID = "";
  {
    const r = await packPost(H("sc-ann", tok.ann), { action: "publish-pack", name: "Score Pack", does: "Counts installs.", visibility: "listed" });
    const p = (mem.packs || []).find(function (x) { return x && x.workspace === "sc-ann" && x.name === "Score Pack"; });
    PID = p ? p.id : "";
    check("setup", r.statusCode === 200 && !!PID, "setup: creator lists a pack: " + brief(r).slice(0, 160));
    check("own", installsOf(PID) === 0 && !(p && p.stats && p.stats.installs), "listing on the creator's own desk is not counted: " + JSON.stringify(p && p.stats));
  }

  const install = (slug, t, id, extra) => packPost(H(slug, t), Object.assign({ action: "install-pack", id: id || PID }, extra || {}));

  // count: another desk installs and it saves.
  {
    const r = await install("sc-bea", tok.bea);
    const p = stored(PID);
    check("count", r.statusCode === 200 && r.body && r.body.ok === true, "other desk installs the pack: " + brief(r).slice(0, 160));
    check("count", !!p && !!p.stats && p.stats.installs === 1, "saved install by another desk counts once: " + JSON.stringify(p && p.stats));
    const today = dayOf(Date.now());
    check("count", !!p && !!p.stats && p.stats.since === today && p.stats.days && p.stats.days[today] === 1, "stats has since and today's day count");
    check("count", !!p && !!p.statsSeen && typeof p.statsSeen === "object" && Object.keys(p.statsSeen).length === 1 && !!p.statsSeen[seenKey("sc-bea")], "dedup map keeps one hashed key for the installing desk");
    check("count", !!p && JSON.stringify(p.statsSeen || {}).indexOf("sc-bea") < 0, "dedup map does not store the desk slug");
  }

  // week: same desk again within 7 days is not counted.
  {
    const before = JSON.stringify((stored(PID) || {}).statsSeen || {});
    const r = await install("sc-bea", tok.bea);
    check("week", r.statusCode === 200, "same desk installs again: " + brief(r).slice(0, 120));
    check("week", installsOf(PID) === 1, "same desk within 7 days is not counted again: " + installsOf(PID));
    check("week", JSON.stringify((stored(PID) || {}).statsSeen || {}) === before, "same desk within 7 days does not move its time");
  }

  // week: just under 7 days still not counted; at 7 days counted and time updated.
  {
    const p = stored(PID);
    const k = seenKey("sc-bea");
    if (p && p.statsSeen) p.statsSeen[k] = Date.now() - (7 * DAY - 60000);
    await install("sc-bea", tok.bea);
    check("week", installsOf(PID) === 1, "same desk just under 7 days is not counted: " + installsOf(PID));
    const p2 = stored(PID);
    if (p2 && p2.statsSeen) p2.statsSeen[k] = Date.now() - 7 * DAY - 1000;
    const t0 = Date.now();
    await install("sc-bea", tok.bea);
    const p3 = stored(PID);
    check("week", installsOf(PID) === 2, "same desk at 7 days or more counts again: " + installsOf(PID));
    check("week", !!p3 && !!p3.statsSeen && Number(p3.statsSeen[k]) >= t0, "recount updates that desk's time");
  }

  // a second other desk counts.
  {
    const beforeCat = installsOf(PID);
    const r = await install("sc-cat", tok.cat);
    check("count", r.statusCode === 200 && installsOf(PID) === beforeCat + 1, "a second other desk counts: " + installsOf(PID));
  }

  // own: creator desk installs its own pack.
  {
    const before = installsOf(PID);
    const r = await install("sc-ann", tok.ann);
    check("own", r.statusCode === 200 && installsOf(PID) === before, "creator's own desk install is not counted: " + installsOf(PID));
  }
  // own: second desk of the creator account.
  {
    const before = installsOf(PID);
    const r = await install("sc-ann2", tok.ann2);
    check("own", r.statusCode === 200, "second creator-account desk installs: " + brief(r).slice(0, 140));
    check("own", installsOf(PID) === before, "another desk of the creator's account is not counted: " + installsOf(PID));
  }

  // own: sponsor desks on a worker-built pack.
  let WID = "";
  {
    const mk = await acctPost(H("sc-ann", annPw), { action: "ai-worker-add", name: "Score Worker" });
    const key = mk.body && mk.body.key;
    const worker = mk.body && mk.body.aiWorker;
    check("setup", !!key && !!worker, "setup: sponsor adds an AI Worker: " + brief(mk).slice(0, 120));
    const sv = await call(packsMod, "POST", { authorization: "Bearer " + key }, { action: "worker-draft-save", name: "Worker Score Pack", does: "Built by a worker.", stats: { installs: 999, since: "2000-01-01", days: { "2000-01-01": 999 } }, statsSeen: { forged: 1 } }, { packs: "1" }, "/api/desks?packs=1");
    const wp = (mem.packs || []).find(function (x) { return x && x.builtBy && worker && x.builtBy.worker === worker.id; });
    WID = wp ? wp.id : "";
    check("forge", sv.statusCode === 200 && !!wp && !wp.stats && !wp.statsSeen, "worker-draft-save cannot set stats: " + JSON.stringify(wp && wp.stats));
    if (wp) { wp.status = "listed"; wp.visibility = "listed"; wp.review = { state: "published", at: new Date().toISOString() }; await save(); }
    const before = installsOf(WID);
    const r1 = await install("sc-bea", tok.bea, WID);
    check("count", r1.statusCode === 200 && installsOf(WID) === before + 1, "other desk install of a worker pack counts: " + installsOf(WID) + " " + brief(r1).slice(0, 120));
    const mid = installsOf(WID);
    const r2 = await install("sc-ann", tok.ann, WID);
    check("own", r2.statusCode === 200 && installsOf(WID) === mid, "sponsor desk install of a worker pack is not counted: " + installsOf(WID));
    const r3 = await install("sc-ann2", tok.ann2, WID);
    check("own", r3.statusCode === 200 && installsOf(WID) === mid, "another sponsor-account desk is not counted: " + installsOf(WID));
    // worker update cannot clear or inflate stored stats.
    const wp2 = stored(WID);
    const keep = JSON.stringify(wp2 && wp2.stats);
    const up = await call(packsMod, "POST", { authorization: "Bearer " + key }, { action: "worker-draft-save", id: WID, name: "Worker Score Pack", does: "Edited by worker.", stats: { installs: 0 }, statsSeen: {} }, { packs: "1" }, "/api/desks?packs=1");
    // The worker can only update its own draft while private; put it back to draft first if listed blocks it.
    const after = stored(WID);
    check("forge", JSON.stringify(after && after.stats) === keep, "worker-draft-save cannot clear stored stats (" + up.statusCode + "): " + JSON.stringify(after && after.stats));
    global.__scoreWorkerKey = key;
  }

  // days: 60-day window.
  {
    const p = stored(PID);
    const now = Date.now();
    if (p && p.stats) {
      p.stats.days[dayOf(now - 59 * DAY)] = 4;
      p.stats.days[dayOf(now - 60 * DAY)] = 5;
      p.stats.days[dayOf(now - 90 * DAY)] = 6;
    }
    const beforeDan = installsOf(PID);
    await install("sc-dan", tok.dan);
    const q = stored(PID);
    const days = (q && q.stats && q.stats.days) || {};
    check("days", days[dayOf(now - 59 * DAY)] === 4, "day 59 days ago is kept: " + JSON.stringify(days));
    check("days", !(dayOf(now - 60 * DAY) in days) && !(dayOf(now - 90 * DAY) in days), "days older than the last 60 are dropped: " + JSON.stringify(days));
    check("count", installsOf(PID) === beforeDan + 1, "dan's install counts: " + installsOf(PID));
  }

  // failed save does not count.
  {
    const before = installsOf(PID);
    const realSave = lib.save;
    lib.save = async function () { return false; };
    let r;
    try { r = await install("sc-cat", tok.cat, PID); } finally { lib.save = realSave; }
    // cat installed earlier today, so move its time back past 7 days first if needed.
    check("failed", installsOf(PID) === before, "failed save does not count (status " + (r && r.statusCode) + "): " + installsOf(PID));
  }
  {
    const p = stored(PID);
    const k = seenKey("sc-cat");
    if (p && p.statsSeen && p.statsSeen[k]) p.statsSeen[k] = Date.now() - 8 * DAY;
    const before = installsOf(PID);
    const realSave = lib.save;
    lib.save = async function () { return false; };
    let r;
    try { r = await install("sc-cat", tok.cat, PID); } finally { lib.save = realSave; }
    const q = stored(PID);
    check("failed", !!r && r.statusCode >= 500 && installsOf(PID) === before, "install whose save fails is not counted: " + (r && r.statusCode) + " " + installsOf(PID));
    check("failed", !!q && !!q.statsSeen && Number(q.statsSeen[k]) < Date.now() - 7 * DAY, "failed save leaves that desk's time unchanged");
    const ok = await install("sc-cat", tok.cat, PID);
    check("failed", ok.statusCode === 200 && installsOf(PID) === before + 1, "the same install counts once it saves: " + installsOf(PID));
  }

  // rollback does not count (dan's last counted install moved past 7 days, so a count would show).
  {
    const pd = stored(PID);
    if (pd && pd.statsSeen && pd.statsSeen[seenKey("sc-dan")]) pd.statsSeen[seenKey("sc-dan")] = Date.now() - 8 * DAY;
    const before = installsOf(PID);
    const r = await packPost(H("sc-dan", tok.dan), { action: "rollback-pack", id: PID, pack: { id: PID, name: "Score Pack" } });
    check("failed", installsOf(PID) === before, "rollback does not count (" + r.statusCode + "): " + installsOf(PID));
  }

  // no backfill: install history rows do not create counters on a fresh pack.
  {
    const r = await packPost(H("sc-ann", tok.ann), { action: "publish-pack", name: "Fresh Pack", does: "No installs yet.", visibility: "listed" });
    const fp = (mem.packs || []).find(function (x) { return x && x.workspace === "sc-ann" && x.name === "Fresh Pack"; });
    mem.installHistory = Array.isArray(mem.installHistory) ? mem.installHistory : [];
    if (fp) mem.installHistory.push({ deskId: "sc-bea", moduleId: fp.id, status: "succeeded", action: "installed", at: new Date().toISOString() });
    await packGet({}, { packs: "1" });
    check("failed", r.statusCode === 200 && !!fp && !fp.stats, "no backfill from install history: " + JSON.stringify(fp && fp.stats));
  }

  // forge: body on create / edit / publish, unlist.
  {
    const r = await packPost(H("sc-ann", tok.ann), { action: "publish-pack", name: "Forge Pack", does: "Body stats.", visibility: "listed", stats: { since: "2000-01-01", installs: 500, days: {} }, statsSeen: { x: 1 } });
    const fp = (mem.packs || []).find(function (x) { return x && x.workspace === "sc-ann" && x.name === "Forge Pack"; });
    check("forge", r.statusCode === 200 && !!fp && !fp.stats && !fp.statsSeen, "body stats on a new pack is ignored: " + JSON.stringify(fp && fp.stats));
    const p = stored(PID);
    const keep = JSON.stringify(p && p.stats);
    const keepSeen = JSON.stringify(p && p.statsSeen);
    const e1 = await packPost(H("sc-ann", tok.ann), { action: "publish-pack", id: PID, name: "Score Pack", does: "Edited.", visibility: "listed", stats: { since: "2000-01-01", installs: 900, days: {} }, statsSeen: {} });
    const q = stored(PID);
    check("forge", e1.statusCode === 200 && JSON.stringify(q && q.stats) === keep && JSON.stringify(q && q.statsSeen) === keepSeen, "sponsor edit / publish cannot change stored stats: " + JSON.stringify(q && q.stats));
    const e2 = await packPost(H("sc-ann", tok.ann), { action: "private-pack", id: PID, name: "Score Pack", does: "Edited private.", stats: null });
    const q2 = stored(PID);
    check("forge", e2.statusCode === 200 && JSON.stringify(q2 && q2.stats) === keep, "private edit cannot clear stored stats: " + JSON.stringify(q2 && q2.stats));
    await packPost(H("sc-ann", tok.ann), { action: "publish-pack", id: PID, name: "Score Pack", does: "Edited.", visibility: "listed" });
    const e3 = await packPost(H("sc-ann", tok.ann), { action: "unlist-pack", id: PID, stats: { installs: 0 } });
    const q3 = stored(PID);
    check("forge", e3.statusCode === 200 && JSON.stringify(q3 && q3.stats) === keep, "unlist cannot clear stored stats: " + JSON.stringify(q3 && q3.stats));
    await packPost(H("sc-ann", tok.ann), { action: "publish-pack", id: PID, name: "Score Pack", does: "Edited.", visibility: "listed" });
    const q4 = stored(PID);
    check("forge", JSON.stringify(q4 && q4.stats) === keep, "republish keeps stored stats: " + JSON.stringify(q4 && q4.stats));
  }

  // forge: .aia import.
  {
    const imp = await packPost(H("sc-bea", tok.bea), { action: "import-pack", filename: "imported-score.aia", pack: { name: "Imported Score", does: "Imported.", stats: { since: "2000-01-01", installs: 700, days: {} }, statsSeen: { y: 1 } } });
    const ip = (mem.packs || []).find(function (x) { return x && x.workspace === "sc-bea" && x.name === "Imported Score"; });
    check("forge", imp.statusCode === 200 && !!ip && !(ip.stats && (ip.stats.installs === 700 || ip.stats.since === "2000-01-01")) && !(ip.statsSeen && ip.statsSeen.y), ".aia import cannot set stats (" + imp.statusCode + "): " + JSON.stringify(ip && ip.stats));
    const p = stored(PID);
    const keep = JSON.stringify(p && p.stats);
    const imp2 = await packPost(H("sc-ann", tok.ann), { action: "import-pack", filename: "score.aia", pack: { id: PID, name: "Score Pack", does: "Imported over.", stats: { installs: 0 }, statsSeen: {} } });
    const q = stored(PID);
    check("forge", JSON.stringify(q && q.stats) === keep, ".aia import over a pack keeps stored stats (" + imp2.statusCode + "): " + JSON.stringify(q && q.stats));
  }

  // worker update on its own private draft keeps stored stats.
  {
    const key = global.__scoreWorkerKey;
    const wp = stored(WID);
    if (wp) { wp.status = "draft"; wp.visibility = "private"; wp.review = { state: "waiting", at: new Date().toISOString() }; }
    const keep = JSON.stringify(wp && wp.stats);
    const had = !!(wp && wp.stats);
    const up = await call(packsMod, "POST", { authorization: "Bearer " + key }, { action: "worker-draft-save", id: WID, name: wp ? wp.name : "Worker Score Pack", does: "Edited by worker.", stats: { installs: 0 }, statsSeen: {} }, { packs: "1" }, "/api/desks?packs=1");
    const after = stored(WID);
    check("forge", had && up.statusCode === 200 && JSON.stringify(after && after.stats) === keep, "worker update of its own draft keeps stored stats (" + up.statusCode + "): " + JSON.stringify(after && after.stats));
    if (after) { after.status = "listed"; after.visibility = "listed"; }
  }

  // leak checks (the import above left the pack private; list it again first).
  await packPost(H("sc-ann", tok.ann), { action: "publish-pack", id: PID, name: "Score Pack", does: "Edited.", visibility: "listed" });
  {
    const p = stored(PID) || {};
    const seenKeys = Object.keys(p.statsSeen || {});
    const bad = function (text) {
      const t = String(text || "");
      if (/"statsSeen"/.test(t) || /"stats"\s*:/.test(t)) return "stats field";
      for (const k of seenKeys) if (k && t.indexOf(k) >= 0) return "dedup key";
      return "";
    };
    const pub = await packGet({}, { packs: "1" });
    check("leak", pub.statusCode === 200 && !bad(pub.raw), "public list has no stats or dedup map: " + bad(pub.raw));
    const one = await packGet({}, { packs: "1", id: PID });
    check("leak", one.statusCode === 200 && !bad(one.raw), "public pack reply has no stats or dedup map (" + one.statusCode + " " + String(one.raw).slice(0,200) + "): " + bad(one.raw));
    const creator = await packGet({}, { packs: "1", creator: "sc-ann" });
    check("leak", creator.statusCode === 200 && !bad(creator.raw), "creator reply has no stats or dedup map: " + bad(creator.raw));
    const mine = await packGet(H("sc-ann", tok.ann), { packs: "1", mine: "1" });
    check("leak", mine.statusCode === 200 && !bad(mine.raw), "mine=1 has no stats or dedup map: " + bad(mine.raw));
    const mineOne = await packGet(H("sc-ann", tok.ann), { packs: "1", mine: "1", id: PID });
    check("leak", !bad(mineOne.raw), "mine=1 pack reply has no stats or dedup map: " + bad(mineOne.raw));
    const dl = await packGet({}, { packs: "1", download: PID });
    check("leak", dl.statusCode === 200 && !bad(dl.raw), "public download has no stats or dedup map (" + dl.statusCode + " " + String(dl.raw).slice(0,200) + "): " + bad(dl.raw));
    const dl2 = await packPost(H("sc-ann", tok.ann), { action: "download-pack", id: PID });
    check("leak", !bad(dl2.raw), "owner download has no stats or dedup map (" + dl2.statusCode + "): " + bad(dl2.raw));
    const wd = await call(packsMod, "POST", { authorization: "Bearer " + global.__scoreWorkerKey }, { action: "worker-drafts" }, { packs: "1" }, "/api/desks?packs=1");
    check("leak", wd.statusCode === 200 && !bad(wd.raw), "worker-drafts has no stats or dedup map: " + bad(wd.raw));
    const inst = await install("sc-dan", tok.dan);
    check("leak", !bad(inst.raw), "install reply has no stats or dedup map: " + bad(inst.raw));
    const prev = await packPost(H("sc-bea", tok.bea), { action: "preview-pack", id: PID });
    check("leak", !bad(prev.raw), "preview reply has no stats or dedup map: " + bad(prev.raw));
  }

  try { fs.unlinkSync(store); } catch (e) {}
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
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const steps = String(pkg.scripts && pkg.scripts.test || "").split(" && ").map(function (s) { return s.trim(); });
  const mine = steps.filter(function (s) { return s === "node scripts/check-creator-scorecard.js" || s === "node scripts/check-creator-scorecard.js --mutants"; });
  check("files", steps.filter(function (s) { return s === "node scripts/check-creator-scorecard.js"; }).length === 1 && steps.filter(function (s) { return s === "node scripts/check-creator-scorecard.js --mutants"; }).length === 1, "package.json runs the scorecard check and its mutants once each: " + mine.length);
  check("files", new Set(steps).size === steps.length, "package.json test has no duplicate steps");
  check("files", steps[steps.length - 1] === "node scripts/check-header-cls-early.js", "check-header-cls-early.js stays last");
  const src = fs.readFileSync(path.join(root, "api/_packs.js"), "utf8");
  const a = src.indexOf("// ---- ABL-15 Slice W4");
  const b = src.indexOf("async function finishPackInstall(opts)");
  const w4 = a >= 0 && b > a ? src.slice(a, b) : "";
  check("words", w4.length > 0, "W4 counter block present");
  const banned = /\b(stocks?|shares?|tickers?|trades?|trading|invest|invests|investing|investors?|dividends?|portfolio|market cap|securities)\b/i;
  check("words", !banned.test(w4), "no finance or securities words in the W4 additions");
  check("hold", /collect: "hold"/.test(src) && /charged: false/.test(src), "Collect stays HOLD, charged false");
  check("leak", !/out\.stats\s*=/.test(src) && src.indexOf("stats: p.stats") < 0, "publicPack does not copy stats");
}

// ---- mutants
const MUTS = [
  { name: "own desks counted", groups: ["own"], from: "function packInstallIsOwnDesk(row, shop, acc) {\n", to: "function packInstallIsOwnDesk(row, shop, acc) {\n  if (row && shop && acc !== undefined) return false;\n" },
  { name: "creator and sponsor account desks counted", groups: ["own"], from: "  if (installers.some(function (id) { return owners.indexOf(id) >= 0; })) return true;\n  return owners.some(function (id) {\n    return deskSlugsOfAccount(id).indexOf(desk) >= 0;\n  });", to: "  return false;" },
  { name: "7-day rule removed", groups: ["week"], from: "  if (last > 0 && now - last < PACK_STATS_RECOUNT_MS) {", to: "  if (false) {" },
  { name: "60-day pruning removed", groups: ["days"], from: "      if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(k) || k < cutoff) delete stats.days[k];", to: "" },
  { name: "failed save still counted", groups: ["failed"], from: "  if (!saved && counted) counted();\n", to: "" },
  { name: "rollback counted", groups: ["failed"], from: "      action: \"rollback\",\n      status: \"rolled_back\",", to: "      action: \"rollback\",\n      status: \"rolled_back\",\n      counted: notePackInstallCount(rollPack, shop, ownerAcc)," },
  { name: "body stats kept on new pack", groups: ["forge"], from: "    else rows.unshift(keepServerOwnedPackFields(row, null));\n    mem.packs = rows.slice(0, 80);\n    const listed", to: "    else { const forged = body.stats; rows.unshift(keepServerOwnedPackFields(row, null)); if (forged) rows[0].stats = forged; }\n    mem.packs = rows.slice(0, 80);\n    const listed" },
  { name: ".aia import sets stats", groups: ["forge"], from: "    else rows.unshift(keepServerOwnedPackFields(row, null));\n    mem.packs = rows.slice(0, 80);\n    const added = installPackOnDesk", to: "    else { rows.unshift(keepServerOwnedPackFields(row, null)); if (parsed.pack && parsed.pack.stats) rows[0].stats = parsed.pack.stats; }\n    mem.packs = rows.slice(0, 80);\n    const added = installPackOnDesk" },
  { name: "sponsor edit clears stats", groups: ["forge"], from: "    if (idx >= 0) rows[idx] = keepServerOwnedPackFields(Object.assign({}, rows[idx], row), priorSaved);", to: "    if (idx >= 0) { rows[idx] = keepServerOwnedPackFields(Object.assign({}, rows[idx], row), priorSaved); delete rows[idx].stats; }" },
  { name: "worker save keeps body stats", groups: ["forge"], from: "  else { delete row.stats; delete row.statsSeen; }\n", to: "  else { if (body && body.stats) row.stats = body.stats; }\n" },
  { name: "worker update clears stats", groups: ["forge"], from: "  if (existing) carryStoredPackStats(row, existing);\n", to: "  if (existing) { delete row.stats; delete row.statsSeen; }\n" },
  { name: "publicPack leaks stats", groups: ["leak"], from: "    charged: false,\n    href: p.href", to: "    charged: false,\n    stats: p.stats,\n    statsSeen: p.statsSeen,\n    href: p.href" },
  { name: "desk.html changed", groups: ["files"], file: "desk.html", from: "<!DOCTYPE", to: "<!doctype" },
  { name: "scorecard check dropped from npm test", groups: ["files"], file: "package.json", from: "node scripts/check-creator-scorecard.js && ", to: "" }
];

function applyMutant(dir, m) {
  const file = m.file || "api/_packs.js";
  const full = path.join(dir, file);
  const src = fs.readFileSync(full, "utf8");
  const n = src.split(m.from).length - 1;
  if (n !== 1) return "mutant " + m.name + ": anchor found " + n + " times in " + file;
  fs.writeFileSync(full, src.replace(m.from, function () { return m.to; }));
  return "";
}
function runCopy(dir, args) {
  return spawnSync(process.execPath, [path.join(dir, "scripts/check-creator-scorecard.js")].concat(args), {
    cwd: dir, encoding: "utf8", timeout: 180000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir(), TMPDIR: os.tmpdir() }
  });
}
function mutants() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "score-mut-"));
  const dir = path.join(tmp, "repo");
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean).forEach(function (f) {
    const src = path.join(root, f);
    if (!fs.existsSync(src)) return;
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(src, path.join(dir, f));
  });
  fs.copyFileSync(path.join(root, "scripts/check-creator-scorecard.js"), path.join(dir, "scripts/check-creator-scorecard.js"));
  try { execFileSync("git", ["init", "-q"], { cwd: dir }); execFileSync("git", ["add", "-A"], { cwd: dir }); } catch (e) {}
  const files = ["api/_packs.js", "desk.html", "package.json"];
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
  console.log("check-creator-scorecard: mutants " + caught + "/" + MUTS.length + " caught, " + exact + " exact, " + drops + " drop proofs");
}

async function main() {
  try {
    if (MUTANTS_MODE) { staticChecks(); mutants(); }
    else {
      await behavior();
      staticChecks();
      console.log("check-creator-scorecard: " + passed + " passed, " + failed + " failed");
      if (failed) process.exitCode = 1;
    }
  } catch (e) {
    fail("crashed: " + (e && e.stack || e));
    process.exitCode = 1;
  }
  if (MUTANTS_MODE && failed) process.exitCode = 1;
}
main();
