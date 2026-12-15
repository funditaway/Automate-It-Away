#!/usr/bin/env node
"use strict";
require("./_env-guard");
// Watch how, slice (a). Three static how-to pages under /watch (drop work, drop a file, draft a pack)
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
    "Read Your draft pack.", "Tap Yes to save it on this desk.", "Tap Stop to clear the draft and keep your words."] }
};
const WATCH_LABEL = "Watch how";
// The only tips that get a Watch how link, and where each goes. Everything else gets none.
const MAP = {
  "drop-kind": "drop-work", "drop-title": "drop-work", "drop-need": "drop-work", "drop-who": "drop-work",
  "drop-phone": "drop-work", "drop-kind-when": "drop-work", "drop-outcome": "drop-work", "more-drop": "drop-work",
  "talk": "drop-work",
  "drop-photo": "drop-file",
  "more-create": "draft-pack", "more-build": "draft-pack", "desk-ai": "draft-pack"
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
    const want = [p.title, INTRO, NOTE, "Steps"].concat(p.steps, [BACK]);
    ok(JSON.stringify(lines) === JSON.stringify(want), rel + " shows exactly the approved words, in order", sink);
    ok(lines.every(function (l) { return APPROVED.indexOf(l) >= 0; }), rel + " has no word outside the approved strings", sink);
    ok(!/\b(alt|title|aria-label|placeholder|value)\s*=/.test(main), rel + " main has no hidden attribute words", sink);
    ok(!/<(video|img|iframe|script|source|track)\b/i.test(main), rel + " main has no video or media yet", sink);
    ok(new RegExp('<p class="watch-note"[^>]*role="status"[^>]*>' + NOTE.replace(/\./g, "\\.") + "</p>").test(main), rel + " shows the video-not-ready note as a status", sink);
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
  ["aia-tip.js", "theme.css", "vercel.json", ".vercelignore", "package.json"].forEach(function (n) { files[n] = read(n); });
  files["api-list"] = fs.readdirSync(path.join(root, "api")).join("\n");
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
  ["a step reworded", swap("watch/drop-work.html", "Give it a short title.", "Give it a title.")],
  ["a new line added to a page", swap("watch/drop-file.html", "<h2 id=\"watch-steps-h\">Steps</h2>", "<h2 id=\"watch-steps-h\">Steps</h2><p>New help.</p>")],
  ["the note removed", swap("watch/draft-pack.html", NOTE, "")],
  ["the title changed", swap("watch/draft-pack.html", "<title>How to draft a pack</title>", "<title>Draft a pack</title>")],
  ["alt text added", swap("watch/drop-work.html", "<h1>", "<h1 title=\"Hello\">")],
  ["a video added", swap("watch/drop-work.html", "<h2 id=\"watch-steps-h\">", "<video src=\"/watch/video/x.mp4\"></video><h2 id=\"watch-steps-h\">")],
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
  [".vercelignore hides /watch", function (f) { f[".vercelignore"] += "watch/\n"; }]
];
let caught = 0;
MUTANTS.forEach(function (m) {
  const copy = JSON.parse(JSON.stringify(files));
  const sink = [];
  try { m[1](copy); rules(copy, sink); } catch (e) { sink.push("threw: " + e.message); }
  if (sink.length) caught += 1;
  else { failed += 1; console.error("FAIL mutant not caught: " + m[0]); }
});
console.log("check-watch-pages mutants: " + caught + "/" + MUTANTS.length + " caught");

if (failed) {
  console.error("check-watch-pages failed (" + failed + " failed, " + passed + " passed)");
  process.exit(1);
}
console.log("check-watch-pages ok (" + passed + " checks)");
