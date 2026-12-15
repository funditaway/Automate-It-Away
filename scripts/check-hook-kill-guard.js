#!/usr/bin/env node
require("./_env-guard");
// A connected service (POST /api/hook) never changes a card a person killed.
// A person's Kill (jobs.js) sets status killed and writes a "kill" flow row. On such a card
// every pipe path (stop, hand, done, do, update, a repeat stop) answers 409 with the error
// code only, {"ok":false,"error":"killed"}, and writes nothing: no save, no log, no talk,
// no flow row, no fetch, and the stored card and store file are byte-identical.
// A card that is not person-killed behaves as before.
// Usage: node scripts/check-hook-kill-guard.js
//        node scripts/check-hook-kill-guard.js --behavior   (skip mutants)
//        node scripts/check-hook-kill-guard.js --behavior --drop=a,b   (turn assert groups off)
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const BEHAVIOR = process.argv.indexOf("--behavior") >= 0;
const DROP = (process.argv.find((a) => a.indexOf("--drop=") === 0) || "").slice(7);
const root = path.join(__dirname, "..");
const hookPath = path.join(root, "api/hook.js");
const store = path.join(os.tmpdir(), "aia-hook-kill-guard-" + Date.now() + "-" + process.pid + ".json");
process.env.AIA_STORE_PATH = store;
Object.keys(process.env).forEach(function (k) {
  if (/BLOB|VERCEL|XAI|GROK|OPENAI|ANTHROPIC/.test(k)) delete process.env[k];
});
delete global.__aia;
delete global.__aiaHydrate;

const fetches = [];
global.fetch = async function (url) {
  fetches.push(String(url));
  return { status: 200, ok: true, json: async () => ({}), text: async () => "" };
};

const REFUSAL = '{"error":"killed","ok":false}';
const SECRET = "SECRET_PIPE_REASON_7c1e";
const GUARD = "if (killedByPerson(job)) return refuseKilled(res);";

let failed = 0;
function fail(msg) { failed += 1; console.error("FAIL " + msg); }
function pass(msg) { console.log("ok  " + msg); }
function on(group) { return !DROP || DROP.split(",").indexOf(group) < 0; }
function check(group, cond, msg) {
  if (!on(group)) return;
  if (cond) pass(msg);
  else fail(msg);
}

function mockRes() {
  return {
    headers: {}, statusCode: 200, body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    send(b) { this.body = b; return this; },
    end(b) { if (b !== undefined && this.body == null) this.body = b; return this; }
  };
}
async function call(handler, method, headers, body, query, url) {
  const res = mockRes();
  await handler({ method: method, headers: headers || {}, body: body || {}, query: query || {}, url: url || "/api/hook" }, res);
  return res;
}
function read(rel) { return fs.readFileSync(path.join(root, rel), "utf8"); }
function sorted(o) {
  if (Array.isArray(o)) return o.map(sorted);
  if (o && typeof o === "object") {
    const out = {};
    Object.keys(o).sort().forEach(function (k) { out[k] = sorted(o[k]); });
    return out;
  }
  return o;
}
function bodyOf(res) { return JSON.stringify(sorted(res.body)); }

async function behavior() {
  const hookSrc = read("api/hook.js");
  const jobsSrc = read("api/jobs.js");

  // ---- Source shape ----
  check("src", /function killedByPerson\(job\) \{\n  return !!job && job\.status === "killed" && \(job\.flow \|\| \[\]\)\.some\(\(f\) => f && f\.step === "kill"\);\n\}/.test(hookSrc),
    "hook.js marks a person-killed card as status killed plus a kill flow row");
  check("src", hookSrc.indexOf('res.status(409).json({ ok: false, error: "killed" })') >= 0,
    "hook.js refuses with 409 and the code killed only");
  check("src", hookSrc.split(GUARD).length - 1 === 4, "hook.js has the guard on exactly four paths (stop, hand, done, update/do)");
  const kill = hookSrc.split('if (event === "kill") {')[1].split('if (event === "hand") {')[0];
  const hand = hookSrc.split('if (event === "hand") {')[1].split('if (event === "done") {')[0];
  const done = hookSrc.split('if (event === "done") {')[1];
  const upd = hookSrc.split(GUARD).pop();
  check("src", kill.replace(/^\s+/, "").indexOf(GUARD) === 0,
    "the stop path checks the guard before it changes the card");
  check("src", hand.replace(/^\s+/, "").indexOf(GUARD) === 0, "the hand path checks the guard before it changes the card");
  check("src", done.replace(/^\s+/, "").indexOf(GUARD) === 0, "the done path checks the guard before it changes the card");
  check("src", upd.replace(/^\s+/, "").indexOf("job.notes = ") === 0,
    "the update and do path check the guard before job.notes changes");
  check("src", !/markFlow\(\s*job\s*,\s*["']kill["']/.test(hookSrc) && !/step:\s*["']kill["']/.test(hookSrc),
    "hook.js never writes a kill flow row, so a pipe stop is not a person Kill");
  check("src", hookSrc.indexOf("fetch(") < 0, "hook.js makes no outbound fetch");
  check("src", jobsSrc.indexOf('markFlow(job, "kill")') >= 0 && /job\.status = "killed";\n\s*markFlow\(job, "kill"\)/.test(jobsSrc),
    "jobs.js still marks a person Kill as status killed plus a kill flow row");

  const auth = require(path.join(root, "api/auth"));
  const lib = require(path.join(root, "api/_lib"));
  // Count saves and log rows before any handler loads (handlers take them at require time).
  const counts = { saves: 0, logs: 0 };
  const realSave = lib.save;
  lib.save = async function () { counts.saves += 1; return realSave.apply(this, arguments); };
  const realLog = lib.log;
  lib.log = function () { counts.logs += 1; return realLog.apply(this, arguments); };
  const hook = require(path.join(root, "api/hook"));
  const jobs = require(path.join(root, "api/jobs"));
  await lib.ready();

  const slug = "kill-guard-desk";
  const pin = "4821";
  const opened = await call(auth, "POST", { "x-workspace": slug }, { action: "open", slug: slug, biz: "Guard Desk", name: "James", pin: pin }, {}, "/api/auth");
  if (opened.statusCode !== 201) { fail("could not open a desk, got " + opened.statusCode + " " + JSON.stringify(opened.body)); return; }
  const owner = { "x-workspace": slug, "x-pin": pin };
  const noSeat = { "x-workspace": slug };

  function seed(id, extra) {
    const job = Object.assign({
      id: id, workspace: slug, title: "Guard card " + id, notes: "A queued card.", status: "waiting", step: "Qualify",
      createdAt: "2026-11-01T10:00:00.000Z", from: "drop", amount: 0, thread: [], flow: [], log: ["Queued"], charged: false
    }, extra || {});
    lib.mem.jobs.unshift(job);
    return job;
  }
  function stored(id) { return lib.mem.jobs.find((j) => j && j.id === id); }
  async function personKill(id, reason) {
    const r = await call(jobs, "POST", owner, { action: "kill", id: id, confirm: true, killReason: reason || "Owner said no" }, {}, "/api/jobs");
    return r;
  }
  async function killedJob(id, extra) {
    seed(id, extra);
    const r = await personKill(id);
    const j = stored(id);
    check("setup", r.statusCode === 200 && j && j.status === "killed" && (j.flow || []).some((f) => f && f.step === "kill"),
      id + " is killed by a person (status killed + kill flow row), got " + r.statusCode);
    return j;
  }
  function state(id) {
    const j = stored(id);
    return {
      saves: counts.saves, logs: counts.logs, fetches: fetches.length,
      mem: JSON.stringify({ jobs: lib.mem.jobs, money: lib.mem.money, inbox: lib.mem.inbox, audit: lib.mem.audit, files: lib.mem.files }),
      file: fs.existsSync(store) ? fs.readFileSync(store, "utf8") : "",
      job: JSON.stringify(j)
    };
  }
  // One pipe request on a person-killed card: refused with the exact code, and nothing written.
  async function refused(group, label, headers, body, id) {
    const before = state(id);
    const r = await call(hook, "POST", headers, body);
    const after = state(id);
    check(group, !!(r.body && r.body.ok === false), label + " is refused (ok false), got " + r.statusCode + " " + JSON.stringify(r.body));
    check("code", r.statusCode === 409, label + " answers exactly 409, got " + r.statusCode);
    check("body", bodyOf(r) === REFUSAL, label + " body is exactly " + REFUSAL + ", got " + bodyOf(r));
    check("writes", after.saves === before.saves, label + " makes no save");
    check("writes", after.logs === before.logs, label + " writes no log row");
    check("writes", after.fetches === before.fetches, label + " makes no outbound fetch");
    check("writes", after.job === before.job, label + " leaves the stored card byte-identical (no talk, no flow row, no status)");
    check("writes", after.mem === before.mem, label + " leaves jobs, money, inbox, audit and files byte-identical");
    check("writes", after.file === before.file, label + " leaves the store file byte-identical");
    return r;
  }

  // ---- Killed by a person: every path ----
  // One person-killed card per path, so a path that wrongly lets a request through cannot hide
  // another path's refusal behind a card it already changed.
  const killedIds = [];
  async function fresh(name, extra) {
    const j = await killedJob("job_kg_" + name, extra);
    killedIds.push(j.id);
    return j.id;
  }
  let id = await fresh("stop");
  await refused("stop", "stop on a person-killed card", noSeat, { event: "kill", id: id, reason: SECRET, who: "attacker" }, id);
  id = await fresh("hand");
  await refused("hand", "needs a hand on a person-killed card", noSeat, { event: "needs a hand", id: id, notes: SECRET }, id);
  await refused("hand", "hand (words: reopen)", noSeat, { event: "reopen", id: id }, id);
  await refused("hand", "hand (words: retry)", noSeat, { action: "retry", id: id }, id);
  id = await fresh("done");
  await refused("done", "done on a person-killed card", noSeat, { event: "done", id: id, notes: SECRET }, id);
  await refused("done", "done (words: completed)", noSeat, { event: "completed", id: id }, id);
  await refused("done", "done (words: shipped)", noSeat, { status: "shipped", id: id }, id);
  id = await fresh("do", { externalId: "ext-kg-do" });
  await refused("do", "do on a person-killed card", noSeat, { event: "do", id: id, notes: SECRET }, id);
  await refused("do", "do found by externalId", noSeat, { event: "do", externalId: "ext-kg-do" }, id);
  id = await fresh("update", { externalId: "ext-kg-update" });
  await refused("update", "generic update on a person-killed card", noSeat, { event: "update", id: id, notes: SECRET, status: "in progress" }, id);
  await refused("update", "update with no event", noSeat, { id: id, notes: SECRET }, id);
  await refused("update", "update found by jobId", noSeat, { event: "update", jobId: id, notes: SECRET }, id);
  await refused("update", "update found by externalId", noSeat, { event: "update", externalId: "ext-kg-update", notes: SECRET }, id);
  // A first pipe stop, then the same stop again and again with other stop words.
  id = await fresh("repeat");
  const first = await refused("repeat", "first pipe stop on a fresh person-killed card", noSeat, { event: "kill", id: id, reason: SECRET }, id);
  const again = await refused("repeat", "repeat stop (same request again)", noSeat, { event: "kill", id: id, reason: SECRET }, id);
  check("repeat", bodyOf(first) === bodyOf(again), "the repeat stop answer equals the first answer");
  await refused("repeat", "repeat stop (words: failed)", noSeat, { status: "failed", id: id, reason: SECRET }, id);
  await refused("repeat", "repeat stop (words: cancel)", noSeat, { action: "cancel", id: id }, id);
  await refused("repeat", "repeat stop (words: stop)", noSeat, { event: "stop", jobId: id }, id);
  await refused("repeat", "third stop in a row", noSeat, { event: "kill", id: id }, id);
  // The same refusal for a caller with a seat: no card in the body.
  id = await fresh("seat");
  await refused("seat", "update with an owner seat", owner, { event: "update", id: id, notes: SECRET }, id);
  await refused("seat", "stop with an owner seat", owner, { event: "kill", id: id }, id);
  // Collect HOLD answers first, as before, and still writes nothing.
  id = await fresh("collect");
  {
    const before = state(id);
    const r = await call(hook, "POST", noSeat, { event: "paid", id: id });
    const after = state(id);
    check("collect", r.statusCode === 409 && r.body && r.body.hold === true && r.body.charged === false && r.body.error !== "killed",
      "a paid word on a person-killed card still gets the Collect HOLD reply, got " + r.statusCode + " " + JSON.stringify(r.body));
    check("collect", after.saves === before.saves && after.job === before.job && after.file === before.file, "the Collect HOLD reply writes nothing");
  }
  // A capture that names the killed card makes a new card as before and leaves the killed one alone.
  id = await fresh("capture");
  {
    const before = state(id);
    const n0 = lib.mem.jobs.length;
    const r = await call(hook, "POST", noSeat, { event: "capture", id: id, title: "A brand new card" });
    check("capture", r.statusCode === 201 && r.body && r.body.ok === true && r.body.id && r.body.id !== id,
      "a capture that names the killed card still opens a new card, got " + r.statusCode + " " + JSON.stringify(r.body));
    check("capture", lib.mem.jobs.length === n0 + 1 && JSON.stringify(stored(id)) === before.job, "the killed card is untouched by that capture");
  }
  killedIds.forEach(function (kid) {
    const j = stored(kid);
    check("final", j.status === "killed" && j.killReason === "Owner said no" && !JSON.stringify(j).includes(SECRET),
      kid + " is still killed with the owner's reason and none of the pipe text");
    check("final", (j.flow || []).length === 1 && j.flow[0].step === "kill", kid + " still has exactly one flow row, the person Kill");
  });

  // ---- Cards a person did not kill behave as before ----
  const a1 = seed("job_kg_alive_stop");
  let before = state(a1.id);
  let r = await call(hook, "POST", noSeat, { event: "kill", id: a1.id, reason: "Pipe says no" });
  check("alive", r.statusCode === 200 && bodyOf(r) === JSON.stringify(sorted({ ok: true, id: a1.id, status: "killed", event: "kill" })),
    "stop on a live card answers 200 with id, status killed, event kill, got " + r.statusCode + " " + bodyOf(r));
  check("alive", stored(a1.id).status === "killed" && stored(a1.id).killReason === "Pipe says no" && stored(a1.id).log.indexOf("Pipe stop") >= 0 && counts.saves === before.saves + 1,
    "stop on a live card kills it, keeps the pipe reason, logs Pipe stop, and saves once");
  check("alive", !(stored(a1.id).flow || []).some((f) => f && f.step === "kill"), "a pipe stop writes no person-Kill flow row");

  const a2 = seed("job_kg_alive_hand");
  before = state(a2.id);
  r = await call(hook, "POST", noSeat, { event: "needs a hand", id: a2.id, notes: "Needs a person" });
  check("alive", r.statusCode === 200 && r.body.event === "hand" && r.body.status === "exception" && stored(a2.id).waitingOn === "owner" && counts.saves === before.saves + 1,
    "a needs-a-hand on a live card answers 200, status exception, and saves once, got " + r.statusCode + " " + JSON.stringify(r.body));

  const a3 = seed("job_kg_alive_done");
  before = state(a3.id);
  r = await call(hook, "POST", noSeat, { event: "done", id: a3.id, notes: "All sent" });
  check("alive", r.statusCode === 200 && r.body.event === "done" && r.body.status === "shipped" && stored(a3.id).followNote === "All sent" && counts.saves === before.saves + 1,
    "done on a live card answers 200, status shipped, and saves once, got " + r.statusCode + " " + JSON.stringify(r.body));

  const a4 = seed("job_kg_alive_do");
  before = state(a4.id);
  r = await call(hook, "POST", noSeat, { event: "do", id: a4.id, notes: "On it" });
  check("alive", r.statusCode === 200 && r.body.event === "update" && r.body.status === "out" && stored(a4.id).awaiting === "writeback" && counts.saves === before.saves + 1,
    "do on a live card answers 200, status out, awaiting writeback, and saves once, got " + r.statusCode + " " + JSON.stringify(r.body));

  const a5 = seed("job_kg_alive_update");
  before = state(a5.id);
  r = await call(hook, "POST", noSeat, { event: "update", id: a5.id, notes: "Progress", status: "in progress" });
  check("alive", r.statusCode === 200 && r.body.event === "update" && r.body.status === "waiting" && stored(a5.id).pipeStatus === "in progress" && stored(a5.id).notes === "Progress" && counts.saves === before.saves + 1,
    "update on a live card answers 200, keeps the status, writes the note, and saves once, got " + r.statusCode + " " + JSON.stringify(r.body));

  // ---- A pipe-stopped card is not a person-killed card ----
  const p1 = seed("job_kg_pipe_stopped");
  await call(hook, "POST", noSeat, { event: "kill", id: p1.id, reason: "Pipe says no" });
  check("pipeKilled", stored(p1.id).status === "killed" && stored(p1.id).killReason === "Pipe says no", "the pipe-stopped card is killed with a killReason");
  before = state(p1.id);
  r = await call(hook, "POST", noSeat, { event: "update", id: p1.id, notes: "Late news" });
  check("pipeKilled", r.statusCode === 200 && r.body.ok === true && stored(p1.id).notes === "Late news" && counts.saves === before.saves + 1,
    "a pipe update on a pipe-stopped card still works as before, got " + r.statusCode + " " + JSON.stringify(r.body));
  r = await call(hook, "POST", noSeat, { event: "kill", id: p1.id, reason: "Again" });
  check("pipeKilled", r.statusCode === 200 && r.body.ok === true && stored(p1.id).killReason === "Again",
    "a repeat pipe stop on a pipe-stopped card still works as before, got " + r.statusCode + " " + JSON.stringify(r.body));

  // ---- A card a person killed and an older build reopened is alive again ----
  // A reply no longer reopens a killed card (jobs.js answers 409). A card an older build already reopened
  // is still stored with status waiting and its kill flow row, so that stored shape is seeded by hand.
  const v1 = await killedJob("job_kg_reopened");
  const rep = await call(jobs, "POST", owner, { action: "reply", id: v1.id, text: "Take it from here" }, {}, "/api/jobs");
  check("revived", rep.statusCode === 409 && stored(v1.id).status === "killed" && (stored(v1.id).flow || []).some((f) => f && f.step === "kill"),
    "an owner reply no longer reopens the killed card, it answers 409 and its kill flow row stays, got " + rep.statusCode + " status " + stored(v1.id).status);
  stored(v1.id).status = "waiting";
  before = state(v1.id);
  r = await call(hook, "POST", noSeat, { event: "update", id: v1.id, notes: "Back on" });
  check("revived", r.statusCode === 200 && r.body.ok === true && stored(v1.id).notes === "Back on",
    "a pipe update on a card an older build reopened works as before, got " + r.statusCode + " " + JSON.stringify(r.body));

  // ---- Nothing outside the budget ----
  check("final", fetches.length === 0, "no outbound fetch happened in any run");
  const syntax = spawnSync(process.execPath, ["--check", hookPath], { encoding: "utf8" });
  check("src", syntax.status === 0, "hook.js parses");
}

// ---- Mutants ----
const GUARD_KILL = 'if (event === "kill") {\n    ' + GUARD + "\n";
const GUARD_HAND = 'if (event === "hand") {\n    ' + GUARD + "\n";
const GUARD_DONE = 'if (event === "done") {\n    ' + GUARD + "\n";
const GUARD_UPD = "\n  " + GUARD + "\n  job.notes = body.notes || job.notes;";
const REFUSE = 'return res.status(409).json({ ok: false, error: "killed" });';
const KILLED = 'job.status === "killed" && (job.flow || []).some((f) => f && f.step === "kill")';
const ALL_PATHS = ["stop", "hand", "done", "do", "update", "repeat"];
const HOOK = "api/hook.js";
function m(name, groups, from, to) { return { name: name, groups: groups, file: HOOK, from: from, to: to }; }
function cnt(cond) { return "(globalThis.__kg = (globalThis.__kg || 0) + 1)" + cond; }

const MUTANTS = [
  // The guard removed, one path at a time.
  m("no guard on stop", ["stop", "repeat", "body", "code", "writes", "final", "seat"], GUARD_KILL, 'if (event === "kill") {\n'),
  m("no guard on hand", ["hand", "body", "code", "writes", "final"], GUARD_HAND, 'if (event === "hand") {\n'),
  m("no guard on done", ["done", "body", "code", "writes", "final"], GUARD_DONE, 'if (event === "done") {\n'),
  m("no guard on update and do", ["do", "update", "body", "code", "writes", "final", "seat"], GUARD_UPD, "\n  job.notes = body.notes || job.notes;"),
  m("guard skips the first stop only", ["stop", "body", "code", "writes", "final"], GUARD_KILL, 'if (event === "kill") {\n    if (killedByPerson(job) && ' + cnt(" > 1") + ") return refuseKilled(res);\n"),
  m("guard skips repeat stops only", ["repeat", "body", "code", "writes", "final", "seat"], GUARD_KILL, 'if (event === "kill") {\n    if (killedByPerson(job) && ' + cnt(" < 2") + ") return refuseKilled(res);\n"),
  m("guard skips do only", ["do", "body", "code", "writes", "final"], GUARD_UPD, '\n  if (killedByPerson(job) && String(body.event || "").toLowerCase() !== "do") return refuseKilled(res);\n  job.notes = body.notes || job.notes;'),
  m("guard skips plain update only", ["update", "body", "code", "writes", "final", "seat"], GUARD_UPD, '\n  if (killedByPerson(job) && String(body.event || "").toLowerCase() === "do") return refuseKilled(res);\n  job.notes = body.notes || job.notes;'),
  // A write on the refusal.
  m("save before the stop guard", ["writes", "alive"], GUARD_KILL, 'if (event === "kill") {\n    await save();\n    ' + GUARD + "\n"),
  m("save before the update guard", ["writes", "alive", "pipeKilled"], GUARD_UPD, "\n  await save();\n  " + GUARD + "\n  job.notes = body.notes || job.notes;"),
  m("log row on a refused hand", ["writes"], GUARD_HAND, 'if (event === "hand") {\n    if (killedByPerson(job)) log("Pipe", "Hand refused", "Stopped", workspace);\n    ' + GUARD + "\n"),
  m("talk line on a refused update", ["writes"], GUARD_UPD, "\n  if (killedByPerson(job)) addTalk(job, \"webhook\", \"refused\", \"note\", talk.extActor(\"webhook\"));\n  " + GUARD + "\n  job.notes = body.notes || job.notes;"),
  m("flow row on a refused done", ["writes", "final"], GUARD_DONE, 'if (event === "done") {\n    if (killedByPerson(job)) job.flow = (job.flow || []).concat([{ step: "pipe-refused", at: "x" }]);\n    ' + GUARD + "\n"),
  m("outbound fetch on a refused stop", ["writes", "final"], GUARD_KILL, 'if (event === "kill") {\n    if (killedByPerson(job)) { try { fetch("http://127.0.0.1:9/hook"); } catch (e) {} }\n    ' + GUARD + "\n"),
  m("inbox row on a refused done", ["writes"], GUARD_DONE, 'if (event === "done") {\n    if (killedByPerson(job)) mem.inbox.unshift({ id: "in_x", workspace, text: "x", from: "x", at: 1 });\n    ' + GUARD + "\n"),
  // The refusal itself.
  m("wrong status 400", ["code"], REFUSE, 'return res.status(400).json({ ok: false, error: "killed" });'),
  m("wrong status 403", ["code"], REFUSE, 'return res.status(403).json({ ok: false, error: "killed" });'),
  m("wrong status 200 with ok false", ["code"], REFUSE, 'return res.status(200).json({ ok: false, error: "killed" });'),
  m("extra body key event", ["body"], REFUSE, 'return res.status(409).json({ ok: false, error: "killed", event: "kill" });'),
  m("extra body key status", ["body"], REFUSE, 'return res.status(409).json({ ok: false, error: "killed", status: "killed" });'),
  m("a sentence instead of a code", ["body"], REFUSE, 'return res.status(409).json({ ok: false, error: "This card was killed by a person." });'),
  m("another code", ["body"], REFUSE, 'return res.status(409).json({ ok: false, error: "stopped" });'),
  m("no error code", ["body"], REFUSE, "return res.status(409).json({ ok: false });"),
  m("ok true on the refusal", ["body", "stop", "hand", "done", "do", "update", "repeat", "seat"], REFUSE, 'return res.status(409).json({ ok: true, error: "killed" });'),
  // The guard keyed on the wrong field.
  m("guard keyed on status alone", ["pipeKilled"], KILLED, 'job.status === "killed"'),
  m("guard keyed on the kill flow row alone", ["revived"], KILLED, '(job.flow || []).some((f) => f && f.step === "kill")'),
  m("guard keyed on killReason", ["pipeKilled", "revived"], KILLED, "!!job.killReason"),
  m("guard keyed on another flow step", ["stop", "hand", "done", "do", "update", "repeat", "body", "code", "writes", "final", "setup", "seat"], KILLED, 'job.status === "killed" && (job.flow || []).some((f) => f && f.step === "collect")'),
  m("guard keyed on a made-up field", ["stop", "hand", "done", "do", "update", "repeat", "body", "code", "writes", "final", "seat"], KILLED, "job.killedBy === \"person\""),
  m("guard fires on every card", ["alive", "pipeKilled", "revived", "capture"], KILLED, "true"),
  m("a pipe stop writes a person-Kill flow row", ["pipeKilled", "src", "alive"], '    job.log = (job.log || []).concat(["Pipe stop"]);', '    job.flow = (job.flow || []).concat([{ step: "kill", at: "x" }]);\n    job.log = (job.log || []).concat(["Pipe stop"]);')
];

function applyMutant(mu) {
  const full = path.join(root, mu.file);
  const src = fs.readFileSync(full, "utf8");
  if (src.indexOf(mu.from) < 0) return "anchor gone: " + mu.name;
  if (src.indexOf(mu.from) !== src.lastIndexOf(mu.from)) return "anchor not unique: " + mu.name;
  fs.writeFileSync(full, src.split(mu.from).join(mu.to));
  return "";
}
function runChild(args) {
  return spawnSync(process.execPath, [path.join(root, "scripts/check-hook-kill-guard.js")].concat(args), {
    cwd: root, encoding: "utf8", timeout: 180000,
    env: Object.assign({}, process.env, { AIA_STORE_PATH: path.join(os.tmpdir(), "aia-hkg-mut-" + Date.now() + "-" + Math.random().toString(16).slice(2) + ".json") })
  });
}

async function main() {
  if (BEHAVIOR || DROP) {
    await behavior();
    try { fs.rmSync(store, { force: true }); } catch (e) {}
    if (failed) process.exit(1);
    return;
  }
  await behavior();
  try { fs.rmSync(store, { force: true }); } catch (e) {}
  if (failed) {
    console.error("check-hook-kill-guard: behavior failed; not running mutants");
    process.exit(1);
  }

  const snap = read(HOOK);
  let caught = 0;
  let drops = 0;
  MUTANTS.forEach(function (mu) {
    fs.writeFileSync(hookPath, snap);
    const why = applyMutant(mu);
    if (why) { fail(why); return; }
    const hit = runChild(["--behavior"]);
    fs.writeFileSync(hookPath, snap);
    if (hit.status) { caught += 1; pass("mutant caught: " + mu.name); }
    else fail("mutant survived: " + mu.name);
  });
  // Drop proof: with the behavior asserts named for a mutant switched off (plus the source-shape
  // asserts, group src), that mutant survives. So the named asserts are what kill it, and nothing
  // else in the check is doing the work by accident.
  MUTANTS.forEach(function (mu) {
    fs.writeFileSync(hookPath, snap);
    const why = applyMutant(mu);
    if (why) { fail("drop " + why); return; }
    const off = mu.groups.concat(mu.groups.indexOf("src") < 0 ? ["src"] : []);
    const miss = runChild(["--behavior", "--drop=" + off.join(",")]);
    fs.writeFileSync(hookPath, snap);
    if (miss.status === 0) { drops += 1; pass("drop proof: with " + off.join("+") + " off, '" + mu.name + "' survives"); }
    else fail("drop proof: '" + mu.name + "' is still caught with " + off.join("+") + " off: " + ((miss.stderr || "").split("\n").filter(Boolean)[0] || "").slice(0, 160));
  });
  fs.writeFileSync(hookPath, snap);

  if (failed) {
    console.error("check-hook-kill-guard: " + failed + " failed, mutants " + caught + "/" + MUTANTS.length + ", drop proofs " + drops + "/" + MUTANTS.length);
    process.exit(1);
  }
  console.log("check-hook-kill-guard: mutants " + caught + "/" + MUTANTS.length + " caught, drop proofs " + drops + "/" + MUTANTS.length);
}

main().catch(function (e) {
  console.error("FAIL " + ((e && e.stack) || e));
  try { fs.rmSync(store, { force: true }); } catch (err) {}
  try { fs.writeFileSync(hookPath, fs.readFileSync(hookPath, "utf8")); } catch (err) {}
  process.exit(1);
});
