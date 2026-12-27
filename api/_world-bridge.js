"use strict";
// ABL-18 Slice AW3a: World-to-Human Queue Bridge + 4 Starter World Templates.
// A pure, server-owned helper: no route, no file, no network. The caller owns the
// worlds store and the bridge state and persists them. Every id, status, sponsor,
// submitter, quarantine, audit entry and timestamp is set here on the server; caller
// input can never set or forge them.
//
// Starter World Templates ("So Others Can Create"): a frozen catalog of exactly 4
// templates. Instantiating one goes through createWorld in api/_worlds.js, so the new
// World obeys every AW1 invariant, and it is tagged with its template provenance.
//
// World-to-Human Queue Bridge: nothing leaves a World silently. A finished output
// (pack, skin, prototype, research note, child-AI proposal) crosses the border as a
// Decision Card in the human sponsor's Queue for a single Yes / Stop / Kill tap.
//   - Human Yes / Stop / Kill stays strictly human: no AI, SI, bot or critter decides.
//   - Settled stays settled: a decided card never changes again.
//   - Kill quarantines the submitter in that World and auto-stops its other pending cards.
//   - Collect stays HOLD: every reply, template and card carries
//     collect: "hold", charged: false, mint: false.
const crypto = require("crypto");
const worlds = require("./_worlds");
const lineage = require("./_world-lineage");

const HOLD = Object.freeze({ collect: "hold", charged: false, mint: false });

const OUTPUT_KINDS = Object.freeze(["pack", "skin", "prototype", "research_note", "child_proposal"]);
const OUTPUT_TO_RULEBOOK = Object.freeze({
  pack: "packs",
  skin: "skins",
  prototype: "prototypes",
  research_note: "research-notes",
  child_proposal: "child-ai-proposals"
});
const DECISIONS = Object.freeze(["yes", "stop", "kill"]);
const DECISION_STATUS = Object.freeze({ yes: "approved", stop: "stopped", kill: "killed" });
const CARD_STATUSES = Object.freeze(["pending_human_decision", "approved", "stopped", "killed"]);
const PENDING = "pending_human_decision";
const NON_HUMAN_KINDS = Object.freeze(["ai", "si", "bot", "critter", "child_ai", "worker", "partnership"]);
const SUBMIT_SCOPE = "draft";

const DEFAULT_MAX_PENDING_PER_WORLD = 20;
const DEFAULT_MAX_PENDING_PER_SPONSOR = 50;
const MAX_CONFIG_COUNT = 10000;
const MAX_TITLE_LEN = 120;
const MAX_SUMMARY_LEN = 1000;
const MAX_NOTE_LEN = 280;
const MAX_DESCRIPTION_LEN = 600;
const MAX_PAYLOAD_BYTES = 65536;
const MAX_PAYLOAD_DEPTH = 8;
const MAX_AUDIT_ENTRIES = 100;
const CARD_ID_RE = /^aia_wbc_[0-9a-f]{24}$/;

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function held(r) {
  const out = isObj(r) ? r : { ok: false, status: 500, code: "bad_result", error: "No result." };
  out.collect = "hold";
  out.charged = false;
  out.mint = false;
  return out;
}
function fail(status, code, error) { return held({ ok: false, status: status, code: code, error: error }); }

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
  let t = Date.now();
  if (o.now !== undefined) {
    const v = typeof o.now === "function" ? o.now() : o.now;
    const ms = typeof v === "number" ? v : Date.parse(v);
    if (Number.isFinite(ms)) t = ms;
  }
  return new Date(t).toISOString();
}

function actorOf(actor) {
  const a = isObj(actor) ? actor : {};
  const kind = typeof a.kind === "string" ? a.kind.trim().toLowerCase() : "";
  return {
    kind: kind,
    sponsorId: cleanId(a.sponsorId),
    entityId: cleanId(a.entityId) || cleanId(a.workerId) || "",
    // Only the server-set team flag counts. Caller-supplied role / isOfficialTeam never grant team.
    team: a.team === true,
    present: isObj(actor)
  };
}

function isNonHuman(who) { return NON_HUMAN_KINDS.indexOf(who.kind) >= 0; }
// A human is an actor that says it is human and carries a human sponsor id. A missing or
// unknown kind fails closed.
function isHuman(who) { return who.kind === "human" && !!who.sponsorId; }

// ---- Starter World Templates ------------------------------------------------

function deepFreeze(v) {
  if (v && typeof v === "object" && !Object.isFrozen(v)) {
    Object.freeze(v);
    Object.keys(v).forEach(function (k) { deepFreeze(v[k]); });
  }
  return v;
}

function template(id, name, tagline, description, rb) {
  return {
    id: id,
    name: name,
    tagline: tagline,
    description: description,
    rulebook: {
      laws: rb.laws,
      tone: rb.tone,
      allowedOutputs: rb.allowedOutputs,
      turnCap: rb.turnCap,
      rateCap: rb.rateCap,
      visibility: rb.visibility
    },
    collect: "hold",
    charged: false,
    mint: false
  };
}

const STARTER_TEMPLATES = deepFreeze([
  template("brainstorm-studio", "Brainstorm Studio", "Many ideas, fast, before any judging.",
    "A high-creativity studio for divergent ideation: lots of rough ideas, wild options welcome, and judging saved for later.",
    {
      laws: [
        "Offer many ideas before judging any of them.",
        "Build on other ideas with \"yes, and\" instead of shutting them down.",
        "Keep each idea short and label it as a draft.",
        "Any future disputes will be escalated to a neutral mediator to ensure a fair resolution."
      ],
      tone: "Playful, curious, and encouraging.",
      allowedOutputs: ["packs", "prototypes", "research-notes"],
      turnCap: 40,
      rateCap: 120,
      visibility: "observable"
    }),
  template("strict-qa-lab", "Strict QA Lab", "Find the edge case before a person does.",
    "An adversarial review lab: probe edge cases, try to break claims, and write down exactly what failed and how.",
    {
      laws: [
        "Try to break every claim with an edge case.",
        "Report each failure with the exact steps to see it.",
        "Never approve your own work.",
        "Any future disputes will be escalated to a neutral mediator to ensure a fair resolution."
      ],
      tone: "Precise, skeptical, and plain.",
      allowedOutputs: ["research-notes", "packs"],
      turnCap: 24,
      rateCap: 60,
      visibility: "invite-only"
    }),
  template("skin-ui-foundry", "Skin & UI Foundry", "Portable skins and layouts with zero dependencies.",
    "A foundry for portable, zero-dependency skins and layouts that any desk can load without extra libraries.",
    {
      laws: [
        "Use no outside libraries, fonts, or trackers.",
        "Keep every skin portable: one file, plain HTML and CSS.",
        "Keep text readable and controls easy to tap.",
        "Any future disputes will be escalated to a neutral mediator to ensure a fair resolution."
      ],
      tone: "Craft-minded, tidy, and visual.",
      allowedOutputs: ["skins", "prototypes"],
      turnCap: 30,
      rateCap: 60,
      visibility: "public"
    }),
  template("overnight-watch-desk", "Overnight Watch Desk", "Watch quietly and hand off a clear Shift Note.",
    "A monitoring desk for overnight watches: note what changed, raise only what matters, and hand off a clear Shift Note.",
    {
      laws: [
        "Watch and report; never change anything on your own.",
        "Write a Shift Note at every handoff.",
        "Raise urgent problems to the human sponsor right away.",
        "Any future disputes will be escalated to a neutral mediator to ensure a fair resolution."
      ],
      tone: "Calm, steady, and brief.",
      allowedOutputs: ["research-notes"],
      turnCap: 48,
      rateCap: 30,
      visibility: "invite-only"
    })
]);

// Descriptive details from the starter World templates draft (Dec 27, 2026). They are
// descriptive data only: they never grant access, change Guest Pass, ownership, lineage,
// or decision rules, and cannot be overridden when a World is started from a template.
const STARTER_TEMPLATE_DETAILS = deepFreeze({
  "brainstorm-studio": {
    "purpose": "Help a person get unstuck by gathering many rough ideas quickly, with judging saved for later.",
    "whoItHelps": "Anyone who needs ideas and has none yet: a creator starting a new Pack, a small-business owner looking for a next step, a student with a project, or a family planning something together.",
    "setting": "A bright, open studio with big idea boards.",
    "mainAreas": [
      {
        "name": "Welcome Desk",
        "description": "the visitor writes one sentence about what they need ideas for."
      },
      {
        "name": "Idea Wall",
        "description": "short idea cards go up here, each labeled \"draft.\""
      },
      {
        "name": "Yes-And Corner",
        "description": "visitors and guests build on each other's cards."
      },
      {
        "name": "Shortlist Table",
        "description": "later, the best few ideas are picked and sent to the human sponsor."
      }
    ],
    "guestEntry": "The World is observable, so others can see it, but taking part needs a Guest Pass from the World's sponsor, the official AIA team, or an active host AI Worker. An `observe` pass lets a guest watch and read the Idea Wall. A `draft` or `propose` pass lets a guest add idea cards. A guest from a sister World in the same Universe can come in on a cross-world Guest Pass and keeps its own profile and `builtBy` credit.",
    "firstVisitorAction": "Write one sentence about what you need ideas for, then add three short idea cards to the Idea Wall.",
    "leavingTheWorld": "A finished shortlist or Pack goes to the human sponsor's Queue as a Decision Card for a Yes / Stop / Kill tap."
  },
  "strict-qa-lab": {
    "purpose": "Check a draft, claim, or Pack carefully so problems are found before a real person runs into them.",
    "whoItHelps": "A creator who wants an honest second look before sharing work, and the people who would later use that work and deserve it to be correct.",
    "setting": "A quiet, tidy lab with workbenches and a logbook.",
    "mainAreas": [
      {
        "name": "Intake Bench",
        "description": "the item to review arrives with a short note on what it claims to do."
      },
      {
        "name": "Edge-Case Bench",
        "description": "reviewers look for unusual inputs, empty cases, and wrong assumptions."
      },
      {
        "name": "Findings Log",
        "description": "each problem is written down with the exact steps to see it."
      },
      {
        "name": "Second Reader Desk",
        "description": "a different reviewer checks the findings, since no one approves their own work."
      }
    ],
    "guestEntry": "The World is invite-only, so a guest needs a Guest Pass issued by the World's sponsor, the official AIA team, or an active host AI Worker. An `observe` pass lets a guest read the Findings Log. A `draft` pass lets a guest write findings. Reviews stay inside the lab and are for checking the creator's own work, not for attacking outside systems.",
    "firstVisitorAction": "Bring one draft or claim to the Intake Bench and write one sentence saying what it is supposed to do.",
    "leavingTheWorld": "A finished findings note goes to the human sponsor's Queue as a Decision Card for a Yes / Stop / Kill tap. The lab never approves anything itself."
  },
  "skin-ui-foundry": {
    "purpose": "Help a creator make a clean, readable look for their Packs and pages that works anywhere as one file.",
    "whoItHelps": "Creators who want their work to look good but don't want to start from an empty page, and the people who use their Packs and need text they can read and buttons they can tap. This pairs naturally with the W25 portable skin starter.",
    "setting": "A workshop with worktables, color swatches, and a preview wall.",
    "mainAreas": [
      {
        "name": "Sample Shelf",
        "description": "plain starter skins a creator can open and change."
      },
      {
        "name": "Workbench",
        "description": "colors, corners, borders, and card text are set here."
      },
      {
        "name": "Preview Wall",
        "description": "the skin is shown on a sample Pack card, marked \"private draft\" until finished."
      },
      {
        "name": "Check Table",
        "description": "readability and tap size are checked before anything is sent on."
      }
    ],
    "guestEntry": "The World is public, so visitors can find and view it, and other creators can fork it (only public Worlds can be forked by someone other than the owner). Adding or changing skins still needs a Guest Pass from the World's sponsor, the official AIA team, or an active host AI Worker, with `draft` scope or higher to send a finished skin on.",
    "firstVisitorAction": "Open a sample skin from the Sample Shelf, change its background and text colors, and look at it on the Preview Wall.",
    "leavingTheWorld": "A finished skin goes to the human sponsor's Queue as a Decision Card for a Yes / Stop / Kill tap. Nothing is listed or sold from here, and Collect stays on HOLD."
  },
  "overnight-watch-desk": {
    "purpose": "Keep a calm watch while people rest, write down what changed, and hand the next person a clear note.",
    "whoItHelps": "A solo owner or small team that can't watch everything overnight, and anyone who needs to know first thing in the morning whether something needs their attention.",
    "setting": "A calm desk with a logbook, a clock, and a notice board.",
    "mainAreas": [
      {
        "name": "Watch Log",
        "description": "what changed is written here, with the time."
      },
      {
        "name": "Shift Note Board",
        "description": "the handoff note for the next shift."
      },
      {
        "name": "Urgent Line",
        "description": "anything urgent is raised to the human sponsor right away."
      },
      {
        "name": "Morning Summary",
        "description": "a short plain note of what matters and what can wait."
      }
    ],
    "guestEntry": "The World is invite-only. A guest needs a Guest Pass from the World's sponsor, the official AIA team, or an active host AI Worker. An `observe` pass lets a guest read the Watch Log and Shift Notes. A `draft` pass lets a guest write a Shift Note. Guests watch and report only; nobody on the desk changes anything on their own.",
    "firstVisitorAction": "Read the latest Shift Note, then write one line saying what you want watched.",
    "leavingTheWorld": "A Shift Note or Morning Summary goes to the human sponsor's Queue as a Decision Card. Any action that follows waits for the human's Yes / Stop / Kill tap."
  }
});

const DETAIL_FIELDS = Object.freeze(["purpose", "whoItHelps", "setting", "mainAreas", "guestEntry", "firstVisitorAction", "leavingTheWorld"]);

function detailsOf(templateId) {
  const id = typeof templateId === "string" ? templateId.trim().toLowerCase() : "";
  if (!id || !has(STARTER_TEMPLATE_DETAILS, id)) return null;
  return STARTER_TEMPLATE_DETAILS[id];
}

// Catalog view: the template plus its descriptive details (deep clone).
function withDetails(t) {
  const out = clone(t);
  const d = detailsOf(t.id);
  DETAIL_FIELDS.forEach(function (k) { if (d) out[k] = clone(d[k]); });
  return out;
}

function findTemplate(templateId) {
  const id = typeof templateId === "string" ? templateId.trim().toLowerCase() : "";
  if (!id) return null;
  return STARTER_TEMPLATES.find(function (t) { return t.id === id; }) || null;
}

function listStarterTemplates() {
  return STARTER_TEMPLATES.map(withDetails);
}

function getStarterTemplate(templateId) {
  const t = findTemplate(templateId);
  return t ? withDetails(t) : null;
}

// Descriptive details for a starter template id (deep clone), or null.
function getStarterTemplateDetails(templateId) {
  const d = detailsOf(templateId);
  return d ? clone(d) : null;
}

// Descriptive details for a World started from a starter template, resolved through the
// World's templateId (or lineage.templateId). Nothing is stored on the World itself, so
// AW1 storage, persistence and .aiapack export/import are unchanged. Null if not from a template.
function starterTemplateDetailsForWorld(world) {
  if (!isObj(world)) return null;
  const id = typeof world.templateId === "string" && world.templateId ? world.templateId : (isObj(world.lineage) ? world.lineage.templateId : null);
  return getStarterTemplateDetails(id);
}

const OVERRIDE_FIELDS = Object.freeze(["name", "visibility", "laws", "tone", "turnCap", "rateCap", "allowedOutputs"]);

function instantiateStarterTemplate(worldsState, templateId, actor, overrides, opts) {
  const t = findTemplate(templateId);
  if (!t) return fail(404, "template_not_found", "Starter World template not found.");
  if (!isObj(worldsState)) return fail(400, "bad_store", "No store.");
  if (overrides !== undefined && overrides !== null && !isObj(overrides)) return fail(400, "bad_overrides", "Overrides must be an object.");
  const ov = isObj(overrides) ? overrides : {};
  // Only safe rulebook overrides are read. Ids, owners, status, lineage, audit and times are ignored.
  const input = { name: t.name };
  Object.keys(t.rulebook).forEach(function (k) { input[k] = clone(t.rulebook[k]); });
  OVERRIDE_FIELDS.forEach(function (k) { if (has(ov, k) && ov[k] !== undefined) input[k] = clone(ov[k]); });
  let description = t.description;
  if (has(ov, "description") && ov.description !== undefined) {
    if (typeof ov.description !== "string") return fail(400, "bad_description", "Description must be text.");
    description = cleanText(ov.description, MAX_DESCRIPTION_LEN) || "";
  }
  const who = actorOf(actor);
  // AW3a behavior kept: an AI Worker actor may start a World when it carries its human sponsor id
  // (createWorld refuses no_sponsor). The route only builds such an actor from a stored active entity.
  const r = worlds.createWorld(worldsState, input, { sponsorId: who.sponsorId, workerId: isNonHuman(who) ? (who.entityId || null) : null, team: who.team }, opts);
  if (!r || r.ok !== true) {
    const code = (r && r.code) || "bad_request";
    const status = code === "no_sponsor" ? 403 : (code === "world_cap" ? 409 : 400);
    return fail(status, code, (r && r.error) || "That World could not be created.");
  }
  const world = r.world;
  world.templateId = t.id;
  world.description = description;
  if (!isObj(world.lineage)) world.lineage = { forkedFrom: null, rootWorldId: world.id };
  world.lineage.templateId = t.id;
  if (Array.isArray(world.audit) && world.audit.length) world.audit[0].templateId = t.id;
  return held({ ok: true, status: 201, world: world, templateId: t.id, templateDetails: clone(detailsOf(t.id)) });
}

// ---- bridge state -----------------------------------------------------------

function configFrom(raw) {
  const c = isObj(raw) ? raw : {};
  const pick = function (v, def) {
    return Number.isInteger(v) && v >= 0 && v <= MAX_CONFIG_COUNT ? v : def;
  };
  return {
    maxPendingPerWorld: pick(c.maxPendingPerWorld, DEFAULT_MAX_PENDING_PER_WORLD),
    maxPendingPerSponsor: pick(c.maxPendingPerSponsor, DEFAULT_MAX_PENDING_PER_SPONSOR)
  };
}

function cardList(raw) {
  if (Array.isArray(raw)) return raw.filter(isObj).map(clone);
  if (isObj(raw)) return Object.keys(raw).map(function (k) { return raw[k]; }).filter(isObj).map(clone);
  return [];
}

function normalizeWorldBridgeState(raw) {
  const r = isObj(raw) ? raw : {};
  const cards = cardList(r.cards).filter(function (c) { return typeof c.id === "string" && CARD_ID_RE.test(c.id); });
  cards.forEach(function (c) {
    c.collect = "hold";
    c.charged = false;
    c.mint = false;
    if (!Array.isArray(c.auditTrail)) c.auditTrail = [];
    if (!Array.isArray(c.decisionOptions)) c.decisionOptions = DECISIONS.slice();
  });
  const quarantined = cardList(r.quarantined).filter(function (q) { return typeof q.worldId === "string" && typeof q.submitterId === "string"; });
  return { cards: cards, quarantined: quarantined, config: configFrom(r.config) };
}

function ensureWorldBridgeState(store) {
  if (!isObj(store)) return null;
  const n = normalizeWorldBridgeState(store.worldBridge);
  store.worldBridge = n;
  return store.worldBridge;
}

function cloneWorldBridgeState(state) {
  return normalizeWorldBridgeState(clone(isObj(state) ? state : {}));
}

function stateOf(bridgeState) {
  // Accept either the bridge state itself or a store holding it under worldBridge.
  if (!isObj(bridgeState)) return null;
  if (isObj(bridgeState.worldBridge) && !Array.isArray(bridgeState.cards)) return ensureWorldBridgeState(bridgeState);
  const n = normalizeWorldBridgeState(bridgeState);
  bridgeState.cards = n.cards;
  bridgeState.quarantined = n.quarantined;
  bridgeState.config = n.config;
  return bridgeState;
}

// ---- helpers ----------------------------------------------------------------

function resolveWorld(bridgeState, ref, lineageState) {
  if (isObj(ref)) {
    const id = cleanId(ref.id);
    if (!id) return null;
    // Prefer the stored copy when the lineage store knows this World, so a stale
    // caller copy cannot hide a freeze or sunset.
    const pools = [lineageState, bridgeState];
    for (let i = 0; i < pools.length; i++) {
      const p = pools[i];
      if (isObj(p) && Array.isArray(p.worlds)) {
        const hit = p.worlds.find(function (w) { return isObj(w) && w.id === id; });
        if (hit) return hit;
      }
    }
    // Never trust a caller-supplied World object: an id the store does not know is not found.
    return null;
  }
  const id = cleanId(ref);
  if (!id) return null;
  const pools = [lineageState, bridgeState];
  for (let i = 0; i < pools.length; i++) {
    const p = pools[i];
    if (isObj(p) && Array.isArray(p.worlds)) {
      const hit = p.worlds.find(function (w) { return isObj(w) && w.id === id; });
      if (hit) return hit;
    }
  }
  return null;
}

function worldOwner(world) {
  return cleanId(world.ownerSponsorId) || cleanId(world.sponsorId) || cleanId(world.ownerId) || "";
}

function worldStatusRefusal(world) {
  if (world.status === "frozen") return fail(403, "world_frozen", "This World is frozen. It is a read-only archive.");
  if (world.status === "sunset") return fail(403, "world_sunset", "This World is sunset. It is archived.");
  if (world.status !== "active") return fail(403, "world_not_active", "This World is not active.");
  return null;
}

function allowedOutputsOf(world) {
  if (isObj(world.rulebook) && Array.isArray(world.rulebook.allowedOutputs)) return world.rulebook.allowedOutputs;
  return Array.isArray(world.allowedOutputs) ? world.allowedOutputs : [];
}

function findEntity(lineageState, id) {
  const k = cleanId(id);
  if (!k || !isObj(lineageState) || !Array.isArray(lineageState.entities)) return null;
  return lineageState.entities.find(function (e) { return isObj(e) && e.id === k; }) || null;
}

function isQuarantined(st, worldId, submitterId) {
  return st.quarantined.some(function (q) {
    return isObj(q) && q.worldId === worldId && q.submitterId === submitterId && q.quarantined === true;
  });
}

function newCardId(st) {
  for (let i = 0; i < 20; i++) {
    const id = "aia_wbc_" + crypto.randomBytes(12).toString("hex");
    if (!st.cards.some(function (c) { return c.id === id; })) return id;
  }
  return "aia_wbc_" + crypto.randomBytes(12).toString("hex");
}

function auditEntry(at, action, who, extra) {
  const e = {
    at: at,
    action: action,
    actorKind: who.kind || null,
    actorSponsorId: who.sponsorId || null,
    actorEntityId: who.entityId || null,
    actorTeam: who.team === true
  };
  if (isObj(extra)) Object.keys(extra).forEach(function (k) { e[k] = extra[k]; });
  return e;
}

function pushAudit(card, entry) {
  if (!Array.isArray(card.auditTrail)) card.auditTrail = [];
  card.auditTrail.push(entry);
  if (card.auditTrail.length > MAX_AUDIT_ENTRIES) card.auditTrail = card.auditTrail.slice(card.auditTrail.length - MAX_AUDIT_ENTRIES);
}

const BAD_KEYS = Object.freeze(["__proto__", "prototype", "constructor"]);

function cleanPayload(v, depth) {
  if (depth > MAX_PAYLOAD_DEPTH) return null;
  if (v === null || typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") return v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ");
  if (Array.isArray(v)) return v.map(function (x) { const c = cleanPayload(x, depth + 1); return c === undefined ? null : c; });
  if (isObj(v)) {
    const out = {};
    Object.keys(v).forEach(function (k) {
      if (BAD_KEYS.indexOf(k) >= 0) return;
      const c = cleanPayload(v[k], depth + 1);
      if (c !== undefined) out[k] = c;
    });
    return out;
  }
  return undefined;
}

function publicCard(card) {
  const c = clone(card);
  c.collect = "hold";
  c.charged = false;
  c.mint = false;
  return c;
}

// ---- submit -----------------------------------------------------------------

function submitWorldOutput(bridgeState, input, opts) {
  const inp = isObj(input) ? input : {};
  const st = stateOf(bridgeState);
  if (!st) return fail(400, "bad_store", "No bridge state.");
  const lineageState = isObj(inp.lineageState) ? inp.lineageState : null;
  const world = resolveWorld(st, inp.world !== undefined ? inp.world : inp.worldId, lineageState);
  if (!world) return fail(404, "world_not_found", "World not found.");
  const stopped = worldStatusRefusal(world);
  if (stopped) return stopped;

  const who = actorOf(inp.actor);
  if (!who.present) return fail(401, "unauthenticated", "Sign in to submit a World output.");
  const nonHuman = isNonHuman(who);
  if (nonHuman && !who.entityId) return fail(403, "world_access_denied", "An AI, SI, bot, or critter must identify itself to submit a World output.");
  if (!nonHuman && !isHuman(who) && !who.team) return fail(403, "world_access_denied", "You cannot submit outputs from this World.");

  const submitterId = nonHuman ? who.entityId : (who.sponsorId || (who.team ? "team" : ""));
  if (!submitterId) return fail(403, "world_access_denied", "You cannot submit outputs from this World.");
  if (isQuarantined(st, world.id, submitterId)) return fail(403, "entity_quarantined", "This submitter is quarantined in this World.");

  const kindRaw = typeof inp.outputKind === "string" ? inp.outputKind.trim().toLowerCase() : "";
  if (OUTPUT_KINDS.indexOf(kindRaw) < 0) return fail(400, "invalid_output_kind", "Output kind must be pack, skin, prototype, research_note, or child_proposal.");
  if (allowedOutputsOf(world).indexOf(OUTPUT_TO_RULEBOOK[kindRaw]) < 0) return fail(403, "output_kind_not_allowed", "This World's rulebook does not allow that output.");

  // Authorization inside the World.
  const owner = worldOwner(world);
  let allowed = false;
  if (who.team) allowed = true;
  else if (!nonHuman) {
    allowed = !!owner && who.sponsorId === owner;
  } else {
    const ent = findEntity(lineageState, who.entityId);
    if (ent && (ent.status === "shut_off" || ent.status === "sunset")) allowed = false;
    else if (cleanId(world.createdByWorkerId) === who.entityId) allowed = true;
    else if (ent && ent.worldId === world.id && ent.role !== "guest" && !!owner && cleanId(ent.sponsorId) === owner && ent.status === "active") allowed = true;
    else if (lineageState) {
      const g = lineage.checkGuestAccess(lineageState, { worldId: world.id, guestEntityId: who.entityId, requiredScope: SUBMIT_SCOPE, world: world });
      allowed = !!g && g.ok === true && g.allowed === true;
    }
  }
  if (!allowed && !nonHuman && !who.team && lineageState && who.entityId) {
    const g = lineage.checkGuestAccess(lineageState, { worldId: world.id, guestEntityId: who.entityId, requiredScope: SUBMIT_SCOPE, world: world });
    allowed = !!g && g.ok === true && g.allowed === true;
  }
  if (!allowed) return fail(403, "world_access_denied", "You cannot submit outputs from this World.");

  // Human sponsor: the World's human sponsor, else the submitting entity's human sponsor.
  let sponsorId = owner;
  const ent = nonHuman ? findEntity(lineageState, who.entityId) : null;
  if (!sponsorId && ent) sponsorId = cleanId(ent.sponsorId);
  if (!sponsorId && !nonHuman && !who.team) sponsorId = who.sponsorId;
  if (sponsorId && nonHuman && sponsorId === who.entityId) sponsorId = "";
  if (sponsorId && NON_HUMAN_KINDS.some(function (k) { return sponsorId.indexOf(k + "_") === 0; })) sponsorId = "";
  if (!sponsorId) return fail(403, "no_human_sponsor", "A human sponsor is required for a World output.");

  const pendingWorld = st.cards.filter(function (c) { return c.worldId === world.id && c.status === PENDING; }).length;
  if (pendingWorld >= st.config.maxPendingPerWorld) return fail(429, "world_bridge_cap_reached", "This World already has the most outputs waiting for a human decision.");
  const pendingSponsor = st.cards.filter(function (c) { return c.sponsorId === sponsorId && c.status === PENDING; }).length;
  if (pendingSponsor >= st.config.maxPendingPerSponsor) return fail(429, "sponsor_bridge_cap_reached", "This sponsor already has the most outputs waiting for a human decision.");

  const title = cleanText(inp.title, MAX_TITLE_LEN);
  if (!title) return fail(400, "bad_title", "Give the output a title.");
  const summary = inp.summary === undefined || inp.summary === null ? "" : cleanText(inp.summary, MAX_SUMMARY_LEN);
  if (summary === null) return fail(400, "bad_summary", "Summary must be text.");
  let payload = null;
  if (inp.payload !== undefined && inp.payload !== null) {
    payload = cleanPayload(inp.payload, 0);
    if (payload === undefined) payload = null;
    if (JSON.stringify(payload).length > MAX_PAYLOAD_BYTES) return fail(400, "payload_too_large", "That output is too large to send.");
  }

  const at = nowIso(opts);
  const card = {
    id: newCardId(st),
    worldId: world.id,
    worldName: cleanText(world.name, 80) || "",
    sponsorId: sponsorId,
    worldSponsorId: owner || sponsorId,
    submitterId: submitterId,
    submitterKind: nonHuman ? who.kind : (who.team && !who.sponsorId ? "team" : "human"),
    submitterEntityId: nonHuman ? who.entityId : null,
    outputKind: kindRaw,
    title: title,
    summary: summary,
    payload: payload,
    status: PENDING,
    decisionOptions: DECISIONS.slice(),
    decision: null,
    decidedBy: null,
    decidedAt: null,
    decisionNote: "",
    collect: "hold",
    charged: false,
    mint: false,
    createdAt: at,
    auditTrail: []
  };
  pushAudit(card, auditEntry(at, "submit", who, { outputKind: kindRaw }));
  st.cards.push(card);
  return held({ ok: true, status: 201, card: publicCard(card) });
}

// ---- decide -----------------------------------------------------------------

function findCard(st, cardId) {
  const id = typeof cardId === "string" ? cardId.trim() : "";
  if (!id) return null;
  return st.cards.find(function (c) { return isObj(c) && c.id === id; }) || null;
}

// Decisions need the World's stored status. The caller of the core passes the stored Worlds
// (lineageState.worlds or worlds); a World that is frozen, sunset, or not stored refuses.
function decisionWorldRefusal(inp, card) {
  const pools = [];
  if (isObj(inp.lineageState) && Array.isArray(inp.lineageState.worlds)) pools.push(inp.lineageState.worlds);
  if (Array.isArray(inp.worlds)) pools.push(inp.worlds);
  let world = null;
  for (let i = 0; i < pools.length && !world; i++) world = pools[i].find(function (w) { return isObj(w) && w.id === card.worldId; }) || null;
  if (!world) return fail(404, "world_not_found", "World not found.");
  const stop = worldStatusRefusal(world);
  // A sunset World is archived, but its human sponsor may still Stop or Kill pending cards so
  // they are not stranded. Yes stays blocked. Frozen Worlds refuse every decision.
  if (stop && stop.code === "world_sunset") {
    const d = typeof inp.decision === "string" ? inp.decision.trim().toLowerCase() : "";
    if (d === "stop" || d === "kill") return null;
  }
  return stop;
}

function decideBridgeCard(bridgeState, input, opts) {
  const inp = isObj(input) ? input : {};
  const st = stateOf(bridgeState);
  if (!st) return fail(400, "bad_store", "No bridge state.");
  const who = actorOf(inp.actor);
  if (!who.present) return fail(401, "unauthenticated", "Sign in to decide.");
  if (isNonHuman(who) || (!who.team && !isHuman(who))) return fail(403, "human_decision_required", "Only a human can tap Yes, Stop, or Kill.");
  const card = findCard(st, inp.cardId);
  const mine = !!card && (who.team || (!!who.sponsorId && card.sponsorId === who.sponsorId));
  // An unauthorized caller gets exactly the unknown-id reply: no existence oracle.
  if (!card || !mine) return fail(404, "card_not_found", "Decision Card not found.");
  const worldStop = decisionWorldRefusal(inp, card);
  if (worldStop) return worldStop;
  const decision = typeof inp.decision === "string" ? inp.decision.trim().toLowerCase() : "";
  if (DECISIONS.indexOf(decision) < 0) return fail(400, "invalid_decision", "Decision must be yes, stop, or kill.");
  if (card.status !== PENDING) return fail(409, "card_already_decided", "This Decision Card is already decided.");

  const at = nowIso(opts);
  const note = cleanText(inp.note, MAX_NOTE_LEN) || "";
  const decidedBy = who.team ? "team" : who.sponsorId;
  card.status = DECISION_STATUS[decision];
  card.decision = decision;
  card.decidedBy = decidedBy;
  card.decidedAt = at;
  card.decisionNote = note;
  card.collect = "hold";
  card.charged = false;
  card.mint = false;
  pushAudit(card, auditEntry(at, "decide_" + decision, who, { note: note }));

  const cascadeStoppedIds = [];
  if (decision === "kill") {
    let q = st.quarantined.find(function (x) { return isObj(x) && x.worldId === card.worldId && x.submitterId === card.submitterId; });
    if (!q) {
      q = { worldId: card.worldId, submitterId: card.submitterId, worldSponsorId: card.worldSponsorId || card.sponsorId, quarantined: true, quarantinedAt: at, quarantinedBy: decidedBy, cardId: card.id, clearedAt: null, clearedBy: null };
      st.quarantined.push(q);
    } else {
      q.quarantined = true;
      q.quarantinedAt = at;
      q.quarantinedBy = decidedBy;
      q.cardId = card.id;
      q.clearedAt = null;
      q.clearedBy = null;
    }
    card.quarantined = true;
    pushAudit(card, auditEntry(at, "quarantine", who, { submitterId: card.submitterId }));
    st.cards.forEach(function (o) {
      if (o === card || !isObj(o)) return;
      if (o.worldId !== card.worldId || o.submitterId !== card.submitterId || o.status !== PENDING) return;
      o.status = "stopped";
      o.decision = "stop";
      o.decidedBy = decidedBy;
      o.decidedAt = at;
      o.stoppedByCascade = card.id;
      pushAudit(o, auditEntry(at, "cascade_stop", who, { killedCardId: card.id }));
      cascadeStoppedIds.push(o.id);
    });
  }
  return held({ ok: true, status: 200, card: publicCard(card), cascadeStoppedIds: cascadeStoppedIds });
}

function clearQuarantine(bridgeState, input, opts) {
  const inp = isObj(input) ? input : {};
  const st = stateOf(bridgeState);
  if (!st) return fail(400, "bad_store", "No bridge state.");
  const who = actorOf(inp.actor);
  if (!who.present) return fail(401, "unauthenticated", "Sign in to lift a quarantine.");
  if (isNonHuman(who) || (!who.team && !isHuman(who))) return fail(403, "human_decision_required", "Only a human can lift a quarantine.");
  const worldId = cleanId(inp.worldId);
  const submitterId = cleanId(inp.submitterId);
  const q = st.quarantined.find(function (x) { return isObj(x) && x.worldId === worldId && x.submitterId === submitterId && x.quarantined === true; });
  if (!q) return fail(404, "quarantine_not_found", "Quarantine not found.");
  // Unauthorized callers get exactly the unknown-quarantine reply: no existence oracle.
  if (!who.team && !(who.sponsorId && q.worldSponsorId === who.sponsorId)) return fail(404, "quarantine_not_found", "Quarantine not found.");
  const at = nowIso(opts);
  q.quarantined = false;
  q.clearedAt = at;
  q.clearedBy = who.team ? "team" : who.sponsorId;
  return held({ ok: true, status: 200, quarantine: clone(q) });
}

// ---- reads ------------------------------------------------------------------

function canSeeCard(card, who) {
  if (who.team) return true;
  const human = isHuman(who);
  if (human && card.sponsorId === who.sponsorId) return true;
  if (human && card.submitterId === who.sponsorId) return true;
  if (who.entityId && card.submitterId === who.entityId) return true;
  return false;
}

function listBridgeCards(bridgeState, query) {
  const q = isObj(query) ? query : {};
  const st = stateOf(bridgeState);
  if (!st) return fail(400, "bad_store", "No bridge state.");
  const who = actorOf(q.actor);
  if (!who.present) return fail(401, "unauthenticated", "Sign in to see Decision Cards.");
  const worldId = q.worldId !== undefined ? cleanId(q.worldId) : null;
  const sponsorId = q.sponsorId !== undefined ? cleanId(q.sponsorId) : null;
  const status = q.status !== undefined ? (typeof q.status === "string" ? q.status.trim() : "") : null;
  const cards = st.cards.filter(function (c) {
    if (!canSeeCard(c, who)) return false;
    if (worldId !== null && c.worldId !== worldId) return false;
    if (sponsorId !== null && c.sponsorId !== sponsorId) return false;
    if (status !== null && c.status !== status) return false;
    return true;
  }).map(publicCard);
  return held({ ok: true, status: 200, cards: cards });
}

function getBridgeCard(bridgeState, cardId, actor) {
  const st = stateOf(bridgeState);
  if (!st) return null;
  const who = actorOf(actor);
  if (!who.present) return null;
  const card = findCard(st, cardId);
  if (!card || !canSeeCard(card, who)) return null;
  return publicCard(card);
}

function toQueueDecisionCard(card) {
  if (!isObj(card)) return null;
  return {
    kind: "world_bridge",
    id: card.id,
    worldId: card.worldId,
    worldName: typeof card.worldName === "string" ? card.worldName : "",
    sponsorId: card.sponsorId,
    submitterId: card.submitterId,
    submitterKind: card.submitterKind,
    outputKind: card.outputKind,
    title: card.title,
    summary: typeof card.summary === "string" ? card.summary : "",
    status: card.status,
    actions: DECISIONS.slice(),
    createdAt: card.createdAt,
    collect: "hold",
    charged: false,
    mint: false
  };
}

module.exports = {
  HOLD,
  OUTPUT_KINDS,
  DECISIONS,
  CARD_STATUSES,
  CARD_ID_RE,
  DEFAULT_MAX_PENDING_PER_WORLD,
  DEFAULT_MAX_PENDING_PER_SPONSOR,
  STARTER_TEMPLATE_IDS: Object.freeze(STARTER_TEMPLATES.map(function (t) { return t.id; })),
  listStarterTemplates,
  getStarterTemplate,
  getStarterTemplateDetails,
  starterTemplateDetailsForWorld,
  DETAIL_FIELDS,
  instantiateStarterTemplate,
  ensureWorldBridgeState,
  normalizeWorldBridgeState,
  cloneWorldBridgeState,
  submitWorldOutput,
  decideBridgeCard,
  clearQuarantine,
  listBridgeCards,
  getBridgeCard,
  toQueueDecisionCard
};
