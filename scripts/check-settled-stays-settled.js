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
//  3. A Kill is final for every seat and every move: Needs a hand, Done and Carry on a killed card answer the
//     same 409, staff included. Taps at the same time settle once: Kill and Yes together, the Kill wins; two
//     or five Yes taps together (and through a live hook) make one next card and one send.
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
// The desk's own banner fallbacks (desk-talk-say.js, desk-queue.js, desk-handoff.js), read from the page sources in the check.
const SAY_LINE = "Could not Say on this card.";
const DONE_LINE = "Could not mark done.";
const BOUNCE_LINE = "Could not bounce this back.";
const BRING_LINE = "Could not bring it back.";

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
  function whole(id) { return JSON.stringify(stored(id)); }
  // Option A+B: a refusal the desk would put in its banner carries code "stopped" and no words (the page falls back to its own line).
  function noWords(r, status) { return !!r && r.statusCode === status && !!r.body && r.body.ok === false && !!r.body.job; }
  function bannerText(r, fallback) { return (r.body && r.body.error) || fallback; }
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
  if (refused(rk)) check("codeStopped", rk.body.code === "stopped", "that refusal carries code stopped, got " + JSON.stringify(rk.body.code));
  if (refused(rk)) check("noError", !Object.prototype.hasOwnProperty.call(rk.body, "error"), "that refusal has no error field, got " + JSON.stringify(rk.body.error));
  if (refused(rk)) check("banner", bannerText(rk, SAY_LINE) === SAY_LINE && bannerText(rk, SAY_LINE) !== STAYS, "the desk's Say banner shows its own line, not the stopped words, got " + JSON.stringify(bannerText(rk, SAY_LINE)));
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
  if (refused(rd)) check("codeStopped", rd.body.code === "stopped", "that refusal carries code stopped, got " + JSON.stringify(rd.body.code));
  if (refused(rd)) check("noError", !Object.prototype.hasOwnProperty.call(rd.body, "error"), "that refusal has no error field, got " + JSON.stringify(rd.body.error));
  check("replyDoneStatus", stored(d).status === "shipped" && snap(d) === dBefore, "the finished card is untouched by the reply: status shipped, nothing written");
  const f1 = fetches;
  const dWhole = whole(d);
  const yd = await call(jobs, H, { action: "ship", id: d, amount: 0, confirm: true, title: "Renamed by a repeat Yes" });
  check("yesOnceDone", yd.statusCode === 200 && yd.body && yd.body.ok === true && yd.body.job && yd.body.job.id === d && !yd.body.nextJob, "a repeat Yes on a finished card returns that card, no next card (" + yd.statusCode + ")");
  check("yesOnceDone", mine().length === cardsDone && snap(d) === dBefore && fetches === f1, "a repeat Yes on a finished card makes no card, no dispatch, and writes nothing");
  check("yesOnceDone", whole(d) === dWhole, "a repeat Yes carrying a new title leaves the finished card byte for byte the same");

  // ---- Yes runs once ----
  const before = mine().length;
  const y = await card("Send the quote");
  const afterCapture = mine().length;
  check("setup", afterCapture === before + 1, "one card captured");
  const y1 = await call(jobs, H, { action: "ship", id: y, amount: 0, confirm: true });
  const afterFirst = mine().length;
  check("liveYes", y1.statusCode === 200 && y1.body && y1.body.ok === true && stored(y).status === "out" && afterFirst === afterCapture + 1 && !!y1.body.nextJob, "the first Yes still works: 200, status out, exactly one next card (" + y1.statusCode + " " + stored(y).status + " cards " + (afterFirst - afterCapture) + ")");
  const ySnap = snap(y);
  const yWhole = whole(y);
  const f2 = fetches;
  const y2 = await call(jobs, H, { action: "ship", id: y, amount: 0, confirm: true, title: "Renamed by a repeat Yes" });
  const y3 = await call(jobs, H, { action: "ship", id: y, amount: 0, confirm: true });
  check("yesOnce", mine().length === afterFirst, "a second and third Yes make no new cards, jobs stay at " + afterFirst + ", got " + mine().length);
  check("yesOnce", y2.statusCode === 200 && y2.body && y2.body.ok === true && y2.body.job && y2.body.job.id === y && !y2.body.nextJob && y3.statusCode === 200, "a repeat Yes returns the same card as it is, no nextJob (" + y2.statusCode + ", " + y3.statusCode + ")");
  check("yesOnce", snap(y) === ySnap && fetches === f2, "a repeat Yes writes nothing and fires nothing (log, talk, dispatch, whoTapped unchanged)");
  check("yesOnce", whole(y) === yWhole, "a repeat Yes carrying a new title leaves the card that is out byte for byte the same");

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


  // ---- Round 2: a Kill is final for every seat and every move, and taps at the same time settle once ----
  const staffPin = "7390";
  shop.people.push({ id: "p_staff_settled", name: "Lee", role: "employee", pin: lib.hashPin(staffPin), createdAt: new Date().toISOString() });
  const S = { "x-workspace": slug, "x-pin": staffPin };
  shop.rules = [{ id: "r1", text: "Draft the next step.", when: "do", then: "draft" }];
  // A Yes that carries a field leaves a killed card byte for byte as it was.
  const kf = whole(k);
  const ykf = await call(jobs, H, { action: "ship", id: k, amount: 0, confirm: true, title: "Send it anyway" });
  check("yesKilled", refused(ykf) && whole(k) === kf, "a Yes carrying a new title on a killed card is refused and the stored card is byte for byte the same (" + ykf.statusCode + ")");
  // Staff hand, then the owner's Yes.
  const kh = await card("Staff hand card");
  await call(jobs, H, { action: "kill", id: kh, confirm: true });
  const khBefore = whole(kh);
  const khCards = mine().length;
  const sh = await call(jobs, S, { action: "hand", id: kh, text: "needs a hand" });
  check("handKilled", refused(sh) && stored(kh).status === "killed" && whole(kh) === khBefore, "a staff Needs a hand on a killed card is refused and the card stays killed, untouched (" + sh.statusCode + " " + stored(kh).status + ")");
  if (refused(sh)) check("handStatus", sh.statusCode === 423, "that refusal is exactly 423 (not the 409 the same-name lines read), got " + sh.statusCode);
  if (refused(sh)) check("codeStopped", sh.body.code === "stopped", "that refusal carries code stopped, got " + JSON.stringify(sh.body.code));
  if (refused(sh)) check("noError", !Object.prototype.hasOwnProperty.call(sh.body, "error"), "that refusal has no error field, got " + JSON.stringify(sh.body.error));
  if (refused(sh)) check("banner", bannerText(sh, BRING_LINE) === BRING_LINE && bannerText(sh, BOUNCE_LINE) === BOUNCE_LINE, "the desk's Needs a hand banners show their own lines, not the stopped words");
  const oh = await call(jobs, H, { action: "hand", id: kh });
  check("handKilled", refused(oh) && stored(kh).status === "killed", "the owner's Needs a hand on a killed card is refused too (" + oh.statusCode + ")");
  const ohy = await call(jobs, H, { action: "ship", id: kh, amount: 0, confirm: true });
  check("handKilled", ohy.statusCode === 409 && stored(kh).status === "killed" && mine().length === khCards && !stored(kh).dispatch && whole(kh) === khBefore, "after the refused hand the owner's Yes is still 409: no next card, nothing sent (" + ohy.statusCode + " " + stored(kh).status + ")");
  // Done and Carry on a killed card.
  const kd = await card("Done on killed card");
  await call(jobs, H, { action: "kill", id: kd, confirm: true });
  const kdBefore = whole(kd);
  const dk = await call(jobs, H, { action: "done", id: kd });
  check("doneKilled", refused(dk) && stored(kd).status === "killed" && !stored(kd).doneAt && whole(kd) === kdBefore, "Done on a killed card is refused and the kill is not overwritten (" + dk.statusCode + " " + stored(kd).status + ")");
  if (refused(dk)) check("code", dk.statusCode === 409, "the Done refusal is exactly 409, got " + dk.statusCode);
  if (refused(dk)) check("codeStopped", dk.body.code === "stopped", "the Done refusal carries code stopped, got " + JSON.stringify(dk.body.code));
  if (refused(dk)) check("noError", !Object.prototype.hasOwnProperty.call(dk.body, "error"), "the Done refusal has no error field, got " + JSON.stringify(dk.body.error));
  if (refused(dk)) check("banner", bannerText(dk, DONE_LINE) === DONE_LINE, "the desk's Done banner shows its own line, not the stopped words, got " + JSON.stringify(bannerText(dk, DONE_LINE)));
  const kc = await card("Carry on killed card");
  await call(jobs, H, { action: "kill", id: kc, confirm: true });
  const kcBefore = whole(kc);
  const ck = await call(jobs, H, { action: "carry", id: kc, text: "did it by hand" });
  check("carryKilled", refused(ck) && stored(kc).status === "killed" && !stored(kc).carried && whole(kc) === kcBefore, "Carry on a killed card is refused and the kill is not overwritten (" + ck.statusCode + " " + stored(kc).status + ")");
  if (refused(ck)) check("code", ck.statusCode === 409 && ck.body.error === STAYS, "the Carry refusal is exactly 409 with the desk's own words, got " + ck.statusCode);
  // A staff seat on a killed card (reply and Yes).
  const ks = await card("Staff on killed card");
  await call(jobs, H, { action: "kill", id: ks, confirm: true });
  const ksBefore = whole(ks);
  const ksCards = mine().length;
  const sr = await call(jobs, S, { action: "reply", id: ks, text: "reopen it" });
  const sy = await call(jobs, S, { action: "ship", id: ks, amount: 0, confirm: true });
  check("staffKilled", sr.statusCode === 409 && sr.body && sr.body.code === "stopped" && !Object.prototype.hasOwnProperty.call(sr.body, "error") && sy.statusCode === 409 && sy.body && sy.body.error === STAYS, "a staff reply and a staff Yes on a killed card are 409: the reply with code stopped and no words, the Yes with the desk's own words (" + sr.statusCode + ", " + sy.statusCode + ")");
  check("staffKilled", stored(ks).status === "killed" && whole(ks) === ksBefore && mine().length === ksCards, "the staff taps leave the killed card untouched and make no card");
  // Moves on a live card still work.
  const lh = await card("Hand on a card that is out");
  await call(jobs, H, { action: "ship", id: lh, amount: 0, confirm: true });
  const lhh = await call(jobs, S, { action: "hand", id: lh, text: "stuck" });
  check("liveHand", lhh.statusCode === 200 && stored(lh).status === "exception", "Needs a hand on a card that is out still works (" + lhh.statusCode + " " + stored(lh).status + ")");
  const ldd = await call(jobs, H, { action: "done", id: lh });
  check("liveHand", ldd.statusCode === 200 && stored(lh).status === "shipped", "then Done on that card that needs a hand still works (" + ldd.statusCode + " " + stored(lh).status + ")");
  const lc = await card("Carry on a live card");
  const lcc = await call(jobs, H, { action: "carry", id: lc, text: "did it" });
  check("liveHand", lcc.statusCode === 200 && stored(lc).status === "shipped", "Carry on a live card still works (" + lcc.statusCode + " " + stored(lc).status + ")");
  // A live card that went, then needs a hand, can be sent again by the owner's Yes.
  const ya = await card("Yes after a hand");
  await call(jobs, H, { action: "ship", id: ya, amount: 0, confirm: true });
  await call(jobs, S, { action: "hand", id: ya, text: "bounced" });
  const yaCards = mine().length;
  const ya2 = await call(jobs, H, { action: "ship", id: ya, amount: 0, confirm: true });
  check("yesAfterHand", ya2.statusCode === 200 && !!ya2.body.nextJob && stored(ya).status === "out" && mine().length === yaCards + 1, "after Needs a hand on a card that went, the owner's Yes sends it again (" + ya2.statusCode + " " + stored(ya).status + ")");
  // Two and five Yes taps at the same time make exactly one next card.
  for (const n of [2, 5]) {
    const p = await card("Parallel Yes x" + n);
    const c0 = mine().length;
    const rs = await Promise.all(Array.from({ length: n }, function () { return call(jobs, H, { action: "ship", id: p, amount: 0, confirm: true }); }));
    const made = mine().length - c0;
    check("raceYes", made === 1 && rs.every(function (r) { return r.statusCode === 200 && r.body && r.body.ok === true; }) && rs.filter(function (r) { return !!r.body.nextJob; }).length === 1 && stored(p).status === "out", n + " Yes taps at once: all 200, exactly one next card and one nextJob, got " + made + " cards (" + rs.map(function (r) { return r.statusCode; }).join(",") + ")");
  }
  // Same through a live webhook pipe, where the Yes waits on the send.
  const realFetch = global.fetch;
  let hookSends = 0;
  global.fetch = function () { hookSends += 1; return new Promise(function (ok) { setTimeout(function () { ok({ status: 200, ok: true, json: async function () { return {}; }, text: async function () { return ""; } }); }, 30); }); };
  lib.mem.connections.push({ id: "c_settled_hook", workspace: slug, provider: "webhook", label: "Hook", hook: "https://hook.example.test/settled", live: true });
  const ph = await card("Parallel Yes through a hook");
  const ch0 = mine().length;
  const rh = await Promise.all([1, 2, 3].map(function () { return call(jobs, H, { action: "ship", id: ph, amount: 0, confirm: true, provider: "webhook" }); }));
  check("raceYesHook", mine().length - ch0 === 1 && hookSends === 1 && rh.every(function (r) { return r.statusCode === 200; }) && stored(ph).status === "shipped", "3 Yes taps at once through a webhook: one send, one next card, all 200, got " + hookSends + " sends, " + (mine().length - ch0) + " cards (" + rh.map(function (r) { return r.statusCode; }).join(",") + ")");
  const ph2 = await card("Yes again after a hook send");
  await call(jobs, H, { action: "ship", id: ph2, amount: 0, confirm: true, provider: "webhook" });
  const sendsAfter = hookSends;
  const ph2b = await call(jobs, H, { action: "ship", id: ph2, amount: 0, confirm: true, provider: "webhook" });
  check("raceYesHook", ph2b.statusCode === 200 && hookSends === sendsAfter, "a Yes after a hook send has finished sends nothing more (" + ph2b.statusCode + ")");
  // A hook send that throws does not leave the card stuck: the next Yes still sends.
  global.fetch = function () { hookSends += 1; return Promise.reject(new Error("hook down")); };
  const pt = await card("Hook down then up");
  const sendsT = hookSends;
  let threw = false;
  try { await call(jobs, H, { action: "ship", id: pt, amount: 0, confirm: true, provider: "webhook" }); } catch (e) { threw = true; }
  global.fetch = function () { hookSends += 1; return Promise.resolve({ status: 200, ok: true, json: async function () { return {}; }, text: async function () { return ""; } }); };
  const pt2 = await call(jobs, H, { action: "ship", id: pt, amount: 0, confirm: true, provider: "webhook" });
  check("hookRetry", hookSends === sendsT + 2 && pt2.statusCode === 200 && stored(pt).status === "shipped", "after a hook send that failed (" + (threw ? "threw" : "answered") + "), the next Yes sends again and the card goes (" + pt2.statusCode + " " + stored(pt).status + ", sends " + (hookSends - sendsT) + ")");
  lib.mem.connections = lib.mem.connections.filter(function (c) { return c.id !== "c_settled_hook"; });
  global.fetch = realFetch;
  // Kill and Yes at the same time: the Kill wins, in either order.
  for (const order of ["yes-first", "kill-first"]) {
    const r = await card("Kill and Yes " + order);
    const c0 = mine().length;
    const f0r = fetches;
    const yesCall = function () { return call(jobs, H, { action: "ship", id: r, amount: 0, confirm: true }); };
    const killCall = function () { return call(jobs, H, { action: "kill", id: r, confirm: true }); };
    const got = order === "yes-first" ? await Promise.all([yesCall(), killCall()]) : (await Promise.all([killCall(), yesCall()])).reverse();
    const yes = got[0], kill = got[1];
    check("raceKill", kill.statusCode === 200 && yes.statusCode === 409 && yes.body && yes.body.error === STAYS, order + ": the Kill answers 200 and the Yes is refused 409 with the desk's own words (kill " + kill.statusCode + ", yes " + yes.statusCode + ")");
    check("raceKill", stored(r).status === "killed" && mine().length === c0 && !stored(r).dispatch && fetches === f0r, order + ": the card ends killed, no next card, nothing sent (" + stored(r).status + ", cards +" + (mine().length - c0) + ")");
  }
  // A staff seat on a money-wait card: held, never sent by staff, and the owner's confirm still sends it.
  shop.rules = [{ id: "r2", text: "Wait for the owner over $50.", when: "do", then: "wait" }];
  const mw = await card("Pay the roofer");
  const s1 = await call(jobs, S, { action: "ship", id: mw, amount: 400 });
  const mwCards = mine().length;
  const s2 = await call(jobs, S, { action: "ship", id: mw, amount: 400, confirm: true });
  check("staffHeld", s1.statusCode === 409 && s2.statusCode === 403 && stored(mw).status === "held" && mine().length === mwCards && !stored(mw).dispatch, "a staff Yes on a money-wait card is held, and a staff confirm is 403: still held, no next card, nothing sent (" + s1.statusCode + ", " + s2.statusCode + " " + stored(mw).status + ")");
  // A reply on a held card is not a reply on a stopped card.
  const mr = await card("Pay the glazier");
  await call(jobs, H, { action: "ship", id: mr, amount: 400 });
  const hr = await call(jobs, S, { action: "reply", id: mr, text: "the invoice is attached" });
  const hro = await call(jobs, H, { action: "reply", id: mr, text: "ok, looking" });
  check("heldReply", hr.statusCode === 200 && hr.body && hr.body.ok === true && hro.statusCode === 200 && stored(mr).status === "held", "a staff and an owner reply on a held card still work: 200, still held (" + hr.statusCode + ", " + hro.statusCode + " " + stored(mr).status + ")");
  const o1Cards = mine().length;
  const o1 = await call(jobs, H, { action: "ship", id: mw, amount: 400, confirm: true });
  check("staffHeld", o1.statusCode === 200 && stored(mw).status === "out" && mine().length === o1Cards, "then the owner's confirm sends it ($50 wait rule only, so no next card) (" + o1.statusCode + " " + stored(mw).status + ")");
  shop.rules = [{ id: "r1", text: "Draft the next step.", when: "do", then: "draft" }];

  // ---- Collect HOLD, no new words ----
  check("collect", JSON.stringify(lib.mem.money) === money0 && lib.mem.money.length === 0, "no money row written by any Yes, reply or refusal");
  check("collect", mine().every(function (j) { return j.charged !== true; }), "no card is charged");
  const jobsSrc = fs.readFileSync(path.join(root, "api/jobs.js"), "utf8");
  const termSrc = fs.readFileSync(path.join(root, "terminals.js"), "utf8");
  check("words", termSrc.indexOf('var STAYS = "' + STAYS + '";') >= 0 && jobsSrc.indexOf('const STAYS = "' + STAYS + '";') >= 0 && jobsSrc.split(STAYS).length === 2, "api/jobs.js carries the desk's STAYS words once, same as terminals.js");
  const page = function (f) { return fs.readFileSync(path.join(root, f), "utf8"); };
  check("banner", page("desk-talk-say.js").indexOf('(out.data && out.data.error) || "' + SAY_LINE + '"') >= 0 && page("desk-queue.js").indexOf('(out.data && out.data.error) || "' + DONE_LINE + '"') >= 0 && page("desk-queue.js").indexOf('(out.data && out.data.error) || "' + BOUNCE_LINE + '"') >= 0 && page("desk-handoff.js").indexOf('(out.data && out.data.error) || "' + BRING_LINE + '"') >= 0, "the desk pages still put out.data.error, else their own line, in the banner (Say, Done off desk, Needs a hand)");
  check("banner", ["desk-talk-say.js", "desk-queue.js", "desk-handoff.js", "desk-card.js"].every(function (f) { return page(f).indexOf(STAYS) < 0; }), "the stopped words are in none of the desk pages that fill the banner");
  check("sameName", /out\.status === 409\) banner\.textContent = SAME_NAME/.test(page("desk-handoff.js")) && /out\.status === 409\) \{ if \(banner\) banner\.textContent = "Two people share that name/.test(page("desk-queue.js")), "the same-name lines on the desk pages still read a 409, which Needs a hand on a stopped card no longer answers (423)");
  check("src", fs.readdirSync(path.join(root, "api")).filter(function (f) { return /\.js$/.test(f) && f[0] !== "_"; }).length <= 13, "no new api/*.js file (at most 13 functions)");
}

// ---- Mutants: each is one edit to api/jobs.js ----
const J = "api/jobs.js";
const REPLY_GUARD = '      if (job.status === "killed" || job.status === "shipped") return res.status(409).json({ ok: false, code: "stopped", job });\n';
const SHIP_KILLED = '      if (!actorBlocked(person) && stopped(job)) return res.status(409).json({ ok: false, error: STAYS, job });\n';
const GUARD = '      if (stopped(job)) return res.status(409).json({ ok: false, error: STAYS, job });\n';
const DONE_GUARD = '      if (stopped(job)) return res.status(409).json({ ok: false, code: "stopped", job });\n';
const HAND_GUARD = '      if (stopped(job)) return res.status(423).json({ ok: false, code: "stopped", job });\n';
const TAP_DONE = '"Desk AIs never Yes. A person taps Done.", never: ais.NEVER.slice(), job });\n';
const HAND_AT = '    if (action === "hand") {\n';
const DONE_AT = '    if (action === "done") {\n      if (actorBlocked(person)) return res.status(403).json({ ok: false, error: ' + TAP_DONE;
const CARRY_AT = '    if (action === "carry") {\n      if (actorBlocked(person)) return res.status(403).json({ ok: false, error: ' + TAP_DONE;
const AFTER_MERGE = '      if (!(await faceMerge(res, job, body, person, face))) return;\n' + GUARD;
const RECHECK = '      if (GOING.has(job) || job.status === "shipped" || job.status === "out") return res.status(200).json({ ok: true, job, awaiting: job.status === "out" ? "writeback" : undefined });\n';
const CLAIM = '      GOING.add(job);\n';
const KILL_MARK = '      if (body.confirm && (face.none || face.ignore)) STOPPING.add(job);\n';
const STAFF_HELD = '      if ((stopHit || waitHit) && shop && !isOwner(person)) {\n';
const SHIP_ONCE = '      if (!actorBlocked(person) && (job.status === "shipped" || job.status === "out")) return res.status(200).json({ ok: true, job, awaiting: job.status === "out" ? "writeback" : undefined });\n';
const MUTS = [
  { name: "guard 1 dropped: a reply re-opens a killed or finished card", groups: ["replyKilled", "replyKilledStatus", "replyDone", "replyDoneStatus", "yesKilled", "yesOnceDone", "staffKilled"], file: J, from: REPLY_GUARD, to: "" },
  { name: "guard 1 dropped for finished cards only", groups: ["replyDone", "replyDoneStatus", "yesOnceDone"], file: J, from: REPLY_GUARD, to: '      if (job.status === "killed") return res.status(409).json({ ok: false, code: \"stopped\", job });\n' },
  { name: "guard 1 dropped for killed cards only", groups: ["replyKilled", "replyKilledStatus", "yesKilled", "staffKilled"], file: J, from: REPLY_GUARD, to: '      if (job.status === "shipped") return res.status(409).json({ ok: false, code: \"stopped\", job });\n' },
  { name: "guard 2 dropped: a repeat Yes makes more next cards", groups: ["yesOnce", "yesOnceDone"], file: J, from: SHIP_ONCE, to: "" },
  { name: "guard 2 only for finished cards (a card that is out can be Yes'd again)", groups: ["yesOnce"], file: J, from: SHIP_ONCE, to: '      if (!actorBlocked(person) && job.status === "shipped") return res.status(200).json({ ok: true, job });\n' },
  { name: "guard 2 only for cards that are out (a finished card can be Yes'd again)", groups: ["yesOnceDone"], file: J, from: SHIP_ONCE, to: '      if (!actorBlocked(person) && job.status === "out") return res.status(200).json({ ok: true, job, awaiting: "writeback" });\n' },
  { name: "Yes on a killed card is not refused", groups: ["yesKilled", "handKilled", "staffKilled"], file: J, from: SHIP_KILLED, to: "" },
  { name: "reply refusal answers 400", groups: ["code", "staffKilled"], file: J, from: REPLY_GUARD, to: REPLY_GUARD.replace("status(409)", "status(400)") },
  { name: "Yes refusal answers 403", groups: ["code", "handKilled", "raceKill", "staffKilled"], file: J, from: SHIP_KILLED, to: SHIP_KILLED.replace("status(409)", "status(403)") },
  { name: "reply refusal answers 200", groups: ["replyKilled", "replyDone", "staffKilled"], file: J, from: REPLY_GUARD, to: REPLY_GUARD.replace("status(409)", "status(200)") },
  { name: "refusal words changed", groups: ["words", "code", "raceKill", "staffKilled"], file: J, from: 'const STAYS = "A stopped job stays stopped.";', to: 'const STAYS = "A stopped job stays stopped!";' },
  { name: "refusal words reworded (new copy)", groups: ["words", "code", "raceKill", "staffKilled"], file: J, from: 'const STAYS = "A stopped job stays stopped.";', to: 'const STAYS = "This card is closed.";' },
  { name: "over-block: a reply on a waiting card is refused too", groups: ["liveReply"], file: J, from: REPLY_GUARD, to: REPLY_GUARD.replace('job.status === "shipped")', 'job.status === "shipped" || job.status === "waiting")') },
  { name: "over-block: a reply on a card that is out is refused too", groups: ["liveReply"], file: J, from: REPLY_GUARD, to: REPLY_GUARD.replace('job.status === "shipped")', 'job.status === "shipped" || job.status === "out")') },
  { name: "over-block: the first Yes on a waiting card is treated as a repeat", groups: ["liveYes", "heldYes", "liveReply", "yesOnce", "heldReply", "raceKill", "raceYes", "raceYesHook", "staffHeld", "hookRetry"], file: J, from: SHIP_ONCE, to: SHIP_ONCE.replace('job.status === "out"))', 'job.status === "out" || job.status === "waiting"))') },
  { name: "over-broad guard 2: a held card's Yes is treated as a repeat", groups: ["heldYes", "yesOnce", "staffHeld"], file: J, from: SHIP_ONCE, to: SHIP_ONCE.replace('job.status === "out"))', 'job.status === "out" || job.status === "held"))') },
  { name: "over-broad guard 2: any card that is not waiting is treated as a repeat", groups: ["heldYes", "yesOnce", "staffHeld", "yesAfterHand"], file: J, from: SHIP_ONCE, to: SHIP_ONCE.replace('(job.status === "shipped" || job.status === "out")', 'job.status !== "waiting"') },
  { name: "repeat Yes answers ok false", groups: ["yesOnce", "yesOnceDone"], file: J, from: SHIP_ONCE, to: SHIP_ONCE.replace("ok: true", "ok: false") },
  // Round 2.
  { name: "hand guard dropped: any seat's Needs a hand walks a Kill back", groups: ["handKilled"], file: J, from: HAND_AT + HAND_GUARD, to: HAND_AT },
  { name: "hand refusal answers 200", groups: ["handKilled"], file: J, from: HAND_AT + HAND_GUARD, to: HAND_AT + HAND_GUARD.replace("status(423)", "status(200)").replace("ok: false", "ok: true") },
  { name: "Done guard dropped: Done overwrites a Kill", groups: ["doneKilled"], file: J, from: DONE_AT + DONE_GUARD, to: DONE_AT },
  { name: "Carry guard dropped: Carry overwrites a Kill", groups: ["carryKilled"], file: J, from: CARRY_AT + GUARD, to: CARRY_AT },
  { name: "over-block: Needs a hand on a card that is out is refused", groups: ["liveHand", "yesAfterHand"], file: J, from: HAND_AT + HAND_GUARD, to: HAND_AT + HAND_GUARD.replace("stopped(job)", "stopped(job) || job.status === \"out\"") },
  { name: "over-block: Done on a card that needs a hand is refused", groups: ["liveHand"], file: J, from: DONE_AT + DONE_GUARD, to: DONE_AT + DONE_GUARD.replace("stopped(job)", "stopped(job) || job.status === \"exception\"") },
  { name: "over-block: Carry on a live card is refused", groups: ["liveHand"], file: J, from: CARRY_AT + GUARD, to: CARRY_AT + GUARD.replace("stopped(job)", "stopped(job) || job.status !== \"killed\"") },
  { name: "no Kill re-check after the Yes awaits: a Yes in flight beats a Kill", groups: ["raceKill"], file: J, from: AFTER_MERGE, to: '      if (!(await faceMerge(res, job, body, person, face))) return;\n' },
  { name: "Kill on its way not marked: a Yes in flight beats a Kill", groups: ["raceKill"], file: J, from: KILL_MARK, to: "" },
  { name: "no repeat re-check after the Yes awaits: taps at once make one card each", groups: ["raceYes", "raceYesHook"], file: J, from: RECHECK, to: "" },
  { name: "re-check skips a Yes in flight: taps at once through a hook send twice", groups: ["raceYesHook"], file: J, from: RECHECK, to: RECHECK.replace("GOING.has(job) || ", "") },
  { name: "Yes in flight not claimed: taps at once through a hook send twice", groups: ["raceYesHook"], file: J, from: CLAIM, to: "" },
  { name: "Yes in flight never released: a card that needs a hand again can't be sent", groups: ["yesAfterHand"], file: J, from: '      GOING.delete(job);\n      if (!pipeWroteBack(job.dispatch)) {\n', to: '      if (!pipeWroteBack(job.dispatch)) {\n' },
  { name: "Yes in flight not released when the hook send throws", groups: ["hookRetry"], file: J, from: '.catch((e) => { GOING.delete(job); throw e; });', to: ';' },
  { name: "Kill guard owner-only: a staff reply or Yes walks a Kill back (P14/P15)", groups: ["staffKilled"], file: J, from: REPLY_GUARD + "", to: REPLY_GUARD.replace('if (job.status === "killed"', 'if (isOwner(person) && job.status === "killed"').replace('|| job.status === "shipped")', '|| isOwner(person) && job.status === "shipped")') , also: [SHIP_KILLED, SHIP_KILLED.replace("!actorBlocked(person) && stopped(job)", "isOwner(person) && stopped(job)")] },
  { name: "a staff confirm sends a money-wait card (P09/P17)", groups: ["staffHeld"], file: J, from: STAFF_HELD, to: '      if ((stopHit || waitHit) && shop && false) {\n' },
  // Option A+B: the banner paths carry a code and no words; Needs a hand is 423.
  { name: "reply refusal puts the words back (the banner shows them)", groups: ["banner", "noError", "staffKilled"], file: J, from: REPLY_GUARD, to: REPLY_GUARD.replace('code: "stopped"', 'error: STAYS, code: "stopped"') },
  { name: "Done refusal puts the words back (the banner shows them)", groups: ["noError", "banner"], file: J, from: DONE_AT + DONE_GUARD, to: DONE_AT + DONE_GUARD.replace('code: "stopped"', 'error: STAYS, code: "stopped"') },
  { name: "Needs a hand refusal puts the words back (the banner shows them)", groups: ["noError", "banner"], file: J, from: HAND_AT + HAND_GUARD, to: HAND_AT + HAND_GUARD.replace('code: "stopped"', 'error: STAYS, code: "stopped"') },
  { name: "reply refusal drops the code", groups: ["codeStopped", "staffKilled"], file: J, from: REPLY_GUARD, to: REPLY_GUARD.replace(' code: "stopped",', '') },
  { name: "Done refusal drops the code", groups: ["codeStopped"], file: J, from: DONE_AT + DONE_GUARD, to: DONE_AT + DONE_GUARD.replace(' code: "stopped",', '') },
  { name: "Needs a hand refusal drops the code", groups: ["codeStopped"], file: J, from: HAND_AT + HAND_GUARD, to: HAND_AT + HAND_GUARD.replace(' code: "stopped",', '') },
  { name: "Needs a hand refusal goes back to 409 (meets the same-name lines)", groups: ["handStatus"], file: J, from: HAND_AT + HAND_GUARD, to: HAND_AT + HAND_GUARD.replace("status(423)", "status(409)") },
  { name: "over-block: a reply on a held card is refused (P19)", groups: ["heldReply"], file: J, from: REPLY_GUARD, to: REPLY_GUARD.replace('job.status === "shipped")', 'job.status === "shipped" || job.status === "held")') }
];

function applyMutant(dir, m) {
  const full = path.join(dir, m.file);
  const src = fs.readFileSync(full, "utf8");
  if (src.indexOf(m.from) < 0) return "anchor missing: " + m.name;
  if (src.indexOf(m.from) !== src.lastIndexOf(m.from)) return "anchor not unique: " + m.name;
  if (m.from === m.to) return "mutant changes nothing: " + m.name;
  let out = src.split(m.from).join(m.to);
  if (m.also) {
    if (out.indexOf(m.also[0]) < 0 || out.indexOf(m.also[0]) !== out.lastIndexOf(m.also[0])) return "second anchor missing or not unique: " + m.name;
    out = out.split(m.also[0]).join(m.also[1]);
  }
  fs.writeFileSync(full, out);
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
  ["terminals.js", "desk-talk-say.js", "desk-queue.js", "desk-handoff.js", "desk-card.js"].forEach(function (f) { fs.copyFileSync(path.join(root, f), path.join(dir, f)); });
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
