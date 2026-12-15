#!/usr/bin/env node
"use strict";
require("./_env-guard");
// Settled means settled (jobs API). A person's Kill is final and one Yes makes one next card.
//  1. A reply on a killed or a finished (shipped) card never changes its status. It answers 409 with the
//     words the desk already has, "A stopped job stays stopped." (terminals.js STAYS). A Yes on a killed
//     card is refused with the same words, so a Kill can no longer be walked back and sent.
//  2. A repeat Yes on a card that already went (status out, or shipped) returns that card as it is: 200,
//     the same job, no new "next" card, no second dispatch. The first Yes and a Yes after a rule hold
//     (held, then confirm) still work. A reply on a live card still works.
// No new words, no new store, key or env. Collect stays on HOLD: no money row, charged false.
// Fake keys and a stubbed fetch only.
// Usage: node scripts/check-settled-stays-settled.js
//        node scripts/check-settled-stays-settled.js --mutants
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const MUTANTS_MODE = process.argv.indexOf("--mutants") >= 0;
const REPORT = process.argv.indexOf("--report") >= 0;
const DROP = (process.argv.find(function (a) { return a.indexOf("--drop=") === 0; }) || "").slice(7);
const DROPPED = {};
DROP.split(",").filter(Boolean).forEach(function (g) { DROPPED[g] = true; });
const root = path.join(__dirname, "..");
const STAYS = "A stopped job stays stopped.";

let failed = 0;
const failedGroups = {};
function fail(msg, group) {
  failed += 1;
  const g = group || "_";
  if (REPORT && !failedGroups[g]) console.log("GROUPFAIL " + g);
  failedGroups[g] = true;
  console.error("FAIL " + msg);
}
function pass(msg) { console.log("ok   " + msg); }
function check(group, cond, msg) {
  if (DROPPED[group]) return;
  if (cond) pass(msg); else fail(msg, group);
}

async function behavior() {
  process.env.AIA_STORE_PATH = path.join(os.tmpdir(), "aia-settled-" + process.pid + "-" + Date.now() + ".json");
  ["XAI_API_KEY", "GROK_API_KEY", "AIA_GROK_KEY"].forEach(function (k) { delete process.env[k]; });
  delete global.__aia;
  delete global.__aiaHydrate;
  let fetches = 0;
  global.fetch = async function () { fetches += 1; return { status: 200, ok: true, json: async function () { return {}; }, text: async function () { return ""; } }; };

  const lib = require("../api/_lib");
  const auth = require("../api/auth");
  const jobs = require("../api/jobs");
  function mockRes() {
    return { headers: {}, statusCode: 200, body: null, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; }, end() { return this; } };
  }
  async function call(handler, headers, body) {
    const res = mockRes();
    await handler({ method: "POST", headers: headers || {}, body: body || {}, query: {}, url: "/api/x" }, res);
    return res;
  }
  await lib.ready();
  const slug = "settled-desk";
  const pin = "4821";
  const opened = await call(auth, { "x-workspace": slug }, { action: "open", slug: slug, biz: "Settled", name: "James", pin: pin });
  check("setup", opened.statusCode < 300, "the test desk opens (" + opened.statusCode + ")");
  const H = { "x-workspace": slug, "x-pin": pin };
  const shop = lib.mem.workspaces.find(function (w) { return w.slug === slug; });
  shop.rules = [{ id: "r1", text: "Draft the next step.", when: "do", then: "draft" }];
  function mine() { return lib.mem.jobs.filter(function (j) { return j.workspace === slug; }); }
  function stored(id) { return lib.mem.jobs.find(function (j) { return j.id === id; }); }
  async function card(title) {
    const c = await call(jobs, H, { action: "capture", title: title, notes: title + " please", kind: "task" });
    return c.body && c.body.job && c.body.job.id;
  }
  function refused(r) { return !!r && r.statusCode >= 400 && !!r.body && r.body.ok === false; }
  function snap(id) {
    const j = stored(id);
    return JSON.stringify({ status: j.status, log: j.log, talk: j.talk, replies: j.replies, dispatch: j.dispatch, whoTapped: j.whoTapped, charged: j.charged });
  }

  // ---- A killed card stays killed ----
  const k = await card("Old card");
  const kk = await call(jobs, H, { action: "kill", id: k, confirm: true });
  check("setup", kk.statusCode === 200 && stored(k).status === "killed", "the card is killed (" + kk.statusCode + ")");
  const kBefore = snap(k);
  const money0 = JSON.stringify(lib.mem.money);
  const cards0 = mine().length;
  const f0 = fetches;
  const rk = await call(jobs, H, { action: "reply", id: k, text: "actually do it" });
  check("replyKilled", refused(rk), "a reply on a killed card is refused (" + rk.statusCode + ")");
  if (refused(rk)) check("code", rk.statusCode === 409, "that refusal is exactly 409, got " + rk.statusCode);
  if (refused(rk)) check("words", rk.body.error === STAYS, "that refusal says exactly the desk's own words, got " + JSON.stringify(rk.body.error));
  check("replyKilledStatus", stored(k).status === "killed" && snap(k) === kBefore, "the killed card is untouched by the reply: status killed, no log, talk or reply written");
  const yk = await call(jobs, H, { action: "ship", id: k, amount: 0, confirm: true });
  check("yesKilled", refused(yk) && stored(k).status === "killed" && !stored(k).dispatch && fetches === f0, "a Yes after the reply is refused, the card stays killed and nothing is sent (" + yk.statusCode + " " + stored(k).status + ")");
  if (refused(yk)) check("code", yk.statusCode === 409, "the Yes refusal is exactly 409, got " + yk.statusCode);
  if (refused(yk)) check("words", yk.body.error === STAYS, "the Yes refusal says exactly the desk's own words, got " + JSON.stringify(yk.body.error));
  check("yesKilled", mine().length === cards0 && snap(k) === kBefore, "a refused Yes on a killed card makes no next card and writes nothing");

  // ---- A finished card stays finished ----
  const d = await card("Call the plumber");
  const d1 = await call(jobs, H, { action: "ship", id: d, amount: 0, confirm: true });
  const dd = await call(jobs, H, { action: "done", id: d });
  check("setup", d1.statusCode === 200 && dd.statusCode === 200 && stored(d).status === "shipped", "a card goes out and is marked done: status " + stored(d).status);
  const dBefore = snap(d);
  const cardsDone = mine().length;
  const rd = await call(jobs, H, { action: "reply", id: d, text: "one more thing" });
  check("replyDone", refused(rd), "a reply on a finished card is refused (" + rd.statusCode + ")");
  if (refused(rd)) check("code", rd.statusCode === 409, "that refusal is exactly 409, got " + rd.statusCode);
  if (refused(rd)) check("words", rd.body.error === STAYS, "that refusal says exactly the desk's own words, got " + JSON.stringify(rd.body.error));
  check("replyDoneStatus", stored(d).status === "shipped" && snap(d) === dBefore, "the finished card is untouched by the reply: status shipped, nothing written");
  const f1 = fetches;
  const yd = await call(jobs, H, { action: "ship", id: d, amount: 0, confirm: true });
  check("yesOnceDone", yd.statusCode === 200 && yd.body && yd.body.ok === true && yd.body.job && yd.body.job.id === d && !yd.body.nextJob, "a repeat Yes on a finished card returns that card, no next card (" + yd.statusCode + ")");
  check("yesOnceDone", mine().length === cardsDone && snap(d) === dBefore && fetches === f1, "a repeat Yes on a finished card makes no card, no dispatch, and writes nothing");

  // ---- Yes runs once ----
  const before = mine().length;
  const y = await card("Send the quote");
  const afterCapture = mine().length;
  check("setup", afterCapture === before + 1, "one card captured");
  const y1 = await call(jobs, H, { action: "ship", id: y, amount: 0, confirm: true });
  const afterFirst = mine().length;
  check("liveYes", y1.statusCode === 200 && y1.body && y1.body.ok === true && stored(y).status === "out" && afterFirst === afterCapture + 1 && !!y1.body.nextJob, "the first Yes still works: 200, status out, exactly one next card (" + y1.statusCode + " " + stored(y).status + " cards " + (afterFirst - afterCapture) + ")");
  const ySnap = snap(y);
  const f2 = fetches;
  const y2 = await call(jobs, H, { action: "ship", id: y, amount: 0, confirm: true });
  const y3 = await call(jobs, H, { action: "ship", id: y, amount: 0, confirm: true });
  check("yesOnce", mine().length === afterFirst, "a second and third Yes make no new cards, jobs stay at " + afterFirst + ", got " + mine().length);
  check("yesOnce", y2.statusCode === 200 && y2.body && y2.body.ok === true && y2.body.job && y2.body.job.id === y && !y2.body.nextJob && y3.statusCode === 200, "a repeat Yes returns the same card as it is, no nextJob (" + y2.statusCode + ", " + y3.statusCode + ")");
  check("yesOnce", snap(y) === ySnap && fetches === f2, "a repeat Yes writes nothing and fires nothing (log, talk, dispatch, whoTapped unchanged)");

  // ---- Live cards still work ----
  const w = await card("Draft the notice");
  const rw = await call(jobs, H, { action: "reply", id: w, text: "use the short one" });
  check("liveReply", rw.statusCode === 200 && rw.body && rw.body.ok === true && stored(w).status === "waiting", "a reply on a waiting card still works: 200, status waiting (" + rw.statusCode + " " + stored(w).status + ")");
  const ro = await call(jobs, H, { action: "reply", id: y, text: "any news" });
  check("liveReply", ro.statusCode === 200 && ro.body && ro.body.ok === true && stored(y).status === "out", "a reply on a card that is out, not finished, still works: 200 (" + ro.statusCode + " " + stored(y).status + ")");
  const hold = await card("Pay the vendor");
  shop.rules = [{ id: "r2", text: "Wait for the owner over $50.", when: "do", then: "wait" }];
  const h1 = await call(jobs, H, { action: "ship", id: hold, amount: 400 });
  const heldNow = stored(hold).status;
  const h2 = await call(jobs, H, { action: "ship", id: hold, amount: 400, confirm: true });
  check("heldYes", heldNow === "held" && h1.statusCode === 409, "a Yes under an owner rule holds first (" + h1.statusCode + " " + heldNow + ")");
  check("heldYes", h2.statusCode === 200 && h2.body && h2.body.ok === true && stored(hold).status !== "held", "then the confirmed Yes still goes through (" + h2.statusCode + " " + stored(hold).status + ")");
  // A held card is not a card that went: a Yes with no confirm holds it again, and the owner's confirm sends it once.
  const hold2 = await card("Pay the printer");
  shop.rules = [{ id: "r2", text: "Wait for the owner over $50.", when: "do", then: "wait" }];
  await call(jobs, H, { action: "ship", id: hold2, amount: 400 });
  const reHeld = await call(jobs, H, { action: "ship", id: hold2, amount: 400 });
  check("heldYes", reHeld.statusCode === 409 && stored(hold2).status === "held", "a second Yes with no confirm on a held card is held again, not treated as a repeat (" + reHeld.statusCode + " " + stored(hold2).status + ")");
  const sentHeld = await call(jobs, H, { action: "ship", id: hold2, amount: 400, confirm: true });
  check("heldYes", sentHeld.statusCode === 200 && stored(hold2).status === "out" && stored(hold2).awaiting === "writeback" && stored(hold2).amount === 400, "the owner's confirm moves the held card forward: status out, awaiting write-back, amount kept (" + sentHeld.statusCode + " " + stored(hold2).status + ")");
  const sentAgain = await call(jobs, H, { action: "ship", id: hold2, amount: 400, confirm: true });
  check("yesOnce", sentAgain.statusCode === 200 && stored(hold2).status === "out", "and one more confirmed Yes after that changes nothing (" + sentAgain.statusCode + ")");
  // A card that already went is not pulled back to held when an owner rule is added later.
  const gone = await card("Pay the plumber");
  shop.rules = [];
  await call(jobs, H, { action: "ship", id: gone, amount: 400 });
  shop.rules = [{ id: "r2", text: "Wait for the owner over $50.", when: "do", then: "wait" }];
  const goneAgain = await call(jobs, H, { action: "ship", id: gone, amount: 400 });
  check("yesOnce", goneAgain.statusCode === 200 && stored(gone).status === "out", "a card that already went stays out when an owner rule is added and Yes is tapped again (" + goneAgain.statusCode + " " + stored(gone).status + ")");
  shop.rules = [{ id: "r1", text: "Draft the next step.", when: "do", then: "draft" }];

  // ---- Collect HOLD, no new words ----
  check("collect", JSON.stringify(lib.mem.money) === money0 && lib.mem.money.length === 0, "no money row written by any Yes, reply or refusal");
  check("collect", mine().every(function (j) { return j.charged !== true; }), "no card is charged");
  const jobsSrc = fs.readFileSync(path.join(root, "api/jobs.js"), "utf8");
  const termSrc = fs.readFileSync(path.join(root, "terminals.js"), "utf8");
  check("words", termSrc.indexOf('var STAYS = "' + STAYS + '";') >= 0 && jobsSrc.indexOf('const STAYS = "' + STAYS + '";') >= 0 && jobsSrc.split(STAYS).length === 2, "api/jobs.js carries the desk's STAYS words once, same as terminals.js");
  check("src", fs.readdirSync(path.join(root, "api")).filter(function (f) { return /\.js$/.test(f) && f[0] !== "_"; }).length <= 13, "no new api/*.js file (at most 13 functions)");
}

// ---- Mutants: each is one edit to api/jobs.js ----
const J = "api/jobs.js";
const REPLY_GUARD = '      if (job.status === "killed" || job.status === "shipped") return res.status(409).json({ ok: false, error: STAYS, job });\n';
const SHIP_KILLED = '      if (!actorBlocked(person) && job.status === "killed") return res.status(409).json({ ok: false, error: STAYS, job });\n';
const SHIP_ONCE = '      if (!actorBlocked(person) && (job.status === "shipped" || job.status === "out")) return res.status(200).json({ ok: true, job, awaiting: job.status === "out" ? "writeback" : undefined });\n';
const MUTS = [
  { name: "guard 1 dropped: a reply re-opens a killed or finished card", groups: ["replyKilled", "replyKilledStatus", "replyDone", "replyDoneStatus", "yesKilled", "yesOnceDone"], file: J, from: REPLY_GUARD, to: "" },
  { name: "guard 1 dropped for finished cards only", groups: ["replyDone", "replyDoneStatus", "yesOnceDone"], file: J, from: REPLY_GUARD, to: '      if (job.status === "killed") return res.status(409).json({ ok: false, error: STAYS, job });\n' },
  { name: "guard 1 dropped for killed cards only", groups: ["replyKilled", "replyKilledStatus", "yesKilled"], file: J, from: REPLY_GUARD, to: '      if (job.status === "shipped") return res.status(409).json({ ok: false, error: STAYS, job });\n' },
  { name: "guard 2 dropped: a repeat Yes makes more next cards", groups: ["yesOnce", "yesOnceDone"], file: J, from: SHIP_ONCE, to: "" },
  { name: "guard 2 only for finished cards (a card that is out can be Yes'd again)", groups: ["yesOnce"], file: J, from: SHIP_ONCE, to: '      if (!actorBlocked(person) && job.status === "shipped") return res.status(200).json({ ok: true, job });\n' },
  { name: "guard 2 only for cards that are out (a finished card can be Yes'd again)", groups: ["yesOnceDone"], file: J, from: SHIP_ONCE, to: '      if (!actorBlocked(person) && job.status === "out") return res.status(200).json({ ok: true, job, awaiting: "writeback" });\n' },
  { name: "Yes on a killed card is not refused", groups: ["yesKilled"], file: J, from: SHIP_KILLED, to: "" },
  { name: "reply refusal answers 400", groups: ["code"], file: J, from: REPLY_GUARD, to: REPLY_GUARD.replace("status(409)", "status(400)") },
  { name: "Yes refusal answers 403", groups: ["code"], file: J, from: SHIP_KILLED, to: SHIP_KILLED.replace("status(409)", "status(403)") },
  { name: "reply refusal answers 200", groups: ["replyKilled", "replyDone"], file: J, from: REPLY_GUARD, to: REPLY_GUARD.replace("status(409)", "status(200)") },
  { name: "refusal words changed", groups: ["words"], file: J, from: 'const STAYS = "A stopped job stays stopped.";', to: 'const STAYS = "A stopped job stays stopped!";' },
  { name: "refusal words reworded (new copy)", groups: ["words"], file: J, from: 'const STAYS = "A stopped job stays stopped.";', to: 'const STAYS = "This card is closed.";' },
  { name: "over-block: a reply on a waiting card is refused too", groups: ["liveReply"], file: J, from: REPLY_GUARD, to: REPLY_GUARD.replace('job.status === "shipped")', 'job.status === "shipped" || job.status === "waiting")') },
  { name: "over-block: a reply on a card that is out is refused too", groups: ["liveReply"], file: J, from: REPLY_GUARD, to: REPLY_GUARD.replace('job.status === "shipped")', 'job.status === "shipped" || job.status === "out")') },
  { name: "over-block: the first Yes on a waiting card is treated as a repeat", groups: ["liveYes", "heldYes", "liveReply", "yesOnce"], file: J, from: SHIP_ONCE, to: SHIP_ONCE.replace('job.status === "out"))', 'job.status === "out" || job.status === "waiting"))') },
  { name: "over-broad guard 2: a held card's Yes is treated as a repeat", groups: ["heldYes", "yesOnce"], file: J, from: SHIP_ONCE, to: SHIP_ONCE.replace('job.status === "out"))', 'job.status === "out" || job.status === "held"))') },
  { name: "over-broad guard 2: any card that is not waiting is treated as a repeat", groups: ["heldYes", "yesOnce"], file: J, from: SHIP_ONCE, to: SHIP_ONCE.replace('(job.status === "shipped" || job.status === "out")', 'job.status !== "waiting"') },
  { name: "repeat Yes answers ok false", groups: ["yesOnce", "yesOnceDone"], file: J, from: SHIP_ONCE, to: SHIP_ONCE.replace("ok: true", "ok: false") }
];

function applyMutant(dir, m) {
  const full = path.join(dir, m.file);
  const src = fs.readFileSync(full, "utf8");
  if (src.indexOf(m.from) < 0) return "anchor missing: " + m.name;
  if (src.indexOf(m.from) !== src.lastIndexOf(m.from)) return "anchor not unique: " + m.name;
  if (m.from === m.to) return "mutant changes nothing: " + m.name;
  fs.writeFileSync(full, src.split(m.from).join(m.to));
  return "";
}
function runCopy(dir, args) {
  return spawnSync(process.execPath, [path.join(dir, "scripts/check-settled-stays-settled.js")].concat(args), {
    cwd: dir, encoding: "utf8", timeout: 120000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir(), TMPDIR: os.tmpdir() }
  });
}

async function mutants() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aia-settled-mut-"));
  const dir = path.join(tmp, "repo");
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.cpSync(path.join(root, "api"), path.join(dir, "api"), { recursive: true });
  fs.cpSync(path.join(root, "data"), path.join(dir, "data"), { recursive: true });
  fs.copyFileSync(path.join(root, "terminals.js"), path.join(dir, "terminals.js"));
  ["_env-guard.js", "check-settled-stays-settled.js"].forEach(function (f) { fs.copyFileSync(path.join(root, "scripts", f), path.join(dir, "scripts", f)); });
  const snap = fs.readFileSync(path.join(dir, J), "utf8");
  const restore = function () { fs.writeFileSync(path.join(dir, J), snap); };
  let caught = 0, exact = 0, drops = 0;
  try {
    const control = runCopy(dir, ["--behavior"]);
    if (control.status === 0) pass("control: the unmodified copy passes"); else fail("control: the unmodified copy failed: " + String((control.stderr || "").split("\n").find(function (l) { return l.indexOf("FAIL") === 0; }) || control.stderr).slice(0, 200));
    if (failed) return;
    for (let i = 0; i < MUTS.length; i++) {
      const m = MUTS[i];
      restore();
      const why = applyMutant(dir, m);
      if (why) { fail(why); continue; }
      const r = runCopy(dir, ["--behavior", "--report"]);
      const d = runCopy(dir, ["--behavior", "--drop=" + m.groups.join(",")]);
      restore();
      const text = (r.stdout || "") + "\n" + (r.stderr || "");
      const got = Array.from(new Set(text.split("\n").filter(function (l) { return l.indexOf("GROUPFAIL ") === 0; }).map(function (l) { return l.slice(10).trim(); }))).sort().join(",");
      const want = m.groups.slice().sort().join(",");
      if (r.status) { caught += 1; pass("mutant caught: " + m.name + " [" + got + "]"); } else fail("mutant survived: " + m.name);
      if (r.status && got === want) exact += 1; else if (r.status) fail("mutant " + m.name + " caught by [" + got + "], declared [" + want + "]");
      if (!d.status) { drops += 1; pass("drop " + want + " lets " + m.name + " survive"); } else fail("drop " + want + " still catches " + m.name);
    }
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }
  pass("mutants: " + caught + "/" + MUTS.length + " caught, " + exact + " by exactly their groups, " + drops + " drop proofs");
  console.log("check-settled-stays-settled: mutants " + caught + "/" + MUTS.length + " caught, " + exact + " exact, " + drops + " drop proofs");
}

async function main() {
  try {
    if (MUTANTS_MODE) await mutants();
    else await behavior();
  } catch (e) {
    failed += 1;
    console.error("FAIL " + (e && e.stack || e));
  }
  if (failed) { console.error("check-settled-stays-settled: " + failed + " failed"); process.exitCode = 1; } else if (!MUTANTS_MODE) console.log("check-settled-stays-settled: ok");
}
main().then(function () { process.exit(process.exitCode || 0); });
