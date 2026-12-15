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
    const m = { tag: "", classes: [], attrs: [] };
    one.replace(/^[a-z0-9]+/i, function (t) { m.tag = t.toLowerCase(); return ""; })
      .replace(/\.([a-z0-9_-]+)/gi, function (_, c) { m.classes.push(c); return ""; })
      .replace(/\[([a-z0-9_-]+)(?:="?([^"\]]*)"?)?\]/gi, function (_, a, v) { m.attrs.push([a, v]); return ""; });
    return m;
  }
  function matches(el, sel) {
    return sel.split(",").some(function (one) {
      const m = parseSel(one.trim());
      if (m.tag && el.tagName !== m.tag) return false;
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
    focus: function () { doc.activeElement = this; },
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
    fetch: function () { counts.fetch += 1; return Promise.resolve({ ok: true, json: function () { return Promise.resolve({}); } }); },
    XMLHttpRequest: function () { counts.xhr += 1; this.open = function () {}; this.send = function () {}; this.setRequestHeader = function () {}; } };
  sandbox.window = sandbox;
  const root = new page.El("div"); root.id = "cs";
  const draft = new page.El("button"); draft.id = "cs-draft"; draft.textContent = "Draft it";
  const words = new page.El("textarea"); words.id = "cs-words"; words.value = "Answer missed calls and text back";
  root.appendChild(words); root.appendChild(draft);
  page.body.appendChild(root);
  vm.runInNewContext(tipSrc, sandbox, { filename: "aia-tip.js", timeout: 3000 });
  vm.runInNewContext(cspSrc, sandbox, { filename: "create-speak-pack.js", timeout: 3000 });
  const out = { counts: counts };
  const tipBtn = page.body.querySelector("button[data-aia-tip=draft-pack]");
  const packBtn = page.doc.getElementById("cs-draft-pack");
  const review = page.doc.getElementById("cs-pack-review");
  out.found = !!tipBtn && !!packBtn && !!review;
  if (!out.found) return out;
  out.reviewHiddenAtStart = review.hidden === true;
  page.fire(which === "pack" ? packBtn : tipBtn, "click");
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
    sessionStorage: { getItem: function () { return null; }, setItem: function () {} }, console: console };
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
const WATCH_SRC = ["build.js", "record.js", "tutorials.js", "voice.js"];
function bigNumbers(src) { return (src.match(/(?<![\w.])\d{4,}(?![\w])/g) || []); }
function secretLooking(src) {
  return /["'`][A-Za-z0-9_-]{24,}["'`]/.test(src) || /\b(sk|xai|ghp|gho|pk)[-_][A-Za-z0-9]{16,}/.test(src) || /Bearer\s+[A-Za-z0-9._-]{16,}/.test(src);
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
  ok(ctl.found === true && ctl.requests >= 1 && ctl.packBtnFree === false, "stand-in Create: tapping Draft a pack itself does start a draft (the check can see one)", sink);
  ok(tap.found === true && tap.reviewHiddenAtStart === true && tap.popup === true, "stand-in Create: tapping the ? opens its tip", sink);
  ok(tap.requests === 0 && tap.counts && tap.counts.fetch === 0 && tap.counts.xhr === 0 && tap.counts.beacon === 0, "stand-in Create: tapping the ? makes no request", sink);
  ok(tap.reviewHidden === true && tap.packBtnFree === true && tap.href === "", "stand-in Create: tapping the ? starts no draft and goes nowhere", sink);
  const rec = files["scripts/watch/record.js"] || "";
  ok(/serviceWorkers: "block"/.test(rec), "the recorder blocks service workers, so no request skips the guard", sink);
  const readBlock = rec.indexOf('if (m === "GET" || m === "HEAD" || m === "OPTIONS") {');
  const fakeAt = rec.indexOf('return route.fulfill({ status: 200, contentType: "application/json", headers: { "x-watch-guard": "fake" }');
  ok(readBlock > 0 && fakeAt > readBlock && rec.split("route.continue()").length === 2 && rec.indexOf("route.continue()") < fakeAt && rec.slice(rec.indexOf("route.continue()"), fakeAt).indexOf("guard.reads++") < 0 || false, "the recorder lets only reads through and fakes every other request", sink);
  ok(/guard\.passedNonGet\.push/.test(rec) && /x-watch-guard/.test(rec), "the recorder proves no other request got through", sink);
  // The recorder is safe to keep in a public repo: no secret in it, no host default, writes always stopped, private words blurred.
  const watchSrc = {};
  WATCH_SRC.forEach(function (n) { watchSrc[n] = files["scripts/watch/" + n] || ""; });
  ok(WATCH_SRC.every(function (n) { return watchSrc[n].length > 0; }), "the recorder files are all there", sink);
  ok(WATCH_SRC.every(function (n) { return bigNumbers(watchSrc[n]).every(function (x) { return BENIGN_NUMBERS.indexOf(x) >= 0; }); }), "no number of four digits or more in scripts/watch except plain sizes and times (no desk code)", sink);
  ok(WATCH_SRC.every(function (n) { return !secretLooking(watchSrc[n]); }), "nothing in scripts/watch looks like a key or token", sink);
  ["AIA_DESK_OWNER_CODE", "AIA_DESK_PASSWORD", "XAI_API_KEY"].forEach(function (name) {
    const val = process.env[name] || "";
    if (val.length >= 4) ok(WATCH_SRC.every(function (n) { return watchSrc[n].indexOf(val) < 0; }), "scripts/watch holds no copy of the secret set in " + name, sink);
  });
  ok(!/WATCH_BASE/.test(rec) && !/\|\|\s*["'`]https?:/.test(rec) && !/=\s*["'`]https?:\/\/[^"'`]*["'`];/.test(rec), "the recorder has no default host", sink);
  ok(/process\.env\.WATCH_HOST/.test(rec) && /process\.env\.WATCH_ALLOW_LIVE !== "1"/.test(rec) && /automateitaway\\\.com/.test(rec) && /process\.exit\(1\)/.test(rec), "the recorder needs WATCH_HOST and refuses the live site unless WATCH_ALLOW_LIVE=1", sink);
  ok(rec.split('m === "GET" || m === "HEAD" || m === "OPTIONS"').length === 3 && !/\bm\s*!==?\s*"(POST|PUT|PATCH|DELETE)"/.test(rec), "the recorder treats only GET, HEAD and OPTIONS as reads", sink);
  ok(!/\b(?:ctx|context|page|browser)\.request\b/.test(rec) && !/require\(["'](?:https?|net|tls|node-fetch|undici|axios)["']\)/.test(rec) && rec.split("fetch(").length === 2 && rec.indexOf("route.fetch(") > 0, "the recorder sends nothing from node itself (only the one live Desk AI status read through the route)", sink);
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
  files.tutorials = require("./watch/tutorials");
  VIDEOS.forEach(function (slug) {
    const base = path.join(root, "watch", "video", slug);
    const has = function (ext) { return fs.existsSync(base + ext); };
    files["media:" + slug] = {
      mp4: has(".mp4") ? fs.statSync(base + ".mp4").size : 0,
      seconds: has(".mp4") ? mp4Seconds(fs.readFileSync(base + ".mp4")) : 0,
      poster: has(".jpg") ? fs.statSync(base + ".jpg").size : 0,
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
  ["the check left out of npm test", swap("package.json", "node scripts/check-watch-pages.js", "node scripts/check-nothing.js")],
  ["a watch file under api/", function (f) { f["api-list"] += "\nwatch.js"; }],
  [".vercelignore hides /watch", function (f) { f[".vercelignore"] += "watch/\n"; }],
  ["a desk code put back in the recorder", function (f) { f["scripts/watch/record.js"] += "\nconst deskCode = 4821;\n"; }],
  ["a code put in another recorder file", function (f) { f["scripts/watch/build.js"] += "\nconst pin = 90417;\n"; }],
  ["a token-looking string in the recorder", function (f) { f["scripts/watch/voice.js"] += "\nconst k = \"abcdefghijklmnopqrstuvwxyz0123456789\";\n"; }],
  ["a key prefix in the recorder", function (f) { f["scripts/watch/voice.js"] += "\nconst k = 'sk-abcdefghijklmnop1234';\n"; }],
  ["the live host is the default again", swap("scripts/watch/record.js", "String(process.env.WATCH_HOST || \"\")", "String(process.env.WATCH_HOST || \"https://example.test\")")],
  ["the old WATCH_BASE is back", function (f) { f["scripts/watch/record.js"] += "\nconst B2 = process.env.WATCH_BASE;\n"; }],
  ["the live-site refusal removed", swap("scripts/watch/record.js", "process.env.WATCH_ALLOW_LIVE !== \"1\"", "false")],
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
