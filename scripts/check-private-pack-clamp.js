#!/usr/bin/env node
"use strict";
require("./_env-guard");
// Private-pack ask clamp. Probe's Speak a Pack 1A verdict (e9d77de3) noted that private-pack saved
// ask:99 from the posted Pack JSON. A Pack saved as private on a desk is free: ask 0, price 0,
// priced false, in the answer, in memory and on disk. A listed Pack keeps its ask. A non-owner is
// still refused. Temp store and fake keys only.
// Usage: node scripts/check-private-pack-clamp.js
//        node scripts/check-private-pack-clamp.js --mutants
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

function mockRes() {
  return { headers: {}, statusCode: 200, body: null, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; }, end() { return this; } };
}

function zero(r) { return !!r && r.ask === 0 && r.price === 0 && r.priced === false; }
function brief(r) { return r ? JSON.stringify({ ask: r.ask, price: r.price, priced: r.priced, visibility: r.visibility, status: r.status }) : "missing"; }

async function behavior() {
  const store = path.join(os.tmpdir(), "aia-ppc-" + process.pid + "-" + Date.now() + ".json");
  process.env.AIA_STORE_PATH = store;
  process.env.AIA_UPLOAD_DIR = path.join(os.tmpdir(), "aia-ppc-up-" + process.pid);
  ["XAI_API_KEY", "GROK_API_KEY", "AIA_GROK_KEY"].forEach(function (k) { delete process.env[k]; });
  delete global.__aia;
  delete global.__aiaHydrate;
  const lib = require("../api/_lib");
  const packHandler = require("../api/_packs");
  const { mem, hashPin, ensurePeople, ready } = lib;

  async function call(headers, body) {
    const res = mockRes();
    await packHandler({ method: "POST", headers: headers || {}, body: body || {}, query: {} }, res);
    return res;
  }
  function diskRow(name) {
    try { return (JSON.parse(fs.readFileSync(store, "utf8")).packs || []).find(function (p) { return p && p.name === name; }) || null; }
    catch (e) { return null; }
  }
  function memRow(name) { return (mem.packs || []).find(function (p) { return p && p.name === name; }) || null; }

  await ready();
  const slug = "ppc-desk";
  const pin = "4821";
  const shop = { slug: slug, name: "Ada", biz: slug, pin: hashPin(pin), createdAt: new Date().toISOString(), people: [], rules: [] };
  ensurePeople(shop);
  if (!Array.isArray(mem.workspaces)) mem.workspaces = [];
  mem.workspaces.unshift(shop);
  const owner = { "x-workspace": slug, "x-pin": pin };

  // Private saves that carry an ask. Each must be stored free.
  const cases = [
    ["ask", "private-pack", { ask: 99 }, "ask99"],
    ["ask", "private-pack", { ask: "99" }, "askStr"],
    ["ask", "private-pack", { ask: 0.5 }, "askHalf"],
    ["ask", "private-pack", { ask: -5 }, "askNeg"],
    ["ask", "private-pack", { price: 50 }, "priceOnly"],
    ["ask", "private-pack", { ask: 99, price: 99, priced: true }, "askPriced"],
    ["viaPrivate", "list-pack", { visibility: "private", ask: 77 }, "listVis"],
    ["viaPrivate", "list-pack", { share: "private", ask: 66 }, "listShare"],
    ["viaPrivate", "test-pack", { visibility: "private", ask: 55 }, "testVis"],
    ["viaPrivate", "private-pack", { ask: 12, authoredBy: "grok" }, "grokDraft"]
  ];
  for (const c of cases) {
    const group = c[0], action = c[1], extra = c[2], name = "Clamp " + c[3];
    const r = await call(owner, Object.assign({ action: action, name: name, does: "Drafts only." }, extra));
    const rp = r.body && r.body.pack;
    check(group, r.statusCode === 200 && r.body && r.body.ok === true, action + " " + JSON.stringify(extra) + " answers 200 ok (" + r.statusCode + ")");
    check(group, !!rp && rp.visibility === "private", action + " " + JSON.stringify(extra) + " is saved private");
    check(group, zero(rp), action + " " + JSON.stringify(extra) + " answers ask 0, price 0, priced false: " + brief(rp));
    check(group, r.body && r.body.charged === false, action + " " + JSON.stringify(extra) + " answers charged false");
    const m = memRow(name);
    check("stored", zero(m) && m.visibility === "private", action + " " + JSON.stringify(extra) + " is stored in memory with ask 0, price 0, priced false: " + brief(m));
    const d = diskRow(name);
    check("disk", zero(d) && d.visibility === "private", action + " " + JSON.stringify(extra) + " is on disk with ask 0, price 0, priced false: " + brief(d));
  }

  // Overwrite: a listed Pack with an ask, saved again as private, is stored free.
  const listedFirst = await call(owner, { action: "list-pack", name: "Clamp over", does: "x", visibility: "listed", ask: 40 });
  const lf = memRow("Clamp over");
  check("listed", listedFirst.statusCode === 200 && !!lf && lf.ask === 40 && lf.price === 40 && lf.priced === true, "a listed Pack keeps its ask 40: " + brief(lf));
  const overId = lf && lf.id;
  const again = await call(owner, { action: "private-pack", id: overId, name: "Clamp over", does: "x", ask: 40 });
  const om = memRow("Clamp over");
  const od = diskRow("Clamp over");
  check("overwrite", again.statusCode === 200 && zero(again.body && again.body.pack), "saving the listed Pack again as private answers ask 0: " + brief(again.body && again.body.pack));
  check("overwrite", zero(om) && om.id === overId, "the overwritten row in memory has ask 0, price 0, priced false: " + brief(om));
  check("overwrite", zero(od), "the overwritten row on disk has ask 0, price 0, priced false: " + brief(od));

  // A listed Pack still lists its ask.
  const listed = await call(owner, { action: "list-pack", name: "Clamp listed", does: "x", visibility: "listed", ask: 25 });
  const lm = memRow("Clamp listed");
  const ld = diskRow("Clamp listed");
  check("listed", listed.statusCode === 200 && !!listed.body.pack && listed.body.pack.ask === 25 && listed.body.pack.priced === true, "list-pack with visibility listed answers ask 25");
  check("listed", !!lm && lm.ask === 25 && lm.price === 25 && lm.priced === true && !!ld && ld.ask === 25, "list-pack with visibility listed stores ask 25 in memory and on disk: " + brief(lm) + " " + brief(ld));

  // A private Pack with no ask stays free.
  const none = await call(owner, { action: "private-pack", name: "Clamp none", does: "x" });
  check("ask", none.statusCode === 200 && zero(none.body && none.body.pack) && zero(memRow("Clamp none")), "private-pack with no ask is stored free");

  // Not the owner: refused, nothing stored.
  const stranger = await call({ "x-workspace": slug, "x-pin": "0000" }, { action: "private-pack", name: "Clamp stranger", does: "x", ask: 99 });
  check("owner", stranger.statusCode !== 200 && !memRow("Clamp stranger"), "a wrong pin cannot save a private Pack (" + stranger.statusCode + ")");

  try { fs.rmSync(store, { force: true }); } catch (e) {}
}

const P = "api/_packs.js";
const CLAMP = "    if (action === \"private-pack\" || row.visibility === \"private\" || row.status === \"private\") {\n      row.ask = 0;\n      row.price = 0;\n      row.priced = false;\n    }\n";
const MUTS = [
  { name: "(a) clamp dropped", groups: ["ask", "disk", "overwrite", "stored", "viaPrivate"], file: P, from: CLAMP, to: "" },
  { name: "(a) clamp only when the ask is negative", groups: ["ask", "disk", "overwrite", "stored", "viaPrivate"], file: P, from: "    if (action === \"private-pack\" || row.visibility === \"private\" || row.status === \"private\") {", to: "    if (row.ask < 0 && (action === \"private-pack\" || row.visibility === \"private\" || row.status === \"private\")) {" },
  { name: "(a) clamp only for action private-pack", groups: ["disk", "stored", "viaPrivate"], file: P, from: "    if (action === \"private-pack\" || row.visibility === \"private\" || row.status === \"private\") {", to: "    if (action === \"private-pack\") {" },
  { name: "(b) clamp applied to the answer only, stored row kept", groups: ["disk", "overwrite", "stored"], file: P,
    from: CLAMP + "    const rows = ensurePacks();",
    to: "    const rows = ensurePacks();" },
  { name: "(b) price left in the stored row", groups: ["disk", "overwrite", "stored"], file: P, from: "      row.price = 0;\n      row.priced = false;\n    }\n    const rows = ensurePacks();", to: "      row.priced = false;\n    }\n    const rows = ensurePacks();" },
  { name: "(b) priced left true in the stored row", groups: ["ask", "disk", "overwrite", "stored", "viaPrivate"], file: P, from: "      row.price = 0;\n      row.priced = false;\n    }\n    const rows = ensurePacks();", to: "      row.price = 0;\n    }\n    const rows = ensurePacks();" },
  { name: "(b) clamp runs after the row is stored", groups: ["disk", "overwrite"], file: P, from: CLAMP, to: "" },
  { name: "listed Pack ask zeroed too", groups: ["listed"], file: P, from: "    if (action === \"private-pack\" || row.visibility === \"private\" || row.status === \"private\") {", to: "    if (true) {" },
  { name: "owner gate skipped for private-pack", groups: ["owner"], file: P, from: "    if (!isOwner(person)) return res.status(403).json({ error: \"Only the owner can list a pack.\" });\n    const made = normalizeCreatorPack(body, workspace, person);", to: "    const made = normalizeCreatorPack(body, workspace, person);" }
];
// The answer-only mutant needs the clamp moved onto the response: handled below.
MUTS[3].after = true;
MUTS[6].late = true;

function applyMutant(dir, m) {
  const full = path.join(dir, m.file);
  let src = fs.readFileSync(full, "utf8");
  if (src.indexOf(m.from) < 0) return "anchor missing: " + m.name;
  if (src.indexOf(m.from) !== src.lastIndexOf(m.from)) return "anchor not unique: " + m.name;
  src = src.split(m.from).join(m.to);
  if (m.after) {
    const a = "    const saved = { ok: true, pack: publicPack(row, acc),";
    if (src.split(a).length !== 2) return "answer anchor missing: " + m.name;
    src = src.replace(a, "    const shown = publicPack(row, acc);\n    if (action === \"private-pack\" || row.visibility === \"private\" || row.status === \"private\") { shown.ask = 0; shown.price = 0; shown.priced = false; }\n    const saved = { ok: true, pack: shown,");
  }
  if (m.late) {
    const a = "    log(\"Desk\", (action === \"test-pack\" ? \"Test pack · \"";
    if (src.split(a).length !== 2) return "late anchor missing: " + m.name;
    src = src.replace(a, CLAMP + a);
  }
  fs.writeFileSync(full, src);
  return "";
}
function runCopy(dir, args) {
  return spawnSync(process.execPath, [path.join(dir, "scripts/check-private-pack-clamp.js")].concat(args), {
    cwd: dir, encoding: "utf8", timeout: 180000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir(), TMPDIR: os.tmpdir() }
  });
}

async function mutants() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aia-ppc-mut-"));
  const dir = path.join(tmp, "repo");
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.cpSync(path.join(root, "api"), path.join(dir, "api"), { recursive: true });
  fs.cpSync(path.join(root, "data"), path.join(dir, "data"), { recursive: true });
  ["_env-guard.js", "check-private-pack-clamp.js"].forEach(function (f) { fs.copyFileSync(path.join(root, "scripts", f), path.join(dir, "scripts", f)); });
  const snap = fs.readFileSync(path.join(dir, P), "utf8");
  const restore = function () { fs.writeFileSync(path.join(dir, P), snap); };
  let caught = 0, exact = 0, drops = 0;
  try {
    const control = runCopy(dir, ["--behavior"]);
    if (control.status === 0) pass("control: the unmodified copy passes"); else fail("control: the unmodified copy failed: " + String((control.stderr || "").split("\n").find(function (l) { return l.indexOf("FAIL") === 0; }) || control.error || control.status).slice(0, 200));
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
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }
  pass("mutants: " + caught + "/" + MUTS.length + " caught, " + exact + " by exactly their groups, " + drops + " drop proofs");
  console.log("check-private-pack-clamp: mutants " + caught + "/" + MUTS.length + " caught, " + exact + " exact, " + drops + " drop proofs");
}

async function main() {
  try {
    if (MUTANTS_MODE) await mutants();
    else await behavior();
  } catch (e) {
    failed += 1;
    console.error("FAIL " + (e && e.stack || e));
  }
  if (failed) { console.error("check-private-pack-clamp: " + failed + " failed"); process.exitCode = 1; } else if (!MUTANTS_MODE) console.log("check-private-pack-clamp: ok");
}
main().then(function () { process.exit(process.exitCode || 0); });
