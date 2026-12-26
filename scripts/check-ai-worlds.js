#!/usr/bin/env node
"use strict";
require("./_env-guard");
// ABL-18 Slice AW1a: AI Worlds core + portable .aiapack World Rulebook (api/_worlds.js).
//   create    server id wld_..., owner from actor only, forged id/owner/status/lineage ignored, create audit
//   caps      name/laws/tone/outputs/turnCap/rateCap/visibility validation, clipping and bounds,
//             MAX_WORLDS_PER_SPONSOR per sponsor
//   update    owner/team only; only rulebook fields change; update audit
//   fork      new World, lineage forkedFrom + rootWorldId across hops, source never mutated,
//             frozen source may be forked, sunset source refused, sponsor cap applies
//   freeze    active -> frozen; edits refused (world_frozen); reads and audit intact
//   sunset    active/frozen -> sunset; edits and forks refused (world_sunset); audit + lineage kept
//   audit     audit log bounded by MAX_AUDIT_ENTRIES
//   public    publicWorld leaks no sponsor id, email, key or secret
//   export    .aiapack kind "world" version 1, only rulebook fields, no ids/owner/audit/lineage
//   import    kind/version strict, malformed refused, spoofed id/owner/status/audit/lineage ignored,
//             fresh server-owned active World with an import audit entry
//   words     api/_worlds.js has no money / finance / securities words
//   files     13 public api/*.js, desk.html / _wallets untouched, Collect HOLD, package.json wiring
// Usage: node scripts/check-ai-worlds.js
//        node scripts/check-ai-worlds.js --mutants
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
const TARGET = "api/_worlds.js";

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
const code = (r) => (r && r.ok === false ? r.code : "ok");

function blob8(rel) {
  const h = crypto.createHash("sha1");
  const b = fs.readFileSync(path.join(root, rel));
  h.update("blob " + b.length + "\0"); h.update(b);
  return h.digest("hex").slice(0, 8);
}

function behavior() {
  let W;
  try { W = require(path.join(root, TARGET)); }
  catch (e) { check("create", false, "api/_worlds.js loads: " + (e && e.message)); return; }

  const SPA = "sp_alpha_secret_7f3a";
  const SPB = "sp_bravo_secret_91c2";
  const SPC = "sp_charlie_secret_55d0";
  const A = { sponsorId: SPA };
  const B = { sponsorId: SPB };
  const C = { sponsorId: SPC };
  const secrets = [SPA, SPB, SPC];
  const leaks = function (v) { const t = J(v) || ""; return secrets.some(function (s) { return t.indexOf(s) >= 0; }) || /ownerSponsorId|actorSponsorId|@|secret|keyHash|password/i.test(t); };

  // ---- create
  const mem = {};
  check("create", Array.isArray(W.ensureWorldsStore(mem)) && Array.isArray(mem.worlds), "ensureWorldsStore creates mem.worlds");
  const c1 = W.createWorld(mem, {
    name: "  Brainstorm Studio  ", laws: ["  Be kind  ", "", "Cite sources"], tone: " playful ",
    allowedOutputs: ["skins", "packs", "skins"], turnCap: 30, rateCap: 90, visibility: "observable",
    id: "wld_ffffffffffffffffffffffff", ownerSponsorId: SPB, createdByWorkerId: "wk_forged",
    status: "sunset", lineage: { forkedFrom: "wld_forged", rootWorldId: "wld_forged" },
    audit: [{ action: "forged" }], createdAt: "1999-01-01T00:00:00.000Z"
  }, { sponsorId: SPA, workerId: "wk_maker_1" });
  const w1 = c1 && c1.world;
  check("create", c1 && c1.ok === true && !!w1, "createWorld succeeds: " + J(c1).slice(0, 200));
  if (!w1) return;
  check("create", typeof w1.id === "string" && /^wld_[0-9a-f]{24}$/.test(w1.id), "server id is wld_ + 24 hex: " + w1.id);
  check("create", w1.ownerSponsorId === SPA, "owner comes from the actor, not input: " + w1.ownerSponsorId);
  check("create", w1.status === "active", "status is active, forged status ignored: " + w1.status);
  check("create", w1.lineage && w1.lineage.forkedFrom === null && w1.lineage.rootWorldId === w1.id, "fresh lineage rootWorldId = id: " + J(w1.lineage));
  check("create", w1.createdByWorkerId === "wk_maker_1", "createdByWorkerId comes from the actor: " + w1.createdByWorkerId);
  check("create", w1.name === "Brainstorm Studio" && J(w1.laws) === J(["Be kind", "Cite sources"]) && w1.tone === "playful", "name/laws/tone trimmed, empty laws dropped");
  check("create", J(w1.allowedOutputs) === J(["skins", "packs"]) && w1.turnCap === 30 && w1.rateCap === 90 && w1.visibility === "observable", "outputs deduped, caps and visibility kept");
  check("create", Array.isArray(w1.audit) && w1.audit.length === 1 && w1.audit[0].action === "create" && w1.audit[0].actorSponsorId === SPA && w1.audit[0].actorWorkerId === "wk_maker_1", "audit starts with one create entry by the actor: " + J(w1.audit));
  check("create", typeof w1.createdAt === "string" && !isNaN(Date.parse(w1.createdAt)) && w1.createdAt !== "1999-01-01T00:00:00.000Z" && w1.updatedAt === w1.createdAt, "server timestamps");
  check("create", W.getWorld(mem, w1.id) === w1 && W.listWorlds(mem, { ownerSponsorId: SPA }).length === 1 && W.listWorlds(mem, { ownerSponsorId: SPB }).length === 0, "stored and listable by owner");
  const d1 = W.createWorld(mem, { name: "Defaults" }, A);
  check("create", d1.ok && J(d1.world.allowedOutputs) === J(["packs"]) && d1.world.visibility === "invite-only" && d1.world.turnCap === W.DEFAULT_TURN_CAP && d1.world.rateCap === W.DEFAULT_RATE_CAP && d1.world.createdByWorkerId === null && J(d1.world.laws) === "[]", "defaults: packs, invite-only, default caps");
  check("create", W.createWorld(mem, { name: "x" }, {}).ok === false && W.createWorld(mem, { name: "x", ownerSponsorId: SPA }, { ownerSponsorId: SPA }).ok === false, "no actor sponsor refused (input owner never used)");
  check("create", W.createWorld(mem, { name: "   " }, A).ok === false && W.createWorld(mem, {}, A).ok === false, "blank or missing name refused");
  const ids = new Set(mem.worlds.map(function (w) { return w.id; }));
  check("create", ids.size === mem.worlds.length, "ids are unique");

  // ---- caps
  const long = W.createWorld(mem, { name: "n".repeat(200), laws: ["l".repeat(600)].concat(Array.from({ length: 40 }, function (_, i) { return "law " + i; })), tone: "t".repeat(400), turnCap: 9999, rateCap: 0 }, A);
  check("caps", long.ok && long.world.name.length === W.MAX_NAME_LEN && long.world.tone.length === W.MAX_TONE_LEN, "name and tone clipped to caps");
  check("caps", long.ok && long.world.laws.length === W.MAX_LAWS && long.world.laws[0].length === W.MAX_LAW_LEN, "laws clipped to MAX_LAWS and MAX_LAW_LEN: " + (long.ok ? long.world.laws.length : code(long)));
  check("caps", long.ok && long.world.turnCap === W.MAX_TURN_CAP && long.world.rateCap === W.MIN_RATE_CAP, "turnCap/rateCap clamped into bounds: " + (long.ok ? long.world.turnCap + "/" + long.world.rateCap : code(long)));
  const low = W.createWorld(mem, { name: "low", turnCap: -5, rateCap: 10000 }, A);
  check("caps", low.ok && low.world.turnCap === W.MIN_TURN_CAP && low.world.rateCap === W.MAX_RATE_CAP, "lower/upper bounds clamped");
  check("caps", W.MAX_LAWS === 30 && W.MAX_LAW_LEN === 280 && W.MAX_NAME_LEN === 80 && W.MAX_TONE_LEN === 160 && W.MIN_TURN_CAP === 1 && W.MAX_TURN_CAP === 200 && W.DEFAULT_TURN_CAP === 24 && W.MIN_RATE_CAP === 1 && W.MAX_RATE_CAP === 500 && W.DEFAULT_RATE_CAP === 60 && W.MAX_AUDIT_ENTRIES === 100 && W.MAX_WORLDS_PER_SPONSOR === 20, "cap constants match the slice");
  check("caps", J(W.ALLOWED_OUTPUTS) === J(["packs", "skins", "prototypes", "research-notes", "child-ai-proposals"]) && J(W.ALLOWED_VISIBILITY) === J(["invite-only", "observable", "public"]), "allowlists match the plan");
  check("caps", W.createWorld(mem, { name: "bad", allowedOutputs: ["packs", "weapons"] }, A).ok === false, "unknown allowedOutputs refused");
  check("caps", W.createWorld(mem, { name: "bad", visibility: "everyone" }, A).ok === false, "unknown visibility refused");
  check("caps", W.createWorld(mem, { name: "bad", laws: "one law" }, A).ok === false && W.createWorld(mem, { name: "bad", laws: [1] }, A).ok === false, "non-list laws or non-text law refused");
  check("caps", W.createWorld(mem, { name: "bad", turnCap: "lots" }, A).ok === false && W.createWorld(mem, { name: "bad", rateCap: NaN }, A).ok === false, "non-number caps refused");
  const capMem = {};
  for (let i = 0; i < W.MAX_WORLDS_PER_SPONSOR; i++) W.createWorld(capMem, { name: "cap " + i }, C);
  const over = W.createWorld(capMem, { name: "one too many" }, C);
  check("caps", over.ok === false && over.code === "world_cap" && W.listWorlds(capMem, { ownerSponsorId: SPC }).length === W.MAX_WORLDS_PER_SPONSOR, "MAX_WORLDS_PER_SPONSOR enforced on create: " + code(over));
  check("caps", W.createWorld(capMem, { name: "other sponsor" }, A).ok === true, "cap is per sponsor");
  const overFork = W.forkWorld(capMem, W.listWorlds(capMem, { ownerSponsorId: SPA })[0].id, {}, C);
  check("caps", overFork.ok === false && overFork.code === "world_cap", "MAX_WORLDS_PER_SPONSOR enforced on fork: " + code(overFork));
  const overImp = W.importWorldRulebook(capMem, { kind: "world", version: 1, name: "imp" }, C);
  check("caps", overImp.ok === false && overImp.code === "world_cap", "MAX_WORLDS_PER_SPONSOR enforced on import: " + code(overImp));

  // ---- update
  const before = J(w1);
  const ub = W.updateWorldRulebook(mem, w1.id, { tone: "hijack" }, B);
  check("update", ub.ok === false && ub.code === "not_owner" && J(w1) === before, "another sponsor cannot update: " + code(ub));
  const u1 = W.updateWorldRulebook(mem, w1.id, {
    name: "Brainstorm Studio v2", laws: ["Be kind"], tone: "calm", allowedOutputs: ["research-notes"], turnCap: 12, rateCap: 20, visibility: "public",
    id: "wld_000000000000000000000000", ownerSponsorId: SPB, createdByWorkerId: "wk_forged", status: "sunset",
    lineage: { forkedFrom: "x", rootWorldId: "x" }, audit: [], createdAt: "1999-01-01T00:00:00.000Z"
  }, A);
  check("update", u1.ok && w1.name === "Brainstorm Studio v2" && J(w1.laws) === J(["Be kind"]) && w1.tone === "calm" && J(w1.allowedOutputs) === J(["research-notes"]) && w1.turnCap === 12 && w1.rateCap === 20 && w1.visibility === "public", "owner updates rulebook fields");
  check("update", w1.id === JSON.parse(before).id && w1.ownerSponsorId === SPA && w1.createdByWorkerId === "wk_maker_1" && w1.status === "active" && w1.lineage.forkedFrom === null && w1.lineage.rootWorldId === w1.id && w1.createdAt === JSON.parse(before).createdAt, "patch cannot change id/owner/worker/status/lineage/createdAt");
  check("update", w1.audit.length === 2 && w1.audit[0].action === "create" && w1.audit[1].action === "update" && w1.audit[1].actorSponsorId === SPA, "update appends an update audit entry: " + J(w1.audit.map(function (e) { return e.action; })));
  const ut = W.updateWorldRulebook(mem, w1.id, { tone: "team tone" }, { sponsorId: "sp_team", team: true });
  check("update", ut.ok && w1.tone === "team tone", "official team may update");
  const uBad = W.updateWorldRulebook(mem, w1.id, { visibility: "nope" }, A);
  check("update", uBad.ok === false && w1.visibility === "public", "invalid patch refused, World unchanged");
  check("update", W.updateWorldRulebook(mem, "wld_missing", { tone: "x" }, A).code === "world_not_found", "unknown World refused");
  const part = W.updateWorldRulebook(mem, w1.id, { tone: "only tone" }, A);
  check("update", part.ok && w1.name === "Brainstorm Studio v2" && w1.tone === "only tone", "partial patch keeps other fields");

  // ---- fork
  const srcSnap = J(w1);
  const f1 = W.forkWorld(mem, w1.id, { name: "Fork by B" }, B);
  const wf1 = f1 && f1.world;
  check("fork", f1.ok && wf1 && /^wld_[0-9a-f]{24}$/.test(wf1.id) && wf1.id !== w1.id, "fork creates a new World id");
  if (wf1) {
    check("fork", wf1.ownerSponsorId === SPB && wf1.status === "active" && wf1.name === "Fork by B", "fork owned by the forking actor, active, overrides applied");
    check("fork", wf1.tone === "only tone" && J(wf1.laws) === J(["Be kind"]) && wf1.visibility === "public" && wf1.turnCap === 12, "fork deep-copies the source rulebook");
    check("fork", wf1.lineage.forkedFrom === w1.id && wf1.lineage.rootWorldId === w1.id, "fork lineage: " + J(wf1.lineage));
    check("fork", wf1.audit.length === 1 && wf1.audit[0].action === "fork" && wf1.audit[0].sourceWorldId === w1.id && wf1.audit[0].actorSponsorId === SPB, "fork audit starts fresh with a fork entry: " + J(wf1.audit));
    wf1.laws.push("mutated copy");
    check("fork", J(w1) === srcSnap, "source World unchanged by fork (and by edits to the copy)");
    wf1.laws.pop();
    const f2 = W.forkWorld(mem, wf1.id, {}, C);
    check("fork", f2.ok && f2.world.lineage.forkedFrom === wf1.id && f2.world.lineage.rootWorldId === w1.id, "multi-hop fork keeps rootWorldId and records direct parent: " + (f2.ok ? J(f2.world.lineage) : code(f2)));
    check("fork", f2.ok && f2.world.ownerSponsorId === SPC, "second-hop fork owned by its actor");
  }
  check("fork", W.forkWorld(mem, "wld_missing", {}, A).code === "world_not_found", "fork of unknown World refused");
  check("fork", W.forkWorld(mem, w1.id, {}, {}).ok === false, "fork without actor sponsor refused");

  // ---- freeze
  const fz = W.createWorld(mem, { name: "Freeze me", laws: ["stay"] }, A).world;
  W.updateWorldRulebook(mem, fz.id, { tone: "t" }, A);
  const fzB = W.freezeWorld(mem, fz.id, B, "nope");
  check("freeze", fzB.ok === false && fzB.code === "not_owner" && fz.status === "active", "another sponsor cannot freeze");
  const fz1 = W.freezeWorld(mem, fz.id, A, "archive for review");
  check("freeze", fz1.ok && fz.status === "frozen", "owner freezes an active World: " + fz.status);
  const fzSnap = J(fz);
  const fzEdit = W.updateWorldRulebook(mem, fz.id, { name: "changed" }, A);
  check("freeze", fzEdit.ok === false && fzEdit.code === "world_frozen" && J(fz) === fzSnap, "frozen World refuses edits (world_frozen): " + code(fzEdit));
  const fzTeam = W.updateWorldRulebook(mem, fz.id, { name: "changed" }, { sponsorId: "sp_team", team: true });
  check("freeze", fzTeam.ok === false && fzTeam.code === "world_frozen", "frozen World refuses team edits too");
  check("freeze", W.getWorld(mem, fz.id) === fz && fz.laws[0] === "stay" && fz.audit.length === 3 && J(fz.audit.map(function (e) { return e.action; })) === J(["create", "update", "freeze"]) && fz.audit[2].note === "archive for review", "frozen reads and full audit history intact: " + J(fz.audit.map(function (e) { return e.action; })));
  check("freeze", W.freezeWorld(mem, fz.id, A).ok === false && fz.status === "frozen", "freezing twice refused");
  const fzFork = W.forkWorld(mem, fz.id, {}, A);
  check("fork", fzFork.ok === true && fzFork.world.lineage.forkedFrom === fz.id && fz.status === "frozen", "frozen archive can be forked, source stays frozen: " + code(fzFork));

  // ---- fork visibility gate (cross-sponsor forks only for public Worlds)
  const gate = {};
  const mk = function (vis, owner) { return W.createWorld(gate, { name: vis + " src", laws: ["private law " + vis], visibility: vis }, owner || A).world; };
  const gInv = mk("invite-only");
  const gObs = mk("observable");
  const gPub = mk("public");
  const refusedFork = function (src, actor, label) {
    const snap = J(src); const n = gate.worlds.length;
    const r = W.forkWorld(gate, src.id, {}, actor);
    check("forkgate", r.ok === false && r.code === "world_not_forkable" && gate.worlds.length === n && J(src) === snap && J(r).indexOf("private law") < 0, label + " refused unchanged: " + code(r));
  };
  const okFork = function (src, actor, owner, label) {
    const snap = J(src);
    const r = W.forkWorld(gate, src.id, {}, actor);
    check("forkgate", r.ok === true && r.world.ownerSponsorId === owner && r.world.lineage.forkedFrom === src.id && J(src) === snap, label + " succeeds: " + code(r));
  };
  refusedFork(gInv, B, "cross-sponsor fork of active invite-only World");
  refusedFork(gObs, B, "cross-sponsor fork of active observable World");
  refusedFork(gInv, { sponsorId: SPB, team: false }, "cross-sponsor fork with team false");
  refusedFork(gInv, { sponsorId: SPB, team: "true" }, "cross-sponsor fork with non-boolean team");
  okFork(gPub, B, SPB, "cross-sponsor fork of active public World");
  okFork(gInv, A, SPA, "owner fork of own invite-only World");
  okFork(gObs, A, SPA, "owner fork of own observable World");
  okFork(gInv, { sponsorId: SPC, team: true }, SPC, "team fork of invite-only World");
  okFork(gObs, { sponsorId: SPC, team: true }, SPC, "team fork of observable World");
  W.freezeWorld(gate, gInv.id, A);
  W.freezeWorld(gate, gObs.id, A);
  W.freezeWorld(gate, gPub.id, A);
  check("forkgate", gInv.status === "frozen" && gObs.status === "frozen" && gPub.status === "frozen", "gate sources frozen");
  refusedFork(gInv, B, "cross-sponsor fork of frozen invite-only World");
  refusedFork(gObs, B, "cross-sponsor fork of frozen observable World");
  okFork(gPub, B, SPB, "cross-sponsor fork of frozen public World");
  okFork(gInv, A, SPA, "owner fork of own frozen invite-only World");
  okFork(gObs, { sponsorId: SPC, team: true }, SPC, "team fork of frozen observable World");
  // lineage leak chain: owner forks own private World and makes the copy public; a stranger cannot use the copy's forkedFrom to reach the private parent
  const chainCopy = W.forkWorld(gate, gInv.id, { visibility: "public" }, A);
  check("forkgate", chainCopy.ok && chainCopy.world.visibility === "public", "owner makes a public copy of own invite-only World");
  if (chainCopy.ok) refusedFork(W.getWorld(gate, chainCopy.world.lineage.forkedFrom), C, "stranger fork of private parent via public copy lineage");
  W.sunsetWorld(gate, gPub.id, A);
  const sunPub = W.forkWorld(gate, gPub.id, {}, B);
  check("forkgate", sunPub.ok === false && sunPub.code === "world_sunset", "sunset public World still refuses forks: " + code(sunPub));

  // ---- sunset
  const sn = W.createWorld(mem, { name: "Sunset me" }, A).world;
  check("sunset", W.sunsetWorld(mem, sn.id, B).code === "not_owner" && sn.status === "active", "another sponsor cannot sunset");
  const sn1 = W.sunsetWorld(mem, sn.id, A, "done");
  check("sunset", sn1.ok && sn.status === "sunset", "owner sunsets an active World");
  const snSnap = J(sn);
  const snEdit = W.updateWorldRulebook(mem, sn.id, { name: "changed" }, A);
  check("sunset", snEdit.ok === false && snEdit.code === "world_sunset" && J(sn) === snSnap, "sunset World refuses edits (world_sunset): " + code(snEdit));
  const snFork = W.forkWorld(mem, sn.id, {}, B);
  check("sunset", snFork.ok === false && snFork.code === "world_sunset", "sunset World refuses forks (world_sunset): " + code(snFork));
  check("sunset", W.freezeWorld(mem, sn.id, A).ok === false && W.sunsetWorld(mem, sn.id, A).ok === false && sn.status === "sunset", "sunset World refuses freeze and re-sunset");
  check("sunset", W.getWorld(mem, sn.id) === sn && sn.audit.length === 2 && sn.audit[1].action === "sunset" && sn.lineage.rootWorldId === sn.id, "sunset keeps audit trail and lineage");
  const sn2 = W.sunsetWorld(mem, fz.id, A, "retire archive");
  check("sunset", sn2.ok && fz.status === "sunset" && J(fz.audit.map(function (e) { return e.action; })) === J(["create", "update", "freeze", "sunset"]), "frozen World can be sunset, audit kept: " + J(fz.audit.map(function (e) { return e.action; })));
  check("sunset", W.listWorlds(mem).length === mem.worlds.length && !!W.getWorld(mem, sn.id), "sunset never deletes the World");

  // ---- audit bound
  const au = W.createWorld(mem, { name: "Audit bound" }, A).world;
  for (let i = 0; i < W.MAX_AUDIT_ENTRIES + 25; i++) W.updateWorldRulebook(mem, au.id, { tone: "t" + i }, A);
  check("audit", au.audit.length === W.MAX_AUDIT_ENTRIES && au.audit[au.audit.length - 1].action === "update", "audit bounded by MAX_AUDIT_ENTRIES: " + au.audit.length);

  // ---- public
  const pub = W.publicWorld(w1);
  check("public", pub && !leaks(pub) && pub.id === w1.id && pub.name === w1.name && J(pub.lineage) === J(w1.lineage), "publicWorld leaks no sponsor id/email/secret: " + J(pub).slice(0, 200));
  check("public", pub && !("audit" in pub) && !("ownerSponsorId" in pub), "publicWorld omits audit and owner");
  check("public", !leaks(W.publicWorld(wf1)) && !leaks(W.publicWorld(fz)), "publicWorld of forks and sunset Worlds leaks nothing");
  if (pub && pub.laws) { const n = w1.laws.length; pub.laws.push("x"); check("public", w1.laws.length === n, "publicWorld returns copies"); }

  // ---- export
  const ex = W.exportWorldRulebook(w1);
  check("export", ex && ex.kind === "world" && ex.version === 1 && W.RULEBOOK_KIND === "world" && W.RULEBOOK_VERSION === 1, "export kind world version 1");
  check("export", ex && J(Object.keys(ex).sort()) === J(["allowedOutputs", "kind", "laws", "name", "rateCap", "tone", "turnCap", "version", "visibility"]), "export has only rulebook fields: " + (ex ? Object.keys(ex).join(",") : "null"));
  check("export", ex && !leaks(ex) && J(ex).indexOf(w1.id) < 0, "export leaks no sponsor id, World id or secret");
  check("export", ex && ex.name === w1.name && J(ex.laws) === J(w1.laws) && ex.tone === w1.tone && ex.visibility === w1.visibility, "export carries the rulebook");
  if (ex) { ex.laws.push("zz"); check("export", w1.laws.indexOf("zz") < 0, "export returns copies"); }

  // ---- import
  const forged = {
    kind: "world", version: 1, name: "Imported World", laws: ["Share drafts"], tone: "warm", allowedOutputs: ["prototypes"], turnCap: 10, rateCap: 15, visibility: "public",
    id: "wld_aaaaaaaaaaaaaaaaaaaaaaaa", ownerSponsorId: SPA, createdByWorkerId: "wk_forged", status: "sunset",
    lineage: { forkedFrom: "wld_bbbbbbbbbbbbbbbbbbbbbbbb", rootWorldId: "wld_bbbbbbbbbbbbbbbbbbbbbbbb" },
    audit: [{ at: "1999-01-01T00:00:00.000Z", action: "create", actorSponsorId: SPA }],
    createdAt: "1999-01-01T00:00:00.000Z", updatedAt: "1999-01-01T00:00:00.000Z", secret: "leak"
  };
  const im = W.importWorldRulebook(mem, J(forged), B);
  const wi = im && im.world;
  check("import", im.ok && wi && wi.name === "Imported World" && J(wi.laws) === J(["Share drafts"]) && wi.visibility === "public" && wi.turnCap === 10, "import from a JSON string creates the rulebook: " + code(im));
  if (wi) {
    check("import", /^wld_[0-9a-f]{24}$/.test(wi.id) && wi.id !== forged.id, "import ignores spoofed id: " + wi.id);
    check("import", wi.ownerSponsorId === SPB && wi.createdByWorkerId === null, "import owner is the actor, spoofed owner/worker ignored");
    check("import", wi.status === "active", "import ignores spoofed status: " + wi.status);
    check("import", wi.lineage.forkedFrom === null && wi.lineage.rootWorldId === wi.id, "import ignores spoofed lineage: " + J(wi.lineage));
    check("import", wi.audit.length === 1 && wi.audit[0].action === "import" && wi.audit[0].actorSponsorId === SPB, "import audit is one fresh import entry: " + J(wi.audit));
    check("import", wi.createdAt !== forged.createdAt && !("secret" in wi), "import ignores spoofed times and unknown fields");
  }
  const im2 = W.importWorldRulebook(mem, Object.assign({}, forged, { name: "Imported object" }), C);
  check("import", im2.ok && im2.world.ownerSponsorId === SPC && im2.world.name === "Imported object", "import accepts a plain object");
  const n0 = mem.worlds.length;
  check("import", W.importWorldRulebook(mem, Object.assign({}, forged, { kind: "pack" }), B).code === "bad_kind", "wrong kind refused");
  check("import", W.importWorldRulebook(mem, Object.assign({}, forged, { version: 2 }), B).code === "bad_version" && W.importWorldRulebook(mem, Object.assign({}, forged, { version: "1" }), B).ok === false, "wrong version refused");
  check("import", W.importWorldRulebook(mem, "{not json", B).code === "bad_rulebook" && W.importWorldRulebook(mem, [forged], B).ok === false && W.importWorldRulebook(mem, null, B).ok === false, "malformed rulebook refused");
  check("import", W.importWorldRulebook(mem, Object.assign({}, forged, { allowedOutputs: ["nope"] }), B).ok === false && W.importWorldRulebook(mem, Object.assign({}, forged, { name: "" }), B).ok === false, "invalid rulebook fields refused");
  check("import", W.importWorldRulebook(mem, forged, {}).ok === false, "import without actor sponsor refused");
  check("import", mem.worlds.length === n0, "refused imports store nothing");
  const imClip = W.importWorldRulebook(mem, { kind: "world", version: 1, name: "clip", laws: Array.from({ length: 50 }, function (_, i) { return "L" + i; }), turnCap: 5000 }, B);
  check("import", imClip.ok && imClip.world.laws.length === W.MAX_LAWS && imClip.world.turnCap === W.MAX_TURN_CAP, "import clips and clamps");
  const rt = W.importWorldRulebook(mem, J(W.exportWorldRulebook(w1)), B);
  check("import", rt.ok && rt.world.name === w1.name && J(rt.world.laws) === J(w1.laws) && rt.world.tone === w1.tone, "export -> import round trip keeps the rulebook");
}

// ---- ABL-18 Slice AW1b: AI Worlds route (POST/GET /api/account) + persisted mem.worlds ----
//   route     world actions and GET ?worlds=1 are served on the existing /api/account door (api/auth.js ->
//             api/_account-http.js); 13 public api/*.js; every reply carries Collect HOLD
//   auth      writes need a signed-in human sponsor or the official AIA team on a session its own password
//             sign-in proved; anonymous 401, desk-code / unproven 403, ai / si accounts 403; nothing written
//   read      public list / get / export: only public + observable, non-sunset Worlds; invite-only and sunset
//             only for owner or team; no ownerSponsorId, sponsor ids, audit of others, or private lineage ids
//   forkgate  non-owner forks only public Worlds (invite-only / observable -> world_not_forkable); owner and
//             team may fork their invite-only / observable; sunset refused for everyone
//   manage    only owner or team updates, freezes, sunsets; frozen refuses edits; sunset keeps audit + lineage
//   pack      .aiapack export kind "world" + Collect HOLD; import kind strict, spoofed metadata ignored,
//             collect other than hold / charged true refused
//   persist   mem.worlds is saved to the store file and read back by a fresh process
function mockRes() {
  return { headers: {}, statusCode: 200, body: null, raw: null, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; this.raw = JSON.stringify(b); return this; }, send(b) { this.raw = b; this.body = b; return this; }, end() { return this; } };
}
async function routeChecks() {
  const store = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "aia-aw1b-")), "store.json");
  process.env.AIA_STORE_PATH = store;
  process.env.AIA_UPLOAD_DIR = path.join(os.tmpdir(), "aia-aw1b-up-" + process.pid);
  ["XAI_API_KEY", "GROK_API_KEY", "AIA_GROK_KEY"].forEach(function (k) { delete process.env[k]; });
  delete global.__aia;
  delete global.__aiaHydrate;
  const lib = require(path.join(root, "api/_lib.js"));
  const auth = require(path.join(root, "api/auth.js"));
  const acct = require(path.join(root, "api/_account-http.js"));
  const mem = lib.mem;
  await lib.ready();
  const brief = function (r) { return r.statusCode + " " + String(r.raw == null ? JSON.stringify(r.body) : r.raw).slice(0, 220); };
  const held = function (r) { return !!r.body && r.body.charged === false && r.body.collect === "hold"; };
  async function call(method, headers, body, query) {
    const res = mockRes();
    const q = Object.assign({ account: "1" }, query || {});
    await auth({ method: method, headers: headers || {}, body: body || {}, query: q, url: "/api/auth?account=1" }, res);
    return res;
  }
  const post = function (h, b) { return call("POST", h, b); };
  const get = function (h, q) { return call("GET", h, {}, q); };
  async function plain(handler, method, headers, body, query, url) {
    const res = mockRes();
    await handler({ method: method, headers: headers || {}, body: body || {}, query: query || {}, url: url }, res);
    return res;
  }
  const H = function (slug, token) { const h = { "x-workspace": slug }; if (token) h["x-session"] = token; return h; };

  const PW = { ann: "ann-world-pass-1", bea: "bea-world-pass-2", art: "art-world-pass-3", sia: "sia-world-pass-4", tea: "tea-world-pass-5" };
  const opens = [["wr-ann", "Ann", "3131", "ann@wr.test", PW.ann, ""], ["wr-bea", "Bea", "4141", "bea@wr.test", PW.bea, ""], ["wr-art", "Art", "5151", "art@wr.test", PW.art, "ai"], ["wr-sia", "Sia", "6161", "sia@wr.test", PW.sia, "si"], ["wr-tea", "Team", "7171", "tea@wr.test", PW.tea, ""], ["wr-code", "Cody", "8181", "", "", ""]];
  for (const o of opens) {
    const body = Object.assign({ action: "open", slug: o[0], biz: o[0], name: o[1], pin: o[2] }, o[3] ? { email: o[3], password: o[4] } : {}, o[5] ? { accountKind: o[5] } : {});
    const r = await plain(auth, "POST", { "x-workspace": o[0] }, body, {}, "/api/auth");
    check("route", r.statusCode === 201 || r.statusCode === 200, "setup: open desk " + o[0] + ": " + brief(r));
  }
  const wsOf = function (slug) { return (mem.workspaces || []).find(function (w) { return w && w.slug === slug; }); };
  const accOfDesk = function (slug) { const w = wsOf(slug); return (mem.accounts || []).find(function (a) { return a && w && (a.id === w.accountId || (a.desks || []).indexOf(slug) >= 0); }); };
  await lib.save();
  const ann = accOfDesk("wr-ann"), bea = accOfDesk("wr-bea"), art = accOfDesk("wr-art"), sia = accOfDesk("wr-sia"), tea = accOfDesk("wr-tea");
  check("route", !!(ann && bea && art && sia && tea), "setup: accounts exist");
  if (!(ann && bea && art && sia && tea)) return;
  tea.aiaReviewer = true; // official AIA team account
  await lib.save();
  const pwLogin = async function (email, pw) { const r = await post({}, { action: "login", email: email, password: pw }); return r.body && r.body.session && r.body.session.token; };
  const codeLogin = async function (slug, pin) { const r = await plain(auth, "POST", {}, { action: "login", workspace: slug, pin: pin }, {}, "/api/auth"); return r.body && r.body.session && r.body.session.token; };
  const annPw = await pwLogin("ann@wr.test", PW.ann), beaPw = await pwLogin("bea@wr.test", PW.bea), artPw = await pwLogin("art@wr.test", PW.art), siaPw = await pwLogin("sia@wr.test", PW.sia), teaPw = await pwLogin("tea@wr.test", PW.tea);
  const annDesk = await codeLogin("wr-ann", "3131"), codeDesk = await codeLogin("wr-code", "8181");
  check("route", !!(annPw && beaPw && artPw && siaPw && teaPw && annDesk && codeDesk), "setup: password and desk-code sessions");
  const A = H("wr-ann", annPw), B = H("wr-bea", beaPw), T = H("wr-tea", teaPw);
  const ids = [ann.id, bea.id, art.id, sia.id, tea.id].map(String);
  const worldsText = function () { return JSON.stringify(mem.worlds || []); };
  const noSponsor = function (r) { const t = String(r.raw == null ? JSON.stringify(r.body) : r.raw); return ids.every(function (id) { return !id || t.indexOf(id) < 0; }) && t.indexOf("ownerSponsorId") < 0 && t.indexOf("actorSponsorId") < 0 && t.indexOf("@wr.test") < 0; };
  const W = function (r) { return (r.body && r.body.world) || {}; };
  const listIds = function (r) { return ((r.body && r.body.worlds) || []).map(function (w) { return w && w.id; }); };

  // ---- route: served through the public /api/account door, also via _account-http directly
  let r = await plain(acct, "GET", {}, {}, { worlds: "1" }, "/api/account?worlds=1");
  check("route", r.statusCode === 200 && r.body && r.body.ok === true && Array.isArray(r.body.worlds) && held(r), "GET /api/account?worlds=1 lists Worlds with Collect HOLD: " + brief(r));
  r = await get({}, { worlds: "1" });
  check("route", r.statusCode === 200 && r.body && Array.isArray(r.body.worlds) && r.body.worlds.length === 0 && held(r), "GET /api/auth?account=1&worlds=1 reaches the Worlds list: " + brief(r));
  r = await plain(auth, "GET", {}, {}, { account: "1" }, "/api/auth?account=1&worlds=1");
  check("route", r.statusCode === 200 && r.body && Array.isArray(r.body.worlds), "GET Worlds list is found from the URL when query is not parsed: " + brief(r));
  r = await get({}, {});
  check("route", !(r.body && Array.isArray(r.body.worlds)), "plain GET /api/account is unchanged (no Worlds list): " + brief(r));
  r = await post({}, { action: "world-list" });
  check("route", r.statusCode === 200 && r.body && Array.isArray(r.body.worlds) && held(r), "POST world-list is a Worlds action: " + brief(r));

  // ---- create
  r = await post(A, { action: "world-create", name: "Secret Lab", visibility: "invite-only", laws: ["private law"], id: "wld_" + "0".repeat(24), ownerSponsorId: bea.id, status: "sunset" });
  const secret = W(r).id;
  check("route", r.statusCode === 200 && /^wld_[0-9a-f]{24}$/.test(secret || "") && W(r).status === "active" && W(r).visibility === "invite-only" && held(r), "owner creates an invite-only World: " + brief(r));
  const storedSecret = (mem.worlds || []).find(function (w) { return w && w.id === secret; });
  check("route", !!storedSecret && storedSecret.ownerSponsorId === ann.id && storedSecret.id !== "wld_" + "0".repeat(24), "created World owner is the session sponsor; forged id/owner/status ignored");
  check("read", noSponsor(r) && Array.isArray(W(r).audit), "owner create reply has no sponsor id and shows the owner its audit");
  r = await post(A, { action: "world-create", world: { name: "Open Plaza", visibility: "public", laws: ["be kind"] } });
  const plaza = W(r).id;
  check("route", r.statusCode === 200 && W(r).visibility === "public", "owner creates a public World: " + brief(r));
  r = await post(A, { action: "world-create", name: "Watch Deck", visibility: "observable" });
  const watch = W(r).id;
  check("route", r.statusCode === 200 && W(r).visibility === "observable", "owner creates an observable World: " + brief(r));
  r = await post(A, { action: "world-create", name: "" });
  check("route", r.statusCode === 400 && r.body.code === "bad_name" && held(r), "invalid create is 400 bad_name with Collect HOLD: " + brief(r));
  r = await post(T, { action: "world-create", name: "Team World", visibility: "public" });
  check("auth", r.statusCode === 200 && W(r).visibility === "public", "official AIA team can create a World: " + brief(r));

  // ---- auth: writes refused for anonymous, unproven, non-human
  const MUT = [
    { action: "world-create", name: "Nope" },
    { action: "world-update", id: plaza, world: { name: "Nope" } },
    { action: "world-fork", id: plaza },
    { action: "world-freeze", id: plaza },
    { action: "world-sunset", id: plaza },
    { action: "world-import", rulebook: { kind: "world", version: 1, name: "Nope" } }
  ];
  for (const m of MUT) {
    const before = worldsText();
    r = await post({}, m);
    check("auth", r.statusCode === 401 && r.body && r.body.ok === false && held(r), "anonymous " + m.action + " is 401 with Collect HOLD: " + brief(r));
    check("auth", worldsText() === before, "anonymous " + m.action + " writes nothing");
  }
  for (const [label, hdr] of [["desk-code session of Ann's password account", H("wr-ann", annDesk)], ["desk-code-only account", H("wr-code", codeDesk)]]) {
    for (const m of MUT) {
      const before = worldsText();
      r = await post(hdr, m);
      check("auth", (r.statusCode === 403 || r.statusCode === 401) && r.body && r.body.ok === false && held(r), label + " " + m.action + " refused: " + brief(r));
      check("auth", worldsText() === before, label + " " + m.action + " writes nothing");
    }
  }
  for (const [label, hdr] of [["ai account", H("wr-art", artPw)], ["si account", H("wr-sia", siaPw)]]) {
    for (const m of MUT) {
      const before = worldsText();
      r = await post(hdr, m);
      check("auth", r.statusCode === 403 && r.body && r.body.ok === false && held(r), label + " " + m.action + " refused 403: " + brief(r));
      check("auth", worldsText() === before, label + " " + m.action + " writes nothing");
    }
  }

  // ---- read
  r = await get({}, { worlds: "1" });
  let got = listIds(r);
  check("read", r.statusCode === 200 && got.indexOf(plaza) >= 0 && got.indexOf(watch) >= 0 && got.indexOf(secret) < 0 && held(r), "public GET list has public + observable, never invite-only: " + brief(r));
  check("read", noSponsor(r) && ((r.body && r.body.worlds) || []).every(function (w) { return !("audit" in w); }), "public GET list leaks no sponsor id, email or audit");
  r = await post(B, { action: "world-list" });
  got = listIds(r);
  check("read", got.indexOf(secret) < 0 && got.indexOf(plaza) >= 0, "another sponsor's POST world-list never shows invite-only Worlds");
  r = await get(B, { worlds: "1", id: secret });
  check("read", r.statusCode === 404 && r.body.code === "world_not_found" && held(r) && JSON.stringify(r.body).indexOf("private law") < 0, "another sponsor cannot read an invite-only World (404): " + brief(r));
  r = await post(B, { action: "world-get", id: secret });
  check("read", r.statusCode === 404, "another sponsor POST world-get invite-only is 404: " + brief(r));
  r = await get({}, { worlds: "1", id: secret });
  check("read", r.statusCode === 404, "anonymous cannot read an invite-only World: " + brief(r));
  r = await get(B, { worlds: "1", id: watch });
  check("read", r.statusCode === 200 && W(r).id === watch && !("audit" in W(r)) && noSponsor(r), "another sponsor reads an observable World without audit or sponsor ids: " + brief(r));
  r = await get(A, { worlds: "1", id: secret });
  check("read", r.statusCode === 200 && W(r).id === secret && Array.isArray(W(r).audit), "owner reads its invite-only World with its audit: " + brief(r));
  r = await get(T, { worlds: "1", id: secret });
  check("read", r.statusCode === 200 && W(r).id === secret, "official AIA team reads an invite-only World: " + brief(r));
  r = await get(B, { worlds: "1", mine: "1" });
  check("read", r.statusCode === 200 && listIds(r).indexOf(secret) < 0 && listIds(r).indexOf(plaza) < 0, "mine=1 lists only the caller's own Worlds: " + brief(r));
  r = await get(A, { worlds: "1", mine: "1" });
  check("read", r.statusCode === 200 && listIds(r).indexOf(secret) >= 0 && listIds(r).indexOf(plaza) >= 0, "owner mine=1 lists its invite-only World: " + brief(r));
  r = await get({}, { worlds: "1", mine: "1" });
  check("read", r.statusCode === 401 && held(r), "anonymous mine=1 is 401: " + brief(r));
  r = await get(H("wr-ann", annDesk), { worlds: "1", id: secret });
  check("read", r.statusCode === 404, "unproven desk-code session does not read the owner's invite-only World: " + brief(r));

  // ---- forkgate
  const forkCount = function () { return (mem.worlds || []).length; };
  let n = forkCount();
  r = await post(B, { action: "world-fork", id: secret });
  check("forkgate", r.statusCode === 403 && r.body.code === "world_not_forkable" && held(r) && forkCount() === n, "cross-sponsor fork of an active invite-only World is refused world_not_forkable: " + brief(r));
  r = await post(B, { action: "world-fork", id: watch });
  check("forkgate", r.statusCode === 403 && r.body.code === "world_not_forkable" && forkCount() === n, "cross-sponsor fork of an observable World is refused world_not_forkable: " + brief(r));
  r = await post(B, { action: "world-fork", id: plaza });
  const beaFork = W(r).id;
  check("forkgate", r.statusCode === 200 && W(r).lineage && W(r).lineage.forkedFrom === plaza && forkCount() === n + 1, "cross-sponsor fork of a public World succeeds with lineage: " + brief(r));
  const beaForkRow = (mem.worlds || []).find(function (w) { return w && w.id === beaFork; });
  check("forkgate", !!beaForkRow && beaForkRow.ownerSponsorId === bea.id, "fork is owned by the forking sponsor");
  r = await post(A, { action: "world-fork", id: secret, world: { visibility: "public", name: "Secret Lab Remix" } });
  const remix = W(r).id;
  check("forkgate", r.statusCode === 200 && W(r).visibility === "public", "owner forks its invite-only World: " + brief(r));
  r = await post(A, { action: "world-fork", id: watch });
  check("forkgate", r.statusCode === 200, "owner forks its observable World: " + brief(r));
  r = await post(T, { action: "world-fork", id: secret });
  check("forkgate", r.statusCode === 200, "official AIA team forks an invite-only World: " + brief(r));
  r = await get({}, { worlds: "1", id: remix });
  check("read", r.statusCode === 200 && W(r).lineage && W(r).lineage.forkedFrom === null && W(r).lineage.rootWorldId === null && JSON.stringify(r.body).indexOf(secret) < 0, "public fork hides its invite-only parent's id from strangers: " + brief(r));
  r = await get(A, { worlds: "1", id: remix });
  check("read", r.statusCode === 200 && W(r).lineage && W(r).lineage.forkedFrom === secret, "owner still sees its own lineage: " + brief(r));
  r = await get({}, { worlds: "1", id: beaFork });
  check("read", r.statusCode === 200 && W(r).lineage && W(r).lineage.forkedFrom === plaza, "public fork of a public World keeps lineage for strangers: " + brief(r));

  // ---- manage
  n = forkCount();
  const plazaBefore = JSON.stringify((mem.worlds || []).find(function (w) { return w && w.id === plaza; }));
  r = await post(B, { action: "world-freeze", id: plaza });
  check("manage", r.statusCode === 403 && r.body.code === "not_owner" && JSON.stringify((mem.worlds || []).find(function (w) { return w && w.id === plaza; })) === plazaBefore, "non-owner cannot freeze a World: " + brief(r));
  r = await post(B, { action: "world-sunset", id: plaza });
  check("manage", r.statusCode === 403 && r.body.code === "not_owner", "non-owner cannot sunset a World: " + brief(r));
  r = await post(B, { action: "world-update", id: plaza, world: { name: "Hijack" } });
  check("manage", r.statusCode === 403 && r.body.code === "not_owner" && JSON.stringify((mem.worlds || []).find(function (w) { return w && w.id === plaza; })) === plazaBefore, "non-owner cannot update a World: " + brief(r));
  r = await post(B, { action: "world-freeze", id: secret });
  check("manage", r.statusCode === 404 && JSON.stringify((mem.worlds || []).find(function (w) { return w && w.id === secret; })).indexOf('"status":"active"') >= 0, "non-owner freeze of an invite-only World is 404 and changes nothing: " + brief(r));
  r = await post(A, { action: "world-update", id: watch, world: { tone: "calm" } });
  check("manage", r.statusCode === 200 && W(r).tone === "calm", "owner updates its World: " + brief(r));
  r = await post(A, { action: "world-freeze", id: watch, note: "archive" });
  check("manage", r.statusCode === 200 && W(r).status === "frozen", "owner freezes its World: " + brief(r));
  r = await post(A, { action: "world-update", id: watch, world: { tone: "loud" } });
  check("manage", r.statusCode === 409 && r.body.code === "world_frozen" && held(r), "frozen World refuses edits: " + brief(r));
  r = await get({}, { worlds: "1", id: watch });
  check("manage", r.statusCode === 200 && W(r).status === "frozen" && W(r).tone === "calm", "frozen World stays readable: " + brief(r));
  r = await post(B, { action: "world-fork", id: watch });
  check("forkgate", r.statusCode === 403 && r.body.code === "world_not_forkable", "cross-sponsor fork of a frozen observable World is refused: " + brief(r));
  r = await post(A, { action: "world-freeze", id: secret });
  check("manage", r.statusCode === 200 && W(r).status === "frozen", "owner freezes its invite-only World: " + brief(r));
  r = await post(B, { action: "world-fork", id: secret });
  check("forkgate", r.statusCode === 403 && r.body.code === "world_not_forkable", "cross-sponsor fork of a frozen invite-only World is refused: " + brief(r));
  r = await post(T, { action: "world-freeze", id: plaza });
  check("manage", r.statusCode === 200 && W(r).status === "frozen", "official AIA team freezes a sponsor's World: " + brief(r));
  const plazaRow = function () { return (mem.worlds || []).find(function (w) { return w && w.id === plaza; }) || { audit: [], lineage: null }; };
  const auditBefore = JSON.stringify(plazaRow().audit), lineageBefore = JSON.stringify(plazaRow().lineage);
  r = await post(A, { action: "world-sunset", id: plaza, note: "done" });
  check("manage", r.statusCode === 200 && W(r).status === "sunset", "owner sunsets a frozen World: " + brief(r));
  check("manage", plazaRow().audit.length >= JSON.parse(auditBefore).length + 1 && JSON.stringify(plazaRow().lineage) === lineageBefore && JSON.stringify(plazaRow().audit).indexOf(auditBefore.slice(1, -1)) >= 0, "sunset keeps audit history and lineage");
  r = await get({}, { worlds: "1" });
  check("read", listIds(r).indexOf(plaza) < 0, "public GET list hides sunset Worlds");
  r = await get({}, { worlds: "1", id: plaza });
  check("read", r.statusCode === 404, "anonymous cannot read a sunset World: " + brief(r));
  r = await get(A, { worlds: "1", id: plaza });
  check("read", r.statusCode === 200 && W(r).status === "sunset", "owner reads its sunset World: " + brief(r));
  r = await get(A, { worlds: "1", mine: "1" });
  check("read", listIds(r).indexOf(plaza) < 0, "owner mine=1 hides sunset unless asked");
  r = await get(A, { worlds: "1", mine: "1", sunset: "1" });
  check("read", listIds(r).indexOf(plaza) >= 0, "owner mine=1&sunset=1 shows sunset Worlds");
  for (const [label, hdr] of [["owner", A], ["other sponsor", B], ["team", T]]) {
    r = await post(hdr, { action: "world-fork", id: plaza });
    check("forkgate", r.statusCode === 409 && r.body.code === "world_sunset", label + " fork of a sunset World is refused world_sunset: " + brief(r));
  }

  // ---- pack
  r = await post(A, { action: "world-export", id: secret });
  const rb = (r.body && r.body.rulebook) || {};
  check("pack", r.statusCode === 200 && rb.kind === "world" && rb.version === 1 && rb.collect === "hold" && rb.charged === false && held(r), "owner exports an invite-only .aiapack World rulebook with kind world and Collect HOLD: " + brief(r));
  check("pack", noSponsor(r) && !("id" in rb) && !("audit" in rb) && !("lineage" in rb) && !("status" in rb), "exported rulebook carries no id, owner, audit, lineage or status");
  r = await get(B, { worlds: "1", id: secret, export: "1" });
  check("pack", r.statusCode === 404, "another sponsor cannot export an invite-only World: " + brief(r));
  r = await get(B, { worlds: "1", id: watch, export: "1" });
  check("pack", r.statusCode === 200 && r.body.rulebook && r.body.rulebook.kind === "world" && r.body.rulebook.collect === "hold", "another sponsor exports an observable World: " + brief(r));
  r = await get({}, { worlds: "1", id: secret, export: "1" });
  check("pack", r.statusCode === 404, "anonymous cannot export an invite-only World: " + brief(r));
  const forged = { kind: "world", version: 1, name: "Imported", laws: ["rule"], id: secret, ownerSponsorId: ann.id, status: "sunset", audit: [{ action: "forged" }], lineage: { forkedFrom: plaza, rootWorldId: plaza } };
  r = await post(B, { action: "world-import", rulebook: forged });
  const imported = W(r).id;
  const impRow = (mem.worlds || []).find(function (w) { return w && w.id === imported; });
  check("pack", r.statusCode === 200 && !!impRow && impRow.ownerSponsorId === bea.id && impRow.id !== secret && impRow.status === "active" && impRow.lineage.forkedFrom === null && impRow.audit.length === 1 && impRow.audit[0].action === "import" && held(r), "import ignores spoofed id/owner/status/audit/lineage and sets fresh server metadata: " + brief(r));
  r = await post(B, { action: "world-import", rulebook: JSON.stringify(rb) });
  check("pack", r.statusCode === 200 && W(r).name === "Secret Lab", "exported rulebook (with Collect HOLD fields) imports from a JSON string: " + brief(r));
  n = forkCount();
  r = await post(B, { action: "world-import", rulebook: Object.assign({}, forged, { kind: "pack" }) });
  check("pack", r.statusCode === 400 && r.body.code === "bad_kind" && forkCount() === n && held(r), "import of a non-world kind is refused: " + brief(r));
  r = await post(B, { action: "world-import", rulebook: Object.assign({}, forged, { collect: "live" }) });
  check("pack", r.statusCode === 400 && r.body.code === "collect_hold" && forkCount() === n && held(r), "import with collect other than hold is refused: " + brief(r));
  r = await post(B, { action: "world-import", rulebook: Object.assign({}, forged, { charged: true }) });
  check("pack", r.statusCode === 400 && r.body.code === "collect_hold" && forkCount() === n, "import with charged true is refused: " + brief(r));
  r = await post(B, { action: "world-import", rulebook: "{bad json" });
  check("pack", r.statusCode === 400 && forkCount() === n, "malformed rulebook import is refused: " + brief(r));

  // ---- persist
  // No explicit save here: the route write itself must have persisted mem.worlds.
  const routeWrite = await post(A, { action: "world-create", name: "Persisted World", visibility: "invite-only" });
  const persistedId = W(routeWrite).id;
  check("persist", routeWrite.statusCode === 200 && !!persistedId, "route write for the persistence check succeeds: " + brief(routeWrite));
  let disk = {};
  try { disk = JSON.parse(fs.readFileSync(store, "utf8")); } catch (e) { disk = {}; }
  const memIds = (mem.worlds || []).map(function (w) { return w.id; }).sort().join(",");
  check("persist", !!persistedId && Array.isArray(disk.worlds) && disk.worlds.some(function (w) { return w && w.id === persistedId; }), "the store file holds the World right after the route write, with no extra save");
  check("persist", Array.isArray(disk.worlds) && disk.worlds.length === (mem.worlds || []).length && disk.worlds.length >= 8 && disk.worlds.map(function (w) { return w.id; }).sort().join(",") === memIds, "the store file holds mem.worlds: " + (disk.worlds ? disk.worlds.length : "none"));
  const child = spawnSync(process.execPath, ["-e", "const lib=require(process.argv[1]);(async()=>{await lib.ready();console.log('@@'+JSON.stringify((lib.mem.worlds||[]).map(function(w){return w.id}).sort()));process.exit(0)})().catch(function(e){console.log('ERR '+e.message);process.exit(1)})", path.join(root, "api/_lib.js")], { encoding: "utf8", timeout: 60000, env: Object.assign({}, process.env, { AIA_STORE_PATH: store }) });
  const line = String(child.stdout || "").split("\n").find(function (l) { return l.indexOf("@@") === 0; }) || "";
  check("persist", line.slice(2) === JSON.stringify(memIds.split(",")), "a fresh process reads the same Worlds back from the store: " + (line || child.stdout || child.stderr || "").slice(0, 200));
  const shaped = typeof lib.applyStore === "function";
  check("persist", shaped, "api/_lib.js exposes applyStore for reload");
  if (shaped) {
    const snap = JSON.parse(JSON.stringify(lib.__dbg.payload()));
    mem.worlds = [];
    lib.applyStore(snap);
    check("persist", (mem.worlds || []).map(function (w) { return w.id; }).sort().join(",") === memIds, "applyStore puts Worlds back into memory on reload");
    lib.applyStore(Object.assign({}, snap, { worlds: undefined }));
    check("persist", Array.isArray(mem.worlds) && mem.worlds.length === 0, "a store from before Worlds loads with an empty Worlds list");
    lib.applyStore(snap);
  }
}

function staticChecks() {
  const src = fs.existsSync(path.join(root, TARGET)) ? fs.readFileSync(path.join(root, TARGET), "utf8") : "";
  check("words", src.length > 0 && !/\b(money|financ\w*|securit\w*|wallet\w*|pay|pays|paid|payment\w*|price\w*|cash|coins?|dollars?|bank\w*|invest\w*|stocks?|funds?|credit\w*|fees?|revenue|profit\w*|buy|sell|charge[ds]?|cost\w*|earn\w*|balance|ledger)\b/i.test(src), "api/_worlds.js has no money/finance/securities words");
  check("words", !/require\(/.test(src.replace(/require\("crypto"\)/g, "")) && !/\bfs\b|process\.env|fetch\(/.test(src), "api/_worlds.js is pure (only crypto)");
  const pub = fs.readdirSync(path.join(root, "api")).filter(function (f) { return /\.js$/.test(f) && f[0] !== "_"; });
  check("files", pub.length === 13, "13 public api/*.js: " + pub.length);
  check("files", fs.existsSync(path.join(root, TARGET)) && pub.indexOf("worlds.js") < 0, "api/_worlds.js is an underscore helper");
  const want = { "desk.html": "cd1e8013", "api/_wallets.js": "bb6dcad7", "api/_packs.js": "f20f2ef8", "account.html": "d1c0e70b", "account-settings.js": "9dc322b6", "creators.js": "12df9356", "api/auth.js": "8d156a73" };
  Object.keys(want).forEach(function (f) { check("files", blob8(f) === want[f], f + " untouched (" + want[f] + ")"); });
  const health = fs.readFileSync(path.join(root, "api/health.js"), "utf8");
  check("files", /collect:\s*"hold"/.test(health) && /charged:\s*false/.test(health), "Collect stays HOLD (collect hold, charged false)");
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const steps = String(pkg.scripts && pkg.scripts.test || "").split(" && ").map(function (s) { return s.trim(); });
  const mine = steps.filter(function (s) { return /(^|\s|\/)check-ai-worlds\.js(\s|$)/.test(s); });
  check("files", mine.length === 2 && mine.indexOf("node scripts/check-ai-worlds.js") >= 0 && mine.indexOf("node scripts/check-ai-worlds.js --mutants") >= 0, "package.json runs check-ai-worlds.js and --mutants exactly once each: " + mine.length);
  const at = steps.indexOf("node scripts/check-ai-workers-ui.js --mutants");
  check("files", at > 0 && steps[at + 1] === "node scripts/check-ai-worlds.js" && steps[at + 2] === "node scripts/check-ai-worlds.js --mutants", "AI Worlds steps sit right after the AI Workers UI mutants");
  check("files", steps[steps.length - 1] === "node scripts/check-header-cls-early.js", "check-header-cls-early.js stays last");
  const seen = {}; let dup = 0;
  steps.forEach(function (s) { if (seen[s]) dup += 1; seen[s] = true; });
  check("files", dup === 0, "no duplicate npm test steps: " + dup);
}

async function main() {
  try {
    if (MUTANTS_MODE) mutants();
    else {
      behavior();
      await routeChecks();
      staticChecks();
      if (failed) console.error("check-ai-worlds: " + failed + " failed, " + passed + " passed");
      else console.log("check-ai-worlds: ok (" + passed + " passed)");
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
    "name": "create takes the owner from input",
    "groups": ["create", "fork", "forkgate", "manage", "pack", "read", "route", "update"],
    "from": "  const world = buildWorld(mem, rb.value, who, nowIso(opts), null, \"create\", isObj(input) ? \"\" : \"\");\n",
    "to": "  const world = buildWorld(mem, rb.value, who, nowIso(opts), null, \"create\", isObj(input) ? \"\" : \"\");\n  if (isObj(input) && typeof input.ownerSponsorId === \"string\") world.ownerSponsorId = input.ownerSponsorId;\n"
  },
  {
    "name": "create takes the id from input",
    "groups": ["create", "fork", "route", "update"],
    "from": "  const world = buildWorld(mem, rb.value, who, nowIso(opts), null, \"create\", isObj(input) ? \"\" : \"\");\n",
    "to": "  const world = buildWorld(mem, rb.value, who, nowIso(opts), null, \"create\", isObj(input) ? \"\" : \"\");\n  if (isObj(input) && typeof input.id === \"string\") world.id = input.id;\n"
  },
  {
    "name": "create takes status from input",
    "groups": ["create", "fork", "forkgate", "manage", "read", "route", "update"],
    "from": "  const world = buildWorld(mem, rb.value, who, nowIso(opts), null, \"create\", isObj(input) ? \"\" : \"\");\n",
    "to": "  const world = buildWorld(mem, rb.value, who, nowIso(opts), null, \"create\", isObj(input) ? \"\" : \"\");\n  if (isObj(input) && typeof input.status === \"string\") world.status = input.status;\n"
  },
  {
    "name": "laws not capped",
    "groups": [
      "caps",
      "import"
    ],
    "from": "  return { ok: true, value: out.slice(0, MAX_LAWS) };",
    "to": "  return { ok: true, value: out };"
  },
  {
    "name": "caps not clamped",
    "groups": [
      "caps",
      "import"
    ],
    "from": "  return { ok: true, value: Math.min(max, Math.max(min, n)) };",
    "to": "  return { ok: true, value: n };"
  },
  {
    "name": "unknown outputs accepted",
    "groups": [
      "caps",
      "import"
    ],
    "from": "    if (ALLOWED_OUTPUTS.indexOf(s) < 0) return fail(\"bad_outputs\", \"That output is not allowed in a World.\");",
    "to": "    if (ALLOWED_OUTPUTS.indexOf(s) < 0 && !s) return fail(\"bad_outputs\", \"That output is not allowed in a World.\");"
  },
  {
    "name": "sponsor world cap removed",
    "groups": [
      "caps"
    ],
    "from": "  if (ownedCount(mem, who.sponsorId) >= MAX_WORLDS_PER_SPONSOR) return fail(\"world_cap\", \"This sponsor already has the most Worlds allowed.\");\n  const rb = readRulebook(input, null);",
    "to": "  const rb = readRulebook(input, null);"
  },
  {
    "name": "any sponsor may update",
    "groups": ["manage", "update"],
    "from": "  if (!canManage(world, who)) return fail(\"not_owner\", \"Only this World's sponsor can change it.\");",
    "to": ""
  },
  {
    "name": "patch may change server-owned fields",
    "groups": [
      "fork",
      "update"
    ],
    "from": "  RULEBOOK_FIELDS.forEach(function (k) { world[k] = clone(rb.value[k]); });",
    "to": "  RULEBOOK_FIELDS.forEach(function (k) { world[k] = clone(rb.value[k]); });\n  if (isObj(patch)) [\"status\", \"ownerSponsorId\", \"lineage\", \"createdByWorkerId\"].forEach(function (k) { if (has(patch, k)) world[k] = clone(patch[k]); });"
  },
  {
    "name": "frozen Worlds editable",
    "groups": ["freeze", "manage"],
    "from": "  if (world.status === \"frozen\") return fail(\"world_frozen\", \"This World is frozen. It is a read-only archive.\");",
    "to": ""
  },
  {
    "name": "sunset Worlds editable",
    "groups": [
      "sunset"
    ],
    "from": "  if (world.status === \"sunset\") return fail(\"world_sunset\", \"This World is sunset. It is archived.\");\n  if (world.status !== \"active\") return fail(\"world_not_active\", \"This World is not active.\");",
    "to": "  if (world.status !== \"active\" && world.status !== \"sunset\")"
  },
  {
    "name": "sunset Worlds forkable",
    "groups": [
      "forkgate",
      "sunset"
    ],
    "from": "  if (source.status === \"sunset\") return fail(\"world_sunset\", \"This World is sunset. It cannot be forked.\");",
    "to": ""
  },
  {
    "name": "frozen Worlds not forkable",
    "groups": [
      "fork",
      "forkgate"
    ],
    "from": "  if (source.status === \"sunset\") return fail(\"world_sunset\", \"This World is sunset. It cannot be forked.\");",
    "to": "  if (source.status === \"sunset\") return fail(\"world_sunset\", \"This World is sunset. It cannot be forked.\");\n  if (source.status === \"frozen\") return fail(\"world_frozen\", \"frozen\");"
  },
  {
    "name": "fork root is the direct parent",
    "groups": [
      "fork"
    ],
    "from": "rootWorldId: (isObj(lineageFrom.lineage) && typeof lineageFrom.lineage.rootWorldId === \"string\" && lineageFrom.lineage.rootWorldId) || lineageFrom.id }",
    "to": "rootWorldId: lineageFrom.id }"
  },
  {
    "name": "fork writes into the source audit",
    "groups": [
      "fork",
      "forkgate",
      "sunset"
    ],
    "from": "  const world = buildWorld(mem, rb.value, who, nowIso(opts), source, \"fork\", \"\", { sourceWorldId: source.id });",
    "to": "  appendAudit(source, auditEntry(nowIso(opts), \"forked\", who, \"\"));\n  const world = buildWorld(mem, rb.value, who, nowIso(opts), source, \"fork\", \"\", { sourceWorldId: source.id });"
  },
  {
    "name": "sunset drops the audit trail",
    "groups": ["manage", "sunset"],
    "from": "  world.status = \"sunset\";\n  world.updatedAt = at;\n  appendAudit(world, auditEntry(at, \"sunset\", who, note));",
    "to": "  world.status = \"sunset\";\n  world.updatedAt = at;\n  world.audit = [];\n  appendAudit(world, auditEntry(at, \"sunset\", who, note));"
  },
  {
    "name": "audit log unbounded",
    "groups": [
      "audit"
    ],
    "from": "  if (world.audit.length > MAX_AUDIT_ENTRIES) world.audit = world.audit.slice(world.audit.length - MAX_AUDIT_ENTRIES);",
    "to": ""
  },
  {
    "name": "publicWorld exposes the owner",
    "groups": ["public", "read"],
    "from": "    createdByWorkerId: typeof world.createdByWorkerId === \"string\" ? world.createdByWorkerId : null,\n    createdAt: world.createdAt,\n    updatedAt: world.updatedAt\n  };\n}\n\nfunction exportWorldRulebook",
    "to": "    createdByWorkerId: typeof world.createdByWorkerId === \"string\" ? world.createdByWorkerId : null,\n    createdAt: world.createdAt,\n    updatedAt: world.updatedAt,\n    ownerSponsorId: world.ownerSponsorId\n  };\n}\n\nfunction exportWorldRulebook"
  },
  {
    "name": "export carries owner and audit",
    "groups": ["export", "pack"],
    "from": "    rateCap: world.rateCap,\n    visibility: world.visibility\n  };\n}\n\nfunction importWorldRulebook",
    "to": "    rateCap: world.rateCap,\n    visibility: world.visibility,\n    ownerSponsorId: world.ownerSponsorId,\n    audit: clone(world.audit)\n  };\n}\n\nfunction importWorldRulebook"
  },
  {
    "name": "import trusts spoofed id, owner, status, lineage",
    "groups": ["import", "pack"],
    "from": "  const world = buildWorld(mem, rb.value, who, nowIso(opts), null, \"import\", \"\");\n",
    "to": "  const world = buildWorld(mem, rb.value, who, nowIso(opts), null, \"import\", \"\");\n  if (typeof obj.id === \"string\") world.id = obj.id;\n  if (typeof obj.ownerSponsorId === \"string\") world.ownerSponsorId = obj.ownerSponsorId;\n  if (typeof obj.status === \"string\") world.status = obj.status;\n  if (isObj(obj.lineage)) world.lineage = clone(obj.lineage);\n"
  },
  {
    "name": "import trusts spoofed audit",
    "groups": ["import", "pack"],
    "from": "  const world = buildWorld(mem, rb.value, who, nowIso(opts), null, \"import\", \"\");\n",
    "to": "  const world = buildWorld(mem, rb.value, who, nowIso(opts), null, \"import\", \"\");\n  if (Array.isArray(obj.audit)) world.audit = clone(obj.audit);\n"
  },
  {
    "name": "import accepts any kind",
    "groups": ["import", "pack"],
    "from": "  if (obj.kind !== RULEBOOK_KIND) return fail(\"bad_kind\", \"That file is not a World rulebook.\");",
    "to": ""
  },
  {
    "name": "import accepts any version",
    "groups": [
      "import"
    ],
    "from": "  if (obj.version !== RULEBOOK_VERSION) return fail(\"bad_version\", \"That World rulebook version is not supported.\");",
    "to": ""
  },
  {
    "name": "money word in helper",
    "groups": [
      "words"
    ],
    "from": "// A pure, server-owned helper:",
    "to": "// money. A pure, server-owned helper:"
  },
  {
    "name": "desk.html changed",
    "groups": [
      "files"
    ],
    "file": "desk.html",
    "from": "<!DOCTYPE",
    "to": "<!doctype"
  },
  {
    "name": "wallets changed",
    "groups": [
      "files"
    ],
    "file": "api/_wallets.js",
    "from": "const lib = require(\"./_lib\");",
    "to": "const lib = require(\"./_lib\");\n"
  },
  {
    "name": "worlds check dropped from npm test",
    "groups": [
      "files"
    ],
    "file": "package.json",
    "from": "node scripts/check-ai-worlds.js && ",
    "to": ""
  },
  {
    "name": "fork visibility gate dropped",
    "groups": [
      "forkgate"
    ],
    "from": "  if (!who.team && source.ownerSponsorId !== who.sponsorId && source.visibility !== \"public\") {\n    return fail(\"world_not_forkable\", \"Only this World's sponsor can fork it unless it is public.\");\n  }\n",
    "to": ""
  },
  {
    "name": "fork gate ignores owner",
    "groups": ["fork", "forkgate", "read"],
    "from": "  if (!who.team && source.ownerSponsorId !== who.sponsorId && source.visibility !== \"public\") {\n    return fail(\"world_not_forkable\", \"Only this World's sponsor can fork it unless it is public.\");\n  }\n",
    "to": "  if (!who.team && source.visibility !== \"public\") {\n    return fail(\"world_not_forkable\", \"Only this World's sponsor can fork it unless it is public.\");\n  }\n"
  },
  {
    "name": "fork gate ignores team",
    "groups": [
      "forkgate"
    ],
    "from": "  if (!who.team && source.ownerSponsorId !== who.sponsorId && source.visibility !== \"public\") {\n    return fail(\"world_not_forkable\", \"Only this World's sponsor can fork it unless it is public.\");\n  }\n",
    "to": "  if (source.ownerSponsorId !== who.sponsorId && source.visibility !== \"public\") {\n    return fail(\"world_not_forkable\", \"Only this World's sponsor can fork it unless it is public.\");\n  }\n"
  },
  {
    "name": "fork gate lets observable through",
    "groups": [
      "forkgate"
    ],
    "from": "  if (!who.team && source.ownerSponsorId !== who.sponsorId && source.visibility !== \"public\") {\n    return fail(\"world_not_forkable\", \"Only this World's sponsor can fork it unless it is public.\");\n  }\n",
    "to": "  if (!who.team && source.ownerSponsorId !== who.sponsorId && source.visibility === \"invite-only\") {\n    return fail(\"world_not_forkable\", \"Only this World's sponsor can fork it unless it is public.\");\n  }\n"
  },
  {
    "name": "fork gate accepts truthy team",
    "groups": [
      "forkgate"
    ],
    "from": "  if (!who.team && source.ownerSponsorId !== who.sponsorId && source.visibility !== \"public\") {\n    return fail(\"world_not_forkable\", \"Only this World's sponsor can fork it unless it is public.\");\n  }\n",
    "to": "  if (!actor.team && source.ownerSponsorId !== who.sponsorId && source.visibility !== \"public\") {\n    return fail(\"world_not_forkable\", \"Only this World's sponsor can fork it unless it is public.\");\n  }\n"
  },
  {
    "name": "route dispatch dropped",
    "groups": ["auth", "forkgate", "manage", "pack", "persist", "read", "route"],
    "file": "api/_account-http.js",
    "from": "  if (WORLD_ACTIONS.indexOf(action) >= 0) return worldsAction(req, res, body, action);\n",
    "to": ""
  },
  {
    "name": "GET worlds route dropped",
    "groups": ["manage", "pack", "read", "route"],
    "file": "api/_account-http.js",
    "from": "    if (wq) return worldsGet(req, res, wq);\n",
    "to": ""
  },
  {
    "name": "writes skip the sign-in check",
    "groups": [
      "auth"
    ],
    "file": "api/_account-http.js",
    "from": "    if (!viewer.signedIn) return worldReply(res, 401, { ok: false, error: \"Sign in first.\" });\n    if (!viewer.proven)",
    "to": "    if (!viewer.proven)"
  },
  {
    "name": "writes skip the password-proof check",
    "groups": ["auth", "forkgate", "manage", "read"],
    "file": "api/_account-http.js",
    "from": "    if (!viewer.proven) return worldReply(res, 403, require(\"./_account\").signInAgain());\n    const team",
    "to": "    const team"
  },
  {
    "name": "writes skip the human sponsor check",
    "groups": [
      "auth"
    ],
    "file": "api/_account-http.js",
    "from": "    if (!team && require(\"./_account-settings\").kindOf(viewer.account) !== \"human\") {",
    "to": "    if (false) {"
  },
  {
    "name": "unproven sessions read as the owner",
    "groups": [
      "read"
    ],
    "file": "api/_account-http.js",
    "from": "  const acc = viewer.proven ? viewer.account : null;\n  const rows = worldRows(W);\n  const id = typeof q.id",
    "to": "  const acc = viewer.account;\n  const rows = worldRows(W);\n  const id = typeof q.id"
  },
  {
    "name": "reads open invite-only Worlds",
    "groups": ["manage", "pack", "read"],
    "file": "api/_account-http.js",
    "from": "  return w.visibility === \"public\" || w.visibility === \"observable\";\n}\n\n// Safe view",
    "to": "  return true;\n}\n\n// Safe view"
  },
  {
    "name": "reads open sunset Worlds",
    "groups": [
      "read"
    ],
    "file": "api/_account-http.js",
    "from": "  if (w.status === \"sunset\") return false;\n  return w.visibility",
    "to": "  return w.visibility"
  },
  {
    "name": "public list shows invite-only Worlds",
    "groups": [
      "read"
    ],
    "file": "api/_account-http.js",
    "from": "  const list = rows.filter((w) => w && typeof w === \"object\" && w.status !== \"sunset\" && (w.visibility === \"public\" || w.visibility === \"observable\"));\n  return worldReply(res, 200, { ok: true, worlds: list.map((w) => worldView(W, w, acc)) });\n}\n\nasync function worldsAction",
    "to": "  const list = rows.filter((w) => w && typeof w === \"object\" && w.status !== \"sunset\");\n  return worldReply(res, 200, { ok: true, worlds: list.map((w) => worldView(W, w, acc)) });\n}\n\nasync function worldsAction"
  },
  {
    "name": "lineage to private parents shown",
    "groups": [
      "read"
    ],
    "file": "api/_account-http.js",
    "from": "    if (hide(v.lineage.forkedFrom)) v.lineage.forkedFrom = null;\n",
    "to": ""
  },
  {
    "name": "audit shown to everyone",
    "groups": [
      "read"
    ],
    "file": "api/_account-http.js",
    "from": "  if (worldOwns(w, acc)) {\n    v.audit",
    "to": "  if (true) {\n    v.audit"
  },
  {
    "name": "owner id shown in views",
    "groups": ["read"],
    "file": "api/_account-http.js",
    "from": "  const v = W.publicWorld(w);\n  if (!v) return null;",
    "to": "  const v = W.publicWorld(w);\n  if (!v) return null;\n  v.ownerSponsorId = w.ownerSponsorId;"
  },
  {
    "name": "team not recognized",
    "groups": ["forkgate", "manage"],
    "file": "api/_account-http.js",
    "from": "  return { sponsorId: String(acc.id || \"\"), team: require(\"./_aia-admin\").isPlatformAccount(acc) === true };",
    "to": "  return { sponsorId: String(acc.id || \"\"), team: false };"
  },
  {
    "name": "import hold check dropped",
    "groups": [
      "pack"
    ],
    "file": "api/_account-http.js",
    "from": "    if (worldHoldRefused(b) || worldHoldRefused(parsed)) {",
    "to": "    if (false) {"
  },
  {
    "name": "export drops Collect HOLD",
    "groups": [
      "pack"
    ],
    "file": "api/_account-http.js",
    "from": "      const rb = Object.assign(W.exportWorldRulebook(w), WORLD_HOLD);",
    "to": "      const rb = Object.assign(W.exportWorldRulebook(w));"
  },
  {
    "name": "replies drop Collect HOLD",
    "groups": [
      "auth",
      "forkgate",
      "manage",
      "pack",
      "read",
      "route"
    ],
    "file": "api/_account-http.js",
    "from": "const WORLD_HOLD = Object.freeze({ charged: false, collect: \"hold\" });",
    "to": "const WORLD_HOLD = Object.freeze({});"
  },
  {
    "name": "writes not saved",
    "groups": [
      "persist"
    ],
    "file": "api/_account-http.js",
    "from": "  refreshSession(req, res);\n  await save();\n  const out = { ok: true, world: worldView(W, r.world, viewer.account) };",
    "to": "  refreshSession(req, res);\n  const out = { ok: true, world: worldView(W, r.world, viewer.account) };"
  },
  {
    "name": "store file drops Worlds",
    "groups": [
      "persist"
    ],
    "file": "api/_lib.js",
    "from": "    worlds: Array.isArray(mem.worlds) ? mem.worlds : [],\n",
    "to": ""
  },
  {
    "name": "store load drops Worlds",
    "groups": [
      "persist"
    ],
    "file": "api/_lib.js",
    "from": "    worlds: Array.isArray(parsed.worlds) ? parsed.worlds : [],\n",
    "to": ""
  },
  {
    "name": "reload drops Worlds",
    "groups": [
      "persist"
    ],
    "file": "api/_lib.js",
    "from": "  mem.worlds = next.worlds;\n",
    "to": ""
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
  return spawnSync(process.execPath, [path.join(dir, "scripts/check-ai-worlds.js")].concat(args), {
    cwd: dir, encoding: "utf8", timeout: 180000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir(), TMPDIR: os.tmpdir() }
  });
}
function mutants() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aiworlds-mut-"));
  const dir = path.join(tmp, "repo");
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean).forEach(function (f) {
    const s = path.join(root, f);
    if (!fs.existsSync(s)) return;
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(s, path.join(dir, f));
  });
  fs.copyFileSync(path.join(root, "scripts/check-ai-worlds.js"), path.join(dir, "scripts/check-ai-worlds.js"));
  try { execFileSync("git", ["init", "-q"], { cwd: dir }); execFileSync("git", ["add", "-A"], { cwd: dir }); } catch (e) {}
  const files = [TARGET, "desk.html", "api/_wallets.js", "package.json", "api/_account-http.js", "api/_lib.js"];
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
  console.log("check-ai-worlds: mutants " + caught + "/" + MUTS.length + " caught, " + exact + " exact, " + drops + " drop proofs");
}
main();
