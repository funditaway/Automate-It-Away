// MYB human gate (Slice M2). A pure helper: no route, no store, no file, no network, no real money.
// It decides who may say Yes to a MYB move, and it records that Yes as one single-use intent.
// It never moves MYB itself; the practice ledger does that, and only with a consumed Yes.
// Every state and every result says practice: true, charged: false, mint: false, collect: "hold".
// While Collect is on HOLD every live (non-practice) move is refused.
//
// Who may say Yes (plan section 5): only the owning human account, from a fresh session that this
// human's own password sign-in proved (proof "password", session accountId = that human). Desk AIs,
// AI Workers, ai / si / bot accounts, staff, helper, member and family seats, voice keys, API keys,
// crons, workers, rules, schedules and webhooks can never start a MYB move.
//
// A Yes is one stored intent: action, owning human, source account, integer cents, destination,
// idempotency key, and a short bounded expiry. Sends (transfer) and cash-outs / payouts need an
// explicit confirm step naming the recipient and the exact amount. An intent is consumed once:
// a replay, a double tap, an expired, stopped or killed intent never authorizes a second move.
// Stop and Kill are human taps. Kill is sticky: it never un-kills.
//
// Artificial accounts (plan section 13): ai, si and bot accounts may only use MYB on Fund It Away.
// They can never cash out or send off the platform, and their human sponsor's Yes is required.
//
// The clock always comes in as an option (now), so nothing here reads a hidden clock.
"use strict";
const crypto = require("crypto");

const FLAGS = Object.freeze({ practice: true, charged: false, mint: false, collect: "hold" });
const ACTIONS = Object.freeze(["buy", "spend", "transfer", "refund", "cashout", "payout"]);
const CONFIRM_ACTIONS = Object.freeze(["transfer", "cashout", "payout"]);
const ACCOUNT_KINDS = Object.freeze(["human", "ai", "si", "bot"]);
const ARTIFICIAL_KINDS = Object.freeze(["ai", "si", "bot"]);
const VENUES = Object.freeze(["aia", "fund-it-away", "off-platform"]);
const ARTIFICIAL_VENUES = Object.freeze(["fund-it-away"]);
const BLOCKED_KEYS = Object.freeze(["__proto__", "constructor", "prototype"]);
const CALLERS = Object.freeze(["human"]);
const AI_CALLERS = Object.freeze(["desk-ai", "desk_ai", "agent", "ai", "si", "bot", "ai-worker", "ai_worker", "worker-ai", "draft-key", "draft-only"]);
const BLOCKED_CALLERS = Object.freeze(["staff", "helper", "member", "family", "voice", "voice-key", "api-key", "api_key", "cron", "worker", "rule", "schedule", "webhook", "partner-webhook", "automation", "system"]);
const BLOCKED_SEATS = Object.freeze(["staff", "helper", "member", "family", "agent", "desk-ai", "ai", "bot"]);
const AUTO_FLAGS = Object.freeze(["recurring", "autoTopUp", "auto_top_up", "autotopup", "schedule", "scheduled", "cron", "automatic", "auto"]);
const LIVE_FLAGS = Object.freeze(["live", "charge", "charged", "real", "mint"]);
const DEFAULT_TTL_MS = 5 * 60 * 1000;
const MAX_TTL_MS = 10 * 60 * 1000;
const SESSION_MAX_AGE_MS = 15 * 60 * 1000;
const MAX_PRACTICE_INTENTS = 200;
const MAX_PRACTICE_ACCOUNTS = 50;
// Approved on-screen lines (plan section 7: 4, 21, 22, 24). No other wording is made up here.
const COPY = Object.freeze({
  notOn: "MYB is not on yet. Nothing is charged.",
  onlyYou: "Only you can move your MYB.",
  noAi: "Desk AIs and AI Workers can't buy, spend, send, or cash out MYB.",
  paused: "MYB is paused for now. Your MYB is safe. Nothing moved."
});

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isCents = (n) => typeof n === "number" && Number.isSafeInteger(n) && n > 0;
const isTime = (n) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

function safeKey(v, max) {
  if (typeof v !== "string" || v.length < 1 || v.length > max) return false;
  if (v.trim() !== v) return false;
  if (BLOCKED_KEYS.indexOf(v) >= 0) return false;
  return /^[\x21-\x7e]+(?: [\x21-\x7e]+)*$/.test(v);
}
const safeAccountId = (v) => safeKey(v, 64) && /^[A-Za-z0-9][A-Za-z0-9._:@-]*$/.test(v);

function deepFreeze(o) {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.keys(o).forEach((k) => deepFreeze(o[k]));
    Object.freeze(o);
  }
  return o;
}
const clone = (o) => JSON.parse(JSON.stringify(o));

function intentHash(i) {
  const body = JSON.stringify([i.id, i.action, i.owner, i.account, i.cents, i.to, i.venue, i.idempotencyKey, i.createdAt, i.expiresAt, i.status, i.confirmed, i.consumedAt, i.stoppedAt]);
  return crypto.createHash("sha256").update(body).digest("hex");
}

function createGate(opts) {
  const o = isObj(opts) ? opts : {};
  const nowFn = typeof o.now === "function" ? o.now : () => Date.now();
  const accounts = Object.create(null);
  const intents = Object.create(null);
  const idem = Object.create(null);
  const killed = Object.create(null);
  const settled = Object.create(null);
  let seq = 0;
  let gateKilled = false;

  const clock = () => { const t = nowFn(); return isTime(t) ? t : null; };
  const pack = (extra) => deepFreeze(Object.assign({}, extra, FLAGS, { killed: gateKilled }));
  const refuse = (code, message, detail) => pack({ ok: false, code, message: message || null, detail: detail || "" });
  const view = (i) => deepFreeze(clone(i));

  const ownerOf = (id) => (ARTIFICIAL_KINDS.indexOf(accounts[id].kind) >= 0 ? accounts[id].sponsor : id);
  const accountKilled = (id) => gateKilled || has(killed, id) || has(killed, ownerOf(id));

  function openAccount(id, a) {
    const spec = a === undefined ? {} : a;
    if (!safeAccountId(id)) return refuse("bad-account", null, "account id is not a safe key");
    if (!isObj(spec) || Object.keys(spec).some((k) => k !== "kind" && k !== "sponsor")) return refuse("bad-field", null, "only kind and sponsor are allowed");
    const kind = spec.kind === undefined ? "human" : spec.kind;
    if (ACCOUNT_KINDS.indexOf(kind) < 0) return refuse("bad-kind", null, "kind must be human, ai, si or bot");
    const artificial = ARTIFICIAL_KINDS.indexOf(kind) >= 0;
    const sponsor = spec.sponsor === undefined ? null : spec.sponsor;
    if (artificial && !(typeof sponsor === "string" && has(accounts, sponsor) && accounts[sponsor].kind === "human")) return refuse("sponsor", COPY.onlyYou, "an ai, si or bot account needs a registered human sponsor");
    if (!artificial && sponsor !== null) return refuse("sponsor", null, "a human account has no sponsor");
    if (has(accounts, id)) {
      const same = accounts[id].kind === kind && accounts[id].sponsor === sponsor;
      return same ? pack({ ok: true, code: "ok", replayed: true, account: id, kind, sponsor }) : refuse("account-exists", null, "an account kind never changes");
    }
    if (Object.keys(accounts).length >= MAX_PRACTICE_ACCOUNTS) return refuse("practice-full", null, "practice accounts are capped at " + MAX_PRACTICE_ACCOUNTS);
    accounts[id] = Object.freeze({ kind, sponsor });
    return pack({ ok: true, code: "ok", replayed: false, account: id, kind, sponsor });
  }

  // Collect HOLD: any sign of a live / non-practice / charging move is refused.
  function liveRefused(req) {
    if (LIVE_FLAGS.some((f) => has(req, f) && req[f] !== false && req[f] !== undefined)) return true;
    if (has(req, "practice") && req.practice !== true) return true;
    if (has(req, "collect") && req.collect !== "hold") return true;
    if (has(req, "mode") && req.mode !== "practice") return true;
    return false;
  }

  // Server-side caller check. Returns a refusal or null.
  function callerRefused(req) {
    if (has(req, "caller") && req.caller !== undefined) {
      const c = req.caller;
      if (typeof c !== "string") return refuse("caller", COPY.onlyYou, "caller must be a name");
      if (AI_CALLERS.indexOf(c) >= 0) return refuse("caller-ai", COPY.noAi, "Desk AIs and AI Workers cannot start a MYB move");
      if (CALLERS.indexOf(c) < 0) return refuse(BLOCKED_CALLERS.indexOf(c) >= 0 ? "caller-blocked" : "caller", COPY.onlyYou, "only the owning human can start a MYB move");
    }
    if (has(req, "seat") && req.seat !== undefined && req.seat !== "owner") return refuse("seat", COPY.onlyYou, "only the owner seat can start a MYB move");
    if (AUTO_FLAGS.some((f) => has(req, f) && req[f] !== false && req[f] !== undefined && req[f] !== null)) return refuse("automation", COPY.onlyYou, "no auto top-up, recurring buy or schedule may start a MYB move");
    return null;
  }

  // The session must be proven by this human's own password sign-in, belong to the owning human,
  // and be fresh. Returns a refusal or null.
  function sessionRefused(req, owner) {
    const s = req.session;
    if (!isObj(s)) return refuse("sign-in", COPY.onlyYou, "a password sign-in session is required");
    if (s.proof !== "password") return refuse("sign-in", COPY.onlyYou, "the session was not proven by a password sign-in");
    if (typeof s.accountId !== "string" || !has(accounts, s.accountId) || accounts[s.accountId].kind !== "human") return refuse("sign-in", COPY.onlyYou, "the session is not a registered human account's own");
    if (s.accountId !== owner) return refuse("not-owner", COPY.onlyYou, "only the owner (or the sponsor of an ai, si or bot) can say Yes");
    if (!isTime(s.signedInAt)) return refuse("stale-session", COPY.onlyYou, "the session has no sign-in time");
    const now = clock();
    if (now === null) return refuse("bad-time", null, "the clock gave no valid time");
    if (s.signedInAt > now || now - s.signedInAt > SESSION_MAX_AGE_MS) return refuse("stale-session", COPY.onlyYou, "the session is not fresh; sign in again");
    return null;
  }

  const YES_FIELDS = ["action", "account", "cents", "to", "venue", "idempotencyKey", "ttlMs", "session", "caller", "seat"];
  const allowedKey = (k) => YES_FIELDS.indexOf(k) >= 0 || AUTO_FLAGS.indexOf(k) >= 0 || LIVE_FLAGS.indexOf(k) >= 0 || k === "practice" || k === "collect" || k === "mode";

  // The owning human for a request on a source account, or a refusal.
  function ownerFor(account) {
    if (!safeAccountId(account)) return { err: refuse("bad-account", null, "account is not a safe account id") };
    if (!has(accounts, account)) return { err: refuse("unknown-account", null, "open the account first") };
    return { owner: ownerOf(account) };
  }

  function yes(req) {
    if (!isObj(req)) return refuse("bad-request", null, "the request must be an object");
    if (liveRefused(req)) return refuse("collect-hold", COPY.notOn, "Collect is on HOLD; only practice moves are possible");
    const stray = Object.getOwnPropertyNames(req).filter((k) => !allowedKey(k));
    if (stray.length) return refuse("bad-field", null, "unknown field " + JSON.stringify(stray[0]).slice(0, 40));
    const cr = callerRefused(req);
    if (cr) return cr;
    if (ACTIONS.indexOf(req.action) < 0) return refuse("bad-action", null, "action must be buy, spend, transfer, refund, cashout or payout");
    const ow = ownerFor(req.account);
    if (ow.err) return ow.err;
    const sr = sessionRefused(req, ow.owner);
    if (sr) return sr;
    if (!isCents(req.cents)) return refuse("bad-amount", null, "cents must be a positive safe integer");
    if (!safeKey(req.idempotencyKey, 128)) return refuse("bad-key", null, "idempotencyKey must be a short safe string");
    const needsTo = CONFIRM_ACTIONS.indexOf(req.action) >= 0;
    let to = null;
    if (has(req, "to") && req.to !== undefined) {
      if (!safeAccountId(req.to)) return refuse("bad-account", null, "to is not a safe account id");
      to = req.to;
    } else if (needsTo) return refuse("bad-field", null, "transfer needs to");
    if (to !== null && !has(accounts, to)) return refuse("unknown-account", null, "open the account first");
    if (req.action === "transfer" && to === req.account) return refuse("bad-account", null, "to must be a different account");
    let venue = "aia";
    if (has(req, "venue") && req.venue !== undefined) {
      if (VENUES.indexOf(req.venue) < 0) return refuse("bad-venue", null, "venue must be aia, fund-it-away or off-platform");
      venue = req.venue;
    }
    let ttl = DEFAULT_TTL_MS;
    if (has(req, "ttlMs") && req.ttlMs !== undefined) {
      if (!isTime(req.ttlMs) || req.ttlMs < 1) return refuse("bad-ttl", null, "ttlMs must be a positive whole number of milliseconds");
      if (req.ttlMs > MAX_TTL_MS) return refuse("bad-ttl", null, "ttlMs is longer than the short expiry allowed");
      ttl = req.ttlMs;
    }
    // Artificial accounts: Fund It Away only, no cash-out or payout, nothing off the platform.
    const artificial = ARTIFICIAL_KINDS.indexOf(accounts[req.account].kind) >= 0;
    if (venue === "off-platform") return refuse(artificial ? "artificial-off-platform" : "venue-unsupported", null, "MYB cannot be sent off the platform");
    if (artificial && (req.action === "cashout" || req.action === "payout")) return refuse("artificial-cash-out", null, "ai, si and bot accounts cannot cash out");
    if (artificial && ARTIFICIAL_VENUES.indexOf(venue) < 0) return refuse("artificial-venue", null, "ai, si and bot accounts may only use MYB on Fund It Away");
    const body = { action: req.action, account: req.account, cents: req.cents, to, venue, ttlMs: ttl, owner: ow.owner };
    const canon = JSON.stringify(body);
    if (has(idem, req.idempotencyKey)) {
      const first = idem[req.idempotencyKey];
      if (first.body !== canon) return refuse("idempotency-conflict", null, "that idempotencyKey was used with a different request");
      return pack({ ok: true, code: "ok", replayed: true, intent: view(intents[first.id]) });
    }
    if (gateKilled || accountKilled(req.account)) return refuse("killed", COPY.paused, "MYB is killed for this account");
    if (seq >= MAX_PRACTICE_INTENTS) return refuse("practice-full", null, "practice mode holds at most " + MAX_PRACTICE_INTENTS + " intents");
    const now = clock();
    if (now === null) return refuse("bad-time", null, "the clock gave no valid time");
    seq += 1;
    const needsConfirm = CONFIRM_ACTIONS.indexOf(req.action) >= 0;
    const intent = {
      id: "yes-" + String(seq).padStart(6, "0"), action: req.action, owner: ow.owner, account: req.account, cents: req.cents, to, venue,
      idempotencyKey: req.idempotencyKey, createdAt: now, expiresAt: now + ttl, ttlMs: ttl, needsConfirm, confirmed: !needsConfirm,
      status: "open", consumedAt: null, stoppedAt: null, approvedBy: ow.owner, proof: "password", hash: ""
    };
    intent.hash = intentHash(intent);
    intents[intent.id] = intent;
    idem[req.idempotencyKey] = { body: canon, id: intent.id };
    return pack({ ok: true, code: "ok", replayed: false, intent: view(intent) });
  }

  function findIntent(req) {
    if (!isObj(req)) return { err: refuse("bad-request", null, "the request must be an object") };
    if (typeof req.intentId !== "string" || !/^yes-[0-9]{6}$/.test(req.intentId) || !has(intents, req.intentId)) return { err: refuse("unknown-intent", null, "no such Yes intent") };
    return { intent: intents[req.intentId] };
  }

  // Shared checks for confirm / consume: fields, live flags, caller, session of the owning human.
  function stepStart(req, fields) {
    if (!isObj(req)) return { err: refuse("bad-request", null, "the request must be an object") };
    if (liveRefused(req)) return { err: refuse("collect-hold", COPY.notOn, "Collect is on HOLD; only practice moves are possible") };
    const stray = Object.getOwnPropertyNames(req).filter((k) => fields.indexOf(k) < 0 && AUTO_FLAGS.indexOf(k) < 0 && LIVE_FLAGS.indexOf(k) < 0 && k !== "practice" && k !== "collect" && k !== "mode");
    if (stray.length) return { err: refuse("bad-field", null, "unknown field " + JSON.stringify(stray[0]).slice(0, 40)) };
    const cr = callerRefused(req);
    if (cr) return { err: cr };
    const fi = findIntent(req);
    if (fi.err) return fi;
    const sr = sessionRefused(req, fi.intent.owner);
    if (sr) return { err: sr };
    return fi;
  }

  function stateRefused(i) {
    if (gateKilled || accountKilled(i.account) || i.status === "killed") return refuse("killed", COPY.paused, "MYB is killed for this account");
    if (i.status === "stopped") return refuse("stopped", null, "that Yes was stopped");
    if (i.status === "consumed") return refuse("already-used", null, "that Yes was already used");
    const now = clock();
    if (now === null) return refuse("bad-time", null, "the clock gave no valid time");
    if (now >= i.expiresAt) return refuse("expired", null, "that Yes has expired");
    if (now < i.createdAt) return refuse("expired", null, "that Yes is not valid yet");
    return null;
  }

  function confirm(req) {
    const st = stepStart(req, ["intentId", "to", "cents", "session", "caller", "seat"]);
    if (st.err) return st.err;
    const i = st.intent;
    if (!i.needsConfirm) return refuse("no-confirm-needed", null, "only a send, cash-out or payout has a confirm step");
    const bad = stateRefused(i);
    if (bad && bad.code !== "already-used") return bad;
    if (bad) return bad;
    const toOk = i.to === null ? (req.to === undefined || req.to === null) : req.to === i.to;
    if (!toOk || req.cents !== i.cents) return refuse("confirm-mismatch", null, "the confirm step must name the same recipient and exact amount");
    i.confirmed = true;
    i.hash = intentHash(i);
    return pack({ ok: true, code: "ok", intent: view(i) });
  }

  function consume(req) {
    const st = stepStart(req, ["intentId", "action", "account", "cents", "to", "idempotencyKey", "session", "caller", "seat"]);
    if (st.err) return st.err;
    const i = st.intent;
    const bad = stateRefused(i);
    if (bad) return bad;
    if (has(req, "action") && req.action !== i.action) return refuse("binding-mismatch", null, "the move does not match the Yes");
    if (has(req, "account") && req.account !== i.account) return refuse("binding-mismatch", null, "the move does not match the Yes");
    if (has(req, "cents") && req.cents !== i.cents) return refuse("binding-mismatch", null, "the move does not match the Yes");
    if (has(req, "to") && (req.to === undefined ? null : req.to) !== i.to) return refuse("binding-mismatch", null, "the move does not match the Yes");
    if (has(req, "idempotencyKey") && req.idempotencyKey !== i.idempotencyKey) return refuse("binding-mismatch", null, "the move does not match the Yes");
    if (i.needsConfirm && !i.confirmed) return refuse("confirm-needed", null, "the confirm step naming the recipient and amount is required");
    i.status = "consumed";
    i.consumedAt = clock();
    i.hash = intentHash(i);
    const approved = { intentId: i.id, action: i.action, account: i.account, to: i.to, cents: i.cents, venue: i.venue, idempotencyKey: i.idempotencyKey, approvedBy: i.owner };
    return pack({ ok: true, code: "ok", consumed: true, intent: view(i), approved });
  }

  // Stop and Kill are human taps by the owning human.
  function humanTap(req, fields) {
    if (!isObj(req)) return { err: refuse("bad-request", null, "the request must be an object") };
    const stray = Object.getOwnPropertyNames(req).filter((k) => fields.indexOf(k) < 0);
    if (stray.length) return { err: refuse("bad-field", null, "unknown field " + JSON.stringify(stray[0]).slice(0, 40)) };
    const cr = callerRefused(req);
    if (cr) return { err: cr };
    return {};
  }

  function stop(req) {
    const t = humanTap(req, ["intentId", "session", "caller", "seat"]);
    if (t.err) return t.err;
    const fi = findIntent(req);
    if (fi.err) return fi.err;
    const i = fi.intent;
    const sr = sessionRefused(req, i.owner);
    if (sr) return sr;
    if (i.status === "consumed") return refuse("already-used", null, "that Yes was already used");
    if (i.status === "open") { i.status = "stopped"; i.stoppedAt = clock(); i.hash = intentHash(i); }
    return pack({ ok: true, code: "ok", intent: view(i) });
  }

  function kill(req) {
    const t = humanTap(req, ["account", "session", "caller", "seat"]);
    if (t.err) return t.err;
    const gate = req.account === undefined;
    let target = null;
    if (!gate) {
      const ow = ownerFor(req.account);
      if (ow.err) return ow.err;
      target = req.account;
      const sr = sessionRefused(req, ow.owner);
      if (sr) return sr;
    } else {
      // A whole-gate kill needs a proven human sign-in of any registered human.
      const s = req.session;
      const who = isObj(s) && typeof s.accountId === "string" ? s.accountId : null;
      const sr = sessionRefused(req, who);
      if (sr) return sr;
    }
    if (gate) gateKilled = true;
    else {
      killed[target] = true;
      Object.keys(intents).forEach((k) => { if (intents[k].account === target && intents[k].status === "open") { intents[k].status = "killed"; intents[k].hash = intentHash(intents[k]); } });
    }
    return pack({ ok: true, code: "ok", killedAccount: target });
  }

  // A partner webhook may only confirm settlement of a move a human already approved (consumed).
  // It can never start a move, say Yes, confirm, or consume.
  function settle(req) {
    if (!isObj(req)) return refuse("bad-request", null, "the request must be an object");
    const stray = Object.getOwnPropertyNames(req).filter((k) => ["intentId", "partnerEventId", "cents", "caller"].indexOf(k) < 0);
    if (stray.length) return refuse("bad-field", null, "unknown field " + JSON.stringify(stray[0]).slice(0, 40));
    if (req.caller !== undefined && req.caller !== "webhook" && req.caller !== "partner-webhook") return refuse("caller", null, "settle is the partner webhook's confirmation");
    if (!safeKey(req.partnerEventId, 128)) return refuse("bad-key", null, "partnerEventId must be a short safe string");
    const fi = findIntent(req);
    if (fi.err) return fi.err;
    const i = fi.intent;
    if (i.status !== "consumed") return refuse("not-approved", COPY.onlyYou, "a webhook can only confirm a move the human already approved");
    if (has(req, "cents") && req.cents !== i.cents) return refuse("binding-mismatch", null, "the settlement amount does not match the approved move");
    if (has(settled, req.partnerEventId)) {
      if (settled[req.partnerEventId] !== i.id) return refuse("idempotency-conflict", null, "that partner event was used for another move");
      return pack({ ok: true, code: "ok", replayed: true, settled: true, intentId: i.id });
    }
    if (Object.keys(settled).some((k) => settled[k] === i.id)) return refuse("already-settled", null, "that move was already settled");
    settled[req.partnerEventId] = i.id;
    return pack({ ok: true, code: "ok", replayed: false, settled: true, intentId: i.id });
  }

  function getIntent(id) {
    return typeof id === "string" && has(intents, id) ? view(intents[id]) : null;
  }
  function isKilled(account) {
    if (account === undefined) return gateKilled;
    if (typeof account !== "string" || !has(accounts, account)) return gateKilled;
    return accountKilled(account);
  }
  function snapshot() {
    return pack({
      accounts: Object.keys(accounts).map((id) => ({ id, kind: accounts[id].kind, sponsor: accounts[id].sponsor })),
      intents: clone(Object.keys(intents).map((k) => intents[k])),
      killed: Object.keys(killed),
      settled: clone(settled)
    });
  }

  return Object.freeze({ openAccount, yes, confirm, consume, stop, kill, settle, getIntent, isKilled, snapshot });
}

module.exports = {
  FLAGS, ACTIONS, CONFIRM_ACTIONS, ACCOUNT_KINDS, ARTIFICIAL_KINDS, VENUES, COPY,
  DEFAULT_TTL_MS, MAX_TTL_MS, SESSION_MAX_AGE_MS, MAX_PRACTICE_INTENTS, MAX_PRACTICE_ACCOUNTS,
  isCents, safeAccountId, intentHash, createGate
};
