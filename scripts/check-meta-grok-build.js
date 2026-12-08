#!/usr/bin/env node
require("./_env-guard");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
let failed = 0;
function fail(m) { failed += 1; console.error("FAIL " + m); }
function pass(m) { console.log("ok   " + m); }

const file = path.join(root, "packs", "meta-grok-build.json");
if (!fs.existsSync(file)) {
  fail("missing packs/meta-grok-build.json");
  process.exit(1);
}
const raw = fs.readFileSync(file, "utf8");
let pack;
try { pack = JSON.parse(raw); } catch (e) {
  fail("meta-grok-build.json is not JSON");
  process.exit(1);
}

if (pack.id !== "meta-grok-build") fail("id must be meta-grok-build"); else pass("id meta-grok-build");
if (!/Grok Build/i.test(pack.name || "")) fail("name Grok Build"); else pass("name");
if (pack.family !== "Meta.aia") fail("family Meta.aia"); else pass("family Meta.aia");
if (!pack.grok_build_included) fail("grok_build_included"); else pass("grok build included");
if (pack.plugin_pack !== "plugins/grok-build-aia-pack") fail("plugin_pack path"); else pass("plugin_pack");

["capture", "qualify", "do", "collect", "follow", "taps", "kill", "pipes", "artifacts", "kinds"].forEach(function (k) {
  if (!Array.isArray(pack[k]) || !pack[k].length) fail("missing Packer key " + k);
  else pass("packer " + k);
});

if (!Array.isArray(pack.ais) || pack.ais.length < 3) fail("need Grok Build desk AIs");
else pass("desk AIs " + pack.ais.length);
const grokAis = (pack.ais || []).filter(function (a) {
  return a && (a.type === "grok" || /grok/i.test(a.name || ""));
});
if (grokAis.length < 3) fail("need 3 Grok Build desk AIs");
else pass("grok AIs " + grokAis.length);

if (!Array.isArray(pack.rules) || !pack.rules.length) fail("meta-grok-build needs rules");
else pass("rules present");
if (pack.rules.length > 8) fail("rules must fit RULE_MAX 8, got " + pack.rules.length);
else pass("rules fit RULE_MAX");

if (!/Collect stays HOLD/i.test(raw)) fail("Collect stays HOLD");
else pass("Collect HOLD");
if (!/Never Yes|never Yes|Draft only|drafts only|DRAFT READY/i.test(raw)) fail("draft-only rails");
else pass("draft-only rails");
if (/auto-?execute|silent send|auto-?charge|auto-?ship/i.test(raw)) fail("must not claim auto-execute/ship");
else pass("no auto-execute claims");

const never = (pack.queue && pack.queue.never) || [];
["send", "stop", "pay"].forEach(function (w) {
  if (never.indexOf(w) < 0) fail("queue.never missing " + w);
  else pass("never " + w);
});

const catalog = fs.readFileSync(path.join(root, "api", "_packs.js"), "utf8");
if (!catalog.includes("meta-grok-build")) fail("_packs.js missing meta-grok-build");
else pass("catalog / PACK_FILES lists meta-grok-build");
if (!catalog.includes('id: "meta-grok-build"')) fail("_packs.js OFFICIAL missing meta-grok-build");
else pass("OFFICIAL lists meta-grok-build");

const engineSrc = fs.readFileSync(path.join(root, "api", "_engine.js"), "utf8");
if (!engineSrc.includes("meta-grok-build")) fail("engine missing meta-grok-build face");
else pass("engine face meta-grok-build");

const ship = path.join(root, "ship", "meta", "Meta.aia.v1.0.grok-build.json");
if (!fs.existsSync(ship)) fail("missing ship/meta/Meta.aia.v1.0.grok-build.json");
else {
  try {
    const j = JSON.parse(fs.readFileSync(ship, "utf8"));
    if (!j.pack || !j.pack.grok_build_included) fail("ship manifest missing grok_build_included");
    else pass("ship grok-build manifest");
  } catch (e) { fail("ship manifest bad JSON"); }
}

const landing = fs.readFileSync(path.join(root, "meta.html"), "utf8");
if (!/meta-grok-build|Grok Build/i.test(landing)) fail("meta.html missing Grok Build satellite");
else pass("meta.html mentions Grok Build");

const mcp = fs.readFileSync(path.join(root, "plugins", "automate-it-away", "mcp", "server.mjs"), "utf8");
if (!mcp.includes("aia_execute_job") || !mcp.includes("aia_run_queue") || !mcp.includes("aia_recommend")) {
  fail("MCP missing job execution tools");
} else pass("MCP job execution tools");

const engine = require("../api/_engine");
if (!Array.isArray(pack.includes) || pack.includes.indexOf("grok.aia") < 0) fail("meta-grok-build must include grok.aia");
else pass("includes grok.aia");

const face = engine.packFace("meta-grok-build");
if (!face || face.id !== "grok" || face.family !== "Grok.aia") fail("engine face meta-grok-build → grok");
else pass("engine face meta-grok-build → grok");
if (engine.PACKS.indexOf("meta-grok-build") >= 0 || engine.PACKS.indexOf("grok") >= 0) fail("grok packs must not join PACKS engines");
else pass("grok outside PACKS");
if (engine.detectPack({ pack: "meta-grok-build", title: "Desk job" }) !== "grok") fail("meta-grok-build stamps grok");
else pass("meta-grok-build → grok");
if (engine.detectPack({ pack: "grok-build", title: "Queue run" }) !== "grok") fail("grok-build alias");
else pass("grok-build alias");

const q = engine.qualifyJob({
  pack: "meta-grok-build",
  title: "Job — Grok Build desk run",
  notes: "prepare next step on the queue",
  contactName: "James",
  kind: "job"
}, {
  slug: "grok-desk",
  pack: "meta-grok-build",
  packName: "Meta.aia + Grok Build",
  packFace: pack.face,
  packQueue: pack.queue,
  rules: pack.rules
});
if (q.pack !== "grok") fail("qualify pack " + q.pack);
else pass("qualify stamps grok");
if (!/Grok\.aia|Grok Build|Collect stays HOLD|DRAFT READY|Nothing sends|draft/i.test(q.draft || "")) fail("draft missing Grok rails voice");
else pass("draft rails voice");

if (failed) {
  console.error(failed + " failure(s)");
  process.exit(1);
}
console.log("check-meta-grok-build: ok");
