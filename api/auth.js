const crypto = require("crypto");
const {
  cors, mem, log, save, ready, slugify, hashPin, workspaceOf, readBody,
  ensurePeople, publicPerson, personOf, isOwner, ensureNouns, setWorkspaceNouns, ensureRules
} = require("./_lib");
const { ensureFields, applyFieldList, ensureCreations, publicCreation, addCreation } = require("./_fields");
const { qualifyJob } = require("./_engine");
const { inviteSeat, requestSeat, setSeatStatus, seatOffRefused, ensureAccount, createOwnerAccount, publicPlan,
  loginWithEmail, looksLikeEmail, emailTaken, emailOf, applyAccountDetails, setAccountPassword, passwordOk, homeAccount, accountForDesk, passwordMatches
} = require("./_account");
const libx = require("./_lib");
const ais = require("./_ais");
const net = require("./_aia-net");

// viewer: the seat asking. Not the owner: other seats are name and role only (libx.viewSeat).
function publicWorkspace(row, viewer, ownAccountId) {
  const rails = ais.railsOf(row);
  return {
    slug: row.slug,
    name: row.name,
    biz: row.biz,
    city: row.city,
    model: row.model,
    does: row.does || "",
    instructions: String(row.instructions || "").trim().slice(0, 400),
    people: libx.seatsFor(viewer, row.people, publicPerson, ownAccountId),
    nouns: ensureNouns(row),
    rules: ensureRules(row),
    fields: ensureFields(row),
    creations: ensureCreations(row).map(publicCreation).filter(Boolean),
    ais: rails.ais,
    aiRails: rails.rails,
    pack: row.pack || "",
    packName: row.packName || "",
    aia: rails.aia,
    internet: net.INTERNET,
    net: rails.net
  };
}

function youOf(person, ownAccountId) { return libx.viewSeat(publicPerson(person), person, person, ownAccountId); }
function ownIdOf(person, row, req) { const acc = person && row ? homeAccount(person, row, req) : null; return acc ? acc.id : ""; }

function applyCustomOpen(row, body) {
  const modelPick = String(body.model || "").trim();
  const customName = String(body.customName || body.creation || "").trim();
  const does = String(body.does || "").trim().slice(0, 160);
  if (does) row.does = does;
  if (customName && (/something else|custom|other/i.test(modelPick) || !modelPick)) {
    row.model = customName;
  } else if (customName && modelPick === customName) {
    row.model = customName;
  }
  if (customName || does) {
    addCreation(row, { kind: "model", name: row.model || customName, does: does || body.does });
  }
  if (body.fields || body.fieldList) applyFieldList(row, body.fields || body.fieldList);
  return row;
}

function firstJobFrom(row, body, workspace) {
  const text = String(body.firstWork || body.work || "").trim();
  if (!text) return null;
  const job = {
    id: "job_" + Date.now().toString(36),
    workspace,
    title: text.slice(0, 80),
    notes: text,
    why: "From opening the desk. Human before Yes.",
    status: "exception",
    step: "Qualify",
    createdAt: new Date().toISOString(),
    log: ["Captured on open"],
    from: "onboard",
    pack: /home|family/i.test(row.model || "") ? "home" : undefined
  };
  qualifyJob(job, row);
  mem.jobs.unshift(job);
  return job;
}

function wantsAccount(req) {
  req = req || {};
  const q = req.query || {};
  const url = String(req.url || "");
  const path = url.split("?")[0];
  const headers = req.headers || {};
  const invoke = String(headers["x-invoke-path"] || headers["x-matched-path"] || "").split("?")[0];
  return q.via === "account" || q.account === "1" || /[?&](?:via=account|account=1)/.test(url)
    || /\/api\/account\/?$/.test(path) || /\/api\/account\/?$/.test(invoke);
}

function wantsDesks(req) {
  req = req || {};
  const q = req.query || {};
  const url = String(req.url || "");
  const path = url.split("?")[0];
  const headers = req.headers || {};
  const invoke = String(headers["x-invoke-path"] || headers["x-matched-path"] || "").split("?")[0];
  return q.via === "desks" || q.desks === "1" || /[?&](?:via=desks|desks=1)/.test(url)
    || /\/api\/desks\/?$/.test(path) || /\/api\/desks\/?$/.test(invoke);
}

function wantsTerminals(req) {
  req = req || {};
  const q = req.query || {};
  const url = String(req.url || "");
  const path = url.split("?")[0];
  const headers = req.headers || {};
  const invoke = String(headers["x-invoke-path"] || headers["x-matched-path"] || "").split("?")[0];
  return q.via === "terminals" || /[?&]via=terminals\b/.test(url)
    || /\/api\/terminals\/?$/.test(path) || /\/api\/terminals\/?$/.test(invoke);
}

// ---- Siri / Voice shortcuts: voice door + key check (Slice A read-only, Slice B add a Drop) ----
// POST /api/auth?via=voice, JSON { "text": "..." }, key only in "Authorization: Bearer <voice key>".
// Keys are stored hashed, hashPin("voice|" + key), on the account row as acc.voiceKeys.
// A voice key never acts as a session: personOf/deskSeat never read it, and this door never
// signs anyone in. Slice A answers next card and count; Slice B adds exactly one waiting card
// (a Drop) on the key's own desk. Slice H searches History on the key's own desk, read only. Nothing is ever shipped, sent, charged or approved by voice.
const VOICE_SAY = {
  none: "Nothing needs you right now.",
  refuse: "Open AIA to tap Yes, Stop or Kill.",
  unknown: "I can read your next card, tell you how many are waiting, or add a drop.",
  badKey: "Your voice key isn't working. Make a new one on your account.",
  tooMany: "Too many tries. Wait a few minutes."
};
const VOICE_DROP_MAX = 20;
const VOICE_DROP_WINDOW_MS = 24 * 60 * 60 * 1000;
// Seats that may use a voice key: approved (the normal open seat), active, or no status (legacy open seat).
const VOICE_SEAT_OPEN = ["", "approved", "active"];
const VOICE_RATE_MAX = 30;
const VOICE_RATE_WINDOW_MS = 10 * 60 * 1000;
const VOICE_NOTES_MAX = 300;

function wantsVoice(req) {
  req = req || {};
  const q = req.query || {};
  const url = String(req.url || "");
  return q.via === "voice" || /[?&]via=voice\b/.test(url);
}

// Any query name other than via=voice that could carry a key or a secret.
function voiceQueryCarriesKey(req) {
  const names = [];
  const q = (req && req.query) || {};
  Object.keys(q).forEach((k) => names.push(k));
  const url = String((req && req.url) || "");
  const qs = url.indexOf("?") >= 0 ? url.slice(url.indexOf("?") + 1) : "";
  qs.split("&").forEach((pair) => {
    if (!pair) return;
    let name = pair.split("=")[0];
    try { name = decodeURIComponent(name); } catch (e) {}
    names.push(name);
  });
  return names.some((n) => {
    const k = String(n || "").trim().toLowerCase();
    return k !== "via" && /key|token|pin|secret|auth|bearer|pass|code|session/.test(k);
  });
}

function voiceBearer(req) {
  const h = String((req && req.headers && req.headers.authorization) || "").trim();
  const m = /^Bearer\s+(\S+)$/i.exec(h);
  return m ? m[1] : "";
}

function voiceHashEq(a, b) {
  a = String(a || ""); b = String(b || "");
  if (!a || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function voiceFindKey(key) {
  const want = hashPin("voice|" + key);
  const accounts = Array.isArray(mem.accounts) ? mem.accounts : [];
  for (let i = 0; i < accounts.length; i++) {
    const acc = accounts[i];
    const rows = acc && Array.isArray(acc.voiceKeys) ? acc.voiceKeys : [];
    for (let j = 0; j < rows.length; j++) {
      if (rows[j] && voiceHashEq(rows[j].keyHash, want)) return { acc: acc, row: rows[j] };
    }
  }
  return null;
}

function voiceSeatOf(row, personId) {
  const ws = (mem.workspaces || []).find((w) => w && w.slug === row.workspace) || null;
  if (!ws) return null;
  ensurePeople(ws);
  const seat = (ws.people || []).find((p) => p && p.id === personId) || null;
  if (!seat) return null;
  if (VOICE_SEAT_OPEN.indexOf(String(seat.status == null ? "" : seat.status).trim().toLowerCase()) < 0) return null;
  return { ws: ws, seat: seat };
}

function voicePlain(s) {
  return String(s == null ? "" : s).replace(/\s+/g, " ").trim();
}

function voiceClip(s, max) {
  s = voicePlain(s);
  if (s.length <= max) return s;
  const cut = s.slice(0, max + 1);
  const sp = cut.lastIndexOf(" ");
  return (sp > 0 ? cut.slice(0, sp) : s.slice(0, max)).trim();
}

// Same plain words as the Queue card (queue-login.js plainStatus).
function voiceState(j) {
  const s = String((j && j.status) || "");
  if (s === "exception") return "Waiting on a person";
  if (s === "held") return "Waiting on the owner";
  if (s === "waiting") return "Needs you";
  return "Open";
}

// Open cards on the key's own desk that need the key's own seat, in Queue order (stored order).
function voiceCardsFor(ws, seat) {
  const owner = isOwner(seat);
  const touch = require("./_fields").jobTouchesSeat;
  return (mem.jobs || []).filter((j) => {
    if (!j || j.workspace !== ws.slug) return false;
    const st = String(j.status || "");
    if (st === "shipped" || st === "killed") return false;
    if (st !== "waiting" && st !== "held" && st !== "exception") return false;
    if (j.awaiting === "writeback" || j.offDesk === true) return false;
    if (owner) return j.waitingOn !== "info";
    // Another seat: only cards handed to or assigned to this seat, never a card waiting on the owner.
    if (j.waitingOn === "owner" || String(j.status) === "held") return false;
    const handed = j.handedTo && typeof j.handedTo === "object" ? String(j.handedTo.id || "") : "";
    if (j.assigneeId || handed) return String(j.assigneeId || "") === String(seat.id) || handed === String(seat.id);
    return touch(j, seat, ws);
  });
}

function voiceNextSay(job, seat, ws) {
  const jobMask = require("./_job-mask");
  const card = jobMask.maskJob(job, seat, (ws && ws.people) || []) || job;
  const title = voiceClip(card.title || card.notes || "Untitled", 160);
  let say = "Next: " + title + ". " + voiceState(job) + ". Open AIA to tap Yes or Stop.";
  const notes = voiceClip(card.notes || card.tell || "", VOICE_NOTES_MAX);
  if (notes && notes !== title) say += " Notes: " + notes;
  const sender = voiceClip(require("./_history").whoOf(card), 80);
  if (sender) say += " From " + sender + ".";
  return say;
}

// Slice B: "add a drop ...", "add drop ...", "drop ..." (case-insensitive, leading punctuation ignored).
// Returns null when the text is not a drop, else the dictated text after the phrase ("" when empty).
function voiceDropText(text) {
  const raw = String(text == null ? "" : text).trim().replace(/^[\s"'.,:;!?¡¿-]+/, "");
  const m = /^(?:add\s+a\s+drop|add\s+drop|drop)(?=$|[\s:;,.!?\-–—])/i.exec(raw);
  if (!m) return null;
  return raw.slice(m[0].length).replace(/^[\s:;,.!?\-–—]+/, "").trim();
}

// Slice B: exactly one card, made the way a Drop is made (makeCapturedJob + qualify + holdCapturedJob),
// on the key's own desk, credited to the key's own seat. Only the dictated text is used: nothing from
// the request body or headers. No fan-out (makeFanOutJobs is never called), no face, no model draft.
function voiceCaptureDrop(ws, seat, acc, text) {
  const fields = require("./_fields");
  const talk = require("./_talk");
  const actor = talk.actorForDrop(seat, acc, {});
  const capBody = { notes: text, tell: text, from: "drop", whoTapped: seat.name || "desk" };
  const job = fields.makeCapturedJob(ws.slug, ws, capBody, actor);
  // Two voice Drops in the same millisecond must not share an id.
  job.id = "job_" + Date.now().toString(36) + crypto.randomBytes(3).toString("hex");
  job.workspace = ws.slug;
  job.whoTapped = seat.name || "desk";
  job.whoTappedId = seat.id ? String(seat.id) : "";
  delete job.assignee;
  delete job.assigneeId;
  // Collect HOLD: a voice Drop never carries an amount or a charge.
  job.amount = null;
  job.ask = null;
  job.charged = false;
  qualifyJob(job, ws);
  require("./_handoff").applyDeskAiDraft(job, ws, "qualify");
  fields.holdCapturedJob(job);
  job.amount = null;
  job.ask = null;
  job.charged = false;
  if (job.status !== "waiting" && job.status !== "held" && job.status !== "exception") job.status = "waiting";
  if (!job.waitingOn) job.waitingOn = "person";
  delete job.faceStamp;
  const tell = String(job.tell || "").trim();
  if (tell && !(job.thread || []).some((t) => t && t.kind === "tell" && String(t.text || "").trim() === tell)) {
    fields.addTalk(job, job.whoTapped || "drop", tell, "tell", actor);
  }
  if (job.notes && String(job.notes).trim() !== tell) fields.addTalk(job, job.from || "capture", job.notes, "note", actor);
  fields.addTalk(job, "desk", job.why || "In the queue.", "rec", talk.aiActor("desk"));
  mem.jobs.unshift(job);
  if (!Array.isArray(mem.inbox)) mem.inbox = [];
  mem.inbox.unshift({ id: "in_" + Date.now().toString(36), workspace: ws.slug, text: job.title, from: job.from, at: Date.now() });
  log("Capture", job.title, "Waiting", ws.slug);
  require("./_engine").runWorkspace(mem.jobs.filter((j) => j.workspace === ws.slug), Date.now(), ws);
  if (job.status !== "waiting" && job.status !== "held" && job.status !== "exception") job.status = "waiting";
  job.charged = false;
  return job;
}

// Slice H: search History by voice. Read only. The dictated words are only a substring for filterHistory.
const VOICE_HISTORY_MAX = 5;
const VOICE_HISTORY_TERM_MAX = 80;

// History phrases, all naming History so bare "find Dana" stays line 14:
//   "search history [for] ...", "search my history ...", "find ... in history", "look up ... in history",
//   "find in history", "look up in history", "look in history [for] ...", "search in history ...", "history [for] ...".
// Returns null when the text is not a History search, else { term, say }: term is the lowercased substring
// (cut to 80), say is the same words as dictated (cut to 80) for line 20.
function voiceHistoryText(text) {
  const raw = String(text == null ? "" : text).trim().replace(/^[\s"'.,:;!?¡¿-]+/, "").replace(/\s+/g, " ");
  const tail = "[\\s:;,.!?\\-\\u2013\\u2014]*";
  const edge = /^[\s"'.,:;!?¡¿\-–—]+|[\s"'.,:;!?¡¿\-–—]+$/g;
  let rest = null;
  let m = /^(?:search|find|look(?:\s+up)?|look)\s+(?:for\s+)?(.+?)\s+in\s+(?:my\s+|the\s+)?history\s*[?.!]*$/i.exec(raw);
  if (m && !/^(?:in|for|through|up)$/i.test(m[1].trim())) rest = m[1];
  if (rest === null) {
    m = new RegExp("^(?:(?:search|find|look(?:\\s+up)?|look)\\s+(?:in\\s+|through\\s+)?(?:my\\s+|the\\s+)?history|history)(?=$|[\\s:;,.!?\\-\\u2013\\u2014])" + tail + "(?:for(?=$|[\\s:;,.!?\\-\\u2013\\u2014])" + tail + ")?(.*)$", "i").exec(raw);
    if (m) rest = m[1];
  }
  if (rest === null) return null;
  const said = String(rest).replace(edge, "").replace(/\s+/g, " ").trim().slice(0, VOICE_HISTORY_TERM_MAX).trim();
  return { term: said.toLowerCase(), say: said };
}

// Same plain words as the Queue card (queue-login.js plainStatus), including done and stopped cards.
function voiceHistoryState(j) {
  const s = String((j && j.status) || "");
  if (s === "shipped") return "Sent";
  if (s === "killed") return "Stopped";
  return voiceState(j);
}

// History rows for the key's own desk only, built like POST /api/desks action history (advanced off, so no
// audit rows), keeping only card rows (no desk-event or install rows). A seat that is not the owner keeps
// only the cards that touch it, by the same seat filter History uses (jobTouchesSeat). Newest first.
function voiceHistoryItems(ws, seat, term) {
  const hist = require("./_history");
  const jobs = (mem.jobs || []).filter((j) => j && j.workspace === ws.slug);
  const all = hist.historyOf(ws, jobs, [], { audit: [], viewer: seat }).items;
  let items = all.filter((it) => it && it.kind === "job" && it.slug === ws.slug);
  if (!isOwner(seat)) {
    const touch = require("./_fields").jobTouchesSeat;
    items = items.filter((it) => {
      const job = jobs.find((j) => j && j.id === it.id && j.workspace === ws.slug);
      return !!job && touch(job, seat, ws);
    });
  }
  items = hist.filterHistory(items, { q: term });
  items.sort((a, b) => String(b.t || "").localeCompare(String(a.t || "")));
  const mask = require("./_job-mask");
  return items.map((it) => {
    const job = jobs.find((j) => j && j.id === it.id && j.workspace === ws.slug) || null;
    // Title and sender as this seat sees them on its own desk reads (other people's names masked).
    const card = (job && mask.maskJob(job, seat, ws.people || [])) || job || {};
    return {
      title: voiceClip(card.title || "Card", 160),
      state: voiceHistoryState(job),
      sender: voiceClip(hist.whoOf(card), 80)
    };
  });
}

function voiceHistorySay(found, term) {
  const n = found.length;
  if (!n) return "Nothing in History matches " + term + ".";
  const top = found.slice(0, VOICE_HISTORY_MAX);
  const list = top.map((it) => it.title + ", " + it.state + (it.sender ? ", from " + it.sender : "") + ".").join(" ");
  if (n > VOICE_HISTORY_MAX) return n + " match in History. Here are the newest 5. " + list;
  return "Found " + n + " in History: " + list;
}

function voiceIntent(text) {
  const t = voicePlain(text).toLowerCase().replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
  if (/\b(yes|stop|kill)\b/.test(t)) return "refuse";
  if (/\bhow many\b/.test(t) || /\bcount\b/.test(t) || /\bnumber of cards\b/.test(t)) return "count";
  if (/\bnext\b/.test(t) || /\bwhat needs me\b/.test(t) || /\bwhat needs doing\b/.test(t)) return "next";
  return "unknown";
}

async function voice(req, res) {
  cors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  const bad = () => res.status(401).json({ ok: false, say: VOICE_SAY.badKey });
  if (voiceQueryCarriesKey(req)) return bad();
  if (req.method !== "POST") return bad();
  const key = voiceBearer(req);
  if (!key) return bad();
  await ready();
  const found = voiceFindKey(key);
  if (!found) return bad();
  const acc = found.acc, row = found.row;
  if (row.revokedAt) return bad();
  if (!acc.password) return bad();
  const seatFound = voiceSeatOf(row, String(row.personId || ""));
  if (!seatFound) return bad();
  let body = {};
  try { body = (await readBody(req)) || {}; } catch (e) { body = {}; }
  if (typeof body !== "object") body = {};

  // Per-key rate limit and last-used time: the only writes this door makes.
  const now = Date.now();
  const recent = (Array.isArray(row.calls) ? row.calls : []).map(Number).filter((t) => t > now - VOICE_RATE_WINDOW_MS);
  if (recent.length >= VOICE_RATE_MAX) {
    // Over the cap: 429, and lastUsedAt is not bumped.
    row.calls = recent;
    await save();
    return res.status(429).json({ ok: false, say: VOICE_SAY.tooMany });
  }
  recent.push(now);
  row.calls = recent;

  // Slice B: add a Drop. Desk and seat come only from the verified voice key.
  const dropText = voiceDropText(body.text);
  if (dropText !== null) {
    if (!dropText) {
      // Nothing after the phrase: line 14, no card, not counted as a Drop.
      row.lastUsedAt = new Date(now).toISOString();
      await save();
      return res.status(200).json({ ok: true, say: VOICE_SAY.unknown });
    }
    const drops = (Array.isArray(row.drops) ? row.drops : []).map(Number).filter((t) => t > now - VOICE_DROP_WINDOW_MS);
    if (drops.length >= VOICE_DROP_MAX) {
      row.drops = drops;
      await save();
      return res.status(429).json({ ok: false, say: VOICE_SAY.tooMany });
    }
    const card = voiceCaptureDrop(seatFound.ws, seatFound.seat, acc, dropText);
    drops.push(now);
    row.drops = drops;
    row.lastUsedAt = new Date(now).toISOString();
    await save();
    const title = voiceClip(card.title || dropText, 160);
    return res.status(200).json({ ok: true, say: "Added to your queue: " + title + ". You still tap Yes or Stop." });
  }

  // Slice H: search History by voice, read only. After Drop (so "add a drop search history ..." is a Drop)
  // and before the yes/stop/kill refusal (so "search history for yes" is a search). Desk and seat come
  // only from the verified voice key; the body cannot name another desk or seat.
  const histQ = voiceHistoryText(body.text);
  if (histQ !== null) {
    row.lastUsedAt = new Date(now).toISOString();
    await save();
    if (!histQ.term) return res.status(200).json({ ok: true, say: "What should I look for in History?", items: [] });
    const found = voiceHistoryItems(seatFound.ws, seatFound.seat, histQ.term);
    return res.status(200).json({ ok: true, say: voiceHistorySay(found, histQ.say), items: found.slice(0, VOICE_HISTORY_MAX) });
  }

  row.lastUsedAt = new Date(now).toISOString();
  await save();

  const intent = voiceIntent(body.text);
  if (intent === "refuse") return res.status(200).json({ ok: true, say: VOICE_SAY.refuse });
  if (intent === "unknown") return res.status(200).json({ ok: true, say: VOICE_SAY.unknown });
  const cards = voiceCardsFor(seatFound.ws, seatFound.seat);
  if (intent === "count") {
    const n = cards.length;
    const say = n === 0 ? VOICE_SAY.none : n === 1 ? "1 card needs you." : n + " cards need you.";
    return res.status(200).json({ ok: true, say: say });
  }
  if (!cards.length) return res.status(200).json({ ok: true, say: VOICE_SAY.none });
  return res.status(200).json({ ok: true, say: voiceNextSay(cards[0], seatFound.seat, seatFound.ws) });
}

module.exports = async function handler(req, res) {
  if (wantsVoice(req)) return voice(req, res);
  if (wantsAccount(req)) return require("./_account-http")(req, res);
  if (wantsDesks(req)) return require("./_desks-http")(req, res);
  if (wantsTerminals(req)) return require("./_terminals")(req, res);
  cors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  await ready();

  if (req.method === "GET") {
    const workspace = workspaceOf(req);
    const { workspace: row, person } = personOf(req, workspace);
    if (!row) return res.status(404).json({ ok: false, error: "No workspace" });
    if (req.headers["x-pin"] && !person) {
      return res.status(401).json({ ok: false, error: "Bad pin" });
    }
    return res.status(200).json({
      ok: true,
      workspace: publicWorkspace(row, person, ownIdOf(person, row, req)),
      you: youOf(person, ownIdOf(person, row, req))
    });
  }

  if (req.method === "POST") {
    const body = await readBody(req);
    const action = body.action || "open";

    if (action === "account" || action === "register") {
      const slug = slugify(body.slug || body.biz || body.name || "");
      if (!slug) {
        return res.status(400).json({ ok: false, error: "Name your desk." });
      }
      if (!body.pin || String(body.pin).length < 4) {
        return res.status(400).json({ ok: false, error: "Pick a desk code with at least 4 digits." });
      }
      let exists = mem.workspaces.find((w) => w && w.slug === slug);
      if (exists) {
        return res.status(409).json({
          ok: false,
          error: "That desk name is already open. Sign in with the desk name and code."
        });
      }
    }

    if (action === "join") {
      const slug = slugify(body.workspace || body.slug || body.biz || workspaceOf(req));
      const row = mem.workspaces.find((w) => w && w.slug === slug);
      if (!row) {
        return res.status(404).json({
          ok: false,
          error: "No desk with that name. Ask the owner, or open your own account."
        });
      }
      const kind = String(body.kind || body.role || "member").toLowerCase();
      if (kind === "owner") {
        return res.status(400).json({ ok: false, error: "Owner seats are not a join request." });
      }
      const made = requestSeat(row, Object.assign({}, body, { kind: kind === "employee" ? "helper" : kind }), req);
      if (!made.ok) return res.status(made.status || 400).json({ ok: false, error: made.error });
      await save();
      return res.status(202).json({
        ok: true,
        pending: true,
        person: made.person,
        workspace: { slug: row.slug, name: row.biz || row.name || row.slug },
        hint: "On the book as a member. Owner approves on /admin and sets the permission. Then desk name + your code opens the queue."
      });
    }

    if (action === "request") {
      const slug = slugify(body.workspace || body.slug || workspaceOf(req));
      const row = mem.workspaces.find((w) => w && w.slug === slug);
      if (!row) return res.status(404).json({ ok: false, error: "No workspace" });
      const made = requestSeat(row, body, req);
      if (!made.ok) return res.status(made.status || 400).json({ ok: false, error: made.error });
      await save();
      return res.status(202).json({ ok: true, pending: true, person: made.person });
    }

    if (action === "approve" || action === "deny") {
      const slug = workspaceOf(req);
      const { workspace: row, person } = personOf(req, slug);
      if (!row) return res.status(404).json({ ok: false, error: "No workspace" });
      if (!isOwner(person)) return res.status(403).json({ ok: false, error: "Owner desk code required." });
      const off = action === "deny" && seatOffRefused(row, body.id || body.personId, person);
      if (off) return res.status(off.status).json({ ok: false, error: off.error });
      const made = setSeatStatus(row, body.id || body.personId, action === "deny" ? "denied" : "approved", person);
      if (!made.ok) return res.status(made.status || 400).json({ ok: false, error: made.error });
      await save();
      return res.status(200).json({ ok: true, person: made.person, workspace: publicWorkspace(row, person) });
    }

    if (action === "password" || action === "set-password") {
      const slug = workspaceOf(req) || slugify(body.workspace || body.slug || body.biz || "");
      const found = personOf(req, slug);
      if (!found.workspace || !found.person) return res.status(401).json({ ok: false, error: "Sign in first." });
      const acc = homeAccount(found.person, found.workspace, req);
      if (!acc && require("./_account").needsSignIn(found.person, found.workspace, req)) return res.status(403).json(require("./_account").signInAgain());
      if (!acc) return res.status(404).json({ ok: false, error: "No AIA account on this login." });
      const refusedPw = require("./_account").writeRefused(req, acc, "password", body);
      if (refusedPw) return res.status(403).json(refusedPw);
      if (!require("./_account").provenFor(req, acc)) {
        const made = require("./_account").claimFirst(acc, body);
        if (!made.ok) return res.status(made.status || 400).json({ ok: false, error: made.error });
        await save();
        return res.status(200).json({ ok: true, hasPassword: true, email: acc.email || "", hint: "Email and password can now open this account." });
      }
      if (acc.password) {
        const current = String(body.current || body.old || "");
        const viaEmail = current && passwordMatches(acc.password, current);
        const viaPin = current && acc.pin && acc.pin === hashPin(current);
        if (!viaEmail && !viaPin) return res.status(401).json({ ok: false, error: "Current password or desk code does not match." });
      }
      const set = setAccountPassword(acc, body.password || body.next);
      if (!set.ok) return res.status(400).json({ ok: false, error: set.error });
      // Slice C: changing the account password turns off every voice key on it.
      if (Array.isArray(acc.voiceKeys)) {
        const offAt = new Date().toISOString();
        acc.voiceKeys.forEach((k) => { if (k && !k.revokedAt) k.revokedAt = offAt; });
      }
      if (body.email && looksLikeEmail(body.email)) {
        const applied = applyAccountDetails(acc, { email: body.email });
        if (applied && applied.ok === false) return res.status(409).json({ ok: false, error: applied.error });
      }
      await save();
      return res.status(200).json({ ok: true, hasPassword: true, email: acc.email || "", hint: "Email and password can now open this account." });
    }

    if (action === "details" || action === "account-details" || action === "profile") {
      const slug = workspaceOf(req) || slugify(body.workspace || body.slug || "");
      const found = personOf(req, slug);
      if (!found.workspace || !found.person) return res.status(401).json({ ok: false, error: "Sign in first." });
      if (require("./_account").needsSignIn(found.person, found.workspace, req)) return res.status(403).json(require("./_account").signInAgain());
      const acc = homeAccount(found.person, found.workspace, req);
      const refusedDt = require("./_account").writeRefused(req, acc, "details", body);
      if (refusedDt) return res.status(403).json(refusedDt);
      if (body.name) found.person.name = String(body.name).trim().slice(0, 80);
      if (acc) {
        const applied = applyAccountDetails(acc, body);
        if (applied && applied.ok === false) return res.status(400).json({ ok: false, error: applied.error });
      }
      await save();
      return res.status(200).json({ ok: true, you: youOf(found.person, acc && acc.id), account: acc ? { id: acc.id, name: acc.name, email: acc.email || "", phone: acc.phone || "", city: acc.city || "", state: acc.state || "", reach: acc.reach || "", hours: acc.hours || "", hasPassword: !!acc.password } : null });
    }

    if (action === "login") {
      const email = String(body.email || "").trim();
      const password = String(body.password || body.pass || "");
      if (looksLikeEmail(email) && password) {
        const via = loginWithEmail(email, password, body.workspace || body.slug || body.biz || workspaceOf(req));
        if (!via.ok) return res.status(via.status || 401).json({ ok: false, error: via.error });
        let session = null;
        if (typeof libx.issueSession === "function") session = libx.issueSession(via.person, via.desk, via.account, req, "password");
        if (session && typeof libx.sessionCookie === "function") res.setHeader("Set-Cookie", libx.sessionCookie(session.token));
        await save();
        const queue = require("./_account").queueForPerson(via.person, via.account, via.desk && via.desk.slug);
        return res.status(200).json({
          ok: true, savedLogin: true, emailLogin: true, session,
          account: via.account ? { id: via.account.id, name: via.account.name, ownerName: via.account.ownerName, email: via.account.email || "", hasPassword: true, plan: via.account.plan || "pro" } : null,
          plan: via.account ? publicPlan(via.account) : null,
          workspace: via.desk ? publicWorkspace(via.desk, via.person, via.account && via.account.id) : null,
          you: youOf(via.person, via.account && via.account.id),
          hint: "Signed in with email and password.",
          queue: { accountId: queue.accountId, name: queue.name, desks: queue.desks },
          desks: queue.desks
        });
      }

      const slug = slugify(body.workspace || body.slug || body.biz);
      const { workspace: row, person } = personOf(
        { headers: { "x-workspace": slug, "x-pin": body.pin || "" } },
        slug
      );
      if (personOf({ headers: { "x-workspace": slug, "x-pin": body.pin || "" } }, slug).pending) {
        return res.status(403).json({
          ok: false,
          pending: true,
          error: "That seat is waiting on the owner. They approve people on /admin."
        });
      }
      if (!row || !person) {
        return res.status(401).json({ ok: false, error: "Shop name or desk code does not match" });
      }
      log("Auth", person.role + " signed in · " + person.name, "OK", slug);
      let session = null;
      if (typeof libx.issueSession === "function") session = libx.issueSession(person, row, accountForDesk(row), req);
      if (session && typeof libx.sessionCookie === "function") res.setHeader("Set-Cookie", libx.sessionCookie(session.token));
      await save();
      return res.status(200).json({
        ok: true,
        savedLogin: true,
        session,
        workspace: publicWorkspace(row, person),
        you: youOf(person),
        hint: "Desk name + code opened this phone."
      });
    }

    if (action === "invite") {
      const slug = workspaceOf(req);
      const { workspace: row, person } = personOf(req, slug);
      if (!row) return res.status(404).json({ error: "No workspace" });
      if (!isOwner(person)) {
        return res.status(403).json({ error: "Owner desk code required to add people." });
      }
      ensureAccount();
      const made = inviteSeat(row, body, person);
      if (!made.ok) return res.status(made.status || 400).json({ ok: false, error: made.error });
      await save();
      return res.status(made.status || 201).json({
        ok: true,
        person: made.person,
        pending: !!made.pending,
        workspace: publicWorkspace(row, person)
      });
    }

    if (action === "nouns") {
      const slug = workspaceOf(req);
      const { workspace: row, person } = personOf(req, slug);
      if (!row) return res.status(404).json({ ok: false, error: "Open a desk first so the words have a home." });
      if (!isOwner(person)) {
        return res.status(403).json({ ok: false, error: "Only the owner can change step words." });
      }
      const saved = setWorkspaceNouns(row, body.nouns);
      if (!saved.ok) return res.status(400).json(saved);
      log("Desk", "Nouns saved", "OK", slug);
      await save();
      return res.status(200).json({ ok: true, nouns: saved.nouns, workspace: publicWorkspace(row, person) });
    }

    if (action === "create") {
      const slug = workspaceOf(req);
      const { workspace: row, person } = personOf(req, slug);
      if (!row) return res.status(404).json({ ok: false, error: "Open a desk first so this has a home." });
      if (!isOwner(person)) {
        return res.status(403).json({ ok: false, error: "Only the owner can add a custom creation." });
      }
      const made = addCreation(row, body);
      if (!made.ok) return res.status(400).json(made);
      log("Desk", "Creation · " + made.creation.name, "OK", slug);
      await save();
      return res.status(201).json({
        ok: true,
        creation: made.creation,
        creations: made.creations,
        fields: made.fields,
        workspace: publicWorkspace(row, person)
      });
    }

    if (action === "remove") {
      const slug = workspaceOf(req);
      const { workspace: row, person } = personOf(req, slug);
      if (!isOwner(person)) return res.status(403).json({ error: "Owner desk code required." });
      const id = body.id;
      const target = (row.people || []).find((p) => p.id === id);
      if (!target) return res.status(404).json({ error: "Person not found" });
      const off = seatOffRefused(row, id, person);
      if (off) return res.status(off.status).json({ ok: false, error: off.error });
      if (target.role === "owner" && row.people.filter((p) => p.role === "owner").length < 2) {
        return res.status(409).json({ error: "Keep at least one owner." });
      }
      row.people = row.people.filter((p) => p.id !== id);
      log("Auth", "Removed · " + target.name, "OK", slug);
      await save();
      return res.status(200).json({ ok: true, workspace: publicWorkspace(row, person) });
    }

    const slug = slugify(body.slug || body.biz || body.name || "");
    if (!slug) return res.status(400).json({ error: "Name your desk." });
    if (!require("./_account-settings").accountKindFrom(body.accountKind)) return res.status(400).json({ error: "Account kind must be human, ai, or si." });
    if (!body.pin || String(body.pin).length < 4) {
      return res.status(400).json({ error: "Pick a desk code with at least 4 digits." });
    }
    let row = mem.workspaces.find((w) => w.slug === slug);
    if (!row) {
      row = {
        slug,
        name: body.name || "Owner",
        biz: body.biz || slug,
        city: body.city || "",
        model: body.model || "Consignment & resale",
        email: body.email || "",
        pin: hashPin(body.pin),
        createdAt: new Date().toISOString(),
        people: []
      };
      ensurePeople(row);
      row.people[0].name = body.name || "Owner";
      row.people[0].email = body.email || "";
      if (row.pin && row.people[0] && !row.people[0].pin) row.people[0].pin = row.pin;
      applyCustomOpen(row, body);
      mem.workspaces.unshift(row);
      const acc = createOwnerAccount(body, row, req);
      const owner = (row.people || []).find((p) => p && p.role === "owner") || row.people[0];
      const first = firstJobFrom(row, body, slug);
      let session = null;
      if (typeof libx.issueSession === "function") session = libx.issueSession(owner, row, acc, req);
      if (session && typeof libx.sessionCookie === "function") res.setHeader("Set-Cookie", libx.sessionCookie(session.token));
      log("Auth", "Opened shop · free account · " + slug, "OK", slug);
      await save();
      return res.status(201).json({
        ok: true,
        savedLogin: true,
        session,
        account: { id: acc.id, name: acc.name, ownerName: acc.ownerName, kind: require("./_account-settings").kindOf(acc) },
        plan: publicPlan(acc),
        workspace: publicWorkspace(row, owner),
        you: publicPerson(owner),
        job: first,
        hint: "Full owner account. Free for now. Monthly later. Shop name + desk code opens this queue."
      });
    } else {
      ensurePeople(row);
      const hashed = hashPin(body.pin);
      // Same seat rule as personOf: a seat holding this code must be open (not removed, waiting or denied);
      // the desk code alone only opens an open owner seat with no code of its own. Never people[0] blindly.
      const shut = (p) => !p || p.status === "removed" || p.status === "pending" || p.status === "denied";
      // An open seat holding the code comes first: a shut seat earlier in people[] never hides it. Refused only
      // when every seat holding the code is shut; a waiting one gets the same reply as a waiting seat's login.
      const holders = row.people.filter((p) => p && p.pin === hashed);
      const match = holders.find((p) => !shut(p))
        || (row.pin === hashed ? (row.people.find((p) => !shut(p) && isOwner(p) && !p.pin) || null) : null);
      if (!match && holders[0] && holders[0].status === "pending") {
        return res.status(403).json({
          ok: false,
          pending: true,
          error: "That seat is waiting on the owner. They approve people on /admin."
        });
      }
      if (!match) return res.status(401).json({ ok: false, error: "Desk code does not match this shop" });
      const acc = accountForDesk(row);
      let session = null;
      if (typeof libx.issueSession === "function") session = libx.issueSession(match, row, acc, req);
      if (session && typeof libx.sessionCookie === "function") res.setHeader("Set-Cookie", libx.sessionCookie(session.token));
      await save();
      return res.status(201).json({
        ok: true,
        savedLogin: true,
        session,
        workspace: publicWorkspace(row, match),
        you: youOf(match),
        hint: "Shop name + desk code opens this queue on any phone."
      });
    }
  }

  return res.status(405).json({ error: "Use GET or POST" });
};

// Store guard: no saving request answers 2xx while its write was refused.
module.exports = require("./_lib").guardStore(module.exports);
