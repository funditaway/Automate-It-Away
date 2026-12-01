// Account queues: named sets of desks stored on the existing account object
// (acc.queues), same pattern as setupCards. No new store. Saved with lib.save().
// Shape: { id, name, desks }. Gate is the same as GET /api/jobs?desks=all:
// only a password aia_session. PIN, a desk-code session, and a stranger get
// 403 with an error code only.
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

function stripControls(s) {
  return String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f]/g, "");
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

function cleanName(raw) {
  const stripped = stripControls(raw).trim();
  return cutGraphemes(stripped, MAX_NAME).trim();
}

function desksKey(desks) {
  return (desks || []).slice().sort().join("\n");
}

function sameDesks(a, b) {
  return desksKey(a) === desksKey(b);
}

function nameClash(queues, name, exceptId) {
  const n = String(name || "").toLowerCase();
  return (queues || []).some((q) => q && q.id !== exceptId && String(q.name || "").toLowerCase() === n);
}

function findSame(queues, name, desks) {
  const n = String(name || "").toLowerCase();
  return (queues || []).find((q) => q && String(q.name || "").toLowerCase() === n && sameDesks(q.desks, desks)) || null;
}

function uniqueName(queues, name, exceptId) {
  if (!nameClash(queues, name, exceptId)) return name;
  let n = 2;
  for (;;) {
    const suffix = " " + n;
    const room = MAX_NAME - graphemeCount(suffix);
    const candidate = cutGraphemes(name, room) + suffix;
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
    const slug = slugify(item);
    if (!slug || seen[slug]) return;
    if (!readable[slug]) return;
    seen[slug] = true;
    out.push(slug);
  });
  return out;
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
    return res.status(200).json({ ok: true, queues: queuesOf(acc).map(publicQueue) });
  }

  if (req.method !== "POST") return refuse(res, 405, "method");

  const body = await readBody(req);
  const action = String((body && (body.action || (body.forget ? "forget" : "save"))) || "save").toLowerCase();

  if (action === "forget") {
    const id = String((body && (body.id || body.queueId)) || "").trim();
    const rows = queuesOf(acc);
    const idx = rows.findIndex((q) => q && q.id === id);
    if (!id || idx < 0) return refuse(res, 404, "id");
    const next = rows.filter((q) => q && q.id !== id);
    acc.queues = next;
    await save();
    return res.status(200).json({ ok: true, queues: next.map(publicQueue) });
  }

  const name = cleanName(body && body.name);
  if (!name) return refuse(res, 400, "name");
  if (!body || !Array.isArray(body.desks)) return refuse(res, 400, "desks");
  const desks = cleanDesks(body.desks, readableSlugs(session, acc));
  if (!desks.length || desks.length > MAX_DESKS) return refuse(res, 400, "desks");

  if (!Array.isArray(acc.queues)) acc.queues = [];
  const rows = acc.queues;
  const givenId = String((body && (body.id || body.queueId)) || "").trim();
  const existing = givenId ? (rows.find((q) => q && q.id === givenId) || null) : null;

  // Same name + same desks is an update/no-op, never a suffix.
  const match = findSame(rows, name, desks);
  if (match && (!existing || existing.id === match.id)) {
    if (existing) {
      existing.name = name;
      existing.desks = desks.slice();
      await save();
      return res.status(200).json({ ok: true, queue: publicQueue(existing), name: existing.name });
    }
    return res.status(200).json({ ok: true, queue: publicQueue(match), name: match.name });
  }

  if (existing) {
    const savedName = uniqueName(rows, name, existing.id);
    existing.name = savedName;
    existing.desks = desks.slice();
    await save();
    return res.status(200).json({ ok: true, queue: publicQueue(existing), name: savedName });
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
