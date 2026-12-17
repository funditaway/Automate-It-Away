#!/usr/bin/env node
require("./_env-guard");
// Speak a Pack on Create: Talk or type in #cs-words, tap Draft a pack (under Draft it), which posts
// studio-draft with kind pack. A draft pack shows first (name, one job, up to 3 Desk AIs). Stop posts
// nothing and keeps the words. Yes posts exactly one private-pack: ask 0, visibility private, up to
// 3 Desk AIs, no listing. Desk closed, drafting off, or no network: a starter from the words, nothing saved.
// The pack code lives in create-speak-pack.js, loaded by create.html right after create-simple.js.
// create-speak-pack.js may post only studio-draft and private-pack.
// Node only, no jsdom. Mutants run in memory on create-speak-pack.js; no file is written.
// usage: node scripts/check-create-speak-pack.js            (behavior)
//        node scripts/check-create-speak-pack.js --mutants  (behavior, mutants, drop proofs)
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
// A mutant may fire a fetch nobody awaits; a rejected one must not end the run.
process.on("unhandledRejection", function () {});
const MUTANTS_ON = process.argv.indexOf("--mutants") >= 0;
const JS = fs.readFileSync(path.join(root, "create-speak-pack.js"), "utf8");
const SIMPLE = fs.readFileSync(path.join(root, "create-simple.js"), "utf8");
const HTML = fs.readFileSync(path.join(root, "create.html"), "utf8");
const APPROVED = [
  "Draft a pack",
  "Your draft pack",
  "Private to this desk. Free, not listed, up to 3 Desk AIs. Yes saves it on this desk. Stop clears the draft and keeps your words.",
  "{name} is saved as a private pack on this desk. Not listed. Nothing was sent or charged."
];
const HEARD = "When a parent asks to change pickup, draft a reply";
const FIVE = [1, 2, 3, 4, 5].map(function (i) { return { name: "Lane " + i, does: "Drafts note " + i, steps: "qualify,do" }; });

function makeEl(tag, page) {
  const el = {
    tagName: String(tag || "div").toLowerCase(), attrs: {}, className: "", id: "", parts: [], hidden: false, disabled: false, value: "", handlers: {}, parentNode: null, page: page,
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    appendChild(c) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.parts.push(c); return c; },
    insertBefore(c, ref) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; const i = ref ? this.parts.indexOf(ref) : -1; if (i < 0) this.parts.push(c); else this.parts.splice(i, 0, c); return c; },
    removeChild(c) { this.parts = this.parts.filter(function (p) { return p !== c; }); c.parentNode = null; return c; },
    addEventListener(ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); },
    focus() { page.focused = this.id; }
  };
  Object.defineProperty(el, "textContent", {
    get() { return this.parts.map(function (p) { return p.text !== undefined ? p.text : p.textContent; }).join(""); },
    set(v) { this.parts = [{ text: String(v == null ? "" : v) }]; }
  });
  Object.defineProperty(el, "firstChild", { get() { return this.parts[0] || null; } });
  Object.defineProperty(el, "nextSibling", { get() { const p = this.parentNode; if (!p) return null; const i = p.parts.indexOf(this); return p.parts[i + 1] || null; } });
  return el;
}

const ASK_KIDS = ["cs-words", "cs-talk", "cs-quiet", "cs-heard", "cs-draft", "cs-note"];
const ROOT_KIDS = ["cs-step", "cs-ask", "cs-review", "cs-test", "cs-done", "cs-open", "cs-open-desk"];
const OTHER = ["cs-rules-list", "cs-name", "cs-job", "cs-watches", "cs-drafts", "cs-needs", "cs-src", "cs-try", "cs-edit", "cs-back", "cs-yes", "cs-stop", "cs-kill", "cs-review-note", "cs-test-note", "cs-samples", "cs-rules-note", "more-ways"];

function boot(src, opt) {
  const page = { calls: [], focused: "", stops: 0 };
  const els = {};
  function mk(id) { const e = makeEl(id === "cs-words" ? "textarea" : "div", page); e.id = id; els[id] = e; return e; }
  const cs = mk("cs");
  ROOT_KIDS.forEach(function (id) { cs.appendChild(mk(id)); });
  ASK_KIDS.forEach(function (id) { els["cs-ask"].appendChild(mk(id)); });
  OTHER.forEach(function (id) { cs.appendChild(mk(id)); });
  els["cs-talk"].className = "ghost";
  const store = opt.open ? { aia_ws: "Own Desk", aia_session: "tok" } : {};
  const doc = {
    getElementById: function (id) { return els[id] || null; },
    createElement: function (tag) { return makeEl(tag, page); }
  };
  const sandbox = {
    window: { AIACardRules: [], document: doc, AIASpeech: { canListen: function () { return true; }, stopTalk: function () { page.stops += 1; }, listen: function (okFn) { okFn(HEARD); } } },
    URLSearchParams: URLSearchParams,
    location: { search: "", hash: "" },
    localStorage: { getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; }, setItem: function (k, v) { store[k] = String(v); } },
    fetch: async function (url, init) {
      const body = JSON.parse(init.body);
      page.calls.push({ url: url, body: body });
      if (opt.net === "down") throw new Error("offline");
      if (body.action === "studio-draft") {
        if (opt.grok === "off") return { ok: true, json: async function () { return { ok: false, grok: "off", saved: false }; } };
        return { ok: true, json: async function () { return { ok: true, pack: { name: "School Pack", does: "Drafts school notes for me", kinds: "school,task", fields: "who:text", rule: "Draft only.", ais: FIVE } }; } };
      }
      if (body.action === "private-pack") {
        if (opt.save === "fail") return { ok: false, json: async function () { return { ok: false, error: "No." }; } };
        return { ok: true, json: async function () { return { ok: true, pack: { name: body.name }, charged: false }; } };
      }
      if (body.action === "save-ai") return { ok: true, json: async function () { return { ok: true, ai: { name: body.name } }; } };
      return { ok: false, json: async function () { return { ok: false, error: "no" }; } };
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(SIMPLE, sandbox, { filename: "create-simple.js" });
  vm.runInContext(src, sandbox, { filename: "create-speak-pack.js" });
  page.els = els;
  page.api = sandbox.window.AIACreateSpeakPack;
  page.find = function (id) {
    function walk(n) { if (!n || typeof n !== "object" || n.text !== undefined) return null; if (n.id === id) return n; for (const c of n.parts || []) { const h = walk(c); if (h) return h; } return null; }
    return walk(cs);
  };
  page.click = function (node) { const n = typeof node === "string" ? (els[node] || page.find(node)) : node; if (!n) throw new Error("no node " + node); (n.handlers.click || []).forEach(function (fn) { fn({ target: n }); }); };
  return page;
}
function tick() { return new Promise(function (r) { setImmediate(r); }); }
async function settle() { for (let i = 0; i < 8; i++) await tick(); }

async function behavior(src, drop) {
  let bad = 0, good = 0;
  const failed = new Set();
  function on(g) { return !drop || drop.indexOf(g) < 0; }
  function check(g, cond, msg) { if (!on(g)) return; if (cond) { good += 1; if (!MUTANTS_ON || !drop) log("ok " + g + ": " + msg); } else { bad += 1; failed.add(g); if (!drop) log("FAIL " + g + ": " + msg); } }
  const quiet = !!drop || src !== JS;
  function log(line) { if (!quiet) (line.indexOf("FAIL") === 0 ? console.error : console.log)(line); }
  try {
    // copy: the 4 approved strings, exact, and no other new string in the pack code.
    APPROVED.forEach(function (s, i) { check("copy", src.indexOf(JSON.stringify(s)) >= 0, "approved string " + (i + 1) + " is exact"); });
    const rest = SIMPLE;
    const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    // The Draft a pack ? tooltip: its class, tip id and its approved label (string 47, approved 2026-12-15).
    const TECH = ["aia-tip", "data-aia-tip", "draft-pack", "More about Draft a pack", "0 0 auto", "", " ", "{name}", "private-pack", "studio-draft", "pack", "private", "aia", "words", "/api/desks", "POST", "object", "string", "function", "type", "button", "click", "div", "p", "b", "h2", "article", "row-btns", "ghost", "yes", "stop", "hint", "cs-note", "cs-src", "cs-sample", "start", "err", " is-", ":", "cs-draft", "cs-draft-pack", "cs-pack-review", "cs-pack-src", "cs-pack-spec", "cs-pack-note-line", "cs-pack-decide", "cs-pack-yes", "cs-pack-stop", "cs-pack-note", "cs-words", "cs-note", "cs-ask", "cs-review", "cs-test", "cs-done", "cs-open", "cs-open-desk", "cs-step", "ask", "ok"];
    const lits = code.match(/"(?:[^"\\]|\\.)*"/g) || [];
    const unknown = lits.map(function (l) { return JSON.parse(l); }).filter(function (t) {
      return APPROVED.indexOf(t) < 0 && TECH.indexOf(t) < 0 && rest.indexOf(JSON.stringify(t)) < 0 && HTML.indexOf(">" + t + "<") < 0 && rest.indexOf(t) < 0;
    });
    check("copy", unknown.length === 0, "no unapproved new string in the pack code" + (unknown.length ? ": " + JSON.stringify(unknown) : ""));
    check("copy", !/innerHTML|insertAdjacentHTML|document\.write/.test(src), "built with textContent only");
    // actions: create-speak-pack.js posts only studio-draft and private-pack, once each, only to /api/desks.
    const acts = [];
    code.replace(/action:\s*"([a-z-]+)"/g, function (_, a) { acts.push(a); return _; });
    check("actions", acts.length === 2 && acts.indexOf("studio-draft") >= 0 && acts.indexOf("private-pack") >= 0, "create-speak-pack.js names only studio-draft and private-pack" + (acts.length !== 2 ? ": " + JSON.stringify(acts) : ""));
    const fetches = code.match(/fetch\(([^,]+),/g) || [];
    check("actions", fetches.length === 2 && fetches.every(function (f) { return f === 'fetch("/api/desks",'; }), "it fetches only /api/desks");
    check("actions", !/buy-pack|list-pack|publish-pack|submit-pack|install-pack|use-pack|save-ai|checkout|stripe|\/api\/pay/.test(code), "no buy, list, publish, install, or Desk AI save");
    // html: one script line, right after create-simple.js.
    check("html", HTML.split('<script src="create-speak-pack.js"><\/script>').length === 2 && HTML.indexOf('  <script src="create-simple.js"><\/script>\n  <script src="create-speak-pack.js"><\/script>\n') >= 0, "create.html loads create-speak-pack.js once, right after create-simple.js");
    check("html", HTML.indexOf('<script src="speech.js"><\/script>') < HTML.indexOf('<script src="create-speak-pack.js"><\/script>') && !/cs-pack|Draft a pack/.test(HTML), "speech.js loads first and create.html carries no pack markup");
    check("html", !/private-pack|kind: "pack"|create-speak-pack/.test(SIMPLE), "create-simple.js is not part of the pack path");

    // place + speech + kind + review + cap
    {
      const w = boot(src, { open: true });
      const ask = w.els["cs-ask"];
      const di = ask.parts.indexOf(w.els["cs-draft"]);
      const btn = w.find("cs-draft-pack");
      check("place", !!btn && btn.textContent === "Draft a pack" && btn.className === "ghost" && btn.getAttribute("type") === "button", "Draft a pack is a plain button");
      check("place", di === ASK_KIDS.indexOf("cs-draft") && !!btn && w.els["cs-draft"].nextSibling === btn.parentNode && btn.parentNode.className === "row-btns", "Draft a pack sits right below Draft it, and Draft it keeps its place");
      check("place", w.els["cs-draft"].handlers.click && w.els["cs-draft"].handlers.click.length === 2, "Draft it keeps its own handler; the pack file only closes its panel");
      const rv = w.find("cs-pack-review");
      check("review", !!rv && rv.hidden === true && rv.parentNode === w.els.cs && w.els.cs.parts.indexOf(rv) === w.els.cs.parts.indexOf(w.els["cs-done"]) - 1, "the draft pack panel is hidden in the Create card until asked");
      w.click("cs-talk");
      check("speech", w.els["cs-words"].value === HEARD && w.calls.length === 0, "speech lands in #cs-words and does not post");
      w.click(btn);
      await settle();
      const c0 = w.calls[0] || { body: {} };
      check("speech", c0.body.brief === HEARD, "Draft a pack drafts from the spoken words");
      check("kind", w.calls.length === 1 && c0.url === "/api/desks" && c0.body.action === "studio-draft" && c0.body.kind === "pack", "Draft a pack posts studio-draft with kind pack");
      check("kind", !w.calls.some(function (c) { return c.body.action === "private-pack" || c.body.action === "save-ai"; }), "drafting saves nothing");
      check("review", rv && rv.hidden === false && w.els["cs-ask"].hidden === true && w.els["cs-review"].hidden === true && w.els["cs-test"].hidden === true && w.els["cs-step"].hidden === true, "the draft pack shows before any save");
      const txt = rv ? rv.textContent : "";
      check("review", txt.indexOf("Your draft pack") >= 0 && txt.indexOf("School Pack") >= 0 && txt.indexOf("Drafts school notes for me") >= 0 && txt.indexOf(APPROVED[2]) >= 0, "it shows the heading, name, what it does, and the note");
      check("review", (function () { const y = w.find("cs-pack-yes"), s = w.find("cs-pack-stop"); return !!y && !!s && y.textContent === "Yes" && s.textContent === "Stop" && y.className === "yes" && s.className === "stop" && y.parentNode === s.parentNode && y.parentNode.className === "row-btns"; })(), "Yes and Stop sit together");
      const shown = FIVE.filter(function (a) { return txt.indexOf(a.name) >= 0; }).length;
      check("cap", shown === 3 && txt.indexOf("Lane 4") < 0 && txt.indexOf("Lane 5") < 0, "five drafted Desk AIs show as three");
      // yes
      w.click("cs-pack-yes");
      w.click("cs-pack-yes");
      await settle();
      const saves = w.calls.filter(function (c) { return c.body.action !== "studio-draft"; });
      const b = (saves[0] || { body: {} }).body;
      check("yes", saves.length === 1 && b.action === "private-pack", "Yes posts exactly one private-pack");
      check("yes", !w.calls.some(function (c) { return /list-pack|publish-pack|submit-pack|test-pack|buy-pack|save-ai/.test(c.body.action); }), "no listing, publish, submit, or buy");
      check("ask", b.ask === 0 && !w.calls.some(function (c) { return c.body.ask != null && c.body.ask !== 0; }), "the pack is free: ask 0");
      check("vis", b.visibility === "private", "visibility is private");
      check("cap", Array.isArray(b.ais) && b.ais.length === 3 && b.ais.every(function (a) { return a.name && a.does && a.prompt && Array.isArray(a.steps); }), "the saved pack carries three Desk AIs, each with name, does, prompt, steps");
      check("yes", w.els["cs-done"].hidden === false && w.els["cs-done"].textContent === "School Pack is saved as a private pack on this desk. Not listed. Nothing was sent or charged." && w.els["cs-open-desk"].hidden === false && rv.hidden === true, "Yes shows the saved note and Open this desk");
      w.click("cs-pack-yes");
      await settle();
      check("yes", w.calls.filter(function (c) { return c.body.action === "private-pack"; }).length === 1, "a late Yes tap saves nothing more");
    }
    // stop
    {
      const w = boot(src, { open: true });
      w.els["cs-words"].value = "Typed words for a pack";
      w.click("cs-draft-pack");
      await settle();
      check("kind", (w.calls[0] || { body: {} }).body.brief === "Typed words for a pack", "typed words feed Draft a pack");
      const n = w.calls.length;
      w.click("cs-pack-stop");
      await settle();
      check("stop", w.calls.length === n, "Stop posts nothing");
      check("stop", w.els["cs-words"].value === "Typed words for a pack" && w.els["cs-ask"].hidden === false && w.find("cs-pack-review").hidden === true && w.els["cs-step"].hidden === false, "Stop returns to the words and keeps them");
      check("stop", w.els["cs-note"].textContent === "Stopped. The draft is cleared. Your words are still here.", "Stop says the draft is cleared");
      w.click("cs-pack-yes");
      await settle();
      check("stop", w.calls.length === n, "Yes after Stop saves nothing");
    }
    // offline paths
    {
      const w = boot(src, { open: false });
      w.els["cs-words"].value = "Remind me about bills";
      w.click("cs-draft-pack");
      await settle();
      check("offline", w.calls.length === 0 && w.find("cs-pack-review").hidden === false && w.els["cs-open"].hidden === false, "desk closed: a starter from the words, nothing posted");
      w.click("cs-pack-yes");
      await settle();
      check("offline", w.calls.length === 0 && w.find("cs-pack-note").textContent === "Open your desk first. Nothing was saved.", "Yes with the desk closed posts nothing");
    }
    {
      const w = boot(src, { open: true, grok: "off" });
      w.els["cs-words"].value = "Remind me about bills";
      w.click("cs-draft-pack");
      await settle();
      check("offline", w.calls.length === 1 && w.find("cs-pack-review").hidden === false && w.find("cs-pack-src").textContent === "AIA did not draft this time. This starter is made from your words.", "drafting off: a starter, nothing saved");
    }
    {
      const w = boot(src, { open: true, net: "down" });
      w.els["cs-words"].value = "Remind me about bills";
      w.click("cs-draft-pack");
      await settle();
      check("offline", w.calls.every(function (c) { return c.body.action === "studio-draft"; }) && w.find("cs-pack-review").hidden === false, "no network: a starter, nothing saved");
      w.click("cs-pack-yes");
      await settle();
      check("offline", w.find("cs-pack-note").textContent === "Could not reach the desk. Nothing was saved." && w.els["cs-done"].hidden !== false, "no network on Yes: says nothing was saved");
    }
    {
      const w = boot(src, { open: true });
      w.click("cs-draft-pack");
      await settle();
      check("offline", w.calls.length === 0 && w.els["cs-note"].textContent === "Say what you want automated first.", "empty words post nothing");
    }
    // the Desk AI path is untouched
    {
      const w = boot(src, { open: true });
      w.els["cs-words"].value = "Draft a reply";
      w.click("cs-draft");
      await settle();
      check("ai", w.calls.length === 1 && w.calls[0].body.kind === "ai" && w.els["cs-review"].hidden === false && w.find("cs-pack-review").hidden === true, "Draft it still drafts one Desk AI");
    }
    // steps: create-simple step changes close the draft pack and bring #cs-step back
    for (const id of ["cs-back", "cs-stop", "cs-kill", "cs-edit"]) {
      const w = boot(src, { open: true });
      w.els["cs-words"].value = "Words for a pack";
      w.click("cs-draft-pack");
      await settle();
      const rv = w.find("cs-pack-review");
      const before = rv && rv.hidden === false && w.els["cs-step"].hidden === true;
      w.click(id);
      await settle();
      check("steps", before && rv.hidden === true && w.els["cs-step"].hidden === false, id + " closes the draft pack and shows the step line");
      w.click("cs-pack-yes");
      await settle();
      check("steps", !w.calls.some(function (c) { return c.body.action === "private-pack"; }), "after " + id + ", a stale Yes saves nothing");
    }
    {
      const w = boot(src, { open: true });
      w.els["cs-words"].value = "Words for a pack";
      w.click("cs-draft-pack");
      w.click("cs-draft");
      await settle();
      check("steps", w.els["cs-review"].hidden === false && w.find("cs-pack-review").hidden === true && w.els["cs-step"].hidden === false, "Draft it during a pack draft wins; a late pack draft does not cover it");
    }
    // server shape
    {
      const w = boot(src, { open: true });
      const body = w.api.packBody(w.api.packSpec("x", { name: "School Pack", does: "Drafts", kinds: "school", fields: "who:text", rule: "Draft only.", ais: FIVE }));
      process.env.AIA_STORE_PATH = process.env.AIA_STORE_PATH || path.join(os.tmpdir(), "aia-speak-pack-" + process.pid + ".json");
      let made = null;
      try { made = require(path.join(root, "api", "_ais.js")).normalizeAis(body.ais, "own-desk"); } catch (e) { made = null; }
      check("shape", Array.isArray(made) && made.length === 3 && made.every(function (a, i) { return a.name === body.ais[i].name && a.does === body.ais[i].does && a.draftOnly === true; }) && Number(body.ask || 0) === 0 && Array.isArray(body.rules) && body.rules[0] && body.rules[0].text === "Draft only." && Array.isArray(body.kinds) && Array.isArray(body.fields), "the server Desk AI shape takes every saved Desk AI as is");
      check("shape", body.ais.length <= 3 && body.ask === 0 && body.visibility === "private", "packBody caps and keeps it free and private");
    }
  } catch (e) {
    bad += 1; failed.add("crash"); if (!drop && src === JS) console.error("FAIL crash " + (e && e.stack || e));
  }
  return { bad: bad, good: good, failed: Array.from(failed) };
}

function mut(name, groups, from, to) { return { name: name, groups: groups, from: from, to: to }; }
const STOP_AT = "    stopVoice();\n    closePack();\n    [\"cs-review\"";
const SAVE_EARLY = "      showPackReview(spec || packSpec(words, null), why);";
const MUTANTS = [
  mut("kind ai instead of pack", ["kind"], 'brief: words, kind: "pack" }', 'brief: words, kind: "ai" }'),
  mut("save before Yes", ["kind", "yes", "offline", "actions", "steps"], SAVE_EARLY, SAVE_EARLY + '\n      fetch("/api/desks", { method: "POST", headers: hdr(), body: JSON.stringify(packBody(spec || packSpec(words, null))) });'),
  mut("Stop still posts", ["stop", "actions"], STOP_AT, STOP_AT.replace("    closePack();", "    fetch(\"/api/desks\", { method: \"POST\", headers: hdr(), body: JSON.stringify(packBody(pendingPack)) });\n    closePack();")),
  mut("another action added", ["actions", "copy"], 'action: "private-pack",', 'action: "private-pack",\n      also: { action: "install-pack" },'),
  mut("no close on Create step changes", ["steps", "place"], 'if (n && n.addEventListener) n.addEventListener("click", closePack);', "if (n && n.addEventListener) void n;"),
  mut("ask 9", ["ask", "shape"], 'ask: 0,\n      visibility: "private",', 'ask: 9,\n      visibility: "private",'),
  mut("no 3 Desk AI cap", ["cap", "shape"], "var PACK_AI_MAX = 3;", "var PACK_AI_MAX = 9;"),
  mut("list-pack instead of private-pack", ["yes", "copy", "actions"], 'action: "private-pack",', 'action: "list-pack",'),
  mut("publish-pack instead of private-pack", ["yes", "copy", "actions"], 'action: "private-pack",', 'action: "publish-pack",'),
  mut("visibility listed", ["vis", "shape", "copy"], 'ask: 0,\n      visibility: "private",', 'ask: 0,\n      visibility: "listed",')
].concat(APPROVED.map(function (s, i) {
  return mut("string drift " + (i + 1), i === 3 ? ["copy", "yes"] : (i === 2 ? ["copy", "review"] : (i === 1 ? ["copy"] : ["copy", "place"])), JSON.stringify(s), JSON.stringify(s.replace(/\.?$/, "!")));
}));

(async function main() {
  const base = await behavior(JS, null);
  if (!MUTANTS_ON) {
    if (base.bad) { console.error("check-create-speak-pack: " + base.bad + " failed"); process.exit(1); }
    console.log("check-create-speak-pack ok (" + base.good + " passed)");
    return;
  }
  if (base.bad) { console.error("check-create-speak-pack: behavior failed; not running mutants"); process.exit(1); }
  let caught = 0, drops = 0, bad = 0;
  for (const mu of MUTANTS) {
    if (JS.split(mu.from).length !== 2) { bad += 1; console.error("FAIL anchor not unique or gone: " + mu.name); continue; }
    const src = JS.split(mu.from).join(mu.to);
    const hit = await behavior(src, null);
    const extra = hit.failed.filter(function (g) { return mu.groups.indexOf(g) < 0; });
    if (hit.bad && extra.length === 0 && mu.groups.every(function (g) { return hit.failed.indexOf(g) >= 0; })) { caught += 1; console.log("ok mutant caught by " + mu.groups.join("+") + ": " + mu.name); }
    else { bad += 1; console.error("FAIL mutant " + mu.name + ": failed groups " + JSON.stringify(hit.failed) + ", declared " + JSON.stringify(mu.groups)); }
    const miss = await behavior(src, mu.groups);
    if (miss.bad === 0) { drops += 1; console.log("ok drop proof: with " + mu.groups.join("+") + " off, '" + mu.name + "' survives"); }
    else { bad += 1; console.error("FAIL drop proof: '" + mu.name + "' still caught by " + JSON.stringify(miss.failed)); }
  }
  console.log("check-create-speak-pack: behavior " + base.good + " passed, mutants " + caught + "/" + MUTANTS.length + " caught, drop proofs " + drops + "/" + MUTANTS.length);
  if (bad) process.exit(1);
})().catch(function (e) { console.error("FAIL " + (e && e.stack || e)); process.exit(1); });
