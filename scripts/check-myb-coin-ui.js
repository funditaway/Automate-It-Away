#!/usr/bin/env node
"use strict";
require("./_env-guard");
// MYB coin-icon UI slice: the calm "Your MYB" card on /account (account.html). Page side only, no network.
//   assets   img/myb-mark.svg and img/myb-icon-128.png are shipped, non-empty, a valid SVG / PNG of the
//            expected size, and byte-identical (SHA-256) to the saved MYB art;
//   card     account.html has exactly one #myb-card section, inside <main>, with no hidden attribute;
//   art      the raster coin (img/myb-icon-128.png) in the card header at >= 32 px, the vector mark
//            (img/myb-mark.svg) inline beside the MYB wording at <= 24 px; every <img> in the card has
//            explicit integer width and height (zero CLS), a square box, and alt="" (no new words);
//   wording  the card shows only the approved section 7 lines, each once: "Your MYB",
//            "Mind Your Business", "1 MYB = $1. Always.", "MYB is not on yet. Nothing is charged.";
//            no other visible words, no crypto / chain jargon;
//   hold     Collect HOLD: no button, form, input, link or other control, no money action words
//            (Buy / Send / Cash out / Deposit / Withdraw), no balance or amount, no "free coin" or
//            reward wording, and no script on the page reads, paints or calls /api/ for the card.
// Built-in mutants, each caught by exactly its declared groups and each with a drop proof:
//   node scripts/check-myb-coin-ui.js --mutants
// usage: node scripts/check-myb-coin-ui.js [--mutants] [repoRoot]
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");

const args = process.argv.slice(2);
const MUTANTS = args.indexOf("--mutants") >= 0;
const REPORT = args.indexOf("--report") >= 0;
const DROP = (args.find((a) => a.indexOf("--drop=") === 0) || "").slice(7);
const DROPPED = {};
DROP.split(",").filter(Boolean).forEach((g) => { DROPPED[g] = true; });
const root = path.resolve(args.filter((a) => a.indexOf("--") !== 0)[0] || path.join(__dirname, ".."));

const MARK = "img/myb-mark.svg";
const COIN = "img/myb-icon-128.png";
const MARK_SHA = "672dfa191f598af7da73e93d62925bf7dd46658b07759dd8fc1d1cc3fe4c099f";
const COIN_SHA = "41d38582c445993c24d32142890fe5994815be63e863ce6c349dcdba156f8bde";
const LINES = ["Your MYB", "Mind Your Business", "1 MYB = $1. Always.", "MYB is not on yet. Nothing is charged."];
const JARGON = /\b(crypto|cryptocurrency|chain|blockchain|token|tokens|wallet|coin|coins|mint|minted|ledger|on-chain|gas|eth|btc|usdc|stablecoin|redeem|redeemable|insured)\b/i;
const MONEY_WORDS = /\b(buy|send|cash[ -]?out|deposit|withdraw|pay|purchase|transfer|top[ -]?up|add funds)\b/i;
const REWARD = /\b(free|reward|rewards|bonus|gift|earn|earned|giveaway|prize)\b/i;
const BALANCE = /\b(balance|available|pending|total)\b|\$\s?\d|\b\d+(\.\d+)?\s*MYB\b/i;

let passed = 0;
let failed = 0;
function pass(msg) { passed += 1; console.log("ok   " + msg); }
function check(group, cond, msg) {
  if (DROPPED[group]) return;
  if (cond) { pass(msg); return; }
  failed += 1;
  if (REPORT) console.log("GROUPFAIL " + group);
  console.error("FAIL [" + group + "] " + msg);
}
function sha256(buf) { return crypto.createHash("sha256").update(buf).digest("hex"); }
function readBuf(rel) { try { return fs.readFileSync(path.join(root, rel)); } catch (e) { return null; } }

function decode(s) {
  return String(s).replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}
function attrsOf(tag) {
  const out = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  const body = tag.replace(/^<\/?[a-zA-Z0-9-]+/, "").replace(/\/?>$/, "");
  let m;
  while ((m = re.exec(body))) out[m[1].toLowerCase()] = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : "";
  return out;
}
function stripComments(s) { return String(s).replace(/<!--[\s\S]*?-->/g, ""); }

// balanced <section ... id="myb-card" ...> ... </section>
function findCards(html) {
  const out = [];
  const open = /<section\b[^>]*>/gi;
  let m;
  while ((m = open.exec(html))) {
    const a = attrsOf(m[0]);
    if (a.id !== "myb-card") continue;
    const re = /<section\b[^>]*>|<\/section\s*>/gi;
    re.lastIndex = m.index + m[0].length;
    let depth = 1, t, end = -1;
    while ((t = re.exec(html))) {
      if (t[0][1] === "/") depth -= 1; else depth += 1;
      if (depth === 0) { end = t.index + t[0].length; break; }
    }
    out.push({ start: m.index, openTag: m[0], attrs: a, end: end, html: end > 0 ? html.slice(m.index, end) : html.slice(m.index) });
  }
  return out;
}

function assets() {
  const mark = readBuf(MARK);
  const coin = readBuf(COIN);
  check("assets", !!mark && mark.length > 0, MARK + " is shipped and non-empty");
  check("assets", !!coin && coin.length > 0, COIN + " is shipped and non-empty");
  if (mark && mark.length) {
    const s = mark.toString("utf8");
    const tag = (s.match(/<svg\b[^>]*>/) || [""])[0];
    const a = attrsOf(tag);
    check("assets", /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg\b/.test(s) && /<\/svg>\s*$/.test(s), MARK + " is a valid SVG document");
    check("assets", a.viewbox === "0 0 64 64", MARK + " has viewBox 0 0 64 64 (got " + JSON.stringify(a.viewbox) + ")");
    check("assets", !/<script\b|\bon[a-z]+\s*=|<foreignObject\b|javascript:/i.test(s), MARK + " has no script, handlers or foreign content");
    check("assets", sha256(mark) === MARK_SHA, MARK + " is byte-identical to the saved MYB mark (sha256 " + sha256(mark).slice(0, 12) + ")");
  }
  if (coin && coin.length) {
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const png = coin.length > 33 && coin.slice(0, 8).equals(sig) && coin.slice(12, 16).toString("latin1") === "IHDR";
    check("assets", png, COIN + " has a PNG signature and IHDR");
    if (png) {
      const w = coin.readUInt32BE(16), h = coin.readUInt32BE(20);
      check("assets", w === 128 && h === 128, COIN + " is 128x128 (got " + w + "x" + h + ")");
      check("assets", coin[25] === 6 || coin[25] === 4, COIN + " keeps its transparent background (colour type " + coin[25] + ")");
      check("assets", coin.slice(coin.length - 8, coin.length - 4).toString("latin1") === "IEND", COIN + " ends with IEND");
    }
    check("assets", sha256(coin) === COIN_SHA, COIN + " is byte-identical to the saved MYB coin (sha256 " + sha256(coin).slice(0, 12) + ")");
  }
}

function px(v) { return typeof v === "string" && /^[0-9]+$/.test(v) ? Number(v) : NaN; }

function page() {
  const raw = readBuf("account.html");
  if (!raw) { check("card", false, "account.html is missing"); return; }
  const html = stripComments(raw.toString("utf8"));
  const cards = findCards(html);
  check("card", cards.length === 1, "account.html has exactly one #myb-card section (got " + cards.length + ")");
  if (cards.length !== 1) return;
  const c = cards[0];
  check("card", c.end > 0, "#myb-card is closed with </section>");
  const mainOpen = html.search(/<main\b/i), mainClose = html.search(/<\/main\s*>/i);
  check("card", mainOpen >= 0 && c.start > mainOpen && c.end <= mainClose, "#myb-card sits inside <main>");
  check("card", !("hidden" in c.attrs) && !/display\s*:\s*none/i.test(c.attrs.style || ""), "#myb-card is not hidden");
  check("card", /\bcard\b/.test(c.attrs.class || ""), "#myb-card uses the account page card style");
  const inner = c.html;

  // art
  const imgs = inner.match(/<img\b[^>]*>/gi) || [];
  check("art", imgs.length === 2, "#myb-card has exactly two images, the coin and the mark (got " + imgs.length + ")");
  let coinImg = null, markImg = null;
  imgs.forEach((tag) => {
    const a = attrsOf(tag);
    const src = String(a.src || "").replace(/^\//, "");
    const w = px(a.width), h = px(a.height);
    check("art", Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0, "image " + src + " has explicit integer width and height (zero CLS)");
    check("art", w === h, "image " + src + " keeps a square box (" + a.width + "x" + a.height + ")");
    check("art", "alt" in a && a.alt === "", "image " + src + " is decorative with alt=\"\" (no new words)");
    const style = a.style || "";
    check("art", !/(^|;)\s*(width|height)\s*:/i.test(style), "image " + src + " has no inline size that overrides its attributes");
    if (src === COIN) coinImg = { tag: tag, a: a, w: w, h: h };
    else if (src === MARK) markImg = { tag: tag, a: a, w: w, h: h };
    else check("art", false, "#myb-card uses an unexpected image: " + src);
  });
  check("art", !!coinImg, "#myb-card shows the raster coin " + COIN);
  check("art", !!markImg, "#myb-card shows the vector mark " + MARK);
  if (coinImg) {
    check("art", coinImg.w >= 32 && coinImg.h >= 32, "the raster coin is drawn at 32 px or above (" + coinImg.w + "x" + coinImg.h + ")");
    const head = (inner.match(/<div\b[^>]*class="[^"]*\bmyb-head\b[^"]*"[^>]*>[\s\S]*?<\/div>/i) || [""])[0];
    check("art", head.indexOf(coinImg.tag) >= 0 && /<h2\b[^>]*>\s*Your MYB\s*<\/h2>/.test(head), "the raster coin sits in the card header beside \"Your MYB\"");
  }
  if (markImg) {
    check("art", markImg.w <= 24 && markImg.h <= 24, "the vector mark is drawn at 24 px or below (" + markImg.w + "x" + markImg.h + ")");
    const name = (inner.match(/<p\b[^>]*class="[^"]*\bmyb-name\b[^"]*"[^>]*>[\s\S]*?<\/p>/i) || [""])[0];
    check("art", name.indexOf(markImg.tag) >= 0 && /Mind Your Business/.test(name), "the vector mark sits inline beside \"Mind Your Business\"");
  }
  check("art", !/<svg\b/i.test(inner) && !/<picture\b|<source\b/i.test(inner), "#myb-card uses the shipped image files, not inline or alternate art");
  check("art", (html.match(/myb-mark\.svg/g) || []).length === 1 && (html.match(/myb-icon-128\.png/g) || []).length === 1, "each MYB image is used once on account.html");

  // wording
  const noImg = inner.replace(/<img\b[^>]*>/gi, "");
  const texts = [];
  noImg.replace(/>([^<]*)</g, (m, t) => { const s = decode(t).replace(/\s+/g, " ").trim(); if (s) texts.push(s); return m; });
  const labelled = [];
  (inner.match(/<[a-zA-Z][^>]*>/g) || []).forEach((tag) => {
    const a = attrsOf(tag);
    ["alt", "title", "aria-label", "placeholder", "aria-description", "aria-roledescription"].forEach((k) => { if (a[k]) labelled.push(k + "=" + a[k]); });
  });
  check("wording", labelled.length === 0, "#myb-card adds no words through alt, title, aria-label or placeholder" + (labelled.length ? " (got " + JSON.stringify(labelled) + ")" : ""));
  const extra = texts.filter((t) => LINES.indexOf(t) < 0);
  check("wording", extra.length === 0, "#myb-card shows no words beyond the approved lines" + (extra.length ? " (got " + JSON.stringify(extra) + ")" : ""));
  LINES.forEach((line) => {
    const n = texts.filter((t) => t === line).length;
    check("wording", n === 1, "#myb-card shows \"" + line + "\" exactly once (got " + n + ")");
  });
  const all = texts.join(" ");
  const jargon = all.match(JARGON);
  check("wording", !jargon, "#myb-card uses no crypto or chain jargon" + (jargon ? " (got " + JSON.stringify(jargon[0]) + ")" : ""));
  check("wording", texts.indexOf("Your MYB") >= 0 && /<h2\b/.test(inner), "\"Your MYB\" is the card heading");

  // hold
  const controls = inner.match(/<(button|form|input|select|textarea|a|details|summary|dialog|label)\b/gi) || [];
  check("hold", controls.length === 0, "#myb-card has no button, form, input, link or other control" + (controls.length ? " (got " + JSON.stringify(controls) + ")" : ""));
  const handlers = (inner.match(/<[a-zA-Z][^>]*>/g) || []).filter((tag) => {
    const a = attrsOf(tag);
    return Object.keys(a).some((k) => /^on/.test(k) || k === "href" || k === "action" || k === "formaction" || k === "role" && /button|link/.test(a[k]) || k === "tabindex" || k === "contenteditable");
  });
  check("hold", handlers.length === 0, "#myb-card has no handlers, links or tappable roles");
  const money = all.match(MONEY_WORDS);
  check("hold", !money, "#myb-card has no Buy / Send / Cash out / Deposit / Withdraw wording" + (money ? " (got " + JSON.stringify(money[0]) + ")" : ""));
  const reward = all.match(REWARD);
  check("hold", !reward, "#myb-card has no free coin or reward wording" + (reward ? " (got " + JSON.stringify(reward[0]) + ")" : ""));
  const bal = texts.filter((t) => t.indexOf("1 MYB = $1") !== 0).join(" ").match(BALANCE);
  check("hold", !bal, "#myb-card shows no balance or amount" + (bal ? " (got " + JSON.stringify(bal[0]) + ")" : ""));
  const scripts = [];
  raw.toString("utf8").replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (m, at, body) => { scripts.push(at + "\n" + body); return m; });
  const touching = scripts.filter((s) => /myb-card|myb-coin|myb-mark|myb-icon|img\/myb/i.test(s));
  check("hold", touching.length === 0, "no script on account.html reads, paints or calls anything for the MYB card (got " + touching.length + ")");
  check("hold", !/\/api\//i.test(inner), "#myb-card names no /api/ route");
}

// ---------- mutants ----------
const MUTS = [
  { name: "mark SVG bytes changed", file: MARK, groups: ["assets"], bin: (b) => Buffer.concat([b, Buffer.from("\n")]) },
  { name: "coin PNG bytes changed", file: COIN, groups: ["assets"], bin: (b) => { const c = Buffer.from(b); c[c.length - 20] ^= 0xff; return c; } },
  { name: "coin PNG missing", file: COIN, groups: ["assets"], remove: true },
  { name: "mark SVG missing", file: MARK, groups: ["assets"], remove: true },
  { name: "coin PNG replaced by the 64 px file", file: COIN, groups: ["assets"], from: "/workspace/myb-currency/assets/myb-icon-64.png", optionalSource: true },
  { name: "MYB card removed", groups: ["card"], edits: [[/\n? *<section class="card" id="myb-card"[\s\S]*?<\/section>\n/, ""]] },
  { name: "MYB card hidden", groups: ["card"], edits: [['<section class="card" id="myb-card"', '<section class="card" id="myb-card" hidden']] },
  { name: "MYB card duplicated", groups: ["card"], edits: [['<section id="acct-security"', '<section class="card" id="myb-card" aria-labelledby="myb-title"><h2>Your MYB</h2></section>\n    <section id="acct-security"']] },
  { name: "raster coin at 24 px", groups: ["art"], edits: [['src="img/myb-icon-128.png" width="48" height="48"', 'src="img/myb-icon-128.png" width="24" height="24"']] },
  { name: "vector mark at 32 px", groups: ["art"], edits: [['src="img/myb-mark.svg" width="20" height="20"', 'src="img/myb-mark.svg" width="32" height="32"']] },
  { name: "coin height attribute dropped", groups: ["art"], edits: [['src="img/myb-icon-128.png" width="48" height="48"', 'src="img/myb-icon-128.png" width="48"']] },
  { name: "mark width attribute dropped", groups: ["art"], edits: [['src="img/myb-mark.svg" width="20" height="20"', 'src="img/myb-mark.svg" height="20"']] },
  { name: "coin and mark swapped", groups: ["art"], edits: [['src="img/myb-icon-128.png" width="48" height="48"', 'src="img/myb-mark.svg" width="48" height="48"'], ['src="img/myb-mark.svg" width="20" height="20"', 'src="img/myb-icon-128.png" width="20" height="20"']] },
  { name: "coin moved out of the header", groups: ["art"], edits: [['        <img class="myb-coin" src="img/myb-icon-128.png" width="48" height="48" alt="" decoding="async">\n', ""], ['      <p class="meta myb-off">', '      <img class="myb-coin" src="img/myb-icon-128.png" width="48" height="48" alt="" decoding="async">\n      <p class="meta myb-off">']] },
  { name: "coin alt adds words", groups: ["art", "wording"], edits: [['src="img/myb-icon-128.png" width="48" height="48" alt=""', 'src="img/myb-icon-128.png" width="48" height="48" alt="MYB coin"']] },
  { name: "rate line reworded", groups: ["wording"], edits: [["<p class=\"myb-rate\">1 MYB = $1. Always.</p>", "<p class=\"myb-rate\">1 MYB = $1.</p>"]] },
  { name: "not-on-yet line missing", groups: ["wording"], edits: [['      <p class="meta myb-off">MYB is not on yet. Nothing is charged.</p>\n', ""]] },
  { name: "extra visible line", groups: ["wording"], edits: [['      <p class="meta myb-off">', '      <p class="meta">Coming soon.</p>\n      <p class="meta myb-off">']] },
  { name: "heading duplicated", groups: ["wording"], edits: [["<h2 id=\"myb-title\">Your MYB</h2>", "<h2 id=\"myb-title\">Your MYB</h2><p>Your MYB</p>"]] },
  { name: "crypto jargon line", groups: ["wording"], edits: [['      <p class="meta myb-off">', '      <p class="meta">On-chain token.</p>\n      <p class="meta myb-off">']] },
  { name: "Buy button added", groups: ["hold", "wording"], edits: [['      <p class="meta myb-off">', '      <p><button type="button" class="go">Buy MYB</button></p>\n      <p class="meta myb-off">']] },
  { name: "Send link added", groups: ["hold", "wording"], edits: [['      <p class="meta myb-off">', '      <p><a href="/account">Send MYB</a></p>\n      <p class="meta myb-off">']] },
  { name: "Cash out form added", groups: ["hold", "wording"], edits: [['      <p class="meta myb-off">', '      <form><input name="amount"><button>Cash out</button></form>\n      <p class="meta myb-off">']] },
  { name: "fake balance shown", groups: ["wording", "hold"], edits: [['      <p class="myb-rate">', '      <p class="myb-balance">0 MYB</p>\n      <p class="myb-rate">']] },
  { name: "free coin wording", groups: ["wording", "hold"], edits: [['      <p class="meta myb-off">', '      <p class="meta">Free MYB for you.</p>\n      <p class="meta myb-off">']] },
  { name: "reward wording", groups: ["wording", "hold"], edits: [['      <p class="meta myb-off">', '      <p class="meta">Rewards inside.</p>\n      <p class="meta myb-off">']] },
  { name: "tap handler on the card", groups: ["hold"], edits: [['<section class="card" id="myb-card"', '<section class="card" id="myb-card" onclick="location.href=1"']] },
  { name: "script paints the card", groups: ["hold"], edits: [["</body>", "<script>document.getElementById(\"myb-card\").setAttribute(\"data-x\",\"1\");</script>\n</body>"]] }
];

function runCopy(dir, extra) {
  return spawnSync(process.execPath, [path.join(dir, "scripts", "check-myb-coin-ui.js")].concat(extra || []), { cwd: dir, encoding: "utf8", env: process.env, timeout: 120000 });
}
function groupsOf(r) {
  return Array.from(new Set(String(r.stdout || "").split("\n").filter((l) => l.indexOf("GROUPFAIL ") === 0).map((l) => l.slice(10).trim()))).sort().join(",");
}

function mutants() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "myb-coin-ui-mut-"));
  const dir = path.join(tmp, "repo");
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.mkdirSync(path.join(dir, "img"), { recursive: true });
  ["_env-guard.js", "check-myb-coin-ui.js"].forEach((f) => fs.copyFileSync(path.join(root, "scripts", f), path.join(dir, "scripts", f)));
  ["account.html", MARK, COIN].forEach((f) => fs.copyFileSync(path.join(root, f), path.join(dir, f)));
  const snapHtml = fs.readFileSync(path.join(dir, "account.html"), "utf8");
  const snapMark = fs.readFileSync(path.join(dir, MARK));
  const snapCoin = fs.readFileSync(path.join(dir, COIN));
  const restore = () => {
    fs.writeFileSync(path.join(dir, "account.html"), snapHtml);
    fs.writeFileSync(path.join(dir, MARK), snapMark);
    fs.writeFileSync(path.join(dir, COIN), snapCoin);
  };
  let caught = 0, exact = 0, drops = 0, ran = 0;
  try {
    const control = runCopy(dir, []);
    check("_", control.status === 0, "control: the unmodified copy passes" + (control.status ? ": " + String(control.stderr || control.error).slice(0, 400) : ""));
    if (control.status !== 0) return;
    for (const m of MUTS) {
      if (m.optionalSource && !fs.existsSync(m.from)) { console.log("skip " + m.name + " (source not on this machine)"); continue; }
      ran += 1;
      restore();
      let bad = "";
      if (m.remove) fs.rmSync(path.join(dir, m.file));
      else if (m.bin) fs.writeFileSync(path.join(dir, m.file), m.bin(fs.readFileSync(path.join(dir, m.file))));
      else if (m.from) fs.copyFileSync(m.from, path.join(dir, m.file));
      else {
        let html = snapHtml;
        for (const [a, b] of m.edits) {
          if (a instanceof RegExp) {
            if (!a.test(html)) { bad = "mutant " + m.name + ": pattern not found"; break; }
            html = html.replace(a, () => b);
            continue;
          }
          if (html.split(a).length !== 2) { bad = "mutant " + m.name + ": anchor found " + (html.split(a).length - 1) + " times: " + JSON.stringify(a.slice(0, 80)); break; }
          html = html.replace(a, () => b);
        }
        if (!bad) fs.writeFileSync(path.join(dir, "account.html"), html);
      }
      if (bad) { check("_", false, bad); continue; }
      const r = runCopy(dir, ["--report"]);
      const got = groupsOf(r);
      const want = m.groups.slice().sort().join(",");
      const d = runCopy(dir, ["--drop=" + m.groups.join(",")]);
      restore();
      check("_", r.status !== 0, r.status ? "mutant caught: " + m.name + " [" + got + "]" : "mutant survived: " + m.name);
      if (r.status) { caught += 1; if (got === want) exact += 1; else check("_", false, "mutant " + m.name + " caught by [" + got + "], declared [" + want + "]"); }
      if (d.status === 0) { drops += 1; pass("drop " + want + " lets " + m.name + " survive"); } else check("_", false, "drop " + want + " still catches " + m.name);
    }
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }
  console.log("check-myb-coin-ui: mutants " + caught + "/" + ran + " caught, " + exact + " exact, " + drops + " drop proofs");
}

function main() {
  try {
    if (MUTANTS) mutants();
    else { assets(); page(); }
  } catch (e) {
    failed += 1;
    console.error("FAIL " + ((e && e.stack) || e));
  }
  if (!MUTANTS) console.log("check-myb-coin-ui: " + (failed ? "FAIL" : "PASS") + " (" + passed + " ok, " + failed + " failed)");
  if (failed) process.exitCode = 1;
}
main();
