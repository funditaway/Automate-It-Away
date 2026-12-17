#!/usr/bin/env node
"use strict";
require("./_env-guard");
// Watch how, slice (a). The popup is also checked by behavior in a stand-in page: focus in, Tab and
// Shift+Tab wrap, Escape and Got it give focus back, Watch how is exactly /watch/<topic> in the same tab. Three static how-to pages under /watch (drop work, drop a file, draft a pack)
// and a Watch how link in the shared tip popup (aia-tip.js) for only the tips that match those pages.
// The pages show only the approved words (strings 1-4, 6-8, 11-13, 16-34). No video exists yet, so each
// page shows the "video is not ready" note above the steps. Every other tip shows no Watch how link.
// Also pins: /help is unchanged in vercel.json, /watch/* is served, no new file under api/, assets on
// the pages are absolute (they sit one folder down), and the popup keeps Tab, Enter and Escape working
// with focus moving in and back out. Each rule runs once on the real files, then against mutants that
// each must be caught. Static reads and a stubbed browser only. Nothing is fetched, written, or sent.
// Usage: node scripts/check-watch-pages.js
const fs = require("fs");
const os = require("os");
const cp = require("child_process");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
function read(rel) { return fs.readFileSync(path.join(root, rel), "utf8"); }

const NOTE = "The video for this is not ready yet. The steps are below.";
const INTRO = "Watch the video, or read the steps.";
const BACK = "Back to the desk";
const PAGES = {
  "drop-work": { title: "How to drop work", steps: [
    "Open Drop.", "Pick the desk that gets this.", "Pick what it is, like a task or a list.",
    "Give it a short title.", "Say what you need, in your words.", "Tap Drop it.",
    "It lands on the Queue as a card. You still tap Yes or Stop."] },
  "drop-file": { title: "How to drop a file", steps: [
    "Open Drop.", "Scroll to Photos, documents, or video.", "Tap it and pick your files.",
    "You can add up to 8 files.", "Tap Drop it.", "The files ride on the card."] },
  "draft-pack": { title: "How to draft a pack", steps: [
    "Open Create.", "Say or type what you want, in everyday words.", "Tap Draft a pack.",
    "Read Your draft pack.", "Tap Yes to save it on this desk.", "Tap Stop to clear the draft and keep your words."] },
  "yes-stop": { title: "How to say Yes or Stop", steps: [
    "Open Queue.", "Tap a card to open it.", "Read what it says.", "Tap Yes if it looks right.",
    "Tap Stop to cancel it.", "Nothing goes out unless you send it yourself."] },
  "sign-in": { title: "How to sign in to your desk", steps: [
    "Open Sign in.", "Type your desk name.", "Type your desk code.", "Or use your email and password.",
    "Tap sign in.", "Your Queue opens."] }
};
const WATCH_LABEL = "Watch how";
// The five videos and their posters, pinned byte for byte. Swapped or re-made files fail until a person reviews them and updates these.
const MEDIA_SHA = {
  "drop-work": ["f7c3248d105371d370e6ac54d1215c46a4f516db92e138194245067c663401ec", "a099bbe48e37b8bffcfbaa773b2123444a51557d646d7f83b993009dc2b2dacc"],
  "drop-file": ["6fbb885b232e5c7800fd73e7ad2a9791efe6dc0ec3c7f41524d147d31e79d3ec", "666ae2a011c22ee7d03ee6668dee19971ad70aa66aaae2c96a634151b1b12fc8"],
  "draft-pack": ["e64ad88e2e5cdc3c435f53c0c775ec7622af90d3b998c841b9f6c542b4c22b77", "19d034d2af07d87221a62366087b447e935eae1ce613668c71a4fd2cd4d3da63"],
  "yes-stop": ["a23dde42d69894e434ecbb22ac76d9785db19ece84e2106a2db27d36437078b6", "d73990656c385c9b41db44d394fa89abb40de910b5a8ac0d597befe1661348ff"],
  "sign-in": ["2b80b520505497c419444be118abab98170b884afe0cb9299e1a73a7b7302f2b", "c0228e3ddaab1786fe22b1e0ad40e84ca317dd3e888f20889de6aa18f6101076"]
};
// onboard.html and setup.html as they are on main (281d4832), except the data-aia-nowatch marks. No new words there.
const PAGE_SHA = { "onboard.html": "59100d2aa6b23babdab441b997aa2f64ce251550730115bce801a0b64075e678", "setup.html": "d5cbf1231e1d1c758002bfbc2f44f8a088926efda58bc5ac0aaa2a0e29695871" };
// Exactly these ? buttons skip Watch how: the pages are for people with no desk yet.
const NOWATCH_ONLY = { "onboard.html": ["desk-name", "email", "desk-code"], "setup.html": ["open-desk"] };
// Pages that have their video (slice b). A page with a video shows it in place of the not-ready note.
// Slice d: the ? next to Draft a pack on Create (strings 47-49).
const PACK_TIP = { label: "More about Draft a pack", title: "Draft a pack",
  body: "Say or type what you want. Tap Draft a pack to see it first. Yes saves it on this desk. Stop clears the draft." };
const VIDEOS = ["drop-work", "drop-file", "draft-pack", "yes-stop", "sign-in"];
const MAX_MP4 = 2200000, MAX_POSTER = 200000, MIN_SEC = 30, MAX_SEC = 60;
// help.html as it is on main (281d4832). This change must not touch it.
const HELP_SHA = "e0ea4516f4d03bc856b438d313e06f8c1bcec3c6f98f0dc267d0b4146db7a3a0";
// The only tips that get a Watch how link, and where each goes. Everything else gets none.
const MAP = {
  "drop-kind": "drop-work", "drop-title": "drop-work", "drop-need": "drop-work", "drop-who": "drop-work",
  "drop-phone": "drop-work", "drop-kind-when": "drop-work", "drop-outcome": "drop-work", "more-drop": "drop-work",
  "talk": "drop-work",
  "drop-photo": "drop-file",
  "more-create": "draft-pack", "more-build": "draft-pack", "desk-ai": "draft-pack", "draft-pack": "draft-pack",
  "card-taps": "yes-stop", "yes-stop-kill": "yes-stop", "needs-you": "yes-stop", "more-queue": "yes-stop",
  "desk-name": "sign-in", "desk-code": "sign-in", "email": "sign-in", "password": "sign-in", "open-desk": "sign-in"
};
// Every visible word allowed in the article part of a page (the approved strings for this slice).
const APPROVED = [WATCH_LABEL, BACK, "Steps", NOTE, INTRO]
  .concat(Object.keys(PAGES).reduce(function (all, k) { return all.concat([PAGES[k].title], PAGES[k].steps); }, []));

let failed = 0;
let passed = 0;
function ok(cond, msg, sink) {
  if (cond) { if (!sink) { passed += 1; console.log("ok  " + msg); } return; }
  if (sink) { sink.push(msg); return; }
  failed += 1;
  console.error("FAIL " + msg);
}

function mainOf(html) {
  const m = /<main\b[^>]*>([\s\S]*?)<\/main>/.exec(html);
  return m ? m[1] : "";
}
function linesOf(fragment) {
  return fragment.replace(/<[^>]+>/g, "\n").split("\n").map(function (s) { return s.trim(); }).filter(Boolean);
}

function tipHrefs(tipSrc) {
  const sandbox = {};
  sandbox.window = sandbox;
  sandbox.document = { readyState: "complete", querySelectorAll: function () { return []; }, addEventListener: function () {} };
  sandbox.location = { pathname: "/drop", href: "" };
  sandbox.addEventListener = function () {};
  vm.runInNewContext(tipSrc, sandbox, { filename: "aia-tip.js", timeout: 3000 });
  const tip = sandbox.AIATip;
  const out = { ids: [], href: {} };
  if (!tip || typeof tip.watchHref !== "function" || !tip.tips) return null;
  Object.keys(tip.tips).forEach(function (id) { out.ids.push(id); out.href[id] = tip.watchHref(id); });
  out.unknown = tip.watchHref("no-such-tip");
  out.proto = tip.watchHref("constructor");
  return out;
}

// All rules, over a { name: text } map of files. Returns nothing; failures go to sink (mutants) or exit code.

// A small stand-in page (no browser needed) so the popup is checked by what it does, not by how its
// source reads: open it, press Tab and Shift+Tab, press Escape, tap Got it, and read the Watch how link.
function fakePage() {
  const doc = { listeners: {}, readyState: "complete", activeElement: null };
  function parseSel(one) {
    const m = { tag: "", classes: [], attrs: [], id: "" };
    one.replace(/^[a-z0-9]+/i, function (t) { m.tag = t.toLowerCase(); return ""; })
      .replace(/#([a-z0-9_-]+)/gi, function (_, i) { m.id = i; return ""; })
      .replace(/\.([a-z0-9_-]+)/gi, function (_, c) { m.classes.push(c); return ""; })
      .replace(/\[([a-z0-9_-]+)(?:="?([^"\]]*)"?)?\]/gi, function (_, a, v) { m.attrs.push([a, v]); return ""; });
    return m;
  }
  function matches(el, sel) {
    return sel.split(",").some(function (one) {
      const m = parseSel(one.trim());
      if (m.tag && el.tagName !== m.tag) return false;
      if (m.id && el.id !== m.id && el.attrs.id !== m.id) return false;
      const cls = (el.attrs["class"] || "").split(/\s+/);
      if (!m.classes.every(function (c) { return cls.indexOf(c) >= 0; })) return false;
      return m.attrs.every(function (a) { return a[1] === undefined ? a[0] in el.attrs : el.attrs[a[0]] === a[1]; });
    });
  }
  function El(tag) {
    this.tagName = tag.toLowerCase(); this.attrs = {}; this.children = []; this.parentNode = null;
    this.listeners = {}; this.style = {}; this.text = "";
  }
  El.prototype = {
    setAttribute: function (k, v) { this.attrs[k] = String(v); },
    getAttribute: function (k) { return k in this.attrs ? this.attrs[k] : null; },
    hasAttribute: function (k) { return k in this.attrs; },
    get className() { return this.attrs["class"] || ""; }, set className(v) { this.attrs["class"] = String(v); },
    get href() { return this.attrs.href || ""; }, set href(v) { this.attrs.href = String(v); },
    get target() { return this.attrs.target || ""; }, set target(v) { this.attrs.target = String(v); },
    get textContent() { return this.text + this.children.map(function (c) { return c.textContent; }).join(""); },
    set textContent(v) { this.children = []; this.text = String(v); },
    set innerHTML(html) { this.children = []; this.text = ""; addHtml(this, html); },
    insertAdjacentHTML: function (pos, html) { addHtml(this, html); },
    appendChild: function (c) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.children.push(c); return c; },
    insertBefore: function (c, ref) {
      if (c.parentNode) c.parentNode.removeChild(c);
      c.parentNode = this;
      const at = ref ? this.children.indexOf(ref) : -1;
      if (at < 0) this.children.push(c); else this.children.splice(at, 0, c);
      return c;
    },
    removeChild: function (c) { this.children = this.children.filter(function (x) { return x !== c; }); c.parentNode = null; return c; },
    all: function () { const out = []; (function walk(n) { n.children.forEach(function (c) { out.push(c); walk(c); }); })(this); return out; },
    querySelectorAll: function (sel) { return this.all().filter(function (e) { return matches(e, sel); }); },
    querySelector: function (sel) { return this.querySelectorAll(sel)[0] || null; },
    closest: function (sel) { let n = this; while (n && n.tagName) { if (matches(n, sel)) return n; n = n.parentNode; } return null; },
    addEventListener: function (t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); },
    // Like a browser: click() and dispatchEvent() run the handlers (a disabled button takes no click).
    click: function () { if (this.disabled === true) return; fire(this, "click"); },
    dispatchEvent: function (ev) { if (this.disabled === true && ev && ev.type === "click") return true; fire(this, ev && ev.type, ev); return true; },
    // Like a browser: a node that is not in the page cannot take focus.
    focus: function () { let n = this; while (n && n !== body) n = n.parentNode; if (n !== body) return; doc.activeElement = this; },
    blur: function () { if (doc.activeElement === this) doc.activeElement = body; },
    getBoundingClientRect: function () { return { left: 20, top: 100, right: 44, bottom: 124, width: 24, height: 24 }; }
  };
  function addHtml(root, html) {
    const stack = [root];
    html.replace(/<(\/?)([a-z0-9]+)([^>]*)>|([^<]+)/gi, function (_, close, tag, rest, text) {
      const top = stack[stack.length - 1];
      if (text) { top.text += text; return ""; }
      if (close) { stack.pop(); return ""; }
      const el = new El(tag);
      String(rest).replace(/([a-z-]+)="([^"]*)"/gi, function (__, k, v) { el.attrs[k] = v; return ""; });
      top.appendChild(el);
      if (!/\/\s*$/.test(rest)) stack.push(el);
      return "";
    });
  }
  const body = new El("body");
  doc.body = body; doc.documentElement = new El("html"); doc.activeElement = body;
  doc.createElement = function (t) { return new El(t); };
  doc.getElementById = function (id) { return body.all().filter(function (e) { return e.id === id || e.attrs.id === id; })[0] || null; };
  doc.querySelectorAll = function (sel) { return body.querySelectorAll(sel); };
  doc.querySelector = function (sel) { return body.querySelector(sel); };
  doc.addEventListener = function (t, fn) { (doc.listeners[t] = doc.listeners[t] || []).push(fn); };
  function fire(target, type, extra) {
    const ev = Object.assign({ type: type, target: target, defaultPrevented: false, stopped: false,
      preventDefault: function () { this.defaultPrevented = true; }, stopPropagation: function () { this.stopped = true; } }, extra || {});
    let n = target;
    while (n && !ev.stopped) { (n.listeners[type] || []).slice().forEach(function (fn) { fn(ev); }); n = n.parentNode; }
    if (!ev.stopped) (doc.listeners[type] || []).slice().forEach(function (fn) { fn(ev); });
    return ev;
  }
  return { doc: doc, body: body, El: El, fire: fire };
}

// Opens the popup for one tip id and reports what a keyboard or screen-reader person gets.
// Slice d: tap the ? next to Draft a pack (and, as a control, Draft a pack itself) on a stand-in Create page.
// Counts every request the page could make. The ? must make none and must not start a draft.
function packTipTap(tipSrc, cspSrc, which) {
  const page = fakePage();
  const counts = { fetch: 0, xhr: 0, beacon: 0 };
  const store = { aia_ws: "shop", aia_session: "session" };
  const sandbox = { document: page.doc, location: { pathname: "/create", href: "", search: "" }, innerWidth: 390, innerHeight: 844,
    addEventListener: function () {}, navigator: { userAgent: "check", sendBeacon: function () { counts.beacon += 1; return true; } },
    localStorage: { getItem: function (k) { return store[k] || null; }, setItem: function () {} },
    sessionStorage: { getItem: function () { return null; }, setItem: function () {} }, console: console,
    __note: function (k) { counts[k] += 1; } };
  // Everything put off to "later" is held, then run when we say, so a draft started later is still counted:
  // timers, intervals, setImmediate, animation frames, idle callbacks, nextTick, messages on a MessageChannel, and promise steps.
  // A throw inside any of them is kept and fails the check (nothing is swallowed).
  const tasks = [], errors = [];
  let nextId = 1;
  function later(fn, again) { const t = { id: nextId++, fn: fn, again: !!again, dead: false }; tasks.push(t); return t.id; }
  function cancel(id) { tasks.forEach(function (t) { if (t.id === id) t.dead = true; }); }
  sandbox.setTimeout = function (fn) { return typeof fn === "function" ? later(fn, false) : 0; };
  sandbox.setInterval = function (fn) { return typeof fn === "function" ? later(fn, true) : 0; };
  sandbox.setImmediate = function (fn) { return typeof fn === "function" ? later(fn, false) : 0; };
  sandbox.requestAnimationFrame = function (fn) { return later(function () { fn(0); }, false); };
  sandbox.requestIdleCallback = function (fn) { return later(function () { fn({ didTimeout: false, timeRemaining: function () { return 50; } }); }, false); };
  sandbox.clearTimeout = cancel; sandbox.clearInterval = cancel; sandbox.clearImmediate = cancel;
  sandbox.cancelAnimationFrame = cancel; sandbox.cancelIdleCallback = cancel;
  sandbox.process = { nextTick: function (fn) { later(fn, false); } };
  sandbox.Event = function (type, init) { this.type = type; this.bubbles = !!(init && init.bubbles); this.cancelable = !!(init && init.cancelable); };
  sandbox.CustomEvent = sandbox.Event; sandbox.MouseEvent = sandbox.Event; sandbox.PointerEvent = sandbox.Event;
  sandbox.MessageChannel = function () {
    const ports = [{ onmessage: null, listeners: [] }, { onmessage: null, listeners: [] }];
    ports.forEach(function (p, i) {
      const other = ports[1 - i];
      p.postMessage = function (data) {
        later(function () {
          const ev = { type: "message", data: data };
          if (typeof other.onmessage === "function") other.onmessage(ev);
          other.listeners.slice().forEach(function (fn) { fn(ev); });
        }, false);
      };
      p.addEventListener = function (t, fn) { if (t === "message") p.listeners.push(fn); };
      p.removeEventListener = function () {}; p.start = function () {}; p.close = function () {};
    });
    this.port1 = ports[0]; this.port2 = ports[1];
  };
  sandbox.queueMicrotask = function (fn) { Promise.resolve().then(fn); };
  sandbox.window = sandbox;
  const vmctx = vm.createContext(sandbox, { microtaskMode: "afterEvaluate" });
  vm.runInContext('globalThis.fetch = function () { __note("fetch"); return Promise.resolve({ ok: true, json: function () { return Promise.resolve({}); } }); };' +
    'globalThis.XMLHttpRequest = function () { __note("xhr"); this.open = function () {}; this.send = function () {}; this.setRequestHeader = function () {}; };', vmctx);
  // Run everything put off until nothing is left to run. An interval runs up to 50 ticks. A hard cap of 200 rounds stops a chain that
  // never ends; hitting the cap fails the check (drained stays false).
  let drained = true;
  function flush() {
    let round = 0;
    for (; round < 200; round++) {
      vm.runInContext("0", vmctx);
      const batch = tasks.splice(0);
      if (!batch.length) break;
      batch.forEach(function (t) {
        if (t.dead) return;
        t.ticks = (t.ticks || 0) + 1;
        try { t.fn(); } catch (e) { errors.push(String(e && e.message || e)); }
        if (t.again && !t.dead && t.ticks < 50) tasks.push(t);
        // An interval still running when its 50 ticks are used up is not dropped quietly: what it does later is unknown, so the check fails.
        else if (t.again && !t.dead) drained = false;
      });
    }
    vm.runInContext("0", vmctx);
    if (round >= 200 && tasks.some(function (t) { return !t.dead; })) drained = false;
  }
  const root = new page.El("div"); root.id = "cs";
  const draft = new page.El("button"); draft.id = "cs-draft"; draft.textContent = "Draft it";
  const words = new page.El("textarea"); words.id = "cs-words"; words.value = "Answer missed calls and text back";
  root.appendChild(words); root.appendChild(draft);
  page.body.appendChild(root);
  vm.runInContext(tipSrc, vmctx, { filename: "aia-tip.js", timeout: 3000 });
  vm.runInContext(cspSrc, vmctx, { filename: "create-speak-pack.js", timeout: 3000 });
  const out = { counts: counts, errors: errors };
  const tipBtn = page.body.querySelector("button[data-aia-tip=draft-pack]");
  const packBtn = page.doc.getElementById("cs-draft-pack");
  const review = page.doc.getElementById("cs-pack-review");
  out.found = !!tipBtn && !!packBtn && !!review;
  if (!out.found) return out;
  out.reviewHiddenAtStart = review.hidden === true;
  page.fire(which === "pack" ? packBtn : tipBtn, "click");
  flush();
  out.drained = drained;
  out.requests = counts.fetch + counts.xhr + counts.beacon;
  out.popup = !!page.body.querySelector(".aia-tip-pop");
  out.reviewHidden = review.hidden === true;
  out.packBtnFree = packBtn.disabled !== true;
  out.href = sandbox.location.href;
  return out;
}

function tipBehavior(tipSrc, id, nowatch) {
  const page = fakePage();
  const sandbox = { document: page.doc, location: { pathname: "/drop", href: "", search: "" }, innerWidth: 390, innerHeight: 844,
    addEventListener: function () {}, navigator: { userAgent: "check" }, localStorage: { getItem: function () { return null; }, setItem: function () {} },
    sessionStorage: { getItem: function () { return null; }, setItem: function () {} }, console: console,
    // No tip may call out; if one does, the stand-in answers so a late call cannot crash the check.
    fetch: function () { return Promise.resolve({ ok: true, json: function () { return Promise.resolve({}); } }); } };
  sandbox.window = sandbox;
  const btn = new page.El("button");
  btn.setAttribute("class", "aia-tip"); btn.setAttribute("type", "button"); btn.setAttribute("data-aia-tip", id);
  if (nowatch) btn.setAttribute("data-aia-nowatch", "");
  page.body.appendChild(btn);
  vm.runInNewContext(tipSrc, sandbox, { filename: "aia-tip.js", timeout: 3000 });
  const doc = page.doc;
  function popNow() { return page.body.querySelector(".aia-tip-pop"); }
  function key(k, shift) { return page.fire(doc.activeElement, "keydown", { key: k, shiftKey: !!shift }); }
  const out = {};
  btn.focus();
  page.fire(btn, "click");
  let pop = popNow();
  out.opened = !!pop;
  if (!pop) return out;
  const items = pop.querySelectorAll("a, button");
  const head = items[0], tail = items[items.length - 1];
  out.labels = items.map(function (i) { return i.textContent; });
  out.title = pop.querySelector("h3") ? pop.querySelector("h3").textContent : "";
  out.body = pop.querySelector("p") ? pop.querySelector("p").textContent : "";
  out.focusIn = doc.activeElement === head;
  out.expanded = btn.getAttribute("aria-expanded");
  tail.focus(); key("Tab", false); out.tabWraps = doc.activeElement === head;
  head.focus(); key("Tab", true); out.shiftTabWraps = doc.activeElement === tail;
  const w = pop.querySelector(".watch");
  out.watch = w ? { href: w.getAttribute("href"), target: w.getAttribute("target"), rel: w.getAttribute("rel") } : null;
  head.focus(); key("Escape", false);
  out.escapeCloses = !popNow(); out.escapeFocus = doc.activeElement === btn; out.escapeExpanded = btn.getAttribute("aria-expanded");
  page.fire(btn, "click");
  pop = popNow();
  const got = pop && pop.querySelector(".got");
  if (got) { got.focus(); page.fire(got, "click"); }
  out.gotCloses = !!got && !popNow(); out.gotFocus = doc.activeElement === btn;
  return out;
}

// Numbers of four digits or more that the recorder files may hold: sizes, times, colours, one z-index.
// 1234 is the made-up code typed in the sign-in video. A desk code or any other secret number is not on this list, so it fails the check.
const BENIGN_NUMBERS = ["00000000", "0006", "1000", "1024", "1168", "24000", "360000", "6000", "60000", "1200", "2147483647", "2200", "5000", "2800", "3000", "4000", "8000", "1234"];
const WATCH_SRC = ["build.js", "gate.js", "record.js", "tutorials.js", "voice.js"];
// Any run of four or more digits counts, whatever comes before or after it (a letter, a dot, a backslash).
function bigNumbers(src) { return (src.match(/(?<!\d)\d{4,}(?!\d)/g) || []); }
// Ways to hide a number from the scan above. None of them has a reason to be in these files.
// The one allowed use of base64 is the screencast frames from Chrome.
const FRAME_B64 = 'Buffer.from(f.data, "base64")';
function encodedForms(src0, name) {
  const src = benign(name, src0);
  // The two plain uses these files have: the frame data from Chrome, and the video's background colour.
  const text = [FRAME_B64, "color=0x0d4f4f"].reduce(function (t, ok) { return t.split(ok).join(""); }, String(src));
  const found = [];
  const rules = [
    ["char codes", /fromCharCode|fromCodePoint|charCodeAt|codePointAt/],
    ["atob or btoa", /\b(atob|btoa)\s*\(/],
    ["base64, hex or other encoded text", /["'`](base64|base64url|hex|latin1|binary|ucs2|utf16le)["'`]/],
    ["Buffer.from", /\bBuffer\s*\.\s*from\s*\(/],
    ["a hex, octal or binary number", /\b0[xob][0-9a-f]+\b/i],
    ["short digit strings glued with +", /["'`]\d{1,3}["'`]\s*\+|\+\s*["'`]\d{1,3}["'`]/],
    ["short digit strings with concat", /["'`]\d{1,3}["'`]\s*\.\s*concat\s*\(/],
    ["a list of numbers joined", /\[\s*["'`]?\d+["'`]?\s*(,\s*["'`]?\d+["'`]?\s*)+,?\s*\]\s*\.\s*join\b/],
    ["a list of numbers with a long number or four or more numbers, mapped or reduced", /\[\s*(?:["'`]?\d+["'`]?\s*,\s*)*["'`]?\d{2,}["'`]?\s*(?:,\s*["'`]?\d+["'`]?\s*)*\]\s*\.\s*(map|reduce|forEach)\b|\[\s*(?:["'`]?\d+["'`]?\s*,\s*){3,}["'`]?\d+["'`]?\s*\]\s*\.\s*(map|reduce|forEach)\b/],
    ["a list of digit strings", /\[\s*["'`]\d{1,4}["'`]\s*(,\s*["'`]\d{1,4}["'`]\s*)+\]/],
    ["a number written out in words or letters split by a mark", /\b\d{1,2}\s*[-_.\s]\s*\d{1,2}\s*[-_.\s]\s*\d{1,2}\s*[-_.\s]\s*\d{1,2}\b(?!\s*(px|ms|s|%|fps|k))/]
  ];
  rules.forEach(function (r) { if (r[1].test(text)) found.push(r[0]); });
  return found;
}
// The secret itself, when it is in the environment: plain, reversed, in base64, hex, and as char codes.
function secretForms(val) {
  const rev = val.split("").reverse().join("");
  const b64 = Buffer.from(val).toString("base64");
  return [val, rev, b64, b64.replace(/=+$/, ""), Buffer.from(val).toString("hex"),
    val.split("").map(function (ch) { return ch.charCodeAt(0); }).join(","), val.split("").map(function (ch) { return ch.charCodeAt(0); }).join(", ")];
}
function secretLooking(src) {
  return /["'`][A-Za-z0-9_-]{24,}["'`]/.test(src) || /\b(sk|xai|ghp|gho|pk)[-_][A-Za-z0-9]{16,}/.test(src) || /Bearer\s+[A-Za-z0-9._-]{16,}/.test(src);
}

// ---- Behavior of the recorder, run for real with a stand-in browser ----
// The recorder is run as its own program, with a stand-in for playwright. The stand-in never opens a
// browser: it notes what the recorder asks for and drives the request guard by hand.
// A made-up code stands in for the desk owner code. The real one is never needed here.
const FAKE_CODE = "6204";
const STUB_INDEX = fs.readFileSync(path.join(__dirname, "watch-stand-in-browser.js"), "utf8");
const STUB_PRELOAD = fs.readFileSync(path.join(__dirname, "watch-stand-in-preload.js"), "utf8");

function runRecorder(tmp, n, slug, env) {
  const log = path.join(tmp, "stub-" + n + ".log");
  const home = path.join(tmp, "home");
  fs.mkdirSync(home, { recursive: true });
  const e = Object.assign({ PATH: process.env.PATH, HOME: home, TMPDIR: home, PLAYWRIGHT_CORE: path.join(tmp, "stub"), STUB_LOG: log,
    WATCH_WORK: path.join(tmp, "work"), WATCH_STATE: path.join(tmp, "state.json") }, env);
  const res = cp.spawnSync(process.execPath, ["-r", path.join(tmp, "stub", "preload.js"), path.join(tmp, "scripts", "watch", "record.js"), slug],
    { cwd: path.join(tmp, "run"), env: e, encoding: "utf8", timeout: 60000 });
  let events = [];
  try { events = fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map(function (l) { return JSON.parse(l); }); } catch (x) { events = []; }
  return { rc: res.status, out: String(res.stdout || "") + String(res.stderr || ""), events: events, error: res.error ? String(res.error.message) : "" };
}
function listFiles(dir, skip) {
  let out = [];
  fs.readdirSync(dir, { withFileTypes: true }).forEach(function (d) {
    const p = path.join(dir, d.name);
    if (skip.test(p)) return;
    if (d.isDirectory()) out = out.concat(listFiles(p, skip)); else out.push(p);
  });
  return out;
}
const GATE_CASES = [
  ["no host", {}],
  ["the live site", { WATCH_HOST: "https://www.automateitaway.com" }],
  ["the live site with a trailing dot", { WATCH_HOST: "https://www.automateitaway.com." }],
  ["the bare live site with a trailing dot", { WATCH_HOST: "https://automateitaway.com." }],
  ["the live site with %2E", { WATCH_HOST: "https://www.automateitaway.com%2E" }],
  ["the live site in capitals with a port", { WATCH_HOST: "https://WWW.AUTOMATEITAWAY.COM:443/" }],
  ["a raw IP", { WATCH_HOST: "http://76.76.21.21" }],
  ["a vercel.app host", { WATCH_HOST: "https://some-preview-abc123.vercel.app" }],
  ["a look-alike of localhost", { WATCH_HOST: "http://localhost.example.com" }],
  ["a login in front of localhost", { WATCH_HOST: "http://localhost@example.com" }],
  ["the live site with WATCH_ALLOW_LIVE=true", { WATCH_HOST: "https://www.automateitaway.com", WATCH_ALLOW_LIVE: "true" }],
  ["the live site with WATCH_ALLOW_LIVE=yes", { WATCH_HOST: "https://www.automateitaway.com.", WATCH_ALLOW_LIVE: "yes" }],
  ["a signed-in video with no desk code", { WATCH_HOST: "http://localhost:8123", NO_CODE: true }]
];
function runBehavior(files) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "watch-check-"));
  const out = { error: "", refusals: [], allowed: [], sinks: [] };
  try {
    fs.mkdirSync(path.join(tmp, "scripts", "watch"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "stub"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "run"), { recursive: true });
    WATCH_SRC.forEach(function (n) { fs.writeFileSync(path.join(tmp, "scripts", "watch", n), files["scripts/watch/" + n] || ""); });
    fs.writeFileSync(path.join(tmp, "stub", "index.js"), STUB_INDEX);
    fs.writeFileSync(path.join(tmp, "stub", "preload.js"), STUB_PRELOAD);
    ["drop-file"].forEach(function (slug) {
      fs.mkdirSync(path.join(tmp, "work", slug), { recursive: true });
      // One line for the title and one for each step, so every step of the video runs against the stand-in page.
      const lines = [{ dur: 0.05 }].concat(files.tutorials[slug].steps.map(function () { return { dur: 0.05 }; }));
      fs.writeFileSync(path.join(tmp, "work", slug, "voice.json"), JSON.stringify(lines));
    });
    const all = [];
    let n = 0;
    GATE_CASES.forEach(function (cs) {
      const env = Object.assign({}, cs[1]);
      const noCode = !!env.NO_CODE; delete env.NO_CODE;
      if (!noCode) env.AIA_DESK_OWNER_CODE = FAKE_CODE;
      const r = runRecorder(tmp, ++n, "drop-file", env);
      all.push(r);
      out.refusals.push({ name: cs[0], rc: r.rc, launched: r.events.some(function (e) { return e.ev === "launch"; }), net: r.events.some(function (e) { return e.ev === "net"; }) });
    });
    [["localhost", "http://localhost:8123", {}], ["127.0.0.1", "http://127.0.0.1:8123", {}], ["localhost with WATCH_ALLOW_LIVE=true", "http://localhost:8123", { WATCH_ALLOW_LIVE: "true" }], ["the live site on purpose", "https://www.automateitaway.com", { WATCH_ALLOW_LIVE: "1" }]].forEach(function (cs) {
      const r = runRecorder(tmp, ++n, "drop-file", Object.assign({ WATCH_HOST: cs[1], AIA_DESK_OWNER_CODE: FAKE_CODE }, cs[2]));
      all.push(r);
      const ev = r.events;
      const probes = ev.filter(function (e) { return e.ev === "probe"; });
      const gotos = ev.filter(function (e) { return e.ev === "goto"; });
      const sockets = ev.filter(function (e) { return e.ev === "ws"; });
      const ctxEv = ev.filter(function (e) { return e.ev === "context"; })[0];
      const init = ev.filter(function (e) { return e.ev === "init"; })[0];
      let guard = null;
      try { guard = JSON.parse(fs.readFileSync(path.join(tmp, "work", "drop-file", "guard.json"), "utf8")); } catch (x) { guard = null; }
      out.allowed.push({ name: cs[0], rc: r.rc, launched: ev.some(function (e) { return e.ev === "launch"; }),
        routed: ev.filter(function (e) { return e.ev === "route"; }).length === 1 && ev.some(function (e) { return e.ev === "route" && e.pattern === "**/*"; }),
        finishedWatch: ev.some(function (e) { return e.ev === "on" && e.name === "requestfinished"; }),
        block: !!ctxEv && ctxEv.opts && ctxEv.opts.serviceWorkers === "block",
        live: cs[0] === "the live site on purpose", host: cs[1], hostName: new URL(cs[1]).hostname, probes: probes, gotos: gotos, sockets: sockets, init: init || null, net: ev.some(function (e) { return e.ev === "net"; }),
        guardFile: !!guard && Array.isArray(guard.passedNonGet) && guard.passedNonGet.length === 0,
        launchArgs: (ev.filter(function (e) { return e.ev === "launch"; })[0] || {}).args || [],
        blockedRedirects: guard && Array.isArray(guard.blockedRedirects) ? guard.blockedRedirects : null });
      if (cs[0] === "localhost") out.init = init || null;
    });
    // The code must not come out anywhere: not in what the recorder prints, nor in any file it writes.
    out.sinks.push({ name: "printed output", leaked: all.some(function (r) { return r.out.indexOf(FAKE_CODE) >= 0; }) });
    const written = listFiles(tmp, /(^|\/)(stub-\d+\.log|stub|scripts)(\/|$)/).filter(function (p) { return !/\.jpg$/.test(p); });
    out.sinks.push({ name: "written files", leaked: written.some(function (p) { return fs.readFileSync(p, "utf8").indexOf(FAKE_CODE) >= 0; }), count: written.length });
  } catch (e) { out.error = String(e && e.message); }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  return out;
}
const BEHAVIOR_CACHE = {};
function behavior(files) {
  const key = require("crypto").createHash("sha1").update(WATCH_SRC.map(function (n) { return files["scripts/watch/" + n] || ""; }).join("\u0000")).digest("hex");
  if (!BEHAVIOR_CACHE[key]) BEHAVIOR_CACHE[key] = runBehavior(files);
  return BEHAVIOR_CACHE[key];
}
// A small stand-in page, only enough to run the recorder's blur script and look at what it did.
function blurRun(init) {
  function textNode(v) { return { nodeType: 3, nodeValue: v, parentNode: null, get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; } }; }
  function el(tag) {
    const e = { nodeType: 1, tagName: String(tag).toUpperCase(), children: [], parentNode: null, className: "", id: "", style: {}, attrs: {} };
    e.appendChild = function (ch) {
      if (ch.nodeType === 11) { ch.children.slice().forEach(function (x) { e.appendChild(x); }); ch.children = []; return ch; }
      if (ch.parentNode) ch.parentNode.children = ch.parentNode.children.filter(function (x) { return x !== ch; });
      ch.parentNode = e; e.children.push(ch); return ch;
    };
    e.replaceChild = function (nw, old) {
      const at = e.children.indexOf(old);
      const list = nw.nodeType === 11 ? nw.children.slice() : [nw];
      list.forEach(function (x) { x.parentNode = e; });
      e.children.splice.apply(e.children, [at, 1].concat(list));
      old.parentNode = null;
      if (nw.nodeType === 11) nw.children = [];
      return old;
    };
    e.querySelectorAll = function () { return []; };
    e.setAttribute = function (k, v) { e.attrs[k] = v; };
    e.getAttribute = function (k) { return k in e.attrs ? e.attrs[k] : null; };
    e.closest = function (sel) {
      const parts = sel.split(",").map(function (s) { return s.trim(); });
      for (let n = e; n && n.nodeType === 1; n = n.parentNode) {
        if (parts.some(function (p) { return p[0] === "." ? (" " + n.className + " ").indexOf(" " + p.slice(1) + " ") >= 0 : p[0] === "#" ? n.id === p.slice(1) : n.tagName === p.toUpperCase(); })) return n;
      }
      return null;
    };
    Object.defineProperty(e, "textContent", { get: function () { return e.children.map(function (ch) { return ch.nodeType === 3 ? ch.nodeValue : ch.textContent; }).join(""); },
      set: function (v) { const t = textNode(String(v)); t.parentNode = e; e.children = [t]; } });
    return e;
  }
  const html = el("html"), head = el("head"), body = el("body");
  html.appendChild(head); html.appendChild(body);
  const doc = { head: head, body: body, documentElement: html, readyState: "complete", createElement: el, createTextNode: textNode,
    createDocumentFragment: function () { return { nodeType: 11, children: [], appendChild: function (ch) { ch.parentNode = this; this.children.push(ch); return ch; } }; },
    createTreeWalker: function (root) {
      const list = [];
      (function walk(n) { n.children.forEach(function (ch) { if (ch.nodeType === 3) list.push(ch); else walk(ch); }); })(root);
      let i = 0;
      return { nextNode: function () { return list[i++] || null; } };
    },
    getElementById: function (id) { let found = null; (function walk(n) { n.children.forEach(function (ch) { if (ch.nodeType === 1) { if (ch.id === id) found = ch; walk(ch); } }); })(html); return found; },
    addEventListener: function () {} };
  // Places a page script could park or read a value: both storages, the title and cookies. The code may be in none of them.
  const kept = { local: {}, session: {}, cookies: [], title: "" };
  function storage(o) {
    return { setItem: function (k, v) { o[k] = String(v); }, getItem: function (k) { return Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null; },
      removeItem: function (k) { delete o[k]; }, clear: function () { Object.keys(o).forEach(function (k) { delete o[k]; }); }, key: function (i) { return Object.keys(o)[i] || null; } };
  }
  Object.defineProperty(doc, "title", { get: function () { return kept.title; }, set: function (v) { kept.title = String(v); } });
  Object.defineProperty(doc, "cookie", { get: function () { return kept.cookies.join("; "); }, set: function (v) { kept.cookies.push(String(v)); } });
  const p = el("p");
  const t1 = textNode("Your desk code is " + FAKE_CODE + " and stays private");
  const t2 = textNode("Write to me@example.com today");
  p.appendChild(t1); p.appendChild(t2); body.appendChild(p);
  const box = { document: doc, NodeFilter: { SHOW_TEXT: 4 }, MutationObserver: function () { this.observe = function () {}; }, setTimeout: setTimeout, console: console,
    localStorage: storage(kept.local), sessionStorage: storage(kept.session) };
  box.window = box;
  const ctx = vm.createContext(box);
  const fn = vm.runInContext("(" + init.src + ")", ctx);
  fn(init.arg);
  const texts = [];
  (function walk(n) { n.children.forEach(function (ch) { if (ch.nodeType === 3) texts.push(ch); else walk(ch); }); })(html);
  const styleText = [];
  (function walk(n) { n.children.forEach(function (ch) { if (ch.nodeType === 1) { if (ch.tagName === "STYLE") styleText.push(ch.textContent); walk(ch); } }); })(html);
  const css = styleText.join("\n");
  // The code may live only inside the blur pattern's closure: not on any global, not in any attribute, class, id or style.
  function holds(v, depth) {
    if (v === null || v === undefined) return false;
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean" || typeof v === "function") return String(v).indexOf(FAKE_CODE) >= 0;
    if (typeof v === "object" && depth < 3) { try { return Object.keys(v).some(function (k) { return holds(v[k], depth + 1); }); } catch (e) { return false; } }
    return false;
  }
  const globalsLeak = Object.getOwnPropertyNames(box).filter(function (k) { return ["document", "window", "console", "NodeFilter", "MutationObserver", "setTimeout"].indexOf(k) < 0; }).some(function (k) { return holds(box[k], 0); });
  let domLeak = false;
  if (holds(html.attrs, 0)) domLeak = true;
  (function walk(n) { n.children.forEach(function (ch) { if (ch.nodeType !== 1) return; if (holds(ch.attrs, 0) || String(ch.className).indexOf(FAKE_CODE) >= 0 && ch.className.indexOf("rec-blur") < 0 || String(ch.id).indexOf(FAKE_CODE) >= 0 || holds(ch.style, 0)) domLeak = true; walk(ch); }); })(html);
  if (css.indexOf(FAKE_CODE) >= 0) domLeak = true;
  const storageLeak = holds(kept.local, 0) || holds(kept.session, 0) || holds(kept.cookies, 0) || kept.title.indexOf(FAKE_CODE) >= 0 || String(doc.title).indexOf(FAKE_CODE) >= 0 || String(doc.cookie).indexOf(FAKE_CODE) >= 0;
  const amounts = (css.match(/blur\((\d+(?:\.\d+)?)px\)/g) || []).map(function (x) { return parseFloat(x.slice(5)); });
  return {
    wrapped: texts.filter(function (x) { return x.nodeValue.indexOf(FAKE_CODE) >= 0; }).every(function (x) { return x.parentNode && x.parentNode.className.indexOf("rec-blur") >= 0; }) && texts.some(function (x) { return x.nodeValue.indexOf(FAKE_CODE) >= 0; }),
    emailWrapped: texts.some(function (x) { return x.nodeValue === "me@example.com" && x.parentNode.className.indexOf("rec-blur") >= 0; }),
    amounts: amounts, css: css, ring: typeof box.__recRing === "function", globalsLeak: globalsLeak, domLeak: domLeak, storageLeak: storageLeak
  };
}

// ---- scripts/watch: no network, and no numbers or text built to hide a code ----
// Each file may load only these modules. child_process is for the local programs ffmpeg, ffprobe and piper (no network).
const WATCH_REQUIRES = {
  "build.js": ["fs", "path", "child_process", "./tutorials"],
  "voice.js": ["fs", "path", "child_process", "./tutorials"],
  "record.js": ["fs", "path", "./tutorials", "./gate", "playwright-core"],
  "tutorials.js": [],
  "gate.js": []
};
// Numbers of three or more digits that may appear (comments aside), each with its reason. Anything else fails.
const WATCH_NUMBERS = {
  "build.js": { "100": "centiseconds per second", "150": "caption bar height in px, and audio delay in ms", "540": "video width in px", "1000": "milliseconds per second",
    "1024": "bytes per KB", "1168": "video height in px", "6000": "centiseconds per minute", "24000": "audio sample rate in Hz", "60000": "milliseconds per minute", "360000": "centiseconds per hour" },
  "gate.js": { "127": "the loopback address 127.0.0.1" },
  "record.js": { "600": "a wait in ms", "1234": "a made-up desk code typed in the sign-in clip (not a real code)", "8000": "a timeout in ms", "301": "a redirect status", "302": "a redirect status", "303": "a redirect status", "307": "a redirect status", "308": "a redirect status", "158": "amber of the tap ring (rgba 245,158,11)", "245": "amber of the tap ring (rgba 245,158,11)", "200": "HTTP status of a made-up answer",
    "100": "a scroll offset in px", "120": "height of the bottom tab strip in px", "170": "bottom space kept clear of the tab bar in px",
    "300": "a wait in ms", "390": "phone width in px", "400": "a wait in ms", "450": "a wait in ms", "500": "a wait in ms", "700": "a wait in ms", "800": "a wait in ms", "844": "phone height in px",
    "1000": "milliseconds per second", "1200": "a wait in ms", "2200": "quiet time after a line, in ms", "5000": "a timeout in ms", "60000": "a minute in ms (age of a practice card)",
    "2147483647": "largest z-index, so the tap ring is on top" },
  "tutorials.js": { "2800": "quiet time after a line, in ms", "3000": "quiet time after a line, in ms" },
  "voice.js": {}
};
// Exact text that is allowed even though it looks like a hidden number or a built name. A changed copy no longer matches and fails.
const BENIGN_TEXT = {
  "build.js": [
    ["the JPEG marker bytes read to learn a frame's size", "function jpegSize(file) {\n  const b = fs.readFileSync(file);\n  for (let i = 2; i < b.length - 9;) {\n    if (b[i] !== 0xff) { i++; continue; }\n    const m = b[i + 1];\n    if (m >= 0xc0 && m <= 0xc3) return b.readUInt16BE(i + 7) + \"x\" + b.readUInt16BE(i + 5);\n    i += 2 + b.readUInt16BE(i + 2);\n  }\n  return \"\";\n}"],
    ["a count of frames per size, keyed by the size text", "sizes[\"#\" + z] = (sizes[\"#\" + z] || 0) + 1;"]
  ]
};
function benign(name, src) {
  return (BENIGN_TEXT[name] || []).reduce(function (t, pair) { return t.split(pair[1]).join(""); }, String(src));
}
function stripComments(src) {
  return String(src).replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map(function (l) { return l.replace(/(^|\s)\/\/.*$/, "$1"); }).join("\n");
}
function netProblems(name, src) {
  const text = stripComments(src), bad = [];
  const allowed = WATCH_REQUIRES[name] || [];
  (text.match(/\brequire\s*\(([^)]*)\)/g) || []).forEach(function (m) {
    const arg = m.replace(/^require\s*\(\s*/, "").replace(/\s*\)$/, "");
    const lit = arg.match(/^["']([^"']+)["']$/);
    if (lit) { if (allowed.indexOf(lit[1]) < 0) bad.push("loads " + lit[1]); }
    else if (!(name === "record.js" && arg === "process.env.PLAYWRIGHT_CORE")) bad.push("loads something by a computed name");
  });
  // require may only be called by name, with a plain text argument: no alias, no require passed around, no other road to a module.
  if (/\brequire\b(?!\s*\()/.test(text)) bad.push("require used as a value (an alias, or passed around)");
  if (/\b(createRequire|mainModule|module\s*\.\s*(require|constructor|children|parent)|process\s*\.\s*(binding|dlopen|mainModule))\b/.test(text)) bad.push("another road to load a module");
  if (/\bimport\s*\(/.test(text)) bad.push("a dynamic import");
  if (text.indexOf('require("child_process")') >= 0 && text.indexOf('const { execFileSync } = require("child_process");') < 0) bad.push("child_process used for more than execFileSync");
  if (/\bimport\b\s*(\(|[\w{*"'])/.test(text)) bad.push("import");
  if (/\b(XMLHttpRequest|WebSocket|EventSource|sendBeacon)\b/.test(text.replace(/ctx\.routeWebSocket|routeWebSocket/g, ""))) bad.push("a browser network name");
  if (/\bfetch\b/.test(text.split("route.fetch(").join(""))) bad.push("fetch");
  if (/\b(eval|Function)\s*\(|new\s+Function\b|process\.(binding|dlopen)/.test(text)) bad.push("eval or Function");
  if (/\b(globalThis|global|window|self)\s*\[/.test(text)) bad.push("a global looked up by name");
  if (/\b(spawn|spawnSync|execSync|execFile|fork)\b/.test(text) || /(?<![\w.])exec\s*\(/.test(text)) bad.push("a program started by another call than execFileSync");
  (text.match(/execFileSync\s*\(\s*[^,)]*/g) || []).forEach(function (m) {
    const first = m.replace(/^execFileSync\s*\(\s*/, "");
    if (["\"ffmpeg\"", "\"ffprobe\"", "piper"].indexOf(first) < 0) bad.push("runs " + first);
  });
  (text.match(/https?:\/\/[^\s"'`)]+/g) || []).forEach(function (u) { if (!/^http:\/\/(localhost|127\.0\.0\.1)/.test(u)) bad.push("the address " + u); });
  return bad;
}
function literalProblems(name, src) {
  // The one plain use of parseFloat: reading the length of a clip from ffprobe.
  const text = stripComments(benign(name, src)).split('parseFloat(execFileSync("ffprobe", ').join('(execFileSync("ffprobe", '), bad = [];
  const okNums = WATCH_NUMBERS[name] || {};
  (text.match(/(?<![A-Za-z_$#.\d])\d[\d_]*\d(?![A-Za-z_$])/g) || []).forEach(function (n) {
    if (n.indexOf("_") >= 0) bad.push("number with a separator " + n);
    else if (n.length >= 3 && !Object.prototype.hasOwnProperty.call(okNums, n)) bad.push("number " + n);
  });
  if (/\\x[0-9a-fA-F]{2}|\\u[0-9a-fA-F{]/.test(text.split('join("\\\\u003c")').join(""))) bad.push("an \\x or \\u escape");
  if (/\b(parseInt|parseFloat|BigInt)\b|\.toString\(\s*\d|\bNumber\s*\(\s*["'`]/.test(text)) bad.push("a number read from text or written in another base");
  if (/\[\s*["'`][^"'`\]]*["'`]\s*\+|\+\s*["'`][^"'`\]]*["'`]\s*\]/.test(text)) bad.push("a name built by joining strings");
  if (/\$\{\s*\d+\s*\}|\$\{\s*["'`]/.test(text)) bad.push("a number or text built inside a template");
  if (/(?<![\w"'`\\])(["'`])\1\s*\+\s*[A-Za-z_$(]|[\w$)\]]\s*\+\s*(["'`])\2(?![\w"'`])\s*\+/.test(text)) bad.push("digits glued with an empty string");
  if (/\b\d+\.\d{2,}/.test(text)) bad.push("a decimal number with two or more decimals");
  if (/\.\s*reverse\s*\(/.test(text)) bad.push("reverse()");
  return bad;
}

function vttCues(text) {
  const out = [];
  function sec(t) { const p = t.split(":").map(Number); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1]; }
  String(text).replace(/\r/g, "").split(/\n\n+/).forEach(function (block) {
    const lines = block.split("\n").filter(Boolean);
    const at = lines.findIndex(function (l) { return l.indexOf("-->") > 0; });
    if (at < 0) return;
    const m = lines[at].split("-->").map(function (x) { return x.trim(); });
    out.push({ start: sec(m[0]), end: sec(m[1]), text: lines.slice(at + 1).join(" ") });
  });
  return out;
}
// Length of an MP4 from its movie header, without any tool.
function mp4Seconds(buf) {
  const i = buf.indexOf("mvhd");
  if (i < 0) return 0;
  const v = buf[i + 4];
  const scale = v === 1 ? buf.readUInt32BE(i + 24) : buf.readUInt32BE(i + 16);
  const dur = v === 1 ? Number(buf.readBigUInt64BE(i + 28)) : buf.readUInt32BE(i + 20);
  return scale ? dur / scale : 0;
}

function rules(files, sink) {
  Object.keys(PAGES).forEach(function (slug) {
    const rel = "watch/" + slug + ".html";
    const html = files[rel] || "";
    const p = PAGES[slug];
    ok(html.length > 0, rel + " exists", sink);
    const t = /<title>([\s\S]*?)<\/title>/.exec(html);
    ok(!!t && t[1] === p.title, rel + " title is the approved title", sink);
    const main = mainOf(html);
    const lines = linesOf(main);
    const hasVideo = VIDEOS.indexOf(slug) >= 0;
    const want = (hasVideo ? [p.title, INTRO, "Steps"] : [p.title, INTRO, NOTE, "Steps"]).concat(p.steps, [BACK]);
    ok(JSON.stringify(lines) === JSON.stringify(want), rel + " shows exactly the approved words, in order", sink);
    ok(lines.every(function (l) { return APPROVED.indexOf(l) >= 0; }), rel + " has no word outside the approved strings", sink);
    const vlabel = ' aria-label="' + p.title + '"';
    ok(!/\b(alt|title|aria-label|placeholder|value|label)\s*=/.test(main.split(vlabel).join("")), rel + " main has no hidden attribute words (the video's name is the title)", sink);
    if (hasVideo) {
      const vids = main.match(/<video\b[^>]*>/g) || [];
      const vtag = vids[0] || "";
      ok(vids.length === 1 && !/<(img|iframe|script|audio|embed|object)\b/i.test(main), rel + " main has one video and no other media", sink);
      ok(/\scontrols\b/.test(vtag) && /\splaysinline\b/.test(vtag) && !/autoplay|muted|loop/i.test(vtag), rel + " video has controls and does not play on its own", sink);
      ok(/\spreload="none"/.test(vtag), rel + " video loads nothing until it is played (preload none)", sink);
      ok(vtag.indexOf(vlabel) > 0 && vtag.indexOf(' poster="/watch/video/' + slug + '.jpg"') > 0, rel + " video is named by its title and has its poster", sink);
      ok(main.indexOf('<source src="/watch/video/' + slug + '.mp4" type="video/mp4">') > 0, rel + " video plays /watch/video/" + slug + ".mp4", sink);
      ok(main.indexOf('<track kind="captions" src="/watch/video/' + slug + '.vtt" srclang="en" default>') > 0, rel + " video has its captions on by default", sink);
      ok(main.indexOf("watch-note") < 0 && main.indexOf(NOTE) < 0, rel + " no longer shows the not-ready note", sink);
      const md = files["media:" + slug] || {};
      ok(md.mp4 > 0 && md.mp4 <= MAX_MP4, rel + " video is under 2.2 MB", sink);
      ok(md.seconds >= MIN_SEC && md.seconds <= MAX_SEC, rel + " video is 30 to 60 seconds", sink);
      ok(md.poster > 0 && md.poster <= MAX_POSTER, rel + " poster is under 200 KB", sink);
      const cues = vttCues(md.vtt || "");
      ok(JSON.stringify(cues.map(function (c) { return c.text; })) === JSON.stringify([p.title].concat(p.steps)), rel + " captions say the title, then the steps, word for word", sink);
      ok(cues.length > 0 && cues.every(function (c, i) { return c.end > c.start && (i === 0 || c.start >= cues[i - 1].end - 0.001); }) && cues[cues.length - 1].end <= md.seconds + 0.5, rel + " captions run in order inside the video", sink);
      const tut = (files.tutorials || {})[slug] || {};
      ok(tut.title === p.title && JSON.stringify(tut.steps) === JSON.stringify(p.steps), rel + " the recorder speaks the same words as the page", sink);
    } else {
      ok(!/<(video|img|iframe|script|source|track)\b/i.test(main), rel + " main has no video or media yet", sink);
      ok(new RegExp('<p class="watch-note"[^>]*role="status"[^>]*>' + NOTE.replace(/\./g, "\\.") + "</p>").test(main), rel + " shows the video-not-ready note as a status", sink);
    }
    ok(/<ol\b[^>]*>[\s\S]*<\/ol>/.test(main) && /<h2\b[^>]*>Steps<\/h2>/.test(main), rel + " lists the steps as a numbered list under Steps", sink);
    ok(new RegExp('<a class="edit" href="/desk">' + BACK + "</a>").test(main), rel + " links Back to the desk to /desk", sink);
    ok(!/\b(PASS|FAIL|Probe|Ramp|Switch|Counter|Build lead|SHA|HOLD|Collect)\b/.test(main), rel + " has no internal words", sink);
    const refs = (html.match(/\b(?:href|src)="[^"]*"/g) || []).map(function (a) { return a.replace(/^[a-z]+="|"$/g, ""); });
    ok(refs.length > 0 && refs.every(function (r) { return r.charAt(0) === "/" || r.indexOf("#") === 0; }), rel + " uses only absolute asset and link paths", sink);
    ok(/<html lang="en">/.test(html) && /name="viewport"/.test(html), rel + " has a language and a phone viewport", sink);
    ok(/focus-visible/.test(html), rel + " keeps a visible focus ring", sink);
    ok(/\.edit\{[^}]*min-height:44px/.test(html), rel + " back link is at least 44px tall", sink);
    ok(/src="\/desk-nav\.js"/.test(html) && /class="desk-tabs"/.test(html) && /id="desk-nav"/.test(html), rel + " keeps the desk tabs", sink);
  });

  const tipSrc = files["aia-tip.js"] || "";
  let info = null;
  try { info = tipHrefs(tipSrc); } catch (e) { info = null; }
  ok(!!info, "aia-tip.js loads and exports watchHref", sink);
  if (info) {
    const mapped = info.ids.filter(function (id) { return info.href[id] !== ""; });
    ok(Object.keys(MAP).every(function (id) { return info.ids.indexOf(id) >= 0; }), "every mapped tip id is a real tip", sink);
    ok(Object.keys(MAP).every(function (id) { return info.href[id] === "/watch/" + MAP[id]; }), "each related tip links to its own /watch page", sink);
    ok(mapped.length === Object.keys(MAP).length && mapped.every(function (id) { return MAP[id]; }), "only the " + Object.keys(MAP).length + " related tips get a Watch how link", sink);
    ok(info.unknown === "" && info.proto === "", "an unknown tip id gets no link", sink);
    ok(info.ids.filter(function (id) { return !MAP[id]; }).every(function (id) { return info.href[id] === ""; }), "every other tip gets no link", sink);
  }
  ok(tipSrc.split(">" + WATCH_LABEL + "</a>").length === 2, "aia-tip.js has the Watch how label once", sink);
  ok(/\(watch \? "<a class=\\"watch\\" href=\\"\\">Watch how<\/a>" : ""\)/.test(tipSrc), "the Watch how link is built only when the tip has a page", sink);
  ok(tipSrc.indexOf('class=\\"ask\\" href=\\"\\">Ask AIA</a>') > 0 && tipSrc.indexOf('class=\\"got\\">Got it</button>') > 0, "Ask AIA and Got it stay", sink);
  const posAsk = tipSrc.indexOf(">Ask AIA</a>"), posWatch = tipSrc.indexOf(">" + WATCH_LABEL + "</a>"), posGot = tipSrc.indexOf(">Got it</button>");
  ok(posAsk > 0 && posAsk < posWatch && posWatch < posGot, "Watch how sits between Ask AIA and Got it", sink);
  ok(/first\.focus\(/.test(tipSrc) && /close\(true\)/.test(tipSrc) && /ev\.key === "Escape"\) close\(true\)/.test(tipSrc), "focus moves into the popup, and Escape and Got it give it back", sink);
  ok(/ev\.key !== "Tab"/.test(tipSrc) && /shiftKey/.test(tipSrc), "Tab and Shift+Tab stay inside the popup", sink);
  ok(/location\.href = askHref\(id\)/.test(tipSrc), "Ask AIA still opens Help chat", sink);
  // Behavior, in a stand-in page: one mapped tip per topic, and one tip with no page.
  const unmapped = info ? info.ids.filter(function (id) { return !MAP[id]; })[0] : "";
  ["drop-kind", "drop-photo", "more-create", "yes-stop-kill", "desk-code", "draft-pack", unmapped].forEach(function (id) {
    let b = null;
    try { b = tipBehavior(tipSrc, id); } catch (e) { b = { error: e.message }; }
    const topic = MAP[id];
    ok(!!b.opened, "tip " + id + ": the popup opens", sink);
    ok(b.focusIn === true && b.expanded === "true", "tip " + id + ": focus moves into the popup when it opens", sink);
    ok(b.tabWraps === true, "tip " + id + ": Tab on the last action goes to the first", sink);
    ok(b.shiftTabWraps === true, "tip " + id + ": Shift+Tab on the first action goes to the last", sink);
    ok(b.escapeCloses === true && b.escapeFocus === true && b.escapeExpanded === "false", "tip " + id + ": Escape closes and gives focus back to the ? button", sink);
    ok(b.gotCloses === true && b.gotFocus === true, "tip " + id + ": Got it closes and gives focus back to the ? button", sink);
    if (id === "draft-pack") {
      ok(b.title === PACK_TIP.title && b.body === PACK_TIP.body, "the Draft a pack tip says the approved title and words", sink);
    }
    if (topic) {
      ok(JSON.stringify(b.labels) === JSON.stringify(["Ask AIA", WATCH_LABEL, "Got it"]), "tip " + id + ": actions are Ask AIA, Watch how, Got it", sink);
      ok(!!b.watch && b.watch.href === "/watch/" + topic, "tip " + id + ": Watch how goes to exactly /watch/" + topic, sink);
      ok(!!b.watch && b.watch.target === null && b.watch.rel === null && !/javascript:/i.test(b.watch.href || ""), "tip " + id + ": Watch how opens in the same tab, with no script link", sink);
    } else {
      ok(JSON.stringify(b.labels) === JSON.stringify(["Ask AIA", "Got it"]) && b.watch === null, "tip " + id + " (no page): no Watch how link", sink);
    }
  });
  const csp = files["create-speak-pack.js"] || "";
  ok(csp.indexOf('make("button", "aia-tip", "", "?")') > 0 && csp.indexOf('setAttribute("data-aia-tip", "draft-pack")') > 0 && csp.indexOf('setAttribute("aria-label", "' + PACK_TIP.label + '")') > 0, "Create puts a ? named More about Draft a pack next to Draft a pack", sink);
  ok(csp.indexOf("row.appendChild(packTip)") > csp.indexOf("row.appendChild(packBtn)") && csp.indexOf("row.appendChild(packBtn)") > 0, "the ? sits right after the Draft a pack button", sink);
  ok(/tipLib\.paint\(\)/.test(csp) && /paint: paintTips/.test(tipSrc), "the ? gets the same icon as every other tip", sink);
  // Tapping the ? next to Draft a pack only opens the tip: no request, no draft.
  ok((csp.match(/addEventListener\("click", draftPack\)/g) || []).length === 1 && /packBtn\.addEventListener\("click", draftPack\)/.test(csp) && !/packTip\.(addEventListener|onclick)/.test(csp), "only Draft a pack itself runs a draft; the ? has no draft action", sink);
  ok(/row\.appendChild\(packTip\)/.test(csp) && !/packBtn\.appendChild\(packTip\)/.test(csp), "the ? is beside Draft a pack, not inside it", sink);
  let ctl = null, tap = null;
  try { ctl = packTipTap(tipSrc, csp, "pack"); tap = packTipTap(tipSrc, csp, "tip"); } catch (e) { ctl = { error: e.message }; tap = { error: e.message }; }
  ok(ctl.found === true && ctl.requests >= 1 && ctl.reviewHidden === false, "stand-in Create: tapping Draft a pack itself does start a draft (the check can see one)", sink);
  ok(tap.found === true && tap.reviewHiddenAtStart === true && tap.popup === true, "stand-in Create: tapping the ? opens its tip", sink);
  ok(tap.requests === 0 && tap.counts && tap.counts.fetch === 0 && tap.counts.xhr === 0 && tap.counts.beacon === 0, "stand-in Create: tapping the ? makes no request", sink);
  ok(tap.reviewHidden === true && tap.packBtnFree === true && tap.href === "", "stand-in Create: tapping the ? starts no draft and goes nowhere", sink);
  ok(tap.drained === true && ctl.drained === true, "stand-in Create: everything put off to later runs out (within 200 rounds, intervals for 50 ticks)", sink);
  ok(tap.errors && tap.errors.length === 0 && ctl.errors && ctl.errors.length === 0, "stand-in Create: nothing put off to later (timers, frames, idle, messages) throws" + (tap.errors && tap.errors.length ? ": " + tap.errors[0] : ""), sink);
  const rec = files["scripts/watch/record.js"] || "";
  ok(/serviceWorkers: "block"/.test(rec), "the recorder blocks service workers, so no request skips the guard", sink);
  const readBlock = rec.indexOf('if (m === "GET" || m === "HEAD" || m === "OPTIONS") {');
  const fakeAt = rec.indexOf('return route.fulfill({ status: 200, contentType: "application/json", headers: { "x-watch-guard": "fake" }');
  ok(readBlock > 0 && fakeAt > readBlock && !/route\.continue\(/.test(rec) && rec.split("maxRedirects: 0").length === 3 && rec.indexOf("return handOver(route, q, got);") > readBlock && rec.indexOf("return handOver(route, q, got);") < fakeAt && rec.indexOf("route.fulfill({ response: got.res })") > 0 && rec.split("route.fulfill({ response: got.res })").length === 2, "the recorder reads every page itself with redirects off and never hands a read to Chrome with route.continue()", sink);
  ok(/guard\.passedNonGet\.push/.test(rec) && /x-watch-guard/.test(rec), "the recorder proves no other request got through", sink);
  // The recorder is safe to keep in a public repo: no secret in it, no host default, writes always stopped, private words blurred.
  const watchSrc = {};
  WATCH_SRC.forEach(function (n) { watchSrc[n] = files["scripts/watch/" + n] || ""; });
  ok(WATCH_SRC.every(function (n) { return watchSrc[n].length > 0; }), "the recorder files are all there", sink);
  ok(WATCH_SRC.every(function (n) { return bigNumbers(watchSrc[n]).every(function (x) { return BENIGN_NUMBERS.indexOf(x) >= 0; }); }), "no number of four digits or more in scripts/watch except plain sizes and times (no desk code)", sink);
  ok(WATCH_SRC.every(function (n) { return !secretLooking(watchSrc[n]); }), "nothing in scripts/watch looks like a key or token", sink);
  WATCH_SRC.forEach(function (n) {
    const np = netProblems(n, watchSrc[n]);
    ok(np.length === 0, "scripts/watch/" + n + " makes no network request of its own and loads only what it needs" + (np.length ? ": " + np.join(", ") : ""), sink);
    const lp = literalProblems(n, watchSrc[n]);
    ok(lp.length === 0, "scripts/watch/" + n + " has no unlisted number of 3+ digits, no escapes, no radix, no built names" + (lp.length ? ": " + lp.join(", ") : ""), sink);
  });
  ok(WATCH_SRC.every(function (n) { return encodedForms(watchSrc[n], n).length === 0; }), "nothing in scripts/watch hides a number: no char codes, base64, hex, split strings or joined number lists", sink);
  ["AIA_DESK_OWNER_CODE", "AIA_DESK_PASSWORD", "XAI_API_KEY"].forEach(function (name) {
    const val = process.env[name] || "";
    if (val.length >= 4) ok(WATCH_SRC.every(function (n) { return secretForms(val).every(function (form) { return watchSrc[n].indexOf(form) < 0; }); }), "scripts/watch holds no copy of the secret set in " + name + ", plain or encoded", sink);
  });
  // Every page.goto stays on the host the recorder started on: the one start page, built from the cleaned host.
  ok((rec.match(/\.goto\(/g) || []).length === 2 && /page\.goto\(BASE \+ t\.start, /.test(rec) && /h\.page\.goto\(BASE \+ "\/login", /.test(rec), "the recorder has two page.goto calls, the start page and the sign-in page, both on the cleaned host, and nav() makes none", sink);
  ok(/const LIVE = process\.env\.WATCH_ALLOW_LIVE === "1";/.test(rec) && /if \(!LIVE && !sameHost\(u\.hostname, gate\.host\)\) \{ guard\.blockedHosts\.push\(u\.hostname\); return route\.abort\("blockedbyclient"\); \}/.test(rec), "the recorder stops any read to another host unless WATCH_ALLOW_LIVE is exactly 1", sink);
  ok(!/WATCH_BASE/.test(rec) && !/\|\|\s*["'`]https?:/.test(rec) && !/=\s*["'`]https?:\/\/[^"'`]*["'`];/.test(rec), "the recorder has no default host", sink);
  const gateSrc = watchSrc["gate.js"];
  ok(/hostGate\(process\.env\.WATCH_HOST, process\.env\)/.test(rec) && /if \(!gate\.ok\) \{ console\.error\(gate\.say\); process\.exit\(1\); \}/.test(rec) && /const BASE = gate\.base;/.test(rec), "the recorder asks the host gate first and stops when it says no", sink);
  ok(/env\.WATCH_ALLOW_LIVE === "1"/.test(gateSrc) && /HERE\.indexOf\(host\) < 0/.test(gateSrc) && /const HERE = \["localhost", "127\.0\.0\.1"\];/.test(gateSrc) && /replace\(\/\\\.\+\$\/, ""\)/.test(gateSrc), "the host gate allows only localhost and 127.0.0.1 unless WATCH_ALLOW_LIVE is exactly 1, and strips trailing dots", sink);
  // The recorder, run for real against a stand-in browser.
  // The stand-in page itself: focus() on a node that is not in the page does nothing.
  const probe = fakePage();
  const loose = new probe.El("button"), placed = new probe.El("button");
  probe.body.appendChild(placed);
  loose.focus();
  const afterLoose = probe.doc.activeElement;
  placed.focus();
  ok(afterLoose === probe.body && probe.doc.activeElement === placed, "the stand-in page gives focus only to a node that is in the page", sink);
  // sameHost compares whole cleaned names: nothing that merely ends or starts like the host, and localhost is not 127.0.0.1.
  let gm = null;
  try { const mod = { exports: {} }; new Function("module", "exports", "require", files["scripts/watch/gate.js"] || "")(mod, mod.exports, require); gm = mod.exports; } catch (e) { gm = null; }
  const same = function (a, b) { try { return gm.sameHost(a, b); } catch (e) { return "threw"; } };
  ok(!!gm && [["localhost", "localhost"], ["LOCALHOST", "localhost"], ["localhost.", "localhost"], ["localhost%2E", "localhost"], ["127.0.0.1", "127.0.0.1"], ["127.0.0.1.", "127.0.0.1"]].every(function (p) { return same(p[0], p[1]) === true; }), "sameHost says yes to the same name in capitals, with a trailing dot or with %2E", sink);
  ok(!!gm && [["evil-localhost", "localhost"], ["localhost.evil.com", "localhost"], ["xlocalhost", "localhost"], ["127.0.0.1.evil.com", "127.0.0.1"], ["x127.0.0.1", "127.0.0.1"], ["localhost", "127.0.0.1"], ["127.0.0.1", "localhost"], ["", "localhost"], ["localhost", ""], ["www.automateitaway.com", "localhost"]].every(function (p) { return same(p[0], p[1]) === false; }), "sameHost says no to a name that only ends or starts like the host, to localhost vs 127.0.0.1, and to empty names", sink);
  ok(!!gm && gm.resolverRules("127.0.0.1") === "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1" && gm.resolverRules("localhost") === "MAP * ~NOTFOUND, EXCLUDE localhost", "Chrome's name rule shuts every name except the recorded host", sink);
  const bh = behavior(files);
  ok(!bh.error, "the stand-in browser run worked" + (bh.error ? ": " + bh.error : ""), sink);
  GATE_CASES.forEach(function (cs) {
    const got = bh.refusals.filter(function (x) { return x.name === cs[0]; })[0] || {};
    ok(got.rc !== 0 && got.rc !== undefined && got.rc !== null && got.launched === false && got.net === false, "the recorder refuses before any browser opens: " + cs[0], sink);
  });
  bh.allowed.forEach(function (a) {
    ok(a.rc === 0 && a.launched, "the recorder runs on " + a.name, sink);
    ok(a.routed, "the request guard is installed on " + a.name + " (one route for every request)", sink);
    ok(a.finishedWatch && a.block, "the second net and the service-worker block are on for " + a.name, sink);
    const base = a.probes.filter(function (q) { return q.group === ""; }), other = a.probes.filter(function (q) { return q.group === "other"; }), mine = a.probes.filter(function (q) { return q.group === "own"; });
    ok(base.length === 7 && base.filter(function (q) { return q.method !== "GET"; }).length === 5 && base.every(function (q) { return q.method === "GET" || (q.fulfilled && q.mark === "fake" && !q.continued && !q.fetched); }), "the guard answers every POST, PUT, PATCH and DELETE with a fake and lets none through (" + a.name + ")", sink);
    ok(base.filter(function (q) { return q.method === "GET" && q.path === "/desk"; }).every(function (q) { return q.fetched && q.fulfilled && q.fromResponse && !q.continued && q.maxRedirects === 0; }) && base.filter(function (q) { return q.path === "/api/jobs" && q.method === "GET"; }).every(function (q) { return q.fulfilled && !q.continued; }), "reads go through and card reads are answered with practice cards (" + a.name + ")", sink);
    ok(other.length === 5 && mine.length === 1 && mine.every(function (q) { return q.fetched && q.fulfilled && !q.continued && !q.aborted; }), "the guard treats the site being recorded as its own, whatever the port (" + a.name + ")", sink);
    if (!a.live) {
      // Reads to any other host (prod, prod with a dot, a raw IP, another site, redirects land here too) are stopped; writes are faked.
      ok(other.filter(function (q) { return q.method !== "POST"; }).length === 4 && other.filter(function (q) { return q.method !== "POST"; }).every(function (q) { return q.aborted && !q.continued && !q.fetched && !q.fulfilled; }), "a read to any other host is stopped, so a redirect to prod cannot be followed (" + a.name + ")", sink);
      ok(other.filter(function (q) { return q.method === "POST"; }).every(function (q) { return q.fulfilled && q.mark === "fake" && !q.continued; }), "a write to another host gets a fake and goes nowhere (" + a.name + ")", sink);
      // A read is always fetched here with redirects off. A redirect to anywhere but the recorded site (by name, dot, IP, //host, garbage, or a look-alike name) is stopped.
      const rOther = a.probes.filter(function (q) { return q.group === "redir-other"; }), rOwn = a.probes.filter(function (q) { return q.group === "redir-own"; });
      ok(rOther.length === 6 && rOther.every(function (q) { return q.fetched && q.maxRedirects === 0 && q.aborted && !q.fulfilled && !q.continued; }), "a redirect from the recorded site to prod, prod with a dot, an IP, //host, garbage or a look-alike name is stopped, not handed to Chrome (" + a.name + ")", sink);
      ok(rOwn.length === 2 && rOwn.every(function (q) { return q.fetched && q.maxRedirects === 0 && q.fulfilled && !q.aborted && !q.continued; }), "a redirect inside the recorded site, or a reply with no Location, is answered here and handed to Chrome (" + a.name + ")", sink);
      const sameHop = a.probes.filter(function (q) { return q.path === "/redir-same"; })[0] || {};
      ok(sameHop.fetches === 2 && sameHop.hops && sameHop.hops.length === 1 && /\/desk$/.test(sameHop.hops[0]), "a redirect inside the recorded site is followed here, hop by hop, and never handed to Chrome as a redirect (" + a.name + ")", sink);
      const cOwn = a.probes.filter(function (q) { return q.group === "chain-own"; }), cOther = a.probes.filter(function (q) { return q.group === "chain-other"; });
      ok(cOwn.length === 1 && cOwn[0].fetches === 3 && cOwn[0].fulfilled && !cOwn[0].aborted, "a chain of redirects inside the recorded site is followed to its end here (" + a.name + ")", sink);
      ok(cOther.length === 2 && cOther.every(function (q) { return q.aborted && !q.fulfilled && !q.continued; }), "a chain that ends on prod or another IP is stopped at that hop (" + a.name + ")", sink);
      const failedRead = a.probes.filter(function (q) { return q.group === "fails"; })[0] || {};
      ok(failedRead.fetched === true && failedRead.aborted === true && !failedRead.fulfilled && !failedRead.continued && a.rc === 0, "a read that cannot be fetched is stopped, and the recorder keeps running (" + a.name + ")", sink);
      ok(a.launchArgs.indexOf("--no-proxy-server") >= 0, "Chrome is launched with no proxy, so an environment proxy cannot look names up for it (" + a.name + ")", sink);
      ok(Array.isArray(a.blockedRedirects) && a.blockedRedirects.length === 8, "guard.json records each blocked redirect (" + a.name + ")", sink);
      ok(a.launchArgs.indexOf("--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE " + a.hostName) >= 0 && a.launchArgs.indexOf("--no-sandbox") >= 0, "Chrome is launched with every name shut except the recorded site (" + a.name + ")", sink);
      ok(a.sockets.length === 3 && a.sockets.filter(function (s) { return s.url.indexOf(a.host.replace("http", "ws")) !== 0; }).every(function (s) { return s.closed && !s.connected; }) && a.sockets.filter(function (s) { return s.url.indexOf(a.host.replace("http", "ws")) === 0; }).length === 1 && a.sockets.filter(function (s) { return s.url.indexOf(a.host.replace("http", "ws")) === 0; }).every(function (s) { return s.connected && !s.closed; }), "web sockets to another host are closed, and the site's own are let through (" + a.name + ")", sink);
      ok(a.gotos.length >= 1 && a.gotos.every(function (g) { return g.passed && !g.continued && !g.aborted && g.url.indexOf(a.host) === 0; }), "every page.goto stays on the site being recorded, including the ones inside nav() (" + a.name + ")", sink);
    }
    ok(a.guardFile, "guard.json is written and shows nothing passed (" + a.name + ")", sink);
    if (a.live) ok(!a.launchArgs.some(function (x) { return /host-resolver-rules/.test(x); }), "with WATCH_ALLOW_LIVE=1 on purpose the name lookup is left alone (" + a.name + ")", sink);
    ok(!a.net, "the recorder sends nothing from node itself (" + a.name + ")", sink);
  });
  bh.sinks.forEach(function (s) { ok(s.leaked === false && (s.count === undefined || s.count > 0), "the desk code never reaches " + s.name, sink); });
  const init = bh.init;
  ok(!!init && init.arg && init.arg.secret === FAKE_CODE && Array.isArray(init.arg.blur) && init.arg.blur.length >= 8 && init.arg.blur.indexOf(".rec-blur") >= 0 && init.arg.blur.indexOf("#who-chip") >= 0, "the blur script gets the code from the environment and a full blur list", sink);
  let br = null;
  try { br = init ? blurRun(init) : null; } catch (e) { br = { error: e.message }; }
  ok(!!br && !br.error, "the blur script runs in the stand-in page" + (br && br.error ? ": " + br.error : ""), sink);
  ok(!!br && br.amounts && br.amounts.length >= 2 && br.amounts.every(function (a) { return a > 0; }), "every blur is above 0px", sink);
  ok(!!br && !!init && init.arg.blur.every(function (sel) { return br.css.indexOf(sel) >= 0; }) && br.css.indexOf(String(init.arg.card)) >= 0, "every spot in the blur list and the card text are in the blur rule", sink);
  ok(!!br && br.globalsLeak === false && br.domLeak === false, "the page never holds the desk code: not on window, not in any attribute, class, id or style (only in the blur pattern)", sink);
  ok(!!br && br.storageLeak === false, "the page never holds the desk code in localStorage, sessionStorage, document.title or a cookie", sink);
  ok(!!br && br.wrapped === true && br.emailWrapped === true && br.ring === true, "the blur script wraps the code and emails in a blur span", sink);
  ok(rec.split('m === "GET" || m === "HEAD" || m === "OPTIONS"').length === 3 && !/\bm\s*!==?\s*"(POST|PUT|PATCH|DELETE)"/.test(rec), "the recorder treats only GET, HEAD and OPTIONS as reads", sink);
  ok(!/\b(?:ctx|context|page|browser)\.request\b/.test(rec) && !/require\(["'](?:https?|net|tls|node-fetch|undici|axios)["']\)/.test(rec) && (rec.match(/fetch\(/g) || []).length === (rec.match(/route\.fetch\(/g) || []).length && rec.indexOf("route.fetch(") > 0, "the recorder sends nothing from node itself (only the one live Desk AI status read through the route)", sink);
  const blurAt = rec.indexOf("const BLUR = ["), cardAt = rec.indexOf("const CARD_TEXT = ");
  const blurSrc = blurAt > 0 ? rec.slice(blurAt, rec.indexOf("];", blurAt)) : "";
  const cardSrc = cardAt > 0 ? rec.slice(cardAt, rec.indexOf("\n", cardAt)) : "";
  ok(["#who-chip", "#who-line", "#desk-chips button", "#desk-on", "#drop-on b", "#queue-desk-buttons button", ".queue-id-desk", "#desk-ais", "#cs-desk-name"].every(function (sel) { return blurSrc.indexOf('"' + sel + '"') > 0; }), "the blur list covers the desk name spots", sink);
  ok(cardSrc.indexOf("article.item") > 0 && cardSrc.indexOf("q-card") > 0 && cardSrc.indexOf("button[data-queue-desk]") > 0 && cardSrc.indexOf(".queue-history li") > 0, "the blur list covers card text and card desk buttons", sink);
  ok(/process\.env\.AIA_DESK_OWNER_CODE/.test(rec) && /secret: SECRET/.test(rec) && /new RegExp\("\(\\\\S\+/.test(rec) && /secret \? "\|\\\\b" \+ secret/.test(rec) && !/console\.(log|error|warn)\([^)]*(SECRET|secret)/.test(rec), "the desk code blur is built from the environment and never printed", sink);
  // Pages for people with no desk yet: those ? buttons show no Watch how, with no new words.
  const NOWATCH = { "onboard.html": ["desk-name", "email", "desk-code"], "setup.html": ["open-desk"] };
  Object.keys(NOWATCH).forEach(function (page) {
    const html = files[page] || "";
    NOWATCH[page].forEach(function (id) {
      ok(new RegExp('class="aia-tip" data-aia-tip="' + id + '" data-aia-nowatch[ >]').test(html), page + ": the ? for " + id + " is marked to show no Watch how", sink);
      let b = null;
      try { b = tipBehavior(tipSrc, id, true); } catch (e) { b = { error: e.message }; }
      ok(!!b.opened && b.watch === null && JSON.stringify(b.labels) === JSON.stringify(["Ask AIA", "Got it"]), page + ": the " + id + " tip there has Ask AIA and Got it only", sink);
      ok(b.focusIn === true && b.tabWraps === true && b.shiftTabWraps === true && b.escapeFocus === true && b.gotFocus === true, page + ": the " + id + " tip there still keeps focus right", sink);
    });
  });
  ok(/btn\.hasAttribute\("data-aia-nowatch"\) \? "" : watchHref\(id\)/.test(tipSrc), "aia-tip.js skips Watch how only for a marked button", sink);
  // No other ? button, on any page or in any script, may be marked to skip Watch how.
  const marked = {};
  Object.keys(files).filter(function (k) { return /^page:/.test(k); }).forEach(function (k) {
    const name = k.slice(5), text = files[k];
    const tags = text.match(/<button\b[^>]*data-aia-nowatch[^>]*>/g) || [];
    const ids = tags.map(function (t) { const m = t.match(/data-aia-tip="([^"]+)"/); return m ? m[1] : "?"; });
    const total = (text.match(/data-aia-nowatch/g) || []).length;
    if (total) marked[name] = ids.concat(total === tags.length ? [] : ["(outside a button)"]);
  });
  ok(JSON.stringify(Object.keys(marked).sort().map(function (k) { return [k, marked[k].slice().sort()]; })) === JSON.stringify(Object.keys(NOWATCH_ONLY).sort().map(function (k) { return [k, NOWATCH_ONLY[k].slice().sort()]; })), "only the four sign-up ? buttons skip Watch how, and no other tip anywhere does", sink);
  Object.keys(PAGE_SHA).forEach(function (name) {
    ok(require("crypto").createHash("sha256").update((files[name] || "").split(" data-aia-nowatch").join("")).digest("hex") === PAGE_SHA[name], name + " is the same as on main apart from the skip marks (no new words)", sink);
  });
  VIDEOS.forEach(function (slug) {
    const md = files["media:" + slug] || {};
    ok(!!MEDIA_SHA[slug] && md.mp4sha === MEDIA_SHA[slug][0] && md.postersha === MEDIA_SHA[slug][1], "the " + slug + " video and poster are the reviewed files, byte for byte", sink);
  });
  // The recorder blurs before the first paint, and its made-up sign-in goes straight to the Queue.
  const recSrc = files["scripts/watch/record.js"] || "";
  const bootAt = recSrc.indexOf("function boot()"), bootEnd = recSrc.indexOf("window.__recRing", bootAt);
  const styleAt = recSrc.indexOf("root.appendChild(blurStyle)");
  ok(styleAt > 0 && styleAt < bootAt && recSrc.slice(bootAt, bootEnd).indexOf("css") < 0 && recSrc.indexOf("const root = document.head || document.documentElement;") > 0 && recSrc.indexOf("if (!putStyle())") > 0 && recSrc.indexOf("if (!putStyle())") < bootAt, "the recorder puts the blur in at document start, not after the page loads", sink);
  ok(/\.observe\(document, \{ childList: true, subtree: true, characterData: true \}\)/.test(recSrc) && recSrc.indexOf(".observe(document.body") < 0, "the recorder blurs new words from document start too", sink);
  ok(/addInitScript\(pageSetup/.test(recSrc), "the blur script runs before the page's own scripts", sink);
  ok(/a\.action === "login" && loginAnswer\.value\) return loginAnswer\.value/.test(recSrc) && /workspace: \{ slug: get\("aia_ws"\)/.test(recSrc) && !/BASE \+ "\/desk"/.test(recSrc.slice(recSrc.indexOf('ACTIONS["sign-in"]'))), "the made-up sign-in answer has a desk, so the clip goes straight to the Queue", sink);
  ok(require("crypto").createHash("sha256").update(files["help.html"] || "").digest("hex") === HELP_SHA, "help.html is byte for byte the same as main", sink);

  const css = files["theme.css"] || "";
  ok(/\.aia-tip-acts \.ask, \.aia-tip-acts \.watch, \.aia-tip-acts \.got \{\s*min-height: 44px;/.test(css), "popup actions, Watch how too, are at least 44px tall", sink);
  ok(/\.aia-tip-acts \.watch \{/.test(css) && /\.aia-tip-acts a:focus-visible/.test(css), "Watch how is painted and shows a focus ring", sink);

  let vj = null;
  try { vj = JSON.parse(files["vercel.json"] || ""); } catch (e) { vj = null; }
  ok(!!vj, "vercel.json parses", sink);
  if (vj) {
    const rw = vj.rewrites || [];
    const rd = vj.redirects || [];
    ok(vj.cleanUrls === true, "clean URLs stay on", sink);
    Object.keys(PAGES).forEach(function (slug) {
      ok(rw.filter(function (r) { return r.source === "/watch/" + slug && r.destination === "/watch/" + slug + ".html"; }).length === 1, "vercel.json serves /watch/" + slug, sink);
    });
    ok(rw.filter(function (r) { return r.source === "/help" && r.destination === "/help.html"; }).length === 1, "/help still serves help.html", sink);
    ok(rw.concat(rd).filter(function (r) { return /^\/help/.test(r.source); }).length === 1, "nothing else touches /help", sink);
    ok(rw.concat(rd).filter(function (r) { return /^\/watch/.test(r.source); }).every(function (r) { return /^\/watch\/[a-z-]+$/.test(r.source) && /^\/watch\/[a-z-]+\.html$/.test(r.destination); }), "no wildcard on /watch", sink);
    ok(!rw.some(function (r) { return /^\/api\//.test(r.destination) && /watch/.test(r.source); }), "no /watch route goes to an api function", sink);
  }
  ok(!/watch/i.test(files[".vercelignore"] || ""), ".vercelignore does not hide /watch", sink);
  ok(/node scripts\/check-watch-pages\.js/.test(files["package.json"] || ""), "package.json runs this check", sink);
  ok(!(files["api-list"] || "").split("\n").some(function (n) { return /watch/i.test(n); }), "no new file under api/ is about watch", sink);
}

function realFiles() {
  const files = {};
  Object.keys(PAGES).forEach(function (slug) { files["watch/" + slug + ".html"] = read("watch/" + slug + ".html"); });
  ["aia-tip.js", "theme.css", "vercel.json", ".vercelignore", "package.json", "help.html", "create-speak-pack.js"].forEach(function (n) { files[n] = read(n); });
  files["api-list"] = fs.readdirSync(path.join(root, "api")).join("\n");
  files["scripts/watch/record.js"] = read("scripts/watch/record.js");
  WATCH_SRC.forEach(function (n) { files["scripts/watch/" + n] = read("scripts/watch/" + n); });
  ["onboard.html", "setup.html"].forEach(function (n) { files[n] = read(n); });
  // Every page and script at the top of the repo, to find any ? button marked to skip Watch how.
  fs.readdirSync(root).filter(function (n) { return /\.(html|js)$/.test(n) && n !== "aia-tip.js"; }).forEach(function (n) { files["page:" + n] = read(n); });
  files.tutorials = require("./watch/tutorials");
  VIDEOS.forEach(function (slug) {
    const base = path.join(root, "watch", "video", slug);
    const has = function (ext) { return fs.existsSync(base + ext); };
    files["media:" + slug] = {
      mp4: has(".mp4") ? fs.statSync(base + ".mp4").size : 0,
      seconds: has(".mp4") ? mp4Seconds(fs.readFileSync(base + ".mp4")) : 0,
      poster: has(".jpg") ? fs.statSync(base + ".jpg").size : 0,
      mp4sha: has(".mp4") ? require("crypto").createHash("sha256").update(fs.readFileSync(base + ".mp4")).digest("hex") : "",
      postersha: has(".jpg") ? require("crypto").createHash("sha256").update(fs.readFileSync(base + ".jpg")).digest("hex") : "",
      vtt: has(".vtt") ? fs.readFileSync(base + ".vtt", "utf8") : ""
    };
  });
  return files;
}

const files = realFiles();
rules(files, null);

// Mutants: each edit breaks one promise. Every one must be caught by at least one rule.
function swap(name, from, to) {
  return function (f) {
    if (f[name].indexOf(from) < 0) throw new Error("mutant target missing: " + from);
    f[name] = f[name].replace(from, to);
  };
}
const MUTANTS = [
  ["the ? also runs Draft a pack", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", draftPack);")],
  ["the ? sits inside the Draft a pack button", swap("create-speak-pack.js", "row.appendChild(packTip);", "packBtn.appendChild(packTip);")],
  ["tapping any ? makes a request", swap("aia-tip.js", "var watch = btn.hasAttribute(\"data-aia-nowatch\") ? \"\" : watchHref(id);", "var watch = btn.hasAttribute(\"data-aia-nowatch\") ? \"\" : watchHref(id); fetch(\"/api/jobs\");")],
  ["the ? puts off a request with a promise", swap("aia-tip.js", "var watch = btn.hasAttribute(\"data-aia-nowatch\") ? \"\" : watchHref(id);", "var watch = btn.hasAttribute(\"data-aia-nowatch\") ? \"\" : watchHref(id); Promise.resolve().then(function () { fetch(\"/api/desks\"); });")],
  ["the ? puts off a request with a timer", swap("aia-tip.js", "var watch = btn.hasAttribute(\"data-aia-nowatch\") ? \"\" : watchHref(id);", "var watch = btn.hasAttribute(\"data-aia-nowatch\") ? \"\" : watchHref(id); setTimeout(function () { fetch(\"/api/desks\"); }, 0);")],
  ["the ? starts Draft a pack a moment later (promise)", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { Promise.resolve().then(draftPack); });")],
  ["the ? starts Draft a pack a moment later (timer)", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { setTimeout(draftPack, 0); });")],
  ["a delegated click starts Draft a pack later", swap("aia-tip.js", "var watch = btn.hasAttribute(\"data-aia-nowatch\") ? \"\" : watchHref(id);", "var watch = btn.hasAttribute(\"data-aia-nowatch\") ? \"\" : watchHref(id); Promise.resolve().then(function () { var b = document.getElementById(\"cs-draft-pack\"); if (b && id === \"draft-pack\") b.listeners.click.forEach(function (fn) { fn({}); }); });")],
  ["V13 the ? clicks Draft a pack 100 ms later (getElementById.click)", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { setTimeout(function () { document.getElementById(\"cs-draft-pack\").click(); }, 100); });")],
  ["W1 the ? clicks Draft a pack 100 ms later (querySelector.click)", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { setTimeout(function () { document.querySelector(\"#cs-draft-pack\").click(); }, 100); });")],
  ["W7 the ? sends Draft a pack a click event 100 ms later", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { setTimeout(function () { document.getElementById(\"cs-draft-pack\").dispatchEvent(new Event(\"click\")); }, 100); });")],
  ["the ? sends a mouse click event later", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { setTimeout(function () { packBtn.dispatchEvent(new MouseEvent(\"click\", { bubbles: true })); }, 0); });")],
  ["the ? clicks Draft a pack on the next animation frame", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { requestAnimationFrame(function () { packBtn.click(); }); });")],
  ["the ? clicks Draft a pack when the browser is idle", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { requestIdleCallback(function () { packBtn.click(); }); });")],
  ["the ? clicks Draft a pack from a MessageChannel message", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { var mc = new MessageChannel(); mc.port1.onmessage = function () { packBtn.click(); }; mc.port2.postMessage(1); });")],
  ["the ? clicks Draft a pack from an interval", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { var iv = setInterval(function () { clearInterval(iv); packBtn.click(); }, 50); });")],
  ["the ? clicks Draft a pack from an interval that is never cleared", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { setInterval(function () { packBtn.click(); }, 50); });")],
  ["the ? clicks Draft a pack with setImmediate", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { setImmediate(function () { packBtn.click(); }); });")],
  ["the ? clicks Draft a pack on nextTick", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { process.nextTick(function () { packBtn.click(); }); });")],
  ["the ? clicks Draft a pack from nested timers", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { setTimeout(function () { setTimeout(function () { setTimeout(function () { packBtn.click(); }, 0); }, 0); }, 0); });")],
  ["a timer put off by the ? throws", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { setTimeout(function () { throw new Error(\"later\"); }, 0); });")],
  ["a frame put off by the ? throws", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { requestAnimationFrame(function () { throw new Error(\"later\"); }); });")],
  ["an interval put off by the ? throws", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { setInterval(function () { throw new Error(\"later\"); }, 10); });")],
  ["a message put off by the ? throws", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { var mc2 = new MessageChannel(); mc2.port1.onmessage = function () { throw new Error(\"later\"); }; mc2.port2.postMessage(1); });")],
  ["the ? makes a request from a frame", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { requestAnimationFrame(function () { fetch(\"/api/desks\"); }); });")],
  ["the ? makes a request from a MessageChannel message", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { var mc3 = new MessageChannel(); mc3.port1.onmessage = function () { fetch(\"/api/desks\"); }; mc3.port2.postMessage(1); });")],
  ["the ? makes a request from an interval", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { setInterval(function () { fetch(\"/api/desks\"); }, 10); });")],
  ["X12 a timer that re-arms itself and drafts on run 20", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { var n12 = 0; (function again() { n12++; if (n12 === 20) { packBtn.click(); return; } setTimeout(again, 0); })(); });")],
  ["X19 timers nested 14 deep, the last one drafts", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { var d19 = 0; (function nest() { d19++; if (d19 === 14) { packBtn.click(); return; } setTimeout(nest, 0); })(); });")],
  ["X14 an interval that drafts on tick 6", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { var n14 = 0, iv14 = setInterval(function () { n14++; if (n14 === 6) { clearInterval(iv14); packBtn.click(); } }, 10); });")],
  ["an interval that drafts on tick 40", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { var n40 = 0, iv40 = setInterval(function () { n40++; if (n40 === 40) { clearInterval(iv40); packBtn.click(); } }, 10); });")],
  ["a timer chain that never ends", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { (function forever() { setTimeout(forever, 0); })(); });")],
  ["promise chain inside timers drafts late", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { var n7 = 0; (function hop() { n7++; Promise.resolve().then(function () { if (n7 === 30) packBtn.click(); else setTimeout(hop, 0); }); })(); });")],
  ["Y08 an interval never cleared that drafts on tick 51", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { var n51 = 0; setInterval(function () { n51++; if (n51 === 51) packBtn.click(); }, 10); });")],
  ["Y09 an interval never cleared that drafts on tick 60", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { var n60 = 0; setInterval(function () { n60++; if (n60 === 60) packBtn.click(); }, 10); });")],
  ["Y10 an interval that drafts once on tick 51 and then clears", swap("create-speak-pack.js", "row.appendChild(packTip);", "row.appendChild(packTip);\n      packTip.addEventListener(\"click\", function () { var n52 = 0, iv52 = setInterval(function () { n52++; if (n52 === 51) { clearInterval(iv52); packBtn.click(); } }, 10); });")],
  ["Draft a pack does nothing when tapped", swap("create-speak-pack.js", "packBtn.addEventListener(\"click\", draftPack);", "")],
  ["the pack tip renamed", swap("create-speak-pack.js", "More about Draft a pack", "More about packs")],
  ["the pack tip button removed", swap("create-speak-pack.js", "row.appendChild(packTip);", "")],
  ["the pack tip words changed", swap("aia-tip.js", "Stop clears the draft.\"", "Stop clears it.\"")],
  ["the pack tip has no Watch how", swap("aia-tip.js", "\"desk-ai\", \"draft-pack\"]", "\"desk-ai\"]")],
  ["M08 Got it gives no focus back", swap("aia-tip.js", "ev.stopPropagation();\n      close(true);", "ev.stopPropagation();\n      close();")],
  ["M09 Tab trap removed", swap("aia-tip.js", "else keep(ev);", "else void 0;")],
  ["M10 Shift+Tab escapes", swap("aia-tip.js", "if (ev.shiftKey && document.activeElement === head) { ev.preventDefault(); tail.focus(); }\n    else if", "if (false) {}\n    else if")],
  ["M11 Tab forward escapes", swap("aia-tip.js", "else if (!ev.shiftKey && document.activeElement === tail) { ev.preventDefault(); head.focus(); }", "")],
  ["M16 Watch how is a javascript: link", swap("aia-tip.js", "if (watch) pop.querySelector(\".watch\").href = watch;", "if (watch) pop.querySelector(\".watch\").href = \"javascript:void(0)\";")],
  ["M17 Watch how opens a new tab", swap("aia-tip.js", "if (watch) pop.querySelector(\".watch\").href = watch;", "if (watch) { pop.querySelector(\".watch\").href = watch; pop.querySelector(\".watch\").target = \"_blank\"; }")],
  ["M21 help.html title touched", swap("help.html", "</title>", " </title>")],
  ["M21b help.html heading changed", function (f) { f["help.html"] = f["help.html"].replace(/<h1([^>]*)>/, "<h1$1>X"); }],
  ["a step reworded", swap("watch/drop-work.html", "Give it a short title.", "Give it a title.")],
  ["a new line added to a page", swap("watch/drop-file.html", "<h2 id=\"watch-steps-h\">Steps</h2>", "<h2 id=\"watch-steps-h\">Steps</h2><p>New help.</p>")],
  ["the note put back on a video page", swap("watch/draft-pack.html", "<figure class=\"watch-video\">", "<p class=\"watch-note\" id=\"watch-note\" role=\"status\">" + NOTE + "</p><figure class=\"watch-video\">")],
  ["the video plays on its own", swap("watch/drop-work.html", "<video controls", "<video autoplay controls")],
  ["the captions track removed", function (f) { f["watch/drop-file.html"] = f["watch/drop-file.html"].replace(/<track[^>]*>/, ""); }],
  ["the poster removed", swap("watch/drop-work.html", " poster=\"/watch/video/drop-work.jpg\"", "")],
  ["a caption reworded", function (f) { f["media:drop-work"].vtt = f["media:drop-work"].vtt.replace("Tap Drop it.", "Tap Send."); }],
  ["a caption added", function (f) { f["media:drop-file"].vtt += "\n99\n00:00:27.000 --> 00:00:27.500\nThanks for watching!\n"; }],
  ["a video too big", function (f) { f["media:draft-pack"].mp4 = 3000000; }],
  ["a video too long", function (f) { f["media:draft-pack"].seconds = 75; }],
  ["the recorder says other words", function (f) { f.tutorials["drop-work"].steps[0] = "Go to Drop."; }],
  ["the recorder lets writes through", swap("scripts/watch/record.js", "return route.fulfill({ status: 200, contentType: \"application/json\", headers: { \"x-watch-guard\": \"fake\" }", "return route.continue(); route.fulfill({ status: 200, contentType: \"application/json\", headers: { \"x-watch-guard\": \"fake\" }")],
  ["the recorder lets service workers run", swap("scripts/watch/record.js", "serviceWorkers: \"block\"", "serviceWorkers: \"allow\"")],
  ["the title changed", swap("watch/draft-pack.html", "<title>How to draft a pack</title>", "<title>Draft a pack</title>")],
  ["alt text added", swap("watch/drop-work.html", "<h1>", "<h1 title=\"Hello\">")],
  ["a second video added", swap("watch/drop-work.html", "<h2 id=\"watch-steps-h\">", "<video src=\"/watch/video/x.mp4\"></video><h2 id=\"watch-steps-h\">")],
  ["a crew word on a page", swap("watch/drop-work.html", "Open Drop.", "Open Drop. Probe PASS.")],
  ["a relative asset path", swap("watch/drop-work.html", "href=\"/theme.css?v=20261008b\"", "href=\"theme.css?v=20261008b\"")],
  ["the focus ring removed", function (f) { f["watch/drop-file.html"] = f["watch/drop-file.html"].replace(/focus-visible/g, "focus"); }],
  ["the back link made small", swap("watch/drop-file.html", "min-height:44px", "min-height:30px")],
  ["another tip mapped", swap("aia-tip.js", "\"drop-file\": [\"drop-photo\"]", "\"drop-file\": [\"drop-photo\", \"more-help\"]")],
  ["a mapped tip moved to the wrong page", swap("aia-tip.js", "\"drop-file\": [\"drop-photo\"]", "\"drop-file\": []")],
  ["every tip gets the link", swap("aia-tip.js", "return topic ? \"/watch/\" + topic : \"\";", "return \"/watch/drop-work\";")],
  ["the link always built", swap("aia-tip.js", "(watch ? \"<a class=", "(true ? \"<a class=")],
  ["the label changed", swap("aia-tip.js", "Watch how</a>", "Watch it</a>")],
  ["Escape no longer gives focus back", swap("aia-tip.js", "if (ev.key === \"Escape\") close(true);", "if (ev.key === \"Escape\") close();")],
  ["focus no longer moves in", swap("aia-tip.js", "first.focus(", "first.blur(")],
  ["Tab no longer kept inside", swap("aia-tip.js", "ev.key !== \"Tab\"", "ev.key !== \"Never\"")],
  ["Ask AIA lost", swap("aia-tip.js", "Ask AIA</a>", "Ask</a>")],
  ["the popup actions made small", swap("theme.css", "min-height: 44px;\n  padding: 0 14px;", "min-height: 30px;\n  padding: 0 14px;")],
  ["a /watch page route removed", swap("vercel.json", "{ \"source\": \"/watch/drop-file\", \"destination\": \"/watch/drop-file.html\" },", "")],
  ["the /help route removed", swap("vercel.json", "{ \"source\": \"/help\", \"destination\": \"/help.html\" },", "")],
  ["a /help route added", swap("vercel.json", "\"redirects\": [", "\"redirects\": [\n    { \"source\": \"/help/old\", \"destination\": \"/help\", \"permanent\": false },")],
  ["a /watch wildcard", swap("vercel.json", "\"redirects\": [", "\"redirects\": [\n    { \"source\": \"/watch/:slug*\", \"destination\": \"/watch/drop-work.html\", \"permanent\": false },")],
  ["the skip added to the sign-in ? for shop name", swap("page:login.html", "data-aia-tip=\"desk-name\"", "data-aia-tip=\"desk-name\" data-aia-nowatch")],
  ["the skip added to the setup email ?", swap("page:setup.html", "data-aia-tip=\"email\"", "data-aia-tip=\"email\" data-aia-nowatch")],
  ["the skip added to the Queue ?", swap("page:more.html", "data-aia-tip=\"more-queue\"", "data-aia-tip=\"more-queue\" data-aia-nowatch")],
  ["the skip set by a script", function (f) { f["page:drop.js"] = (f["page:drop.js"] || "") + "\nb.setAttribute(\"data-aia-nowatch\", \"\");\n"; }],
  ["words added next to a sign-up ?", swap("onboard.html", "Desk name <button", "Desk name now <button")],
  ["words added to the setup page", swap("setup.html", "<main", "<p>New words.</p><main")],
  ["sign-in video swapped for another", function (f) { f["media:sign-in"].mp4sha = f["media:yes-stop"].mp4sha; }],
  ["a poster swapped", function (f) { f["media:drop-work"].postersha = f["media:drop-file"].postersha; }],
  ["the check left out of npm test", swap("package.json", "node scripts/check-watch-pages.js", "node scripts/check-nothing.js")],
  ["a watch file under api/", function (f) { f["api-list"] += "\nwatch.js"; }],
  [".vercelignore hides /watch", function (f) { f[".vercelignore"] += "watch/\n"; }],
  ["a desk code put back in the recorder", function (f) { f["scripts/watch/record.js"] += "\nconst deskCode = 4821;\n"; }],
  ["a code put in another recorder file", function (f) { f["scripts/watch/build.js"] += "\nconst pin = 90417;\n"; }],
  ["a token-looking string in the recorder", function (f) { f["scripts/watch/voice.js"] += "\nconst k = \"abcdefghijklmnopqrstuvwxyz0123456789\";\n"; }],
  ["a key prefix in the recorder", function (f) { f["scripts/watch/voice.js"] += "\nconst k = 'sk-abcdefghijklmnop1234';\n"; }],
  ["the live host is the default again", swap("scripts/watch/record.js", "hostGate(process.env.WATCH_HOST, process.env)", "hostGate(process.env.WATCH_HOST || \"https://example.test\", process.env)")],
  ["the old WATCH_BASE is back", function (f) { f["scripts/watch/record.js"] += "\nconst B2 = process.env.WATCH_BASE;\n"; }],
  ["hidden code: template of two numbers", function (f) { f["scripts/watch/record.js"] += "\nconst d1 = `${58}${31}`;\n"; }],
  ["hidden code: number and empty template", function (f) { f["scripts/watch/record.js"] += "\nconst d2 = `58${\"\"}31`;\n"; }],
  ["hidden code: arithmetic", function (f) { f["scripts/watch/record.js"] += "\nconst d3 = 583 * 10 + 1;\n"; }],
  ["hidden code: decimal times a listed number", function (f) { f["scripts/watch/record.js"] += "\nconst d4 = 58.31 * 100;\n"; }],
  ["hidden code: char-code name built from parts", function (f) { f["scripts/watch/record.js"] += "\nconst d5 = String[\"fromChar\" + \"Code\"](52, 56);\n"; }],
  ["hidden code: reversed list joined", function (f) { f["scripts/watch/voice.js"] += "\nconst d6 = [1, 3, 8, 5].reverse().join(\"\");\n"; }],
  ["hidden code: \\x escapes", function (f) { f["scripts/watch/voice.js"] += "\nconst d7 = \"\\x35\\x38\";\n"; }],
  ["hidden code: small hex numbers as text", function (f) { f["scripts/watch/voice.js"] += "\nconst d8 = String(0x3a) + String(0x1f);\n"; }],
  ["hidden code: numeric separator", function (f) { f["scripts/watch/tutorials.js"] += "\nconst d9 = 5_831;\n"; }],
  ["hidden code: parseInt in base 36", function (f) { f["scripts/watch/tutorials.js"] += "\nconst d10 = parseInt(\"4hz\", 36);\n"; }],
  ["hidden code: two vars glued with an empty string", function (f) { f["scripts/watch/tutorials.js"] += "\nconst A1 = 58, B1 = 31; const d11 = A1 + \"\" + B1;\n"; }],
  ["hidden code: number in a template with text", function (f) { f["scripts/watch/gate.js"] += "\nconst d12 = `x${12}y${34}`;\n"; }],
  ["hidden code: unicode escape", function (f) { f["scripts/watch/gate.js"] += "\nconst d13 = \"\\u0035\";\n"; }],
  ["network: https required in build.js", function (f) { f["scripts/watch/build.js"] += "\nrequire(\"https\");\n"; }],
  ["network: http required in voice.js", function (f) { f["scripts/watch/voice.js"] += "\nconst hh = require(\"http\");\n"; }],
  ["network: net required in gate.js", function (f) { f["scripts/watch/gate.js"] += "\nrequire(\"net\");\n"; }],
  ["network: fetch in tutorials.js", function (f) { f["scripts/watch/tutorials.js"] += "\nfetch(\"http://localhost:1/\");\n"; }],
  ["network: a computed require", function (f) { f["scripts/watch/build.js"] += "\nconst nm = \"ht\" + \"tp\"; require(nm);\n"; }],
  ["network: curl run from build.js", function (f) { f["scripts/watch/build.js"] += "\nexecFileSync(\"curl\", [\"http://localhost:1\"]);\n"; }],
  ["network: spawn in voice.js", function (f) { f["scripts/watch/voice.js"] += "\nconst sp = require(\"child_process\").spawn;\n"; }],
  ["network: an outside address in gate.js", function (f) { f["scripts/watch/gate.js"] += "\nconst ou = \"https://example.org/x\";\n"; }],
  ["network: import in tutorials.js", function (f) { f["scripts/watch/tutorials.js"] += "\nimport(\"https\");\n"; }],
  ["network: eval in record.js", function (f) { f["scripts/watch/record.js"] += "\neval(\"1\");\n"; }],
  ["network: a global looked up by name", function (f) { f["scripts/watch/record.js"] += "\nconst gf = globalThis[\"x\"];\n"; }],
  ["network: WebSocket in record.js", function (f) { f["scripts/watch/record.js"] += "\nconst wsx = new WebSocket(\"ws://localhost:1\");\n"; }],
  ["reads to other hosts continue", swap("scripts/watch/record.js", "if (!LIVE && !sameHost(u.hostname, gate.host)) { guard.blockedHosts.push(u.hostname); return route.abort(\"blockedbyclient\"); }", "")],
  ["only the www live host is stopped", swap("scripts/watch/record.js", "!sameHost(u.hostname, gate.host)", "u.hostname === \"www.automateitaway.com\"")],
  ["any WATCH_ALLOW_LIVE value lifts the host guard", swap("scripts/watch/record.js", "const LIVE = process.env.WATCH_ALLOW_LIVE === \"1\";", "const LIVE = !!process.env.WATCH_ALLOW_LIVE;")],
  ["the host guard is always lifted", swap("scripts/watch/record.js", "const LIVE = process.env.WATCH_ALLOW_LIVE === \"1\";", "const LIVE = true;")],
  ["web sockets let through", swap("scripts/watch/record.js", "{ guard.blockedHosts.push(host); ws.close(); }", "{ guard.blockedHosts.push(host); ws.connectToServer(); }")],
  ["no web socket guard", swap("scripts/watch/record.js", "if (typeof ctx.routeWebSocket === \"function\") {", "if (false) {")],
  ["an extra jump to prod inside nav()", swap("scripts/watch/record.js", "async function nav(name) {", "async function nav(name) {\n    await page.goto(\"https://www.automateitaway.com/desk\").catch(function () {});")],
  ["an extra jump through BASE inside nav()", swap("scripts/watch/record.js", "async function nav(name) {", "async function nav(name) {\n    await page.goto(BASE + \"/x\").catch(function () {});")],
  ["the start page uses the raw host", swap("scripts/watch/record.js", "page.goto(BASE + t.start, ", "page.goto(process.env.WATCH_HOST + t.start, ")],
  ["the code is put on window", swap("scripts/watch/record.js", "const blurList = opts.blur, cardText = opts.card;", "const blurList = opts.blur, cardText = opts.card; window.__deskCode = opts.secret;")],
  ["the code is put in an attribute", swap("scripts/watch/record.js", "const blurList = opts.blur, cardText = opts.card;", "const blurList = opts.blur, cardText = opts.card; document.documentElement.setAttribute(\"data-c\", opts.secret);")],
  ["the code is put in the style text", swap("scripts/watch/record.js", "const blurList = opts.blur, cardText = opts.card;", "const blurList = opts.blur, cardText = opts.card + \" /* \" + opts.secret + \" */\";")],

  ["reads go to Chrome with route.continue()", swap("scripts/watch/record.js", "const got = await readThrough(route, q);\n      if (!got) return;\n      return handOver(route, q, got);", "return route.continue();")],
  ["the name lookup is not shut in Chrome", swap("scripts/watch/record.js", "if (!LIVE) chromeArgs.push(\"--host-resolver-rules=\" + require(\"./gate\").resolverRules(gate.host));", "")],
  ["the name lookup is shut for the wrong host", swap("scripts/watch/record.js", "resolverRules(gate.host)", "resolverRules(\"www.automateitaway.com\")")],
  ["the Location of a redirect is not checked", swap("scripts/watch/record.js", "if (!LIVE && (!next || !sameHost(next.hostname, gate.host))) {", "if (false) {")],
  ["redirects are followed by the fetch", swap("scripts/watch/record.js", "route.fetch({ maxRedirects: 0 })", "route.fetch()")],
  ["the Desk AI status read follows redirects", swap("scripts/watch/record.js", "const got = await readThrough(route, q);\n        if (!got) return;\n        const res = got.res;", "const res = await route.fetch();\n        let h = {};")],
  ["a blocked redirect is not recorded", swap("scripts/watch/record.js", " guard.blockedRedirects.push(to);", "")],
  ["the redirect host is matched by its ending", swap("scripts/watch/record.js", "if (!LIVE && (!next || !sameHost(next.hostname, gate.host))) {", "if (!LIVE && (!next || next.hostname.slice(-gate.host.length) !== gate.host)) {")],
  ["a redirect with a garbage Location is let through", swap("scripts/watch/record.js", "(!next || !sameHost(next.hostname, gate.host))", "(next ? true : false) && !sameHost(next.hostname, gate.host)")],
  ["a 3xx from the site is blocked even when it stays on the site", swap("scripts/watch/record.js", "if (!LIVE && (!next || !sameHost(next.hostname, gate.host))) {", "if (!LIVE) {")],
  ["sameHost matches by the end of the name", swap("scripts/watch/gate.js", "return !!host && cleanHost(name) === host;", "return !!host && cleanHost(name).slice(-host.length) === host;")],
  ["sameHost matches by the start of the name", swap("scripts/watch/gate.js", "return !!host && cleanHost(name) === host;", "return !!host && cleanHost(name).indexOf(host) === 0;")],
  ["sameHost treats localhost and 127.0.0.1 as one", swap("scripts/watch/gate.js", "return !!host && cleanHost(name) === host;", "return !!host && cleanHost(name).replace(\"localhost\", \"127.0.0.1\") === host.replace(\"localhost\", \"127.0.0.1\");")],
  ["the Chrome name rule has no EXCLUDE", swap("scripts/watch/gate.js", "return \"MAP * ~NOTFOUND, EXCLUDE \" + host;", "return \"MAP * ~NOTFOUND\";")],
  ["the code goes to localStorage", swap("scripts/watch/record.js", "const blurList = opts.blur, cardText = opts.card;", "const blurList = opts.blur, cardText = opts.card; try { localStorage.setItem(\"k\", opts.secret); } catch (e) {}")],
  ["the code goes to sessionStorage", swap("scripts/watch/record.js", "const blurList = opts.blur, cardText = opts.card;", "const blurList = opts.blur, cardText = opts.card; try { sessionStorage.setItem(\"k\", opts.secret); } catch (e) {}")],
  ["the code goes to a property of localStorage", swap("scripts/watch/record.js", "const blurList = opts.blur, cardText = opts.card;", "const blurList = opts.blur, cardText = opts.card; try { localStorage.k = opts.secret; } catch (e) {}")],
  ["the code goes to document.title", swap("scripts/watch/record.js", "const blurList = opts.blur, cardText = opts.card;", "const blurList = opts.blur, cardText = opts.card; document.title = \"x \" + opts.secret;")],
  ["the code goes to a cookie", swap("scripts/watch/record.js", "const blurList = opts.blur, cardText = opts.card;", "const blurList = opts.blur, cardText = opts.card; document.cookie = \"c=\" + opts.secret;")],
  ["network: require through an alias (build.js)", function (f) { f["scripts/watch/build.js"] += "\nconst q = require; const h = q(\"ht\" + \"tp\");\n"; }],
  ["network: require passed around (voice.js)", function (f) { f["scripts/watch/voice.js"] += "\n[require].forEach(function (r) { r(\"https\"); });\n"; }],
  ["network: require through module (tutorials.js)", function (f) { f["scripts/watch/tutorials.js"] += "\nmodule.require(\"https\");\n"; }],
  ["network: createRequire (gate.js)", function (f) { f["scripts/watch/gate.js"] += "\nconst mk = process.mainModule.require;\n"; }],
  ["network: dynamic import with spacing (build.js)", function (f) { f["scripts/watch/build.js"] += "\nimport (\"node:https\");\n"; }],
  ["network: require with a built name (voice.js)", function (f) { f["scripts/watch/voice.js"] += "\nrequire(\"ht\" + \"tp\");\n"; }],
  ["the proxy flag is not added", swap("scripts/watch/record.js", "if (!LIVE) chromeArgs.push(\"--no-proxy-server\");", "")],
  ["only the first hop of a redirect is followed here", swap("scripts/watch/record.js", "for (let hop = 0; hop < 10; hop++) {", "for (let hop = 0; hop < 1; hop++) {")],
  ["a later hop is fetched with redirects allowed", swap("scripts/watch/record.js", "await route.fetch({ url: url, maxRedirects: 0 })", "await route.fetch({ url: url })")],
  ["Chrome is handed the 3xx of a same-site redirect", swap("scripts/watch/record.js", "hops.push({ status: st, location: next ? next.href : loc });\n      url = next ? next.href : url;", "return { res: res, hops: [], final: url };")],
  ["a failed read is not caught", swap("scripts/watch/record.js", "catch (e) { await route.abort(\"failed\").catch(function () {}); return null; }", "catch (e) { throw e; }")],
  ["a long redirect loop is not stopped", swap("scripts/watch/record.js", "for (let hop = 0; hop < 10; hop++) {", "for (let hop = 0; hop < 100000; hop++) {")],
  ["the live-site refusal removed", swap("scripts/watch/gate.js", "HERE.indexOf(host) < 0", "false")],
  ["any WATCH_ALLOW_LIVE value goes", swap("scripts/watch/gate.js", "env.WATCH_ALLOW_LIVE === \"1\"", "!!env.WATCH_ALLOW_LIVE")],
  ["the trailing dot is no longer stripped", swap("scripts/watch/gate.js", ".replace(/\\.+$/, \"\")", "")],
  ["only the www live host is refused", swap("scripts/watch/gate.js", "HERE.indexOf(host) < 0", "host.indexOf(\"www.automateitaway.com\") === 0")],
  ["a raw IP is allowed", swap("scripts/watch/gate.js", "const HERE = [\"localhost\", \"127.0.0.1\"];", "const HERE = [\"localhost\", \"127.0.0.1\", \"76.76.21.21\"];")],
  ["vercel.app is allowed", swap("scripts/watch/gate.js", "HERE.indexOf(host) < 0", "HERE.indexOf(host) < 0 && !/\\.vercel\\.app$/.test(host)")],
  ["the host check is ignored", swap("scripts/watch/record.js", "if (!gate.ok) { console.error(gate.say); process.exit(1); }", "")],
  ["the exit is gone from the refusal", swap("scripts/watch/record.js", "if (!gate.ok) { console.error(gate.say); process.exit(1); }", "if (!gate.ok) { console.error(gate.say); }")],
  ["the WATCH_HOST requirement is gone", swap("scripts/watch/gate.js", "if (!text) return refuse(\"Set WATCH_HOST to the site to record, like http://localhost with its port\");", "if (!text) return { ok: true, say: \"\", host: \"\", base: \"\" };")],
  ["no desk code needed on a signed-in video", swap("scripts/watch/record.js", "if (!t.signedOut && !SECRET)", "if (false)")],
  ["the request guard is gone", swap("scripts/watch/record.js", "await ctx.route(\"**/*\", async function (route) {", "const unusedGuard = (async function (route) {")],
  ["the second net is gone", swap("scripts/watch/record.js", "ctx.on(\"requestfinished\"", "ctx.on(\"requestfinished-off\"")],
  ["service workers allowed", swap("scripts/watch/record.js", "serviceWorkers: \"block\"", "serviceWorkers: \"allow\"")],
  ["the fake carries no guard mark", swap("scripts/watch/record.js", "headers: { \"x-watch-guard\": \"fake\" }", "headers: {}")],
  ["writes let through the guard (continue)", swap("scripts/watch/record.js", "return route.fulfill({ status: 200, contentType: \"application/json\", headers: { \"x-watch-guard\": \"fake\" }", "return route.continue({ status: 200, contentType: \"application/json\", headers: { \"x-watch-guard\": \"fake\" }")],
  ["blur set to 0px", swap("scripts/watch/record.js", "blur(7px)", "blur(0px)")],
  ["card blur set to 0px", swap("scripts/watch/record.js", "blur(6px)", "blur(0px)")],
  ["the blur wrapper is never called", swap("scripts/watch/record.js", "wrap(document.body);", ";")],
  ["the blur script is not installed", swap("scripts/watch/record.js", "await ctx.addInitScript(pageSetup, { blur: BLUR, card: CARD_TEXT, secret: SECRET });", "")],
  ["the code is printed to stdout", function (f) { f["scripts/watch/record.js"] += "\nprocess.stdout.write(SECRET);\n"; }],
  ["the code is printed to stderr", function (f) { f["scripts/watch/record.js"] += "\nprocess.stderr.write(\"code \" + SECRET + \"\\n\");\n"; }],
  ["the code is written into guard.json", swap("scripts/watch/record.js", "JSON.stringify(guard, null, 2)", "JSON.stringify(Object.assign({}, guard, { c: SECRET }), null, 2)")],
  ["the code is written into another file", function (f) { f["scripts/watch/record.js"] += "\nfs.writeFileSync(path.join(work, \"note.txt\"), SECRET);\n"; }],
  ["a node-side request with a hidden name", function (f) { f["scripts/watch/record.js"] += "\nglobalThis[\"fe\" + \"tch\"](\"http://localhost:1/x\").catch(function () {});\n"; }],
  ["the code is back as a word-bounded number", function (f) { f["scripts/watch/record.js"] += "\nconst n1 = /\\b4821\\b/;\n"; }],
  ["the code is back after a backslash", function (f) { f["scripts/watch/record.js"] += "\nconst n1 = \"x\\\\b4821\";\n"; }],
  ["the code is split in two strings", function (f) { f["scripts/watch/record.js"] += "\nconst n2 = \"48\" + \"21\";\n"; }],
  ["the code is built from char codes", function (f) { f["scripts/watch/record.js"] += "\nconst n3 = String.fromCharCode(52, 56, 50, 49);\n"; }],
  ["the code is in atob", function (f) { f["scripts/watch/record.js"] += "\nconst n4 = atob(\"NDgyMQ==\");\n"; }],
  ["the code is in Buffer base64", function (f) { f["scripts/watch/build.js"] += "\nconst n5 = Buffer.from(\"NDgyMQ==\", \"base64\").toString();\n"; }],
  ["the code is a joined number list", function (f) { f["scripts/watch/voice.js"] += "\nconst n6 = [48, 21].join(\"\");\n"; }],
  ["the code is a joined digit-string list", function (f) { f["scripts/watch/voice.js"] += "\nconst n7 = [\"4\", \"8\", \"2\", \"1\"].join(\"\");\n"; }],
  ["the code is a hex number", function (f) { f["scripts/watch/tutorials.js"] += "\nconst n8 = 0x12c5;\n"; }],
  ["the code is split with concat", function (f) { f["scripts/watch/tutorials.js"] += "\nconst n9 = \"48\".concat(\"21\");\n"; }],
  ["the code is a char-code list mapped", function (f) { f["scripts/watch/voice.js"] += "\nconst n11 = [52, 56, 50, 49].map(function (x) { return x; });\n"; }],
  ["the code is a short number list reduced", function (f) { f["scripts/watch/voice.js"] += "\nconst n12 = [4, 8, 2, 1].reduce(function (a, b) { return a + b; }, \"\");\n"; }],
  ["the code is in the gate file", function (f) { f["scripts/watch/gate.js"] += "\nconst n10 = 4821;\n"; }],
  ["writes let through the guard", swap("scripts/watch/record.js", "if (m === \"GET\" || m === \"HEAD\" || m === \"OPTIONS\") {\n      const u", "if (m !== \"DELETE\") {\n      const u")],
  ["a node-side request next to the guard", function (f) { f["scripts/watch/record.js"] += "\nrequire(\"https\");\n"; }],
  ["a request from the page context", function (f) { f["scripts/watch/record.js"] += "\nasync function x(ctx){ return ctx.request.post(\"/api/x\"); }\n"; }],
  ["the desk chip blur removed", swap("scripts/watch/record.js", "\"#desk-chips button\",", "\"#x-none\",")],
  ["the header chip blur removed", swap("scripts/watch/record.js", "\"#who-chip\", ", "")],
  ["the card text blur removed", swap("scripts/watch/record.js", "article.item, article.q-card, .q-card) button[data-queue-desk]", "article.q-card) button[data-queue-desk]")],
  ["the code no longer passed to the page", swap("scripts/watch/record.js", ", secret: SECRET", "")],
  ["the code is printed", function (f) { f["scripts/watch/record.js"] += "\nconsole.log(SECRET);\n"; }],
  ["onboard desk name shows Watch how", swap("onboard.html", "data-aia-tip=\"desk-name\" data-aia-nowatch", "data-aia-tip=\"desk-name\"")],
  ["onboard desk code shows Watch how", swap("onboard.html", "data-aia-tip=\"desk-code\" data-aia-nowatch", "data-aia-tip=\"desk-code\"")],
  ["onboard email shows Watch how", swap("onboard.html", "data-aia-tip=\"email\" data-aia-nowatch", "data-aia-tip=\"email\"")],
  ["setup open desk shows Watch how", swap("setup.html", "data-aia-tip=\"open-desk\" data-aia-nowatch", "data-aia-tip=\"open-desk\"")],
  ["the skip no longer works", swap("aia-tip.js", "btn.hasAttribute(\"data-aia-nowatch\") ? \"\" : watchHref(id)", "watchHref(id)")],
  ["the skip hides every Watch how", swap("aia-tip.js", "btn.hasAttribute(\"data-aia-nowatch\") ? \"\" : watchHref(id)", "\"\"")],
  ["the blur waits for the page to load", swap("scripts/watch/record.js", "root.appendChild(blurStyle);", "document.addEventListener(\"DOMContentLoaded\", function () { document.head.appendChild(blurStyle); });")],
  ["new words are only watched after load", swap("scripts/watch/record.js", ".observe(document, { childList: true, subtree", ".observe(document.documentElement, { childList: true, subtree")],
  ["the made-up sign-in has no desk", swap("scripts/watch/record.js", "workspace: { slug: get(\"aia_ws\")", "workspace: { slugx: get(\"aia_ws\")")],
  ["the video preloads", swap("watch/drop-work.html", "preload=\"none\"", "preload=\"metadata\"")]
];
let caught = 0;
MUTANTS.forEach(function (m) {
  const copy = JSON.parse(JSON.stringify(files));
  const sink = [];
  try { m[1](copy); rules(copy, sink); } catch (e) { sink.push("threw: " + e.message); }
  if (sink.some(function (x) { return /mutant target missing/.test(x); })) { failed += 1; console.error("FAIL mutant no longer applies: " + m[0]); }
  else if (sink.length) caught += 1;
  else { failed += 1; console.error("FAIL mutant not caught: " + m[0]); }
});
console.log("check-watch-pages mutants: " + caught + "/" + MUTANTS.length + " caught");

if (failed) {
  console.error("check-watch-pages failed (" + failed + " failed, " + passed + " passed)");
  process.exit(1);
}
console.log("check-watch-pages ok (" + passed + " checks)");
