#!/usr/bin/env node
"use strict";
require("./_env-guard");
// ABL-15 Slice W3: sponsor controls and worker draft review on screen. Page side only, no network.
// Runs the real account-settings.js and creators.js in a small DOM stub with fake replies.
//   wording   approved section 11 lines on screen, word for word
//   human     "Your AI Workers" only for a signed-in human account; signed out makes no call
//   actions   all 6 W1 POST /api/account actions wired: ai-worker-list, ai-worker-add,
//             ai-worker-pause, ai-worker-resume, ai-worker-shut-off, ai-worker-new-key
//   once      the one-time key shows once, and is cleared on the next action or reload
//   storage   the one-time key is never written to localStorage, sessionStorage, cookies or the URL
//   xss       worker names, ids, keys, pack titles and notes render as text, never as HTML
//   review    creators.js shows "Built by an AI Worker" on worker packs and "Waiting for your review"
//             on waiting worker drafts, with "Publish" and "Send back"
//   yesstop   Publish and Send back only stage the existing Yes/Stop step; nothing is sent before Yes
//   hold      no money movement, Buy or payout controls
//   words     no finance or securities words in the new screen code
//   files     desk.html, account.html, account-security.js and api/ are not part of this slice;
//             package.json runs this check and keeps check-header-cls-early.js last
// Usage: node scripts/check-ai-workers-ui.js
//        node scripts/check-ai-workers-ui.js --mutants
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const { spawnSync } = require("child_process");

const args = process.argv.slice(2);
const MUTANTS = args.indexOf("--mutants") >= 0;
const REPORT = args.indexOf("--report") >= 0;
const DROP = (args.find((a) => a.indexOf("--drop=") === 0) || "").slice(7);
const DROPPED = {};
DROP.split(",").filter(Boolean).forEach((g) => { DROPPED[g] = true; });
const root = path.resolve(args.filter((a) => a.indexOf("--") !== 0)[0] || path.join(__dirname, ".."));
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const L = {
  tag: "AI Worker",
  built: "Built by an AI Worker",
  title: "Your AI Workers",
  add: "Add an AI Worker",
  once: "Copy this key now. It won't be shown again.",
  newkey: "New key",
  pause: "Pause",
  resume: "Resume",
  off: "Shut off",
  paused: "Paused. This AI Worker can't save drafts until you resume it.",
  offLine: "Shut off. Its key no longer works, and its public packs are private again.",
  waiting: "Waiting for your review",
  publish: "Publish",
  back: "Send back"
};
const ACTIONS = ["ai-worker-list", "ai-worker-add", "ai-worker-pause", "ai-worker-resume", "ai-worker-shut-off", "ai-worker-new-key"];
const KEY1 = "aia_wk_ONCE_key_shown_once_0123456789";
const KEY2 = "aia_wk_ONCE_key_rotated_9876543210";
const EVIL = '<img src=x onerror="alert(1)">';
const EVIL2 = "<script>alert(2)<\/script>";

let passed = 0;
let failed = 0;
const failedGroups = {};
function pass(msg) { passed += 1; if (!REPORT) console.log("ok   " + msg); }
function check(group, cond, msg) {
  if (DROPPED[group]) return;
  if (cond) { pass(msg); return; }
  failed += 1;
  failedGroups[group] = true;
  if (REPORT) console.log("GROUPFAIL " + group);
  console.error("FAIL [" + group + "] " + msg);
}

// ---------- DOM stub ----------
function makeEl(tag, doc) {
  const el = {
    tagName: String(tag).toLowerCase(), attrs: {}, className: "", id: "", parts: [], hidden: false, disabled: false,
    type: "", name: "", value: "", checked: false, selected: false, maxLength: -1, handlers: {}, parentNode: null,
    style: {}, _html: "",
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === "id") this.id = String(v); },
    getAttribute(k) { if (k === "id" && this.id) return this.id; return k in this.attrs ? this.attrs[k] : null; },
    appendChild(c) { c.parentNode = this; this.parts.push(c); return c; },
    removeChild(c) { this.parts = this.parts.filter((p) => p !== c); c.parentNode = null; return c; },
    addEventListener(ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); },
    click() { (this.handlers.click || []).forEach((fn) => fn({ target: this })); },
    fire(ev, e) { (this.handlers[ev] || []).forEach((fn) => fn(e || { target: this })); },
    closest(sel) {
      let n = this;
      while (n) { if (matches(n, sel)) return n; n = n.parentNode; }
      return null;
    },
    querySelector(sel) {
      let hit = null;
      walk(this, (n) => { if (hit || n === this) return; if (matches(n, sel)) hit = n; });
      return hit;
    },
    querySelectorAll(sel) { const out = []; walk(this, (n) => { if (n !== this && matches(n, sel)) out.push(n); }); return out; },
    set textContent(v) { this.parts = [{ text: String(v == null ? "" : v) }]; this._html = ""; },
    get textContent() { return this.parts.map((p) => p.text !== undefined ? p.text : p.textContent).join(""); },
    get firstChild() { return this.parts[0] || null; },
    get childNodes() { return this.parts; },
    classList: null
  };
  el.classList = {
    add(c) { if (!hasClass(el, c)) el.className = (el.className ? el.className + " " : "") + c; },
    remove(c) { el.className = String(el.className || "").split(/\s+/).filter((x) => x && x !== c).join(" "); },
    contains(c) { return hasClass(el, c); }
  };
  Object.defineProperty(el, "innerHTML", {
    set(v) {
      el._html = String(v);
      el.parts = parseHTML(String(v), doc);
      el.parts.forEach((p) => { p.parentNode = el; });
    },
    get() { return el._html || serialize(el); }
  });
  return el;
}
function hasClass(el, c) { return String(el.className || "").split(/\s+/).indexOf(c) >= 0; }
function matches(n, sel) {
  if (!n || !n.tagName) return false;
  if (sel === "input:checked") return n.tagName === "input" && n.checked;
  if (sel === "b") return n.tagName === "b";
  const m = /^\[([a-z-]+)\]$/.exec(sel);
  if (m) return n.getAttribute(m[1]) != null;
  if (sel[0] === "#") return n.id === sel.slice(1);
  if (sel[0] === ".") return hasClass(n, sel.slice(1));
  return n.tagName === sel;
}
function decode(s) {
  return String(s).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
// Tiny HTML parser: enough for the listing markup creators.js writes.
function parseHTML(html, doc) {
  const rootNode = { parts: [], tagName: "#root" };
  const stack = [rootNode];
  const re = /<\/?([a-zA-Z0-9]+)((?:\s+[a-zA-Z-]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/g;
  let m;
  while ((m = re.exec(html))) {
    if (m[3] != null) { stack[stack.length - 1].parts.push({ text: decode(m[3]) }); continue; }
    const closing = m[0][1] === "/";
    if (closing) { if (stack.length > 1) stack.pop(); continue; }
    const el = doc.createElement(m[1]);
    const ar = /([a-zA-Z-]+)(?:="([^"]*)")?/g;
    let a;
    while ((a = ar.exec(m[2] || ""))) {
      if (a[1] === "class") el.className = decode(a[2] || "");
      else el.setAttribute(a[1], decode(a[2] || ""));
    }
    stack[stack.length - 1].parts.push(el);
    el.parentNode = stack[stack.length - 1];
    if (!/\/\s*>$/.test(m[0]) && ["input", "br", "img"].indexOf(el.tagName) < 0) stack.push(el);
  }
  return rootNode.parts;
}
function escText(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
function serialize(el) {
  return el.parts.map((p) => p.text !== undefined ? escText(p.text) : "<" + p.tagName + ">" + serialize(p) + "</" + p.tagName + ">").join("");
}
function rawHTML(el) {
  // Serialized markup plus any HTML string assigned through innerHTML, so injected tags show up.
  return (el._html || "") + serialize(el);
}
function walk(el, fn) { fn(el); (el.parts || []).forEach((p) => { if (p && p.tagName) walk(p, fn); }); }
function find(el, pred) { const out = []; if (!el) return out; walk(el, (n) => { if (pred(n)) out.push(n); }); return out; }
function buttons(el, label) { return find(el, (n) => n.tagName === "button" && n.textContent === label); }
function byId(doc, id) {
  if (doc._byId[id]) return doc._byId[id];
  for (const k of Object.keys(doc._byId)) {
    const hit = find(doc._byId[k], (n) => n.id === id)[0];
    if (hit) return hit;
  }
  return null;
}
const tick = () => new Promise((r) => setImmediate(r));
async function settle() { for (let i = 0; i < 12; i++) await tick(); }

function makeDoc(ids) {
  const doc = { _byId: {} };
  doc.createElement = (t) => makeEl(t, doc);
  doc.getElementById = (id) => {
    if (doc._byId[id]) return doc._byId[id];
    for (const k of Object.keys(doc._byId)) {
      const hit = find(doc._byId[k], (n) => n.id === id)[0];
      if (hit) return hit;
    }
    return null;
  };
  (ids || []).forEach((id) => { const e = makeEl(id.indexOf("list") >= 0 || id === "draft" ? "div" : "div", doc); e.id = id; doc._byId[id] = e; });
  return doc;
}
function makeStorage(init, writes) {
  const bag = Object.assign({}, init || {});
  return {
    getItem(k) { return k in bag ? bag[k] : null; },
    setItem(k, v) { writes.push([k, String(v)]); bag[k] = String(v); },
    removeItem(k) { delete bag[k]; },
    _bag: bag
  };
}

// ---------- account-settings.js ----------
function settingsFor(kind) {
  return {
    profile: { available: true, kind: kind, kindChoices: ["human", "ai", "si"], name: "Pat" },
    talk: { available: false }, desks: { available: false }, automations: { available: false }, look: { available: false },
    secrets: { available: false }, history: []
  };
}
function worker(id, name, status) {
  return { id: id, name: name, desk: "aia", sponsorId: "acct_1", createdAt: "", status: status, keys: [], draftsToday: { day: "", n: 0 } };
}
function accountWorld(opts) {
  opts = opts || {};
  const doc = makeDoc(["acct-settings"]);
  const mount = doc._byId["acct-settings"];
  mount.hidden = true;
  const writes = [];
  const logs = [];
  const calls = [];
  const state = { workers: (opts.workers || []).map((w) => Object.assign({}, w)) };
  const ls = makeStorage(opts.storage || {}, writes);
  const ss = makeStorage({}, writes);
  const reply = (url, init) => {
    if (String(url).indexOf("settings=1") >= 0) return { status: 200, data: { ok: true, settings: settingsFor(opts.kind || "human") } };
    const body = init && init.body ? JSON.parse(init.body) : {};
    const a = body.action;
    if (opts.listRefused && a === "ai-worker-list") return { status: 403, data: { ok: false, error: "Sign in again to change your account." } };
    if (a === "ai-worker-list") return { status: 200, data: { ok: true, aiWorkers: state.workers } };
    if (a === "ai-worker-add") {
      const w = worker("wk_new", String(body.name || ""), "active");
      state.workers.push(w);
      return { status: 200, data: { ok: true, key: KEY1, aiWorker: w, hint: L.once } };
    }
    const hit = state.workers.find((w) => w.id === body.id);
    if (!hit) return { status: 404, data: { ok: false, error: "No AI Worker with that id." } };
    if (a === "ai-worker-pause") { hit.status = "paused"; return { status: 200, data: { ok: true, aiWorker: hit } }; }
    if (a === "ai-worker-resume") { hit.status = "active"; return { status: 200, data: { ok: true, aiWorker: hit } }; }
    if (a === "ai-worker-new-key") return { status: 200, data: { ok: true, key: KEY2, aiWorker: hit, hint: L.once } };
    if (a === "ai-worker-shut-off") { hit.status = "off"; return { status: 200, data: { ok: true, aiWorker: hit, message: L.offLine } }; }
    return { status: 400, data: { ok: false } };
  };
  const sandbox = {
    document: doc, Date, JSON, Array, Object, String, Promise, Math,
    localStorage: ls, sessionStorage: ss,
    console: { log: (...a) => logs.push(a.join(" ")), error: (...a) => logs.push(a.join(" ")), warn: (...a) => logs.push(a.join(" ")), info: (...a) => logs.push(a.join(" ")) },
    fetch(url, init) {
      calls.push({ url: String(url), init: init || {}, body: init && init.body ? JSON.parse(init.body) : null });
      const r = reply(url, init);
      return Promise.resolve({ ok: r.status >= 200 && r.status < 300, status: r.status, json() { return Promise.resolve(r.data); } });
    }
  };
  let cookie = "";
  Object.defineProperty(sandbox, "cookieJar", { value: () => cookie });
  sandbox.document.cookie = "";
  Object.defineProperty(doc, "cookie", { get() { return cookie; }, set(v) { cookie = String(v); } });
  sandbox.window = sandbox;
  sandbox.location = { href: "https://example.test/account", search: "", hash: "" };
  vm.createContext(sandbox);
  vm.runInContext(read("account-settings.js"), sandbox, { filename: "account-settings.js" });
  return { doc, mount, calls, writes, logs, state, sandbox, cookie: () => cookie };
}
const SIGNED = { aia_ws: "aia", aia_session: "tok123" };
function card(w) { return byId(w.doc, "acct-ai-workers"); }
function posts(w) { return w.calls.filter((c) => c.init.method === "POST" && c.body && String(c.body.action || "").indexOf("ai-worker-") === 0); }
function stored(w) { return JSON.stringify(w.writes) + " " + w.cookie() + " " + w.sandbox.location.href + " " + w.sandbox.location.search + " " + w.sandbox.location.hash + " " + w.logs.join(" "); }

async function accountBehavior() {
  const src = read("account-settings.js");
  ACTIONS.forEach((a) => check("actions", src.indexOf('"' + a + '"') >= 0, "account-settings.js names " + a));
  check("xss", !/innerHTML|insertAdjacentHTML|outerHTML|document\.write/.test(src), "account-settings.js never writes HTML");
  check("storage", !/sessionStorage|document\.cookie|console\./.test(src.slice(src.indexOf("ABL-15 Slice W3"))), "worker code never touches sessionStorage, cookies or the console");

  // signed out
  {
    const w = accountWorld({ storage: {} });
    await settle();
    check("human", w.calls.length === 0, "signed out: no request");
    check("human", !card(w), "signed out: no Your AI Workers card");
  }
  // ai account
  {
    const w = accountWorld({ storage: SIGNED, kind: "ai", workers: [worker("wk_1", "Drafter", "active")] });
    await settle();
    check("human", !posts(w).length, "ai account: no ai-worker call");
    check("human", !card(w), "ai account: no Your AI Workers card");
  }
  // list refused (not proven by password)
  {
    const w = accountWorld({ storage: SIGNED, listRefused: true });
    await settle();
    check("human", !card(w), "refused list: no Your AI Workers card");
  }

  const w = accountWorld({ storage: SIGNED, workers: [worker("wk_1", "Drafter " + EVIL, "active"), worker("wk_2", "Helper", "paused"), worker("wk_3", "Old one", "off")] });
  await settle();
  const c = card(w);
  check("human", !!c, "human account: Your AI Workers card shown");
  check("wording", !!c && find(c, (n) => n.tagName === "h2" && n.textContent === L.title).length === 1, "card heading is \"Your AI Workers\"");
  const listCall = posts(w).filter((p) => p.body.action === "ai-worker-list");
  check("actions", listCall.length === 1 && listCall[0].url === "/api/account", "loads with POST /api/account ai-worker-list");
  check("actions", listCall.length === 1 && listCall[0].init.headers["X-Session"] === "tok123" && listCall[0].init.headers["X-Workspace"] === "aia", "list sends the signed-in seat headers");
  check("wording", buttons(c, L.add).length === 1, "one \"Add an AI Worker\" button");
  const rows = find(c, (n) => hasClass(n, "acct-desk"));
  check("actions", rows.length === 3, "three workers listed, got " + rows.length);
  check("xss", rawHTML(w.mount).indexOf("<img") < 0 && rawHTML(w.mount).indexOf("<script") < 0, "hostile worker name is not HTML");
  check("xss", !!c && c.textContent.indexOf(EVIL) >= 0, "hostile worker name shown as text");
  const r1 = rows[0], r2 = rows[1], r3 = rows[2];
  check("wording", !!r1 && buttons(r1, L.pause).length === 1 && buttons(r1, L.off).length === 1, "active worker has Pause and Shut off");
  check("actions", !!r1 && buttons(r1, L.newkey).length === 1, 'active worker has a "New key" control');
  check("wording", !!r1 && buttons(r1, L.once).length === 0 && buttons(r1, L.newkey).length === 1, 'the rotation button reads "New key", not the one-time banner line');
  check("wording", !!r2 && r2.textContent.indexOf(L.paused) >= 0 && buttons(r2, L.resume).length === 1 && buttons(r2, L.pause).length === 0, "paused worker shows the paused line and Resume");
  check("wording", !!r3 && r3.textContent.indexOf(L.offLine) >= 0, "shut-off worker shows the shut-off line");
  check("actions", !!r3 && find(r3, (n) => n.tagName === "button").length === 0, "shut-off worker has no buttons");
  check("hold", !!c && !/\bBuy\b|Cash.?out|Send money|Pay\b|payout/i.test(c.textContent), "no Buy, cash-out or payout control");

  // pause
  if (r1) buttons(r1, L.pause)[0] && buttons(r1, L.pause)[0].click();
  await settle();
  let last = posts(w).filter((p) => p.body.action === "ai-worker-pause").pop();
  check("actions", !!last && last.body.id === "wk_1" && last.url === "/api/account", "Pause posts ai-worker-pause for that worker");
  check("wording", !!card(w) && card(w).textContent.indexOf(L.paused) >= 0 && buttons(card(w), L.resume).length >= 1, "after Pause the paused line and Resume show");

  // resume
  const rb = buttons(card(w), L.resume)[0];
  if (rb) rb.click();
  await settle();
  last = posts(w).filter((p) => p.body.action === "ai-worker-resume").pop();
  check("actions", !!last && last.body.id === "wk_1", "Resume posts ai-worker-resume for that worker");

  // add
  const nameInput = byId(w.doc, "acct-ai-workers-name") || find(card(w), (n) => n.tagName === "input")[0];
  if (nameInput) nameInput.value = "New helper";
  const addBtn = buttons(card(w), L.add)[0];
  if (addBtn) addBtn.click();
  await settle();
  last = posts(w).filter((p) => p.body.action === "ai-worker-add").pop();
  check("actions", !!last && last.body.name === "New helper", "Add an AI Worker posts ai-worker-add with the name");
  let text = card(w) ? card(w).textContent : "";
  check("once", text.split(KEY1).length - 1 === 1, "the new key shows exactly once");
  check("wording", text.indexOf(L.once) >= 0, "the one-time key shows \"Copy this key now. It won't be shown again.\"");
  const banner = byId(w.doc, "acct-ai-workers-once");
  check("wording", !!banner && banner.textContent.indexOf(L.once) === 0, "the one-time banner reads \"Copy this key now. It won't be shown again.\"");
  check("storage", stored(w).indexOf(KEY1) < 0, "the one-time key is not written to storage, cookies, URL or console");

  // new key rotates and replaces the shown key
  const nk = buttons(card(w), L.newkey)[0];
  if (nk) nk.click();
  await settle();
  last = posts(w).filter((p) => p.body.action === "ai-worker-new-key").pop();
  check("actions", !!last && !!last.body.id, "new-key control posts ai-worker-new-key");
  text = card(w) ? card(w).textContent : "";
  check("once", text.indexOf(KEY2) >= 0 && text.indexOf(KEY1) < 0, "new key replaces the earlier one-time key");
  check("storage", stored(w).indexOf(KEY2) < 0 && stored(w).indexOf(KEY1) < 0, "rotated key is not written to storage, cookies, URL or console");

  // next action clears the key
  const pb = buttons(card(w), L.pause)[0];
  if (pb) pb.click();
  await settle();
  text = card(w) ? card(w).textContent : "";
  check("once", text.indexOf(KEY2) < 0 && text.indexOf(KEY1) < 0, "the next action clears the one-time key");

  // shut off
  const target = find(card(w), (n) => hasClass(n, "acct-desk")).filter((r) => buttons(r, L.off).length)[0];
  const ob = target && buttons(target, L.off)[0];
  if (ob) ob.click();
  await settle();
  last = posts(w).filter((p) => p.body.action === "ai-worker-shut-off").pop();
  check("actions", !!last && !!last.body.id, "Shut off posts ai-worker-shut-off");
  check("wording", !!card(w) && card(w).textContent.indexOf(L.offLine) >= 0, "after Shut off the shut-off line shows");

  // reload does not show a key
  const again = accountWorld({ storage: Object.assign({}, SIGNED, w.writes.reduce((o, kv) => { o[kv[0]] = kv[1]; return o; }, {})), workers: w.state.workers });
  await settle();
  text = card(again) ? card(again).textContent : "";
  check("once", text.indexOf(KEY1) < 0 && text.indexOf(KEY2) < 0, "a reload does not show the key again");
}

// ---------- creators.js ----------
function creatorsWorld(packs) {
  const ids = ["list", "draft", "decide", "ok", "err", "form-title", "stage", "desk-line", "name", "does", "rule", "share", "ask", "fresh", "yes", "stop"];
  const doc = makeDoc(ids);
  doc._byId.decide.hidden = true;
  const writes = [];
  const calls = [];
  const sandbox = {
    document: doc, Date, JSON, Array, Object, String, Promise, Math, encodeURIComponent,
    localStorage: makeStorage({ aia_ws: "aia", aia_session: "tok123" }, writes),
    sessionStorage: makeStorage({}, writes),
    console,
    fetch(url, init) {
      const u = String(url);
      calls.push({ url: u, init: init || {}, body: init && init.body ? JSON.parse(init.body) : null });
      let data = { ok: true };
      if (!init || !init.method || init.method === "GET") {
        const m = /[?&]id=([^&]+)/.exec(u);
        if (m) {
          const p = packs.find((x) => x.id === decodeURIComponent(m[1]));
          data = p ? { ok: true, pack: p, listing: p } : { ok: false, error: "No pack by that name." };
        } else data = { ok: true, packs: packs };
      }
      return Promise.resolve({ ok: true, status: 200, json() { return Promise.resolve(data); } });
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read("creators.js"), sandbox, { filename: "creators.js" });
  return { doc, calls, list: doc._byId.list, draft: doc._byId.draft, decide: doc._byId.decide };
}
function pack(id, name, extra) {
  return Object.assign({ id: id, name: name, does: "Does " + name, status: "draft", visibility: "private", rules: 0, ruleRows: [{ text: "Rule" }] }, extra || {});
}
function articles(list) { return find(list, (n) => n.tagName === "article"); }
function clickIn(list, attr, id) {
  const b = find(list, (n) => n.tagName === "button" && n.getAttribute(attr) === id)[0];
  if (!b) return false;
  const handler = (list.handlers.click || [])[0];
  if (!handler) return false;
  handler({ target: b });
  return true;
}
function sentPosts(w) { return w.calls.filter((c) => c.init.method === "POST"); }

async function creatorsBehavior() {
  const packs = [
    pack("wd-1", "Worker draft " + EVIL, { does: "Note " + EVIL2, builtBy: { worker: "wk_1", at: "x" }, review: { state: "waiting", at: "x" } }),
    pack("wd-2", "Sent back draft", { builtBy: { worker: "wk_1", at: "x" }, review: { state: "sent-back", at: "x" } }),
    pack("wd-3", "Listed worker pack", { status: "listed", visibility: "listed", builtBy: { worker: "wk_1", at: "x" }, review: { state: "waiting", at: "x" } }),
    pack("own-1", "My own draft", { builtBy: { worker: EVIL }, review: { state: "waiting" } }),
    pack("own-2", "Plain draft")
  ];
  // own-1 has a hostile builtBy.worker string: it is still a worker pack, but must render as text.
  const w = creatorsWorld(packs);
  await settle();
  const arts = articles(w.list);
  check("review", arts.length === 5, "five listings drawn, got " + arts.length);
  const a = (id) => arts.filter((x) => find(x, (n) => n.getAttribute && (n.getAttribute("data-edit") === id)).length)[0];
  const a1 = a("wd-1"), a2 = a("wd-2"), a3 = a("wd-3"), a4 = a("own-1"), a5 = a("own-2");
  check("review", !!a1 && a1.textContent.indexOf(L.built) >= 0, "waiting worker draft shows \"Built by an AI Worker\"");
  check("review", !!a1 && a1.textContent.indexOf(L.waiting) >= 0, "waiting worker draft shows \"Waiting for your review\"");
  check("review", !!a1 && buttons(a1, L.publish).length === 1 && buttons(a1, L.back).length === 1, "waiting worker draft has Publish and Send back");
  check("review", !!a2 && a2.textContent.indexOf(L.built) >= 0 && a2.textContent.indexOf(L.waiting) < 0 && buttons(a2, L.publish).length === 0, "sent-back worker draft keeps the tag, not Waiting");
  check("review", !!a3 && a3.textContent.indexOf(L.built) >= 0 && a3.textContent.indexOf(L.waiting) < 0 && buttons(a3, L.publish).length === 0, "listed worker pack shows the tag, no review buttons");
  check("review", !!a5 && a5.textContent.indexOf(L.built) < 0 && a5.textContent.indexOf(L.waiting) < 0 && buttons(a5, L.publish).length === 0 && buttons(a5, L.back).length === 0, "a pack not built by a worker has no tag or review buttons");
  const html = rawHTML(w.list);
  check("xss", html.indexOf("<img") < 0 && html.indexOf("<script") < 0 && html.indexOf("<b>x") < 0, "hostile pack title, note and worker id are not HTML");
  check("xss", !!a1 && a1.textContent.indexOf(EVIL) >= 0 && a1.textContent.indexOf(EVIL2) >= 0, "hostile pack title and note shown as text");
  check("review", !!a1 && buttons(a1, "Edit").length === 1 && buttons(a1, "Delete listing").length === 1, "existing Edit and Delete listing stay");

  // Publish stages Yes/Stop and sends nothing yet
  const before = sentPosts(w).length;
  const clicked = clickIn(w.list, "data-publish", "wd-1");
  await settle();
  check("review", clicked, "Publish button can be tapped");
  check("yesstop", sentPosts(w).length === before, "Publish sends nothing before Yes");
  check("yesstop", w.decide.hidden === false && /Nothing is saved until you tap Yes/.test(w.draft.textContent) && /on the public list/.test(w.draft.textContent), "Publish stages the existing Yes/Stop step for the public list: " + w.draft.textContent.slice(0, 120));
  const yes = w.doc._byId.yes;
  yes.click();
  await settle();
  const pub = sentPosts(w).slice(before);
  check("yesstop", pub.length === 1 && pub[0].body && pub[0].body.id === "wd-1" && pub[0].body.visibility === "listed" && pub[0].body.action === "list-pack", "Yes after Publish posts the existing list-pack save: " + JSON.stringify(pub.map((p) => p.body)));

  // Stop cancels
  const w2 = creatorsWorld(packs);
  await settle();
  clickIn(w2.list, "data-publish", "wd-1");
  await settle();
  w2.doc._byId.stop.click();
  await settle();
  check("yesstop", sentPosts(w2).length === 0 && w2.decide.hidden === true, "Stop after Publish sends nothing");

  // Send back stages unlist-pack behind Yes
  const w3 = creatorsWorld(packs);
  await settle();
  const c3 = clickIn(w3.list, "data-sendback", "wd-1");
  await settle();
  check("review", c3, "Send back button can be tapped");
  check("yesstop", sentPosts(w3).length === 0, "Send back sends nothing before Yes");
  check("yesstop", w3.decide.hidden === false && /Nothing is removed until you tap Yes/.test(w3.draft.textContent), "Send back stages the existing Yes/Stop step");
  w3.doc._byId.yes.click();
  await settle();
  const sb = sentPosts(w3);
  check("yesstop", sb.length === 1 && sb[0].body && sb[0].body.action === "unlist-pack" && sb[0].body.id === "wd-1", "Yes after Send back posts unlist-pack, which keeps the pack private: " + JSON.stringify(sb.map((p) => p.body)));
  check("hold", !/\bBuy\b|Cash.?out|payout/i.test(w.list.textContent), "creators list has no Buy or payout control");
}

function filesBehavior() {
  const pkg = JSON.parse(read("package.json"));
  const t = String(pkg.scripts && pkg.scripts.test || "");
  const parts = t.split("&&").map((s) => s.trim());
  check("files", parts.indexOf("node scripts/check-ai-workers-ui.js") >= 0, "npm test runs check-ai-workers-ui.js");
  check("files", parts.indexOf("node scripts/check-ai-workers-ui.js --mutants") >= 0, "npm test runs check-ai-workers-ui.js --mutants");
  check("files", parts[parts.length - 1] === "node scripts/check-header-cls-early.js", "check-header-cls-early.js stays last");
  const seen = {};
  let dup = 0;
  parts.forEach((p) => { if (seen[p]) dup += 1; seen[p] = true; });
  check("files", dup === 0, "npm test has no duplicate entries");
  const acct = read("account.html");
  check("files", /<script src="account-settings\.js"><\/script>/.test(acct), "account.html still loads account-settings.js");
  const banned = /\b(stock|stocks|share|shares|ticker|trade|trades|trading|invest|invests|investing|investor|investors|dividend|dividends|portfolio|market cap|securities)\b/i;
  const acctSrc = read("account-settings.js");
  const w3 = acctSrc.slice(acctSrc.indexOf("ABL-15 Slice W3"));
  check("words", !banned.test(w3), "worker screen code has no finance or securities words");
  const cr = read("creators.js");
  const added = cr.split("\n").filter((l) => /AW_|workerBuilt|waitingReview|data-publish|data-sendback|stagePublish|stageSendBack|Built by|Waiting for/.test(l)).join("\n");
  check("words", !banned.test(added), "creators review code has no finance or securities words");
  Object.keys(L).forEach((k) => check("words", !banned.test(L[k]), "approved line has no finance word: " + L[k]));
  check("hold", !/collect\s*[:=]\s*["']?(on|live)|charged:\s*true/i.test(w3 + added), "no Collect change");
}

async function behavior() {
  filesBehavior();
  await accountBehavior();
  await creatorsBehavior();
}

// ---------- mutants ----------
const MUTS = [
  { name: "card shown to ai accounts", groups: ["human"], file: "account-settings.js", edits: [['if (st.profile && st.profile.kind === "human") loadWorkers();', 'if (st.profile) loadWorkers();']] },
  { name: "list action renamed", groups: ["actions", "hold", "human", "once", "wording", "xss"], file: "account-settings.js", edits: [['awPost({ action: "ai-worker-list" }).then(function (x) {\n      if (!x.ok', 'awPost({ action: "ai-worker-lists" }).then(function (x) {\n      if (!x.ok']] },
  { name: "pause posts resume", groups: ["actions"], file: "account-settings.js", edits: [['awChange("ai-worker-pause", id)', 'awChange("ai-worker-resume", id)']] },
  { name: "resume posts pause", groups: ["actions"], file: "account-settings.js", edits: [['awChange("ai-worker-resume", id)', 'awChange("ai-worker-pause", id)']] },
  { name: "shut off posts pause", groups: ["actions"], file: "account-settings.js", edits: [['awChange("ai-worker-shut-off", id)', 'awChange("ai-worker-pause", id)']] },
  { name: "new key posts list", groups: ["actions", "once"], file: "account-settings.js", edits: [['awChange("ai-worker-new-key", id)', 'awChange("ai-worker-list", id)']] },
  { name: "add posts list", groups: ["actions", "once", "wording"], file: "account-settings.js", edits: [['awPost({ action: "ai-worker-add", name: value })', 'awPost({ action: "ai-worker-list", name: value })']] },
  { name: "key kept in localStorage", groups: ["storage"], file: "account-settings.js", edits: [["        awOnceKey = x.d.key;\n        awOnceFor = x.d.aiWorker", "        try { localStorage.setItem(\"aia_wk_once\", x.d.key); } catch (e) {}\n        awOnceKey = x.d.key;\n        awOnceFor = x.d.aiWorker"]] },
  { name: "key kept in sessionStorage", groups: ["storage"], file: "account-settings.js", edits: [["        awOnceKey = x.d.key;\n        awOnceFor = id;", "        try { sessionStorage.setItem(\"wk\", x.d.key); } catch (e) {}\n        awOnceKey = x.d.key;\n        awOnceFor = id;"]] },
  { name: "worker name through innerHTML", groups: ["xss"], file: "account-settings.js", edits: [["    if (text != null) n.textContent = String(text);", "    if (text != null) n.innerHTML = String(text);"]] },
  { name: "New key label changed", groups: ["actions", "once", "wording"], file: "account-settings.js", edits: [['var AW_NEWKEY = "New key";', 'var AW_NEWKEY = "New Key";']] },
  { name: "rotation button reuses the banner line", groups: ["actions", "once", "wording"], file: "account-settings.js", edits: [['awButton(AW_NEWKEY, "edit"', 'awButton(AW_ONCE, "edit"']] },
  { name: "title wording changed", groups: ["wording"], file: "account-settings.js", edits: [['var AW_TITLE = "Your AI Workers";', 'var AW_TITLE = "Your AI workers";']] },
  { name: "paused line dropped", groups: ["wording"], file: "account-settings.js", edits: [['if (status === "paused") row.appendChild(el("p", "meta", AW_PAUSED));', ""]] },
  { name: "shut-off line dropped", groups: ["wording"], file: "account-settings.js", edits: [['if (status === "off") row.appendChild(el("p", "meta", AW_OFF_LINE));', ""]] },
  { name: "key not cleared on next action", groups: ["once"], file: "account-settings.js", edits: [["    awClearOnce();\n    awNote = \"\";\n    awPost({ action: action, id: id })", "    awNote = \"\";\n    awPost({ action: action, id: id })"]] },
  { name: "shut-off worker still has buttons", groups: ["actions"], file: "account-settings.js", edits: [['if (status !== "off") {\n        var acts', 'if (true) {\n        var acts']] },
  { name: "tag shown on every pack", groups: ["review"], file: "creators.js", edits: [["var tag = workerBuilt(p) ?", "var tag = true ?"]] },
  { name: "waiting line ignores review state", groups: ["review"], file: "creators.js", edits: [['return !!(p.review && typeof p.review === "object" && p.review.state === "waiting");', "return true;"]] },
  { name: "Publish skips Yes/Stop", groups: ["yesstop"], file: "creators.js", edits: [["      stageSave();\n    } catch (e) {\n      show(\"Could not reach the desk.\", false);\n    }\n  }", "      stageSave();\n      yes();\n    } catch (e) {\n      show(\"Could not reach the desk.\", false);\n    }\n  }"]] },
  { name: "Send back lists instead of keeping private", groups: ["yesstop"], file: "creators.js", edits: [["  function stageSendBack(id) {\n    var p = packById(id);\n    stageRemove(id, (p && p.name) || id);", "  function stageSendBack(id) {\n    var p = packById(id);\n    pending = { kind: \"save\", body: { action: \"list-pack\", id: id, visibility: \"listed\" } };\n    showDecide(\"Send back\");"]] },
  { name: "pack name not escaped", groups: ["xss"], file: "creators.js", edits: [['"<article class=\\"pack\\"><b>" + esc(p.name || p.id) + "</b>"', '"<article class=\\"pack\\"><b>" + (p.name || p.id) + "</b>"']] },
  { name: "Publish button dropped", groups: ["review", "yesstop"], file: "creators.js", edits: [["data-publish=", "data-publishX="]] },
  { name: "check not in npm test", groups: ["files"], file: "package.json", edits: [["node scripts/check-ai-workers-ui.js && ", ""]] },
  { name: "finance word added", groups: ["words"], file: "account-settings.js", edits: [['var AW_TITLE = "Your AI Workers";', 'var AW_TITLE = "Your AI Workers"; var AW_STOCK = "stock";']] }
];

function runCopy(dir, extra) {
  return spawnSync(process.execPath, [path.join(dir, "scripts", "check-ai-workers-ui.js")].concat(extra || []), {
    cwd: dir, encoding: "utf8", timeout: 180000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir(), TMPDIR: os.tmpdir() }
  });
}
function groupsOf(r) {
  return Array.from(new Set(((r.stdout || "") + "\n" + (r.stderr || "")).split("\n").filter((l) => l.indexOf("GROUPFAIL ") === 0).map((l) => l.slice(10).trim()))).sort().join(",");
}
async function mutants() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ai-workers-ui-mut-"));
  const dir = path.join(tmp, "repo");
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  ["_env-guard.js", "check-ai-workers-ui.js"].forEach((f) => fs.copyFileSync(path.join(root, "scripts", f), path.join(dir, "scripts", f)));
  ["account.html", "account-settings.js", "creators.js", "package.json"].forEach((f) => fs.copyFileSync(path.join(root, f), path.join(dir, f)));
  const snaps = {};
  ["account-settings.js", "creators.js", "package.json"].forEach((f) => { snaps[f] = fs.readFileSync(path.join(dir, f), "utf8"); });
  const restore = () => Object.keys(snaps).forEach((f) => fs.writeFileSync(path.join(dir, f), snaps[f]));
  let caught = 0, exact = 0, drops = 0;
  try {
    const control = runCopy(dir, []);
    check("_", control.status === 0, "control: the unmodified copy passes" + (control.status ? ": " + String(control.stderr || control.stdout || control.error).slice(0, 600) : ""));
    if (control.status !== 0) return;
    for (const m of MUTS) {
      restore();
      let text = snaps[m.file];
      let bad = "";
      for (const [a, b] of m.edits) {
        if (text.split(a).length !== 2) { bad = "mutant " + m.name + ": anchor found " + (text.split(a).length - 1) + " times: " + JSON.stringify(a.slice(0, 90)); break; }
        text = text.replace(a, () => b);
      }
      if (bad) { check("_", false, bad); continue; }
      fs.writeFileSync(path.join(dir, m.file), text);
      const r = runCopy(dir, ["--report"]);
      const got = groupsOf(r);
      const want = m.groups.slice().sort().join(",");
      const d = runCopy(dir, ["--drop=" + m.groups.join(",")]);
      restore();
      check("_", r.status !== 0, r.status ? "mutant caught: " + m.name + " [" + got + "]" : "mutant survived: " + m.name);
      if (r.status) { if (got === want) exact += 1; else check("_", false, "mutant " + m.name + " caught by [" + got + "], declared [" + want + "]"); }
      if (r.status) caught += 1;
      if (d.status === 0) { drops += 1; pass("drop " + want + " lets " + m.name + " survive"); } else check("_", false, "drop " + want + " still catches " + m.name + ": " + String(d.stderr || "").slice(0, 300));
    }
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }
  console.log("check-ai-workers-ui: mutants " + caught + "/" + MUTS.length + " caught, " + exact + " exact, " + drops + " drop proofs");
}

async function main() {
  try {
    if (MUTANTS) await mutants();
    else await behavior();
  } catch (e) {
    failed += 1;
    console.error("FAIL " + ((e && e.stack) || e));
  }
  if (!MUTANTS) console.log("check-ai-workers-ui: " + (failed ? "FAIL" : "PASS") + " (" + passed + " ok, " + failed + " failed)");
  if (failed) process.exitCode = 1;
}
main().then(() => { process.exit(process.exitCode || 0); });
