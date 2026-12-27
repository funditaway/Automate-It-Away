const lib = require("./_lib");
const { cors, mem, ready, save, readBody, workspaceOf, personOf, isOwner } = lib;
const {
  ensureAccount, accountForDesk, homeAccount, loginAccount, proHome, createOwnerAccount, publicPlan,
  switchPlan, looksLikeEmail, passwordMatches, setAccountPassword, applyAccountDetails
} = require("./_account");
const aiaAdmin = require("./_aia-admin");
const crypto = require("crypto");

// ---- Siri / Voice shortcuts, Slice C: voice key make, list and turn off (server) ----
// Stored only as acc.voiceKeys = [{ id, keyHash, workspace, personId, scope, createdAt, lastUsedAt, revokedAt }],
// keyHash = hashPin("voice|" + key), the hash the voice door (api/auth.js) checks. The raw key is returned
// once, in the make reply, and is never stored, logged or listed. Only password accounts, on a session
// that account's own password sign-in proved (writeRefused). A key has no auto-expiry; it stops when it
// is turned off, or when the account password changes or the account signs out everywhere.
const VOICE_KEY_ACTIONS = ["voice-key-make", "voice-key-list", "voice-key-revoke"];
const VOICE_KEY_OFF = "Voice key turned off.";
const VOICE_KEY_SEAT_OPEN = ["", "approved", "active"];

// Turn off every voice key on this account that is still on. Returns how many were turned off.
function revokeVoiceKeys(acc) {
  if (!acc || !Array.isArray(acc.voiceKeys)) return 0;
  const at = new Date().toISOString();
  let n = 0;
  acc.voiceKeys.forEach((k) => { if (k && !k.revokedAt) { k.revokedAt = at; n += 1; } });
  return n;
}

function publicVoiceKey(k) {
  return {
    id: String(k.id || ""),
    workspace: String(k.workspace || ""),
    personId: String(k.personId || ""),
    scope: String(k.scope || ""),
    createdAt: k.createdAt || "",
    lastUsedAt: k.lastUsedAt || "",
    revokedAt: k.revokedAt || ""
  };
}

// The desk a key is for, only when this account owns it or holds a seat on it.
function voiceKeyDesk(acc, found, want) {
  const slug = lib.slugify(String(want || (found && found.workspace && found.workspace.slug) || ""));
  const ws = slug ? (mem.workspaces || []).find((w) => w && w.slug === slug) : null;
  if (!ws || !acc) return null;
  const owns = lib.deskAccountIdOf(ws) === acc.id || (acc.desks || []).indexOf(ws.slug) >= 0;
  const member = (acc.memberDesks || []).indexOf(ws.slug) >= 0 || (ws.people || []).some((p) => p && p.accountId && p.accountId === acc.id);
  return owns || member ? { ws, owns } : null;
}

async function voiceKeyAction(req, res, body, action) {
  const { found, account } = authAccount(req);
  if (!found.workspace || !found.person || !account) {
    return res.status(401).json({ ok: false, error: "Sign in first." });
  }
  const acc = account;
  const rows = () => (Array.isArray(acc.voiceKeys) ? acc.voiceKeys : []);
  if (action === "voice-key-list") {
    refreshSession(req, res);
    return res.status(200).json({ ok: true, voiceKeys: rows().filter(Boolean).map(publicVoiceKey) });
  }
  // Make and turn off: the same password proof as every other account change, and a password account.
  const refused = require("./_account").writeRefused(req, acc, action, body);
  if (refused) return res.status(403).json(refused);
  if (!acc.password) return res.status(403).json(require("./_account").signInAgain());

  if (action === "voice-key-make") {
    const target = voiceKeyDesk(acc, found, body.workspace || body.desk || body.slug);
    if (!target) return res.status(404).json({ ok: false, error: "No desk with that name." });
    const ws = target.ws;
    lib.ensurePeople(ws);
    const people = ws.people || [];
    const isOpenSeat = (p) => !!p && VOICE_KEY_SEAT_OPEN.indexOf(String(p.status == null ? "" : p.status).trim().toLowerCase()) >= 0;
    // The signed-in seat only speaks for this desk when the session is on this same desk.
    const sameDesk = !!(found.workspace && found.workspace.slug === ws.slug);
    const asked = String(body.personId || body.seat || "").trim();
    let wantSeat = asked;
    if (!wantSeat && !target.owns) {
      // A desk this account only holds a seat on: default to this account's own seat there,
      // never the signed-in seat id (p_owner on its own home desk) from another desk.
      const linked = people.find((p) => p && p.accountId && p.accountId === acc.id && isOpenSeat(p))
        || people.find((p) => p && p.accountId && p.accountId === acc.id) || null;
      wantSeat = linked ? String(linked.id) : (sameDesk ? String(found.person.id || "") : "");
    }
    const seat = wantSeat
      ? people.find((p) => p && p.id === wantSeat) || null
      : (target.owns ? people.find((p) => p && p.id === "p_owner") || people.find((p) => p && isOwner(p)) || null : null);
    const seatOpen = isOpenSeat(seat);
    // A desk this account only holds a seat on: the key is for that account's own seat there, and
    // only while this account still holds an open seat there (an inactive helper seat mints nothing).
    const linkedSeats = people.filter((p) => p && p.accountId && p.accountId === acc.id);
    const heldOpen = linkedSeats.length
      ? linkedSeats.some(isOpenSeat)
      : (sameDesk && isOpenSeat(people.find((p) => p && p.id === found.person.id && (!p.accountId || p.accountId === acc.id))));
    const seatMine = seat && (target.owns || (heldOpen && ((seat.accountId && seat.accountId === acc.id) || (sameDesk && seat.id === found.person.id))));
    if (!seatOpen || !seatMine) return res.status(404).json({ ok: false, error: "No open seat with that name on this desk." });
    const key = crypto.randomBytes(32).toString("base64url");
    const row = {
      id: "vk_" + crypto.randomBytes(8).toString("hex"),
      keyHash: lib.hashPin("voice|" + key),
      workspace: ws.slug,
      personId: String(seat.id),
      scope: "voice",
      createdAt: new Date().toISOString(),
      lastUsedAt: "",
      revokedAt: ""
    };
    if (!Array.isArray(acc.voiceKeys)) acc.voiceKeys = [];
    acc.voiceKeys.push(row);
    refreshSession(req, res);
    await save();
    return res.status(200).json({ ok: true, key: key, voiceKey: publicVoiceKey(row), hint: "Copy this key into your Shortcut now. It won't be shown again." });
  }

  // voice-key-revoke: only a key on this account. Another account's key id is simply not found.
  const id = String(body.id || body.keyId || "").trim();
  const hit = id ? rows().find((k) => k && String(k.id) === id) : null;
  if (!hit) return res.status(404).json({ ok: false, error: "No voice key with that id." });
  if (!hit.revokedAt) hit.revokedAt = new Date().toISOString();
  refreshSession(req, res);
  await save();
  return res.status(200).json({ ok: true, message: VOICE_KEY_OFF, voiceKey: publicVoiceKey(hit), voiceKeys: rows().filter(Boolean).map(publicVoiceKey) });
}

// ---- ABL-15 Slice W1: AI Worker records, hashed draft-only keys, pause / resume / shut off ----
// An AI Worker is not a login. It is a record on its human sponsor's own account row
// (acc.aiWorkers, inside accounts) plus a draft-only key. It has no password, no session and no
// seat. Only the sponsor, on a session its own password sign-in proved (provenFor), and only a
// human-kind account (kindOf === "human"), may add, list, pause, resume, shut off or re-key a
// worker. The key is "aia_wk_" + random, stored only as keyHash = hashPin("ai-worker|" + key),
// returned once in the add / new-key reply, and never stored, logged or listed. personOf and the
// seat checks never read it. Up to 3 AI Workers per sponsor that are not shut off. Shut off is
// final: status "off", every key revoked (revokedAt), and every listed pack that worker built
// (builtBy.worker === worker.id) goes private right away, the same change as unlist-pack.
const AI_WORKER_ACTIONS = ["ai-worker-add", "ai-worker-list", "ai-worker-pause", "ai-worker-resume", "ai-worker-shut-off", "ai-worker-new-key"];
const AI_WORKER_CAP = 3;
const AI_WORKER_STORED_CAP = 30;
const AI_WORKER_KEYS_CAP = 10;
const AI_WORKER_NAME_MAX = 40;
const AI_WORKER_KEY_PREFIX = "aia_wk_";
const AI_WORKER_LISTED = ["listed", "published", "submitted"];

function aiWorkerRows(acc) {
  return acc && Array.isArray(acc.aiWorkers) ? acc.aiWorkers.filter(Boolean) : [];
}

function aiWorkerHash(key) {
  return lib.hashPin("ai-worker|" + String(key || ""));
}

function publicAiWorkerKey(k) {
  return {
    id: String(k.id || ""),
    createdAt: k.createdAt || "",
    revokedAt: k.revokedAt || "",
    lastUsedAt: k.lastUsedAt || ""
  };
}

// Safe view: key ids and dates only. Never keyHash, never the raw key.
function publicAiWorker(w) {
  const today = w.draftsToday && typeof w.draftsToday === "object" ? w.draftsToday : {};
  return {
    id: String(w.id || ""),
    name: String(w.name || ""),
    desk: String(w.desk || ""),
    sponsorId: String(w.sponsorId || ""),
    createdAt: w.createdAt || "",
    status: String(w.status || "active"),
    keys: (Array.isArray(w.keys) ? w.keys : []).filter(Boolean).map(publicAiWorkerKey),
    draftsToday: { day: String(today.day || ""), n: Number(today.n) || 0 }
  };
}

// The sponsor's own Studio desk: a desk this account owns. Never a desk it only holds a seat on.
function aiWorkerDesk(acc, found, want) {
  const asked = String(want == null ? "" : want).trim();
  const slug = lib.slugify(asked || (found && found.workspace && found.workspace.slug) || "");
  if (asked && slug !== asked.toLowerCase()) return null;
  const ws = slug ? (mem.workspaces || []).find((w) => w && w.slug === slug) : null;
  if (!ws || !acc) return null;
  const owns = lib.deskAccountIdOf(ws) === acc.id || (acc.desks || []).indexOf(ws.slug) >= 0;
  return owns ? ws : null;
}

function newAiWorkerKey(worker) {
  const key = AI_WORKER_KEY_PREFIX + crypto.randomBytes(32).toString("base64url");
  const row = {
    id: "wkk_" + crypto.randomBytes(8).toString("hex"),
    keyHash: aiWorkerHash(key),
    createdAt: new Date().toISOString(),
    lastUsedAt: "",
    revokedAt: ""
  };
  if (!Array.isArray(worker.keys)) worker.keys = [];
  worker.keys.push(row);
  // Keep the key list bounded: drop the oldest revoked rows first, never a live key.
  while (worker.keys.length > AI_WORKER_KEYS_CAP) {
    const i = worker.keys.findIndex((k) => k && k.revokedAt);
    if (i < 0) break;
    worker.keys.splice(i, 1);
  }
  return { key, row };
}

function revokeAiWorkerKeys(worker) {
  const at = new Date().toISOString();
  let n = 0;
  (Array.isArray(worker.keys) ? worker.keys : []).forEach((k) => { if (k && !k.revokedAt) { k.revokedAt = at; n += 1; } });
  return n;
}

// Same change as unlist-pack (api/_packs.js): status and visibility "private". Only listed packs
// this worker built; nothing else is touched.
function privatizeAiWorkerPacks(workerId) {
  const packs = Array.isArray(mem.packs) ? mem.packs : [];
  let n = 0;
  packs.forEach((p) => {
    if (!p || !p.builtBy || typeof p.builtBy !== "object" || p.builtBy.worker !== workerId) return;
    const st = String(p.status || "").toLowerCase();
    const vis = String(p.visibility || "").toLowerCase();
    if (vis === "private" || st === "private") return;
    if (AI_WORKER_LISTED.indexOf(st) < 0 && AI_WORKER_LISTED.indexOf(vis) < 0) return;
    p.status = "private";
    p.visibility = "private";
    n += 1;
  });
  return n;
}

async function aiWorkerAction(req, res, body, action) {
  const hold = { charged: false, collect: "hold" };
  const { found, account } = authAccount(req);
  if (!found.workspace || !found.person || !account) {
    return res.status(401).json(Object.assign({ ok: false, error: "Sign in first." }, hold));
  }
  const acc = account;
  const accountMod = require("./_account");
  // Every worker management call, list included, needs this account's own password sign-in.
  if (!accountMod.provenFor(req, acc)) return res.status(403).json(Object.assign(accountMod.signInAgain(), hold));
  if (!acc.password) return res.status(403).json(Object.assign(accountMod.signInAgain(), hold));
  // Human sponsors only.
  if (require("./_account-settings").kindOf(acc) !== "human") {
    return res.status(403).json(Object.assign({ ok: false, error: "Only a human account can sponsor an AI Worker." }, hold));
  }
  const rows = () => aiWorkerRows(acc);

  if (action === "ai-worker-list") {
    refreshSession(req, res);
    return res.status(200).json(Object.assign({ ok: true, aiWorkers: rows().map(publicAiWorker) }, hold));
  }

  if (action === "ai-worker-add") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || name.length > AI_WORKER_NAME_MAX) {
      return res.status(400).json(Object.assign({ ok: false, error: "Name the AI Worker, up to 40 characters." }, hold));
    }
    const ws = aiWorkerDesk(acc, found, body.desk || body.workspace || body.slug);
    if (!ws) return res.status(404).json(Object.assign({ ok: false, error: "No desk with that name." }, hold));
    const live = rows().filter((w) => w.status !== "off").length;
    if (live >= AI_WORKER_CAP) {
      return res.status(409).json(Object.assign({ ok: false, error: "Up to 3 AI Workers per sponsor." }, hold));
    }
    if (rows().length >= AI_WORKER_STORED_CAP) {
      return res.status(409).json(Object.assign({ ok: false, error: "This account has too many AI Worker records." }, hold));
    }
    const worker = {
      id: "wk_" + crypto.randomBytes(8).toString("hex"),
      name: name,
      desk: ws.slug,
      sponsorId: acc.id,
      createdAt: new Date().toISOString(),
      status: "active",
      keys: [],
      draftsToday: { day: new Date().toISOString().slice(0, 10), n: 0 },
      calls: []
    };
    const made = newAiWorkerKey(worker);
    if (!Array.isArray(acc.aiWorkers)) acc.aiWorkers = [];
    acc.aiWorkers.push(worker);
    refreshSession(req, res);
    await save();
    return res.status(200).json(Object.assign({ ok: true, key: made.key, aiWorker: publicAiWorker(worker), hint: "Copy this key now. It won't be shown again." }, hold));
  }

  // Only a worker on this sponsor's own account. Another sponsor's worker id is simply not found.
  const id = String(body.id || body.workerId || body.worker || "").trim();
  const hit = id ? rows().find((w) => String(w.id) === id) : null;
  if (!hit) return res.status(404).json(Object.assign({ ok: false, error: "No AI Worker with that id." }, hold));

  if (action === "ai-worker-pause") {
    if (hit.status === "off") return res.status(409).json(Object.assign({ ok: false, error: "That AI Worker is shut off." }, hold));
    hit.status = "paused";
    refreshSession(req, res);
    await save();
    return res.status(200).json(Object.assign({ ok: true, aiWorker: publicAiWorker(hit) }, hold));
  }

  if (action === "ai-worker-resume") {
    if (hit.status === "off") return res.status(409).json(Object.assign({ ok: false, error: "That AI Worker is shut off and can't be turned back on." }, hold));
    hit.status = "active";
    refreshSession(req, res);
    await save();
    return res.status(200).json(Object.assign({ ok: true, aiWorker: publicAiWorker(hit) }, hold));
  }

  if (action === "ai-worker-new-key") {
    if (hit.status === "off") return res.status(409).json(Object.assign({ ok: false, error: "That AI Worker is shut off." }, hold));
    revokeAiWorkerKeys(hit);
    const made = newAiWorkerKey(hit);
    refreshSession(req, res);
    await save();
    return res.status(200).json(Object.assign({ ok: true, key: made.key, aiWorker: publicAiWorker(hit), hint: "Copy this key now. It won't be shown again." }, hold));
  }

  // ai-worker-shut-off: final. Keys revoked now, listed packs it built go private now.
  hit.status = "off";
  const revoked = revokeAiWorkerKeys(hit);
  const privatized = privatizeAiWorkerPacks(String(hit.id));
  refreshSession(req, res);
  await save();
  return res.status(200).json(Object.assign({ ok: true, aiWorker: publicAiWorker(hit), revokedKeys: revoked, privatizedPacks: privatized, message: "Shut off. Its key no longer works, and its public packs are private again." }, hold));
}

// ---- ABL-18 Slice AW1b: AI Worlds route on POST/GET /api/account + persisted mem.worlds ----
// Worlds live in mem.worlds, which api/_lib.js saves and loads with the rest of the store.
// Every id, owner, status, lineage, audit entry and time is set by api/_worlds.js on the server.
// Reads: anyone may list / read / export public and observable Worlds that are not sunset.
// invite-only Worlds, and sunset Worlds, are only for their owner sponsor or the official AIA team.
// Writes (create, update, fork, freeze, sunset, import) need a signed-in human sponsor (or the
// official AIA team) on a session that account's own password sign-in proved. Fork, freeze and
// sunset rules are the core's (api/_worlds.js): non-owners fork only public Worlds, and only the
// owner or the team freezes or sunsets. Every reply carries Collect HOLD.
const WORLD_ACTIONS = ["world-list", "world-get", "world-export", "world-create", "world-update", "world-fork", "world-freeze", "world-sunset", "world-import"];
const WORLD_HOLD = Object.freeze({ charged: false, collect: "hold" });

function worldReply(res, status, body) {
  return res.status(status).json(Object.assign({}, body, WORLD_HOLD));
}

// The signed-in account on this request, only when its own password sign-in proved the session.
function worldViewer(req) {
  const { found, account } = authAccount(req);
  if (!found || !found.workspace || !found.person || !account) return { signedIn: false, proven: false, account: null };
  const proven = require("./_account").provenFor(req, account) && !!account.password;
  return { signedIn: true, proven: proven, account: account };
}

function worldActor(acc) {
  return { sponsorId: String(acc.id || ""), team: require("./_aia-admin").isPlatformAccount(acc) === true };
}

function worldIsTeam(acc) {
  return !!acc && require("./_aia-admin").isPlatformAccount(acc) === true;
}

function worldOwns(w, acc) {
  if (!w || !acc) return false;
  if (worldIsTeam(acc)) return true;
  return !!acc.id && w.ownerSponsorId === acc.id;
}

// What a viewer may read. acc is the proven account or null (anonymous / unproven).
function worldCanRead(w, acc) {
  if (!w || typeof w !== "object") return false;
  if (worldOwns(w, acc)) return true;
  if (w.status === "sunset") return false;
  return w.visibility === "public" || w.visibility === "observable";
}

// Safe view: publicWorld (no owner id, no audit) and no lineage pointer to a World this viewer
// may not read, so a public fork never reveals a private parent's id.
function worldView(W, w, acc) {
  const v = W.publicWorld(w);
  if (!v) return null;
  const hide = (id) => {
    if (typeof id !== "string" || !id) return false;
    const p = W.getWorld(mem, id);
    return !p || !worldCanRead(p, acc);
  };
  if (v.lineage) {
    if (hide(v.lineage.forkedFrom)) v.lineage.forkedFrom = null;
    if (v.lineage.rootWorldId !== w.id && hide(v.lineage.rootWorldId)) v.lineage.rootWorldId = null;
  }
  if (worldOwns(w, acc)) {
    v.audit = (Array.isArray(w.audit) ? w.audit : []).map((e) => ({
      at: e && e.at || "",
      action: e && e.action || "",
      byYou: !!(e && acc && e.actorSponsorId === acc.id),
      note: e && typeof e.note === "string" ? e.note : ""
    }));
  }
  return v;
}

function worldStatus(code) {
  if (code === "world_not_found") return 404;
  if (code === "not_owner" || code === "world_not_forkable" || code === "no_sponsor") return 403;
  if (code === "world_frozen" || code === "world_sunset" || code === "world_not_active" || code === "world_cap") return 409;
  return 400;
}

function worldFail(res, r) {
  return worldReply(res, worldStatus(r && r.code), { ok: false, code: (r && r.code) || "bad_request", error: (r && r.error) || "That World request was refused." });
}

function worldHoldRefused(src) {
  if (!src || typeof src !== "object") return false;
  if (Object.prototype.hasOwnProperty.call(src, "collect") && src.collect !== "hold") return true;
  if (Object.prototype.hasOwnProperty.call(src, "charged") && src.charged !== false) return true;
  if (Object.prototype.hasOwnProperty.call(src, "mint") && src.mint !== false) return true;
  return false;
}

function worldsQuery(req) {
  const q = (req && req.query) || {};
  if (q.worlds === "1" || q.worlds === 1) return q;
  const url = String((req && req.url) || "");
  if (/[?&]worlds=1(?:&|$)/.test(url)) {
    const out = {};
    url.split("?").slice(1).join("?").split("&").forEach((kv) => {
      const i = kv.indexOf("=");
      const k = i < 0 ? kv : kv.slice(0, i);
      try { out[decodeURIComponent(k)] = i < 0 ? "" : decodeURIComponent(kv.slice(i + 1)); } catch (e) { out[k] = ""; }
    });
    return out;
  }
  return null;
}

function worldRows(W) {
  W.ensureWorldsStore(mem);
  return mem.worlds;
}

// GET /api/account?worlds=1[&id=wld_...][&mine=1][&export=1][&sunset=1]
async function worldsGet(req, res, q) {
  const W = require("./_worlds");
  const viewer = worldViewer(req);
  const acc = viewer.proven ? viewer.account : null;
  const rows = worldRows(W);
  const id = typeof q.id === "string" ? q.id.trim() : "";
  if (id) {
    const w = W.getWorld(mem, id);
    if (!worldCanRead(w, acc)) return worldReply(res, 404, { ok: false, code: "world_not_found", error: "World not found." });
    if (q.export === "1") {
      const rb = Object.assign(W.exportWorldRulebook(w), WORLD_HOLD);
      return worldReply(res, 200, { ok: true, world: w.id, rulebook: rb });
    }
    return worldReply(res, 200, { ok: true, world: worldView(W, w, acc) });
  }
  if (q.mine === "1") {
    if (!viewer.signedIn) return worldReply(res, 401, { ok: false, error: "Sign in first." });
    if (!acc) return worldReply(res, 403, require("./_account").signInAgain());
    const mine = rows.filter((w) => w && typeof w === "object" && (worldIsTeam(acc) || w.ownerSponsorId === acc.id) && (q.sunset === "1" || w.status !== "sunset"));
    return worldReply(res, 200, { ok: true, worlds: mine.map((w) => worldView(W, w, acc)) });
  }
  const list = rows.filter((w) => w && typeof w === "object" && w.status !== "sunset" && (w.visibility === "public" || w.visibility === "observable"));
  return worldReply(res, 200, { ok: true, worlds: list.map((w) => worldView(W, w, acc)) });
}

async function worldsAction(req, res, body, action) {
  const W = require("./_worlds");
  const b = body && typeof body === "object" ? body : {};
  const viewer = worldViewer(req);
  const readOnly = action === "world-list" || action === "world-get" || action === "world-export";
  if (!readOnly) {
    if (!viewer.signedIn) return worldReply(res, 401, { ok: false, error: "Sign in first." });
    if (!viewer.proven) return worldReply(res, 403, require("./_account").signInAgain());
    const team = worldIsTeam(viewer.account);
    if (!team && require("./_account-settings").kindOf(viewer.account) !== "human") {
      return worldReply(res, 403, { ok: false, code: "not_human_sponsor", error: "Only a human sponsor or the official AIA team can change Worlds." });
    }
  }
  const acc = viewer.proven ? viewer.account : null;
  const rows = worldRows(W);
  const id = typeof b.id === "string" ? b.id.trim() : (typeof b.worldId === "string" ? b.worldId.trim() : "");

  if (action === "world-list") {
    if (b.mine === true || b.mine === "1") {
      if (!viewer.signedIn) return worldReply(res, 401, { ok: false, error: "Sign in first." });
      if (!acc) return worldReply(res, 403, require("./_account").signInAgain());
      const mine = rows.filter((w) => w && typeof w === "object" && (worldIsTeam(acc) || w.ownerSponsorId === acc.id) && (b.sunset === true || w.status !== "sunset"));
      return worldReply(res, 200, { ok: true, worlds: mine.map((w) => worldView(W, w, acc)) });
    }
    const list = rows.filter((w) => w && typeof w === "object" && w.status !== "sunset" && (w.visibility === "public" || w.visibility === "observable"));
    return worldReply(res, 200, { ok: true, worlds: list.map((w) => worldView(W, w, acc)) });
  }

  if (action === "world-get" || action === "world-export") {
    const w = id ? W.getWorld(mem, id) : null;
    if (!worldCanRead(w, acc)) return worldReply(res, 404, { ok: false, code: "world_not_found", error: "World not found." });
    if (action === "world-export") return worldReply(res, 200, { ok: true, world: w.id, rulebook: Object.assign(W.exportWorldRulebook(w), WORLD_HOLD) });
    return worldReply(res, 200, { ok: true, world: worldView(W, w, acc) });
  }

  const actor = worldActor(viewer.account);
  let r;
  if (action === "world-create") {
    r = W.createWorld(mem, b.world && typeof b.world === "object" ? b.world : b, actor);
  } else if (action === "world-import") {
    const raw = b.rulebook !== undefined ? b.rulebook : b;
    let parsed = raw;
    if (typeof raw === "string") { try { parsed = JSON.parse(raw); } catch (e) { parsed = null; } }
    if (worldHoldRefused(b) || worldHoldRefused(parsed)) {
      return worldReply(res, 400, { ok: false, code: "collect_hold", error: "A World rulebook stays on Collect HOLD." });
    }
    r = W.importWorldRulebook(mem, raw, actor);
  } else {
    const w = id ? W.getWorld(mem, id) : null;
    if (!w) return worldReply(res, 404, { ok: false, code: "world_not_found", error: "World not found." });
    if (action === "world-fork") {
      r = W.forkWorld(mem, id, b.world && typeof b.world === "object" ? b.world : (b.overrides && typeof b.overrides === "object" ? b.overrides : undefined), actor);
    } else if (action === "world-update") {
      if (!worldCanRead(w, viewer.account) && !worldOwns(w, viewer.account)) return worldReply(res, 404, { ok: false, code: "world_not_found", error: "World not found." });
      r = W.updateWorldRulebook(mem, id, b.world && typeof b.world === "object" ? b.world : b.patch, actor);
    } else if (action === "world-freeze") {
      if (!worldCanRead(w, viewer.account) && w.visibility === "invite-only") return worldReply(res, 404, { ok: false, code: "world_not_found", error: "World not found." });
      r = W.freezeWorld(mem, id, actor, typeof b.note === "string" ? b.note : "");
    } else {
      if (!worldCanRead(w, viewer.account) && w.visibility === "invite-only") return worldReply(res, 404, { ok: false, code: "world_not_found", error: "World not found." });
      r = W.sunsetWorld(mem, id, actor, typeof b.note === "string" ? b.note : "");
    }
  }
  if (!r || !r.ok) return worldFail(res, r);
  refreshSession(req, res);
  await save();
  const out = { ok: true, world: worldView(W, r.world, viewer.account) };
  return worldReply(res, 200, out);
}

// ---- ABL-18 Slice AW2b: Guest Passes, Paired AI Partnerships and open multi-creator lineage ----
// Routes on POST/GET /api/account (served through api/auth.js; no new public api/*.js).
// Lineage rows live in mem.worldLineage (api/_lib.js saves, loads and rolls it back with the
// rest of the store). Worlds stay in mem.worlds. api/_world-lineage.js sets every id, status,
// sponsor, lineage field, visibility and time on the server; caller input never sets them.
// Writes need a signed-in account on a session that account's own password sign-in proved
// (the same proof gate as world-create / world-fork). The actor is always the session account:
// { sponsorId: account id, kind: account kind, team: official AIA team }. Reads mask private,
// pending and shut-off entities and every sponsor id from strangers. Every reply carries
// Collect HOLD.
const LINEAGE_ACTIONS = ["world-guest-issue", "world-guest-revoke", "world-guest-list", "world-guest-check", "world-partner-form", "world-partner-dissolve", "world-child-propose", "world-child-activate", "world-child-shutoff", "world-lineage-tree", "world-lineage-config"];
const LINEAGE_READS = ["world-guest-list", "world-guest-check", "world-lineage-tree"];

function lineageState() {
  const okObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
  if (!okObj(mem.worldLineage)) mem.worldLineage = { entities: [], guestPasses: [], partnerships: [], lineageConfig: {} };
  const s = mem.worldLineage;
  if (!Array.isArray(s.entities)) s.entities = [];
  if (!Array.isArray(s.guestPasses)) s.guestPasses = [];
  if (!Array.isArray(s.partnerships)) s.partnerships = [];
  if (!okObj(s.lineageConfig)) s.lineageConfig = {};
  return s;
}

// The working store api/_world-lineage.js sees: mem.worlds joined with the persisted lineage rows.
// Arrays and the config object are the persisted ones, so core changes land in mem.
function lineageStore() {
  const s = lineageState();
  return {
    worlds: Array.isArray(mem.worlds) ? mem.worlds : [],
    entities: s.entities,
    guestPasses: s.guestPasses,
    partnerships: s.partnerships,
    lineageConfig: s.lineageConfig
  };
}

function lineageActor(acc) {
  if (!acc) return null;
  return {
    sponsorId: String(acc.id || ""),
    kind: require("./_account-settings").kindOf(acc),
    team: require("./_aia-admin").isPlatformAccount(acc) === true
  };
}

function lineageStatus(code) {
  if (code === "world_not_found" || code === "entity_not_found" || code === "not_found" || code === "child_not_found" || code === "pass_not_found" || code === "partnership_not_found" || code === "partner_not_found" || code === "parent_not_found") return 404;
  if (code === "not_authorized" || code === "not_sponsor" || code === "human_sponsor_yes_required" || code === "team_only" || code === "no_sponsor") return 403;
  if (code === "unauthenticated") return 401;
  if (code === "world_frozen" || code === "world_sunset" || code === "world_not_active" || code === "guest_pass_exists" || code === "partnership_exists" || code === "partnership_dissolved" || code === "pass_revoked" || code === "not_pending" || code === "parent_not_active" || code === "partner_not_active" || code === "guest_not_active" || code === "lineage_depth_exceeded" || code === "parent_child_cap_exceeded" || code === "sponsor_child_cap_exceeded" || code === "pass_expired") return 409;
  return 400;
}

function lineageFail(res, r) {
  return worldReply(res, lineageStatus(r && r.code), { ok: false, code: (r && r.code) || "bad_request", error: (r && r.error) || "That lineage request was refused." });
}

const lineageId = (v) => (typeof v === "string" ? v.trim() : "");

function lineageWorld(store, id) {
  if (!id) return null;
  return store.worlds.find((w) => w && typeof w === "object" && w.id === id) || null;
}

function lineageEntity(store, id) {
  if (!id) return null;
  return store.entities.find((e) => e && typeof e === "object" && e.id === id) || null;
}

// A World this viewer may not read (someone else's invite-only World, a sunset World) is
// answered exactly like an unknown id, so lineage calls never confirm it exists.
function lineageWorldHidden(w, acc) {
  return !!w && !worldCanRead(w, acc);
}

function lineagePrivileged(acc, sponsorId) {
  if (!acc) return false;
  if (worldIsTeam(acc)) return true;
  return !!acc.id && !!sponsorId && sponsorId === acc.id;
}

function lineagePassView(store, p, acc) {
  if (!p || typeof p !== "object") return null;
  const w = lineageWorld(store, p.worldId);
  const owner = !!acc && (worldIsTeam(acc) || (!!w && !!acc.id && w.ownerSponsorId === acc.id));
  if (owner || lineagePrivileged(acc, p.guestSponsorId)) return JSON.parse(JSON.stringify(p));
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

function lineagePartnershipView(p, acc) {
  if (!p || typeof p !== "object") return null;
  const sponsors = Array.isArray(p.partnerSponsorIds) ? p.partnerSponsorIds : [];
  const priv = !!acc && (worldIsTeam(acc) || sponsors.some((s) => lineagePrivileged(acc, s)));
  const out = {
    id: p.id,
    worldId: p.worldId || null,
    partnerIds: Array.isArray(p.partnerIds) ? p.partnerIds.slice() : [],
    bondName: typeof p.bondName === "string" ? p.bondName : "",
    status: p.status,
    createdAt: p.createdAt || "",
    dissolvedAt: p.dissolvedAt || null
  };
  if (priv) {
    out.partnerSponsorIds = sponsors.slice();
    out.audit = JSON.parse(JSON.stringify(Array.isArray(p.audit) ? p.audit : []));
  }
  return out;
}

function lineageChildView(L, child, acc) {
  const v = L.publicLineageView(child, lineageActor(acc) || {});
  if (v) return v;
  // The proposer may be a partner sponsor who is not the child's own sponsor: show the draft
  // without its sponsor id.
  const c = child || {};
  return {
    id: c.id, name: c.name, kind: c.kind, status: c.status, visibility: c.visibility,
    worldId: c.worldId || null, parentWorkerId: c.parentWorkerId || null,
    parentWorkerIds: Array.isArray(c.parentWorkerIds) ? c.parentWorkerIds.slice() : [],
    lineageDepth: Number.isInteger(c.lineageDepth) ? c.lineageDepth : 0
  };
}

function lineageConfigView(store) {
  const c = store.lineageConfig && typeof store.lineageConfig === "object" ? store.lineageConfig : {};
  return {
    maxLineageDepth: Number.isInteger(c.maxLineageDepth) ? c.maxLineageDepth : 2,
    maxChildrenPerParent: Number.isInteger(c.maxChildrenPerParent) ? c.maxChildrenPerParent : 3,
    maxChildrenPerSponsor: Number.isInteger(c.maxChildrenPerSponsor) ? c.maxChildrenPerSponsor : 10
  };
}

function lineageQuery(req) {
  const q = (req && req.query) || {};
  if (q.worldLineage === "1" || q.worldLineage === 1) return q;
  const url = String((req && req.url) || "");
  if (/[?&]worldLineage=1(?:&|$)/.test(url)) {
    const out = {};
    url.split("?").slice(1).join("?").split("&").forEach((kv) => {
      const i = kv.indexOf("=");
      const k = i < 0 ? kv : kv.slice(0, i);
      try { out[decodeURIComponent(k)] = i < 0 ? "" : decodeURIComponent(kv.slice(i + 1)); } catch (e) { out[k] = ""; }
    });
    return out;
  }
  return null;
}

// Visible entities for a viewer, optionally inside one World.
function lineageVisibleEntities(L, store, acc, worldId) {
  const viewer = lineageActor(acc) || {};
  return store.entities
    .filter((e) => e && typeof e === "object" && (!worldId || e.worldId === worldId))
    .map((e) => L.publicLineageView(e, viewer))
    .filter(Boolean);
}

function lineageVisiblePartnerships(store, acc, worldId) {
  return store.partnerships
    .filter((p) => p && typeof p === "object" && (!worldId || p.worldId === worldId))
    .filter((p) => {
      if (p.status === "active") {
        const sponsors = Array.isArray(p.partnerSponsorIds) ? p.partnerSponsorIds : [];
        if (acc && (worldIsTeam(acc) || sponsors.some((s) => lineagePrivileged(acc, s)))) return true;
        const w = lineageWorld(store, p.worldId);
        return !w || worldCanRead(w, acc) ? (p.partnerIds || []).every((id) => {
          const e = lineageEntity(store, id);
          return !!e && e.status === "active" && e.visibility === "public";
        }) : false;
      }
      const sponsors = Array.isArray(p.partnerSponsorIds) ? p.partnerSponsorIds : [];
      return !!acc && (worldIsTeam(acc) || sponsors.some((s) => lineagePrivileged(acc, s)));
    })
    .map((p) => lineagePartnershipView(p, acc));
}

// GET /api/account?worldLineage=1[&worldId=wld_...][&rootId=ent_...][&passes=1]
async function lineageGet(req, res, q) {
  const L = require("./_world-lineage");
  const viewer = worldViewer(req);
  const acc = viewer.proven ? viewer.account : null;
  const store = lineageStore();
  const worldId = lineageId(q.worldId);
  const rootId = lineageId(q.rootId);
  if (worldId) {
    const w = lineageWorld(store, worldId);
    if (!w || lineageWorldHidden(w, acc)) return worldReply(res, 404, { ok: false, code: "world_not_found", error: "World not found." });
  }
  const out = { ok: true };
  if (rootId) {
    const t = L.lineageTree(store, rootId, lineageActor(acc) || {});
    if (!t.ok) return worldReply(res, 404, { ok: false, code: "not_found", error: "Not found." });
    if (worldId && t.tree && t.tree.worldId && t.tree.worldId !== worldId) return worldReply(res, 404, { ok: false, code: "not_found", error: "Not found." });
    out.tree = t.tree;
  } else {
    out.entities = lineageVisibleEntities(L, store, acc, worldId);
    out.partnerships = lineageVisiblePartnerships(store, acc, worldId);
  }
  if (q.passes === "1" || q.passes === 1) {
    if (!worldId) return worldReply(res, 400, { ok: false, code: "bad_world", error: "Name the World whose Guest Passes to list." });
    const lp = L.listGuestPasses(store, { worldId: worldId, includeRevoked: q.revoked === "1" }, lineageActor(acc) || {});
    out.passes = (lp.passes || []).map((p) => lineagePassView(store, p, acc));
  }
  if (acc && worldIsTeam(acc)) out.config = lineageConfigView(store);
  return worldReply(res, 200, out);
}

async function lineageAction(req, res, body, action) {
  const L = require("./_world-lineage");
  const b = body && typeof body === "object" ? body : {};
  const viewer = worldViewer(req);
  const readOnly = LINEAGE_READS.indexOf(action) >= 0;
  if (!readOnly) {
    if (!viewer.signedIn) return worldReply(res, 401, { ok: false, error: "Sign in first to change Guest Passes, partnerships or lineage." });
    if (!viewer.proven) return worldReply(res, 403, require("./_account").signInAgain());
  }
  const acc = viewer.proven ? viewer.account : null;
  if (!readOnly && !acc) return worldReply(res, 403, require("./_account").signInAgain());
  const actor = lineageActor(acc) || {};
  const store = lineageStore();
  const notFoundWorld = () => worldReply(res, 404, { ok: false, code: "world_not_found", error: "World not found." });
  let r;
  let out;

  if (action === "world-guest-issue") {
    const wid = lineageId(b.worldId !== undefined ? b.worldId : b.world);
    const w = lineageWorld(store, wid);
    if (lineageWorldHidden(w, acc)) return notFoundWorld();
    r = L.issueGuestPass(store, { worldId: wid, guestEntityId: b.guestEntityId, guestKind: b.guestKind, guestName: b.guestName, guestSponsorId: b.guestSponsorId, scope: b.scope, expiresAt: b.expiresAt }, actor);
    if (!r.ok) return lineageFail(res, r);
    out = { ok: true, pass: lineagePassView(store, r.pass, acc) };
  } else if (action === "world-guest-revoke") {
    const pid = lineageId(b.passId !== undefined ? b.passId : b.id);
    const p = pid ? store.guestPasses.find((x) => x && typeof x === "object" && x.id === pid) : null;
    if (p && lineageWorldHidden(lineageWorld(store, p.worldId), acc) && !lineagePrivileged(acc, p.guestSponsorId)) {
      return worldReply(res, 404, { ok: false, code: "pass_not_found", error: "Guest Pass not found." });
    }
    r = L.revokeGuestPass(store, pid, actor);
    if (!r.ok) return lineageFail(res, r);
    out = { ok: true, pass: lineagePassView(store, r.pass, acc) };
  } else if (action === "world-guest-list") {
    const wid = lineageId(b.worldId !== undefined ? b.worldId : b.world);
    r = L.listGuestPasses(store, { worldId: wid, includeRevoked: b.includeRevoked === true }, actor);
    out = { ok: true, passes: (r.passes || []).map((p) => lineagePassView(store, p, acc)) };
  } else if (action === "world-guest-check") {
    const wid = lineageId(b.worldId);
    const w = lineageWorld(store, wid);
    if (!w || lineageWorldHidden(w, acc)) return worldReply(res, 404, { ok: false, allowed: false, code: "no_guest_pass", error: "No Guest Pass for this World." });
    r = L.checkGuestAccess(store, { worldId: wid, guestEntityId: lineageId(b.guestEntityId), requiredScope: b.requiredScope });
    if (!r.ok) return worldReply(res, lineageStatus(r.code) === 400 ? 400 : 403, { ok: false, allowed: false, code: r.code, error: r.error });
    out = { ok: true, allowed: true, scope: r.scope, passId: r.passId };
  } else if (action === "world-partner-form") {
    const wid = lineageId(b.worldId !== undefined ? b.worldId : b.world);
    const w = lineageWorld(store, wid);
    if (lineageWorldHidden(w, acc)) return notFoundWorld();
    r = L.formPartnership(store, { worldId: wid, partnerA: b.partnerA, partnerB: b.partnerB, bondName: b.bondName }, actor);
    if (!r.ok) return lineageFail(res, r);
    out = { ok: true, partnership: lineagePartnershipView(r.partnership, acc) };
  } else if (action === "world-partner-dissolve") {
    r = L.dissolvePartnership(store, lineageId(b.partnershipId !== undefined ? b.partnershipId : b.id), actor);
    if (!r.ok) return lineageFail(res, r);
    out = { ok: true, partnership: lineagePartnershipView(r.partnership, acc) };
  } else if (action === "world-child-propose") {
    const src = b.child && typeof b.child === "object" ? b.child : b;
    const wid = lineageId(src.worldId !== undefined ? src.worldId : src.world);
    if (wid && lineageWorldHidden(lineageWorld(store, wid), acc)) return notFoundWorld();
    // Status, visibility, sponsor, depth and ids are the core's; a caller cannot pick them.
    const input = {
      name: src.name,
      entityKind: src.entityKind !== undefined ? src.entityKind : src.kind,
      worldId: src.worldId !== undefined ? src.worldId : src.world,
      parentWorkerId: src.parentWorkerId,
      parentWorkerIds: src.parentWorkerIds,
      partnershipId: src.partnershipId,
      traits: src.traits,
      strengths: src.strengths,
      tone: src.tone
    };
    if (src.sponsorId !== undefined) input.sponsorId = src.sponsorId;
    if (actor.team && src.maxLineageDepth !== undefined) input.maxLineageDepth = src.maxLineageDepth;
    Object.keys(input).forEach((k) => { if (input[k] === undefined) delete input[k]; });
    r = L.proposeChildEntity(store, input, actor);
    if (!r.ok) return lineageFail(res, r);
    out = { ok: true, child: lineageChildView(L, r.child, acc) };
  } else if (action === "world-child-activate") {
    const cid = lineageId(b.childId !== undefined ? b.childId : b.id);
    const c = lineageEntity(store, cid);
    if (c && !lineagePrivileged(acc, c.sponsorId) && c.visibility !== "public") {
      // Hidden drafts answer like unknown ids for anyone but their sponsor or the team.
      return worldReply(res, 404, { ok: false, code: "child_not_found", error: "Child not found." });
    }
    r = L.activateChildEntity(store, cid, actor);
    if (!r.ok) return lineageFail(res, r);
    out = { ok: true, child: lineageChildView(L, r.child, acc) };
  } else if (action === "world-child-shutoff") {
    const rid = lineageId(b.rootId !== undefined ? b.rootId : (b.entityId !== undefined ? b.entityId : b.id));
    const e = lineageEntity(store, rid);
    if (e && !lineagePrivileged(acc, e.sponsorId) && (e.visibility !== "public" || e.status !== "active")) {
      return worldReply(res, 404, { ok: false, code: "entity_not_found", error: "Entity not found." });
    }
    r = L.cascadeShutOff(store, rid, actor);
    if (!r.ok) return lineageFail(res, r);
    out = { ok: true, affectedEntityIds: r.affectedEntityIds, revokedPassIds: r.revokedPassIds };
  } else if (action === "world-lineage-tree") {
    const rid = lineageId(b.rootId !== undefined ? b.rootId : b.id);
    r = L.lineageTree(store, rid, actor);
    if (!r.ok) return worldReply(res, 404, { ok: false, code: "not_found", error: "Not found." });
    out = { ok: true, tree: r.tree };
  } else if (action === "world-lineage-config") {
    if (!worldIsTeam(acc)) return worldReply(res, 403, { ok: false, code: "team_only", error: "Only the official AIA team can change lineage caps." });
    const patch = b.config && typeof b.config === "object" ? b.config : b;
    const caps = {};
    ["maxLineageDepth", "maxChildrenPerParent", "maxChildrenPerSponsor"].forEach((k) => { if (patch[k] !== undefined) caps[k] = patch[k]; });
    r = L.configureLineage(store, caps, actor);
    if (!r.ok) return lineageFail(res, r);
    out = { ok: true, config: r.config };
  }

  if (!out) return worldReply(res, 400, { ok: false, code: "bad_request", error: "Unknown lineage action." });
  if (!readOnly) {
    refreshSession(req, res);
    await save();
  }
  return worldReply(res, 200, out);
}


// ---- ABL-18 Slice AW3b: Queue Bridge and 4 Starter World Templates routes ----
// Routes on POST/GET /api/account (served through api/auth.js; no new public api/*.js).
// Bridge cards and kill quarantines live in mem.worldBridge (api/_lib.js saves, loads and
// rolls it back with the rest of the store). Worlds stay in mem.worlds and lineage rows in
// mem.worldLineage; the route joins them at call time and always resolves a World by id from
// stored state. The actor is always the session account: { sponsorId, kind, team }. A caller
// may name an entityId only to act as an entity that stored lineage says this account
// sponsors; role, isOfficialTeam, kind, sponsorId and actor in the body are never read.
// Every reply carries Collect HOLD with mint: false.
const BRIDGE_ACTIONS = ["world-template-list", "world-template-get", "world-template-instantiate", "world-template-details", "world-bridge-submit", "world-bridge-list", "world-bridge-get", "world-bridge-decide", "world-bridge-clear-quarantine"];
const BRIDGE_READS = ["world-template-list", "world-template-get", "world-template-details", "world-bridge-list", "world-bridge-get"];
const BRIDGE_HOLD = Object.freeze({ collect: "hold", charged: false, mint: false });

function bridgeReply(res, status, body) {
  return res.status(status).json(Object.assign({}, body, BRIDGE_HOLD));
}

function bridgeFail(res, r) {
  const status = r && Number.isInteger(r.status) ? r.status : 400;
  return bridgeReply(res, status, { ok: false, code: (r && r.code) || "bad_request", error: (r && r.error) || "That Queue Bridge request was refused." });
}

function bridgeState() {
  const B = require("./_world-bridge");
  mem.worldBridge = B.normalizeWorldBridgeState(mem.worldBridge);
  return mem.worldBridge;
}

function bridgeLineage() {
  const s = lineageState();
  return {
    worlds: Array.isArray(mem.worlds) ? mem.worlds : [],
    entities: s.entities,
    guestPasses: s.guestPasses,
    partnerships: s.partnerships,
    lineageConfig: s.lineageConfig
  };
}

// The session actor, plus an entityId only when stored lineage says this account sponsors it.
function bridgeActor(acc, b, lin) {
  const actor = lineageActor(acc);
  if (!actor) return null;
  const eid = lineageId(b && (b.entityId !== undefined ? b.entityId : b.guestEntityId));
  if (eid && actor.sponsorId) {
    const ent = (lin.entities || []).find((e) => e && typeof e === "object" && e.id === eid);
    if (ent && ent.status === "active" && String(ent.sponsorId || "") === actor.sponsorId) { actor.entityId = eid; actor.entityKind = typeof ent.kind === "string" ? ent.kind : "ai"; }
  }
  return actor;
}

// Kill quarantine follows the account, not the kind it had when it submitted. In one World, a
// session is quarantined when that World holds an active quarantine for the session account id
// or for any lineage entity that account sponsors. So a human whose card was killed stays
// quarantined after switching to ai/si and naming an entity, and an account whose entity was
// killed cannot get back in by naming another entity or none. Team sessions keep the core rule.
// clearQuarantine still lifts one row; the block ends once no linked row is active.
function bridgeLinkedQuarantine(st, lin, world, actor) {
  if (!world || world.status !== "active" || !actor || actor.team === true || !actor.sponsorId) return false;
  const ids = [String(actor.sponsorId)];
  (Array.isArray(lin && lin.entities) ? lin.entities : []).forEach((e) => {
    if (e && typeof e === "object" && typeof e.id === "string" && e.id && String(e.sponsorId || "") === String(actor.sponsorId) && ids.indexOf(e.id) < 0) ids.push(e.id);
  });
  const rows = st && Array.isArray(st.quarantined) ? st.quarantined : [];
  return rows.some((q) => q && typeof q === "object" && q.quarantined === true && q.worldId === world.id && ids.indexOf(q.submitterId) >= 0);
}

function bridgeWorldById(lin, id) {
  if (!id) return null;
  return lin.worlds.find((w) => w && typeof w === "object" && w.id === id) || null;
}

// A World id from the body: worldId, or the id of a caller-supplied World object. The object
// itself is never used; the World is resolved from stored state.
function bridgeWorldIdOf(b) {
  if (typeof b.worldId === "string") return b.worldId.trim();
  if (typeof b.world === "string") return b.world.trim();
  if (b.world && typeof b.world === "object" && typeof b.world.id === "string") return b.world.id.trim();
  return "";
}

function bridgeQuery(req) {
  const q = (req && req.query) || {};
  if (q.worldBridge === "1" || q.worldBridge === 1 || q.worldTemplates === "1" || q.worldTemplates === 1) return q;
  const url = String((req && req.url) || "");
  if (/[?&](worldBridge|worldTemplates)=1(?:&|$)/.test(url)) {
    const out = {};
    url.split("?").slice(1).join("?").split("&").forEach((kv) => {
      const i = kv.indexOf("=");
      const k = i < 0 ? kv : kv.slice(0, i);
      try { out[decodeURIComponent(k)] = i < 0 ? "" : decodeURIComponent(kv.slice(i + 1)); } catch (e) { out[k] = ""; }
    });
    return out;
  }
  return null;
}

async function bridgeGet(req, res, q) {
  const B = require("./_world-bridge");
  if (q.worldTemplates === "1" || q.worldTemplates === 1) {
    const id = lineageId(q.templateId !== undefined ? q.templateId : q.id);
    if (id) {
      const t = B.getStarterTemplate(id);
      if (!t) return bridgeReply(res, 404, { ok: false, code: "template_not_found", error: "Starter World template not found." });
      return bridgeReply(res, 200, { ok: true, template: t });
    }
    return bridgeReply(res, 200, { ok: true, templates: B.listStarterTemplates() });
  }
  const viewer = worldViewer(req);
  if (!viewer.signedIn) return bridgeReply(res, 401, { ok: false, error: "Sign in first." });
  if (!viewer.proven) return bridgeReply(res, 403, require("./_account").signInAgain());
  const lin = bridgeLineage();
  const actor = bridgeActor(viewer.account, { entityId: q.entityId }, lin);
  const st = bridgeState();
  const cardId = lineageId(q.cardId !== undefined ? q.cardId : q.id);
  if (cardId) {
    const card = B.getBridgeCard(st, cardId, actor);
    if (!card) return bridgeReply(res, 404, { ok: false, code: "card_not_found", error: "Decision Card not found." });
    return bridgeReply(res, 200, { ok: true, card: card, queueCard: B.toQueueDecisionCard(card) });
  }
  const query = { actor: actor };
  if (typeof q.worldId === "string" && q.worldId) query.worldId = q.worldId;
  if (typeof q.status === "string" && q.status) query.status = q.status;
  const r = B.listBridgeCards(st, query);
  if (!r.ok) return bridgeFail(res, r);
  return bridgeReply(res, 200, { ok: true, cards: r.cards, queueCards: r.cards.map((c) => B.toQueueDecisionCard(c)) });
}

async function bridgeAction(req, res, body, action) {
  const B = require("./_world-bridge");
  const W = require("./_worlds");
  const b = body && typeof body === "object" ? body : {};
  const viewer = worldViewer(req);
  const readOnly = BRIDGE_READS.indexOf(action) >= 0;
  const needsSession = !readOnly || action === "world-bridge-list" || action === "world-bridge-get";
  if (needsSession) {
    if (!viewer.signedIn) return bridgeReply(res, 401, { ok: false, error: "Sign in first." });
    if (!viewer.proven) return bridgeReply(res, 403, require("./_account").signInAgain());
  }
  const acc = viewer.proven ? viewer.account : null;
  if (needsSession && !acc) return bridgeReply(res, 403, require("./_account").signInAgain());
  const lin = bridgeLineage();
  const actor = bridgeActor(acc, b, lin);
  let r;
  let out;

  if (action === "world-template-list") {
    out = { ok: true, templates: B.listStarterTemplates() };
  } else if (action === "world-template-get") {
    const t = B.getStarterTemplate(lineageId(b.templateId !== undefined ? b.templateId : b.id));
    if (!t) return bridgeReply(res, 404, { ok: false, code: "template_not_found", error: "Starter World template not found." });
    out = { ok: true, template: t };
  } else if (action === "world-template-details") {
    const wid = bridgeWorldIdOf(b);
    const w = bridgeWorldById(lin, wid);
    if (!w || !worldCanRead(w, acc)) return bridgeReply(res, 404, { ok: false, code: "world_not_found", error: "World not found." });
    const details = B.starterTemplateDetailsForWorld(w);
    out = { ok: true, world: w.id, templateId: details ? (typeof w.templateId === "string" && w.templateId ? w.templateId : w.lineage.templateId) : null, templateDetails: details };
  } else if (action === "world-template-instantiate") {
    W.ensureWorldsStore(mem);
    const overrides = b.overrides && typeof b.overrides === "object" && !Array.isArray(b.overrides) ? b.overrides : (b.overrides === undefined ? undefined : b.overrides);
    // Humans and the team start Worlds as themselves. Every non-human session (ai, si, or an
    // unknown kind) fails closed with the world-create refusal, even when it names a stored
    // active entity this account sponsors. A human may still start a World through its own
    // active AI Worker; the core records that worker, and the World stays owned by the human.
    let instActor = actor;
    const named = lineageId(b.entityId !== undefined ? b.entityId : b.guestEntityId);
    const sessionHuman = !!actor && (actor.team === true || actor.kind === "human");
    if (!sessionHuman) {
      return bridgeReply(res, 403, { ok: false, code: "not_human_sponsor", error: "Only a human sponsor or the official AIA team can change Worlds." });
    } else if (named && actor && actor.entityId && actor.kind === "human") {
      instActor = { kind: actor.entityKind || "ai", entityId: actor.entityId, sponsorId: actor.sponsorId, team: false };
    }
    r = B.instantiateStarterTemplate(mem, lineageId(b.templateId !== undefined ? b.templateId : b.id), instActor, overrides);
    if (!r.ok) return bridgeFail(res, r);
    const view = worldView(W, r.world, acc) || {};
    view.templateId = r.templateId;
    out = { ok: true, world: view, templateId: r.templateId, templateDetails: r.templateDetails };
  } else if (action === "world-bridge-submit") {
    const st = bridgeState();
    const wid = bridgeWorldIdOf(b);
    const w = bridgeWorldById(lin, wid);
    if (w && bridgeLinkedQuarantine(st, lin, w, actor)) {
      r = { ok: false, status: 403, code: "entity_quarantined", error: "This submitter is quarantined in this World." };
    } else {
      r = B.submitWorldOutput(st, { worldId: wid, lineageState: lin, actor: actor, outputKind: b.outputKind, title: b.title, summary: b.summary, payload: b.payload });
    }
    if (!r.ok) {
      // A World this caller may not read (and holds no Guest Pass for) answers exactly like an unknown id.
      const canRead = !!w && worldCanRead(w, acc);
      const owns = !!w && !!actor && (actor.team === true || (!!actor.sponsorId && w.ownerSponsorId === actor.sponsorId));
      let guest = false;
      if (w && actor && actor.entityId) {
        const g = require("./_world-lineage").checkGuestAccess(lin, { worldId: w.id, guestEntityId: actor.entityId, requiredScope: "observe", world: w });
        guest = !!g && g.ok === true;
      }
      if (!canRead && !owns && !guest) return bridgeReply(res, 404, { ok: false, code: "world_not_found", error: "World not found." });
      return bridgeFail(res, r);
    }
    out = { ok: true, card: r.card };
  } else if (action === "world-bridge-list") {
    const st = bridgeState();
    const query = { actor: actor };
    if (typeof b.worldId === "string" && b.worldId) query.worldId = b.worldId;
    if (typeof b.status === "string" && b.status) query.status = b.status;
    r = B.listBridgeCards(st, query);
    if (!r.ok) return bridgeFail(res, r);
    out = { ok: true, cards: r.cards, queueCards: r.cards.map((c) => B.toQueueDecisionCard(c)) };
  } else if (action === "world-bridge-get") {
    const st = bridgeState();
    const card = B.getBridgeCard(st, lineageId(b.cardId !== undefined ? b.cardId : b.id), actor);
    if (!card) return bridgeReply(res, 404, { ok: false, code: "card_not_found", error: "Decision Card not found." });
    out = { ok: true, card: card, queueCard: B.toQueueDecisionCard(card) };
  } else if (action === "world-bridge-decide") {
    const st = bridgeState();
    r = B.decideBridgeCard(st, { cardId: lineageId(b.cardId !== undefined ? b.cardId : b.id), decision: b.decision, note: b.note, actor: actor, lineageState: lin }, undefined);
    if (!r.ok) return bridgeFail(res, r);
    out = { ok: true, card: r.card, cascadeStoppedIds: r.cascadeStoppedIds };
  } else if (action === "world-bridge-clear-quarantine") {
    const st = bridgeState();
    r = B.clearQuarantine(st, { worldId: lineageId(b.worldId), submitterId: lineageId(b.submitterId), actor: actor }, undefined);
    if (!r.ok) return bridgeFail(res, r);
    out = { ok: true, quarantine: r.quarantine };
  }

  if (!out) return bridgeReply(res, 400, { ok: false, code: "bad_request", error: "Unknown Queue Bridge action." });
  if (!readOnly) {
    refreshSession(req, res);
    await save();
  }
  return bridgeReply(res, 200, out);
}

function refreshSession(req, res) {
  if (req && req.__aiaSessionToken && typeof lib.sessionCookie === "function") {
    res.setHeader("Set-Cookie", lib.sessionCookie(req.__aiaSessionToken));
  }
}

function sessionTokenOf(req) {
  return String((req && req.__aiaSessionToken) || (req && req.headers && req.headers["x-session"]) || lib.parseCookies(req).aia_session || "").trim();
}

function safeAccount(acc) {
  if (!acc) return null;
  return {
    id: acc.id,
    slug: acc.slug || "",
    name: acc.name || "",
    ownerName: acc.ownerName || "",
    email: acc.email || "",
    phone: acc.phone || "",
    city: acc.city || "",
    state: acc.state || "",
    timezone: acc.timezone || "",
    hours: acc.hours || "",
    note: acc.note || "",
    preferredDesk: acc.preferredDesk || "",
    photoUrl: acc.photoUrl || "",
    createdAt: acc.createdAt || "",
    plan: acc.plan || "pro",
    billing: Object.assign({}, acc.billing || {}, { charged: false, status: "free" }),
    desks: Array.isArray(acc.desks) ? acc.desks.slice() : [],
    memberDesks: Array.isArray(acc.memberDesks) ? acc.memberDesks.slice() : [],
    hasPassword: !!acc.password,
    mfaOn: !!acc.mfaOn,
    handle: acc.handle || "",
    at: acc.handle ? acc.handle + ".aia" : "",
    aia: acc.aia || (acc.handle ? acc.handle + ".aia" : ""),
    internet: "AIA Internet",
    chain: false,
    owned: false,
    walletAddress: acc.walletAddress || "",
    walletChainId: acc.walletChainId || 0,
    wallet: require("./_connect-wallet").publicOf(acc, null),
    aiaReviewer: !!acc.aiaReviewer,
    mail: require("./_aia-mail").listForAccount(acc),
    mx: require("./_aia-mail").statusOf()
  };
}

function safePerson(person) {
  if (!person) return null;
  return {
    id: person.id,
    name: person.name || "",
    role: person.role || "",
    kind: person.kind || "",
    status: person.status || "approved",
    email: person.email || "",
    accountId: person.accountId || "",
    can: person.can || undefined,
    createdAt: person.createdAt || "",
    approvedAt: person.approvedAt || null
  };
}

// acc: the proven account exporting. A desk it does not own shows other seats as name and role only.
function safeDesk(row, acc) {
  if (!row) return null;
  const owns = !!(acc && (row.accountId === acc.id || (acc.desks || []).indexOf(row.slug) >= 0));
  return {
    slug: row.slug,
    name: row.name || "",
    biz: row.biz || row.name || row.slug,
    city: row.city || "",
    model: row.model || "",
    does: row.does || "",
    createdAt: row.createdAt || "",
    closed: !!row.closed,
    listed: row.listed === true,
    visibility: row.visibility || (row.listed ? "public" : "private"),
    nouns: lib.ensureNouns(row),
    rules: lib.ensureRules(row),
    people: owns ? (row.people || []).map(safePerson).filter(Boolean)
      : lib.seatsFor((row.people || []).find((p) => p && acc && p.accountId && p.accountId === acc.id) || null, row.people, safePerson, acc && acc.id).filter(Boolean)
  };
}

function accountExport(acc, current, currentToken) {
  const slugs = Array.from(new Set([].concat(acc && acc.desks || [], acc && acc.memberDesks || [], current && current.slug || []).filter(Boolean)));
  return {
    format: "aia.account.v1",
    exportedAt: new Date().toISOString(),
    account: safeAccount(acc),
    desks: slugs.map((slug) => safeDesk((mem.workspaces || []).find((w) => w && w.slug === slug), acc)).filter(Boolean),
    approvals: (mem.approvals || []).filter((a) => a && slugs.indexOf(a.slug) >= 0).map((a) => Object.assign({}, a)),
    sessions: typeof lib.listSessions === "function" ? lib.listSessions({ accountId: acc && acc.id, currentToken }) : []
  };
}

const ACCOUNT_WRITES = ["attach", "plan", "subscribe", "password", "details", "profile", "mint", "logout-all", "mfa", "handle", "at",
  "mail-add", "add-mail", "save-mail", "mail-remove", "remove-mail", "wallet", "connect-wallet", "disconnect-wallet",
  "reviewer", "aia-reviewer", "link-provider", "unlink-provider"];

function authAccount(req) {
  const slug = workspaceOf(req);
  const found = personOf(req, slug);
  if (!found.workspace || !found.person) return { found, account: null };
  return { found, account: homeAccount(found.person, found.workspace, req) };
}

function accountHome(acc, person, req) {
  return proHome(acc, person, require("./_connect-wallet").currentSession(req));
}

async function accountHomeJson(acc, person, req, opts) {
  const home = accountHome(acc, person, req);
  // No account id, no session list (an unfiltered listSessions would be every account's sessions).
  home.sessions = typeof lib.listSessions === "function" && acc && acc.id
    ? lib.listSessions({
      accountId: acc && acc.id,
      currentToken: (opts && opts.currentToken) || sessionTokenOf(req)
    })
    : [];
  const tld = require("./_aia-tld");
  try {
    if (opts && opts.peek) {
      home.aiaTld = tld.peek(home.wallet);
      tld.ensure().catch(function () {});
    } else {
      home.aiaTld = await tld.forWallet(home.wallet);
    }
  } catch (e) {
    home.aiaTld = tld.emptyPublic(home.wallet);
  }
  return home;
}

// Attach: does this request prove it owns the named desk `row`? Only by that desk's own proof:
// it is the desk this owner is signed into, or it is already this account's own desk, or that
// desk's owner seat opens for this request's session or owner code (body pin/code or X-Pin, read
// as that desk's code by personOf), or its own account's password. A helper seat proves nothing.
function provesTargetOwner(req, body, found, account, row) {
  if (!row || !found || !found.workspace) return false;
  if (row.slug === found.workspace.slug) return true;
  const deskId = lib.deskAccountIdOf(row);
  const mineId = (account && account.id) || lib.deskAccountIdOf(found.workspace);
  if (deskId && mineId && deskId === mineId) return true;
  const headers = Object.assign({}, req.headers || {}, {
    "x-workspace": row.slug,
    "x-pin": String(body.pin || body.code || (req.headers && req.headers["x-pin"]) || "")
  });
  const there = personOf(Object.assign({}, req, { headers, query: {} }), row.slug);
  if (there.workspace === row && there.person && isOwner(there.person)) return true;
  const pw = String(body.password || body.pass || "");
  const deskAcc = pw && deskId ? (mem.accounts || []).find((a) => a && a.id === deskId) : null;
  return !!(deskAcc && deskAcc.password && passwordMatches(deskAcc.password, pw));
}

module.exports = async function handler(req, res) {
  cors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  await ready();
  ensureAccount();
  if (await require("./_account-settings").handle(req, res)) return;

  if (req.method === "GET") {
    const wq = worldsQuery(req);
    if (wq) return worldsGet(req, res, wq);
    const lq = lineageQuery(req);
    if (lq) return lineageGet(req, res, lq);
    const bq = bridgeQuery(req);
    if (bq) return bridgeGet(req, res, bq);
    if (require("./_account-doors").handleGet(req, res)) return;
    const slug = workspaceOf(req);
    const found = personOf(req, slug);
    if (found.pending) {
      return res.status(403).json({ ok: false, pending: true, error: "That seat is waiting on the owner." });
    }
    if (found.person) {
      const acc = homeAccount(found.person, found.workspace, req);
      if (acc) {
        refreshSession(req, res);
        return res.status(200).json(await accountHomeJson(acc, found.person, req));
      }
    }
    const pin = (req.headers && req.headers["x-pin"]) || "";
    const via = loginAccount(slug, pin);
    // A helper seat (or a desk-code member login) with no account its own sign-in proved never reads
    // an account home: never the desk owner's (the old fallback below), never a stub. Sign in again.
    const helperSeat = (p) => !!p && !isOwner(p) && !/_owner$/.test(String(p.id || ""));
    if ((via.ok && via.memberLogin) || (!(via.ok) && helperSeat(found.person))) return res.status(403).json(require("./_account").signInAgain());
    if (via.ok) {
      const owner = via.person || (via.desk && via.desk.people || []).find((p) => p && p.role === "owner") || { name: via.account.ownerName, role: "owner", kind: "owner" };
      return res.status(200).json(await accountHomeJson(via.account, owner, req));
    }
    if (!found.workspace || !found.person) {
      return res.status(401).json({ ok: false, error: "Account name, desk code, or email does not match." });
    }
    return res.status(200).json(await accountHomeJson(accountForDesk(found.workspace), found.person, req));
  }

  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Use GET or POST." });
  }

  const body = await readBody(req);
  const action = String(body.action || "login").toLowerCase();

  // A helper seat holding an account, on a session that account's own sign-in did not make:
  // every account change asks to sign in again. Sign-in, logout and the door list stay open.
  if (["login", "open", "save", "logout", "providers", "oauth-start", "oauth-ask", "ask-other", "oauth-finish"].indexOf(action) < 0) {
    const pre = personOf(req, workspaceOf(req));
    const accountMod = require("./_account");
    if (pre.person && accountMod.needsSignIn(pre.person, pre.workspace, req)) return res.status(403).json(accountMod.signInAgain());
  }
  // Every account change needs this account's own password sign-in; a desk code or a desk-code
  // session alone gets signInAgain() before anything is written (accountMod.writeRefused).
  // Invalid accountKind is a plain 400 before the proof gate, and it writes nothing.
  // A mint that names a real kind is the sign-up kind path: it answers here (an
  // existing account keeps the kind it already stored). A mint with no accountKind
  // stays on the proof gate below.
  if (action === "mint") {
    if (!require("./_account-settings").accountKindFrom(body.accountKind)) return res.status(400).json({ ok: false, error: "Account kind must be human, ai, or si." });
  }
  if (VOICE_KEY_ACTIONS.indexOf(action) >= 0) return voiceKeyAction(req, res, body, action);
  if (AI_WORKER_ACTIONS.indexOf(action) >= 0) return aiWorkerAction(req, res, body, action);
  if (WORLD_ACTIONS.indexOf(action) >= 0) return worldsAction(req, res, body, action);
  if (LINEAGE_ACTIONS.indexOf(action) >= 0) return lineageAction(req, res, body, action);
  if (BRIDGE_ACTIONS.indexOf(action) >= 0) return bridgeAction(req, res, body, action);
  if (ACCOUNT_WRITES.indexOf(action) >= 0) {
    const w = authAccount(req);
    const refused = w.found.person ? require("./_account").writeRefused(req, w.account, action, body) : null;
    const kindMint = action === "mint" && body && Object.prototype.hasOwnProperty.call(body, "accountKind");
    if (refused && !kindMint) return res.status(403).json(refused);
  }
  if (await require("./_account-doors").handlePost(req, res, body, { authAccount, save })) return;

  if (action === "login" || action === "open" || action === "save") {
    const name = body.account || body.slug || body.biz || body.name || workspaceOf(req);
    const pin = body.pin || (req.headers && req.headers["x-pin"]) || "";
    const extra = {
      email: body.email || (looksLikeEmail(name) ? name : ""),
      password: body.password || body.pass || "",
      desk: body.slug || body.biz || workspaceOf(req)
    };
    const via = loginAccount(name, pin, extra);
    if (!via.ok) return res.status(via.status || 401).json({ ok: false, pending: !!via.pending, locked: !!via.locked, error: via.error });
    const who = via.person || (via.desk && via.desk.people || []).find((p) => p && p.role === "owner") || {
      name: via.account.ownerName, role: "owner", kind: "owner"
    };
    const session = typeof lib.issueSession === "function" ? lib.issueSession(who, via.desk, via.account, req, via.emailLogin ? "password" : "") : null;
    if (session && typeof lib.sessionCookie === "function") res.setHeader("Set-Cookie", lib.sessionCookie(session.token));
    if (via.account && (aiaAdmin.isReviewerDesk(via.desk) || aiaAdmin.isPlatformAccount(via.account))) {
      aiaAdmin.stampAdminAccount(via.account);
    }
    await save();
    const home = await accountHomeJson(via.account, who, req, { peek: true, currentToken: session && session.token });
    return res.status(200).json(Object.assign({ savedLogin: true, session }, home));
  }

  if (action === "attach") {
    const { found, account } = authAccount(req);
    if (!found.workspace || !isOwner(found.person)) {
      return res.status(403).json({ ok: false, error: "Owner desk code required to attach a desk." });
    }
    const other = String(body.desk || body.slug || "").trim();
    if (!other) return res.status(400).json({ ok: false, error: "Name the desk to attach." });
    const want = lib.slugify(other);
    const row = (mem.workspaces || []).find((w) => w && w.slug === want);
    // Only a proven owner of the named desk may attach it. A missing desk and an unproven one get
    // the same reply (so it never says the desk exists), and nothing is written.
    if (!row || !provesTargetOwner(req, body, found, account, row)) return res.status(404).json({ ok: false, error: "No desk with that name." });
    const acc = account || accountForDesk(found.workspace);
    acc.desks = acc.desks || [];
    if (acc.desks.indexOf(row.slug) < 0) acc.desks.push(row.slug);
    row.accountId = acc.id;
    refreshSession(req, res);
    await save();
    return res.status(200).json(accountHome(acc, found.person, req));
  }

  if (action === "plan" || action === "subscribe") {
    const { found, account } = authAccount(req);
    if (!found.workspace || !isOwner(found.person)) {
      return res.status(403).json({ ok: false, error: "Owner desk code required to switch the plan." });
    }
    const acc = account || accountForDesk(found.workspace);
    const made = switchPlan(acc, body.plan || body.id || body.name, found.person);
    if (!made.ok) return res.status(made.status || 400).json({ ok: false, error: made.error });
    refreshSession(req, res);
    await save();
    const home = accountHome(acc, found.person, req);
    return res.status(200).json(Object.assign(home, {
      hint: made.plan.name + " is active. Still free. Features follow this plan."
    }));
  }

  if (action === "password" || action === "details" || action === "profile") {
    const { found, account } = authAccount(req);
    if (!found.workspace || !found.person) {
      return res.status(401).json({ ok: false, error: "Sign in first." });
    }
    const acc = account;
    if (!acc) return res.status(404).json({ ok: false, error: "No AIA account on this login." });
    if (action === "password") {
      // Unproven here only as the first claim (no password, no email yet): both in one write.
      if (!require("./_account").provenFor(req, acc)) {
        const made = require("./_account").claimFirst(acc, body);
        if (!made.ok) return res.status(made.status || 400).json({ ok: false, error: made.error });
        refreshSession(req, res);
        await save();
        return res.status(200).json({ ok: true, hasPassword: true, email: acc.email || "", hint: "Email and password can now open this account." });
      }
      if (acc.password) {
        const current = String(body.current || body.old || "");
        const viaPw = current && passwordMatches(acc.password, current);
        const viaPin = current && acc.pin && acc.pin === lib.hashPin(current);
        if (!viaPw && !viaPin) {
          return res.status(401).json({ ok: false, error: "Current password or desk code does not match." });
        }
      }
      const set = setAccountPassword(acc, body.password || body.next);
      if (!set.ok) return res.status(400).json({ ok: false, error: set.error });
      // Slice C: changing the account password turns off every voice key on it.
      revokeVoiceKeys(acc);
      if (body.email && looksLikeEmail(body.email)) {
        const applied = applyAccountDetails(acc, { email: body.email });
        if (applied && applied.ok === false) return res.status(409).json({ ok: false, error: applied.error });
      }
      refreshSession(req, res);
      await save();
      return res.status(200).json({ ok: true, hasPassword: true, email: acc.email || "", hint: "Email and password can now open this account." });
    }
    if (body.name) found.person.name = String(body.name).trim().slice(0, 80);
    const applied = applyAccountDetails(acc, body);
    if (applied && applied.ok === false) return res.status(400).json({ ok: false, error: applied.error });
    refreshSession(req, res);
    await save();
    return res.status(200).json(Object.assign(accountHome(acc, found.person, req), { hint: "Account details saved." }));
  }

  if (action === "mint") {
    const { found } = authAccount(req);
    if (!found.workspace || !isOwner(found.person)) {
      return res.status(403).json({ ok: false, error: "Owner desk code required." });
    }
    const acc = createOwnerAccount(body, found.workspace, req);
    refreshSession(req, res);
    await save();
    return res.status(200).json({ ok: true, plan: publicPlan(acc), account: { id: acc.id, name: acc.name } });
  }

  if (action === "sessions") {
    const { found, account } = authAccount(req);
    if (!found.workspace || !found.person || !account) {
      return res.status(401).json({ ok: false, error: "Sign in first." });
    }
    refreshSession(req, res);
    return res.status(200).json({ ok: true, sessions: lib.listSessions({ accountId: account.id, currentToken: sessionTokenOf(req) }) });
  }

  if (action === "logout") {
    const token = sessionTokenOf(req);
    const removed = token && typeof lib.revokeSession === "function" ? lib.revokeSession(token) : 0;
    if (typeof lib.clearSessionCookie === "function") res.setHeader("Set-Cookie", lib.clearSessionCookie());
    await save();
    return res.status(200).json({ ok: true, loggedOut: true, removed });
  }

  if (action === "logout-all") {
    const { found, account } = authAccount(req);
    if (!found.workspace || !found.person || !account) {
      return res.status(401).json({ ok: false, error: "Sign in first." });
    }
    const removed = typeof lib.revokeSession === "function" ? lib.revokeSession("", { accountId: account.id }) : 0;
    // Slice C: signing out everywhere turns off every voice key on this account.
    revokeVoiceKeys(account);
    if (typeof lib.clearSessionCookie === "function") res.setHeader("Set-Cookie", lib.clearSessionCookie());
    await save();
    return res.status(200).json({ ok: true, loggedOut: true, all: true, removed });
  }

  if (action === "export") {
    const { found, account } = authAccount(req);
    if (!found.workspace || !found.person || !account) {
      return res.status(401).json({ ok: false, error: "Sign in first." });
    }
    refreshSession(req, res);
    return res.status(200).json({ ok: true, pack: accountExport(account, found.workspace, sessionTokenOf(req)) });
  }

  if (action === "mfa") {
    const { found, account } = authAccount(req);
    if (!found.workspace || !found.person || !account) {
      return res.status(401).json({ ok: false, error: "Sign in first." });
    }
    const on = body.on !== false && body.on !== "false" && body.enabled !== false && body.enabled !== "false";
    if (on) {
      return res.status(409).json({ ok: false, hold: true, error: "Two-step sign-in is off for now." });
    }
    account.mfaOn = false;
    refreshSession(req, res);
    await save();
    return res.status(200).json({ ok: true, hold: true, mfaOn: false, hint: "Two-step sign-in stays off for now." });
  }

  if (action === "handle" || action === "at") {
    const { found, account } = authAccount(req);
    if (!found.workspace || !found.person || !account) {
      return res.status(401).json({ ok: false, error: "Sign in first." });
    }
    if (!isOwner(found.person)) {
      return res.status(403).json({ ok: false, error: "Owner desk code required to set the handle." });
    }
    const allow = aiaAdmin.isReviewerDesk(found.workspace) || aiaAdmin.isPlatformAccount(account);
    const set = aiaAdmin.setAccountHandle(account, body.aia || body.aiaName || body.handle || body.at || body.name, { allowReserved: allow });
    if (!set.ok) return res.status(set.status || 409).json({ ok: false, error: set.error });
    if (set.handle === "aia") {
      found.workspace.aiaReviewer = true;
      found.workspace.reviewer = true;
    }
    refreshSession(req, res);
    await save();
    return res.status(200).json(Object.assign(accountHome(account, found.person, req), { handle: set.handle, at: (set.handle || "") + ".aia", aia: (set.handle || "") + ".aia", internet: "AIA Internet", chain: false, owned: false, reviewer: !!set.aiaReviewer, hint: "AIA Internet name is " + (set.handle === "aia" ? "aia.aia" : (set.handle + ".aia")) + ". Names on this desk now. Connect a browser wallet on Account for identity. Minting and Bridge are off for now." }));
  }

  if (action === "mail" || action === "aia-mail" || action === "mail-identity" || action === "create-mail" || action === "mail-create" || action === "mail-list") {
    const { found, account } = authAccount(req);
    if (!found.workspace || !found.person || !account) {
      return res.status(401).json({ ok: false, error: "Sign in first." });
    }
    const mail = require("./_aia-mail");
    if (mail.wantsSend(body) || action === "mail-send") {
      return res.status(409).json(mail.sendHold());
    }
    refreshSession(req, res);
    return res.status(200).json(Object.assign(accountHome(account, found.person, req), {
      mail: mail.listForAccount(account),
      mx: mail.statusOf(),
      note: mail.HOLD_NOTE
    }));
  }

  if (action === "mail-add" || action === "add-mail" || action === "save-mail") {
    const { found, account } = authAccount(req);
    if (!found.workspace || !found.person || !account) {
      return res.status(401).json({ ok: false, error: "Sign in first." });
    }
    if (!isOwner(found.person)) {
      return res.status(403).json({ ok: false, error: "Owner desk code required to create a .aia email." });
    }
    const mail = require("./_aia-mail");
    if (mail.wantsSend(body)) return res.status(409).json(mail.sendHold());
    const wantSlug = lib.slugify(body.desk || body.workspace || body.slug || (found.workspace && found.workspace.slug) || "");
    const desk = (mem.workspaces || []).find((w) => w && w.slug === wantSlug) || found.workspace;
    const made = mail.createIdentity(account, desk, body);
    if (!made.ok) return res.status(made.status || 400).json({ ok: false, error: made.error, mx: mail.statusOf() });
    refreshSession(req, res);
    await save();
    return res.status(200).json(Object.assign(accountHome(account, found.person, req), {
      ok: true,
      identity: made.identity,
      mail: made.mail,
      mx: mail.statusOf(),
      hint: (made.identity && made.identity.address) + " is on this account. Identities work on the desk now. Internet mail is off until mail delivery is connected."
    }));
  }

  if (action === "mail-remove" || action === "remove-mail") {
    const { found, account } = authAccount(req);
    if (!found.workspace || !found.person || !account) {
      return res.status(401).json({ ok: false, error: "Sign in first." });
    }
    if (!isOwner(found.person)) {
      return res.status(403).json({ ok: false, error: "Owner desk code required to remove a .aia email." });
    }
    const mail = require("./_aia-mail");
    const gone = mail.removeIdentity(account, body.id || body.address || body.email || body.mail);
    if (!gone.ok) return res.status(gone.status || 400).json({ ok: false, error: gone.error });
    refreshSession(req, res);
    await save();
    return res.status(200).json(Object.assign(accountHome(account, found.person, req), {
      ok: true,
      removed: gone.removed,
      mail: gone.mail,
      mx: mail.statusOf(),
      hint: (gone.removed || "That identity") + " is off this account."
    }));
  }

  if (action === "mail-send" || action === "send-mail") {
    return res.status(409).json(require("./_aia-mail").sendHold());
  }

  if (action === "wallet" || action === "connect-wallet" || action === "disconnect-wallet") {
    const { found, account } = authAccount(req);
    if (!found.workspace || !found.person || !account) {
      return res.status(401).json({ ok: false, error: "Sign in first." });
    }
    const connect = require("./_connect-wallet");
    const sessionRow = connect.currentSession(req);
    const off = action === "disconnect-wallet" || body.off === true || body.off === "true" || body.disconnect === true;
    const made = off
      ? connect.clearConnect(account, sessionRow, found.person)
      : connect.applyConnect(account, sessionRow, found.person, body);
    if (!made.ok) return res.status(made.status || 400).json({ ok: false, error: made.error, wallet: connect.publicOf(account, sessionRow) });
    if (typeof lib.log === "function") {
      lib.log("Pipe", off ? "wallet revoked" : "wallet bound", "OK", found.workspace && found.workspace.slug);
    }
    refreshSession(req, res);
    await save();
    return res.status(200).json(Object.assign(accountHome(account, found.person, req), {
      ok: true,
      wallet: made.wallet,
      hint: off
        ? "Disconnected. Address cleared on this desk session. Collect stays HOLD."
        : "Your wallet saved on this desk session. AIA does not hold keys. Collect and pack pay stay HOLD. .aia Register when Bridge unlocks."
    }));
  }

  if (action === "aia-quote" || action === "register-quote" || action === "aia-encode" || action === "register-encode") {
    const { found, account } = authAccount(req);
    if (!found.workspace || !found.person || !account) {
      return res.status(401).json({ ok: false, error: "Sign in first." });
    }
    const connect = require("./_connect-wallet");
    const register = require("./_aia-register");
    const wallet = connect.publicOf(account, connect.currentSession(req));
    const owner = body.owner || body.walletAddress || body.address || (wallet && wallet.address) || "";
    if (!wallet.connected || !wallet.address) {
      return res.status(400).json({ ok: false, error: "Connect a wallet first. Register uses that address as owner.", collect: "hold", mint: false });
    }
    if (!owner || connect.normalizeAddress(owner) !== connect.normalizeAddress(wallet.address)) {
      return res.status(400).json({ ok: false, error: "Owner must be the connected wallet.", collect: "hold", mint: false });
    }
    const plan = register.encodePlan(Object.assign({}, body, { owner: owner }));
    if (!plan.ok) return res.status(plan.status || 400).json(plan);
    refreshSession(req, res);
    return res.status(200).json(Object.assign(plan, {
      wallet: wallet,
      aiaTld: require("./_aia-tld").peek(wallet)
    }));
  }

  if (action === "reviewer" || action === "aia-reviewer") {
    const { found, account } = authAccount(req);
    if (!found.workspace || !isOwner(found.person) || !account) {
      return res.status(403).json({ ok: false, error: "Owner desk code required." });
    }
    const allow = aiaAdmin.isReviewerDesk(found.workspace) || aiaAdmin.isPlatformAccount(account);
    if (!allow) return res.status(403).json({ ok: false, error: "AIA reviewer is for the AIA desk." });
    if (body.off === true || body.off === "true") {
      account.aiaReviewer = false;
      found.workspace.aiaReviewer = false;
    } else {
      aiaAdmin.stampAdminAccount(account);
      found.workspace.aiaReviewer = true;
      found.workspace.reviewer = true;
    }
    refreshSession(req, res);
    await save();
    return res.status(200).json({ ok: true, reviewer: !!account.aiaReviewer, handle: account.handle || "", at: account.handle ? "@" + account.handle : "", charged: false, hint: account.aiaReviewer ? "AIA review queue is on this desk." : "Reviewer off." });
  }

  return res.status(400).json({
    ok: false,
    error: "Unknown account action.",
    actions: ["login", "open", "save", "attach", "plan", "mint", "password", "details", "handle", "reviewer", "logout", "logout-all", "sessions", "export", "mfa", "providers", "oauth-start", "ask-other", "link-provider", "unlink-provider", "mail", "mail-add", "mail-remove", "wallet", "connect-wallet", "disconnect-wallet", "aia-quote", "aia-encode"]
  });
};
