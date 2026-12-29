#!/usr/bin/env node
"use strict";
require("./_env-guard");
// Slice F1: static /fund landing for Fund It Away.
// Checks the page, the /fund rewrite, Collect HOLD, practice wording, and a
// wording scan. Does not call the network, move money, or practice MYB.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const root = path.join(__dirname, "..");
let failed = 0;
function fail(m) { failed += 1; console.error("FAIL " + m); }
function pass(m) { console.log("ok   " + m); }
function read(rel) { return fs.readFileSync(path.join(root, rel), "utf8"); }
function blob(rel) {
  return crypto.createHash("sha1").update("blob " + fs.statSync(path.join(root, rel)).size + "\0").update(fs.readFileSync(path.join(root, rel))).digest("hex");
}

const MYB_OFF = "MYB is not on yet. Nothing is charged.";
const landingPath = path.join(root, "fund.html");
if (!fs.existsSync(landingPath)) {
  fail("missing fund.html landing");
  process.exit(1);
}
pass("fund.html landing");
const landing = fs.readFileSync(landingPath, "utf8");

function visibleText(html) {
  const noComments = String(html).replace(/<!--[\s\S]*?-->/g, " ");
  const noScript = noComments.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ").replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ");
  const attrs = [];
  noScript.replace(/<[a-z][^>]*>/gi, function (tag) {
    tag.replace(/\s(aria-label|title|alt|placeholder|content)="([^"]*)"/gi, function (m, k, v) {
      attrs.push(v);
      return m;
    });
    return " ";
  });
  const title = ((html.match(/<title>([^<]*)<\/title>/i) || [])[1]) || "";
  const desc = ((html.match(/<meta\s+name="description"\s+content="([^"]*)"/i) || [])[1]) || "";
  return [title, desc, attrs.join(" "), noScript.replace(/<[^>]+>/g, " ")].join(" \n ").replace(/\s+/g, " ").trim();
}

const visible = visibleText(landing);

const need = [
  ["Fund It Away", "names Fund It Away"],
  ["funding part of the It Away family", "says funding part of the It Away family"],
  ["People draft campaigns", "says people draft campaigns"],
  ["Sponsors support humanity and other accounts", "says sponsors support humanity and other accounts"],
  ["under the AIA account you already have", "lives under the existing AIA account"],
  ["coming next", "says coming next"],
  ["not live yet", "says not live yet"],
  ["This is practice", "says this is practice"],
  [MYB_OFF, "reuses the approved MYB line"],
  ["Collect stays HOLD", "Collect stays HOLD"],
  ["Collect stays on HOLD", "Collect stays on HOLD"],
  ["A sponsor is anyone who supports a campaign", "sponsor definition"],
  ["AI, SI, and bot accounts may only use MYB on Fund It Away", "AI/SI/bot MYB venue"],
  ["they cannot send MYB off the platform", "no off-platform sends"],
  ["Every move needs the Yes tap of that account's own responsible human", "responsible human Yes"],
  ["Purpose first", "purpose first"],
  ["Help one person anywhere", "help one person anywhere"],
  ["AIA Constitution Amendment #003", "Amendment #003"]
];
need.forEach(function (row) {
  if (landing.indexOf(row[0]) < 0) fail("landing missing " + row[1] + ": " + row[0]);
  else pass(row[1]);
});

if ((landing.split(MYB_OFF).length - 1) < 1) fail("approved MYB line missing");
else pass("approved MYB line present");

let vercel;
try { vercel = JSON.parse(read("vercel.json")); } catch (e) {
  fail("vercel.json parse: " + e.message);
  vercel = { rewrites: [] };
}
const rewrites = vercel.rewrites || [];
if (rewrites.filter(function (r) { return r && r.source === "/fund" && r.destination === "/fund.html"; }).length !== 1) {
  fail("vercel.json must rewrite /fund to /fund.html once");
} else pass("vercel rewrite /fund -> /fund.html");
if (rewrites.filter(function (r) { return r && r.source === "/qia" && r.destination === "/qia.html"; }).length !== 1) {
  fail("existing /qia rewrite must stay");
} else pass("qia rewrite stays");

if (/<form\b|<input\b|<select\b|<textarea\b/i.test(landing)) fail("landing must not collect payment, card, bank, or wallet fields");
else pass("no form fields");
if (/\b(card number|account number|routing number|wallet address|sort code)\b/i.test(visible)) fail("landing shows payment field wording");
else pass("no payment field wording");
if (/fetch\s*\(|XMLHttpRequest|\/api\//.test(landing)) fail("landing must not call APIs or move money");
else pass("no API or money calls");
if (/practice MYB|\/myb|myb-ledger|myb-gate/i.test(landing) && /fetch\s*\(|\/api\//.test(landing)) fail("landing must not practice MYB");
else pass("no practice MYB calls");

const banned = [
  [/\binvest(?:ment|ments|ing|or|ors)?\b/i, "investment"],
  [/\byields?\b/i, "yield"],
  [/\breturns?\b/i, "return"],
  [/\binterest\b/i, "interest"],
  [/\bshares?\b/i, "shares"],
  [/\bsecurit(?:y|ies)\b/i, "securities"],
  [/\bbuy(?:s|ing)?\b/i, "buy"],
  [/\bcash[ -]?outs?\b/i, "cash-out"],
  [/\$\s*\d/, "dollar value"],
  [/\b\d+(?:\.\d+)?\s*(?:dollars?|USD)\b/i, "dollar value"],
  [/\b1\s*MYB\s*=/i, "MYB dollar rate"],
  [/\b(?:twitter\.com|x\.com)\b/i, "X"],
  [/\bon X\b/, "X"],
  [/\bX integration\b/i, "X"],
  [/\btwitter\b/i, "X"]
];
banned.forEach(function (row) {
  const hit = visible.match(row[0]);
  if (hit) fail("wording scan hit " + row[1] + ": " + hit[0]);
  else pass("wording scan clear of " + row[1]);
});

const pub = fs.readdirSync(path.join(root, "api")).filter(function (f) { return /\.js$/.test(f) && f[0] !== "_"; });
if (pub.length !== 13) fail("13 public api/*.js: " + pub.length);
else pass("13 public api/*.js");
if (pub.some(function (f) { return /fund/i.test(f); })) fail("no new public fund api");
else pass("no public fund api");

const pins = {
  "packs/fund.json": "c98e264087c040e9199a1c183d39c624cf3d6be1",
  "setup.html": "262f47ee3a8ee71f24e121599046da80ea4544b2",
  "examples.html": "e174c6795830bb9bded3687d5688c92121ed7a7d",
  "setup-demo.js": "1b86841ad89e7f27830ae87f89a99b99c91f438a",
  "desk.html": "cd1e8013e71982f2e44fdfafd19e9d889170a24f",
  "api/_wallets.js": "bb6dcad75776dc8591cdfb31806f3c8dc0e9cd26"
};
Object.keys(pins).forEach(function (rel) {
  const got = blob(rel);
  if (got !== pins[rel]) fail(rel + " changed (" + got.slice(0, 8) + ")");
  else pass(rel + " unchanged");
});

if (read("setup.html").indexOf("Deal file to term sheet. Credit waits. Separate book.") < 0) fail("setup.html older Fund copy missing");
else pass("setup.html older Fund copy stays");
if (read("examples.html").indexOf("Deal file · term sheet") < 0) fail("examples.html older Fund copy missing");
else pass("examples.html older Fund copy stays");
if (read("packs/fund.json").indexOf('"family": "Fund It Away"') < 0) fail("packs/fund.json family missing");
else pass("packs/fund.json stays");

if (failed) {
  console.error(failed + " failure(s)");
  process.exit(1);
}
console.log("check-fund-it-away: ok");
