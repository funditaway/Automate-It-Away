#!/usr/bin/env node
require("./_env-guard");
// Job view on a Running card in the signed-in Queue (queue-login.js, screen only).
// - A Running card shows its job in four parts, in this order: Action, History, Input, Output.
//   Each part reads only fields the card already stores. A part with nothing to show is left out,
//   label included. Labels are exactly "Action", "History", "Drops", "Output".
// - History is the last 3 rows of AIACardTimeline.events(card), oldest first, with the card
//   timeline's own row words. More than 3 rows adds "Showing the last 3. The rest are in History."
//   No timeline helper on the page: no History, no made-up rows.
// - Input: notes, then why (not "Captured."), then the last ask. Output: draft, then the Desk AI
//   draft, then the done note, then the last stored draft reply. Never the title, amount, dispatch,
//   recs, status or needLine. Text only (textContent), clipped at 60 characters like a timeline quote.
// - Only the desk owner (desk row own === true) sees the job view. A helper seat, an unlisted desk and an
//   unknown role (phone-only list) see the Running card exactly as before: none of the four parts, no labels.
// - Needs-you cards are unchanged. Live refresh repaints a changed part and keeps an unchanged one.
// - No new request: every call on load and on the live tick is on main's live-sync allowlist.
//   No storage write, no store save.
// The real api/jobs.js answers one group through a stubbed fetch. No network, no jsdom.
// Usage: node scripts/check-queue-job-view.js            (the check)
//        node scripts/check-queue-job-view.js --mutants  (each mutant must make the check fail)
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
const RUN = { status: "out", awaiting: "writeback", offDesk: true };
const NOISE = { dispatch: { note: "DISPATCH-NOTE" }, recs: [{ text: "REC-LIST" }], log: ["LOG-LINE"], whoTapped: "WHO-TAPPED-NAME", photoUrl: "https://example.test/PHOTO-URL.jpg", custom: { a: "CUSTOM-X" }, amount: 777, ask: 888 };
const LONG = "Please print forty flyers for the Saturday market and drop them at the north door before nine";
const HOSTILE_IN = "<img src=x onerror=alert(1)>";
const HOSTILE_OUT = "<script>alert(2)</script><b>bold</b>";
function fixtures() {
  const c = (id, extra) => Object.assign({ id, title: "Card " + id, slug: "north", desk: "north", workspace: "north" }, extra);
  return [
    c("run_full", Object.assign({}, RUN, { createdAt: T(0), from: "drop", notes: "Print 40 flyers for Saturday", thread: [{ at: T(1), from: "Ann", kind: "note", text: "Sent off the desk. Confirm when it is done." }], draft: "Flyers are at the shop, ready 5pm", amount: 120 })),
    c("run_five", Object.assign({}, RUN, { createdAt: T(0), from: "drop", thread: [1, 2, 3, 4].map((n) => ({ at: T(n), from: "Ann", kind: "note", text: ["", "first", "second", "third", "fourth"][n] })) })),
    c("run_three", Object.assign({}, RUN, { createdAt: T(0), from: "drop", thread: [{ at: T(1), from: "Ann", kind: "note", text: "one" }, { at: T(2), from: "Ann", kind: "note", text: "two" }] })),
    c("run_bare", Object.assign({}, RUN)),
    c("run_why", Object.assign({}, RUN, { why: "Need the venue address", thread: [{ at: T(1), from: "Ann", kind: "ask", text: "Which venue?" }] })),
    c("run_captured", Object.assign({}, RUN, { why: "Captured.", thread: [{ at: T(1), from: "Ann", kind: "ask", text: "First ask?" }, { at: T(2), from: "Ann", kind: "note", text: "a note" }, { at: T(3), from: "Ann", kind: "ask", text: "Which color?" }, { at: T(4), from: "Ann", kind: "ask", text: "   " }] })),
    c("run_title", Object.assign({}, RUN, { title: "Call the printer", notes: "  Call   the printer ", why: "" })),
    c("run_hostile", Object.assign({}, RUN, { notes: HOSTILE_IN, draft: HOSTILE_OUT })),
    c("run_long", Object.assign({}, RUN, { notes: LONG, draft: LONG + " today" })),
    c("run_ai", Object.assign({}, RUN, { agentDraft: { text: "Desk AI wrote this draft", name: "Helper AI" } })),
    c("run_follow", Object.assign({}, RUN, { followNote: "Picked up at the shop" })),
    c("run_rec", Object.assign({}, RUN, { thread: [{ at: T(1), from: "grok", kind: "rec", text: "First stored reply" }, { at: T(2), from: "grok", kind: "rec", text: "Stored draft reply" }] })),
    c("run_order", Object.assign({}, RUN, { notes: "notes win", why: "why loses", thread: [{ at: T(1), from: "Ann", kind: "ask", text: "ask loses" }], draft: "draft wins", agentDraft: { text: "ai loses" }, followNote: "follow loses" })),
    c("run_noise", Object.assign({}, RUN, NOISE, { needLine: "NEEDLINE-TEXT", next: "NEXT-TEXT" })),
    c("run_obj", Object.assign({}, RUN, { notes: { toString: null, x: 1 }, why: ["arr"], draft: 5, thread: [{ at: T(1), from: "Ann", kind: "ask", text: { a: 1 } }] })),
    c("need_draft", { status: "waiting", decide: true, needs: [{ id: "yes" }, { id: "stop" }, { id: "kill" }], draft: "Needs-you draft", notes: "Needs-you notes", createdAt: T(0), from: "drop" }),
    c("drafted", { status: "exception", draft: "Drafted draft", notes: "Drafted notes", createdAt: T(0) })
  ];
}
// What each fixture must show: parts in order, Input, Output, History quotes.
const WANT = {
  run_full: { parts: ["history", "input", "output"], input: "Print 40 flyers for Saturday", output: "Flyers are at the shop, ready 5pm", quotes: ["", "Print 40 flyers for Saturday", "Sent off the desk. Confirm when it is done."], more: false },
  run_five: { parts: ["history"], quotes: ["second", "third", "fourth"], more: true },
  run_three: { parts: ["history"], quotes: ["", "one", "two"], more: false },
  run_bare: { parts: [] },
  run_why: { parts: ["history", "input"], input: "Need the venue address", quotes: ["Which venue?"], more: false },
  run_captured: { parts: ["history", "input"], input: "Which color?", quotes: ["a note", "Which color?", ""], more: true },
  run_title: { parts: [] },
  run_hostile: { parts: ["input", "output"], input: clip60(HOSTILE_IN), output: clip60(HOSTILE_OUT) },
  run_long: { parts: ["input", "output"], input: clip60(LONG), output: clip60(LONG + " today") },
  run_ai: { parts: ["output"], output: "Desk AI wrote this draft" },
  run_follow: { parts: ["output"], output: "Picked up at the shop" },
  run_rec: { parts: ["history", "output"], output: "Stored draft reply", quotes: ["First stored reply", "Stored draft reply"], more: false },
  run_order: { parts: ["history", "input", "output"], input: "notes win", output: "draft wins", quotes: ["ask loses"], more: false },
  run_noise: { parts: [] },
  run_obj: { parts: [] }
};

// role: "own" (the desk list says owner), "member" (helper seat), "unlisted" (the list names another desk).
function stubAnswer(state, role) {
  const yours = role || "own";
  return (c) => {
    if (/\/api\/desks/.test(c.url)) return { status: 200, body: { ok: true, desks: [yours === "unlisted" ? { slug: "elsewhere", name: "Elsewhere", yours: "own" } : { slug: "north", name: "North", yours: yours }] } };
    if (c.method !== "GET") { state.posts.push(c); return { status: 500, body: {} }; }
    if (/desks=all/.test(c.url)) return { status: 200, body: { ok: true, jobs: JSON.parse(JSON.stringify(state.jobs)) } };
    return { status: 200, body: { jobs: JSON.parse(JSON.stringify(state.jobs)) } };
  };
}

// ---------- the real api/jobs.js behind the page (masked names for a helper seat) ----------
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
const NETWORK = [];
async function realServer() {
  global.fetch = function (u) { NETWORK.push(String(u)); return Promise.reject(new TypeError("no network in this check")); };
  process.env.AIA_STORE_PATH = path.join(os.tmpdir(), "aia-queue-job-view-" + Date.now() + "-" + process.pid + ".json");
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
  await open("jv-a", "Ann Jobs", "1111", "");
  const annTok0 = lib.mem.workspaces.find((w) => w && w.slug === "jv-a") ? true : false;
  void annTok0;
  const pwTok = await call(auth, "POST", { "x-workspace": "jv-a" }, { action: "login", slug: "jv-a", pin: "1111" }, {}, "/api/auth");
  const tok0 = pwTok.body && pwTok.body.session ? pwTok.body.session.token : "";
  const pw = await call(auth, "POST", { "x-workspace": "jv-a", "x-session": tok0 }, { action: "password", password: "ann-pass-jobview-1234", email: "ann@jobview.test" }, {}, "/api/auth");
  if (pw.statusCode !== 200) throw new Error("password " + pw.statusCode);
  await open("jv-b", "Bea Owner", "2222", "bea@jobview.test");
  const ann = lib.mem.accounts.find((a) => a && a.email === "ann@jobview.test");
  const W = (slug) => lib.mem.workspaces.find((w) => w && w.slug === slug);
  W("jv-b").people.push({ id: "p_ann_at_jvb", name: "Ann", role: "employee", kind: "helper", status: "approved", accountId: ann.id, email: "ann@jobview.test", pin: lib.hashPin("9191"), createdAt: "2026-01-02T00:00:00.000Z" });
  function put(slug, id, extra) {
    lib.mem.jobs.unshift(Object.assign({ id, workspace: slug, title: "Card " + id, status: "waiting", kind: "task", createdAt: T(0) }, extra || {}));
  }
  put("jv-a", "a_run", Object.assign({}, RUN, { from: "drop", notes: "Owner notes on a_run", draft: "Owner draft on a_run", thread: [{ at: T(1), from: "Ann Jobs", kind: "note", text: "Sent off the desk. Confirm when it is done." }], log: ["LOG-LINE"], whoTapped: "WHO-TAPPED-NAME", photoUrl: "https://example.test/PHOTO-URL.jpg" }));
  W("jv-b").people.push({ id: "p_cora_at_jvb", name: "Cora Lee", role: "family", kind: "family", status: "approved", email: "cora@jobview.test", pin: lib.hashPin("7171"), createdAt: "2026-01-02T00:00:00.000Z" });
  put("jv-b", "b_run", Object.assign({}, RUN, { from: "Cora Lee", notes: "Wants 40 flyers by Friday", draft: "They will pick them up", thread: [{ at: T(1), from: "Cora Lee", kind: "note", text: "Cora Lee sent it to the printer" }] }));
  const login = await call(auth, "POST", {}, { action: "login", email: "ann@jobview.test", password: "ann-pass-jobview-1234", workspace: "jv-a" }, {}, "/api/auth");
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
  return { lib, answer, token: login.body.session.token, saves: () => saves, mem: () => JSON.stringify(lib.mem.jobs) };
}

async function suite(src, liveSyncText, timelineSrc) {
  // ---------- 1. words, source shape ----------
  const consts = { PART_ACTION: "Action", PART_HISTORY: "History", PART_INPUT: "Drops", PART_OUTPUT: "Output", HISTORY_MORE: MORE };
  Object.keys(consts).forEach((k) => {
    const m = src.match(new RegExp("^\\s*var " + k + " = \"([^\"]*)\";$", "m"));
    ok(m && m[1] === consts[k], "[words] " + k + " is exactly " + JSON.stringify(consts[k]) + (m ? "" : " (missing)"));
  });
  ok(!/"Input"/.test(src), "[words] the word \"Input\" is not on screen any more: the label is \"Drops\"");
  const lits = src.match(/"(?:[^"\\\n]|\\.)*"/g) || [];
  const bad = lits.filter((l) => /terminal|control[ -]?cent(er|re)|\bHOLD\b|secure|bank-grade|unhackable/i.test(l) || l === '"No input."' || l === '"No output."' || l === '"Nothing yet."' || /Waiting for a result|Nothing sent yet/.test(l));
  ok(!bad.length, "[words] no terminal / control center / HOLD / secure, and no \"No input.\" / \"No output.\" / \"Nothing yet.\" / invented waiting line in queue-login.js strings (" + bad.slice(0, 3).join(", ") + ")");
  const sinks = (src.match(/\.innerHTML\b|\.outerHTML\b|insertAdjacentHTML|document\.write\b/g) || []);
  ok(!sinks.length, "[text] queue-login.js has no innerHTML / outerHTML / insertAdjacentHTML / document.write");
  const map = grabFn(src, "mapCard");
  const dropped = ["log", "whoTapped", "dispatch", "custom", "photoUrl", "recs"].filter((k) => new RegExp("\\b" + k + "\\b").test(map));
  ok(map && !dropped.length, "[map] mapCard still drops log, whoTapped, dispatch, custom, photoUrl, recs (" + dropped.join(",") + ")");
  const blk = allowBlock(liveSyncText);
  const sha = crypto.createHash("sha256").update(blk).digest("hex");
  ok(blk.length === ALLOW_BYTES && sha === ALLOW_SHA, "[allowlist] allowedLiveCall + liveCallFaults are main's bytes (" + blk.length + " bytes, " + sha.slice(0, 12) + ")");
  let allowed = null;
  try { const b = {}; vm.createContext(b); vm.runInContext(blk + "\nthis.allowedLiveCall = allowedLiveCall;", b); allowed = b.allowedLiveCall; } catch (e) { allowed = null; }
  ok(typeof allowed === "function", "[allowlist] main's allowedLiveCall loads");
  // The real timeline helper, run on its own, for the expected row words.
  const tlBox = { window: {}, document: {} };
  vm.createContext(tlBox);
  vm.runInContext(timelineSrc, tlBox, { filename: "card-timeline.js", timeout: 1000 });
  const events = tlBox.window.AIACardTimeline && tlBox.window.AIACardTimeline.events;
  ok(typeof events === "function", "[history] card-timeline.js gives AIACardTimeline.events");

  // ---------- 2. the stubbed Queue, every fixture ----------
  HTML.length = 0;
  const state = { jobs: fixtures(), posts: [] };
  const p = startPage(src, { token: "sess-jv", home: "north", answer: stubAnswer(state), timeline: timelineSrc });
  await settle();
  ok(!p.sandbox._bootError, "[load] page booted" + (p.sandbox._bootError ? " (" + p.sandbox._bootError.slice(0, 160) + ")" : ""));
  ok(p.articles().length === fixtures().length, "[load] every open fixture card is on the Queue (" + p.articles().length + ")");
  Object.keys(WANT).forEach((id) => {
    const w = WANT[id];
    const card = p.article(id + "@north");
    if (!card) { fail("[cards] " + id + " is on the Queue"); return; }
    ok(stateOf(card).length === 1 && stateOf(card)[0].textContent === "Running", "[cards] " + id + " is Running");
    const names = partsOf(card).map((x) => x.getAttribute("data-queue-part"));
    const wantNames = ["action"].concat(w.parts);
    ok(JSON.stringify(names) === JSON.stringify(wantNames), "[parts] " + id + " (owner) shows " + JSON.stringify(wantNames) + " (got " + JSON.stringify(names) + ")");
    const order = names.map((n) => PART_ORDER.indexOf(n));
    ok(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1])), "[order] " + id + " parts follow Action, History, Input, Output");
    const labels = labelsOf(card);
    ok(JSON.stringify(labels) === JSON.stringify(wantNames.map((n) => PART_LABEL[n])), "[labels] " + id + " labels " + JSON.stringify(labels) + " match its parts with content");
    partsOf(card).forEach((pt) => {
      const kids = pt.children.filter((k) => k.className !== "queue-part-label");
      ok(kids.length > 0 && kids.some((k) => String(k.textContent || "").trim()), "[labels] " + id + " " + pt.getAttribute("data-queue-part") + " has content under its label");
    });
    ok(!!jobOf(card), "[parts] " + id + (w.parts.length ? " has one job view" : " has a job view with only Action (nothing else stored)"));
    ok(partText(card, "input") === (w.input === undefined ? null : w.input), "[input] " + id + " Input is " + JSON.stringify(w.input === undefined ? "left out" : w.input) + " (got " + JSON.stringify(partText(card, "input")) + ")");
    ok(partText(card, "output") === (w.output === undefined ? null : w.output), "[output] " + id + " Output is " + JSON.stringify(w.output === undefined ? "left out" : w.output) + " (got " + JSON.stringify(partText(card, "output")) + ")");
    const rows = historyRows(card);
    if (w.quotes) {
      ok(rows && JSON.stringify(rows.map((r) => r.quote)) === JSON.stringify(w.quotes), "[history] " + id + " shows the last " + w.quotes.length + " rows, oldest first (" + JSON.stringify(rows && rows.map((r) => r.quote)) + ")");
      ok(moreLines(card) === (w.more ? 1 : 0), "[more] " + id + (w.more ? " shows the more-than-3 line once" : " has no more-than-3 line") + " (" + moreLines(card) + ")");
    } else {
      ok(rows === null && moreLines(card) === 0, "[history] " + id + " has no History and no more-than-3 line");
    }
  });
  // History rows are the timeline's own rows: same words, same order, the last 3.
  fixtures().filter((f) => WANT[f.id] && WANT[f.id].quotes).forEach((f) => {
    const card = p.article(f.id + "@north");
    const all = events(f);
    const want = all.slice(-3).map((e) => e.label + "|" + (e.quote || ""));
    const got = (historyRows(card) || []).map((r) => r.label + "|" + r.quote);
    ok(JSON.stringify(got) === JSON.stringify(want), "[history] " + f.id + " rows equal AIACardTimeline.events().slice(-3) (" + got.join(" / ") + ")");
    ok((historyRows(card) || []).every((r) => / · $/.test(r.time) && r.time.length > 3), "[history] " + f.id + " every row carries a stored time");
    ok((all.length > 3) === (moreLines(card) === 1), "[more] " + f.id + " more-than-3 line iff events() has more than 3 rows (" + all.length + ")");
  });
  // The more-than-3 line is exact and sits under History only.
  const five = p.article("run_five@north");
  const moreEl = []; walk(five, (el) => { if (el.getAttribute && el.getAttribute("data-queue-history-more") !== null) moreEl.push(el); });
  ok(moreEl.length === 1 && moreEl[0].textContent === MORE && moreEl[0].parentNode === partNamed(five, "history"), "[more] the line reads exactly " + JSON.stringify(MORE) + " under History");
  // Text only: hostile values stay text.
  const hostile = p.article("run_hostile@north");
  const tags = tagsIn(hostile);
  ok(tags.indexOf("IMG") < 0 && tags.indexOf("SCRIPT") < 0 && tags.indexOf("B") < 0, "[text] a hostile Input / Output makes no element (" + tags.join(",") + ")");
  ok(partText(hostile, "input") === clip60(HOSTILE_IN) && partText(hostile, "output") === clip60(HOSTILE_OUT), "[text] the hostile values read back as the same text");
  ok(HTML.length === 0, "[text] no innerHTML / outerHTML / insertAdjacentHTML at runtime (" + HTML.slice(0, 2).join("; ") + ")");
  // The 60-character clip.
  const long = p.article("run_long@north");
  ok(partText(long, "input").length <= 60 && partText(long, "input") !== LONG && /\.\.\.$/.test(partText(long, "input")), "[clip] a long Input is clipped to 60 characters with ... (" + partText(long, "input").length + ")");
  ok(partText(long, "output").length <= 60 && /\.\.\.$/.test(partText(long, "output")), "[clip] a long Output is clipped the same way");
  ok(partText(p.article("run_title@north"), "input") === null, "[input] notes that only repeat the title are not copied into Input");
  // Never shown: title as Input, amount, dispatch, recs, log, whoTapped, photo, custom, status lines as Output.
  const everything = p.articles().map((a) => leafTexts(a).join("\n")).join("\n");
  ["DISPATCH-NOTE", "REC-LIST", "LOG-LINE", "WHO-TAPPED-NAME", "PHOTO-URL", "CUSTOM-X", "777", "888", "120"].forEach((s) => ok(everything.indexOf(s) < 0, "[never] " + s + " never shows on the Queue"));
  const noise = p.article("run_noise@north");
  ok(partText(noise, "output") === null && partText(noise, "input") === null, "[never] needLine / next / dispatch / recs never fill Input or Output");
  const nl = []; walk(noise, (el) => { if (!el.children.length && el.text === "NEEDLINE-TEXT") nl.push(el); });
  ok(nl.length === 1 && nl[0].getAttribute("data-queue-next") === "1", "[never] needLine stays only on its own next-step line");
  // Needs-you and Drafted cards are unchanged: no job view, no labels, the same taps.
  const need = p.article("need_draft@north");
  ok(need && !jobOf(need) && !partsOf(need).length && !labelsOf(need).length, "[needs-you] a Needs-you card gets no job view and no labels");
  const nt = need ? tapsOf(need) : null;
  ok(nt && nt.yes.length === 1 && nt.stop.length === 1 && nt.kill.length === 1 && nt.all.every((b) => b.parentNode && b.parentNode.parentNode === need && b.parentNode.getAttribute("data-queue-controls") === "yes,stop,kill"), "[needs-you] Yes, Stop, Kill stay in their own row on the card");
  ok(need && leafTexts(need).indexOf("Needs-you draft") < 0 && leafTexts(need).indexOf("Needs-you notes") < 0, "[needs-you] its stored text is not added to the card");
  const drafted = p.article("drafted@north");
  ok(drafted && !jobOf(drafted) && !labelsOf(drafted).length && leafTexts(drafted).indexOf("Drafted draft") < 0, "[needs-you] a Drafted card is unchanged too");
  // Running cards have no Yes, Stop or Kill in this push.
  ok(Object.keys(WANT).every((id) => tapsOf(p.article(id + "@north")).yes.length === 0), "[action] no Yes on any Running card");
  ok(Object.keys(WANT).every((id) => tapsOf(p.article(id + "@north")).stop.length === 1 && tapsOf(p.article(id + "@north")).all.length === 1), "[action] the owner's Running cards each have exactly one Stop (a non-owner gets none: see the [gate] group)");
  // No new request, no write.
  ok(p.calls.length > 0 && allowed && p.calls.every((c) => allowed(c)), "[fetch] every load call is on main's allowlist (" + p.calls.map((c) => c.method + " " + c.url).join("; ") + ")");
  ok(!state.posts.length && !p.writes.length, "[fetch] no POST and no storage write on load (" + p.writes.join(",") + ")");

  // ---------- 3. live refresh repaints a changed part, keeps an unchanged one ----------
  const keepCard = p.article("run_five@north");
  const keepJob = jobOf(keepCard);
  const threeJob = jobOf(p.article("run_three@north"));
  const fullJob = jobOf(p.article("run_full@north"));
  state.jobs.find((j) => j.id === "run_three").thread.push({ at: T(9), from: "Ann", kind: "note", text: "three-new" });
  state.jobs.find((j) => j.id === "run_full").draft = "Flyers moved to 6pm";
  state.jobs.find((j) => j.id === "run_bare").notes = "Bare now has notes";
  const n0 = p.calls.length;
  ok(p.fireIdle() > 0, "[live] a live tick is armed after the good load");
  await settle();
  const liveCalls = p.calls.slice(n0);
  ok(liveCalls.length > 0 && liveCalls.every((c) => allowed(c)), "[fetch] every live-tick call is on main's allowlist");
  ok(!state.posts.length && !p.writes.length, "[fetch] the live tick sends no POST and writes nothing");
  const three = p.article("run_three@north");
  ok(JSON.stringify((historyRows(three) || []).map((r) => r.quote)) === JSON.stringify(["one", "two", "three-new"]) && moreLines(three) === 1, "[live] a new thread row repaints History (last 3, now with the more-than-3 line)");
  ok(jobOf(three) !== threeJob, "[live] the changed job view was rebuilt");
  ok(partText(p.article("run_full@north"), "output") === "Flyers moved to 6pm" && jobOf(p.article("run_full@north")) !== fullJob, "[live] a changed draft repaints Output");
  ok(partText(p.article("run_bare@north"), "input") === "Bare now has notes" && labelsOf(p.article("run_bare@north")).join(",") === "Action,Drops", "[live] a card that gains notes gains Input and its label");
  const bareKids = p.article("run_bare@north").children;
  ok(bareKids.indexOf(jobOf(p.article("run_bare@north"))) === bareKids.length - 2 && bareKids[bareKids.length - 1].getAttribute("data-queue-desk") !== null, "[live] the new job view sits just above Show this desk");
  ok(p.article("run_five@north") === keepCard && jobOf(keepCard) === keepJob, "[live] an unchanged card keeps the same job view node");
  state.jobs.find((j) => j.id === "run_bare").notes = "";
  p.fireIdle(); await settle();
  ok(!!jobOf(p.article("run_bare@north")) && labelsOf(p.article("run_bare@north")).join(",") === "Action" && !partNamed(p.article("run_bare@north"), "input"), "[live] a card that loses its notes loses Input and its label; the owner's Action stays");

  // ---------- 4. no timeline helper on the page ----------
  const q = startPage(src, { token: "sess-jv", home: "north", answer: stubAnswer({ jobs: fixtures(), posts: [] }) });
  await settle();
  ok(!q.sandbox._bootError && q.articles().length === fixtures().length, "[no-timeline] the page boots and paints without AIACardTimeline");
  ok(q.articles().every((a) => !partNamed(a, "history") && labelsOf(a).indexOf("History") < 0 && moreLines(a) === 0), "[no-timeline] no History anywhere, no made-up rows");
  ok(partText(q.article("run_full@north"), "input") === WANT.run_full.input && partText(q.article("run_full@north"), "output") === WANT.run_full.output, "[no-timeline] Input and Output still show from their own fields");
  ok(partsOf(q.article("run_five@north")).map((x) => x.getAttribute("data-queue-part")).join(",") === "action", "[no-timeline] a card with only History shows only Action");

  // ---------- 4b. only the desk owner sees the job view ----------
  // The helper reads the same stored text as the owner (the server leaves notes, drafts and thread text
  // unmasked for a helper), so the screen hides it. The Running card must look exactly as it did before
  // this slice: its DOM equals the same card rendered with none of the stored text.
  const ser = (el) => el.tagName + "|" + el.className + "|" + JSON.stringify(el.attrs) + "|" + (el.children.length ? "" : String(el.text || "")) + "[" + el.children.map(ser).join(",") + "]";
  const bare = () => fixtures().map((f) => {
    const o = {}; ["id", "title", "slug", "desk", "workspace", "status", "awaiting", "offDesk", "decide", "needs", "next", "needLine"].forEach((k) => { if (f[k] !== undefined) o[k] = f[k]; });
    return o;
  });
  const runIds = Object.keys(WANT);
  for (const [who, role, extra] of [["helper", "member", {}], ["unlisted desk", "unlisted", {}], ["unknown role", "own", { unknown: true }]]) {
    const o = { token: "sess-jv", home: "north", timeline: timelineSrc };
    const mk = (jobs) => {
      const st2 = { jobs, posts: [] };
      const a = stubAnswer(st2, role);
      o.answer = extra.unknown ? (c) => (/\/api\/desks/.test(c.url) ? { status: 500, body: {} } : a(c)) : a;
      return startPage(src, Object.assign({}, o, extra.unknown ? { phone: [{ slug: "north", name: "North" }] } : {}));
    };
    const full = mk(fixtures());
    await settle();
    const stripped = mk(bare());
    await settle();
    ok(!full.sandbox._bootError && full.articles().length === fixtures().length, "[gate] " + who + ": the page paints every card");
    runIds.forEach((id) => {
      const card = full.article(id + "@north");
      const plain = stripped.article(id + "@north");
      ok(card && partsOf(card).length === 0 && labelsOf(card).length === 0 && !jobOf(card) && moreLines(card) === 0 && tapsOf(card).all.length === 0, "[gate] " + who + ": " + id + " shows none of Action, History, Input, Output, no labels, no taps");
      ok(card && plain && ser(card) === ser(plain), "[gate] " + who + ": " + id + " is the same card with or without its stored text (DOM equal)");
      ok(card && JSON.stringify(card.children.map((k) => k.tagName)) === JSON.stringify(["DIV", "P", "P", "P", "H3", "P", "BUTTON"]) && card.children[0].getAttribute("data-queue-idface") !== null && card.children.filter((k) => k.tagName === "DIV").length === 1 && card.children[card.children.length - 1].textContent === "Show this desk", "[gate] " + who + ": " + id + " keeps main's shape under the ID strip: strip, desk, status, state, title, next line, Show this desk");
    });
    const all = full.articles().map((a) => leafTexts(a).join("\n")).join("\n");
    ["Print 40 flyers", "Flyers are at the shop", HOSTILE_IN, "Sent off the desk", "Which venue?", "Desk AI wrote this draft", "Picked up at the shop", "Stored draft reply"].forEach((x) => ok(all.indexOf(x) < 0, "[gate] " + who + ": stored text " + JSON.stringify(x.slice(0, 24)) + " is not on the Queue"));
    const nd = full.article("need_draft@north");
    ok(nd && tapsOf(nd).all.length === 3 && !jobOf(nd), "[gate] " + who + ": the Needs-you card is unchanged");
    ok(full.calls.every((c) => allowed(c)) && !full.writes.length, "[gate] " + who + ": only allowlisted reads, no storage write");
  }
  // The owner on the same fixtures still sees all of it (the main group above), with the four parts in order.
  const ownFull = p.article("run_full@north");
  ok(JSON.stringify(partsOf(ownFull).map((x) => x.getAttribute("data-queue-part"))) === JSON.stringify(["action", "history", "input", "output"]) && partText(ownFull, "input") === WANT.run_full.input && partText(ownFull, "output") === "Flyers moved to 6pm", "[gate] the owner's run_full still shows Action, History, Input, Output with their text");

  // ---------- 5. the real server: names masked for a helper seat, stored rows unchanged ----------
  const srv = await realServer();
  const before = srv.mem();
  const savesBefore = srv.saves();
  HTML.length = 0;
  const r = startPage(src, { token: srv.token, home: "jv-a", answer: srv.answer, timeline: timelineSrc });
  await settle();
  ok(!r.sandbox._bootError, "[real] page booted on the real server");
  const ar = r.article("a_run@jv-a");
  const br = r.article("b_run@jv-b");
  ok(ar && partText(ar, "input") === "Owner notes on a_run" && partText(ar, "output") === "Owner draft on a_run", "[real] the owner's Running card shows its stored Input and Output (" + (ar ? partText(ar, "input") + " / " + partText(ar, "output") : "no card") + ")");
  ok(ar && (historyRows(ar) || []).some((x) => x.quote === "Sent off the desk. Confirm when it is done."), "[real] History carries the stored Yes note from the real read");
  const arText = ar ? leafTexts(ar).join("\n") : "";
  ok(arText.indexOf("LOG-LINE") < 0 && arText.indexOf("WHO-TAPPED-NAME") < 0 && arText.indexOf("PHOTO-URL") < 0, "[real] log, whoTapped and photo never show");
  const brText = br ? leafTexts(br).join("\n") : "";
  ok(br && !partsOf(br).length && !labelsOf(br).length && !jobOf(br) && tapsOf(br).all.length === 0, "[real] the helper seat's real Running card shows none of the four parts, no labels and no taps");
  ok(br && ["Cora", "Wants 40 flyers", "They will pick them up", "sent it to the printer"].every((x) => brText.indexOf(x) < 0), "[real] the helper's card never shows the notes, draft or thread text (the server's read leaves those unmasked), so no raw name reaches the screen (" + brText.split("\n").filter((l) => l.indexOf("Cora") >= 0).join(" | ") + ")");
  ok(r.calls.every((c) => allowed(c)) && !r.writes.length, "[real] only allowlisted reads and no storage write");
  ok(srv.mem() === before && srv.saves() === savesBefore, "[real] the store is not changed or saved");
  ok(!NETWORK.length, "[net] the server side made no network call");
}

// ---------- mutants: each must make the check fail ----------
// [name, kind, [[file, find, replace], ...]]. kind "drop" removes the code a group checks.
const Q = "queue-login.js";
const MUTANTS = [
  ["first 3 history rows instead of last 3", "mutant", [[Q, "rows: keep.slice(-3)", "rows: keep.slice(0, 3)"]]],
  ["history newest first", "mutant", [[Q, "rows: keep.slice(-3)", "rows: keep.slice(-3).reverse()"]]],
  ["history shows 4 rows", "mutant", [[Q, "rows: keep.slice(-3)", "rows: keep.slice(-4)"]]],
  ["history shows every row", "drop", [[Q, "rows: keep.slice(-3)", "rows: keep"]]],
  ["more-than-3 line dropped", "drop", [[Q, "if (p.history.more) jobLine(", "if (false) jobLine("]]],
  ["more-than-3 line on 3 rows", "mutant", [[Q, "more: keep.length > 3", "more: keep.length >= 3"]]],
  ["more-than-3 line always", "mutant", [[Q, "more: keep.length > 3", "more: true"]]],
  ["more line words changed", "mutant", [[Q, 'var HISTORY_MORE = "Showing the last 3. The rest are in History.";', 'var HISTORY_MORE = "Showing the last 3. See History for the rest.";']]],
  ["invented history row for a card that went out", "mutant", [[Q, "    return { rows: keep.slice(-3), more: keep.length > 3 };", "    if (j && j.status === \"out\") keep.push({ time: \"\", label: \"Went out\", quote: \"\" });\n    return { rows: keep.slice(-3), more: keep.length > 3 };"]]],
  ["history invented when the timeline helper is missing", "mutant", [[Q, "    if (!Array.isArray(rows)) rows = [];\n    var keep", "    if (!Array.isArray(rows) || !rows.length) rows = [{ at: new Date(0), label: \"Running\", quote: \"\" }];\n    var keep"]]],
  ["history row label rewritten", "mutant", [[Q, "keep.push({ time: jobTime(ev.at), label: ev.label,", "keep.push({ time: jobTime(ev.at), label: ev.label.replace(\"added a note\", \"wrote\"),"]]],
  ["history row time dropped", "mutant", [[Q, 'when.textContent = row.time + " · ";', 'when.textContent = "";']]],
  ["empty History still shows its label", "drop", [[Q, "if (h.rows.length) out.history = h;", "out.history = h;"]]],
  ["empty Input still shows its label", "drop", [[Q, '    if (p.input) jobLine(wrap.appendChild(jobPart("input", PART_INPUT)), "queue-part-text", p.input);', '    jobLine(wrap.appendChild(jobPart("input", PART_INPUT)), "queue-part-text", p.input);']]],
  ["empty Output still shows its label", "drop", [[Q, '    if (p.output) jobLine(wrap.appendChild(jobPart("output", PART_OUTPUT)), "queue-part-text", p.output);', '    jobLine(wrap.appendChild(jobPart("output", PART_OUTPUT)), "queue-part-text", p.output);']]],
  ["\"No input.\" placeholder", "mutant", [[Q, '    if (p.input) jobLine(wrap.appendChild(jobPart("input", PART_INPUT)), "queue-part-text", p.input);', '    jobLine(wrap.appendChild(jobPart("input", PART_INPUT)), "queue-part-text", p.input || "No input.");']]],
  ["\"Waiting for a result\" as Output", "mutant", [[Q, '    return firstText(j, [j.draft, ai, j.followNote, lastTalk(j, "rec")]);', '    return firstText(j, [j.draft, ai, j.followNote, lastTalk(j, "rec")]) || "Waiting for a result";']]],
  ["Input and Output swapped in order", "mutant", [[Q, '    if (p.input) jobLine(wrap.appendChild(jobPart("input", PART_INPUT)), "queue-part-text", p.input);\n    if (p.output) jobLine(wrap.appendChild(jobPart("output", PART_OUTPUT)), "queue-part-text", p.output);', '    if (p.output) jobLine(wrap.appendChild(jobPart("output", PART_OUTPUT)), "queue-part-text", p.output);\n    if (p.input) jobLine(wrap.appendChild(jobPart("input", PART_INPUT)), "queue-part-text", p.input);']]],
  ["History moved after Output", "mutant", [[Q, "      wrap.appendChild(hist);\n    }", "      wrap.lateHist = hist;\n    }"], [Q, "    return wrap;\n  }\n  function cardFor(", "    if (wrap.lateHist) wrap.appendChild(wrap.lateHist);\n    return wrap;\n  }\n  function cardFor("]]],
  ["label reverted to Input", "mutant", [[Q, 'var PART_INPUT = "Drops";', 'var PART_INPUT = "Input";']]],
  ["label words changed (Drops)", "mutant", [[Q, 'var PART_INPUT = "Drops";', 'var PART_INPUT = "Drop";']]],
  ["label words changed (History)", "mutant", [[Q, 'var PART_HISTORY = "History";', 'var PART_HISTORY = "Control center history";']]],
  ["Input from the title", "mutant", [[Q, "if (t && t !== title) return jobClip(t);", "if (t) return jobClip(t);"], [Q, '    return firstText(j, [j.notes, why, lastTalk(j, "ask")]);', '    return firstText(j, [j.notes, why, lastTalk(j, "ask"), j.title]);']]],
  ["\"Captured.\" shown as Input", "mutant", [[Q, 'if (why === "Captured." || why === "Captured") why = "";', ""]]],
  ["amount shown in Input", "mutant", [[Q, '    return firstText(j, [j.notes, why, lastTalk(j, "ask")]);', '    return firstText(j, [j.notes, why, lastTalk(j, "ask"), String(j.amount || "")]);']]],
  ["Input order: why before notes", "mutant", [[Q, "[j.notes, why, lastTalk(j, \"ask\")]", "[why, j.notes, lastTalk(j, \"ask\")]"]]],
  ["first ask instead of the last", "mutant", [[Q, "for (var i = rows.length - 1; i >= 0; i--) {\n      var r = rows[i];\n      if (r && r.kind === kind", "for (var i = 0; i < rows.length; i++) {\n      var r = rows[i];\n      if (r && r.kind === kind"]]],
  ["Output order: Desk AI draft before draft", "mutant", [[Q, "[j.draft, ai, j.followNote, lastTalk(j, \"rec\")]", "[ai, j.draft, j.followNote, lastTalk(j, \"rec\")]"]]],
  ["Output from dispatch.note", "mutant", [[Q, "      ask: j.ask,\n", "      ask: j.ask,\n      dispatch: j.dispatch,\n"], [Q, "[j.draft, ai, j.followNote, lastTalk(j, \"rec\")]", "[j.draft, ai, j.followNote, lastTalk(j, \"rec\"), j.dispatch && j.dispatch.note]"]]],
  ["Output from needLine", "mutant", [[Q, "[j.draft, ai, j.followNote, lastTalk(j, \"rec\")]", "[j.draft, ai, j.followNote, lastTalk(j, \"rec\"), j.needLine]"]]],
  ["mapCard keeps whoTapped", "mutant", [[Q, "      ask: j.ask,\n", "      ask: j.ask,\n      whoTapped: j.whoTapped,\n"]]],
  ["mapCard keeps photoUrl", "mutant", [[Q, "      ask: j.ask,\n", "      ask: j.ask,\n      photoUrl: j.photoUrl,\n"]]],
  ["mapCard drops thread (History from the real read)", "drop", [[Q, "      thread: keepTalk(j.thread, true),\n", ""]]],
  ["mapCard drops notes", "drop", [[Q, "      notes: keepStr(j.notes),\n", ""]]],
  ["object notes coerced to text", "mutant", [[Q, "  function keepStr(v) {\n    return typeof v === \"string\" ? v : \"\";", "  function keepStr(v) {\n    return v == null ? \"\" : typeof v === \"string\" ? v : JSON.stringify(v);"], [Q, "    return typeof v === \"string\" ? v.replace(/\\s+/g, \" \").trim() : \"\";", "    return String(v == null ? \"\" : typeof v === \"object\" ? JSON.stringify(v) : v).replace(/\\s+/g, \" \").trim();"]]],
  ["quote via innerHTML", "mutant", [[Q, "q.textContent = row.quote;", "q[\"inner\" + \"HTML\"] = row.quote;"]]],
  ["Input / Output text via innerHTML", "mutant", [[Q, "    p.className = cls;\n    p.textContent = text;", "    p.className = cls;\n    p[\"inner\" + \"HTML\"] = text;"]]],
  ["clip removed", "drop", [[Q, "    return t.length > 60 ? t.slice(0, 57).replace(/\\s+\\S*$/, \"\") + \"...\" : t;\n  }\n  function lastTalk", "    return t;\n  }\n  function lastTalk"]]],
  ["clip at 80", "mutant", [[Q, "    return t.length > 60 ? t.slice(0, 57).replace(/\\s+\\S*$/, \"\") + \"...\" : t;\n  }\n  function lastTalk", "    return t.length > 80 ? t.slice(0, 77).replace(/\\s+\\S*$/, \"\") + \"...\" : t;\n  }\n  function lastTalk"]]],
  ["job view on Needs-you cards", "mutant", [[Q, "    if (queueState(j) !== STATE_RUNNING) return out;\n", "    if (queueState(j) !== STATE_RUNNING && queueState(j) !== STATE_NEEDS) return out;\n"]]],
  ["job view on every card", "drop", [[Q, "    if (queueState(j) !== STATE_RUNNING) return out;\n", ""]]],
  ["job view not built", "drop", [[Q, "    var job = buildJob(j);\n    if (job) card.appendChild(job);\n", ""]]],
  ["live: cardMatches skips the job signature", "drop", [[Q, "    if ((job ? job.getAttribute(\"data-queue-job\") : \"\") !== jobSig(j)) return false;\n", ""]]],
  ["live: updateCard never repaints the job view", "drop", [[Q, "    if (oldJob && oldJob.getAttribute(\"data-queue-job\") !== wantJob) { el.removeChild(oldJob); oldJob = null; }", "    if (false) { el.removeChild(oldJob); oldJob = null; }"]]],
  ["live: updateCard rebuilds an unchanged job view", "mutant", [[Q, "    if (oldJob && oldJob.getAttribute(\"data-queue-job\") !== wantJob) { el.removeChild(oldJob); oldJob = null; }", "    if (oldJob) { el.removeChild(oldJob); oldJob = null; }"], [Q, "    if ((job ? job.getAttribute(\"data-queue-job\") : \"\") !== jobSig(j)) return false;\n", "    if (job) return false;\n"]]],
  ["job view fetches", "mutant", [[Q, "    var wrap = document.createElement(\"div\");\n    wrap.className = \"queue-job\";", "    try { fetch(\"/api/jobs?id=\" + encodeURIComponent(j.id), { headers: headersFor(cardDesk(j)) }); } catch (e) {}\n    var wrap = document.createElement(\"div\");\n    wrap.className = \"queue-job\";"]]],
  ["job view writes storage", "mutant", [[Q, "    var wrap = document.createElement(\"div\");\n    wrap.className = \"queue-job\";", "    try { localStorage.setItem(\"aia_job_seen\", String(j.id)); } catch (e) {}\n    var wrap = document.createElement(\"div\");\n    wrap.className = \"queue-job\";"]]],
  ["own gate dropped (a helper sees everything)", "drop", [[Q, "    if (!ownsDesk(cardDesk(j))) return out;\n", ""]]],
  ["own gate inverted", "mutant", [[Q, "    if (!ownsDesk(cardDesk(j))) return out;\n", "    if (ownsDesk(cardDesk(j))) return out;\n"]]],
  ["unknown role treated as owner", "mutant", [[Q, "return !!(row && row.own === true);", "return !row || row.own === true;"]]],
  ["a helper is treated as owner", "mutant", [[Q, "return !!(row && row.own === true);", "return !!row;"]]],
  ["gate hides only Input and Output (History leaks)", "mutant", [[Q, "    if (!ownsDesk(cardDesk(j))) return out;\n", "    if (!ownsDesk(cardDesk(j))) { var hx = jobHistory(j); if (hx.rows.length) out.history = hx; return out; }\n"]]],
  ["gate hides only History and Output (Input leaks)", "mutant", [[Q, "    if (!ownsDesk(cardDesk(j))) return out;\n", "    if (!ownsDesk(cardDesk(j))) { out.input = jobInput(j); return out; }\n"]]],
  ["gate hides only History and Input (Output leaks)", "mutant", [[Q, "    if (!ownsDesk(cardDesk(j))) return out;\n", "    if (!ownsDesk(cardDesk(j))) { out.output = jobOutput(j); return out; }\n"]]],
  ["gate checks the working desk, not the card's desk", "mutant", [[Q, "    if (!ownsDesk(cardDesk(j))) return out;\n", "    if (!ownsDesk(\"north\")) return out;\n"]]],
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aia-jv-mut-"));
  copy(root, dir);
  if (fs.existsSync(path.join(root, "node_modules"))) { try { fs.symlinkSync(fs.realpathSync(path.join(root, "node_modules")), path.join(dir, "node_modules")); } catch (e) {} }
  const run = () => {
    const h = fs.mkdtempSync(path.join(os.tmpdir(), "aia-jv-home-"));
    const r = spawnSync(process.execPath, [path.join(dir, "scripts/check-queue-job-view.js")], { cwd: dir, env: { PATH: process.env.PATH || "", HOME: h, TMPDIR: h }, encoding: "utf8", timeout: 120000 });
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
    if (failed) { console.error("check-queue-job-view: " + failed + " failed, " + passed + " ok"); process.exit(1); }
    console.log("check-queue-job-view: " + passed + " ok");
    process.exit(0);
  }).catch((e) => { console.error("FAIL crash " + (e && e.stack || e)); process.exit(1); });
}
