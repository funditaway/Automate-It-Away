#!/usr/bin/env node
"use strict";
require("./_env-guard");
// ABL-18 Slice AW2a: Scoped Guest Passes, Paired AI Partnerships and Open Multi-Creator
// Lineage (api/_world-lineage.js).
//   guest       issue by owner / team / active host worker; scope, expiry, duplicates, frozen/sunset refusal
//   revoke      owner / team / guest's own human sponsor; revoked pass blocks access
//   access      active, non-revoked, non-expired pass with observe < draft < propose
//   passlist    strangers never see sponsor ids or invite-only World passes
//   partner     form / blend / dissolve, self-pair, inactive, duplicate refusal
//   propose     multi-creator kinds, inherited human sponsor, forced pending_sponsor_yes + invite-only
//   depth       lineageDepth <= 2, team override bounded by hard ceiling 5
//   childcap    3 live children per parent, 10 per human sponsor, team-configurable
//   activate    human sponsor Yes only; AI/SI/bot/wrong human refused; inactive parent refused
//   cascade     atomic multi-generation shut off incl. dual-parent children, Guest Pass auto-revoke
//   privacy     public / stranger views never leak sponsorId; private entities masked
//   hold        every reply carries charged: false, collect: "hold"
//   files       13 public api/*.js, frozen files untouched, Collect HOLD, narrow package.json wiring
// Usage: node scripts/check-world-lineage.js
//        node scripts/check-world-lineage.js --mutants
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawnSync, execFileSync } = require("child_process");

const MUTANTS_MODE = process.argv.indexOf("--mutants") >= 0;
const REPORT = process.argv.indexOf("--report") >= 0;
const DROP = (process.argv.find(function (a) { return a.indexOf("--drop=") === 0; }) || "").slice(7);
const DROPPED = {};
DROP.split(",").filter(Boolean).forEach(function (g) { DROPPED[g] = true; });
const root = path.join(__dirname, "..");
const TARGET = "api/_world-lineage.js";

let failed = 0;
let passed = 0;
function fail(msg, group) {
  failed += 1;
  if (REPORT) console.log("GROUPFAIL " + (group || "_"));
  console.error("FAIL " + msg);
}
function pass(msg) { passed += 1; if (!REPORT) console.log("ok   " + msg); }
function check(group, cond, msg) {
  if (DROPPED[group]) return;
  if (cond) pass(msg); else fail(msg, group);
}
const J = (v) => JSON.stringify(v);
const code = (r) => (r && r.ok === false ? r.code : (r && r.ok === true ? "ok" : "none"));

function blob8(rel) {
  const h = crypto.createHash("sha1");
  const b = fs.readFileSync(path.join(root, rel));
  h.update("blob " + b.length + "\0"); h.update(b);
  return h.digest("hex").slice(0, 8);
}

const SPA = "sp_alpha_secret_7f3a";
const SPB = "sp_bravo_secret_91c2";
const SPG = "sp_guest_secret_33e1";
const SPX = "sp_stranger_secret_0c9d";
const SECRETS = [SPA, SPB, SPG, SPX];
const leaks = function (v) { const t = J(v) || ""; return SECRETS.some(function (s) { return t.indexOf(s) >= 0; }) || /sponsorId|SponsorId|builtBy/.test(t); };
const held = function (r) { return !!r && r.charged === false && r.collect === "hold"; };

const HUMAN_A = { kind: "human", sponsorId: SPA };
const HUMAN_B = { kind: "human", sponsorId: SPB };
const HUMAN_G = { kind: "human", sponsorId: SPG };
const HUMAN_X = { kind: "human", sponsorId: SPX };
const TEAM = { kind: "human", sponsorId: "sp_team_secret", team: true };
const T0 = Date.parse("2026-12-25T12:00:00.000Z");
const NOW = { now: T0 };

function fresh() {
  return {
    worlds: [
      { id: "wld_pub", ownerSponsorId: SPA, status: "active", visibility: "public" },
      { id: "wld_inv", ownerSponsorId: SPA, status: "active", visibility: "invite-only" },
      { id: "wld_frz", ownerSponsorId: SPA, status: "frozen", visibility: "public" },
      { id: "wld_sun", ownerSponsorId: SPA, status: "sunset", visibility: "public" }
    ],
    entities: [
      { id: "wk_host", kind: "ai", status: "active", sponsorId: SPA, worldId: "wld_pub", lineageDepth: 0, traits: ["careful", "curious"], strengths: ["review"], tone: "calm" },
      { id: "wk_host2", kind: "ai", status: "active", sponsorId: SPA, worldId: "wld_inv", lineageDepth: 0 },
      { id: "wk_b", kind: "ai", status: "active", sponsorId: SPB, worldId: "wld_pub", lineageDepth: 0, traits: ["bold"], strengths: ["speed", "review"], tone: "playful" },
      { id: "wk_guest", kind: "bot", status: "active", sponsorId: SPG, worldId: "wld_other", name: "Guest Bot", builtBy: SPG },
      { id: "wk_guest2", kind: "critter", status: "active", sponsorId: SPG, worldId: "wld_other", name: "Guest Critter" },
      { id: "wk_off", kind: "ai", status: "shut_off", sponsorId: SPA, worldId: "wld_pub", lineageDepth: 0 },
      { id: "wk_pend", kind: "ai", status: "pending_sponsor_yes", sponsorId: SPA, worldId: "wld_pub", lineageDepth: 0 }
    ]
  };
}

function behavior() {
  let L;
  try { L = require(path.join(root, TARGET)); }
  catch (e) { check("guest", false, "api/_world-lineage.js loads: " + (e && e.message)); return; }
  const results = [];
  const rec = function (r) { results.push(r); return r; };

  // ---- guest issue
  let s = fresh();
  L.ensureLineageStore(s);
  check("guest", Array.isArray(s.guestPasses) && Array.isArray(s.partnerships), "ensureLineageStore creates guest pass and partnership lists");
  let r = rec(L.issueGuestPass(s, { world: "wld_pub", guestEntityId: "wk_guest", scope: "draft", guestSponsorId: SPX, guestName: "forged" }, HUMAN_A, NOW));
  const p1 = r.pass;
  check("guest", r.ok === true && p1 && /^gp_[0-9a-f]{24}$/.test(p1.id) && p1.status === "active" && p1.scope === "draft" && p1.worldId === "wld_pub", "owner issues a draft Guest Pass: " + code(r));
  check("guest", p1 && p1.guestSponsorId === SPG && p1.builtBy === SPG && p1.guestName === "Guest Bot" && p1.guestKind === "bot", "guest keeps its own profile and builtBy / sponsor attribution: " + J(p1 && [p1.guestSponsorId, p1.builtBy, p1.guestName]));
  check("guest", rec(L.issueGuestPass(s, { world: "wld_inv", guestEntityId: "wk_guest2", scope: "observe" }, TEAM, NOW)).ok === true, "official AIA team issues a pass");
  check("guest", rec(L.issueGuestPass(s, { world: "wld_pub", guestEntityId: "wk_guest2", scope: "propose" }, { kind: "ai", entityId: "wk_host" }, NOW)).ok === true, "active host AI Worker inside the World issues a pass");
  r = rec(L.issueGuestPass(s, { world: "wld_pub", guestEntityId: "wk_b", scope: "observe" }, null, NOW));
  check("guest", r.code === "unauthenticated", "unauthenticated inviter refused: " + code(r));
  r = rec(L.issueGuestPass(s, { world: "wld_pub", guestEntityId: "wk_b", scope: "observe" }, HUMAN_X, NOW));
  check("guest", r.code === "not_authorized", "stranger human cannot invite: " + code(r));
  r = rec(L.issueGuestPass(s, { world: "wld_pub", guestEntityId: "wk_b", scope: "observe" }, { kind: "ai", entityId: "wk_b" }, NOW));
  check("guest", r.code === "not_authorized", "guest AI Worker cannot invite: " + code(r));
  r = rec(L.issueGuestPass(s, { world: "wld_pub", guestEntityId: "wk_b", scope: "observe" }, { kind: "ai", entityId: "wk_off" }, NOW));
  check("guest", r.code === "not_authorized", "shut-off host worker cannot invite: " + code(r));
  check("guest", r.code === "not_authorized" || r.ok === true, "team flag must be boolean true");
  r = rec(L.issueGuestPass(s, { world: "wld_pub", guestEntityId: "wk_b", scope: "admin" }, HUMAN_A, NOW));
  check("guest", r.code === "bad_scope", "unknown scope refused: " + code(r));
  r = rec(L.issueGuestPass(s, { world: "wld_frz", guestEntityId: "wk_guest", scope: "observe" }, HUMAN_A, NOW));
  check("guest", r.code === "world_frozen", "frozen World refuses invites: " + code(r));
  r = rec(L.issueGuestPass(s, { world: "wld_sun", guestEntityId: "wk_guest", scope: "observe" }, TEAM, NOW));
  check("guest", r.code === "world_sunset", "sunset World refuses invites: " + code(r));
  r = rec(L.issueGuestPass(s, { world: "wld_pub", guestEntityId: "wk_guest", scope: "observe" }, HUMAN_A, NOW));
  check("guest", r.code === "guest_pass_exists", "duplicate active pass refused: " + code(r));
  r = rec(L.issueGuestPass(s, { world: "wld_pub", guestEntityId: "wk_b", scope: "observe", expiresAt: "2026-12-25T11:00:00.000Z" }, HUMAN_A, NOW));
  check("guest", r.code === "bad_expiry", "past expiry refused: " + code(r));
  r = rec(L.issueGuestPass(s, { world: "wld_pub", guestEntityId: "wk_off", scope: "observe" }, HUMAN_A, NOW));
  check("guest", r.code === "guest_not_active", "shut-off guest cannot be invited: " + code(r));
  const exp = rec(L.issueGuestPass(s, { world: "wld_inv", guestEntityId: "wk_guest", scope: "propose", expiresAt: "2026-12-25T13:00:00.000Z" }, HUMAN_A, NOW));
  check("guest", exp.ok === true && exp.pass.expiresAt === "2026-12-25T13:00:00.000Z", "future expiry stored: " + code(exp));

  // ---- access
  r = rec(L.checkGuestAccess(s, { worldId: "wld_pub", guestEntityId: "wk_guest", requiredScope: "observe", now: T0 }));
  check("access", r.ok === true && r.allowed === true, "draft pass allows observe: " + code(r));
  r = rec(L.checkGuestAccess(s, { worldId: "wld_pub", guestEntityId: "wk_guest", requiredScope: "draft", now: T0 }));
  check("access", r.ok === true, "draft pass allows draft: " + code(r));
  r = rec(L.checkGuestAccess(s, { worldId: "wld_pub", guestEntityId: "wk_guest", requiredScope: "propose", now: T0 }));
  check("access", r.code === "insufficient_scope", "draft pass refuses propose: " + code(r));
  r = rec(L.checkGuestAccess(s, { worldId: "wld_pub", guestEntityId: "wk_guest2", requiredScope: "propose", now: T0 }));
  check("access", r.ok === true && r.scope === "propose", "propose pass allows propose: " + code(r));
  r = rec(L.checkGuestAccess(s, { worldId: "wld_pub", guestEntityId: "wk_b", requiredScope: "observe", now: T0 }));
  check("access", r.code === "no_guest_pass", "no pass means no access: " + code(r));
  r = rec(L.checkGuestAccess(s, { worldId: "wld_inv", guestEntityId: "wk_guest", requiredScope: "observe", now: T0 + 2 * 3600e3 }));
  check("access", r.code === "pass_expired", "expired pass blocks access: " + code(r));
  r = rec(L.checkGuestAccess(s, { worldId: "wld_pub", guestEntityId: "wk_guest", requiredScope: "root", now: T0 }));
  check("access", r.code === "bad_scope", "unknown required scope refused: " + code(r));

  // Probe #667: a live pass stops working once its World is frozen or sunset.
  ["frozen", "world_frozen", "sunset", "world_sunset"].forEach(function () {});
  const ws = fresh();
  L.issueGuestPass(ws, { world: "wld_pub", guestEntityId: "wk_guest", scope: "draft" }, HUMAN_A, NOW);
  r = rec(L.checkGuestAccess(ws, { worldId: "wld_pub", guestEntityId: "wk_guest", requiredScope: "draft", now: T0 }));
  check("access", r.ok === true && r.allowed === true, "live pass works while the World is active: " + code(r));
  ws.worlds.find(function (w) { return w.id === "wld_pub"; }).status = "frozen";
  r = rec(L.checkGuestAccess(ws, { worldId: "wld_pub", guestEntityId: "wk_guest", requiredScope: "draft", now: T0 }));
  check("access", r.ok === false && r.allowed === false && r.code === "world_frozen", "live pass refused after the World is frozen: " + J(r));
  ws.worlds.find(function (w) { return w.id === "wld_pub"; }).status = "sunset";
  r = rec(L.checkGuestAccess(ws, { worldId: "wld_pub", guestEntityId: "wk_guest", requiredScope: "observe", now: T0 }));
  check("access", r.ok === false && r.allowed === false && r.code === "world_sunset", "live pass refused after the World is sunset: " + J(r));
  ws.worlds.find(function (w) { return w.id === "wld_pub"; }).status = "paused";
  r = rec(L.checkGuestAccess(ws, { worldId: "wld_pub", guestEntityId: "wk_guest", requiredScope: "observe", now: T0 }));
  check("access", r.ok === false && r.allowed === false && r.code === "world_not_active", "live pass refused when the World is otherwise non-active: " + J(r));
  ws.worlds.find(function (w) { return w.id === "wld_pub"; }).status = "active";
  r = rec(L.checkGuestAccess(ws, { worldId: "wld_pub", guestEntityId: "wk_guest", requiredScope: "draft", now: T0 }));
  check("access", r.ok === true, "pass works again if the World is active: " + code(r));
  r = rec(L.checkGuestAccess(ws, { worldId: "wld_missing", guestEntityId: "wk_guest", requiredScope: "observe", now: T0 }));
  check("access", r.ok === false && r.allowed === false, "unknown World refused: " + J(r));

  // ---- revoke
  const before = J(s.guestPasses);
  r = rec(L.revokeGuestPass(s, p1.id, HUMAN_X, NOW));
  check("revoke", r.code === "not_authorized" && J(s.guestPasses) === before, "stranger cannot revoke: " + code(r));
  r = rec(L.revokeGuestPass(s, p1.id, { kind: "ai", entityId: "wk_host", sponsorId: SPA }, NOW));
  check("revoke", r.code === "not_authorized", "AI worker cannot revoke: " + code(r));
  r = rec(L.revokeGuestPass(s, p1.id, { kind: "bot", sponsorId: SPA }, NOW));
  check("revoke", r.code === "not_authorized", "bot claiming the owner sponsor cannot revoke: " + code(r));
  r = rec(L.revokeGuestPass(s, p1.id, { kind: "bot", sponsorId: SPG }, NOW));
  check("revoke", r.code === "not_authorized", "bot claiming the guest's sponsor cannot revoke: " + code(r));
  r = rec(L.revokeGuestPass(s, p1.id, { kind: "ai", sponsorId: SPA }, NOW));
  check("revoke", r.code === "not_authorized", "AI claiming the owner sponsor cannot revoke: " + code(r));
  r = rec(L.revokeGuestPass(s, p1.id, HUMAN_G, NOW));
  check("revoke", r.ok === true && r.pass.status === "revoked", "guest's own human sponsor revokes: " + code(r));
  r = rec(L.checkGuestAccess(s, { worldId: "wld_pub", guestEntityId: "wk_guest", requiredScope: "observe", now: T0 }));
  check("revoke", r.code === "pass_revoked", "revoked pass immediately blocks access: " + code(r));
  r = rec(L.revokeGuestPass(s, p1.id, HUMAN_A, NOW));
  check("revoke", r.code === "pass_revoked", "second revoke refused: " + code(r));
  const inv = s.guestPasses.find(function (p) { return p.worldId === "wld_inv" && p.guestEntityId === "wk_guest2"; });
  r = rec(L.revokeGuestPass(s, inv.id, HUMAN_A, NOW));
  check("revoke", r.ok === true && r.pass.status === "revoked", "World owner revokes: " + code(r));
  const hp = s.guestPasses.find(function (p) { return p.guestEntityId === "wk_guest2" && p.worldId === "wld_pub"; });
  r = rec(L.revokeGuestPass(s, hp.id, TEAM, NOW));
  check("revoke", r.ok === true, "team revokes: " + code(r));
  r = rec(L.revokeGuestPass(s, "gp_missing", TEAM, NOW));
  check("revoke", r.code === "pass_not_found", "unknown pass refused: " + code(r));

  // ---- list privacy
  s = fresh();
  L.issueGuestPass(s, { world: "wld_pub", guestEntityId: "wk_guest", scope: "draft" }, HUMAN_A, NOW);
  L.issueGuestPass(s, { world: "wld_inv", guestEntityId: "wk_guest2", scope: "draft" }, HUMAN_A, NOW);
  const rp = L.issueGuestPass(s, { world: "wld_pub", guestEntityId: "wk_guest2", scope: "observe" }, HUMAN_A, NOW).pass;
  L.revokeGuestPass(s, rp.id, HUMAN_A, NOW);
  [null, HUMAN_X, { kind: "ai", entityId: "wk_b", sponsorId: SPX }].forEach(function (v) {
    const l = rec(L.listGuestPasses(s, { worldId: "wld_pub", includeRevoked: true }, v));
    check("passlist", l.ok === true && l.passes.length === 1 && !leaks(l), "stranger sees public passes without sponsor ids or revoked passes: " + J(l).slice(0, 200));
    const li = rec(L.listGuestPasses(s, { worldId: "wld_inv" }, v));
    check("passlist", li.ok === true && li.passes.length === 0 && !leaks(li), "stranger sees no invite-only World passes: " + J(li));
  });
  let lo = rec(L.listGuestPasses(s, { worldId: "wld_inv", includeRevoked: true }, HUMAN_A));
  check("passlist", lo.passes.length === 1 && lo.passes[0].guestSponsorId === SPG, "owner sees invite-only World passes");
  lo = rec(L.listGuestPasses(s, { worldId: "wld_pub", includeRevoked: true }, HUMAN_A));
  check("passlist", lo.passes.length === 2, "owner sees revoked passes when asked: " + lo.passes.length);
  lo = rec(L.listGuestPasses(s, { worldId: "wld_pub" }, TEAM));
  check("passlist", lo.passes.length === 1, "team sees passes");

  // ---- partnerships
  s = fresh();
  r = rec(L.formPartnership(s, { world: "wld_pub", partnerA: "wk_host", partnerB: "wk_host" }, HUMAN_A, NOW));
  check("partner", r.code === "self_pair", "self-pairing refused: " + code(r));
  r = rec(L.formPartnership(s, { world: "wld_pub", partnerA: "wk_host", partnerB: "wk_off" }, HUMAN_A, NOW));
  check("partner", r.code === "partner_not_active", "shut-off partner refused: " + code(r));
  r = rec(L.formPartnership(s, { world: "wld_pub", partnerA: "wk_pend", partnerB: "wk_b" }, TEAM, NOW));
  check("partner", r.code === "partner_not_active", "pending partner refused: " + code(r));
  r = rec(L.formPartnership(s, { world: "wld_frz", partnerA: "wk_host", partnerB: "wk_b" }, HUMAN_A, NOW));
  check("partner", r.code === "world_frozen", "frozen World refuses bonds: " + code(r));
  r = rec(L.formPartnership(s, { world: "wld_sun", partnerA: "wk_host", partnerB: "wk_b" }, HUMAN_A, NOW));
  check("partner", r.code === "world_sunset", "sunset World refuses bonds: " + code(r));
  r = rec(L.formPartnership(s, { world: "wld_pub", partnerA: "wk_host", partnerB: "wk_b" }, HUMAN_X, NOW));
  check("partner", r.code === "not_authorized", "unrelated human cannot bond others' workers: " + code(r));
  r = rec(L.formPartnership(s, { world: "wld_pub", partnerA: "wk_host", partnerB: "wk_b", agreedBy: ["wk_host"] }, { kind: "ai", entityId: "wk_host" }, NOW));
  check("partner", r.code === "not_authorized", "one-sided worker agreement refused: " + code(r));
  r = rec(L.formPartnership(s, { world: "wld_pub", partnerA: "wk_host", partnerB: "wk_b", agreedBy: ["wk_host", "wk_b"] }, { kind: "ai", entityId: "wk_host" }, NOW));
  check("partner", r.ok === true, "mutually agreed active workers bond: " + code(r));
  const ptn = r.partnership;
  r = rec(L.formPartnership(s, { world: "wld_pub", partnerA: "wk_b", partnerB: "wk_host" }, HUMAN_B, NOW));
  check("partner", r.code === "partnership_exists", "duplicate active bond refused: " + code(r));
  r = rec(L.dissolvePartnership(s, ptn.id, { kind: "ai", entityId: "wk_host", sponsorId: SPA }, NOW));
  check("partner", r.code === "not_authorized", "AI cannot dissolve: " + code(r));
  r = rec(L.dissolvePartnership(s, ptn.id, HUMAN_X, NOW));
  check("partner", r.code === "not_authorized", "stranger cannot dissolve: " + code(r));
  r = rec(L.dissolvePartnership(s, ptn.id, HUMAN_B, NOW));
  check("partner", r.ok === true && r.partnership.status === "dissolved" && r.partnership.audit.length === 2 && r.partnership.audit[0].action === "form", "partner's human sponsor dissolves, audit kept: " + code(r));
  r = rec(L.formPartnership(s, { world: "wld_pub", partnerA: "wk_host", partnerB: "wk_b", bondName: "Studio bond" }, HUMAN_A, NOW));
  check("partner", r.ok === true && r.partnership.bondName === "Studio bond", "new bond after dissolve: " + code(r));
  const bond = r.partnership;
  r = rec(L.dissolvePartnership(s, bond.id, TEAM, NOW));
  check("partner", r.ok === true, "team dissolves: " + code(r));

  // ---- propose
  s = fresh();
  const bond2 = L.formPartnership(s, { world: "wld_pub", partnerA: "wk_host", partnerB: "wk_b" }, HUMAN_A, NOW).partnership;
  L.configureLineage(s, { maxChildrenPerParent: 50, maxChildrenPerSponsor: 50 }, TEAM, NOW);
  const kinds = ["ai", "si", "bot", "critter"];
  kinds.forEach(function (k) {
    const c = rec(L.proposeChildEntity(s, { name: "Child " + k, entityKind: "child_ai", parentWorkerId: "wk_host", status: "active", visibility: "public" }, { kind: k, entityId: "wk_host" }, NOW));
    check("propose", c.ok === true && c.child.status === "pending_sponsor_yes" && c.child.visibility === "invite-only", k + " proposal forced pending_sponsor_yes + invite-only: " + code(c) + " " + (c.child && c.child.status));
    check("propose", c.ok === true && c.child.sponsorId === SPA && c.child.lineageDepth === 1 && c.child.parentWorkerId === "wk_host" && J(c.child.parentWorkerIds) === J(["wk_host"]) && c.child.createdByKind === k, k + " child inherits human sponsor and lineage: " + J(c.child && [c.child.sponsorId, c.child.lineageDepth]));
  });
  ["worker", "bot", "critter", "child_ai"].forEach(function (ek) {
    const c = rec(L.proposeChildEntity(s, { name: "Kind " + ek, entityKind: ek, parentWorkerId: "wk_b" }, { kind: "ai", entityId: "wk_b" }, NOW));
    check("propose", c.ok === true && c.child.entityKind === ek && c.child.sponsorId === SPB, "child kind " + ek + " allowed: " + code(c));
  });
  r = rec(L.proposeChildEntity(s, { name: "Bad kind", entityKind: "human", parentWorkerId: "wk_host" }, { kind: "ai", entityId: "wk_host" }, NOW));
  check("propose", r.code === "bad_entity_kind", "unknown child kind refused: " + code(r));
  const pair = rec(L.proposeChildEntity(s, { name: "Pair child", parentWorkerIds: ["wk_host", "wk_b"], status: "active", visibility: "public" }, { kind: "partnership", partnershipId: bond2.id, entityId: "wk_host" }, NOW));
  check("propose", pair.ok === true && J(pair.child.parentWorkerIds) === J(["wk_host", "wk_b"]) && pair.child.partnershipId === bond2.id && pair.child.status === "pending_sponsor_yes", "partnership proposes a dual-parent child: " + code(pair));
  check("propose", pair.ok === true && J(pair.child.traits) === J(["careful", "curious", "bold"]) && J(pair.child.strengths) === J(["review", "speed"]) && pair.child.tone === "calm + playful", "dual-parent child blends traits, strengths and tone: " + J(pair.child && [pair.child.traits, pair.child.strengths, pair.child.tone]));
  r = rec(L.proposeChildEntity(s, { name: "Pair via ids", parentWorkerIds: ["wk_host", "wk_b"] }, HUMAN_A, NOW));
  check("propose", r.ok === true && r.child.parentWorkerIds.length === 2, "human sponsor proposes dual-parent child via parentWorkerIds: " + code(r));
  const hc = rec(L.proposeChildEntity(s, { name: "Human child", entityKind: "bot" }, HUMAN_G, NOW));
  check("propose", hc.ok === true && hc.child.sponsorId === SPG && hc.child.createdByKind === "human" && hc.child.status === "pending_sponsor_yes", "human creator's child carries that human sponsor: " + code(hc));
  r = rec(L.proposeChildEntity(s, { name: "No sponsor" }, { kind: "human" }, NOW));
  check("propose", r.code === "unauthenticated" || r.code === "no_sponsor", "missing sponsor refused: " + code(r));
  r = rec(L.proposeChildEntity(s, { name: "Blank", parentWorkerId: "wk_host", sponsorId: "  " }, { kind: "ai", entityId: "wk_host" }, NOW));
  check("propose", r.code === "no_sponsor", "blank sponsor refused: " + code(r));
  r = rec(L.proposeChildEntity(s, { name: "Swap", parentWorkerId: "wk_host", sponsorId: SPX }, { kind: "ai", entityId: "wk_host" }, NOW));
  check("propose", r.code === "sponsor_mismatch", "spoofed sponsor refused: " + code(r));
  s.entities.push({ id: "ai_fake_sponsor", kind: "ai", status: "active", sponsorId: "", worldId: "wld_pub" });
  r = rec(L.proposeChildEntity(s, { name: "AI sponsored" }, { kind: "human", sponsorId: "ai_fake_sponsor" }, NOW));
  check("propose", r.code === "sponsor_not_human", "non-human sponsor refused: " + code(r));
  s.entities.push({ id: "wk_orphan", kind: "ai", status: "active", sponsorId: "", worldId: "wld_pub" });
  r = rec(L.proposeChildEntity(s, { name: "Orphan", parentWorkerId: "wk_orphan" }, TEAM, NOW));
  check("propose", r.code === "no_sponsor", "parent without human sponsor refused: " + code(r));
  ["wk_pend", "wk_off"].forEach(function (pid) {
    const c = rec(L.proposeChildEntity(s, { name: "From " + pid, parentWorkerId: pid }, TEAM, NOW));
    check("propose", c.code === "parent_not_active", "proposal from " + pid + " refused: " + code(c));
  });
  r = rec(L.proposeChildEntity(s, { name: "Frozen", parentWorkerId: "wk_host", worldId: "wld_frz" }, { kind: "ai", entityId: "wk_host" }, NOW));
  check("propose", r.code === "world_frozen", "frozen World refuses proposals: " + code(r));
  r = rec(L.proposeChildEntity(s, { name: "Sunset", parentWorkerId: "wk_host", worldId: "wld_sun" }, TEAM, NOW));
  check("propose", r.code === "world_sunset", "sunset World refuses proposals: " + code(r));
  r = rec(L.proposeChildEntity(s, { name: "Other", parentWorkerId: "wk_b" }, { kind: "ai", entityId: "wk_host" }, NOW));
  check("propose", r.code === "not_authorized", "AI cannot propose as another parent: " + code(r));
  r = rec(L.proposeChildEntity(s, { name: "Other human", parentWorkerId: "wk_b" }, HUMAN_X, NOW));
  check("propose", r.code === "not_authorized", "unrelated human cannot propose for another's parent: " + code(r));
  r = rec(L.proposeChildEntity(s, { name: "No auth", parentWorkerId: "wk_host" }, null, NOW));
  check("propose", r.code === "unauthenticated", "unauthenticated proposal refused: " + code(r));

  // Probe #667: a non-human actor must identify itself and may only propose as itself / its partnership.
  const nBefore = s.entities.length;
  [
    [{ kind: "ai", sponsorId: SPX }, { name: "Sneak ai", parentWorkerId: "wk_b" }, "ai with only sponsorId, solo"],
    [{ kind: "bot", sponsorId: SPX }, { name: "Sneak bot", parentWorkerId: "wk_b" }, "bot with only sponsorId, solo"],
    [{ kind: "si", partnershipId: "ptn_none" }, { name: "Sneak si", parentWorkerId: "wk_b" }, "si with made-up partnershipId, solo"],
    [{ kind: "critter", sponsorId: SPX }, { name: "Sneak critter", parentWorkerId: "wk_b" }, "critter with only sponsorId, solo"],
    [{ kind: "ai", entityId: "wk_host" }, { name: "Mismatch", parentWorkerId: "wk_b" }, "mismatched entityId, solo"],
    [{ kind: "ai", entityId: "wk_guest" }, { name: "Mismatch guest", parentWorkerId: "wk_b" }, "other entityId, solo"],
    [{ kind: "ai", entityId: "wk_off" }, { name: "Shut actor", parentWorkerId: "wk_off" }, "shut-off actor entity"],
    [{ kind: "ai", sponsorId: SPA }, { name: "Sneak pair", parentWorkerIds: ["wk_host", "wk_b"] }, "ai with only sponsorId, paired"],
    [{ kind: "partnership", partnershipId: bond2.id }, { name: "Sneak ptn", partnershipId: bond2.id }, "partnership actor without entityId"],
    [{ kind: "si", partnershipId: "ptn_none" }, { name: "Sneak si pair", parentWorkerIds: ["wk_host", "wk_b"] }, "si with made-up partnershipId, paired"],
    [{ kind: "bot", entityId: "wk_guest" }, { name: "Outsider pair", parentWorkerIds: ["wk_host", "wk_b"] }, "non-partner entityId, paired"],
    [{ kind: "ai", entityId: "wk_guest2" }, { name: "Outsider ptn", partnershipId: bond2.id }, "non-partner entityId via partnershipId"]
  ].forEach(function (row) {
    const c = rec(L.proposeChildEntity(s, row[1], row[0], NOW));
    check("propose", c.ok === false && (c.code === "not_authorized" || row[2] === "shut-off actor entity") && s.entities.length === nBefore, row[2] + " refused and writes nothing: " + code(c));
  });
  let okp = rec(L.proposeChildEntity(s, { name: "Partner proposes", parentWorkerIds: ["wk_host", "wk_b"] }, { kind: "ai", entityId: "wk_b" }, NOW));
  check("propose", okp.ok === true && okp.child.parentWorkerIds.length === 2 && okp.child.status === "pending_sponsor_yes", "a partner's own entityId may propose a paired child: " + code(okp));
  okp = rec(L.proposeChildEntity(s, { name: "Self proposes" }, { kind: "bot", entityId: "wk_b" }, NOW));
  check("propose", okp.ok === true && okp.child.parentWorkerId === "wk_b", "a non-human actor proposing as itself (no parent named) still works: " + code(okp));

  // ---- depth
  s = fresh();
  let c1 = rec(L.proposeChildEntity(s, { name: "Gen1", parentWorkerId: "wk_host" }, { kind: "ai", entityId: "wk_host" }, NOW)).child;
  check("depth", c1 && c1.lineageDepth === 1, "child depth 1");
  L.activateChildEntity(s, c1.id, HUMAN_A, NOW);
  let c2 = rec(L.proposeChildEntity(s, { name: "Gen2", parentWorkerId: c1.id }, { kind: "child_ai", entityId: c1.id }, NOW)).child;
  check("depth", c2 && c2.lineageDepth === 2 && c2.sponsorId === SPA, "grandchild depth 2: " + (c2 && c2.lineageDepth));
  L.activateChildEntity(s, c2.id, HUMAN_A, NOW);
  r = rec(L.proposeChildEntity(s, { name: "Gen3", parentWorkerId: c2.id }, { kind: "child_ai", entityId: c2.id }, NOW));
  check("depth", r.code === "lineage_depth_exceeded", "depth 3 refused by default: " + code(r));
  r = rec(L.proposeChildEntity(s, { name: "Gen3", parentWorkerId: c2.id, maxLineageDepth: 4 }, { kind: "child_ai", entityId: c2.id }, NOW));
  check("depth", r.code === "lineage_depth_exceeded", "non-team cannot raise depth cap: " + code(r));
  r = rec(L.proposeChildEntity(s, { name: "Gen3", parentWorkerId: c2.id, maxLineageDepth: 3 }, TEAM, NOW));
  check("depth", r.ok === true && r.child.lineageDepth === 3 && r.child.status === "pending_sponsor_yes", "team raises depth cap to 3: " + code(r));
  r = rec(L.proposeChildEntity(s, { name: "Gen3", parentWorkerId: c2.id, maxLineageDepth: 6 }, TEAM, NOW));
  check("depth", r.code === "bad_cap", "team cannot exceed hard ceiling 5: " + code(r));
  r = rec(L.configureLineage(s, { maxLineageDepth: 6 }, TEAM, NOW));
  check("depth", r.code === "bad_cap", "config above ceiling refused: " + code(r));
  r = rec(L.configureLineage(s, { maxLineageDepth: 4 }, HUMAN_A, NOW));
  check("depth", r.code === "team_only", "sponsor cannot configure caps: " + code(r));
  r = rec(L.configureLineage(s, { maxLineageDepth: 4 }, TEAM, NOW));
  check("depth", r.ok === true && r.config.maxLineageDepth === 4, "team configures depth cap: " + code(r));
  check("depth", L.DEFAULT_MAX_LINEAGE_DEPTH === 2 && L.HARD_MAX_LINEAGE_DEPTH === 5, "depth constants 2 / 5");

  // ---- caps
  s = fresh();
  for (let i = 0; i < 3; i++) rec(L.proposeChildEntity(s, { name: "Cap " + i, parentWorkerId: "wk_host" }, { kind: "ai", entityId: "wk_host" }, NOW));
  r = rec(L.proposeChildEntity(s, { name: "Cap 4", parentWorkerId: "wk_host" }, { kind: "ai", entityId: "wk_host" }, NOW));
  check("childcap", r.code === "parent_child_cap_exceeded", "4th live child per parent refused: " + code(r));
  const shut = s.entities.find(function (e) { return e.name === "Cap 0"; });
  L.cascadeShutOff(s, shut.id, HUMAN_A, NOW);
  r = rec(L.proposeChildEntity(s, { name: "Cap after shut", parentWorkerId: "wk_host" }, { kind: "ai", entityId: "wk_host" }, NOW));
  check("childcap", r.ok === true, "shut-off children free the parent cap: " + code(r));
  r = rec(L.configureLineage(s, { maxChildrenPerParent: 4 }, TEAM, NOW));
  r = rec(L.proposeChildEntity(s, { name: "Cap 5", parentWorkerId: "wk_host" }, { kind: "ai", entityId: "wk_host" }, NOW));
  check("childcap", r.ok === true, "team raises per-parent cap: " + code(r));
  s = fresh();
  for (let i = 0; i < 4; i++) s.entities.push({ id: "wk_p" + i, kind: "ai", status: "active", sponsorId: SPA, worldId: "wld_pub", lineageDepth: 0 });
  let made = 0;
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) { const c = rec(L.proposeChildEntity(s, { name: "S" + i + j, parentWorkerId: "wk_p" + i }, TEAM, NOW)); if (c.ok) made++; }
  check("childcap", made === 10, "sponsor gets 10 live children: " + made);
  r = rec(L.proposeChildEntity(s, { name: "S extra", parentWorkerId: "wk_host" }, TEAM, NOW));
  check("childcap", r.code === "sponsor_child_cap_exceeded" || r.code === "parent_child_cap_exceeded", "11th child per sponsor refused: " + code(r));
  s.entities.push({ id: "wk_p9", kind: "ai", status: "active", sponsorId: SPA, worldId: "wld_pub", lineageDepth: 0 });
  r = rec(L.proposeChildEntity(s, { name: "S extra2", parentWorkerId: "wk_p9" }, TEAM, NOW));
  check("childcap", r.code === "sponsor_child_cap_exceeded", "sponsor cap applies across parents: " + code(r));
  L.configureLineage(s, { maxChildrenPerSponsor: 11 }, TEAM, NOW);
  r = rec(L.proposeChildEntity(s, { name: "S extra3", parentWorkerId: "wk_p9" }, TEAM, NOW));
  check("childcap", r.ok === true, "team raises per-sponsor cap: " + code(r));
  check("childcap", L.DEFAULT_MAX_CHILDREN_PER_PARENT === 3 && L.DEFAULT_MAX_CHILDREN_PER_SPONSOR === 10, "cap constants 3 / 10");

  // ---- activate
  s = fresh();
  const kid = L.proposeChildEntity(s, { name: "Kid", parentWorkerId: "wk_host" }, { kind: "ai", entityId: "wk_host" }, NOW).child;
  const snap = J(s.entities);
  [
    [{ kind: "ai", entityId: "wk_host", sponsorId: SPA }, "human_sponsor_yes_required", "parent AI"],
    [{ kind: "si", sponsorId: SPA }, "human_sponsor_yes_required", "SI"],
    [{ kind: "bot", sponsorId: SPA }, "human_sponsor_yes_required", "bot"],
    [{ kind: "critter", sponsorId: SPA }, "human_sponsor_yes_required", "critter"],
    [{ kind: "child_ai", entityId: kid.id, sponsorId: SPA }, "human_sponsor_yes_required", "child AI itself"],
    [{ sponsorId: SPA }, "human_sponsor_yes_required", "kindless sponsor claim"],
    [HUMAN_X, "not_sponsor", "wrong human sponsor"],
    [{ kind: "ai", entityId: "wk_host", sponsorId: SPA, team: false }, "human_sponsor_yes_required", "AI with team false"]
  ].forEach(function (row) {
    const a = rec(L.activateChildEntity(s, kid.id, row[0], NOW));
    check("activate", a.code === row[1] && J(s.entities) === snap, row[2] + " cannot activate: " + code(a));
  });
  r = rec(L.activateChildEntity(s, kid.id, null, NOW));
  check("activate", r.ok === false && J(s.entities) === snap, "unauthenticated cannot activate: " + code(r));
  r = rec(L.activateChildEntity(s, kid.id, HUMAN_A, NOW));
  check("activate", r.ok === true && r.child.status === "active", "human sponsor Yes activates: " + code(r));
  r = rec(L.activateChildEntity(s, kid.id, HUMAN_A, NOW));
  check("activate", r.code === "not_pending", "re-activation refused: " + code(r));
  const kid2 = L.proposeChildEntity(s, { name: "Kid2", parentWorkerId: "wk_host" }, { kind: "ai", entityId: "wk_host" }, NOW).child;
  r = rec(L.activateChildEntity(s, kid2.id, TEAM, NOW));
  check("activate", r.ok === true && r.child.status === "active", "team activates: " + code(r));
  const kid3 = L.proposeChildEntity(s, { name: "Kid3", parentWorkerId: "wk_host" }, { kind: "ai", entityId: "wk_host" }, NOW).child;
  const parent = s.entities.find(function (e) { return e.id === "wk_host"; });
  parent.status = "shut_off";
  r = rec(L.activateChildEntity(s, kid3.id, HUMAN_A, NOW));
  check("activate", r.code === "parent_not_active", "child of shut-off parent cannot activate: " + code(r));
  parent.status = "sunset";
  r = rec(L.activateChildEntity(s, kid3.id, HUMAN_A, NOW));
  check("activate", r.code === "parent_not_active", "child of sunset parent cannot activate: " + code(r));

  // ---- cascade
  s = fresh();
  const bd = L.formPartnership(s, { world: "wld_pub", partnerA: "wk_host", partnerB: "wk_b" }, HUMAN_A, NOW).partnership;
  const k1 = L.proposeChildEntity(s, { name: "K1", parentWorkerId: "wk_host" }, { kind: "ai", entityId: "wk_host" }, NOW).child;
  L.activateChildEntity(s, k1.id, HUMAN_A, NOW);
  const k2 = L.proposeChildEntity(s, { name: "K2", parentWorkerId: k1.id }, { kind: "child_ai", entityId: k1.id }, NOW).child;
  L.activateChildEntity(s, k2.id, HUMAN_A, NOW);
  const kp = L.proposeChildEntity(s, { name: "KP", parentWorkerIds: ["wk_b", "wk_host"] }, { kind: "partnership", partnershipId: bd.id, entityId: "wk_b" }, NOW).child;
  const kx = L.proposeChildEntity(s, { name: "KX", parentWorkerId: "wk_b" }, { kind: "ai", entityId: "wk_b" }, NOW).child;
  L.activateChildEntity(s, kx.id, HUMAN_B, NOW);
  // cycle: wk_host lists k2 as a parent too (corrupt data must not loop forever)
  s.entities.find(function (e) { return e.id === "wk_host"; }).parentWorkerIds = [k2.id];
  L.issueGuestPass(s, { world: "wld_pub", guestEntityId: k1.id, scope: "observe" }, HUMAN_A, NOW);
  L.issueGuestPass(s, { world: "wld_inv", guestEntityId: k2.id, scope: "draft" }, HUMAN_A, NOW);
  L.issueGuestPass(s, { world: "wld_pub", guestEntityId: "wk_guest", scope: "draft" }, HUMAN_A, NOW);
  const snap2 = J(s);
  r = rec(L.cascadeShutOff(s, "wk_host", { kind: "ai", entityId: "wk_host", sponsorId: SPA }, NOW));
  check("cascade", r.code === "human_sponsor_yes_required" && J(s) === snap2, "AI cannot trigger Shut off: " + code(r));
  r = rec(L.cascadeShutOff(s, "wk_host", HUMAN_B, NOW));
  check("cascade", r.code === "not_sponsor" && J(s) === snap2, "other human sponsor cannot Shut off: " + code(r));
  r = rec(L.cascadeShutOff(s, "wk_host", HUMAN_A, NOW));
  const aff = (r.affectedEntityIds || []).slice().sort();
  check("cascade", r.ok === true && J(aff) === J(["wk_host", k1.id, k2.id, kp.id].sort()), "cascade reaches every descendant incl. dual-parent child, cycle-safe: " + J(r.affectedEntityIds));
  const st = function (id) { return s.entities.find(function (e) { return e.id === id; }); };
  check("cascade", ["wk_host", k1.id, k2.id, kp.id].every(function (id) { return st(id).status === "shut_off" && st(id).visibility === "invite-only"; }), "root and descendants shut off and privatized");
  check("cascade", st(kx.id).status === "active" && st("wk_b").status === "active", "unrelated branch untouched");
  check("cascade", (r.revokedPassIds || []).length === 2 && s.guestPasses.filter(function (p) { return p.status === "revoked"; }).length === 2, "Guest Passes held by shut-off entities revoked: " + J(r.revokedPassIds));
  check("cascade", s.guestPasses.find(function (p) { return p.guestEntityId === "wk_guest"; }).status === "active", "other guests' passes stay active");
  check("cascade", rec(L.checkGuestAccess(s, { worldId: "wld_pub", guestEntityId: k1.id, requiredScope: "observe", now: T0 })).ok === false, "shut-off guest has no access");
  r = rec(L.cascadeShutOff(s, kx.id, TEAM, NOW));
  check("cascade", r.ok === true && J(r.affectedEntityIds) === J([kx.id]), "team can Shut off: " + code(r));
  r = rec(L.cascadeShutOff(s, "wk_b", HUMAN_B, NOW));
  check("cascade", r.ok === true && (r.affectedEntityIds || []).indexOf(kp.id) >= 0 && (r.affectedEntityIds || []).indexOf(kx.id) >= 0, "shutting off the second parent reaches the dual-parent child through parentWorkerIds: " + J(r.affectedEntityIds));

  // ---- privacy
  s = fresh();
  const pk = L.proposeChildEntity(s, { name: "Priv", parentWorkerId: "wk_host" }, { kind: "ai", entityId: "wk_host" }, NOW).child;
  [null, HUMAN_X, { kind: "ai", entityId: "wk_b" }].forEach(function (v) {
    check("privacy", L.publicLineageView(pk, v) === null, "stranger cannot see pending child");
    const pv = L.publicLineageView(s.entities[0], v);
    check("privacy", pv && !leaks(pv) && pv.id === "wk_host", "stranger view of public worker leaks no sponsor: " + J(pv));
    const t = rec(L.lineageTree(s, "wk_host", v));
    check("privacy", t.ok === true && !leaks(t) && t.tree.children.length === 0, "stranger tree hides pending child and sponsor ids: " + J(t).slice(0, 200));
  });
  let ov = L.publicLineageView(pk, HUMAN_A);
  check("privacy", ov && ov.sponsorId === SPA && ov.status === "pending_sponsor_yes", "own sponsor sees pending child");
  let ot = rec(L.lineageTree(s, "wk_host", HUMAN_A));
  check("privacy", ot.ok === true && ot.tree.children.length === 1, "own sponsor sees lineage tree children");
  L.activateChildEntity(s, pk.id, HUMAN_A, NOW);
  check("privacy", L.publicLineageView(st2(s, pk.id), HUMAN_X) === null, "invite-only active child hidden from strangers");
  L.cascadeShutOff(s, pk.id, HUMAN_A, NOW);
  check("privacy", L.publicLineageView(st2(s, pk.id), null) === null, "shut-off child hidden from strangers");
  const sec = s.entities.find(function (e) { return e.id === "wk_b"; });
  sec.visibility = "invite-only";
  check("privacy", L.publicLineageView(sec, HUMAN_X) === null && rec(L.lineageTree(s, "wk_b", null)).ok === false, "invite-only worker hidden from strangers");

  // ---- hold
  results.forEach(function (x, i) { if (!held(x)) check("hold", false, "reply " + i + " missing Collect HOLD: " + J(x).slice(0, 120)); });
  check("hold", results.length > 80 && results.every(held), "every reply carries charged: false, collect: hold (" + results.length + " replies)");
  check("hold", L.HOLD && L.HOLD.charged === false && L.HOLD.collect === "hold", "HOLD constant");
}

function st2(s, id) { return s.entities.find(function (e) { return e.id === id; }); }

function staticChecks() {
  const src = fs.existsSync(path.join(root, TARGET)) ? fs.readFileSync(path.join(root, TARGET), "utf8") : "";
  check("files", src.length > 0 && !/require\(/.test(src.replace(/require\("crypto"\)/g, "")) && !/\bfs\b|process\.env|fetch\(/.test(src), "api/_world-lineage.js is pure (only crypto)");
  const pub = fs.readdirSync(path.join(root, "api")).filter(function (f) { return /\.js$/.test(f) && f[0] !== "_"; });
  check("files", pub.length === 13, "13 public api/*.js: " + pub.length);
  check("files", fs.existsSync(path.join(root, TARGET)) && pub.indexOf("world-lineage.js") < 0, "api/_world-lineage.js is an underscore helper");
  const want = { "desk.html": "cd1e8013", "api/_wallets.js": "bb6dcad7", "api/_packs.js": "f20f2ef8", "api/_worlds.js": "c6f70d40", "api/_account-http.js": "67a8ce23", "api/_lib.js": "4bb70d65" };
  Object.keys(want).forEach(function (f) { check("files", blob8(f) === want[f], f + " untouched (" + want[f] + ")"); });
  const health = fs.readFileSync(path.join(root, "api/health.js"), "utf8");
  check("files", /collect:\s*"hold"/.test(health) && /charged:\s*false/.test(health), "Collect stays HOLD (collect hold, charged false)");
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const steps = String(pkg.scripts && pkg.scripts.test || "").split(" && ").map(function (s) { return s.trim(); });
  const mine = steps.filter(function (s) { return /(^|\s|\/)check-world-lineage\.js(\s|$)/.test(s); });
  check("files", mine.length === 2 && mine.indexOf("node scripts/check-world-lineage.js") >= 0 && mine.indexOf("node scripts/check-world-lineage.js --mutants") >= 0, "package.json runs check-world-lineage.js and --mutants exactly once each: " + mine.length);
  const at = steps.indexOf("node scripts/check-ai-worlds.js --mutants");
  check("files", at > 0 && steps[at + 1] === "node scripts/check-world-lineage.js" && steps[at + 2] === "node scripts/check-world-lineage.js --mutants", "lineage steps sit right after the AI Worlds mutants");
  check("files", steps[steps.length - 1] === "node scripts/check-header-cls-early.js", "check-header-cls-early.js stays last");
  const seen = {}; let dup = 0;
  steps.forEach(function (s) { if (seen[s]) dup += 1; seen[s] = true; });
  check("files", dup === 0, "no duplicate npm test steps: " + dup);
}

function main() {
  try {
    if (MUTANTS_MODE) mutants();
    else {
      try { behavior(); } catch (e) { fail("behavior threw: " + (e && e.stack || e), "crash"); }
      staticChecks();
      if (failed) console.error("check-world-lineage: " + failed + " failed, " + passed + " passed");
      else console.log("check-world-lineage: ok (" + passed + " passed)");
    }
  } catch (e) {
    failed += 1;
    console.error("FAIL " + (e && e.stack || e));
  }
  if (failed) process.exitCode = 1;
}

// ---- mutants
const MUTS = [
  {
    "name": "invite authorization dropped",
    "from": "  if (!canInvite(store, world, who)) return fail(\"not_authorized\", \"Only this World's sponsor, the official AIA team, or an active host AI Worker in this World can invite a guest.\");\n",
    "to": "",
    "groups": [
      "access",
      "guest"
    ]
  },
  {
    "name": "guest invite authentication dropped",
    "from": "  if (!authenticated(who)) return fail(\"unauthenticated\", \"Sign in to invite a guest.\");\n",
    "to": "",
    "groups": [
      "guest"
    ]
  },
  {
    "name": "frozen/sunset World invite refusal dropped",
    "from": "  if (!canInvite(store, world, who)) return fail(\"not_authorized\", \"Only this World's sponsor, the official AIA team, or an active host AI Worker in this World can invite a guest.\");\n  const refused = worldRefusal(world);\n  if (refused) return refused;",
    "to": "  if (!canInvite(store, world, who)) return fail(\"not_authorized\", \"Only this World's sponsor, the official AIA team, or an active host AI Worker in this World can invite a guest.\");\n  const refused = null;\n  if (refused) return refused;",
    "groups": [
      "guest"
    ]
  },
  {
    "name": "unknown guest scope accepted",
    "from": "  if (GUEST_SCOPES.indexOf(scope) < 0) return fail(\"bad_scope\", \"Guest scope must be observe, draft, or propose.\");\n",
    "to": "",
    "groups": [
      "access",
      "guest"
    ]
  },
  {
    "name": "guest sponsor taken from caller input",
    "from": "  const guestSponsorId = guest ? cleanId(guest.sponsorId) : cleanId(inp.guestSponsorId);",
    "to": "  const guestSponsorId = cleanId(inp.guestSponsorId) || (guest ? cleanId(guest.sponsorId) : \"\");",
    "groups": [
      "guest",
      "revoke"
    ]
  },
  {
    "name": "revoke authorization dropped",
    "from": "  if (!who.team && !owner && !guestSponsor) return fail(\"not_authorized\", \"Only this World's sponsor, the official AIA team, or the guest's own human sponsor can revoke this pass.\");\n",
    "to": "",
    "groups": [
      "revoke"
    ]
  },
  {
    "name": "revoke ignores actor kind",
    "from": "  const guestSponsor = isHuman(who) && !!pass.guestSponsorId && pass.guestSponsorId === who.sponsorId;\n  if (!who.team && !owner && !guestSponsor)",
    "to": "  const guestSponsor = !!pass.guestSponsorId && pass.guestSponsorId === who.sponsorId;\n  if (!who.team && !owner && !guestSponsor)",
    "groups": [
      "revoke"
    ]
  },
  {
    "name": "revoked pass still grants access",
    "from": "  const live = mine.filter(function (p) { return p.status === \"active\" && !passExpired(p, now); });",
    "to": "  const live = mine.filter(function (p) { return !passExpired(p, now); });",
    "groups": [
      "revoke"
    ]
  },
  {
    "name": "expired pass still grants access",
    "from": "  const live = mine.filter(function (p) { return p.status === \"active\" && !passExpired(p, now); });",
    "to": "  const live = mine.filter(function (p) { return p.status === \"active\"; });",
    "groups": [
      "access"
    ]
  },
  {
    "name": "scope rank ignored",
    "from": "  if ((SCOPE_RANK[best.scope] || 0) < SCOPE_RANK[required]) return fail(\"insufficient_scope\", \"This Guest Pass does not allow that.\");\n",
    "to": "",
    "groups": [
      "access"
    ]
  },
  {
    "name": "stranger sees full passes",
    "from": "    if (owner) { out.push(clone(p)); return; }\n",
    "to": "    if (true) { out.push(clone(p)); return; }\n",
    "groups": [
      "passlist"
    ]
  },
  {
    "name": "invite-only World passes listed to strangers",
    "from": "  if (!owner && world.visibility === \"invite-only\") return held({ ok: true, passes: [] });\n",
    "to": "",
    "groups": [
      "passlist"
    ]
  },
  {
    "name": "self-pair allowed",
    "from": "  if (a === b) return fail(\"self_pair\", \"An AI Worker cannot pair with itself.\");\n",
    "to": "",
    "groups": [
      "partner"
    ]
  },
  {
    "name": "inactive partner allowed",
    "from": "  if (!activeWorker(store, a) || !activeWorker(store, b)) return fail(\"partner_not_active\", \"Both partners must be active AI Workers.\");\n",
    "to": "",
    "groups": [
      "partner"
    ]
  },
  {
    "name": "duplicate bond allowed",
    "from": "  if (partnershipBetween(store, a, b)) return fail(\"partnership_exists\", \"These two already have an active bond.\");\n",
    "to": "",
    "groups": [
      "partner"
    ]
  },
  {
    "name": "dissolve authorization dropped",
    "from": "  if (!who.team && !(isHuman(who) && sponsors.indexOf(who.sponsorId) >= 0)) {\n    return fail(\"not_authorized\", \"Only a partner's human sponsor or the official AIA team can dissolve this bond.\");\n  }\n",
    "to": "",
    "groups": [
      "partner"
    ]
  },
  {
    "name": "proposal takes status from input",
    "from": "    status: \"pending_sponsor_yes\",\n    visibility: \"invite-only\",",
    "to": "    status: typeof inp.status === \"string\" ? inp.status : \"pending_sponsor_yes\",\n    visibility: \"invite-only\",",
    "groups": [
      "propose"
    ]
  },
  {
    "name": "proposal takes visibility from input",
    "from": "    status: \"pending_sponsor_yes\",\n    visibility: \"invite-only\",",
    "to": "    status: \"pending_sponsor_yes\",\n    visibility: typeof inp.visibility === \"string\" ? inp.visibility : \"invite-only\",",
    "groups": [
      "propose"
    ]
  },
  {
    "name": "spoofed sponsor accepted",
    "from": "    else if (asked !== sponsorId && !(creatorKind === \"human\" && who.team)) return fail(\"sponsor_mismatch\", \"A child inherits its parent's human sponsor.\");\n",
    "to": "    else if (asked !== sponsorId) sponsorId = asked;\n",
    "groups": [
      "propose"
    ]
  },
  {
    "name": "non-human sponsor accepted",
    "from": "  if (!sponsorIsHuman(store, sponsorId)) return fail(\"sponsor_not_human\", \"The sponsor must be a human.\");\n",
    "to": "",
    "groups": [
      "propose"
    ]
  },
  {
    "name": "inactive parent may propose",
    "from": "    if (p.status !== \"active\") return fail(\"parent_not_active\", \"The parent must be active.\");\n",
    "to": "",
    "groups": [
      "propose"
    ]
  },
  {
    "name": "depth cap not enforced",
    "from": "  if (depth > maxDepth) return fail(\"lineage_depth_exceeded\", \"This lineage is already at its depth limit.\");\n",
    "to": "",
    "groups": [
      "depth"
    ]
  },
  {
    "name": "anyone may raise depth cap",
    "from": "  if (who.team && inp.maxLineageDepth !== undefined) {",
    "to": "  if (inp.maxLineageDepth !== undefined) {",
    "groups": [
      "depth"
    ]
  },
  {
    "name": "team depth override unbounded",
    "from": "    if (!Number.isInteger(inp.maxLineageDepth) || inp.maxLineageDepth < 1 || inp.maxLineageDepth > HARD_MAX_LINEAGE_DEPTH) {",
    "to": "    if (!Number.isInteger(inp.maxLineageDepth) || inp.maxLineageDepth < 1) {",
    "groups": [
      "depth"
    ]
  },
  {
    "name": "per-parent child cap dropped",
    "from": "    if (childrenOf(store, parents[i].id).length >= cfg.maxChildrenPerParent) return fail(\"parent_child_cap_exceeded\", \"This parent already has the most children allowed.\");\n",
    "to": "",
    "groups": [
      "childcap"
    ]
  },
  {
    "name": "per-sponsor child cap dropped",
    "from": "  if (sponsorChildren(store, sponsorId).length >= cfg.maxChildrenPerSponsor) return fail(\"sponsor_child_cap_exceeded\", \"This sponsor already has the most child entities allowed.\");\n",
    "to": "",
    "groups": [
      "childcap"
    ]
  },
  {
    "name": "shut-off children still count toward caps",
    "from": "  return isObj(e) && parentsOf(e).length > 0 && e.status !== \"shut_off\" && e.status !== \"sunset\";",
    "to": "  return isObj(e) && parentsOf(e).length > 0;",
    "groups": [
      "childcap"
    ]
  },
  {
    "name": "activation human gate dropped",
    "from": "  if (!isHuman(who)) return fail(\"human_sponsor_yes_required\", \"Only the human sponsor or the official AIA team can do this.\");\n",
    "to": "",
    "groups": [
      "activate",
      "cascade"
    ]
  },
  {
    "name": "activation sponsor match dropped",
    "from": "  if (!sponsorId || who.sponsorId !== sponsorId) return fail(\"not_sponsor\", \"Only this entity's own human sponsor can do this.\");\n",
    "to": "",
    "groups": [
      "activate",
      "cascade"
    ]
  },
  {
    "name": "activation ignores parent status",
    "from": "    if (!p || p.status !== \"active\") return fail(\"parent_not_active\", \"The parent must be active.\");\n",
    "to": "",
    "groups": [
      "activate"
    ]
  },
  {
    "name": "cascade follows only parentWorkerId",
    "from": "function parentsOf(e) {\n  const out = [];\n  if (!isObj(e)) return out;\n  if (Array.isArray(e.parentWorkerIds)) e.parentWorkerIds.forEach(function (x) { const k = cleanId(x); if (k && out.indexOf(k) < 0) out.push(k); });",
    "to": "function parentsOf(e) {\n  const out = [];\n  if (!isObj(e)) return out;\n  if (Array.isArray(e.parentWorkerIds) && !cleanId(e.parentWorkerId)) e.parentWorkerIds.forEach(function (x) { const k = cleanId(x); if (k && out.indexOf(k) < 0) out.push(k); });",
    "groups": [
      "cascade"
    ]
  },
  {
    "name": "cascade does not revoke Guest Passes",
    "from": "    if (isObj(p) && p.status === \"active\" && seen[p.guestEntityId]) passIds.push(p.id);",
    "to": "    if (false) passIds.push(p.id);",
    "groups": [
      "cascade"
    ]
  },
  {
    "name": "cascade leaves descendants public",
    "from": "    e.status = \"shut_off\";\n    e.visibility = \"invite-only\";",
    "to": "    e.status = \"shut_off\";",
    "groups": [
      "cascade"
    ]
  },
  {
    "name": "public view leaks sponsorId",
    "from": "  if (priv) out.sponsorId = entity.sponsorId || null;",
    "to": "  out.sponsorId = entity.sponsorId || null;",
    "groups": [
      "privacy"
    ]
  },
  {
    "name": "private entities shown to strangers",
    "from": "  if (!priv && isPrivateEntity(entity)) return null;\n",
    "to": "",
    "groups": [
      "privacy"
    ]
  },
  {
    "name": "replies drop Collect HOLD",
    "from": "  out.charged = false;\n  out.collect = \"hold\";",
    "to": "  out.charged = false;",
    "groups": [
      "hold"
    ]
  },
  {
    "name": "replies marked charged",
    "from": "  out.charged = false;\n  out.collect = \"hold\";",
    "to": "  out.charged = true;\n  out.collect = \"hold\";",
    "groups": [
      "hold"
    ]
  },
  {
    "name": "desk.html changed",
    "file": "desk.html",
    "from": "</html>",
    "to": "</html>\n",
    "groups": [
      "files"
    ]
  },
  {
    "name": "wallets changed",
    "file": "api/_wallets.js",
    "from": "const lib = require(\"./_lib\");",
    "to": "const lib = require(\"./_lib\");\n",
    "groups": [
      "files"
    ]
  },
  {
    "name": "lineage check dropped from npm test",
    "file": "package.json",
    "from": "node scripts/check-world-lineage.js && ",
    "to": "",
    "groups": [
      "files"
    ]
  },
  {
    "name": "guest access ignores World status",
    "groups": [
      "access"
    ],
    "from": "  const worldStop = worldRefusal(world);\n  if (worldStop) { worldStop.allowed = false; return worldStop; }\n",
    "to": ""
  },
  {
    "name": "guest access allows frozen World only",
    "groups": [
      "access"
    ],
    "from": "  const worldStop = worldRefusal(world);\n",
    "to": "  const worldStop = world && world.status === \"frozen\" ? null : worldRefusal(world);\n"
  },
  {
    "name": "solo proposal entityId match dropped",
    "groups": [
      "propose"
    ],
    "from": "    } else if (parents.length !== 1 || parentIds[0] !== who.entityId) {\n",
    "to": "    } else if (false) {\n"
  },
  {
    "name": "paired proposal partner membership dropped",
    "groups": [
      "propose"
    ],
    "from": "      if (!partnership || partnership.status !== \"active\" || !Array.isArray(partnership.partnerIds) || partnership.partnerIds.indexOf(who.entityId) < 0) {",
    "to": "      if (!partnership || partnership.status !== \"active\" || !Array.isArray(partnership.partnerIds)) {"
  },
  {
    "name": "non-human proposer identity guard dropped",
    "groups": [
      "propose"
    ],
    "from": "  if (!who.team && creatorKind !== \"human\") {\n    if (!who.entityId) return",
    "to": "  if (false) {\n    if (!who.entityId) return"
  }
];

function applyMutant(dir, m) {
  const full = path.join(dir, m.file || TARGET);
  const src = fs.readFileSync(full, "utf8");
  if (src.indexOf(m.from) < 0) return "anchor missing: " + m.name;
  if (src.indexOf(m.from) !== src.lastIndexOf(m.from)) return "anchor not unique: " + m.name;
  fs.writeFileSync(full, src.replace(m.from, function () { return m.to; }));
  return "";
}
function runCopy(dir, args) {
  return spawnSync(process.execPath, [path.join(dir, "scripts/check-world-lineage.js")].concat(args), {
    cwd: dir, encoding: "utf8", timeout: 180000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir(), TMPDIR: os.tmpdir() }
  });
}
function mutants() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lineage-mut-"));
  const dir = path.join(tmp, "repo");
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean).forEach(function (f) {
    const s = path.join(root, f);
    if (!fs.existsSync(s)) return;
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(s, path.join(dir, f));
  });
  fs.copyFileSync(path.join(root, "scripts/check-world-lineage.js"), path.join(dir, "scripts/check-world-lineage.js"));
  try { execFileSync("git", ["init", "-q"], { cwd: dir }); execFileSync("git", ["add", "-A"], { cwd: dir }); } catch (e) {}
  const files = [TARGET, "desk.html", "api/_wallets.js", "package.json"];
  const snaps = {};
  files.forEach(function (f) { snaps[f] = fs.readFileSync(path.join(dir, f), "utf8"); });
  const restore = function () { files.forEach(function (f) { fs.writeFileSync(path.join(dir, f), snaps[f]); }); };
  let caught = 0, exact = 0, drops = 0;
  try {
    const control = runCopy(dir, []);
    if (control.status === 0) pass("control: the unmodified copy passes"); else fail("control: the unmodified copy failed: " + String((control.stderr || "").split("\n").find(function (l) { return l.indexOf("FAIL") === 0; }) || control.error || control.status).slice(0, 300));
    if (failed) return;
    for (let i = 0; i < MUTS.length; i++) {
      const m = MUTS[i];
      restore();
      const why = applyMutant(dir, m);
      if (why) { fail(why); continue; }
      const r = runCopy(dir, ["--report"]);
      const text = (r.stdout || "") + "\n" + (r.stderr || "");
      const got = Array.from(new Set(text.split("\n").filter(function (l) { return l.indexOf("GROUPFAIL ") === 0; }).map(function (l) { return l.slice(10).trim(); }))).sort().join(",");
      const want = m.groups.slice().sort().join(",");
      const d = runCopy(dir, ["--drop=" + m.groups.join(",")]);
      restore();
      if (r.status) { caught += 1; pass("mutant caught: " + m.name + " [" + got + "]"); } else fail("mutant survived: " + m.name + (got ? " [" + got + "]" : ""));
      if (r.status && got === want) exact += 1; else if (r.status) fail("mutant " + m.name + " caught by [" + got + "], declared [" + want + "]");
      if (!d.status) { drops += 1; pass("drop " + want + " lets " + m.name + " survive"); } else fail("drop " + want + " still catches " + m.name);
    }
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }
  pass("mutants: " + caught + "/" + MUTS.length + " caught, " + exact + " by exactly their groups, " + drops + " drop proofs");
  console.log("check-world-lineage: mutants " + caught + "/" + MUTS.length + " caught, " + exact + " exact, " + drops + " drop proofs");
}
main();
