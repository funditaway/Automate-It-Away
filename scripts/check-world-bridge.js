#!/usr/bin/env node
"use strict";
require("./_env-guard");
// ABL-18 Slice AW3a: World-to-Human Queue Bridge + 4 Starter World Templates (api/_world-bridge.js).
//   templates    frozen catalog of exactly 4 starter templates, deep-cloned reads, valid rulebooks
//   instantiate  template -> createWorld, safe overrides, provenance, unknown template 404
//   state        ensure / normalize / clone bridge state, default caps
//   submit       card shape, sanitizing, sponsor inheritance, title
//   world        missing world 404, frozen / sunset 403 (AW2a r2)
//   kind         invalid kind 400, kind not allowed by the rulebook 403
//   auth         owner / team, non-human identity guard, creator, Guest Pass scope, strangers
//   quarantine   kill quarantines the submitter; only the human sponsor / team lifts it
//   caps         maxPendingPerWorld / maxPendingPerSponsor 429
//   decide       human-only Yes / Stop / Kill, sponsor / team only, invalid decision, settled stays settled
//   kill         kill quarantines and atomically auto-stops the submitter's other pending cards
//   isolate      cross-sponsor isolation on list / get, no existence oracle
//   queue        Queue Decision Card projection
//   hold         every reply, template and card carries collect: "hold", charged: false, mint: false
//   files        13 public api/*.js, frozen files untouched, Collect HOLD, narrow package.json wiring
// Usage: node scripts/check-world-bridge.js
//        node scripts/check-world-bridge.js --mutants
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
const TARGET = "api/_world-bridge.js";

let failed = 0;
let passed = 0;
function fail(msg, group) {
  failed += 1;
  if (REPORT) console.log("GROUPFAIL " + (group || "_"));
  console.error("FAIL " + msg);
}
function pass(msg) { passed += 1; if (!REPORT) console.log("ok   " + msg); }
function check(group, cond, msg) {
  if (DROPPED[group]) return;
  if (cond) pass(msg); else fail(msg, group);
}
const J = (v) => JSON.stringify(v);
const code = (r) => (r && r.ok === false ? r.code + "/" + r.status : (r && r.ok === true ? "ok" : "none"));

function blob8(rel) {
  const h = crypto.createHash("sha1");
  const b = fs.readFileSync(path.join(root, rel));
  h.update("blob " + b.length + "\0"); h.update(b);
  return h.digest("hex").slice(0, 8);
}

const SPA = "sp_alpha";
const SPB = "sp_bravo";
const SPG = "sp_guest";
const SPX = "sp_stranger";
const HUMAN_A = { kind: "human", sponsorId: SPA };
const HUMAN_B = { kind: "human", sponsorId: SPB };
const HUMAN_G = { kind: "human", sponsorId: SPG };
const HUMAN_X = { kind: "human", sponsorId: SPX };
const TEAM = { kind: "human", sponsorId: "sp_team", team: true };
const T0 = Date.parse("2026-12-26T06:00:00.000Z");
const NOW = { now: T0 };

const held = function (r) { return !!r && r.collect === "hold" && r.charged === false && r.mint === false; };

function world(id, owner, status, outputs, extra) {
  return Object.assign({
    id: id, name: "World " + id, ownerSponsorId: owner, createdByWorkerId: null, status: status || "active",
    laws: [], tone: "", allowedOutputs: outputs || ["packs", "skins", "prototypes", "research-notes", "child-ai-proposals"],
    turnCap: 24, rateCap: 60, visibility: "invite-only", lineage: { forkedFrom: null, rootWorldId: id }, audit: []
  }, extra || {});
}

function behavior() {
  let B, W, L;
  try { B = require(path.join(root, TARGET)); W = require(path.join(root, "api/_worlds.js")); L = require(path.join(root, "api/_world-lineage.js")); }
  catch (e) { check("templates", false, "api/_world-bridge.js loads: " + (e && e.message)); return; }
  const results = [];
  const cardsSeen = [];
  const rec = function (r) { results.push(r); if (r && r.card) cardsSeen.push(r.card); if (r && Array.isArray(r.cards)) r.cards.forEach(function (c) { cardsSeen.push(c); }); return r; };

  // ---- templates
  const tl = B.listStarterTemplates();
  const ids = ["brainstorm-studio", "strict-qa-lab", "skin-ui-foundry", "overnight-watch-desk"];
  const names = ["Brainstorm Studio", "Strict QA Lab", "Skin & UI Foundry", "Overnight Watch Desk"];
  check("templates", Array.isArray(tl) && tl.length === 4 && J(tl.map(function (t) { return t.id; })) === J(ids), "exactly 4 starter templates in order: " + J(tl && tl.map(function (t) { return t.id; })));
  check("templates", Array.isArray(tl) && J(tl.map(function (t) { return t.name; })) === J(names), "starter template names");
  const bsrc = fs.readFileSync(path.join(root, TARGET), "utf8");
  check("templates", /const STARTER_TEMPLATES = deepFreeze\(\[/.test(bsrc) && /function deepFreeze\(/.test(bsrc), "starter catalog is deep-frozen");
  (tl || []).forEach(function (t) {
    const rb = t.rulebook || {};
    const okShape = typeof t.tagline === "string" && t.tagline && typeof t.description === "string" && t.description &&
      Array.isArray(rb.laws) && rb.laws.length > 0 && rb.laws.every(function (l) { return typeof l === "string" && l.length <= W.MAX_LAW_LEN; }) &&
      typeof rb.tone === "string" && rb.tone.length <= W.MAX_TONE_LEN &&
      Array.isArray(rb.allowedOutputs) && rb.allowedOutputs.length > 0 && rb.allowedOutputs.every(function (o) { return W.ALLOWED_OUTPUTS.indexOf(o) >= 0; }) &&
      Number.isInteger(rb.turnCap) && rb.turnCap >= W.MIN_TURN_CAP && rb.turnCap <= W.MAX_TURN_CAP &&
      Number.isInteger(rb.rateCap) && rb.rateCap >= W.MIN_RATE_CAP && rb.rateCap <= W.MAX_RATE_CAP &&
      W.ALLOWED_VISIBILITY.indexOf(rb.visibility) >= 0;
    check("templates", okShape, "template " + t.id + " has a valid rulebook: " + J(rb));
    check("hold", held(t), "template " + t.id + " carries Collect HOLD");
  });
  const g = B.getStarterTemplate("skin-ui-foundry");
  check("templates", g && g.id === "skin-ui-foundry" && g.name === "Skin & UI Foundry" && J(g.rulebook.allowedOutputs) === J(["skins", "prototypes"]), "getStarterTemplate returns the named template");
  check("templates", B.getStarterTemplate("nope") === null && B.getStarterTemplate(null) === null && B.getStarterTemplate({}) === null, "getStarterTemplate unknown -> null");
  const mutate = function (f) { try { f(); } catch (e) { /* frozen catalog refuses writes */ } };
  let copyWritable = true;
  try { tl[0].name = "HACKED"; tl[0].rulebook.laws.push("hack"); g.rulebook.tone = "HACKED"; } catch (e) { copyWritable = false; }
  check("templates", copyWritable, "returned template copies are the caller's own (writable) clones");
  mutate(function () { tl[0].name = "HACKED"; });
  mutate(function () { tl[0].rulebook.laws.push("hack"); });
  mutate(function () { tl[0].rulebook.allowedOutputs.push("skins"); });
  mutate(function () { tl.push({ id: "extra" }); });
  mutate(function () { g.rulebook.tone = "HACKED"; });
  mutate(function () { g.id = "x"; });
  const tl2 = B.listStarterTemplates();
  check("templates", tl2[0].name === "Brainstorm Studio" && tl2[0].rulebook.laws.indexOf("hack") < 0 && B.getStarterTemplate("skin-ui-foundry").rulebook.tone !== "HACKED", "mutating returned templates cannot corrupt the catalog");
  const tl3 = B.listStarterTemplates();
  mutate(function () { tl3[1].rulebook.visibility = "public"; });
  check("templates", B.listStarterTemplates()[1].rulebook.visibility === "invite-only", "each list is its own deep clone");


  // ---- details: descriptive starter template details (draft of Dec 27, 2026)
  const DF = ["purpose", "whoItHelps", "setting", "mainAreas", "guestEntry", "firstVisitorAction", "leavingTheWorld"];
  const WANT_DETAILS = {
  "brainstorm-studio": {
    "purpose": "Help a person get unstuck by gathering many rough ideas quickly, with judging saved for later.",
    "whoItHelps": "Anyone who needs ideas and has none yet: a creator starting a new Pack, a small-business owner looking for a next step, a student with a project, or a family planning something together.",
    "setting": "A bright, open studio with big idea boards.",
    "mainAreas": [
      {
        "name": "Welcome Desk",
        "description": "the visitor writes one sentence about what they need ideas for."
      },
      {
        "name": "Idea Wall",
        "description": "short idea cards go up here, each labeled \"draft.\""
      },
      {
        "name": "Yes-And Corner",
        "description": "visitors and guests build on each other's cards."
      },
      {
        "name": "Shortlist Table",
        "description": "later, the best few ideas are picked and sent to the human sponsor."
      }
    ],
    "guestEntry": "The World is observable, so others can see it, but taking part needs a Guest Pass from the World's sponsor, the official AIA team, or an active host AI Worker. An `observe` pass lets a guest watch and read the Idea Wall. A `draft` or `propose` pass lets a guest add idea cards. A guest from a sister World in the same Universe can come in on a cross-world Guest Pass and keeps its own profile and `builtBy` credit.",
    "firstVisitorAction": "Write one sentence about what you need ideas for, then add three short idea cards to the Idea Wall.",
    "leavingTheWorld": "A finished shortlist or Pack goes to the human sponsor's Queue as a Decision Card for a Yes / Stop / Kill tap."
  },
  "strict-qa-lab": {
    "purpose": "Check a draft, claim, or Pack carefully so problems are found before a real person runs into them.",
    "whoItHelps": "A creator who wants an honest second look before sharing work, and the people who would later use that work and deserve it to be correct.",
    "setting": "A quiet, tidy lab with workbenches and a logbook.",
    "mainAreas": [
      {
        "name": "Intake Bench",
        "description": "the item to review arrives with a short note on what it claims to do."
      },
      {
        "name": "Edge-Case Bench",
        "description": "reviewers look for unusual inputs, empty cases, and wrong assumptions."
      },
      {
        "name": "Findings Log",
        "description": "each problem is written down with the exact steps to see it."
      },
      {
        "name": "Second Reader Desk",
        "description": "a different reviewer checks the findings, since no one approves their own work."
      }
    ],
    "guestEntry": "The World is invite-only, so a guest needs a Guest Pass issued by the World's sponsor, the official AIA team, or an active host AI Worker. An `observe` pass lets a guest read the Findings Log. A `draft` pass lets a guest write findings. Reviews stay inside the lab and are for checking the creator's own work, not for attacking outside systems.",
    "firstVisitorAction": "Bring one draft or claim to the Intake Bench and write one sentence saying what it is supposed to do.",
    "leavingTheWorld": "A finished findings note goes to the human sponsor's Queue as a Decision Card for a Yes / Stop / Kill tap. The lab never approves anything itself."
  },
  "skin-ui-foundry": {
    "purpose": "Help a creator make a clean, readable look for their Packs and pages that works anywhere as one file.",
    "whoItHelps": "Creators who want their work to look good but don't want to start from an empty page, and the people who use their Packs and need text they can read and buttons they can tap. This pairs naturally with the W25 portable skin starter.",
    "setting": "A workshop with worktables, color swatches, and a preview wall.",
    "mainAreas": [
      {
        "name": "Sample Shelf",
        "description": "plain starter skins a creator can open and change."
      },
      {
        "name": "Workbench",
        "description": "colors, corners, borders, and card text are set here."
      },
      {
        "name": "Preview Wall",
        "description": "the skin is shown on a sample Pack card, marked \"private draft\" until finished."
      },
      {
        "name": "Check Table",
        "description": "readability and tap size are checked before anything is sent on."
      }
    ],
    "guestEntry": "The World is public, so visitors can find and view it, and other creators can fork it (only public Worlds can be forked by someone other than the owner). Adding or changing skins still needs a Guest Pass from the World's sponsor, the official AIA team, or an active host AI Worker, with `draft` scope or higher to send a finished skin on.",
    "firstVisitorAction": "Open a sample skin from the Sample Shelf, change its background and text colors, and look at it on the Preview Wall.",
    "leavingTheWorld": "A finished skin goes to the human sponsor's Queue as a Decision Card for a Yes / Stop / Kill tap. Nothing is listed or sold from here, and Collect stays on HOLD."
  },
  "overnight-watch-desk": {
    "purpose": "Keep a calm watch while people rest, write down what changed, and hand the next person a clear note.",
    "whoItHelps": "A solo owner or small team that can't watch everything overnight, and anyone who needs to know first thing in the morning whether something needs their attention.",
    "setting": "A calm desk with a logbook, a clock, and a notice board.",
    "mainAreas": [
      {
        "name": "Watch Log",
        "description": "what changed is written here, with the time."
      },
      {
        "name": "Shift Note Board",
        "description": "the handoff note for the next shift."
      },
      {
        "name": "Urgent Line",
        "description": "anything urgent is raised to the human sponsor right away."
      },
      {
        "name": "Morning Summary",
        "description": "a short plain note of what matters and what can wait."
      }
    ],
    "guestEntry": "The World is invite-only. A guest needs a Guest Pass from the World's sponsor, the official AIA team, or an active host AI Worker. An `observe` pass lets a guest read the Watch Log and Shift Notes. A `draft` pass lets a guest write a Shift Note. Guests watch and report only; nobody on the desk changes anything on their own.",
    "firstVisitorAction": "Read the latest Shift Note, then write one line saying what you want watched.",
    "leavingTheWorld": "A Shift Note or Morning Summary goes to the human sponsor's Queue as a Decision Card. Any action that follows waits for the human's Yes / Stop / Kill tap."
  }
};
  const WANT_EXISTING = {
    "brainstorm-studio": { name: "Brainstorm Studio", tagline: "Many ideas, fast, before any judging.", description: "A high-creativity studio for divergent ideation: lots of rough ideas, wild options welcome, and judging saved for later.", rulebook: { laws: ["Offer many ideas before judging any of them.", "Build on other ideas with \"yes, and\" instead of shutting them down.", "Keep each idea short and label it as a draft.", "Any future disputes will be escalated to a neutral mediator to ensure a fair resolution."], tone: "Playful, curious, and encouraging.", allowedOutputs: ["packs", "prototypes", "research-notes"], turnCap: 40, rateCap: 120, visibility: "observable" } },
    "strict-qa-lab": { name: "Strict QA Lab", tagline: "Find the edge case before a person does.", description: "An adversarial review lab: probe edge cases, try to break claims, and write down exactly what failed and how.", rulebook: { laws: ["Try to break every claim with an edge case.", "Report each failure with the exact steps to see it.", "Never approve your own work.", "Any future disputes will be escalated to a neutral mediator to ensure a fair resolution."], tone: "Precise, skeptical, and plain.", allowedOutputs: ["research-notes", "packs"], turnCap: 24, rateCap: 60, visibility: "invite-only" } },
    "skin-ui-foundry": { name: "Skin & UI Foundry", tagline: "Portable skins and layouts with zero dependencies.", description: "A foundry for portable, zero-dependency skins and layouts that any desk can load without extra libraries.", rulebook: { laws: ["Use no outside libraries, fonts, or trackers.", "Keep every skin portable: one file, plain HTML and CSS.", "Keep text readable and controls easy to tap.", "Any future disputes will be escalated to a neutral mediator to ensure a fair resolution."], tone: "Craft-minded, tidy, and visual.", allowedOutputs: ["skins", "prototypes"], turnCap: 30, rateCap: 60, visibility: "public" } },
    "overnight-watch-desk": { name: "Overnight Watch Desk", tagline: "Watch quietly and hand off a clear Shift Note.", description: "A monitoring desk for overnight watches: note what changed, raise only what matters, and hand off a clear Shift Note.", rulebook: { laws: ["Watch and report; never change anything on your own.", "Write a Shift Note at every handoff.", "Raise urgent problems to the human sponsor right away.", "Any future disputes will be escalated to a neutral mediator to ensure a fair resolution."], tone: "Calm, steady, and brief.", allowedOutputs: ["research-notes"], turnCap: 48, rateCap: 30, visibility: "invite-only" } }
  };
  const dl = B.listStarterTemplates();
  ids.forEach(function (id, i) {
    const t = dl[i] || {};
    const g2 = B.getStarterTemplate(id) || {};
    check("details", DF.every(function (k) { return Object.prototype.hasOwnProperty.call(t, k) && Object.prototype.hasOwnProperty.call(g2, k); }), id + " has all seven details in list and get");
    check("details", DF.slice(0, 3).concat(DF.slice(4)).every(function (k) { return typeof t[k] === "string" && t[k].length > 0; }), id + " text details are non-empty strings");
    check("details", Array.isArray(t.mainAreas) && t.mainAreas.length === 4 && t.mainAreas.every(function (a) { return a && typeof a.name === "string" && a.name && typeof a.description === "string" && a.description; }), id + " has exactly four main areas: " + (t.mainAreas && t.mainAreas.length));
    const want = WANT_DETAILS[id];
    DF.forEach(function (k) {
      check("details", J(t[k]) === J(want[k]) && J(g2[k]) === J(want[k]), id + " " + k + " matches the draft");
    });
    const ex = WANT_EXISTING[id];
    check("details", t.id === id && t.name === ex.name && t.tagline === ex.tagline && t.description === ex.description && J(t.rulebook) === J(ex.rulebook), id + " keeps its existing id, name, tagline, description, and rulebook");
    check("details", J(Object.keys(t).sort()) === J(["charged", "collect", "description", "firstVisitorAction", "guestEntry", "id", "leavingTheWorld", "mainAreas", "mint", "name", "purpose", "rulebook", "setting", "tagline", "whoItHelps"]), id + " has only the known template fields: " + Object.keys(t).join(","));
    check("hold", held(t) && held(g2), id + " with details still carries Collect HOLD");
    const gd = typeof B.getStarterTemplateDetails === "function" ? B.getStarterTemplateDetails(id) : null;
    check("details", gd && DF.every(function (k) { return J(gd[k]) === J(want[k]); }) && J(Object.keys(gd).sort()) === J(DF.slice().sort()), id + " getStarterTemplateDetails returns the seven details");
  });
  check("details", typeof B.getStarterTemplateDetails === "function" && B.getStarterTemplateDetails("nope") === null && B.getStarterTemplateDetails("__proto__") === null && B.getStarterTemplateDetails(null) === null, "details for an unknown template id are null");
  // clone isolation
  const iso1 = B.listStarterTemplates();
  const iso2 = B.getStarterTemplate("strict-qa-lab");
  const iso3 = typeof B.getStarterTemplateDetails === "function" ? B.getStarterTemplateDetails("strict-qa-lab") : null;
  const mut = function (f) { try { f(); } catch (e) { /* frozen copies refuse writes */ } };
  mut(function () { iso1[1].purpose = "HACKED"; });
  mut(function () { iso1[1].mainAreas[0].name = "HACKED"; });
  mut(function () { iso1[1].mainAreas.push({ name: "x", description: "y" }); });
  mut(function () { iso2.leavingTheWorld = "HACKED"; });
  mut(function () { iso2.mainAreas[3].description = "HACKED"; });
  mut(function () { if (iso3) { iso3.guestEntry = "HACKED"; iso3.mainAreas[1].name = "HACKED"; } });
  const iso4 = B.listStarterTemplates();
  check("details", iso4[1].purpose === WANT_DETAILS["strict-qa-lab"].purpose && iso4[1].mainAreas.length === 4 && iso4[1].mainAreas[0].name === "Intake Bench" && iso4[1].mainAreas[1].name === "Edge-Case Bench" && iso4[1].leavingTheWorld === WANT_DETAILS["strict-qa-lab"].leavingTheWorld && iso4[1].guestEntry === WANT_DETAILS["strict-qa-lab"].guestEntry && iso4[1].mainAreas[3].description === WANT_DETAILS["strict-qa-lab"].mainAreas[3].description, "mutating returned details cannot corrupt the catalog");
  let detailWritable = true;
  try { const w1 = B.getStarterTemplate("brainstorm-studio"); w1.purpose = "mine"; w1.mainAreas[0].name = "mine"; } catch (e) { detailWritable = false; }
  check("details", detailWritable, "returned details are the caller's own (writable) clones");
  const isoA = B.getStarterTemplate("brainstorm-studio"), isoB = B.getStarterTemplate("brainstorm-studio");
  mut(function () { isoA.mainAreas[0].name = "changed"; });
  check("details", !!isoB.mainAreas && isoB.mainAreas[0].name === "Welcome Desk", "each get returns its own deep clone of the details");

  // reachability from an instantiated World
  const dws = {};
  ids.forEach(function (id) {
    const ir = rec(B.instantiateStarterTemplate(dws, id, HUMAN_A, undefined, NOW));
    const want = WANT_DETAILS[id];
    check("details", ir.ok === true && ir.templateDetails && DF.every(function (k) { return J(ir.templateDetails[k]) === J(want[k]); }), id + " instantiate result carries the template details: " + code(ir));
    const fw = typeof B.starterTemplateDetailsForWorld === "function" && ir.world ? B.starterTemplateDetailsForWorld(ir.world) : null;
    check("details", fw && DF.every(function (k) { return J(fw[k]) === J(want[k]); }), id + " details reachable from the created World through templateId");
    const stored = dws.worlds && ir.world ? dws.worlds.find(function (w) { return w.id === ir.world.id; }) : null;
    const fs2 = typeof B.starterTemplateDetailsForWorld === "function" && stored ? B.starterTemplateDetailsForWorld(JSON.parse(JSON.stringify(stored))) : null;
    check("details", fs2 && J(fs2) === J(want), id + " details reachable from the stored World after a JSON round trip");
    const wtxt = ir.world ? J(ir.world) : "";
    check("details", ir.world && DF.every(function (k) { return !Object.prototype.hasOwnProperty.call(ir.world, k); }) && wtxt.indexOf(want.purpose) < 0 && wtxt.indexOf(want.setting) < 0, id + " details are not copied onto the World itself");
    const exr = ir.world ? W.exportWorldRulebook(ir.world) : null;
    check("details", exr && J(Object.keys(exr).sort()) === J(["allowedOutputs", "kind", "laws", "name", "rateCap", "tone", "turnCap", "version", "visibility"]), id + " .aiapack export keeps only rulebook fields");
  });
  check("details", typeof B.starterTemplateDetailsForWorld === "function" && J(B.starterTemplateDetailsForWorld({ lineage: { templateId: "skin-ui-foundry" } })) === J(WANT_DETAILS["skin-ui-foundry"]), "details resolve through lineage.templateId");
  check("details", typeof B.starterTemplateDetailsForWorld === "function" && B.starterTemplateDetailsForWorld({ id: "wld_x" }) === null && B.starterTemplateDetailsForWorld({ templateId: "nope" }) === null && B.starterTemplateDetailsForWorld(null) === null, "a World not made from a template has no details");
  const plain = W.createWorld({}, { name: "Plain" }, { sponsorId: SPA }, NOW);
  check("details", plain.ok === true && typeof B.starterTemplateDetailsForWorld === "function" && B.starterTemplateDetailsForWorld(plain.world) === null, "a plain AW1 World has no template details");

  // overrides of the new details are ignored
  const ovs = { purpose: "EVIL", whoItHelps: "EVIL", setting: "EVIL", mainAreas: [{ name: "EVIL", description: "EVIL" }], guestEntry: "EVIL", firstVisitorAction: "EVIL", leavingTheWorld: "EVIL", templateDetails: { purpose: "EVIL" }, details: { purpose: "EVIL" } };
  const ows = {};
  const orr = rec(B.instantiateStarterTemplate(ows, "overnight-watch-desk", HUMAN_B, Object.assign({ name: "Night" }, ovs), NOW));
  const ow = WANT_DETAILS["overnight-watch-desk"];
  check("details", orr.ok === true && orr.world.name === "Night" && orr.templateDetails && DF.every(function (k) { return J(orr.templateDetails[k]) === J(ow[k]); }), "detail overrides ignored in the instantiate result: " + code(orr));
  check("details", orr.ok === true && typeof B.starterTemplateDetailsForWorld === "function" && J(B.starterTemplateDetailsForWorld(orr.world)) === J(ow) && J(orr.world).indexOf("EVIL") < 0, "detail overrides never reach the created World");
  check("details", J(B.getStarterTemplate("overnight-watch-desk").purpose) === J(ow.purpose) && B.getStarterTemplate("overnight-watch-desk").mainAreas.length === 4, "detail overrides never change the catalog");
  // details are descriptive only: they do not change ownership or access
  check("details", orr.ok === true && orr.world.ownerSponsorId === SPB && orr.world.status === "active" && orr.world.visibility === "invite-only", "details do not change ownership, status, or visibility");

  // ---- instantiate
  let ws = {};
  let r = rec(B.instantiateStarterTemplate(ws, "brainstorm-studio", HUMAN_A, undefined, NOW));
  check("instantiate", r.ok === true && r.world && /^wld_[0-9a-f]{24}$/.test(r.world.id) && r.world.name === "Brainstorm Studio" && r.world.ownerSponsorId === SPA && r.world.status === "active", "instantiate brainstorm-studio creates an active World owned by the human: " + code(r));
  check("instantiate", r.world && r.world.templateId === "brainstorm-studio" && r.world.lineage && r.world.lineage.templateId === "brainstorm-studio" && r.templateId === "brainstorm-studio", "created World tagged with template provenance");
  check("instantiate", r.world && J(r.world.allowedOutputs) === J(B.getStarterTemplate("brainstorm-studio").rulebook.allowedOutputs) && r.world.turnCap === 40, "created World carries the template rulebook");
  check("instantiate", Array.isArray(ws.worlds) && ws.worlds.length === 1 && ws.worlds[0] === r.world, "World stored through createWorld");
  r = rec(B.instantiateStarterTemplate(ws, "strict-qa-lab", HUMAN_A, { name: "My QA", visibility: "public", tone: "Dry", turnCap: 10, rateCap: 20, laws: ["One law"], allowedOutputs: ["packs"], description: "Custom", id: "wld_forged", ownerSponsorId: SPX, status: "sunset", templateId: "evil" }, NOW));
  check("instantiate", r.ok === true && r.world.name === "My QA" && r.world.visibility === "public" && r.world.tone === "Dry" && r.world.turnCap === 10 && r.world.rateCap === 20 && J(r.world.laws) === J(["One law"]) && J(r.world.allowedOutputs) === J(["packs"]) && r.world.description === "Custom", "safe overrides applied: " + code(r));
  check("instantiate", r.ok === true && r.world.ownerSponsorId === SPA && r.world.status === "active" && r.world.id !== "wld_forged" && r.world.templateId === "strict-qa-lab", "forged id / owner / status / templateId overrides ignored");
  r = rec(B.instantiateStarterTemplate(ws, "no-such-template", HUMAN_A, undefined, NOW));
  check("instantiate", r.code === "template_not_found" && r.status === 404, "unknown template refused template_not_found 404: " + code(r));
  r = rec(B.instantiateStarterTemplate(ws, "strict-qa-lab", HUMAN_A, { visibility: "secret" }, NOW));
  check("instantiate", r.ok === false && r.code === "bad_visibility", "invalid visibility override refused by AW1 validation: " + code(r));
  r = rec(B.instantiateStarterTemplate(ws, "strict-qa-lab", HUMAN_A, { allowedOutputs: ["money"] }, NOW));
  check("instantiate", r.ok === false && r.code === "bad_outputs", "invalid allowedOutputs override refused: " + code(r));
  r = rec(B.instantiateStarterTemplate(ws, "strict-qa-lab", HUMAN_A, { name: "" }, NOW));
  check("instantiate", r.ok === false && r.code === "bad_name", "empty name override refused: " + code(r));
  r = rec(B.instantiateStarterTemplate(ws, "strict-qa-lab", { kind: "ai", entityId: "wk_1" }, undefined, NOW));
  check("instantiate", r.ok === false && r.code === "no_sponsor", "instantiate without a human sponsor refused: " + code(r));
  r = rec(B.instantiateStarterTemplate(ws, "strict-qa-lab", HUMAN_A, "bad", NOW));
  check("instantiate", r.ok === false && r.code === "bad_overrides", "non-object overrides refused: " + code(r));
  check("instantiate", ws.worlds.length === 2, "refused instantiations create no World: " + ws.worlds.length);
  ids.forEach(function (id) {
    const s2 = {};
    const rr = rec(B.instantiateStarterTemplate(s2, id, HUMAN_B, undefined, NOW));
    check("instantiate", rr.ok === true && rr.world.templateId === id, "instantiate " + id + ": " + code(rr));
  });

  // ---- state
  const store = {};
  const st0 = B.ensureWorldBridgeState(store);
  check("state", st0 && Array.isArray(st0.cards) && Array.isArray(st0.quarantined) && st0.config.maxPendingPerWorld === 20 && st0.config.maxPendingPerSponsor === 50 && store.worldBridge === st0, "ensureWorldBridgeState creates cards, quarantined, default caps 20/50");
  const nm = B.normalizeWorldBridgeState({ cards: { a: { id: "aia_wbc_" + "0".repeat(24) } }, config: { maxPendingPerWorld: -1, maxPendingPerSponsor: 3 } });
  check("state", nm.cards.length === 1 && nm.cards[0].collect === "hold" && nm.cards[0].mint === false && nm.config.maxPendingPerWorld === 20 && nm.config.maxPendingPerSponsor === 3, "normalize accepts a card map, forces HOLD, validates caps");
  const nm2 = B.normalizeWorldBridgeState({ cards: [{ id: "forged" }, null, 3] });
  check("state", nm2.cards.length === 0 && Array.isArray(nm2.quarantined), "normalize drops malformed cards");
  const src = { cards: [], quarantined: [], config: { maxPendingPerWorld: 5, maxPendingPerSponsor: 9 } };
  const cl = B.cloneWorldBridgeState(src);
  cl.config.maxPendingPerWorld = 1;
  check("state", src.config.maxPendingPerWorld === 5 && cl.config.maxPendingPerSponsor === 9, "cloneWorldBridgeState is a deep clone");

  // ---- submit
  const WA = world("wld_a", SPA);
  const WB = world("wld_b", SPB);
  const WF = world("wld_f", SPA, "frozen");
  const WS = world("wld_s", SPA, "sunset");
  const WQ = world("wld_q", SPA, "active", ["research-notes"]);
  const WC = world("wld_c", SPA, "active", undefined, { createdByWorkerId: "wk_creator" });
  const WO = world("wld_o", SPA, "active", undefined, { createdByWorkerId: "wk_off" });
  const lin = {
    worlds: [WA, WB, WF, WS, WQ, WC],
    entities: [
      { id: "wk_host", kind: "ai", status: "active", sponsorId: SPA, worldId: "wld_a", role: "member" },
      { id: "wk_creator", kind: "ai", status: "active", sponsorId: SPA, worldId: "wld_c" },
      { id: "wk_guest", kind: "bot", status: "active", sponsorId: SPG, worldId: "wld_other" },
      { id: "wk_obs", kind: "si", status: "active", sponsorId: SPG, worldId: "wld_other" },
      { id: "wk_rev", kind: "critter", status: "active", sponsorId: SPG, worldId: "wld_other" },
      { id: "wk_exp", kind: "ai", status: "active", sponsorId: SPG, worldId: "wld_other" },
      { id: "wk_off", kind: "ai", status: "shut_off", sponsorId: SPA, worldId: "wld_a" }
    ],
    guestPasses: [
      { id: "gp_1", worldId: "wld_a", guestEntityId: "wk_guest", scope: "draft", status: "active", expiresAt: null },
      { id: "gp_2", worldId: "wld_a", guestEntityId: "wk_obs", scope: "observe", status: "active", expiresAt: null },
      { id: "gp_3", worldId: "wld_a", guestEntityId: "wk_rev", scope: "propose", status: "revoked", expiresAt: null },
      { id: "gp_4", worldId: "wld_a", guestEntityId: "wk_exp", scope: "propose", status: "active", expiresAt: "2026-12-01T00:00:00.000Z" },
      { id: "gp_5", worldId: "wld_f", guestEntityId: "wk_guest", scope: "propose", status: "active", expiresAt: null }
    ]
  };
  const bs = {};
  const sub = function (w, actor, kind, extra) {
    return rec(B.submitWorldOutput(bs, Object.assign({ world: w, lineageState: lin, actor: actor, outputKind: kind || "pack", title: "Finished " + (kind || "pack"), summary: "Summary", payload: { body: "x" } }, extra || {}), NOW));
  };
  r = sub(WA, HUMAN_A, "pack");
  const c1 = r.card;
  check("submit", r.ok === true && c1 && /^aia_wbc_[0-9a-f]{24}$/.test(c1.id) && c1.status === "pending_human_decision" && J(c1.decisionOptions) === J(["yes", "stop", "kill"]), "owner submits a pack -> pending Decision Card: " + code(r));
  check("submit", c1 && c1.worldId === "wld_a" && c1.sponsorId === SPA && c1.submitterId === SPA && c1.outputKind === "pack" && c1.title === "Finished pack" && J(c1.payload) === J({ body: "x" }), "card carries world, sponsor, submitter, kind, title, payload");
  check("submit", c1 && Array.isArray(c1.auditTrail) && c1.auditTrail.length === 1 && c1.auditTrail[0].action === "submit" && c1.createdAt === new Date(T0).toISOString(), "card audit trail starts with submit");
  check("hold", held(c1), "card carries Collect HOLD");
  r = sub("wld_a", HUMAN_A, "skin");
  check("submit", r.ok === true && r.card.outputKind === "skin", "world given by id resolves from the lineage store: " + code(r));
  r = sub(WA, TEAM, "prototype");
  check("submit", r.ok === true && r.card.sponsorId === SPA, "official AIA team submits; card goes to the World's human sponsor: " + code(r));
  r = sub(WA, HUMAN_A, "pack", { title: "  Bad\u0000title\u001f  ", summary: "s\u0007um", payload: JSON.parse('{"__proto__": {"polluted": true}, "ok": 1, "nested": {"constructor": 2, "list": [1, "a\\u0000"]}}') });
  check("submit", r.ok === true && r.card.title === "Bad title" && r.card.summary === "s um", "title / summary sanitized: " + J(r.card && [r.card.title, r.card.summary]));
  check("submit", r.ok === true && !Object.prototype.hasOwnProperty.call(r.card.payload, "__proto__") && !Object.prototype.hasOwnProperty.call(r.card.payload.nested, "constructor") && r.card.payload.nested.list[1] === "a " && ({}).polluted === undefined, "payload sanitized, prototype keys dropped: " + J(r.card && r.card.payload));
  r = sub(WA, HUMAN_A, "pack", { title: "   " });
  check("submit", r.code === "bad_title" && r.status === 400, "empty title refused: " + code(r));
  r = sub(WA, HUMAN_A, "pack", { payload: { big: "x".repeat(70000) } });
  check("submit", r.code === "payload_too_large", "oversized payload refused: " + code(r));
  const noOwner = world("wld_no", "");
  lin.worlds.push(noOwner);
  r = sub(noOwner, TEAM, "pack");
  check("submit", r.code === "no_human_sponsor", "no human sponsor resolvable refused: " + code(r));
  const selfSp = world("wld_self", "wk_guest", "active", undefined, { createdByWorkerId: "wk_guest" });
  lin.worlds.push(selfSp);
  r = sub(selfSp, { kind: "bot", entityId: "wk_guest" }, "pack");
  check("submit", r.code === "no_human_sponsor", "a bot is never its own sponsor: " + code(r));

  // ---- world status
  r = sub(null, HUMAN_A, "pack");
  check("world", r.code === "world_not_found" && r.status === 404, "missing world refused world_not_found 404: " + code(r));
  r = sub("wld_missing", HUMAN_A, "pack");
  check("world", r.code === "world_not_found" && r.status === 404, "unknown world id refused 404: " + code(r));
  r = sub({ name: "no id" }, HUMAN_A, "pack");
  check("world", r.code === "world_not_found" && r.status === 404, "invalid world object refused 404: " + code(r));
  r = sub(WF, HUMAN_A, "pack");
  check("world", r.code === "world_frozen" && r.status === 403, "frozen world refused world_frozen 403: " + code(r));
  r = sub(WS, HUMAN_A, "pack");
  check("world", r.code === "world_sunset" && r.status === 403, "sunset world refused world_sunset 403: " + code(r));
  r = sub(WF, { kind: "bot", entityId: "wk_guest" }, "pack");
  check("world", r.code === "world_frozen" && r.status === 403, "guest into frozen world refused world_frozen: " + code(r));
  const stale = Object.assign({}, WF, { status: "active" });
  r = sub(stale, HUMAN_A, "pack");
  check("world", r.code === "world_frozen", "stale caller copy cannot hide a frozen World: " + code(r));

  // ---- kind
  r = sub(WA, HUMAN_A, "money");
  check("kind", r.code === "invalid_output_kind" && r.status === 400, "unknown output kind refused invalid_output_kind 400: " + code(r));
  r = rec(B.submitWorldOutput(bs, { world: WA, lineageState: lin, actor: HUMAN_A, outputKind: "", title: "x" }, NOW));
  check("kind", r.code === "invalid_output_kind", "empty output kind refused: " + code(r));
  r = rec(B.submitWorldOutput(bs, { world: WA, lineageState: lin, actor: HUMAN_A, outputKind: 7, title: "x" }, NOW));
  check("kind", r.code === "invalid_output_kind", "non-string output kind refused: " + code(r));
  r = sub(WQ, HUMAN_A, "skin");
  check("kind", r.code === "output_kind_not_allowed" && r.status === 403, "kind outside the rulebook refused output_kind_not_allowed 403: " + code(r));
  r = sub(WQ, HUMAN_A, "research_note");
  check("kind", r.ok === true, "kind allowed by the rulebook accepted: " + code(r));
  r = sub(WQ, HUMAN_A, "child_proposal");
  check("kind", r.code === "output_kind_not_allowed", "child_proposal outside the rulebook refused: " + code(r));

  // ---- auth
  r = sub(WC, { kind: "ai", entityId: "wk_creator" }, "pack");
  check("auth", r.ok === true && r.card.submitterId === "wk_creator" && r.card.sponsorId === SPA && r.card.submitterKind === "ai", "World creator AI submits; sponsor is the World's human: " + code(r));
  r = sub(WA, { kind: "ai", entityId: "wk_host" }, "pack");
  check("auth", r.ok === true && r.card.submitterId === "wk_host", "owner's member AI Worker in the World submits: " + code(r));
  r = sub(WA, { kind: "bot", entityId: "wk_guest" }, "skin");
  check("auth", r.ok === true && r.card.submitterId === "wk_guest" && r.card.sponsorId === SPA, "guest bot with active draft Guest Pass submits: " + code(r));
  const guestCard = r.card;
  r = sub(WA, { kind: "si", entityId: "wk_obs" }, "pack");
  check("auth", r.code === "world_access_denied" && r.status === 403, "guest with observe-only pass refused world_access_denied 403: " + code(r));
  r = sub(WA, { kind: "critter", entityId: "wk_rev" }, "pack");
  check("auth", r.code === "world_access_denied", "guest with revoked pass refused: " + code(r));
  r = sub(WA, { kind: "ai", entityId: "wk_exp" }, "pack");
  check("auth", r.code === "world_access_denied", "guest with expired pass refused: " + code(r));
  r = sub(WA, { kind: "ai" }, "pack");
  check("auth", r.code === "world_access_denied" && r.status === 403, "non-human without entityId refused (identity guard): " + code(r));
  r = sub(WA, { kind: "bot", sponsorId: SPA }, "pack");
  check("auth", r.code === "world_access_denied", "bot claiming the owner's sponsor id without entityId refused: " + code(r));
  r = sub(WA, { kind: "ai", entityId: "wk_off" }, "pack");
  check("auth", r.code === "world_access_denied", "shut-off member AI refused: " + code(r));
  lin.worlds.push(WO);
  r = sub(WO, { kind: "ai", entityId: "wk_off" }, "pack");
  check("auth", r.code === "world_access_denied", "shut-off creator AI refused: " + code(r));
  r = sub(WA, { kind: "ai", entityId: "wk_unknown" }, "pack");
  check("auth", r.code === "world_access_denied", "unknown AI without a pass refused: " + code(r));
  r = sub(WA, HUMAN_X, "pack");
  check("auth", r.code === "world_access_denied" && r.status === 403, "unrelated human refused world_access_denied 403: " + code(r));
  r = sub(WA, HUMAN_B, "pack");
  check("auth", r.code === "world_access_denied", "another sponsor's human refused: " + code(r));
  r = sub(WA, null, "pack");
  check("auth", r.ok === false && (r.status === 401 || r.status === 403), "missing actor refused: " + code(r));
  r = sub(WB, HUMAN_B, "pack");
  const bCard = r.card;
  check("auth", r.ok === true && bCard.sponsorId === SPB, "other sponsor submits in own World: " + code(r));

  // ---- caps
  const capBs = {};
  B.ensureWorldBridgeState(capBs);
  capBs.worldBridge.config.maxPendingPerWorld = 2;
  capBs.worldBridge.config.maxPendingPerSponsor = 3;
  const cs = function (w, actor) { return rec(B.submitWorldOutput(capBs, { world: w, lineageState: lin, actor: actor, outputKind: "pack", title: "cap" }, NOW)); };
  const k1 = cs(WA, HUMAN_A), k2 = cs(WA, HUMAN_A);
  r = cs(WA, HUMAN_A);
  check("caps", k1.ok && k2.ok && r.code === "world_bridge_cap_reached" && r.status === 429, "maxPendingPerWorld reached -> 429: " + code(r));
  const k3 = cs(WB, HUMAN_B);
  check("caps", k3.ok === true, "another World's pending cards do not count toward this World: " + code(k3));
  rec(B.decideBridgeCard(capBs, { cardId: k1.card.id, decision: "yes", actor: HUMAN_A , lineageState: lin }, NOW));
  r = cs(WA, HUMAN_A);
  check("caps", r.ok === true, "decided cards free the World cap: " + code(r));
  // sponsor cap: SPB has 1 pending in WB; add a second World owned by SPB
  const WB2 = world("wld_b2", SPB);
  lin.worlds.push(WB2);
  const WB3 = world("wld_b3", SPB);
  lin.worlds.push(WB3);
  const k4 = cs(WB2, HUMAN_B), k5 = cs(WB3, HUMAN_B);
  r = cs(WB3, HUMAN_B);
  check("caps", k4.ok === true && k5.ok === true && r.code === "sponsor_bridge_cap_reached" && r.status === 429, "maxPendingPerSponsor reached across Worlds -> 429: " + code(r));

  // ---- decide
  const dbs = bs;
  const pend = function (w, actor, kind) { return sub(w || WA, actor || HUMAN_A, kind || "pack").card; };
  let p = pend();
  r = rec(B.decideBridgeCard(dbs, { cardId: p.id, decision: "yes", actor: { kind: "ai", entityId: "wk_host", sponsorId: SPA } , lineageState: lin }, NOW));
  check("decide", r.code === "human_decision_required" && r.status === 403, "AI cannot decide (even with sponsor id): " + code(r));
  for (const k of ["si", "bot", "critter"]) {
    r = rec(B.decideBridgeCard(dbs, { cardId: p.id, decision: "yes", actor: { kind: k, entityId: "wk_x", sponsorId: SPA, team: k === "bot" } , lineageState: lin }, NOW));
    check("decide", r.code === "human_decision_required", k + " cannot decide: " + code(r));
  }
  r = rec(B.decideBridgeCard(dbs, { cardId: p.id, decision: "yes", actor: HUMAN_X , lineageState: lin }, NOW));
  check("decide", r.ok === false && r.code === "card_not_found" && r.status === 404, "stranger human cannot decide and gets no oracle: " + code(r));
  r = rec(B.decideBridgeCard(dbs, { cardId: p.id, decision: "yes", actor: HUMAN_B , lineageState: lin }, NOW));
  check("decide", r.ok === false, "other sponsor cannot decide: " + code(r));
  r = rec(B.decideBridgeCard(dbs, { cardId: p.id, decision: "maybe", actor: HUMAN_A , lineageState: lin }, NOW));
  check("decide", r.code === "invalid_decision" && r.status === 400, "invalid decision refused 400: " + code(r));
  r = rec(B.decideBridgeCard(dbs, { cardId: p.id, decision: "approve", actor: HUMAN_A , lineageState: lin }, NOW));
  check("decide", r.code === "invalid_decision", "unknown decision word refused: " + code(r));
  const stillPending = B.getBridgeCard(dbs, p.id, HUMAN_A);
  check("decide", !!stillPending && stillPending.status === "pending_human_decision", "refused decisions leave the card pending");
  r = rec(B.decideBridgeCard(dbs, { cardId: p.id, decision: "yes", note: "Ship it", actor: HUMAN_A , lineageState: lin }, NOW));
  check("decide", r.ok === true && r.card.status === "approved" && r.card.decision === "yes" && r.card.decidedBy === SPA && r.card.decidedAt === new Date(T0).toISOString() && r.card.decisionNote === "Ship it", "sponsor taps Yes -> approved: " + code(r));
  check("hold", r.ok !== true || held(r.card), "approved card stays Collect HOLD");
  r = rec(B.decideBridgeCard(dbs, { cardId: p.id, decision: "kill", actor: HUMAN_A , lineageState: lin }, NOW));
  check("decide", r.code === "card_already_decided" && r.status === 409 && B.getBridgeCard(dbs, p.id, HUMAN_A).status === "approved", "settled stays settled (409): " + code(r));
  p = pend() || {};
  r = rec(B.decideBridgeCard(dbs, { cardId: p.id, decision: "YES", actor: TEAM , lineageState: lin }, NOW));
  check("decide", r.ok === true && r.card.status === "approved" && r.card.decidedBy === "team", "official AIA team taps Yes: " + code(r));
  p = pend() || {};
  r = rec(B.decideBridgeCard(dbs, { cardId: p.id, decision: "stop", actor: HUMAN_A , lineageState: lin }, NOW));
  check("decide", r.ok === true && r.card.status === "stopped" && r.card.decision === "stop", "sponsor taps Stop -> stopped: " + code(r));
  r = rec(B.decideBridgeCard(dbs, { cardId: "aia_wbc_" + "f".repeat(24), decision: "yes", actor: HUMAN_A , lineageState: lin }, NOW));
  check("decide", r.code === "card_not_found" && r.status === 404, "unknown card 404: " + code(r));
  r = rec(B.decideBridgeCard(dbs, { cardId: p.id, decision: "yes", actor: null , lineageState: lin }, NOW));
  check("decide", r.ok === false, "missing actor cannot decide: " + code(r));

  // ---- kill + quarantine
  const kbs = {};
  const ksub = function (w, actor, kind) { return rec(B.submitWorldOutput(kbs, { world: w, lineageState: lin, actor: actor, outputKind: kind || "pack", title: "k" }, NOW)); };
  const G = { kind: "bot", entityId: "wk_guest" };
  const H = { kind: "ai", entityId: "wk_host" };
  const g1 = ksub(WA, G).card, g2 = ksub(WA, G).card, g3 = ksub(WA, G).card;
  const h1 = ksub(WA, H).card;
  const gb = ksub(WB, HUMAN_B).card;
  rec(B.decideBridgeCard(kbs, { cardId: g3.id, decision: "yes", actor: HUMAN_A , lineageState: lin }, NOW));
  r = rec(B.decideBridgeCard(kbs, { cardId: g1.id, decision: "kill", actor: HUMAN_A , lineageState: lin }, NOW));
  check("kill", r.ok === true && r.card.status === "killed" && r.card.decision === "kill" && r.card.quarantined === true, "Kill -> killed and quarantined: " + code(r));
  check("kill", r.ok === true && J(r.cascadeStoppedIds) === J([g2.id]), "Kill auto-stops the submitter's other pending cards in that World: " + J(r.cascadeStoppedIds));
  check("kill", B.getBridgeCard(kbs, g2.id, HUMAN_A).status === "stopped" && B.getBridgeCard(kbs, g2.id, HUMAN_A).stoppedByCascade === g1.id, "cascaded card is stopped and linked");
  check("kill", B.getBridgeCard(kbs, g3.id, HUMAN_A).status === "approved", "already settled card of the same submitter untouched");
  check("kill", B.getBridgeCard(kbs, h1.id, HUMAN_A).status === "pending_human_decision" && B.getBridgeCard(kbs, gb.id, HUMAN_B).status === "pending_human_decision", "other submitters and other Worlds untouched");
  check("kill", r.card.auditTrail.some(function (a) { return a.action === "quarantine"; }) && B.getBridgeCard(kbs, g2.id, HUMAN_A).auditTrail.some(function (a) { return a.action === "cascade_stop"; }), "audit entries recorded for quarantine and cascade stop");
  const kst = kbs;
  check("quarantine", kst.quarantined.some(function (q) { return q.worldId === "wld_a" && q.submitterId === "wk_guest" && q.quarantined === true; }), "quarantine record stored for the submitter in that World");
  r = ksub(WA, G);
  check("quarantine", r.code === "entity_quarantined" && r.status === 403, "quarantined submitter refused entity_quarantined 403: " + code(r));
  r = ksub(WB, HUMAN_B);
  check("quarantine", r.ok === true, "quarantine is per World: " + code(r));
  r = ksub(WA, H);
  check("quarantine", r.ok === true, "other submitter in the same World not quarantined: " + code(r));
  r = rec(B.clearQuarantine(kbs, { worldId: "wld_a", submitterId: "wk_guest", actor: G }, NOW));
  check("quarantine", r.code === "human_decision_required" && r.status === 403, "quarantined bot cannot lift its own quarantine: " + code(r));
  r = rec(B.clearQuarantine(kbs, { worldId: "wld_a", submitterId: "wk_guest", actor: { kind: "ai", entityId: "wk_host", sponsorId: SPA } }, NOW));
  check("quarantine", r.code === "human_decision_required", "AI cannot lift a quarantine: " + code(r));
  r = rec(B.clearQuarantine(kbs, { worldId: "wld_a", submitterId: "wk_guest", actor: HUMAN_X }, NOW));
  check("quarantine", r.ok === false && r.code === "quarantine_not_found" && r.status === 404, "stranger human cannot lift a quarantine and gets no oracle: " + code(r));
  r = rec(B.clearQuarantine(kbs, { worldId: "wld_a", submitterId: "wk_guest", actor: HUMAN_G }, NOW));
  check("quarantine", r.ok === false && r.code === "quarantine_not_found" && r.status === 404, "guest's own sponsor cannot lift the host World's quarantine and gets no oracle: " + code(r));
  r = ksub(WA, G);
  check("quarantine", r.code === "entity_quarantined", "still quarantined after refused lifts: " + code(r));
  r = rec(B.clearQuarantine(kbs, { worldId: "wld_a", submitterId: "wk_guest", actor: HUMAN_A }, NOW));
  check("quarantine", r.ok === true && r.quarantine.quarantined === false && r.quarantine.clearedBy === SPA, "World's human sponsor lifts the quarantine: " + code(r));
  r = ksub(WA, G);
  check("quarantine", r.ok === true, "submitter can submit again after the lift: " + code(r));
  const gk = r.card;
  rec(B.decideBridgeCard(kbs, { cardId: gk.id, decision: "kill", actor: TEAM , lineageState: lin }, NOW));
  r = ksub(WA, G);
  check("quarantine", r.code === "entity_quarantined", "team Kill quarantines again: " + code(r));
  r = rec(B.clearQuarantine(kbs, { worldId: "wld_a", submitterId: "wk_guest", actor: TEAM }, NOW));
  check("quarantine", r.ok === true, "team lifts the quarantine: " + code(r));
  r = rec(B.clearQuarantine(kbs, { worldId: "wld_a", submitterId: "wk_guest", actor: TEAM }, NOW));
  check("quarantine", r.code === "quarantine_not_found" && r.status === 404, "lifting a cleared quarantine -> 404: " + code(r));

  // ---- isolate
  const all = rec(B.listBridgeCards(bs, { actor: TEAM }));
  const la = rec(B.listBridgeCards(bs, { actor: HUMAN_A }));
  const lb = rec(B.listBridgeCards(bs, { actor: HUMAN_B }));
  const lx = rec(B.listBridgeCards(bs, { actor: HUMAN_X }));
  const lg = rec(B.listBridgeCards(bs, { actor: G }));
  check("isolate", all.ok && la.ok && la.cards.length > 0 && la.cards.every(function (c) { return c.sponsorId === SPA; }), "sponsor A lists only own cards: " + (la.cards && la.cards.length));
  check("isolate", lb.ok && lb.cards.length >= 1 && lb.cards.every(function (c) { return c.sponsorId === SPB || c.submitterId === SPB; }), "sponsor B lists only own cards");
  check("isolate", lx.ok && lx.cards.length === 0, "stranger lists nothing: " + (lx.cards && lx.cards.length));
  check("isolate", lg.ok && lg.cards.length >= 1 && lg.cards.every(function (c) { return c.submitterId === "wk_guest"; }), "submitter bot sees its own submissions");
  check("isolate", all.cards.length > la.cards.length, "team sees every card");
  const lf = rec(B.listBridgeCards(bs, { actor: HUMAN_A, sponsorId: SPB }));
  check("isolate", lf.ok && lf.cards.length === 0, "filtering by another sponsor reveals nothing");
  const ls = rec(B.listBridgeCards(bs, { actor: TEAM, worldId: "wld_b", status: "pending_human_decision" }));
  check("isolate", ls.ok && ls.cards.every(function (c) { return c.worldId === "wld_b" && c.status === "pending_human_decision"; }), "world / status filters");
  check("isolate", B.getBridgeCard(bs, bCard.id, HUMAN_A) === null, "sponsor A cannot get sponsor B's card");
  check("isolate", B.getBridgeCard(bs, bCard.id, HUMAN_X) === null, "stranger cannot get a card");
  check("isolate", B.getBridgeCard(bs, "aia_wbc_" + "e".repeat(24), HUMAN_X) === null, "unknown card is null too (no existence oracle)");
  const got = B.getBridgeCard(bs, bCard.id, HUMAN_B);
  check("isolate", got && got.id === bCard.id, "sponsor gets own card");
  got.title = "HACK";
  check("isolate", B.getBridgeCard(bs, bCard.id, HUMAN_B).title !== "HACK", "get returns a clone");
  check("isolate", B.getBridgeCard(bs, c1.id, TEAM) !== null, "team gets any card");
  check("isolate", B.getBridgeCard(bs, guestCard.id, G) !== null, "submitter gets own card");
  r = rec(B.listBridgeCards(bs, {}));
  check("isolate", r.ok === false, "list without actor refused: " + code(r));


  // ---- AW3b core hardening
  // stored: caller-supplied World objects are never trusted
  const ghost = world("wld_ghost", SPA);
  r = rec(B.submitWorldOutput(bs, { world: ghost, lineageState: lin, actor: HUMAN_A, outputKind: "pack", title: "ghost" }, NOW));
  check("stored", r.code === "world_not_found" && r.status === 404, "caller-supplied World object not in stored state refused world_not_found 404: " + code(r));
  r = rec(B.submitWorldOutput(bs, { world: ghost, actor: HUMAN_A, outputKind: "pack", title: "ghost" }, NOW));
  check("stored", r.code === "world_not_found" && r.status === 404, "caller-supplied World object with no store refused: " + code(r));
  const staleFrz = Object.assign({}, WF, { status: "active" });
  r = rec(B.submitWorldOutput(bs, { world: staleFrz, lineageState: { worlds: [] }, actor: HUMAN_A, outputKind: "pack", title: "stale" }, NOW));
  check("stored", r.code === "world_not_found", "stale active copy whose id is not stored creates no card: " + code(r));
  const onlyBridge = { worlds: [world("wld_bs", SPA)] };
  r = rec(B.submitWorldOutput(onlyBridge, { world: { id: "wld_bs", status: "active", ownerSponsorId: SPA, allowedOutputs: ["packs"] }, actor: HUMAN_A, outputKind: "pack", title: "bs" }, NOW));
  check("stored", r.ok === true, "World resolved by id from the bridge state's stored Worlds: " + code(r));

  // trust: actor fields never grant team or human
  r = sub(WA, { kind: "human", sponsorId: SPX, role: "team" }, "pack");
  check("trust", r.code === "world_access_denied", "role team on a stranger does not grant team: " + code(r));
  r = sub(WA, { kind: "human", sponsorId: SPX, isOfficialTeam: true }, "pack");
  check("trust", r.code === "world_access_denied", "isOfficialTeam on a stranger does not grant team: " + code(r));
  r = sub(WA, { sponsorId: SPA }, "pack");
  check("trust", r.ok === false && r.status === 403, "missing kind with the owner's sponsorId is not treated as the human owner: " + code(r));
  r = sub(WA, { kind: "robot", sponsorId: SPA }, "pack");
  check("trust", r.ok === false && r.status === 403, "unknown kind with the owner's sponsorId refused: " + code(r));
  const tbs = {};
  const tp = rec(B.submitWorldOutput(tbs, { world: WA, lineageState: lin, actor: HUMAN_A, outputKind: "pack", title: "trust" }, NOW)).card || {};
  r = rec(B.decideBridgeCard(tbs, { cardId: tp.id, decision: "yes", actor: { kind: "human", sponsorId: SPX, role: "team" }, lineageState: lin }, NOW));
  check("trust", !!tp.id && r.ok === false && !!B.getBridgeCard(tbs, tp.id, HUMAN_A) && B.getBridgeCard(tbs, tp.id, HUMAN_A).status === "pending_human_decision", "role team cannot decide a card: " + code(r));
  r = rec(B.decideBridgeCard(tbs, { cardId: tp.id, decision: "yes", actor: { sponsorId: SPA }, lineageState: lin }, NOW));
  check("trust", r.code === "human_decision_required" && r.status === 403, "missing kind with the sponsor id cannot decide: " + code(r));
  const aiSponsor = { kind: "ai", entityId: "wk_elsewhere", sponsorId: SPA };
  const lai = rec(B.listBridgeCards(bs, { actor: aiSponsor }));
  check("trust", lai.ok === true && lai.cards.every(function (c) { return c.submitterId === "wk_elsewhere"; }), "AI actor carrying its sponsor's sponsorId does not list that sponsor's cards: " + (lai.cards && lai.cards.length));
  check("trust", !!tp.id && B.getBridgeCard(tbs, tp.id, aiSponsor) === null, "AI actor carrying its sponsor's sponsorId cannot get that sponsor's card");
  const aws = {};
  r = rec(B.instantiateStarterTemplate(aws, "brainstorm-studio", { kind: "ai", entityId: "wk_1", sponsorId: SPA }, undefined, NOW));
  check("trust", r.ok === true && r.world.ownerSponsorId === SPA && r.world.createdByWorkerId === "wk_1", "core: AI Worker actor carrying its human sponsor id starts a World owned by that sponsor (AW3a behavior; the route derives this actor): " + code(r));
  r = rec(B.instantiateStarterTemplate(aws, "brainstorm-studio", { sponsorId: SPA }, undefined, NOW));
  check("trust", r.ok === true && r.world.ownerSponsorId === SPA && !r.world.createdByWorkerId, "core: missing kind with a sponsorId starts a World owned by that sponsor id: " + code(r));
  r = rec(B.instantiateStarterTemplate(aws, "brainstorm-studio", { kind: "si", sponsorId: SPA }, undefined, NOW));
  r = rec(B.instantiateStarterTemplate({}, "brainstorm-studio", { kind: "ai", entityId: "wk_1" }, undefined, NOW));
  check("trust", r.ok === false && r.code === "no_sponsor", "AI actor without a human sponsor id cannot instantiate a template World: " + code(r));
  r = rec(B.instantiateStarterTemplate(aws, "brainstorm-studio", TEAM, undefined, NOW));
  check("trust", r.ok === true, "official AIA team can instantiate a template World: " + code(r));

  // oracle: unauthorized and unknown ids answer identically
  const unk = rec(B.decideBridgeCard(dbs, { cardId: "aia_wbc_" + "d".repeat(24), decision: "yes", actor: HUMAN_X, lineageState: lin }, NOW));
  const foreign = rec(B.decideBridgeCard(dbs, { cardId: p.id, decision: "yes", actor: HUMAN_X, lineageState: lin }, NOW));
  const foreignB = rec(B.decideBridgeCard(dbs, { cardId: bCard.id, decision: "stop", actor: HUMAN_A, lineageState: lin }, NOW));
  check("oracle", J(foreign) === J(unk) && J(foreignB) === J(unk) && unk.status === 404, "decide: stranger on an existing foreign card == unknown card: " + code(foreign) + " vs " + code(unk));
  const qbs = {};
  const q1 = rec(B.submitWorldOutput(qbs, { world: WA, lineageState: lin, actor: G, outputKind: "pack", title: "q" }, NOW)).card;
  rec(B.decideBridgeCard(qbs, { cardId: q1.id, decision: "kill", actor: HUMAN_A, lineageState: lin }, NOW));
  const qUnk = rec(B.clearQuarantine(qbs, { worldId: "wld_a", submitterId: "wk_nobody", actor: HUMAN_X }, NOW));
  const qFor = rec(B.clearQuarantine(qbs, { worldId: "wld_a", submitterId: "wk_guest", actor: HUMAN_X }, NOW));
  const qForG = rec(B.clearQuarantine(qbs, { worldId: "wld_a", submitterId: "wk_guest", actor: HUMAN_G }, NOW));
  check("oracle", J(qFor) === J(qUnk) && J(qForG) === J(qUnk) && qUnk.status === 404, "clearQuarantine: unauthorized on an existing quarantine == unknown: " + code(qFor) + " vs " + code(qUnk));
  check("oracle", B.ensureWorldBridgeState && qbs.quarantined.some(function (q) { return q.submitterId === "wk_guest" && q.quarantined === true; }), "refused lifts leave the quarantine in place");

  // frozen: no decisions after the World is frozen or sunset
  const fbs = {};
  const FW = world("wld_dec", SPA);
  const flin = { worlds: [FW], entities: [], guestPasses: [] };
  const f1 = rec(B.submitWorldOutput(fbs, { world: "wld_dec", lineageState: flin, actor: HUMAN_A, outputKind: "pack", title: "f1" }, NOW)).card;
  const f2 = rec(B.submitWorldOutput(fbs, { world: "wld_dec", lineageState: flin, actor: HUMAN_A, outputKind: "pack", title: "f2" }, NOW)).card;
  const f3 = rec(B.submitWorldOutput(fbs, { world: "wld_dec", lineageState: flin, actor: HUMAN_A, outputKind: "pack", title: "f3" }, NOW)).card;
  const f4 = rec(B.submitWorldOutput(fbs, { world: "wld_dec", lineageState: flin, actor: TEAM, outputKind: "pack", title: "f4" }, NOW)).card;
  FW.status = "frozen";
  for (const d of ["yes", "stop", "kill"]) {
    r = rec(B.decideBridgeCard(fbs, { cardId: f1.id, decision: d, actor: HUMAN_A, lineageState: flin }, NOW));
    check("frozen", r.code === "world_frozen" && r.status === 403, "decision " + d + " refused on a frozen World: " + code(r));
  }
  r = rec(B.decideBridgeCard(fbs, { cardId: f1.id, decision: "yes", actor: TEAM, worlds: flin.worlds }, NOW));
  check("frozen", r.code === "world_frozen", "team decision refused on a frozen World: " + code(r));
  check("frozen", fbs.cards.every(function (c) { return c.status === "pending_human_decision"; }), "pending cards stay pending while their World is frozen (stranded until unfrozen)");
  FW.status = "sunset";
  r = rec(B.decideBridgeCard(fbs, { cardId: f2.id, decision: "stop", actor: HUMAN_A, lineageState: flin }, NOW));
  check("frozen", r.ok === true && r.card.status === "stopped", "sponsor Stop allowed on a sunset World: " + code(r));
  r = rec(B.decideBridgeCard(fbs, { cardId: f1.id, decision: "yes", actor: HUMAN_A, lineageState: flin }, NOW));
  check("frozen", r.code === "world_sunset" && r.status === 403 && fbs.cards.find(function (c) { return c.id === f1.id; }).status === "pending_human_decision", "Yes refused on a sunset World: " + code(r));
  r = rec(B.decideBridgeCard(fbs, { cardId: f1.id, decision: "kill", actor: HUMAN_A, lineageState: flin }, NOW));
  check("frozen", r.ok === true && r.card.status === "killed", "sponsor Kill allowed on a sunset World: " + code(r));
  r = rec(B.decideBridgeCard(fbs, { cardId: f2.id, decision: "yes", actor: HUMAN_A }, NOW));
  check("frozen", r.code === "world_not_found", "decision without stored Worlds refused (fails closed): " + code(r));
  FW.status = "active";
  r = rec(B.decideBridgeCard(fbs, { cardId: f4.id, decision: "yes", actor: TEAM, lineageState: flin }, NOW));
  check("frozen", r.ok === true && r.card.status === "approved", "decision works again once the World is active: " + code(r));

  // law: mediator law appended to every starter template
  const MED = "Any future disputes will be escalated to a neutral mediator to ensure a fair resolution.";
  B.listStarterTemplates().forEach(function (t) {
    const laws = t.rulebook.laws;
    check("law", laws.length === 4 && laws[3] === MED && laws.filter(function (l) { return l === MED; }).length === 1, t.id + " laws end with the mediator law: " + J(laws));
  });
  const lws = {};
  const lw = rec(B.instantiateStarterTemplate(lws, "strict-qa-lab", HUMAN_A, undefined, NOW));
  check("law", lw.ok === true && lw.world.laws[lw.world.laws.length - 1] === MED && lw.world.laws.length === 4, "World from a template carries the mediator law");

  // ---- queue
  const qd = B.toQueueDecisionCard(c1);
  check("queue", qd && qd.mint === false && qd.collect === "hold" && qd.charged === false && qd.kind === "world_bridge" && qd.id === c1.id && J(qd.actions) === J(["yes", "stop", "kill"]) && qd.title === c1.title && qd.outputKind === "pack", "Queue Decision Card projection: " + J(qd));
  check("hold", held(qd), "Queue Decision Card carries Collect HOLD");
  check("queue", B.toQueueDecisionCard(null) === null, "projection of nothing is null");

  // ---- hold
  results.forEach(function (x, i) { if (!held(x)) check("hold", false, "reply " + i + " missing Collect HOLD: " + J(x).slice(0, 160)); });
  check("hold", results.length > 80 && results.every(held), "every reply carries collect: hold, charged: false, mint: false (" + results.length + " replies)");
  cardsSeen.forEach(function (c, i) { if (!held(c)) check("hold", false, "card " + i + " missing Collect HOLD"); });
  check("hold", cardsSeen.length > 20 && cardsSeen.every(held), "every returned card carries Collect HOLD (" + cardsSeen.length + " cards)");
  check("hold", B.HOLD && B.HOLD.collect === "hold" && B.HOLD.charged === false && B.HOLD.mint === false, "HOLD constant");
}


// ---- ABL-18 Slice AW3b: Queue Bridge + Starter World Template routes and persistence ----
//   broute    bridge / template actions and GET ?worldBridge=1 / ?worldTemplates=1 on /api/account
//   bauth     writes need a proven password session; forged actor fields never grant access
//   bstored   Worlds resolved by id from stored state; stale caller copies create no card
//   boracle   unauthorized caller and unknown id get the same reply on every bridge route
//   bfrozen   no decisions on frozen or sunset Worlds
//   bguest    Guest Pass scope rules over HTTP
//   bpersist  mem.worldBridge on disk after the write, read back by a fresh process, applyStore
//   bhold     every bridge reply carries collect: "hold", charged: false, mint: false
function bmockRes() {
  return { headers: {}, statusCode: 200, body: null, raw: null, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; this.raw = JSON.stringify(b); return this; }, send(b) { this.raw = b; this.body = b; return this; }, end() { return this; } };
}
async function bridgeRouteChecks() {
  const store = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "aia-aw3b-")), "store.json");
  process.env.AIA_STORE_PATH = store;
  process.env.AIA_UPLOAD_DIR = path.join(os.tmpdir(), "aia-aw3b-up-" + process.pid);
  ["XAI_API_KEY", "GROK_API_KEY", "AIA_GROK_KEY"].forEach(function (k) { delete process.env[k]; });
  delete global.__aia;
  delete global.__aiaHydrate;
  const lib = require(path.join(root, "api/_lib.js"));
  const auth = require(path.join(root, "api/auth.js"));
  const acct = require(path.join(root, "api/_account-http.js"));
  const mem = lib.mem;
  await lib.ready();
  const replies = [];
  const brief = function (r) { return r.statusCode + " " + String(r.raw == null ? JSON.stringify(r.body) : r.raw).slice(0, 900); };
  const held3 = function (r) { return !!r.body && r.body.charged === false && r.body.collect === "hold" && r.body.mint === false; };
  const isBridge = function (a) { return typeof a === "string" && /^world-(template|bridge)-/.test(a); };
  async function call(method, headers, body, query) {
    const res = bmockRes();
    const q = Object.assign({ account: "1" }, query || {});
    await auth({ method: method, headers: headers || {}, body: body || {}, query: q, url: "/api/auth?account=1" }, res);
    if (body && isBridge(body.action)) replies.push(res);
    if (query && (query.worldBridge || query.worldTemplates)) replies.push(res);
    return res;
  }
  const post = function (h, b) { return call("POST", h, b); };
  const get = function (h, q) { return call("GET", h, {}, q); };
  async function plain(handler, method, headers, body, query, url) {
    const res = bmockRes();
    await handler({ method: method, headers: headers || {}, body: body || {}, query: query || {}, url: url }, res);
    if (body && isBridge(body.action)) replies.push(res);
    return res;
  }
  const H = function (slug, token) { const h = { "x-workspace": slug }; if (token) h["x-session"] = token; return h; };
  const PW = { ann: "ann-bridge-pass-1", bea: "bea-bridge-pass-2", gus: "gus-bridge-pass-3", art: "art-bridge-pass-4", tea: "tea-bridge-pass-5" };
  const opens = [["br-ann", "Ann", "3131", "ann@br.test", PW.ann, ""], ["br-bea", "Bea", "4141", "bea@br.test", PW.bea, ""], ["br-gus", "Gus", "5151", "gus@br.test", PW.gus, ""], ["br-art", "Art", "6161", "art@br.test", PW.art, "ai"], ["br-tea", "Team", "7171", "tea@br.test", PW.tea, ""]];
  for (const o of opens) {
    const body = Object.assign({ action: "open", slug: o[0], biz: o[0], name: o[1], pin: o[2], email: o[3], password: o[4] }, o[5] ? { accountKind: o[5] } : {});
    const r0 = await plain(auth, "POST", { "x-workspace": o[0] }, body, {}, "/api/auth");
    check("broute", r0.statusCode === 201 || r0.statusCode === 200, "setup: open desk " + o[0] + ": " + brief(r0));
  }
  const wsOf = function (slug) { return (mem.workspaces || []).find(function (w) { return w && w.slug === slug; }); };
  const accOfDesk = function (slug) { const w = wsOf(slug); return (mem.accounts || []).find(function (a) { return a && w && (a.id === w.accountId || (a.desks || []).indexOf(slug) >= 0); }); };
  await lib.save();
  const ann = accOfDesk("br-ann"), bea = accOfDesk("br-bea"), gus = accOfDesk("br-gus"), art = accOfDesk("br-art"), tea = accOfDesk("br-tea");
  check("broute", !!(ann && bea && gus && art && tea), "setup: accounts exist");
  if (!(ann && bea && gus && art && tea)) return;
  tea.aiaReviewer = true;
  await lib.save();
  const pwLogin = async function (email, pw) { const r0 = await post({}, { action: "login", email: email, password: pw }); return r0.body && r0.body.session && r0.body.session.token; };
  const codeLogin = async function (slug, pin) { const r0 = await plain(auth, "POST", {}, { action: "login", workspace: slug, pin: pin }, {}, "/api/auth"); return r0.body && r0.body.session && r0.body.session.token; };
  const annPw = await pwLogin("ann@br.test", PW.ann), beaPw = await pwLogin("bea@br.test", PW.bea), gusPw = await pwLogin("gus@br.test", PW.gus), artPw = await pwLogin("art@br.test", PW.art), teaPw = await pwLogin("tea@br.test", PW.tea);
  const annDesk = await codeLogin("br-ann", "3131");
  check("broute", !!(annPw && beaPw && gusPw && artPw && teaPw && annDesk), "setup: password and desk-code sessions");
  const A = H("br-ann", annPw), B = H("br-bea", beaPw), G = H("br-gus", gusPw), ART = H("br-art", artPw), T = H("br-tea", teaPw), AD = H("br-ann", annDesk);
  const disk = function () { let d = {}; try { d = JSON.parse(fs.readFileSync(store, "utf8")) || {}; } catch (e) { d = {}; } return d; };
  const cards = function () { return (mem.worldBridge && Array.isArray(mem.worldBridge.cards)) ? mem.worldBridge.cards : []; };
  const worldRow = function (id) { return (mem.worlds || []).find(function (w) { return w && w.id === id; }); };
  const MED = "Any future disputes will be escalated to a neutral mediator to ensure a fair resolution.";
  const same = function (x, y) { return x.statusCode === y.statusCode && JSON.stringify(x.body) === JSON.stringify(y.body); };
  let r;

  // ---- templates
  r = await post({}, { action: "world-template-list" });
  check("broute", r.statusCode === 200 && r.body && Array.isArray(r.body.templates) && r.body.templates.length === 4 && r.body.templates.every(function (t) { return t.rulebook.laws[t.rulebook.laws.length - 1] === MED; }) && held3(r), "world-template-list lists 4 templates ending with the mediator law: " + brief(r));
  r = await get({}, { worldTemplates: "1" });
  check("broute", r.statusCode === 200 && r.body && Array.isArray(r.body.templates) && r.body.templates.length === 4 && held3(r), "GET ?worldTemplates=1 lists templates: " + brief(r));
  r = await plain(acct, "GET", {}, {}, { worldTemplates: "1", templateId: "strict-qa-lab" }, "/api/account?worldTemplates=1&templateId=strict-qa-lab");
  check("broute", r.statusCode === 200 && r.body && r.body.template && r.body.template.id === "strict-qa-lab", "GET /api/account?worldTemplates=1&templateId gets one template: " + brief(r));
  r = await post({}, { action: "world-template-get", templateId: "nope" });
  check("broute", r.statusCode === 404 && r.body.code === "template_not_found", "unknown template 404: " + brief(r));

  const before = (mem.worlds || []).length;
  r = await post({}, { action: "world-template-instantiate", templateId: "brainstorm-studio" });
  check("bauth", r.statusCode === 401 && (mem.worlds || []).length === before, "anonymous instantiate refused 401, nothing written: " + brief(r));
  r = await post(AD, { action: "world-template-instantiate", templateId: "brainstorm-studio" });
  check("bauth", r.statusCode === 403 && (mem.worlds || []).length === before, "desk-code (unproven) instantiate refused 403, nothing written: " + brief(r));
  r = await post(ART, { action: "world-template-instantiate", templateId: "brainstorm-studio", sponsorId: ann.id, kind: "human", role: "team", isOfficialTeam: true, actor: { kind: "human", sponsorId: ann.id, team: true } });
  check("bauth", r.statusCode === 403 && r.body.code === "not_human_sponsor" && (mem.worlds || []).length === before, "AI session cannot instantiate, even with forged human/team/sponsor fields: " + brief(r));
  r = await post(A, { action: "world-template-instantiate", templateId: "brainstorm-studio", overrides: { visibility: "invite-only" } });
  const tw = r.body && r.body.world && r.body.world.id;
  const stored = tw && worldRow(tw);
  check("broute", r.statusCode === 200 && !!tw && r.body.templateId === "brainstorm-studio" && !!stored && stored.templateId === "brainstorm-studio" && stored.ownerSponsorId === ann.id && stored.visibility === "invite-only" && stored.laws[stored.laws.length - 1] === MED && held3(r), "human instantiates a template World, stored with templateId and the mediator law: " + brief(r));
  check("bpersist", !!tw && (disk().worlds || []).some(function (w) { return w && w.id === tw && w.templateId === "brainstorm-studio"; }), "instantiated World is on disk right after the route write");
  r = await post(T, { action: "world-template-instantiate", templateId: "overnight-watch-desk" });
  check("broute", r.statusCode === 200 && r.body.templateId === "overnight-watch-desk", "official AIA team instantiates a template World: " + brief(r));
  r = await post(B, { action: "world-template-instantiate", templateId: "nope" });
  check("broute", r.statusCode === 404, "instantiate unknown template 404: " + brief(r));

  r = await post(A, { action: "world-template-details", worldId: tw });
  check("broute", r.statusCode === 200 && r.body.templateId === "brainstorm-studio" && r.body.templateDetails && typeof r.body.templateDetails.guestEntry === "string", "owner reads template details for the World: " + brief(r));
  r = await post(B, { action: "world-template-details", worldId: tw });
  const unkW = await post(B, { action: "world-template-details", worldId: "wld_does_not_exist" });
  check("boracle", r.statusCode === 404 && same(r, unkW), "template details: stranger on a hidden World == unknown World: " + brief(r) + " vs " + brief(unkW));
  r = await post({}, { action: "world-create", name: "Plain", visibility: "public" });
  r = await post(A, { action: "world-create", name: "Plain Public", visibility: "public" });
  const plainW = r.body && r.body.world && r.body.world.id;
  r = await post({}, { action: "world-template-details", worldId: plainW });
  check("broute", r.statusCode === 200 && r.body.templateDetails === null, "a World not from a template has null template details: " + brief(r));

  // lineage entities for AI / guest submitters
  if (!mem.worldLineage || typeof mem.worldLineage !== "object") mem.worldLineage = { entities: [], guestPasses: [], partnerships: [], lineageConfig: {} };
  const L0 = mem.worldLineage;
  ["entities", "guestPasses", "partnerships"].forEach(function (k) { if (!Array.isArray(L0[k])) L0[k] = []; });
  const seed = function (id, sponsor, world, extra) { L0.entities.push(Object.assign({ id: id, name: id, kind: "ai", status: "active", visibility: "public", sponsorId: sponsor, builtBy: sponsor, worldId: world, lineageDepth: 0, role: "member" }, extra || {})); };
  seed("wk_ann", ann.id, tw);
  seed("wk_gus", gus.id, null, { kind: "bot" });
  seed("wk_art", art.id, tw);
  await lib.save();

  seed("wk_ann_new", ann.id, null);
  seed("wk_ann_off", ann.id, null, { status: "shut_off" });
  await lib.save();
  let nw = (mem.worlds || []).length;
  r = await post(A, { action: "world-template-instantiate", templateId: "strict-qa-lab", entityId: "wk_ann_new" });
  const aw = r.body && r.body.world && r.body.world.id;
  check("bauth", r.statusCode === 200 && !!aw && worldRow(aw).createdByWorkerId === "wk_ann_new" && worldRow(aw).ownerSponsorId === ann.id, "human sponsor starts a template World through its own active AI Worker, owned by the human: " + brief(r));
  r = await post(A, { action: "world-template-instantiate", templateId: "strict-qa-lab", entityId: "wk_ann_off" });
  check("bauth", r.statusCode === 200 && r.body.world && !worldRow(r.body.world.id).createdByWorkerId, "a shut-off entity is not recorded as the creating worker: " + brief(r));
  nw = (mem.worlds || []).length;
  r = await post(ART, { action: "world-template-instantiate", templateId: "strict-qa-lab", entityId: "wk_ann_new" });
  check("bauth", r.statusCode === 403 && (mem.worlds || []).length === nw, "AI session naming another sponsor's active AI Worker cannot instantiate: " + brief(r));

  // ---- submit
  r = await post(A, { action: "world-bridge-submit", worldId: tw, outputKind: "pack", title: "Idea pack" });
  const c1 = r.body && r.body.card && r.body.card.id;
  check("broute", r.statusCode === 200 && !!c1 && r.body.card.status === "pending_human_decision" && r.body.card.sponsorId === ann.id && held3(r), "owner submits a World output -> pending Decision Card: " + brief(r));
  check("bpersist", !!c1 && ((disk().worldBridge || {}).cards || []).some(function (c) { return c && c.id === c1; }), "submitted card is on disk right after the route write");
  let n0 = cards().length;
  r = await post(B, { action: "world-bridge-submit", world: { id: tw, status: "active", ownerSponsorId: bea.id, visibility: "public", allowedOutputs: ["packs"] }, outputKind: "pack", title: "stale" });
  const unkS = await post(B, { action: "world-bridge-submit", worldId: "wld_does_not_exist", outputKind: "pack", title: "stale" });
  check("bstored", r.statusCode === 404 && same(r, unkS) && cards().length === n0, "caller-supplied World object claiming ownership creates no card; hidden World == unknown: " + brief(r));
  r = await post(B, { action: "world-bridge-submit", worldId: tw, outputKind: "pack", title: "x", role: "team", isOfficialTeam: true, actor: { team: true, kind: "human", sponsorId: ann.id }, sponsorId: ann.id, kind: "human" });
  check("bauth", r.statusCode === 404 && cards().length === n0, "stranger with forged team/owner actor fields cannot submit to a hidden World: " + brief(r));
  r = await post({}, { action: "world-bridge-submit", worldId: tw, outputKind: "pack", title: "x" });
  check("bauth", r.statusCode === 401 && cards().length === n0, "anonymous submit refused 401: " + brief(r));
  r = await post(AD, { action: "world-bridge-submit", worldId: tw, outputKind: "pack", title: "x" });
  check("bauth", r.statusCode === 403 && cards().length === n0, "unproven session submit refused 403: " + brief(r));
  r = await post(A, { action: "world-bridge-submit", worldId: tw, entityId: "wk_ann", outputKind: "prototype", title: "Host AI prototype" });
  const cHost = r.body && r.body.card && r.body.card.id;
  check("broute", r.statusCode === 200 && !!cHost && r.body.card.submitterId === ann.id, "human sponsor naming its own AI entity still submits as the human sponsor: " + brief(r));
  n0 = cards().length;
  r = await post(B, { action: "world-bridge-submit", worldId: plainW, entityId: "wk_ann", outputKind: "pack", title: "borrow" });
  check("bauth", !(r.body && r.body.card && r.body.card.submitterId === "wk_ann") && !cards().some(function (c) { return c.submitterId === "wk_ann" && c.worldId === plainW; }), "naming another sponsor's entity does not act as it: " + brief(r));

  // ---- list / get
  r = await post(A, { action: "world-bridge-list" });
  check("broute", r.statusCode === 200 && Array.isArray(r.body.cards) && r.body.cards.some(function (c) { return c.id === c1; }) && held3(r), "sponsor lists its Decision Cards: " + brief(r));
  r = await get(A, { worldBridge: "1" });
  check("broute", r.statusCode === 200 && Array.isArray(r.body.cards) && r.body.cards.some(function (c) { return c.id === c1; }), "GET ?worldBridge=1 lists Decision Cards: " + brief(r));
  r = await post(B, { action: "world-bridge-list", sponsorId: ann.id, actor: { kind: "human", sponsorId: ann.id }, kind: "human" });
  check("bauth", r.statusCode === 200 && Array.isArray(r.body.cards) && !r.body.cards.some(function (c) { return c.id === c1; }), "other sponsor cannot list Ann's cards with forged sponsor fields: " + brief(r));
  r = await post(ART, { action: "world-bridge-list", sponsorId: art.id });
  check("bauth", r.statusCode === 200 && Array.isArray(r.body.cards) && r.body.cards.length === 0, "AI session lists no sponsor cards: " + brief(r));
  r = await post(B, { action: "world-bridge-get", cardId: c1 });
  const unkC = await post(B, { action: "world-bridge-get", cardId: "aia_wbc_" + "e".repeat(24) });
  check("boracle", r.statusCode === 404 && same(r, unkC), "get: stranger on a foreign card == unknown card: " + brief(r));
  r = await get(B, { worldBridge: "1", cardId: c1 });
  const unkG = await get(B, { worldBridge: "1", cardId: "aia_wbc_" + "e".repeat(24) });
  check("boracle", r.statusCode === 404 && same(r, unkG), "GET get: stranger on a foreign card == unknown card: " + brief(r));
  r = await post(A, { action: "world-bridge-get", cardId: c1 });
  check("broute", r.statusCode === 200 && r.body.card && r.body.card.id === c1 && r.body.queueCard && r.body.queueCard.kind === "world_bridge", "sponsor gets its card with the Queue projection: " + brief(r));
  r = await get({}, { worldBridge: "1" });
  check("bauth", r.statusCode === 401, "anonymous list refused 401: " + brief(r));

  // ---- decide
  const st1 = function () { const c = cards().find(function (x) { return x.id === c1; }); return c && c.status; };
  r = await post(B, { action: "world-bridge-decide", cardId: c1, decision: "yes" });
  const unkD = await post(B, { action: "world-bridge-decide", cardId: "aia_wbc_" + "e".repeat(24), decision: "yes" });
  check("boracle", r.statusCode === 404 && r.body.code === "card_not_found" && same(r, unkD) && st1() === "pending_human_decision", "decide: stranger on a foreign card == unknown card, card untouched: " + brief(r) + " vs " + brief(unkD));
  r = await post(B, { action: "world-bridge-decide", cardId: c1, decision: "yes", role: "team", isOfficialTeam: true, actor: { team: true, sponsorId: ann.id, kind: "human" }, sponsorId: ann.id });
  check("bauth", r.statusCode === 404 && st1() === "pending_human_decision", "forged team/sponsor fields do not let a stranger decide: " + brief(r));
  r = await post(ART, { action: "world-bridge-decide", cardId: c1, decision: "yes", kind: "human", sponsorId: ann.id });
  check("bauth", r.statusCode === 403 && r.body.code === "human_decision_required" && st1() === "pending_human_decision", "AI session cannot decide: " + brief(r));
  r = await post(AD, { action: "world-bridge-decide", cardId: c1, decision: "yes" });
  check("bauth", r.statusCode === 403 && st1() === "pending_human_decision", "unproven session cannot decide: " + brief(r));

  // frozen: stale active copy, and decisions refused
  r = await post(A, { action: "world-freeze", id: tw });
  check("bfrozen", r.statusCode === 200 && worldRow(tw).status === "frozen", "setup: owner freezes the template World: " + brief(r));
  n0 = cards().length;
  r = await post(A, { action: "world-bridge-submit", world: { id: tw, status: "active", ownerSponsorId: ann.id, allowedOutputs: ["packs"] }, outputKind: "pack", title: "stale active" });
  check("bstored", r.statusCode === 403 && r.body.code === "world_frozen" && cards().length === n0, "stale active copy of a frozen World creates no card: " + brief(r));
  for (const d of ["yes", "stop", "kill"]) {
    r = await post(A, { action: "world-bridge-decide", cardId: c1, decision: d });
    check("bfrozen", r.statusCode === 403 && r.body.code === "world_frozen" && st1() === "pending_human_decision", "decision " + d + " refused on a frozen World: " + brief(r));
  }
  r = await post(T, { action: "world-bridge-decide", cardId: c1, decision: "kill" });
  check("bfrozen", r.statusCode === 403 && st1() === "pending_human_decision", "team decision refused on a frozen World: " + brief(r));
  r = await post(B, { action: "world-bridge-decide", cardId: c1, decision: "yes" });
  check("boracle", same(r, unkD), "stranger on a frozen World's card still gets the unknown-card reply: " + brief(r));

  // public world for decisions, kill, quarantine, sunset
  r = await post(A, { action: "world-template-instantiate", templateId: "skin-ui-foundry", overrides: { visibility: "public" } });
  const pw = r.body && r.body.world && r.body.world.id;
  check("broute", !!pw, "setup: public template World: " + brief(r));
  r = await post(B, { action: "world-bridge-submit", worldId: pw, outputKind: "skin", title: "stranger public" });
  check("broute", r.statusCode === 403 && r.body.code === "world_access_denied", "stranger cannot submit to a public World it can see (403, no oracle since visible): " + brief(r));
  seed("wk_ann_pw", ann.id, pw);
  await lib.save();
  n0 = cards().length;
  r = await post(B, { action: "world-bridge-submit", worldId: pw, entityId: "wk_ann_pw", outputKind: "skin", title: "borrow host" });
  check("bauth", r.statusCode === 403 && cards().length === n0, "stranger naming the owner's host AI cannot submit as it: " + brief(r));

  n0 = cards().length;
  r = await post(ART, { action: "world-bridge-submit", worldId: pw, entityId: "wk_ann_pw", outputKind: "skin", title: "borrow host ai" });
  check("bauth", r.statusCode === 403 && cards().length === n0, "AI session naming another sponsor's host AI cannot submit as it: " + brief(r));

  r = await post(G, { action: "world-guest-issue" });
      r = await post(A, { action: "world-guest-issue", worldId: pw, guestEntityId: "wk_gus", scope: "draft" });
  r = await post(G, { action: "world-bridge-submit", worldId: pw, entityId: "wk_gus", outputKind: "skin", title: "guest skin" });
  const cg1 = r.body && r.body.card && r.body.card.id;
  check("bguest", r.statusCode === 200 && !!cg1 && r.body.card.submitterId === gus.id, "draft-scope guest submits: " + brief(r));
  r = await post(G, { action: "world-bridge-submit", worldId: pw, entityId: "wk_gus", outputKind: "skin", title: "guest skin 2" });
  const cg2 = r.body && r.body.card && r.body.card.id;
  r = await post(A, { action: "world-bridge-submit", worldId: pw, outputKind: "skin", title: "owner skin" });
  const co = r.body && r.body.card && r.body.card.id;
  check("broute", !!cg2 && !!co, "setup: second guest card and owner card");
  r = await post(G, { action: "world-bridge-decide", cardId: cg1, decision: "yes" });
  check("bauth", r.statusCode === 404 && (cards().find(function (c) { return c.id === cg1; }) || {}).status === "pending_human_decision", "guest sponsor cannot decide the World's cards: " + brief(r));
  r = await post(A, { action: "world-bridge-decide", cardId: cg1, decision: "kill", note: "no" });
  const cst = function (id) { const c = cards().find(function (x) { return x.id === id; }); return c && c.status; };
  check("broute", r.statusCode === 200 && r.body.card.status === "killed" && Array.isArray(r.body.cascadeStoppedIds) && r.body.cascadeStoppedIds.indexOf(cg2) >= 0 && cst(cg2) === "stopped" && cst(co) === "pending_human_decision" && held3(r), "Kill quarantines the guest and cascade-stops its other pending card: " + brief(r));
  check("bpersist", ((disk().worldBridge || {}).quarantined || []).some(function (q) { return q && q.submitterId === gus.id && q.quarantined === true; }), "kill quarantine is on disk right after the route write");
  r = await post(G, { action: "world-bridge-submit", worldId: pw, entityId: "wk_gus", outputKind: "skin", title: "again" });
  check("bguest", r.statusCode === 403 && r.body.code === "entity_quarantined", "quarantined guest cannot submit: " + brief(r));
  r = await post(A, { action: "world-bridge-decide", cardId: cg1, decision: "yes" });
  check("broute", r.statusCode === 409 && r.body.code === "card_already_decided" && cst(cg1) === "killed", "settled stays settled over HTTP: " + brief(r));
  r = await post(B, { action: "world-bridge-clear-quarantine", worldId: pw, submitterId: gus.id });
  const unkQ = await post(B, { action: "world-bridge-clear-quarantine", worldId: pw, submitterId: "wk_nobody" });
  const unkQ2 = await post(B, { action: "world-bridge-clear-quarantine", worldId: "wld_none", submitterId: gus.id });
  check("boracle", r.statusCode === 404 && same(r, unkQ) && same(r, unkQ2), "clearQuarantine: stranger on an existing quarantine == unknown: " + brief(r) + " vs " + brief(unkQ));
  r = await post(G, { action: "world-bridge-clear-quarantine", worldId: pw, submitterId: gus.id, role: "team", isOfficialTeam: true });
  check("boracle", same(r, unkQ), "guest sponsor cannot lift its quarantine and gets the unknown reply: " + brief(r));
  r = await post(ART, { action: "world-bridge-clear-quarantine", worldId: pw, submitterId: gus.id });
  check("bauth", r.statusCode === 403 && ((mem.worldBridge.quarantined || []).some(function (q) { return q.submitterId === gus.id && q.quarantined === true; })), "AI session cannot lift a quarantine: " + brief(r));
  r = await post(A, { action: "world-bridge-clear-quarantine", worldId: pw, submitterId: gus.id });
  check("broute", r.statusCode === 200 && r.body.quarantine && r.body.quarantine.quarantined === false && held3(r), "World sponsor lifts the quarantine: " + brief(r));
  r = await post(A, { action: "world-bridge-decide", cardId: co, decision: "stop" });
  check("broute", r.statusCode === 200 && cst(co) === "stopped" && held3(r), "sponsor taps Stop: " + brief(r));
  r = await post(A, { action: "world-bridge-submit", worldId: pw, outputKind: "skin", title: "before sunset" });
  const cs = r.body && r.body.card && r.body.card.id;
  r = await post(A, { action: "world-sunset", id: pw });
  check("bfrozen", r.statusCode === 200 && worldRow(pw).status === "sunset", "setup: owner sunsets the World: " + brief(r));
  r = await post(A, { action: "world-bridge-decide", cardId: cs, decision: "yes" });
  check("bfrozen", r.statusCode === 403 && r.body.code === "world_sunset" && cst(cs) === "pending_human_decision", "decision refused on a sunset World: " + brief(r));
  r = await post(T, { action: "world-bridge-decide", cardId: cs, decision: "yes" });
  check("bfrozen", r.statusCode === 403 && r.body.code === "world_sunset" && cst(cs) === "pending_human_decision", "team Yes refused on a sunset World: " + brief(r));
  r = await post(B, { action: "world-bridge-decide", cardId: cs, decision: "stop" });
  check("bfrozen", r.statusCode === 404 && cst(cs) === "pending_human_decision", "stranger Stop on a sunset World's card gets the unknown-card reply: " + brief(r));
  r = await post(A, { action: "world-bridge-decide", cardId: cs, decision: "stop" });
  check("bfrozen", r.statusCode === 200 && cst(cs) === "stopped", "human sponsor Stop allowed on a sunset World: " + brief(r));

  // ---- non-human sessions cannot instantiate, and Kill quarantine follows the account
  const kindOfAcc = function (id) { const a = (mem.accounts || []).find(function (x) { return x && x.id === id; }); return a && a.kind; };
  const openDesk = async function (slug, name, pin, email, pw, kind) {
    const body = Object.assign({ action: "open", slug: slug, biz: slug, name: name, pin: pin, email: email, password: pw }, kind ? { accountKind: kind } : {});
    return plain(auth, "POST", { "x-workspace": slug }, body, {}, "/api/auth");
  };
  await openDesk("br-h1", "H1", "7171", "h1@br.test", "h1-bridge-pass-6", "");
  await openDesk("br-sia", "Sia", "8181", "sia@br.test", "sia-bridge-pass-7", "si");
  await lib.save();
  const h1 = accOfDesk("br-h1"), sia = accOfDesk("br-sia");
  check("broute", !!(h1 && sia), "setup: H1 and SI accounts exist");
  const h1Pw = await pwLogin("h1@br.test", "h1-bridge-pass-6"), siaPw = await pwLogin("sia@br.test", "sia-bridge-pass-7");
  const H1 = H("br-h1", h1Pw), SIA = H("br-sia", siaPw);
  r = await post(H1, { action: "world-child-propose", name: "H1 Root Worker", entityKind: "worker" });
  const e1 = r.body && r.body.child && r.body.child.id;
  r = await post(H1, { action: "world-child-activate", childId: e1 });
  check("bauth", !!e1 && r.statusCode === 200, "setup: H1 proposes and activates its own root worker: " + brief(r));
  let nw2 = (mem.worlds || []).length;
  r = await post(H1, { action: "world-template-instantiate", templateId: "strict-qa-lab", entityId: e1 });
  check("bauth", r.statusCode === 200 && r.body.world && worldRow(r.body.world.id).ownerSponsorId === h1.id && worldRow(r.body.world.id).createdByWorkerId === e1, "human H1 starts a template World through its own worker, owned by H1: " + brief(r));
  r = await plain(acct, "POST", H1, { action: "settings", section: "profile", set: { kind: "ai" } }, {}, "/api/account");
  check("bauth", r.statusCode === 200 && kindOfAcc(h1.id) === "ai", "setup: H1 switches its own kind human -> ai through settings: " + brief(r));
  nw2 = (mem.worlds || []).length;
  r = await post(H1, { action: "world-template-instantiate", templateId: "brainstorm-studio", entityId: e1 });
  const wc = await post(H1, { action: "world-create", name: "Plain", visibility: "public" });
  check("bauth", r.statusCode === 403 && r.body.code === "not_human_sponsor" && r.body.error === wc.body.error && (mem.worlds || []).length === nw2, "account switched to ai cannot instantiate by naming its stored active worker, same refusal as world-create: " + brief(r) + " vs " + brief(wc));
  r = await post(H1, { action: "world-template-instantiate", templateId: "brainstorm-studio" });
  check("bauth", r.statusCode === 403 && r.body.code === "not_human_sponsor" && (mem.worlds || []).length === nw2, "account switched to ai cannot instantiate without an entity: " + brief(r));
  seed("wk_sia", sia.id, null);
  await lib.save();
  r = await post(SIA, { action: "world-template-instantiate", templateId: "brainstorm-studio", entityId: "wk_sia" });
  check("bauth", r.statusCode === 403 && r.body.code === "not_human_sponsor" && r.body.error === "Only a human sponsor or the official AIA team can change Worlds." && (mem.worlds || []).length === nw2, "SI session naming its own stored active entity cannot instantiate: " + brief(r));
  const artRow = (mem.accounts || []).find(function (x) { return x && x.id === art.id; });
  const artKind = artRow.kind;
  artRow.kind = "robot";
  await lib.save();
  seed("wk_art_own", art.id, null);
  await lib.save();
  r = await post(ART, { action: "world-template-instantiate", templateId: "brainstorm-studio", entityId: "wk_art_own" });
  check("bauth", r.statusCode === 403 && r.body.code === "not_human_sponsor" && (mem.worlds || []).length === nw2, "unknown-kind session naming its own stored active entity cannot instantiate: " + brief(r));
  artRow.kind = artKind;
  await lib.save();
  r = await post(ART, { action: "world-template-instantiate", templateId: "brainstorm-studio", entityId: "wk_art" });
  check("bauth", r.statusCode === 403 && r.body.code === "not_human_sponsor" && (mem.worlds || []).length === nw2, "AI session naming its own stored active entity cannot instantiate: " + brief(r));
  r = await post(T, { action: "world-template-instantiate", templateId: "brainstorm-studio" });
  check("broute", r.statusCode === 200, "team can still instantiate: " + brief(r));

  // quarantine across a kind change, in Ann's public World pw
  r = await post(A, { action: "world-template-instantiate", templateId: "skin-ui-foundry", overrides: { visibility: "public" } });
  const qw = r.body && r.body.world && r.body.world.id;
  check("bguest", !!qw && worldRow(qw).status === "active", "setup: fresh public World for quarantine checks: " + brief(r));
  r = await post(A, { action: "world-guest-issue", worldId: qw, guestEntityId: e1, scope: "draft" });
  check("bguest", r.statusCode === 200, "setup: draft pass for H1 worker: " + brief(r));
  r = await plain(acct, "POST", H1, { action: "settings", section: "profile", set: { kind: "human" } }, {}, "/api/account");
  check("bguest", kindOfAcc(h1.id) === "ai", "setup: H1 stays ai (self change back is locked): " + brief(r));
  // Use a second human so the human -> ai path is real.
  await openDesk("br-h2", "H2", "9191", "h2@br.test", "h2-bridge-pass-8", "");
  await lib.save();
  const h2 = accOfDesk("br-h2");
  const h2Pw = await pwLogin("h2@br.test", "h2-bridge-pass-8");
  const H2 = H("br-h2", h2Pw);
  r = await post(H2, { action: "world-child-propose", name: "H2 Root", entityKind: "worker" });
  const e2 = r.body && r.body.child && r.body.child.id;
  await post(H2, { action: "world-child-activate", childId: e2 });
  r = await post(H2, { action: "world-child-propose", name: "H2 Second", entityKind: "worker" });
  const e2b = r.body && r.body.child && r.body.child.id;
  await post(H2, { action: "world-child-activate", childId: e2b });
  r = await post(A, { action: "world-guest-issue", worldId: qw, guestEntityId: e2, scope: "draft" });
  const gp2b = await post(A, { action: "world-guest-issue", worldId: qw, guestEntityId: e2b, scope: "draft" });
  check("bguest", !!e2 && !!e2b && r.statusCode === 200 && gp2b.statusCode === 200, "setup: H2 workers with draft passes: " + brief(r));
  r = await post(H2, { action: "world-bridge-submit", worldId: qw, entityId: e2, outputKind: "skin", title: "h2 human submit" });
  const cH2 = r.body && r.body.card && r.body.card.id;
  check("bguest", r.statusCode === 200 && r.body.card.submitterId === h2.id, "setup: H2 human submit is recorded as the human account: " + brief(r));
  r = await post(A, { action: "world-bridge-decide", cardId: cH2, decision: "kill" });
  check("bguest", r.statusCode === 200 && ((mem.worldBridge.quarantined || []).some(function (q) { return q.worldId === qw && q.submitterId === h2.id && q.quarantined === true; })), "setup: Kill quarantines H2's account: " + brief(r));
  r = await plain(acct, "POST", H2, { action: "settings", section: "profile", set: { kind: "ai" } }, {}, "/api/account");
  check("bguest", r.statusCode === 200 && kindOfAcc(h2.id) === "ai", "setup: H2 switches human -> ai through settings: " + brief(r));
  n0 = cards().length;
  r = await post(H2, { action: "world-bridge-submit", worldId: qw, entityId: e2, outputKind: "skin", title: "h2 ai bypass" });
  check("bguest", r.statusCode === 403 && r.body.code === "entity_quarantined" && cards().length === n0, "after human -> ai, the quarantined account cannot submit by naming its worker: " + brief(r));
  r = await post(H2, { action: "world-bridge-submit", worldId: qw, entityId: e2b, outputKind: "skin", title: "h2 ai other worker" });
  check("bguest", r.statusCode === 403 && r.body.code === "entity_quarantined" && cards().length === n0, "after human -> ai, the quarantined account cannot submit by naming another of its workers: " + brief(r));
  r = await post(H2, { action: "world-bridge-submit", worldId: qw, outputKind: "skin", title: "h2 ai no entity" });
  check("bguest", r.statusCode === 403 && cards().length === n0, "after human -> ai, the quarantined account cannot submit without an entity: " + brief(r));

  // reverse: an entity quarantine blocks the sponsoring account
  await openDesk("br-h3", "H3", "1212", "h3@br.test", "h3-bridge-pass-9", "");
  await lib.save();
  const h3 = accOfDesk("br-h3");
  const H3 = H("br-h3", await pwLogin("h3@br.test", "h3-bridge-pass-9"));
  r = await post(H3, { action: "world-child-propose", name: "H3 Root", entityKind: "worker" });
  const e3 = r.body && r.body.child && r.body.child.id;
  await post(H3, { action: "world-child-activate", childId: e3 });
  r = await post(A, { action: "world-guest-issue", worldId: qw, guestEntityId: e3, scope: "draft" });
  r = await plain(acct, "POST", H3, { action: "settings", section: "profile", set: { kind: "ai" } }, {}, "/api/account");
  check("bguest", r.statusCode === 200 && kindOfAcc(h3.id) === "ai", "setup: H3 is ai: " + brief(r));
  r = await post(H3, { action: "world-bridge-submit", worldId: qw, entityId: e3, outputKind: "skin", title: "h3 ai submit" });
  const cH3 = r.body && r.body.card && r.body.card.id;
  check("bguest", r.statusCode === 200 && r.body.card.submitterId === e3, "setup: ai H3 submit is recorded as its entity: " + brief(r));
  r = await post(A, { action: "world-bridge-decide", cardId: cH3, decision: "kill" });
  check("bguest", r.statusCode === 200 && ((mem.worldBridge.quarantined || []).some(function (q) { return q.worldId === qw && q.submitterId === e3 && q.quarantined === true; })), "setup: Kill quarantines H3's entity: " + brief(r));
  n0 = cards().length;
  r = await post(H3, { action: "world-bridge-submit", worldId: qw, outputKind: "skin", title: "h3 omit" });
  check("bguest", r.statusCode === 403 && cards().length === n0, "ai account whose entity was quarantined cannot submit by omitting the entity: " + brief(r));
  const h3Row = (mem.accounts || []).find(function (x) { return x && x.id === h3.id; });
  h3Row.kind = "human";
  await lib.save();
  r = await post(H3, { action: "world-bridge-submit", worldId: qw, outputKind: "skin", title: "h3 as human" });
  check("bguest", r.statusCode === 403 && r.body.code === "entity_quarantined" && cards().length === n0, "account whose entity was quarantined cannot route around it by acting as human: " + brief(r));
  r = await post(B, { action: "world-template-instantiate", templateId: "skin-ui-foundry", overrides: { visibility: "public" } });
  const otherW = r.body && r.body.world && r.body.world.id;
  const gpO = await post(B, { action: "world-guest-issue", worldId: otherW, guestEntityId: e3, scope: "draft" });
  r = await post(H3, { action: "world-bridge-submit", worldId: otherW, entityId: e3, outputKind: "skin", title: "h3 other world" });
  check("bguest", !!otherW && gpO.statusCode === 200 && r.statusCode === 200 && r.body.card && r.body.card.worldId === otherW, "quarantine in one World does not block the account in another World: " + brief(gpO) + " / " + brief(r));
  h3Row.kind = "ai";
  await lib.save();
  r = await post(A, { action: "world-bridge-clear-quarantine", worldId: qw, submitterId: e3 });
  check("bguest", r.statusCode === 200 && r.body.quarantine && r.body.quarantine.quarantined === false, "owner clears the entity quarantine: " + brief(r));
  r = await post(H3, { action: "world-bridge-submit", worldId: qw, entityId: e3, outputKind: "skin", title: "h3 after clear" });
  check("bguest", r.statusCode === 200 && r.body.card && r.body.card.submitterId === e3, "after the only linked quarantine is cleared, the account can submit again: " + brief(r));
  r = await post(A, { action: "world-bridge-clear-quarantine", worldId: qw, submitterId: h2.id });
  check("bguest", r.statusCode === 200 && r.body.quarantine.quarantined === false, "owner clears H2 account quarantine: " + brief(r));
  r = await post(H2, { action: "world-bridge-submit", worldId: qw, entityId: e2, outputKind: "skin", title: "h2 after clear" });
  check("bguest", r.statusCode === 200, "after clearing the account quarantine, H2 (ai) can submit again: " + brief(r));

  // ---- persistence across reload
  const snapB = JSON.stringify(mem.worldBridge);
  const child = spawnSync(process.execPath, ["-e", "const lib=require(process.argv[1]);(async()=>{await lib.ready();console.log('@@'+JSON.stringify(lib.mem.worldBridge||null));process.exit(0)})().catch(function(e){console.log('ERR '+e.message);process.exit(1)})", path.join(root, "api/_lib.js")], { encoding: "utf8", timeout: 60000, env: Object.assign({}, process.env, { AIA_STORE_PATH: store }) });
  const line = String(child.stdout || "").split("\n").find(function (l) { return l.indexOf("@@") === 0; }) || "";
  let fresh = null; try { fresh = JSON.parse(line.slice(2)); } catch (e) { fresh = null; }
  check("bpersist", !!fresh && Array.isArray(fresh.cards) && fresh.cards.some(function (c) { return c && c.id === cg1 && c.status === "killed"; }) && fresh.cards.some(function (c) { return c && c.id === c1 && c.status === "pending_human_decision"; }) && fresh.quarantined.some(function (q) { return q && q.submitterId === gus.id && q.quarantined === false; }), "a fresh process reads worldBridge back from the store: " + (line || child.stdout || child.stderr || "").slice(0, 200));
  if (typeof lib.applyStore === "function" && lib.__dbg) {
    const snap = JSON.parse(JSON.stringify(lib.__dbg.payload()));
    mem.worldBridge = { cards: [], quarantined: [], config: {} };
    lib.applyStore(snap);
    check("bpersist", JSON.stringify(lib.__dbg.payload().worldBridge) === JSON.stringify(snap.worldBridge) && mem.worldBridge.cards.length > 0, "applyStore puts worldBridge back into memory on reload");
    lib.applyStore(Object.assign({}, snap, { worldBridge: undefined }));
    check("bpersist", !!mem.worldBridge && Array.isArray(mem.worldBridge.cards) && mem.worldBridge.cards.length === 0, "a store from before the bridge loads with an empty worldBridge");
    lib.applyStore(snap);
    check("bpersist", JSON.stringify(mem.worldBridge) === snapB || mem.worldBridge.cards.length > 0, "applyStore restores worldBridge after the legacy load");
  } else {
    check("bpersist", false, "api/_lib.js exposes applyStore and __dbg for reload checks");
  }
  const libSrc = fs.readFileSync(path.join(root, "api/_lib.js"), "utf8");
  check("bpersist", /function captureMem\(\) \{\s*return \{\s*data: JSON\.parse\(JSON\.stringify\(payload\(\)\)\)/.test(libSrc) && /function revertMem\(shot\) \{\s*if \(!shot\) return;\s*applyStore\(shot\.data\);/.test(libSrc) && (libSrc.match(/worldBridge/g) || []).length >= 5, "failed-write rollback snapshots and restores the saved payload, which carries worldBridge");

  replies.forEach(function (x, i) { if (!held3(x)) check("bhold", false, "bridge reply " + i + " missing Collect HOLD with mint false: " + brief(x)); });
  check("bhold", replies.length > 40 && replies.every(held3), "every bridge reply carries collect: hold, charged: false, mint: false (" + replies.length + " replies)");
}

function staticChecks() {
  const src = fs.existsSync(path.join(root, TARGET)) ? fs.readFileSync(path.join(root, TARGET), "utf8") : "";
  const reqs = (src.match(/require\(([^)]*)\)/g) || []).filter(function (s) { return s !== 'require("crypto")' && s !== 'require("./_worlds")' && s !== 'require("./_world-lineage")'; });
  check("files", src.length > 0 && reqs.length === 0 && !/\bfs\b|process\.env|fetch\(/.test(src), "api/_world-bridge.js is pure (crypto, _worlds, _world-lineage only): " + J(reqs));
  const pub = fs.readdirSync(path.join(root, "api")).filter(function (f) { return /\.js$/.test(f) && f[0] !== "_"; });
  check("files", pub.length === 13, "13 public api/*.js: " + pub.length);
  check("files", fs.existsSync(path.join(root, TARGET)) && pub.indexOf("world-bridge.js") < 0, "api/_world-bridge.js is an underscore helper");
  const want = {
    "desk.html": "cd1e8013", "api/_wallets.js": "bb6dcad7", "api/_packs.js": "f20f2ef8", "api/_worlds.js": "c6f70d40",
    "api/_world-lineage.js": "3cf7d6ac", 
  };
  Object.keys(want).forEach(function (f) { check("files", blob8(f) === want[f], f + " untouched (" + want[f] + ")"); });
  const health = fs.readFileSync(path.join(root, "api/health.js"), "utf8");
  check("files", /collect:\s*"hold"/.test(health) && /charged:\s*false/.test(health), "Collect stays HOLD (collect hold, charged false)");
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const steps = String(pkg.scripts && pkg.scripts.test || "").split(" && ").map(function (s) { return s.trim(); });
  const mine = steps.filter(function (s) { return /(^|\s|\/)check-world-bridge\.js(\s|$)/.test(s); });
  check("files", mine.length >= 1 && mine.indexOf("node scripts/check-world-bridge.js") >= 0, "package.json runs check-world-bridge.js: " + mine.length);
  const live = steps.indexOf("node scripts/check-queue-live-sync.js");
  const at = steps.indexOf("node scripts/check-world-bridge.js");
  check("files", live > 0 && at >= 0 && at < live, "bridge check sits before check-queue-live-sync.js");
  check("files", steps[steps.length - 1] === "node scripts/check-header-cls-early.js", "check-header-cls-early.js stays last");
  const seen = {}; let dup = 0;
  steps.forEach(function (s) { if (seen[s]) dup += 1; seen[s] = true; });
  check("files", dup === 0, "no duplicate npm test steps: " + dup);
}

const MUTS = [
  {"name": "role team grants team", "from": "    team: a.team === true,\n", "to": "    team: a.team === true || a.isOfficialTeam === true || a.role === \"team\",\n", "groups": ["trust"]},
  {"name": "missing kind treated as human", "from": "function isHuman(who) { return who.kind === \"human\" && !!who.sponsorId; }", "to": "function isHuman(who) { return !isNonHuman(who) && (who.kind === \"human\" || who.kind === \"\") && !!who.sponsorId; }", "groups": ["trust"]},
  {"name": "AI actor sees its sponsor's cards", "from": "  const human = isHuman(who);\n  if (human && card.sponsorId === who.sponsorId) return true;", "to": "  const human = isHuman(who) || !!who.sponsorId;\n  if (human && card.sponsorId === who.sponsorId) return true;", "groups": ["trust"]},
  {"name": "AI Worker instantiate records no creating worker", "from": "workerId: isNonHuman(who) ? (who.entityId || null) : null, team: who.team }, opts);", "to": "workerId: null, team: who.team }, opts);", "groups": ["bauth", "trust"]},
  {"name": "decide reveals foreign cards with 403", "from": "  if (!card || !mine) return fail(404, \"card_not_found\", \"Decision Card not found.\");", "to": "  if (!card) return fail(404, \"card_not_found\", \"Decision Card not found.\");\n  if (!mine) return fail(403, \"not_card_sponsor\", \"Only this card's human sponsor or the official AIA team can decide it.\");", "groups": ["bauth", "bfrozen", "boracle", "decide", "oracle"]},
  {"name": "clearQuarantine reveals foreign quarantines with 403", "from": "  if (!who.team && !(who.sponsorId && q.worldSponsorId === who.sponsorId)) return fail(404, \"quarantine_not_found\", \"Quarantine not found.\");", "to": "  if (!who.team && !(who.sponsorId && q.worldSponsorId === who.sponsorId)) return fail(403, \"not_world_sponsor\", \"Only this World's human sponsor or the official AIA team can lift a quarantine.\");", "groups": ["boracle", "oracle", "quarantine"]},
  {"name": "decisions allowed on frozen or sunset Worlds", "from": "  const worldStop = decisionWorldRefusal(inp, card);\n  if (worldStop) return worldStop;\n", "to": "", "groups": ["bfrozen", "bpersist", "frozen"]},
  {"name": "decisions allowed when the World is not stored", "from": "  if (!world) return fail(404, \"world_not_found\", \"World not found.\");\n  const stop = worldStatusRefusal(world);", "to": "  if (!world) return null;\n  const stop = worldStatusRefusal(world);", "groups": ["frozen"]},
  {"name": "mediator law dropped from Brainstorm Studio", "from": "        \"Keep each idea short and label it as a draft.\",\n        \"Any future disputes will be escalated to a neutral mediator to ensure a fair resolution.\"\n", "to": "        \"Keep each idea short and label it as a draft.\"\n", "groups": ["broute", "details", "law"]},
  {"name": "mediator law reworded in Overnight Watch Desk", "from": "        \"Raise urgent problems to the human sponsor right away.\",\n        \"Any future disputes will be escalated to a neutral mediator to ensure a fair resolution.\"\n", "to": "        \"Raise urgent problems to the human sponsor right away.\",\n        \"Any future disputes will be escalated to a mediator.\"\n", "groups": ["broute", "details", "law"]},
  {"name": "template details dropped from the catalog list", "from": "  return STARTER_TEMPLATES.map(withDetails);\n}", "to": "  return clone(STARTER_TEMPLATES);\n}", "groups": ["details"]},
  {"name": "template details dropped from getStarterTemplate", "from": "  return t ? withDetails(t) : null;\n}", "to": "  return t ? clone(t) : null;\n}", "groups": ["details"]},
  {"name": "catalog details returned without cloning", "from": "  DETAIL_FIELDS.forEach(function (k) { if (d) out[k] = clone(d[k]); });", "to": "  DETAIL_FIELDS.forEach(function (k) { if (d) out[k] = d[k]; });", "groups": ["details"]},
  {"name": "one main area dropped", "from": "\"name\": \"Shortlist Table\",", "to": "\"name\": \"Shortlist Table (unused)\",", "groups": ["details"]},
  {"name": "purpose wording changed", "from": "\"purpose\": \"Keep a calm watch while people rest", "to": "\"purpose\": \"Keep watch while people rest", "groups": ["details"]},
  {"name": "instantiate result drops template details", "from": ", templateDetails: clone(detailsOf(t.id)) });", "to": " });", "groups": ["details"]},
  {"name": "World details ignore lineage.templateId", "from": "(isObj(world.lineage) ? world.lineage.templateId : null);\n  return getStarterTemplateDetails(id);", "to": "null;\n  return getStarterTemplateDetails(id);", "groups": ["details"]},
  {"name": "detail overrides applied to the instantiate result", "from": ", templateDetails: clone(detailsOf(t.id)) });", "to": ", templateDetails: Object.assign(clone(detailsOf(t.id)) || {}, isObj(overrides) && typeof overrides.purpose === \"string\" ? { purpose: overrides.purpose } : {}) });", "groups": ["details"]},
  {"name": "details copied onto the created World", "from": "  world.templateId = t.id;\n", "to": "  world.templateId = t.id;\n  world.purpose = (detailsOf(t.id) || {}).purpose;\n", "groups": ["details"]},
  {"name": "template catalog not frozen", "from": "const STARTER_TEMPLATES = deepFreeze([", "to": "const STARTER_TEMPLATES = ([", "groups": ["templates"]},
  {"name": "template list returns the catalog itself", "from": "function listStarterTemplates() {\n  return STARTER_TEMPLATES.map(withDetails);\n}", "to": "function listStarterTemplates() {\n  return STARTER_TEMPLATES;\n}", "groups": ["details", "templates"]},
  {"name": "unknown template status not 404", "from": "  if (!t) return fail(404, \"template_not_found\", \"Starter World template not found.\");\n", "to": "  if (!t) return fail(400, \"template_not_found\", \"Starter World template not found.\");\n", "groups": ["broute", "instantiate"]},
  {"name": "template provenance not tagged", "from": "  world.templateId = t.id;\n", "to": "", "groups": ["bpersist", "broute", "instantiate"]},
  {"name": "lineage template provenance not tagged", "from": "  world.lineage.templateId = t.id;\n", "to": "", "groups": ["instantiate"]},
  {"name": "forged overrides applied", "from": "  world.templateId = t.id;\n", "to": "  world.templateId = t.id;\n  if (typeof ov.ownerSponsorId === \"string\") world.ownerSponsorId = ov.ownerSponsorId;\n  if (typeof ov.status === \"string\") world.status = ov.status;\n", "groups": ["instantiate"]},
  {"name": "default pending caps changed", "from": "const DEFAULT_MAX_PENDING_PER_WORLD = 20;", "to": "const DEFAULT_MAX_PENDING_PER_WORLD = 25;", "groups": ["state"]},
  {"name": "normalize keeps forged card ids", "from": "cards).filter(function (c) { return typeof c.id === \"string\" && CARD_ID_RE.test(c.id); });", "to": "cards).filter(function (c) { return typeof c.id === \"string\"; });", "groups": ["state"]},
  {"name": "clone shares config", "from": "function cloneWorldBridgeState(state) {\n  return normalizeWorldBridgeState(clone(isObj(state) ? state : {}));\n}", "to": "function cloneWorldBridgeState(state) {\n  const c = normalizeWorldBridgeState(clone(isObj(state) ? state : {}));\n  if (isObj(state)) c.config = state.config;\n  return c;\n}", "groups": ["state"]},
  {"name": "missing world status not 404", "from": "  if (!world) return fail(404, \"world_not_found\", \"World not found.\");\n  const stopped", "to": "  if (!world) return fail(400, \"world_not_found\", \"World not found.\");\n  const stopped", "groups": ["stored", "world"]},
  {"name": "frozen World accepts outputs", "from": "  if (world.status === \"frozen\") return fail(403, \"world_frozen\"", "to": "  if (false) return fail(403, \"world_frozen\"", "groups": ["bfrozen", "bstored", "frozen", "world"]},
  {"name": "sunset World accepts outputs", "from": "  if (world.status === \"sunset\") return fail(403, \"world_sunset\"", "to": "  if (false) return fail(403, \"world_sunset\"", "groups": ["bfrozen", "frozen", "world"]},
  {"name": "caller-supplied World object trusted when not stored", "from": "    // Never trust a caller-supplied World object: an id the store does not know is not found.\n    return null;", "to": "    return ref;", "groups": ["stored"]},
  {"name": "invalid output kind accepted", "from": "  if (OUTPUT_KINDS.indexOf(kindRaw) < 0) return", "to": "  if (false) return", "groups": ["kind"]},
  {"name": "rulebook allowed outputs ignored", "from": "  if (allowedOutputsOf(world).indexOf(OUTPUT_TO_RULEBOOK[kindRaw]) < 0) return", "to": "  if (false) return", "groups": ["kind"]},
  {"name": "non-human identity guard dropped (falls back to sponsor id)", "from": "  if (nonHuman && !who.entityId) return fail(403, \"world_access_denied\", \"An AI, SI, bot, or critter must identify itself to submit a World output.\");\n  if (!nonHuman && !isHuman(who) && !who.team) return fail(403, \"world_access_denied\", \"You cannot submit outputs from this World.\");\n\n  const submitterId = nonHuman ? who.entityId : (who.sponsorId || (who.team ? \"team\" : \"\"));\n  if (!submitterId) return fail", "to": "  if (!nonHuman && !isHuman(who) && !who.team) return fail(403, \"world_access_denied\", \"You cannot submit outputs from this World.\");\n\n  const submitterId = nonHuman ? (who.entityId || who.sponsorId) : (who.sponsorId || (who.team ? \"team\" : \"\"));\n  if (!submitterId) return fail", "groups": ["auth", "bauth"]},
  {"name": "stranger humans may submit", "from": "    allowed = !!owner && who.sponsorId === owner;", "to": "    allowed = !!who.sponsorId;", "groups": ["auth", "bauth", "broute", "bstored", "isolate", "trust"]},
  {"name": "guest pass scope ignored", "from": "guestEntityId: who.entityId, requiredScope: SUBMIT_SCOPE, world: world });\n      allowed = !!g && g.ok === true && g.allowed === true;\n    }\n  }\n  if (!allowed && !nonHuman", "to": "guestEntityId: who.entityId, requiredScope: \"observe\", world: world });\n      allowed = !!g && g.ok === true && g.allowed === true;\n    }\n  }\n  if (!allowed && !nonHuman", "groups": ["auth"]},
  {"name": "shut-off member AI may submit", "from": "    if (ent && (ent.status === \"shut_off\" || ent.status === \"sunset\")) allowed = false;", "to": "    if (false) allowed = false;", "groups": ["auth"]},
  {"name": "quarantine not enforced", "from": "  if (isQuarantined(st, world.id, submitterId)) return fail", "to": "  if (false) return fail", "groups": ["quarantine"]},
  {"name": "bot may sponsor itself", "from": "  if (sponsorId && nonHuman && sponsorId === who.entityId) sponsorId = \"\";\n", "to": "", "groups": ["submit"]},
  {"name": "missing human sponsor accepted", "from": "  if (!sponsorId) return fail(403, \"no_human_sponsor\"", "to": "  if (!sponsorId) sponsorId = \"unknown\";\n  if (false) return fail(403, \"no_human_sponsor\"", "groups": ["submit"]},
  {"name": "title not sanitized", "from": "  const title = cleanText(inp.title, MAX_TITLE_LEN);", "to": "  const title = typeof inp.title === \"string\" ? inp.title.trim() : null;", "groups": ["submit"]},
  {"name": "payload prototype keys kept", "from": "      if (BAD_KEYS.indexOf(k) >= 0) return;\n", "to": "", "groups": ["submit"]},
  {"name": "world pending cap not enforced", "from": "  if (pendingWorld >= st.config.maxPendingPerWorld) return fail", "to": "  if (false) return fail", "groups": ["caps"]},
  {"name": "sponsor pending cap not enforced", "from": "  if (pendingSponsor >= st.config.maxPendingPerSponsor) return fail", "to": "  if (false) return fail", "groups": ["caps"]},
  {"name": "non-human may decide", "from": "  if (isNonHuman(who) || (!who.team && !isHuman(who))) return fail(403, \"human_decision_required\", \"Only a human can tap Yes, Stop, or Kill.\");", "to": "  if (!who.team && !isHuman(who) && !who.sponsorId) return fail(403, \"human_decision_required\", \"Only a human can tap Yes, Stop, or Kill.\");", "groups": ["bauth", "decide", "trust"]},
  {"name": "any human may decide", "from": "  if (!card || !mine) return fail(404, \"card_not_found\", \"Decision Card not found.\");", "to": "  if (!card) return fail(404, \"card_not_found\", \"Decision Card not found.\");", "groups": ["bauth", "bfrozen", "bguest", "boracle", "bpersist", "broute", "decide", "oracle", "trust"]},
  {"name": "invalid decision accepted", "from": "  if (DECISIONS.indexOf(decision) < 0) return fail(400, \"invalid_decision\"", "to": "  if (false) return fail(400, \"invalid_decision\"", "groups": ["decide"]},
  {"name": "settled card can be decided again", "from": "  if (card.status !== PENDING) return fail(409, \"card_already_decided\"", "to": "  if (false) return fail(409, \"card_already_decided\"", "groups": ["bpersist", "broute", "decide"]},
  {"name": "kill does not quarantine", "from": "    card.quarantined = true;\n", "to": "    card.quarantined = false;\n", "groups": ["kill"]},
  {"name": "kill cascade stops every pending card in the World", "from": "      if (o.worldId !== card.worldId || o.submitterId !== card.submitterId || o.status !== PENDING) return;", "to": "      if (o.worldId !== card.worldId || o.status !== PENDING) return;", "groups": ["broute", "frozen", "kill"]},
  {"name": "kill cascade dropped", "from": "      if (o.worldId !== card.worldId || o.submitterId !== card.submitterId || o.status !== PENDING) return;", "to": "      return;", "groups": ["broute", "kill"]},
  {"name": "non-human may lift quarantine", "from": "  if (isNonHuman(who) || (!who.team && !isHuman(who))) return fail(403, \"human_decision_required\", \"Only a human can lift a quarantine.\");", "to": "  if (!who.team && !isHuman(who) && !who.entityId && !who.sponsorId) return fail(403, \"human_decision_required\", \"Only a human can lift a quarantine.\");", "groups": ["bauth", "quarantine"]},
  {"name": "any human may lift quarantine", "from": "  if (!who.team && !(who.sponsorId && q.worldSponsorId === who.sponsorId)) return fail(404, \"quarantine_not_found\"", "to": "  if (false) return fail(404, \"quarantine_not_found\"", "groups": ["bauth", "boracle", "broute", "oracle", "quarantine"]},
  {"name": "list leaks other sponsors' cards", "from": "    if (!canSeeCard(c, who)) return false;\n    if (worldId", "to": "    if (worldId", "groups": ["bauth", "isolate", "trust"]},
  {"name": "get leaks other sponsors' cards", "from": "  if (!card || !canSeeCard(card, who)) return null;", "to": "  if (!card) return null;", "groups": ["boracle", "isolate", "trust"]},
  {"name": "queue projection kind wrong", "from": "    kind: \"world_bridge\",\n", "to": "    kind: \"world\",\n", "groups": ["broute", "queue"]},
  {"name": "queue projection drops mint hold", "from": "    createdAt: card.createdAt,\n    collect: \"hold\",\n    charged: false,\n    mint: false\n  };", "to": "    createdAt: card.createdAt,\n    collect: \"hold\",\n    charged: false,\n    mint: true\n  };", "groups": ["hold", "queue"]},
  {"name": "replies drop mint hold", "from": "  out.mint = false;\n  return out;", "to": "  return out;", "groups": ["hold"]},
  {"name": "bridge check dropped from npm test", "from": "node scripts/check-world-bridge.js && ", "to": "", "groups": ["files"], "file": "package.json"},
  {"name": "route builds the actor from the request body", "file": "api/_account-http.js", "from": "  const actor = bridgeActor(acc, b, lin);", "to": "  const actor = Object.assign({}, bridgeActor(acc, b, lin) || {}, b.actor && typeof b.actor === \"object\" ? b.actor : {}, b.role === \"team\" || b.isOfficialTeam === true ? { team: true } : {}, typeof b.kind === \"string\" ? { kind: b.kind } : {}, typeof b.sponsorId === \"string\" ? { sponsorId: b.sponsorId } : {});", "groups": ["bauth", "bfrozen", "boracle", "bpersist", "broute"]},
  {"name": "route lets a caller name any entity", "file": "api/_account-http.js", "from": "    if (ent && ent.status === \"active\" && String(ent.sponsorId || \"\") === actor.sponsorId) { actor.entityId = eid; actor.entityKind = typeof ent.kind === \"string\" ? ent.kind : \"ai\"; }", "to": "    if (eid) actor.entityId = eid;", "groups": ["bauth"]},
  {"name": "route reveals hidden Worlds on submit", "file": "api/_account-http.js", "from": "      if (!canRead && !owns && !guest) return bridgeReply(res, 404, { ok: false, code: \"world_not_found\", error: \"World not found.\" });", "to": "", "groups": ["bauth", "bstored"]},
  {"name": "route reveals hidden Worlds on template details", "file": "api/_account-http.js", "from": "    if (!w || !worldCanRead(w, acc)) return bridgeReply(res, 404,", "to": "    if (!w) return bridgeReply(res, 404,", "groups": ["boracle"]},
  {"name": "route decides without the stored Worlds", "file": "api/_account-http.js", "from": "note: b.note, actor: actor, lineageState: lin }, undefined);", "to": "note: b.note, actor: actor }, undefined);", "groups": ["bauth", "bfrozen", "bguest", "bpersist", "broute"]},
  {"name": "worldBridge not saved", "file": "api/_lib.js", "from": "    worldBridge: shapeWorldBridge(mem.worldBridge),", "to": "", "groups": ["bpersist"]},
  {"name": "non-human session may instantiate through its entity", "file": "api/_account-http.js", "from": "    if (!sessionHuman) {\n      return bridgeReply(res, 403, { ok: false, code: \"not_human_sponsor\", error: \"Only a human sponsor or the official AIA team can change Worlds.\" });\n    } else if", "to": "    if (!sessionHuman && (!actor || !actor.entityId)) {\n      return bridgeReply(res, 403, { ok: false, code: \"not_human_sponsor\", error: \"Only a human sponsor or the official AIA team can change Worlds.\" });\n    } else if", "groups": ["bauth"]},
  {"name": "linked quarantine ignores the session account", "file": "api/_account-http.js", "from": "  const ids = [String(actor.sponsorId)];", "to": "  const ids = [];", "groups": ["bguest"]},
  {"name": "linked quarantine ignores entities of the account", "file": "api/_account-http.js", "from": "if (e && typeof e === \"object\" && typeof e.id === \"string\" && e.id && String(e.sponsorId || \"\") === String(actor.sponsorId) && ids.indexOf(e.id) < 0) ids.push(e.id);", "to": "if (false) ids.push(e.id);", "groups": ["bguest"]},
  {"name": "linked quarantine not checked on submit", "file": "api/_account-http.js", "from": "    if (w && bridgeLinkedQuarantine(st, lin, w, actor)) {", "to": "    if (false && w && bridgeLinkedQuarantine(st, lin, w, actor)) {", "groups": ["bguest"]},
  {"name": "linked quarantine ignores World scope", "file": "api/_account-http.js", "from": "q.quarantined === true && q.worldId === world.id && ids.indexOf(q.submitterId) >= 0", "to": "q.quarantined === true && ids.indexOf(q.submitterId) >= 0", "groups": ["bguest"]},
  {"name": "cleared quarantine still blocks", "file": "api/_account-http.js", "from": "q && typeof q === \"object\" && q.quarantined === true && q.worldId === world.id", "to": "q && typeof q === \"object\" && q.worldId === world.id", "groups": ["bguest"]},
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
  return spawnSync(process.execPath, [path.join(dir, "scripts/check-world-bridge.js")].concat(args), {
    cwd: dir, encoding: "utf8", timeout: 180000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir(), TMPDIR: os.tmpdir() }
  });
}
function mutants() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-mut-"));
  const dir = path.join(tmp, "repo");
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean).forEach(function (f) {
    const s = path.join(root, f);
    if (!fs.existsSync(s)) return;
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(s, path.join(dir, f));
  });
  fs.copyFileSync(path.join(root, "scripts/check-world-bridge.js"), path.join(dir, "scripts/check-world-bridge.js"));
  fs.copyFileSync(path.join(root, TARGET), path.join(dir, TARGET));
  try { execFileSync("git", ["init", "-q"], { cwd: dir }); execFileSync("git", ["add", "-A"], { cwd: dir }); } catch (e) {}
  const files = [TARGET, "desk.html", "api/_wallets.js", "package.json", "api/_account-http.js", "api/_lib.js"];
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
  console.log("check-world-bridge: mutants " + caught + "/" + MUTS.length + " caught, " + exact + " exact, " + drops + " drop proofs");
}

async function main() {
  try {
    if (MUTANTS_MODE) mutants();
    else {
      try { behavior(); } catch (e) { fail("behavior threw: " + (e && e.stack || e), "crash"); }
      try { await bridgeRouteChecks(); } catch (e) { fail("route checks threw: " + (e && e.stack || e), "crash"); }
      staticChecks();
      if (failed) console.error("check-world-bridge: " + failed + " failed, " + passed + " passed");
      else console.log("check-world-bridge: ok (" + passed + " passed)");
    }
  } catch (e) {
    failed += 1;
    console.error("FAIL " + (e && e.stack || e));
  }
  if (failed) process.exitCode = 1;
}
main();
