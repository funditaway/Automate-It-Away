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
// (a Drop) on the key's own desk. Nothing is ever shipped, sent, charged or approved by voice.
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

// ---- MYB practice mode route (Slice M3) ----
// GET/POST /api/auth?via=myb
// Feature flag OFF by default (AIA_MYB_PRACTICE === "1" to enable practice mode).
// Collect stays HOLD: every response carries practice: true, charged: false, mint: false, collect: "hold".
// Zero real money, zero payment partner calls, practice-only books.
const mybLedger = require("./_myb-ledger");
const mybGate = require("./_myb-gate");

const MYB_FLAGS = Object.freeze({ practice: true, charged: false, mint: false, collect: "hold" });
const MYB_MAX_OWNER_ENTRIES = 40;
const MYB_MAX_OWNER_INTENTS = 40;
const MYB_MAX_OWNER_ARTIFICIAL = 5;
const MYB_MAX_GLOBAL_ENTRIES = mybLedger.MAX_PRACTICE_ENTRIES;
const MYB_MAX_GLOBAL_INTENTS = mybGate.MAX_PRACTICE_INTENTS;
const MYB_MAX_GLOBAL_ACCOUNTS = mybLedger.MAX_PRACTICE_ACCOUNTS;
const MYB_MAX_REF_LEN = 120;
const MYB_AI_ROLES = Object.freeze(["ai", "si", "bot", "desk-ai", "ai-worker", "draft-key"]);
const MYB_NON_OWNER_ROLES = Object.freeze(["staff", "helper", "member", "family"]);
const MYB_AI_HEADERS = Object.freeze(["x-ai-key", "x-bot-key", "x-desk-ai", "x-ai-worker"]);
const MYB_BLOCKED_HEADERS = Object.freeze(["x-cron", "x-vercel-cron", "x-webhook", "x-partner-webhook", "x-api-key", "x-worker", "x-rule", "x-schedule"]);
const MYB_LIVE_KEYS = Object.freeze(["live", "real", "realMoney", "charge", "charged", "mint", "settleLive", "partner", "stripe", "bank", "ach", "wire"]);
const MYB_AUTO_KEYS = Object.freeze(["autoTopUp", "auto_top_up", "recurring", "schedule", "cron", "rule"]);
const MYB_PRACTICE_MOVES = Object.freeze(["buy", "spend", "transfer", "refund"]);
const MYB_FORBIDDEN_MOVES = Object.freeze(["cashout", "cash-out", "payout"]);
const MYB_POST_ACTIONS = Object.freeze(["register-artificial", "yes", "confirm", "consume", "stop", "kill"]);

function wantsMyb(req) {
  req = req || {};
  const q = req.query || {};
  const url = String(req.url || "");
  return q.via === "myb" || /[?&]via=myb\b/.test(url);
}

function mybHas(o, k) {
  return !!o && Object.prototype.hasOwnProperty.call(o, k);
}

function mybPlain(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out = Object.create(null);
  const keys = Object.keys(raw);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (k === "__proto__" || k === "constructor" || k === "prototype") return null;
    out[k] = raw[k];
  }
  return out;
}

function mybReply(res, status, body) {
  return res.status(status).json(Object.assign({}, body, MYB_FLAGS));
}

function mybFlagOn() {
  return process.env.AIA_MYB_PRACTICE === "1";
}

function mybHeadersOf(req) {
  const out = Object.create(null);
  const src = req && req.headers && typeof req.headers === "object" ? req.headers : {};
  const keys = Object.keys(src);
  for (let i = 0; i < keys.length; i++) {
    const k = String(keys[i]).toLowerCase();
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    out[k] = src[keys[i]];
  }
  return out;
}

function mybIsVoiceKeyBearer(headers) {
  const auth = String(headers.authorization || "");
  const m = /^Bearer\s+([^\s]+)$/i.exec(auth);
  if (!m) return false;
  const hashed = hashPin("voice|" + m[1]);
  const list = Array.isArray(mem.accounts) ? mem.accounts : [];
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (!a || !Array.isArray(a.voiceKeys)) continue;
    if (a.voiceKeys.some((k) => k && k.hash === hashed)) return true;
  }
  return false;
}

function mybLiveRefused(body) {
  if (!body) return false;
  for (let i = 0; i < MYB_LIVE_KEYS.length; i++) {
    const k = MYB_LIVE_KEYS[i];
    if (mybHas(body, k) && body[k] !== false && body[k] !== undefined && body[k] !== null) return true;
  }
  if (mybHas(body, "practice") && body.practice !== true) return true;
  if (mybHas(body, "collect") && body.collect !== "hold") return true;
  if (mybHas(body, "mode") && body.mode !== "practice") return true;
  return false;
}

function mybAutoRefused(body) {
  if (!body) return false;
  for (let i = 0; i < MYB_AUTO_KEYS.length; i++) {
    const k = MYB_AUTO_KEYS[i];
    if (mybHas(body, k) && body[k] !== false && body[k] !== undefined && body[k] !== null) return true;
  }
  return false;
}

function mybCountMap(obj) {
  return obj ? Object.keys(obj).length : 0;
}

function mybTotalIntents(intentsByOwner) {
  let n = 0;
  const owners = Object.keys(intentsByOwner);
  for (let i = 0; i < owners.length; i++) n += intentsByOwner[owners[i]].length;
  return n;
}

function mybVerifyIntentRecord(rec) {
  if (!rec || typeof rec !== "object" || typeof rec.hash !== "string") return false;
  return mybGate.intentHash(rec) === rec.hash;
}

function mybLoadState() {
  const mig = mem.migrations && typeof mem.migrations === "object" && !Array.isArray(mem.migrations) ? mem.migrations : null;
  const raw = mig && mybHas(mig, "mybPractice") ? mig.mybPractice : null;
  if (!raw) {
    return {
      ok: true,
      isNew: true,
      ledger: mybLedger.createLedger(),
      intentsByOwner: Object.create(null),
      intentMeta: Object.create(null),
      killedOwners: Object.create(null),
      artificial: Object.create(null)
    };
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, code: "ledger-tampered", message: mybLedger.COPY.paused };
  }
  if (raw.practice !== true || raw.charged !== false || raw.mint !== false || raw.collect !== "hold") {
    return { ok: false, code: "ledger-tampered", message: mybLedger.COPY.paused };
  }
  const anchor = raw.headAnchor;
  if (!anchor || typeof anchor !== "object" || typeof anchor.head !== "string" || !Number.isInteger(anchor.entries) || anchor.entries < 0) {
    return { ok: false, code: "ledger-tampered", message: mybLedger.COPY.paused };
  }
  const ledger = mybLedger.restore(raw.ledger);
  const v = ledger.verify();
  const st = ledger.status();
  if (ledger.isPaused() || !v.ok || st.head !== anchor.head || ledger.entries().length !== anchor.entries) {
    return { ok: false, code: "ledger-tampered", message: mybLedger.COPY.paused };
  }
  const intentsByOwner = Object.create(null);
  if (raw.intentsByOwner && typeof raw.intentsByOwner === "object" && !Array.isArray(raw.intentsByOwner)) {
    const owners = Object.keys(raw.intentsByOwner);
    for (let i = 0; i < owners.length; i++) {
      const oid = owners[i];
      if (!mybLedger.safeAccountId(oid) || !Array.isArray(raw.intentsByOwner[oid])) {
        return { ok: false, code: "intent-tampered", message: mybGate.COPY.paused };
      }
      const list = raw.intentsByOwner[oid];
      for (let j = 0; j < list.length; j++) {
        if (!mybVerifyIntentRecord(list[j]) || list[j].owner !== oid) {
          return { ok: false, code: "intent-tampered", message: mybGate.COPY.paused };
        }
      }
      intentsByOwner[oid] = list.map((x) => Object.assign({}, x));
    }
  }
  const intentMeta = Object.create(null);
  if (raw.intentMeta && typeof raw.intentMeta === "object" && !Array.isArray(raw.intentMeta)) {
    const owners = Object.keys(raw.intentMeta);
    for (let i = 0; i < owners.length; i++) {
      const oid = owners[i];
      if (!mybLedger.safeAccountId(oid)) continue;
      const m = mybPlain(raw.intentMeta[oid]);
      if (m) intentMeta[oid] = m;
    }
  }
  const killedOwners = Object.create(null);
  if (raw.killedOwners && typeof raw.killedOwners === "object" && !Array.isArray(raw.killedOwners)) {
    const owners = Object.keys(raw.killedOwners);
    for (let i = 0; i < owners.length; i++) {
      if (mybLedger.safeAccountId(owners[i]) && raw.killedOwners[owners[i]] === true) killedOwners[owners[i]] = true;
    }
  }
  const artificial = Object.create(null);
  if (raw.artificial && typeof raw.artificial === "object" && !Array.isArray(raw.artificial)) {
    const ids = Object.keys(raw.artificial);
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      const rec = raw.artificial[id];
      if (!mybLedger.safeAccountId(id) || !rec || typeof rec !== "object") continue;
      if (mybLedger.ARTIFICIAL_KINDS.indexOf(rec.kind) < 0 || !mybLedger.safeAccountId(rec.sponsor)) continue;
      artificial[id] = { id, kind: rec.kind, sponsor: rec.sponsor, fundItAway: rec.fundItAway === true };
    }
  }
  return { ok: true, isNew: false, ledger, intentsByOwner, intentMeta, killedOwners, artificial };
}

function mybPersistState(state) {
  if (!mem.migrations || typeof mem.migrations !== "object" || Array.isArray(mem.migrations)) mem.migrations = {};
  const snap = state.ledger.snapshot();
  const st = state.ledger.status();
  const intentsOut = {};
  Object.keys(state.intentsByOwner).forEach((k) => { intentsOut[k] = state.intentsByOwner[k]; });
  const metaOut = {};
  Object.keys(state.intentMeta).forEach((k) => {
    const sub = {};
    Object.keys(state.intentMeta[k]).forEach((id) => { sub[id] = state.intentMeta[k][id]; });
    metaOut[k] = sub;
  });
  const killedOut = {};
  Object.keys(state.killedOwners).forEach((k) => { if (state.killedOwners[k] === true) killedOut[k] = true; });
  const artOut = {};
  Object.keys(state.artificial).forEach((k) => { artOut[k] = state.artificial[k]; });
  mem.migrations.mybPractice = Object.assign({
    version: 1,
    ledger: snap,
    headAnchor: { head: st.head, entries: state.ledger.entries().length },
    intentsByOwner: intentsOut,
    intentMeta: metaOut,
    killedOwners: killedOut,
    artificial: artOut
  }, MYB_FLAGS);
}

function mybFindRegisteredAccount(state, id) {
  if (!mybLedger.safeAccountId(id)) return null;
  if (mybHas(state.artificial, id)) {
    const a = state.artificial[id];
    return { id: a.id, kind: a.kind, sponsor: a.sponsor, fundItAway: a.fundItAway === true };
  }
  const list = Array.isArray(mem.accounts) ? mem.accounts : [];
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (a && a.id === id) {
      const k = String(a.kind || "human").toLowerCase();
      if (k === "human") return { id: a.id, kind: "human", sponsor: null, fundItAway: true };
      if (mybLedger.ARTIFICIAL_KINDS.indexOf(k) >= 0 && mybLedger.safeAccountId(a.sponsor)) {
        return { id: a.id, kind: k, sponsor: a.sponsor, fundItAway: true };
      }
      return null;
    }
  }
  return null;
}

function mybEnsureOnLedger(ledger, reg) {
  if (!reg) return;
  if (reg.sponsor && !ledger.hasAccount(reg.sponsor)) {
    ledger.openAccount(reg.sponsor, { kind: "human" });
  }
  if (!ledger.hasAccount(reg.id)) {
    ledger.openAccount(reg.id, reg.sponsor ? { kind: reg.kind, sponsor: reg.sponsor } : { kind: "human" });
  }
}

function mybEnsureOnGate(gate, reg) {
  if (!reg) return;
  if (reg.sponsor) gate.openAccount(reg.sponsor, { kind: "human" });
  gate.openAccount(reg.id, reg.sponsor ? { kind: reg.kind, sponsor: reg.sponsor } : { kind: "human" });
}

function mybHydrateGate(state, ownerId, extraRegs, now) {
  let simNow = now;
  const gate = mybGate.createGate({ now: () => simNow });
  gate.openAccount(ownerId, { kind: "human" });
  Object.keys(state.artificial).forEach((id) => {
    const a = state.artificial[id];
    if (a && a.sponsor === ownerId) gate.openAccount(a.id, { kind: a.kind, sponsor: ownerId });
  });
  (extraRegs || []).forEach((reg) => mybEnsureOnGate(gate, reg));
  const list = state.intentsByOwner[ownerId] || [];
  for (let i = 0; i < list.length; i++) {
    const rec = list[i];
    if (!mybVerifyIntentRecord(rec)) return { ok: false, code: "intent-tampered", message: mybGate.COPY.paused };
    if (rec.to) {
      const toReg = mybFindRegisteredAccount(state, rec.to);
      if (toReg) mybEnsureOnGate(gate, toReg);
    }
    simNow = rec.createdAt;
    const ys = Object.create(null);
    ys.accountId = ownerId;
    ys.proof = "password";
    ys.signedInAt = rec.createdAt;
    const yReq = {
      action: rec.action,
      account: rec.account,
      cents: rec.cents,
      venue: rec.venue,
      idempotencyKey: rec.idempotencyKey,
      ttlMs: rec.ttlMs,
      session: ys
    };
    if (rec.to) yReq.to = rec.to;
    const yr = gate.yes(yReq);
    if (!yr.ok || yr.intent.id !== rec.id) return { ok: false, code: "intent-tampered", message: mybGate.COPY.paused };
    if (rec.needsConfirm && rec.confirmed) {
      const cr = gate.confirm({ intentId: rec.id, to: rec.to, cents: rec.cents, session: ys });
      if (!cr.ok) return { ok: false, code: "intent-tampered", message: mybGate.COPY.paused };
    }
    if (rec.status === "consumed") {
      simNow = rec.consumedAt;
      const cs = Object.create(null);
      cs.accountId = ownerId;
      cs.proof = "password";
      cs.signedInAt = rec.consumedAt;
      const cReq = { intentId: rec.id, action: rec.action, account: rec.account, cents: rec.cents, session: cs };
      if (rec.to) cReq.to = rec.to;
      const cr = gate.consume(cReq);
      if (!cr.ok) return { ok: false, code: "intent-tampered", message: mybGate.COPY.paused };
    } else if (rec.status === "stopped") {
      simNow = rec.stoppedAt;
      const ss = Object.create(null);
      ss.accountId = ownerId;
      ss.proof = "password";
      ss.signedInAt = rec.stoppedAt;
      const sr = gate.stop({ intentId: rec.id, session: ss });
      if (!sr.ok) return { ok: false, code: "intent-tampered", message: mybGate.COPY.paused };
    }
  }
  if (mybHas(state.killedOwners, ownerId)) {
    simNow = now;
    const ks = Object.create(null);
    ks.accountId = ownerId;
    ks.proof = "password";
    ks.signedInAt = now;
    gate.kill({ account: ownerId, session: ks });
  }
  simNow = now;
  return { ok: true, gate };
}

function mybOwnerEntries(ledger, state, ownerId) {
  const owned = Object.create(null);
  owned[ownerId] = true;
  Object.keys(state.artificial).forEach((id) => {
    if (state.artificial[id].sponsor === ownerId) owned[id] = true;
  });
  return ledger.entries().filter((e) => e && (owned[e.account] || owned[e.to] || e.approvedBy === ownerId));
}

function mybOwnedAccounts(state, ownerId) {
  const out = [];
  Object.keys(state.artificial).forEach((id) => {
    if (state.artificial[id].sponsor === ownerId) out.push(state.artificial[id]);
  });
  return out;
}

async function mybPractice(req, res) {
  cors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (!mybFlagOn()) {
    return mybReply(res, 403, { ok: false, code: "myb-off", error: mybGate.COPY.notOn, message: mybGate.COPY.notOn });
  }
  if (req.method !== "GET" && req.method !== "POST") {
    return mybReply(res, 405, { ok: false, code: "method-not-allowed", error: "Use GET or POST" });
  }

  const headers = mybHeadersOf(req);
  for (let i = 0; i < MYB_AI_HEADERS.length; i++) {
    if (headers[MYB_AI_HEADERS[i]]) {
      return mybReply(res, 403, { ok: false, code: "caller-ai", error: mybGate.COPY.noAi, message: mybGate.COPY.noAi });
    }
  }
  for (let i = 0; i < MYB_BLOCKED_HEADERS.length; i++) {
    if (headers[MYB_BLOCKED_HEADERS[i]]) {
      return mybReply(res, 403, { ok: false, code: "caller-blocked", error: mybGate.COPY.onlyYou, message: mybGate.COPY.onlyYou });
    }
  }

  let body = null;
  if (req.method === "POST") {
    const rawBody = await readBody(req);
    body = mybPlain(rawBody);
    if (!body) return mybReply(res, 400, { ok: false, code: "bad-request", error: "Request body must be a JSON object." });
    if (mybLiveRefused(body)) {
      return mybReply(res, 409, { ok: false, code: "collect-hold", error: mybGate.COPY.notOn, message: mybGate.COPY.notOn });
    }
    if (mybAutoRefused(body)) {
      return mybReply(res, 403, { ok: false, code: "automation", error: mybGate.COPY.onlyYou, message: mybGate.COPY.onlyYou });
    }
    if (mybHas(body, "caller") && body.caller !== undefined) {
      const c = String(body.caller || "").toLowerCase();
      if (MYB_AI_ROLES.indexOf(c) >= 0) {
        return mybReply(res, 403, { ok: false, code: "caller-ai", error: mybGate.COPY.noAi, message: mybGate.COPY.noAi });
      }
      if (c !== "human") {
        return mybReply(res, 403, { ok: false, code: "caller-blocked", error: mybGate.COPY.onlyYou, message: mybGate.COPY.onlyYou });
      }
    }
    if (mybHas(body, "seat") && body.seat !== undefined) {
      const st = String(body.seat || "").toLowerCase();
      if (MYB_AI_ROLES.indexOf(st) >= 0) {
        return mybReply(res, 403, { ok: false, code: "caller-ai", error: mybGate.COPY.noAi, message: mybGate.COPY.noAi });
      }
      if (st !== "owner") {
        return mybReply(res, 403, { ok: false, code: "seat", error: mybGate.COPY.onlyYou, message: mybGate.COPY.onlyYou });
      }
    }
  }

  await ready();

  if (mybIsVoiceKeyBearer(headers)) {
    return mybReply(res, 403, { ok: false, code: "caller-blocked", error: mybGate.COPY.onlyYou, message: mybGate.COPY.onlyYou });
  }

  const found = typeof libx.sessionFromReq === "function" ? libx.sessionFromReq(req, { slide: false }) : null;
  const sess = found && found.session;
  if (!sess) {
    if (headers["x-pin"]) {
      return mybReply(res, 403, { ok: false, code: "sign-in", error: mybGate.COPY.onlyYou, message: mybGate.COPY.onlyYou, signIn: true });
    }
    return mybReply(res, 401, { ok: false, code: "unauthorized", error: mybGate.COPY.onlyYou, message: mybGate.COPY.onlyYou });
  }

  const proof = typeof libx.sessionProof === "function" ? libx.sessionProof(sess.proof) : "";
  if (proof !== "password") {
    return mybReply(res, 403, { ok: false, code: "sign-in", error: mybGate.COPY.onlyYou, message: mybGate.COPY.onlyYou, signIn: true });
  }

  const role = String(sess.role || "").toLowerCase();
  if (MYB_AI_ROLES.indexOf(role) >= 0) {
    return mybReply(res, 403, { ok: false, code: "caller-ai", error: mybGate.COPY.noAi, message: mybGate.COPY.noAi });
  }
  if (MYB_NON_OWNER_ROLES.indexOf(role) >= 0 || (role && role !== "owner")) {
    return mybReply(res, 403, { ok: false, code: "seat", error: mybGate.COPY.onlyYou, message: mybGate.COPY.onlyYou });
  }

  const acc = typeof sess.accountId === "string" && mybLedger.safeAccountId(sess.accountId)
    ? ((mem.accounts || []).find((a) => a && a.id === sess.accountId) || null)
    : null;
  if (!acc) {
    return mybReply(res, 401, { ok: false, code: "unauthorized", error: mybGate.COPY.onlyYou, message: mybGate.COPY.onlyYou });
  }

  const accKind = String(acc.kind || "human").toLowerCase();
  if (MYB_AI_ROLES.indexOf(accKind) >= 0) {
    return mybReply(res, 403, { ok: false, code: "caller-ai", error: mybGate.COPY.noAi, message: mybGate.COPY.noAi });
  }
  if (accKind !== "human") {
    return mybReply(res, 403, { ok: false, code: "caller-blocked", error: mybGate.COPY.onlyYou, message: mybGate.COPY.onlyYou });
  }
  if (!role && sess.personId !== acc.id + "_owner") {
    return mybReply(res, 403, { ok: false, code: "seat", error: mybGate.COPY.onlyYou, message: mybGate.COPY.onlyYou });
  }

  const now = Date.now();
  const signedInAt = Date.parse(String(sess.createdAt || ""));
  if (!Number.isFinite(signedInAt) || signedInAt > now || now - signedInAt > mybGate.SESSION_MAX_AGE_MS) {
    return mybReply(res, 403, { ok: false, code: "stale-session", error: mybGate.COPY.onlyYou, message: mybGate.COPY.onlyYou, signIn: true });
  }

  // Own-property session construction (no prototype lookup).
  const gateSession = Object.create(null);
  gateSession.accountId = String(acc.id);
  gateSession.proof = "password";
  gateSession.signedInAt = signedInAt;

  const state = mybLoadState();
  if (!state.ok) {
    return mybReply(res, 409, { ok: false, code: state.code, error: state.message, message: state.message, paused: true });
  }
  const ledger = state.ledger;
  const ownerId = acc.id;

  if (req.method === "GET") {
    const ownerEntries = mybOwnerEntries(ledger, state, ownerId);
    const ownerIntents = state.intentsByOwner[ownerId] || [];
    const bal = ledger.hasAccount(ownerId) ? ledger.balanceOf(ownerId) : 0;
    const held = ledger.hasAccount(ownerId) ? ledger.heldOf(ownerId) : 0;
    const avail = ledger.hasAccount(ownerId) ? ledger.availableOf(ownerId) : 0;
    const killed = mybHas(state.killedOwners, ownerId);
    const arts = mybOwnedAccounts(state, ownerId).map((a) => ({
      id: a.id,
      kind: a.kind,
      sponsor: a.sponsor,
      fundItAway: a.fundItAway,
      balanceCents: ledger.hasAccount(a.id) ? ledger.balanceOf(a.id) : 0,
      availableCents: ledger.hasAccount(a.id) ? ledger.availableOf(a.id) : 0
    }));
    return mybReply(res, 200, {
      ok: true,
      account: ownerId,
      balanceCents: bal,
      heldCents: held,
      availableCents: avail,
      balance: mybLedger.formatMyb(bal),
      killed,
      paused: ledger.isPaused(),
      head: ledger.status().head,
      entries: ownerEntries,
      intents: ownerIntents,
      artificial: arts,
      caps: {
        ownerEntries: ownerEntries.length,
        maxOwnerEntries: MYB_MAX_OWNER_ENTRIES,
        globalEntries: ledger.entries().length,
        maxGlobalEntries: MYB_MAX_GLOBAL_ENTRIES,
        ownerIntents: ownerIntents.length,
        maxOwnerIntents: MYB_MAX_OWNER_INTENTS,
        globalIntents: mybTotalIntents(state.intentsByOwner),
        maxGlobalIntents: MYB_MAX_GLOBAL_INTENTS
      },
      message: killed ? mybGate.COPY.paused : (ownerEntries.length ? null : "No MYB activity yet.")
    });
  }

  const action = String(body.action || "");
  if (MYB_FORBIDDEN_MOVES.indexOf(action) >= 0) {
    return mybReply(res, 403, { ok: false, code: "collect-hold", error: mybGate.COPY.notOn, message: mybGate.COPY.notOn });
  }
  if (MYB_POST_ACTIONS.indexOf(action) < 0) {
    return mybReply(res, 400, { ok: false, code: "bad-action", error: "Unsupported MYB practice action." });
  }

  if (action === "register-artificial") {
    if (mybHas(state.killedOwners, ownerId)) {
      return mybReply(res, 409, { ok: false, code: "killed", error: mybGate.COPY.paused, message: mybGate.COPY.paused, killed: true });
    }
    const artId = body.account || body.id;
    const kind = body.kind;
    if (!mybLedger.safeAccountId(artId) || mybLedger.ARTIFICIAL_KINDS.indexOf(kind) < 0) {
      return mybReply(res, 400, { ok: false, code: "bad-account", error: "Provide a safe account id and kind (ai, si, or bot)." });
    }
    if (artId === ownerId) {
      return mybReply(res, 409, { ok: false, code: "account-exists", error: "Account id already belongs to your human account." });
    }
    if (mybHas(state.artificial, artId)) {
      const existing = state.artificial[artId];
      if (existing.sponsor === ownerId && existing.kind === kind) {
        return mybReply(res, 200, { ok: true, replayed: true, account: existing });
      }
      return mybReply(res, 409, { ok: false, code: "account-exists", error: "That artificial account id is already registered." });
    }
    if ((mem.accounts || []).some((a) => a && a.id === artId)) {
      return mybReply(res, 409, { ok: false, code: "account-exists", error: "That account id is already registered." });
    }
    if (mybOwnedAccounts(state, ownerId).length >= MYB_MAX_OWNER_ARTIFICIAL) {
      return mybReply(res, 409, { ok: false, code: "practice-full", error: "Practice artificial accounts per owner are capped at " + MYB_MAX_OWNER_ARTIFICIAL + "." });
    }
    const openCount = ledger.status().accounts + (ledger.hasAccount(ownerId) ? 0 : 1);
    if (openCount >= MYB_MAX_GLOBAL_ACCOUNTS) {
      return mybReply(res, 409, { ok: false, code: "practice-full", error: "Practice accounts are capped at " + MYB_MAX_GLOBAL_ACCOUNTS + "." });
    }
    mybEnsureOnLedger(ledger, { id: ownerId, kind: "human", sponsor: null });
    const lr = ledger.openAccount(artId, { kind, sponsor: ownerId });
    if (!lr.ok) return mybReply(res, 409, { ok: false, code: lr.code, error: lr.message || lr.detail, message: lr.message });
    const rec = { id: artId, kind, sponsor: ownerId, fundItAway: true };
    state.artificial[artId] = rec;
    mybPersistState(state);
    await save();
    return mybReply(res, 201, { ok: true, replayed: false, account: rec });
  }

  if (action === "yes") {
    const move = String(body.move || body.moveAction || "");
    if (MYB_FORBIDDEN_MOVES.indexOf(move) >= 0) {
      return mybReply(res, 403, { ok: false, code: "collect-hold", error: mybGate.COPY.notOn, message: mybGate.COPY.notOn });
    }
    if (MYB_PRACTICE_MOVES.indexOf(move) < 0) {
      return mybReply(res, 400, { ok: false, code: "bad-action", error: "move must be buy, spend, transfer, or refund." });
    }
    const targetAccount = mybHas(body, "account") && body.account !== undefined ? body.account : ownerId;
    if (!mybLedger.safeAccountId(targetAccount)) {
      return mybReply(res, 400, { ok: false, code: "bad-account", error: "Invalid account id." });
    }
    const isSelf = targetAccount === ownerId;
    const artRec = !isSelf && mybHas(state.artificial, targetAccount) ? state.artificial[targetAccount] : null;
    if (!isSelf && (!artRec || artRec.sponsor !== ownerId)) {
      return mybReply(res, 403, { ok: false, code: "not-owner", error: mybGate.COPY.onlyYou, message: mybGate.COPY.onlyYou });
    }
    const venue = mybHas(body, "venue") && body.venue !== undefined ? String(body.venue) : (artRec ? "fund-it-away" : "aia");
    if (venue === "off-platform") {
      return mybReply(res, 403, { ok: false, code: artRec ? "artificial-off-platform" : "venue-unsupported", error: mybGate.COPY.notOn, message: mybGate.COPY.notOn });
    }
    if (artRec && venue !== "fund-it-away") {
      return mybReply(res, 403, { ok: false, code: "artificial-venue", error: "Artificial accounts may only use MYB on Fund It Away." });
    }
    const extraRegs = [];
    let toId;
    if (move === "transfer") {
      if (!mybHas(body, "to") || !mybLedger.safeAccountId(body.to)) {
        return mybReply(res, 400, { ok: false, code: "bad-account", error: "transfer needs a valid registered recipient account." });
      }
      const toReg = mybFindRegisteredAccount(state, body.to);
      if (!toReg || !toReg.fundItAway) {
        return mybReply(res, 403, { ok: false, code: "unknown-destination", error: "Recipient must be a registered Fund It Away account." });
      }
      if (toReg.id === targetAccount) {
        return mybReply(res, 400, { ok: false, code: "bad-account", error: "to must be a different account." });
      }
      extraRegs.push(toReg);
      toId = toReg.id;
    } else if (mybHas(body, "to") && body.to !== undefined) {
      return mybReply(res, 400, { ok: false, code: "bad-field", error: "to is only allowed for transfer." });
    }
    let refText = "";
    if (mybHas(body, "reference") && body.reference !== undefined) {
      if (typeof body.reference !== "string" || body.reference.length > MYB_MAX_REF_LEN || /[\r\n\0]/.test(body.reference)) {
        return mybReply(res, 400, { ok: false, code: "bad-field", error: "reference must be a short plain string." });
      }
      refText = body.reference;
    }
    let reversesId = "";
    if (move === "refund") {
      if (typeof body.reverses !== "string" || !body.reverses) {
        return mybReply(res, 400, { ok: false, code: "bad-field", error: "refund needs reverses entry id." });
      }
      const origEntry = ledger.entries().find((e) => e && e.id === body.reverses);
      if (!origEntry || (origEntry.account !== targetAccount && origEntry.approvedBy !== ownerId)) {
        return mybReply(res, 404, { ok: false, code: "unknown-entry", error: "Entry to refund was not found on your account." });
      }
      const origLine = origEntry.lines.find((l) => l.account === origEntry.account);
      const expectedCents = origLine ? Math.abs(origLine.cents) : 0;
      if (body.cents !== expectedCents) {
        return mybReply(res, 400, { ok: false, code: "binding-mismatch", error: "refund cents must match the original entry." });
      }
      reversesId = origEntry.id;
    }

    const hydrated = mybHydrateGate(state, ownerId, extraRegs, now);
    if (!hydrated.ok) return mybReply(res, 409, { ok: false, code: hydrated.code, error: hydrated.message, message: hydrated.message, paused: true });

    const ownerIntents = state.intentsByOwner[ownerId] || [];
    const existingByIdem = typeof body.idempotencyKey === "string"
      ? ownerIntents.find((x) => x.idempotencyKey === body.idempotencyKey)
      : null;
    if (!existingByIdem) {
      if (ownerIntents.length >= MYB_MAX_OWNER_INTENTS || mybTotalIntents(state.intentsByOwner) >= MYB_MAX_GLOBAL_INTENTS) {
        return mybReply(res, 409, { ok: false, code: "practice-full", error: "Practice MYB intent cap reached. Nothing moved." });
      }
    }

    const yReq = {
      action: move,
      account: targetAccount,
      cents: body.cents,
      venue,
      idempotencyKey: body.idempotencyKey,
      session: gateSession
    };
    if (toId !== undefined) yReq.to = toId;
    if (mybHas(body, "ttlMs") && body.ttlMs !== undefined) yReq.ttlMs = body.ttlMs;

    const r = hydrated.gate.yes(yReq);
    if (!r.ok) {
      const status = r.code === "killed" || r.code === "practice-full" || r.code === "idempotency-conflict" ? 409 : 400;
      return mybReply(res, status, { ok: false, code: r.code, error: r.message || r.detail, message: r.message });
    }
    // Never treat a replayed yes() whose stored intent is stopped/killed/consumed/expired as active approval.
    if (r.replayed) {
      const intent = r.intent;
      if (intent.status !== "open") {
        return mybReply(res, 409, {
          ok: false,
          code: "intent-" + intent.status,
          error: intent.status === "killed" ? mybGate.COPY.paused : "That Yes intent is already " + intent.status + ".",
          message: intent.status === "killed" ? mybGate.COPY.paused : null,
          status: intent.status
        });
      }
      if (now > intent.expiresAt) {
        return mybReply(res, 409, { ok: false, code: "expired", error: "That Yes intent has expired.", status: "expired" });
      }
      return mybReply(res, 200, { ok: true, replayed: true, intent });
    }

    if (!state.intentsByOwner[ownerId]) state.intentsByOwner[ownerId] = [];
    state.intentsByOwner[ownerId].push(Object.assign({}, r.intent));
    if (!state.intentMeta[ownerId]) state.intentMeta[ownerId] = Object.create(null);
    state.intentMeta[ownerId][r.intent.id] = { reference: refText, reverses: reversesId };
    mybPersistState(state);
    await save();
    return mybReply(res, 201, { ok: true, replayed: false, intent: r.intent });
  }

  if (action === "confirm") {
    const hydrated = mybHydrateGate(state, ownerId, [], now);
    if (!hydrated.ok) return mybReply(res, 409, { ok: false, code: hydrated.code, error: hydrated.message, message: hydrated.message, paused: true });
    const r = hydrated.gate.confirm({ intentId: body.intentId, to: body.to, cents: body.cents, session: gateSession });
    if (!r.ok) {
      const status = r.code === "unknown-intent" ? 404 : (r.code === "killed" || r.code === "stopped" || r.code === "expired" || r.code === "already-consumed" ? 409 : 400);
      return mybReply(res, status, { ok: false, code: r.code, error: r.message || r.detail, message: r.message });
    }
    const list = state.intentsByOwner[ownerId] || [];
    const idx = list.findIndex((x) => x.id === r.intent.id);
    if (idx >= 0) list[idx] = Object.assign({}, r.intent);
    mybPersistState(state);
    await save();
    return mybReply(res, 200, { ok: true, replayed: !!r.replayed, intent: r.intent });
  }

  if (action === "consume") {
    if (mybHas(state.killedOwners, ownerId)) {
      return mybReply(res, 409, { ok: false, code: "killed", error: mybGate.COPY.paused, message: mybGate.COPY.paused, killed: true });
    }
    const ownerEntries = mybOwnerEntries(ledger, state, ownerId);
    if (ownerEntries.length >= MYB_MAX_OWNER_ENTRIES || ledger.entries().length >= MYB_MAX_GLOBAL_ENTRIES) {
      return mybReply(res, 409, { ok: false, code: "practice-full", error: "Practice MYB ledger cap reached. Nothing moved." });
    }
    const hydrated = mybHydrateGate(state, ownerId, [], now);
    if (!hydrated.ok) return mybReply(res, 409, { ok: false, code: hydrated.code, error: hydrated.message, message: hydrated.message, paused: true });
    const current = hydrated.gate.getIntent(body.intentId);
    if (!current) return mybReply(res, 404, { ok: false, code: "unknown-intent", error: "No such Yes intent." });
    if (current.status !== "open") {
      return mybReply(res, 409, {
        ok: false,
        code: "intent-" + current.status,
        error: current.status === "killed" ? mybGate.COPY.paused : "That Yes intent is " + current.status + ".",
        message: current.status === "killed" ? mybGate.COPY.paused : null
      });
    }
    if (MYB_FORBIDDEN_MOVES.indexOf(current.action) >= 0) {
      return mybReply(res, 403, { ok: false, code: "collect-hold", error: mybGate.COPY.notOn, message: mybGate.COPY.notOn });
    }
    const cReq = {
      intentId: body.intentId,
      action: mybHas(body, "move") ? body.move : (mybHas(body, "moveAction") ? body.moveAction : current.action),
      account: mybHas(body, "account") ? body.account : current.account,
      cents: mybHas(body, "cents") ? body.cents : current.cents,
      session: gateSession
    };
    if (mybHas(body, "to") && body.to !== undefined) cReq.to = body.to;
    else if (current.to) cReq.to = current.to;

    const gr = hydrated.gate.consume(cReq);
    if (!gr.ok) {
      const status = gr.code === "killed" || gr.code === "stopped" || gr.code === "expired" || gr.code === "already-consumed" || gr.code === "confirm-needed" ? 409 : 400;
      return mybReply(res, status, { ok: false, code: gr.code, error: gr.message || gr.detail, message: gr.message });
    }

    const intent = gr.intent;
    const meta = (state.intentMeta[ownerId] && state.intentMeta[ownerId][intent.id]) || {};
    mybEnsureOnLedger(ledger, { id: ownerId, kind: "human", sponsor: null });
    if (intent.account !== ownerId) mybEnsureOnLedger(ledger, mybFindRegisteredAccount(state, intent.account));
    if (intent.to) mybEnsureOnLedger(ledger, mybFindRegisteredAccount(state, intent.to));

    let lr;
    if (intent.action === "buy") {
      lr = ledger.buy({ account: intent.account, cents: intent.cents, idempotencyKey: intent.idempotencyKey, approvedBy: ownerId, venue: intent.venue, reference: meta.reference || undefined });
    } else if (intent.action === "spend") {
      lr = ledger.spend({ account: intent.account, cents: intent.cents, idempotencyKey: intent.idempotencyKey, approvedBy: ownerId, venue: intent.venue, reference: meta.reference || undefined });
    } else if (intent.action === "transfer") {
      lr = ledger.transfer({ account: intent.account, to: intent.to, cents: intent.cents, idempotencyKey: intent.idempotencyKey, approvedBy: ownerId, venue: intent.venue, reference: meta.reference || undefined });
    } else if (intent.action === "refund") {
      lr = ledger.refund({ reverses: meta.reverses, idempotencyKey: intent.idempotencyKey, approvedBy: ownerId, reference: meta.reference || undefined });
    } else {
      return mybReply(res, 403, { ok: false, code: "collect-hold", error: mybGate.COPY.notOn, message: mybGate.COPY.notOn });
    }

    if (!lr.ok) {
      return mybReply(res, 409, { ok: false, code: lr.code, error: lr.message || lr.detail, message: lr.message });
    }

    const list = state.intentsByOwner[ownerId] || [];
    const idx = list.findIndex((x) => x.id === intent.id);
    if (idx >= 0) list[idx] = Object.assign({}, intent);
    mybPersistState(state);
    await save();
    return mybReply(res, 200, {
      ok: true,
      intent,
      entry: lr.entry,
      balanceCents: ledger.balanceOf(intent.account),
      availableCents: ledger.availableOf(intent.account),
      head: ledger.status().head,
      message: lr.message || null
    });
  }

  if (action === "stop") {
    const hydrated = mybHydrateGate(state, ownerId, [], now);
    if (!hydrated.ok) return mybReply(res, 409, { ok: false, code: hydrated.code, error: hydrated.message, message: hydrated.message, paused: true });
    const r = hydrated.gate.stop({ intentId: body.intentId, session: gateSession });
    if (!r.ok) {
      const status = r.code === "unknown-intent" ? 404 : 409;
      return mybReply(res, status, { ok: false, code: r.code, error: r.message || r.detail, message: r.message });
    }
    const list = state.intentsByOwner[ownerId] || [];
    const idx = list.findIndex((x) => x.id === r.intent.id);
    if (idx >= 0) list[idx] = Object.assign({}, r.intent);
    mybPersistState(state);
    await save();
    return mybReply(res, 200, { ok: true, replayed: !!r.replayed, intent: r.intent });
  }

  if (action === "kill") {
    if (mybHas(body, "account") && body.account !== undefined && body.account !== ownerId) {
      const art = mybHas(state.artificial, body.account) ? state.artificial[body.account] : null;
      if (!art || art.sponsor !== ownerId) {
        return mybReply(res, 403, { ok: false, code: "not-owner", error: mybGate.COPY.onlyYou, message: mybGate.COPY.onlyYou });
      }
    }
    const hydrated = mybHydrateGate(state, ownerId, [], now);
    if (!hydrated.ok) return mybReply(res, 409, { ok: false, code: hydrated.code, error: hydrated.message, message: hydrated.message, paused: true });
    const r = hydrated.gate.kill({ account: ownerId, session: gateSession });
    if (!r.ok) {
      return mybReply(res, 403, { ok: false, code: r.code, error: r.message || r.detail, message: r.message });
    }
    state.killedOwners[ownerId] = true;
    const list = state.intentsByOwner[ownerId] || [];
    for (let i = 0; i < list.length; i++) {
      if (list[i].status === "open") {
        list[i].status = "killed";
        list[i].hash = mybGate.intentHash(list[i]);
      }
    }
    mybPersistState(state);
    await save();
    return mybReply(res, 200, { ok: true, killed: true, killedAccount: ownerId, message: mybGate.COPY.paused });
  }

  return mybReply(res, 400, { ok: false, code: "bad-action", error: "Unsupported MYB practice action." });
}

module.exports = async function handler(req, res) {
  if (wantsMyb(req)) return mybPractice(req, res);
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
