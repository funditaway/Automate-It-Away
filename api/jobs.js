const { dropCannedSeeds, hasCannedSeeds } = require("./_drop-seed");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { cors, mem, log, save, ready, readyRead, slugify, queueSession, PROVIDERS, readBody, deskSeat, isOwner, validateDecisionCard, decisionCardRoom, decisionCapCheck, recordDecision, dropDecision, recommendDecision, decisionDeskId, writeMove, MOVE_WHO, ensureRules, defaultRules, ensureNouns, defaultNouns, widgetCount, moneyWaitOf, moneyNeedsOwner, ensurePeople, publicPerson, ruleWantsOwner, ruleWantsStop, ruleWhy, pipeWroteBack, hookUrl } = require("./_lib");
const { pickFields, mergeFields, slugField, ensureFields, addTalk, makeCapturedJob, makeFanOutJobs, holdCapturedJob, applyImplement } = require("./_fields");
const { qualifyJob, recommend, icsOf, runWorkspace, markFlow, applyRules, thenAfterYes } = require("./_engine");
const { grokRecommend, normalizeCites } = require("./_grok");
const { needsOf, isPriorityJob, missingOf } = require("./_history");
const clock = require("./_clock");
const ais = require("./_ais");
const { applyHandoff, applyDeskAiDraft, stampDeskAi, agentDraft } = require("./_handoff");
const jobMask = require("./_job-mask");
const talk = require("./_talk");

function namedWorkspace(req) {
  const raw = req.headers["x-workspace"] || (req.query && req.query.workspace);
  if (raw == null || !String(raw).trim()) return "";
  return String(raw).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
}
function pipesFor(workspace) {
  return mem.connections.filter((c) => c.workspace === workspace);
}
async function fireWebhook(hook, payload) {
  if (!hook) return { skipped: true };
  const r = await fetch(hook, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  return { status: r.status, ok: r.ok };
}
function actorName(person, body) {
  return (person && person.name) || (body && body.whoTapped) || "desk";
}
// The seat that tapped: jobs credit a seat by id (the person sheet reads these), never by name.
function actorId(person) {
  return (person && person.id) ? String(person.id) : "";
}
// Same seat check as GET /api/upload: deskSeat is personOf. It reads X-Pin, X-Session, and the aia_session cookie.
// A stranger and a missing desk get the same reply, so the desk name does not confirm the desk.
// Upload (#324) still answers 401 for a real desk with no code and 404 for a missing desk.
function refuseJobRead(res, found) {
  if (found && found.pending) {
    return res.status(403).json({ ok: false, error: "That seat is waiting on the owner." });
  }
  return res.status(404).json({ ok: false, error: "No desk with that name." });
}
function actorBlocked(person) {
  return ais.actorIsDeskAi(person);
}
function markDone(job, person, body, how, shop) {
  const note = String((body && (body.text || body.notes)) || "Done off the desk.").trim();
  job.status = "shipped";
  job.doneHow = how || (body && body.how) || "off-desk";
  job.doneAt = new Date().toISOString();
  job.doneBy = actorName(person, body || {});
  job.doneById = actorId(person);
  job.awaiting = null;
  job.offDesk = false;
  job.followed = true;
  job.followNote = note;
  job.step = "Follow";
  job.rail = job.doneHow === "hand" ? "carried" : "done";
  job.whoTapped = actorName(person, body || {});
  job.whoTappedId = actorId(person);
  job.dispatch = job.dispatch || { demo: false, done: true, how: job.doneHow };
  if (shop) applyRules(job, shop, "status");
  return note;
}
function peopleOf(job) {
  const slug = job && job.workspace;
  const row = (mem.workspaces || []).find(function (w) { return w && w.slug === slug; });
  return (row && row.people) || [];
}
function accountOf(shop) {
  if (!shop || !shop.accountId) return null;
  return (mem.accounts || []).find((a) => a && a.id === shop.accountId) || null;
}
function seatActor(person, shop, body) {
  return talk.actorForDrop(person, accountOf(shop), body);
}
// Unknown actorKind is a plain 400. A known kind that is not this seat is a 403.
// Returns true when the response is already sent.
function refuseActor(res, body, actor) {
  if (!body || body.actorKind == null || String(body.actorKind).trim() === "") return false;
  const why = talk.rejectActorKind(body.actorKind);
  if (why) {
    res.status(400).json({ error: why });
    return true;
  }
  if (talk.normKind(body.actorKind) !== actor.actorKind) {
    res.status(403).json({ ok: false, error: "That seat can't post as that." });
    return true;
  }
  return false;
}
// A card may already carry needs actions (label / href). Those join the
// generated ones. maskNeeds is what clears a person's name inside a label.
function needsActions(j, generated) {
  const out = Array.isArray(generated) ? generated.slice() : [];
  const extra = j && Array.isArray(j.needs) ? j.needs : [];
  extra.forEach(function (action) {
    if (!action || typeof action !== "object" || typeof action.label !== "string") return;
    if (action.id && out.some(function (row) { return row && row.id === action.id; })) return;
    out.push({ id: action.id || "need", label: action.label, href: action.href });
  });
  return out;
}
// Same card the single-desk GET returns for this seat: staff seats do not see Stop / Kill.
// Non-owner seats get this card with people's names masked. The stored row is not written.
// readTalk then writes actorLabel (and from, when redacted). The mask does not.
function presentJob(j, person) {
  const staff = person && person.role === "employee";
  const needs = needsOf(j, { staff });
  const tick = clock.clockOf(j);
  const people = peopleOf(j);
  const src = jobMask.maskJob(j, person, people);
  let out = Object.assign({}, src, {
    needs: jobMask.maskNeeds(needsActions(j, needs.actions), person, people, j),
    needLine: jobMask.maskText(needs.line, person, people, j),
    missing: needs.missing,
    decide: needs.decide,
    priority: isPriorityJob(j),
    clock: tick,
    late: tick.late,
    expired: tick.expired
  });
  const redact = !isOwner(person);
  const view = function (entry) { return talk.readTalk(entry, { redact: redact }); };
  if (Array.isArray(out.thread)) out.thread = out.thread.map(view);
  if (Array.isArray(out.replies)) out.replies = out.replies.map(view);
  // Queue read (?queue= / ?desks=) returns this card and does not use the
  // JSON wrapper below. Owners keep output. Everyone else gets a copy.
  if (!jobMask.seatSeesJobOutput(person)) out = jobMask.stripJobOutput(out);
  return jobMask.maskFaces(out, person, people);
}
function tagQueueJob(card, slug) {
  return Object.assign({}, card, { slug: slug, desk: slug });
}
// The account's own password session only. A helper seat, a desk-code session,
// and a stranger get no cards from here. This does not save.
function accountForSetupRead(req, shop) {
  const session = queueSession(req);
  if (!session || !session.accountId) return null;
  if (!shop || !shop.slug) return null;
  return (mem.accounts || []).find((a) => a && a.id === session.accountId) || null;
}
function listSetupCards(acc, deskSlug, tag) {
  if (!acc || !deskSlug) return [];
  const cards = Array.isArray(acc.setupCards) ? acc.setupCards : [];
  const out = [];
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    if (!card || card.deskId !== deskSlug) continue;
    if (card.status !== "open" && card.status !== "stopped" && card.status !== "done") continue;
    const pub = require("./_account-connect").publicCard(card);
    pub.href = "/account#setup-" + card.id;
    if (tag) pub.slug = deskSlug;
    out.push(pub);
  }
  return out;
}
async function setupCardsPayload(req, shop, tag) {
  const acc = accountForSetupRead(req, shop);
  return listSetupCards(acc, shop && shop.slug, tag);
}
// Opt-in only. Absent, or any other value, leaves the single-desk GET alone.
function queueReadWanted(req) {
  const q = (req && req.query) || {};
  const queue = String(q.queue == null ? "" : q.queue).trim().toLowerCase();
  if (queue === "1" || queue === "all") return { mode: "all" };
  const raw = String(q.desks == null ? "" : q.desks).trim().toLowerCase();
  if (!raw) return null;
  if (raw === "all") return { mode: "all" };
  const slugs = [];
  raw.split(",").forEach((part) => {
    const slug = slugify(part);
    if (slug && slugs.indexOf(slug) < 0) slugs.push(slug);
  });
  if (!slugs.length) return null;
  return { mode: "list", slugs: slugs };
}
function queueReq(req, slug) {
  const headers = Object.assign({}, (req && req.headers) || {});
  delete headers["x-pin"];
  headers["x-workspace"] = slug;
  const query = Object.assign({}, (req && req.query) || {});
  query.workspace = slug;
  return { headers: headers, query: query, method: "GET" };
}
// Open seat on this account. personOf already applied the cross-desk rule; this rejects a
// closed seat and a desk the account does not sit on. The home desk keeps the session's own seat.
function queueSeatOk(found, session) {
  const person = found && found.person;
  const ws = found && found.workspace;
  if (!person || !ws || !session) return false;
  if (person.status === "pending" || person.status === "denied") return false;
  if (person.accountId && person.accountId === session.accountId) return true;
  if (ws.slug === session.workspace && person.id && person.id === session.personId) return true;
  return false;
}
function refuseQueue(res) {
  return res.status(403).json({ ok: false, error: "No desk with that name." });
}
// Read-only. Does not save. PIN and stranger share refuseQueue, before any desk is opened.
async function readAccountQueue(req, res, want) {
  const session = queueSession(req);
  if (!session) return refuseQueue(res);
  const slugs = want.mode === "list" ? want.slugs : (mem.workspaces || []).map((w) => w && w.slug).filter(Boolean);
  const rows = [];
  for (let i = 0; i < slugs.length; i++) {
    const found = deskSeat(queueReq(req, slugs[i]), slugs[i]);
    // personOf falls back to the session's own desk when the name is not a desk.
    // An explicit list must not silently swap in that desk.
    const asked = found && found.workspace && found.workspace.slug === slugs[i];
    if (!asked || !queueSeatOk(found, session)) {
      if (want.mode === "list") return refuseQueue(res);
      continue;
    }
    rows.push(found);
  }
  const jobs = [];
  const setupCards = [];
  for (let i = 0; i < rows.length; i++) {
    const found = rows[i];
    const slug = found.workspace.slug;
    (mem.jobs || []).filter((j) => j && j.workspace === slug).forEach((j) => {
      jobs.push(tagQueueJob(presentJob(j, found.person), slug));
    });
    const part = await setupCardsPayload(req, found.workspace, true);
    for (let j = 0; j < part.length; j++) setupCards.push(part[j]);
  }
  const home = rows.find((f) => f.workspace.slug === session.workspace) || rows[0] || null;
  const acc = (mem.accounts || []).find((a) => a && a.id === session.accountId) || null;
  const built = home ? require("./_account").queueForPerson(home.person, acc, home.workspace.slug) : { accountId: session.accountId || "", name: (acc && (acc.name || acc.ownerName)) || "", desks: [] };
  const open = {};
  rows.forEach((f) => { open[f.workspace.slug] = true; });
  const desks = (built.desks || []).filter((d) => d && open[d.slug] && d.status !== "pending" && d.status !== "denied");
  return res.status(200).json({
    ok: true,
    queue: { accountId: built.accountId || session.accountId || "", name: built.name || "", desks: desks },
    desks: desks,
    jobs: jobs,
    cap: jobs.filter((j) => j.priority),
    setupCards: setupCards
  });
}
// Owners get the same calendar text as before. A helper, family member, or
// other non-owner gets that file from the masked card. Title, notes, draft,
// and replies stay. When the description is the why line, structured names
// and email are taken out of that line on the copy. The stored row is not written.
function calendarFor(job, person, people) {
  if (jobMask.seatSeesNames(person)) return icsOf(job);
  const card = jobMask.maskJob(job, person, people);
  if (card && card !== job && !card.draft && typeof card.why === "string") {
    card.why = jobMask.maskText(card.why, person, people, job);
  }
  return icsOf(card);
}
function markHand(job, person, body) {
  const note = String((body && (body.text || body.notes || body.reason)) || "Needs a hand.").trim();
  job.status = "exception";
  job.awaiting = null;
  job.offDesk = false;
  job.waitingOn = "owner";
  job.why = note;
  job.next = "Do this by hand. Then tap Done off desk.";
  job.doneHow = null;
  job.whoTapped = actorName(person, body || {});
  job.whoTappedId = actorId(person);
  job.rail = "hand";
  job.step = "Do";
  return note;
}


function clipPlain(v, n) {
  return String(v == null ? "" : v).replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, n || 80);
}
function parseBuildPr(v) {
  if (typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 999999999) return v;
  if (typeof v === "string") {
    const s = String(v).trim().replace(/^#/, "");
    if (/^[1-9][0-9]{0,8}$/.test(s)) return Number(s);
  }
  return null;
}
function parseBuildSha(v) {
  const s = String(v == null ? "" : v).trim().toLowerCase();
  if (/^[0-9a-f]{40}$/.test(s)) return s;
  return null;
}
const BUILD_VERDICTS = ["PASS", "FAIL", "GREEN", "ORANGE", "RED"];
const BUILD_LOG_STATUSES = ["landed", "draft", "hold", "waiting-on-" + "J" + "ames"];
function isBuildLogStatus(s) {
  return BUILD_LOG_STATUSES.indexOf(s) >= 0;
}
const BUILD_LOG_KEYS = { action: 1, pr: 1, head: 1, mainSha: 1, verdict: 1, hold: 1, status: 1, name: 1, actorKind: 1, step: 1, work: 1, done: 1, deploy: 1 };
// Step posts: one card per piece of work, rows only ever appended. Allowlisted words only.
const BUILD_STEPS = { "draft-opened": "Draft opened", "new-head": "New head", "probe": "Probe", "named": "Named", "landed": "Landed", "deployed": "Deployed", "ramp": "Ramp", "decision": "Decision" };
const BUILD_STEP_VERDICTS = ["PASS", "FAIL", "GREEN", "ORANGE", "RED", "HOLD"];
const BUILD_STEP_KEYS = { action: 1, step: 1, pr: 1, work: 1, head: 1, verdict: 1, deploy: 1, done: 1 };
const BUILD_STEP_NEEDS_HEAD = { "new-head": 1, "probe": 1 };
const BUILD_STEP_MAX = 200;
function buildStepLine(row) {
  let line = BUILD_STEPS[row.step];
  if (row.verdict) line += ": " + row.verdict;
  if (row.head) line += " on " + row.head.slice(0, 8);
  if (row.deploy) line += ". Deploy " + row.deploy;
  if (row.done) line += ". Done.";
  return line;
}
function findBuildStepCard(workspace, pr, work) {
  return (mem.jobs || []).find(function (j) {
    const b = j && j.custom && j.custom.buildLog;
    if (!j || j.workspace !== workspace || !b || !Array.isArray(b.steps)) return false;
    return pr ? Number(b.pr) === pr : b.work === work;
  }) || null;
}
const BUILD_MONEY_KEYS = { amount: 1, ask: 1, charged: 1, money: 1, provider: 1, hook: 1, to: 1, email: 1, collect: 1, payout: 1, wallet: 1 };
function buildLogTitle(status, name, pr) {
  const label = name + " (#" + pr + ")";
  if (status === "landed") return "Landed: " + label;
  if (status === "draft") return "Draft: " + label;
  if (status === "hold") return "On hold: " + label;
  return "Waiting on you: " + label;
}
function buildLogWhy(fields) {
  const parts = ["Head " + String(fields.head).slice(0, 7) + "."];
  if (fields.mainSha) parts.push("On main " + String(fields.mainSha).slice(0, 7) + ".");
  if (fields.verdict === "PASS") parts.push("The check passed.");
  else if (fields.verdict === "FAIL") parts.push("The check failed.");
  else if (fields.verdict === "GREEN") parts.push("The live result is green.");
  else if (fields.verdict === "ORANGE") parts.push("The live result is orange.");
  else if (fields.verdict === "RED") parts.push("The live result is red.");
  if (fields.hold) parts.push(fields.hold);
  return parts.join(" ");
}
function findBuildLogJob(workspace, pr, head) {
  return (mem.jobs || []).find(function (j) {
    const b = j && j.custom && j.custom.buildLog;
    return j && j.workspace === workspace && b && Number(b.pr) === Number(pr) && b.head === head;
  }) || null;
}

// ---- Custom card faces (C1) ----
// The text lives in its own object, never on the job row: production writes it
// sealed (blobSeal, application/json) with blobPutAt at aia/faces/<uuid>-<hex>;
// a preview or local run keeps upload.js's file fallback (blobPutAt has none off production).
// Only this file writes job.faceStamp. Errors are codes only.
const FACE_MERGE = { kill: 1, qualify: 1, reply: 1, fill: 1, ship: 1 };
// Same off-production fallback as api/upload.js dir(): AIA_UPLOAD_DIR or /tmp/aia-uploads.
function faceDir() {
  return path.join(process.env.AIA_UPLOAD_DIR || path.join("/tmp", "aia-uploads"), "aia-faces");
}
function faceFile(name) {
  return path.join(faceDir(), path.basename(name));
}
function faceCount(workspace) {
  return (mem.jobs || []).filter((j) => j && j.workspace === workspace && j.faceStamp).length;
}
// Counted again after the object write, with no await before the stamp is set,
// so two captures that both passed faceAsk cannot both land past the cap.
function faceRoom(job, workspace) {
  return !!(job && job.faceStamp) || faceCount(workspace) < jobMask.FACE_DESK_MAX;
}
// custom without the face keys. The body itself is not written.
function faceBodyClean(body) {
  const c = body && body.custom;
  if (!c || typeof c !== "object" || Array.isArray(c)) return body;
  if (!jobMask.FACE_KEYS.some((k) => Object.prototype.hasOwnProperty.call(c, k))) return body;
  const custom = Object.assign({}, c);
  jobMask.FACE_KEYS.forEach((k) => { delete custom[k]; });
  return Object.assign({}, body, { custom: custom });
}
// What a body asks of the face. A seat that is not the owner is ignored (the
// rest of its change still lands). Checked before anything is written.
function faceAsk(body, person, job, workspace) {
  const c = body && body.custom && typeof body.custom === "object" && !Array.isArray(body.custom) ? body.custom : null;
  const hasHtml = !!c && Object.prototype.hasOwnProperty.call(c, "faceHtml");
  const hasShare = !!c && Object.prototype.hasOwnProperty.call(c, "faceShare");
  if (!hasHtml && !hasShare) return { none: true };
  if (jobMask.faceSeat(person) !== "owner") return { ignore: true };
  if (!person.id) return { error: [403, "face_seat"] };
  const ask = {};
  if (hasHtml) {
    const text = c.faceHtml;
    if (text === "") ask.clear = true;
    else if (typeof text !== "string" || text.indexOf("\u0000") >= 0) return { error: [400, "face_bad"] };
    else if (jobMask.faceBytes(text) > jobMask.FACE_MAX) return { error: [413, "face_too_big"] };
    else ask.text = text;
  }
  if (hasShare) {
    if (c.faceShare !== "" && c.faceShare !== "helpers") return { error: [400, "face_bad"] };
    if (!ask.clear) ask.share = c.faceShare;
  }
  const had = !!(job && job.faceStamp);
  if (ask.text && !had && faceCount(workspace) >= jobMask.FACE_DESK_MAX) return { error: [409, "faces_full"] };
  if (ask.share !== undefined && !ask.text && !had) {
    if (job) return { error: [409, "face_none"] };
    delete ask.share;
  }
  return ask;
}
async function faceWrite(text, jobId, by) {
  const lib = require("./_lib");
  const name = "aia/faces/" + crypto.randomUUID() + "-" + crypto.randomBytes(8).toString("hex");
  const h = jobMask.faceHash(text);
  const n = jobMask.faceBytes(text);
  const rec = JSON.stringify({ aia: "aia-face-1", job: jobId, by: by, h: h, n: n, path: name, face: text });
  if (lib.blobAllowed()) {
    const sealed = lib.blobSeal(rec);
    let wrap = null;
    try { wrap = JSON.parse(sealed); } catch (e) { wrap = null; }
    if (!wrap || wrap.aia !== "aia-blob-1") throw new Error("face_seal");
    const put = await lib.blobPutAt(name, sealed, { contentType: "application/json", addRandomSuffix: false, allowOverwrite: false });
    const ref = put && put.url;
    if (jobMask.facePathOf(ref) !== name) {
      if (ref) { try { await lib.blobDel(ref); } catch (e) {} }
      throw new Error("face_ref");
    }
    return { ref: ref, h: h, n: n };
  }
  fs.mkdirSync(faceDir(), { recursive: true });
  fs.writeFileSync(faceFile(name), rec, { flag: "wx" });
  return { ref: "file:" + name, h: h, n: n };
}
async function faceBlobText(ref) {
  const lib = require("./_lib");
  const { get } = require("@vercel/blob");
  const access = /\.public\.blob\./i.test(ref) ? "public" : "private";
  const tries = [lib.blobAuthOpts()];
  if (lib.blobToken()) tries.push({ token: lib.blobToken() });
  let last = null;
  for (let i = 0; i < tries.length; i++) {
    try {
      const got = await get(ref, Object.assign({ access: access, useCache: false }, tries[i]));
      if (!got) return null;
      const status = got.statusCode || got.status;
      if (status && status !== 200) return null;
      const stream = got.stream || (got.blob && got.blob.body);
      if (!stream) return null;
      if (typeof stream.text === "function") return await stream.text();
      const chunks = [];
      for await (const chunk of stream) chunks.push(Buffer.from(chunk));
      return Buffer.concat(chunks).toString("utf8");
    } catch (e) {
      last = e;
    }
  }
  if (last) throw last;
  return null;
}
// Fail closed: any read error, unsealed production object, or mismatch is null.
async function faceRead(stamp, jobId) {
  const lib = require("./_lib");
  const name = jobMask.facePathOf(stamp && stamp.ref);
  if (!name) return null;
  let raw = null;
  try {
    if (lib.blobAllowed()) {
      raw = await faceBlobText(stamp.ref);
      let wrap = null;
      try { wrap = JSON.parse(String(raw || "")); } catch (e) { wrap = null; }
      if (!wrap || wrap.aia !== "aia-blob-1") return null;
      raw = lib.blobOpen(raw);
    } else {
      raw = fs.readFileSync(faceFile(name), "utf8");
    }
  } catch (e) {
    return null;
  }
  let rec = null;
  try { rec = JSON.parse(String(raw || "")); } catch (e) { return null; }
  return jobMask.faceRecordText(rec, stamp, jobId, name);
}
async function faceDelete(ref) {
  const lib = require("./_lib");
  if (lib.blobAllowed()) return lib.blobDel(ref);
  const name = jobMask.facePathOf(ref);
  if (!name) throw new Error("face_ref");
  try { fs.unlinkSync(faceFile(name)); } catch (e) { if (!e || e.code !== "ENOENT") throw e; }
  return { ok: true };
}
async function faceDropQuiet(ref) {
  try { await faceDelete(ref); return true; } catch (e) { return false; }
}
function faceRefuse(res, code, error) {
  return res.status(code).json({ ok: false, error: error });
}
// Writes the new object before anything on the card changes. A failed write
// leaves the card as it was.
async function faceStage(res, job, person, ask) {
  if (!ask || !ask.text || ask.staged) return true;
  try {
    ask.staged = await faceWrite(ask.text, job.id, String(person.id));
  } catch (e) {
    faceRefuse(res, 503, "face_store");
    return false;
  }
  return true;
}
// The one guarded merge for every mergeFields site. Face keys never reach
// custom. Only the owner moves job.faceStamp. A replaced or removed object is
// deleted only after the new stamp is saved, so a failed delete leaves at most
// an unreferenced object, never a stamp that points at nothing.
async function faceMerge(res, job, body, person, ask) {
  if (!(await faceStage(res, job, person, ask))) return false;
  if (ask && ask.staged && !faceRoom(job, job.workspace)) {
    await faceDropQuiet(ask.staged.ref);
    ask.staged = null;
    faceRefuse(res, 409, "faces_full");
    return false;
  }
  mergeFields(job, faceBodyClean(body));
  if (!ask || ask.none || ask.ignore) return true;
  const old = job.faceStamp || null;
  let next = old;
  if (ask.clear) next = null;
  else if (ask.staged) {
    next = { by: String(person.id), h: ask.staged.h, n: ask.staged.n, ref: ask.staged.ref, share: ask.share !== undefined ? ask.share : (old && old.share === "helpers" ? "helpers" : ""), at: new Date().toISOString() };
  } else if (ask.share !== undefined && old) next = Object.assign({}, old, { share: ask.share });
  if (next) job.faceStamp = next;
  else delete job.faceStamp;
  const gone = old && old.ref && (!next || next.ref !== old.ref) ? old.ref : "";
  if (!gone) return true;
  if (!(await save())) {
    job.faceStamp = old;
    if (ask.staged) await faceDropQuiet(ask.staged.ref);
    faceRefuse(res, 503, "face_store");
    return false;
  }
  await faceDropQuiet(gone);
  return true;
}
function faceSend(res, code, body, cache) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", cache ? "private, max-age=3600" : "private, no-store");
  return res.status(code).end(JSON.stringify(body));
}
// GET /api/jobs?face=<id>[&h=<16 hex>]. A password aia_session with an open
// seat on this desk only: PIN, a desk-code session, and a stranger get the same
// 404 as a missing card. The owner gets the text; a helper gets the scripts-off
// copy only when the owner picked Show to helpers. JSON with nosniff, never HTML.
async function readFace(req, res, workspace) {
  const none = () => faceSend(res, 404, { ok: false, error: "not_found" }, false);
  if (!workspace) return none();
  // One gate for ?face= and for faceInfo on every list row and echo (jobMask.faceViewerOf).
  const found = jobMask.faceViewerOf(req, workspace);
  if (!found) return none();
  const seat = jobMask.faceSeat(found.person);
  if (!seat) return none();
  const id = String(req.query.face == null ? "" : req.query.face);
  const job = (mem.jobs || []).find((j) => j && j.id === id && j.workspace === workspace);
  if (!job) return none();
  const stamp = job.faceStamp;
  if (!jobMask.faceStampOk(stamp, found.workspace.people || [])) return none();
  if (seat !== "owner" && stamp.share !== "helpers") return none();
  const h = stamp.h.slice(0, 16);
  const want = req.query.h == null ? "" : String(req.query.h);
  if (want && want !== h) return none();
  const text = await faceRead(stamp, job.id);
  if (text == null) return none();
  if (seat === "owner") return faceSend(res, 200, { ok: true, html: text, h: h, n: stamp.n, run: true, share: stamp.share }, !!want);
  const copy = jobMask.faceScriptsOff(text);
  if (copy == null) return none();
  return faceSend(res, 200, { ok: true, html: copy, h: h, run: false }, !!want);
}

// ---- Decision cards (ABL-14 Slice D2) ----
// "decide-card": the desk owner writes a question and 2-6 options; the server works out the recommendation once,
// on save, from this desk's own past decisions in this account. "decide": any open person seat on that desk picks one
// option, once. A pick only saves the answer: it never ships, kills, sends or touches money. Yes, Stop and Kill stay human.
const DECISION_ANSWERED_LINE = "This card was already answered.";
const DECISION_FULL_LINE = "The decision log is full. Nothing was saved.";
const DECISION_NO_REC_LINE = "No recommendation yet.";
const decisionPicking = new Set();
function decisionAcctOf(shop) {
  return shop && shop.accountId ? String(shop.accountId) : "";
}
function decisionSeatRole(person) {
  const role = String((person && person.role) || "").toLowerCase();
  if (MOVE_WHO.indexOf(role) >= 0) return role;
  const kind = String((person && person.kind) || "").toLowerCase();
  if (MOVE_WHO.indexOf(kind) >= 0) return kind;
  // A legacy seat (for example { role: "employee" } with no kind) is a person on the desk: trail it as staff.
  return "staff";
}
function decisionCardOf(job) {
  const d = job && job.custom && job.custom.decide;
  return d && typeof d === "object" && !Array.isArray(d) ? d : null;
}
function decisionHasRecord(id) {
  return (Array.isArray(mem.decisions) ? mem.decisions : []).some((r) => r && String(r.id) === String(id));
}
async function decideCardCreate(req, res, workspace, shop, person, body) {
  if (actorBlocked(person)) return res.status(403).json({ ok: false, error: "Desk AIs never make decision cards. The owner writes them." });
  if (!isOwner(person)) return res.status(403).json({ ok: false, error: "Only the owner can make a decision card." });
  const acct = decisionAcctOf(shop);
  if (!acct) return res.status(409).json({ ok: false, error: "This desk has no account yet. Nothing was saved." });
  const src = body.decide && typeof body.decide === "object" && !Array.isArray(body.decide) ? body.decide : body;
  // The owner writes the question and options only. rec, why and recFrom from the request are never read.
  const shape = validateDecisionCard({ q: src.q, options: src.options, rec: "", why: "" });
  if (!shape.ok) return res.status(400).json({ ok: false, error: "A decision card needs a question (up to 140 characters) and 2 to 6 options.", field: shape.field });
  const room = decisionCardRoom(acct);
  if (!room.ok) return res.status(409).json({ ok: false, error: DECISION_FULL_LINE });
  const opts = shape.card.options;
  const guess = recommendDecision(workspace, shape.card.q, acct);
  const kept = !!(guess && guess.rec && opts.some((o) => o.id === guess.rec));
  const now = new Date().toISOString();
  const decide = {
    q: shape.card.q,
    options: opts.map((o) => ({ id: o.id, label: o.label })),
    rec: kept ? guess.rec : "",
    why: kept ? guess.why : DECISION_NO_REC_LINE,
    recFrom: kept && guess.recFrom ? { n: guess.recFrom.n, of: guess.recFrom.of } : null,
    by: actorId(person),
    at: now,
    pick: null
  };
  const job = {
    id: "job_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    workspace: workspace,
    title: shape.card.q,
    why: "",
    status: "waiting",
    waitingOn: "person",
    charged: false,
    amount: null,
    from: "decision",
    kind: "decision",
    createdAt: now,
    updatedAt: now,
    custom: { decide: decide },
    thread: [],
    whoTapped: actorName(person, {}),
    whoTappedId: actorId(person)
  };
  const auditBefore = Array.isArray(mem.audit) ? mem.audit.slice() : mem.audit;
  mem.jobs.unshift(job);
  log("Decision", "Decision card", "Waiting", workspace);
  if (!(await save())) {
    const i = mem.jobs.indexOf(job);
    if (i >= 0) mem.jobs.splice(i, 1);
    mem.audit = auditBefore;
    return res.status(503).json({ ok: false, error: "The desk can't save right now. Try again in a moment.", saved: false });
  }
  return res.status(201).json({ ok: true, job: job });
}
async function decidePick(res, workspace, shop, person, job, body) {
  const answered = () => res.status(409).json({ ok: false, error: DECISION_ANSWERED_LINE });
  if (actorBlocked(person)) return res.status(403).json({ ok: false, error: "Desk AIs never pick. A person picks." });
  const d = decisionCardOf(job);
  if (!d) return res.status(404).json({ ok: false, error: "Job not found" });
  if (d.pick || job.status === "shipped" || job.status === "killed" || decisionHasRecord(job.id)) return answered();
  const acct = decisionAcctOf(shop);
  if (!acct) return res.status(409).json({ ok: false, error: "This desk has no account yet. Nothing was saved." });
  const want = typeof body.opt === "string" ? body.opt.trim() : "";
  const options = Array.isArray(d.options) ? d.options : [];
  const chosen = options.filter((o) => o && o.id === want)[0];
  if (!want || !chosen) return res.status(400).json({ ok: false, error: "Pick one of the options on this card." });
  const key = workspace + "\u0000" + job.id;
  if (decisionPicking.has(key)) return answered();
  decisionPicking.add(key);
  try {
    const hadPick = Object.prototype.hasOwnProperty.call(d, "pick");
    const oldPick = d.pick;
    const hadUpdated = Object.prototype.hasOwnProperty.call(job, "updatedAt");
    const oldUpdated = job.updatedAt;
    const movesBefore = mem.moves;
    const hadStatus = Object.prototype.hasOwnProperty.call(job, "status");
    const oldStatus = job.status;
    // Let any tap already in flight finish before writing.
    await new Promise((resolve) => setImmediate(resolve));
    // A kill, ship or other tap may have settled or answered this card while this tap waited.
    if (d.pick || job.status === "shipped" || job.status === "killed" || decisionHasRecord(job.id)) return answered();
    const room = decisionCapCheck(acct, null);
    if (!room.ok) return res.status(409).json({ ok: false, error: DECISION_FULL_LINE });
    const rec = typeof d.rec === "string" ? d.rec : "";
    const recOpt = rec ? options.filter((o) => o && o.id === rec)[0] : null;
    const at = new Date().toISOString();
    const role = decisionSeatRole(person);
    d.pick = { opt: chosen.id, seat: actorId(person), role: role, at: at, match: rec ? chosen.id === rec : null };
    job.updatedAt = at;
    const wrote = recordDecision({
      id: job.id, desk: workspace, acct: acct, seat: actorId(person), role: role, at: at,
      q: d.q, opt: chosen.id, optLabel: chosen.label, rec: recOpt ? rec : "", recLabel: recOpt ? recOpt.label : "", why: typeof d.why === "string" ? d.why : ""
    });
    const undo = function () {
      if (hadPick) d.pick = oldPick; else delete d.pick;
      if (hadUpdated) job.updatedAt = oldUpdated; else delete job.updatedAt;
      if (hadStatus) job.status = oldStatus; else delete job.status;
      dropDecision(wrote);
      mem.moves = movesBefore;
    };
    if (!wrote.ok || wrote.wrote !== true) {
      undo();
      if (wrote.code === "decisions-full") return res.status(409).json({ ok: false, error: DECISION_FULL_LINE });
      if (wrote.existing) return answered();
      return res.status(400).json({ ok: false, error: "That pick can't be saved." });
    }
    const trail = writeMove({ who: role, did: "edit", kind: "card", id: job.id, from: "desk:" + decisionDeskId(workspace), to: "decide" });
    if (!trail.ok) {
      undo();
      return res.status(503).json({ ok: false, error: "The desk can't save right now. Try again in a moment.", saved: false });
    }
    if (!(await save())) {
      undo();
      return res.status(503).json({ ok: false, error: "The desk can't save right now. Try again in a moment.", saved: false });
    }
    return res.status(200).json({ ok: true, message: "Saved. You picked " + chosen.label + ".", job: job });
  } finally {
    decisionPicking.delete(key);
  }
}

module.exports = async function handler(req, res) {
  cors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  const queueWant = req.method === "GET" ? queueReadWanted(req) : null;
  if (queueWant) {
    await readyRead();
    return readAccountQueue(req, res, queueWant);
  }
  await ready();
  if (hasCannedSeeds(mem)) require("./_lib").quietFill(function () { dropCannedSeeds(mem); });
  const workspace = namedWorkspace(req);
  if (req.method === "GET" && req.query && req.query.face != null) return readFace(req, res, workspace);
  if (!workspace) return res.status(400).json({ error: "Open a desk first." });
  const found = deskSeat(req, workspace);
  const shop = found.workspace;
  const person = found.person;
  // Every JSON answer on this desk, including a write that echoes the card.
  // Owners keep output. Every other caller loses output and result fields
  // on the copy. The stored row is not written.
  const sendJson = res.json.bind(res);
  // faceInfo only for the seat GET ?face= answers; PIN, desk-code and x-pin-only seats get none.
  const viewer = jobMask.faceViewerOf(req, workspace);
  res.json = function (body) {
    const people = (shop && shop.people) || [];
    return sendJson(jobMask.maskFaces(jobMask.maskJobsResponse(body, person, shop && shop.people), viewer ? viewer.person : null, people));
  };

  if (req.method === "GET") {
    if (!shop || !person) return refuseJobRead(res, found);
    if (req.query.audit === "1") return res.status(200).json({ workspace, audit: mem.audit.filter((a) => !a.workspace || a.workspace === workspace).slice(0, 50) });
    if (req.query.money === "1") return res.status(200).json({ workspace, money: mem.money.filter((m) => m.workspace === workspace).slice(0, 50) });
    if (req.query.inbox === "1") return res.status(200).json({ workspace, inbox: mem.inbox.filter((i) => i.workspace === workspace) });
    if (req.query.ics) {
      const job = mem.jobs.find((j) => j.id === req.query.ics && j.workspace === workspace);
      if (!job) return res.status(404).json({ error: "Job not found" });
      res.setHeader("Content-Type", "text/calendar; charset=utf-8");
      res.setHeader("Content-Disposition", "attachment; filename=\"" + job.id + ".ics\"");
      return res.status(200).send(calendarFor(job, person, shop && shop.people));
    }
    if (shop) { ensureRules(shop); ensureNouns(shop); ensurePeople(shop); }
    const rules = shop ? ensureRules(shop) : defaultRules();
    const rows = mem.jobs.filter((j) => j.workspace === workspace).map((j) => presentJob(j, person));
    const cap = rows.filter((j) => j.priority);
    const setupCards = await setupCardsPayload(req, shop, false);
    const rails = shop ? ais.railsOf(shop) : { ais: [], count: 0, rails: ais.RAILS, never: ais.NEVER.slice() };
    return res.status(200).json({
      workspace,
      desk: shop ? { slug: shop.slug, name: shop.biz || shop.name || shop.slug, does: shop.does || "", instructions: String(shop.instructions || "").trim().slice(0, 400) } : null,
      you: person ? { name: person.name, role: person.role, kind: person.kind || person.role, deskAi: !!person.deskAi } : null,
      fields: ensureFields(shop),
      rules,
      nouns: shop ? ensureNouns(shop) : defaultNouns(),
      people: shop ? require("./_lib").seatsFor(person, shop.people, publicPerson) : [],
      ais: rails.ais,
      aiRails: rails.rails,
      never: rails.never,
      widgetsOn: widgetCount(rules),
      cap,
      jobs: rows,
      setupCards: setupCards
    });
  }

  if (req.method === "POST") {
    const body = await readBody(req);
    const action = body.action || "capture";
    // A tap with no seat behind it names who tapped only as text. A name two seats on this desk share is
    // refused: never a guessed seat, never a silent nobody. (With a seat, the session's own seat is credited.)
    if (!person && shop && body.whoTapped && require("./_fields").seatNameShared(shop.people, { name: String(body.whoTapped).trim() })) {
      return res.status(409).json({ ok: false, error: "More than one seat has that name. Open your own seat to tap." });
    }
    if (action === "suggest") {
      const sugActor = seatActor(person, shop, body);
      if (refuseActor(res, body, sugActor)) return;
      const job = makeCapturedJob(workspace, shop, body, sugActor);
      qualifyJob(job, shop);
      const grok = await grokRecommend(job, shop, workspace);
      if (grok && grok.ok) addTalk(job, "grok", job.draft || "Draft on the card.", "rec", talk.aiActor("grok"));
      const cites = normalizeCites([].concat(body.citations || [], job.citations || []));
      if (cites.length) job.citations = cites;
      return res.status(200).json({
        ok: true,
        saved: false,
        grok: grok && grok.ok ? "on" : (grok && grok.reason) || "off",
        draft: job.draft || "",
        next: job.next || "",
        recs: job.recs || [],
        citations: job.citations || [],
        job: { title: job.title, kind: job.kind, notes: job.notes || "" },
        note: grok && grok.ok
          ? "Draft only. Yes puts it on the queue. Stop discards it. AIA does not send."
          : (grok && grok.reason === "needsKey"
            ? "Add your key on Connections. A Desk AI can't draft on this account yet. You can still put the work on the queue."
            : "No draft this time. You can still put the work on the queue.")
      });
    }
    if (action === "capture") {
      if (!shop) return res.status(404).json({ ok: false, error: "No desk with that name. Open one first." });
      // A signed-in seat captures as itself: who tapped is the session's seat, never the name in the body.
      // A stranger's drop (no seat) keeps the name it sent, as before.
      const capClean = faceBodyClean(body);
      const capBody = person ? Object.assign({}, capClean, { whoTapped: actorName(person, {}) }) : capClean;
      const capActor = seatActor(person, shop, capBody);
      if (refuseActor(res, body, capActor)) return;
      const capFace = faceAsk(body, person, null, workspace);
      if (capFace.error) return faceRefuse(res, capFace.error[0], capFace.error[1]);
      const jobs = makeFanOutJobs(workspace, shop, capBody, capActor);
      if (person) jobs.forEach((j) => { j.whoTapped = actorName(person, {}); j.whoTappedId = actorId(person); });
      const incomingCites = normalizeCites(body.citations || []);
      let grok = null;
      for (let i = 0; i < jobs.length; i++) {
        const job = jobs[i];
        qualifyJob(job, shop);
        if (incomingCites.length) job.citations = incomingCites;
        if (Array.isArray(body.recs) && body.recs.length && !job.recs) job.recs = body.recs.slice(0, 8);
        if (jobs.length === 1 && !job.draft) {
          grok = await grokRecommend(job, shop, workspace);
          if (grok && grok.ok) addTalk(job, "grok", job.draft || "Draft on the card.", "rec", talk.aiActor("grok"));
        } else if (job.draft) {
          addTalk(job, "grok", job.draft, "rec", talk.aiActor("grok"));
        }
        applyDeskAiDraft(job, shop, "qualify");
        holdCapturedJob(job);
        const tell = String(job.tell || "").trim();
        if (tell && !(job.thread || []).some((t) => t && t.kind === "tell" && String(t.text || "").trim() === tell)) {
          addTalk(job, job.whoTapped || job.contactName || "drop", tell, "tell", capActor);
        }
        if (job.notes && String(job.notes).trim() !== tell) addTalk(job, job.from || "capture", job.notes, "note", capActor);
        addTalk(job, "desk", job.why || "In the queue.", "rec", talk.aiActor("desk"));
      }
      const lead = jobs[0];
      if (capFace.text) {
        if (!(await faceStage(res, lead, person, capFace))) return;
        if (!faceRoom(null, workspace)) {
          await faceDropQuiet(capFace.staged.ref);
          return faceRefuse(res, 409, "faces_full");
        }
        lead.faceStamp = { by: String(person.id), h: capFace.staged.h, n: capFace.staged.n, ref: capFace.staged.ref, share: capFace.share === "helpers" ? "helpers" : "", at: new Date().toISOString() };
      }
      for (let i = jobs.length - 1; i >= 0; i--) mem.jobs.unshift(jobs[i]);
      const inboxText = jobs.length > 1
        ? (jobs.length + " cards · " + ((lead.custom && lead.custom.dropHeading) || lead.title))
        : lead.title;
      mem.inbox.unshift({ id: "in_" + Date.now().toString(36), workspace, text: inboxText, from: lead.from, at: Date.now() });
      log("Capture", inboxText, "Waiting", workspace);
      runWorkspace(mem.jobs.filter((j) => j.workspace === workspace), Date.now(), shop);
      await save();
      return res.status(201).json({
        ok: true,
        job: lead,
        jobs: jobs,
        fanOut: jobs.length,
        notify: lead.notify || [],
        crew: lead.crew || null,
        grok: grok && grok.ok ? "on" : (grok && grok.reason) || (lead.draft ? "on" : "off"),
        note: jobs.length > 1
          ? ("On the queue as " + jobs.length + " cards. You still tap Yes or Stop on each. Payments are off for now. Nothing is charged.")
          : undefined
      });
    }
    if (action === "build-log") {
      const buildSession = queueSession(req);
      if (!buildSession || !shop || shop.slug !== workspace || !person || !isOwner(person)) return refuseJobRead(res, found);
      const bodyKeys = Object.keys(body || {});
      for (let ki = 0; ki < bodyKeys.length; ki++) {
        const k = bodyKeys[ki];
        if (BUILD_MONEY_KEYS[k]) {
          return res.status(400).json({ ok: false, error: "That field is not used here." });
        }
        if (!BUILD_LOG_KEYS[k]) {
          return res.status(400).json({ ok: false, error: "That field is not used here." });
        }
      }
      if (body.step !== undefined || body.work !== undefined || body.done !== undefined || body.deploy !== undefined) {
        const refuse = function (code, error) { return res.status(code).json({ ok: false, error: error }); };
        for (let si = 0; si < bodyKeys.length; si++) {
          if (!BUILD_STEP_KEYS[bodyKeys[si]]) return refuse(400, "That field is not used here.");
        }
        if (typeof body.step !== "string" || !BUILD_STEPS[body.step] || !Object.prototype.hasOwnProperty.call(BUILD_STEPS, body.step)) {
          return refuse(400, "Step must be draft-opened, new-head, probe, named, landed, deployed, ramp, or decision.");
        }
        const hasPr = body.pr !== undefined && body.pr !== null && body.pr !== "";
        const hasWork = body.work !== undefined && body.work !== null && body.work !== "";
        if (hasPr && hasWork) return refuse(400, "Send the PR or the work name, not both.");
        if (!hasPr && !hasWork) return refuse(400, "Send the PR or a work name.");
        let stepPr = null;
        let stepWork = "";
        if (hasPr) {
          stepPr = parseBuildPr(body.pr);
          if (!stepPr) return refuse(400, "PR must be a positive whole number.");
        } else {
          if (typeof body.work !== "string" || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(body.work)) {
            return refuse(400, "Work name must be 1 to 40 lowercase letters, numbers, or dashes.");
          }
          stepWork = body.work;
        }
        let stepHead = "";
        if (body.head !== undefined && body.head !== null && body.head !== "") {
          stepHead = parseBuildSha(body.head);
          if (!stepHead) return refuse(400, "Head must be the full 40-character commit.");
        } else if (BUILD_STEP_NEEDS_HEAD[body.step]) {
          return refuse(400, "Head must be the full 40-character commit.");
        }
        let stepVerdict = "";
        if (body.verdict !== undefined && body.verdict !== null && body.verdict !== "") {
          if (typeof body.verdict !== "string" || BUILD_STEP_VERDICTS.indexOf(body.verdict) < 0) {
            return refuse(400, "The result must be PASS, FAIL, GREEN, ORANGE, RED, or HOLD.");
          }
          stepVerdict = body.verdict;
        }
        let stepDeploy = "";
        if (body.deploy !== undefined && body.deploy !== null && body.deploy !== "") {
          if (typeof body.deploy !== "string" || !/^dpl_[A-Za-z0-9]{6,40}$/.test(body.deploy)) {
            return refuse(400, "Deploy must be a dpl_ id.");
          }
          stepDeploy = body.deploy;
        }
        if (body.done !== undefined && typeof body.done !== "boolean") return refuse(400, "Done must be true or false.");
        const stepCard = findBuildStepCard(workspace, stepPr, stepWork);
        if (stepCard && stepCard.custom.buildLog.steps.length >= BUILD_STEP_MAX) {
          return refuse(409, "This card already has " + BUILD_STEP_MAX + " steps. Nothing was saved.");
        }
        const stepNow = new Date().toISOString();
        const stepRow = { step: body.step, at: stepNow, head: stepHead, verdict: stepVerdict, deploy: stepDeploy, done: body.done === true, by: actorName(person, {}) };
        const stepLine = buildStepLine(stepRow);
        const stepActor = { actorKind: "helper", actorLabel: "helper" };
        const stepTitle = "Build log: " + (stepPr ? "#" + stepPr : stepWork);
        let stepJob = stepCard;
        const stepCreated = !stepJob;
        if (stepJob) {
          stepJob.custom.buildLog.steps.push(stepRow);
          stepJob.why = stepLine;
          stepJob.result = stepLine;
          stepJob.status = "shipped";
          stepJob.waitingOn = "";
          stepJob.charged = false;
          stepJob.amount = null;
          stepJob.updatedAt = stepNow;
          stepJob.doneAt = stepNow;
          stepJob.whoTapped = actorName(person, {});
          stepJob.whoTappedId = actorId(person);
        } else {
          const stepFacts = { desk: workspace, steps: [stepRow] };
          if (stepPr) stepFacts.pr = stepPr;
          else stepFacts.work = stepWork;
          stepJob = {
            id: "job_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
            workspace: workspace,
            title: stepTitle,
            why: stepLine,
            result: stepLine,
            status: "shipped",
            waitingOn: "",
            charged: false,
            amount: null,
            from: "build-log",
            kind: "note",
            createdAt: stepNow,
            updatedAt: stepNow,
            doneAt: stepNow,
            custom: { buildLog: stepFacts },
            thread: [],
            whoTapped: actorName(person, {}),
            whoTappedId: actorId(person)
          };
          mem.jobs.unshift(stepJob);
        }
        addTalk(stepJob, "helper", stepLine, "note", stepActor);
        log("Build", stepTitle + " · " + stepLine, "OK", workspace);
        await save();
        return res.status(stepCreated ? 201 : 200).json({
          ok: true,
          created: stepCreated,
          charged: false,
          sent: false,
          step: stepRow,
          job: {
            id: stepJob.id,
            title: stepJob.title,
            status: stepJob.status,
            workspace: stepJob.workspace,
            why: stepJob.why,
            result: stepJob.result,
            custom: { buildLog: stepJob.custom.buildLog },
            thread: stepJob.thread || []
          }
        });
      }
      const pr = parseBuildPr(body.pr);
      if (!pr) return res.status(400).json({ ok: false, error: "PR must be a positive whole number." });
      const head = parseBuildSha(body.head);
      if (!head) return res.status(400).json({ ok: false, error: "Head must be the full 40-character commit." });
      let mainSha = "";
      if (body.mainSha != null && String(body.mainSha).trim() !== "") {
        mainSha = parseBuildSha(body.mainSha);
        if (!mainSha) return res.status(400).json({ ok: false, error: "Main must be the full 40-character commit." });
      }
      let verdict = "";
      if (body.verdict != null && String(body.verdict).trim() !== "") {
        verdict = String(body.verdict).trim();
        if (BUILD_VERDICTS.indexOf(verdict) < 0) return res.status(400).json({ ok: false, error: "The result must be PASS, FAIL, GREEN, ORANGE, or RED." });
      }
      const logStatus = String(body.status == null ? "" : body.status).trim();
      if (!isBuildLogStatus(logStatus)) return res.status(400).json({ ok: false, error: "Status must be landed, draft, hold, or waiting on you." });
      const name = clipPlain(body.name, 80);
      if (!name) return res.status(400).json({ ok: false, error: "Give the work a short name." });
      const hold = body.hold == null || String(body.hold).trim() === "" ? "" : clipPlain(body.hold, 200);
      const facts = { desk: workspace, pr: pr, head: head, status: logStatus, name: name };
      if (mainSha) facts.mainSha = mainSha;
      if (verdict) facts.verdict = verdict;
      if (hold) facts.hold = hold;
      const title = buildLogTitle(logStatus, name, pr);
      const why = buildLogWhy(facts);
      const helperActor = { actorKind: "helper", actorLabel: "helper" };
      const existing = findBuildLogJob(workspace, pr, head);
      const now = new Date().toISOString();
      const bornStatus = "shipped";
      function presentBuild(job, created) {
        return {
          ok: true,
          created: created,
          charged: false,
          sent: false,
          job: {
            id: job.id,
            title: job.title,
            status: job.status,
            workspace: job.workspace,
            why: job.why,
            result: job.result,
            custom: { buildLog: job.custom.buildLog },
            thread: job.thread || []
          }
        };
      }
      if (existing) {
        existing.title = title;
        existing.why = why;
        existing.result = why;
        existing.status = bornStatus;
        existing.waitingOn = "";
        existing.charged = false;
        existing.amount = null;
        existing.updatedAt = now;
        existing.doneAt = now;
        existing.custom = existing.custom && typeof existing.custom === "object" ? existing.custom : {};
        existing.custom.buildLog = facts;
        existing.whoTapped = actorName(person, {});
        existing.whoTappedId = actorId(person);
        addTalk(existing, "helper", why, "note", helperActor);
        log("Build", title, "OK", workspace);
        await save();
        return res.status(200).json(presentBuild(existing, false));
      }
      const job = {
        id: "job_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        workspace: workspace,
        title: title,
        why: why,
        result: why,
        status: bornStatus,
        waitingOn: "",
        charged: false,
        amount: null,
        from: "build-log",
        kind: "note",
        createdAt: now,
        updatedAt: now,
        doneAt: now,
        custom: { buildLog: facts },
        thread: [],
        whoTapped: actorName(person, {}),
        whoTappedId: actorId(person)
      };
      addTalk(job, "helper", why, "note", helperActor);
      mem.jobs.unshift(job);
      log("Build", title, "OK", workspace);
      await save();
      return res.status(201).json(presentBuild(job, true));
    }
    // Every action below reads or changes a card, so it needs a seat on this desk.

    // A desk name and a card id alone get the same reply as a missing desk, before the card is looked up.
    // Capture above stays open for the public drop.
    // A shared name with no seat already answered 409 above, and only when that name is actually shared.
    // A stranger who names one seat, or names nobody, still gets the missing-desk reply here (reply included).
    if (action === "decide-card") {
      if (!shop || shop.slug !== workspace || !person) return refuseJobRead(res, found);
      return decideCardCreate(req, res, workspace, shop, person, body);
    }
    if (!shop || !person) return refuseJobRead(res, found);
    const actor = seatActor(person, shop, body);
    if (refuseActor(res, body, actor)) return;
    const job = mem.jobs.find((j) => j.id === body.id && j.workspace === workspace);
    if (!job) return res.status(404).json({ error: "Job not found" });
    const face = FACE_MERGE[action] ? faceAsk(body, person, job, workspace) : { none: true };
    if (face.error) return faceRefuse(res, face.error[0], face.error[1]);
    if (action === "decide") {
      if (shop.slug !== workspace) return refuseJobRead(res, found);
      return decidePick(res, workspace, shop, person, job, body);
    }
    if (action === "kill") {
      if (actorBlocked(person)) return res.status(403).json({ ok: false, error: "Desk AIs never Stop. A person taps Kill.", never: ais.NEVER.slice(), job });
      if (shop && !isOwner(person)) return res.status(403).json({ ok: false, error: "Only the owner can Stop a live job.", job });
      if (!body.confirm) return res.status(409).json({ ok: false, error: "Kill needs a second tap from the owner.", job });
      if (!(await faceMerge(res, job, body, person, face))) return;
      job.status = "killed";
      markFlow(job, "kill");
      job.killReason = body.killReason || job.killReason || "Owner kill";
      job.whoTapped = actorName(person, body);
      job.whoTappedId = actorId(person);
      job.log = (job.log || []).concat(["Killed · " + job.killReason]);
      log("Desk AI", "Killed · " + job.title, "Stopped", workspace);
      await save();
      return res.status(200).json({ ok: true, job });
    }
    if (action === "qualify") {
      if (!(await faceMerge(res, job, body, person, face))) return;
      qualifyJob(job, shop);
      if (body.why) job.why = body.why;
      const grok = await grokRecommend(job, shop, workspace);
      if (grok && grok.ok) addTalk(job, "grok", job.draft || "Draft on the card.", "rec", talk.aiActor("grok"));
      applyDeskAiDraft(job, shop, "qualify");
      log("Qualify", job.title, "Waiting", workspace);
      await save();
      return res.status(200).json({ ok: true, job, grok: grok && grok.ok ? "on" : (grok && grok.reason) || "off" });
    }
    if (action === "recommend") {
      qualifyJob(job, shop);
      const grok = await grokRecommend(job, shop, workspace);
      if (grok && grok.ok) addTalk(job, "grok", job.draft || "Draft on the card.", "rec", talk.aiActor("grok"));
      else recommend(job, [], shop);
      applyDeskAiDraft(job, shop, "qualify");
      stampDeskAi(job, shop);
      log("Desk", "Grok recs · " + job.title, grok && grok.ok ? "OK" : "Hold", workspace);
      await save();
      return res.status(200).json({ ok: true, job, grok: grok && grok.ok ? "on" : (grok && grok.reason) || "off" });
    }
    if (action === "say") {
      const text = String(body.text || body.notes || "").trim();
      if (!text) return res.status(400).json({ error: "Type the note." });
      addTalk(job, actorName(person, body), text, body.kind || "note", actor);
      job.log = (job.log || []).concat(["Note"]);
      log("Desk", "Note · " + job.title, "OK", workspace);
      await save();
      return res.status(200).json({ ok: true, job });
    }
    if (action === "reply") {
      if (actorBlocked(person)) return res.status(403).json({ ok: false, error: "Desk AIs never reply as Yes. A person types on the card.", never: ais.NEVER.slice(), job });
      if (!person) return res.status(403).json({ ok: false, error: "Open this desk to reply.", job });
      const text = String(body.text || body.notes || body.reply || "").trim();
      if (!text) return res.status(400).json({ error: "Type a reply on the card." });
      if (!(await faceStage(res, job, person, face))) return;
      const said = talk.talkEntry({
        actorKind: actor.actorKind,
        actorLabel: actor.actorLabel,
        from: actorName(person, body),
        text: text,
        kind: "reply"
      });
      addTalk(job, actorName(person, body), text, "reply", actor);
      job.replies = (job.replies || []).concat([said || {
        from: actorName(person, body),
        text: text,
        at: new Date().toISOString(),
        actorKind: actor.actorKind,
        actorLabel: actor.actorLabel,
        input: text,
        output: ""
      }]).slice(-20);
      applyImplement(job, shop, { implement: text, notes: text });
      if (body.custom && typeof body.custom === "object" && !(await faceMerge(res, job, body, person, face))) return;
      const wasWaiting = String(job.waitingOn || "").toLowerCase();
      qualifyJob(job, shop);
      const miss = missingOf(job);
      if ((wasWaiting === "info" || wasWaiting === "helper") && !miss.length) {
        job.waitingOn = "person";
        applyRules(job, shop, "do");
      }
      if (job.status === "shipped" || job.status === "killed") job.status = "waiting";
      job.charged = false;
      job.whoTapped = actorName(person, body);
      job.whoTappedId = actorId(person);
      job.log = (job.log || []).concat(["Reply on the card"]);
      job.next = job.next || "Reply is on the card. Yes / Stop / Kill stay human. Nothing sent alone.";
      if (!/nothing sent/i.test(String(job.next))) {
        job.next = String(job.next).replace(/\.\s*$/, "") + ". Nothing sent alone.";
      }
      log("Desk", "Reply · " + job.title, "OK", workspace);
      await save();
      return res.status(200).json({ ok: true, job, sent: false, shipped: false, charged: false });
    }
    if (action === "ask") {
      const text = String(body.text || "").trim() || "Need a bit more before this can go.";
      addTalk(job, actorName(person, body), text, "ask", actor);
      job.waitingOn = "info";
      job.why = text;
      job.next = "Waiting on an answer. Then Yes or Stop.";
      recommend(job);
      log("Desk", "Asked · " + job.title, "Waiting", workspace);
      await save();
      return res.status(200).json({ ok: true, job });
    }
    if (action === "fill") {
      if (!(await faceMerge(res, job, body, person, face))) return;
      clock.applyClock(job, body);
      if (!job.custom) job.custom = {};
      if (body.key) job.custom[slugField(body.key)] = body.value == null ? "" : String(body.value).slice(0, 200);
      addTalk(job, actorName(person, body), "Updated " + (body.key || "fields"), "note", actor);
      qualifyJob(job, shop);
      log("Desk", "Fill · " + job.title, "OK", workspace);
      await save();
      return res.status(200).json({ ok: true, job, fields: ensureFields(shop), clock: clock.clockOf(job) });
    }
    if (action === "schedule" || action === "due" || action === "expire" || action === "snooze") {
      if (action === "snooze") clock.snoozeJob(job, body);
      else clock.applyClock(job, body);
      clock.tickClock(job);
      const line = action === "snooze"
        ? "Snoozed to " + (job.due || "later") + "."
        : (clock.clockLine(job) || "Times saved on the card.");
      addTalk(job, actorName(person, body), line, "note", actor);
      job.log = (job.log || []).concat(["Clock"]);
      job.whoTapped = actorName(person, body);
      job.whoTappedId = actorId(person);
      qualifyJob(job, shop);
      log("Desk", "Clock · " + job.title, "OK", workspace);
      await save();
      return res.status(200).json({ ok: true, job, clock: clock.clockOf(job) });
    }
    if (action === "define-field") {
      if (shop && !isOwner(person)) return res.status(403).json({ error: "Only the owner can add a field." });
      if (!shop) return res.status(404).json({ error: "Open a desk first so fields have a home." });
      const label = String(body.label || "").trim();
      if (!label) return res.status(400).json({ error: "Name the field." });
      const fields = ensureFields(shop);
      const key = slugField(body.key || label);
      if (fields.some((f) => f.key === key)) return res.status(409).json({ error: "That field is already on this desk.", fields });
      if (fields.length >= 12) return res.status(409).json({ error: "Twelve fields is enough on one desk." });
      const type = body.type === "number" || body.type === "yesno" ? body.type : "text";
      fields.push({ key, label, type });
      shop.fields = fields;
      log("Desk", "Field · " + label, "OK", workspace);
      await save();
      return res.status(201).json({ ok: true, fields, workspace: shop.slug });
    }
    if (action === "ship") {
      if (actorBlocked(person)) return res.status(403).json({ ok: false, error: "Desk AIs never Yes themselves. No silent money or mail. A person taps Yes.", never: ais.NEVER.slice(), job });
      if (!(await faceMerge(res, job, body, person, face))) return;
      const amount = Number(body.amount || job.amount || job.ask || 0);
      const rules = shop ? ensureRules(shop) : [];
      const holdAt = shop ? moneyWaitOf(rules) : null;
      const stopHit = ruleWantsStop(rules, job, "do") || ruleWantsStop(rules, job, "collect");
      const waitHit = moneyNeedsOwner(amount, holdAt) || ruleWantsOwner(rules, job, "do") || ruleWantsOwner(rules, job, "collect");
      const waitLine = ruleWhy(rules, job, "do") || ruleWhy(rules, job, "collect") || "Waiting on the owner.";
      if ((stopHit || waitHit) && !body.confirm) {
        job.status = "held"; job.amount = amount; job.rail = "held"; job.why = waitLine;
        log("Rail", "Held · " + job.title + " · owner rule", "Waiting", workspace);
        await save();
        return res.status(409).json({ ok: false, error: waitLine, job });
      }
      if ((stopHit || waitHit) && shop && !isOwner(person)) {
        job.status = "held"; job.amount = amount; job.rail = "held"; job.why = waitLine;
        await save();
        return res.status(403).json({ ok: false, error: waitLine, job });
      }
      const nextJob = thenAfterYes(job, shop);
      if (nextJob) mem.jobs.unshift(nextJob);
      const provider = body.provider || job.provider || (job.pack === "home" ? "calendar" : null);
      if (job.pack === "home" || provider === "calendar") { job.ics = icsOf(job); job.artifact = "calendar"; }
      const pipe = pipesFor(workspace).find((c) => !provider || c.provider === provider);
      if (provider === "calendar") {
        job.dispatch = { demo: true, provider: "calendar", note: "Calendar file ready on the card. Google write stays off until GOOGLE_CLIENT_ID is on the box." };
      } else if (pipe && pipe.provider === "whatnot") {
        job.dispatch = { demo: true, note: "Whatnot is off for now." };
      } else if (pipe && pipe.provider === "webhook") {
        job.dispatch = await fireWebhook(pipe.hook, { event: "do", action: "ship", job: { id: job.id, title: job.title, draft: job.draft, amount: job.amount }, writeback: hookUrl(workspace) });
      } else if (pipe && pipe.live) {
        job.dispatch = { queued: true, provider: pipe.provider, acts: PROVIDERS[pipe.provider].acts };
      } else {
        job.dispatch = { demo: true, note: "No live connection. It stays on the desk." };
      }
      if (!pipeWroteBack(job.dispatch)) {
        job.status = "out";
        job.offDesk = true;
        job.awaiting = "writeback";
        job.amount = amount || job.amount;
        job.whoTapped = actorName(person, body);
        job.whoTappedId = actorId(person);
        job.rail = "out";
        job.step = "Do";
        job.next = "Off the desk. Waiting on write-back, or tap Done off desk / Needs a hand.";
        job.log = (job.log || []).concat(["Out · waiting on write-back"]);
        addTalk(job, actorName(person, body), "Sent off the desk. Confirm when it is done.", "note", actor);
        log(pipe ? pipe.label : "Desk", "Out · " + job.title, "Waiting", workspace);
        await save();
        return res.status(200).json({ ok: true, job, nextJob: nextJob || undefined, awaiting: "writeback" });
      }
      job.status = "shipped";
      job.amount = amount || job.amount;
      job.whoTapped = actorName(person, body);
      job.whoTappedId = actorId(person);
      job.rail = moneyNeedsOwner(amount, holdAt) ? "owner-confirmed" : "sent";
      job.step = "Collect";
      markFlow(job, "collect");
      job.log = (job.log || []).concat([moneyNeedsOwner(amount, holdAt) ? "Owner confirmed" : "Shipped"]);
      // Collect is on HOLD: Ship never writes a money row.
      log(pipe ? pipe.label : "Desk AI", "Shipped · " + job.title, "OK", workspace);
      await save();
      return res.status(200).json({ ok: true, job, nextJob: nextJob || undefined });
    }
    if (action === "bind-ai" || action === "set-ai" || action === "assign-ai") {
      if (!shop) return res.status(404).json({ error: "Open a desk first.", job });
      if (actorBlocked(person)) return res.status(403).json({ ok: false, error: "Desk AIs never assign themselves. A person taps.", never: ais.NEVER.slice(), job });
      if (!isOwner(person)) return res.status(403).json({ ok: false, error: "Only the owner can pick which desk AI owns this card.", job });
      const hint = body.ai || body.aiId || body.name || body.deskAi || "";
      const picked = ais.findDeskAi(shop, hint);
      if (!picked) return res.status(404).json({ ok: false, error: "Name a desk AI already on this desk.", job });
      stampDeskAi(job, shop, picked);
      if (job.agentDrafted || (job.agentDraft && job.agentDraft.deskAi)) {
        const who = ais.findAiSeat(shop, picked) || {
          name: picked.name,
          crew: picked.role,
          deskAi: true,
          status: "approved",
          kind: "agent",
          role: "agent",
          prompt: picked.prompt,
          does: picked.does,
          never: picked.never,
          steps: picked.steps
        };
        job.agentDrafted = false;
        agentDraft(job, who);
      }
      job.whoTapped = actorName(person, body);
      job.whoTappedId = actorId(person);
      job.next = picked.name + " owns the next step on this card. Nothing goes out without your Yes.";
      addTalk(job, actorName(person, body), "Desk AI on this card · " + picked.name + ".", "note", actor);
      job.log = (job.log || []).concat(["Desk AI · " + picked.name]);
      log("Desk", "Desk AI · " + job.title + " · " + picked.name, "OK", workspace);
      await save();
      return res.status(200).json({ ok: true, job, ai: ais.publicAi(picked), charged: false, sent: false });
    }
    if (action === "assign") {
      if (!shop) return res.status(404).json({ error: "Open a desk first.", job });
      if (actorBlocked(person)) return res.status(403).json({ ok: false, error: "Desk AIs never hand work. A person taps.", never: ais.NEVER.slice(), job });
      const people = shop.people || [];
      const want = String(body.name || body.assignee || body.to || "").trim();
      const whoPerson = require("./_fields").seatFor(people, want);
      if (!whoPerson && want && people.filter((p) => p && String(p.name || "").toLowerCase() === want.toLowerCase()).length > 1) {
        return res.status(409).json({ error: "More than one seat has that name. Hand it by seat id.", job });
      }
      if (!whoPerson) return res.status(404).json({ error: "Name someone already on People.", job });
      applyHandoff(job, whoPerson, shop);
      job.whoTapped = actorName(person, body);
      job.whoTappedId = actorId(person);
      addTalk(job, actorName(person, body), "Handed to " + whoPerson.name + ".", "note", actor);
      markFlow(job, "handoff");
      job.log = (job.log || []).concat(["Assigned · " + whoPerson.name]);
      log("Desk", "Assigned · " + job.title + " · " + whoPerson.name, "Waiting", workspace);
      await save();
      return res.status(200).json({ ok: true, job });
    }
    if (action === "carry") {
      if (actorBlocked(person)) return res.status(403).json({ ok: false, error: "Desk AIs never Yes. A person taps Done.", never: ais.NEVER.slice(), job });
      const rules = shop ? ensureRules(shop) : [];
      const holdAt = shop ? moneyWaitOf(rules) : null;
      const amount = Number(job.amount || job.ask || 0);
      const waitHit = moneyNeedsOwner(amount, holdAt) || ruleWantsOwner(rules, job, "do") || ruleWantsStop(rules, job, "do") || ruleWantsOwner(rules, job, "follow") || ruleWantsStop(rules, job, "follow");
      if (waitHit && shop && !isOwner(person)) return res.status(403).json({ ok: false, error: ruleWhy(rules, job, "do") || ruleWhy(rules, job, "follow") || "Waiting on the owner to mark this done.", job });
      const note = String(body.text || body.notes || "Done by hand.").trim();
      job.carried = true;
      markDone(job, person, body, "hand", shop);
      job.followNote = note;
      job.dispatch = { demo: false, carried: true, how: "hand", note: "Done by hand on this desk." };
      markFlow(job, "follow");
      addTalk(job, actorName(person, body), note, "follow", actor);
      job.log = (job.log || []).concat(["Carried · " + note]);
      log("Desk", "Carried · " + job.title, "OK", workspace);
      await save();
      return res.status(200).json({ ok: true, job });
    }
    if (action === "done") {
      if (actorBlocked(person)) return res.status(403).json({ ok: false, error: "Desk AIs never Yes. A person taps Done.", never: ais.NEVER.slice(), job });
      const note = markDone(job, person, body, body.how || "off-desk", shop);
      markFlow(job, "follow");
      addTalk(job, actorName(person, body), note, "follow", actor);
      job.log = (job.log || []).concat(["Done · " + (job.doneHow || "off-desk")]);
      log("Desk", "Done · " + job.title, "OK", workspace);
      await save();
      return res.status(200).json({ ok: true, job });
    }
    if (action === "hand") {
      const note = markHand(job, person, body);
      markFlow(job, "handoff");
      addTalk(job, actorName(person, body), note, "ask", actor);
      job.log = (job.log || []).concat(["Needs a hand"]);
      log("Desk", "Hand · " + job.title, "Waiting", workspace);
      await save();
      return res.status(200).json({ ok: true, job });
    }
    if (action === "priority" || action === "cap" || action === "uncap") {
      const off = action === "uncap" || body.on === false || body.on === 0 || body.off === true;
      if (!off) {
        const onDesk = mem.jobs.filter((j) => j && j.workspace === workspace && isPriorityJob(j)).length;
        if (!isPriorityJob(job) && onDesk >= 8) return res.status(409).json({ ok: false, error: "Eight cap cards on this desk. Take one off the pyramid first.", job });
        job.priority = true;
        job.cap = true;
        job.priorityAt = new Date().toISOString();
        job.priorityBy = actorName(person, body);
        addTalk(job, actorName(person, body), "On the cap. Orange. Do this first.", "note", actor);
        job.log = (job.log || []).concat(["Cap"]);
        log("Desk", "Cap · " + job.title, "OK", workspace);
      } else {
        job.priority = false;
        job.cap = false;
        job.priorityAt = null;
        addTalk(job, actorName(person, body), "Off the cap.", "note", actor);
        job.log = (job.log || []).concat(["Off cap"]);
        log("Desk", "Off cap · " + job.title, "OK", workspace);
      }
      job.whoTapped = actorName(person, body);
      job.whoTappedId = actorId(person);
      await save();
      return res.status(200).json({ ok: true, job, needs: needsOf(job, { staff: person && person.role === "employee" }) });
    }
    return res.status(400).json({ error: "action must be capture, build-log, qualify, recommend, ship, kill, say, reply, ask, fill, define-field, assign, bind-ai, carry, done, hand, priority, schedule, or snooze" });
  }
  return res.status(405).json({ error: "Use GET or POST" });
};

// Store guard: no saving request answers 2xx while its write was refused.
module.exports = require("./_lib").guardStore(module.exports);
