const { cors, mem, log, save, ready, slugify, readBody, deskSeat } = require("./_lib");
const { deskClosed, deskClosedMessage } = require("./_desk");
const { qualifyJob, applyRules } = require("./_engine");
const { makeCapturedJob, addTalk } = require("./_fields");
const talk = require("./_talk");
const { applyDeskAiDraft } = require("./_handoff");
const mail = require("./_aia-mail");
const jobMask = require("./_job-mask");

function eventOf(body) {
  const raw = String(body.event || body.action || body.status || "update").toLowerCase();
  if (/need[s]?\s*a?\s*hand|manual|by[\s-]?hand|retry|reopen/.test(raw)) return "hand";
  if (/\b(sold|paid)\b/.test(raw)) return "collect";
  if (/booked|done|complete|shipped|confirmed/.test(raw)) return "done";
  if (/fail|error|cancel|kill|stop/.test(raw)) return "kill";
  if (/capture|new|create|intake/.test(raw)) return "capture";
  return "update";
}

// Collect is on HOLD. Any paid/sold word in event, action, or status (unpaid too)
// gets the HOLD reply and writes nothing: no card change, no money row, no save.
const COLLECT_HOLD = "Collect stays HOLD until Yes + a real money pipe. Nothing was charged or written.";
function moneyWord(body) {
  return [body.event, body.action, body.status].some((v) => /paid|sold/i.test(String(v == null ? "" : v)));
}

// A person's Kill (jobs.js) sets status killed and writes a "kill" flow row. A pipe stop
// sets status killed with no flow row, so only the person's Kill counts here.
// A pipe never changes that card: 409, an error code only, and nothing is written.
function killedByPerson(job) {
  return !!job && job.status === "killed" && (job.flow || []).some((f) => f && f.step === "kill");
}
function refuseKilled(res) {
  return res.status(409).json({ ok: false, error: "killed" });
}

function finishDone(job, body, how) {
  const note = String(body.notes || body.text || body.reason || "Pipe confirmed done.").trim();
  job.status = "shipped";
  job.doneHow = how;
  job.doneAt = new Date().toISOString();
  job.doneBy = body.who || body.provider || "webhook";
  job.doneById = "";
  job.awaiting = null;
  job.offDesk = false;
  job.followed = true;
  job.followNote = note;
  job.step = "Follow";
  job.rail = "done";
  job.whoTapped = job.doneBy;
  job.whoTappedId = "";
  job.dispatch = { provider: body.provider || "webhook", inbound: true, demo: false, done: true, how: how };
  addTalk(job, job.doneBy, note, "follow", talk.extActor(job.doneBy || "webhook"));
  return note;
}

function applyStatusRules(job, workspace) {
  const shop = (mem.workspaces || []).find((w) => w && w.slug === workspace) || null;
  if (shop) applyRules(job, shop, "status");
  return job;
}

// Same seat helper as GET /api/jobs. A waiting seat is not a seat.
function hasSeat(req, workspace) {
  const found = deskSeat(req, workspace);
  return !!(found && found.person);
}

// No seat: ok, the job id, and the card status. The event name stays so a pipe can
// tell a capture from an update. The card, photoUrl, files, and the file book stay off.
function answer(res, code, req, workspace, event, job) {
  if (hasSeat(req, workspace)) {
    // Same face mask as GET /api/jobs: faceStamp never leaves; faceInfo by seat.
    // faceInfo only for the seat GET /api/jobs?face= answers (jobMask.faceViewerOf); PIN,
    // desk-code and x-pin-only seats get none, the same as their ?face= 404.
    const seat = jobMask.faceViewerOf(req, workspace) || { person: null, workspace: deskSeat(req, workspace).workspace };
    job = jobMask.maskFaces(job, seat.person, (seat.workspace && seat.workspace.people) || []);
    const caller = deskSeat(req, workspace);
    if (!jobMask.seatSeesJobOutput(caller && caller.person)) job = jobMask.stripJobOutput(job);
  }
  if (hasSeat(req, workspace)) return res.status(code).json({ ok: true, event: event, job: job });
  return res.status(code).json({ ok: true, id: job.id, status: job.status || "", event: event });
}

module.exports = async function handler(req, res) {
  cors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  await ready();

  if (req.method !== "POST") {
    return res.status(200).json({
      ok: true,
      use: "POST",
      events: ["capture", "update", "do", "done", "hand", "collect", "kill", "mail"],
      inbound: "POST to /api/hook with to: local@account.aia — Drop / Capture on that desk. Automations can trigger from inbound.",
      send: "hold",
      mx: mail.statusOf(),
      note: "Write back done when the work finished off the desk. Write back hand when a person still has to finish it. Owner still owns Stop. .aia identities work on the desk now. Internet mail is off until mail delivery is connected."
    });
  }

  const body = await readBody(req);
  if (mail.wantsSend(body)) {
    return res.status(409).json(mail.sendHold());
  }
  const toAddr = body.to || body.recipient || body.address || req.query.to || "";
  const identity = toAddr ? mail.findByAddress(toAddr) : null;
  if (toAddr && /\.aia$/i.test(String(toAddr).trim()) && !identity) {
    const parsed = mail.parseAddress(toAddr);
    return res.status(400).json({
      ok: false,
      error: parsed.ok ? ("No .aia email identity for " + parsed.address + ".") : parsed.error,
      mx: mail.statusOf()
    });
  }
  const workspace = slugify(req.headers["x-workspace"] || req.query.workspace || body.workspace || (identity && identity.workspace) || "");
  if (!workspace) return res.status(400).json({ ok: false, error: "Name the desk or send to a .aia email." });
  const shop = (mem.workspaces || []).find((w) => w && w.slug === workspace) || null;
  if (!shop) {
    return res.status(400).json({
      ok: false,
      error: "No desk with that name.",
      mx: mail.statusOf()
    });
  }
  const event = identity ? "capture" : eventOf(body);
  if (event === "collect" || moneyWord(body)) {
    return res.status(409).json({ ok: false, hold: true, collect: "hold", charged: false, event: "collect", error: COLLECT_HOLD });
  }
  const title = body.title || body.item || body.name || body.notes || "Pipe update";

  let job = null;
  if (body.id || body.jobId) {
    job = mem.jobs.find((j) => j.workspace === workspace && (j.id === body.id || j.id === body.jobId));
  }
  if (!job && body.externalId) {
    job = mem.jobs.find((j) => j.workspace === workspace && j.externalId === String(body.externalId));
  }

  if (event === "capture" || !job) {
    if (deskClosed(shop)) {
      return res.status(409).json({ ok: false, error: deskClosedMessage(shop), closed: true });
    }
    const inbound = identity ? mail.inboundPayload(body, identity) : {};
    const pipeActor = talk.extActor((identity && "aia-mail") || body.provider || body.from || "webhook");
    job = makeCapturedJob(workspace, shop, Object.assign({}, body, inbound, {
      title: inbound.title || title,
      why: inbound.why || body.why || "In from a connection.",
      from: inbound.from || body.from || body.provider || "webhook",
      notes: inbound.notes || body.notes || body.text || "",
      lane: inbound.lane || body.lane || (identity ? "in" : "ext"),
      kind: inbound.kind || body.kind
    }), pipeActor);
    job.log = [identity ? ("Mail · " + identity.address) : "Captured from a hook"];
    job.provider = (identity && "aia-mail") || body.provider || job.provider || "webhook";
    if (identity) {
      job.aiaMail = identity.address;
      job.to = identity.address;
      job.kind = job.kind || "email";
      job.custom = Object.assign({}, job.custom || {}, inbound.custom || {});
      const box = String(identity.address || "").toLowerCase();
      if (job.assignee && String(job.assignee).toLowerCase() === box) { delete job.assignee; delete job.assigneeId; }
      if (identity.bind === "ai" && identity.aiName) { job.assignee = identity.aiName; delete job.assigneeId; }
    }
    qualifyJob(job, shop);
    try {
      const { grokRecommend } = require("./_grok");
      const grok = await grokRecommend(job, shop, workspace);
      if (grok && grok.ok) addTalk(job, "grok", job.draft || "Draft on the card.", "rec", talk.aiActor("grok"));
      else if (grok && grok.reason === "needsKey") job.draftReason = "needsKey";
    } catch (e) {}
    applyDeskAiDraft(job, shop, "qualify");
    const tell = String(job.tell || "").trim();
    if (tell && !(job.thread || []).some((t) => t && t.kind === "tell" && String(t.text || "").trim() === tell)) {
      addTalk(job, job.whoTapped || job.contactName || "drop", tell, "tell", pipeActor);
    }
    if (job.notes && String(job.notes).trim() !== tell) addTalk(job, job.from || "pipe", job.notes, "note", pipeActor);
    mem.jobs.unshift(job);
    mem.inbox.unshift({
      id: "in_" + Date.now().toString(36),
      workspace,
      text: job.title,
      from: job.from,
      at: Date.now()
    });
    log("Pipe", "In · " + job.title, "Waiting", workspace);
    await save();
    return answer(res, 201, req, workspace, "capture", job);
  }

  if (event === "kill") {
    if (killedByPerson(job)) return refuseKilled(res);
    job.status = "killed";
    job.awaiting = null;
    job.offDesk = false;
    job.killReason = body.reason || body.killReason || "Pipe said stop";
    job.whoTapped = body.who || body.provider || "webhook";
    job.whoTappedId = "";
    job.log = (job.log || []).concat(["Pipe stop"]);
    log("Pipe", "Stop · " + job.title, "Stopped", workspace);
    await save();
    return answer(res, 200, req, workspace, "kill", job);
  }

  if (event === "hand") {
    if (killedByPerson(job)) return refuseKilled(res);
    const note = String(body.notes || body.text || body.reason || "Pipe could not finish. Needs a hand.").trim();
    job.status = "exception";
    job.awaiting = null;
    job.offDesk = false;
    job.waitingOn = "owner";
    job.why = note;
    job.next = "Do this by hand. Then tap Done off desk.";
    job.rail = "hand";
    job.step = "Do";
    job.whoTapped = body.who || body.provider || "webhook";
    job.whoTappedId = "";
    addTalk(job, job.whoTapped, note, "ask", talk.extActor(job.whoTapped || "webhook"));
    job.log = (job.log || []).concat(["Pipe · needs a hand"]);
    log("Pipe", "Hand · " + job.title, "Waiting", workspace);
    await save();
    return answer(res, 200, req, workspace, "hand", job);
  }

  if (event === "done") {
    if (killedByPerson(job)) return refuseKilled(res);
    finishDone(job, body, body.how || "pipe");
    applyStatusRules(job, workspace);
    job.log = (job.log || []).concat(["Pipe wrote back · done"]);
    log("Pipe", "Done · " + job.title, "OK", workspace);
    await save();
    return answer(res, 200, req, workspace, "done", job);
  }

  if (killedByPerson(job)) return refuseKilled(res);
  job.notes = body.notes || job.notes;
  if (body.status) job.pipeStatus = String(body.status).slice(0, 80);
  if (String(body.event || "").toLowerCase() === "do") {
    job.status = "out";
    job.offDesk = true;
    job.awaiting = "writeback";
    job.next = "Off the desk. Waiting on write-back.";
  }
  job.log = (job.log || []).concat(["Pipe update"]);
  addTalk(job, body.who || body.provider || "webhook", body.notes || body.text || "Pipe update.", "note", talk.extActor(body.who || body.provider || "webhook"));
  log("Pipe", "Update · " + job.title, "OK", workspace);
  await save();
  return answer(res, 200, req, workspace, "update", job);
};

// Store guard: no saving request answers 2xx while its write was refused.
module.exports = require("./_lib").guardStore(module.exports);
