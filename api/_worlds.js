"use strict";
// ABL-18 Slice AW1a: AI Worlds core + portable .aiapack World Rulebook (kind "world").
// A pure, server-owned helper: no route, no file, no network. The caller owns the store
// object (mem) and persists it. Every id, owner, status, lineage entry, audit entry and
// timestamp is set here on the server; caller input can never set or forge them.
//
// Lifecycle: create (active) -> freeze (read-only archive) -> sunset (soft-archive).
// A frozen World keeps its reads and audit history but refuses rulebook edits.
// A sunset World refuses edits and forks (new activity) and keeps its audit and lineage.
// Fork copies a World's rulebook into a brand new World and never changes the source.
const crypto = require("crypto");

const MAX_WORLDS_PER_SPONSOR = 20;
const MAX_NAME_LEN = 80;
const MAX_TONE_LEN = 160;
const MAX_LAWS = 30;
const MAX_LAW_LEN = 280;
const MAX_NOTE_LEN = 160;
const ALLOWED_OUTPUTS = Object.freeze(["packs", "skins", "prototypes", "research-notes", "child-ai-proposals"]);
const ALLOWED_VISIBILITY = Object.freeze(["invite-only", "observable", "public"]);
const MIN_TURN_CAP = 1;
const MAX_TURN_CAP = 200;
const DEFAULT_TURN_CAP = 24;
const MIN_RATE_CAP = 1;
const MAX_RATE_CAP = 500;
const DEFAULT_RATE_CAP = 60;
const MAX_AUDIT_ENTRIES = 100;
const RULEBOOK_KIND = "world";
const RULEBOOK_VERSION = 1;
const STATUSES = Object.freeze(["active", "frozen", "sunset"]);
const ID_RE = /^wld_[0-9a-f]{24}$/;
const RULEBOOK_FIELDS = Object.freeze(["name", "laws", "tone", "allowedOutputs", "turnCap", "rateCap", "visibility"]);

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function fail(code, error) { return { ok: false, code: code, error: error }; }

function cleanText(v, max) {
  if (typeof v !== "string") return null;
  return v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max).trim();
}

function cleanId(v, max) {
  if (typeof v !== "string") return "";
  const s = v.trim();
  if (!s || s.length > (max || 120)) return "";
  if (!/^[A-Za-z0-9][A-Za-z0-9._:@-]*$/.test(s)) return "";
  return s;
}

function nowIso(opts) {
  const o = isObj(opts) ? opts : {};
  const t = typeof o.now === "function" ? o.now() : Date.now();
  const d = new Date(typeof t === "number" && Number.isFinite(t) ? t : Date.now());
  return d.toISOString();
}

function actorOf(actor) {
  const a = isObj(actor) ? actor : {};
  return {
    sponsorId: cleanId(a.sponsorId),
    workerId: cleanId(a.workerId) || null,
    team: a.team === true
  };
}

// ---- field validation -------------------------------------------------------

function readName(v) {
  const s = cleanText(v, MAX_NAME_LEN);
  if (!s) return fail("bad_name", "Give the World a name.");
  return { ok: true, value: s };
}

function readLaws(v) {
  if (v === undefined || v === null) return { ok: true, value: [] };
  if (!Array.isArray(v)) return fail("bad_laws", "Laws must be a list.");
  const out = [];
  for (let i = 0; i < v.length; i++) {
    if (typeof v[i] !== "string") return fail("bad_laws", "Each law must be text.");
    const s = cleanText(v[i], MAX_LAW_LEN);
    if (s) out.push(s);
  }
  return { ok: true, value: out.slice(0, MAX_LAWS) };
}

function readTone(v) {
  if (v === undefined || v === null) return { ok: true, value: "" };
  if (typeof v !== "string") return fail("bad_tone", "Tone must be text.");
  return { ok: true, value: cleanText(v, MAX_TONE_LEN) || "" };
}

function readOutputs(v) {
  if (v === undefined || v === null) return { ok: true, value: ["packs"] };
  if (!Array.isArray(v)) return fail("bad_outputs", "Allowed outputs must be a list.");
  const out = [];
  for (let i = 0; i < v.length; i++) {
    const s = typeof v[i] === "string" ? v[i].trim() : "";
    if (ALLOWED_OUTPUTS.indexOf(s) < 0) return fail("bad_outputs", "That output is not allowed in a World.");
    if (out.indexOf(s) < 0) out.push(s);
  }
  if (!out.length) return { ok: true, value: ["packs"] };
  return { ok: true, value: out };
}

function readCap(v, min, max, def, code, label) {
  if (v === undefined || v === null) return { ok: true, value: def };
  if (typeof v !== "number" || !Number.isFinite(v)) return fail(code, label + " must be a number.");
  const n = Math.floor(v);
  return { ok: true, value: Math.min(max, Math.max(min, n)) };
}
const readTurnCap = (v) => readCap(v, MIN_TURN_CAP, MAX_TURN_CAP, DEFAULT_TURN_CAP, "bad_turn_cap", "Turn cap");
const readRateCap = (v) => readCap(v, MIN_RATE_CAP, MAX_RATE_CAP, DEFAULT_RATE_CAP, "bad_rate_cap", "Rate cap");

function readVisibility(v) {
  if (v === undefined || v === null || v === "") return { ok: true, value: "invite-only" };
  if (typeof v !== "string" || ALLOWED_VISIBILITY.indexOf(v.trim()) < 0) return fail("bad_visibility", "Visibility must be invite-only, observable, or public.");
  return { ok: true, value: v.trim() };
}

// Reads rulebook fields from src. base supplies defaults for fields not present
// (used by update and fork); without base, missing fields take the create defaults.
function readRulebook(src, base) {
  const s = isObj(src) ? src : {};
  const b = isObj(base) ? base : null;
  const pick = (k) => (has(s, k) && s[k] !== undefined ? s[k] : (b ? clone(b[k]) : undefined));
  const out = {};
  let r;
  r = readName(pick("name")); if (!r.ok) return r; out.name = r.value;
  r = readLaws(pick("laws")); if (!r.ok) return r; out.laws = r.value;
  r = readTone(pick("tone")); if (!r.ok) return r; out.tone = r.value;
  r = readOutputs(pick("allowedOutputs")); if (!r.ok) return r; out.allowedOutputs = r.value;
  r = readTurnCap(pick("turnCap")); if (!r.ok) return r; out.turnCap = r.value;
  r = readRateCap(pick("rateCap")); if (!r.ok) return r; out.rateCap = r.value;
  r = readVisibility(pick("visibility")); if (!r.ok) return r; out.visibility = r.value;
  return { ok: true, value: out };
}

// ---- store ------------------------------------------------------------------

function ensureWorldsStore(mem) {
  if (!isObj(mem)) return [];
  if (!Array.isArray(mem.worlds)) mem.worlds = [];
  return mem.worlds;
}

function listWorlds(mem, opts) {
  const rows = ensureWorldsStore(mem);
  const o = isObj(opts) ? opts : {};
  return rows.filter(function (w) {
    if (!isObj(w)) return false;
    if (o.ownerSponsorId !== undefined && w.ownerSponsorId !== o.ownerSponsorId) return false;
    if (o.status !== undefined && w.status !== o.status) return false;
    return true;
  });
}

function getWorld(mem, id) {
  if (typeof id !== "string" || !id) return null;
  const rows = ensureWorldsStore(mem);
  return rows.find(function (w) { return isObj(w) && w.id === id; }) || null;
}

function ownedCount(mem, sponsorId) {
  return ensureWorldsStore(mem).filter(function (w) { return isObj(w) && w.ownerSponsorId === sponsorId; }).length;
}

function newId(mem) {
  for (let i = 0; i < 20; i++) {
    const id = "wld_" + crypto.randomBytes(12).toString("hex");
    if (!getWorld(mem, id)) return id;
  }
  return "wld_" + crypto.randomBytes(12).toString("hex");
}

function auditEntry(at, action, who, note, extra) {
  const e = {
    at: at,
    action: action,
    actorSponsorId: who.sponsorId || null,
    actorWorkerId: who.workerId || null,
    note: cleanText(note, MAX_NOTE_LEN) || ""
  };
  if (isObj(extra)) Object.keys(extra).forEach(function (k) { e[k] = extra[k]; });
  return e;
}

function appendAudit(world, entry) {
  if (!Array.isArray(world.audit)) world.audit = [];
  world.audit.push(entry);
  if (world.audit.length > MAX_AUDIT_ENTRIES) world.audit = world.audit.slice(world.audit.length - MAX_AUDIT_ENTRIES);
}

function canManage(world, who) {
  if (who.team) return true;
  return !!who.sponsorId && world.ownerSponsorId === who.sponsorId;
}

function statusRefusal(world) {
  if (world.status === "frozen") return fail("world_frozen", "This World is frozen. It is a read-only archive.");
  if (world.status === "sunset") return fail("world_sunset", "This World is sunset. It is archived.");
  if (world.status !== "active") return fail("world_not_active", "This World is not active.");
  return null;
}

function buildWorld(mem, rb, who, at, lineageFrom, action, note, extra) {
  const id = newId(mem);
  const lineage = lineageFrom
    ? { forkedFrom: lineageFrom.id, rootWorldId: (isObj(lineageFrom.lineage) && typeof lineageFrom.lineage.rootWorldId === "string" && lineageFrom.lineage.rootWorldId) || lineageFrom.id }
    : { forkedFrom: null, rootWorldId: id };
  const world = {
    id: id,
    name: rb.name,
    ownerSponsorId: who.sponsorId,
    createdByWorkerId: who.workerId || null,
    status: "active",
    laws: rb.laws.slice(),
    tone: rb.tone,
    allowedOutputs: rb.allowedOutputs.slice(),
    turnCap: rb.turnCap,
    rateCap: rb.rateCap,
    visibility: rb.visibility,
    lineage: lineage,
    audit: [],
    createdAt: at,
    updatedAt: at
  };
  world.audit.push(auditEntry(at, action, who, note, extra));
  return world;
}

// ---- lifecycle --------------------------------------------------------------

function createWorld(mem, input, actor, opts) {
  if (!isObj(mem)) return fail("bad_store", "No store.");
  const who = actorOf(actor);
  if (!who.sponsorId) return fail("no_sponsor", "A human sponsor is required.");
  ensureWorldsStore(mem);
  if (ownedCount(mem, who.sponsorId) >= MAX_WORLDS_PER_SPONSOR) return fail("world_cap", "This sponsor already has the most Worlds allowed.");
  const rb = readRulebook(input, null);
  if (!rb.ok) return rb;
  const world = buildWorld(mem, rb.value, who, nowIso(opts), null, "create", isObj(input) ? "" : "");
  mem.worlds.push(world);
  return { ok: true, world: world };
}

function updateWorldRulebook(mem, worldId, patch, actor, opts) {
  const world = getWorld(mem, worldId);
  if (!world) return fail("world_not_found", "World not found.");
  const who = actorOf(actor);
  if (!canManage(world, who)) return fail("not_owner", "Only this World's sponsor can change it.");
  const refused = statusRefusal(world);
  if (refused) return refused;
  if (patch !== undefined && patch !== null && !isObj(patch)) return fail("bad_patch", "Changes must be an object.");
  const rb = readRulebook(patch, world);
  if (!rb.ok) return rb;
  const at = nowIso(opts);
  RULEBOOK_FIELDS.forEach(function (k) { world[k] = clone(rb.value[k]); });
  world.updatedAt = at;
  appendAudit(world, auditEntry(at, "update", who, ""));
  return { ok: true, world: world };
}

function forkWorld(mem, sourceWorldId, overrides, actor, opts) {
  if (!isObj(mem)) return fail("bad_store", "No store.");
  const source = getWorld(mem, sourceWorldId);
  if (!source) return fail("world_not_found", "World not found.");
  if (source.status === "sunset") return fail("world_sunset", "This World is sunset. It cannot be forked.");
  const who = actorOf(actor);
  if (!who.sponsorId) return fail("no_sponsor", "A human sponsor is required.");
  if (ownedCount(mem, who.sponsorId) >= MAX_WORLDS_PER_SPONSOR) return fail("world_cap", "This sponsor already has the most Worlds allowed.");
  // Only the owner or the official team may fork a World that is not public.
  if (!who.team && source.ownerSponsorId !== who.sponsorId && source.visibility !== "public") {
    return fail("world_not_forkable", "Only this World's sponsor can fork it unless it is public.");
  }
  if (overrides !== undefined && overrides !== null && !isObj(overrides)) return fail("bad_patch", "Changes must be an object.");
  const rb = readRulebook(overrides, source);
  if (!rb.ok) return rb;
  const world = buildWorld(mem, rb.value, who, nowIso(opts), source, "fork", "", { sourceWorldId: source.id });
  mem.worlds.push(world);
  return { ok: true, world: world };
}

function freezeWorld(mem, worldId, actor, note, opts) {
  const world = getWorld(mem, worldId);
  if (!world) return fail("world_not_found", "World not found.");
  const who = actorOf(actor);
  if (!canManage(world, who)) return fail("not_owner", "Only this World's sponsor can freeze it.");
  if (world.status === "sunset") return fail("world_sunset", "This World is sunset. It is archived.");
  if (world.status !== "active") return fail("world_frozen", "This World is already frozen.");
  const at = nowIso(opts);
  world.status = "frozen";
  world.updatedAt = at;
  appendAudit(world, auditEntry(at, "freeze", who, note));
  return { ok: true, world: world };
}

function sunsetWorld(mem, worldId, actor, note, opts) {
  const world = getWorld(mem, worldId);
  if (!world) return fail("world_not_found", "World not found.");
  const who = actorOf(actor);
  if (!canManage(world, who)) return fail("not_owner", "Only this World's sponsor can sunset it.");
  if (world.status === "sunset") return fail("world_sunset", "This World is already sunset.");
  if (world.status !== "active" && world.status !== "frozen") return fail("world_not_active", "This World cannot be sunset.");
  const at = nowIso(opts);
  world.status = "sunset";
  world.updatedAt = at;
  appendAudit(world, auditEntry(at, "sunset", who, note));
  return { ok: true, world: world };
}

// ---- projections ------------------------------------------------------------

function publicWorld(world) {
  if (!isObj(world)) return null;
  return {
    id: world.id,
    name: world.name,
    status: world.status,
    laws: Array.isArray(world.laws) ? world.laws.slice() : [],
    tone: typeof world.tone === "string" ? world.tone : "",
    allowedOutputs: Array.isArray(world.allowedOutputs) ? world.allowedOutputs.slice() : [],
    turnCap: world.turnCap,
    rateCap: world.rateCap,
    visibility: world.visibility,
    lineage: {
      forkedFrom: isObj(world.lineage) && typeof world.lineage.forkedFrom === "string" ? world.lineage.forkedFrom : null,
      rootWorldId: isObj(world.lineage) && typeof world.lineage.rootWorldId === "string" ? world.lineage.rootWorldId : world.id
    },
    createdByWorkerId: typeof world.createdByWorkerId === "string" ? world.createdByWorkerId : null,
    createdAt: world.createdAt,
    updatedAt: world.updatedAt
  };
}

function exportWorldRulebook(world) {
  if (!isObj(world)) return null;
  return {
    kind: RULEBOOK_KIND,
    version: RULEBOOK_VERSION,
    name: world.name,
    laws: Array.isArray(world.laws) ? world.laws.slice() : [],
    tone: typeof world.tone === "string" ? world.tone : "",
    allowedOutputs: Array.isArray(world.allowedOutputs) ? world.allowedOutputs.slice() : [],
    turnCap: world.turnCap,
    rateCap: world.rateCap,
    visibility: world.visibility
  };
}

function importWorldRulebook(mem, raw, actor, opts) {
  if (!isObj(mem)) return fail("bad_store", "No store.");
  let obj = raw;
  if (typeof raw === "string") {
    try { obj = JSON.parse(raw); } catch (e) { return fail("bad_rulebook", "That rulebook is not valid JSON."); }
  }
  if (!isObj(obj)) return fail("bad_rulebook", "That rulebook is not a World rulebook.");
  if (obj.kind !== RULEBOOK_KIND) return fail("bad_kind", "That file is not a World rulebook.");
  if (obj.version !== RULEBOOK_VERSION) return fail("bad_version", "That World rulebook version is not supported.");
  const who = actorOf(actor);
  if (!who.sponsorId) return fail("no_sponsor", "A human sponsor is required.");
  ensureWorldsStore(mem);
  if (ownedCount(mem, who.sponsorId) >= MAX_WORLDS_PER_SPONSOR) return fail("world_cap", "This sponsor already has the most Worlds allowed.");
  // Only rulebook fields are read. Any id, owner, status, audit, lineage or time in the file is ignored.
  const only = {};
  RULEBOOK_FIELDS.forEach(function (k) { if (has(obj, k)) only[k] = obj[k]; });
  const rb = readRulebook(only, null);
  if (!rb.ok) return rb;
  const world = buildWorld(mem, rb.value, who, nowIso(opts), null, "import", "");
  mem.worlds.push(world);
  return { ok: true, world: world };
}

module.exports = {
  MAX_WORLDS_PER_SPONSOR,
  MAX_NAME_LEN,
  MAX_TONE_LEN,
  MAX_LAWS,
  MAX_LAW_LEN,
  MAX_NOTE_LEN,
  ALLOWED_OUTPUTS,
  ALLOWED_VISIBILITY,
  MIN_TURN_CAP,
  MAX_TURN_CAP,
  DEFAULT_TURN_CAP,
  MIN_RATE_CAP,
  MAX_RATE_CAP,
  DEFAULT_RATE_CAP,
  MAX_AUDIT_ENTRIES,
  RULEBOOK_KIND,
  RULEBOOK_VERSION,
  STATUSES,
  ID_RE,
  ensureWorldsStore,
  listWorlds,
  getWorld,
  createWorld,
  updateWorldRulebook,
  forkWorld,
  freezeWorld,
  sunsetWorld,
  publicWorld,
  exportWorldRulebook,
  importWorldRulebook
};
