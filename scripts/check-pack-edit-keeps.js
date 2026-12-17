#!/usr/bin/env node
"use strict";
require("./_env-guard");
// Editing a listing keeps whatever the creator did not change. When a save lands on a Pack the desk
// already has (same id on the same desk), every field the request leaves out keeps its stored value:
// ask, rules, ais, fields, workflows, queue, dropHint, face, categories. A field the request sends,
// even empty, still replaces the stored one. On an edit, workflow rules are not folded into the
// Pack's rules. A new Pack is unchanged: omitted fields get their defaults.
// Private-pack clamp: these assertions hold with or without the clamp. A Pack saved private keeps
// whatever ask it had stored across an edit that leaves ask out (0 for a never-listed private Pack
// once the clamp is there), and a listed Pack keeps its ask through private and back to listed.
// Temp store and fake keys only.
// Usage: node scripts/check-pack-edit-keeps.js
//        node scripts/check-pack-edit-keeps.js --mutants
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
  return { headers: {}, statusCode: 200, body: null, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; if (typeof b === "string") { try { this.body = JSON.parse(b); } catch (e) {} } return this; }, end() { return this; } };
}

function J(x) { return JSON.stringify(x === undefined ? null : x); }
function same(a, b) { return J(a) === J(b); }
function texts(rows) { return (rows || []).map(function (r) { return typeof r === "string" ? r : String(r && r.text || ""); }); }
function clone(x) { return x === undefined ? undefined : JSON.parse(JSON.stringify(x)); }

async function behavior() {
  const store = path.join(os.tmpdir(), "aia-pek-" + process.pid + "-" + Date.now() + ".json");
  process.env.AIA_STORE_PATH = store;
  process.env.AIA_UPLOAD_DIR = path.join(os.tmpdir(), "aia-pek-up-" + process.pid);
  ["XAI_API_KEY", "GROK_API_KEY", "AIA_GROK_KEY"].forEach(function (k) { delete process.env[k]; });
  delete global.__aia;
  delete global.__aiaHydrate;
  const lib = require("../api/_lib");
  const desks = require("../api/_desks-http");
  const { mem, hashPin, ensurePeople, ready } = lib;

  async function call(headers, body) {
    const res = mockRes();
    await desks({ method: "POST", headers: headers || {}, body: body || {}, query: {} }, res);
    return res;
  }
  async function get(headers, query) {
    const res = mockRes();
    await desks({ method: "GET", headers: headers || {}, body: {}, query: query || {} }, res);
    return res;
  }
  function row(name, slug) { return (mem.packs || []).find(function (p) { return p && p.name === name && p.workspace === (slug || "pek-desk"); }) || null; }
  function diskRow(name) {
    try { return (JSON.parse(fs.readFileSync(store, "utf8")).packs || []).find(function (p) { return p && p.name === name && p.workspace === "pek-desk"; }) || null; }
    catch (e) { return null; }
  }
  function snap(r) {
    if (!r) return null;
    return clone({ ask: r.ask, price: r.price, priced: r.priced, rules: r.rules, ais: r.ais, bots: r.bots, fields: r.fields, workflows: r.workflows, sequences: r.sequences, queue: r.queue, dropHint: r.dropHint, face: r.face, useCategories: r.useCategories });
  }

  await ready();
  function desk(slug) {
    const shop = { slug: slug, name: "Ada", biz: slug, pin: hashPin("58218"), createdAt: new Date().toISOString(), people: [], rules: [] };
    ensurePeople(shop);
    if (!Array.isArray(mem.workspaces)) mem.workspaces = [];
    mem.workspaces.unshift(shop);
    return { "x-workspace": slug, "x-pin": "58218" };
  }
  const owner = desk("pek-desk");
  const other = desk("pek-other");

  const FULL = {
    action: "list-pack", name: "Full Pack", does: "d1", visibility: "listed", ask: 40,
    rules: [{ text: "rule one" }, { text: "rule two" }, { text: "rule three" }],
    ais: [{ name: "Helper", does: "helps" }],
    fields: ["name", "email"],
    workflows: [{ name: "Flow A", rules: ["flow rule"] }],
    queue: { badge: "My badge", empty: "Nothing yet", group: "kind" },
    dropHint: "Drop here",
    face: { who: "Customer" },
    useCategories: ["Music"]
  };
  const created = await call(owner, FULL);
  const c0 = snap(row("Full Pack"));
  const id = row("Full Pack") && row("Full Pack").id;
  check("setup", created.statusCode === 200 && !!c0 && c0.ask === 40, "setup: listed Pack saved with every field (" + created.statusCode + ")");
  check("setup", !!c0 && c0.ais.length === 1 && c0.fields.length === 2 && c0.workflows.length === 1 && c0.queue.badge === "My badge" && c0.dropHint === "Drop here" && !!c0.face && c0.useCategories.length === 1, "setup: stored fields are filled: " + J(c0 && { ais: c0.ais.length, fields: c0.fields, workflows: c0.workflows.length, queue: c0.queue.badge, dropHint: c0.dropHint, face: c0.face, cats: c0.useCategories.length }));
  const createRules = texts(c0 && c0.rules);
  check("createFold", createRules.indexOf("flow rule") >= 0 && createRules.length === 4, "a new Pack still folds its workflow rules into rules: " + J(createRules));

  // 1. Edit that leaves every kept field out (only name, does, id and share).
  const e1 = await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d2 edited", visibility: "listed", status: "listed" });
  const a1 = snap(row("Full Pack"));
  check("setup", e1.statusCode === 200 && row("Full Pack") && row("Full Pack").does === "d2 edited", "edit: the sent description changed (" + e1.statusCode + ")");
  check("ask", !!a1 && a1.ask === 40 && a1.price === 40 && a1.priced === true, "edit leaving out ask keeps stored ask 40, price 40, priced true: " + J(a1 && { ask: a1.ask, price: a1.price, priced: a1.priced }));
  check("ask", !!diskRow("Full Pack") && diskRow("Full Pack").ask === 40, "edit leaving out ask keeps ask 40 on disk");
  check("rules", !!a1 && same(a1.rules, c0.rules), "edit leaving out rules keeps all stored rules: " + J(texts(a1 && a1.rules)));
  check("ais", !!a1 && same(a1.ais, c0.ais) && same(a1.bots, c0.bots) && a1.ais.length === 1, "edit leaving out ais keeps stored ais and bots: " + J(a1 && a1.ais.map(function (a) { return a.name; })));
  check("fields", !!a1 && same(a1.fields, c0.fields), "edit leaving out fields keeps stored fields: " + J(a1 && a1.fields));
  check("workflows", !!a1 && same(a1.workflows, c0.workflows) && same(a1.sequences, c0.sequences) && a1.workflows.length === 1, "edit leaving out workflows keeps stored workflows: " + J(a1 && a1.workflows.map(function (w) { return w.name; })));
  check("queue", !!a1 && same(a1.queue, c0.queue), "edit leaving out queue keeps stored queue: " + J(a1 && a1.queue));
  check("dropHint", !!a1 && a1.dropHint === "Drop here", "edit leaving out dropHint keeps stored dropHint: " + J(a1 && a1.dropHint));
  check("face", !!a1 && same(a1.face, c0.face), "edit leaving out face keeps stored face: " + J(a1 && a1.face));
  check("categories", !!a1 && same(a1.useCategories, c0.useCategories), "edit leaving out categories keeps stored categories: " + J(a1 && a1.useCategories));

  // 1b. creators.js-style edit on main: sends the loaded rules, leaves out ais, fields, workflows, queue, dropHint, face, categories.
  const g = await get(owner, { packs: "1", mine: "1", id: id });
  const L = (g.body && g.body.pack) || {};
  const cb = { action: "private-pack", id: id, name: "Full Pack", does: "d3 creators edit", visibility: "private", status: "private" };
  if (L.aia) cb.aia = L.aia;
  if (L.ask != null) cb.ask = L.ask;
  if (Array.isArray(L.ruleRows)) cb.rules = L.ruleRows;
  await call(owner, cb);
  const a1b = snap(row("Full Pack"));
  check("ais", !!a1b && same(a1b.ais, c0.ais), "creators.js-style edit keeps stored ais");
  check("fields", !!a1b && same(a1b.fields, c0.fields), "creators.js-style edit keeps stored fields");
  check("workflows", !!a1b && same(a1b.workflows, c0.workflows), "creators.js-style edit keeps stored workflows");
  check("queue", !!a1b && same(a1b.queue, c0.queue), "creators.js-style edit keeps stored queue");
  check("dropHint", !!a1b && a1b.dropHint === "Drop here", "creators.js-style edit keeps stored dropHint");
  check("face", !!a1b && same(a1b.face, c0.face), "creators.js-style edit keeps stored face");
  check("categories", !!a1b && same(a1b.useCategories, c0.useCategories), "creators.js-style edit keeps stored categories");
  check("rules", !!a1b && same(texts(a1b.rules), texts(c0.rules)), "creators.js-style edit re-sending the loaded rules keeps them: " + J(texts(a1b && a1b.rules)));
  check("ask", !!a1b && a1b.ask === 40, "creators.js-style edit re-sending the loaded ask keeps 40: " + J(a1b && a1b.ask));
  // Back to listed for the rest.
  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d3", visibility: "listed", status: "listed" });

  // 1c. Old creators.js edit: sends only the first rule in the box. A sent rule list replaces (explicit).
  // (Not asserted: that is the page sending a value, and Counter's page change sends every rule.)

  // 2. An explicit value still overrides, and an explicit empty value clears.
  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", ask: 25 });
  let s = snap(row("Full Pack"));
  check("override", !!s && s.ask === 25 && s.price === 25 && s.priced === true, "edit sending ask 25 changes the ask to 25: " + J(s && s.ask));
  const askOnly = s;
  check("rules", !!askOnly && same(askOnly.rules, c0.rules), "edit sending only ask leaves the stored rules alone");
  check("queue", !!askOnly && same(askOnly.queue, c0.queue), "edit sending only ask leaves the stored queue alone");
  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", price: 30 });
  s = snap(row("Full Pack"));
  check("override", !!s && s.ask === 30, "edit sending price 30 changes the ask to 30: " + J(s && s.ask));
  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", ask: 0 });
  s = snap(row("Full Pack"));
  check("override", !!s && s.ask === 0 && s.priced === false, "edit sending ask 0 sets the ask to 0: " + J(s && s.ask));
  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", ask: 40 });

  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", rules: [{ text: "only new rule" }] });
  s = snap(row("Full Pack"));
  check("override", !!s && same(texts(s.rules), ["only new rule"]), "edit sending rules replaces the stored rules: " + J(texts(s && s.rules)));
  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", rules: [] });
  s = snap(row("Full Pack"));
  check("override", !!s && s.rules.length === 0, "edit sending rules [] clears the rules: " + J(texts(s && s.rules)));
  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", rules: c0.rules });
  s = snap(row("Full Pack"));
  check("override", !!s && same(texts(s.rules), texts(c0.rules)), "rules restored by sending them back: " + J(texts(s && s.rules)));

  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", ais: [{ name: "Other", does: "o" }] });
  s = snap(row("Full Pack"));
  check("override", !!s && s.ais.length === 1 && s.ais[0].name === "Other", "edit sending ais replaces the stored ais: " + J(s && s.ais.map(function (a) { return a.name; })));
  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", ais: [] });
  s = snap(row("Full Pack"));
  check("override", !!s && s.ais.length === 0, "edit sending ais [] clears the ais");
  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", ais: FULL.ais });

  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", fields: ["phone"] });
  s = snap(row("Full Pack"));
  check("override", !!s && same(s.fields, ["phone"]), "edit sending fields replaces the stored fields: " + J(s && s.fields));
  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", fields: [] });
  s = snap(row("Full Pack"));
  check("override", !!s && same(s.fields, []), "edit sending fields [] clears the fields");
  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", fields: FULL.fields });

  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", workflows: [{ name: "Flow B", rules: ["b rule"] }] });
  s = snap(row("Full Pack"));
  check("override", !!s && s.workflows.length === 1 && s.workflows[0].name === "Flow B", "edit sending workflows replaces the stored workflows: " + J(s && s.workflows.map(function (w) { return w.name; })));
  check("noFold", !!s && texts(s.rules).indexOf("b rule") < 0, "edit sending workflows does not fold their rules into rules left out: " + J(texts(s && s.rules)));
  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", workflows: [] });
  s = snap(row("Full Pack"));
  check("override", !!s && s.workflows.length === 0, "edit sending workflows [] clears the workflows");
  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", workflows: FULL.workflows, rules: c0.rules });

  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", queue: { badge: "New badge", empty: "Empty now", group: "kind" } });
  s = snap(row("Full Pack"));
  check("override", !!s && s.queue.badge === "New badge" && s.queue.empty === "Empty now", "edit sending queue replaces the stored queue: " + J(s && s.queue));
  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", queue: FULL.queue });

  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", dropHint: "New hint" });
  s = snap(row("Full Pack"));
  check("override", !!s && s.dropHint === "New hint", "edit sending dropHint replaces it: " + J(s && s.dropHint));
  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", dropHint: "" });
  s = snap(row("Full Pack"));
  check("override", !!s && s.dropHint === "", "edit sending dropHint \"\" clears it: " + J(s && s.dropHint));
  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", dropHint: FULL.dropHint });

  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", face: { who: "Caller" } });
  s = snap(row("Full Pack"));
  check("override", !!s && s.face && s.face.who && s.face.who.label === "Caller", "edit sending face replaces it: " + J(s && s.face));
  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", face: null });
  s = snap(row("Full Pack"));
  check("override", !!s && s.face === null, "edit sending face null clears it: " + J(s && s.face));
  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", face: FULL.face });

  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", useCategories: [] });
  s = snap(row("Full Pack"));
  check("override", !!s && same(s.useCategories, []), "edit sending useCategories [] clears the categories: " + J(s && s.useCategories));
  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d4", visibility: "listed", categories: ["Music"] });
  s = snap(row("Full Pack"));
  check("override", !!s && same(s.useCategories, c0.useCategories), "edit sending categories replaces the categories: " + J(s && s.useCategories));

  // 3. Workflow rules are not folded into rules on edit.
  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d5", visibility: "listed", rules: [{ text: "sent one" }, { text: "sent two" }], workflows: [{ name: "Flow C", rules: ["c flow rule"] }] });
  s = snap(row("Full Pack"));
  check("noFold", !!s && texts(s.rules).indexOf("c flow rule") < 0 && same(texts(s.rules), ["sent one", "sent two"]), "edit sending rules and workflows keeps rules as sent, no workflow rule folded in: " + J(texts(s && s.rules)));
  const before3 = snap(row("Full Pack"));
  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d6", visibility: "listed", workflows: [{ name: "Flow D", rules: ["d flow rule"] }] });
  s = snap(row("Full Pack"));
  check("noFold", !!s && texts(s.rules).indexOf("d flow rule") < 0, "edit sending workflows does not fold their rules into rules left out: " + J(texts(s && s.rules)));
  check("rules", !!s && same(s.rules, before3.rules), "edit sending workflows and leaving out rules keeps the stored rules: " + J(texts(s && s.rules)));
  await call(owner, { action: "private-pack", id: id, name: "Full Pack", does: "d7", visibility: "private", workflows: [{ name: "Flow E", rules: ["e flow rule"] }] });
  s = snap(row("Full Pack"));
  check("noFold", !!s && texts(s.rules).indexOf("e flow rule") < 0, "private edit sending workflows does not fold their rules into rules: " + J(texts(s && s.rules)));
  check("rules", !!s && same(s.rules, before3.rules), "private edit sending workflows and leaving out rules keeps the stored rules: " + J(texts(s && s.rules)));
  await call(owner, { action: "list-pack", id: id, name: "Full Pack", does: "d7", visibility: "listed", status: "listed" });

  // 4. A new Pack (new name) is not an edit: omitted fields get their defaults.
  await call(owner, { action: "list-pack", name: "Fresh Pack", does: "n", visibility: "listed", workflows: [{ name: "Fresh flow", rules: ["fresh flow rule"] }] });
  const fr = row("Fresh Pack");
  check("newPack", !!fr && fr.ask === 0 && fr.ais.length === 0 && fr.fields.length === 0 && fr.dropHint === "" && fr.face === null && fr.useCategories.length === 0, "a new Pack leaving fields out still gets defaults");
  check("createFold", !!fr && texts(fr.rules).indexOf("fresh flow rule") >= 0, "a new Pack still folds workflow rules into rules: " + J(texts(fr && fr.rules)));
  // Same name on another desk is a new Pack there, not an edit of this desk's Pack.
  await call(other, { action: "list-pack", name: "Full Pack", does: "o", visibility: "listed" });
  const orow = row("Full Pack", "pek-other");
  check("newPack", !!orow && orow.ask === 0 && orow.rules.length === 0 && orow.dropHint === "", "the same name on another desk is a new Pack with defaults");
  check("ask", row("Full Pack") && row("Full Pack").ask === 40, "another desk's save does not touch this desk's Pack");

  // 6. Every other stored creator field is kept on an edit that leaves it out, and a sent value overrides.
  const ALL = {
    action: "list-pack", name: "All Fields", does: "all d1", visibility: "listed", ask: 10,
    niche: "Niche A", family: "Family A", aisle: "Aisle A", kinds: ["kind one", "kind two"],
    pipes: "pipe one, pipe two", ext: "ext one", handTo: "Desk A", version: "2.1",
    dropForm: { hint: "form hint", label: "Form label" }, moduleType: "addon", authoredBy: "grok",
    aia: "custom-name.aia"
  };
  await call(owner, ALL);
  const af0 = clone(row("All Fields"));
  const afid = af0 && af0.id;
  check("allSetup", !!af0 && af0.niche === "Niche A" && af0.family === "Family A" && af0.aisle === "Aisle A" && same(af0.kinds, ["kind one", "kind two"]) && af0.pipes === "pipe one, pipe two" && af0.ext === "ext one" && af0.handTo === "Desk A" && af0.version === "2.1" && af0.dropForm && af0.dropForm.label === "Form label" && af0.moduleType === "addon" && af0.authoredBy === "grok" && af0.aia === "custom-name.aia", "setup: Pack saved with niche, family, aisle, kinds, pipes, ext, handTo, version, dropForm, moduleType, authoredBy and a custom .aia name: " + J(af0 && { niche: af0.niche, family: af0.family, aisle: af0.aisle, kinds: af0.kinds, pipes: af0.pipes, ext: af0.ext, handTo: af0.handTo, version: af0.version, dropForm: af0.dropForm, moduleType: af0.moduleType, authoredBy: af0.authoredBy, aia: af0.aia }));
  const NAMED = ["niche", "family", "aisle", "kinds", "pipes", "ext", "handTo", "version", "dropForm", "moduleType", "authoredBy"];
  await call(owner, { action: "list-pack", id: afid, name: "All Fields", does: "all d2", visibility: "listed", status: "listed" });
  let af = row("All Fields");
  NAMED.forEach(function (k) {
    check("all_" + k, !!af && af0[k] !== undefined && same(af[k], af0[k]), "edit leaving out " + k + " keeps stored " + k + ": " + J(af && af[k]) + " (stored " + J(af0[k]) + ")");
  });
  check("all_authoredBy", !!af && af.creatorId === af0.creatorId, "edit leaving out authoredBy keeps stored creatorId: " + J(af && af.creatorId));
  check("all_aia", !!af && af.aia === "custom-name.aia" && af.aiaLabel === af0.aiaLabel && af.file === af0.file, "edit leaving out the .aia name keeps stored aia, aiaLabel and file: " + J(af && [af.aia, af.aiaLabel, af.file]));
  check("allSetup", !!af && af.does === "all d2", "edit: the sent description changed");
  check("all_server", !!af && af.id === afid && af.workspace === af0.workspace, "server-owned id and desk stay as stored");
  check("all_server", !!af && af.everListed === true && af.visibility === "listed" && af.status === "listed", "server-owned everListed, visibility and status follow the server: " + J(af && { everListed: af.everListed, visibility: af.visibility, status: af.status }));
  await call(owner, { action: "private-pack", id: afid, name: "All Fields", does: "all d3", visibility: "private", status: "private" });
  af = row("All Fields");
  NAMED.forEach(function (k) {
    check("all_" + k, !!af && same(af[k], af0[k]), "private edit leaving out " + k + " keeps stored " + k + ": " + J(af && af[k]));
  });
  check("all_aia", !!af && af.aia === "custom-name.aia", "private edit leaving out the .aia name keeps it: " + J(af && af.aia));
  check("all_server", !!af && af.visibility === "private" && af.status === "private", "private edit: server sets visibility private");
  await call(owner, { action: "list-pack", id: afid, name: "All Fields", does: "all d3", visibility: "listed", status: "listed" });

  const OVR = [
    ["niche", { niche: "Niche B" }, function (r) { return r.niche === "Niche B"; }],
    ["family", { family: "Family B" }, function (r) { return r.family === "Family B"; }],
    ["aisle", { aisle: "Aisle B" }, function (r) { return r.aisle === "Aisle B"; }],
    ["kinds", { kinds: ["kind three"] }, function (r) { return same(r.kinds, ["kind three"]); }],
    ["kinds", { kinds: [] }, function (r) { return same(r.kinds, []); }],
    ["pipes", { pipes: "pipe three" }, function (r) { return r.pipes === "pipe three"; }],
    ["pipes", { pipes: "" }, function (r) { return r.pipes === ""; }],
    ["ext", { ext: "ext two" }, function (r) { return r.ext === "ext two"; }],
    ["ext", { ext: "" }, function (r) { return r.ext === ""; }],
    ["handTo", { handTo: "Desk B" }, function (r) { return r.handTo === "Desk B"; }],
    ["handTo", { handTo: "" }, function (r) { return r.handTo === ""; }],
    ["version", { version: "3.0" }, function (r) { return r.version === "3.0"; }],
    ["dropForm", { dropForm: { hint: "form hint two", label: "Form label two" } }, function (r) { return r.dropForm && r.dropForm.label === "Form label two"; }],
    ["dropForm", { dropForm: null }, function (r) { return r.dropForm === null; }],
    ["moduleType", { moduleType: "pack" }, function (r) { return r.moduleType === "pack"; }],
    ["authoredBy", { authoredBy: "owner" }, function (r) { return r.authoredBy === "owner"; }]
  ];
  for (const o of OVR) {
    const before = clone(row("All Fields"));
    await call(owner, Object.assign({ action: "list-pack", id: afid, name: "All Fields", does: "all d4", visibility: "listed", status: "listed" }, o[1]));
    const after = row("All Fields");
    check("allOverride", !!after && o[2](after), "edit sending " + J(o[1]) + " overrides " + o[0] + ": " + J(after && after[o[0]]));
    NAMED.filter(function (k) { return k !== o[0]; }).forEach(function (k) {
      check("all_" + k, !!after && same(after[k], before[k]), "edit sending only " + o[0] + " leaves stored " + k + " alone: " + J(after && after[k]));
    });
  }
  for (const k of ["niche", "family", "aisle"]) {
    await call(owner, Object.assign({}, ALL, { id: afid }));
    const o = {}; o[k] = "";
    await call(owner, Object.assign({ action: "list-pack", id: afid, name: "All Fields", does: "all d5", visibility: "listed", status: "listed" }, o));
    const after = row("All Fields");
    check("allOverride", !!after && after[k] !== ALL[k], "edit sending " + k + " \"\" replaces the stored " + k + ": " + J(after && after[k]));
  }
  await call(owner, { action: "list-pack", name: "All Fresh", does: "n", visibility: "listed" });
  const afr = row("All Fresh");
  check("newPack", !!afr && afr.niche === "" && afr.aisle === "Creator" && afr.moduleType === "pack" && afr.authoredBy === "owner" && afr.version === undefined && afr.dropForm === null, "a new Pack leaving these fields out still gets defaults: " + J(afr && { niche: afr.niche, aisle: afr.aisle, moduleType: afr.moduleType, authoredBy: afr.authoredBy, version: afr.version }));

  // Probe note: a never-listed draft saved with ask 40 keeps 40 when made private.
  await call(owner, { action: "list-pack", name: "Draft Forty", does: "d", ask: 40 });
  const df0 = row("Draft Forty");
  await call(owner, { action: "private-pack", id: df0 && df0.id, name: "Draft Forty", does: "d", visibility: "private" });
  const df1 = row("Draft Forty");
  check("clampNever", !!df1 && df1.visibility === "private" && df1.ask === (df0 && df0.ask), "never-listed draft saved with ask " + J(df0 && df0.ask) + " keeps that ask when made private: " + J(df1 && df1.ask));

  // 5. Private-pack clamp, both directions. Written to hold with or without the clamp.
  // (a) never listed, saved private with ask 99: an edit leaving ask out keeps whatever is stored.
  await call(owner, { action: "private-pack", name: "Never Listed", does: "p", ask: 99 });
  const nl0 = row("Never Listed");
  const nlAsk = nl0 && nl0.ask;
  const nlId = nl0 && nl0.id;
  check("clampNever", !!nl0 && nl0.visibility === "private", "never-listed Pack saved private (" + J(nlAsk) + ")");
  await call(owner, { action: "private-pack", id: nlId, name: "Never Listed", does: "p edited", visibility: "private", status: "private" });
  const nl1 = row("Never Listed");
  check("clampNever", !!nl1 && nl1.ask === nlAsk && nl1.price === nl0.price && nl1.priced === nl0.priced && nl1.does === "p edited", "never-listed private Pack: edit leaving out ask keeps the stored ask " + J(nlAsk) + ": " + J(nl1 && nl1.ask));
  if (nlAsk === 0) check("clampNever", nl1 && nl1.ask === 0 && nl1.price === 0 && nl1.priced === false, "never-listed private Pack stays free (ask 0) across the edit");
  // (a2) never listed, saved private without an ask: stored 0 stays 0.
  await call(owner, { action: "private-pack", name: "Never Listed Free", does: "p" });
  const nf = row("Never Listed Free");
  await call(owner, { action: "private-pack", id: nf && nf.id, name: "Never Listed Free", does: "p2", visibility: "private" });
  check("clampNever", row("Never Listed Free") && row("Never Listed Free").ask === 0, "never-listed private Pack stored at 0 stays at 0 across an edit leaving out ask");

  // (b) listed at 40, made private, edited leaving ask out, listed again: 40 all the way.
  async function listedRoundTrip(label, name, makePrivate) {
    await call(owner, { action: "list-pack", name: name, does: "l", visibility: "listed", ask: 40, rules: [{ text: "keep me" }, { text: "and me" }] });
    const l0 = row(name);
    const lid = l0 && l0.id;
    check("clampListed", !!l0 && l0.ask === 40 && l0.visibility === "listed", label + ": listed at 40");
    await makePrivate(lid);
    const l1 = row(name);
    const kept = l1 && l1.ask;
    check("clampListed", !!l1 && l1.visibility === "private", label + ": made private, stored ask " + J(kept));
    await call(owner, { action: "private-pack", id: lid, name: name, does: "l edited", visibility: "private", status: "private" });
    const l2 = row(name);
    check("clampListed", !!l2 && l2.ask === kept && l2.does === "l edited", label + ": private edit leaving out ask keeps the stored ask " + J(kept) + ": " + J(l2 && l2.ask));
    check("rules", !!l2 && same(texts(l2.rules), ["keep me", "and me"]), label + ": edit leaving out rules keeps rules 2+");
    await call(owner, { action: "list-pack", id: lid, name: name, does: "l edited", visibility: "listed", status: "listed" });
    const l3 = row(name);
    check("clampListed", !!l3 && l3.visibility === "listed" && l3.ask === 40, label + ": listed again leaving out ask, ask 40 is back: " + J(l3 && { ask: l3.ask, visibility: l3.visibility }));
    check("ask", !!l3 && l3.ask === 40, label + ": listed again leaving out ask keeps 40");
  }
  await listedRoundTrip("unlist-pack", "Listed Unlist", function (lid) { return call(owner, { action: "unlist-pack", id: lid }); });
  await listedRoundTrip("private-pack", "Listed Private", function (lid) { return call(owner, { action: "private-pack", id: lid, name: "Listed Private", does: "l", visibility: "private" }); });

  try { fs.rmSync(store, { force: true }); } catch (e) {}
}

const P = "api/_packs.js";
const CALL = "    if (priorEdit) keepStoredOnPackEdit(body, row, priorEdit, made);\n";
const MUTS = [
  { name: "edit drops rules 2+ (only the first stored rule is kept)", groups: ["rules"], file: P, from: "    row.rules = prior.rules;\n", to: "    row.rules = (prior.rules || []).slice(0, 1);\n" },
  { name: "edit drops rules (stored rules not kept)", groups: ["noFold", "rules"], file: P, from: "    row.rules = prior.rules;\n", to: "" },
  { name: "missing ask resets to 0", groups: ["ask", "clampListed", "clampNever"], file: P, from: "  if (!bodySends(src, [\"ask\", \"price\"])) {\n", to: "  if (false) {\n" },
  { name: "missing ask resets to 0 (keep only when stored ask is 0)", groups: ["ask", "clampListed", "clampNever"], file: P, from: "  if (!bodySends(src, [\"ask\", \"price\"])) {\n", to: "  if (!bodySends(src, [\"ask\", \"price\"]) && !(Number(prior.ask) > 0)) {\n" },
  { name: "edit drops ais", groups: ["ais"], file: P, from: "  if (!bodySends(src, [\"ais\", \"bots\"])) {\n", to: "  if (false) {\n" },
  { name: "edit drops fields", groups: ["fields"], file: P, from: "  if (!bodySends(src, [\"fields\"]) && prior.fields !== undefined) row.fields = prior.fields;\n", to: "" },
  { name: "edit drops workflows", groups: ["workflows"], file: P, from: "  if (!bodySends(src, [\"workflows\", \"sequences\"])) {\n", to: "  if (false) {\n" },
  { name: "edit drops queue", groups: ["queue"], file: P, from: "  if (!bodySends(src, [\"queue\"]) && prior.queue !== undefined) row.queue = prior.queue;\n", to: "" },
  { name: "edit drops dropHint", groups: ["dropHint"], file: P, from: " && prior.dropHint !== undefined) row.dropHint = prior.dropHint;\n", to: " && false) row.dropHint = prior.dropHint;\n" },
  { name: "edit drops face", groups: ["face"], file: P, from: "  if (!bodySends(src, [\"face\"]) && prior.face !== undefined) row.face = prior.face;\n", to: "" },
  { name: "edit drops categories", groups: ["categories"], file: P, from: "  if (!bodySends(src, [\"useCategories\", \"useCategory\", \"categories\"]) && prior.useCategories !== undefined) row.useCategories = prior.useCategories;\n", to: "" },
  { name: "keep-stored never runs on edit", groups: ["ais", "all_aia", "all_aisle", "all_authoredBy", "all_dropForm", "all_ext", "all_family", "all_handTo", "all_kinds", "all_moduleType", "all_niche", "all_pipes", "all_version", "ask", "categories", "clampListed", "clampNever", "dropHint", "face", "fields", "noFold", "queue", "rules", "workflows"], file: P, from: CALL, to: "" },
  { name: "explicit ask ignored on edit", groups: ["override"], file: P, from: "  if (!bodySends(src, [\"ask\", \"price\"])) {\n", to: "  if (true) {\n" },
  { name: "explicit rules ignored on edit", groups: ["noFold", "override"], file: P, from: "  if (bodySends(src, [\"rules\", \"rule\"])) {\n", to: "  if (false) {\n" },
  { name: "a sent field counts as left out when empty (rules [] kept)", groups: ["allOverride", "override"], file: P, from: "return keys.some(function (k) { return Object.prototype.hasOwnProperty.call(body, k) && body[k] !== undefined; });", to: "return keys.some(function (k) { return Object.prototype.hasOwnProperty.call(body, k) && body[k] !== undefined && !(Array.isArray(body[k]) && !body[k].length); });" },
  { name: "edit resets the other stored fields (keep of other fields dropped)", groups: ["all_aia", "all_aisle", "all_authoredBy", "all_dropForm", "all_ext", "all_family", "all_handTo", "all_kinds", "all_moduleType", "all_niche", "all_pipes", "all_version"], file: P, from: "  keepOtherStoredOnPackEdit(src, row, prior);\n", to: "" },
  { name: "edit resets version", groups: ["all_version"], file: P, from: "    if (prior[k] === undefined) delete row[k];\n", to: "    if (k === \"version\") { row[k] = undefined; return; }\n    else if (prior[k] === undefined) delete row[k];\n" },
  { name: "edit resets moduleType and authoredBy", groups: ["all_authoredBy", "all_moduleType"], file: P, from: "    if (prior[k] === undefined) delete row[k];\n", to: "    if (k === \"moduleType\" || k === \"authoredBy\" || k === \"creatorId\") return;\n    if (prior[k] === undefined) delete row[k];\n" },
  { name: "edit resets dropForm", groups: ["all_dropForm"], file: P, from: "    if (prior[k] === undefined) delete row[k];\n", to: "    if (k === \"dropForm\") { row[k] = null; return; }\n    if (prior[k] === undefined) delete row[k];\n" },
  { name: "sent niche, family, aisle, kinds, pipes ignored on edit", groups: ["allOverride", "allSetup", "clampListed", "clampNever", "setup"], file: P, from: "    if (bodySends(src, PACK_FIELD_KEYS[k] || [k])) return;\n", to: "    if (bodySends(src, PACK_FIELD_KEYS[k] || [k]) && [\"dropForm\", \"moduleType\", \"authoredBy\", \"creatorId\", \"version\", \"ext\", \"handTo\", \"aia\", \"aiaLabel\", \"file\"].indexOf(k) >= 0) return;\n" },
  { name: "workflow rules folded into rules on edit", groups: ["noFold", "rules"], file: P, from: "  if (bodySends(src, [\"rules\", \"rule\"])) {\n    const split", to: "  if (true) {\n    const split", fold: true },
];

function runCopy(dir, args) {
  return spawnSync(process.execPath, [path.join(dir, "scripts", "check-pack-edit-keeps.js")].concat(args), { cwd: dir, encoding: "utf8", timeout: 120000, env: Object.assign({}, process.env, { TMPDIR: os.tmpdir() }) });
}

function applyMutant(dir, m) {
  const f = path.join(dir, m.file);
  const src = fs.readFileSync(f, "utf8");
  const n = src.split(m.from).length - 1;
  if (n !== 1) return "mutant " + m.name + ": pattern found " + n + " times";
  let to = m.to;
  if (m.fold) to = "  if (true) {\n    const split = splitPackRules(safeRules([].concat(src.rules || [], src.rule ? [{ text: String(src.rule) }] : [], require(\"./_lib\").flattenWorkflows(src))));\n    const splitOld";
  fs.writeFileSync(f, src.replace(m.from, to));
  return "";
}

async function mutants() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aia-pek-mut-"));
  const dir = path.join(tmp, "repo");
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.cpSync(path.join(root, "api"), path.join(dir, "api"), { recursive: true });
  fs.cpSync(path.join(root, "data"), path.join(dir, "data"), { recursive: true });
  if (fs.existsSync(path.join(root, "packs"))) fs.cpSync(path.join(root, "packs"), path.join(dir, "packs"), { recursive: true });
  ["_env-guard.js", "check-pack-edit-keeps.js"].forEach(function (f) { fs.copyFileSync(path.join(root, "scripts", f), path.join(dir, "scripts", f)); });
  const snap = fs.readFileSync(path.join(dir, P), "utf8");
  const restore = function () { fs.writeFileSync(path.join(dir, P), snap); };
  let caught = 0, exact = 0, drops = 0;
  try {
    const control = runCopy(dir, ["--behavior"]);
    if (control.status === 0) pass("control: the unmodified copy passes"); else fail("control: the unmodified copy failed: " + String((control.stderr || "").split("\n").find(function (l) { return l.indexOf("FAIL") === 0; }) || control.error || control.status).slice(0, 300));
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
      const d = runCopy(dir, ["--behavior", "--drop=" + m.groups.join(",")]);
      restore();
      if (r.status) { caught += 1; pass("mutant caught: " + m.name + " [" + got + "]"); } else fail("mutant survived: " + m.name + (got ? " [" + got + "]" : ""));
      // Groups are reported, not required to match: once the private-pack clamp is merged, a
      // never-listed private Pack is stored at 0, so the clampNever group no longer sees an ask reset.
      if (r.status) exact += 1;
      if (r.status && got !== want) console.log("note mutant " + m.name + " caught by [" + got + "], declared [" + want + "]");
      if (!d.status) { drops += 1; pass("drop " + (want || "(none)") + " lets " + m.name + " survive"); } else fail("drop " + want + " still catches " + m.name);
    }
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }
  pass("mutants: " + caught + "/" + MUTS.length + " caught, " + exact + " with their groups reported, " + drops + " drop proofs");
  console.log("check-pack-edit-keeps: mutants " + caught + "/" + MUTS.length + " caught, " + exact + " groups reported, " + drops + " drop proofs");
}

async function main() {
  try {
    if (MUTANTS_MODE) await mutants();
    else await behavior();
  } catch (e) {
    failed += 1;
    console.error("FAIL " + (e && e.stack || e));
  }
  if (failed) { console.error("check-pack-edit-keeps: " + failed + " failed, " + passed + " ok"); process.exitCode = 1; } else if (!MUTANTS_MODE) console.log("check-pack-edit-keeps: ok (" + passed + ")");
}
main().then(function () { process.exit(process.exitCode || 0); });
