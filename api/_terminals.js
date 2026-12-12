// Human desks and project desks under terminals, on the account that is
// already signed in. Stored on acc.terminals in the same save as desks and
// queues. No new store, no new key, no env, no spend.
//
// A terminal is { id, name, queues, humans, projects }.
// queues are ids of acc.queues (named sets of desks that already exist).
// humans and projects are { id, name, desk } links to desks this account
// can already open, or a desk opened here and filed on this same account.
//
// This file never reads or writes jobs. Stop and Kill stay on the card.
// A killed job is never touched here, so it cannot be un-killed here.
const crypto = require("crypto");
const lib = require("./_lib");
const account = require("./_account");

const MAX_TERMINALS = 12;
const MAX_NAME = 40;
const MAX_DESKS = 24;
const MAX_QUEUES = 12;

const NAME_NEED = "Give this a name.";
const FULL = "This account already has 12 terminals.";
const NAME_TAKEN = "That name is already a terminal.";
const SIDE_NEED = "Pick people or a project.";
const DESK_NEED = "Pick a desk.";
const DESK_FOREIGN = "That desk is not on this account.";
const DESK_ON = "That desk is already on this terminal.";
const DESK_FULL = "This terminal already has 24 desks there.";
const PIN_NEED = "Pick a desk code with at least 4 digits.";
const PIN_DIGITS = "Desk code is digits only.";
const DESK_OPEN = "That desk name is already open.";
const QUEUE_NEED = "Pick a queue.";
const QUEUE_FOREIGN = "That queue is not on this account.";
const QUEUE_ON = "That queue is already on this terminal.";
const QUEUE_FULL = "This terminal already has 12 queues.";
const MISSING = "No terminal with that name.";
const BAD_BODY = "That request did not read. Nothing was saved.";
const BAD_ACTION = "That action is not on this page.";
const SESSION = "Sign in to open terminals.";

function refuse(res, status, error) {
  return res.status(status).json({ ok: false, error: error });
}

function terminalsOf(acc) {
  return acc && Array.isArray(acc.terminals) ? acc.terminals : [];
}

function stripControls(s) {
  return String(s).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
}

function cutPoints(s, n) {
  const chars = Array.from(String(s || ""));
  if (chars.length <= n) return chars.join("");
  return chars.slice(0, Math.max(0, n)).join("");
}

function cleanName(raw) {
  if (typeof raw !== "string") return "";
  return cutPoints(stripControls(raw).replace(/\s+/g, " ").trim(), MAX_NAME).trim();
}

function nameKey(s) {
  return String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
}

function newId(prefix, rows) {
  const seen = Object.create(null);
  (rows || []).forEach((row) => { if (row && row.id) seen[row.id] = true; });
  let id = "";
  do {
    id = prefix + crypto.randomBytes(4).toString("hex");
  } while (seen[id]);
  return id;
}

function gate(req) {
  return lib.queueSession(req);
}

function accountOf(session) {
  if (!session || !session.accountId) return null;
  return (lib.mem.accounts || []).find((a) => a && a.id === session.accountId) || null;
}

function readableMap(session, acc) {
  const person = {
    id: session.personId,
    accountId: session.accountId,
    email: session.email || "",
    role: session.role || ""
  };
  const built = account.queueForPerson(person, acc, session.workspace || "");
  const out = Object.create(null);
  (built.desks || []).forEach((d) => {
    if (!d || !d.slug) return;
    if (d.status === "pending" || d.status === "denied") return;
    out[d.slug] = d.name || d.slug;
  });
  return out;
}

function queueMap(acc) {
  const out = Object.create(null);
  const rows = acc && Array.isArray(acc.queues) ? acc.queues : [];
  rows.forEach((q) => {
    if (!q || typeof q.id !== "string" || !q.id) return;
    out[q.id] = {
      id: q.id,
      name: typeof q.name === "string" ? q.name : "",
      desks: Array.isArray(q.desks) ? q.desks.filter((s) => typeof s === "string") : []
    };
  });
  return out;
}

function publicLink(row) {
  if (!row || typeof row.id !== "string") return null;
  return {
    id: row.id,
    name: typeof row.name === "string" ? row.name : "",
    desk: typeof row.desk === "string" ? row.desk : ""
  };
}

function publicTerminal(row, queues) {
  const qids = Array.isArray(row.queues) ? row.queues : [];
  const queuesOut = [];
  qids.forEach((id) => {
    if (typeof id !== "string" || !queues[id]) return;
    const q = queues[id];
    queuesOut.push({ id: q.id, name: q.name, desks: q.desks.slice() });
  });
  const humans = (Array.isArray(row.humans) ? row.humans : []).map(publicLink).filter(Boolean);
  const projects = (Array.isArray(row.projects) ? row.projects : []).map(publicLink).filter(Boolean);
  return {
    id: row.id,
    name: typeof row.name === "string" ? row.name : "",
    queues: queuesOut,
    humans: humans,
    projects: projects
  };
}

function publicBody(acc, session) {
  const queues = queueMap(acc);
  const desks = readableMap(session, acc);
  const deskList = [];
  Object.keys(desks).forEach((slug) => deskList.push({ slug: slug, name: desks[slug] }));
  const queueList = [];
  Object.keys(queues).forEach((id) => queueList.push({ id: id, name: queues[id].name }));
  return {
    ok: true,
    master: { name: (acc && (acc.name || acc.ownerName)) || "" },
    terminals: terminalsOf(acc).slice(0, MAX_TERMINALS).map((row) => publicTerminal(row, queues)),
    desks: deskList,
    queues: queueList
  };
}

function sideList(row, side) {
  if (!row) return [];
  if (side === "human") return Array.isArray(row.humans) ? row.humans : [];
  if (side === "project") return Array.isArray(row.projects) ? row.projects : [];
  return null;
}

function setSide(row, side, list) {
  if (side === "human") row.humans = list;
  else row.projects = list;
}

async function readJson(req) {
  let body;
  try {
    if (typeof req.body === "string") body = JSON.parse(req.body);
    else body = await lib.readBody(req);
  } catch (e) {
    return null;
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  return body;
}

function findTerminal(rows, id) {
  if (typeof id !== "string" || !id.trim()) return null;
  const want = id.trim();
  return rows.find((row) => row && row.id === want) || null;
}

function blankTerminal(rows, name) {
  return { id: newId("t_", rows), name: name, queues: [], humans: [], projects: [] };
}

async function handler(req, res) {
  lib.cors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  await lib.ready();
  const session = gate(req);
  if (!session) return refuse(res, 403, SESSION);
  const acc = accountOf(session);
  if (!acc) return refuse(res, 403, SESSION);

  if (req.method === "GET") {
    return res.status(200).json(publicBody(acc, session));
  }
  if (req.method !== "POST") return refuse(res, 405, BAD_ACTION);
  if (typeof lib.storeNotReady === "function" && lib.storeNotReady(res)) return;

  const body = await readJson(req);
  if (!body) return refuse(res, 400, BAD_BODY);
  const action = typeof body.action === "string" ? body.action : "list";
  if (action === "list") return res.status(200).json(publicBody(acc, session));

  const rows = terminalsOf(acc).slice();

  if (action === "save") {
    const name = cleanName(body.name);
    if (!name) return refuse(res, 400, NAME_NEED);
    const existing = findTerminal(rows, body.id);
    const clash = rows.find((row) => row && row !== existing && nameKey(row.name) === nameKey(name));
    if (clash) return refuse(res, 409, NAME_TAKEN);
    if (existing) {
      if (existing.name === name) return res.status(200).json(publicBody(acc, session));
      existing.name = name;
      acc.terminals = rows;
      await lib.save();
      return res.status(200).json(publicBody(acc, session));
    }
    if (rows.length >= MAX_TERMINALS) return refuse(res, 409, FULL);
    rows.push(blankTerminal(rows, name));
    acc.terminals = rows;
    await lib.save();
    return res.status(200).json(publicBody(acc, session));
  }

  if (action === "forget") {
    const existing = findTerminal(rows, body.id);
    if (!existing) return res.status(200).json(publicBody(acc, session));
    acc.terminals = rows.filter((row) => row !== existing);
    await lib.save();
    return res.status(200).json(publicBody(acc, session));
  }

  const needsTerminal = action === "add-queue" || action === "forget-queue" || action === "add-desk" || action === "open-desk" || action === "forget-desk";
  if (!needsTerminal) return refuse(res, 400, BAD_ACTION);
  const terminal = findTerminal(rows, body.terminalId || body.id);
  if (!terminal) return refuse(res, 404, MISSING);

  if (action === "add-queue" || action === "forget-queue") {
    const qid = typeof body.queueId === "string" ? body.queueId.trim() : "";
    if (!qid) return refuse(res, 400, QUEUE_NEED);
    const known = queueMap(acc);
    const have = Array.isArray(terminal.queues) ? terminal.queues.filter((id) => typeof id === "string") : [];
    if (action === "forget-queue") {
      if (have.indexOf(qid) < 0) return res.status(200).json(publicBody(acc, session));
      terminal.queues = have.filter((id) => id !== qid);
      acc.terminals = rows;
      await lib.save();
      return res.status(200).json(publicBody(acc, session));
    }
    if (!known[qid]) return refuse(res, 400, QUEUE_FOREIGN);
    if (have.indexOf(qid) >= 0) return res.status(200).json(publicBody(acc, session));
    if (have.length >= MAX_QUEUES) return refuse(res, 409, QUEUE_FULL);
    terminal.queues = have.concat([qid]);
    acc.terminals = rows;
    await lib.save();
    return res.status(200).json(publicBody(acc, session));
  }

  if (action === "add-desk" || action === "open-desk" || action === "forget-desk") {
    const side = body.side === "human" || body.side === "project" ? body.side : "";
    if (!side) return refuse(res, 400, SIDE_NEED);
    const list = sideList(terminal, side).slice();

    if (action === "forget-desk") {
      const id = typeof body.linkId === "string" ? body.linkId.trim() : (typeof body.deskId === "string" ? body.deskId.trim() : "");
      if (!id) return refuse(res, 400, DESK_NEED);
      if (!list.some((row) => row && row.id === id)) return res.status(200).json(publicBody(acc, session));
      setSide(terminal, side, list.filter((row) => row && row.id !== id));
      acc.terminals = rows;
      await lib.save();
      return res.status(200).json(publicBody(acc, session));
    }

    let slug = "";
    let label = "";
    if (action === "open-desk") {
      label = cleanName(body.name);
      if (!label) return refuse(res, 400, NAME_NEED);
      const pin = typeof body.pin === "string" ? body.pin : "";
      if (pin.length < 4) return refuse(res, 400, PIN_NEED);
      if (!/^\d+$/.test(pin)) return refuse(res, 400, PIN_DIGITS);
      slug = lib.slugify(label);
      if (!slug) return refuse(res, 400, NAME_NEED);
      lib.mem.workspaces = Array.isArray(lib.mem.workspaces) ? lib.mem.workspaces : [];
      if (lib.mem.workspaces.some((w) => w && w.slug === slug)) return refuse(res, 409, DESK_OPEN);
    } else {
      slug = lib.slugify(typeof body.desk === "string" ? body.desk : "");
      if (!slug) return refuse(res, 400, DESK_NEED);
      const readable = readableMap(session, acc);
      if (!readable[slug]) return refuse(res, 400, DESK_FOREIGN);
      label = cleanName(typeof body.name === "string" ? body.name : "") || readable[slug] || slug;
    }

    const otherSide = side === "human" ? sideList(terminal, "project") : sideList(terminal, "human");
    if (list.some((row) => row && row.desk === slug) || (otherSide || []).some((row) => row && row.desk === slug)) {
      return refuse(res, 409, DESK_ON);
    }
    if (list.length >= MAX_DESKS) return refuse(res, 409, DESK_FULL);

    if (action === "open-desk") {
      const pin = body.pin;
      const row = {
        slug: slug,
        name: (acc.ownerName || acc.name || label),
        biz: label,
        city: "",
        model: "Desk",
        email: "",
        pin: lib.hashPin(pin),
        createdAt: new Date().toISOString(),
        people: []
      };
      lib.ensurePeople(row);
      if (row.people[0]) {
        row.people[0].name = acc.ownerName || label;
        row.people[0].kind = "owner";
        row.people[0].role = "owner";
        row.people[0].status = "approved";
        if (row.pin && !row.people[0].pin) row.people[0].pin = row.pin;
      }
      lib.mem.workspaces.unshift(row);
      account.connectDesk(acc, row, "owner");
    }

    list.push({ id: newId(side === "human" ? "h_" : "p_", list), name: label, desk: slug });
    setSide(terminal, side, list);
    acc.terminals = rows;
    await lib.save();
    return res.status(200).json(publicBody(acc, session));
  }

  return refuse(res, 400, BAD_ACTION);
}

module.exports = handler;
module.exports.cleanName = cleanName;
module.exports.WORDS = {
  NAME_NEED: NAME_NEED,
  FULL: FULL,
  NAME_TAKEN: NAME_TAKEN,
  SIDE_NEED: SIDE_NEED,
  DESK_NEED: DESK_NEED,
  DESK_FOREIGN: DESK_FOREIGN,
  DESK_ON: DESK_ON,
  DESK_FULL: DESK_FULL,
  PIN_NEED: PIN_NEED,
  PIN_DIGITS: PIN_DIGITS,
  DESK_OPEN: DESK_OPEN,
  QUEUE_NEED: QUEUE_NEED,
  QUEUE_FOREIGN: QUEUE_FOREIGN,
  QUEUE_ON: QUEUE_ON,
  QUEUE_FULL: QUEUE_FULL,
  MISSING: MISSING,
  BAD_BODY: BAD_BODY,
  BAD_ACTION: BAD_ACTION,
  SESSION: SESSION
};
