// MYB practice ledger (Slice M1). A pure helper: no route, no store, no file, no network, no real money.
// Whole integer cents only: 100 cents = 1.00 MYB = $1.00 USD. Every state and every result says
// practice: true, charged: false, mint: false, collect: "hold". Nothing here can turn those flags off.
//
// Books: one MYB balance per account plus four system accounts: reserve, fees, holds, aia-earnings.
// Entries are write-once, double-entry (the lines of each entry add up to exactly 0) and hash-chained:
// each entry carries the SHA-256 of its own fields and of the entry before it. Entries are deep-frozen.
// A mistake is fixed with a new reversing entry, never an edit.
//
// Reserve is kept as a negative number, so: user balances + holds + fees + aia-earnings = -reserve.
// A held (pending) buy sits in "holds" and is tagged to its account by the entry's own account field.
//   balanceOf   = settled MYB + held MYB (what the person sees as "Your MYB")
//   heldOf      = MYB still on hold (cannot be spent, sent or cashed out yet)
//   availableOf = balanceOf - heldOf (the only part a spend, transfer, cash-out, sale or fee may use)
//
// Every move needs a human Yes: approvedBy must be the owning human's account id. An artificial
// account (ai, si, bot) is owned by its human sponsor: the sponsor's Yes is required, it can only
// move MYB on Fund It Away, and it can never cash out or send MYB off the platform.
//
// Any broken invariant (an entry that does not add to 0, reserve not backing 1:1, a negative balance,
// a broken hash chain, bad holds) pauses the ledger for good (circuit breaker). A paused ledger
// refuses every further call with the approved "paused" line. The ledger can be saved with snapshot()
// and rebuilt with restore(); restore re-checks everything and comes back paused if anything is off.
"use strict";
const crypto = require("crypto");

const MAX_PRACTICE_ENTRIES = 200;
const MAX_PRACTICE_ACCOUNTS = 50;
const GENESIS_HASH = "0".repeat(64);
const FLAGS = Object.freeze({ practice: true, charged: false, mint: false, collect: "hold" });
const SYSTEM_ACCOUNTS = Object.freeze(["reserve", "fees", "holds", "aia-earnings"]);
const KINDS = Object.freeze(["buy", "buy-pending", "buy-settled", "buy-reversed", "sale", "spend", "transfer", "refund", "cash-out", "fee", "hold-release"]);
const ACCOUNT_KINDS = Object.freeze(["human", "ai", "si", "bot"]);
const ARTIFICIAL_KINDS = Object.freeze(["ai", "si", "bot"]);
const VENUES = Object.freeze(["aia", "fund-it-away", "off-platform"]);
const HOLD_KINDS = Object.freeze(["buy-pending", "buy-settled", "buy-reversed", "hold-release"]);
const BLOCKED_KEYS = Object.freeze(["__proto__", "constructor", "prototype"]);
// Approved on-screen lines (plan section 7). No other wording is made up here.
const COPY = Object.freeze({
  added: "Your MYB was added.",
  notEnough: "Not enough MYB. Nothing moved.",
  onlyYou: "Only you can move your MYB.",
  sentBack: "That payment was sent back. The MYB from it was removed.",
  paused: "MYB is paused for now. Your MYB is safe. Nothing moved."
});
const ENTRY_KEYS = ["id", "time", "kind", "account", "to", "lines", "idempotencyKey", "approvedBy", "reference", "venue", "reverses", "prevHash", "hash"].sort().join(",");
const BODY_FIELDS = Object.freeze(["account", "to", "cents", "feeCents", "reverses", "venue", "reference", "approvedBy"]);
const NEEDS = Object.freeze({
  buy: { account: 1, cents: 1 },
  "buy-pending": { account: 1, cents: 1 },
  "buy-settled": { account: 1, cents: 1 },
  "buy-reversed": { account: 1, cents: 1 },
  "hold-release": { account: 1, cents: 1 },
  sale: { account: 1, to: 1, cents: 1, feeCents: 0 },
  spend: { account: 1, cents: 1 },
  transfer: { account: 1, to: 1, cents: 1 },
  refund: { reverses: 1 },
  "cash-out": { account: 1, cents: 1 },
  fee: { account: 1, cents: 1 }
});

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isCents = (n) => typeof n === "number" && Number.isSafeInteger(n) && n > 0;
const isSystem = (name) => SYSTEM_ACCOUNTS.indexOf(name) >= 0;

function formatMyb(cents) {
  if (typeof cents !== "number" || !Number.isSafeInteger(cents)) throw new TypeError("MYB amounts are whole integer cents");
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const part = String(abs % 100).padStart(2, "0");
  return (cents < 0 ? "-" : "") + whole + "." + part + " MYB";
}

// A safe key: a short printable string that is not blank and not a prototype key.
function safeKey(v, max) {
  if (typeof v !== "string" || v.length < 1 || v.length > max) return false;
  if (v.trim() !== v || v === "") return false;
  if (BLOCKED_KEYS.indexOf(v) >= 0) return false;
  return /^[\x21-\x7e]+(?: [\x21-\x7e]+)*$/.test(v);
}
const safeAccountId = (v) => safeKey(v, 64) && /^[A-Za-z0-9][A-Za-z0-9._:@-]*$/.test(v) && !isSystem(v.toLowerCase());

function deepFreeze(o) {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.keys(o).forEach((k) => deepFreeze(o[k]));
    Object.freeze(o);
  }
  return o;
}
const clone = (o) => JSON.parse(JSON.stringify(o));

function entryHash(e) {
  const body = JSON.stringify([e.id, e.time, e.kind, e.account, e.to, e.lines.map((l) => [l.account, l.cents]), e.idempotencyKey, e.approvedBy, e.reference, e.venue, e.reverses, e.prevHash]);
  return crypto.createHash("sha256").update(body).digest("hex");
}

// Sums every account from the entries. held[x] is the part of the holds account that belongs to x.
function derive(entries) {
  const bal = Object.create(null);
  const held = Object.create(null);
  entries.forEach((e) => {
    e.lines.forEach((l) => {
      bal[l.account] = (bal[l.account] || 0) + l.cents;
      if (l.account === "holds") held[e.account] = (held[e.account] || 0) + l.cents;
    });
  });
  return { bal, held };
}

// Checks a whole book. Returns { ok, problems } where each problem starts with its group name.
function verifyState(entries, accounts) {
  const problems = [];
  const reg = accounts && typeof accounts === "object" ? accounts : Object.create(null);
  const known = (id) => typeof id === "string" && has(reg, id);
  if (!Array.isArray(entries)) return { ok: false, problems: ["entry-shape: entries is not a list"] };
  if (entries.length > MAX_PRACTICE_ENTRIES) problems.push("cap: more than " + MAX_PRACTICE_ENTRIES + " entries");
  Object.keys(reg).forEach((id) => {
    const a = reg[id];
    if (!safeAccountId(id) || !isObj(a) || ACCOUNT_KINDS.indexOf(a.kind) < 0) { problems.push("registry: bad account " + String(id).slice(0, 40)); return; }
    if (ARTIFICIAL_KINDS.indexOf(a.kind) >= 0 && !(known(a.sponsor) && reg[a.sponsor].kind === "human")) problems.push("registry: " + id + " has no human sponsor");
    if (a.kind === "human" && a.sponsor !== null) problems.push("registry: human " + id + " has a sponsor");
  });
  if (Object.keys(reg).length > MAX_PRACTICE_ACCOUNTS) problems.push("cap: more than " + MAX_PRACTICE_ACCOUNTS + " accounts");
  let prev = GENESIS_HASH;
  const keys = Object.create(null);
  const good = [];
  entries.forEach((e, i) => {
    const tag = "#" + (i + 1);
    if (!isObj(e) || Object.keys(e).sort().join(",") !== ENTRY_KEYS) { problems.push("entry-shape: " + tag + " has the wrong fields"); return; }
    let shapeOk = e.id === "myb-" + String(i + 1).padStart(6, "0") && KINDS.indexOf(e.kind) >= 0 && typeof e.time === "string" && !Number.isNaN(Date.parse(e.time));
    shapeOk = shapeOk && known(e.account) && (e.to === null || known(e.to)) && (e.reverses === null || typeof e.reverses === "string");
    shapeOk = shapeOk && VENUES.indexOf(e.venue) >= 0 && typeof e.reference === "string" && typeof e.approvedBy === "string" && safeKey(e.idempotencyKey, 128);
    shapeOk = shapeOk && typeof e.prevHash === "string" && typeof e.hash === "string";
    shapeOk = shapeOk && Array.isArray(e.lines) && e.lines.length >= 2 && e.lines.length <= 4;
    shapeOk = shapeOk && e.lines.every((l) => isObj(l) && Object.keys(l).sort().join(",") === "account,cents" && (isSystem(l.account) || known(l.account)) && typeof l.cents === "number" && Number.isSafeInteger(l.cents) && l.cents !== 0);
    if (!shapeOk) { problems.push("entry-shape: " + tag + " is malformed"); return; }
    let sum = 0;
    e.lines.forEach((l) => { sum += l.cents; });
    if (sum !== 0) problems.push("entry-sum: " + tag + " lines add to " + sum);
    if (e.lines.some((l) => l.account === "holds") && HOLD_KINDS.indexOf(e.kind) < 0) problems.push("hold-tag: " + tag + " touches holds but is a " + e.kind);
    if (has(keys, e.idempotencyKey)) problems.push("duplicate-key: " + tag + " reuses an idempotency key");
    keys[e.idempotencyKey] = true;
    if (e.prevHash !== prev) problems.push("hash-chain: " + tag + " prevHash does not match the entry before it");
    if (entryHash(e) !== e.hash) problems.push("hash-chain: " + tag + " hash does not match its fields");
    prev = e.hash;
    good.push(e);
  });
  if (problems.some((p) => /^(entry-shape|hash-chain)/.test(p))) return { ok: false, problems };
  const { bal, held } = derive(good);
  let users = 0;
  Object.keys(reg).forEach((id) => {
    const b = bal[id] || 0;
    if (b < 0) problems.push("negative-balance: " + id + " is below zero");
    users += b;
  });
  const sys = (name) => bal[name] || 0;
  if (!Number.isSafeInteger(users) || users + sys("holds") + sys("fees") + sys("aia-earnings") !== -sys("reserve")) problems.push("conservation: user balances + holds + fees + aia-earnings is not -reserve");
  if (sys("holds") < 0 || sys("fees") < 0 || sys("aia-earnings") < 0 || sys("reserve") > 0) problems.push("negative-balance: a system account has the wrong sign");
  let heldTotal = 0;
  Object.keys(held).forEach((id) => {
    if (held[id] < 0) problems.push("hold-tag: " + id + " has a negative hold");
    heldTotal += held[id];
  });
  if (heldTotal !== sys("holds")) problems.push("hold-tag: holds by account do not add up to the holds account");
  return { ok: problems.length === 0, problems };
}

// The request body a saved entry came from, so a retry of its idempotencyKey still replays after restore().
function bodyOf(e) {
  try {
    const refund = e.kind === "refund";
    const first = e.lines[0].cents;
    return JSON.stringify({
      kind: e.kind, account: refund ? null : e.account, to: refund ? null : e.to, cents: refund ? null : -first,
      feeCents: e.kind === "sale" && e.lines.length === 3 ? e.lines[2].cents : 0, reverses: e.reverses, venue: e.venue, reference: e.reference, approvedBy: e.approvedBy
    });
  } catch (err) { return null; }
}

function createLedger(opts, seed) {
  const o = isObj(opts) ? opts : {};
  const nowFn = typeof o.now === "function" ? o.now : () => Date.now();
  let entries = seed ? seed.entries : [];
  const accounts = seed ? seed.accounts : Object.create(null);
  const idem = Object.create(null);
  let paused = !!(seed && seed.paused);
  let pausedWhy = paused ? String((seed && seed.why) || "paused") : "";
  entries.forEach((e) => { if (isObj(e) && typeof e.idempotencyKey === "string" && !has(idem, e.idempotencyKey)) idem[e.idempotencyKey] = { body: bodyOf(e), entry: e }; });

  const pack = (extra) => deepFreeze(Object.assign({}, extra, FLAGS, { paused }));
  const refuse = (code, message, detail) => pack({ ok: false, code, message: message || null, detail: detail || "" });
  const pauseWith = (why) => { paused = true; pausedWhy = String(why).slice(0, 300); };
  const pausedResult = () => refuse("paused", COPY.paused, pausedWhy);

  function verify() {
    const v = verifyState(entries, accounts);
    if (!v.ok && !paused) pauseWith(v.problems[0]);
    return pack({ ok: v.ok, code: v.ok ? "ok" : "invariant", message: v.ok ? null : COPY.paused, problems: v.problems.slice(), entries: entries.length });
  }

  const ownerOf = (id) => (ARTIFICIAL_KINDS.indexOf(accounts[id].kind) >= 0 ? accounts[id].sponsor : id);

  function openAccount(id, a) {
    if (paused) return pausedResult();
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

  // Turns a raw request into a strict body, or an error.
  function readBody(kind, req) {
    if (!isObj(req)) return { err: refuse("bad-request", null, "the request must be an object") };
    const keys = Object.keys(req);
    const stray = keys.filter((k) => k !== "idempotencyKey" && BODY_FIELDS.indexOf(k) < 0);
    if (stray.length) return { err: refuse("bad-field", null, "unknown field " + JSON.stringify(stray[0]).slice(0, 40)) };
    const key = has(req, "idempotencyKey") ? req.idempotencyKey : undefined;
    if (!safeKey(key, 128)) return { err: refuse("bad-key", null, "idempotencyKey must be a short safe string") };
    const need = NEEDS[kind];
    const body = { kind, account: null, to: null, cents: null, feeCents: 0, reverses: null, venue: "aia", reference: "", approvedBy: null };
    for (let i = 0; i < BODY_FIELDS.length; i++) {
      const f = BODY_FIELDS[i];
      const given = has(req, f) && req[f] !== undefined;
      if (f === "venue" || f === "reference" || f === "approvedBy") continue;
      if (given && !has(need, f)) return { err: refuse("bad-field", null, f + " does not belong on a " + kind) };
      if (given && req[f] === null) return { err: refuse("bad-field", null, f + " cannot be null") };
      if (!given && need[f] === 1) return { err: refuse("bad-field", null, kind + " needs " + f) };
      if (given) body[f] = req[f];
    }
    if (!isCents(body.cents) && need.cents === 1) return { err: refuse("bad-amount", null, "cents must be a positive safe integer") };
    if (has(need, "feeCents") && has(req, "feeCents") && req.feeCents !== undefined && !(typeof req.feeCents === "number" && Number.isSafeInteger(req.feeCents) && req.feeCents >= 0 && req.feeCents < body.cents)) return { err: refuse("bad-amount", null, "feeCents must be a whole number of cents below cents") };
    const badId = ["account", "to"].find((f) => body[f] !== null && !safeAccountId(body[f]));
    if (badId) return { err: refuse("bad-account", null, badId + " is not a safe account id") };
    if (body.reverses !== null && !(typeof body.reverses === "string" && /^myb-[0-9]{6}$/.test(body.reverses))) return { err: refuse("bad-field", null, "reverses must be an entry id") };
    if (has(req, "venue") && req.venue !== undefined) { if (VENUES.indexOf(req.venue) < 0) return { err: refuse("bad-venue", null, "venue must be aia, fund-it-away or off-platform") }; body.venue = req.venue; }
    if (has(req, "reference") && req.reference !== undefined) { if (typeof req.reference !== "string" || req.reference.length > 200 || /[\x00-\x1f\x7f]/.test(req.reference)) return { err: refuse("bad-field", null, "reference must be a short plain string") }; body.reference = req.reference; }
    if (has(req, "approvedBy") && req.approvedBy !== undefined) { if (!safeAccountId(req.approvedBy)) return { err: refuse("approver", COPY.onlyYou, "approvedBy must be an account id") }; body.approvedBy = req.approvedBy; }
    return { key, body };
  }

  function submit(kind, req) {
    if (paused) return pausedResult();
    const read = readBody(kind, req);
    if (read.err) return read.err;
    const { key, body } = read;
    const canon = JSON.stringify(body);
    if (has(idem, key)) {
      const first = idem[key];
      if (first.body !== canon) return refuse("idempotency-conflict", null, "that idempotencyKey was used with a different request");
      return pack({ ok: true, code: "ok", replayed: true, entry: first.entry, message: null, entries: entries.length });
    }
    if (entries.length >= MAX_PRACTICE_ENTRIES) return refuse("practice-full", null, "practice mode holds at most " + MAX_PRACTICE_ENTRIES + " entries");
    // Who is moving, and did their owner say Yes?
    const refundOf = kind === "refund" ? entries.find((e) => e.id === body.reverses) : null;
    if (kind === "refund") {
      if (!refundOf || (refundOf.kind !== "sale" && refundOf.kind !== "spend")) return refuse("bad-refund", null, "only a sale or a spend can be refunded");
      if (entries.some((e) => e.reverses === refundOf.id)) return refuse("bad-refund", null, "that entry was already refunded");
      body.account = refundOf.account;
      body.to = refundOf.to;
      body.cents = refundOf.lines.reduce((s, l) => s + (l.cents < 0 ? -l.cents : 0), 0);
    }
    if (!has(accounts, body.account)) return refuse("unknown-account", null, "open the account first");
    if (body.to !== null && !has(accounts, body.to)) return refuse("unknown-account", null, "open the account first");
    if (body.approvedBy === null || !has(accounts, body.approvedBy) || accounts[body.approvedBy].kind !== "human") return refuse("approver", COPY.onlyYou, "a registered human must say Yes");
    const owner = kind === "refund" && body.to === null ? body.approvedBy : ownerOf(kind === "refund" ? body.to : body.account);
    if (body.approvedBy !== owner) return refuse("approver", COPY.onlyYou, "only the owner (or the sponsor of an ai, si or bot) can say Yes");
    // Artificial accounts: Fund It Away only, no cash-out, nothing off the platform.
    const artificial = ARTIFICIAL_KINDS.indexOf(accounts[body.account].kind) >= 0;
    if (body.venue === "off-platform") return refuse(artificial ? "artificial-off-platform" : "venue-unsupported", null, "MYB cannot be sent off the platform");
    if (artificial && kind === "cash-out") return refuse("artificial-cash-out", null, "ai, si and bot accounts cannot cash out");
    if (artificial && ["spend", "transfer", "sale", "fee"].indexOf(kind) >= 0 && body.venue !== "fund-it-away") return refuse("artificial-venue", null, "ai, si and bot accounts may only use MYB on Fund It Away");
    // Rules by kind. Each returns the lines.
    const { bal, held } = derive(entries);
    const settled = (id) => bal[id] || 0;
    const heldOf = (id) => held[id] || 0;
    const c = body.cents;
    const poor = () => refuse("not-enough", COPY.notEnough, "available is below the amount");
    let lines;
    if (kind === "buy") lines = [{ account: "reserve", cents: -c }, { account: body.account, cents: c }];
    else if (kind === "buy-pending") lines = [{ account: "reserve", cents: -c }, { account: "holds", cents: c }];
    else if (kind === "buy-settled" || kind === "hold-release") {
      if (heldOf(body.account) < c) return refuse("no-hold", null, "not that much is on hold for this account");
      lines = [{ account: "holds", cents: -c }, { account: body.account, cents: c }];
    } else if (kind === "buy-reversed") {
      if (heldOf(body.account) < c) return refuse("no-hold", null, "not that much is on hold for this account");
      lines = [{ account: "holds", cents: -c }, { account: "reserve", cents: c }];
    } else if (kind === "spend" || kind === "fee" || kind === "cash-out" || kind === "transfer" || kind === "sale") {
      if (settled(body.account) < c) return poor();
      if (kind === "spend") lines = [{ account: body.account, cents: -c }, { account: "aia-earnings", cents: c }];
      else if (kind === "fee") lines = [{ account: body.account, cents: -c }, { account: "fees", cents: c }];
      else if (kind === "cash-out") lines = [{ account: body.account, cents: -c }, { account: "reserve", cents: c }];
      else {
        if (body.to === body.account) return refuse("bad-account", null, "to must be a different account");
        if (kind === "transfer") lines = [{ account: body.account, cents: -c }, { account: body.to, cents: c }];
        else {
          lines = [{ account: body.account, cents: -c }, { account: body.to, cents: c - body.feeCents }];
          if (body.feeCents > 0) lines.push({ account: "aia-earnings", cents: body.feeCents });
        }
      }
    } else {
      // refund: the exact opposite of the entry it reverses.
      lines = refundOf.lines.map((l) => ({ account: l.account, cents: -l.cents }));
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        const have = l.account === "holds" ? 0 : settled(l.account);
        if (l.cents < 0 && have < -l.cents) return poor();
      }
    }
    if (lines.some((l) => !Number.isSafeInteger((bal[l.account] || 0) + l.cents))) return refuse("bad-amount", null, "that would pass the largest safe whole number");
    let time;
    try { time = new Date(nowFn()).toISOString(); } catch (e) { return refuse("bad-time", null, "the clock gave no valid time"); }
    const entry = {
      id: "myb-" + String(entries.length + 1).padStart(6, "0"), time, kind, account: body.account, to: body.to, lines,
      idempotencyKey: key, approvedBy: body.approvedBy, reference: body.reference, venue: body.venue,
      reverses: kind === "refund" ? refundOf.id : null,
      prevHash: entries.length ? entries[entries.length - 1].hash : GENESIS_HASH, hash: ""
    };
    entry.hash = entryHash(entry);
    // Check the whole book with the new entry BEFORE it is written. A break pauses the ledger.
    const trial = verifyState(entries.concat([entry]), accounts);
    if (!trial.ok) { pauseWith(trial.problems[0]); return pausedResult(); }
    deepFreeze(entry);
    entries = entries.concat([entry]);
    idem[key] = { body: canon, entry };
    const message = kind === "buy-reversed" ? COPY.sentBack : kind === "buy" || kind === "buy-settled" || kind === "hold-release" ? COPY.added : null;
    return pack({ ok: true, code: "ok", replayed: false, entry, message, entries: entries.length });
  }

  const api = {
    openAccount,
    verify,
    entries: () => entries.slice(),
    hasAccount: (id) => typeof id === "string" && has(accounts, id),
    kindOf: (id) => (typeof id === "string" && has(accounts, id) ? accounts[id].kind : null),
    sponsorOf: (id) => (typeof id === "string" && has(accounts, id) ? accounts[id].sponsor : null),
    balanceOf(id) {
      if (!(typeof id === "string" && has(accounts, id)) && !isSystem(id)) return null;
      const d = derive(entries);
      return (d.bal[id] || 0) + (isSystem(id) ? 0 : d.held[id] || 0);
    },
    heldOf(id) { return typeof id === "string" && has(accounts, id) ? derive(entries).held[id] || 0 : null; },
    availableOf(id) { return typeof id === "string" && has(accounts, id) ? derive(entries).bal[id] || 0 : null; },
    systemBalance(name) { return isSystem(name) ? derive(entries).bal[name] || 0 : null; },
    isPaused: () => paused,
    status: () => pack({ ok: true, code: "ok", message: paused ? COPY.paused : null, entries: entries.length, cap: MAX_PRACTICE_ENTRIES, accounts: Object.keys(accounts).length, head: entries.length ? entries[entries.length - 1].hash : GENESIS_HASH, why: pausedWhy }),
    snapshot: () => Object.assign(clone({
      entries, paused, why: pausedWhy,
      accounts: Object.keys(accounts).map((id) => ({ id, kind: accounts[id].kind, sponsor: accounts[id].sponsor }))
    }), FLAGS)
  };
  KINDS.forEach((k) => { api[k.replace(/-([a-z])/g, (m, ch) => ch.toUpperCase())] = (req) => submit(k, req); });
  return Object.freeze(api);
}

// Rebuild a ledger from snapshot(). Everything is re-checked; a ledger that fails comes back paused.
function restore(snap, opts) {
  let s;
  try { s = clone(snap); } catch (e) { s = null; }
  const bad = (why) => createLedger(opts, { entries: [], accounts: Object.create(null), paused: true, why });
  if (!isObj(s) || !Array.isArray(s.entries) || !Array.isArray(s.accounts)) return bad("snapshot: not a ledger snapshot");
  if (s.practice !== true || s.charged !== false || s.mint !== false || s.collect !== "hold") return bad("snapshot: practice flags were changed");
  const accounts = Object.create(null);
  for (let i = 0; i < s.accounts.length; i++) {
    const a = s.accounts[i];
    if (!isObj(a) || !safeAccountId(a.id) || has(accounts, a.id) || ACCOUNT_KINDS.indexOf(a.kind) < 0) return bad("snapshot: bad account list");
    accounts[a.id] = Object.freeze({ kind: a.kind, sponsor: typeof a.sponsor === "string" ? a.sponsor : null });
  }
  s.entries.forEach((e) => deepFreeze(e));
  const v = verifyState(s.entries, accounts);
  return createLedger(opts, { entries: s.entries, accounts, paused: s.paused === true || !v.ok, why: v.ok ? String(s.why || "") : v.problems[0] });
}

module.exports = {
  MAX_PRACTICE_ENTRIES, MAX_PRACTICE_ACCOUNTS, GENESIS_HASH, FLAGS, SYSTEM_ACCOUNTS, KINDS, ACCOUNT_KINDS, ARTIFICIAL_KINDS, VENUES, COPY,
  isCents, formatMyb, safeAccountId, entryHash, verifyState, createLedger, restore
};
