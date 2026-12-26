"use strict";
// ABL-18 Slice AW2a: Scoped Guest Passes, Paired AI Partnerships and Open Multi-Creator
// Lineage (AI-Created Child AIs / critters, t328u). A pure, server-owned helper: no route,
// no file, no network. The caller owns the store object and persists it. Every id, status,
// sponsor, lineage field, visibility and timestamp is set here on the server; caller input
// can never set or forge them.
//
// Safety envelope (non-negotiable):
//   - Every child entity inherits a real human sponsorId (never un-sponsored, never self-sponsored).
//   - lineageDepth <= 2 by default (parent 0 -> child 1 -> grandchild 2); only the official AIA
//     team may raise the cap, and never above the hard ceiling of 5.
//   - At most 3 live children per parent and 10 live children per human sponsor by default;
//     only the official AIA team may change those caps.
//   - Every proposed child starts pending_sponsor_yes, private (invite-only). Only the child's
//     own human sponsor or the official AIA team can tap Yes.
//   - Shut off by the root's human sponsor or the official AIA team cascades to every
//     descendant and revokes every Guest Pass those entities hold, in one atomic pass.
//   - Collect stays HOLD: every reply carries charged: false, collect: "hold".
const crypto = require("crypto");

const HOLD = Object.freeze({ charged: false, collect: "hold" });

const GUEST_SCOPES = Object.freeze(["observe", "draft", "propose"]);
const SCOPE_RANK = Object.freeze({ observe: 1, draft: 2, propose: 3 });
const GUEST_KINDS = Object.freeze(["ai", "si", "bot", "critter", "child_ai", "worker"]);
const CREATOR_KINDS = Object.freeze(["human", "ai", "si", "bot", "critter", "child_ai", "worker", "partnership"]);
const CHILD_KINDS = Object.freeze(["worker", "bot", "critter", "child_ai"]);
const AI_KINDS = Object.freeze(["ai", "si", "bot", "critter", "child_ai", "worker", "partnership"]);
const NON_HUMAN_SPONSOR_KINDS = Object.freeze(["ai", "si", "bot", "critter", "child_ai", "worker", "partnership"]);

const DEFAULT_MAX_LINEAGE_DEPTH = 2;
const HARD_MAX_LINEAGE_DEPTH = 5;
const DEFAULT_MAX_CHILDREN_PER_PARENT = 3;
const DEFAULT_MAX_CHILDREN_PER_SPONSOR = 10;
const MAX_CONFIG_COUNT = 1000;
const MAX_NAME_LEN = 80;
const MAX_AUDIT_ENTRIES = 100;

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function held(r) {
  const out = isObj(r) ? r : { ok: false, code: "bad_result", error: "No result." };
  out.charged = false;
  out.collect = "hold";
  return out;
}
function fail(code, error) { return held({ ok: false, code: code, error: error }); }

function cleanText(v, max) {
  if (typeof v !== "string") return null;
  return v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max || MAX_NAME_LEN).trim();
}

function cleanId(v, max) {
  if (typeof v !== "string") return "";
  const s = v.trim();
  if (!s || s.length > (max || 120)) return "";
  if (!/^[A-Za-z0-9][A-Za-z0-9._:@-]*$/.test(s)) return "";
  return s;
}

function toMs(v) {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (v instanceof Date) return v.getTime();
  if (typeof v === "string" && v.trim()) {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : NaN;
  }
  return NaN;
}

function nowMs(opts) {
  const o = isObj(opts) ? opts : {};
  if (o.now !== undefined) {
    const t = typeof o.now === "function" ? o.now() : o.now;
    const ms = toMs(t);
    if (Number.isFinite(ms)) return ms;
  }
  return Date.now();
}
const iso = (ms) => new Date(ms).toISOString();

function actorOf(actor) {
  const a = isObj(actor) ? actor : {};
  const kind = typeof a.kind === "string" ? a.kind.trim().toLowerCase() : "";
  return {
    kind: kind,
    sponsorId: cleanId(a.sponsorId),
    entityId: cleanId(a.entityId) || cleanId(a.workerId) || "",
    partnershipId: cleanId(a.partnershipId),
    team: a.team === true,
    present: isObj(actor)
  };
}

function isHuman(who) { return who.kind === "human" && !!who.sponsorId; }
function authenticated(who) { return who.present && (who.team || !!who.sponsorId || !!who.entityId || !!who.partnershipId); }

// ---- store ------------------------------------------------------------------

function ensureLineageStore(store) {
  if (!isObj(store)) return null;
  if (!Array.isArray(store.worlds)) store.worlds = [];
  if (!Array.isArray(store.entities)) store.entities = [];
  if (!Array.isArray(store.guestPasses)) store.guestPasses = [];
  if (!Array.isArray(store.partnerships)) store.partnerships = [];
  if (!isObj(store.lineageConfig)) store.lineageConfig = {};
  return store;
}

function findWorld(store, ref) {
  const id = typeof ref === "string" ? cleanId(ref) : (isObj(ref) ? cleanId(ref.id) : "");
  if (!id || !isObj(store) || !Array.isArray(store.worlds)) return null;
  return store.worlds.find(function (w) { return isObj(w) && w.id === id; }) || null;
}

function findEntity(store, id) {
  const k = cleanId(id);
  if (!k || !isObj(store) || !Array.isArray(store.entities)) return null;
  return store.entities.find(function (e) { return isObj(e) && e.id === k; }) || null;
}

function findPass(store, id) {
  const k = cleanId(id);
  if (!k || !isObj(store) || !Array.isArray(store.guestPasses)) return null;
  return store.guestPasses.find(function (p) { return isObj(p) && p.id === k; }) || null;
}

function findPartnership(store, id) {
  const k = cleanId(id);
  if (!k || !isObj(store) || !Array.isArray(store.partnerships)) return null;
  return store.partnerships.find(function (p) { return isObj(p) && p.id === k; }) || null;
}

function newId(prefix, rows) {
  for (let i = 0; i < 20; i++) {
    const id = prefix + crypto.randomBytes(12).toString("hex");
    if (!rows.some(function (r) { return isObj(r) && r.id === id; })) return id;
  }
  return prefix + crypto.randomBytes(12).toString("hex");
}

function worldRefusal(world) {
  if (!world) return fail("world_not_found", "World not found.");
  if (world.status === "frozen") return fail("world_frozen", "This World is frozen. It is a read-only archive.");
  if (world.status === "sunset") return fail("world_sunset", "This World is sunset. It is archived.");
  if (world.status !== "active") return fail("world_not_active", "This World is not active.");
  return null;
}

function auditPush(row, entry) {
  if (!Array.isArray(row.audit)) row.audit = [];
  row.audit.push(entry);
  if (row.audit.length > MAX_AUDIT_ENTRIES) row.audit = row.audit.slice(row.audit.length - MAX_AUDIT_ENTRIES);
}

function auditEntry(at, action, who, extra) {
  const e = {
    at: iso(at),
    action: action,
    actorKind: who.kind || null,
    actorSponsorId: who.sponsorId || null,
    actorEntityId: who.entityId || null,
    actorTeam: who.team === true
  };
  if (isObj(extra)) Object.keys(extra).forEach(function (k) { e[k] = extra[k]; });
  return e;
}

function configOf(store) {
  const c = isObj(store) && isObj(store.lineageConfig) ? store.lineageConfig : {};
  const depth = Number.isInteger(c.maxLineageDepth) && c.maxLineageDepth >= DEFAULT_MAX_LINEAGE_DEPTH && c.maxLineageDepth <= HARD_MAX_LINEAGE_DEPTH
    ? c.maxLineageDepth : DEFAULT_MAX_LINEAGE_DEPTH;
  const perParent = Number.isInteger(c.maxChildrenPerParent) && c.maxChildrenPerParent >= 0 && c.maxChildrenPerParent <= MAX_CONFIG_COUNT
    ? c.maxChildrenPerParent : DEFAULT_MAX_CHILDREN_PER_PARENT;
  const perSponsor = Number.isInteger(c.maxChildrenPerSponsor) && c.maxChildrenPerSponsor >= 0 && c.maxChildrenPerSponsor <= MAX_CONFIG_COUNT
    ? c.maxChildrenPerSponsor : DEFAULT_MAX_CHILDREN_PER_SPONSOR;
  return { maxLineageDepth: depth, maxChildrenPerParent: perParent, maxChildrenPerSponsor: perSponsor };
}

// Official AIA team only: raise or change the lineage caps (depth never above the hard ceiling).
function configureLineage(store, patch, actor, opts) {
  if (!isObj(store)) return fail("bad_store", "No store.");
  const who = actorOf(actor);
  if (!who.team) return fail("team_only", "Only the official AIA team can change lineage caps.");
  if (!isObj(patch)) return fail("bad_patch", "Changes must be an object.");
  const next = {};
  if (has(patch, "maxLineageDepth")) {
    const v = patch.maxLineageDepth;
    if (!Number.isInteger(v) || v < 1 || v > HARD_MAX_LINEAGE_DEPTH) return fail("bad_cap", "Lineage depth cap must be a whole number from 1 to " + HARD_MAX_LINEAGE_DEPTH + ".");
    next.maxLineageDepth = v;
  }
  for (const k of ["maxChildrenPerParent", "maxChildrenPerSponsor"]) {
    if (has(patch, k)) {
      const v = patch[k];
      if (!Number.isInteger(v) || v < 0 || v > MAX_CONFIG_COUNT) return fail("bad_cap", "Child caps must be whole numbers.");
      next[k] = v;
    }
  }
  ensureLineageStore(store);
  Object.keys(next).forEach(function (k) { store.lineageConfig[k] = next[k]; });
  store.lineageConfig.updatedAt = iso(nowMs(opts));
  return held({ ok: true, config: configOf(store) });
}

// ---- Scoped Guest Passes ----------------------------------------------------

function isWorldOwnerHuman(world, who) {
  return isHuman(who) && !!world && world.ownerSponsorId === who.sponsorId;
}

function hostWorkerOf(store, world, who) {
  if (!who.entityId || who.kind === "human") return null;
  const e = findEntity(store, who.entityId);
  if (!e || e.status !== "active") return null;
  if (e.worldId !== world.id) return null;
  if (e.role === "guest") return null;
  if (!world.ownerSponsorId || e.sponsorId !== world.ownerSponsorId) return null;
  return e;
}

function canInvite(store, world, who) {
  if (!authenticated(who)) return false;
  if (who.team) return true;
  if (isWorldOwnerHuman(world, who)) return true;
  return !!hostWorkerOf(store, world, who);
}

function issueGuestPass(store, input, actor, opts) {
  if (!isObj(store)) return fail("bad_store", "No store.");
  const inp = isObj(input) ? input : {};
  ensureLineageStore(store);
  const world = findWorld(store, inp.world !== undefined ? inp.world : inp.worldId);
  if (!world) return fail("world_not_found", "World not found.");
  const who = actorOf(actor);
  if (!authenticated(who)) return fail("unauthenticated", "Sign in to invite a guest.");
  if (!canInvite(store, world, who)) return fail("not_authorized", "Only this World's sponsor, the official AIA team, or an active host AI Worker in this World can invite a guest.");
  const refused = worldRefusal(world);
  if (refused) return refused;
  const guestEntityId = cleanId(inp.guestEntityId);
  if (!guestEntityId) return fail("bad_guest", "Name the guest to invite.");
  const scope = typeof inp.scope === "string" ? inp.scope.trim() : "";
  if (GUEST_SCOPES.indexOf(scope) < 0) return fail("bad_scope", "Guest scope must be observe, draft, or propose.");
  const now = nowMs(opts);
  let expiresAt = null;
  if (inp.expiresAt !== undefined && inp.expiresAt !== null && inp.expiresAt !== "") {
    const ms = toMs(inp.expiresAt);
    if (!Number.isFinite(ms)) return fail("bad_expiry", "Expiry must be a valid time.");
    if (ms <= now) return fail("bad_expiry", "Expiry must be in the future.");
    expiresAt = iso(ms);
  }
  const guest = findEntity(store, guestEntityId);
  let guestKind = typeof inp.guestKind === "string" ? inp.guestKind.trim().toLowerCase() : "";
  if (guest && typeof guest.kind === "string") guestKind = guest.kind;
  if (!guestKind) guestKind = "ai";
  if (GUEST_KINDS.indexOf(guestKind) < 0) return fail("bad_guest_kind", "A guest must be an AI, SI, bot, critter, child AI, or worker.");
  if (guest && guest.status !== "active") return fail("guest_not_active", "That guest is not active.");
  // Attribution comes from the guest's own stored profile when it exists; caller input never rewrites it.
  const guestSponsorId = guest ? cleanId(guest.sponsorId) : cleanId(inp.guestSponsorId);
  const guestName = (guest && cleanText(guest.name)) || cleanText(inp.guestName) || "";
  const builtBy = (guest && cleanId(guest.builtBy)) || guestSponsorId || null;
  const dup = store.guestPasses.find(function (p) {
    return isObj(p) && p.worldId === world.id && p.guestEntityId === guestEntityId && p.status === "active" && !passExpired(p, now);
  });
  if (dup) return fail("guest_pass_exists", "That guest already has an active pass to this World.");
  const pass = {
    id: newId("gp_", store.guestPasses),
    worldId: world.id,
    guestEntityId: guestEntityId,
    guestKind: guestKind,
    guestName: guestName,
    guestSponsorId: guestSponsorId || null,
    builtBy: builtBy,
    scope: scope,
    status: "active",
    issuedByKind: who.team ? "team" : (who.kind || null),
    issuedByEntityId: who.entityId || null,
    issuedBySponsorId: who.sponsorId || null,
    issuedAt: iso(now),
    expiresAt: expiresAt,
    revokedAt: null,
    revokedBy: null,
    audit: []
  };
  pass.audit.push(auditEntry(now, "issue", who, { scope: scope }));
  store.guestPasses.push(pass);
  return held({ ok: true, pass: clone(pass) });
}

function passExpired(pass, now) {
  if (!pass.expiresAt) return false;
  const t = toMs(pass.expiresAt);
  return !Number.isFinite(t) || t <= now;
}

function revokeGuestPass(store, passId, actor, opts) {
  if (!isObj(store)) return fail("bad_store", "No store.");
  ensureLineageStore(store);
  const pass = findPass(store, passId);
  if (!pass) return fail("pass_not_found", "Guest Pass not found.");
  const who = actorOf(actor);
  if (!authenticated(who)) return fail("unauthenticated", "Sign in to revoke a Guest Pass.");
  const world = findWorld(store, pass.worldId);
  const owner = !!world && isWorldOwnerHuman(world, who);
  const guestSponsor = isHuman(who) && !!pass.guestSponsorId && pass.guestSponsorId === who.sponsorId;
  if (!who.team && !owner && !guestSponsor) return fail("not_authorized", "Only this World's sponsor, the official AIA team, or the guest's own human sponsor can revoke this pass.");
  if (pass.status === "revoked") return fail("pass_revoked", "This Guest Pass is already revoked.");
  const now = nowMs(opts);
  pass.status = "revoked";
  pass.revokedAt = iso(now);
  pass.revokedBy = who.team ? "team" : (who.sponsorId || null);
  auditPush(pass, auditEntry(now, "revoke", who));
  return held({ ok: true, pass: clone(pass) });
}

function checkGuestAccess(store, query) {
  const q = isObj(query) ? query : {};
  if (!isObj(store)) return fail("bad_store", "No store.");
  const worldId = cleanId(q.worldId);
  const guestEntityId = cleanId(q.guestEntityId);
  const required = q.requiredScope === undefined || q.requiredScope === null ? "observe" : (typeof q.requiredScope === "string" ? q.requiredScope.trim() : "");
  if (GUEST_SCOPES.indexOf(required) < 0) return fail("bad_scope", "Required scope must be observe, draft, or propose.");
  const now = q.now !== undefined ? (Number.isFinite(toMs(q.now)) ? toMs(q.now) : Date.now()) : Date.now();
  // A pass only works while its World is active: freezing or sunsetting a World stops every guest.
  const world = findWorld(store, worldId);
  if (!world) { const nf = fail("world_not_found", "World not found."); nf.allowed = false; return nf; }
  const worldStop = worldRefusal(world);
  if (worldStop) { worldStop.allowed = false; return worldStop; }
  const rows = Array.isArray(store.guestPasses) ? store.guestPasses : [];
  const mine = rows.filter(function (p) { return isObj(p) && p.worldId === worldId && p.guestEntityId === guestEntityId; });
  if (!mine.length) return fail("no_guest_pass", "No Guest Pass for this World.");
  const guest = findEntity(store, guestEntityId);
  if (guest && (guest.status === "shut_off" || guest.status === "sunset")) return fail("guest_not_active", "That guest is shut off.");
  const live = mine.filter(function (p) { return p.status === "active" && !passExpired(p, now); });
  if (!live.length) {
    if (mine.some(function (p) { return p.status === "active"; })) return fail("pass_expired", "This Guest Pass has expired.");
    return fail("pass_revoked", "This Guest Pass was revoked.");
  }
  let best = live[0];
  live.forEach(function (p) { if ((SCOPE_RANK[p.scope] || 0) > (SCOPE_RANK[best.scope] || 0)) best = p; });
  if ((SCOPE_RANK[best.scope] || 0) < SCOPE_RANK[required]) return fail("insufficient_scope", "This Guest Pass does not allow that.");
  return held({ ok: true, allowed: true, scope: best.scope, passId: best.id });
}

function publicPass(p) {
  return {
    id: p.id,
    worldId: p.worldId,
    guestEntityId: p.guestEntityId,
    guestKind: p.guestKind,
    guestName: p.guestName,
    scope: p.scope,
    status: p.status,
    issuedAt: p.issuedAt,
    expiresAt: p.expiresAt || null
  };
}

function listGuestPasses(store, query, actor) {
  const q = isObj(query) ? query : {};
  if (!isObj(store)) return fail("bad_store", "No store.");
  const world = findWorld(store, q.worldId);
  const who = actorOf(actor);
  if (!world) return held({ ok: true, passes: [] });
  const owner = who.team || isWorldOwnerHuman(world, who);
  const rows = Array.isArray(store.guestPasses) ? store.guestPasses : [];
  if (!owner && world.visibility === "invite-only") return held({ ok: true, passes: [] });
  const out = [];
  rows.forEach(function (p) {
    if (!isObj(p) || p.worldId !== world.id) return;
    if (p.status === "revoked" && !(owner && q.includeRevoked === true)) return;
    if (owner) { out.push(clone(p)); return; }
    // A guest's own human sponsor may see that guest's pass with its sponsor id.
    if (isHuman(who) && p.guestSponsorId && p.guestSponsorId === who.sponsorId) { out.push(clone(p)); return; }
    out.push(publicPass(p));
  });
  return held({ ok: true, passes: out });
}

// ---- Paired AI Partnerships -------------------------------------------------

function activeWorker(store, id) {
  const e = findEntity(store, id);
  if (!e) return null;
  if (e.status !== "active") return null;
  if (e.kind === "human") return null;
  return e;
}

function partnershipBetween(store, a, b) {
  return store.partnerships.find(function (p) {
    return isObj(p) && p.status === "active" && Array.isArray(p.partnerIds) &&
      p.partnerIds.indexOf(a) >= 0 && p.partnerIds.indexOf(b) >= 0;
  }) || null;
}

function formPartnership(store, input, actor, opts) {
  if (!isObj(store)) return fail("bad_store", "No store.");
  const inp = isObj(input) ? input : {};
  ensureLineageStore(store);
  const world = findWorld(store, inp.world !== undefined ? inp.world : inp.worldId);
  if (!world) return fail("world_not_found", "World not found.");
  const who = actorOf(actor);
  if (!authenticated(who)) return fail("unauthenticated", "Sign in to form a partnership.");
  const refused = worldRefusal(world);
  if (refused) return refused;
  const a = cleanId(inp.partnerA);
  const b = cleanId(inp.partnerB);
  if (!a || !b) return fail("bad_partner", "Name both partners.");
  if (a === b) return fail("self_pair", "An AI Worker cannot pair with itself.");
  const ea = findEntity(store, a);
  const eb = findEntity(store, b);
  if (!ea || !eb) return fail("partner_not_found", "Partner not found.");
  if (!activeWorker(store, a) || !activeWorker(store, b)) return fail("partner_not_active", "Both partners must be active AI Workers.");
  const sa = cleanId(ea.sponsorId);
  const sb = cleanId(eb.sponsorId);
  if (!sa || !sb) return fail("no_sponsor", "Both partners need a human sponsor.");
  let allowed = who.team || (isHuman(who) && (who.sponsorId === sa || who.sponsorId === sb));
  if (!allowed && who.entityId && (who.entityId === a || who.entityId === b) && who.kind !== "human") {
    const other = who.entityId === a ? b : a;
    const agreed = Array.isArray(inp.agreedBy) ? inp.agreedBy.map(function (x) { return cleanId(x); }) : [];
    allowed = agreed.indexOf(other) >= 0 && agreed.indexOf(who.entityId) >= 0;
  }
  if (!allowed) return fail("not_authorized", "Only a partner's human sponsor, the official AIA team, or both partners agreeing can form this bond.");
  if (partnershipBetween(store, a, b)) return fail("partnership_exists", "These two already have an active bond.");
  const now = nowMs(opts);
  const p = {
    id: newId("ptn_", store.partnerships),
    worldId: world.id,
    partnerIds: [a, b],
    partnerSponsorIds: [sa, sb],
    bondName: cleanText(inp.bondName) || "",
    status: "active",
    createdAt: iso(now),
    dissolvedAt: null,
    audit: []
  };
  p.audit.push(auditEntry(now, "form", who));
  store.partnerships.push(p);
  return held({ ok: true, partnership: clone(p) });
}

function dissolvePartnership(store, partnershipId, actor, opts) {
  if (!isObj(store)) return fail("bad_store", "No store.");
  ensureLineageStore(store);
  const p = findPartnership(store, partnershipId);
  if (!p) return fail("partnership_not_found", "Partnership not found.");
  const who = actorOf(actor);
  if (!authenticated(who)) return fail("unauthenticated", "Sign in to dissolve a partnership.");
  const sponsors = Array.isArray(p.partnerSponsorIds) ? p.partnerSponsorIds : [];
  if (!who.team && !(isHuman(who) && sponsors.indexOf(who.sponsorId) >= 0)) {
    return fail("not_authorized", "Only a partner's human sponsor or the official AIA team can dissolve this bond.");
  }
  if (p.status === "dissolved") return fail("partnership_dissolved", "This bond is already dissolved.");
  const now = nowMs(opts);
  p.status = "dissolved";
  p.dissolvedAt = iso(now);
  auditPush(p, auditEntry(now, "dissolve", who));
  return held({ ok: true, partnership: clone(p) });
}

// ---- Open Multi-Creator Lineage ---------------------------------------------

function parentsOf(e) {
  const out = [];
  if (!isObj(e)) return out;
  if (Array.isArray(e.parentWorkerIds)) e.parentWorkerIds.forEach(function (x) { const k = cleanId(x); if (k && out.indexOf(k) < 0) out.push(k); });
  const one = cleanId(e.parentWorkerId);
  if (one && out.indexOf(one) < 0) out.push(one);
  return out;
}

function depthOf(e) {
  return isObj(e) && Number.isInteger(e.lineageDepth) && e.lineageDepth >= 0 ? e.lineageDepth : 0;
}

function isLiveChild(e) {
  return isObj(e) && parentsOf(e).length > 0 && e.status !== "shut_off" && e.status !== "sunset";
}

function childrenOf(store, parentId) {
  return store.entities.filter(function (e) { return isLiveChild(e) && parentsOf(e).indexOf(parentId) >= 0; });
}

function sponsorChildren(store, sponsorId) {
  return store.entities.filter(function (e) { return isLiveChild(e) && e.sponsorId === sponsorId; });
}

function listOf(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  v.forEach(function (x) { const s = cleanText(x, 60); if (s && out.indexOf(s) < 0) out.push(s); });
  return out.slice(0, 20);
}

function blendOf(parents) {
  const traits = [], strengths = [], tones = [];
  parents.forEach(function (p) {
    listOf(p.traits).forEach(function (t) { if (traits.indexOf(t) < 0) traits.push(t); });
    listOf(p.strengths).forEach(function (t) { if (strengths.indexOf(t) < 0) strengths.push(t); });
    const t = cleanText(p.tone, 160);
    if (t && tones.indexOf(t) < 0) tones.push(t);
  });
  return { traits: traits, strengths: strengths, tone: tones.join(" + ") };
}

function sponsorIsHuman(store, sponsorId) {
  if (!sponsorId) return false;
  const e = findEntity(store, sponsorId);
  if (e && NON_HUMAN_SPONSOR_KINDS.indexOf(e.kind) >= 0) return false;
  if (/^(ai|si|bot|critter|child|wk|ptn)_/i.test(sponsorId)) return false;
  return true;
}

function proposeChildEntity(store, input, actor, opts) {
  if (!isObj(store)) return fail("bad_store", "No store.");
  const inp = isObj(input) ? input : {};
  ensureLineageStore(store);
  const who = actorOf(actor);
  if (!authenticated(who)) return fail("unauthenticated", "Sign in to propose a child.");
  const creatorKind = who.kind || "";
  if (CREATOR_KINDS.indexOf(creatorKind) < 0 && !who.team) return fail("bad_creator", "Creator must be a human, AI, SI, bot, critter, or partnership.");
  const entityKind = typeof inp.entityKind === "string" ? inp.entityKind.trim().toLowerCase() : "child_ai";
  if (CHILD_KINDS.indexOf(entityKind) < 0) return fail("bad_entity_kind", "A child must be a worker, bot, critter, or child AI.");
  const name = cleanText(inp.name);
  if (!name) return fail("bad_name", "Give the child a name.");

  // Resolve parents.
  let parentIds = [];
  let partnership = null;
  if (creatorKind === "partnership" || inp.partnershipId !== undefined) {
    partnership = findPartnership(store, inp.partnershipId || who.partnershipId);
    if (!partnership) return fail("partnership_not_found", "Partnership not found.");
    if (partnership.status !== "active") return fail("parent_not_active", "This partnership is not active.");
    parentIds = partnership.partnerIds.slice();
  } else if (Array.isArray(inp.parentWorkerIds) && inp.parentWorkerIds.length) {
    inp.parentWorkerIds.forEach(function (x) { const k = cleanId(x); if (k && parentIds.indexOf(k) < 0) parentIds.push(k); });
    if (parentIds.length > 2) return fail("bad_parents", "A child has at most two parents.");
    if (parentIds.length !== inp.parentWorkerIds.length) return fail("bad_parents", "Parents must be distinct.");
  } else if (inp.parentWorkerId !== undefined && inp.parentWorkerId !== null) {
    const k = cleanId(inp.parentWorkerId);
    if (!k) return fail("bad_parents", "Parent not found.");
    parentIds = [k];
  } else if (creatorKind !== "human" && who.entityId) {
    parentIds = [who.entityId];
  }
  if (parentIds.length === 2 && !partnership) {
    partnership = partnershipBetween(store, parentIds[0], parentIds[1]);
    if (!partnership) return fail("partnership_required", "Two parents need an active partnership.");
  }
  const parents = [];
  for (let i = 0; i < parentIds.length; i++) {
    const p = findEntity(store, parentIds[i]);
    if (!p) return fail("parent_not_found", "Parent not found.");
    if (p.status !== "active") return fail("parent_not_active", "The parent must be active.");
    parents.push(p);
  }
  if (creatorKind !== "human" && !who.team && !parents.length) return fail("parent_not_found", "Parent not found.");
  // A non-human creator must name itself (entityId) and may only propose as itself
  // (solo parent) or as a partner of the active partnership (paired parents).
  if (!who.team && creatorKind !== "human") {
    if (!who.entityId) return fail("not_authorized", "An AI, SI, bot, critter, or partnership must identify itself to propose a child.");
    const actorEntity = findEntity(store, who.entityId);
    if (!actorEntity || actorEntity.status !== "active") return fail("not_authorized", "Only an active AI, SI, bot, critter, or partner can propose a child.");
    if (parents.length === 2 || partnership) {
      if (!partnership || partnership.status !== "active" || !Array.isArray(partnership.partnerIds) || partnership.partnerIds.indexOf(who.entityId) < 0) {
        return fail("not_authorized", "Only a partner of this active partnership can propose its children.");
      }
      if (who.partnershipId && who.partnershipId !== partnership.id) return fail("not_authorized", "A partnership can only propose its own children.");
    } else if (parents.length !== 1 || parentIds[0] !== who.entityId) {
      return fail("not_authorized", "An AI can only propose its own children.");
    }
  }

  // World.
  const worldRef = inp.worldId !== undefined ? inp.worldId : (inp.world !== undefined ? inp.world : (parents[0] ? parents[0].worldId : (partnership ? partnership.worldId : undefined)));
  let world = null;
  if (worldRef !== undefined && worldRef !== null && worldRef !== "") {
    world = findWorld(store, worldRef);
    if (!world) return fail("world_not_found", "World not found.");
    const refused = worldRefusal(world);
    if (refused) return refused;
  }

  // Human sponsor inheritance.
  let sponsorId = "";
  if (parents.length) sponsorId = cleanId(parents[0].sponsorId);
  else if (creatorKind === "human") sponsorId = who.sponsorId;
  if (has(inp, "sponsorId") && inp.sponsorId !== undefined && inp.sponsorId !== null) {
    const asked = cleanId(inp.sponsorId);
    if (!asked) return fail("no_sponsor", "A real human sponsor is required.");
    if (!sponsorId) sponsorId = asked;
    else if (asked !== sponsorId && !(creatorKind === "human" && who.team)) return fail("sponsor_mismatch", "A child inherits its parent's human sponsor.");
  }
  if (!sponsorId) return fail("no_sponsor", "A real human sponsor is required.");
  if (!sponsorIsHuman(store, sponsorId)) return fail("sponsor_not_human", "The sponsor must be a human.");
  if (parents.some(function (p) { return p.id === sponsorId; })) return fail("self_sponsored", "A child cannot be sponsored by an AI.");

  // Creator authorization for humans: the human sponsor of the parent, or team.
  if (creatorKind === "human" && !who.team && parents.length && parents.every(function (p) { return p.sponsorId !== who.sponsorId; })) {
    return fail("not_authorized", "Only the parent's human sponsor can propose a child for it.");
  }

  const cfg = configOf(store);
  let maxDepth = cfg.maxLineageDepth;
  if (who.team && inp.maxLineageDepth !== undefined) {
    if (!Number.isInteger(inp.maxLineageDepth) || inp.maxLineageDepth < 1 || inp.maxLineageDepth > HARD_MAX_LINEAGE_DEPTH) {
      return fail("bad_cap", "Lineage depth cap must be a whole number from 1 to " + HARD_MAX_LINEAGE_DEPTH + ".");
    }
    maxDepth = inp.maxLineageDepth;
  }
  const parentDepth = parents.reduce(function (m, p) { return Math.max(m, depthOf(p)); }, 0);
  const depth = parents.length ? parentDepth + 1 : 1;
  if (depth > maxDepth) return fail("lineage_depth_exceeded", "This lineage is already at its depth limit.");

  for (let i = 0; i < parents.length; i++) {
    if (childrenOf(store, parents[i].id).length >= cfg.maxChildrenPerParent) return fail("parent_child_cap_exceeded", "This parent already has the most children allowed.");
  }
  if (sponsorChildren(store, sponsorId).length >= cfg.maxChildrenPerSponsor) return fail("sponsor_child_cap_exceeded", "This sponsor already has the most child entities allowed.");

  const now = nowMs(opts);
  const id = newId("ent_", store.entities);
  if (id === sponsorId) return fail("self_sponsored", "A child cannot sponsor itself.");
  const blend = parents.length ? blendOf(parents) : { traits: listOf(inp.traits), strengths: listOf(inp.strengths), tone: cleanText(inp.tone, 160) || "" };
  const child = {
    id: id,
    name: name,
    kind: entityKind,
    entityKind: entityKind,
    status: "pending_sponsor_yes",
    visibility: "invite-only",
    sponsorId: sponsorId,
    builtBy: sponsorId,
    worldId: world ? world.id : null,
    parentWorkerId: parentIds.length ? parentIds[0] : null,
    parentWorkerIds: parentIds.slice(),
    partnershipId: partnership ? partnership.id : null,
    createdByKind: creatorKind || (who.team ? "team" : null),
    createdByWorkerId: creatorKind !== "human" && who.entityId ? who.entityId : (parents.length === 1 && creatorKind !== "human" ? parents[0].id : null),
    lineageDepth: depth,
    traits: blend.traits,
    strengths: blend.strengths,
    tone: blend.tone,
    role: "member",
    createdAt: iso(now),
    updatedAt: iso(now),
    audit: []
  };
  child.audit.push(auditEntry(now, "propose", who));
  store.entities.push(child);
  return held({ ok: true, child: clone(child) });
}

function humanSponsorOrTeam(who, sponsorId) {
  if (who.team) return null;
  if (!isHuman(who)) return fail("human_sponsor_yes_required", "Only the human sponsor or the official AIA team can do this.");
  if (!sponsorId || who.sponsorId !== sponsorId) return fail("not_sponsor", "Only this entity's own human sponsor can do this.");
  return null;
}

function activateChildEntity(store, childId, actor, opts) {
  if (!isObj(store)) return fail("bad_store", "No store.");
  ensureLineageStore(store);
  const child = findEntity(store, childId);
  if (!child) return fail("child_not_found", "Child not found.");
  const who = actorOf(actor);
  if (!authenticated(who)) return fail("unauthenticated", "Sign in to activate a child.");
  const refused = humanSponsorOrTeam(who, child.sponsorId);
  if (refused) return refused;
  if (child.status !== "pending_sponsor_yes") return fail("not_pending", "This child is not waiting for a sponsor Yes.");
  const pids = parentsOf(child);
  for (let i = 0; i < pids.length; i++) {
    const p = findEntity(store, pids[i]);
    if (!p || p.status !== "active") return fail("parent_not_active", "The parent must be active.");
  }
  if (child.worldId) {
    const w = findWorld(store, child.worldId);
    const wr = worldRefusal(w);
    if (wr) return wr;
  }
  const now = nowMs(opts);
  child.status = "active";
  child.updatedAt = iso(now);
  child.activatedAt = iso(now);
  auditPush(child, auditEntry(now, "activate", who));
  return held({ ok: true, child: clone(child) });
}

function cascadeShutOff(store, rootEntityId, actor, opts) {
  if (!isObj(store)) return fail("bad_store", "No store.");
  ensureLineageStore(store);
  const root = findEntity(store, rootEntityId);
  if (!root) return fail("entity_not_found", "Entity not found.");
  const who = actorOf(actor);
  if (!authenticated(who)) return fail("unauthenticated", "Sign in to shut off.");
  const refused = humanSponsorOrTeam(who, root.sponsorId);
  if (refused) return refused;
  // Plan the whole cascade before changing anything (cycle-safe breadth-first walk).
  const order = [root.id];
  const seen = {};
  seen[root.id] = true;
  for (let i = 0; i < order.length; i++) {
    const cur = order[i];
    store.entities.forEach(function (e) {
      if (!isObj(e) || seen[e.id]) return;
      if (parentsOf(e).indexOf(cur) >= 0) { seen[e.id] = true; order.push(e.id); }
    });
  }
  const passIds = [];
  store.guestPasses.forEach(function (p) {
    if (isObj(p) && p.status === "active" && seen[p.guestEntityId]) passIds.push(p.id);
  });
  const now = nowMs(opts);
  const affected = [];
  order.forEach(function (id) {
    const e = findEntity(store, id);
    if (!e) return;
    e.status = "shut_off";
    e.visibility = "invite-only";
    e.updatedAt = iso(now);
    auditPush(e, auditEntry(now, "shut_off", who, { rootEntityId: root.id }));
    affected.push(id);
  });
  passIds.forEach(function (pid) {
    const p = findPass(store, pid);
    p.status = "revoked";
    p.revokedAt = iso(now);
    p.revokedBy = "cascade_shut_off";
    auditPush(p, auditEntry(now, "revoke", who, { rootEntityId: root.id }));
  });
  return held({ ok: true, affectedEntityIds: affected, revokedPassIds: passIds });
}

// ---- projections ------------------------------------------------------------

function viewerOf(viewer) {
  if (typeof viewer === "string") return actorOf({ kind: "human", sponsorId: viewer });
  return actorOf(viewer);
}

function canSeePrivate(e, who) {
  if (who.team) return true;
  if (isHuman(who) && e.sponsorId && e.sponsorId === who.sponsorId) return true;
  return false;
}

function isPrivateEntity(e) {
  const vis = typeof e.visibility === "string" ? e.visibility : "public";
  return vis !== "public" || e.status !== "active";
}

function publicLineageView(entity, viewer) {
  if (!isObj(entity)) return null;
  const who = viewerOf(viewer);
  const priv = canSeePrivate(entity, who);
  if (!priv && isPrivateEntity(entity)) return null;
  const out = {
    id: entity.id,
    name: entity.name,
    kind: entity.kind,
    status: entity.status,
    visibility: entity.visibility,
    worldId: entity.worldId || null,
    parentWorkerId: entity.parentWorkerId || null,
    parentWorkerIds: Array.isArray(entity.parentWorkerIds) ? entity.parentWorkerIds.slice() : [],
    lineageDepth: depthOf(entity),
    traits: Array.isArray(entity.traits) ? entity.traits.slice() : [],
    tone: typeof entity.tone === "string" ? entity.tone : ""
  };
  if (priv) out.sponsorId = entity.sponsorId || null;
  return out;
}

function lineageTree(store, rootId, viewer) {
  if (!isObj(store)) return fail("bad_store", "No store.");
  const root = findEntity(store, rootId);
  if (!root) return fail("entity_not_found", "Entity not found.");
  const who = viewerOf(viewer);
  const rows = Array.isArray(store.entities) ? store.entities : [];
  const seen = {};
  function build(e) {
    if (seen[e.id]) return null;
    seen[e.id] = true;
    const view = publicLineageView(e, viewer);
    const kids = [];
    rows.forEach(function (c) {
      if (isObj(c) && c.id !== e.id && parentsOf(c).indexOf(e.id) >= 0) {
        const sub = build(c);
        if (sub) kids.push(sub);
      }
    });
    if (!view) {
      // Hidden from this viewer: do not reveal it, but public descendants may still show.
      return kids.length && canSeePrivate(e, who) ? null : null;
    }
    view.children = kids;
    return view;
  }
  const tree = build(root);
  if (!tree) return fail("not_found", "Not found.");
  return held({ ok: true, tree: tree });
}

module.exports = {
  HOLD,
  GUEST_SCOPES,
  GUEST_KINDS,
  CREATOR_KINDS,
  CHILD_KINDS,
  DEFAULT_MAX_LINEAGE_DEPTH,
  HARD_MAX_LINEAGE_DEPTH,
  DEFAULT_MAX_CHILDREN_PER_PARENT,
  DEFAULT_MAX_CHILDREN_PER_SPONSOR,
  ensureLineageStore,
  configureLineage,
  issueGuestPass,
  revokeGuestPass,
  checkGuestAccess,
  listGuestPasses,
  formPartnership,
  dissolvePartnership,
  proposeChildEntity,
  activateChildEntity,
  cascadeShutOff,
  publicLineageView,
  lineageTree
};
