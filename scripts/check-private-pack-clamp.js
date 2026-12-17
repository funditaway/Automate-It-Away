#!/usr/bin/env node
"use strict";
require("./_env-guard");
// Private-pack ask clamp. Probe's Speak a Pack 1A verdict (e9d77de3) noted that private-pack saved
// ask:99 from the posted Pack JSON. A Pack saved as private that was never listed is free: ask 0,
// price 0, priced false, in the answer, in memory and on disk. A Pack that was listed keeps its
// stored ask while private, whether it was made private by private-pack or by unlist-pack, and
// re-listing brings that ask back. While it is private, nobody who is not signed in on its desk
// sees that ask, even with the desk slug. A listed Pack keeps its ask. A non-owner is still refused.
// Temp store and fake keys only.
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
  return { headers: {}, statusCode: 200, body: null, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; if (typeof b === "string") { try { this.body = JSON.parse(b); } catch (e) {} } return this; }, end() { return this; } };
}

function zero(r) { return !!r && r.ask === 0 && r.price === 0 && r.priced === false; }
function forty(r) { return !!r && r.ask === 40 && r.price === 40 && r.priced === true; }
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
  async function get(headers, query) {
    const res = mockRes();
    await packHandler({ method: "GET", headers: headers || {}, body: {}, query: query || {} }, res);
    return res;
  }
  function diskRow(name) {
    try { return (JSON.parse(fs.readFileSync(store, "utf8")).packs || []).find(function (p) { return p && p.name === name; }) || null; }
    catch (e) { return null; }
  }
  function memRow(name) { return (mem.packs || []).find(function (p) { return p && p.name === name; }) || null; }

  await ready();
  function desk(slug) {
    const shop = { slug: slug, name: "Ada", biz: slug, pin: hashPin("4821"), createdAt: new Date().toISOString(), people: [], rules: [] };
    ensurePeople(shop);
    if (!Array.isArray(mem.workspaces)) mem.workspaces = [];
    mem.workspaces.unshift(shop);
    return { "x-workspace": slug, "x-pin": "4821" };
  }
  const slug = "ppc-desk";
  const owner = desk(slug);
  const other = desk("ppc-other");

  // Fresh private saves that carry an ask. Each must be stored free.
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
  // A fresh private Pack saved again as private, with an ask, is still stored free.
  await call(owner, { action: "private-pack", name: "Clamp ask99", does: "x", ask: 99 });
  check("stored", zero(memRow("Clamp ask99")) && zero(diskRow("Clamp ask99")), "a never-listed private Pack saved again with ask 99 is still stored free: " + brief(memRow("Clamp ask99")));

  // Round trip: listed at 40, made private, listed again. The ask comes back, for private-pack and for unlist-pack.
  async function roundTrip(label, name, makePrivate, resentAsk) {
    const first = await call(owner, { action: "list-pack", name: name, does: "x", visibility: "listed", ask: 40 });
    const lf = memRow(name);
    check("listed", first.statusCode === 200 && forty(lf) && lf.visibility === "listed", label + ": listed at 40: " + brief(lf));
    const id = lf && lf.id;
    const priv = await makePrivate(id);
    const pm = memRow(name);
    const pd = diskRow(name);
    check("kept", priv.statusCode === 200 && !!pm && pm.visibility === "private", label + ": made private (" + priv.statusCode + ") " + brief(pm));
    check("kept", forty(pm), label + ": stored in memory with ask 40 while private: " + brief(pm));
    check("kept", forty(pd) && pd.visibility === "private", label + ": on disk with ask 40 while private: " + brief(pd));
    check("kept", forty(priv.body && priv.body.pack), label + ": the owner's answer shows the kept ask 40: " + brief(priv.body && priv.body.pack));
    if (resentAsk === 0) {
      // creators.js re-sends the ask it loaded. Even a re-sent 0 must not wipe the stored listed ask.
      await call(owner, { action: "private-pack", id: id, name: name, does: "x", ask: 0, visibility: "private" });
      check("kept", forty(memRow(name)) && forty(diskRow(name)), label + ": a private save that re-sends ask 0 keeps the stored 40: " + brief(memRow(name)));
    }
    await strangerReads(label, name, id);
    const loaded = memRow(name);
    const again = await call(owner, { action: "list-pack", id: id, name: name, does: "x", visibility: "listed", ask: loaded && loaded.ask });
    const rm = memRow(name);
    check("roundTrip", again.statusCode === 200 && !!rm && rm.visibility === "listed" && forty(rm), label + ": listed again, ask 40 is back in memory: " + brief(rm));
    check("roundTrip", forty(diskRow(name)), label + ": listed again, ask 40 is back on disk: " + brief(diskRow(name)));
    const seen = await get({}, {});
    const pub = ((seen.body && seen.body.packs) || []).find(function (p) { return p && p.id === id; });
    check("roundTrip", !!pub && pub.ask === 40 && pub.priced === true, label + ": listed again, strangers see ask 40: " + brief(pub));
  }

  // While private, no stranger read shows the kept ask. Desk slug alone is not a sign-in.
  async function strangerReads(label, name, id) {
    const slugOnly = { "x-workspace": slug };
    const reads = [
      ["GET list, anonymous", function () { return get({}, {}); }],
      ["GET list, other desk mine=1", function () { return get(other, { mine: "1" }); }],
      ["GET list, desk slug only, mine=1", function () { return get(slugOnly, { mine: "1" }); }],
      ["GET pack, anonymous", function () { return get({}, { id: id }); }],
      ["GET pack, desk slug only, mine=1", function () { return get(slugOnly, { id: id, mine: "1" }); }],
      ["GET pack, other desk mine=1", function () { return get(other, { id: id, mine: "1" }); }],
      ["GET download, anonymous", function () { return get({}, { download: id }); }],
      ["GET download, desk slug only", function () { return get(slugOnly, { download: id }); }],
      ["GET download, workspace in query", function () { return get({}, { download: id, workspace: slug }); }],
      ["GET creator, desk slug only", function () { return get(slugOnly, { creator: slug }); }],
      ["POST packs, anonymous", function () { return call({}, { action: "packs" }); }],
      ["POST packs, other desk", function () { return call(other, { action: "packs" }); }],
      ["POST preview-pack, desk slug only", function () { return call(slugOnly, { action: "preview-pack", id: id }); }],
      ["POST preview-pack, other desk", function () { return call(other, { action: "preview-pack", id: id }); }],
      ["POST download-pack, desk slug only", function () { return call(slugOnly, { action: "download-pack", id: id }); }],
      ["POST export-pack, desk slug only", function () { return call(slugOnly, { action: "export-pack", id: id }); }],
      ["POST download-pack, other desk", function () { return call(other, { action: "download-pack", id: id }); }]
    ];
    for (const r of reads) {
      const res = await r[1]();
      // Only this Pack's own entries count: another Pack listed at 40 may be in the same answer.
      const mineOnly = [];
      (function walk(v) {
        if (!v || typeof v !== "object") return;
        if (!Array.isArray(v) && v.id === id) mineOnly.push(v);
        Object.keys(v).forEach(function (k) { walk(v[k]); });
      })(res.body);
      const text = JSON.stringify(mineOnly);
      const leak = /"ask":\s*40\b/.test(text) || /"price":\s*40\b/.test(text) || /Ask \$40/.test(text);
      check("hidden", !leak, label + ": " + r[0] + " does not show the private ask 40 (" + res.statusCode + ")");
    }
    // Still stored, and the owner signed in on the desk still sees it.
    check("hidden", forty(memRow(name)), label + ": the stored ask is still 40 after the stranger reads: " + brief(memRow(name)));
    const mine = await get(owner, { mine: "1" });
    const own = ((mine.body && mine.body.packs) || []).find(function (p) { return p && p.id === id; });
    check("ownerSees", !!own && own.ask === 40, label + ": the owner signed in on the desk sees the kept ask 40: " + brief(own));
  }

  await roundTrip("private-pack", "Round private", function (id) {
    return call(owner, { action: "private-pack", id: id, name: "Round private", does: "x", ask: 40, visibility: "private" });
  }, 0);
  await roundTrip("unlist-pack", "Round unlist", function (id) {
    return call(owner, { action: "unlist-pack", id: id });
  });
  // private-pack after unlist-pack keeps the ask too.
  const lu = memRow("Round unlist");
  await call(owner, { action: "unlist-pack", id: lu.id });
  await call(owner, { action: "private-pack", id: lu.id, name: "Round unlist", does: "x", ask: 0, visibility: "private" });
  check("kept", forty(memRow("Round unlist")), "unlist-pack then private-pack re-sending ask 0 keeps the stored 40: " + brief(memRow("Round unlist")));

  // A Pack listed before this flag existed (no everListed stored), made private by unlist-pack, keeps its ask on a private save.
  await call(owner, { action: "list-pack", name: "Legacy listed", does: "x", visibility: "listed", ask: 40 });
  const lg = memRow("Legacy listed");
  await call(owner, { action: "unlist-pack", id: lg.id });
  delete lg.everListed;
  await call(owner, { action: "private-pack", id: lg.id, name: "Legacy listed", does: "x", ask: 0, visibility: "private" });
  check("kept", forty(memRow("Legacy listed")), "a Pack listed before the flag, unlisted, keeps ask 40 on a private save: " + brief(memRow("Legacy listed")));

  // A listed Pack still lists its ask.
  const listed = await call(owner, { action: "list-pack", name: "Clamp listed", does: "x", visibility: "listed", ask: 25 });
  const lm = memRow("Clamp listed");
  const ld = diskRow("Clamp listed");
  check("listed", listed.statusCode === 200 && !!listed.body.pack && listed.body.pack.ask === 25 && listed.body.pack.priced === true, "list-pack with visibility listed answers ask 25");
  check("listed", !!lm && lm.ask === 25 && lm.price === 25 && lm.priced === true && !!ld && ld.ask === 25, "list-pack with visibility listed stores ask 25 in memory and on disk: " + brief(lm) + " " + brief(ld));
  const pubListed = await get({}, {});
  const pl = ((pubListed.body && pubListed.body.packs) || []).find(function (p) { return p && p.name === "Clamp listed"; });
  check("listed", !!pl && pl.ask === 25, "strangers see a listed Pack's ask 25: " + brief(pl));

  // A private Pack with no ask stays free.
  const none = await call(owner, { action: "private-pack", name: "Clamp none", does: "x" });
  check("ask", none.statusCode === 200 && zero(none.body && none.body.pack) && zero(memRow("Clamp none")), "private-pack with no ask is stored free");

  // Not the owner: refused, nothing stored.
  const stranger = await call({ "x-workspace": slug, "x-pin": "0000" }, { action: "private-pack", name: "Clamp stranger", does: "x", ask: 99 });
  check("owner", stranger.statusCode !== 200 && !memRow("Clamp stranger"), "a wrong pin cannot save a private Pack (" + stranger.statusCode + ")");

  try { fs.rmSync(store, { force: true }); } catch (e) {}
}

const P = "api/_packs.js";
const KEEP = "        row.ask = Number(prior.ask != null ? prior.ask : prior.price) || 0;\n        row.price = row.ask;\n        row.priced = !!(prior.priced || row.ask > 0);\n";
const FRESH = "      } else {\n        row.ask = 0;\n        row.price = 0;\n        row.priced = false;\n      }\n";
const MUTS = [
  { name: "listed ask wiped on private (kept branch zeroes)", groups: ["hidden", "kept", "ownerSees", "roundTrip"], file: P, from: KEEP, to: "        row.ask = 0;\n        row.price = 0;\n        row.priced = false;\n" },
  { name: "listed ask wiped on private (ever listed ignored)", groups: ["hidden", "kept", "ownerSees", "roundTrip"], file: P, from: "      if (prior && packWasListed(prior)) {", to: "      if (false) {" },
  { name: "listed ask wiped on private (client re-sent ask wins)", groups: ["hidden", "kept", "ownerSees", "roundTrip"], file: P, from: KEEP, to: "        row.ask = Number(row.ask) || 0;\n        row.price = row.ask;\n        row.priced = row.ask > 0;\n" },
  { name: "fresh private save not clamped (clamp dropped)", groups: ["ask", "disk", "stored", "viaPrivate"], file: P, from: FRESH, to: "      }\n" },
  { name: "fresh private save not clamped (clamp only when the ask is negative)", groups: ["ask", "disk", "stored", "viaPrivate"], file: P, from: FRESH, to: "      } else if (row.ask < 0) {\n        row.ask = 0;\n        row.price = 0;\n        row.priced = false;\n      }\n" },
  { name: "fresh private save not clamped (answer only, stored row kept)", groups: ["disk", "kept", "stored"], file: P, from: FRESH, to: "      }\n", after: true },
  { name: "fresh private save not clamped (price left in the stored row)", groups: ["disk", "stored"], file: P, from: "        row.price = 0;\n        row.priced = false;\n      }\n", to: "        row.priced = false;\n      }\n" },
  { name: "fresh private save not clamped (priced left true in the stored row)", groups: ["ask", "disk", "stored", "viaPrivate"], file: P, from: "        row.price = 0;\n        row.priced = false;\n      }\n", to: "        row.price = 0;\n      }\n" },
  { name: "fresh private save not clamped (clamp only for action private-pack)", groups: ["disk", "stored", "viaPrivate"], file: P, from: "    if (action === \"private-pack\" || row.visibility === \"private\" || row.status === \"private\") {\n      if (prior", to: "    if (action === \"private-pack\") {\n      if (prior" },
  { name: "private ask leaking to a public read (no hiding)", groups: ["hidden"], file: P, from: "  if (signedInOnDesk(req, row.workspace)) return out;\n", to: "  return out;\n" },
  { name: "private ask leaking to a public read (desk slug counts as signed in)", groups: ["hidden"], file: P, from: "  return !!(found && found.workspace && found.person && found.workspace.slug === workspace);", to: "  return !!(found && found.workspace);" },
  { name: "private ask leaking to a public read (download keeps the ask)", groups: ["hidden"], file: P, from: "      return sendPackFile(res, hidePrivateAsk(req, findPack(dlKey", to: "      return sendPackFile(res, (findPack(dlKey" },
  { name: "private ask leaking to a public read (collectHold note keeps the ask)", groups: ["hidden"], file: P, from: "  if (out.collectHold && typeof out.collectHold === \"object\") out.collectHold = collectHoldOf({ ask: 0, priced: false });\n", to: "" },
  { name: "owner cannot see the kept ask while private", groups: ["ownerSees"], file: P, from: "  if (signedInOnDesk(req, row.workspace)) return out;\n", to: "" },
  { name: "listed Pack ask hidden from strangers", groups: ["listed", "roundTrip"], file: P, from: "  if (!(vis === \"private\" || st === \"private\" || st === \"draft\")) return out;\n", to: "" },
  { name: "listed Pack ask zeroed on listing", groups: ["hidden", "kept", "listed", "ownerSees", "roundTrip"], file: P, from: "    const prior = idx >= 0 ? rows[idx] : null;\n", to: "    const prior = idx >= 0 ? rows[idx] : null;\n    if (row.visibility === \"listed\") { row.ask = 0; row.price = 0; row.priced = false; }\n" },
  { name: "owner gate skipped for private-pack", groups: ["owner"], file: P, from: "    if (!isOwner(person)) return res.status(403).json({ error: \"Only the owner can list a pack.\" });\n    const made = normalizeCreatorPack(body, workspace, person);", to: "    const made = normalizeCreatorPack(body, workspace, person);" }
];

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
  if (fs.existsSync(path.join(root, "packs"))) fs.cpSync(path.join(root, "packs"), path.join(dir, "packs"), { recursive: true });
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
      const text = (r.stdout || "") + "\n" + (r.stderr || "");
      const got = Array.from(new Set(text.split("\n").filter(function (l) { return l.indexOf("GROUPFAIL ") === 0; }).map(function (l) { return l.slice(10).trim(); }))).sort().join(",");
      const want = m.groups.slice().sort().join(",");
      const d = m.groups.length ? runCopy(dir, ["--behavior", "--drop=" + m.groups.join(",")]) : runCopy(dir, ["--behavior"]);
      restore();
      if (r.status) { caught += 1; pass("mutant caught: " + m.name + " [" + got + "]"); } else fail("mutant survived: " + m.name + (got ? " [" + got + "]" : ""));
      if (r.status && got === want) exact += 1; else if (r.status) fail("mutant " + m.name + " caught by [" + got + "], declared [" + want + "]");
      if (!d.status) { drops += 1; pass("drop " + (want || "(none)") + " lets " + m.name + " survive"); } else fail("drop " + want + " still catches " + m.name);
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
