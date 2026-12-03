// Account queues: named sets of desks stored on the existing account object
// (acc.queues), same pattern as setupCards. No new store. Saved with lib.save().
// Shape: { id, name, desks }. Gate is the same as GET /api/jobs?desks=all:
// only a password aia_session. PIN, a desk-code session, and a stranger get
// 403 with an error code only. Every refusal writes nothing; GET never writes.
const { cors, mem, save, ready, readBody, slugify, queueSession } = require("./_lib");

const MAX_QUEUES = 12;
const MAX_NAME = 40;
const MAX_DESKS = 50;

function queuesOf(acc) {
  return acc && Array.isArray(acc.queues) ? acc.queues : [];
}

function refuse(res, status, code) {
  return res.status(status).json({ ok: false, error: code });
}

// Control characters (C0, DEL, C1) become a space; runs of whitespace then
// collapse to one space. Only ever called with a string.
function stripControls(s) {
  return String(s).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
}

function collapseSpace(s) {
  return String(s).replace(/\s+/g, " ");
}

function graphemeCount(s) {
  return graphemeList(s).length;
}

function graphemeList(s) {
  const text = String(s == null ? "" : s);
  if (typeof Intl !== "undefined" && Intl.Segmenter) {
    const out = [];
    const seg = new Intl.Segmenter("en", { granularity: "grapheme" });
    for (const part of seg.segment(text)) out.push(part.segment);
    return out;
  }
  return fallbackGraphemes(text);
}

// Code-point walk that keeps ZWJ sequences, variation selectors, skin tones,
// and regional-indicator flag pairs with the cluster they belong to.
function fallbackGraphemes(text) {
  const cps = [];
  for (const ch of String(text || "")) cps.push(ch);
  const out = [];
  let i = 0;
  function isVS(cp) {
    const c = cp.codePointAt(0);
    return (c >= 0xfe00 && c <= 0xfe0f) || (c >= 0xe0100 && c <= 0xe01ef);
  }
  function isSkin(cp) {
    const c = cp.codePointAt(0);
    return c >= 0x1f3fb && c <= 0x1f3ff;
  }
  function isZWJ(cp) { return cp === "\u200d"; }
  function isRI(cp) {
    const c = cp.codePointAt(0);
    return c >= 0x1f1e6 && c <= 0x1f1ff;
  }
  while (i < cps.length) {
    let cluster = cps[i];
    i += 1;
    if (isRI(cluster) && i < cps.length && isRI(cps[i])) {
      cluster += cps[i];
      i += 1;
    }
    for (;;) {
      while (i < cps.length && (isVS(cps[i]) || isSkin(cps[i]))) {
        cluster += cps[i];
        i += 1;
      }
      if (i < cps.length && isZWJ(cps[i])) {
        cluster += cps[i];
        i += 1;
        if (i < cps.length) {
          cluster += cps[i];
          i += 1;
          continue;
        }
      }
      break;
    }
    out.push(cluster);
  }
  return out;
}

function cutGraphemes(s, n) {
  const parts = graphemeList(s);
  if (parts.length <= n) return parts.join("");
  return parts.slice(0, Math.max(0, n)).join("");
}

// A name must be a string. Anything else is refused, never coerced.
function cleanName(raw) {
  if (typeof raw !== "string") return "";
  const stripped = collapseSpace(stripControls(raw)).trim();
  return cutGraphemes(stripped, MAX_NAME).trim();
}

// Names compare whitespace-collapsed and case-insensitive.
function nameKey(s) {
  return collapseSpace(String(s || "")).trim().toLowerCase();
}

function desksKey(desks) {
  return (desks || []).slice().sort().join("\n");
}

function sameDesks(a, b) {
  return desksKey(a) === desksKey(b);
}

// Only ANOTHER queue's name clashes: exceptId is the queue being edited.
function nameClash(queues, name, exceptId) {
  const n = nameKey(name);
  return (queues || []).some((q) => q && q.id !== exceptId && nameKey(q.name) === n);
}

// True when a stored name is this name, or this name plus " N" (as uniqueName
// would have cut it to fit the suffix).
function sameNameOrNumbered(stored, name) {
  const q = nameKey(stored);
  const n = nameKey(name);
  if (!n) return false;
  if (q === n) return true;
  const m = /^(.*) ([0-9]+)$/.exec(q);
  if (!m) return false;
  const room = MAX_NAME - graphemeCount(" " + m[2]);
  return m[1] === n || m[1] === nameKey(cutGraphemes(name, room));
}

// A queue already saved under this name (or this name plus " N") with the
// same desk set, compared as a set. A repeat save updates it in place.
function findSame(queues, name, desks) {
  return (queues || []).find((q) => q && sameNameOrNumbered(q.name, name) && sameDesks(q.desks, desks)) || null;
}

function uniqueName(queues, name, exceptId) {
  if (!nameClash(queues, name, exceptId)) return name;
  let n = 2;
  for (;;) {
    const suffix = " " + n;
    const room = MAX_NAME - graphemeCount(suffix);
    const candidate = cutGraphemes(name, room).trim() + suffix;
    if (!nameClash(queues, candidate, exceptId)) return candidate;
    n += 1;
  }
}

function newId(queues) {
  const used = {};
  (queues || []).forEach((q) => { if (q && q.id) used[q.id] = true; });
  let id = "";
  let n = 0;
  do {
    id = "q" + Date.now().toString(36) + (n ? n.toString(36) : "") + Math.random().toString(36).slice(2, 8);
    n += 1;
  } while (used[id]);
  return id.slice(0, 24);
}

function publicQueue(q) {
  return { id: q.id, name: q.name, desks: (q.desks || []).slice() };
}

function readableSlugs(session, acc) {
  const account = require("./_account");
  const home = (mem.workspaces || []).find((w) => w && w.slug === session.workspace) || null;
  const person = home && session.personId
    ? ((home.people || []).find((p) => p && p.id === session.personId) || null)
    : null;
  const hintPerson = person || { id: session.personId, accountId: session.accountId, name: session.name, role: session.role };
  const built = account.queueForPerson(hintPerson, acc, session.workspace);
  const out = {};
  (built.desks || []).forEach((d) => {
    if (!d || !d.slug) return;
    if (d.status === "pending" || d.status === "denied") return;
    out[d.slug] = true;
  });
  return out;
}

function cleanDesks(input, readable) {
  const seen = {};
  const out = [];
  input.forEach((item) => {
    if (typeof item !== "string") return;
    const slug = slugify(item);
    if (!slug || seen[slug]) return;
    if (!readable[slug]) return;
    seen[slug] = true;
    out.push(slug);
  });
  return out;
}


// A body that is not a JSON object is refused (null), never a 500.
async function readJson(req) {
  let body;
  try {
    if (typeof req.body === "string") body = JSON.parse(req.body);
    else body = await readBody(req);
  } catch (e) {
    return null;
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  return body;
}

function gateSession(req) {
  return queueSession(req);
}

function accountOf(session) {
  if (!session || !session.accountId) return null;
  return (mem.accounts || []).find((a) => a && a.id === session.accountId) || null;
}

async function handler(req, res) {
  cors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  await ready();
  const session = gateSession(req);
  if (!session) return refuse(res, 403, "session");
  const acc = accountOf(session);
  if (!acc) return refuse(res, 403, "session");

  if (req.method === "GET") {
    return res.status(200).json({ ok: true, queues: queuesOf(acc).slice(0, MAX_QUEUES).map(publicQueue) });
  }

  if (req.method !== "POST") return refuse(res, 405, "method");

  const body = await readJson(req);
  if (!body) return refuse(res, 400, "body");
  const action = body.action === undefined ? (body.forget === true ? "forget" : "save") : body.action;
  if (action !== "save" && action !== "forget") return refuse(res, 400, "action");

  if (action === "forget") {
    const id = typeof body.id === "string" ? body.id.trim() : "";
    const rows = queuesOf(acc);
    const idx = rows.findIndex((q) => q && q.id === id);
    if (!id || idx < 0) return refuse(res, 404, "id");
    const next = rows.filter((q) => q && q.id !== id);
    acc.queues = next;
    await save();
    return res.status(200).json({ ok: true, queues: next.slice(0, MAX_QUEUES).map(publicQueue) });
  }

  const name = cleanName(body && body.name);
  if (!name) return refuse(res, 400, "name");
  if (!Array.isArray(body.desks)) return refuse(res, 400, "desks");
  const desks = cleanDesks(body.desks, readableSlugs(session, acc));
  if (!desks.length || desks.length > MAX_DESKS) return refuse(res, 400, "desks");

  // Work on a copy; acc.queues only changes on a 200.
  const rows = queuesOf(acc).slice();
  if (body.id != null && typeof body.id !== "string") return refuse(res, 400, "id");
  const givenId = typeof body.id === "string" ? body.id.trim() : "";
  // Only this account's own rows: an id from anywhere else is a plain new save.
  const existing = givenId ? (rows.find((q) => q && q.id === givenId) || null) : null;

  // Edit by id: never suffixed against itself, only against another queue.
  if (existing) {
    const savedName = uniqueName(rows, name, existing.id);
    const edited = { id: existing.id, name: savedName, desks: desks.slice() };
    acc.queues = rows.map((q) => (q === existing ? edited : q));
    await save();
    return res.status(200).json({ ok: true, queue: publicQueue(edited), name: savedName });
  }

  // Same name (or name + " N") and the same desk set: update in place, no new row.
  const match = findSame(rows, name, desks);
  if (match) {
    if ((match.desks || []).join("\n") !== desks.join("\n")) {
      const updated = { id: match.id, name: match.name, desks: desks.slice() };
      acc.queues = rows.map((q) => (q === match ? updated : q));
      await save();
      return res.status(200).json({ ok: true, queue: publicQueue(updated), name: updated.name });
    }
    return res.status(200).json({ ok: true, queue: publicQueue(match), name: match.name });
  }

  if (rows.length >= MAX_QUEUES) return refuse(res, 409, "full");
  const savedName = uniqueName(rows, name, "");
  const row = { id: newId(rows), name: savedName, desks: desks.slice() };
  rows.push(row);
  acc.queues = rows;
  await save();
  return res.status(200).json({ ok: true, queue: publicQueue(row), name: savedName });
}

module.exports = handler;
module.exports.cleanName = cleanName;
module.exports.cutGraphemes = cutGraphemes;
