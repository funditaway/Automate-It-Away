#!/usr/bin/env node
require("./_env-guard");
// Your pack listings (/creators): editing a listing keeps whatever the creator did not change.
// On edit, the Yes body sends back every loaded rule (the one rule box shows only the first rule;
// a changed box changes only the first rule, a cleared box keeps the loaded rules), plus the loaded
// queue, dropHint, face (object only; a plain name is the listing's stand-in for no face) and
// useCategories. Workflows are not resent on edit: the listing shows each one twice, and resending
// them folds their rules into the pack rules again.
// The page runs in a node stub DOM (no jsdom) and its Yes posts go to the real desks API in-process,
// with a temp store. Node only, no new deps. Mutants run in memory on creators.js; no file is written.
// usage: node scripts/check-creators-edit-keep.js            (behavior)
//        node scripts/check-creators-edit-keep.js --mutants  (behavior, mutants, drop proofs)
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
process.on("unhandledRejection", function () {});
const MUTANTS_ON = process.argv.indexOf("--mutants") >= 0;
const JS = fs.readFileSync(path.join(root, "creators.js"), "utf8");

process.env.AIA_STORE_PATH = path.join(os.tmpdir(), "aia-creators-edit-keep-" + process.pid + ".json");
process.env.AIA_UPLOAD_DIR = path.join(os.tmpdir(), "aia-creators-edit-keep-up-" + process.pid);
const desks = require(path.join(root, "api", "_desks-http"));
const lib = require(path.join(root, "api", "_lib"));
const WS = "cek-desk";
const PIN = "58218";
const AUTH = { "x-workspace": WS, "x-pin": PIN };

function mr() {
  return { headers: {}, statusCode: 200, body: null, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; }, end() { return this; } };
}
async function api(method, body, query) {
  const res = mr();
  await desks({ method: method, headers: Object.assign({ "content-type": "application/json" }, AUTH), body: body || {}, query: query || {} }, res);
  return res;
}
function stored(id) {
  const row = (lib.mem.packs || []).find(function (p) { return p && p.id === id && p.workspace === WS; });
  return row ? JSON.parse(JSON.stringify(row)) : null;
}
async function seedDesk() {
  await lib.ready();
  if (!Array.isArray(lib.mem.workspaces)) lib.mem.workspaces = [];
  const s = { slug: WS, name: "cek", biz: "cek", pin: lib.hashPin(PIN), createdAt: new Date().toISOString(), people: [], rules: [] };
  lib.ensurePeople(s);
  lib.mem.workspaces.unshift(s);
}

// node stub DOM
function makeEl(id) {
  const el = {
    id: id, value: "", textContent: "", innerHTML: "", hidden: false, disabled: false, style: {}, handlers: {},
    classList: { on: {}, add(c) { this.on[c] = true; }, remove(c) { delete this.on[c]; }, contains(c) { return !!this.on[c]; } },
    addEventListener(ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); },
    closest() { return null; },
    querySelector() { return null; }
  };
  return el;
}
const IDS = ["list", "draft", "decide", "ok", "err", "form-title", "stage", "name", "does", "rule", "share", "ask", "fresh", "yes", "stop", "desk-line"];

function boot(src) {
  const els = {};
  IDS.forEach(function (id) { els[id] = makeEl(id); });
  const page = { els: els, posts: [] };
  const store = { aia_ws: WS, aia_pin: PIN };
  const sandbox = {
    document: { getElementById: function (id) { return els[id] || null; } },
    localStorage: { getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; }, setItem: function (k, v) { store[k] = String(v); } },
    fetch: async function (url, init) {
      const u = String(url);
      const method = (init && init.method) || "GET";
      const body = init && init.body ? JSON.parse(init.body) : {};
      const query = {};
      const qs = u.split("?")[1] || "";
      qs.split("&").filter(Boolean).forEach(function (kv) { const p = kv.split("="); query[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || ""); });
      if (method === "POST") page.posts.push(JSON.parse(JSON.stringify(body)));
      const res = await api(method, body, query);
      const status = res.statusCode;
      const out = res.body;
      return { ok: status >= 200 && status < 300, status: status, json: async function () { return JSON.parse(JSON.stringify(out == null ? {} : out)); } };
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: "creators.js" });
  page.fire = function (id, ev, arg) { (els[id].handlers[ev] || []).forEach(function (fn) { fn(arg); }); };
  page.edit = async function (id) {
    const btn = { getAttribute: function () { return id; } };
    page.fire("list", "click", { target: { closest: function (sel) { return sel === "[data-edit]" ? btn : null; } } });
    await settle();
  };
  page.save = async function () {
    page.fire("stage", "click");
    await settle();
    page.fire("yes", "click");
    await settle();
  };
  return page;
}
function tick() { return new Promise(function (r) { setImmediate(r); }); }
async function settle() { for (let i = 0; i < 12; i++) await tick(); }

// FULL is listed first with ask 25, so it carries a real stored price, then made private
// (unlist-pack) before the edit. A Pack saved private that was never listed is stored free.
const FULL = {
  action: "list-pack", visibility: "listed", status: "listed", name: "Queue Pack", does: "d1", ask: 25,
  rules: [{ text: "Rule one." }, { text: "Rule two." }, { text: "Rule three." }],
  workflows: [{ name: "W1", rules: [{ text: "wf one" }] }, { name: "W2", rules: [{ text: "wf two" }] }],
  queue: { badge: "My badge", empty: "Nothing yet", group: "kind" },
  dropHint: "Drop here", face: { who: "Customer" }, useCategories: ["Music"], fields: ["who:text"]
};
const PLAIN = { action: "private-pack", name: "Plain Pack", does: "p1", rules: [{ text: "Only one." }, { text: "Only two." }] };
const LISTED = Object.assign({}, FULL, { action: "list-pack", name: "Listed Pack", visibility: "listed", status: "listed" });

function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function texts(rows) { return (rows || []).map(function (r) { return typeof r === "string" ? r : String((r && r.text) || ""); }); }

// Load a listing into the form, optionally change fields, stage, Yes. Returns the Yes body and
// what the listing GET showed before the edit.
async function editThrough(page, create, change) {
  // Each fixture gets its own name, so it is a new Pack and not a re-save of an earlier one.
  seq += 1;
  const made = await api("POST", Object.assign({}, create, { name: create.name + " " + seq }), {});
  const id = made.body && made.body.pack && made.body.pack.id;
  if (create === FULL) {
    const before = stored(id) || {};
    const un = await api("POST", { action: "unlist-pack", id: id }, {});
    const after = stored(id) || {};
    setup.push({ listStatus: before.status, unlistStatus: un.statusCode, status: after.status, visibility: after.visibility, ask: after.ask });
  }
  await page.edit(id);
  const g = await api("GET", {}, { packs: "1", mine: "1", id: id });
  const L = g.body.pack;
  const before = { name: page.els.name.value, does: page.els.does.value, rule: page.els.rule.value, share: page.els.share.value };
  if (change) change(page.els);
  const n = page.posts.length;
  await page.save();
  const posts = page.posts.slice(n);
  return { id: id, L: L, before: before, posts: posts, body: posts[0] || null, stored: stored(id) };
}

let seq = 0;
const setup = [];

async function behavior(src, drop) {
  setup.length = 0;
  let bad = 0, good = 0;
  const failed = new Set();
  function check(g, cond, msg) {
    if (drop && drop.indexOf(g) >= 0) return;
    if (cond) { good += 1; if (!drop) console.log("ok " + g + ": " + msg); }
    else { bad += 1; failed.add(g); if (!drop) console.error("FAIL " + g + ": " + msg); }
  }
  try {
    // 1. edit, only the description changes
    {
      const p = boot(src);
      const e = await editThrough(p, FULL, function (els) { els.does.value = "d2 edited"; });
      const b = e.body || {};
      const su = setup[setup.length - 1] || {};
      check("setup", su.listStatus === "listed" && su.unlistStatus === 200 && su.status === "private" && su.visibility === "private" && su.ask === 25 && e.before.share === "private", "the Pack is listed first with ask 25, then made private, and the edit opens it private: " + JSON.stringify(su));
      check("load", e.before.rule === "Rule one." && e.before.does === "d1" && e.L.rules.length === 5, "Edit loads the listing; the rule box shows the first rule only (listing carries " + e.L.rules.length + " rules)");
      check("yes", e.posts.length === 1 && b.id === e.id && b.does === "d2 edited", "Update listing then Yes posts one save for the same listing");
      check("rules", same(b.rules, e.L.rules) && texts(b.rules).length === 5, "edit sends every loaded rule back as loaded: " + JSON.stringify(texts(b.rules)));
      check("workflows", !("workflows" in b) && !("sequences" in b) && !("workflowRows" in b), "edit does not resend workflows (listing workflowRows: " + (e.L.workflowRows || []).length + ")");
      check("queue", same(b.queue, e.L.queue) && b.queue && b.queue.badge === "My badge", "edit sends the loaded queue back: " + JSON.stringify(b.queue && b.queue.badge));
      check("drophint", b.dropHint === e.L.dropHint && b.dropHint === "Drop here", "edit sends the loaded dropHint back: " + JSON.stringify(b.dropHint));
      check("face", same(b.face, e.L.face) && b.face && b.face.who && b.face.who.label === "Customer", "edit sends the loaded face back: " + JSON.stringify(b.face));
      check("categories", same(b.useCategories, e.L.useCategories) && (b.useCategories || []).length === 1, "edit sends the loaded categories back: " + JSON.stringify((b.useCategories || []).map(function (c) { return c.id || c; })));
      check("kept", b.ask === 25 && b.aia === e.L.aia && b.action === "private-pack", "edit still sends the loaded ask, .aia name and private action");
      const st = e.stored || {};
      check("rules", same(st.rules, e.L.rules) && st.does === "d2 edited" && st.ask === 25, "after the edit the desk still holds every rule: " + JSON.stringify(texts(st.rules)));
      check("queue", same(st.queue, e.L.queue), "after the edit the desk still holds the queue badge " + JSON.stringify(st.queue && st.queue.badge));
      check("drophint", st.dropHint === "Drop here", "after the edit the desk still holds the dropHint " + JSON.stringify(st.dropHint));
      check("face", !!(st.face && st.face.who && st.face.who.label === "Customer"), "after the edit the desk still holds the face " + JSON.stringify(st.face));
      check("categories", (st.useCategories || []).length === 1, "after the edit the desk still holds the categories " + JSON.stringify((st.useCategories || []).map(function (c) { return c.id || c; })));
    }
    // 2. the creator changes the first rule: only the first rule changes
    {
      const p = boot(src);
      const e = await editThrough(p, FULL, function (els) { els.rule.value = "First rule changed."; });
      const want = JSON.parse(JSON.stringify(e.L.rules));
      want[0] = Object.assign({}, want[0], { text: "First rule changed." });
      check("rules", e.body && same(e.body.rules, want), "a changed rule box changes only the first rule; rules 2+ stay: " + JSON.stringify(texts(e.body && e.body.rules)));
      check("rules", same((e.stored || {}).rules, want), "the desk keeps rules 2+ after the first rule changes");
    }
    // 3. the creator clears the rule box: loaded rules stay (as on main)
    {
      const p = boot(src);
      const e = await editThrough(p, FULL, function (els) { els.rule.value = ""; });
      check("rules", e.body && same(e.body.rules, e.L.rules), "a cleared rule box keeps every loaded rule");
    }
    // 4. a listed pack stays listed and keeps its fields
    {
      const p = boot(src);
      const e = await editThrough(p, LISTED, function (els) { els.does.value = "listed edited"; });
      const b = e.body || {};
      check("rules", e.body && same(b.rules, e.L.rules), "listed edit sends every loaded rule");
      check("queue", same(b.queue, e.L.queue) && b.action === "list-pack" && b.visibility === "listed", "listed edit sends the loaded queue and stays listed");
    }
    // 5. a plain pack: no face stored (the listing shows the name), empty queue, no categories
    {
      const p = boot(src);
      const e = await editThrough(p, PLAIN, function (els) { els.does.value = "p2"; });
      const b = e.body || {};
      const st = e.stored || {};
      check("rules", e.body && same(b.rules, e.L.rules) && texts(b.rules).length === 2, "plain edit sends both loaded rules");
      check("face", e.body && !("face" in b) && e.L.face === e.L.name && /^Plain Pack \d+$/.test(e.L.name), "plain edit does not send the name stand-in as a face");
      check("face", st.face == null, "plain edit leaves face empty");
      check("rules", same(st.rules, e.L.rules) && st.dropHint === "" && (st.useCategories || []).length === 0, "plain edit keeps both rules as they were");
    }
    // 6. a new listing is unchanged: one rule from the box, nothing loaded
    {
      const p = boot(src);
      await settle();
      p.els.name.value = "Brand New";
      p.els.does.value = "n1";
      p.els.rule.value = "New rule.";
      p.els.share.value = "private";
      const n = p.posts.length;
      await p.save();
      const b = p.posts[n] || {};
      check("new", p.posts.length === n + 1 && !("id" in b) && same(b.rules, [{ text: "New rule." }]) && !("queue" in b) && !("face" in b), "a new listing still sends only the rule box");
    }
  } catch (e) {
    bad += 1; failed.add("crash"); if (!drop) console.error("FAIL crash " + (e && e.stack || e));
  }
  return { bad: bad, good: good, failed: Array.from(failed) };
}

function mut(name, groups, from, to) { return { name: name, groups: groups, from: from, to: to }; }
const RULES_LINE = "      if (kept.length) body.rules = kept;";
const MUTANTS = [
  mut("drop rules 2+", ["rules"], RULES_LINE, "      if (kept.length) body.rules = kept.slice(0, 1);"),
  mut("drop queue", ["queue"], "      if (loaded.queue && typeof loaded.queue === \"object\") body.queue = copy(loaded.queue);\n", ""),
  mut("drop dropHint", ["drophint"], "      if (typeof loaded.dropHint === \"string\") body.dropHint = loaded.dropHint;\n", ""),
  mut("drop face", ["face"], "      if (loaded.face && typeof loaded.face === \"object\") body.face = copy(loaded.face);\n", ""),
  mut("drop categories", ["categories"], "      if (Array.isArray(loaded.useCategories)) body.useCategories = copy(loaded.useCategories);\n", ""),
  mut("merge workflow rules into rules", ["workflows", "rules"], "    if (!editing && loaded && Array.isArray(loaded.workflowRows)", "    if (loaded && Array.isArray(loaded.workflowRows)")
];

(async function main() {
  await seedDesk();
  const base = await behavior(JS, null);
  if (!MUTANTS_ON) {
    if (base.bad) { console.error("check-creators-edit-keep: " + base.bad + " failed"); process.exit(1); }
    console.log("check-creators-edit-keep ok (" + base.good + " passed)");
    return;
  }
  if (base.bad) { console.error("check-creators-edit-keep: behavior failed; not running mutants"); process.exit(1); }
  let caught = 0, drops = 0, bad = 0;
  for (const mu of MUTANTS) {
    if (JS.split(mu.from).length !== 2) { bad += 1; console.error("FAIL anchor not unique or gone: " + mu.name); continue; }
    const msrc = JS.split(mu.from).join(mu.to);
    const hit = await behavior(msrc, null);
    const extra = hit.failed.filter(function (g) { return mu.groups.indexOf(g) < 0; });
    if (hit.bad && extra.length === 0 && mu.groups.some(function (g) { return hit.failed.indexOf(g) >= 0; })) { caught += 1; console.log("ok mutant caught by " + hit.failed.filter(function (g) { return mu.groups.indexOf(g) >= 0; }).join("+") + ": " + mu.name); }
    else { bad += 1; console.error("FAIL mutant " + mu.name + ": failed groups " + JSON.stringify(hit.failed) + ", declared " + JSON.stringify(mu.groups)); }
    const miss = await behavior(msrc, mu.groups);
    if (miss.bad === 0) { drops += 1; console.log("ok drop proof: with " + mu.groups.join("+") + " off, '" + mu.name + "' survives"); }
    else { bad += 1; console.error("FAIL drop proof: '" + mu.name + "' still caught by " + JSON.stringify(miss.failed)); }
  }
  console.log("check-creators-edit-keep: behavior " + base.good + " passed, mutants " + caught + "/" + MUTANTS.length + " caught, drop proofs " + drops + "/" + MUTANTS.length);
  if (bad) process.exit(1);
})().catch(function (e) { console.error("FAIL " + (e && e.stack || e)); process.exit(1); });
