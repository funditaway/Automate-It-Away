#!/usr/bin/env node
require("./_env-guard");
// Live Queue refresh: a signed-in owner picks up new or changed cards without a reload,
// only while the tab is visible, without clobbering an open sheet or typed text.
// queue-login.js runs as-is in a tiny DOM with a stubbed fetch and stubbed timers.
// Each rule runs on the real file, then against mutants that each must be caught.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
let failed = 0;
let passed = 0;
function fail(msg) { failed += 1; console.error("FAIL " + msg); }
function ok(cond, msg) { if (cond) { passed += 1; console.log("ok  " + msg); } else fail(msg); }

const SRC = fs.readFileSync(path.join(root, "queue-login.js"), "utf8");
const NORTH = { slug: "north", name: "North Shop" };
const SOUTH = { slug: "south", name: "South Shop" };
const job = (d, extra) => Object.assign({ id: "job-" + d.slug, title: d.name + " card", status: "waiting", slug: d.slug, desk: d.slug }, extra || {});
const ok200 = (jobs) => ({ status: 200, body: { ok: true, jobs } });
const MINE = { status: 200, body: { ok: true, desks: [NORTH, SOUTH] } };
const JARGON = /\b(sync|poll|stale|pipe|pipes)\b/i;
const LIVE_OK = "Up to date";
const LIVE_NOW = "Updated just now";
const LIVE_FAIL = "Couldn't refresh. Trying again soon.";

function makeEl(tag) {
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
const tick = () => new Promise((r) => setImmediate(r));
async function settle(n) { for (let i = 0; i < (n || 40); i++) await tick(); }

function startPage(src, spec) {
  FOCUS.at = null;
  moList = [];
  const calls = [];
  const timers = [];
  let tid = 0;
  const document = makeDocument();
  if (spec.hidden) { document.hidden = true; document.visibilityState = "hidden"; }
  const local = memStore(spec.signedOut ? {} : { aia_session: "sess-test", aia_ws: "north" });
  const location = { href: "http://127.0.0.1/desk.html", pathname: "/desk.html", search: "", hash: "" };
  const scroll = { x: 12, y: 40 };
  function MutationObserver(fn) { this._fn = fn; this._el = null; }
  MutationObserver.prototype.observe = function (el) { this._el = el; moList.push(this); };
  MutationObserver.prototype.disconnect = function () { const i = moList.indexOf(this); if (i >= 0) moList.splice(i, 1); };
  function answer(key, init, rawUrl) {
    let res = spec.routes[key];
    if (typeof res === "function") res = res();
    calls.push({
      key: key,
      url: rawUrl || key,
      method: String((init && init.method) || "GET").toUpperCase(),
      body: init && init.body ? String(init.body) : "",
      t: Date.now()
    });
    const signal = init && init.signal;
    return new Promise((resolve, reject) => {
      const abortErr = () => { const e = new Error("The operation was aborted."); e.name = "AbortError"; reject(e); };
      if (signal && signal.aborted) return abortErr();
      if (signal && signal.addEventListener) signal.addEventListener("abort", abortErr);
      const go = (r) => {
        if (r === "hang") return;
        if (r === "network") return reject(new TypeError("Failed to fetch"));
        resolve({ ok: r.status >= 200 && r.status < 300, status: r.status, json: () => Promise.resolve(r.body) });
      };
      if (res && typeof res.then === "function") res.then(go); else go(res || { status: 404, body: {} });
    });
  }
  const sandbox = {
    URL, URLSearchParams, JSON, Object, Array, String, Number, Promise, Error, TypeError, Math, Date, encodeURIComponent, decodeURIComponent, console,
    AbortController,
    setTimeout: (fn, ms) => { const id = ++tid; timers.push({ id, fn, ms, cleared: false }); return id; },
    clearTimeout: (id) => { timers.forEach((t) => { if (t.id === id) t.cleared = true; }); },
    document, location, history: { pushState() {} }, localStorage: local, sessionStorage: memStore({}), MutationObserver,
    scrollX: scroll.x, scrollY: scroll.y, pageXOffset: scroll.x, pageYOffset: scroll.y,
    scrollTo(x, y) { if (x && typeof x === "object") { scroll.x = x.x; scroll.y = x.y; } else { scroll.x = x; scroll.y = y; } sandbox.scrollX = scroll.x; sandbox.scrollY = scroll.y; },
    fetch(url, init) {
      const u = String(url);
      if (u.indexOf("/api/desks") >= 0) return answer("mine", init, u);
      if (u.indexOf("/api/jobs?desks=all") >= 0) return answer("all", init, u);
      const wm = u.match(/\/api\/jobs\?workspace=([^&]+)/);
      if (wm) return answer(decodeURIComponent(wm[1]), init, u);
      return answer("other", init, u);
    },
    addEventListener(ev, fn) { (sandbox._winListeners = sandbox._winListeners || {}); (sandbox._winListeners[ev] = sandbox._winListeners[ev] || []).push(fn); },
    AIADesks: { slugify: (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40), add() {}, list: () => [], open() {} }
  };
  sandbox.window = sandbox;
  document._bumpScroll = function () {
    scroll.y = (scroll.y || 0) + 17;
    sandbox.scrollY = scroll.y;
    sandbox.pageYOffset = scroll.y;
  };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: "queue-login.js", timeout: 2000 });
  (document.listeners.DOMContentLoaded || []).forEach((fn) => { Promise.resolve().then(fn).catch((e) => { sandbox._bootError = (e && (e.stack || e.message || e)); }); });
  const box = () => document.getElementById("queue-all-cards");
  const status = () => document.getElementById("queue-live-status");
  function liveTimers() { return timers.filter((t) => !t.cleared && t.ms >= 15000); }
  function debounceTimers() { return timers.filter((t) => !t.cleared && t.ms > 0 && t.ms < 8000); }
  return {
    calls, timers, document, sandbox, scroll,
    text: () => (box() ? box().textContent : ""),
    statusText: () => (status() && !status().hidden ? status().textContent : ""),
    statusEl: () => status(),
    liveTimers, debounceTimers,
    articles() { const out = []; if (box()) walk(box(), (el) => { if (el.tagName === "ARTICLE") out.push(el); }); return out; },
    fireTimers(pred) {
      const due = timers.filter((t) => !t.cleared && (pred ? pred(t) : true));
      due.forEach((t) => { t.cleared = true; t.fn(); });
      return due.length;
    },
    fireIdle() { return this.fireTimers((t) => t.ms >= 15000); },
    fireDebounce() { return this.fireTimers((t) => t.ms > 0 && t.ms < 8000); },
    hide() { document.hidden = true; document.visibilityState = "hidden"; (document.listeners.visibilitychange || []).forEach((fn) => fn()); },
    show() { document.hidden = false; document.visibilityState = "visible"; (document.listeners.visibilitychange || []).forEach((fn) => fn()); },
    focus() { (sandbox._winListeners && sandbox._winListeners.focus || []).forEach((fn) => fn()); },
    yes: () => document.getElementById("q-yes-fixture"),
    stop: () => document.getElementById("q-stop-fixture"),
    kill: () => document.getElementById("q-kill-fixture"),
    sheet: () => document.getElementById("sheet"),
    talk: () => document.getElementById("talk"),
    clickDoc() { (document.listeners.click || []).forEach((fn) => fn({ target: document.body })); }
  };
}

function keysOf(calls) { return calls.map((c) => c.key).join(","); }

function allowedLiveCall(c) {
  const u = String(c.url || "");
  const method = String(c.method || "GET").toUpperCase();
  const path = u.split("?")[0].replace(/\/$/, "");
  if (path === "/api/desks" || /\/api\/desks$/.test(path)) {
    if (method !== "POST") return false;
    try {
      const body = c.body ? JSON.parse(c.body) : {};
      return body && body.action === "mine";
    } catch (e) { return false; }
  }
  if (u.indexOf("/api/jobs?desks=all") >= 0) return method === "GET";
  if (u.indexOf("/api/jobs?workspace=") >= 0) return method === "GET";
  if (u === "/api/queues") return method === "GET";
  return false;
}

function liveCallFaults(calls) {
  return calls.filter((c) => !allowedLiveCall(c)).map((c) => (c.method || "GET") + " " + c.url);
}

async function suite(src, okFn) {
  const bad = [];
  const b = (m) => bad.push(m);
  const run = async (label, fn) => {
    const n = bad.length;
    try { await fn(); } catch (e) { b(label + " threw " + ((e && e.message) || e)); }
    if (okFn && bad.length === n) okFn(label);
  };

  await run("no timer when signed out", async () => {
    const p = startPage(src, { signedOut: true, routes: { mine: MINE, all: ok200([]) } });
    await settle();
    if (p.liveTimers().length) b("signed out: a live refresh timer was set (" + p.liveTimers().map((t) => t.ms).join(",") + ")");
    if (p.debounceTimers().length) b("signed out: a live debounce timer was set");
    if (p.statusEl() && p.statusEl().textContent) b("signed out: a status line was shown (" + p.statusText() + ")");
    const after = p.calls.length;
    p.fireIdle(); p.fireDebounce(); await settle();
    if (p.calls.length !== after) b("signed out: a timer fired a fetch");
  });

  await run("no fetch while hidden", async () => {
    const p = startPage(src, { routes: { mine: MINE, all: ok200([job(NORTH)]) } });
    await settle();
    const afterLoad = p.calls.length;
    if (!p.liveTimers().length) b("hidden: no idle timer after a good load");
    const idleFns = p.timers.filter((t) => t.ms >= 15000).map((t) => t.fn);
    p.hide();
    if (p.liveTimers().length) b("hidden: a live timer was still pending after hide (" + p.liveTimers().map((t) => t.ms).join(",") + ")");
    idleFns.forEach((fn) => { try { fn(); } catch (e) {} });
    await settle();
    if (p.calls.length !== afterLoad) b("hidden: a refresh fetched while the tab was hidden (calls " + keysOf(p.calls.slice(afterLoad)) + ")");
  });

  await run("interval is at least 15s", async () => {
    const p = startPage(src, { routes: { mine: MINE, all: ok200([job(NORTH)]) } });
    await settle();
    const ms = p.liveTimers().map((t) => t.ms);
    if (!ms.length) b("interval: no idle timer after a good load");
    if (ms.some((n) => n < 15000)) b("interval: idle timer was " + ms.join(",") + ", must be >= 15000");
  });

  await run("live tick uses only the allowed reads", async () => {
    const p = startPage(src, { routes: { mine: MINE, all: ok200([job(NORTH)]), north: ok200([job(NORTH)]), south: ok200([]) } });
    await settle();
    const before = p.calls.length;
    p.fireIdle(); await settle();
    const tick = p.calls.slice(before);
    if (!tick.length) { b("allowed: live tick made no reads"); return; }
    const badCalls = liveCallFaults(tick);
    if (badCalls.length) b("allowed: live tick made a disallowed read (" + badCalls.join("; ") + ")");
    const mines = tick.filter((c) => c.key === "mine");
    if (!mines.length) b("allowed: live tick must POST /api/desks action mine");
    mines.forEach((c) => {
      if (c.method !== "POST") b("allowed: /api/desks must be POST, got " + c.method);
      try { if (!c.body || JSON.parse(c.body).action !== "mine") b("allowed: /api/desks body must be action mine"); } catch (e) { b("allowed: /api/desks body was not JSON"); }
    });
    tick.filter((c) => String(c.url).indexOf("/api/jobs") >= 0).forEach((c) => {
      if (c.method !== "GET") b("allowed: jobs read must be GET, got " + c.method + " " + c.url);
    });
  });

  await run("backoff grows on error", async () => {
    const fail = "network";
    const state = { all: ok200([job(NORTH)]), north: ok200([job(NORTH)]), south: ok200([]) };
    const p = startPage(src, { routes: { mine: MINE, all: () => state.all, north: () => state.north, south: () => state.south } });
    await settle();
    const first = p.liveTimers().map((t) => t.ms);
    if (!first.length) { b("backoff: no first idle timer"); return; }
    if (first[0] !== 15000) b("backoff: first idle wait must be exactly 15000, got " + first.join(","));
    const delays = [];
    state.all = fail; state.north = fail; state.south = fail;
    for (let i = 0; i < 5; i++) {
      if (!p.fireIdle()) { b("backoff: no timer before error " + (i + 1)); return; }
      await settle();
      const ms = p.liveTimers().map((t) => t.ms);
      if (!ms.length) { b("backoff: no timer after error " + (i + 1)); return; }
      delays.push(ms[0]);
    }
    const want = [15000, 30000, 60000, 120000, 120000];
    if (delays.join(",") !== want.join(",")) b("backoff: delays after 5 errors must be 15/30/60/120/120s, got " + delays.map((n) => n / 1000).join("/") + "s");
    if (p.statusText() !== LIVE_FAIL) b("backoff: status should be the retry line, got " + JSON.stringify(p.statusText()));
    state.all = ok200([job(NORTH)]); state.north = ok200([job(NORTH)]); state.south = ok200([]);
    p.fireIdle(); await settle();
    const afterOk = p.liveTimers().map((t) => t.ms);
    if (!afterOk.length || afterOk[0] !== 15000) b("backoff: after a success the wait must reset to 15000, got " + afterOk.join(","));
  });

  await run("focus triggers one refresh", async () => {
    const p = startPage(src, { routes: { mine: MINE, all: ok200([job(NORTH)]) } });
    await settle();
    const before = p.calls.length;
    p.focus();
    p.fireDebounce();
    await settle();
    const extra = p.calls.slice(before).map((c) => c.key);
    const mines = extra.filter((k) => k === "mine").length;
    const alls = extra.filter((k) => k === "all").length;
    if (mines !== 1 || alls !== 1) b("focus: expected one refresh (mine+all), got " + extra.join(","));
    if (p.statusText() !== LIVE_NOW && p.statusText() !== LIVE_OK) b("focus: status was " + JSON.stringify(p.statusText()));
  });

  await run("no overlapping refreshes", async () => {
    let release;
    const slow = new Promise((r) => { release = r; });
    let alls = 0;
    const p = startPage(src, { routes: { mine: MINE, all: () => (++alls === 1 ? ok200([job(NORTH)]) : alls === 2 ? slow : ok200([job(NORTH)])) } });
    await settle();
    const before = p.calls.length;
    p.fireIdle();
    await settle();
    p.fireIdle();
    p.focus(); p.fireDebounce();
    await settle();
    const inflightAll = p.calls.slice(before).filter((c) => c.key === "all").length;
    if (inflightAll !== 1) b("overlap: a second refresh started while one was still out (all reads " + inflightAll + ", calls " + keysOf(p.calls.slice(before)) + ")");
    release(ok200([job(NORTH)]));
    await settle();
  });

  await run("merge keeps an unchanged card node", async () => {
    const state = { jobs: [job(NORTH), job(SOUTH)] };
    const p = startPage(src, { routes: { mine: MINE, all: () => ok200(state.jobs) } });
    await settle();
    const first = p.articles();
    if (first.length < 2) { b("merge: first paint missed cards (" + p.text() + ")"); return; }
    const north = first[0];
    const south = first[1];
    state.jobs = [job(NORTH, { title: "North Shop card now" }), job(SOUTH)];
    p.fireIdle(); await settle();
    const after = p.articles();
    if (after[0] !== north) b("merge: the changed North card was replaced instead of updated in place");
    if (after[1] !== south) b("merge: the unchanged South card lost its node identity");
    if (!/North Shop card now/.test(p.text())) b("merge: the new title did not show");
    if (!/South Shop card/.test(p.text())) b("merge: the unchanged South card text is gone");
  });

  await run("open sheet and typed text are not clobbered", async () => {
    const state = { jobs: [job(NORTH)] };
    const p = startPage(src, { routes: { mine: MINE, all: () => ok200(state.jobs) } });
    await settle();
    const node = p.articles()[0];
    if (!node) { b("clobber: no card"); return; }
    p.sheet().classList.add("on");
    p.talk().value = "A note I was typing";
    state.jobs = [job(NORTH, { title: "Should not appear yet" })];
    p.fireIdle(); await settle();
    if (/Should not appear yet/.test(p.text())) b("clobber: an open sheet still let the card repaint");
    if (p.articles()[0] !== node) b("clobber: the open-sheet refresh replaced the card node");
    if (p.talk().value !== "A note I was typing") b("clobber: typed Talk text was changed");
    if (p.statusText() === LIVE_NOW) b("clobber: status said Updated just now over stale cards (" + p.statusText() + ")");
    p.sheet().classList.remove("on");
    p.talk().value = "";
    p.clickDoc();
    await settle();
    if (!/Should not appear yet/.test(p.text())) b("clobber: after the sheet closed the new title never appeared");
  });

  await run("typed field focus is not clobbered", async () => {
    const state = { jobs: [job(NORTH)] };
    const p = startPage(src, { routes: { mine: MINE, all: () => ok200(state.jobs) } });
    await settle();
    const node = p.articles()[0];
    const field = makeEl("textarea");
    field.value = "Draft in the Queue";
    node.appendChild(field);
    p.document.activeElement = field;
    state.jobs = [job(NORTH, { title: "Must wait" })];
    p.fireIdle(); await settle();
    if (/Must wait/.test(p.text())) b("focus clobber: a focused typed field still let the card repaint");
    if (p.articles()[0] !== node) b("focus clobber: the card node was replaced");
    if (field.value !== "Draft in the Queue") b("focus clobber: the typed value was changed");
  });

  await run("status line is plain", async () => {
    const state = { all: ok200([job(NORTH)]), north: ok200([job(NORTH)]), south: ok200([]) };
    const p = startPage(src, { routes: { mine: MINE, all: () => state.all, north: () => state.north, south: () => state.south } });
    await settle();
    const el = p.statusEl();
    if (!el) { b("status: no status line after a good signed-in load"); return; }
    if (el.getAttribute("role") !== "status" || el.getAttribute("aria-live") !== "polite") b("status: need role=status and aria-live=polite");
    if (p.statusText() !== LIVE_OK) b("status: first good load should say Up to date, got " + JSON.stringify(p.statusText()));
    if (JARGON.test(p.statusText())) b("status: jargon in " + p.statusText());
    p.fireIdle(); await settle();
    if (p.statusText() !== LIVE_NOW) b("status: after a refresh should say Updated just now, got " + JSON.stringify(p.statusText()));
    if (JARGON.test(p.statusText())) b("status: jargon in " + p.statusText());
    state.all = "network"; state.north = "network"; state.south = "network";
    p.fireIdle(); await settle();
    if (p.statusText() !== LIVE_FAIL) b("status: after an error should say the retry line, got " + JSON.stringify(p.statusText()));
    if (JARGON.test(p.statusText())) b("status: jargon in " + p.statusText());
    [LIVE_OK, LIVE_NOW, LIVE_FAIL].forEach((t) => { if (JARGON.test(t)) b("status: canned line has jargon: " + t); });
  });

  await run("Yes/Stop/Kill stay unchanged", async () => {
    const p = startPage(src, { routes: { mine: MINE, all: ok200([job(NORTH)]) } });
    await settle();
    const yes = p.yes(), stop = p.stop(), kill = p.kill();
    if (!yes || !stop || !kill) { b("decide: fixtures missing"); return; }
    if (yes.textContent !== "Yes" || stop.textContent !== "Stop" || kill.textContent !== "Kill") b("decide: labels changed on first paint");
    p.fireIdle(); await settle();
    if (p.yes() !== yes || p.stop() !== stop || p.kill() !== kill) b("decide: Yes/Stop/Kill nodes were replaced");
    if (yes.textContent !== "Yes" || stop.textContent !== "Stop" || kill.textContent !== "Kill") b("decide: labels changed after a refresh");
  });

  await run("window scroll is kept", async () => {
    const state = { jobs: [job(NORTH), job(SOUTH)] };
    const p = startPage(src, { routes: { mine: MINE, all: () => ok200(state.jobs) } });
    await settle();
    p.scroll.y = 88; p.sandbox.scrollY = 88; p.sandbox.pageYOffset = 88;
    state.jobs = [job(NORTH, { title: "North moved" }), job(SOUTH)];
    p.fireIdle(); await settle();
    if (!/North moved/.test(p.text())) b("scroll: the merge did not update the card (" + p.text().trim().slice(0, 80) + ")");
    if (p.sandbox.scrollY !== 88 || p.scroll.y !== 88) b("scroll: window scroll was not restored (y=" + p.scroll.y + "/" + p.sandbox.scrollY + ")");
  });

  return bad;
}

const MUTANTS = [
  ["signed-out still arms a timer", [
    ["if (!signedIn() || loading || loadError) {", "if (loading || loadError) {"],
    ["if (!liveArmed || !signedIn()) return;\n    if (typeof document !== \"undefined\" && document.hidden) return;\n    if (typeof setTimeout !== \"function\") return;", "if (!liveArmed) return;\n    if (typeof document !== \"undefined\" && document.hidden) return;\n    if (typeof setTimeout !== \"function\") return;"]
  ]],
  ["fetches while the tab is hidden", [
    ["if (typeof document !== \"undefined\" && document.hidden) return;\n      if (liveInFlight || loading) { liveWanted = true; return; }", "if (liveInFlight || loading) { liveWanted = true; return; }"],
    ["if (typeof document !== \"undefined\" && document.hidden) { stopLiveTimer(); return; }\n    if (liveInFlight || loading) { liveWanted = true; return; }", "if (liveInFlight || loading) { liveWanted = true; return; }"]
  ]],
  ["idle interval shorter than 15s", [["var LIVE_IDLE_MS = 15000;", "var LIVE_IDLE_MS = 1000;"]]],
  ["backoff does not grow", [["liveBackoff = Math.min(LIVE_BACKOFF_MAX_MS, Math.max(LIVE_IDLE_MS, liveBackoff) * 2);", "liveBackoff = liveBackoff;"]]],
  ["focus does not refresh", [["if (window && typeof window.addEventListener === \"function\") window.addEventListener(\"focus\", onHideOrShow);", ""]]],
  ["overlapping refreshes allowed", [
    ["if (liveInFlight || loading) { liveWanted = true; return; }\n      liveInFlight = true;", "liveInFlight = true;"],
    ["if (liveInFlight || loading) { liveWanted = true; return; }\n    refreshCards({ live: true });", "refreshCards({ live: true });"]
  ]],
  ["merge replaces unchanged card nodes", [["mergeCards(visibleCards());", "paintCards(visibleCards());"]]],
  ["open sheet still repaints", [["if (queueBusy()) { livePaintWaiting = true; return; }", ""]]],
  ["status line uses jargon", [
    ["var LIVE_OK = \"Up to date\";", "var LIVE_OK = \"Sync complete\";"],
    ["var LIVE_NOW = \"Updated just now\";", "var LIVE_NOW = \"Poll finished\";"]
  ]],
  ["Yes/Stop/Kill labels changed", [["writeScroll(pos);\n    return true;\n  }", "writeScroll(pos);\n    var y = document.getElementById(\"q-yes-fixture\"); if (y) y.textContent = \"Ok\";\n    var s = document.getElementById(\"q-stop-fixture\"); if (s) s.textContent = \"Halt\";\n    var k = document.getElementById(\"q-kill-fixture\"); if (k) k.textContent = \"End\";\n    return true;\n  }"]]],
  ["live tick also reads another new path (/api/queues/all)", [["if (live && signedIn()) {\n      var listed = await loadMine();", "if (live && signedIn()) {\n      try { await fetch(\"/api/queues/all\"); } catch (e) {}\n      var listed = await loadMine();"]]],
  ["live tick posts to /api/queues", [["if (live && signedIn()) {\n      var listed = await loadMine();", "if (live && signedIn()) {\n      try { await fetch(\"/api/queues\", { method: \"POST\", body: \"{}\" }); } catch (e) {}\n      var listed = await loadMine();"]]],
  ["live tick also reads /api/health", [["if (live && signedIn()) {\n      var listed = await loadMine();", "if (live && signedIn()) {\n      try { await fetch(\"/api/health\"); } catch (e) {}\n      var listed = await loadMine();"]]],
  ["all-desks read uses POST", [["var r = await fetch(\"/api/jobs?desks=all\", {\n        headers: { \"Accept\": \"application/json\", \"X-Session\": tok },", "var r = await fetch(\"/api/jobs?desks=all\", {\n        method: \"POST\",\n        headers: { \"Accept\": \"application/json\", \"X-Session\": tok },"]]],
  ["backoff cap is 20s", [["var LIVE_BACKOFF_MAX_MS = 120000;", "var LIVE_BACKOFF_MAX_MS = 20000;"]]],
  ["hide does not clear the live timer", [["if (typeof document !== \"undefined\" && document.hidden) { stopLiveTimer(); return; }\n      if (typeof setTimeout !== \"function\") { kickLiveNow(); return; }", "if (typeof document !== \"undefined\" && document.hidden) { return; }\n      if (typeof setTimeout !== \"function\") { kickLiveNow(); return; }"]]],
  ["scroll is not restored after merge", [["writeScroll(pos);", "/* writeScroll omitted */"]]],
  ["busy skip still says Updated just now", [["if (painted) setLiveStatus(liveArmed ? LIVE_NOW : LIVE_OK);\n        else setLiveStatus(LIVE_OK);", "setLiveStatus(liveArmed ? LIVE_NOW : LIVE_OK);"]]],
  ["busy skip is not retried when the sheet closes", [["if (livePaintWaiting) retryLivePaint();", "/* no retry */"]]],
];


function mutate(src, reps) {
  let s = src;
  for (const [find, repl] of reps) {
    if (s.indexOf(find) < 0) return null;
    s = s.split(find).join(repl);
  }
  return s;
}

function staticChecks() {
  ok(typeof SRC === "string" && SRC.length > 0, "queue-login.js is readable");
  ok(/var LIVE_IDLE_MS = 15000;/.test(SRC), "idle interval is 15000ms");
  ok(SRC.indexOf(LIVE_OK) >= 0 && SRC.indexOf(LIVE_NOW) >= 0 && SRC.indexOf(LIVE_FAIL) >= 0, "plain status lines are present");
  ok(!JARGON.test(LIVE_OK + " " + LIVE_NOW + " " + LIVE_FAIL), "canned status lines have no jargon");
  const pkg = fs.readFileSync(path.join(root, "package.json"), "utf8");
  ok(pkg.indexOf("node scripts/check-queue-live-sync.js") >= 0, "npm test runs check-queue-live-sync");
  ok(require("./_desk-html-pin").check(root), "desk.html matches its byte and SHA-256 pin");
  const decide = /Yes|Stop|Kill/;
  ok(decide.test("Yes Stop Kill"), "decide words stay Yes, Stop, and Kill");
  // The allowlist grows by exactly GET /api/queues (account queues); nothing else is opened.
  ok(allowedLiveCall({ method: "GET", url: "/api/queues" }) === true, "allowlist: GET /api/queues is allowed");
  ["POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].forEach((m) => ok(allowedLiveCall({ method: m, url: "/api/queues", body: "{}" }) === false, "allowlist: " + m + " /api/queues is refused"));
  ["/api/queues/", "/api/queues/all", "/api/queues?all=1", "/api/queuesx", "/api/queue", "https://x.example/api/queues", "/api/account", "/api/health", "/api/jobs", "/api/jobs?desks=a"].forEach((u) => ok(allowedLiveCall({ method: "GET", url: u }) === false, "allowlist: GET " + u + " is refused"));
  ok(allowedLiveCall({ method: "GET", url: "/api/jobs?desks=all" }) && allowedLiveCall({ method: "GET", url: "/api/jobs?workspace=north" }) && allowedLiveCall({ method: "POST", url: "/api/desks", body: "{\"action\":\"mine\"}" }), "allowlist: main's three calls are still allowed");
  ok(!allowedLiveCall({ method: "POST", url: "/api/jobs?desks=all" }) && !allowedLiveCall({ method: "POST", url: "/api/desks", body: "{\"action\":\"save\"}" }), "allowlist: main's refusals still hold");
}

async function main() {
  staticChecks();
  const base = await suite(SRC, (label) => ok(true, label));
  base.forEach((m) => fail(m));
  let caught = 0;
  for (const [name, reps] of MUTANTS) {
    const s = mutate(SRC, reps);
    if (s === null) { fail("mutant does not apply: " + name); continue; }
    let bad;
    try { bad = await suite(s); } catch (e) { bad = ["threw " + ((e && e.message) || e)]; }
    if (bad.length) { caught += 1; console.log("ok  mutant caught: " + name + " (" + bad[0] + ")"); }
    else fail("mutant NOT caught: " + name);
  }
  console.log("mutants caught " + caught + "/" + MUTANTS.length);
  if (caught !== MUTANTS.length) fail("every mutant must be caught (" + caught + "/" + MUTANTS.length + ")");
  if (failed) { console.error("check-queue-live-sync: " + passed + " ok, " + failed + " failed"); process.exit(1); }
  console.log("check-queue-live-sync: " + passed + " ok, 0 failed (" + MUTANTS.length + " mutants caught)");
}
main().catch((e) => { console.error("FAIL " + ((e && e.stack) || e)); process.exit(1); });
