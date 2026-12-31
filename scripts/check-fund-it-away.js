#!/usr/bin/env node
"use strict";
require("./_env-guard");
// Slice F1 + F2: static /fund landing for Fund It Away.
// Checks the page, the /fund rewrite, Collect HOLD, practice wording, the
// James Oddo practice profile, and a wording scan. Does not call the network,
// move money, or practice MYB.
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
  ["Collect stays on HOLD", "Collect stays on HOLD"],
  ["A sponsor is anyone who supports a campaign", "sponsor definition"],
  ["AI, SI, and bot accounts may only use MYB on Fund It Away", "AI/SI/bot MYB venue"],
  ["they cannot send MYB off the platform", "no off-platform sends"],
  ["Every move needs the Yes tap of that account's own responsible human", "responsible human Yes"],
  ["Purpose first", "purpose first"],
  ["Help one person anywhere", "help one person anywhere"],
  ["AIA Constitution Amendment #003", "Amendment #003"],
  ["James Oddo", "practice profile name"],
  ["Parent account", "parent account label"],
  ["James Oddo is the parent account", "James Oddo is the parent"],
  ["Founder of Automate It Away and the It Away family", "founder title line"],
  ["On X: @funditaway", "X handle"],
  ["Purpose first. Help one person anywhere.", "mission statement"],
  ["God is good. Jesus is King.", "faith line"],
  ["founder of Automate It Away (AIA) and the It Away family: Fund It Away, Hire It Away, Quote It Away, and Record It Away", "About names AIA and the It Away family"],
  ["Brightway Insurance, The James Oddo Agency", "Brightway agency"],
  ["Founder, Automate It Away", "credibility badge founder"],
  ["Owner, Brightway Insurance, The James Oddo Agency", "credibility badge Brightway"],
  ["Solo philanthropist", "credibility badge philanthropist"],
  ["Invited to serve: Missouri 501(c)(3) School to Business Association", "credibility badge invited to serve"],
  ["solo philanthropist", "solo philanthropist"],
  ["invited to serve as president of the Missouri 501(c)(3) School to Business Association", "invited to serve"],
  ["His grandfather Salvatore came to America from Sicily.", "grandfather Salvatore"],
  ["Nobody hurt", "value nobody hurt"],
  ["Everyone feels love", "value everyone feels love"],
  ["Child campaigns", "child campaigns heading"],
  ["Fund It Now", "practice campaign title"],
  ["helping humans on earth, one person at a time", "Fund It Now story"],
  ["Big Strike: Music Career", "music campaign title"],
  ["James is launching his music career as Big Strike.", "music career story"],
  ["streams as @strikedown7", "music handle"],
  ["Record It Away is the It Away recording lane, where an artist records, shares and is supported.", "Record It Away lane"],
  ["Starting soon.", "music campaign starting soon"],
  ["Practice campaign. Not live yet.", "practice campaign label"],
  [MYB_OFF, "profile reuses the approved MYB line"],
  ["Collect stays on HOLD.", "profile Collect HOLD line"],
  ["Support (coming soon)", "disabled support label"],
  ["Each supporter will choose their own giving share (tithe). 0% is fine. Practice only.", "practice tithe line"]
];
need.forEach(function (row) {
  if (landing.indexOf(row[0]) < 0) fail("landing missing " + row[1] + ": " + row[0]);
  else pass(row[1]);
});

if ((landing.split(MYB_OFF).length - 1) < 1) fail("approved MYB line missing");
else pass("approved MYB line present");
if (/Collect stays HOLD/.test(landing.replace(/Collect stays on HOLD/g, ""))) {
  fail("HOLD wording must be Collect stays on HOLD everywhere");
} else pass("HOLD wording is Collect stays on HOLD");
if (landing.indexOf("music career that he is wanting to start") >= 0) {
  fail("old Big Strike opening sentence must be gone");
} else pass("old Big Strike opening sentence gone");
const credsBlock = ((landing.match(/<ul class="creds">[\s\S]*?<\/ul>/) || [])[0]) || "";
if (!credsBlock) fail("credibility badges missing");
else pass("credibility badges present");
if (/Salvatore|@funditaway|On X:/i.test(credsBlock)) fail("credibility badges must not repeat grandfather or X lines");
else pass("credibility badges omit grandfather and X");
if ((credsBlock.match(/<li>/g) || []).length !== 4) fail("credibility must be four short badges");
else pass("four credibility badges");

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

if (landing.indexOf('<div class="avatar" aria-hidden="true">JO</div>') < 0) fail("practice profile must use the JO initials avatar");
else pass("JO initials avatar");
if (/<img\b/i.test(landing.replace(/<img class="brand-mark"[^>]*>/i, ""))) fail("practice profile must not add a photo");
else pass("no profile photo");
const supportButtons = landing.match(/<button class="btn soon" type="button" disabled>Support \(coming soon\)<\/button>/g) || [];
if (supportButtons.length !== 2) {
  fail("each child campaign needs a disabled Support (coming soon) button, found " + supportButtons.length);
} else pass("two disabled Support (coming soon) buttons");
if ((landing.split("Practice campaign. Not live yet.").length - 1) < 2) {
  fail("each child campaign must say Practice campaign. Not live yet.");
} else pass("both child campaigns marked practice");
if (/<a\b[^>]*>[\s\S]{0,40}Support \(coming soon\)/i.test(landing)) fail("Support (coming soon) must not be a link");
else pass("Support (coming soon) is not a link");
if (/Support \(coming soon\)[\s\S]{0,120}(?:href\s*=|onclick\s*=|fetch\s*\()/i.test(landing)) {
  fail("Support (coming soon) must not open payment or run a fetch");
} else pass("Support (coming soon) has no payment action");
if (/<(?:form|input|select|textarea)\b/i.test(landing)) fail("landing must not include form, input, or payment elements");
else pass("no form, input, or payment elements");
if (/\btax(?:es|ed|ing)?\b/i.test(visible)) fail("landing must not use the word tax");
else pass("no tax wording");
if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(visible) || /\b(?:mailto:|tel:)\b/i.test(landing)) {
  fail("landing must not show personal contact details");
} else pass("no personal contact details");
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
const scanText = visible
  .replace(/giving share/gi, "giving portion")
  .replace(/records, shares and is supported/gi, "records, puts music out and is supported")
  .replace(/On X: @funditaway/g, "Handle @funditaway");
banned.forEach(function (row) {
  const hit = scanText.match(row[0]);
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
