#!/usr/bin/env node
"use strict";
require("./_env-guard");
// Siri / Voice Slice D: the Voice key screen on /account, under Sign-in. Page side only, no network.
// Runs the real account-security.js and the /account Voice key script (inline in account.html) in a
// small DOM stub with fake /api/account replies, and checks:
//   wording   approved lines 1-8 word for word, declared once each, and no other new visible words;
//   place     the Voice key block sits inside the Sign-in card, under Signed-in devices, and stays
//             there when Sign-in repaints; account.html loads account-security.js once;
//   password  only accounts with a password (account.hasPassword === true) get the block; a
//             desk-code-only account, a stranger, or another account's home gets no block and no
//             voice-key call;
//   once      "Make a voice key" posts voice-key-make and shows the new key once with lines 4 and 5;
//             a reload does not show it again;
//   off       each active key is listed with "Last used" and "Turn off"; Turn off posts
//             voice-key-revoke for that key, drops it from the list and shows "Voice key turned off.";
//   storage   the raw key is never written to localStorage, sessionStorage, cookies or any other
//             store;
//   hash      keyHash is never read or shown.
// Built-in mutants, each caught and each with a drop proof: node scripts/check-voice-key-ui.js --mutants
// usage: node scripts/check-voice-key-ui.js [--mutants] [repoRoot]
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

const LINES = [
  "Voice key",
  "Use a voice key to ask AIA from your iPhone with a Shortcut.",
  "Make a voice key",
  "Copy this key into your Shortcut now. It won't be shown again.",
  "Don't share this Shortcut. It holds your voice key.",
  "Last used",
  "Turn off",
  "Voice key turned off."
];
const CONSTS = ["VK_TITLE", "VK_ABOUT", "VK_MAKE", "VK_COPY", "VK_SHARE", "VK_LAST", "VK_OFF", "VK_DONE"];
const RAW = "vk_RAWKEY_shown_once_0123456789abcdefXYZ";
const RAW2 = "vk_RAWKEY_second_make_9876543210zyxwvuts";
const HASH = "hash_SECRET_9f8e7d6c5b4a";
const T1 = "2026-11-19T05:05:00.000Z";
const T2 = "2026-11-20T15:30:00.000Z";

let passed = 0;
let failed = 0;
function pass(msg) { passed += 1; console.log("ok   " + msg); }
function check(group, cond, msg) {
  if (DROPPED[group]) return;
  if (cond) { pass(msg); return; }
  failed += 1;
  if (REPORT) console.log("GROUPFAIL " + group);
  console.error("FAIL [" + group + "] " + msg);
}
function eq(group, label, got, want) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  check(group, a === b, label + (a === b ? "" : "\n    got  " + a + "\n    want " + b));
}

function voiceScript(html) {
  const all = [];
  String(html).replace(/<script(?![^>]*\bsrc)[^>]*>([\s\S]*?)<\/script>/gi, (m, body) => { all.push(body); return m; });
  return all.filter((b) => b.indexOf("acct-voice-key") >= 0);
}

// ---------- DOM stub ----------
function makeWorld(SEC, VOICE, opts) {
  const rec = { fetches: [], writes: [], hashReads: [], observers: [] };
  const byId = {};
  let pending = false;
  function changed() {
    if (pending) return;
    pending = true;
    setImmediate(() => { pending = false; rec.observers.slice().forEach((o) => { try { o.cb([]); } catch (e) {} }); });
  }
  function makeEl(tag) {
    const el = {
      tagName: String(tag).toLowerCase(), nodeType: 1, className: "", attrs: {}, childNodes: [], parentNode: null,
      _id: "",
      get id() { return this._id; },
      set id(v) { this._id = String(v); byId[this._id] = this; },
      setAttribute(k, v) { this.attrs[k] = String(v); if (k === "id") this.id = v; },
      getAttribute(k) { return k === "id" ? this._id : (k in this.attrs ? this.attrs[k] : null); },
      appendChild(c) {
        if (!c || !c.tagName) throw new TypeError("appendChild needs a node");
        if (c.parentNode) c.parentNode.removeChild(c);
        c.parentNode = this; this.childNodes.push(c); changed(); return c;
      },
      removeChild(c) { this.childNodes = this.childNodes.filter((p) => p !== c); c.parentNode = null; changed(); return c; },
      addEventListener(t, fn) { (this._ls = this._ls || []).push([t, fn]); },
      set textContent(v) { this.childNodes = [{ nodeType: 3, text: String(v == null ? "" : v) }]; changed(); },
      get textContent() { return this.childNodes.map((p) => p.nodeType === 3 ? p.text : p.textContent).join(""); },
      get firstChild() { return this.childNodes[0] || null; },
      click() { if (typeof this.onclick === "function") return this.onclick({ type: "click", target: this }); (this._ls || []).forEach(([t, fn]) => { if (t === "click") fn({ type: "click" }); }); }
    };
    ["innerHTML", "outerHTML"].forEach((k) => Object.defineProperty(el, k, { set(v) { el.childNodes = [{ nodeType: 3, text: String(v) }]; }, get() { return ""; } }));
    let hid = false;
    Object.defineProperty(el, "hidden", { set(v) { hid = !!v; changed(); }, get() { return hid; } });
    return el;
  }
  const mount = makeEl("section"); mount.id = "acct-security"; mount.hidden = true;
  const body = makeEl("body"); body.appendChild(mount);
  const local = Object.assign({}, opts.store || {});
  const session = {};
  function storage(name, bag) {
    return {
      getItem(k) { return k in bag ? bag[k] : null; },
      setItem(k, v) { rec.writes.push(name + ".set:" + k + "=" + String(v)); bag[k] = String(v); },
      removeItem(k) { rec.writes.push(name + ".remove:" + k); delete bag[k]; },
      clear() { rec.writes.push(name + ".clear"); Object.keys(bag).forEach((k) => delete bag[k]); },
      key(i) { return Object.keys(bag)[i] || null; },
      get length() { return Object.keys(bag).length; }
    };
  }
  const document = {
    body,
    getElementById(id) { return byId[id] || null; },
    querySelector() { return null; }, querySelectorAll() { return []; },
    createElement: makeEl,
    createTextNode(t) { return { nodeType: 3, text: String(t) }; },
    addEventListener() {},
    write() {},
    get cookie() { return ""; },
    set cookie(v) { rec.writes.push("cookie:" + String(v)); }
  };
  function watch(d) {
    if (!d || typeof d !== "object") return d;
    if (Array.isArray(d)) return d.map(watch);
    const out = {};
    Object.keys(d).forEach((k) => {
      Object.defineProperty(out, k, { enumerable: true, configurable: true, get() { if (k === "keyHash") rec.hashReads.push(k); return watch(d[k]); } });
    });
    return out;
  }
  const ctx = {
    document, console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
    Date, JSON, Array, Object, String, Number, Promise, RegExp, isFinite, setTimeout, clearTimeout, setImmediate,
    MutationObserver: function (cb) { const o = { cb, observe() { rec.observers.push(o); }, disconnect() { rec.observers = rec.observers.filter((x) => x !== o); } }; return o; },
    localStorage: storage("localStorage", local),
    sessionStorage: storage("sessionStorage", session),
    indexedDB: { open() { rec.writes.push("indexedDB.open"); return {}; } },
    navigator: { sendBeacon() { rec.writes.push("beacon"); return true; } },
    fetch(url, init) {
      init = init || {};
      let bodyJson = null;
      try { bodyJson = init.body ? JSON.parse(init.body) : null; } catch (e) {}
      rec.fetches.push({ url: String(url), method: String(init.method || "GET").toUpperCase(), body: bodyJson, headers: Object.assign({}, init.headers || {}) });
      const r = opts.reply(String(url), init, bodyJson) || { status: 404, data: { ok: false } };
      if (r === "reject") return Promise.reject(new Error("offline"));
      return Promise.resolve({ ok: r.status >= 200 && r.status < 300, status: r.status, json() { return Promise.resolve(watch(JSON.parse(JSON.stringify(r.data)))); } });
    }
  };
  ctx.window = ctx;
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(SEC, ctx, { filename: "account-security.js" });
  if (VOICE) vm.runInContext(VOICE, ctx, { filename: "account.html voice key script" });
  return { mount, rec, ctx, local, session };
}
function walk(el, fn) { fn(el); (el.childNodes || []).forEach((p) => { if (p.nodeType === 1) walk(p, fn); }); }
function find(el, pred) { const out = []; walk(el, (n) => { if (pred(n)) out.push(n); }); return out; }
const tick = () => new Promise((r) => setImmediate(r));
async function settle() { for (let i = 0; i < 60; i++) await tick(); }
function block(mount) { return find(mount, (n) => n.id === "acct-voice-key")[0] || null; }
function once(mount) { return find(mount, (n) => n.id === "acct-voice-key-once")[0] || null; }
function buttons(el, text) { return el ? find(el, (n) => n.tagName === "button" && n.textContent === text) : []; }
function allText(el) { return el ? el.textContent : ""; }
function voiceCalls(rec) { return rec.fetches.filter((f) => f.body && /^voice-key-/.test(String(f.body.action || ""))); }
function listRows(mount) {
  const b = block(mount);
  const list = b ? find(b, (n) => n.id === "acct-voice-key-list")[0] : null;
  return list ? list.childNodes.filter((n) => n.nodeType === 1) : [];
}

// ---------- fake server ----------
function server(o) {
  const keys = (o.keys || []).map((k) => Object.assign({}, k));
  let made = 0;
  const raws = [RAW, RAW2];
  return function (url, init, body) {
    const method = String(init.method || "GET").toUpperCase();
    if (method === "GET") return { status: 200, data: o.home };
    const a = body && body.action;
    if (a === "voice-key-list") return { status: 200, data: { ok: true, voiceKeys: keys.map((k) => Object.assign({}, k)) } };
    if (a === "voice-key-make") {
      if (o.makeRefused) return { status: 403, data: { ok: false, error: "Sign in again to change your account.", signIn: true } };
      made += 1;
      const row = { id: "vk_new" + made, workspace: "new-desk", personId: "p_owner", scope: "voice", createdAt: T2, lastUsedAt: "", revokedAt: "", keyHash: HASH };
      keys.push(row);
      return { status: 200, data: { ok: true, key: raws[Math.min(made - 1, 1)], voiceKey: Object.assign({}, row), hint: LINES[3] } };
    }
    if (a === "voice-key-revoke") {
      const hit = keys.find((k) => k.id === body.id);
      if (!hit) return { status: 404, data: { ok: false, error: "No voice key with that id." } };
      hit.revokedAt = T2;
      return { status: 200, data: { ok: true, message: LINES[7], voiceKey: Object.assign({}, hit), voiceKeys: keys.map((k) => Object.assign({}, k)) } };
    }
    return { status: 400, data: { ok: false } };
  };
}
function home(extra) {
  const acc = { id: "acct_me", name: "My Shop", desks: ["front-desk"], mfaOn: false, hasPassword: true };
  if (extra && extra.account) Object.keys(extra.account).forEach((k) => { if (extra.account[k] === undefined) delete acc[k]; else acc[k] = extra.account[k]; });
  return {
    ok: true,
    account: acc,
    you: (extra && extra.you) || { id: "p_owner", name: "Pat", role: "owner", accountId: "acct_me" },
    sessions: [{ id: "s1", workspace: "front-desk", personId: "p_owner", accountId: "acct_me", createdAt: T1, seenAt: T2, current: true }]
  };
}
const KEYS = [
  { id: "vk_a", workspace: "front-desk", personId: "p_owner", scope: "voice", createdAt: T1, lastUsedAt: T2, revokedAt: "", keyHash: HASH },
  { id: "vk_b", workspace: "back-desk", personId: "p_owner", scope: "voice", createdAt: T2, lastUsedAt: "", revokedAt: "", keyHash: HASH },
  { id: "vk_old", workspace: "old-desk", personId: "p_owner", scope: "voice", createdAt: T1, lastUsedAt: T1, revokedAt: T2, keyHash: HASH }
];
const SIGNED = { aia_ws: "front-desk", aia_session: "tok-1" };

async function behavior() {
  const HTML = read("account.html");
  const SEC = read("account-security.js");
  const scripts = voiceScript(HTML);

  // wording
  check("wording", scripts.length === 1, "account.html has exactly one Voice key script, got " + scripts.length);
  const V = scripts[0] || "";
  CONSTS.forEach((c, i) => {
    const re = new RegExp("var " + c + " = " + JSON.stringify(LINES[i]).replace(/[.*+?^\${}()|[\]\\]/g, "\\$&") + ";");
    check("wording", re.test(V), "approved line " + (i + 1) + " declared word for word: " + JSON.stringify(LINES[i]));
  });
  const code = V.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const lits = (code.match(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g) || []).map((s) => s.slice(1, -1));
  const known = new Set(LINES.concat([
    "use strict", "acct-security", "Content-Type", "application/json", "aia_ws", "aia_session", "aia_pin", "X-Workspace", "X-Session", "X-Pin",
    "", "0", " ", "-", ":", "button", "edit", "div", "item", "strong", "p", "h3", "meta", "(^|\\s)card(\\s|$)",
    "acct-voice-key", "acct-voice-key-once", "acct-voice-key-list", "/api/account", "GET", "POST", "string", "object",
    "voice-key-list", "voice-key-make", "voice-key-revoke", "id"
  ]));
  eq("wording", "the Voice key script has no string outside the approved lines and names", lits.filter((s) => !known.has(s)), []);
  check("place", (HTML.match(/<script src="account-security\.js"><\/script>/g) || []).length === 1, "account.html loads account-security.js once");
  check("place", HTML.indexOf("acct-voice-key") > HTML.indexOf('<script src="account-security.js"><\/script>'), "the Voice key script comes after account-security.js");
  check("storage", !/document\.cookie\s*=|indexedDB|caches\.|sendBeacon/.test(code), "the Voice key script uses no cookie, indexedDB, cache or beacon");
  check("storage", !/(localStorage|sessionStorage)\s*\.\s*setItem/.test(code), "the Voice key script never writes localStorage or sessionStorage");
  check("hash", !/keyHash/.test(code), "the Voice key script never names keyHash");

  // password account, signed in, two active keys and one turned off
  const w = makeWorld(SEC, V, { store: SIGNED, reply: server({ home: home(), keys: KEYS }) });
  await settle();
  const b = block(w.mount);
  check("place", !!b, "password account: the Voice key block shows");
  const signCard = w.mount.childNodes.filter((n) => n.nodeType === 1)[0];
  check("place", !!b && b.parentNode === signCard, "the block sits inside the Sign-in card");
  check("place", !!signCard && signCard.childNodes[signCard.childNodes.length - 1] === b, "the block is the last thing in the Sign-in card, under Signed-in devices");
  const devs = find(w.mount, (n) => n.id === "acct-security-devices")[0];
  check("place", !!devs && !!b && signCard.childNodes.indexOf(devs) < signCard.childNodes.indexOf(b), "Signed-in devices comes before the Voice key block");
  const heads = b ? find(b, (n) => n.tagName === "h3").map((n) => n.textContent) : [];
  eq("wording", "the block heading is line 1", heads, [LINES[0]]);
  check("wording", allText(b).indexOf(LINES[1]) >= 0, "line 2 shows");
  eq("wording", "one Make a voice key button (line 3)", buttons(b, LINES[2]).length, 1);
  const rows = listRows(w.mount);
  eq("off", "only active keys are listed", rows.length, 2);
  rows.forEach((r, i) => check("off", allText(r).indexOf(LINES[5]) >= 0 && buttons(r, LINES[6]).length === 1, "row " + (i + 1) + " shows Last used and one Turn off"));
  check("off", rows[0] && allText(rows[0]).indexOf("Last used 2026-11-20 09:30") >= 0, "Last used shows the last-used time");
  check("off", !rows.some((r) => allText(r).indexOf("old-desk") >= 0), "a turned-off key is not listed");
  const calls = voiceCalls(w.rec).map((f) => f.method + " " + f.body.action);
  eq("password", "password account: exactly one voice-key-list on load", calls, ["POST voice-key-list"]);
  check("once", !once(w.mount) && allText(w.mount).indexOf(RAW) < 0, "no raw key shows before Make a voice key");
  check("hash", w.rec.hashReads.length === 0, "keyHash is never read, got " + w.rec.hashReads.length);
  check("hash", allText(w.mount).indexOf(HASH) < 0, "keyHash is never shown");

  // Sign-in repaints (AIAAccountSecurity.load): the block comes back once.
  w.ctx.AIAAccountSecurity.load();
  await settle();
  eq("place", "after Sign-in repaints, exactly one Voice key block", find(w.mount, (n) => n.id === "acct-voice-key").length, 1);
  eq("place", "after Sign-in repaints, the list is still there", listRows(w.mount).length, 2);

  // make
  const mk = buttons(block(w.mount), LINES[2])[0];
  if (mk) mk.click();
  await settle();
  const o = once(w.mount);
  check("once", !!o, "after Make a voice key, the one-time key box shows");
  check("once", !!o && allText(o).indexOf(RAW) >= 0, "the one-time box shows the new raw key");
  check("once", !!o && allText(o).indexOf(LINES[3]) >= 0 && allText(o).indexOf(LINES[4]) >= 0, "the one-time box shows lines 4 and 5");
  check("once", allText(w.mount).split(RAW).length - 1 === 1, "the raw key shows exactly once on the page");
  const mkCalls = voiceCalls(w.rec).map((f) => f.body.action);
  check("once", mkCalls.indexOf("voice-key-make") >= 0, "Make a voice key posts voice-key-make");
  eq("once", "the new key joins the list", listRows(w.mount).length, 3);
  check("storage", w.rec.writes.length === 0, "after make, nothing is written to this phone: " + JSON.stringify(w.rec.writes));
  check("storage", JSON.stringify(w.local).indexOf(RAW) < 0 && JSON.stringify(w.session).indexOf(RAW) < 0, "the raw key is not in localStorage or sessionStorage");
  check("hash", w.rec.hashReads.length === 0 && allText(w.mount).indexOf(HASH) < 0, "after make, keyHash is never read or shown");

  // turn off the first key
  const offs = buttons(block(w.mount), LINES[6]);
  if (offs[0]) offs[0].click();
  await settle();
  const rev = voiceCalls(w.rec).filter((f) => f.body.action === "voice-key-revoke");
  eq("off", "Turn off posts voice-key-revoke for that key", rev.map((f) => f.body.id), ["vk_a"]);
  const rowsOff = listRows(w.mount);
  eq("off", "the turned-off key leaves the list", rowsOff.length, 2);
  check("off", !rowsOff.some((r) => allText(r).indexOf("front-desk") >= 0), "the turned-off key's row is gone");
  check("off", allText(block(w.mount)).indexOf(LINES[7]) >= 0, "Turn off shows line 8");
  check("storage", w.rec.writes.length === 0, "after Turn off, nothing is written to this phone");

  // reload: same phone storage, fresh page
  const w2 = makeWorld(SEC, V, { store: Object.assign({}, w.local), reply: server({ home: home(), keys: KEYS }) });
  await settle();
  check("once", !!block(w2.mount) && !once(w2.mount) && allText(w2.mount).indexOf(RAW) < 0 && allText(w2.mount).indexOf(RAW2) < 0, "after a reload the raw key is not shown again");
  check("once", allText(w2.mount).indexOf(LINES[3]) < 0, "after a reload line 4 is not shown");

  // desk-code-only account
  const dc = makeWorld(SEC, V, { store: { aia_ws: "front-desk", aia_pin: "1234" }, reply: server({ home: home({ account: { hasPassword: false } }), keys: KEYS }) });
  await settle();
  check("password", !block(dc.mount) && allText(dc.mount).indexOf(LINES[0]) < 0, "desk-code-only account: no Voice key block");
  eq("password", "desk-code-only account: no voice-key call", voiceCalls(dc.rec).length, 0);
  check("password", !!find(dc.mount, (n) => n.id === "acct-security-devices")[0], "desk-code-only account: Sign-in still shows");
  const dc2 = makeWorld(SEC, V, { store: SIGNED, reply: server({ home: home({ account: { hasPassword: undefined } }), keys: KEYS }) });
  await settle();
  check("password", !block(dc2.mount), "account without hasPassword: no Voice key block");
  eq("password", "account without hasPassword: no voice-key call", voiceCalls(dc2.rec).length, 0);

  // stranger and another account's home
  const st = makeWorld(SEC, V, { store: {}, reply: server({ home: home(), keys: KEYS }) });
  await settle();
  eq("password", "stranger: no request at all", st.rec.fetches.length, 0);
  check("password", !block(st.mount), "stranger: no Voice key block");
  const other = makeWorld(SEC, V, { store: SIGNED, reply: server({ home: home({ you: { id: "p_h", accountId: "acct_other" } }), keys: KEYS }) });
  await settle();
  check("password", !block(other.mount), "another account's home: no Voice key block");
  eq("password", "another account's home: no voice-key call", voiceCalls(other.rec).length, 0);

  // refused make shows no key
  const rf = makeWorld(SEC, V, { store: SIGNED, reply: server({ home: home(), keys: [], makeRefused: true }) });
  await settle();
  const rb = buttons(block(rf.mount), LINES[2])[0];
  if (rb) rb.click();
  await settle();
  check("once", !once(rf.mount), "a refused Make a voice key shows no key");
}

// ---------- mutants ----------
const MUTS = [
  { name: "key kept in localStorage", groups: ["storage", "wording"], edits: [["        if (r.ok && r.d && typeof r.d.key === \"string\" && r.d.key) fresh = r.d.key;", "        if (r.ok && r.d && typeof r.d.key === \"string\" && r.d.key) { fresh = r.d.key; try { localStorage.setItem(\"aia_voice_key\", fresh); } catch (e) {} }"]] },
  { name: "key kept in sessionStorage", groups: ["storage", "wording"], edits: [["        if (r.ok && r.d && typeof r.d.key === \"string\" && r.d.key) fresh = r.d.key;", "        if (r.ok && r.d && typeof r.d.key === \"string\" && r.d.key) { fresh = r.d.key; sessionStorage.setItem(\"vk\", fresh); }"]] },
  { name: "Turn off missing", groups: ["off"], edits: [["      r.appendChild(b);\n      return r;", "      return r;"]] },
  { name: "Turn off does nothing", groups: ["off"], edits: [["      b.onclick = function () { turnOff(k.id); };", "      b.onclick = function () {};"]] },
  { name: "Turn off sends the wrong action", groups: ["off"], edits: [["post(\"voice-key-revoke\", { id: id })", "post(\"voice-key-list\", { id: id })"]] },
  { name: "turned off line missing", groups: ["off"], edits: [["          note = VK_DONE;\n", "          note = \"\";\n"]] },
  { name: "turned off keys still listed", groups: ["off", "once", "place"], edits: [["typeof k.id === \"string\" && k.id && !k.revokedAt;", "typeof k.id === \"string\" && k.id;"]] },
  { name: "key shown again after reload (kept in localStorage)", groups: ["once", "storage", "wording"], edits: [
    ["        if (r.ok && r.d && typeof r.d.key === \"string\" && r.d.key) fresh = r.d.key;", "        if (r.ok && r.d && typeof r.d.key === \"string\" && r.d.key) { fresh = r.d.key; try { localStorage.setItem(\"vk_once\", fresh); } catch (e) {} }"],
    ["          allowed = true;\n", "          allowed = true;\n          fresh = ls(\"vk_once\");\n"]
  ] },
  { name: "one-time box missing line 5", groups: ["once"], edits: [["        once.appendChild(el(\"p\", \"meta\", VK_SHARE));\n", ""]] },
  { name: "Make a voice key sends the wrong action", groups: ["off", "once"], edits: [["      post(\"voice-key-make\").then(", "      post(\"voice-key-list\").then("]] },
  { name: "keyHash named and shown", groups: ["hash"], edits: [["      r.appendChild(el(\"strong\", \"\", k.workspace || VK_TITLE));", "      r.appendChild(el(\"strong\", \"\", (k.workspace || VK_TITLE) + \" \" + (k.keyHash || \"\")));"]] },
  { name: "keyHash kept on the row", groups: ["hash"], edits: [["          lastUsedAt: typeof k.lastUsedAt === \"string\" ? k.lastUsedAt : \"\"\n", "          lastUsedAt: typeof k.lastUsedAt === \"string\" ? k.lastUsedAt : \"\",\n          keyHash: k.keyHash\n"]] },
  { name: "desk-code-only account gets the Voice key", groups: ["password", "wording"], edits: [["acc.hasPassword !== true", "acc.hasPassword === \"never\""]] },
  { name: "another account's home gets the Voice key", groups: ["password"], edits: [["          if (you && typeof you.accountId === \"string\" && you.accountId && you.accountId !== acc.id) return;\n", ""]] },
  { name: "wording changed", groups: ["off", "wording"], edits: [["var VK_OFF = \"Turn off\";", "var VK_OFF = \"Turn Off\";"]] },
  { name: "new visible words added", groups: ["wording"], edits: [["      box.appendChild(el(\"p\", \"meta\", VK_ABOUT));", "      box.appendChild(el(\"p\", \"meta\", VK_ABOUT));\n      box.appendChild(el(\"p\", \"meta\", \"Keys never expire.\"));"]] },
  { name: "block outside the Sign-in card", groups: ["place"], edits: [["      c.appendChild(box);", "      mount.appendChild(box);"]] },
  { name: "block lost when Sign-in repaints", groups: ["off", "once", "place"], edits: [["              if (c && !have) place();", "              if (false) place();"]] }
];

function runCopy(dir, extra) {
  return spawnSync(process.execPath, [path.join(dir, "scripts", "check-voice-key-ui.js")].concat(extra), {
    cwd: dir, encoding: "utf8", timeout: 180000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir(), TMPDIR: os.tmpdir() }
  });
}
function groupsOf(r) {
  return Array.from(new Set(((r.stdout || "") + "\n" + (r.stderr || "")).split("\n").filter((l) => l.indexOf("GROUPFAIL ") === 0).map((l) => l.slice(10).trim()))).sort().join(",");
}
async function mutants() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "voice-key-ui-mut-"));
  const dir = path.join(tmp, "repo");
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  ["_env-guard.js", "check-voice-key-ui.js"].forEach((f) => fs.copyFileSync(path.join(root, "scripts", f), path.join(dir, "scripts", f)));
  ["account.html", "account-security.js"].forEach((f) => fs.copyFileSync(path.join(root, f), path.join(dir, f)));
  const snap = fs.readFileSync(path.join(dir, "account.html"), "utf8");
  const restore = () => fs.writeFileSync(path.join(dir, "account.html"), snap);
  let caught = 0, exact = 0, drops = 0;
  try {
    const control = runCopy(dir, []);
    check("_", control.status === 0, "control: the unmodified copy passes" + (control.status ? ": " + String(control.stderr || control.error).slice(0, 400) : ""));
    if (control.status !== 0) return;
    for (const m of MUTS) {
      restore();
      let html = snap;
      let bad = "";
      for (const [a, b] of m.edits) {
        if (html.split(a).length !== 2) { bad = "mutant " + m.name + ": anchor found " + (html.split(a).length - 1) + " times: " + JSON.stringify(a.slice(0, 80)); break; }
        html = html.replace(a, () => b);
      }
      if (bad) { check("_", false, bad); continue; }
      fs.writeFileSync(path.join(dir, "account.html"), html);
      const r = runCopy(dir, ["--report"]);
      const got = groupsOf(r);
      const want = m.groups.slice().sort().join(",");
      const d = runCopy(dir, ["--drop=" + m.groups.join(",")]);
      restore();
      check("_", r.status !== 0, r.status ? "mutant caught: " + m.name + " [" + got + "]" : "mutant survived: " + m.name);
      if (r.status) { if (got === want) exact += 1; else check("_", false, "mutant " + m.name + " caught by [" + got + "], declared [" + want + "]"); }
      if (r.status) caught += 1;
      if (d.status === 0) { drops += 1; pass("drop " + want + " lets " + m.name + " survive"); } else check("_", false, "drop " + want + " still catches " + m.name);
    }
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }
  console.log("check-voice-key-ui: mutants " + caught + "/" + MUTS.length + " caught, " + exact + " exact, " + drops + " drop proofs");
}

async function main() {
  try {
    if (MUTANTS) await mutants();
    else await behavior();
  } catch (e) {
    failed += 1;
    console.error("FAIL " + ((e && e.stack) || e));
  }
  if (!MUTANTS) console.log("check-voice-key-ui: " + (failed ? "FAIL" : "PASS") + " (" + passed + " ok, " + failed + " failed)");
  if (failed) process.exitCode = 1;
}
main().then(() => { process.exit(process.exitCode || 0); });
