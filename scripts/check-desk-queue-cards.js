#!/usr/bin/env node
"use strict";
require("./_env-guard");

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const vm = require("vm");

const root = path.join(__dirname, "..");

function fail(msg) {
  console.error("check-desk-queue-cards: " + msg);
  process.exit(1);
}

const needs = fs.readFileSync(path.join(root, "desk-needs.js"), "utf8");
const desk = fs.readFileSync(path.join(root, "desk.html"), "utf8");
const yesNo = fs.readFileSync(path.join(root, "ACCOUNT-YES-NO.md"), "utf8");
const help = fs.readFileSync(path.join(root, "help.html"), "utf8");
const drop = fs.readFileSync(path.join(root, "drop.html"), "utf8");
const dropAgent = fs.readFileSync(path.join(root, "drop-agent.js"), "utf8");

const syntax = spawnSync(process.execPath, ["--check", path.join(root, "desk-needs.js")], { encoding: "utf8" });
if (syntax.status !== 0) fail("desk-needs.js must parse: " + (syntax.stderr || syntax.stdout || "syntax error"));

// a2ad8c4 (#265) minified desk-needs.js. Names like thenWho / filesOf /
// isNeedsYou were shortened; window.card still paints the same face.
["q-card", "q-then", "q-then-who", "q-hitl", "Then draft", "q-prompt", "q-files", "q-need", "q-ask", "Needs you", "Ask the human", "Nothing sent alone"].forEach(function (bit) {
  if (needs.indexOf(bit) < 0) fail("desk-needs.js missing " + bit);
});
function thenWhoFaults(src) {
  const bad = [];
  if (src.indexOf("function thenDraftName") < 0) bad.push("missing thenDraftName");
  if (src.indexOf("q-then-who") < 0) bad.push("missing q-then-who");
  if (src.indexOf(" · Then draft") < 0) bad.push("missing Then draft label");
  return bad;
}
(function () {
  const bad = thenWhoFaults(needs);
  if (bad.length) fail("queue card must name who the Then draft is for: " + bad.join("; "));
})();
function filesOfFaults(src) {
  const bad = [];
  if (src.indexOf("q-files") < 0) bad.push("missing q-files");
  if (src.indexOf("function fileNameHtml") < 0) bad.push("missing fileNameHtml");
  return bad;
}
(function () {
  const bad = filesOfFaults(needs);
  if (bad.length) fail("queue card must still paint files: " + bad.join("; "));
})();
function needsYouFaults(src) {
  const bad = [];
  if (src.indexOf("Needs you") < 0) bad.push("missing Needs you");
  if (src.indexOf("q-need") < 0) bad.push("missing q-need");
  return bad;
}
(function () {
  const bad = needsYouFaults(needs);
  if (bad.length) fail("queue card must still mark Needs you: " + bad.join("; "));
})();
function askHumanFaults(src) {
  const bad = [];
  if (src.indexOf("Ask the human") < 0) bad.push("missing Ask the human");
  if (src.indexOf("q-ask") < 0) bad.push("missing q-ask");
  return bad;
}
(function () {
  const bad = askHumanFaults(needs);
  if (bad.length) fail("queue card must still mark Ask the human: " + bad.join("; "));
})();
function promptReplyFaults(src) {
  const bad = [];
  if (src.indexOf("window.promptHtml") < 0) bad.push("missing window.promptHtml");
  if (src.indexOf("q-prompt") < 0) bad.push("missing q-prompt");
  return bad;
}
(function () {
  const bad = promptReplyFaults(needs);
  if (bad.length) fail("queue card must still paint promptHtml: " + bad.join("; "));
})();
// 9b6ba98 (#495): next-line suffix is ". Nothing sent alone.", not bare HOLD.
function honestNextFaults(src) {
  const bad = [];
  if (src.indexOf(". Nothing sent alone.") < 0) bad.push("missing . Nothing sent alone.");
  if (src.indexOf(". HOLD. Nothing sent alone.") >= 0) bad.push("bare HOLD suffix came back");
  return bad;
}
(function () {
  const bad = honestNextFaults(needs);
  if (bad.length) fail("next-line must stay Nothing sent alone, no bare HOLD: " + bad.join("; "));
})();
function thenDraftHtmlFaults(src) {
  const bad = [];
  if (src.indexOf("q-then") < 0) bad.push("missing q-then");
  if (src.indexOf("q-then-who") < 0) bad.push("missing q-then-who");
  if (src.indexOf("thenDraftName") < 0) bad.push("missing thenDraftName");
  return bad;
}
(function () {
  const bad = thenDraftHtmlFaults(needs);
  if (bad.length) fail("queue card must still paint then draft HTML: " + bad.join("; "));
})();
if (needs.indexOf("On the Home desk") >= 0) fail("queue card must not paint pack boilerplate");
if (/oauth|spacex|login\.x\.ai|custodial wallet|Collect charge/i.test(needs)) {
  fail("queue card invented Grok OAuth / wallet / Collect charge");
}
// d234a7e simplified the Queue page; the taps line is now "You still tap Yes or Stop."
function deskTapsFaults(src) {
  const bad = [];
  if (src.indexOf("You still tap Yes or Stop") < 0) bad.push("missing You still tap Yes or Stop");
  return bad;
}
(function () {
  const bad = deskTapsFaults(desk);
  if (bad.length) fail("desk.html must still say you tap Yes or Stop: " + bad.join("; "));
})();
if (desk.indexOf("id=\"cap-band\"") < 0) fail("desk.html missing cap-band");
if (help.indexOf("named Then draft") < 0) fail("help#desk-cards must name the Then draft on /desk");
if (help.indexOf("Grok") >= 0) fail("help.html must not lecture Grok");
if (yesNo.indexOf("check-desk-queue-cards.js") < 0) fail("ACCOUNT-YES-NO must record the queue card face");

// fff3b47 simplified Drop copy; public share still hides money / Stop / People.
function publicDropFaults(src) {
  const bad = [];
  if (src.indexOf("They never see money, Stop, or People") < 0) bad.push("missing they never see money / Stop / People");
  return bad;
}
(function () {
  const bad = publicDropFaults(drop);
  if (bad.length) fail("public Drop copy must still hide money, Stop, and People: " + bad.join("; "));
})();
if (dropAgent.indexOf("deskIsOpen") < 0 || dropAgent.indexOf("!deskIsOpen()") < 0) {
  fail("Drop People honesty must stay behind deskIsOpen()");
}

const timeline = fs.existsSync(path.join(root, "card-timeline.js")) ? fs.readFileSync(path.join(root, "card-timeline.js"), "utf8") : "";

function makePaintCtx(needsSrc, timelineSrc) {
  const calls = [];
  function track(name) {
    return function () {
      calls.push([name].concat([].slice.call(arguments, 0)));
      if (name === "fetch" || name === "api") {
        return Promise.resolve({
          ok: true,
          json: function () { return Promise.resolve({ data: {} }); },
          text: function () { return Promise.resolve(""); }
        });
      }
    };
  }
  const ctx = {
    window: {},
    document: {
      readyState: "complete",
      addEventListener: function () {},
      getElementById: function () { return null; },
      createElement: function () { return { id: "", textContent: "", style: {}, appendChild: function () {} }; },
      head: { appendChild: function () {} },
      querySelector: function () { return null; },
      querySelectorAll: function () { return []; }
    },
    setTimeout: function () {},
    localStorage: { getItem: function () { return ""; }, setItem: function () {} }
  };
  ctx.window = ctx;
  ctx.calls = calls;
  ["fetch", "ship", "yes", "start", "stop", "kill", "postJob", "go", "handback", "api", "sendBeacon"].forEach(function (name) {
    ctx[name] = track(name);
  });
  if (timelineSrc) vm.runInNewContext(timelineSrc, ctx);
  vm.runInNewContext(needsSrc, ctx);
  const skip = { card: 1, cardNeeds: 1, nextLine: 1, capCardHtml: 1, promptHtml: 1, track: 1 };
  Object.keys(ctx).forEach(function (name) {
    if (skip[name] || typeof ctx[name] !== "function") return;
    if (!/^(ship|yes|start|stop|kill|postJob|go|handback|api|fetch|sendBeacon)$/.test(name)) return;
    if (ctx[name]._spied) return;
    const orig = ctx[name];
    const wrapped = track(name);
    ctx[name] = function () { wrapped.apply(this, arguments); return orig.apply(this, arguments); };
    ctx[name]._spied = true;
  });
  return ctx;
}

const ctx = makePaintCtx(needs, null);
if (typeof ctx.card !== "function") fail("desk-needs.js must set window.card");

const thenCard = ctx.card({
  id: "j-then",
  status: "waiting",
  title: "They clicked",
  why: "Lead from the lane",
  draft: "Ask who it is for and when. Do not send.",
  deskAi: { name: "James’s AI", role: "Doer" },
  next: "James’s AI drafted on the card. Human send HOLD.",
  assignee: "Pat"
}, false);
if (thenCard.indexOf("q-card") < 0) fail("Then card missing q-card");
if (thenCard.indexOf("James’s AI") < 0 && thenCard.indexOf("James&#39;s AI") < 0 && thenCard.indexOf("James&rsquo;s AI") < 0) {
  if (thenCard.indexOf("James") < 0) fail("Then card must name the desk AI, got " + thenCard.slice(0, 240));
}
if (thenCard.indexOf("Then draft") < 0) fail("Then card must label Then draft");
if (thenCard.indexOf("Ask who it is for and when") < 0) fail("Then card must show the named draft");
if (/On the Home desk/i.test(thenCard)) fail("Then card showed pack boilerplate");
if (thenCard.indexOf("Needs you") < 0) fail("decide card must show Needs you");
if (thenCard.indexOf(">Yes<") < 0 || thenCard.indexOf(">Stop<") < 0 || thenCard.indexOf(">Kill<") < 0) {
  fail("decide card must show Yes / Stop / Kill");
}
if (!/HOLD/i.test(thenCard) || thenCard.indexOf("Nothing sent alone") < 0) {
  fail("Then card next-line must stay HOLD / nothing sent");
}
if (thenCard.indexOf("Pat") < 0) fail("assignee must stay on the card");
if (/Ask the desk/.test(thenCard)) fail("a card that already has a draft must not show Ask the desk");

const askCard = ctx.card({
  id: "j-ask",
  status: "waiting",
  title: "Missed call",
  kind: "call",
  outcome: "call",
  waitingOn: "info",
  why: "Need a number before this can go."
}, false);
if (askCard.indexOf("Ask the human") < 0) fail("missing-info card must show Ask the human");
if (askCard.indexOf("Needs you") < 0) fail("missing-info card must show Needs you");
if (askCard.indexOf("Ask the desk") < 0) fail("a waiting card with no draft must show Ask the desk");
if (askCard.indexOf("q-prompt") < 0) fail("missing-info card must show the prompt reply");
if (askCard.indexOf("q-reply-box") < 0) fail("missing-info card must have a reply field");
if (askCard.indexOf(">Reply<") < 0) fail("missing-info card must have a Reply tap");
if (askCard.indexOf("Nothing sent alone") < 0) fail("prompt must say nothing sent alone");
if (/>Yes</.test(askCard)) fail("missing-info card must not show Yes");

const fileCard = ctx.card({
  id: "j-file",
  status: "waiting",
  title: "School form",
  photoUrl: "https://x.test/slip.jpg",
  files: [{ url: "https://x.test/form.pdf", name: "Permission slip.pdf", kind: "file", type: "application/pdf" }],
  draft: "Text the school. HOLD."
}, false);
if (fileCard.indexOf("https://x.test/slip.jpg") < 0) fail("photo must stay on the card");
if (fileCard.indexOf("Permission slip.pdf") < 0) fail("file name must stay on the card");
if (fileCard.indexOf("q-files") < 0) fail("files must use the card file row");

const xss = ctx.card({
  id: "j-xss",
  status: "waiting",
  title: "Need 2 < 3 & \"go\"",
  why: "Buy <5 gallons",
  draft: "Don't use <b>html</b>",
  assignee: "Sam <helper>",
  deskAi: { name: "AI <bot>" },
  photoUrl: "https://x.test/a.jpg\">",
  files: [{ url: "https://x.test/b.pdf", name: "Form <x>.pdf" }]
}, false);
if (/<h3>Need 2 < 3/.test(xss)) fail("raw < in a title must not become markup");
if (xss.indexOf("Need 2 &lt; 3 &amp; &quot;go&quot;") < 0) fail("title must stay text");
if (xss.indexOf("Buy &lt;5 gallons") < 0) fail("why must stay text");
if (/<p class=\"q-prompt-q\">Buy <5/.test(xss)) fail("prompt question must stay text");
if (xss.indexOf("Don&#39;t use &lt;b&gt;html&lt;/b&gt;") < 0) fail("draft must stay text");
if (xss.indexOf("Sam &lt;helper&gt;") < 0) fail("assignee must stay text");
if (xss.indexOf("AI &lt;bot&gt;") < 0) fail("Then name must stay text");
if (xss.indexOf("Form &lt;x&gt;.pdf") < 0) fail("file name must stay text");
if (xss.indexOf("src=\"https://x.test/a.jpg&quot;&gt;\"") < 0) fail("photoUrl quotes must not break the thumb");

const staff = ctx.card({
  id: "j-staff",
  status: "waiting",
  title: "Oak dresser",
  draft: "List the oak dresser."
}, true);
if (/>Stop</.test(staff) || />Kill</.test(staff)) fail("helper must not get Stop / Kill");
  if (staff.indexOf(">Yes<") < 0) fail("helper may still Yes when the rule allows");

const fanCard = ctx.card({
  id: "j-fan",
  status: "waiting",
  title: "eggs",
  notes: "eggs",
  draft: "Draft ready. I cannot send, pay, or bind anything. You stay in control.",
  waitingOn: "person",
  custom: { dropId: "drop_1", dropIndex: 2, dropTotal: 3 }
}, false);
if (fanCard.indexOf("2 of 3 from this Drop") < 0) fail("fanned card must show Drop index");
if (fanCard.indexOf("Needs you") < 0) fail("fanned card must show Needs you");
if (fanCard.indexOf(">Yes<") < 0 || fanCard.indexOf(">Stop<") < 0) fail("fanned card must keep Yes / Stop human");
// #495 dropped bare HOLD from the next-line; the fanned card still stays nothing sent alone.
if (fanCard.indexOf("Nothing sent alone") < 0) fail("fanned card must stay nothing sent alone");

const capNeed = ctx.cardNeeds({
  id: "j-cap",
  status: "held",
  title: "Owner call",
  priority: true,
  cap: true
}, false);
if (!capNeed.priority) fail("cap card must stay priority");

function decodeHtml(t) {
  return String(t || "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&rsquo;/g, "\u2019");
}
function nextLineParts(html) {
  const out = [];
  const re = /<p class="next-line">([\s\S]*?)<\/p>/g;
  let m;
  while ((m = re.exec(html))) out.push(decodeHtml(m[1]));
  return out;
}
function buttonLabels(html) {
  const out = [];
  const re = /<button[^>]*>([^<]*)<\/button>/g;
  let m;
  while ((m = re.exec(html))) out.push(decodeHtml(m[1]));
  return out;
}
function nextFaceFaults(needsSrc, timelineSrc) {
  const bad = [];
  let paint;
  try { paint = makePaintCtx(needsSrc, timelineSrc); } catch (e) { return ["paint load failed: " + e.message]; }
  if (typeof paint.card !== "function") return ["desk-needs.js must set window.card"];
  const KILL = "Stopped by a person (Kill). Nothing went out.";
  const SENT = "Started by a person. Marked sent.";
  const GENERIC = "Do the next thing this card needs. Nothing sent alone.";
  const HOLD = "James\u2019s AI drafted on the card. Human send HOLD. Nothing sent alone.";
  const READY = "Ready. Yes \u00b7 Start / Stop stay human. Nothing sent alone.";
  const cards = {
    then: paint.card({ id: "j-then", status: "waiting", title: "They clicked", why: "Lead from the lane", draft: "Ask who it is for and when. Do not send.", deskAi: { name: "James\u2019s AI", role: "Doer" }, next: "James\u2019s AI drafted on the card. Human send HOLD.", assignee: "Pat" }, false),
    killedFlow: paint.card({ id: "j-k", status: "killed", title: "Stopped", flow: [{ step: "kill", at: "2026-10-01T11:00:00.000Z" }], killReason: "Buyer walked accd909" }, false),
    killedOnly: paint.card({ id: "j-k2", status: "killed", title: "Stopped", killReason: "Buyer walked" }, false),
    shippedFlow: paint.card({ id: "j-s", status: "shipped", title: "Sent", flow: [{ step: "collect", at: "2026-10-01T10:30:00.000Z" }] }, false),
    shippedOnly: paint.card({ id: "j-s2", status: "shipped", title: "Sent" }, false),
    off: paint.card({ id: "j-o", status: "out", title: "Off" }, false),
    waiting: paint.card({ id: "j-w", status: "waiting", title: "Oak dresser", draft: "List the oak dresser." }, false),
    open: paint.card({ id: "j-open", status: "open", title: "Idle" }, false),
    waitingKill: paint.card({ id: "j-wk", status: "waiting", title: "Odd", flow: [{ step: "kill", at: "2026-10-01T11:00:00.000Z" }], draft: "List it." }, false)
  };
  Object.keys(cards).forEach(function (name) {
    const html = cards[name];
    const lines = nextLineParts(html);
    if (lines.length !== 1) bad.push(name + " must have exactly one next-line, got " + lines.length + " " + JSON.stringify(lines));
    if (/Next step/i.test(html) || /<h[1-6][^>]*>\s*Next\b/i.test(html)) bad.push(name + " must not grow a next-step heading");
    const line = lines[0] || "";
    if (/\n/.test(line)) bad.push(name + " next-line must be one line, got " + JSON.stringify(line));
    if (/[0-9a-fA-F]{7,}/.test(line)) bad.push(name + " next-line must not include a SHA, got " + JSON.stringify(line));
    if (/\. HOLD\. Nothing sent alone\./.test(line)) bad.push(name + " must not use a bare HOLD suffix, got " + JSON.stringify(line));
  });
  const thenLine = (nextLineParts(cards.then)[0] || "");
  if (thenLine !== HOLD) bad.push("Then card next-line must stay the stored HOLD line, got " + JSON.stringify(thenLine));
  const thenBtns = buttonLabels(cards.then);
  const yesI = thenBtns.indexOf("Yes"), stopI = thenBtns.indexOf("Stop"), killI = thenBtns.indexOf("Kill");
  if (yesI < 0 || stopI < 0 || killI < 0) bad.push("Then card must keep Yes / Stop / Kill, got " + JSON.stringify(thenBtns));
  if (!(yesI < stopI && stopI < killI)) bad.push("Then card Yes / Stop / Kill order changed, got " + JSON.stringify(thenBtns));
  if (thenBtns.filter(function (b) { return b === "Yes" || b === "Stop" || b === "Kill"; }).length !== 3) {
    bad.push("Then card must keep one Yes, one Stop, and one Kill, got " + JSON.stringify(thenBtns));
  }
  const killLine = (nextLineParts(cards.killedFlow)[0] || "");
  if (killLine !== KILL) bad.push("a stored Kill flow must paint the Stopped line, got " + JSON.stringify(killLine));
  if (/Ready/i.test(killLine)) bad.push("a Stopped card must never say Ready, got " + JSON.stringify(killLine));
  if (/Nothing sent alone/i.test(killLine)) bad.push("the Kill line must not append Nothing sent alone, got " + JSON.stringify(killLine));
  const killOnly = (nextLineParts(cards.killedOnly)[0] || "");
  if (killOnly === KILL) bad.push("must not invent Stopped from status alone, got " + JSON.stringify(killOnly));
  if (/Ready/i.test(killOnly)) bad.push("a killed card must never say Ready, got " + JSON.stringify(killOnly));
  if (killOnly !== GENERIC) bad.push("status-only killed must stay the short generic line, got " + JSON.stringify(killOnly));
  const sentLine = (nextLineParts(cards.shippedFlow)[0] || "");
  if (sentLine !== SENT) bad.push("a stored collect flow must paint Marked sent, got " + JSON.stringify(sentLine));
  if (/Needs a hand/i.test(sentLine)) bad.push("a sent card must never say Needs a hand, got " + JSON.stringify(sentLine));
  if (/Nothing sent alone/i.test(sentLine)) bad.push("Marked sent must not append Nothing sent alone, got " + JSON.stringify(sentLine));
  const sentOnly = (nextLineParts(cards.shippedOnly)[0] || "");
  if (sentOnly === SENT) bad.push("must not invent Marked sent from status alone, got " + JSON.stringify(sentOnly));
  if (/Needs a hand/i.test(sentOnly) || /Ready/i.test(sentOnly)) bad.push("a sent card must never say Needs a hand or Ready, got " + JSON.stringify(sentOnly));
  const offLine = (nextLineParts(cards.off)[0] || "");
  if (offLine.indexOf("Off the desk. Confirm done, or tap Needs a hand.") !== 0) bad.push("off-desk must use the stored Off the desk line, got " + JSON.stringify(offLine));
  const waitLine = (nextLineParts(cards.waiting)[0] || "");
  if (waitLine !== READY) bad.push("a decide card must use Ready. Yes · Start / Stop stay human., got " + JSON.stringify(waitLine));
  const waitBtns = buttonLabels(cards.waiting);
  if (waitBtns.indexOf("Yes") < 0 || waitBtns.indexOf("Stop") < 0 || waitBtns.indexOf("Kill") < 0) bad.push("decide card buttons must stay Yes / Stop / Kill, got " + JSON.stringify(waitBtns));
  const openLine = (nextLineParts(cards.open)[0] || "");
  if (openLine !== GENERIC) bad.push("fallback must stay the short generic line, got " + JSON.stringify(openLine));
  if (openLine.replace(/ Nothing sent alone\.$/, "").length > 40) bad.push("generic line must stay short, got " + JSON.stringify(openLine));
  const wk = (nextLineParts(cards.waitingKill)[0] || "");
  if (/Stopped by a person/i.test(wk)) bad.push("Stopped must not contradict Yes buttons on a waiting card, got " + JSON.stringify(wk));
  if (/Stopped by a person/i.test(wk) && /Ready/i.test(wk)) bad.push("must not combine Stopped and Ready, got " + JSON.stringify(wk));
  // Re-render with a new status on the same paint function must recompute (no stale line).
  const first = nextLineParts(paint.card({ id: "j-stale", status: "waiting", title: "Oak", draft: "List it." }, false))[0] || "";
  const second = nextLineParts(paint.card({ id: "j-stale", status: "killed", title: "Oak", flow: [{ step: "kill", at: "2026-10-01T11:00:00.000Z" }] }, false))[0] || "";
  if (first === second) bad.push("re-render with a new status must recompute, got stale " + JSON.stringify(first));
  if (first !== READY) bad.push("first render of a decide card should be Ready, got " + JSON.stringify(first));
  if (second !== KILL) bad.push("second render with a Kill flow must be the Stopped line, got " + JSON.stringify(second));

  const OFF = "Off the desk. Confirm done, or tap Needs a hand. Nothing sent alone.";
  const ASK = "The desk asked. Reply on this card. Nothing sent alone.";
  const NEED_PHONE = "Need phone before this can go. Nothing sent alone.";
  const CAP = "On the cap. Do this first. Nothing sent alone.";
  const WAIT_OWNER = "Waiting on the owner. Nothing sent alone.";
  const AT = "2026-10-01T10:00:00.000Z";

  // N30: owner Kill then hook {event:"do"} leaves status out, offDesk, flow [kill].
  // Stopped is rejected while off the desk, so the Off desk line shows (as on main).
  const hookShapes = [
    { id: "j-n30-out", status: "out", offDesk: true, awaiting: "writeback", flow: [{ step: "kill", at: AT }], next: "Off the desk. Waiting on write-back.", title: "Card" },
    { id: "j-n30-flags", status: "out", offDesk: true, flow: [{ step: "kill", at: AT }], title: "Card" }
  ];
  hookShapes.forEach(function (card) {
    const html = paint.card(card, false);
    const line = nextLineParts(html)[0] || "";
    const btns = buttonLabels(html);
    if (line !== OFF) bad.push("N30 off-desk Kill must use the Off desk line, got " + JSON.stringify(line) + " for " + card.id);
    if (/Stopped by a person/i.test(line)) bad.push("N30 Off desk card must never show Stopped while Needs a hand is showing, got " + JSON.stringify(line));
    if (btns.indexOf("Needs a hand") < 0) bad.push("N30 off-desk Kill must keep the Needs a hand button, got " + JSON.stringify(btns));
    if (nextLineParts(html).length !== 1) bad.push("N30 must still be exactly one next-line");
  });

  // N11: a hostile needLine stays text (DOM: no <img> child, textContent equals the input).
  const hostileIn = "<img src=x onerror=alert(1)><b>bold</b>";
  ["open", "waiting"].forEach(function (st) {
    const html = paint.card({ id: "j-hostile-" + st, title: "Card", status: st, needLine: hostileIn }, false);
    const el = nextLineDom(html)[0] || { imgChild: true, textContent: "" };
    if (el.imgChild) bad.push("N11 hostile needLine must not create an <img> child on " + st);
    const text = el.textContent || "";
    const withSuffix = hostileIn.replace(/\.\s*$/, "") + ". Nothing sent alone.";
    if (text !== hostileIn && text !== withSuffix) {
      bad.push("N11 hostile needLine textContent must equal the input, got " + JSON.stringify(text));
    }
    if (text.indexOf(hostileIn) !== 0) bad.push("N11 hostile needLine must stay text, got " + JSON.stringify(text));
  });

  // N18: a waiting card with a missing field shows Need X, never Ready without a Yes button.
  const missHtml = paint.card({ id: "j-miss", status: "waiting", title: "Missed call", kind: "call", outcome: "call" }, false);
  const missLine = nextLineParts(missHtml)[0] || "";
  const missBtns = buttonLabels(missHtml);
  if (!/^Need .+ before this can go\./.test(missLine)) bad.push("N18 missing-field card must show Need X before this can go., got " + JSON.stringify(missLine));
  if (/Ready/i.test(missLine) && missBtns.indexOf("Yes") < 0) bad.push("N18 must never show Ready without a Yes button, got " + JSON.stringify(missLine) + " " + JSON.stringify(missBtns));
  if (/Ready/i.test(missLine)) bad.push("N18 missing-field card must not say Ready, got " + JSON.stringify(missLine));

  // N16: an ask that has been replied to doesn't show The desk asked.
  const answered = [
    { id: "j-ask-row", status: "waiting", title: "Card", thread: [{ kind: "ask", text: "Which day?", from: "desk", at: AT }, { kind: "reply", text: "Friday", at: "2026-10-01T11:00:00.000Z" }] },
    { id: "j-ask-replies", status: "waiting", title: "Card", thread: [{ kind: "ask", text: "Which day?", from: "desk", at: AT }], replies: [{ text: "Friday", at: "2026-10-01T11:00:00.000Z" }] }
  ];
  answered.forEach(function (card) {
    const line = nextLineParts(paint.card(card, false))[0] || "";
    if (/The desk asked/i.test(line)) bad.push("N16 a replied-to ask must not show The desk asked, got " + JSON.stringify(line) + " for " + card.id);
  });

  // N19: unanswered ask (no higher source) uses The desk asked.
  const askOnly = paint.card({ id: "j-ask-open", status: "open", title: "Card", thread: [{ kind: "ask", text: "Which day?", from: "desk", at: AT }] }, false);
  const askLine = nextLineParts(askOnly)[0] || "";
  if (askLine !== ASK) bad.push("N19 unanswered ask must use The desk asked. Reply on this card., got " + JSON.stringify(askLine));

  // N20: cap / priority with no more specific line uses On the cap.
  const capOnly = paint.card({ id: "j-cap-open", status: "open", title: "Card", priority: true, cap: true }, false);
  const capLine = nextLineParts(capOnly)[0] || "";
  if (capLine !== CAP) bad.push("N20 a cap card with no more specific line must use On the cap. Do this first., got " + JSON.stringify(capLine));

  // Table-driven priority over every adjacent pair (and source order of the picks).
  const pickSrc = nextLinePickSrc(needsSrc);
  const orderNeedles = [
    ["kill", 'if(hasFlowStep(card,"kill"))'],
    ["collect", 'if(hasFlowStep(card,"collect"))'],
    ["off", "if(isOffDesk(card))"],
    ["need", "miss=missingOf(card)"],
    ["ask", "if(unansweredAsk(card))"],
    ["stored", "stored=String(card.needLine||card.next||\"\").trim()"],
    ["ready", "if(isDecide(card)){pick=LINE_READY"],
    ["cap", "if(isPriority(card)){pick=LINE_CAP"]
  ];
  let lastAt = -1;
  orderNeedles.forEach(function (pair) {
    const at = pickSrc.indexOf(pair[1]);
    if (at < 0) bad.push("priority source missing step " + pair[0]);
    else if (at < lastAt) bad.push("priority source order: " + pair[0] + " must come after the previous step");
    lastAt = at;
  });

  const SRC = {
    1: { flow: [{ step: "kill", at: AT }] },
    2: { flow: [{ step: "collect", at: AT }] },
    3: { offDesk: true },
    4: { kind: "call", outcome: "call" },
    5: { thread: [{ kind: "ask", text: "Which day?", from: "desk", at: AT }] },
    6: { needLine: "Waiting on the owner." },
    7: { status: "waiting" },
    8: { priority: true, cap: true },
    9: {}
  };
  const PAIR_EXPECT = {
    "1+2": KILL,
    "2+3": OFF,
    "3+4": OFF,
    "4+5": NEED_PHONE,
    "5+6": ASK,
    "6+7": WAIT_OWNER,
    "7+8": READY,
    "8+9": CAP,
    "1+3": OFF
  };
  Object.keys(PAIR_EXPECT).forEach(function (key) {
    const parts = key.split("+");
    const i = +parts[0], j = +parts[1];
    const card = mergeSrc(SRC[i], SRC[j], "p" + key);
    const html = paint.card(card, false);
    const line = nextLineParts(html)[0] || "";
    if (line !== PAIR_EXPECT[key]) {
      bad.push("priority " + key + " must be " + JSON.stringify(PAIR_EXPECT[key]) + ", got " + JSON.stringify(line));
    }
  });

  // Stored server Need a number wording must be kept (not rewritten to the raw field).
  const needNumber = paint.card({ id: "j-need-num", status: "waiting", title: "Missed call", kind: "call", outcome: "call", waitingOn: "info", needLine: "Need a number before this can go." }, false);
  const needNumberLine = nextLineParts(needNumber)[0] || "";
  if (needNumberLine.indexOf("Need a number before this can go.") !== 0) {
    bad.push("stored Need a number line must be kept, got " + JSON.stringify(needNumberLine));
  }

  // Ready must stay off an off-desk card, even if a Ready needLine is stored.
  const readyOff = paint.card({ id: "j-ready-off", status: "out", offDesk: true, title: "Card", needLine: "Ready. Yes \u00b7 Start / Stop stay human." }, false);
  const readyOffLine = nextLineParts(readyOff)[0] || "";
  if (/Ready/i.test(readyOffLine)) bad.push("an off-desk card must never say Ready, got " + JSON.stringify(readyOffLine));
  const readyWriteback = paint.card({ id: "j-ready-wb", status: "waiting", awaiting: "writeback", title: "Card" }, false);
  const readyWbLine = nextLineParts(readyWriteback)[0] || "";
  if (/Ready/i.test(readyWbLine)) bad.push("a writeback / off-desk card must never say Ready, got " + JSON.stringify(readyWbLine));

  // A whitespace-only stored next must not become a blank bold line.
  const wsHtml = paint.card({ id: "j-ws", status: "open", title: "Card", next: "   \n\t " }, false);
  const wsLine = nextLineParts(wsHtml)[0] || "";
  if (wsLine !== GENERIC) bad.push("a whitespace stored next must fall through to the generic line, got " + JSON.stringify(wsLine));
  if (/return\s+"\s+"/.test(needsSrc) || /return\s+'\s+'/.test(needsSrc)) {
    bad.push("nextLine must not return a whitespace-only line");
  }

  // nextLine must stay a pure recompute: no memo keyed by card id.
  if (/nextLine\._m/.test(needsSrc) || /_m\[card\.id\]/.test(needsSrc)) {
    bad.push("nextLine must recompute on every call, no memo keyed by card id");
  }

  // N23 / N24: rendering must not fetch, ship, or run any action.
  const actionCalls = (paint.calls || []).filter(function (row) {
    return row && row[0] && /^(fetch|ship|yes|start|stop|kill|postJob|go|handback|api|sendBeacon)$/.test(row[0]);
  });
  if (actionCalls.length) bad.push("N23/N24 render must not call fetch, ship, or an action, got " + JSON.stringify(actionCalls.slice(0, 6)));

  return bad;
}

function nextLinePickSrc(src) {
  const start = String(src || "").indexOf("function nextLine(card){");
  if (start < 0) return "";
  const mid = src.indexOf("var pick,storedNeed,stored,miss;", start);
  const end = src.indexOf("function I(e,t){", start);
  if (mid < 0 || end < 0) return src.slice(start, end > 0 ? end : start + 2000);
  return src.slice(mid, end);
}
function mergeSrc(a, b, id) {
  const o = Object.assign({ id: id || "j", title: "Card", status: "open" }, a, b);
  o.flow = [].concat((a && a.flow) || [], (b && b.flow) || []);
  if (!o.flow.length) delete o.flow;
  return o;
}
function nextLineDom(html) {
  const out = [];
  const re = /<p class="next-line">([\s\S]*?)<\/p>/g;
  let m;
  while ((m = re.exec(String(html || "")))) {
    const inner = m[1];
    out.push({
      inner: inner,
      imgChild: /<img\b/i.test(inner),
      textContent: decodeHtml(String(inner).replace(/<[^>]+>/g, ""))
    });
  }
  return out;
}

(function () {
  const bad = nextFaceFaults(needs, null);
  if (bad.length) fail("queue next-line face: " + bad.join("; "));
})();

// Mutants for the replaced assertions. In-memory only.
function swap(s, from, to) { return s.indexOf(from) < 0 ? null : s.split(from).join(to); }
const MUTANTS = [
  ["thenWho loses thenDraftName", function () { const n = swap(needs, "function thenDraftName", "function thenDraftOff"); return n && thenWhoFaults(n); }],
  ["thenWho loses q-then-who", function () { const n = swap(needs, "q-then-who", "q-then-off"); return n && thenWhoFaults(n); }],
  ["filesOf loses q-files", function () { const n = swap(needs, "q-files", "q-atts"); return n && filesOfFaults(n); }],
  ["filesOf loses fileNameHtml", function () { const n = swap(needs, "function fileNameHtml", "function fileNameOff"); return n && filesOfFaults(n); }],
  ["isNeedsYou loses Needs you", function () { const n = swap(needs, "Needs you", "Needs a look"); return n && needsYouFaults(n); }],
  ["isNeedsYou loses q-need", function () { const n = swap(needs, "q-need", "q-wait"); return n && needsYouFaults(n); }],
  ["isAskHuman loses Ask the human", function () { const n = swap(needs, "Ask the human", "Ask someone"); return n && askHumanFaults(n); }],
  ["isAskHuman loses q-ask", function () { const n = swap(needs, "q-ask", "q-query"); return n && askHumanFaults(n); }],
  ["isPromptReply / promptHtml loses window.promptHtml", function () { const n = swap(needs, "window.promptHtml", "window.promptOff"); return n && promptReplyFaults(n); }],
  ["isPromptReply / promptHtml loses q-prompt", function () { const n = swap(needs, "q-prompt", "q-box"); return n && promptReplyFaults(n); }],
  ["honestNext loses Nothing sent alone suffix", function () { const n = swap(needs, ". Nothing sent alone.", ". Do the next thing."); return n && honestNextFaults(n); }],
  ["honestNext brings back bare HOLD suffix", function () {
    const n = swap(needs, ". Nothing sent alone.", ". HOLD. Nothing sent alone.");
    return n && honestNextFaults(n);
  }],
  ["thenDraftHtml loses q-then", function () { const n = swap(needs, "q-then", "q-draft"); return n && thenDraftHtmlFaults(n); }],
  ["desk taps line dropped", function () { const d = swap(desk, "You still tap Yes or Stop", "The queue runs itself"); return d && deskTapsFaults(d); }],
  ["public Drop honesty dropped", function () { const d = swap(drop, "They never see money, Stop, or People", "They can see money, Stop, or People"); return d && publicDropFaults(d); }],
  ["nextLine dropped so I() skips the stored Kill line", function () {
    const n = swap(needs, 'if("function"==typeof nextLine)n=String(nextLine(e)||"").trim();', "");
    return n && nextFaceFaults(n, null);
  }],
  ["two next-step lines on one card", function () {
    const n = swap(needs, '\'<p class="next-line">\'+e(c)+"</p>"', '\'<p class="next-line">\'+e(c)+"</p>"+\'<p class="next-line">\'+e(c)+"</p>"');
    return n && n !== needs && nextFaceFaults(n, null);
  }],
  ["stale next-line after status changes", function () {
    let n = swap(needs, 'function I(e,t){let n="";', "function I(e,t){if(I._h)return I._h;let n=\"\";");
    if (!n) return null;
    n = n.replace(". Nothing sent alone.\",n}function C(t)", ". Nothing sent alone.\",I._h=n}function C(t)");
    if (n === needs || n.indexOf("I._h=n") < 0) return null;
    return nextFaceFaults(n, null);
  }],
  ["Ready on a killed card", function () {
    const n = swap(needs, 'if("function"==typeof nextLine)n=String(nextLine(e)||"").trim();', 'if("function"==typeof nextLine)n=String(nextLine(e)||"").trim();if((e&&e.status)==="killed")n="Ready. Yes · Start / Stop stay human.";');
    return n && nextFaceFaults(n, null);
  }],
  ["long line where the short default should be", function () {
    const n = needs.replace("if(isPriority(card)){pick=LINE_CAP;if(okLine(card,pick))return pick}\n  return LINE_GENERIC;", "if(isPriority(card)){pick=LINE_CAP;if(okLine(card,pick))return pick}\n  return LINE_GENERIC + \" Please also confirm the long leftover notes and every ask body on this card before anything goes out.\";");
    if (!n || n === needs) return null;
    return nextFaceFaults(n, null);
  }],
  ["Kill line garbled with Nothing sent alone", function () {
    const n = swap(needs, "/nothing went out/i.test(n)||", "");
    return n && nextFaceFaults(n, null);
  }],
  ["Stopped on an off-desk Kill card", function () {
    const n = swap(needs, "if(/Stopped by a person/i.test(line)&&(yes||shipped||off))return false;", "if(/Stopped by a person/i.test(line)&&(yes||shipped))return false;");
    return n && nextFaceFaults(n, null);
  }]
];
let mutCaught = 0;
MUTANTS.forEach(function (m) {
  let out;
  try { out = m[1](); } catch (e) { out = ["threw " + e.message]; }
  if (out === null || out === false || out === undefined) fail("mutant does not apply: " + m[0]);
  else if (out.length) { mutCaught += 1; console.log("ok  mutant caught: " + m[0] + " (" + out[0] + ")"); }
  else fail("mutant survived: " + m[0]);
});
console.log("check-desk-queue-cards mutants: " + mutCaught + "/" + MUTANTS.length + " caught");

function mockRes() {
  return {
    headers: {},
    statusCode: 200,
    body: null,
    setHeader: function (k, v) { this.headers[k] = v; },
    status: function (c) { this.statusCode = c; return this; },
    json: function (b) { this.body = b; return this; },
    send: function (b) { this.body = b; return this; },
    end: function (b) { if (b !== undefined && this.body == null) this.body = b; return this; }
  };
}

async function callHandler(h, headers, body, url, method) {
  const res = mockRes();
  await h({ method: method || "POST", headers: headers || {}, body: body || {}, query: {}, url: url }, res);
  return res;
}

// Drive the real jobs/hook handlers for both Probe N30 shapes:
// owner Kill then hook {event:"do"}, and Kill, Reply, then hook do.
// A card an owner Kill stopped is never changed by a pipe: the do gets 409 {ok:false,error:"killed"}
// and writes nothing. A Reply reopens the card, so a do after Kill + Reply still takes it off the desk.
// mode "through" is the mutant: a hook that lets a do through on a person-killed card.
// dropRefusal turns the 409 + zero-write asserts off (drop proof for that mutant).
let n30Counts = null;
async function n30Drive(mode, tag, dropRefusal) {
  const bad = [];
  try {
    const auth = require(path.join(root, "api/auth"));
    const lib = require(path.join(root, "api/_lib"));
    if (!n30Counts) {
      n30Counts = { saves: 0, logs: 0 };
      const realSave = lib.save;
      lib.save = async function () { n30Counts.saves += 1; return realSave.apply(this, arguments); };
      const realLog = lib.log;
      lib.log = function () { n30Counts.logs += 1; return realLog.apply(this, arguments); };
    }
    const realHook = require(path.join(root, "api/hook"));
    const hook = mode === "through"
      ? async function (req, res) {
        const j = lib.mem.jobs.find(function (x) { return x && x.id === (req.body || {}).id; });
        if (j && j.status === "killed") j.status = "waiting";
        return realHook(req, res);
      }
      : realHook;
    const jobs = require(path.join(root, "api/jobs"));
    await lib.ready();
    const ws = "qnl-n30-desk-" + tag;
    const opened = await callHandler(auth, { "x-workspace": ws }, { action: "open", slug: ws, biz: "Desk A", name: "James", pin: "4821" }, "/api/auth");
    if (opened.statusCode !== 200 && opened.statusCode !== 201) return ["N30 auth open failed: " + opened.statusCode + " " + JSON.stringify(opened.body)];
    const owner = { "x-workspace": ws, "x-pin": "4821" };
    function seed(id) {
      const j = {
        id: id,
        workspace: ws,
        title: "Card " + id,
        notes: "Queued.",
        status: "waiting",
        step: "Qualify",
        createdAt: "2026-11-01T10:00:00.000Z",
        from: "drop",
        amount: 0,
        thread: [],
        flow: [],
        log: ["Queued"],
        charged: false
      };
      lib.mem.jobs.unshift(j);
      return j;
    }
    const get = function (id) { return lib.mem.jobs.find(function (j) { return j && j.id === id; }); };
    async function listed(id) {
      const r = mockRes();
      await jobs({ method: "GET", headers: owner, query: {}, url: "/api/jobs" }, r);
      const rows = (r.body && (r.body.jobs || r.body.data || [])) || [];
      return rows.find(function (x) { return x && x.id === id; }) || null;
    }
    const paint = makePaintCtx(needs, null);
    const OFF = "Off the desk. Confirm done, or tap Needs a hand. Nothing sent alone.";
    const STOPPED = "Stopped by a person (Kill). Nothing went out.";
    const REFUSAL = '{"error":"killed","ok":false}';
    function memOf() {
      return JSON.stringify({ jobs: lib.mem.jobs, money: lib.mem.money, inbox: lib.mem.inbox, audit: lib.mem.audit, files: lib.mem.files });
    }
    function fileOf() { return fs.existsSync(process.env.AIA_STORE_PATH) ? fs.readFileSync(process.env.AIA_STORE_PATH, "utf8") : ""; }
    function sorted(o) {
      if (Array.isArray(o)) return o.map(sorted);
      if (o && typeof o === "object") { const out = {}; Object.keys(o).sort().forEach(function (k) { out[k] = sorted(o[k]); }); return out; }
      return o;
    }
    // Kill then hook do: the pipe is refused and nothing is written.
    async function refused(name, id) {
      seed(id);
      const k = await kill(id);
      const before = { job: JSON.stringify(get(id)), mem: memOf(), file: fileOf(), saves: n30Counts.saves, logs: n30Counts.logs };
      const r = await hookDo(id);
      const after = { job: JSON.stringify(get(id)), mem: memOf(), file: fileOf(), saves: n30Counts.saves, logs: n30Counts.logs };
      if (dropRefusal) return;
      if (k.statusCode !== 200) bad.push("N30 " + name + " owner Kill must answer 200, got " + k.statusCode);
      if (r.statusCode !== 409) bad.push("N30 " + name + " hook do on a person-killed card must answer 409, got " + r.statusCode);
      if (JSON.stringify(sorted(r.body)) !== REFUSAL) bad.push("N30 " + name + " hook do body must be exactly " + REFUSAL + ", got " + JSON.stringify(r.body));
      const job = get(id);
      if (!job || job.status !== "killed") bad.push("N30 " + name + " the card must stay killed, got " + JSON.stringify(job && job.status));
      if (job && job.offDesk) bad.push("N30 " + name + " the card must not go off the desk");
      if (job && (job.flow || []).map(function (f) { return f && f.step; }).join(",") !== "kill") bad.push("N30 " + name + " must keep exactly the kill flow row, got " + JSON.stringify(job.flow));
      if (after.job !== before.job) bad.push("N30 " + name + " the stored card must be byte-identical after the refused do");
      if (after.mem !== before.mem) bad.push("N30 " + name + " jobs, money, inbox, audit and files must be byte-identical after the refused do");
      if (after.file !== before.file) bad.push("N30 " + name + " the store file must be byte-identical after the refused do");
      if (after.saves !== before.saves) bad.push("N30 " + name + " the refused do must not save");
      if (after.logs !== before.logs) bad.push("N30 " + name + " the refused do must not write a log row");
      if (job && (job.thread || []).length) bad.push("N30 " + name + " the refused do must write no talk line, got " + JSON.stringify(job.thread));
      [job, (await listed(id)) || job].forEach(function (row, idx) {
        if (!row) return;
        const html = paint.card(row, false);
        const line = nextLineParts(html)[0] || "";
        const label = name + (idx ? " listed" : " mem");
        if (line !== STOPPED) bad.push("N30 " + label + " must still show the Stopped line, got " + JSON.stringify(line));
        if (nextLineParts(html).length !== 1) bad.push("N30 " + label + " must still be exactly one next-line");
      });
    }
    // Kill, Reply (409, stays killed), a card an older build reopened, then hook do: the card goes off the desk as before.
    async function reopened(name, id) {
      seed(id);
      const codes = [];
      // A reply no longer reopens a killed card (409). A card an older build reopened is stored as waiting
      // with its kill flow row, so that shape is seeded by hand before the hook do.
      const steps = [kill, reply, function (cid) { get(cid).status = "waiting"; return hookDo(cid); }];
      for (let i = 0; i < steps.length; i++) {
        const r = await steps[i](id);
        codes.push(r.statusCode);
      }
      if (dropRefusal) return;
      if (codes[0] !== 200 || codes[1] !== 409 || codes[2] !== 200) {
        bad.push("N30 " + name + " handler codes " + JSON.stringify(codes));
        return;
      }
      const job = get(id);
      const card = (await listed(id)) || job;
      if (!job || job.status !== "out" || !job.offDesk) {
        bad.push("N30 " + name + " must leave status out and offDesk true, got " + JSON.stringify(job && { status: job.status, offDesk: job.offDesk, flow: job.flow }));
      }
      const stepsOn = ((job && job.flow) || []).map(function (f) { return f && f.step; });
      if (stepsOn.indexOf("kill") < 0) bad.push("N30 " + name + " must keep flow kill, got " + JSON.stringify(stepsOn));
      [job, card].forEach(function (row, idx) {
        if (!row) return;
        const html = paint.card(row, false);
        const line = nextLineParts(html)[0] || "";
        const btns = buttonLabels(html);
        const label = name + (idx ? " listed" : " mem");
        if (line !== OFF) bad.push("N30 " + label + " must use the Off desk line, got " + JSON.stringify(line));
        if (/Stopped by a person/i.test(line)) bad.push("N30 " + label + " must not show Stopped while Needs a hand is showing, got " + JSON.stringify(line));
        if (btns.indexOf("Needs a hand") < 0) bad.push("N30 " + label + " must keep Needs a hand, got " + JSON.stringify(btns));
      });
    }
    const kill = function (id) { return callHandler(jobs, owner, { action: "kill", id: id, confirm: true, killReason: "Owner typed reason" }, "/api/jobs"); };
    const reply = function (id) { return callHandler(jobs, owner, { action: "reply", id: id, text: "Here is the number 555" }, "/api/jobs"); };
    const hookDo = function (id) { return callHandler(hook, { "x-workspace": ws }, { id: id, event: "do", notes: "Zap took it" }, "/api/hook"); };
    await refused("Kill then hook do", "n30a-" + tag);
    await reopened("Kill, Reply, then hook do", "n30b-" + tag);
  } catch (e) {
    bad.push("N30 handler drive failed: " + (e && e.stack ? e.stack : e));
  }
  return bad;
}

async function hookKillDoFaults() {
  const store = path.join(os.tmpdir(), "aia-qnl-n30-" + process.pid + "-" + Date.now() + ".json");
  const prev = process.env.AIA_STORE_PATH;
  process.env.AIA_STORE_PATH = store;
  try {
    delete global.__aia;
    delete global.__aiaHydrate;
    const bad = await n30Drive(null, "real", false);
    // Mutant: a hook that lets a do through on a person-killed card. The refusal asserts catch it,
    // and with them off it survives, so those asserts are what kill it.
    const caught = await n30Drive("through", "mut", false);
    const dropped = await n30Drive("through", "drop", true);
    if (!caught.length) bad.push("N30 mutant survived: a hook that lets do through on a person-killed card");
    else console.log("ok  mutant caught: hook lets do through on a person-killed card (" + caught[0] + ")");
    if (dropped.length) bad.push("N30 drop proof failed: mutant still caught with the refusal asserts off: " + dropped[0]);
    else console.log("ok  drop proof: with the 409 + zero-write asserts off, the let-through hook survives");
    return bad;
  } finally {
    if (prev == null) delete process.env.AIA_STORE_PATH;
    else process.env.AIA_STORE_PATH = prev;
    try { fs.rmSync(store, { force: true }); } catch (e) {}
  }
}

hookKillDoFaults().then(function (bad) {
  if (bad && bad.length) fail("queue next-line hook shapes: " + bad.join("; "));
  console.log("check-desk-queue-cards: ok");
}).catch(function (e) {
  fail("queue next-line hook shapes threw: " + (e && e.stack ? e.stack : e));
});
