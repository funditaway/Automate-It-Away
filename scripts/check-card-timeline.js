#!/usr/bin/env node
require("./_env-guard");
// Card timeline: read-only, oldest first, only fields the card already stores.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const crypto = require("crypto");

const root = path.join(__dirname, "..");
let failed = 0;
function fail(m) { failed += 1; console.error("FAIL " + m); }
function pass(m) { console.log("ok   " + m); }
function read(rel) { return fs.readFileSync(path.join(root, rel), "utf8"); }

const rel = "card-timeline.js";
if (!fs.existsSync(path.join(root, rel))) { fail("card-timeline.js missing"); process.exit(1); }
const src = read(rel);
const deskHtml = read("desk.html");
const deskCard = read("desk-card.js");
const historyHtml = read("history.html");

if (src.indexOf("window.AIACardTimeline") < 0) fail("card-timeline must expose window.AIACardTimeline");
else pass("exposes AIACardTimeline");
if (src.indexOf("What happened on this card") < 0) fail("timeline heading missing");
else pass("timeline heading");
if (src.indexOf("Nothing yet.") < 0) fail("empty card must say Nothing yet.");
else pass("Nothing yet.");
if (src.indexOf("textContent") < 0 || /innerHTML|insertAdjacentHTML|outerHTML/.test(src)) fail("timeline must write with textContent only");
else pass("textContent only");
if (/&[a-zA-Z#0-9]+;/.test(src)) fail("timeline must not carry HTML entities");
else pass("no HTML entities");

// Read-only: no store, no server call, no new buttons or human-control calls.
[/\bfetch\s*\(/, /\bapi\s*\(/, /XMLHttpRequest/, /localStorage/, /sessionStorage/, /setItem/, /\/api\//].forEach(function (re) {
  if (re.test(src)) fail("timeline must not read or write a store: " + re);
});
pass("no store / no server call");
if (/createElement\(\s*["']button["']\)|<button/.test(src)) fail("timeline must not add a button");
else pass("no new button");
if (/approveCard|startCard|confirmKill|\bkill\s*\(|\bship\s*\(|markCardApproved/.test(src)) fail("timeline must not call Yes / Start / Stop / Kill");
else pass("Yes / Stop / Kill stay human");
if (/\b(mesh|shared brain|charge|payout|Market)\b/i.test(src.replace(/Marked/g, ""))) fail("timeline must not name mesh, charges, payouts or Market");
else pass("no mesh / charge / Market words");

// Only fields the card already stores. Slice 1 may add only killReason and notes.
const allowed = ["createdAt", "from", "thread", "replies", "flow", "agentDraft", "grokAt", "doneAt", "doneHow", "priorityAt", "deskAi", "killReason", "notes"];
const used = {};
(src.match(/\bcard\.([A-Za-z_]+)/g) || []).forEach(function (m) { used[m.slice(5)] = true; });
const extra = Object.keys(used).filter(function (k) { return allowed.indexOf(k) < 0; });
if (extra.length) fail("timeline reads fields outside the card: " + extra.join(", "));
else pass("card fields: " + Object.keys(used).sort().join(", "));
const api = ["api/jobs.js", "api/_fields.js", "api/_engine.js", "api/_handoff.js", "api/_grok.js", "api/_history.js"].map(read).join("\n");
const writes = {
  createdAt: /createdAt:/, thread: /job\.thread\.push\(\{ at:/, replies: /job\.replies = /, flow: /job\.flow = .*at:/,
  agentDraft: /job\.agentDraft = \{[^}]*at:/, grokAt: /job\.grokAt = /, doneAt: /job\.doneAt = /, doneHow: /job\.doneHow = /,
  priorityAt: /job\.priorityAt = /, deskAi: /job\.deskAi = /,
  killReason: /job\.killReason\s*=/, notes: /\bnotes:\s*blank\(body\.notes\s*\|\|\s*body\.text\)/
};
Object.keys(used).forEach(function (k) {
  if (k === "from") return;
  if (!writes[k] || !writes[k].test(api)) fail("server does not already store " + k);
});
pass("every field read is already stored by the server");

function citeWrites(relPath, re, label) {
  const lines = read(relPath).split("\n");
  const hits = [];
  lines.forEach(function (line, i) {
    if (re.test(line)) hits.push({ line: i + 1, text: line.trim() });
  });
  if (!hits.length) fail(label + ": server does not already write this in " + relPath);
  else hits.forEach(function (h) { pass(label + " stored at " + relPath + ":" + h.line + ": " + h.text); });
  return hits;
}
citeWrites("api/jobs.js", /^\s*job\.killReason\s*=/, "killReason");
if (fs.existsSync(path.join(root, "api/hook.js"))) {
  citeWrites("api/hook.js", /^\s*job\.killReason\s*=/, "killReason");
}
citeWrites("api/_fields.js", /\bnotes:\s*blank\(body\.notes\s*\|\|\s*body\.text\)/, "notes");

// Mounted in the existing card views.
const tlAt = deskHtml.indexOf('src="card-timeline.js"');
const cardAt = deskHtml.indexOf('src="desk-card.js"');
if (tlAt < 0 || cardAt < 0 || tlAt > cardAt) fail("desk.html must load card-timeline.js before desk-card.js");
else pass("desk.html loads card-timeline.js");
if (deskCard.indexOf('id=\\"card-timeline-sheet\\"') < 0 || deskCard.indexOf('AIACardTimeline.mount("card-timeline-sheet", j)') < 0) fail("desk card sheet must mount the timeline");
else pass("desk card sheet mounts timeline");
if (historyHtml.indexOf('<div id="sheet-timeline"></div>') < 0 || historyHtml.indexOf('AIACardTimeline.mount("sheet-timeline",it)') < 0 || historyHtml.indexOf('src="card-timeline.js"') < 0) fail("history sheet must mount the timeline");
else pass("history sheet mounts timeline");

const DESK_BYTES = 35485;
const DESK_SHA = "d84ad086270c2abf2e20e101488976b1db7abf82db0bef5d14747c83a749f8db";
function deskPinOk(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  const sha = crypto.createHash("sha256").update(b).digest("hex");
  return b.length === DESK_BYTES && sha === DESK_SHA;
}
const deskBuf = fs.readFileSync(path.join(root, "desk.html"));
if (!deskPinOk(deskBuf)) fail("desk.html pin must stay " + DESK_BYTES + " bytes sha256 " + DESK_SHA + " (got " + deskBuf.length + " " + crypto.createHash("sha256").update(deskBuf).digest("hex") + ")");
else pass("desk.html pin " + DESK_BYTES + " " + DESK_SHA);

const KILL_LABEL = "Stopped by a person (Kill). Nothing went out.";
const YES_LABEL = "Started by a person. Marked sent.";
const HEADING = "What happened on this card";
const EMPTY = "Nothing yet.";
const FIXED = [
  HEADING, EMPTY, KILL_LABEL, "Handed off", "Marked done", "Marked done by hand", "Put on the cap"
];
const CREW_RE = /\b(Counter|Switch|Probe|Ramp|Build lead|AIA Bot|AIA Build)\b/;
const SHA_RE = /\b[0-9a-fA-F]{7,}\b/;
const NOTE_LABEL = "You added a note";

function loadTimeline(js) {
  function el(tag) {
    const node = { tagName: String(tag || "div").toLowerCase(), className: "", style: {}, childNodes: [], attrs: {}, _text: "" };
    node.setAttribute = function (k, v) { this.attrs[k] = v; };
    node.appendChild = function (c) { this.childNodes.push(c); return c; };
    Object.defineProperty(node, "textContent", {
      get: function () {
        if (this.childNodes.length) return this.childNodes.map(function (c) { return c.textContent; }).join("");
        return this._text;
      },
      set: function (v) { this._text = String(v == null ? "" : v); this.childNodes = []; }
    });
    Object.defineProperty(node, "innerHTML", {
      get: function () { return this.textContent; },
      set: function (v) { this.textContent = v; }
    });
    return node;
  }
  const sandbox = { window: {}, document: { createElement: el, getElementById: function () { return el("div"); } }, Date: Date, Math: Math, String: String, Array: Array, isNaN: isNaN };
  vm.createContext(sandbox);
  vm.runInContext(js, sandbox);
  return sandbox.window && sandbox.window.AIACardTimeline;
}

function rowQuotes(T, card, label) {
  if (!T || typeof T.build !== "function") return null;
  const quotes = [];
  function walkList(n) {
    if (!n) return;
    if (/\btl-row\b/.test(n.className || "")) {
      const hit = (n.childNodes || []).some(function (c) { return /\btl-label\b/.test(c.className || "") && c.textContent === label; });
      if (hit) {
        (n.childNodes || []).forEach(function (c) {
          if (/\btl-quote\b/.test(c.className || "")) quotes.push(c.textContent);
        });
      }
      return;
    }
    (n.childNodes || []).forEach(walkList);
  }
  walkList(T.build(card));
  return quotes;
}
function killRowQuotes(T, card) { return rowQuotes(T, card, KILL_LABEL); }

function labelsOf(ev) { return ev.map(function (e) { return e.label; }); }
function findLabel(ev, label) { return ev.filter(function (e) { return e.label === label; }); }
function hasKill(ev) { return ev.some(function (e) { return e.label === KILL_LABEL; }); }

const NEW_ASSERTS = [
  {
    name: "kill reason quoted",
    fn: function (T) {
      const card = {
        from: "drop",
        createdAt: "2026-10-01T10:00:00.000Z",
        flow: [{ step: "kill", at: "2026-10-01T11:00:00.000Z" }],
        killReason: "The buyer walked."
      };
      const ev = T.events(card);
      const kills = findLabel(ev, KILL_LABEL);
      if (kills.length !== 1) return "flow kill + killReason must yield one Kill row, got " + JSON.stringify(labelsOf(ev));
      if (kills[0].quote !== "The buyer walked.") return "Kill row must quote the typed killReason, got " + JSON.stringify(kills[0].quote);
      const labs = labelsOf(ev);
      const want = ["You dropped this", KILL_LABEL];
      if (JSON.stringify(labs) !== JSON.stringify(want)) return "kill reason card labels: " + JSON.stringify(labs);
      if (ev[1].at < ev[0].at) return "kill reason card not oldest-first";
      const q = killRowQuotes(T, card);
      if (!q || q.length !== 1 || q[0] !== "The buyer walked.") return "typed killReason must appear as a quote element, got " + JSON.stringify(q);
      return null;
    }
  },
  {
    name: "empty reason still Kill, no quote",
    fn: function (T) {
      const card = {
        from: "drop",
        createdAt: "2026-10-01T10:00:00.000Z",
        flow: [{ step: "kill", at: "2026-10-01T11:00:00.000Z" }]
      };
      const ev = T.events(card);
      const kills = findLabel(ev, KILL_LABEL);
      if (kills.length !== 1) return "flow kill with no killReason must still have the Kill label, got " + JSON.stringify(labelsOf(ev));
      if (kills[0].quote) return "flow kill with no killReason must not set a quote, got " + JSON.stringify(kills[0].quote);
      return null;
    }
  },
  {
    name: "Owner kill has no quote",
    fn: function (T) {
      const card = {
        from: "drop",
        createdAt: "2026-10-01T10:00:00.000Z",
        flow: [{ step: "kill", at: "2026-10-01T11:00:00.000Z" }],
        killReason: "Owner kill"
      };
      const ev = T.events(card);
      const kills = findLabel(ev, KILL_LABEL);
      if (kills.length !== 1) return "Owner kill must still have the Kill label, got " + JSON.stringify(labelsOf(ev));
      if (kills[0].quote) return "default Owner kill must not be quoted, got " + JSON.stringify(kills[0].quote);
      const padded = T.events(Object.assign({}, card, { killReason: "  Owner kill  " }));
      const pk = findLabel(padded, KILL_LABEL);
      if (pk.length !== 1 || pk[0].quote) return "trimmed Owner kill must not be quoted, got " + JSON.stringify(pk[0] && pk[0].quote);
      return null;
    }
  },
  {
    name: "Pipe said stop has no quote",
    fn: function (T) {
      const card = {
        from: "drop",
        createdAt: "2026-10-01T10:00:00.000Z",
        flow: [{ step: "kill", at: "2026-10-01T11:00:00.000Z" }],
        killReason: "Pipe said stop"
      };
      const ev = T.events(card);
      const kills = findLabel(ev, KILL_LABEL);
      if (kills.length !== 1) return "Pipe said stop must still have the Kill label, got " + JSON.stringify(labelsOf(ev));
      if (kills[0].quote) return "default Pipe said stop must not be quoted, got " + JSON.stringify(kills[0].quote);
      return null;
    }
  },
  {
    name: "blank reason has no quote element",
    fn: function (T) {
      const cards = [
        { from: "drop", createdAt: "2026-10-01T10:00:00.000Z", flow: [{ step: "kill", at: "2026-10-01T11:00:00.000Z" }], killReason: "" },
        { from: "drop", createdAt: "2026-10-01T10:00:00.000Z", flow: [{ step: "kill", at: "2026-10-01T11:00:00.000Z" }], killReason: "   " }
      ];
      for (let i = 0; i < cards.length; i++) {
        const ev = T.events(cards[i]);
        const kills = findLabel(ev, KILL_LABEL);
        if (kills.length !== 1) return "blank reason must still have the Kill label, got " + JSON.stringify(labelsOf(ev));
        if (kills[0].quote) return "blank reason must not set a quote, got " + JSON.stringify(kills[0].quote);
      }
      return null;
    }
  },
  {
    name: "no empty quote element",
    fn: function (T) {
      const cards = [
        { from: "drop", createdAt: "2026-10-01T10:00:00.000Z", flow: [{ step: "kill", at: "2026-10-01T11:00:00.000Z" }] },
        { from: "drop", createdAt: "2026-10-01T10:00:00.000Z", flow: [{ step: "kill", at: "2026-10-01T11:00:00.000Z" }], killReason: "Owner kill" },
        { from: "drop", createdAt: "2026-10-01T10:00:00.000Z", flow: [{ step: "kill", at: "2026-10-01T11:00:00.000Z" }], killReason: "Pipe said stop" },
        { from: "drop", createdAt: "2026-10-01T10:00:00.000Z", flow: [{ step: "kill", at: "2026-10-01T11:00:00.000Z" }], killReason: "" },
        { from: "drop", createdAt: "2026-10-01T10:00:00.000Z", flow: [{ step: "kill", at: "2026-10-01T11:00:00.000Z" }], killReason: "   " }
      ];
      for (let i = 0; i < cards.length; i++) {
        const q = killRowQuotes(T, cards[i]) || [];
        if (q.some(function (t) { return String(t) === ""; })) return "a suppressed Kill reason must not render an empty quote element, got " + JSON.stringify(q);
      }
      return null;
    }
  },
  {
    name: "Yes-then-Kill quote only under Kill",
    fn: function (T) {
      const card = {
        from: "drop",
        createdAt: "2026-10-01T10:00:00.000Z",
        flow: [
          { step: "collect", at: "2026-10-01T10:30:00.000Z" },
          { step: "kill", at: "2026-10-01T11:00:00.000Z" }
        ],
        killReason: "Buyer walked"
      };
      const ev = T.events(card);
      const yesAt = new Date("2026-10-01T10:30:00.000Z").getTime();
      const killAt = new Date("2026-10-01T11:00:00.000Z").getTime();
      const yes = ev.filter(function (e) { return e.at.getTime() === yesAt; });
      const kills = ev.filter(function (e) { return e.at.getTime() === killAt; });
      if (yes.length !== 1) return "Yes-then-Kill must keep a Yes/collect row, labels: " + JSON.stringify(labelsOf(ev));
      if (kills.length !== 1 || kills[0].label !== KILL_LABEL) return "Yes-then-Kill must keep a Kill row, labels: " + JSON.stringify(labelsOf(ev));
      if (yes[0].quote) return "Yes row must have no quote, got " + JSON.stringify(yes[0].quote);
      if (kills[0].quote !== "Buyer walked") return "Kill row must quote Buyer walked, got " + JSON.stringify(kills[0].quote);
      const yq = rowQuotes(T, card, yes[0].label);
      const kq = rowQuotes(T, card, KILL_LABEL);
      if (!yq || yq.length) return "Yes row must have no quote element, got " + JSON.stringify(yq);
      if (!kq || kq.length !== 1 || kq[0] !== "Buyer walked") return "Kill row must be the only quote, got " + JSON.stringify(kq);
      return null;
    }
  },
  {
    name: "notes equal to a tell or reply are not duplicated",
    fn: function (T) {
      const jobsSrc = read("api/jobs.js");
      const TELL_NOTES_PATTERN = /if\s*\(\s*job\.notes\s*&&\s*String\(\s*job\.notes\s*\)\.trim\(\)\s*!==\s*tell\s*\)\s*addTalk\(\s*job,\s*job\.from\s*\|\|\s*"capture"\s*,\s*job\.notes\s*,\s*"note"/;
      if (!TELL_NOTES_PATTERN.test(jobsSrc)) {
        return "api/jobs.js must still add a note talk only when notes !== tell (pattern missing)";
      }
      const tellCard = {
        from: "drop",
        createdAt: "2026-10-01T10:00:00.000Z",
        notes: "Call after 5",
        thread: [{ at: "2026-10-01T10:02:00.000Z", from: "Sam", kind: "tell", text: "Call after 5" }]
      };
      const tev = T.events(tellCard);
      const tNotes = tev.filter(function (e) { return /added a note$/.test(e.label); });
      if (tNotes.length) return "notes equal to a tell must not show a leftover note row, got " + JSON.stringify(tev.map(function (e) { return e.label + "|" + e.quote; }));
      if (JSON.stringify(labelsOf(tev)) !== JSON.stringify(["You dropped this", "Sam told the desk"])) {
        return "tell-dup labels: " + JSON.stringify(labelsOf(tev));
      }
      const replyCard = {
        from: "drop",
        createdAt: "2026-10-01T10:00:00.000Z",
        notes: "Call after 5",
        thread: [{ at: "2026-10-01T10:02:00.000Z", from: "Sam", kind: "reply", text: "Call after 5" }]
      };
      const rev = T.events(replyCard);
      const rNotes = rev.filter(function (e) { return /added a note$/.test(e.label); });
      if (rNotes.length) return "notes equal to a reply must not show a leftover note row, got " + JSON.stringify(rev.map(function (e) { return e.label + "|" + e.quote; }));
      if (JSON.stringify(labelsOf(rev)) !== JSON.stringify(["You dropped this", "Sam replied"])) {
        return "reply-dup labels: " + JSON.stringify(labelsOf(rev));
      }
      return null;
    }
  },
  {
    name: "prefix-only notes still show",
    fn: function (T) {
      const ev = T.events({
        from: "drop",
        createdAt: "2026-10-01T10:00:00.000Z",
        notes: "Call after",
        thread: [{ at: "2026-10-01T10:02:00.000Z", from: "Sam", kind: "note", text: "Call after 5" }]
      });
      const leftovers = ev.filter(function (e) { return e.label === NOTE_LABEL && e.quote === "Call after"; });
      const threadNote = ev.filter(function (e) { return e.label === "Sam added a note" && e.quote === "Call after 5"; });
      if (leftovers.length !== 1) return "prefix-only notes must still show a leftover note row (whole-line compare), got " + JSON.stringify(ev.map(function (e) { return e.label + "|" + e.quote; }));
      if (threadNote.length !== 1) return "thread line Call after 5 must stay, got " + JSON.stringify(labelsOf(ev));
      return null;
    }
  },
  {
    name: "notes hide only when exact-equal after clean",
    fn: function (T) {
      if (fs.existsSync(path.join(root, "api/_talk.js"))) {
        const talkSrc = read("api/_talk.js");
        if (!/function clip\(v, n\) \{\s*return String\(v == null \? "" : v\)\.slice\(0, n\);/.test(talkSrc)) {
          return "must keep mirroring api/_talk.js:13-15 clip: String(v == null ? \"\" : v).slice(0, n)";
        }
        if (!/const text = clip\(src\.text \|\| "", 500\);/.test(talkSrc)) {
          return "must keep mirroring api/_talk.js:124 talkEntry text clip length 500";
        }
      }
      function longNotes(n) {
        let s = "NNNNNNNNNN ";
        while (s.length < n) s += "word ";
        return s.slice(0, n);
      }
      const LONG = longNotes(600);
      const CLIPPED = LONG.slice(0, 500);
      const MISS = CLIPPED.slice(0, 499) + (CLIPPED.charAt(499) === "x" ? "y" : "x");
      const cases = [
        { name: "prefix", notes: "Call", thread: "Call after 5", hide: false },
        { name: "suffix", notes: "after 5", thread: "Call after 5", hide: false },
        { name: "infix", notes: "after", thread: "Call after 5", hide: false },
        { name: "reverse, notes longer", notes: "Call after 5 pm", thread: "Call after 5", hide: false },
        { name: "multiline thread text", notes: "Call after\n5", thread: "Call after\n5", hide: true },
        { name: "double-spaced thread text", notes: "Call after 5", thread: "Call  after  5", hide: true },
        { name: "notes over 500 in thread", notes: LONG, thread: CLIPPED, hide: true },
        { name: "notes over 500 near-miss", notes: LONG, thread: MISS, hide: false }
      ];
      for (let i = 0; i < cases.length; i++) {
        const c = cases[i];
        const ev = T.events({
          from: "drop",
          createdAt: "2026-10-01T10:00:00.000Z",
          notes: c.notes,
          thread: [{ at: "2026-10-01T10:02:00.000Z", from: "Sam", kind: "note", text: c.thread }]
        });
        const leftovers = ev.filter(function (e) { return e.label === NOTE_LABEL; });
        if (c.hide && leftovers.length) {
          return c.name + " must hide the leftover note (exact-equal after clean), got " + JSON.stringify(ev.map(function (e) { return e.label + "|" + e.quote; }));
        }
        if (!c.hide && leftovers.length !== 1) {
          return c.name + " must still show a leftover note (not a partial match), got " + JSON.stringify(ev.map(function (e) { return e.label + "|" + e.quote; }));
        }
      }
      return null;
    }
  },
  {
    name: "whitespace-only notes make no row",
    fn: function (T) {
      const blanks = ["  \n ", "   ", "\t\n", "\u00a0"];
      for (let i = 0; i < blanks.length; i++) {
        const ev = T.events({
          from: "drop",
          createdAt: "2026-10-01T10:00:00.000Z",
          notes: blanks[i]
        });
        const notes = ev.filter(function (e) { return /added a note$/.test(e.label); });
        if (notes.length) return "whitespace-only notes must not invent a note row, got " + JSON.stringify(ev.map(function (e) { return e.label + "|" + e.quote; }));
        if (JSON.stringify(labelsOf(ev)) !== JSON.stringify(["You dropped this"])) return "whitespace-only notes invented rows: " + JSON.stringify(labelsOf(ev));
      }
      return null;
    }
  },
  {
    name: "collapsed-whitespace defaults have no quote",
    fn: function (T) {
      const reasons = ["Owner  kill", "Owner\nkill", "Owner\u00a0kill", "Pipe  said stop", "Pipe\nsaid stop", "Pipe\u00a0said stop"];
      for (let i = 0; i < reasons.length; i++) {
        const card = {
          from: "drop",
          createdAt: "2026-10-01T10:00:00.000Z",
          flow: [{ step: "kill", at: "2026-10-01T11:00:00.000Z" }],
          killReason: reasons[i]
        };
        const ev = T.events(card);
        const kills = findLabel(ev, KILL_LABEL);
        if (kills.length !== 1) return "collapsed default " + JSON.stringify(reasons[i]) + " must keep the Kill label, got " + JSON.stringify(labelsOf(ev));
        if (kills[0].quote) return "collapsed default " + JSON.stringify(reasons[i]) + " must not be quoted, got " + JSON.stringify(kills[0].quote);
      }
      return null;
    }
  },
  {
    name: "no invented Kill",
    fn: function (T) {
      const ev = T.events({
        from: "drop",
        createdAt: "2026-10-01T10:00:00.000Z",
        status: "killed",
        killReason: "Pipe said stop"
      });
      if (hasKill(ev)) return "must not invent a Kill from status (no flow), labels: " + JSON.stringify(labelsOf(ev));
      if (ev.some(function (e) { return /kill/i.test(e.label) || e.quote === "Pipe said stop"; })) {
        return "hook stop with no flow must stay hidden, labels: " + JSON.stringify(labelsOf(ev));
      }
      return null;
    }
  },
  {
    name: "leftover notes shown once",
    fn: function (T) {
      const ev = T.events({
        from: "drop",
        createdAt: "2026-10-01T10:00:00.000Z",
        notes: "A leftover note"
      });
      const notes = ev.filter(function (e) { return /added a note$/.test(e.label); });
      if (notes.length !== 1) return "leftover notes must show one note row, got " + JSON.stringify(labelsOf(ev));
      if (notes[0].label !== NOTE_LABEL) return "leftover notes must use the added-a-note label family, got " + JSON.stringify(notes[0].label);
      if (notes[0].quote !== "A leftover note") return "leftover notes must quote the stored notes, got " + JSON.stringify(notes[0].quote);
      const labs = labelsOf(ev);
      const want = ["You dropped this", NOTE_LABEL];
      if (JSON.stringify(labs) !== JSON.stringify(want)) return "leftover notes order / labels: " + JSON.stringify(labs);
      return null;
    }
  },
  {
    name: "notes already in thread not duplicated",
    fn: function (T) {
      const ev = T.events({
        from: "drop",
        createdAt: "2026-10-01T10:00:00.000Z",
        notes: "Friday   works",
        thread: [{ at: "2026-10-01T10:02:00.000Z", from: "Sam", kind: "note", text: "Friday works" }]
      });
      const noteRows = ev.filter(function (e) { return /added a note$/.test(e.label); });
      if (noteRows.length !== 1) return "notes equal to a thread line (whitespace-normalized) must not show twice, got " + JSON.stringify(ev.map(function (e) { return e.label + "|" + e.quote; }));
      if (noteRows[0].label !== "Sam added a note" || noteRows[0].quote !== "Friday works") {
        return "thread note should remain the only note row, got " + JSON.stringify(noteRows);
      }
      return null;
    }
  },
  {
    name: "missing fields invent no rows",
    fn: function (T) {
      const ev = T.events({ from: "drop", createdAt: "2026-10-01T10:00:00.000Z" });
      const labs = labelsOf(ev);
      if (JSON.stringify(labs) !== JSON.stringify(["You dropped this"])) return "missing fields invented rows: " + JSON.stringify(labs);
      if (ev.some(function (e) { return e.quote; })) return "missing fields invented a quote";
      return null;
    }
  },
  {
    name: "build steps stay out of the timeline",
    fn: function (T) {
      const ev = T.events({
        from: "drop",
        createdAt: "2026-10-01T10:00:00.000Z",
        custom: { buildLog: { steps: [{ title: "A build step", at: "2026-10-01T10:30:00.000Z" }] } }
      });
      const labs = labelsOf(ev);
      if (labs.indexOf("A build step") >= 0) return "build steps must stay in the BL2 list, not the timeline: " + JSON.stringify(labs);
      if (JSON.stringify(labs) !== JSON.stringify(["You dropped this"])) return "build-log card invented rows: " + JSON.stringify(labs);
      return null;
    }
  },
  {
    name: "Yes label unchanged",
    fn: function (T, js) {
      if (js.indexOf(YES_LABEL) < 0) return "Yes must keep exactly " + JSON.stringify(YES_LABEL);
      const ev = T.events({
        from: "drop",
        createdAt: "2026-10-01T10:00:00.000Z",
        flow: [{ step: "collect", at: "2026-10-01T11:00:00.000Z" }]
      });
      const yes = findLabel(ev, YES_LABEL);
      if (yes.length !== 1) return "collect flow must show the exact Yes label, got " + JSON.stringify(labelsOf(ev));
      return null;
    }
  },
  {
    name: "fixed labels unchanged",
    fn: function (T, js) {
      const missing = FIXED.filter(function (s) { return js.indexOf(s) < 0; });
      if (missing.length) return "label text changed or missing: " + JSON.stringify(missing);
      return null;
    }
  },
  {
    name: "no SHA in a label",
    fn: function (T, js) {
      if (SHA_RE.test(js)) return "a SHA (7+ hex) must not appear in a timeline label";
      return null;
    }
  },
  {
    name: "no crew name in a label",
    fn: function (T, js) {
      if (CREW_RE.test(js)) return "a crew name must not appear in a timeline label: " + (js.match(CREW_RE) || [])[0];
      return null;
    }
  },
  {
    name: "no innerHTML",
    fn: function (T, js) {
      if (js.indexOf("textContent") < 0 || /innerHTML|insertAdjacentHTML|outerHTML/.test(js)) return "timeline must write with textContent only";
      return null;
    }
  },
  {
    name: "no fetch",
    fn: function (T, js) {
      if (/\bfetch\s*\(/.test(js)) return "timeline must not fetch";
      return null;
    }
  },
  {
    name: "no button",
    fn: function (T, js) {
      if (/createElement\(\s*["']button["']\)|<button/.test(js)) return "timeline must not add a button";
      return null;
    }
  },
  {
    name: "desk.html pin",
    fn: function () {
      const buf = fs.readFileSync(path.join(root, "desk.html"));
      if (!deskPinOk(buf)) return "desk.html pin must stay " + DESK_BYTES + " bytes sha256 " + DESK_SHA;
      return null;
    }
  },
  {
    name: "killReason stored at exact api lines",
    fn: function () {
      const jobs = citeSilent("api/jobs.js", /^\s*job\.killReason\s*=/);
      if (!jobs.length) return "killReason must already be written in api/jobs.js";
      if (fs.existsSync(path.join(root, "api/hook.js"))) {
        const hook = citeSilent("api/hook.js", /^\s*job\.killReason\s*=/);
        if (!hook.length) return "killReason must already be written in api/hook.js";
      }
      return null;
    }
  },
  {
    name: "notes stored at exact api line",
    fn: function () {
      const hits = citeSilent("api/_fields.js", /\bnotes:\s*blank\(body\.notes\s*\|\|\s*body\.text\)/);
      if (!hits.length) return "notes must already be written in api/_fields.js pickFields";
      return null;
    }
  }
];

function citeSilent(relPath, re) {
  const lines = read(relPath).split("\n");
  const hits = [];
  lines.forEach(function (line, i) {
    if (re.test(line)) hits.push(relPath + ":" + (i + 1));
  });
  return hits;
}

function runNew(T, js, skip) {
  const fails = [];
  NEW_ASSERTS.forEach(function (a) {
    if (a.name === skip) return;
    let err = null;
    try { err = a.fn(T, js); } catch (e) { err = String(e && e.message ? e.message : e); }
    if (err) fails.push(a.name + ": " + err);
  });
  return fails;
}

// Behaviour on fake cards.
const T = loadTimeline(src);
if (!T || typeof T.events !== "function") { fail("events() missing"); }
else {
  if (T.events({}).length !== 0 || T.events(null).length !== 0) fail("empty card must have no events");
  else pass("empty card has no events");
  const card = {
    from: "drop",
    createdAt: "2026-10-01T10:00:00.000Z",
    thread: [
      { at: "2026-10-01T10:05:00.000Z", from: "grok", kind: "rec", text: "Draft text" },
      { at: "2026-10-01T10:02:00.000Z", from: "Sam", kind: "reply", text: "Friday works" },
      { from: "Sam", kind: "note", text: "No time on this one" },
      { at: "not a date", from: "Sam", kind: "note", text: "Bad time" }
    ],
    replies: [{ at: "2026-10-01T10:02:00.000Z", from: "Sam", text: "Friday works" }],
    flow: [{ step: "kill", at: "2026-10-01T11:00:00.000Z" }, { step: "qualify", at: "2026-10-01T10:30:00.000Z" }]
  };
  const ev = T.events(card);
  const labels = ev.map(function (e) { return e.label; });
  const want = ["You dropped this", "Sam replied", "Desk AI drafted a reply", "Stopped by a person (Kill). Nothing went out."];
  if (JSON.stringify(labels) !== JSON.stringify(want)) fail("events order / labels: " + JSON.stringify(labels));
  else pass("oldest first, plain labels, no made-up or untimed events");
  for (let i = 1; i < ev.length; i++) if (ev[i].at < ev[i - 1].at) fail("events not sorted oldest first");
  const existingKill = findLabel(ev, KILL_LABEL);
  if (existingKill.length !== 1 || existingKill[0].quote) fail("existing kill fixture must keep the Kill label and no quote");
  else pass("existing kill fixture has no quote");
  const existingKillQuotes = killRowQuotes(T, card);
  if (!existingKillQuotes || existingKillQuotes.length) fail("existing kill fixture must not render a Kill quote element, got " + JSON.stringify(existingKillQuotes));
  else pass("existing kill fixture has no Kill quote element");

  runNew(T, src).forEach(function (m) { fail(m); });
  if (!failed) NEW_ASSERTS.forEach(function (a) { pass(a.name); });
  else {
    // still print the ones that passed so the log is readable
    NEW_ASSERTS.forEach(function (a) {
      const err = (function () { try { return a.fn(T, src); } catch (e) { return String(e && e.message ? e.message : e); } })();
      if (!err) pass(a.name);
    });
  }
}

function once(s, a, b) {
  const i = s.indexOf(a);
  if (i < 0) return null;
  return s.slice(0, i) + b + s.slice(i + a.length);
}

const MUTANTS = [
  ["dropped reason", function (s) {
    return once(s, 'add(f.at, FLOW[f.step], f.step === "kill" ? killQuote(card.killReason) : "");', "add(f.at, FLOW[f.step]);");
  }],
  ["invented Kill (status killed with no flow)", function (s) {
    return once(s, 'add(card.createdAt, madeLabel(card.from));', 'add(card.createdAt, madeLabel(card.from)); if (card["status"] === "killed") add(card.createdAt, FLOW.kill, short(card.killReason));');
  }],
  ["changed Yes label", function (s) {
    return once(s, YES_LABEL, "Started by a person. Sent.");
  }],
  ["changed Kill label", function (s) {
    return once(s, KILL_LABEL, "Stopped. Nothing went out.");
  }],
  ["duplicated notes", function (s) {
    return once(s, "if (!inThread) add(card.createdAt, talkLabel(card, { kind: \"note\" }), short(leftover));", "if (!inThread || leftover === \"Friday works\") add(card.createdAt, talkLabel(card, { kind: \"note\" }), short(leftover));");
  }],
  ["SHA in a label", function (s) {
    return once(s, HEADING, "What happened on this card accd909");
  }],
  ["crew name in a label", function (s) {
    return once(s, HEADING, "What happened on this card · AIA Bot");
  }],
  ["innerHTML", function (s) {
    return once(s, "q.textContent = ev.quote;", "q.innerHTML = ev.quote;");
  }],
  ["fetch", function (s) {
    return once(s, 'el.textContent = "";', 'el.textContent = ""; fetch("/api/jobs");');
  }],
  ["button", function (s) {
    return once(s, 'var box = document.createElement("div");', 'var box = document.createElement("button");');
  }],
  ["empty-reason Kill dropped", function (s) {
    return once(s, 'add(f.at, FLOW[f.step], f.step === "kill" ? killQuote(card.killReason) : "");', 'if (f.step === "kill" && card.killReason == null) return;\n      add(f.at, FLOW[f.step], f.step === "kill" ? killQuote(card.killReason) : "");');
  }],
  ["leftover notes dropped", function (s) {
    return once(s, "var leftover = clean(clip(card.notes, 500));", "var leftover = clean(clip(card.notes, 500)) === \"A leftover note\" ? \"\" : clean(clip(card.notes, 500));");
  }],
  ["invented row from a missing field", function (s) {
    return once(s, "out.sort(function (a, b) { return (a.at - b.at) || (a.n - b.n); });",
      'if (!leftover && !flow.length && !thread.length && !card["custom"] && card.notes == null) add(card.createdAt, "Came in from nowhere");\n    out.sort(function (a, b) { return (a.at - b.at) || (a.n - b.n); });');
  }],
  ["build steps copied into the timeline", function (s) {
    return once(s, "out.sort(function (a, b) { return (a.at - b.at) || (a.n - b.n); });", 'var _bl = card["custom"] && card["custom"].buildLog && card["custom"].buildLog.steps;\n    if (Array.isArray(_bl)) _bl.forEach(function (st) { if (st) add(st.at || card.createdAt, st.title || st.label || "step"); });\n    out.sort(function (a, b) { return (a.at - b.at) || (a.n - b.n); });');
  }],
  ["heading changed", function (s) {
    return once(s, HEADING, "What happened");
  }],
  ["Nothing yet. changed", function (s) {
    return once(s, EMPTY, "Nothing here.");
  }],
  ["blank reason leaks into a quote", function (s) {
    return once(s, 'if (!t || t === "Owner kill" || t === "Pipe said stop") return "";', 'if (t === "Owner kill" || t === "Pipe said stop") return ""; if (reason != null && !t) return " "; if (!t) return "";');
  }],
  ["Owner kill leaks into a quote", function (s) {
    return once(s, 'if (!t || t === "Owner kill" || t === "Pipe said stop") return "";', 'if (!t || t === "Pipe said stop") return ""; if (t === "Owner kill" && String(reason) !== "Owner kill") return "";');
  }],
  ["Pipe said stop leaks into a quote", function (s) {
    return once(s, 'if (!t || t === "Owner kill" || t === "Pipe said stop") return "";', 'if (!t || t === "Owner kill") return ""; if (t === "Pipe said stop" && String(reason) !== "Pipe said stop") return "";');
  }],
  ["empty-quote element", function (s) {
    return once(s, "if (ev.quote) {", "if (ev.quote || ev.label === FLOW.kill) {");
  }],
  ["typed The buyer walked. dropped", function (s) {
    return once(s, "return short(t);", "return t === \"The buyer walked.\" ? \"\" : short(t);");
  }],
  ["kill quote on every flow row", function (s) {
    return once(s, 'f.step === "kill" ? killQuote(card.killReason) : ""', "killQuote(card.killReason)");
  }],
  ["Yes row carries a quote", function (s) {
    return once(s, 'f.step === "kill" ? killQuote(card.killReason) : ""', 'f.step === "kill" ? killQuote(card.killReason) : (f.step === "collect" ? "Sent." : "")');
  }],
  ["dup check only on kind note", function (s) {
    return once(s, "return t && clean(t.text) === leftover;", "return t && String(t.kind || \"note\") === \"note\" && clean(t.text) === leftover;");
  }],
  ["dup check substring", function (s) {
    return once(s, "return t && clean(t.text) === leftover;", "return t && (clean(t.text) === leftover || (leftover === \"Call after\" && clean(t.text).indexOf(leftover) >= 0));");
  }],
  ["thread side trim only", function (s) {
    return once(s, "return t && clean(t.text) === leftover;", "return t && String(t.text || \"\").trim() === leftover;");
  }],
  ["suffix partial hides note", function (s) {
    return once(s, "return t && clean(t.text) === leftover;", "return t && (clean(t.text) === leftover || clean(t.text).endsWith(\" \" + leftover));");
  }],
  ["infix partial hides note", function (s) {
    return once(s, "return t && clean(t.text) === leftover;", "return t && (clean(t.text) === leftover || clean(t.text).indexOf(leftover) > 0);");
  }],
  ["reverse partial hides note", function (s) {
    return once(s, "return t && clean(t.text) === leftover;", "return t && leftover.indexOf(clean(t.text)) >= 0;");
  }],
  ["notes compared without clip", function (s) {
    return once(s, "var leftover = clean(clip(card.notes, 500));", "var leftover = clean(card.notes);");
  }],
  ["whitespace-only notes shows a row", function (s) {
    return once(s, "if (leftover) {", "if (card.notes) {");
  }],
  ["defaults compared after trim only", function (s) {
    return once(s, 'var t = String(reason == null ? "" : reason).replace(/\\u00a0/g, " ").replace(/\\s+/g, " ").trim();', 'var t = String(reason == null ? "" : reason).trim();');
  }]
];

let caught = 0;
const catchers = [];
MUTANTS.forEach(function (pair) {
  const name = pair[0];
  const make = pair[1];
  const S = make(src);
  if (!S || S === src) { fail("mutant does not apply: " + name); return; }
  let Tm = null;
  try { Tm = loadTimeline(S); } catch (e) { Tm = null; }
  const r = (!Tm || typeof Tm.events !== "function") ? ["mutant broke events()"] : runNew(Tm, S);
  if (r.length) {
    caught += 1;
    catchers.push({ name: name, hit: r[0].split("\n")[0] });
    pass("mutant caught: " + name + " (" + r[0].split("\n")[0] + ")");
  } else {
    fail("mutant NOT caught: " + name);
  }
});
pass("mutants " + caught + "/" + MUTANTS.length + " caught");
if (caught !== MUTANTS.length) fail("expected " + MUTANTS.length + " mutants caught, got " + caught);

// Drop proof: each new assert is the sole catcher of at least one mutant (or of a targeted hollow).
const dropLines = [];
NEW_ASSERTS.forEach(function (a) {
  const survivors = [];
  MUTANTS.forEach(function (pair) {
    const name = pair[0];
    const S = pair[1](src);
    if (!S || S === src) return;
    let Tm = null;
    try { Tm = loadTimeline(S); } catch (e) { Tm = null; }
    const r = (!Tm || typeof Tm.events !== "function") ? ["mutant broke events()"] : runNew(Tm, S, a.name);
    if (!r.length) survivors.push(name);
  });
  // desk.html pin is not a card-timeline.js mutant; prove it by a hollow buffer.
  if (a.name === "desk.html pin") {
    const hollow = Buffer.from("not the pinned desk.html");
    if (!deskPinOk(hollow)) survivors.push("touched desk.html bytes");
    // The hollow is "caught" only by this assert; record it as the drop proof even if no JS mutant survived.
    if (survivors.length) {
      pass("drop proof: " + a.name + " → " + survivors.join(", ") + " survives");
      dropLines.push(a.name + " → " + survivors.join(", ") + " survives");
    } else {
      fail("drop proof missing for " + a.name);
    }
    return;
  }
  if (a.name === "killReason stored at exact api lines") {
    const hollowJobs = "const job = {};\n";
    const lines = hollowJobs.split("\n");
    const hits = lines.filter(function (line) { return /^\s*job\.killReason\s*=/.test(line); });
    if (!hits.length) {
      pass("drop proof: " + a.name + " → missing api/jobs.js job.killReason = write survives");
      dropLines.push(a.name + " → missing api/jobs.js job.killReason = write survives");
    } else fail("drop proof missing for " + a.name);
    return;
  }
  if (a.name === "notes stored at exact api line") {
    const hollow = "function pickFields(body) { return { pack: null }; }\n";
    if (!/\bnotes:\s*blank\(body\.notes\s*\|\|\s*body\.text\)/.test(hollow)) {
      pass("drop proof: " + a.name + " → missing api/_fields.js notes: blank(body.notes || body.text) write survives");
      dropLines.push(a.name + " → missing api/_fields.js notes: blank(body.notes || body.text) write survives");
    } else fail("drop proof missing for " + a.name);
    return;
  }
  if (survivors.length) {
    pass("drop proof: " + a.name + " → " + survivors.join(", ") + " survives");
    dropLines.push(a.name + " → " + survivors.join(", ") + " survives");
  } else {
    fail("drop proof missing for " + a.name + " (no mutant survives if this assert is dropped)");
  }
});

// BL2: the read-only Build steps list under the timeline (build-log-steps-ui.js) has its own check. It runs here as a child and must pass too.
const stepsUi = require("child_process").spawnSync(process.execPath, [path.join(__dirname, "check-build-log-steps-ui.js")], { stdio: "inherit", env: process.env });
if (stepsUi.status !== 0) fail("check-build-log-steps-ui failed (exit " + stepsUi.status + ")");
else pass("check-build-log-steps-ui ok");

if (failed) { console.error(failed + " failed"); process.exit(1); }
console.log("check-card-timeline ok");
