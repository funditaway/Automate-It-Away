#!/usr/bin/env node
require("./_env-guard");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
let failed = 0;
function fail(m) { failed += 1; console.error("FAIL " + m); }
function pass(m) { console.log("ok   " + m); }

const file = path.join(root, "packs", "grok.json");
if (!fs.existsSync(file)) {
  fail("missing packs/grok.json");
  process.exit(1);
}
const raw = fs.readFileSync(file, "utf8");
let pack;
try { pack = JSON.parse(raw); } catch (e) {
  fail("grok.json is not JSON");
  process.exit(1);
}

if (pack.id !== "grok") fail("id must be grok"); else pass("id grok");
if (pack.aia !== "grok.aia" || pack.file !== "grok.aia") fail("aia/file must be grok.aia");
else pass("grok.aia file");
if (!/^Grok\.aia$/i.test(pack.name || "")) fail("name Grok.aia"); else pass("name");
if (pack.family !== "Grok.aia") fail("family Grok.aia"); else pass("family Grok.aia");
if (!pack.grok_included) fail("grok_included"); else pass("grok included");
if (pack.plugin_pack !== "plugins/grok-build-aia-pack") fail("plugin_pack"); else pass("plugin_pack");

["capture", "qualify", "do", "collect", "follow", "taps", "kill", "pipes", "artifacts", "kinds"].forEach(function (k) {
  if (!Array.isArray(pack[k]) || !pack[k].length) fail("missing Packer key " + k);
  else pass("packer " + k);
});

const grokAis = (pack.ais || []).filter(function (a) {
  return a && (a.type === "grok" || /grok/i.test(a.name || ""));
});
if (grokAis.length < 3) fail("need 3 Grok desk AIs");
else pass("grok AIs " + grokAis.length);
if (!grokAis.every(function (a) { return /@grok\.aia$/.test(a.aia || ""); })) fail("desk AIs must use @grok.aia");
else pass("desk AIs @grok.aia");

if (!/Collect stays HOLD/i.test(raw)) fail("Collect stays HOLD");
else pass("Collect HOLD");
if (/auto-?execute|silent send|auto-?ship/i.test(raw)) fail("must not claim auto-execute/ship");
else pass("no auto-execute claims");

const never = (pack.queue && pack.queue.never) || [];
["send", "stop", "pay"].forEach(function (w) {
  if (never.indexOf(w) < 0) fail("queue.never missing " + w);
  else pass("never " + w);
});

const catalog = fs.readFileSync(path.join(root, "api", "_packs.js"), "utf8");
if (!catalog.includes('id: "grok"') || !catalog.includes("packs/grok.json")) fail("_packs.js missing grok");
else pass("catalog lists grok");

const engine = require("../api/_engine");
const face = engine.packFace("grok");
if (!face || face.id !== "grok" || face.family !== "Grok.aia") fail("engine face grok");
else pass("engine face grok");
if (engine.PACKS.indexOf("grok") >= 0) fail("grok must not join PACKS engines");
else pass("grok outside PACKS");
if (engine.detectPack({ pack: "grok", title: "Desk job" }) !== "grok") fail("stamped grok");
else pass("stamped grok");
if (engine.detectPack({ pack: "grok.aia", title: "Queue" }) !== "grok") fail("grok.aia alias");
else pass("grok.aia alias");
if (engine.detectPack({ pack: "meta-grok-build", title: "Job" }) !== "grok") fail("meta-grok-build → grok");
else pass("meta-grok-build aliases to grok");

const packs = require("../api/_packs");
const found = packs.findPack("grok.aia");
if (!found || found.id !== "grok" || found.aia !== "grok.aia") fail("findPack grok.aia");
else pass("findPack grok.aia");

const ship = path.join(root, "ship", "grok", "Grok.aia.v1.0.json");
if (!fs.existsSync(ship)) fail("missing ship/grok/Grok.aia.v1.0.json");
else {
  const j = JSON.parse(fs.readFileSync(ship, "utf8"));
  if (!j.pack || j.pack.aia !== "grok.aia" || !j.pack.grok_included) fail("ship manifest grok.aia");
  else pass("ship Grok.aia manifest");
}

const q = engine.qualifyJob({
  pack: "grok",
  title: "Job — Grok.aia desk run",
  notes: "prepare next step on the queue",
  contactName: "James",
  kind: "job"
}, {
  slug: "grok-desk",
  pack: "grok",
  packName: "Grok.aia",
  packFace: pack.face,
  packQueue: pack.queue,
  rules: pack.rules
});
if (q.pack !== "grok") fail("qualify pack " + q.pack);
else pass("qualify stamps grok");
if (!/Grok\.aia|Collect stays HOLD|DRAFT READY|Nothing sends|draft/i.test(q.draft || "")) fail("draft missing Grok.aia rails voice");
else pass("draft rails voice");

const landing = path.join(root, "grok.html");
if (!fs.existsSync(landing)) fail("missing grok.html landing");
else pass("grok.html landing");
const landingSrc = fs.readFileSync(landing, "utf8");
if (!landingSrc.includes("market.html?pack=grok") || !landingSrc.includes("packs/grok.json")) fail("landing missing market / pack JSON links");
else pass("landing links market + pack JSON");
if (!/#connect|Easy connection|Open Pipes|xAI/i.test(landingSrc)) fail("landing missing easy connection");
else pass("landing easy connection");
if (!/#films|#demo|Run job demo|Play film/i.test(landingSrc)) fail("landing missing films / demo");
else pass("landing films + demo");
if (!/#can-do|#work-it|What you can do|How to work it/i.test(landingSrc)) fail("landing missing what / how sections");
else pass("landing what + how");
if (!/Collect stays HOLD/i.test(landingSrc)) fail("landing missing Collect HOLD");
else pass("landing Collect HOLD");
if (/auto-?ship|Ready to Send|silent send/i.test(landingSrc)) fail("landing must not claim auto-ship");
else pass("landing no auto-ship");

[
  ["market-shop.js", "/grok"],
  ["examples.html", "grok.html"],
  ["vercel.json", "/grok.html"]
].forEach(function (pair) {
  const src = fs.readFileSync(path.join(root, pair[0]), "utf8");
  if (!src.includes(pair[1])) fail(pair[0] + " missing " + pair[1]);
  else pass(pair[0] + " · " + pair[1]);
});

if (failed) {
  console.error(failed + " failure(s)");
  process.exit(1);
}
console.log("check-grok-pack: ok");
