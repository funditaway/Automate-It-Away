#!/usr/bin/env node
require("./_env-guard");
// Stop on a Running card in the signed-in Queue (queue-login.js, screen only).
// - A Running card shows one Stop under "Action", first in its job view, only when the desk list says
//   this seat owns that desk. A helper seat, a desk the list does not name, or a phone-only desk list
//   (role unknown): no Stop and no "Action" label. Never Yes or Kill on a Running card.
// - Stop uses the same second-tap sheet ("Stop?", "Keep the card") with the Running line
//   "{title}. Stop closes this card. It can't take back anything already sent." and the same kill POST
//   (action, id, confirm true, whoTapped; X-Workspace = the card's desk). A Needs-you card keeps its
//   Yes, Stop, Kill row and its "{title}. Nothing goes out." line.
// - A refused Stop (403, 404, 409, no answer): one POST, no reread, "Nothing changed.", the card stays.
//   A good Stop rereads and the card leaves the Queue. No new request on load or on the live tick.
// The real api/jobs.js answers one group through a stubbed fetch. No network, no jsdom.
// Usage: node scripts/check-queue-job-stop.js            (the check)
//        node scripts/check-queue-job-stop.js --mutants  (each mutant must make the check fail)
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
  process.env.AIA_STORE_PATH = path.join(os.tmpdir(), "aia-queue-job-stop-" + Date.now() + "-" + process.pid + ".json");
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

const RUN_LINE = ". Stop closes this card. It can't take back anything already sent.";
const RUN = { status: "out", awaiting: "writeback", offDesk: true };
const T = (n) => new Date(Date.UTC(2026, 2, 1, 10, n, 0)).toISOString();
function stopCards() {
  const c = (id, desk, extra) => Object.assign({ id, title: "Card " + id, slug: desk, desk, workspace: desk, createdAt: T(0), from: "drop" }, extra);
  return [
    c("run_n", "north", Object.assign({}, RUN, { notes: "North notes", draft: "North draft" })),
    c("run_s", "south", Object.assign({}, RUN, { notes: "South notes" })),
    c("run_w", "west", Object.assign({}, RUN, { notes: "West notes" })),
    c("need_n", "north", { status: "waiting", decide: true, needs: [{ id: "yes" }, { id: "stop" }, { id: "kill" }], draft: "Needs-you draft" }),
    c("turns_n", "north", { status: "waiting", decide: true, needs: [{ id: "yes" }, { id: "stop" }, { id: "kill" }] })
  ];
}
const DESKS = [{ slug: "north", name: "North", yours: "own" }, { slug: "south", name: "South", yours: "member" }];
function stopAnswer(state) {
  return (c) => {
    if (/\/api\/desks/.test(c.url)) return state.mine || { status: 200, body: { ok: true, desks: DESKS } };
    if (c.method !== "GET") {
      state.posts.push(c);
      if (state.refuse) return state.refuse === "network" ? "network" : { status: state.refuse, body: { ok: false, error: "refused" } };
      const b = JSON.parse(c.body || "{}");
      const j = state.jobs.find((x) => x.id === b.id);
      if (j && b.action === "kill" && b.confirm === true) j.status = "killed";
      return { status: 200, body: { ok: true } };
    }
    state.reads += 1;
    if (/desks=all/.test(c.url)) return { status: 200, body: { ok: true, jobs: JSON.parse(JSON.stringify(state.jobs)) } };
    const ws = (c.url.match(/workspace=([^&]+)/) || [])[1];
    return { status: 200, body: { jobs: JSON.parse(JSON.stringify(state.jobs.filter((j) => !ws || j.slug === ws))) } };
  };
}
function sheetParts(p) {
  const sc = p.sheetCard();
  const h3 = sc.children.find((c) => c.tagName === "H3");
  const ps = sc.children.filter((c) => c.tagName === "P");
  const btns = []; walk(sc, (el) => { if (el.tagName === "BUTTON") btns.push(el); });
  return { h3: h3 ? h3.textContent : "", line: ps.map((x) => x.textContent).join("|"), btns };
}
function actionOk(card) {
  const parts = partsOf(card);
  const act = partNamed(card, "action");
  const t = tapsOf(card);
  return !!(act && parts[0] === act && labelsOf(card)[0] === "Action" && labelsOf(card).filter((l) => l === "Action").length === 1 &&
    t.stop.length === 1 && t.yes.length === 0 && t.kill.length === 0 && t.all.length === 1 && t.stop[0].parentNode && t.stop[0].parentNode.parentNode === act &&
    t.stop[0].textContent === "Stop" && !card.children.some((k) => k.getAttribute && k.getAttribute("data-queue-controls") !== null));
}
function noAction(card) {
  return !!card && tapsOf(card).all.length === 0 && labelsOf(card).indexOf("Action") < 0 && !partNamed(card, "action");
}

async function suite(src, liveSyncText, timelineSrc) {
  // ---------- 1. words and allowlist ----------
  const m = src.match(/^\s*var RUNNING_STOP = "([^"]*)";$/m);
  const sheetSay = 'say(p, queueState(j) === STATE_RUNNING ? "{}. Stop closes this card. It can\'t take back anything already sent." : "{}. Nothing goes out.", [j.title || ""]);';
  ok(m && m[1] === RUN_LINE && src.indexOf(sheetSay) >= 0 && ("{}" + m[1]) === "{}. Stop closes this card. It can't take back anything already sent.", "[words] the Stop sheet say() line is the Running line, and a Needs-you card keeps Nothing goes out");
  ok(/^\s*var PART_ACTION = "Action";$/m.test(src), "[words] the Action label is exactly \"Action\"");
  ok(src.indexOf('say(h, "Stop?");') >= 0 && src.indexOf('say(keep, "Keep the card");') >= 0 && src.indexOf('var NOTHING_CHANGED = "Nothing changed.";') >= 0, "[words] Stop?, Keep the card and Nothing changed. are reused as they are");
  const blk = allowBlock(liveSyncText);
  const sha = crypto.createHash("sha256").update(blk).digest("hex");
  ok(blk.length === ALLOW_BYTES && sha === ALLOW_SHA, "[allowlist] allowedLiveCall + liveCallFaults are main's bytes (" + blk.length + " bytes, " + sha.slice(0, 12) + ")");
  let allowed = null;
  try { const b = {}; vm.createContext(b); vm.runInContext(blk + "\nthis.allowedLiveCall = allowedLiveCall;", b); allowed = b.allowedLiveCall; } catch (e) { allowed = null; }
  ok(typeof allowed === "function", "[allowlist] main's allowedLiveCall loads");

  // ---------- 2. who sees Stop ----------
  HTML.length = 0;
  const st = { jobs: stopCards(), posts: [], reads: 0 };
  const p = startPage(src, { token: "sess-js", home: "east", local: { aia_pin: "4242" }, answer: stopAnswer(st), timeline: timelineSrc });
  await settle();
  ok(!p.sandbox._bootError, "[load] page booted");
  const rn = p.article("run_n@north");
  ok(rn && actionOk(rn), "[action] the owner's Running card has one Stop under Action, first in the job view, and no Yes or Kill");
  ok(rn && JSON.stringify(partsOf(rn).map((x) => x.getAttribute("data-queue-part"))) === JSON.stringify(["action", "history", "input", "output"]), "[order] Action, History, Input, Output (" + (rn ? partsOf(rn).map((x) => x.getAttribute("data-queue-part")).join(",") : "") + ")");
  ok(rn && tapsOf(rn).stop[0].getAttribute("data-queue-stop") === "run_n" && tapsOf(rn).stop[0].getAttribute("data-queue-on") === "north", "[action] Stop names this card and its desk");
  ok(noAction(p.article("run_s@south")), "[role] a helper seat's Running card has no Stop and no Action label");
  ok(noAction(p.article("run_w@west")), "[role] a Running card on a desk the list does not name (role unknown) has no Stop and no Action label");
  ok(p.articles().every((a) => tapsOf(a).yes.length === 0 || stateOf(a)[0].textContent === "Needs you"), "[action] no Yes on any card that is not Needs you");
  const nn = p.article("need_n@north");
  const nt = nn ? tapsOf(nn) : null;
  ok(nt && nt.yes.length === 1 && nt.stop.length === 1 && nt.kill.length === 1 && nt.all.every((b) => b.parentNode.parentNode === nn && b.parentNode.getAttribute("data-queue-controls") === "yes,stop,kill") && !labelsOf(nn).length && !jobOf(nn), "[needs-you] the Needs-you card keeps Yes, Stop, Kill in its own row, with no Action label or job view");
  ok(p.calls.every((c) => allowed(c)) && !st.posts.length && !p.writes.length, "[fetch] load: only allowlisted reads, no POST, no storage write");
  // Phone-only desk list (the desks read fails): role unknown, no Stop.
  const ph = startPage(src, { token: "sess-js", home: "north", phone: [{ slug: "north", name: "North" }], answer: stopAnswer({ jobs: stopCards(), posts: [], reads: 0, mine: { status: 500, body: {} } }) });
  await settle();
  const phn = ph.article("run_n@north");
  ok(phn && noAction(phn), "[role] a desk known only from the phone list (role unknown) shows no Stop on its Running card");
  ok(ph.article("need_n@north") && tapsOf(ph.article("need_n@north")).all.length === 3, "[needs-you] Needs-you taps are unchanged on the phone-list page");
  const so = startPage(src, { signedOut: true, answer: stopAnswer({ jobs: stopCards(), posts: [], reads: 0 }) });
  await settle();
  ok(so.articles().length === 0 && so.taps().length === 0, "[role] signed out: no cards and no Stop");

  // ---------- 3. the sheet ----------
  const sheet = p.sheet();
  p.click(tapsOf(rn).stop[0]); await settle();
  let sp = sheetParts(p);
  ok(!st.posts.length, "[sheet] the first Stop tap sends nothing");
  ok(sheet.classList.contains("on") && sp.h3 === "Stop?" && sp.line === "Card run_n" + RUN_LINE && sp.btns.length === 2 && sp.btns[0].textContent === "Stop" && sp.btns[1].textContent === "Keep the card", "[sheet] Running sheet: Stop? / \"Card run_n" + RUN_LINE + "\" / Stop / Keep the card (" + sp.h3 + " | " + sp.line + ")");
  ok(sp.line.indexOf("Nothing goes out") < 0, "[sheet] the Running sheet never says Nothing goes out.");
  p.clickOwn(sp.btns[1]); await settle();
  ok(!sheet.classList.contains("on") && !st.posts.length, "[sheet] Keep the card closes the sheet and sends nothing");
  p.click(tapsOf(p.article("need_n@north")).stop[0]); await settle();
  sp = sheetParts(p);
  ok(sp.line === "Card need_n. Nothing goes out." && !st.posts.length, "[sheet] the Needs-you sheet line is unchanged (" + sp.line + ")");
  p.clickOwn(sp.btns[1]); await settle();

  // ---------- 4. refused Stop: the card stays ----------
  for (const code of [403, 404, 409, "network"]) {
    const rs = { jobs: stopCards(), posts: [], reads: 0, refuse: code };
    const r = startPage(src, { token: "sess-js", home: "north", answer: stopAnswer(rs), timeline: timelineSrc });
    await settle();
    const card = r.article("run_n@north");
    if (!card || !tapsOf(card).stop[0]) { fail("[refused] " + code + ": the owner's Running card has Stop"); continue; }
    r.click(tapsOf(card).stop[0]); await settle();
    const go = sheetParts(r).btns.find((b) => b.textContent === "Stop");
    const reads0 = rs.reads;
    if (go) r.clickOwn(go);
    await settle();
    const after = r.article("run_n@north");
    const notes = []; walk(after, (el) => { if (el.getAttribute && el.getAttribute("data-queue-tap-note") !== null) notes.push(el.textContent); });
    const want = code === "network" ? "Could not reach AIA. Nothing changed." : "Nothing changed.";
    ok(rs.posts.length === 1 && rs.reads === reads0, "[refused] " + code + ": one POST and no reread");
    ok(after && notes.length === 1 && notes[0] === want && stateOf(after)[0].textContent === "Running" && actionOk(after), "[refused] " + code + ": the card stays Running with its Stop and says " + JSON.stringify(want));
  }

  // ---------- 5. good Stop: the same kill POST, then the card leaves ----------
  p.click(tapsOf(p.article("run_n@north")).stop[0]); await settle();
  const go = sheetParts(p).btns.find((b) => b.textContent === "Stop");
  const n0 = p.calls.length;
  if (go) p.clickOwn(go);
  await settle();
  const posts = st.posts.slice();
  const body = posts.length === 1 ? JSON.parse(posts[0].body || "{}") : {};
  ok(posts.length === 1 && posts[0].url === "/api/jobs" && posts[0].method === "POST", "[kill] the second tap sends one POST /api/jobs");
  ok(body.action === "kill" && body.id === "run_n" && body.confirm === true && body.whoTapped === "Ann" && Object.keys(body).sort().join(",") === "action,confirm,id,whoTapped", "[kill] the desk's kill body, exactly (" + JSON.stringify(body) + ")");
  ok(posts[0] && posts[0].headers["X-Workspace"] === "north" && posts[0].headers["X-Session"] === "sess-js" && !posts[0].headers["X-Pin"], "[kill] X-Workspace is the card's desk, the session rides along, no desk code for another desk");
  ok(!p.article("run_n@north"), "[leave] after a good Stop the reread drops the card from the Queue");
  ok(p.calls.slice(n0).filter((c) => c.method === "GET").length > 0 && p.calls.slice(n0).every((c) => c.method !== "GET" || allowed(c)), "[leave] the reread uses only allowlisted reads");
  ok(!sheet.classList.contains("on"), "[kill] the sheet closes");

  // ---------- 6. live: a card that goes Running gets one Stop under Action ----------
  const tn = st.jobs.find((j) => j.id === "turns_n");
  Object.assign(tn, RUN, { needs: [{ id: "open" }, { id: "done" }, { id: "handback" }], decide: false });
  p.fireIdle(); await settle();
  const tc = p.article("turns_n@north");
  ok(tc && stateOf(tc)[0].textContent === "Running" && actionOk(tc), "[live] a Needs-you card that goes Running loses Yes and Kill and gets one Stop under Action");
  const keepNode = jobOf(tc);
  p.fireIdle(); await settle();
  ok(jobOf(p.article("turns_n@north")) === keepNode && tapsOf(p.article("turns_n@north")).all.length === 1, "[live] an unchanged Running card keeps its job view and its one Stop");
  ok(p.calls.every((c) => c.method !== "GET" || allowed(c)) && !p.writes.length, "[fetch] live ticks: only allowlisted reads, no storage write");
  ok(HTML.length === 0, "[text] no HTML sinks (" + HTML.slice(0, 2).join("; ") + ")");

  // ---------- 7. the real server ----------
  const srv = await realServer();
  const money0 = JSON.stringify(srv.lib.mem.money || []);
  const r = startPage(src, { token: srv.token, home: "jv-a", answer: srv.answer, timeline: timelineSrc });
  await settle();
  const ar = r.article("a_run@jv-a");
  ok(ar && actionOk(ar), "[real] the owner's real Running card has one Stop under Action");
  ok(noAction(r.article("b_run@jv-b")), "[real] the helper seat's real Running card has no Stop");
  const jobsBefore = JSON.stringify(srv.lib.mem.jobs.filter((j) => j.id !== "a_run").map((j) => [j.id, j.status]));
  r.click(tapsOf(ar).stop[0]); await settle();
  ok(srv.lib.mem.jobs.find((j) => j.id === "a_run").status === "out", "[real] one tap: the real card is still out");
  const g = sheetParts(r).btns.find((b) => b.textContent === "Stop");
  if (g) r.clickOwn(g);
  await settle();
  ok(srv.lib.mem.jobs.find((j) => j.id === "a_run").status === "killed", "[real] the second tap stops the real card");
  ok(JSON.stringify(srv.lib.mem.jobs.filter((j) => j.id !== "a_run").map((j) => [j.id, j.status])) === jobsBefore && JSON.stringify(srv.lib.mem.money || []) === money0, "[real] no other card and no money row changed");
  ok(!r.article("a_run@jv-a") && r.articles().every((a) => tapsOf(a).yes.length === 0), "[real] the stopped card leaves the Queue; no Yes anywhere");
  ok(!NETWORK.length, "[net] the server side made no network call");
}

const Q = "queue-login.js";
const RB = 'return { yes: false, stop: ownsDesk(cardDesk(j)) && !!stopSheet(), kill: false };';
const MUTANTS = [
  ["Yes on a Running card", "mutant", [[Q, RB, RB.replace("yes: false", "yes: true")]]],
  ["Kill on a Running card", "mutant", [[Q, RB, RB.replace("kill: false", "kill: !!stopSheet()")]]],
  ["Stop for a seat that does not own the desk (own check in controlsFor and the job-view gate both gone)", "mutant", [[Q, RB, RB.replace("ownsDesk(cardDesk(j)) && ", "")], [Q, "    if (!ownsDesk(cardDesk(j))) return out;\n", ""]]],
  ["unknown role gets Stop", "mutant", [[Q, "return !!(row && row.own === true);", "return !row || row.own === true;"]]],
  ["role check dropped", "drop", [[Q, "return !!(row && row.own === true);", "return true;"]]],
  ["Running Stop dropped", "drop", [[Q, RB, 'return { yes: false, stop: false, kill: false };']]],
  ["Running gate reaches Needs-you cards", "mutant", [[Q, "!!cardDesk(j) && queueState(j) === STATE_RUNNING) {", "!!cardDesk(j) && (queueState(j) === STATE_RUNNING || queueState(j) === STATE_NEEDS)) {"]]],
  ["Running sheet says Nothing goes out.", "mutant", [[Q, 'say(p, queueState(j) === STATE_RUNNING ? "{}. Stop closes this card. It can\'t take back anything already sent." : "{}. Nothing goes out.", [j.title || ""]);', 'say(p, "{}. Nothing goes out.", [j.title || ""]);']]],
  ["Needs-you sheet uses the Running line", "mutant", [[Q, 'say(p, queueState(j) === STATE_RUNNING ? "{}. Stop closes this card. It can\'t take back anything already sent." : "{}. Nothing goes out.", [j.title || ""]);', 'say(p, "{}. Stop closes this card. It can\'t take back anything already sent.", [j.title || ""]);']]],
  ["Running line words changed", "mutant", [[Q, "var RUNNING_STOP = \". Stop closes this card. It can't take back anything already sent.\";", "var RUNNING_STOP = \". Stop closes this card.\";"]]],
  ["Stop fires kill on one tap", "mutant", [[Q, 'if (stopBtn) { queueStopAsk(stopBtn, "data-queue-stop"); return; }', 'if (stopBtn) { queueStopConfirm(safeCardId(stopBtn.getAttribute("data-queue-stop")), stopBtn.getAttribute("data-queue-on")); return; }']]],
  ["kill body gains a key", "mutant", [[Q, '{ action: "kill", id: id, confirm: true, whoTapped: tapName("owner") }', '{ action: "kill", id: id, confirm: true, whoTapped: tapName("owner"), reason: "Running" }']]],
  ["kill goes to the home desk", "mutant", [[Q, 'out = await postJob(desk, { action: "kill"', 'out = await postJob(slugify(localStorage.getItem("aia_ws") || ""), { action: "kill"']]],
  ["refused Stop rereads", "mutant", [[Q, 'whoTapped: tapName("owner") });\n    } finally {\n      queueTapping = false;\n    }\n    if (!tapOk(out)) { tapRefused(id, desk, out && out.status); return; }', 'whoTapped: tapName("owner") });\n    } finally {\n      queueTapping = false;\n    }\n    if (!tapOk(out)) { tapRefused(id, desk, out && out.status); await refreshCards(); return; }']]],
  ["good Stop does not reread (card stays)", "drop", [[Q, '    if (!tapOk(out)) { tapRefused(id, desk, out && out.status); return; }\n    await refreshCards();\n  }\n\n  function ensureCss', '    if (!tapOk(out)) { tapRefused(id, desk, out && out.status); return; }\n  }\n\n  function ensureCss']]],
  ["empty Action label for a helper (job-view gate also gone)", "mutant", [[Q, '    if (taps !== ",,") out.action = taps;', '    out.action = taps;'], [Q, "    if (!ownsDesk(cardDesk(j))) return out;\n", ""]]],
  ["Action after History", "mutant", [[Q, "      wrap.appendChild(act);\n    }", "      wrap.lateAct = act;\n    }"], [Q, "    return wrap;\n  }\n  function cardFor(", "    if (wrap.lateAct) wrap.appendChild(wrap.lateAct);\n    return wrap;\n  }\n  function cardFor("]]],
  ["Action label words changed", "mutant", [[Q, 'var PART_ACTION = "Action";', 'var PART_ACTION = "Actions";']]],
  ["Running taps also in the card's own row", "mutant", [[Q, "var taps = queueState(j) === STATE_RUNNING ? null : buildControls(j);", "var taps = buildControls(j);"]]],
  ["live: Running card regains a loose taps row", "mutant", [[Q, 'if (!oldTaps && nextEl && rowSig(j) !== ",,") {', "if (!oldTaps && nextEl && controlsSig(j) !== \",,\") {"], [Q, "    var wantTaps = rowSig(j);", "    var wantTaps = controlsSig(j);"]]],
  ["Stop on Running fetches on paint", "mutant", [[Q, '      var act = jobPart("action", PART_ACTION);', '      try { fetch("/api/jobs?id=" + encodeURIComponent(j.id), { headers: headersFor(cardDesk(j)) }); } catch (e) {}\n      var act = jobPart("action", PART_ACTION);']]]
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aia-js-mut-"));
  copy(root, dir);
  if (fs.existsSync(path.join(root, "node_modules"))) { try { fs.symlinkSync(fs.realpathSync(path.join(root, "node_modules")), path.join(dir, "node_modules")); } catch (e) {} }
  const run = () => {
    const h = fs.mkdtempSync(path.join(os.tmpdir(), "aia-js-home-"));
    const r = spawnSync(process.execPath, [path.join(dir, "scripts/check-queue-job-stop.js")], { cwd: dir, env: { PATH: process.env.PATH || "", HOME: h, TMPDIR: h }, encoding: "utf8", timeout: 120000 });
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
    if (failed) { console.error("check-queue-job-stop: " + failed + " failed, " + passed + " ok"); process.exit(1); }
    console.log("check-queue-job-stop: " + passed + " ok");
    process.exit(0);
  }).catch((e) => { console.error("FAIL crash " + (e && e.stack || e)); process.exit(1); });
}
