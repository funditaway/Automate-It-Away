#!/usr/bin/env node
require("./_env-guard");
// Custom face on the live Queue (queue-card-face.js beside queue-login.js).
// Owner frames run on their own. Helpers get a scripts-off frame only when the
// list says run:false. Only me / Show to helpers, Hide, Remove, and the phone
// note stay outside the frame. No new api file. Collect stays HOLD.
// Usage: node scripts/check-queue-card-face.js
//        node scripts/check-queue-card-face.js --mutants
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const crypto = require("crypto");

const root = path.join(__dirname, "..");
const MUTANTS = process.argv.indexOf("--mutants") >= 0;
let failed = 0;
let passed = 0;
function fail(msg) { failed += 1; console.error("FAIL " + msg); }
function ok(cond, msg) { if (cond) { passed += 1; console.log("ok  " + msg); } else fail(msg); }
const tick = () => new Promise((r) => setImmediate(r));
async function settle(n) { for (let i = 0; i < (n || 40); i++) await tick(); }

const HTML = [];
function baseEl(tag) {
  const el = {
    tagName: String(tag || "div").toUpperCase(), className: "", hidden: false, value: "", type: "", text: "",
    attrs: {}, children: [], parentNode: null, style: {}, listeners: {}, disabled: false, _order: [], _srcdoc: ""
  };
  Object.defineProperty(el, "id", { get: () => el.attrs.id || "", set: (v) => { el.attrs.id = String(v); } });
  Object.defineProperty(el, "srcdoc", {
    get() { return el._srcdoc; },
    set(v) { el._order.push("srcdoc"); el._srcdoc = String(v); }
  });
  Object.defineProperty(el, "innerHTML", {
    get: () => "",
    set(v) { HTML.push(String(v).slice(0, 80)); el._order.push("innerHTML"); }
  });
  el.classList = {
    contains(name) { return String(el.className || "").split(/\s+/).indexOf(name) >= 0; },
    add(name) {
      const parts = String(el.className || "").split(/\s+/).filter(Boolean);
      if (parts.indexOf(name) < 0) parts.push(name);
      el.className = parts.join(" ");
    },
    remove(name) { el.className = String(el.className || "").split(/\s+/).filter((p) => p && p !== name).join(" "); },
    toggle(name, on) { if (on) el.classList.add(name); else el.classList.remove(name); }
  };
  el.setAttribute = (k, v) => { el._order.push("set:" + k); el.attrs[k] = String(v); if (k === "class") el.className = String(v); };
  el.getAttribute = (k) => (Object.prototype.hasOwnProperty.call(el.attrs, k) ? el.attrs[k] : null);
  el.appendChild = (c) => {
    if (c && c.parentNode && c.parentNode.removeChild) c.parentNode.removeChild(c);
    if (c) { c.parentNode = el; if (c.tagName === "IFRAME") c._order.push("append"); }
    el.children.push(c);
    return c;
  };
  el.insertBefore = (c, ref) => {
    if (c && c.parentNode && c.parentNode.removeChild) c.parentNode.removeChild(c);
    if (c) { c.parentNode = el; if (c.tagName === "IFRAME") c._order.push("append"); }
    const i = ref ? el.children.indexOf(ref) : -1;
    if (i < 0) el.children.push(c); else el.children.splice(i, 0, c);
    return c;
  };
  el.removeChild = (c) => {
    const i = el.children.indexOf(c);
    if (i >= 0) el.children.splice(i, 1);
    if (c) c.parentNode = null;
    return c;
  };
  el.replaceChildren = (...nodes) => { el.children.splice(0, el.children.length); nodes.forEach((n) => el.appendChild(n)); };
  Object.defineProperty(el, "firstChild", { get: () => el.children[0] || null });
  Object.defineProperty(el, "nextSibling", {
    get() {
      if (!el.parentNode) return null;
      const i = el.parentNode.children.indexOf(el);
      return i >= 0 ? el.parentNode.children[i + 1] || null : null;
    }
  });
  Object.defineProperty(el, "textContent", {
    get: () => (el.children.length ? el.children.map((c) => (c && c.textContent) || "").join("") : el.text),
    set(v) { el.text = v == null ? "" : String(v); el.children.splice(0, el.children.length); }
  });
  el.addEventListener = (ev, fn) => { (el.listeners[ev] = el.listeners[ev] || []).push(fn); };
  el.focus = () => {};
  el.querySelector = () => null;
  el.closest = (sel) => {
    const m = String(sel).match(/^\[([a-z0-9-]+)\]$/);
    for (let n = el; n; n = n.parentNode) { if (m && n.getAttribute && n.getAttribute(m[1]) !== null) return n; }
    return null;
  };
  return el;
}
function walk(el, fn) { if (!el || !el.tagName) return; fn(el); (el.children || []).forEach((c) => walk(c, fn)); }

function startPage(faceSrc, queueSrc, opts) {
  HTML.length = 0;
  const calls = [];
  const timers = [];
  const intervals = [];
  const idles = [];
  const listeners = { window: {}, document: {} };
  let tid = 1;
  let now = opts.now || 1000000;
  const documentElement = baseEl("html");
  const head = baseEl("head");
  const body = baseEl("body");
  const main = baseEl("main");
  const h1 = baseEl("h1");
  h1.className = "page-title";
  h1.textContent = "Queue";
  const queue = baseEl("div");
  queue.id = "queue";
  const banner = baseEl("div");
  banner.id = "banner";
  const sheet = baseEl("div");
  sheet.id = "sheet";
  const sheetCard = baseEl("div");
  sheetCard.id = "sheet-card";
  sheet.appendChild(sheetCard);
  main.appendChild(h1);
  main.appendChild(banner);
  main.appendChild(queue);
  body.appendChild(main);
  body.appendChild(sheet);
  documentElement.appendChild(head);
  documentElement.appendChild(body);
  const docListeners = {};
  const document = {
    documentElement, head, body, readyState: "loading", hidden: false, visibilityState: "visible",
    activeElement: documentElement,
    createElement: (tag) => baseEl(tag),
    addEventListener(ev, fn) { (docListeners[ev] = docListeners[ev] || []).push(fn); (listeners.document[ev] = listeners.document[ev] || []).push(fn); },
    getElementById(id) { let f = null; walk(documentElement, (el) => { if (!f && el.id === id) f = el; }); return f; },
    querySelector(sel) {
      const parts = String(sel || "").split(",").map((s) => s.trim());
      let f = null;
      walk(documentElement, (el) => {
        if (f) return;
        if (parts.indexOf("main h1") >= 0 && el.tagName === "H1") f = el;
        else if (parts.indexOf("h1.page-title") >= 0 && el.tagName === "H1") f = el;
      });
      return f;
    }
  };
  const store = Object.assign({ aia_session: "sess", aia_ws: "north", aia_role: opts.role || "owner" }, opts.local || {});
  const localStorage = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; }
  };
  const sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  let jobs = (opts.jobs || []).map((j) => Object.assign({}, j));
  function answer(call) {
    const u = call.url;
    if (call.method === "POST" && u.indexOf("/api/desks") >= 0) {
      return { status: 200, body: { ok: true, owned: [{ slug: "north", name: "North", yours: opts.own === false ? "member" : "own", role: opts.role || "owner", status: "approved" }] } };
    }
    if (call.method === "GET" && u.indexOf("/api/jobs?desks=all") >= 0) {
      return { status: 200, body: { ok: true, jobs: jobs.map((j) => Object.assign({}, j)) } };
    }
    if (call.method === "GET" && u.indexOf("face=") >= 0) {
      const h = (u.split("h=")[1] || "").split("&")[0];
      const row = jobs.find((j) => j.faceInfo && j.faceInfo.h === decodeURIComponent(h));
      if (!row) return { status: 404, body: { ok: false, error: "not_found" } };
      const html = row._html != null ? row._html : "<p>Look</p>";
      return { status: 200, body: { ok: true, html: html, h: row.faceInfo.h, run: row.faceInfo.run === true, share: row.faceInfo.share || "" } };
    }
    if (call.method === "POST" && u.indexOf("/api/jobs") >= 0) {
      let data = {};
      try { data = JSON.parse(call.body || "{}"); } catch (e) { data = {}; }
      if (opts.refuse) return { status: opts.refuse, body: { ok: false, error: "no" } };
      if (data.action === "fill" && data.custom && Object.prototype.hasOwnProperty.call(data.custom, "faceHtml") && data.custom.faceHtml === "") {
        jobs = jobs.map((j) => j.id === data.id ? Object.assign({}, j, { faceInfo: undefined }) : j);
        const copy = jobs.find((j) => j.id === data.id);
        if (copy) delete copy.faceInfo;
      }
      if (data.action === "fill" && data.custom && Object.prototype.hasOwnProperty.call(data.custom, "faceShare")) {
        jobs = jobs.map((j) => {
          if (j.id !== data.id || !j.faceInfo) return j;
          return Object.assign({}, j, { faceInfo: Object.assign({}, j.faceInfo, { share: data.custom.faceShare }) });
        });
      }
      return { status: 200, body: { ok: true } };
    }
    return { status: 404, body: {} };
  }
  const held = [];
  const sandbox = {
    URL, URLSearchParams, JSON, Object, Array, String, Number, Promise, Error, TypeError, Math,
    Date: { now: () => now },
    encodeURIComponent, decodeURIComponent, console, TextEncoder, crypto,
    setTimeout: (fn, ms) => { const id = ++tid; timers.push({ id, fn, ms: ms || 0, cleared: false }); return id; },
    clearTimeout: (id) => { timers.forEach((t) => { if (t.id === id) t.cleared = true; }); },
    setInterval: (fn, ms) => { const id = ++tid; intervals.push({ id, fn, ms, cleared: false }); return id; },
    clearInterval: (id) => { intervals.forEach((t) => { if (t.id === id) t.cleared = true; }); },
    requestIdleCallback: (fn) => { idles.push(fn); return idles.length; },
    document, location: { href: "http://127.0.0.1/desk.html", pathname: "/desk.html", search: "", hash: "" },
    history: { pushState() {} },
    localStorage, sessionStorage,
    MutationObserver: function () {},
    AbortController: function () { this.signal = {}; this.abort = function () {}; },
    scrollX: 0, scrollY: 0, pageXOffset: 0, pageYOffset: 0, scrollTo() {},
    fetch(url, init) {
      const call = { url: String(url), method: String((init && init.method) || "GET").toUpperCase(), headers: Object.assign({}, (init && init.headers) || {}), body: init && init.body ? String(init.body) : "" };
      calls.push(call);
      const r = answer(call);
      const done = { ok: r.status >= 200 && r.status < 300, status: r.status, json: () => Promise.resolve(r.body) };
      if (opts.holdPost && call.method === "POST" && call.url.indexOf("/api/jobs") >= 0) {
        return new Promise((resolve) => { held.push(() => resolve(done)); });
      }
      return Promise.resolve(done);
    },
    addEventListener(ev, fn) { (listeners.window[ev] = listeners.window[ev] || []).push(fn); },
    AIADesks: { slugify: (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40), list: () => [], add() {}, open() {} }
  };
  sandbox.MutationObserver.prototype.observe = function () {};
  sandbox.MutationObserver.prototype.disconnect = function () {};
  if (opts.io) {
    const ios = [];
    sandbox.IntersectionObserver = function (fn, opt) { this.fn = fn; this.opt = opt; ios.push(this); };
    sandbox.IntersectionObserver.prototype.observe = function (el) { this.el = el; };
    sandbox.IntersectionObserver.prototype.disconnect = function () {};
    sandbox._ios = ios;
  }
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(faceSrc, sandbox, { filename: "queue-card-face.js", timeout: 2000 });
  vm.runInContext(queueSrc, sandbox, { filename: "queue-login.js", timeout: 2000 });
  (docListeners.DOMContentLoaded || []).forEach((fn) => {
    Promise.resolve().then(fn).catch((e) => { sandbox._bootError = String((e && e.stack) || e); });
  });
  function articles() {
    const box = document.getElementById("queue-all-cards");
    return box ? box.children.filter((el) => el.tagName === "ARTICLE") : [];
  }
  return {
    calls, timers, intervals, idles, listeners, document, sandbox, store, HTML,
    setJobs(next) { jobs = next.map((j) => Object.assign({}, j)); },
    jobs: () => jobs,
    setNow(n) { now = n; },
    now: () => now,
    articles,
    article: (key) => articles().find((el) => el.getAttribute("data-queue-card") === key) || null,
    fire(ms) { timers.filter((t) => !t.cleared && t.ms === ms).forEach((t) => { t.cleared = true; try { t.fn(); } catch (e) { sandbox._timerError = String(e && e.stack || e); } }); },
    fireIdle() { const fns = idles.splice(0, idles.length); fns.forEach((fn) => { try { fn(); } catch (e) { sandbox._timerError = String(e && e.stack || e); } }); },
    fireEvery() { intervals.filter((t) => !t.cleared).forEach((t) => { try { t.fn(); } catch (e) { sandbox._timerError = String(e && e.stack || e); } }); },
    release() { const fns = held.splice(0, held.length); fns.forEach((fn) => fn()); },
    hide() { document.hidden = true; document.visibilityState = "hidden"; (docListeners.visibilitychange || []).forEach((fn) => fn()); },
    show() { document.hidden = false; document.visibilityState = "visible"; (docListeners.visibilitychange || []).forEach((fn) => fn()); },
    click(el) { (el.listeners.click || []).forEach((fn) => fn({ target: el })); }
  };
}

function inside(root, el) {
  for (let n = el; n; n = n.parentNode) if (n === root) return true;
  return false;
}
function faceOf(card) {
  if (!card) return null;
  return (card.children || []).find((el) => el.getAttribute && el.getAttribute("data-queue-face") !== null) || null;
}
function frames(card) {
  const out = [];
  walk(card, (el) => { if (el.tagName === "IFRAME") out.push(el); });
  return out;
}
function buttons(card) {
  const out = [];
  walk(card, (el) => { if (el.tagName === "BUTTON") out.push(el); });
  return out;
}
function texts(card) {
  const out = [];
  walk(card, (el) => { if (!el.children.length && el.text) out.push(el.text); });
  return out;
}
function childIndex(card, pred) {
  const kids = card ? card.children || [] : [];
  for (let i = 0; i < kids.length; i++) if (pred(kids[i])) return i;
  return -1;
}
function guardItems(raw) {
  let o = null;
  try { o = JSON.parse(raw || "null"); } catch (e) { return null; }
  const list = Array.isArray(o) ? o : (o ? [o] : []);
  return list;
}
function styleFixed(el) {
  if (!el || !el.style) return false;
  if (el.style.position === "fixed") return true;
  return /position\s*:\s*fixed/i.test(String(el.style.cssText || ""));
}
const H = "abcdef0123456789";
const HTML_FACE = "<p>Look</p><script>parent.location='http://evil'</script>";
function job(id, extra) {
  return Object.assign({
    id: id, title: "Paint the door", status: "waiting", slug: "north", desk: "north", decide: true,
    needs: [{ id: "yes" }, { id: "stop" }, { id: "kill" }], kind: "task", from: "drop",
    notes: "secret note", draft: "secret draft", amount: 40, _html: HTML_FACE
  }, extra || {});
}
function withFace(id, h, run, share) {
  const j = job(id);
  j.faceInfo = run ? { n: 48, h: h, run: true, share: share || "" } : { n: 48, h: h, run: false };
  return j;
}

async function mount(p) {
  await settle();
  p.fire(0);
  await settle();
  p.fireIdle();
  await settle();
  for (let i = 0; i < 8; i++) { p.fire(300); await settle(); }
}

async function suite(faceSrc, queueSrc) {
  const runCsp = (faceSrc.match(/var FACE_RUN_CSP = "([^"]+)"/) || [])[1];
  const offCsp = (faceSrc.match(/var FACE_OFF_CSP = "([^"]+)"/) || [])[1];
  ok(!!runCsp && runCsp.indexOf("script-src 'unsafe-inline'") >= 0 && runCsp.indexOf("connect-src 'none'") >= 0, "[csp] owner policy is pinned");
  ok(!!offCsp && offCsp.indexOf("script-src 'none'") >= 0 && offCsp.indexOf("connect-src 'none'") >= 0, "[csp] scripts-off policy is pinned");
  ok(faceSrc.indexOf("Run face") < 0, "[words] no Run face string");

  const owner = startPage(faceSrc, queueSrc, { jobs: [withFace("c1", H, true, ""), job("plain")] });
  await settle();
  ok(!owner.sandbox._bootError, "[boot] queue booted (" + (owner.sandbox._bootError || "ok") + ")");
  owner.fire(0);
  await settle();
  const early = frames(owner.article("c1@north"));
  ok(faceOf(owner.article("c1@north")) && early.length === 0, "[idle] the label can show before idle, and no frame is mounted yet");
  await mount(owner);
  const card = owner.article("c1@north");
  const box = faceOf(card);
  const fr = frames(card)[0];
  ok(box && fr, "[owner] a stamped face mounts a frame");
  ok(fr && fr.getAttribute("sandbox") === "allow-scripts", "[owner] sandbox is exactly allow-scripts");
  ok(fr && fr.getAttribute("csp") === runCsp && fr.getAttribute("allow") === "" && fr.getAttribute("referrerpolicy") === "no-referrer", "[owner] csp, allow and referrerpolicy are set");
  const sandAt = fr ? fr._order.lastIndexOf("set:sandbox") : -1;
  const srcAt = fr ? fr._order.indexOf("srcdoc") : -1;
  const appAt = fr ? fr._order.indexOf("append") : -1;
  ok(fr && sandAt >= 0 && sandAt < srcAt && srcAt < appAt, "[owner] sandbox is set before srcdoc and before the frame is inserted (" + (fr && fr._order.join(",")) + ")");
  ok(fr && fr._srcdoc.indexOf("<meta http-equiv=\"Content-Security-Policy\"") === 0 && fr._srcdoc.indexOf(HTML_FACE) > 0, "[owner] srcdoc starts with the policy and then the face text");
  ok(fr && !fr.getAttribute("src") && fr._order.indexOf("innerHTML") < 0 && HTML.length === 0, "[owner] the face is srcdoc only");
  ok(fr && fr._srcdoc.indexOf("Paint the door") < 0 && fr._srcdoc.indexOf("secret note") < 0 && fr._srcdoc.indexOf("secret draft") < 0 && fr._srcdoc.indexOf("c1") < 0, "[owner] the frame gets no card title, notes, draft or id");
  ok(fr && fr.style.height === "min(40vh, 320px)", "[owner] the frame height is fixed");
  const yes = buttons(card).find((b) => b.getAttribute("data-queue-yes") !== null);
  ok(yes && yes.textContent === "Yes" && faceOf(card) && !inside(faceOf(card), yes) && fr.parentNode !== card, "[owner] Yes stays on the card, outside the frame");
  const titleAt = childIndex(card, (el) => el.tagName === "H3");
  const nextAt = childIndex(card, (el) => el.getAttribute && el.getAttribute("data-queue-next") === "1");
  const faceAt = childIndex(card, (el) => el.getAttribute && el.getAttribute("data-queue-face") !== null);
  const tapsAt = childIndex(card, (el) => el.getAttribute && el.getAttribute("data-queue-controls") !== null);
  ok(titleAt >= 0 && nextAt > titleAt && tapsAt > nextAt && faceAt > tapsAt, "[place] the face sits after the title and next step, and after Yes, Stop, and Kill (" + [titleAt, nextAt, tapsAt, faceAt].join(",") + ")");
  ok(tapsAt >= 0 && faceAt === tapsAt + 1, "[place] the face comes right after the Yes, Stop, and Kill row (" + [tapsAt, faceAt].join(",") + ")");
  const faceCss = (owner.document.getElementById("aia-card-face-css") || {}).textContent || "";
  ok(!/position\s*:\s*fixed/i.test(faceCss) && !styleFixed(fr) && !styleFixed(box), "[place] the face does not use a fixed layer over the taps");
  ok(buttons(card).some((b) => b.textContent === "Stop") && buttons(card).some((b) => b.textContent === "Kill"), "[owner] Stop and Kill stay");
  ok(texts(box).indexOf("Custom face") >= 0 && texts(box).indexOf("Only me") >= 0 && texts(box).indexOf("Show to helpers") >= 0, "[owner] label and share choice");
  const only = buttons(box).find((b) => b.textContent === "Only me");
  ok(only && only.getAttribute("aria-pressed") === "true", "[owner] Only me is selected");
  ok(!listenersOf(owner, "message"), "[owner] no message listener");
  const faceGets = owner.calls.filter((c) => c.url.indexOf("face=") >= 0);
  ok(faceGets.length === 1 && faceGets[0].method === "GET" && faceGets[0].headers["X-Workspace"] === "north", "[fetch] one face read for the hash (" + faceGets.length + ")");
  ok(faceGets.every((c) => c.url.indexOf("Paint") < 0 && c.url.indexOf("secret") < 0 && c.url.indexOf("door") < 0), "[fetch] the face address has no card title or note");
  ok(!faceOf(owner.article("plain@north")), "[none] a card with no faceInfo has no face box");

  const beforeLive = frames(card)[0];
  const nCalls = owner.calls.length;
  owner.fire(15000);
  await settle();
  owner.fire(0);
  await settle();
  ok(frames(card)[0] === beforeLive, "[live] the same face keeps the same frame");
  ok(owner.calls.slice(nCalls).filter((c) => c.url.indexOf("face=") >= 0).length === 0, "[live] an unchanged tick does not read the face again");

  const nextH = "bbbbbbbbbbbbbbbb";
  owner.setJobs([withFace("c1", nextH, true, ""), job("plain")]);
  owner.jobs()[0]._html = "<p>Next</p>";
  owner.fire(15000);
  await settle();
  owner.fire(0);
  await settle();
  owner.fireIdle();
  for (let i = 0; i < 4; i++) { owner.fire(300); await settle(); }
  const fr2 = frames(owner.article("c1@north"))[0];
  ok(fr2 && fr2 !== beforeLive && fr2._srcdoc.indexOf("<p>Next</p>") >= 0, "[live] a new hash mounts a new frame");

  const guard = owner.store.aia_face_guard;
  const guardList = guardItems(guard);
  ok(guardList && guardList.length > 0 && guardList.every((item) => item && /^[0-9a-f]{8}$/.test(item.h) && typeof item.at === "number" && Object.keys(item).sort().join(",") === "at,h") && guardList.some((item) => item.h === nextH.slice(0, 8)), "[note] the phone note is short codes and times (" + guard + ")");
  ok(guard.indexOf("Paint") < 0 && guard.indexOf("secret") < 0, "[note] the phone note has no card text");
  const kept = guard;
  owner.fire(0);
  ok(owner.store.aia_face_guard === kept, "[note] a healthy moment does not clear the freeze code at once");

  const hide = buttons(faceOf(owner.article("c1@north"))).find((b) => b.getAttribute("data-face-hide") !== null);
  const gets = owner.calls.filter((c) => c.method === "POST").length;
  const faceReads = owner.calls.filter((c) => c.url.indexOf("face=") >= 0).length;
  owner.click(hide);
  ok(hide.textContent === "Show face" && frames(owner.article("c1@north")).length === 0 && owner.calls.filter((c) => c.method === "POST").length === gets, "[hide] Hide face collapses and does not write");
  owner.click(hide);
  await settle();
  for (let i = 0; i < 3; i++) { owner.fire(300); await settle(); }
  ok(hide.textContent === "Hide face" && frames(owner.article("c1@north")).length === 1, "[hide] Show face puts the frame back");
  ok(owner.calls.filter((c) => c.url.indexOf("face=") >= 0).length === faceReads, "[fetch] showing the same face again uses the saved copy");

  const rm = buttons(faceOf(owner.article("c1@north"))).find((b) => b.textContent === "Remove face");
  const posts = owner.calls.filter((c) => c.method === "POST" && c.url.indexOf("/api/jobs") >= 0).length;
  owner.click(rm);
  ok(owner.calls.filter((c) => c.method === "POST" && c.url.indexOf("/api/jobs") >= 0).length === posts, "[remove] the first tap does not write");
  ok((owner.document.getElementById("sheet-card").textContent || "").indexOf("Remove this face? The card stays.") >= 0, "[remove] the sheet asks before removing");
  const yesRm = buttons(owner.document.getElementById("sheet-card")).find((b) => b.textContent === "Remove");
  owner.click(yesRm);
  await settle();
  const fill = owner.calls.filter((c) => c.method === "POST" && c.url.indexOf("/api/jobs") >= 0).slice(-1)[0];
  let fillBody = {};
  try { fillBody = JSON.parse(fill.body); } catch (e) { fillBody = {}; }
  ok(fillBody.action === "fill" && fillBody.id === "c1" && fillBody.custom && Object.keys(fillBody.custom).join(",") === "faceHtml" && fillBody.custom.faceHtml === "", "[remove] one fill clears that card (" + JSON.stringify(fillBody) + ")");

  const sharePage = startPage(faceSrc, queueSrc, { jobs: [withFace("s1", H, true, "")] });
  await mount(sharePage);
  const shareBtn = buttons(faceOf(sharePage.article("s1@north"))).find((b) => b.textContent === "Show to helpers");
  sharePage.click(shareBtn);
  await settle();
  const shareCall = sharePage.calls.filter((c) => c.method === "POST" && c.url.indexOf("/api/jobs") >= 0).slice(-1)[0];
  let shareBody = {};
  try { shareBody = JSON.parse(shareCall.body); } catch (e) { shareBody = {}; }
  ok(shareBody.action === "fill" && shareBody.id === "s1" && shareBody.custom && Object.keys(shareBody.custom).join(",") === "faceShare" && shareBody.custom.faceShare === "helpers", "[share] Show to helpers sends only that choice (" + JSON.stringify(shareBody) + ")");
  const onlyBtn = buttons(faceOf(sharePage.article("s1@north"))).find((b) => b.textContent === "Only me");
  sharePage.click(onlyBtn);
  await settle();
  const backCall = sharePage.calls.filter((c) => c.method === "POST" && c.url.indexOf("/api/jobs") >= 0).slice(-1)[0];
  let backBody = {};
  try { backBody = JSON.parse(backCall.body); } catch (e) { backBody = {}; }
  ok(backBody.action === "fill" && backBody.custom && backBody.custom.faceShare === "" && JSON.stringify(backBody).indexOf("helpers") < 0, "[share] Only me sends the owner-only choice (" + JSON.stringify(backBody) + ")");

  const held = startPage(faceSrc, queueSrc, { holdPost: true, jobs: [withFace("p1", H, true, "helpers")] });
  await mount(held);
  const heldOnly = buttons(faceOf(held.article("p1@north"))).find((b) => b.textContent === "Only me");
  ok(heldOnly && heldOnly.getAttribute("aria-pressed") === "false", "[share] Show to helpers starts selected");
  held.click(heldOnly);
  await settle();
  ok(heldOnly.getAttribute("aria-pressed") === "false", "[share] the choice waits until the save answers");
  held.release();
  await settle();
  ok(heldOnly.getAttribute("aria-pressed") === "true", "[share] Only me is selected after the save");

  const helper = startPage(faceSrc, queueSrc, { role: "helper", own: false, jobs: [withFace("h1", H, false)] });
  await mount(helper);
  const hc = helper.article("h1@north");
  const hf = frames(hc)[0];
  ok(hf && hf.getAttribute("sandbox") === "" && (hf.getAttribute("csp") || "").indexOf("script-src 'none'") >= 0, "[helper] scripts stay off");
  ok(hf && hf._srcdoc.indexOf("<script>") >= 0, "[helper] the copy is the one the server sent");
  ok(!buttons(faceOf(hc)).some((b) => b.textContent === "Only me" || b.textContent === "Remove face" || b.textContent === "Hide face"), "[helper] no owner controls");
  const quiet = startPage(faceSrc, queueSrc, { role: "helper", own: false, jobs: [job("h2")] });
  await mount(quiet);
  ok(!faceOf(quiet.article("h2@north")), "[helper] no faceInfo means no box");

  const many = [];
  for (let i = 0; i < 5; i++) many.push(withFace("m" + i, H.slice(0, 15) + i, true, ""));
  const cap = startPage(faceSrc, queueSrc, { jobs: many });
  await mount(cap);
  const mounted = cap.articles().reduce((n, el) => n + frames(el).length, 0);
  const labeled = cap.articles().filter((el) => faceOf(el)).length;
  ok(mounted === 4 && labeled === 5, "[slots] four frames, the rest keep the label (" + mounted + " frames, " + labeled + " labels)");

  const frozen = startPage(faceSrc, queueSrc, { jobs: [withFace("z1", H, true, "")], local: { aia_face_guard: JSON.stringify({ h: H.slice(0, 8), at: 1 }) } });
  await mount(frozen);
  const zf = frames(frozen.article("z1@north"))[0];
  ok(zf && zf.getAttribute("sandbox") === "" && texts(faceOf(frozen.article("z1@north"))).indexOf("Face stopped.") >= 0, "[note] a face that froze the page opens with scripts off");

  const slow = startPage(faceSrc, queueSrc, { jobs: [withFace("w1", H, true, "")] });
  await mount(slow);
  ok(frames(slow.article("w1@north")).length === 1, "[watch] a frame is up");
  slow.setNow(slow.now() + 2000); slow.fireEvery();
  slow.setNow(slow.now() + 2000); slow.fireEvery();
  slow.setNow(slow.now() + 2000); slow.fireEvery();
  slow.setNow(slow.now() + 2000); slow.fireEvery();
  ok(frames(slow.article("w1@north")).length === 0 && texts(faceOf(slow.article("w1@north"))).indexOf("Face stopped.") >= 0, "[watch] a late page removes the frame");
  ok(!slow.calls.some((c) => c.method === "POST" && c.url.indexOf("/api/jobs") >= 0), "[watch] the guard does not write");

  const far = startPage(faceSrc, queueSrc, { io: true, jobs: [withFace("f1", H, true, "")] });
  await mount(far);
  ok(frames(far.article("f1@north")).length === 0, "[near] a frame waits until the card is close");
  ok(far.sandbox._ios[0] && far.sandbox._ios[0].opt && far.sandbox._ios[0].opt.rootMargin === "600px", "[near] the margin is 600px");
  far.sandbox._ios[0].fn([{ target: faceOf(far.article("f1@north")), isIntersecting: true }]);
  await settle();
  for (let i = 0; i < 3; i++) { far.fire(300); await settle(); }
  ok(frames(far.article("f1@north")).length === 1, "[near] a close card mounts");
  far.sandbox._ios[0].fn([{ target: faceOf(far.article("f1@north")), isIntersecting: false }]);
  ok(frames(far.article("f1@north")).length === 0, "[near] a far card drops its frame");

  const hid = startPage(faceSrc, queueSrc, { jobs: [withFace("v1", H, true, "")] });
  await mount(hid);
  hid.hide();
  hid.fire(30000);
  ok(frames(hid.article("v1@north")).length === 0, "[tab] a hidden tab drops frames");
  hid.show();
  await settle();
  for (let i = 0; i < 3; i++) { hid.fire(300); await settle(); }
  ok(frames(hid.article("v1@north")).length === 1, "[tab] coming back mounts again");

  const bad = startPage(faceSrc, queueSrc, { jobs: [Object.assign(withFace("b1", H, true, ""), { _html: null })] });
  bad.jobs()[0]._html = undefined;
  // force a non-string by answering through a one-off: reuse mount but html missing is still a string from default.
  // A failed read: point the hash at nothing by clearing _html path via 404. Use a faceInfo hash that answer 404s if we change h after? 
  // Easier: jobs faceInfo h that answer can't find because we delete _html and also make find fail.
  bad.setJobs([Object.assign(withFace("b1", "cccccccccccccccc", true, ""), { _html: 12 })]);
  // answer uses row._html != null ? row._html : default, 12 is not null so html is 12, client rejects non-string.
  await mount(bad);
  // The page already fetched the first jobs list before setJobs. Remount path won't refetch the list.
  // Do a fresh page instead.
  const bad2 = startPage(faceSrc, queueSrc, { jobs: [Object.assign(withFace("b2", H, true, ""), { _html: 12 })] });
  await mount(bad2);
  ok(frames(bad2.article("b2@north")).length === 0 && texts(faceOf(bad2.article("b2@north"))).indexOf("This face can't show.") >= 0, "[cant] a face that can't be read says so");

  const refused = startPage(faceSrc, queueSrc, { jobs: [withFace("r1", H, true, "")], refuse: 403 });
  await mount(refused);
  const rbtn = buttons(faceOf(refused.article("r1@north"))).find((b) => b.textContent === "Show to helpers");
  refused.click(rbtn);
  await settle();
  ok(texts(refused.article("r1@north")).indexOf("Nothing changed.") >= 0, "[remove] a refused write leaves the card and says so");

  const nav = startPage(faceSrc, queueSrc, { jobs: [withFace("n1", H, true, "")] });
  await mount(nav);
  const navFrame = frames(nav.article("n1@north"))[0];
  const navLoads = (navFrame && navFrame.listeners && navFrame.listeners.load) || [];
  ok(navLoads.length === 1, "[nav] the frame watches its own loads");
  navLoads[0]();
  ok(frames(nav.article("n1@north")).length === 1, "[nav] the first paint stays");
  navLoads[0]();
  ok(frames(nav.article("n1@north")).length === 0 && texts(faceOf(nav.article("n1@north"))).indexOf("Face stopped.") >= 0, "[nav] a second load stops the face");

  const lie = job("lie");
  lie.faceInfo = { n: 48, h: H, run: "false" };
  const lied = startPage(faceSrc, queueSrc, { jobs: [lie] });
  await mount(lied);
  ok(!frames(lied.article("lie@north")).some((f) => f.getAttribute("sandbox") === "allow-scripts"), "[run] a text false does not run");

  const bare = startPage(faceSrc, queueSrc, { jobs: [withFace("r2", H, true, "")] });
  await mount(bare);
  const sheet = bare.document.getElementById("sheet");
  if (sheet && sheet.parentNode) sheet.parentNode.removeChild(sheet);
  const bareRm = buttons(faceOf(bare.article("r2@north"))).find((b) => b.textContent === "Remove face");
  const barePosts = bare.calls.filter((c) => c.method === "POST" && c.url.indexOf("/api/jobs") >= 0).length;
  bare.click(bareRm);
  await settle();
  ok(bare.calls.filter((c) => c.method === "POST" && c.url.indexOf("/api/jobs") >= 0).length === barePosts, "[remove] Remove does nothing when the sheet is missing");

  const prior = JSON.stringify([{ h: "11111111", at: 1 }]);
  const keep = startPage(faceSrc, queueSrc, { jobs: [withFace("k1", H, true, "")], local: { aia_face_guard: prior } });
  await mount(keep);
  const mid = guardItems(keep.store.aia_face_guard);
  ok(mid && mid.some((item) => item.h === "11111111") && mid.some((item) => item.h === H.slice(0, 8)), "[note] a new face does not wipe an older freeze code (" + keep.store.aia_face_guard + ")");
  keep.fire(0);
  ok(guardItems(keep.store.aia_face_guard).some((item) => item.h === H.slice(0, 8)), "[note] the freeze code stays through the first moment");
  keep.fire(5000);
  const later = guardItems(keep.store.aia_face_guard);
  ok(later && later.some((item) => item.h === "11111111") && !later.some((item) => item.h === H.slice(0, 8)), "[note] five seconds clears only the face that stayed healthy (" + keep.store.aia_face_guard + ")");

  const frozenH = "cccccccccccccccc";
  const healthyH = "dddddddddddddddd";
  const both = startPage(faceSrc, queueSrc, {
    jobs: [withFace("fa", frozenH, true, ""), withFace("fb", healthyH, true, "")],
    local: { aia_face_guard: JSON.stringify([{ h: frozenH.slice(0, 8), at: 1 }]) }
  });
  await mount(both);
  const frozenCard = both.article("fa@north");
  const healthyCard = both.article("fb@north");
  ok(frames(frozenCard)[0] && frames(frozenCard)[0].getAttribute("sandbox") === "", "[note] a face frozen at load stays scripts off");
  ok(frames(healthyCard)[0] && frames(healthyCard)[0].getAttribute("sandbox") === "allow-scripts", "[note] a new face still runs");
  both.fire(5000);
  const hideFrozen = buttons(faceOf(frozenCard)).find((b) => b.getAttribute("data-face-hide") !== null);
  both.click(hideFrozen);
  both.click(hideFrozen);
  await settle();
  for (let i = 0; i < 4; i++) { both.fire(300); await settle(); }
  const again = frames(both.article("fa@north"))[0];
  ok(again && again.getAttribute("sandbox") === "", "[note] clearing the healthy face does not unfreeze the other one (" + (again && again.getAttribute("sandbox")) + ")");

  ok(queueSrc.indexOf("face=") < 0, "[split] the Queue painter does not read the face itself");
}

function listenersOf(page, name) {
  const doc = page.listeners.document[name] || [];
  const win = page.listeners.window[name] || [];
  return doc.length + win.length;
}

const MUTANT_LIST = [
  ["helper frame runs", "queue-card-face.js", "  if (frozen(info.h)) return false;\n    var run = info.run === true && !struck[key];", "  if (frozen(info.h)) return false;\n    var run = true && !struck[key];"],
  ["owner frame loses scripts", "queue-card-face.js", 'var FACE_RUN_SANDBOX = "allow-scripts";', 'var FACE_RUN_SANDBOX = "";'],
  ["same origin added", "queue-card-face.js", 'var FACE_RUN_SANDBOX = "allow-scripts";', 'var FACE_RUN_SANDBOX = "allow-scripts allow-same-origin";'],
  ["src instead of srcdoc", "queue-card-face.js", "    fr.srcdoc = doc;", "    fr.src = doc;"],
  ["sandbox after srcdoc", "queue-card-face.js", "    if (run) writeGuard(info.h);\n    fr.srcdoc = doc;", "    fr.srcdoc = doc;\n    if (run) writeGuard(info.h);\n    fr.setAttribute(\"sandbox\", run ? FACE_RUN_SANDBOX : FACE_OFF_SANDBOX);"],
  ["face via innerHTML", "queue-card-face.js", "    box._slot.appendChild(fr);", "    box._slot.innerHTML = doc;"],
  ["connect loosened", "queue-card-face.js", "connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'\";\n  var FACE_OFF_CSP", "connect-src *; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'\";\n  var FACE_OFF_CSP"],
  ["scripts off missing", "queue-card-face.js", 'var FACE_OFF_CSP = "default-src \'none\'; script-src \'none\';', 'var FACE_OFF_CSP = "default-src \'none\'; script-src \'unsafe-inline\';'],
  ["message listener", "queue-card-face.js", "    if (document.addEventListener) document.addEventListener(\"visibilitychange\", onHide);", "    if (document.addEventListener) document.addEventListener(\"visibilitychange\", onHide);\n    window.addEventListener(\"message\", function () {});"],
  ["card id in the frame", "queue-card-face.js", "    var doc = srcdoc(html, run);", "    var doc = srcdoc(html + key, run);"],
  ["watchdog removed", "queue-card-face.js", "    setInterval(onTick, 250);", "    void onTick;"],
  ["phone note skipped", "queue-card-face.js", "    if (run) writeGuard(info.h);", "    if (false) writeGuard(info.h);"],
  ["phone note ignored", "queue-card-face.js", "    if (frozen(info.h)) return false;\n", ""],
  ["mounts before idle", "queue-card-face.js", "  var idle = false;", "  var idle = true;"],
  ["slot cap raised", "queue-card-face.js", "  var FACE_SLOTS = 4;", "  var FACE_SLOTS = 8;"],
  ["far frames stay", "queue-card-face.js", "    if (box) dropFrame(box);\n  }\n  function currentFrame(box) {", "  }\n  function currentFrame(box) {"],
  ["guard writes", "queue-card-face.js", "  function strike(key) {\n    struck[key] = true;", "  function strike(key) {\n    try { fetch(\"/api/jobs\", { method: \"POST\", headers: { \"Content-Type\": \"application/json\" }, body: JSON.stringify({ action: \"kill\", id: \"x\" }) }); } catch (e) {}\n    struck[key] = true;"],
  ["run face returns", "queue-card-face.js", "    lab.textContent = LABEL;", "    lab.textContent = LABEL;\n    var run = document.createElement(\"button\"); run.type = \"button\"; run.textContent = \"Run face\"; box.appendChild(run);"],
  ["face read every time", "queue-card-face.js", "    if (Object.prototype.hasOwnProperty.call(cache, ck)) return Promise.resolve(cache[ck]);\n", ""],
  ["only me flipped", "queue-card-face.js", "    var onlyMe = share !== \"helpers\";", "    var onlyMe = share === \"helpers\";"],
  ["controls shown to a helper", "queue-card-face.js", "    if (info.run === true) {\n      var row = document.createElement(\"div\");", "    if (true) {\n      var row = document.createElement(\"div\");"],
  ["share sends the face too", "queue-card-face.js", "    postFill(key, { faceShare: next }).then(function (out) {", "    postFill(key, { faceShare: next, faceHtml: \"x\" }).then(function (out) {"],
  ["note stores the title", "queue-card-face.js", "    list.push({ h: h8, at: Date.now() });", "    list.push({ h: h8, at: Date.now(), title: \"Paint the door\" });"],
  ["face put back above the taps", "queue-card-face.js", "    if (ctl) card.insertBefore(box, ctl.nextSibling || null);\n    else if (next) card.insertBefore(box, next.nextSibling || null);\n    else card.appendChild(box);", "    if (next) card.insertBefore(box, next.nextSibling || null);\n    else card.appendChild(box);"],
  ["face appended after the taps", "queue-card-face.js", "    if (ctl) card.insertBefore(box, ctl.nextSibling || null);\n    else if (next) card.insertBefore(box, next.nextSibling || null);\n    else card.appendChild(box);", "    card.appendChild(box);"],
  ["face inserted above the title", "queue-card-face.js", "    if (ctl) card.insertBefore(box, ctl.nextSibling || null);\n    else if (next) card.insertBefore(box, next.nextSibling || null);\n    else card.appendChild(box);", "    card.insertBefore(box, card.firstChild || null);"],
  ["frame css is fixed", "queue-card-face.js", "height:min(40vh,320px);border:0;border-radius:8px;background:#0c1116}", "height:min(40vh,320px);border:0;border-radius:8px;background:#0c1116;position:fixed}"],
  ["frame style is fixed", "queue-card-face.js", "    fr.style.height = \"min(40vh, 320px)\";", "    fr.style.height = \"min(40vh, 320px)\";\n    fr.style.position = \"fixed\";"],
  ["freeze clears at once", "queue-card-face.js", "  }, 5000);", "  }, 0);"],
  ["second load ignored", "queue-card-face.js", "      if (loads > 1) strike(key);", "      if (false) strike(key);"],
  ["face address carries the title", "queue-card-face.js", "    var q = \"/api/jobs?face=\" + encodeURIComponent(parts.id) + \"&h=\" + encodeURIComponent(info.h);", "    var q = \"/api/jobs?face=\" + encodeURIComponent(parts.id) + \"&h=\" + encodeURIComponent(info.h) + \"&title=\" + encodeURIComponent(\"Paint the door\");"],
  ["text false runs", "queue-card-face.js", "    if (raw.run !== true && raw.run !== false) return null;\n    var info = { n: n, h: h, run: raw.run === true };", "    if (raw.run == null) return null;\n    var info = { n: n, h: h, run: !!raw.run };"],
  ["only me still shares", "queue-card-face.js", "    var next = share === \"helpers\" ? \"helpers\" : \"\";", "    var next = \"helpers\";"],
  ["share paints before the save", "queue-card-face.js", "    postFill(key, { faceShare: next }).then(function (out) {", "    info.share = next;\n    var early = cardByKey(key);\n    if (early && faceBox(early)) paintShare(faceBox(early), next);\n    postFill(key, { faceShare: next }).then(function (out) {"],
  ["remove without a sheet", "queue-card-face.js", "    if (!sheet || !host || typeof host.replaceChildren !== \"function\") return;", "    if (!sheet || !host || typeof host.replaceChildren !== \"function\") { doRemove(key); return; }"],
  ["new face wipes the old code", "queue-card-face.js", "    var list = readGuards().filter(function (item) { return item.h !== h8; });\n    list.push({ h: h8, at: Date.now() });", "    var list = [];\n    list.push({ h: h8, at: Date.now() });"],
  ["frozen set wiped", "queue-card-face.js", "    delete frozenSet[h8];", "    frozenSet = {};"],
  ["remove skips the sheet", "queue-card-face.js", "      rm.addEventListener(\"click\", function () { askRemove(key); });", "      rm.addEventListener(\"click\", function () { doRemove(key); });"],
  ["remove kills the card", "queue-card-face.js", "    var body = { action: \"fill\", id: id, custom: custom };", "    var body = { action: \"kill\", id: id, custom: custom };"],
  ["client strips the copy", "queue-card-face.js", "    return \"<meta http-equiv=\\\"Content-Security-Policy\\\" content=\\\"\" + csp + \"\\\">\" + String(html);", "    return \"<meta http-equiv=\\\"Content-Security-Policy\\\" content=\\\"\" + csp + \"\\\">\" + String(html).replace(/<script[\\s\\S]*?<\\/script>/gi, \"\");"]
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aia-face-q-"));
  copy(root, dir);
  if (fs.existsSync(path.join(root, "node_modules"))) {
    try { fs.symlinkSync(fs.realpathSync(path.join(root, "node_modules")), path.join(dir, "node_modules")); } catch (e) {}
  }
  const run = () => {
    const h = fs.mkdtempSync(path.join(os.tmpdir(), "aia-face-home-"));
    const r = spawnSync(process.execPath, [path.join(dir, "scripts/check-queue-card-face.js")], {
      cwd: dir, env: { PATH: process.env.PATH || "", HOME: h, TMPDIR: h }, encoding: "utf8", timeout: 120000
    });
    fs.rmSync(h, { recursive: true, force: true });
    return r;
  };
  const control = run();
  console.log("control | " + (control.status === 0 ? "PASS" : "FAIL " + ((control.stderr || "").split("\n").find((l) => l.indexOf("FAIL") === 0) || "")));
  if (control.status !== 0) { console.log(control.stderr.slice(0, 1500)); process.exit(1); }
  let caught = 0;
  let bad = 0;
  for (const [name, file, find, repl] of MUTANT_LIST) {
    const p = path.join(dir, file);
    const cur = fs.readFileSync(p, "utf8");
    if (cur.indexOf(find) < 0 || cur.indexOf(find) !== cur.lastIndexOf(find)) {
      console.log("mutant | " + name + " | ANCHOR");
      bad += 1;
      continue;
    }
    fs.writeFileSync(p, cur.replace(find, () => repl));
    const r = run();
    fs.writeFileSync(p, cur);
    const first = ((r.stdout || "") + "\n" + (r.stderr || "")).split("\n").find((l) => l.indexOf("FAIL") === 0) || "";
    if (r.status) { caught += 1; console.log("mutant | " + name + " | CAUGHT | " + first.slice(0, 180)); }
    else { bad += 1; console.log("mutant | " + name + " | SURVIVED"); }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log("SCORE " + caught + "/" + MUTANT_LIST.length + (bad ? " bad " + bad : ""));
  process.exit(caught === MUTANT_LIST.length && !bad ? 0 : 1);
}

if (MUTANTS) runMutants();
else {
  const faceSrc = fs.readFileSync(path.join(root, "queue-card-face.js"), "utf8");
  const queueSrc = fs.readFileSync(path.join(root, "queue-login.js"), "utf8");
  suite(faceSrc, queueSrc).then(() => {
    if (failed) { console.error("check-queue-card-face: " + failed + " failed, " + passed + " ok"); process.exit(1); }
    console.log("check-queue-card-face: " + passed + " ok");
  }).catch((e) => { console.error("FAIL crash " + ((e && e.stack) || e)); process.exit(1); });
}
