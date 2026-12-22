#!/usr/bin/env node
"use strict";
require("./_env-guard");
// Private Pack download sign-in (Slice F1). On main 7001e579, GET ?packs=1&download=<id> and
// POST download-pack / export-pack returned a desk's private Pack (rules and Desk AI prompts)
// to anyone who sent that desk's slug, with no sign-in. A private Pack (not public/listed) is
// now downloaded only by someone signed in on its owning desk. Anonymous callers, callers who
// send only the desk slug (header, query or body), callers signed in on another desk, and wrong
// pins or bad sessions get 403 "Sign in on this desk to download this Pack.". Listed Packs and
// official Packs still download with no sign-in, and the signed-in owning desk still downloads
// its own private Packs. Temp store and fake keys only.
// Usage: node scripts/check-pack-download-auth.js
//        node scripts/check-pack-download-auth.js --mutants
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
const DENY = "Sign in on this desk to download this Pack.";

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
  const store = path.join(os.tmpdir(), "aia-pda-" + process.pid + "-" + Date.now() + ".json");
  process.env.AIA_STORE_PATH = store;
  process.env.AIA_UPLOAD_DIR = path.join(os.tmpdir(), "aia-pda-up-" + process.pid);
  ["XAI_API_KEY", "GROK_API_KEY", "AIA_GROK_KEY"].forEach(function (k) { delete process.env[k]; });
  delete global.__aia;
  delete global.__aiaHydrate;
  const lib = require("../api/_lib");
  const packHandler = require("../api/_packs");
  const { mem, hashPin, ensurePeople, ready } = lib;

  async function get(headers, query) {
    const res = mockRes();
    await packHandler({ method: "GET", headers: headers || {}, body: {}, query: query || {} }, res);
    return res;
  }
  async function post(headers, body, query) {
    const res = mockRes();
    await packHandler({ method: "POST", headers: headers || {}, body: body || {}, query: query || {} }, res);
    return res;
  }
  function text(r) { return typeof r.raw === "string" ? r.raw : JSON.stringify(r.body == null ? "" : r.body); }
  function isFile(r, marker) { return r.statusCode === 200 && /"format":\s*"aia\.pack\.v1"/.test(text(r)) && (!marker || text(r).indexOf(marker) >= 0); }
  function denied(r) {
    const t = text(r);
    return r.statusCode === 403 && r.body && r.body.ok === false && r.body.error === DENY && t.indexOf("aia.pack.v1") < 0 && t.indexOf("PRIVATE-RULE") < 0 && t.indexOf("PRIVATE-PROMPT") < 0;
  }
  function brief(r) { return r.statusCode + " " + text(r).replace(/\s+/g, " ").slice(0, 110); }

  await ready();
  function desk(slug, pin) {
    const shop = { slug: slug, name: slug, biz: slug, pin: hashPin(pin), createdAt: new Date().toISOString(), people: [], rules: [] };
    ensurePeople(shop);
    if (!Array.isArray(mem.workspaces)) mem.workspaces = [];
    mem.workspaces.unshift(shop);
    return shop;
  }
  desk("pda-alpha", "4821");
  desk("pda-beta", "1111");
  const alpha = { "x-workspace": "pda-alpha", "x-pin": "4821" };
  const beta = { "x-workspace": "pda-beta", "x-pin": "1111" };
  mem.packs = [
    { id: "pda-alpha-secret-sauce", workspace: "pda-alpha", name: "Secret sauce", status: "private", visibility: "private", does: "private draft", rules: [{ id: "r1", text: "PRIVATE-RULE" }], ais: [{ name: "A", prompt: "PRIVATE-PROMPT" }] },
    { id: "pda-alpha-drafty", workspace: "pda-alpha", name: "Drafty", status: "draft", does: "draft", rules: [{ id: "r2", text: "PRIVATE-RULE-DRAFT" }] },
    { id: "pda-alpha-open-shop", workspace: "pda-alpha", name: "Open shop", status: "listed", visibility: "listed", does: "listed pack", rules: [{ id: "r3", text: "LISTED-RULE" }] }
  ];
  const PRIV = "pda-alpha-secret-sauce";

  // Sanity: the owning desk signed in gets its private Pack, with its private rule.
  const ownGet = await get(alpha, { download: PRIV });
  check("ownerGet", isFile(ownGet, "PRIVATE-RULE"), "GET download: signed-in owning desk gets its private Pack: " + brief(ownGet));
  const ownPost = await post(alpha, { action: "download-pack", id: PRIV, aia: PRIV });
  check("ownerPost", isFile(ownPost, "PRIVATE-RULE"), "POST download-pack: signed-in owning desk gets its private Pack: " + brief(ownPost));
  const ownExp = await post(alpha, { action: "export-pack", id: PRIV });
  check("ownerPost", isFile(ownExp, "PRIVATE-RULE"), "POST export-pack: signed-in owning desk gets its private Pack: " + brief(ownExp));
  const ownName = await post(alpha, { action: "download-pack", name: "Secret sauce" });
  check("ownerPost", isFile(ownName, "PRIVATE-RULE"), "POST download-pack by name: signed-in owning desk gets its private Pack: " + brief(ownName));
  const ownDraft = await get(alpha, { download: "pda-alpha-drafty" });
  check("ownerGet", isFile(ownDraft, "PRIVATE-RULE-DRAFT"), "GET download: signed-in owning desk gets its draft Pack: " + brief(ownDraft));

  // GET: private Pack refused without a verified sign-in on the owning desk.
  const getCases = [
    ["getSlug", "anonymous + x-workspace slug", { "x-workspace": "pda-alpha" }, { download: PRIV }],
    ["getSlug", "anonymous + ?workspace slug", {}, { download: PRIV, workspace: "pda-alpha" }],
    ["getSlug", "anonymous + x-workspace slug, by name", { "x-workspace": "pda-alpha" }, { download: "Secret sauce" }],
    ["getSlug", "anonymous + x-workspace slug, mine=1", { "x-workspace": "pda-alpha" }, { download: PRIV, mine: "1" }],
    ["getSlug", "anonymous + x-workspace slug, file=", { "x-workspace": "pda-alpha" }, { file: PRIV }],
    ["getSlug", "anonymous + x-workspace slug, dl=1", { "x-workspace": "pda-alpha" }, { dl: "1", id: PRIV }],
    ["getSlug", "anonymous + ?desk slug", {}, { download: PRIV, desk: "pda-alpha" }],
    ["getSlug", "anonymous + x-workspace slug, draft Pack", { "x-workspace": "pda-alpha" }, { download: "pda-alpha-drafty" }],
    ["getOther", "other desk signed in + owning slug", { "x-workspace": "pda-alpha", "x-pin": "1111" }, { download: PRIV }],
    ["getOther", "other desk signed in + owning slug (session header empty pin)", { "x-workspace": "pda-alpha", "x-pin": "1111", "x-session": "" }, { download: PRIV }],
    ["getBadPin", "owning slug + wrong pin", { "x-workspace": "pda-alpha", "x-pin": "0000" }, { download: PRIV }],
    ["getBadPin", "owning slug + invalid session", { "x-workspace": "pda-alpha", "x-session": "not-a-session" }, { download: PRIV }]
  ];
  for (const c of getCases) {
    const r = await get(c[2], c[3]);
    check(c[0], denied(r), "GET download private Pack, " + c[1] + ": 403 \"" + DENY + "\": " + brief(r));
  }
  const getNoSlug = await get({}, { download: PRIV });
  check("getSlug", getNoSlug.statusCode !== 200 && text(getNoSlug).indexOf("PRIVATE-RULE") < 0, "GET download private Pack, anonymous, no slug: no file: " + brief(getNoSlug));

  // POST: download-pack and export-pack refused without a verified sign-in on the owning desk.
  const postCases = [
    ["postSlug", "download-pack anonymous + x-workspace slug", { "x-workspace": "pda-alpha" }, { action: "download-pack", id: PRIV }, {}],
    ["postSlug", "export-pack anonymous + x-workspace slug", { "x-workspace": "pda-alpha" }, { action: "export-pack", id: PRIV }, {}],
    ["postSlug", "download-pack anonymous + ?workspace slug", {}, { action: "download-pack", id: PRIV }, { workspace: "pda-alpha" }],
    ["postSlug", "download-pack anonymous + body.workspace slug", {}, { action: "download-pack", id: PRIV, workspace: "pda-alpha" }, {}],
    ["postSlug", "export-pack anonymous + body.workspace slug", {}, { action: "export-pack", id: PRIV, workspace: "pda-alpha" }, {}],
    ["postSlug", "download-pack anonymous + body.desk slug", {}, { action: "download-pack", id: PRIV, desk: "pda-alpha" }, {}],
    ["postSlug", "download-pack anonymous + body.slug", {}, { action: "download-pack", id: PRIV, slug: "pda-alpha" }, {}],
    ["postSlug", "download-pack anonymous + x-workspace slug, by name", { "x-workspace": "pda-alpha" }, { action: "download-pack", name: "Secret sauce" }, {}],
    ["postOther", "download-pack other desk signed in + owning slug", { "x-workspace": "pda-alpha", "x-pin": "1111" }, { action: "download-pack", id: PRIV }, {}],
    ["postOther", "export-pack other desk signed in + owning slug", { "x-workspace": "pda-alpha", "x-pin": "1111" }, { action: "export-pack", id: PRIV }, {}],
    ["postBadPin", "download-pack owning slug + wrong pin", { "x-workspace": "pda-alpha", "x-pin": "0000" }, { action: "download-pack", id: PRIV }, {}],
    ["postBadPin", "export-pack owning slug + wrong pin", { "x-workspace": "pda-alpha", "x-pin": "0000" }, { action: "export-pack", id: PRIV }, {}],
    ["postBadPin", "download-pack owning slug + invalid session", { "x-workspace": "pda-alpha", "x-session": "not-a-session" }, { action: "download-pack", id: PRIV }, {}]
  ];
  for (const c of postCases) {
    const r = await post(c[2], c[3], c[4]);
    check(c[0], denied(r), "POST " + c[1] + ", private Pack: 403 \"" + DENY + "\": " + brief(r));
  }
  for (const a of ["download-pack", "export-pack"]) {
    const r = await post({}, { action: a, id: PRIV });
    check("postSlug", r.statusCode !== 200 && text(r).indexOf("PRIVATE-RULE") < 0, "POST " + a + " private Pack, anonymous, no slug: no file: " + brief(r));
    const o = await post(beta, { action: a, id: PRIV });
    check("postOther", o.statusCode !== 200 && text(o).indexOf("PRIVATE-RULE") < 0, "POST " + a + " private Pack, other desk signed in on its own slug: no file: " + brief(o));
  }
  const otherGet = await get(beta, { download: PRIV });
  check("getOther", otherGet.statusCode !== 200 && text(otherGet).indexOf("PRIVATE-RULE") < 0, "GET download private Pack, other desk signed in on its own slug: no file: " + brief(otherGet));

  // Public Packs still download with no sign-in.
  const pub = [
    ["GET listed, anonymous", await get({}, { download: "pda-alpha-open-shop" }), "LISTED-RULE"],
    ["GET listed, anonymous + other slug", await get({ "x-workspace": "pda-beta" }, { download: "pda-alpha-open-shop" }), "LISTED-RULE"],
    ["GET listed, other desk signed in", await get(beta, { download: "pda-alpha-open-shop" }), "LISTED-RULE"],
    ["GET listed, owning desk signed in", await get(alpha, { download: "pda-alpha-open-shop" }), "LISTED-RULE"],
    ["GET official home.aia, anonymous", await get({}, { download: "home.aia" }), ""],
    ["POST download-pack listed, anonymous", await post({}, { action: "download-pack", id: "pda-alpha-open-shop" }), "LISTED-RULE"],
    ["POST export-pack listed, anonymous", await post({}, { action: "export-pack", id: "pda-alpha-open-shop" }), "LISTED-RULE"],
    ["POST download-pack official grok, anonymous", await post({}, { action: "download-pack", id: "grok" }), ""]
  ];
  for (const c of pub) check("public", isFile(c[1], c[2]), c[0] + ": file served: " + brief(c[1]));

  try { fs.rmSync(store, { force: true }); } catch (e) {}
  if (failed) console.error("check-pack-download-auth: " + failed + " failed, " + passed + " passed");
  else console.log("check-pack-download-auth: ok (" + passed + " passed)");
}

const P = "api/_packs.js";
const GET_GATE = "      if (privateDownloadDenied(req, dlRow)) return res.status(403).json({ ok: false, error: \"Sign in on this desk to download this Pack.\" });\n";
const POST_GATE = "    if (privateDownloadDenied(req, row)) return res.status(403).json({ ok: false, error: \"Sign in on this desk to download this Pack.\" });\n";
const SIGNED = "  return !!(found && found.workspace && found.person && found.workspace.slug === workspace);";
const MUTS = [
  { name: "GET auth bypassed (GET download gate removed)", groups: ["getBadPin", "getOther", "getSlug"], from: GET_GATE, to: "" },
  { name: "POST auth bypassed (POST download/export gate removed)", groups: ["postBadPin", "postOther", "postSlug"], from: POST_GATE, to: "" },
  { name: "desk slug trusted alone (any named desk counts as signed in)", groups: ["getBadPin", "getOther", "getSlug", "postBadPin", "postOther", "postSlug"], from: SIGNED, to: "  return !!(found && found.workspace);" },
  { name: "other-desk caller allowed (a pin or session good on any other desk counts)", groups: ["getOther", "postOther"], from: SIGNED, to: SIGNED.replace(/;$/, "") + " || (mem.workspaces || []).some(function (w) { if (!w || w.slug === workspace) return false; const o = personOf({ headers: Object.assign({}, req.headers, { 'x-workspace': w.slug }), query: {} }, w.slug); return !!(o && o.person); });" },
  { name: "wrong pin / bad session allowed (sign-in not verified)", groups: ["getBadPin", "getOther", "postBadPin", "postOther"], from: SIGNED, to: "  return !!(found && found.workspace && found.workspace.slug === workspace && (found.person || (req.headers && (req.headers[\"x-pin\"] || req.headers[\"x-session\"]))));" },
  { name: "body/query desk slug answered 404 instead of 403", groups: ["getSlug", "postSlug"], from: "  return privateDownloadDenied(req, row);\n}\n\nfunction namedWorkspace", to: "  return false;\n}\n\nfunction namedWorkspace" },
  { name: "owning desk locked out of its private Pack (every private download denied)", groups: ["ownerGet", "ownerPost"], from: "  return !signedInOnDesk(req, stored.workspace);", to: "  return true;" },
  { name: "listed and official Packs gated too", groups: ["public"], from: "  if (!stored || packIsPublic(stored)) return false;", to: "  if (!stored) return false;" }
];

function applyMutant(dir, m) {
  const full = path.join(dir, m.file || P);
  const src = fs.readFileSync(full, "utf8");
  if (src.indexOf(m.from) < 0) return "anchor missing: " + m.name;
  if (src.indexOf(m.from) !== src.lastIndexOf(m.from)) return "anchor not unique: " + m.name;
  fs.writeFileSync(full, src.split(m.from).join(m.to));
  return "";
}
function runCopy(dir, args) {
  return spawnSync(process.execPath, [path.join(dir, "scripts/check-pack-download-auth.js")].concat(args), {
    cwd: dir, encoding: "utf8", timeout: 180000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir(), TMPDIR: os.tmpdir() }
  });
}

async function mutants() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pda-mut-"));
  const dir = path.join(tmp, "repo");
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.cpSync(path.join(root, "api"), path.join(dir, "api"), { recursive: true });
  fs.cpSync(path.join(root, "data"), path.join(dir, "data"), { recursive: true });
  if (fs.existsSync(path.join(root, "packs"))) fs.cpSync(path.join(root, "packs"), path.join(dir, "packs"), { recursive: true });
  ["_env-guard.js", "check-pack-download-auth.js"].forEach(function (f) { fs.copyFileSync(path.join(root, "scripts", f), path.join(dir, "scripts", f)); });
  const snap = fs.readFileSync(path.join(dir, P), "utf8");
  const restore = function () { fs.writeFileSync(path.join(dir, P), snap); };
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
  console.log("check-pack-download-auth: mutants " + caught + "/" + MUTS.length + " caught, " + exact + " exact, " + drops + " drop proofs");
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
