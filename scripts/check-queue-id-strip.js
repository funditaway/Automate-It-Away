#!/usr/bin/env node
require("./_env-guard");
// ID strip on every live Queue card (queue-login.js, screen only).
// - Every card starts with one strip: a one-letter mark, the kind word, an optional From line, and the desk.
//   The card's own state line, title, next line, taps and job view stay as they were.
// - Kind words are exactly: Task, Errand, List, Idea, Project, Build, Request, Note, Call, Message, Pickup,
//   Ride, Reminder, Booking, Form, Photo, Files, Quote, Follow-up, Walk-in, Repair, Delivery, Return, Invoice,
//   Estimate, Package, Keys, School, Groceries, Custom, Site, Email, Text, Card. An unknown, odd or long kind
//   shows Card. An empty kind with from "widget" shows Site.
// - From lines are exactly "From {name}", "From you", "From a member", "From the site", "From email",
//   "From chat", "After a Yes"; no line when none fits. No "ID" or "Kind" label.
// - Only the desk owner (desk row own === true) sees a name (From {name}, or the name's first letter).
//   A helper seat, an unlisted desk and an unknown role see no name and no typed text in the strip:
//   the letter comes from the kind word, and "From you" is left out.
// - Text only (textContent). A light tint by kind group. Live refresh repaints a changed strip in place.
// - No new request: every call is on main's live-sync allowlist. No POST, no storage write, no store save.
// The real api/jobs.js answers one group through a stubbed fetch. No network, no jsdom.
// Usage: node scripts/check-queue-id-strip.js            (the check)
//        node scripts/check-queue-id-strip.js --mutants  (each mutant must make the check fail)
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const crypto = require("crypto");

const root = path.join(__dirname, "..");
const MUTANTS_MODE = process.argv.indexOf("--mutants") >= 0;
let failed = 0;
let passed = 0;
function fail(msg) { failed += 1; console.error("FAIL " + msg); }
function ok(cond, msg) { if (cond) { passed += 1; console.log("ok  " + msg); } else fail(msg); }

const HTML = [];
function baseEl(tag) {
  const el = { tagName: String(tag || "div").toUpperCase(), className: "", hidden: false, value: "", type: "", text: "", href: "", attrs: {}, children: [], parentNode: null, style: {}, listeners: {}, disabled: false };
  Object.defineProperty(el, "id", { get: () => el.attrs.id || "", set: (v) => { el.attrs.id = String(v); } });
  el.classList = {
    toggle(name, on) {
      const parts = String(el.className || "").split(/\s+/).filter(Boolean).filter((p) => p !== name);
      const has = String(el.className || "").split(/\s+/).indexOf(name) >= 0;
      const next = on === undefined ? !has : !!on;
      if (next) parts.push(name);
      el.className = parts.join(" ");
      notifyMut(el);
      return next;
    },
    contains(name) { return String(el.className || "").split(/\s+/).indexOf(name) >= 0; },
    add(name) { el.classList.toggle(name, true); },
    remove(name) { el.classList.toggle(name, false); }
  };
  el.setAttribute = (k, v) => { el.attrs[k] = String(v); if (k === "class") el.className = String(v); };
  el.getAttribute = (k) => (Object.prototype.hasOwnProperty.call(el.attrs, k) ? el.attrs[k] : null);
  el.appendChild = (c) => { if (c.parentNode && c.parentNode.removeChild) c.parentNode.removeChild(c); c.parentNode = el; el.children.push(c); notifyMut(el); return c; };
  el.insertBefore = (c, ref) => {
    if (c.parentNode && c.parentNode.children) {
      const j = c.parentNode.children.indexOf(c);
      if (j >= 0) c.parentNode.children.splice(j, 1);
    }
    c.parentNode = el;
    const i = ref ? el.children.indexOf(ref) : -1;
    if (i < 0) el.children.push(c); else el.children.splice(i, 0, c);
    notifyMut(el);
    return c;
  };
  el.removeChild = (c) => {
    const i = el.children.indexOf(c);
    if (i >= 0) el.children.splice(i, 1);
    if (c) c.parentNode = null;
    notifyMut(el);
    return c;
  };
  el.replaceChildren = (...nodes) => { el.children.splice(0, el.children.length); nodes.forEach((n) => el.appendChild(n)); };
  Object.defineProperty(el, "firstChild", { get: () => el.children[0] || null });
  Object.defineProperty(el, "nextSibling", { get: () => { if (!el.parentNode) return null; const i = el.parentNode.children.indexOf(el); return i >= 0 ? el.parentNode.children[i + 1] || null : null; } });
  Object.defineProperty(el, "textContent", {
    get: () => (el.children.length ? el.children.map((c) => c.textContent || "").join(" ") : el.text),
    set: (v) => { el.text = v == null ? "" : String(v); el.children.splice(0, el.children.length); notifyMut(el); }
  });
  el.closest = (sel) => {
    const m = String(sel).match(/^\[([a-z-]+)\]$/);
    for (let n = el; n; n = n.parentNode) { if (m && n.getAttribute && n.getAttribute(m[1]) !== null) return n; }
    return null;
  };
  el.addEventListener = (ev, fn) => { (el.listeners[ev] = el.listeners[ev] || []).push(fn); };
  el.focus = () => { FOCUS.at = el; if (el.ownerDocument) el.ownerDocument.activeElement = el; };
  el.querySelector = (sel) => {
    const m = String(sel).match(/^\[([a-z-]+)\]$/);
    let f = null;
    if (m) walk(el, (n) => { if (!f && n !== el && n.getAttribute(m[1]) !== null) f = n; });
    return f;
  };
  return el;
}
const FOCUS = { at: null };
let moList = [];
function notifyMut(el) {
  let n = el;
  let inCards = false;
  while (n) {
    if (n.id === "queue-all-cards") { inCards = true; break; }
    n = n.parentNode;
  }
  if (inCards && el.ownerDocument && typeof el.ownerDocument._bumpScroll === "function") el.ownerDocument._bumpScroll();
  moList.forEach((o) => { if (o._el === el) { try { o._fn(); } catch (e) {} } });
}
function walk(el, fn) { if (!el || !el.tagName) return; fn(el); (el.children || []).forEach((c) => walk(c, fn)); }
function makeDocument() {
  const documentElement = makeEl("html"), head = makeEl("head"), body = makeEl("body"), main = makeEl("main"), h1 = makeEl("h1");
  h1.className = "page-title"; h1.textContent = "Queue";
  const banner = makeEl("div"); banner.id = "banner";
  const queue = makeEl("div"); queue.id = "queue";
  const yes = makeEl("button"); yes.className = "go"; yes.id = "q-yes-fixture"; yes.textContent = "Yes";
  const stop = makeEl("button"); stop.className = "kill"; stop.id = "q-stop-fixture"; stop.textContent = "Stop";
  const kill = makeEl("button"); kill.className = "edit"; kill.id = "q-kill-fixture"; kill.textContent = "Kill";
  queue.appendChild(yes); queue.appendChild(stop); queue.appendChild(kill);
  const sheet = makeEl("div"); sheet.id = "sheet";
  const sheetCard = makeEl("div"); sheetCard.id = "sheet-card";
  const talk = makeEl("textarea"); talk.id = "talk"; talk.value = "";
  sheetCard.appendChild(talk);
  sheet.appendChild(sheetCard);
  main.appendChild(h1); main.appendChild(banner); main.appendChild(queue);
  body.appendChild(main); body.appendChild(sheet);
  documentElement.appendChild(head); documentElement.appendChild(body);
  const listeners = {};
  const document = {
    documentElement, head, body, readyState: "loading", listeners, hidden: false, visibilityState: "visible",
    activeElement: documentElement, createElement: makeEl,
    addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
    getElementById(id) { let f = null; walk(documentElement, (el) => { if (!f && el.id === id) f = el; }); if (!f && sheet.id === id) f = sheet; if (!f) walk(sheet, (el) => { if (!f && el.id === id) f = el; }); return f; },
    querySelector(sel) {
      const parts = String(sel || "").split(",").map((s) => s.trim());
      let f = null;
      walk(documentElement, (el) => {
        if (f) return;
        if (parts.indexOf("main h1") >= 0 && el.tagName === "H1" && el.parentNode && el.parentNode.tagName === "MAIN") f = el;
        else if (parts.indexOf("h1.page-title") >= 0 && el.tagName === "H1" && el.classList.contains("page-title")) f = el;
      });
      return f;
    }
  };
  function own(el) { el.ownerDocument = document; (el.children || []).forEach(own); }
  own(documentElement); own(sheet);
  const rawCreate = document.createElement;
  document.createElement = function (tag) { const el = makeEl(tag); own(el); return el; };
  void rawCreate;
  return document;
}
function memStore(seed) {
  const m = Object.assign({}, seed || {});
  return { getItem: (k) => (Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: (k) => { delete m[k]; } };
}

function makeEl(tag) {
  const el = baseEl(tag);
  Object.defineProperty(el, "innerHTML", { get: () => "", set: (v) => { HTML.push("innerHTML " + String(v).slice(0, 60)); } });
  Object.defineProperty(el, "outerHTML", { get: () => "", set: (v) => { HTML.push("outerHTML " + String(v).slice(0, 60)); } });
  el.insertAdjacentHTML = (w, v) => { HTML.push("insertAdjacentHTML " + String(v).slice(0, 60)); };
  return el;
}


function memStoreLogged(seed, log, name) {
  const m = Object.assign({}, seed || {});
  return {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null),
    setItem: (k, v) => { log.push(name + ".setItem " + k); m[k] = String(v); },
    removeItem: (k) => { log.push(name + ".removeItem " + k); delete m[k]; },
    clear: () => { log.push(name + ".clear"); }
  };
}
const tick = () => new Promise((r) => setImmediate(r));
async function settle(n) { for (let i = 0; i < (n || 60); i++) await tick(); }

// One page of desk.html running queue-login.js as-is. fetch goes to `answer(url, init)`.
function startPage(src, opts) {
  moList = [];
  const calls = [];
  const writes = [];
  const timers = [];
  const adds = [];
  let tid = 0;
  const document = makeDocument();
  const seed = opts.signedOut ? {} : Object.assign({ aia_session: opts.token || "sess-test", aia_ws: opts.home || "", aia_name: "Ann" }, opts.local || {});
  const local = memStoreLogged(seed, writes, "localStorage");
  const session = memStoreLogged({}, writes, "sessionStorage");
  const location = { href: "http://127.0.0.1/desk.html", pathname: "/desk.html", search: "", hash: "" };
  function MutationObserver(fn) { this._fn = fn; this._el = null; }
  MutationObserver.prototype.observe = function (el) { this._el = el; moList.push(this); };
  MutationObserver.prototype.disconnect = function () {};
  const sandbox = {
    URL, URLSearchParams, JSON, Object, Array, String, Number, Promise, Error, TypeError, Math, Date, encodeURIComponent, decodeURIComponent, console,
    AbortController,
    setTimeout: (fn, ms) => { const id = ++tid; timers.push({ id, fn, ms, cleared: false }); return id; },
    clearTimeout: (id) => { timers.forEach((t) => { if (t.id === id) t.cleared = true; }); },
    document, location, history: { pushState() {} }, localStorage: local, sessionStorage: session, MutationObserver,
    scrollX: 0, scrollY: 0, pageXOffset: 0, pageYOffset: 0, scrollTo() {},
    fetch(url, init) {
      const call = { url: String(url), method: String((init && init.method) || "GET").toUpperCase(), headers: Object.assign({}, (init && init.headers) || {}), body: init && init.body ? String(init.body) : "" };
      calls.push(call);
      return Promise.resolve(opts.answer(call)).then((r) => {
        if (r === "network") throw new TypeError("Failed to fetch");
        return { ok: r.status >= 200 && r.status < 300, status: r.status, json: () => Promise.resolve(r.body) };
      });
    },
    addEventListener() {},
    AIADesks: { slugify: (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40), add(d) { adds.push(d && d.slug); }, list: () => (opts.phone || []), open() { adds.push("open"); } }
  };
  sandbox.window = sandbox;
  document._bumpScroll = function () {};
  vm.createContext(sandbox);
  if (opts.timeline) vm.runInContext(opts.timeline, sandbox, { filename: "card-timeline.js", timeout: 2000 });
  vm.runInContext(src, sandbox, { filename: "queue-login.js", timeout: 2000 });
  (document.listeners.DOMContentLoaded || []).forEach((fn) => { Promise.resolve().then(fn).catch((e) => { sandbox._bootError = String(e && (e.stack || e)); }); });
  const box = () => document.getElementById("queue-all-cards");
  const find = (pred) => { const out = []; if (box()) walk(box(), (el) => { if (pred(el)) out.push(el); }); return out; };
  return {
    calls, writes, timers, adds, document, sandbox,
    articles: () => find((el) => el.tagName === "ARTICLE"),
    article: (key) => find((el) => el.tagName === "ARTICLE" && el.getAttribute("data-queue-card") === key)[0] || null,
    buttons: () => find((el) => el.tagName === "BUTTON"),
    taps: () => find((el) => el.tagName === "BUTTON" && (el.getAttribute("data-queue-yes") !== null || el.getAttribute("data-queue-stop") !== null || el.getAttribute("data-queue-kill") !== null)),
    sheet: () => document.getElementById("sheet"),
    sheetCard: () => document.getElementById("sheet-card"),
    click(el) { (box().listeners.click || []).forEach((fn) => fn({ target: el })); },
    clickOwn(el) { (el.listeners.click || []).forEach((fn) => fn({ target: el })); },
    fireIdle() { const due = timers.filter((t) => !t.cleared && t.ms >= 15000); due.forEach((t) => { t.cleared = true; t.fn(); }); return due.length; }
  };
}

function stateOf(card) {
  const out = [];
  (card ? card.children : []).forEach((c) => { if (c.getAttribute && c.getAttribute("data-queue-state") !== null) out.push(c); });
  return out;
}
function countText(card, text) {
  let n = 0;
  walk(card, (el) => { if (!el.children.length && String(el.text || "") === text) n += 1; });
  return n;
}
function statusNodes(card) {
  const out = [];
  (card ? card.children : []).forEach((c) => { if (c.getAttribute && c.getAttribute("data-queue-status") !== null) out.push(c); });
  return out;
}
function tapsOf(card) {
  const out = { yes: [], stop: [], kill: [], all: [] };
  walk(card, (el) => {
    if (el.tagName !== "BUTTON") return;
    if (el.getAttribute("data-queue-yes") !== null) { out.yes.push(el); out.all.push(el); }
    if (el.getAttribute("data-queue-stop") !== null) { out.stop.push(el); out.all.push(el); }
    if (el.getAttribute("data-queue-kill") !== null) { out.kill.push(el); out.all.push(el); }
  });
  return out;
}

// ---------- shared helpers ----------
// allowedLiveCall + liveCallFaults in scripts/check-queue-live-sync.js (764 bytes): main's 712-byte
// block (sha 8fa25af0…b59e) plus exactly one line allowing GET /api/queues (account queues, #615),
// the same pin check-queue-control.js carries.
const ALLOW_SHA = "6ef21ba42d6beab8b690ae0d07e6c0802cb95102e069202ec6a28d165e314c31";
const ALLOW_BYTES = 764;
const PART_ORDER = ["action", "history", "input", "output"];
const PART_LABEL = { action: "Action", history: "History", input: "Drops", output: "Output" };
const MORE = "Showing the last 3. The rest are in History.";
function allowBlock(text) {
  const a = text.indexOf("function allowedLiveCall(c) {");
  const f = text.indexOf("function liveCallFaults(calls) {");
  if (a < 0 || f < a) return "";
  const e = text.indexOf("\n}\n", f);
  return e < 0 ? "" : text.slice(a, e + 3);
}
function grabFn(src, name) {
  const at = src.indexOf("function " + name + "(");
  if (at < 0) return "";
  const open = src.indexOf("{", at);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") { depth -= 1; if (depth === 0) return src.slice(at, i + 1); }
  }
  return "";
}
// The timeline quote clip, written out on its own (card-timeline.js short()).
function clip60(s) {
  const t = String(s).replace(/\s+/g, " ").trim();
  return t.length > 60 ? t.slice(0, 57).replace(/\s+\S*$/, "") + "..." : t;
}
function jobOf(card) {
  return card ? card.children.find((c) => c.getAttribute && c.getAttribute("data-queue-job") !== null) || null : null;
}
function partsOf(card) {
  const out = [];
  walk(card, (el) => { if (el.getAttribute && el.getAttribute("data-queue-part") !== null) out.push(el); });
  return out;
}
function partNamed(card, name) { return partsOf(card).find((p) => p.getAttribute("data-queue-part") === name) || null; }
function labelsOf(card) {
  const out = [];
  walk(card, (el) => { if (el.className === "queue-part-label") out.push(el.textContent); });
  return out;
}
function partText(card, name) {
  const p = partNamed(card, name);
  if (!p) return null;
  const t = p.children.find((c) => c.className === "queue-part-text");
  return t ? t.textContent : "";
}
function historyRows(card) {
  const p = partNamed(card, "history");
  if (!p) return null;
  const ol = p.children.find((c) => c.tagName === "OL");
  return ol ? ol.children.map((li) => ({ time: li.children[0] ? li.children[0].textContent : "", label: li.children[1] ? li.children[1].textContent : "", quote: li.children[2] ? li.children[2].textContent : "" })) : [];
}
function moreLines(card) {
  let n = 0;
  walk(card, (el) => { if (!el.children.length && String(el.text || "") === MORE) n += 1; });
  return n;
}
function leafTexts(card) {
  const out = [];
  walk(card, (el) => { if (!el.children.length) out.push(String(el.text || "")); });
  return out;
}
function tagsIn(card) {
  const out = [];
  walk(card, (el) => out.push(el.tagName));
  return out;
}


const T = (n) => new Date(Date.UTC(2026, 2, 1, 10, n, 0)).toISOString();
const LONG = "Please print forty flyers for the Saturday market and drop them at the north door before nine";
const HOSTILE_IN = "<img src=x onerror=alert(1)>";

// ---------- the ID strip ----------
const KINDS = [
  ["task", "Task"], ["chore", "Errand"], ["list", "List"], ["idea", "Idea"], ["project", "Project"], ["build", "Build"],
  ["request", "Request"], ["note", "Note"], ["call", "Call"], ["message", "Message"], ["pickup", "Pickup"], ["ride", "Ride"],
  ["reminder", "Reminder"], ["book", "Booking"], ["form", "Form"], ["photo", "Photo"], ["files", "Files"], ["quote", "Quote"],
  ["follow", "Follow-up"], ["walk-in", "Walk-in"], ["repair", "Repair"], ["delivery", "Delivery"], ["return", "Return"],
  ["invoice", "Invoice"], ["estimate", "Estimate"], ["package", "Package"], ["keys", "Keys"], ["school", "School"],
  ["grocery", "Groceries"], ["custom", "Custom"], ["widget", "Site"], ["email", "Email"], ["text", "Text"]
];
const WORDS = ["Task", "Errand", "List", "Idea", "Project", "Build", "Request", "Note", "Call", "Message", "Pickup", "Ride", "Reminder", "Booking", "Form", "Photo", "Files", "Quote", "Follow-up", "Walk-in", "Repair", "Delivery", "Return", "Invoice", "Estimate", "Package", "Keys", "School", "Groceries", "Custom", "Site", "Email", "Text", "Card"];
const FROMS = ["From you", "From a member", "From the site", "From email", "From chat", "After a Yes"];
const TINT = { call: "person", "walk-in": "person", ride: "person", pickup: "person", delivery: "person", repair: "person", form: "paper", photo: "paper", files: "paper", invoice: "paper", estimate: "paper", package: "paper", task: "everyday", chore: "everyday", list: "everyday", grocery: "everyday", school: "everyday", reminder: "everyday" };
const tintOf = (k) => TINT[k] || "plain";
const ODD = [
  ["unknown token", "oil-change"], ["markup", HOSTILE_IN], ["25 characters", "a".repeat(25)], ["punctuation", "task!"], ["space", "walk in"],
  ["__proto__", "__proto__"], ["constructor", "constructor"], ["toString", "toString"], ["hasOwnProperty", "hasOwnProperty"], ["empty", ""], ["object", { toString: null, a: 1 }], ["number", 7], ["array", ["task"]]
];
const SECRET = { notes: "NOTES-TEXT", why: "WHY-TEXT", draft: "DRAFT-TEXT", thread: [{ at: T(1), from: "Ann", kind: "note", text: "THREAD-TEXT" }], amount: 4321, ask: 8765, photoUrl: "https://example.test/PHOTO-URL.jpg", whoTapped: "WHO-TAPPED-NAME" };
const SECRET_BITS = ["NOTES-TEXT", "WHY-TEXT", "DRAFT-TEXT", "THREAD-TEXT", "4321", "8765", "PHOTO-URL", "WHO-TAPPED-NAME"];

function idOf(card) {
  return card ? card.children.find((c) => c.getAttribute && c.getAttribute("data-queue-idface") !== null) || null : null;
}
function idFacesIn(card) {
  const out = [];
  walk(card, (el) => { if (el.getAttribute && el.getAttribute("data-queue-idface") !== null) out.push(el); });
  return out;
}
function byClass(el, cls) {
  let f = null;
  walk(el, (n) => { if (!f && n.className === cls) f = n; });
  return f;
}
function strip(card) {
  const f = idOf(card);
  if (!f) return null;
  const from = byClass(f, "queue-id-from");
  return {
    el: f, key: f.getAttribute("data-queue-kind"), tint: f.getAttribute("data-queue-tint"),
    letter: byClass(f, "queue-id-mark") ? byClass(f, "queue-id-mark").textContent : null,
    word: byClass(f, "queue-id-kind") ? byClass(f, "queue-id-kind").textContent : null,
    from: from ? from.textContent : null,
    desk: byClass(f, "queue-id-desk") ? byClass(f, "queue-id-desk").textContent : null,
    texts: leafTexts(f), tags: tagsIn(f)
  };
}
// The screen paints the letter, kind word, From line and desk through say(). The strip signature
// still stores the same four from idParts. If only one of those two paths changes, the words on
// screen and the stored line disagree, and this fails.
function stripAgrees(card, label) {
  const s = strip(card);
  let parts = null;
  try { parts = JSON.parse(s && s.el ? s.el.getAttribute("data-queue-idface") : "null"); } catch (e) { parts = null; }
  const shown = {
    letter: s && s.letter ? s.letter : "",
    word: s && s.word ? s.word : "",
    from: s && s.from ? s.from : "",
    desk: s && s.desk ? s.desk : ""
  };
  const sig = parts && parts.length >= 6 ? { letter: parts[2] || "", word: parts[3] || "", from: parts[4] || "", desk: parts[5] || "" } : null;
  ok(!!sig && shown.letter === sig.letter && shown.word === sig.word && shown.from === sig.from && shown.desk === sig.desk, "[lock] the strip on screen matches the stored line (" + label + ")");
}
function stubAnswer(state, role) {
  const yours = role || "own";
  return (c) => {
    if (/\/api\/desks/.test(c.url)) return { status: 200, body: { ok: true, desks: [yours === "unlisted" ? { slug: "elsewhere", name: "Elsewhere", yours: "own" } : { slug: "north", name: "North", yours: yours }] } };
    if (c.method !== "GET") { state.posts.push(c); return { status: 500, body: {} }; }
    if (/desks=all/.test(c.url)) return { status: 200, body: { ok: true, jobs: JSON.parse(JSON.stringify(state.jobs)) } };
    return { status: 200, body: { jobs: JSON.parse(JSON.stringify(state.jobs)) } };
  };
}
// role: own | member | unlisted | unknown (the desk list fails, the phone list has the desk with no role).
function seat(src, jobs, role, timelineSrc) {
  const state = { jobs, posts: [] };
  const a = stubAnswer(state, role === "unknown" ? "own" : role);
  const answer = role === "unknown" ? (c) => (/\/api\/desks/.test(c.url) ? { status: 500, body: {} } : a(c)) : a;
  const p = startPage(src, Object.assign({ token: "sess-id", home: "north", answer, timeline: timelineSrc }, role === "unknown" ? { phone: [{ slug: "north", name: "North" }] } : {}));
  p.state = state;
  return p;
}
const W = (id, extra) => Object.assign({ id, title: "Zed card " + id, slug: "north", desk: "north", workspace: "north", status: "waiting", createdAt: T(0) }, extra || {});
const NEED = { status: "waiting", decide: true, needs: [{ id: "yes" }, { id: "stop" }, { id: "kill" }] };
const RUN = { status: "out", awaiting: "writeback", offDesk: true };

// Contrast (WCAG) on the strip's color-mix tints, light and dark (theme.css values).
function hex(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function mix(a, b, pct) { const x = hex(a), y = hex(b); return x.map((v, i) => Math.round(v * pct / 100 + y[i] * (100 - pct) / 100)); }
function lum(rgb) { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]); }
function ratio(a, b) { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
const THEMES = { light: { card: "#ffffff", heading: "#0a4f4f", ink: "#1a2332" }, dark: { card: "#171e26", heading: "#f4fbfb", ink: "#f3f7f8" } };

const NETWORK = [];
function mockRes() {
  return {
    headers: {}, statusCode: 200, body: null,
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    getHeader(k) { return this.headers[String(k).toLowerCase()]; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    send(b) { this.body = b; return this; },
    end(b) { if (b !== undefined && this.body == null) this.body = b; return this; }
  };
}
async function call(handler, method, headers, body, query, url) {
  const res = mockRes();
  await handler({ method, headers: headers || {}, body: body || {}, query: query || {}, url: url || "/api/jobs" }, res);
  return res;
}
// The real server: Ann owns id-a and is a helper on id-b. Names on id-b are masked by the server for her.
async function realServer() {
  global.fetch = function (u) { NETWORK.push(String(u)); return Promise.reject(new TypeError("no network in this check")); };
  process.env.AIA_STORE_PATH = path.join(os.tmpdir(), "aia-queue-id-strip-" + Date.now() + "-" + process.pid + ".json");
  const auth = require(path.join(root, "api/auth"));
  const jobs = require(path.join(root, "api/jobs"));
  const desks = require(path.join(root, "api/_desks-http"));
  const lib = require(path.join(root, "api/_lib"));
  await lib.ready();
  async function open(slug, name, pin, email) {
    const r = await call(auth, "POST", { "x-workspace": slug }, { action: "open", slug, biz: name, name, pin, email: email || "" }, {}, "/api/auth");
    if (r.statusCode !== 201 || !r.body || !r.body.session) throw new Error("open " + slug + " " + r.statusCode);
    return r.body.session.token;
  }
  await open("id-a", "Ann Desk", "1111", "");
  const pwTok = await call(auth, "POST", { "x-workspace": "id-a" }, { action: "login", slug: "id-a", pin: "1111" }, {}, "/api/auth");
  const tok0 = pwTok.body && pwTok.body.session ? pwTok.body.session.token : "";
  const pw = await call(auth, "POST", { "x-workspace": "id-a", "x-session": tok0 }, { action: "password", password: "ann-pass-idstrip-1234", email: "ann@idstrip.test" }, {}, "/api/auth");
  if (pw.statusCode !== 200) throw new Error("password " + pw.statusCode);
  await open("id-b", "Bea Owner", "2222", "bea@idstrip.test");
  const ann = lib.mem.accounts.find((a) => a && a.email === "ann@idstrip.test");
  const WS = (slug) => lib.mem.workspaces.find((w) => w && w.slug === slug);
  WS("id-b").people.push({ id: "p_ann_at_idb", name: "Ann", role: "employee", kind: "helper", status: "approved", accountId: ann.id, email: "ann@idstrip.test", pin: lib.hashPin("9191"), createdAt: "2026-01-02T00:00:00.000Z" });
  WS("id-b").people.push({ id: "p_cora_at_idb", name: "Cora Lee", role: "family", kind: "family", status: "approved", email: "cora@idstrip.test", pin: lib.hashPin("7171"), createdAt: "2026-01-02T00:00:00.000Z" });
  const put = (slug, id, extra) => lib.mem.jobs.unshift(Object.assign({ id, workspace: slug, title: "Card " + id, status: "waiting", createdAt: T(0) }, extra || {}));
  put("id-a", "a_call", { kind: "call", from: "Dan Price", contactName: "Dan Price", notes: "Owner notes on a_call" });
  put("id-b", "b_photo", { kind: "photo", from: "Cora Lee", contactName: "Cora Lee", notes: "Cora Lee wants prints", draft: "Prints ready Friday" });
  put("id-b", "b_site", { kind: "", from: "widget", notes: "Site visitor note" });
  const login = await call(auth, "POST", {}, { action: "login", email: "ann@idstrip.test", password: "ann-pass-idstrip-1234", workspace: "id-a" }, {}, "/api/auth");
  if (login.statusCode !== 200 || !login.body.session) throw new Error("login " + login.statusCode);
  await lib.save();
  let saves = 0;
  const save = lib.save;
  lib.save = async function () { saves += 1; return save.apply(this, arguments); };
  const answer = async (c) => {
    const u = new URL(c.url, "http://127.0.0.1");
    const query = {};
    u.searchParams.forEach((v, k) => { query[k] = v; });
    const headers = {};
    Object.keys(c.headers || {}).forEach((k) => { headers[k.toLowerCase()] = c.headers[k]; });
    const body = c.body ? JSON.parse(c.body) : {};
    const handler = u.pathname === "/api/desks" ? desks : u.pathname === "/api/jobs" ? jobs : null;
    if (!handler) return { status: 404, body: {} };
    const r = await call(handler, c.method, headers, body, query, c.url);
    return { status: r.statusCode, body: JSON.parse(JSON.stringify(r.body == null ? {} : r.body)) };
  };
  return { answer, token: login.body.session.token, saves: () => saves, mem: () => JSON.stringify(lib.mem.jobs) };
}

async function suite(src, liveSyncText, timelineSrc) {
  // ---------- 1. words and source ----------
  const box = {};
  vm.createContext(box);
  const kindsSrc = (src.match(/^\s*var ID_KINDS = \{[\s\S]*?\n\s*\};$/m) || [""])[0];
  try { vm.runInContext(kindsSrc + "\nthis.K = ID_KINDS;", box); } catch (e) { box.K = null; }
  const want = {}; KINDS.forEach(([k, w]) => { want[k] = w; });
  ok(box.K && JSON.stringify(Object.keys(box.K).sort()) === JSON.stringify(Object.keys(want).sort()) && Object.keys(want).every((k) => box.K[k] === want[k]), "[words] ID_KINDS is exactly the stored-kind to word table (" + (box.K ? Object.keys(box.K).length : 0) + " kinds)");
  const cardM = src.match(/^\s*var ID_CARD = "([^"]*)";$/m);
  ok(cardM && cardM[1] === "Card", "[words] the fallback word is exactly \"Card\"");
  ok(JSON.stringify(KINDS.map((k) => k[1]).concat(["Card"])) === JSON.stringify(WORDS), "[words] the table words plus Card are exactly the agreed 34 words");
  const fn = ["idKind", "idWord", "idTint", "idName", "idFrom", "idLetter", "idParts", "idSig", "buildIdFace"].map((n) => grabFn(src, n));
  ok(fn.every(Boolean), "[source] the strip helpers are all present");
  const stripSrc = fn.join("\n");
  const lits = (stripSrc.match(/"(?:[^"\\\n]|\\.)*"/g) || []).map((l) => JSON.parse(l));
  const shown = lits.filter((l) => /^[A-Z]/.test(l) && l !== "From ");
  ok(shown.every((l) => FROMS.indexOf(l) >= 0 || WORDS.indexOf(l) >= 0) && FROMS.every((f) => lits.indexOf(f) >= 0) && lits.indexOf("From ") >= 0, "[words] the strip helpers hold only the agreed From lines (" + shown.filter((l) => FROMS.indexOf(l) < 0).join(",") + ")");
  ok(!/"(ID|Kind|ID card|Id|Kind:|ID:)"/.test(src), "[words] no \"ID\" or \"Kind\" label string in queue-login.js");
  ok(!/\.innerHTML\b|\.outerHTML\b|insertAdjacentHTML|document\.write\b/.test(src), "[text] queue-login.js has no innerHTML / outerHTML / insertAdjacentHTML / document.write");
  ok(!/fetch\s*\(|XMLHttpRequest|sendBeacon|localStorage|sessionStorage|\.add\(|\bpost\b|ship|setTimeout/i.test(stripSrc), "[calls] the strip helpers make no request, no storage call and no ship / action call");
  const map = grabFn(src, "mapCard");
  ok(/\n\s*kind: keepStr\(j\.kind\),/.test(map) && /\n\s*contactName: keepStr\(j\.contactName\),/.test(map), "[map] mapCard keeps kind and contactName as strings only");
  ok(!["photoUrl", "whoTapped", "pack", "files"].some((k) => new RegExp("\\b" + k + "\\b").test(map)), "[map] mapCard still leaves out photoUrl, whoTapped, pack and files");
  const blk = allowBlock(liveSyncText);
  const sha = crypto.createHash("sha256").update(blk).digest("hex");
  ok(blk.length === ALLOW_BYTES && sha === ALLOW_SHA, "[allowlist] allowedLiveCall + liveCallFaults are main's bytes (" + blk.length + " bytes, " + sha.slice(0, 12) + ")");
  let allowed = null;
  try { const b = {}; vm.createContext(b); vm.runInContext(blk + "\nthis.allowedLiveCall = allowedLiveCall;", b); allowed = b.allowedLiveCall; } catch (e) { allowed = null; }
  ok(typeof allowed === "function", "[allowlist] main's allowedLiveCall loads");
  const clean = (p, tag) => {
    ok(p.calls.length > 0 && allowed && p.calls.every((c) => allowed(c)), "[fetch] " + tag + ": every call is on main's allowlist (" + p.calls.filter((c) => !allowed || !allowed(c)).map((c) => c.method + " " + c.url).join("; ") + ")");
    ok(!p.state.posts.length && !p.writes.length, "[fetch] " + tag + ": no POST to a card (no ship, Yes, Stop or Kill), no storage write");
  };

  // ---------- 2. every kind word, owner seat ----------
  HTML.length = 0;
  const kindJobs = KINDS.map(([k]) => W("k_" + k.replace(/-/g, "_"), { kind: k }))
    .concat(ODD.map(([n, v], i) => W("odd_" + i, { kind: v })))
    .concat([W("site_from", { kind: "", from: "widget" }), W("upper", { kind: " Call " }), W("no_title", { title: "", kind: "" })]);
  const pk = seat(src, kindJobs, "own", timelineSrc);
  await settle();
  ok(!pk.sandbox._bootError && pk.articles().length === kindJobs.length, "[kinds] the page paints every card (" + pk.articles().length + "/" + kindJobs.length + ")" + (pk.sandbox._bootError ? " " + pk.sandbox._bootError.slice(0, 120) : ""));
  KINDS.forEach(([k, w]) => {
    const s = strip(pk.article("k_" + k.replace(/-/g, "_") + "@north"));
    ok(s && s.word === w && s.key === k, "[kinds] stored kind " + JSON.stringify(k) + " shows exactly " + JSON.stringify(w) + " (" + (s ? s.word + "/" + s.key : "no strip") + ")");
  });
  ODD.forEach(([n], i) => {
    const s = strip(pk.article("odd_" + i + "@north"));
    ok(s && s.word === "Card" && s.key === "card" && s.texts.every((t) => t.indexOf("<") < 0 && t.indexOf("aaaaaaaa") < 0 && t.indexOf("oil") < 0 && t.indexOf("proto") < 0), "[kinds] " + n + " kind shows Card (" + (s ? s.word : "no strip") + ")");
  });
  const siteS = strip(pk.article("site_from@north"));
  ok(siteS && siteS.word === "Site" && siteS.key === "widget" && siteS.from === "From the site", "[kinds] an empty kind from the site shows Site and From the site");
  const up = strip(pk.article("upper@north"));
  ok(up && up.word === "Call", "[kinds] a stored kind with capitals and spaces around it still reads its word");
  const nt = pk.article("no_title@north");
  const ntS = strip(nt);
  ok(ntS && ntS.word === "Card" && ntS.texts.filter((t) => t === "Card").length === 1 && nt.children.filter((c) => c.tagName === "H3").length === 1 && nt.children.find((c) => c.tagName === "H3").textContent === "Card", "[kinds] a fallback card says Card once in the strip; the title stays its own h3");
  ok(pk.articles().every((a) => idFacesIn(a).length === 1 && a.children[0] === idOf(a)), "[shape] every card has exactly one strip, as its first child");
  ok(pk.articles().every((a) => { const s = strip(a); return s && s.letter.length === 1 && /^[A-Z0-9\u00C0-\u024F]$/.test(s.letter); }), "[shape] every strip has a one-letter mark");
  ok(pk.articles().every((a) => strip(a).desk === "North"), "[desk] every strip shows the desk name");
  pk.articles().forEach((a) => stripAgrees(a, "kinds " + (a.getAttribute("data-queue-card") || "")));
  ok(pk.articles().every((a) => strip(a).texts.every((t) => !/^(ID|Kind|ID card)\b/.test(t))), "[words] no strip shows an ID or Kind label");
  // Tint by kind group.
  KINDS.forEach(([k]) => {
    const s = strip(pk.article("k_" + k.replace(/-/g, "_") + "@north"));
    ok(s && s.tint === tintOf(k), "[tint] " + k + " has the " + tintOf(k) + " tint (" + (s && s.tint) + ")");
  });
  ok(strip(pk.article("odd_0@north")).tint === "plain", "[tint] a Card strip has the plain tint");
  ok(HTML.length === 0, "[text] no HTML sink was used (" + HTML.slice(0, 2).join(" | ") + ")");
  clean(pk, "kinds");

  // CSS: one rule per tint, readable text in light and dark.
  const css = (src.match(/"#queue-all-cards \.queue-id[^"]*"/g) || []).join("\n");
  const base = css.match(/\.queue-idface\{[^}]*color-mix\(in srgb,(#[0-9a-f]{6}) (\d+)%,var\(--card,#fff\)\)\}/);
  const tints = { plain: base ? [base[1], +base[2]] : null };
  ["person", "paper", "everyday"].forEach((t) => {
    const m = css.match(new RegExp("\\.queue-idface\\[data-queue-tint=" + t + "\\]\\{[^}]*color-mix\\(in srgb,(#[0-9a-f]{6}) (\\d+)%,var\\(--card,#fff\\)\\)\\}"));
    tints[t] = m ? [m[1], +m[2]] : null;
  });
  ok(Object.keys(tints).every((t) => tints[t]) && new Set(Object.values(tints).map((v) => v && v.join())).size === 4, "[tint] four different tints in the strip CSS (" + JSON.stringify(tints) + ")");
  const kc = /\.queue-id-kind\{[^}]*color:var\(--heading,#0a4f4f\)/.test(css);
  const fc = /\.queue-id-from,#queue-all-cards \.queue-id-desk\{[^}]*color:var\(--ink,#1a2332\)/.test(css);
  ok(kc && fc, "[contrast] kind uses the heading colour, From and desk use the ink colour");
  let worst = 99, worstAt = "";
  Object.keys(tints).forEach((t) => {
    if (!tints[t]) return;
    Object.keys(THEMES).forEach((th) => {
      const bg = mix(tints[t][0], THEMES[th].card, tints[t][1]);
      [["kind", THEMES[th].heading], ["from/desk", THEMES[th].ink]].forEach(([n, c]) => { const r = ratio(hex(c), bg); if (r < worst) { worst = r; worstAt = t + "/" + th + "/" + n; } });
    });
  });
  ok(worst >= 4.5, "[contrast] strip text is at least 4.5:1 on every tint, light and dark (worst " + worst.toFixed(2) + " at " + worstAt + ")");
  const markBase = css.match(/\.queue-id-mark\{[^}]*background:(#[0-9a-f]{6});color:#fff/);
  const marks = [markBase ? markBase[1] : null];
  ["person", "paper", "everyday"].forEach((t) => { const m = css.match(new RegExp("data-queue-tint=" + t + "\\] \\.queue-id-mark\\{background:(#[0-9a-f]{6})\\}")); marks.push(m ? m[1] : null); });
  ok(marks.every((m) => m && ratio(hex(m), [255, 255, 255]) >= 4.5), "[contrast] the white letter is at least 4.5:1 on every mark colour (" + marks.join(",") + ")");

  // ---------- 3. From lines and the letter, owner seat ----------
  const fromJobs = [
    W("f_contact", { kind: "call", contactName: "Sam Lee", from: "drop" }),
    W("f_fromname", { kind: "call", from: "Pat Ruiz" }),
    W("f_drop", { kind: "task", from: "drop" }), W("f_you", { kind: "task", from: "you" }), W("f_desk", { kind: "task", from: "desk" }), W("f_onboard", { kind: "task", from: "onboard" }),
    W("f_member", { kind: "task", from: "member" }), W("f_widget", { kind: "task", from: "widget" }), W("f_kwidget", { kind: "widget", from: "" }),
    W("f_email", { kind: "task", from: "email" }), W("f_kemail", { kind: "email" }), W("f_chat", { kind: "task", from: "desk-chat" }), W("f_then", { kind: "task", from: "then" }),
    W("f_tag", { kind: "task", from: "phone" }), W("f_none", { kind: "task" }), W("f_objname", { kind: "task", contactName: { a: "Obj Name" }, from: ["Arr Name"] }),
    W("f_hostile", Object.assign({ kind: "call", contactName: HOSTILE_IN }, SECRET)),
    W("f_long", { kind: "call", contactName: LONG }),
    W("f_title", { kind: "task", title: "Zed's flyers" }),
    W("need", Object.assign({ kind: "call", contactName: "Sam Lee", from: "drop" }, NEED)),
    W("drafted", { status: "exception", kind: "photo", draft: "A draft" }),
    W("running", Object.assign({ kind: "repair", contactName: "Sam Lee", notes: "Fix the sink" }, RUN))
  ];
  const WANT_FROM = { f_contact: "From Sam Lee", f_fromname: "From Pat Ruiz", f_drop: "From you", f_you: "From you", f_desk: "From you", f_onboard: "From you", f_member: "From a member", f_widget: "From the site", f_kwidget: "From the site", f_email: "From email", f_kemail: "From email", f_chat: "From chat", f_then: "After a Yes", f_tag: null, f_none: null, f_objname: null, f_title: null, need: "From Sam Lee", drafted: null, running: "From Sam Lee", f_hostile: "From " + clip60(HOSTILE_IN), f_long: "From " + clip60(LONG) };
  HTML.length = 0;
  const po = seat(src, fromJobs, "own", timelineSrc);
  await settle();
  ok(!po.sandbox._bootError && po.articles().length === fromJobs.length, "[from] the owner's page paints every card");
  Object.keys(WANT_FROM).forEach((id) => {
    const s = strip(po.article(id + "@north"));
    ok(s && s.from === WANT_FROM[id], "[from] owner " + id + ": " + (WANT_FROM[id] === null ? "no From line" : JSON.stringify(WANT_FROM[id])) + " (" + (s ? JSON.stringify(s.from) : "no strip") + ")");
  });
  po.articles().forEach((a) => stripAgrees(a, "owner " + (a.getAttribute("data-queue-card") || "")));
  const L = (id) => (strip(po.article(id + "@north")) || {}).letter;
  ok(L("f_contact") === "S" && L("f_fromname") === "P" && L("need") === "S", "[letter] the owner's letter is the name's first letter (S, P)");
  ok(L("f_title") === "Z" && L("f_none") === "Z", "[letter] with no name, the owner's letter is the title's first letter");
  ok(L("f_hostile") === "I", "[letter] a hostile name gives a plain letter");
  const hs = strip(po.article("f_hostile@north"));
  ok(hs && hs.tags.every((t) => ["DIV", "SPAN", "P"].indexOf(t) >= 0) && HTML.length === 0, "[text] a hostile name renders as text only: no new elements, no HTML sink (" + (hs ? hs.tags.join(",") : "") + ")");
  ok(hs && SECRET_BITS.every((x) => hs.texts.join("\n").indexOf(x) < 0), "[privacy] the strip never shows notes, why, draft, thread, amount, ask, photo or whoTapped (owner)");
  ok(["need", "drafted", "running", "f_none"].every((id) => idFacesIn(po.article(id + "@north")).length === 1), "[shape] a strip on Needs you, Drafted, Running and a card with no state");
  const need = po.article("need@north");
  const nt2 = tapsOf(need);
  ok(nt2.yes.length === 1 && nt2.stop.length === 1 && nt2.kill.length === 1 && nt2.yes[0].textContent === "Yes" && nt2.stop[0].textContent === "Stop" && nt2.kill[0].textContent === "Kill" && countText(need, "Needs you") === 1, "[taps] Needs-you keeps Yes, Stop, Kill and shows Needs you once");
  ok(stateOf(need).length === 1 && stateOf(need)[0].textContent === "Needs you", "[shape] the card's own state line stays a direct child");
  const run = po.article("running@north");
  const act = partNamed(run, "action");
  ok(act && tapsOf(act).stop.length === 1 && tapsOf(run).all.length === 1 && labelsOf(run)[0] === "Action", "[taps] the owner's Running card keeps one Stop under Action");
  clean(po, "owner");

  // ---------- 4. helper, unlisted desk, unknown role: no name, no typed text ----------
  const HELPER_FROM = { f_contact: null, f_fromname: null, f_drop: null, f_you: null, f_desk: null, f_onboard: null, f_member: "From a member", f_widget: "From the site", f_kwidget: "From the site", f_email: "From email", f_kemail: "From email", f_chat: "From chat", f_then: "After a Yes", f_tag: null, f_none: null, f_hostile: null, f_long: null, f_title: null, need: null, running: null };
  for (const role of ["member", "unlisted", "unknown"]) {
    HTML.length = 0;
    const ph = seat(src, fromJobs, role, timelineSrc);
    await settle();
    ok(!ph.sandbox._bootError && ph.articles().length === fromJobs.length, "[helper] " + role + ": the page paints every card");
    Object.keys(HELPER_FROM).forEach((id) => {
      const s = strip(ph.article(id + "@north"));
      ok(s && s.from === HELPER_FROM[id], "[helper] " + role + " " + id + ": " + (HELPER_FROM[id] === null ? "no From line" : JSON.stringify(HELPER_FROM[id])) + " (" + (s ? JSON.stringify(s.from) : "no strip") + ")");
    });
    ph.articles().forEach((a) => stripAgrees(a, "helper " + role + " " + (a.getAttribute("data-queue-card") || "")));
    const all = ph.articles().map((a) => strip(a));
    ok(all.every((s) => s && s.letter === s.word.charAt(0)), "[helper] " + role + ": every letter is the kind word's first letter (" + all.filter((s) => s && s.letter !== s.word.charAt(0)).map((s) => s.letter + "/" + s.word).join(",") + ")");
    const txt = all.map((s) => (s ? s.texts.join("\n") : "")).join("\n");
    ok(["Sam", "Pat Ruiz", "Zed", "Please print", "img", "Fix the sink", "A draft"].concat(SECRET_BITS).every((x) => txt.indexOf(x) < 0), "[helper] " + role + ": no name, title, notes, draft, thread, amount or photo in any strip");
    ok(all.every((s) => s && s.texts.every((t) => t === s.letter || t === s.word || t === s.desk || FROMS.indexOf(t) >= 0) && s.texts.indexOf("From you") < 0), "[helper] " + role + ": each strip holds only the letter, the kind word, a channel From line and the desk");
    ok(HTML.length === 0, "[helper] " + role + ": no HTML sink");
    const hr = ph.article("running@north");
    ok(hr && !jobOf(hr) && tapsOf(hr).all.length === 0, "[helper] " + role + ": the Running card still has no job view and no taps (#616)");
    clean(ph, role);
  }

  // ---------- 5. live refresh ----------
  const lv = seat(src, [W("l_a", { kind: "task", from: "drop" }), W("l_b", { kind: "call", contactName: "Sam Lee" }), W("l_c", { kind: "photo" })], "own", timelineSrc);
  await settle();
  const la = lv.article("l_a@north"), lb = lv.article("l_b@north"), lc = lv.article("l_c@north");
  const ia = idOf(la), ib = idOf(lb), ic = idOf(lc);
  lv.state.jobs[0].kind = "call"; lv.state.jobs[0].contactName = "Rae Fox";
  lv.state.jobs[1].contactName = ""; lv.state.jobs[1].from = "member";
  lv.state.jobs[2].next = "Another next line";
  const n0 = lv.calls.length;
  ok(lv.fireIdle() > 0, "[live] a live tick is armed after the good load");
  await settle();
  const la2 = lv.article("l_a@north"), lb2 = lv.article("l_b@north"), lc2 = lv.article("l_c@north");
  const sa = strip(la2), sb = strip(lb2);
  ok(la2 === la && idOf(la2) !== ia && sa.word === "Call" && sa.from === "From Rae Fox" && sa.letter === "R" && sa.tint === "person" && idFacesIn(la2).length === 1 && la2.children[0] === idOf(la2), "[live] a changed kind and name repaint the strip in the same card (" + JSON.stringify(sa && [sa.word, sa.from, sa.letter]) + ")");
  [la2, lb2, lc2].forEach((a) => stripAgrees(a, "live " + (a && a.getAttribute("data-queue-card") || "")));
  ok(lb2 === lb && idOf(lb2) !== ib && sb.from === "From a member" && sb.letter === "Z" && idFacesIn(lb2).length === 1, "[live] a changed From repaints the strip (" + JSON.stringify(sb && [sb.from, sb.letter]) + ")");
  const lcNext = lc2 ? lc2.children.find((c) => c.getAttribute && c.getAttribute("data-queue-next") === "1") : null;
  ok(lc2 === lc && lcNext && lcNext.textContent === "Another next line" && idOf(lc2) === ic, "[live] a card whose strip did not change keeps the same strip node while its next line repaints");
  const liveCalls = lv.calls.slice(n0);
  ok(liveCalls.length > 0 && liveCalls.every((c) => allowed(c)) && !lv.state.posts.length && !lv.writes.length, "[live] the live tick only makes allowlisted calls, sends no POST to a card and writes nothing");

  // ---------- 6. the real server ----------
  const srv = await realServer();
  const before = srv.mem();
  const savesBefore = srv.saves();
  HTML.length = 0;
  const r = startPage(src, { token: srv.token, home: "id-a", answer: srv.answer, timeline: timelineSrc });
  await settle();
  ok(!r.sandbox._bootError, "[real] page booted on the real server");
  const ra = strip(r.article("a_call@id-a")), rb = strip(r.article("b_photo@id-b")), rs = strip(r.article("b_site@id-b"));
  ok(ra && ra.word === "Call" && ra.from === "From Dan Price" && ra.letter === "D", "[real] the owner's own desk card: Call, From Dan Price, letter D (" + JSON.stringify(ra && [ra.word, ra.from, ra.letter]) + ")");
  ok(rb && rb.word === "Photo" && rb.from === null && rb.letter === "P" && rb.texts.join("\n").indexOf("Cora") < 0 && rb.texts.join("\n").indexOf("Prints") < 0, "[real] the helper seat's card: Photo, no From line, letter P, no Cora and no typed text (" + JSON.stringify(rb && rb.texts) + ")");
  ok(rs && rs.word === "Site" && rs.from === "From the site", "[real] a site card on the helper seat: Site, From the site");
  r.articles().forEach((a) => stripAgrees(a, "real " + (a.getAttribute("data-queue-card") || "")));
  ok(r.calls.every((c) => allowed(c)) && !r.writes.length, "[real] only allowlisted reads and no storage write");
  ok(srv.mem() === before && srv.saves() === savesBefore, "[real] the store is not changed or saved");
  ok(!NETWORK.length, "[net] the server side made no network call");
}

const Q = "queue-login.js";
const MUTANTS = [
  ["mapCard drops kind", "drop", [[Q, "      kind: keepStr(j.kind),\n", ""]]],
  ["mapCard drops contactName", "drop", [[Q, "      contactName: keepStr(j.contactName),\n", ""]]],
  ["mapCard keeps an object kind", "mutant", [[Q, "      kind: keepStr(j.kind),\n", "      kind: j.kind == null ? \"\" : String(j.kind),\n"]]],
  ["strip not built", "drop", [[Q, "    card.appendChild(buildIdFace(j));\n", ""]]],
  ["strip only on Running cards", "mutant", [[Q, "    card.appendChild(buildIdFace(j));\n", "    if (queueState(j) === STATE_RUNNING) card.appendChild(buildIdFace(j));\n"]]],
  ["task word changed", "mutant", [[Q, "    task: \"Task\", chore", "    task: \"To-do\", chore"]]],
  ["chore shows Chore", "mutant", [[Q, "chore: \"Errand\"", "chore: \"Chore\""]]],
  ["book shows Book", "mutant", [[Q, "book: \"Booking\"", "book: \"Book\""]]],
  ["widget shows Widget", "mutant", [[Q, "widget: \"Site\"", "widget: \"Widget\""]]],
  ["follow without the hyphen", "mutant", [[Q, "follow: \"Follow-up\"", "follow: \"Follow up\""]]],
  ["grocery shows Grocery", "mutant", [[Q, "grocery: \"Groceries\"", "grocery: \"Grocery\""]]],
  ["a kind dropped from the table", "drop", [[Q, " keys: \"Keys\",", ""]]],
  ["an extra kind word", "mutant", [[Q, "text: \"Text\"\n  };", "text: \"Text\", lead: \"Lead\"\n  };"]]],
  ["fallback word changed", "mutant", [[Q, "var ID_CARD = \"Card\";", "var ID_CARD = \"Other\";"]]],
  ["unknown safe token shown cleaned", "mutant", [[Q, "    return Object.prototype.hasOwnProperty.call(ID_KINDS, raw) ? raw : \"card\";", "    return raw;"], [Q, "    return Object.prototype.hasOwnProperty.call(ID_KINDS, key) ? ID_KINDS[key] : ID_CARD;", "    return Object.prototype.hasOwnProperty.call(ID_KINDS, key) ? ID_KINDS[key] : key === \"card\" ? ID_CARD : key.charAt(0).toUpperCase() + key.slice(1).replace(/-/g, \" \");"]]],
  ["hostile kind shown raw", "mutant", [[Q, "    if (!/^[a-z0-9-]{1,24}$/.test(raw)) return \"card\";\n", "    if (!/^[a-z0-9-]{1,24}$/.test(raw)) return raw;\n"], [Q, "    return Object.prototype.hasOwnProperty.call(ID_KINDS, key) ? ID_KINDS[key] : ID_CARD;", "    return Object.prototype.hasOwnProperty.call(ID_KINDS, key) ? ID_KINDS[key] : key === \"card\" ? ID_CARD : key;"]]],
  ["overlong kind allowed", "mutant", [[Q, "{1,24}$/.test(raw)) return \"card\";", "{1,99}$/.test(raw)) return \"card\";"], [Q, "    return Object.prototype.hasOwnProperty.call(ID_KINDS, raw) ? raw : \"card\";", "    return Object.prototype.hasOwnProperty.call(ID_KINDS, raw) || raw.length > 24 ? raw : \"card\";"], [Q, "    return Object.prototype.hasOwnProperty.call(ID_KINDS, key) ? ID_KINDS[key] : ID_CARD;", "    return Object.prototype.hasOwnProperty.call(ID_KINDS, key) ? ID_KINDS[key] : key === \"card\" ? ID_CARD : key;"]]],
  ["prototype keys read through", "mutant", [[Q, "    return Object.prototype.hasOwnProperty.call(ID_KINDS, raw) ? raw : \"card\";", "    return raw in ID_KINDS ? raw : \"card\";"], [Q, "    return Object.prototype.hasOwnProperty.call(ID_KINDS, key) ? ID_KINDS[key] : ID_CARD;", "    return key in ID_KINDS ? String(ID_KINDS[key]).slice(0, 12) : ID_CARD;"]]],
  ["site fallback dropped", "drop", [[Q, "    if (!raw && j && j.from === \"widget\") raw = \"widget\";\n", ""]]],
  ["From you words changed", "mutant", [[Q, "return \"From you\";", "return \"You dropped this\";"]]],
  ["From a member words changed", "mutant", [[Q, "return \"From a member\";", "return \"From member\";"]]],
  ["From the site words changed", "mutant", [[Q, "return \"From the site\";", "return \"From site\";"]]],
  ["From email words changed", "mutant", [[Q, "return \"From email\";", "return \"From Email\";"]]],
  ["From chat words changed", "mutant", [[Q, "return \"From chat\";", "return \"From desk chat\";"]]],
  ["After a Yes words changed", "mutant", [[Q, "return \"After a Yes\";", "return \"After Yes\";"]]],
  ["From line dropped for then", "drop", [[Q, "    if (from === \"then\") return \"After a Yes\";\n", ""]]],
  ["From line dropped for member", "drop", [[Q, "    if (from === \"member\") return \"From a member\";\n", ""]]],
  ["From line dropped for chat", "drop", [[Q, "    if (from === \"desk-chat\") return \"From chat\";\n", ""]]],
  ["kind email no longer gives From email", "drop", [[Q, "if (from === \"email\" || key === \"email\") return \"From email\";", "if (from === \"email\") return \"From email\";"]]],
  ["raw from printed when nothing fits", "mutant", [[Q, "    if (from === \"then\") return \"After a Yes\";\n    return \"\";", "    if (from === \"then\") return \"After a Yes\";\n    return from ? \"From \" + from : \"\";"]]],
  ["From line never omitted", "mutant", [[Q, "    if (from === \"then\") return \"After a Yes\";\n    return \"\";", "    if (from === \"then\") return \"After a Yes\";\n    return \"From you\";"]]],
  ["From line not built", "drop", [[Q, "    if (p.from) {\n      var from = document.createElement(\"p\");", "    if (false) {\n      var from = document.createElement(\"p\");"]]],
  ["helper sees the name (gate dropped)", "drop", [[Q, "    if (!own) return \"\";\n    var name = jobClip(j && j.contactName);", "    var name = jobClip(j && j.contactName);"]]],
  ["helper sees From you", "mutant", [[Q, "if (own && (from === \"you\" || from === \"drop\" || from === \"desk\" || from === \"onboard\")) return \"From you\";", "if ((from === \"you\" || from === \"drop\" || from === \"desk\" || from === \"onboard\")) return \"From you\";"]]],
  ["helper letter from the title", "mutant", [[Q, "var letter = (own ? idLetter(name) || idLetter(j && j.title) : \"\") || idLetter(word);", "var letter = (own ? idLetter(name) : \"\") || idLetter(j && j.title) || idLetter(word);"]]],
  ["helper letter from the raw name", "mutant", [[Q, "var letter = (own ? idLetter(name) || idLetter(j && j.title) : \"\") || idLetter(word);", "var letter = idLetter(name || (j && j.contactName)) || (own ? idLetter(j && j.title) : \"\") || idLetter(word);"]]],
  ["unknown role treated as owner", "mutant", [[Q, "return !!(row && row.own === true);", "return !row || row.own === true;"]]],
  ["a helper is treated as owner", "mutant", [[Q, "return !!(row && row.own === true);", "return !!row;"]]],
  ["strip gate checks the working desk", "mutant", [[Q, "    var own = ownsDesk(cardDesk(j));\n    var key = idKind(j);", "    var own = ownsDesk(\"north\");\n    var key = idKind(j);"]]],
  ["owner never sees the name", "mutant", [[Q, "    if (!own) return \"\";\n    var name = jobClip(j && j.contactName);", "    return \"\";\n    var name = jobClip(j && j.contactName);"]]],
  ["owner name from from ignored", "drop", [[Q, "    if (!from || /^[a-z0-9][a-z0-9-]{0,40}$/.test(from)) return \"\";\n    return jobClip(from);", "    return \"\";"]]],
  ["channel tag treated as a name", "mutant", [[Q, "    if (!from || /^[a-z0-9][a-z0-9-]{0,40}$/.test(from)) return \"\";", "    if (!from) return \"\";"]]],
  ["owner letter ignores the title", "mutant", [[Q, "idLetter(name) || idLetter(j && j.title) : \"\")", "idLetter(name) : \"\")"]]],
  ["name not clipped", "mutant", [[Q, "    var name = jobClip(j && j.contactName);", "    var name = jobText(j && j.contactName);"]]],
  ["strip shows the notes", "mutant", [[Q, "    say(desk, p.deskSay.k, p.deskSay.s);\n    info.appendChild(desk);", "    say(desk, p.deskSay.k, p.deskSay.s);\n    info.appendChild(desk);\n    var nn = document.createElement(\"p\");\n    nn.textContent = jobClip(j.notes || j.draft);\n    if (nn.textContent) info.appendChild(nn);"]]],
  ["strip shows the title to a helper", "mutant", [[Q, "from: idFrom(j, own, key), desk:", "from: idFrom(j, own, key) || (own ? \"\" : jobClip(j && j.title)), desk:"]]],
  ["From line via innerHTML", "mutant", [[Q, "      say(from, p.fromSay.k, p.fromSay.s);", "      from[\"inner\" + \"HTML\"] = p.from;"]]],
  ["kind word via innerHTML", "mutant", [[Q, "    say(kind, p.word);", "    kind[\"inner\" + \"HTML\"] = p.word;"]]],
  ["name markup parsed into nodes", "mutant", [[Q, "      say(from, p.fromSay.k, p.fromSay.s);", "      say(from, p.fromSay.k, p.fromSay.s);\n      if (/<img/.test(p.from)) from.appendChild(document.createElement(\"img\"));"]]],
  ["ID label added", "mutant", [[Q, "    say(kind, p.word);", "    kind.textContent = \"Kind: \" + p.word;"]]],
  ["photo URL mapped and shown", "mutant", [[Q, "      contactName: keepStr(j.contactName),\n", "      contactName: keepStr(j.contactName),\n      photoUrl: keepStr(j.photoUrl),\n"], [Q, "    say(desk, p.deskSay.k, p.deskSay.s);\n    info.appendChild(desk);", "    say(desk, p.deskSay.k, p.deskSay.s);\n    info.appendChild(desk);\n    if (j.photoUrl) { var ph = document.createElement(\"p\"); ph.textContent = j.photoUrl; info.appendChild(ph); }"]]],
  ["amount shown", "mutant", [[Q, "    say(desk, p.deskSay.k, p.deskSay.s);\n    info.appendChild(desk);", "    say(desk, \"{}\", [p.desk + (j.amount ? \" · \" + j.amount : \"\")]);\n    info.appendChild(desk);"]]],
  ["desk line dropped", "drop", [[Q, "    say(desk, p.deskSay.k, p.deskSay.s);\n    info.appendChild(desk);", "    say(desk, p.deskSay.k, p.deskSay.s);"]]],
  ["second Card title in the strip", "mutant", [[Q, "    say(desk, p.deskSay.k, p.deskSay.s);\n    info.appendChild(desk);", "    say(desk, p.deskSay.k, p.deskSay.s);\n    info.appendChild(desk);\n    var tt = document.createElement(\"p\");\n    tt.textContent = j.title || \"Card\";\n    info.appendChild(tt);"]]],
  ["tint groups merged", "mutant", [[Q, "form: \"paper\", photo: \"paper\"", "form: \"person\", photo: \"person\""]]],
  ["tint missing", "drop", [[Q, "    box.setAttribute(\"data-queue-tint\", p.tint);\n", ""]]],
  ["tint CSS dropped", "drop", [[Q, "      \"#queue-all-cards .queue-idface[data-queue-tint=paper]{background:var(--card,#fff);background:color-mix(in srgb,#6b4f1a 12%,var(--card,#fff))}\" +\n", ""]]],
  ["tint too strong to read", "mutant", [[Q, "color-mix(in srgb,#1a5f8a 14%,var(--card,#fff))", "color-mix(in srgb,#1a5f8a 70%,var(--card,#fff))"]]],
  ["live: cardMatches skips the strip", "drop", [[Q, "    if ((idf ? idf.getAttribute(\"data-queue-idface\") : \"\") !== idSig(j)) return false;\n", ""]]],
  ["live: updateCard never repaints the strip", "drop", [[Q, "    if (oldId && oldId.getAttribute(\"data-queue-idface\") !== wantId) { el.removeChild(oldId); oldId = null; }", "    if (false) { el.removeChild(oldId); oldId = null; }"]]],
  ["live: updateCard rebuilds an unchanged strip", "mutant", [[Q, "    if (oldId && oldId.getAttribute(\"data-queue-idface\") !== wantId) { el.removeChild(oldId); oldId = null; }", "    if (oldId) { el.removeChild(oldId); oldId = null; }"]]],
  ["live: strip signature misses From", "mutant", [[Q, "return JSON.stringify([p.key, p.tint, p.letter, p.word, p.from, p.desk]);", "return JSON.stringify([p.key, p.tint, p.word, p.desk]);"]]],
  ["live: new strip added at the end", "mutant", [[Q, "    if (!oldId) el.insertBefore(buildIdFace(j), el.firstChild || null);", "    if (!oldId) el.appendChild(buildIdFace(j));"]]],
  ["strip fetches", "mutant", [[Q, "    var box = document.createElement(\"div\");\n    box.className = \"queue-idface\";", "    try { fetch(\"/api/jobs?kind=\" + encodeURIComponent(p.key), { method: \"GET\" }); } catch (e) {}\n    var box = document.createElement(\"div\");\n    box.className = \"queue-idface\";"]]],
  ["strip ships", "mutant", [[Q, "    var box = document.createElement(\"div\");\n    box.className = \"queue-idface\";", "    try { var sh = \"/api/jobs\"; window[\"fet\" + \"ch\"](sh, { method: \"POST\", body: JSON.stringify({ id: j.id, action: \"seen\" }) }); } catch (e) {}\n    var box = document.createElement(\"div\");\n    box.className = \"queue-idface\";"]]],
  ["strip writes storage", "mutant", [[Q, "    var box = document.createElement(\"div\");\n    box.className = \"queue-idface\";", "    try { window[\"local\" + \"Storage\"].setItem(\"aia_kind_seen\", p.key); } catch (e) {}\n    var box = document.createElement(\"div\");\n    box.className = \"queue-idface\";"]]],
  ["Yes label changed", "mutant", [[Q, "\"data-queue-yes\", id, desk, \"Yes\"", "\"data-queue-yes\", id, desk, \"Approve\""]]],
  ["job view shown to a helper", "drop", [[Q, "    if (!ownsDesk(cardDesk(j))) return out;\n", ""]]],
  ["allowlist edit", "mutant", [["scripts/check-queue-live-sync.js", "function liveCallFaults(calls) {", "function liveCallFaults(calls)  {"]]]
];

function runMutants() {
  const { spawnSync } = require("child_process");
  const skip = new Set([".git", "node_modules"]);
  const copy = (src, dst) => {
    fs.mkdirSync(dst, { recursive: true });
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      if (skip.has(e.name)) continue;
      const s = path.join(src, e.name), d = path.join(dst, e.name);
      if (e.isDirectory()) copy(s, d);
      else if (e.isFile()) fs.copyFileSync(s, d);
    }
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aia-id-mut-"));
  copy(root, dir);
  if (fs.existsSync(path.join(root, "node_modules"))) { try { fs.symlinkSync(fs.realpathSync(path.join(root, "node_modules")), path.join(dir, "node_modules")); } catch (e) {} }
  const run = () => {
    const h = fs.mkdtempSync(path.join(os.tmpdir(), "aia-id-home-"));
    const r = spawnSync(process.execPath, [path.join(dir, "scripts/check-queue-id-strip.js")], { cwd: dir, env: { PATH: process.env.PATH || "", HOME: h, TMPDIR: h }, encoding: "utf8", timeout: 120000 });
    fs.rmSync(h, { recursive: true, force: true });
    return r;
  };
  let caught = 0, total = 0, bad = 0;
  const control = run();
  console.log("control | " + (control.status === 0 ? "PASS" : "FAIL " + ((control.stderr || "").split("\n")[0] || "")));
  if (control.status !== 0) bad += 1;
  for (const [name, kind, edits] of MUTANTS) {
    const saved = {};
    let anchor = "";
    for (const [file, find, repl] of edits) {
      const p = path.join(dir, file);
      if (!(file in saved)) saved[file] = fs.readFileSync(p, "utf8");
      const cur = fs.readFileSync(p, "utf8");
      if (cur.indexOf(find) < 0) { anchor = "ANCHOR GONE"; break; }
      if (cur.indexOf(find) !== cur.lastIndexOf(find)) { anchor = "ANCHOR NOT UNIQUE"; break; }
      fs.writeFileSync(p, cur.replace(find, () => repl));
    }
    if (anchor) {
      Object.keys(saved).forEach((f) => fs.writeFileSync(path.join(dir, f), saved[f]));
      console.log(kind + " | " + name + " | " + anchor); bad += 1; continue;
    }
    const r = run();
    Object.keys(saved).forEach((f) => fs.writeFileSync(path.join(dir, f), saved[f]));
    const first = ((r.stdout || "") + "\n" + (r.stderr || "")).split("\n").find((l) => l.indexOf("FAIL") === 0) || "";
    total += 1;
    if (r.status) { caught += 1; console.log(kind + " | " + name + " | CAUGHT | " + first.slice(0, 200)); }
    else console.log(kind + " | " + name + " | SURVIVED");
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log("SCORE " + caught + "/" + total + " caught" + (bad ? " (" + bad + " bad)" : ""));
  process.exit(caught === total && !bad ? 0 : 1);
}

if (MUTANTS_MODE) runMutants();
else {
  const src = fs.readFileSync(path.join(root, "queue-login.js"), "utf8");
  const live = fs.readFileSync(path.join(root, "scripts/check-queue-live-sync.js"), "utf8");
  const tl = fs.readFileSync(path.join(root, "card-timeline.js"), "utf8");
  suite(src, live, tl).then(() => {
    if (process.env.AIA_STORE_PATH) { try { fs.rmSync(process.env.AIA_STORE_PATH, { force: true }); } catch (e) {} }
    if (failed) { console.error("check-queue-id-strip: " + failed + " failed, " + passed + " ok"); process.exit(1); }
    console.log("check-queue-id-strip: " + passed + " ok");
    process.exit(0);
  }).catch((e) => { console.error("FAIL crash " + (e && e.stack || e)); process.exit(1); });
}
