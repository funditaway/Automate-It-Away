#!/usr/bin/env node
require("./_env-guard");
// Pipe Stop is recorded on the card so the existing timeline can show it.
// A pipe stop is never labeled as a person Kill. Yes adds no talk line
// (accepted, refused 403, or refused 409). Old strings stay gone.
// Usage: node scripts/check-comms-stop-yes.js
//        node scripts/check-comms-stop-yes.js --behavior   (skip mutants)
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const { spawnSync } = require("child_process");

const BEHAVIOR = process.argv.indexOf("--behavior") >= 0;
const DROP = (process.argv.find((a) => a.indexOf("--drop=") === 0) || "").slice(7);
const root = path.join(__dirname, "..");
const hookPath = path.join(root, "api/hook.js");
const jobsPath = path.join(root, "api/jobs.js");
const store = path.join(os.tmpdir(), "aia-comms-stop-yes-" + Date.now() + "-" + process.pid + ".json");
process.env.AIA_STORE_PATH = store;
Object.keys(process.env).forEach(function (k) {
  if (/BLOB|VERCEL|XAI|GROK|OPENAI|ANTHROPIC/.test(k)) delete process.env[k];
});
delete global.__aia;
delete global.__aiaHydrate;

const HOOK_URL = "http://127.0.0.1:9/aia-comms-stop-yes-hook";
const fetches = [];
global.fetch = async function (url) {
  fetches.push(String(url));
  return { status: 200, ok: true, json: async () => ({}), text: async () => "" };
};

const PIPE_STOP_STEP = "pipe-stop";
const PIPE_STOP_ACTOR = "A connected service";
const PIPE_STOP_TALK = "A connected service stopped this. Nothing went out.";
const OLD_STOP_TALK = "The pipe stopped this";
const OLD_YES_TALK = "A person said Yes";
const PERSON_KILL = "Stopped by a person (Kill). Nothing went out.";
const SECRET = "SECRET_PIPE_REASON_9f3c";
const SECRET_OVERWRITE = "SECRET_PIPE_X <b>";
const OLD_PIPE = [PERSON_KILL, "Stopped by a person", "Stopped by a person (Kill)", OLD_STOP_TALK];
const OLD_GONE = [OLD_STOP_TALK, OLD_YES_TALK];

let failed = 0;
function fail(msg) {
  failed += 1;
  console.error("FAIL " + msg);
}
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
  await handler({
    method: method,
    headers: headers || {},
    body: body || {},
    query: query || {},
    url: url || "/api/hook"
  }, res);
  return res;
}

function read(rel) { return fs.readFileSync(path.join(root, rel), "utf8"); }
function snapOf(lib) {
  return JSON.stringify({
    jobs: lib.mem.jobs,
    money: lib.mem.money,
    inbox: lib.mem.inbox,
    audit: lib.mem.audit,
    files: lib.mem.files
  });
}
function countStep(job, step) {
  return (job.flow || []).filter((f) => f && f.step === step).length;
}
function countTalk(job, text) {
  return (job.thread || []).filter((t) => t && t.text === text).length;
}
function talkTexts(job) {
  return (job.thread || []).map((t) => t && t.text).filter(Boolean);
}
function loadTimeline() {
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
    return node;
  }
  const sandbox = {
    window: {},
    document: { createElement: el, getElementById: function () { return el("div"); } },
    Date: Date, Math: Math, String: String, Array: Array, isNaN: isNaN
  };
  vm.createContext(sandbox);
  vm.runInContext(read("card-timeline.js"), sandbox);
  return sandbox.window && sandbox.window.AIACardTimeline;
}

function wordingGone(text, olds, label, group) {
  const s = String(text || "");
  olds.forEach(function (old) {
    const hit = old === "collect"
      ? /\bcollect\b/i.test(s)
      : old === "money"
        ? /\bmoney\b/i.test(s)
        : s.toLowerCase().indexOf(old.toLowerCase()) >= 0;
    check(group, !hit, label + " does not contain old string " + JSON.stringify(old));
  });
}

function oldGone(text, group, label) {
  const s = String(text || "");
  OLD_GONE.forEach(function (old) {
    check(group, s.indexOf(old) < 0, label + " does not contain old string " + JSON.stringify(old));
  });
}

function visibleOf(T, job) {
  if (!T || !job || typeof T.events !== "function") return "";
  return T.events(job).map(function (e) { return (e.label || "") + "\n" + (e.quote || ""); }).join("\n");
}

function noVisiblePipe(T, job, group, label) {
  const s = visibleOf(T, job);
  check(group, !/\bpipe\b/i.test(s), label + " has no visible pipe in rendered talk/flow text");
}

async function behavior() {
  const hookSrc = read("api/hook.js");
  const jobsSrc = read("api/jobs.js");

  check("source", hookSrc.indexOf("const { qualifyJob, applyRules, markFlow } = require(\"./\_engine\");".replace("\\", "")) >= 0
    || hookSrc.indexOf('const { qualifyJob, applyRules, markFlow } = require("./_engine");') >= 0,
    "hook.js imports markFlow from _engine (held file untouched)");
  check("source", hookSrc.indexOf('const PIPE_STOP_TALK = "' + PIPE_STOP_TALK + '";') >= 0,
    "hook.js has the exact pipe-stop talk string");
  check("source", hookSrc.indexOf('const PIPE_STOP_ACTOR = "' + PIPE_STOP_ACTOR + '";') >= 0,
    "hook.js has the exact actor label A connected service");
  check("source", hookSrc.indexOf('const PIPE_STOP_STEP = "' + PIPE_STOP_STEP + '";') >= 0,
    "hook.js has the pipe-stop flow step");
  check("hookFlow", hookSrc.indexOf("if (!alreadyStopFlow) markFlow(job, PIPE_STOP_STEP);") >= 0,
    "hook kill writes the pipe-stop flow once");
  check("q20", hookSrc.indexOf("(f) => f && f.step === PIPE_STOP_STEP") >= 0,
    "stop-flow guard keys on step pipe-stop");
  check("hookTalk", /if \(!alreadyStopTalk\) addTalk\(job, [^,]+, PIPE_STOP_TALK/.test(hookSrc),
    "hook kill writes the fixed pipe talk once");
  check("q19", hookSrc.indexOf("(t) => t && t.text === PIPE_STOP_TALK") >= 0,
    "stop-talk once-guard keys on the exact new stop string");
  check("hookTalk", !/addTalk\([^)]*body\.(reason|killReason|who|notes|text)/.test(hookSrc.split("if (event === \"kill\")")[1].split("if (event === \"hand\")")[0] || ""),
    "hook kill addTalk does not use raw request reason, who, notes, or text");
  check("hookLabel", hookSrc.indexOf('markFlow(job, "kill")') < 0,
    "hook.js does not mark a pipe stop as flow step kill");
  check("hookReason", hookSrc.indexOf("const ownerKilled = (job.flow || []).some((f) => f && f.step === \"kill\");") >= 0
    && hookSrc.indexOf("if (!ownerKilled)") >= 0,
    "pipe stop does not overwrite killReason after an owner Kill");
  check("hookActor", hookSrc.indexOf("addTalk(job, PIPE_STOP_ACTOR,") >= 0 && hookSrc.indexOf("talk.extActor(PIPE_STOP_ACTOR)") >= 0,
    "pipe stop talk uses actor label A connected service");
  check("yesNoTalk", jobsSrc.indexOf("const YES_TALK") < 0 && jobsSrc.indexOf(OLD_YES_TALK) < 0,
    "jobs.js has no YES_TALK constant and no old Yes talk string");
  check("yesNoTalk", hookSrc.indexOf(OLD_YES_TALK) < 0,
    "hook.js has no old Yes talk string");
  check("source", jobsSrc.indexOf('markFlow(job, "collect")') >= 0,
    "Yes still writes markFlow collect");
  wordingGone(PIPE_STOP_TALK, OLD_PIPE.concat([SECRET, "Owner kill", "Pipe said stop"]), "pipe-stop wording", "hookTalk");
  oldGone(hookSrc, "hookTalk", "hook.js source");
  oldGone(jobsSrc, "yesNoTalk", "jobs.js source");

  const syntaxHook = spawnSync(process.execPath, ["--check", hookPath], { encoding: "utf8" });
  const syntaxJobs = spawnSync(process.execPath, ["--check", jobsPath], { encoding: "utf8" });
  if (syntaxHook.status !== 0) fail("hook.js must parse: " + (syntaxHook.stderr || ""));
  else pass("hook.js parses");
  if (syntaxJobs.status !== 0) fail("jobs.js must parse: " + (syntaxJobs.stderr || ""));
  else pass("jobs.js parses");

  const auth = require(path.join(root, "api/auth"));
  const hook = require(path.join(root, "api/hook"));
  const jobs = require(path.join(root, "api/jobs"));
  const lib = require(path.join(root, "api/_lib"));
  await lib.ready();

  const slug = "comms-stop-yes-desk";
  const pin = "4821";
  const opened = await call(auth, "POST", { "x-workspace": slug }, { action: "open", slug: slug, biz: "Comms Desk", name: "James", pin: pin }, {}, "/api/auth");
  if (opened.statusCode !== 201) {
    fail("could not open a desk, got " + opened.statusCode + " " + JSON.stringify(opened.body));
    return;
  }
  const owner = { "x-workspace": slug, "x-pin": pin };
  const token = opened.body && opened.body.session && opened.body.session.token;
  const helperJoin = await call(auth, "POST", { "x-workspace": slug }, { action: "join", name: "Sam", pin: "9191", kind: "helper" }, {}, "/api/auth");
  if (helperJoin.statusCode !== 202 || !helperJoin.body || !helperJoin.body.person) {
    fail("could not add a helper: " + JSON.stringify(helperJoin.body));
    return;
  }
  const approved = await call(auth, "POST", owner, { action: "approve", id: helperJoin.body.person.id }, {}, "/api/auth");
  if (approved.statusCode !== 200) fail("could not approve the helper, got " + approved.statusCode);

  const shop = lib.mem.workspaces.find((w) => w && w.slug === slug);
  shop.ais = (shop.ais || []).concat([{ id: "ai_comms_stop", name: "Lister", role: "Doer", does: "drafts listings" }]);
  // A desk AI seat, approved, so ship is refused as a Yes.
  shop.people.push({
    id: "p_ai_comms",
    name: "Lister",
    pin: lib.hashPin ? lib.hashPin("6161") : undefined,
    pinHash: null,
    kind: "agent",
    role: "agent",
    deskAi: true,
    status: "active",
    code: "6161"
  });
  // Some desks store the pin hashed via open/join; give the AI a usable pin by joining pattern.
  const aiPerson = shop.people.find((p) => p.id === "p_ai_comms");
  const ownerPerson = (shop.people || []).find((p) => p && (p.role === "owner" || p.kind === "owner"));
  if (ownerPerson && ownerPerson.pin && !aiPerson.pin) aiPerson.pin = ownerPerson.pin;
  // Use join-style pin if hashPin exists
  try {
    const cryptoPin = require("../api/_lib");
    if (typeof cryptoPin.hashPin === "function") aiPerson.pin = cryptoPin.hashPin("6161");
  } catch (e) {}

  lib.mem.connections.push({
    id: "c_comms_stop_yes",
    workspace: slug,
    provider: "webhook",
    label: "Zap",
    hook: HOOK_URL,
    live: true
  });

  function seed(id, extra) {
    const job = Object.assign({
      id: id,
      workspace: slug,
      title: "Comms card " + id,
      notes: "A queued card.",
      status: "waiting",
      step: "Qualify",
      createdAt: "2026-11-01T10:00:00.000Z",
      from: "drop",
      amount: 0,
      thread: [],
      flow: [],
      log: ["Queued"],
      charged: false
    }, extra || {});
    lib.mem.jobs.unshift(job);
    return job;
  }

  const T = loadTimeline();
  if (!T || typeof T.events !== "function") fail("card-timeline failed to load");
  else pass("card-timeline loaded");

  // ---- Pipe stop ----
  const stopId = "job_pipe_stop";
  seed(stopId);
  const jobsBefore = lib.mem.jobs.length;
  const moneyBefore = snapOf(lib);
  const f0 = fetches.length;
  const stopped = await call(hook, "POST", { "x-workspace": slug }, {
    event: "kill",
    id: stopId,
    reason: SECRET,
    who: "attacker-name",
    killReason: SECRET,
    notes: SECRET
  }, {}, "/api/hook");
  const storedStop = lib.mem.jobs.find((j) => j && j.id === stopId);
  check("hookStay", stopped.statusCode === 200, "pipe stop answers 200, got " + stopped.statusCode);
  check("hookStay", !!storedStop && lib.mem.jobs.length === jobsBefore, "pipe stop leaves the card in place");
  check("hookStay", storedStop && storedStop.status === "killed", "pipe stop marks the card Stopped");
  check("hookFlow", !storedStop || countStep(storedStop, PIPE_STOP_STEP) === 1, "pipe stop writes exactly one pipe-stop flow row");
  check("hookLabel", !storedStop || countStep(storedStop, "kill") === 0, "pipe stop is not a kill flow step");
  check("hookTalk", !storedStop || countTalk(storedStop, PIPE_STOP_TALK) === 1, "pipe stop writes exactly one fixed talk line");
  check("hookTalk", !storedStop || talkTexts(storedStop).every((t) => t.indexOf(SECRET) < 0 && t.indexOf("attacker-name") < 0),
    "pipe stop talk has no request reason, name, or secret");
  const stopFrom = storedStop && (storedStop.thread || []).filter((t) => t && t.text === PIPE_STOP_TALK);
  const stopActorRow = storedStop && (storedStop.thread || []).slice().reverse().find((t) => t && t.kind === "note");
  check("hookActor", !storedStop || (stopActorRow && stopActorRow.from === PIPE_STOP_ACTOR && stopActorRow.actorLabel === PIPE_STOP_ACTOR && stopActorRow.actorKind === "ext"),
    "pipe stop talk actor is A connected service (ext)");
  wordingGone((storedStop && talkTexts(storedStop).join("\n")) || "", OLD_PIPE.concat([SECRET]), "stored pipe talk", "hookTalk");
  oldGone((storedStop && (talkTexts(storedStop).join("\n") + "\n" + JSON.stringify(storedStop.thread || []))) || "", "hookTalk", "stored pipe-stop card");
  check("hookMoney", !storedStop || storedStop.charged !== true, "pipe stop does not charge the card");
  check("hookMoney", snapOf(lib).indexOf('"money":' + JSON.stringify(JSON.parse(moneyBefore).money)) >= 0 || JSON.stringify(lib.mem.money) === JSON.stringify(JSON.parse(moneyBefore).money),
    "pipe stop writes no money row");
  check("hookMoney", fetches.length === f0, "pipe stop sends nothing");
  if (T && storedStop) {
    const ev = T.events(storedStop);
    const labels = ev.map((e) => e.label);
    const quotes = ev.map((e) => e.quote);
    check("hookTalk", quotes.filter((q) => q === PIPE_STOP_TALK).length === 1, "timeline quotes the pipe-stop line once");
    check("hookActor", labels.filter((l) => l === PIPE_STOP_ACTOR + " added a note").length === 1, "timeline actor label is A connected service added a note");
    check("hookLabel", labels.every((l) => l !== PERSON_KILL && String(l).indexOf("Stopped by a person") < 0),
      "timeline does not label a pipe stop as a person Kill");
    wordingGone(labels.join("\n") + "\n" + quotes.join("\n"), OLD_PIPE, "timeline pipe-stop wording", "hookLabel");
    oldGone(labels.join("\n") + "\n" + quotes.join("\n"), "hookTalk", "timeline pipe-stop text");
    noVisiblePipe(T, storedStop, "hookActor", "a first pipe stop");
  }

  // Second pipe stop: still one flow/talk, still present, still killed, no un-kill.
  const again = await call(hook, "POST", { "x-workspace": slug }, {
    event: "kill",
    id: stopId,
    reason: "another " + SECRET,
    who: "second-who"
  }, {}, "/api/hook");
  const storedAgain = lib.mem.jobs.find((j) => j && j.id === stopId);
  check("hookStay", again.statusCode === 200 && !!storedAgain, "a second pipe stop still answers and keeps the card");
  check("hookStay", storedAgain && storedAgain.status === "killed", "a second pipe stop never un-kills");
  check("hookFlow", !storedAgain || countStep(storedAgain, PIPE_STOP_STEP) === 1, "a second pipe stop does not write another flow row");
  check("hookTalk", !storedAgain || countTalk(storedAgain, PIPE_STOP_TALK) === 1, "a second pipe stop does not write another talk line");
  check("hookTalk", !storedAgain || talkTexts(storedAgain).every((t) => t.indexOf(SECRET) < 0 && t.indexOf("second-who") < 0),
    "a second pipe stop still keeps secrets out of talk");
  check("hookStay", storedAgain && lib.mem.jobs.filter((j) => j && j.id === stopId).length === 1,
    "a second pipe stop never removes the card");

  // Q19: stop-talk once-guard keys on the exact new string, with other notes already on the card.
  const noteStopId = "job_stop_with_notes";
  const priorNotes = [
    { from: "James", text: "Already on the card.", at: "2026-11-01T10:00:00.000Z", kind: "note" },
    { from: "Sam", text: "A helper note.", at: "2026-11-01T10:01:00.000Z", kind: "note" }
  ];
  seed(noteStopId, { thread: priorNotes.slice() });
  const noteStopped = await call(hook, "POST", { "x-workspace": slug }, { event: "kill", id: noteStopId, reason: SECRET }, {}, "/api/hook");
  const storedNoteStop = lib.mem.jobs.find((j) => j && j.id === noteStopId);
  check("hookStay", noteStopped.statusCode === 200 && !!storedNoteStop, "pipe stop on a card with notes still answers, got " + noteStopped.statusCode);
  check("q19", !storedNoteStop || priorNotes.every((n) => talkTexts(storedNoteStop).indexOf(n.text) >= 0),
    "pipe stop keeps the notes that were already on the card");
  check("q19", !storedNoteStop || talkTexts(storedNoteStop).length === priorNotes.length + 1,
    "the once-guard did not skip the stop line just because other notes were present");
  oldGone((storedNoteStop && talkTexts(storedNoteStop).join("\n")) || "", "q19", "stop-with-notes talk");
  if (T && storedNoteStop) noVisiblePipe(T, storedNoteStop, "hookActor", "pipe stop on a card with notes");

  // Collect / paid / sold still 409, no write.
  // eventOf maps "collect" to "update"; HOLD is triggered by paid/sold words (unchanged).
  for (const evName of ["paid", "sold", "item sold"]) {
    const id = "job_hold_" + evName;
    seed(id, { status: "waiting", thread: [{ from: "James", text: "seed", at: "2026-11-01T10:00:00.000Z", kind: "note" }], flow: [] });
    const before = snapOf(lib);
    const f1 = fetches.length;
    const held = await call(hook, "POST", { "x-workspace": slug }, { event: evName, id: id, amount: 40, notes: "Paid." }, {}, "/api/hook");
    check("hookCollect", held.statusCode === 409 && held.body && held.body.hold === true && held.body.collect === "hold" && held.body.charged === false,
      evName + " answers Collect HOLD charged:false, got " + held.statusCode + " " + JSON.stringify(held.body));
    check("hookCollect", snapOf(lib) === before, evName + " writes nothing (store byte-identical)");
    check("hookCollect", fetches.length === f1, evName + " sends nothing");
  }

  // ---- Yes: adds no talk line, whether accepted, refused 403, or refused 409. ----
  const yesId = "job_yes_ok";
  seed(yesId);
  const moneyYes = JSON.stringify(lib.mem.money || []);
  const yesThreadBefore = JSON.stringify(talkTexts(lib.mem.jobs.find((j) => j.id === yesId)));
  const f2 = fetches.length;
  const shipped = await call(jobs, "POST", owner, { action: "ship", id: yesId, provider: "webhook", confirm: true, amount: 0 }, {}, "/api/jobs");
  const storedYes = lib.mem.jobs.find((j) => j && j.id === yesId);
  check("yesNoTalk", shipped.statusCode === 200 && storedYes && storedYes.status === "shipped",
    "owner Yes (write-back) ships, got " + shipped.statusCode + " " + (storedYes && storedYes.status));
  check("yesNoTalk", storedYes && countStep(storedYes, "collect") === 1, "Yes still writes markFlow collect");
  check("yesNoTalk", storedYes && JSON.stringify(talkTexts(storedYes)) === yesThreadBefore && talkTexts(storedYes).length === 0,
    "accepted Yes adds no talk line");
  oldGone((storedYes && talkTexts(storedYes).join("\n")) || "", "yesNoTalk", "stored accepted Yes talk");
  check("yesMoney", storedYes && storedYes.charged !== true, "Yes does not set charged");
  check("yesMoney", storedYes && storedYes.sent !== true, "Yes does not set sent");
  check("yesMoney", JSON.stringify(lib.mem.money || []) === moneyYes, "Yes writes no money row");
  check("yesMoney", fetches.slice(f2).every((u) => u === HOOK_URL), "Yes only fires the desk write-back hook, no other send");
  if (shipped.body) {
    check("yesMoney", shipped.body.charged !== true && storedYes.charged !== true, "Yes reply does not say charged:true");
    check("yesMoney", shipped.body.sent !== true, "Yes reply does not say sent:true");
  }
  if (T && storedYes) {
    const ev = T.events(storedYes);
    const quotes = ev.map((e) => e.quote);
    check("yesNoTalk", quotes.every((q) => q !== PIPE_STOP_TALK && String(q).indexOf(OLD_YES_TALK) < 0 && String(q).indexOf(OLD_STOP_TALK) < 0),
      "timeline quotes no Yes talk line and no old stop/Yes strings");
    oldGone(quotes.join("\n"), "yesNoTalk", "timeline accepted Yes");
  }

  // Q18: accepted Yes on a card that already has notes still adds no talk line.
  const yesNotedId = "job_yes_with_notes";
  const yesPrior = [
    { from: "James", text: "Already on the card.", at: "2026-11-01T10:00:00.000Z", kind: "note" }
  ];
  seed(yesNotedId, { thread: yesPrior.slice() });
  const notedBefore = JSON.stringify(talkTexts(lib.mem.jobs.find((j) => j.id === yesNotedId)));
  const shippedNoted = await call(jobs, "POST", owner, { action: "ship", id: yesNotedId, provider: "webhook", confirm: true, amount: 0 }, {}, "/api/jobs");
  const storedNoted = lib.mem.jobs.find((j) => j && j.id === yesNotedId);
  check("yesNoTalk", shippedNoted.statusCode === 200 && storedNoted && storedNoted.status === "shipped",
    "accepted Yes on a card with notes still ships, got " + shippedNoted.statusCode);
  check("yesNoTalk", storedNoted && JSON.stringify(talkTexts(storedNoted)) === notedBefore,
    "accepted Yes on a card with notes adds no talk line");
  oldGone((storedNoted && talkTexts(storedNoted).join("\n")) || "", "yesNoTalk", "accepted Yes with notes");

  // Repeat Yes: still no talk line.
  const shipped2 = await call(jobs, "POST", owner, { action: "ship", id: yesId, provider: "webhook", confirm: true, amount: 0 }, {}, "/api/jobs");
  const storedYes2 = lib.mem.jobs.find((j) => j && j.id === yesId);
  check("yesNoTalk", shipped2.statusCode === 200 && storedYes2 && JSON.stringify(talkTexts(storedYes2)) === yesThreadBefore,
    "a repeat Yes still adds no talk line");

  // Refused Yes: desk AI, stranger, helper-when-owner-required, 409 no-confirm — no new talk.
  const aiId = "job_yes_ai";
  seed(aiId);
  const aiBefore = snapOf(lib);
  const aiShip = await call(jobs, "POST", { "x-workspace": slug, "x-pin": "6161" }, { action: "ship", id: aiId, provider: "webhook", confirm: true, amount: 0 }, {}, "/api/jobs");
  const storedAi = lib.mem.jobs.find((j) => j && j.id === aiId);
  check("yesNoTalk", JSON.stringify(talkTexts(storedAi)) === JSON.stringify([]), "a desk-AI Yes writes no talk line");
  if (aiShip.statusCode === 403 || aiShip.statusCode === 404) {
    if (aiShip.statusCode === 403) check("yesNoTalk", snapOf(lib) === aiBefore, "a refused desk-AI Yes is byte-identical");
    else check("yesNoTalk", talkTexts(storedAi).length === 0 && storedAi.status !== "shipped", "an unseated desk-AI Yes does not ship or talk");
  } else {
    pass("desk-AI ship returned " + aiShip.statusCode + " (talk still absent: " + (talkTexts(storedAi).length === 0) + ")");
  }

  // Stranger (no seat): missing-desk reply, byte-identical, no talk.
  const strangerId = "job_yes_stranger";
  seed(strangerId);
  const strangerBefore = snapOf(lib);
  const stranger = await call(jobs, "POST", { "x-workspace": slug }, { action: "ship", id: strangerId, provider: "webhook", confirm: true, amount: 0 }, {}, "/api/jobs");
  const storedStranger = lib.mem.jobs.find((j) => j && j.id === strangerId);
  check("yesNoTalk", [401, 403, 404].indexOf(stranger.statusCode) >= 0, "a stranger Yes is refused, got " + stranger.statusCode);
  check("yesNoTalk", snapOf(lib) === strangerBefore, "a stranger Yes is byte-identical");
  check("yesNoTalk", storedStranger && talkTexts(storedStranger).length === 0, "a stranger Yes writes no talk");

  // Non-owner (helper) when an owner wait is on: 403, no Yes talk.
  const helpId = "job_yes_helper";
  seed(helpId, { amount: 40, thread: [{ from: "James", text: "Queued note.", at: "2026-11-01T10:00:00.000Z", kind: "note" }] });
  shop.rules = (shop.rules || []).concat([{ id: "r_wait_owner", text: "Wait for the owner on any payment over $1." }]);
  const helpBefore = JSON.stringify(talkTexts(lib.mem.jobs.find((j) => j.id === helpId)));
  const helpShip = await call(jobs, "POST", { "x-workspace": slug, "x-pin": "9191" }, { action: "ship", id: helpId, provider: "webhook", confirm: true, amount: 40 }, {}, "/api/jobs");
  const storedHelp = lib.mem.jobs.find((j) => j && j.id === helpId);
  check("yesNoTalk", helpShip.statusCode === 403 || (helpShip.statusCode !== 200 || (storedHelp && storedHelp.status !== "shipped")),
    "a non-owner Yes on an owner-wait card is refused, got " + helpShip.statusCode + " " + (storedHelp && storedHelp.status));
  check("yesNoTalk", storedHelp && JSON.stringify(talkTexts(storedHelp)) === helpBefore,
    "a refused 403 Yes writes no talk line");

  // Q05: refused Yes (owner, rule hit, no confirm -> 409 held) writes no talk line.
  const hold409Id = "job_yes_409";
  seed(hold409Id, { amount: 40, thread: [{ from: "James", text: "Queued note.", at: "2026-11-01T10:00:00.000Z", kind: "note" }] });
  const hold409Before = JSON.stringify(talkTexts(lib.mem.jobs.find((j) => j.id === hold409Id)));
  const snap409 = snapOf(lib);
  const hold409 = await call(jobs, "POST", owner, { action: "ship", id: hold409Id, provider: "webhook", amount: 40 }, {}, "/api/jobs");
  const stored409 = lib.mem.jobs.find((j) => j && j.id === hold409Id);
  check("yesNoTalk", hold409.statusCode === 409, "a no-confirm Yes on an owner-wait card is 409, got " + hold409.statusCode);
  check("yesNoTalk", stored409 && stored409.status !== "shipped", "a refused 409 Yes does not ship");
  check("yesNoTalk", stored409 && JSON.stringify(talkTexts(stored409)) === hold409Before,
    "a refused 409 Yes writes no talk line");
  oldGone((stored409 && talkTexts(stored409).join("\n")) || "", "yesNoTalk", "refused 409 Yes talk");

  // Out path (no write-back) keeps its existing line and does not gain a Yes collect talk.
  const outId = "job_yes_out";
  seed(outId);
  const connections = lib.mem.connections.filter((c) => c && c.id === "c_comms_stop_yes");
  connections.forEach((c) => { c.hook = ""; c.live = false; c.provider = "none"; });
  const outShip = await call(jobs, "POST", owner, { action: "ship", id: outId, confirm: true, amount: 0 }, {}, "/api/jobs");
  const storedOut = lib.mem.jobs.find((j) => j && j.id === outId);
  check("yesNoTalk", outShip.statusCode === 200 && storedOut && storedOut.status === "out",
    "Yes without write-back still goes out, got " + (storedOut && storedOut.status));
  check("yesNoTalk", storedOut && talkTexts(storedOut).indexOf(OLD_YES_TALK) < 0 && talkTexts(storedOut).indexOf(PIPE_STOP_TALK) < 0,
    "the out path does not write a collect Yes talk line");
  oldGone((storedOut && talkTexts(storedOut).filter((t) => t !== "Sent off the desk. Confirm when it is done.").join("\n")) || "", "yesNoTalk", "out path extra talk");
  connections.forEach((c) => { c.hook = HOOK_URL; c.live = true; c.provider = "webhook"; });

  // Q15: Yes after a pipe stop keeps the pipe-stop flow row and the stop talk line.
  // (Yes after Kill may un-kill and fire the webhook — same on main; out of scope this slice.)
  const stopThenYesId = "job_stop_then_yes";
  seed(stopThenYesId);
  const stopThen = await call(hook, "POST", { "x-workspace": slug }, { event: "kill", id: stopThenYesId, reason: SECRET }, {}, "/api/hook");
  const midStopYes = lib.mem.jobs.find((j) => j && j.id === stopThenYesId);
  const hadStopFlow = midStopYes && countStep(midStopYes, PIPE_STOP_STEP) === 1;
  const hadStopTalk = midStopYes && countTalk(midStopYes, PIPE_STOP_TALK) === 1;
  const yesAfterStop = await call(jobs, "POST", owner, { action: "ship", id: stopThenYesId, provider: "webhook", confirm: true, amount: 0 }, {}, "/api/jobs");
  const storedStopYes = lib.mem.jobs.find((j) => j && j.id === stopThenYesId);
  check("q15", !storedStopYes || yesAfterStop.statusCode, "Yes after a pipe stop still answers, got " + yesAfterStop.statusCode);
  check("q15", !hadStopFlow || !storedStopYes || countStep(storedStopYes, PIPE_STOP_STEP) === 1, "Yes after a pipe stop keeps the pipe-stop flow row");
  check("q15", !hadStopTalk || !storedStopYes || countTalk(storedStopYes, PIPE_STOP_TALK) === 1, "Yes after a pipe stop keeps the stop talk line");
  if (T && storedStopYes) noVisiblePipe(T, storedStopYes, "hookActor", "Yes after a pipe stop");

  // Q14 + killReason: pipe stop after an owner Kill keeps the person-Kill flow row and does not overwrite killReason.
  const killThenStopId = "job_kill_then_stop";
  seed(killThenStopId);
  const ownerKill = await call(jobs, "POST", owner, { action: "kill", id: killThenStopId, confirm: true, killReason: "Owner stop — keep this." }, {}, "/api/jobs");
  const midKill = lib.mem.jobs.find((j) => j && j.id === killThenStopId);
  check("q14", !midKill || (midKill.status === "killed" && countStep(midKill, "kill") === 1),
    "setup: owner Kill wrote the person-Kill flow row, got " + ownerKill.statusCode);
  check("hookReason", !midKill || midKill.killReason === "Owner stop — keep this.", "setup: owner killReason is in place");
  const pipeAfterKill = await call(hook, "POST", { "x-workspace": slug }, {
    event: "kill",
    id: killThenStopId,
    reason: SECRET_OVERWRITE,
    killReason: SECRET_OVERWRITE,
    who: "attacker-name"
  }, {}, "/api/hook");
  const storedKillStop = lib.mem.jobs.find((j) => j && j.id === killThenStopId);
  check("hookStay", pipeAfterKill.statusCode === 200 && !!storedKillStop, "pipe stop after an owner Kill answers, got " + pipeAfterKill.statusCode);
  check("hookStay", !storedKillStop || storedKillStop.status === "killed", "pipe stop after an owner Kill leaves the card Stopped");
  check("q14", !storedKillStop || countStep(storedKillStop, "kill") === 1, "pipe stop after an owner Kill keeps the person-Kill flow row");
  const plainStopWrote = storedStop && countStep(storedStop, PIPE_STOP_STEP) === 1;
  check("q20", !plainStopWrote || !storedKillStop || countStep(storedKillStop, PIPE_STOP_STEP) === 1,
    "pipe stop after an owner Kill still writes the pipe-stop flow row");
  check("hookReason", !storedKillStop || storedKillStop.killReason === "Owner stop — keep this.",
    "pipe stop after an owner Kill does not overwrite killReason");
  check("hookReason", !storedKillStop || String(storedKillStop.killReason || "").indexOf(SECRET_OVERWRITE) < 0,
    "hostile pipe reason SECRET_PIPE_X <b> does not land in killReason");
  check("hookTalk", !storedKillStop || countTalk(storedKillStop, PIPE_STOP_TALK) === 1, "pipe stop after an owner Kill still writes the stop talk line");
  if (T && storedKillStop) {
    const ev = T.events(storedKillStop);
    const labels = ev.map((e) => e.label);
    const quotes = ev.map((e) => e.quote);
    const vis = labels.join("\n") + "\n" + quotes.join("\n");
    check("q14", labels.filter((l) => l === PERSON_KILL).length === 1, "timeline still shows the person-Kill row after a later pipe stop");
    const killQuotes = ev.filter((e) => e.label === PERSON_KILL).map((e) => e.quote || "");
    check("hookReason", killQuotes.every((q) => q.indexOf(SECRET_OVERWRITE) < 0 && q.indexOf("SECRET_PIPE_X") < 0),
      "person-Kill timeline quote does not show the hostile pipe reason");
    noVisiblePipe(T, storedKillStop, "hookActor", "pipe stop after an owner Kill");
  }

  // Q20: stop-flow guard keys on step pipe-stop, on a card with other flow rows, including one after a Yes.
  const yesThenStopId = "job_yes_then_stop";
  seed(yesThenStopId);
  const yesFirst = await call(jobs, "POST", owner, { action: "ship", id: yesThenStopId, provider: "webhook", confirm: true, amount: 0 }, {}, "/api/jobs");
  const midYes = lib.mem.jobs.find((j) => j && j.id === yesThenStopId);
  check("q20", !midYes || countStep(midYes, "collect") === 1,
    "setup: Yes wrote a collect flow row, got " + yesFirst.statusCode);
  const stopAfterYes = await call(hook, "POST", { "x-workspace": slug }, { event: "kill", id: yesThenStopId, reason: SECRET }, {}, "/api/hook");
  const storedYesStop = lib.mem.jobs.find((j) => j && j.id === yesThenStopId);
  check("hookStay", stopAfterYes.statusCode === 200 && !!storedYesStop, "pipe stop after Yes answers, got " + stopAfterYes.statusCode);
  check("hookStay", !storedYesStop || countStep(storedYesStop, "collect") === 1, "pipe stop after Yes keeps the collect flow row");
  check("q20", !plainStopWrote || !storedYesStop || countStep(storedYesStop, PIPE_STOP_STEP) === 1,
    "pipe stop after Yes still writes a pipe-stop flow row (guard is not keyed on any flow row)");
  check("hookTalk", !storedYesStop || countTalk(storedYesStop, PIPE_STOP_TALK) === 1, "pipe stop after Yes still writes the stop talk line");
  if (T && storedYesStop) noVisiblePipe(T, storedYesStop, "hookActor", "pipe stop after Yes");

  try { fs.rmSync(store, { force: true }); } catch (e) {}
  if (failed) {
    console.error("check-comms-stop-yes: " + failed + " failed");
    process.exit(1);
  }
  console.log("check-comms-stop-yes behavior ok");
}

const MUTANTS = [
  {
    name: "hook kill without markFlow",
    groups: ["hookFlow"],
    file: "api/hook.js",
    from: "    if (!alreadyStopFlow) markFlow(job, PIPE_STOP_STEP);\n",
    to: ""
  },
  {
    name: "hook kill uses person-kill flow step",
    groups: ["hookLabel", "hookFlow"],
    file: "api/hook.js",
    from: "    if (!alreadyStopFlow) markFlow(job, PIPE_STOP_STEP);",
    to: "    if (!alreadyStopFlow) markFlow(job, \"kill\");"
  },
  {
    name: "hook kill talk uses raw request reason",
    groups: ["hookTalk"],
    file: "api/hook.js",
    from: "    if (!alreadyStopTalk) addTalk(job, PIPE_STOP_ACTOR, PIPE_STOP_TALK, \"note\", talk.extActor(PIPE_STOP_ACTOR));",
    to: "    if (!alreadyStopTalk) addTalk(job, PIPE_STOP_ACTOR, body.reason || body.killReason || PIPE_STOP_TALK, \"note\", talk.extActor(PIPE_STOP_ACTOR));"
  },
  {
    name: "hook kill always writes talk (no idempotent guard)",
    groups: ["hookTalk"],
    file: "api/hook.js",
    from: "    if (!alreadyStopTalk) addTalk(job, PIPE_STOP_ACTOR, PIPE_STOP_TALK, \"note\", talk.extActor(PIPE_STOP_ACTOR));",
    to: "    addTalk(job, PIPE_STOP_ACTOR, PIPE_STOP_TALK, \"note\", talk.extActor(PIPE_STOP_ACTOR));"
  },
  {
    name: "pipe stop talk uses pipe as the visible from",
    groups: ["hookActor"],
    file: "api/hook.js",
    from: "    if (!alreadyStopTalk) addTalk(job, PIPE_STOP_ACTOR, PIPE_STOP_TALK, \"note\", talk.extActor(PIPE_STOP_ACTOR));",
    to: "    if (!alreadyStopTalk) addTalk(job, \"pipe\", PIPE_STOP_TALK, \"note\", talk.extActor(\"pipe\"));"
  },
  {
    name: "hook kill deletes the card",
    groups: ["hookStay"],
    file: "api/hook.js",
    from: "    log(\"Pipe\", \"Stop · \" + job.title, \"Stopped\", workspace);\n    await save();\n    return answer(res, 200, req, workspace, \"kill\", job);",
    to: "    log(\"Pipe\", \"Stop · \" + job.title, \"Stopped\", workspace);\n    mem.jobs = (mem.jobs || []).filter((j) => j && j.id !== job.id);\n    await save();\n    return answer(res, 200, req, workspace, \"kill\", job);"
  },
  {
    name: "hook kill clears thread and flow",
    groups: ["hookStay", "hookFlow", "hookTalk", "q14", "q15"],
    file: "api/hook.js",
    from: "    if (!alreadyStopTalk) addTalk(job, PIPE_STOP_ACTOR, PIPE_STOP_TALK, \"note\", talk.extActor(PIPE_STOP_ACTOR));",
    to: "    if (!alreadyStopTalk) addTalk(job, PIPE_STOP_ACTOR, PIPE_STOP_TALK, \"note\", talk.extActor(PIPE_STOP_ACTOR));\n    job.thread = [];\n    job.flow = [];"
  },
  {
    name: "hook kill un-kills the card",
    groups: ["hookStay"],
    file: "api/hook.js",
    from: "    job.status = \"killed\";",
    to: "    job.status = (job.status === \"killed\" ? \"waiting\" : \"killed\");"
  },
  {
    name: "hook kill writes a money charge",
    groups: ["hookMoney"],
    file: "api/hook.js",
    from: "    job.log = (job.log || []).concat([\"Pipe stop\"]);",
    to: "    job.charged = true;\n    mem.money = (mem.money || []).concat([{ job: job.id, amount: 1, collect: true }]);\n    job.log = (job.log || []).concat([\"Pipe stop\"]);"
  },
  {
    name: "pipe stop overwrites owner killReason",
    groups: ["hookReason"],
    file: "api/hook.js",
    from: "    if (!ownerKilled) {\n      job.killReason = body.reason || body.killReason || \"Pipe said stop\";\n    }",
    to: "    job.killReason = body.reason || body.killReason || \"Pipe said stop\";"
  },
  {
    name: "pipe stop removes person-Kill flow history",
    groups: ["q14"],
    file: "api/hook.js",
    from: "    if (!alreadyStopFlow) markFlow(job, PIPE_STOP_STEP);",
    to: "    job.flow = (job.flow || []).filter((f) => f && f.step !== \"kill\");\n    if (!alreadyStopFlow) markFlow(job, PIPE_STOP_STEP);"
  },
  {
    name: "stop talk guard keyed on any note row",
    groups: ["q19"],
    file: "api/hook.js",
    from: "(t) => t && t.text === PIPE_STOP_TALK",
    to: "(t) => t && t.kind === \"note\""
  },
  {
    name: "stop flow guard keyed on any flow row",
    groups: ["q20"],
    file: "api/hook.js",
    from: "(f) => f && f.step === PIPE_STOP_STEP",
    to: "(f) => !!f"
  },
  {
    name: "Yes path adds a talk line",
    groups: ["yesNoTalk"],
    file: "api/jobs.js",
    from: "      markFlow(job, \"collect\");\n      job.log = (job.log || []).concat([moneyNeedsOwner(amount, holdAt) ? \"Owner confirmed\" : \"Shipped\"]);",
    to: "      markFlow(job, \"collect\");\n      addTalk(job, actorName(person, body), \"A person said Yes. Nothing was sent alone.\", \"note\", actor);\n      job.log = (job.log || []).concat([moneyNeedsOwner(amount, holdAt) ? \"Owner confirmed\" : \"Shipped\"]);"
  },
  {
    name: "Yes removes pipe-stop flow and talk",
    groups: ["q15"],
    file: "api/jobs.js",
    from: "      markFlow(job, \"collect\");\n      job.log = (job.log || []).concat([moneyNeedsOwner(amount, holdAt) ? \"Owner confirmed\" : \"Shipped\"]);",
    to: "      markFlow(job, \"collect\");\n      job.flow = (job.flow || []).filter((f) => f && f.step !== \"pipe-stop\");\n      job.thread = (job.thread || []).filter((t) => t && t.text !== \"A connected service stopped this. Nothing went out.\");\n      job.log = (job.log || []).concat([moneyNeedsOwner(amount, holdAt) ? \"Owner confirmed\" : \"Shipped\"]);"
  },
  {
    name: "Yes path charges and writes money",
    groups: ["yesMoney"],
    file: "api/jobs.js",
    from: "      markFlow(job, \"collect\");\n      job.log = (job.log || []).concat([moneyNeedsOwner(amount, holdAt) ? \"Owner confirmed\" : \"Shipped\"]);",
    to: "      markFlow(job, \"collect\");\n      job.charged = true;\n      job.sent = true;\n      mem.money = (mem.money || []).concat([{ job: job.id, amount: job.amount, collect: true }]);\n      job.log = (job.log || []).concat([moneyNeedsOwner(amount, holdAt) ? \"Owner confirmed\" : \"Shipped\"]);"
  },
  {
    name: "refused 409 Yes writes a talk line",
    groups: ["yesNoTalk"],
    file: "api/jobs.js",
    from: "      if ((stopHit || waitHit) && !body.confirm) {\n        job.status = \"held\"; job.amount = amount; job.rail = \"held\"; job.why = waitLine;\n",
    to: "      if ((stopHit || waitHit) && !body.confirm) {\n        job.status = \"held\"; job.amount = amount; job.rail = \"held\"; job.why = waitLine;\n        addTalk(job, actorName(person, body), \"A person said Yes. Nothing was sent alone.\", \"note\", actor);\n"
  },
  {
    name: "refused 403 Yes writes a talk line",
    groups: ["yesNoTalk"],
    file: "api/jobs.js",
    from: "      if ((stopHit || waitHit) && shop && !isOwner(person)) {\n        job.status = \"held\"; job.amount = amount; job.rail = \"held\"; job.why = waitLine;\n",
    to: "      if ((stopHit || waitHit) && shop && !isOwner(person)) {\n        job.status = \"held\"; job.amount = amount; job.rail = \"held\"; job.why = waitLine;\n        addTalk(job, actorName(person, body), \"A person said Yes. Nothing was sent alone.\", \"note\", actor);\n"
  },
  {
    name: "refused desk-AI Yes writes a talk line",
    groups: ["yesNoTalk"],
    file: "api/jobs.js",
    from: "      if (actorBlocked(person)) return res.status(403).json({ ok: false, error: \"Desk AIs never Yes themselves. No silent money or mail. A person taps Yes.\", never: ais.NEVER.slice(), job });",
    to: "      if (actorBlocked(person)) { addTalk(job, actorName(person, body), \"A person said Yes. Nothing was sent alone.\", \"note\", actor); return res.status(403).json({ ok: false, error: \"Desk AIs never Yes themselves. No silent money or mail. A person taps Yes.\", never: ais.NEVER.slice(), job }); }"
  }
];

const DROPS = [
  { name: "hookFlow", expect: ["hook kill without markFlow"] },
  { name: "hookTalk", expect: ["hook kill talk uses raw request reason", "hook kill always writes talk (no idempotent guard)"] },
  { name: "hookLabel", expect: [] },
  { name: "hookStay", expect: ["hook kill deletes the card", "hook kill un-kills the card"] },
  { name: "hookMoney", expect: ["hook kill writes a money charge"] },
  { name: "hookActor", expect: ["pipe stop talk uses pipe as the visible from"] },
  { name: "hookReason", expect: ["pipe stop overwrites owner killReason"] },
  { name: "q14", expect: ["pipe stop removes person-Kill flow history"] },
  { name: "q15", expect: ["Yes removes pipe-stop flow and talk"] },
  { name: "q19", expect: ["stop talk guard keyed on any note row"] },
  { name: "q20", expect: ["stop flow guard keyed on any flow row"] },
  { name: "yesNoTalk", expect: ["Yes path adds a talk line", "refused 409 Yes writes a talk line", "refused 403 Yes writes a talk line", "refused desk-AI Yes writes a talk line"] },
  { name: "yesMoney", expect: ["Yes path charges and writes money"] }
];


function applyMutant(m) {
  const full = path.join(root, m.file);
  const src = fs.readFileSync(full, "utf8");
  if (src.indexOf(m.from) < 0) return "anchor gone: " + m.name;
  if (src.indexOf(m.from) !== src.lastIndexOf(m.from)) return "anchor not unique: " + m.name;
  fs.writeFileSync(full, src.split(m.from).join(m.to));
  return "";
}

function restore(snaps) {
  Object.keys(snaps).forEach(function (rel) {
    fs.writeFileSync(path.join(root, rel), snaps[rel]);
  });
}

function runChild(args) {
  return spawnSync(process.execPath, [path.join(root, "scripts/check-comms-stop-yes.js")].concat(args || ["--behavior"]), {
    cwd: root,
    encoding: "utf8",
    timeout: 120000,
    env: Object.assign({}, process.env, { AIA_STORE_PATH: path.join(os.tmpdir(), "aia-csy-mut-" + Date.now() + "-" + Math.random().toString(16).slice(2) + ".json") })
  });
}

async function main() {
  if (BEHAVIOR || DROP) {
    await behavior();
    if (failed) process.exit(1);
    return;
  }

  await behavior();
  if (failed) {
    console.error("check-comms-stop-yes: behavior failed; not running mutants");
    process.exit(1);
  }

  const snaps = {
    "api/hook.js": read("api/hook.js"),
    "api/jobs.js": read("api/jobs.js")
  };
  let caught = 0;
  MUTANTS.forEach(function (m) {
    restore(snaps);
    const why = applyMutant(m);
    if (why) {
      fail(why);
      restore(snaps);
      return;
    }
    const r = runChild(["--behavior"]);
    restore(snaps);
    if (r.status) {
      caught += 1;
      const first = ((r.stderr || "") + "\n" + (r.stdout || "")).split("\n").filter((l) => l.indexOf("FAIL ") === 0)[0] || ("exit " + r.status);
      pass("mutant caught: " + m.name + " (" + first.slice(0, 140) + ")");
    } else {
      fail("mutant survived: " + m.name);
    }
  });
  restore(snaps);
  pass("mutants: " + caught + "/" + MUTANTS.length + " caught");

  // Drop proof: turning off one assert group lets only that group's exclusive mutants survive.
  DROPS.forEach(function (drop) {
    restore(snaps);
    const exclusive = MUTANTS.filter((m) => m.groups.length === 1 && m.groups[0] === drop.name).map((m) => m.name);
    const expect = drop.expect.length ? drop.expect : exclusive;
    let survived = [];
    let still = [];
    MUTANTS.forEach(function (m) {
      restore(snaps);
      const why = applyMutant(m);
      if (why) { fail("drop " + drop.name + " " + why); restore(snaps); return; }
      const r = runChild(["--behavior", "--drop=" + drop.name]);
      restore(snaps);
      if (r.status) still.push(m.name);
      else survived.push(m.name);
    });
    const want = expect.slice().sort().join(" | ");
    const got = survived.slice().sort().join(" | ");
    // Mutants that are also guarded by another live group must still be caught.
    const unexpected = survived.filter((n) => expect.indexOf(n) < 0);
    const missing = expect.filter((n) => survived.indexOf(n) < 0);
    if (unexpected.length || missing.length) {
      fail("drop " + drop.name + " expected survivors " + JSON.stringify(expect) + " got " + JSON.stringify(survived));
    } else {
      pass("drop " + drop.name + " lets " + (expect.length ? expect.join(", ") : "no exclusive mutant") + " survive (" + survived.length + " survived, " + still.length + " still caught)");
    }
  });
  restore(snaps);

  if (failed) {
    console.error("check-comms-stop-yes: " + failed + " failed, mutants " + caught + "/" + MUTANTS.length);
    process.exit(1);
  }
  console.log("check-comms-stop-yes: mutants " + caught + "/" + MUTANTS.length + " caught, drop proofs ok");
}

main().catch(function (e) {
  console.error("FAIL " + ((e && e.stack) || e));
  try { fs.rmSync(store, { force: true }); } catch (err) {}
  process.exit(1);
});
