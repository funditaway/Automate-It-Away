#!/usr/bin/env node
require("./_env-guard");
// Account queues live on acc.queues. Only a password aia_session may read or
// write them. PIN, a desk-code session, and a stranger get 403 { error: "session" }.
// Usage: node scripts/check-account-queues.js
//        node scripts/check-account-queues.js --behavior
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const BEHAVIOR = process.argv.indexOf("--behavior") >= 0;
const DROP = (process.argv.find((a) => a.indexOf("--drop=") === 0) || "").slice(7);
const DROPPED = {};
DROP.split(",").filter(Boolean).forEach((g) => { DROPPED[g] = true; });
const REPORT = process.argv.indexOf("--report") >= 0;
const root = path.join(__dirname, "..");
const queuesPath = path.join(root, "api/queues.js");
const store = path.join(os.tmpdir(), "aia-account-queues-" + Date.now() + "-" + process.pid + ".json");
process.env.AIA_STORE_PATH = store;
Object.keys(process.env).forEach(function (k) {
  if (/BLOB|VERCEL|XAI|GROK|OPENAI|ANTHROPIC/.test(k)) delete process.env[k];
});
delete global.__aia;
delete global.__aiaHydrate;

let failed = 0;
const failedGroups = {};
// --report: also print one GROUPFAIL line per assert group that failed, so the
// parent can prove each mutant is caught by exactly its declared groups.
function fail(msg, group) {
  failed += 1;
  const g = group || "_";
  if (REPORT && !failedGroups[g]) console.log("GROUPFAIL " + g);
  failedGroups[g] = true;
  console.error("FAIL " + msg);
}
function pass(msg) { console.log("ok  " + msg); }
function on(group) { return !DROPPED[group]; }
function check(group, cond, msg) {
  if (!on(group)) return;
  if (cond) pass(msg);
  else fail(msg, group);
}

function mockRes() {
  return {
    headers: {}, statusCode: 200, body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    send(b) { this.body = b; return this; },
    end(b) { if (b !== undefined && this.body == null) this.body = b; return this; }
  };
}
async function call(handler, method, headers, body, query) {
  const res = mockRes();
  const raw = typeof body === "string" ? body : null;
  const strBody = body && typeof body === "object" && typeof body.__rawBody === "string" ? body.__rawBody : null;
  const reqBody = raw !== null ? undefined : (strBody !== null ? strBody : (body === undefined ? {} : body));
  try {
    await handler({
      method: method,
      headers: headers || {},
      body: reqBody,
      query: query || {},
      url: "/api/queues",
      on(ev, fn) {
        if (raw !== null) {
          if (ev === "data") setImmediate(() => fn(raw));
          if (ev === "end") setImmediate(() => setImmediate(fn));
        } else if (ev === "end") {
          setImmediate(fn);
        }
      }
    }, res);
  } catch (e) {
    res.threw = String((e && e.message) || e);
  }
  return res;
}
function read(rel) { return fs.readFileSync(path.join(root, rel), "utf8"); }

const FAMILY = "👨‍👩‍👧‍👦";
const OWNER_PIN = "4821";
const EMAIL = "queues-owner@example.com";
const PASSWORD = "good-pass1";
const SLUG = "queues-books";

async function behavior() {
  const src = read("api/queues.js");
  check("source", src.indexOf('error: code') >= 0 || src.indexOf('error: "session"') >= 0 || src.indexOf('refuse(res, 403, "session")') >= 0,
    "queues.js refuses with an error code");
  check("source", src.indexOf("acc.queues") >= 0 && src.indexOf("lib.save") >= 0 || src.indexOf("await save()") >= 0,
    "queues are stored on acc.queues and saved with lib.save()");
  check("source", src.indexOf("queueSession") >= 0 && src.indexOf("gateSession") >= 0,
    "gate uses queueSession like ?desks=all");
  check("source", src.indexOf("Intl.Segmenter") >= 0 && src.indexOf("fallbackGraphemes") >= 0,
    "name cut is grapheme-safe with a ZWJ fallback");
  const syntax = spawnSync(process.execPath, ["--check", queuesPath], { encoding: "utf8" });
  if (syntax.status !== 0) fail("api/queues.js must parse: " + (syntax.stderr || ""));
  else pass("api/queues.js parses");

  // Count lib.save() calls: wrap it before api/queues.js takes its copy.
  const lib = require(path.join(root, "api/_lib"));
  const realSave = lib.save;
  let saveCalls = 0;
  lib.save = function () { saveCalls += 1; return realSave.apply(this, arguments); };
  const auth = require(path.join(root, "api/auth"));
  const accountHttp = require(path.join(root, "api/_account-http"));
  const queues = require(path.join(root, "api/queues"));
  const outbound = [];
  const prevFetch = global.fetch;
  global.fetch = function (u) {
    outbound.push(String(u));
    return Promise.reject(new Error("offline"));
  };
  await lib.ready();

  const opened = await call(auth, "POST", { "x-workspace": SLUG }, {
    action: "open", slug: SLUG, biz: "Queues Books", name: "James", pin: OWNER_PIN
  }, {});
  if (opened.statusCode !== 201 || !opened.body || !opened.body.account) {
    fail("could not open a desk, got " + opened.statusCode + " " + JSON.stringify(opened.body));
    return;
  }
  const pw = await call(accountHttp, "POST", { "x-workspace": SLUG, "x-pin": OWNER_PIN }, {
    action: "password", email: EMAIL, password: PASSWORD
  }, {});
  if (pw.statusCode !== 200) {
    fail("could not set a password, got " + pw.statusCode + " " + JSON.stringify(pw.body));
    return;
  }
  const login = await call(accountHttp, "POST", {}, { action: "login", email: EMAIL, password: PASSWORD }, {});
  const token = login.body && login.body.session && login.body.session.token;
  if (login.statusCode !== 200 || !token) {
    fail("email login should return a password session, got " + login.statusCode);
    return;
  }
  pass("password aia_session issued");
  const owner = { "x-session": token };

  const pinLogin = await call(auth, "POST", { "x-workspace": SLUG }, {
    action: "login", slug: SLUG, pin: OWNER_PIN, name: SLUG
  }, {});
  const deskTok = pinLogin.body && pinLogin.body.session && pinLogin.body.session.token;
  if (!deskTok) fail("desk-code login did not return a session token");
  else pass("desk-code session issued");

  const acc = (lib.mem.accounts || []).find((a) => a && a.id === opened.body.account.id);
  if (!acc) {
    fail("account missing after open");
    return;
  }

  // A second desk this account can read, and a foreign desk it cannot.
  lib.mem.workspaces.push({
    slug: "other-shop",
    biz: "Other Shop",
    accountId: acc.id,
    people: [{ id: "p_other_q", name: "James", role: "owner", kind: "owner", status: "approved", accountId: acc.id }]
  });
  acc.desks = Array.isArray(acc.desks) ? acc.desks.concat(["other-shop"]) : [SLUG, "other-shop"];
  lib.mem.workspaces.push({
    slug: "foreign-desk",
    biz: "Foreign Desk",
    people: [{ id: "p_foreign", name: "Pat", role: "owner", kind: "owner", status: "approved" }]
  });
  lib.mem.workspaces.push({
    slug: "third-shop",
    biz: "Third Shop",
    accountId: acc.id,
    people: [{ id: "p_third_q", name: "James", role: "owner", kind: "owner", status: "approved", accountId: acc.id }]
  });
  acc.desks = acc.desks.concat(["third-shop"]);
  lib.mem.workspaces.push({
    slug: "pend-desk",
    biz: "Pend Desk",
    people: [{ id: "p_pend_q", name: "James", role: "helper", kind: "helper", status: "pending", accountId: acc.id }]
  });
  lib.mem.workspaces.push({
    slug: "gone-desk",
    biz: "Gone Desk",
    people: [{ id: "p_gone_owner", name: "Zed", role: "owner", kind: "owner", status: "approved" }]
  });
  acc.desks = acc.desks.concat(["gone-desk"]);

  outbound.length = 0;

  function assertCode(res, status, code, group, label) {
    check(group, res.statusCode === status, label + " status is " + status + ", got " + res.statusCode);
    check(group, res.body && res.body.ok === false && res.body.error === code,
      label + " error code is " + JSON.stringify(code) + ", got " + JSON.stringify(res.body && res.body.error));
    check(group, res.body && Object.keys(res.body).every((k) => k === "ok" || k === "error"),
      label + " 403/4xx body has only ok and an error code, no sentence");
    check(group, !res.body || !/\s/.test(String(res.body.error || "")),
      label + " error is a code, not a user-facing sentence");
  }

  function assertOk(res, group, label) {
    check(group, res.statusCode === 200, label + " is 200, got " + res.statusCode);
    check(group, res.body && res.body.ok === true, label + " carries ok:true");
  }

  // A refused call (or a GET) writes nothing: mem, acc.queues and lib.save() stay as they were.
  async function noWrite(group, label, run) {
    const memBefore = JSON.stringify(lib.mem);
    const had = Object.prototype.hasOwnProperty.call(acc, "queues");
    const rowsBefore = acc.queues;
    const saves = saveCalls;
    const res = await run();
    check(group, JSON.stringify(lib.mem) === memBefore, label + " does not change mem");
    check(group, Object.prototype.hasOwnProperty.call(acc, "queues") === had && acc.queues === rowsBefore,
      label + " does not touch acc.queues");
    check(group, saveCalls === saves, label + " does not call lib.save, got " + (saveCalls - saves) + " call(s)");
    return res;
  }

  // ---- Gate ----
  const pinHdr = { "x-workspace": SLUG, "x-pin": OWNER_PIN };
  const pinGet = await call(queues, "GET", pinHdr, {}, {});
  assertCode(pinGet, 403, "session", "gatePin", "PIN GET");
  const pinPost = await call(queues, "POST", pinHdr, { action: "save", name: "Via pin", desks: [SLUG] }, {});
  assertCode(pinPost, 403, "session", "gatePin", "PIN POST");

  const deskHdr = { "x-session": deskTok };
  const deskGet = await call(queues, "GET", deskHdr, {}, {});
  assertCode(deskGet, 403, "session", "gateDesk", "desk-code GET");
  const deskPost = await call(queues, "POST", deskHdr, { action: "save", name: "Via desk", desks: [SLUG] }, {});
  assertCode(deskPost, 403, "session", "gateDesk", "desk-code POST");

  const strangerGet = await call(queues, "GET", {}, {}, {});
  assertCode(strangerGet, 403, "session", "gateStranger", "stranger GET");
  const strangerPost = await call(queues, "POST", {}, { action: "save", name: "Via stranger", desks: [SLUG] }, {});
  assertCode(strangerPost, 403, "session", "gateStranger", "stranger POST");

  // Later asserts are not about the gate. Drop any row a gate mutant may have written.
  delete acc.queues;

  function sessionRow(tok) {
    return (lib.mem.sessions || []).find((s) => s && s.token === tok) || null;
  }
  async function freshLogin() {
    const before = new Set(lib.mem.sessions || []);
    const l = await call(accountHttp, "POST", {}, { action: "login", email: EMAIL, password: PASSWORD }, {});
    const tok = l.body && l.body.session && l.body.session.token;
    const row = (lib.mem.sessions || []).find((x) => x && !before.has(x)) || sessionRow(tok);
    return { tok: tok, row: row, hdr: { "x-session": tok } };
  }

  // Removed seat (password session whose personId was spliced off its desk).
  const rs = await freshLogin();
  const home = (lib.mem.workspaces || []).find((w) => w && w.slug === SLUG);
  if (home && rs.row) {
    home.people.push({ id: "p_seat_aq", name: "James", role: "owner", kind: "owner", status: "approved", accountId: acc.id });
    rs.row.personId = "p_seat_aq";
    home.people = home.people.filter((p) => p && p.id !== "p_seat_aq");
  }
  const removedGet = await call(queues, "GET", rs.hdr, {}, {});
  assertCode(removedGet, 403, "session", "gateRemoved", "removed-seat GET");
  const removedPost = await call(queues, "POST", rs.hdr, { action: "save", name: "Via gone seat", desks: [SLUG] }, {});
  assertCode(removedPost, 403, "session", "gateRemoved", "removed-seat POST");

  const ma = await freshLogin();
  if (ma.row) { ma.row.accountId = "acct_missing_x"; ma.row.personId = "acct_missing_x_owner"; }
  const missingGet = await call(queues, "GET", ma.hdr, {}, {});
  assertCode(missingGet, 403, "session", "gateMissing", "missing-account GET");

  function assertExact403(res, group, label) {
    check(group, res.statusCode === 403 && res.body && JSON.stringify(res.body) === '{"ok":false,"error":"session"}',
      label + " body is exactly {ok:false,error:session}, got " + JSON.stringify(res.body));
    check(group, Object.keys(res.headers || {}).every((k) => /^Access-Control-/i.test(k)),
      label + " 403 has only CORS headers, got " + JSON.stringify(res.headers));
    check(group, !res.threw, label + " did not throw");
  }
  assertExact403(pinGet, "leak403", "PIN GET");
  assertExact403(removedGet, "leak403", "removed-seat GET");
  assertExact403(missingGet, "leak403", "missing-account GET");

  const putRes = await call(queues, "PUT", owner, { action: "save", name: "Via put", desks: [SLUG] }, {});
  assertCode(putRes, 405, "method", "method405", "PUT");
  check("method405", putRes.statusCode !== 200, "PUT is not 200");
  const patchRes = await call(queues, "PATCH", owner, { action: "forget", id: "x" }, {});
  assertCode(patchRes, 405, "method", "method405", "PATCH");

  const memBeforeGet = JSON.stringify(lib.mem);
  const storeBeforeGet = fs.existsSync(store) ? fs.readFileSync(store, "utf8") : "";
  const accKeysBeforeGet = Object.keys(acc).slice();
  const savesBeforeGet = saveCalls;
  const firstGet = await call(queues, "GET", owner, {}, {});
  check("getWrite", saveCalls === savesBeforeGet, "GET does not call lib.save");
  assertOk(firstGet, "okTrue", "owner GET of empty queues");
  check("okTrue", firstGet.body && Array.isArray(firstGet.body.queues) && firstGet.body.queues.length === 0,
    "owner GET starts with no queues");
  check("getWrite", !Object.prototype.hasOwnProperty.call(acc, "queues"),
    "GET does not invent a stored queues array");
  check("getWrite", memBeforeGet === JSON.stringify(lib.mem), "GET does not change mem");
  check("getWrite", (fs.existsSync(store) ? fs.readFileSync(store, "utf8") : "") === storeBeforeGet,
    "GET does not write the store");
  check("getWrite", Object.keys(acc).join() === accKeysBeforeGet.join() && !("queuesReadAt" in acc),
    "GET does not stamp the account");

  // ---- Save, dedupe, readable filter, ok:true ----
  const saved = await call(queues, "POST", owner, {
    action: "save",
    name: "  Shop  ",
    desks: [SLUG, SLUG]
  }, {});
  assertOk(saved, "okTrue", "save");
  check("okTrue", saved.body && saved.body.name === "Shop" && saved.body.queue && saved.body.queue.name === "Shop",
    "the name is trimmed, got " + JSON.stringify(saved.body && saved.body.name));
  const savedDesks = (saved.body && saved.body.queue && saved.body.queue.desks) || [];
  check("dedupe", savedDesks.filter((d) => d === SLUG).length === 1,
    "the home desk is stored once (deduped)");
  check("okTrue", saved.body && saved.body.ok === true && saved.body.name === "Shop",
    "save returns the saved name and ok:true");

  const filtered = await call(queues, "POST", owner, {
    action: "save",
    name: "Filter",
    desks: [SLUG, "foreign-desk", "not-a-desk"]
  }, {});
  assertOk(filtered, "okTrue", "readable-desk filter save");
  const filterDesks = (filtered.body && filtered.body.queue && filtered.body.queue.desks) || [];
  check("readable", filterDesks.indexOf("foreign-desk") < 0 && filterDesks.indexOf("not-a-desk") < 0,
    "a desk the account cannot read is filtered out");
  // Forget Filter so later clash counts stay about Shop only.
  if (filtered.body && filtered.body.queue && filtered.body.queue.id) {
    await call(queues, "POST", owner, { action: "forget", id: filtered.body.queue.id }, {});
  }

  // Reuse the stored desks so a dropped dedupe still no-ops (set key would otherwise differ).
  const again = await call(queues, "POST", owner, { action: "save", name: "Shop", desks: savedDesks.length ? savedDesks : [SLUG] }, {});
  assertOk(again, "okTrue", "same name + same desks");
  check("clashSuffix", again.body && again.body.name === "Shop" && again.body.queue && again.body.queue.id === saved.body.queue.id,
    "same name + same desks is an update/no-op, not a suffix");
  const listed = await call(queues, "GET", owner, {}, {});
  check("clashSuffix", listed.body && listed.body.queues && listed.body.queues.length === 1,
    "no-op save does not add a second queue");

  // ---- Name clash with different desks ----
  const clash = await call(queues, "POST", owner, { action: "save", name: "Shop", desks: [SLUG, "other-shop"] }, {});
  assertOk(clash, "okTrue", "clash save");
  check("clashSuffix", clash.body && clash.body.name === "Shop 2" && clash.body.queue && clash.body.queue.name === "Shop 2",
    "a name clash with different desks is saved quietly as \"Shop 2\", got " + JSON.stringify(clash.body && clash.body.name));
  check("clashSuffix", clash.body && clash.body.queue && clash.body.queue.desks.slice().sort().join(",") === [SLUG, "other-shop"].sort().join(","),
    "the suffixed queue keeps the new desks");
  const listed2 = await call(queues, "GET", owner, {}, {});
  check("clashSuffix", listed2.body && listed2.body.queues && listed2.body.queues.length === 2,
    "both queues are kept after a clash");
  check("clashSuffix", listed2.body && listed2.body.queues.some((q) => q.name === "Shop") && listed2.body.queues.some((q) => q.name === "Shop 2"),
    "GET still has Shop and Shop 2");

  const shop3 = await call(queues, "POST", owner, { action: "save", name: "Shop", desks: ["other-shop"] }, {});
  assertOk(shop3, "okTrue", "Shop 3 save");
  check("number3", shop3.body && shop3.body.name === "Shop 3" && shop3.body.queue && shop3.body.queue.name === "Shop 3",
    "the next free suffix after 2 is 3, got " + JSON.stringify(shop3.body && shop3.body.name));

  const reordered = await call(queues, "POST", owner, { action: "save", name: "Shop", desks: ["other-shop", SLUG] }, {});
  assertOk(reordered, "okTrue", "reordered desks");
  check("deskOrder", reordered.body && reordered.body.queue && reordered.body.queue.id === clash.body.queue.id,
    "same desks in a different order update the existing queue, not a new suffix");
  check("deskOrder", reordered.body && reordered.body.name === "Shop 2" &&
    JSON.stringify(((acc.queues || []).find((q) => q && q.id === clash.body.queue.id) || {}).desks) === JSON.stringify(["other-shop", SLUG]),
    "the in-place update keeps the name and takes the new desk order");

  const again2 = await call(queues, "POST", owner, { action: "save", name: "Shop", desks: ["other-shop"] }, {});
  assertOk(again2, "okTrue", "repeat Shop 3 desks");
  check("repeatSave", again2.body && again2.body.queue && again2.body.queue.id === shop3.body.queue.id && again2.body.name === "Shop 3",
    "a repeat save of the same desks under a numbered name updates in place (no Shop 4)");

  const again2b = await call(queues, "POST", owner, { action: "save", name: "Shop", desks: [SLUG, "other-shop"] }, {});
  check("repeatSave", again2b.body && again2b.body.queue && again2b.body.queue.id === clash.body.queue.id,
    "Shop + the Shop 2 desk set again is a no-op, not Shop 4");

  const caseSame = await call(queues, "POST", owner, { action: "save", name: "shop", desks: [SLUG] }, {});
  check("clashCase", caseSame.body && caseSame.body.queue && caseSame.body.queue.id === saved.body.queue.id,
    "same name with different casing and the same desks is an update/no-op");
  const caseClash = await call(queues, "POST", owner, { action: "save", name: "shop", desks: ["third-shop"] }, {});
  assertOk(caseClash, "okTrue", "case-insensitive clash");
  check("clashCase", caseClash.body && caseClash.body.name === "shop 4",
    "a case-insensitive name clash with new desks uses the next suffix, got " + JSON.stringify(caseClash.body && caseClash.body.name));
  if (caseClash.body && caseClash.body.queue && caseClash.body.queue.id) {
    await call(queues, "POST", owner, { action: "forget", id: caseClash.body.queue.id }, {});
  }

  const ws1 = await call(queues, "POST", owner, { action: "save", name: "Front  counter", desks: ["third-shop"] }, {});
  assertOk(ws1, "okTrue", "collapsed whitespace save");
  check("whitespace", ws1.body && ws1.body.name === "Front counter",
    "whitespace runs collapse when saving a name, got " + JSON.stringify(ws1.body && ws1.body.name));
  const ws2 = await call(queues, "POST", owner, { action: "save", name: "Front counter", desks: ["third-shop"] }, {});
  check("whitespace", ws2.body && ws2.body.queue && ws2.body.queue.id === ws1.body.queue.id,
    "a collapsed name with the same desks is an update/no-op, not a second row");
  const ws3 = await call(queues, "POST", owner, { action: "save", name: "Front\tcounter", desks: [SLUG] }, {});
  check("whitespace", ws3.body && ws3.body.name === "Front counter 2",
    "tab is treated as whitespace and a different desk set is suffixed, got " + JSON.stringify(ws3.body && ws3.body.name));
  if (ws1.body && ws1.body.queue) await call(queues, "POST", owner, { action: "forget", id: ws1.body.queue.id }, {});
  if (ws3.body && ws3.body.queue) await call(queues, "POST", owner, { action: "forget", id: ws3.body.queue.id }, {});

  // A 40-grapheme name: its " 2" row was cut to fit, and a repeat save still finds it.
  const longName = "N".repeat(40);
  const ln1 = await call(queues, "POST", owner, { action: "save", name: longName, desks: [SLUG] }, {});
  const ln2 = await call(queues, "POST", owner, { action: "save", name: longName, desks: ["third-shop"] }, {});
  check("repeatSave", ln2.body && ln2.body.name === "N".repeat(38) + " 2", "a 40-grapheme clash is cut to fit \" 2\", got " + JSON.stringify(ln2.body && ln2.body.name));
  const ln3 = await call(queues, "POST", owner, { action: "save", name: longName, desks: ["third-shop"] }, {});
  check("repeatSave", ln3.body && ln2.body && ln3.body.queue && ln2.body.queue && ln3.body.queue.id === ln2.body.queue.id,
    "a repeat save of a long name finds its cut numbered row (no third row)");
  for (const r of [ln1, ln2, ln3]) if (r.body && r.body.queue && (acc.queues || []).some((q) => q.id === r.body.queue.id)) await call(queues, "POST", owner, { action: "forget", id: r.body.queue.id }, {});

  // ---- Edit by id: never suffixed against itself; only another queue's name clashes ----
  const edCountBefore = (acc.queues || []).length;
  const ed = await call(queues, "POST", owner, { action: "save", name: "Edit me", desks: [SLUG] }, {});
  const edId = ed.body && ed.body.queue && ed.body.queue.id;
  const ed2 = await call(queues, "POST", owner, { action: "save", id: edId, name: "Edit me", desks: ["third-shop"] }, {});
  assertOk(ed2, "selfEdit", "edit by id with its own name");
  check("selfEdit", ed2.body && ed2.body.name === "Edit me" && ed2.body.queue && ed2.body.queue.id === edId &&
    JSON.stringify(ed2.body.queue.desks) === JSON.stringify(["third-shop"]),
    "editing a queue by id under its own name keeps the name and takes the new desks, got " + JSON.stringify(ed2.body));
  const ed3 = await call(queues, "POST", owner, { action: "save", id: edId, name: "  edit   ME ", desks: ["third-shop", SLUG] }, {});
  check("selfEdit", ed3.body && ed3.body.name === "edit ME" && ed3.body.queue && ed3.body.queue.id === edId,
    "editing by id with a case/space variant of its own name is not suffixed, got " + JSON.stringify(ed3.body && ed3.body.name));
  check("selfEdit", (acc.queues || []).length === edCountBefore + 1, "edits by id never add a row");
  const ed4 = await call(queues, "POST", owner, { action: "save", id: edId, name: "Shop", desks: ["third-shop"] }, {});
  assertOk(ed4, "editClash", "edit by id onto another queue's name");
  check("editClash", ed4.body && ed4.body.queue && ed4.body.queue.id === edId && /^Shop [0-9]+$/.test(String(ed4.body.name)) &&
    (acc.queues || []).filter((q) => q && String(q.name).toLowerCase() === "shop").length === 1,
    "editing by id onto ANOTHER queue's name is suffixed, got " + JSON.stringify(ed4.body && ed4.body.name));
  const shop2Row = (acc.queues || []).find((q) => q && q.name === "Shop 2");
  const ed5 = shop2Row ? await call(queues, "POST", owner, { action: "save", id: shop2Row.id, name: "Shop", desks: shop2Row.desks.slice() }, {}) : null;
  check("editClash", ed5 && ed5.body && ed5.body.name === "Shop 2" && ed5.body.queue.id === shop2Row.id,
    "editing Shop 2 by id under the name Shop stays Shop 2 (Shop is another queue), got " + JSON.stringify(ed5 && ed5.body && ed5.body.name));
  const badId = await noWrite("refuseSave", "non-string id", () => call(queues, "POST", owner, { action: "save", id: { x: 1 }, name: "Bad id", desks: [SLUG] }, {}));
  assertCode(badId, 400, "id", "refuseSave", "non-string id");
  if (edId) await call(queues, "POST", owner, { action: "forget", id: edId }, {});

  // ---- Emoji cut ----
  const long = "A".repeat(39) + FAMILY + "X";
  const cut = await call(queues, "POST", owner, { action: "save", name: long, desks: [SLUG] }, {});
  assertOk(cut, "okTrue", "emoji-cut save");
  const want = "A".repeat(39) + FAMILY;
  check("emojiCut", cut.body && cut.body.name === want,
    "name is cut to 40 graphemes without splitting an emoji, got " + JSON.stringify(cut.body && cut.body.name));
  check("emojiCut", cut.body && cut.body.name.indexOf(FAMILY) >= 0 && cut.body.name.indexOf("X") < 0,
    "the family emoji is kept whole and the 41st grapheme is dropped");

  // Direct cleanName, including when Intl.Segmenter is missing (fallback).
  const wantCut = queues.cleanName(long);
  check("emojiCut", wantCut === want, "cleanName keeps the family emoji in 40 graphemes");
  const Segmenter = Intl.Segmenter;
  delete Intl.Segmenter;
  try {
    const fallback = queues.cleanName(long);
    check("emojiCut", fallback === want, "ZWJ fallback cut also keeps the family emoji");
    const flagRaw = "B".repeat(39) + "🇺🇸" + "X";
    const flagWant = "B".repeat(39) + "🇺🇸";
    check("fallbackXtra", queues.cleanName(flagRaw) === flagWant,
      "ZWJ fallback cut keeps a flag pair whole, got " + JSON.stringify(queues.cleanName(flagRaw)));
    const skinRaw = "C".repeat(39) + "👍🏽" + "!";
    const skinWant = "C".repeat(39) + "👍🏽";
    check("fallbackXtra", queues.cleanName(skinRaw) === skinWant,
      "ZWJ fallback cut keeps a skin-tone modifier, got " + JSON.stringify(queues.cleanName(skinRaw)));
  } finally {
    if (Segmenter) Intl.Segmenter = Segmenter;
  }

  // Control strip on a name that would otherwise stay
  const ctrl = await call(queues, "POST", owner, { action: "save", name: "Hi\u0001There", desks: ["other-shop"] }, {});
  assertOk(ctrl, "okTrue", "control-strip save");
  check("controlStrip", ctrl.body && /^Hi\s*There$/.test(String(ctrl.body.name)),
    "control characters are removed from the name, got " + JSON.stringify(ctrl.body && ctrl.body.name));
  check("controlSpace", ctrl.body && ctrl.body.name === "Hi There",
    "a control character becomes a space, not deleted, got " + JSON.stringify(ctrl.body && ctrl.body.name));
  const runCtrl = queues.cleanName("A\u0001\u0002 \u0003B\u0000");
  check("controlSpace", runCtrl === "A B",
    "a run of control characters and spaces collapses to one space, got " + JSON.stringify(runCtrl));
  check("controlStrip", ctrl.body && String(ctrl.body.name).indexOf("\u0001") < 0,
    "no control character remains in the saved name");
  const midCtrl = await call(queues, "POST", owner, { action: "save", name: "Cee\u000eOne", desks: ["third-shop"] }, {});
  check("controlPartial", midCtrl.body && midCtrl.body.name === "Cee One" && String(midCtrl.body.name).indexOf("\u000e") < 0,
    "C0 controls outside 0-8 become a space, got " + JSON.stringify(midCtrl.body && midCtrl.body.name));
  const delCtrl = await call(queues, "POST", owner, { action: "save", name: "Dee\u007fTwo", desks: ["third-shop"] }, {});
  check("controlPartial", delCtrl.body && delCtrl.body.name === "Dee Two" && String(delCtrl.body.name).indexOf("\u007f") < 0,
    "DEL becomes a space, got " + JSON.stringify(delCtrl.body && delCtrl.body.name));
  const c1 = queues.cleanName("Eff\u0085Gee\u009fHa");
  check("controlPartial", c1 === "Eff Gee Ha", "C1 controls (U+0080-U+009F) become a space, got " + JSON.stringify(c1));
  const allC0 = [];
  for (let c = 0; c < 32; c++) allC0.push(String.fromCharCode(c));
  const everyC0 = queues.cleanName("X" + allC0.join("") + "\u007fZ");
  check("controlPartial", !/[\u0000-\u001f\u007f-\u009f]/.test(everyC0) && everyC0 === "X Z",
    "every C0 control and DEL is replaced, got " + JSON.stringify(everyC0));
  if (midCtrl.body && midCtrl.body.queue) await call(queues, "POST", owner, { action: "forget", id: midCtrl.body.queue.id }, {});
  if (delCtrl.body && delCtrl.body.queue && (!midCtrl.body || delCtrl.body.queue.id !== midCtrl.body.queue.id)) {
    await call(queues, "POST", owner, { action: "forget", id: delCtrl.body.queue.id }, {});
  }

  const cutSpace = "A".repeat(39) + " " + "X";
  const cutTrim = queues.cleanName(cutSpace);
  check("trimAfterCut", cutTrim === "A".repeat(39),
    "a trailing space left after the 40-grapheme cut is trimmed, got " + JSON.stringify(cutTrim));

  const pendingOnly = await call(queues, "POST", owner, { action: "save", name: "Pending only", desks: ["pend-desk"] }, {});
  assertCode(pendingOnly, 400, "desks", "pendingDesk", "pending-seat desk");
  const staleOnly = await call(queues, "POST", owner, { action: "save", name: "Stale only", desks: ["gone-desk"] }, {});
  assertCode(staleOnly, 400, "desks", "staleDesk", "stale acc.desks desk");
  const mixed = await call(queues, "POST", owner, { action: "save", name: "Mixed", desks: ["gone-desk", "pend-desk", "foreign-desk", SLUG, SLUG, { toString: "x" }, 7, null] }, {});
  assertOk(mixed, "zeroDesks", "some bad, stale, pending, duplicate or non-string desks");
  check("zeroDesks", mixed.body && mixed.body.queue && JSON.stringify(mixed.body.queue.desks) === JSON.stringify([SLUG]),
    "bad, stale, pending and duplicate desks are dropped quietly, got " + JSON.stringify(mixed.body && mixed.body.queue && mixed.body.queue.desks));
  if (mixed.body && mixed.body.queue) await call(queues, "POST", owner, { action: "forget", id: mixed.body.queue.id }, {});
  for (const bad of [["foreign-desk"], ["gone-desk", "pend-desk", "not-a-desk"], [], [{ toString: "x" }, 1, null]]) {
    const zero = await noWrite("zeroDesks", "zero readable desks " + JSON.stringify(bad), () =>
      call(queues, "POST", owner, { action: "save", name: "Zero", desks: bad }, {}));
    assertCode(zero, 400, "desks", "zeroDesks", "zero readable desks " + JSON.stringify(bad));
    check("zeroDesks", !zero.threw, "zero readable desks " + JSON.stringify(bad) + " does not throw");
  }

  const variants = [SLUG, "QUEUES-BOOKS", " queues books ", "Queues_Books"];
  const enc = await call(queues, "POST", owner, { action: "save", name: "Encode", desks: variants }, {});
  assertOk(enc, "okTrue", "case/encoding dedupe");
  check("encodeDedupe", enc.body && enc.body.queue && enc.body.queue.desks && enc.body.queue.desks.length === 1 && enc.body.queue.desks[0] === SLUG,
    "case and encoding variants of the same desk dedupe to one, got " + JSON.stringify(enc.body && enc.body.queue && enc.body.queue.desks));
  if (enc.body && enc.body.queue) await call(queues, "POST", owner, { action: "forget", id: enc.body.queue.id }, {});

const objName = await call(queues, "POST", owner, { action: "save", name: { a: 1 }, desks: [SLUG] }, {});
  assertCode(objName, 400, "name", "nameType", "object name");
  check("nameType", !objName.threw && objName.statusCode === 400, "object name does not throw or 500");
  const toStrName = await call(queues, "POST", owner, { action: "save", name: { toString: "x" }, desks: [SLUG] }, {});
  assertCode(toStrName, 400, "name", "nameType", "toString object name");
  check("nameType", !toStrName.threw && toStrName.statusCode !== 500, "toString object name does not throw or 500");
  const arrName = await call(queues, "POST", owner, { action: "save", name: ["Front"], desks: [SLUG] }, {});
  assertCode(arrName, 400, "name", "nameType", "array name");
  const numName = await call(queues, "POST", owner, { action: "save", name: 12345, desks: [SLUG] }, {});
  assertCode(numName, 400, "name", "nameType", "number name");
  const boolName = await call(queues, "POST", owner, { action: "save", name: true, desks: [SLUG] }, {});
  assertCode(boolName, 400, "name", "nameType", "boolean name");
  for (const nn of [{ a: 1 }, { toString: "x" }, ["Front"], 12345, true, null]) {
    await noWrite("nameType", "non-string name " + JSON.stringify(nn), () =>
      call(queues, "POST", owner, { action: "save", name: nn, desks: [SLUG] }, {}));
  }
  const rawJson = await noWrite("bodyType", "non-JSON body", () => call(queues, "POST", owner, "not-json", {}));
  assertCode(rawJson, 400, "body", "bodyType", "non-JSON body");
  check("bodyType", !rawJson.threw && rawJson.statusCode === 400,
    "non-JSON body is a plain 400 code, not a 500");
  const rawStr = await noWrite("bodyType", "non-JSON string req.body", () =>
    call(queues, "POST", owner, { __rawBody: "{name:" }, {}));
  assertCode(rawStr, 400, "body", "bodyType", "non-JSON string req.body");
  check("bodyType", !rawStr.threw, "non-JSON string req.body does not throw");
  const strOk = await call(queues, "POST", owner, { __rawBody: JSON.stringify({ action: "save", name: "Str body", desks: [SLUG] }) }, {});
  assertOk(strOk, "bodyType", "a JSON string req.body");
  if (strOk.body && strOk.body.queue) await call(queues, "POST", owner, { action: "forget", id: strOk.body.queue.id }, {});
  for (const b of ["[1,2]", "5", "\"Shop\"", "null"]) {
    const r = await noWrite("bodyType", "JSON body " + b, () => call(queues, "POST", owner, b, {}));
    assertCode(r, 400, "body", "bodyType", "JSON non-object body " + b);
  }
  const arrBody = await call(queues, "POST", owner, [1, 2], {});
  assertCode(arrBody, 400, "body", "bodyType", "array body");

  // ---- Non-array desks ----
  const bad1 = await noWrite("refuseSave", "string desks", () => call(queues, "POST", owner, { action: "save", name: "Bad", desks: SLUG }, {}));
  assertCode(bad1, 400, "desks", "nonArray", "string desks");
  const bad2 = await call(queues, "POST", owner, { action: "save", name: "Bad", desks: { slug: SLUG } }, {});
  assertCode(bad2, 400, "desks", "nonArray", "object desks");
  const bad3 = await call(queues, "POST", owner, { action: "save", name: "Bad" }, {});
  assertCode(bad3, 400, "desks", "nonArray", "missing desks");

  // ---- 50 desk cap ----
  const manySlugs = [];
  for (let i = 0; i < 51; i++) {
    const slug = "cap-desk-" + i;
    manySlugs.push(slug);
    lib.mem.workspaces.push({
      slug: slug,
      biz: "Cap " + i,
      accountId: acc.id,
      people: [{ id: "p_cap_" + i, name: "James", role: "owner", kind: "owner", status: "approved", accountId: acc.id }]
    });
  }
  const over50 = await call(queues, "POST", owner, { action: "save", name: "Too many", desks: manySlugs }, {});
  assertCode(over50, 400, "desks", "deskCap", "51 readable desks");
  const fifty = await call(queues, "POST", owner, { action: "save", name: "Fifty", desks: manySlugs.slice(0, 50) }, {});
  assertOk(fifty, "okTrue", "exactly 50 desks");
  check("deskCap", fifty.body && fifty.body.queue && fifty.body.queue.desks.length === 50,
    "exactly 50 readable desks are accepted");

  // ---- 12 queue cap (already have some; fill to 12, then the 13th is full) ----
  const listedNow = await call(queues, "GET", owner, {}, {});
  const have = (listedNow.body && listedNow.body.queues && listedNow.body.queues.length) || 0;
  for (let i = have; i < 12; i++) {
    const r = await call(queues, "POST", owner, { action: "save", name: "Fill " + i, desks: [SLUG] }, {});
    if (r.statusCode !== 200 || !r.body || r.body.ok !== true) {
      fail("could not fill queues to 12 at " + i + " got " + r.statusCode + " " + JSON.stringify(r.body));
      break;
    }
  }
  const fullList = await call(queues, "GET", owner, {}, {});
  check("queueCap", fullList.body && fullList.body.queues && fullList.body.queues.length === 12,
    "account holds 12 queues before the cap, got " + (fullList.body && fullList.body.queues && fullList.body.queues.length));
  const memBeforeFull = JSON.stringify(lib.mem);
  const storeBeforeFull = fs.existsSync(store) ? fs.readFileSync(store, "utf8") : "";
  const thirteenth = await noWrite("refuseSave", "refused 13th save", () => call(queues, "POST", owner, { action: "save", name: "The thirteenth", desks: ["other-shop"] }, {}));
  assertCode(thirteenth, 409, "full", "queueCap", "13th queue");
  check("refuseSave", JSON.stringify(lib.mem) === memBeforeFull, "a refused 13th save does not write mem");
  check("refuseSave", (fs.existsSync(store) ? fs.readFileSync(store, "utf8") : "") === storeBeforeFull,
    "a refused 13th save does not call lib.save");
  const memBeforeBlank = JSON.stringify(lib.mem);
  const hadQueues = Object.prototype.hasOwnProperty.call(acc, "queues");
  const blankName = await noWrite("refuseSave", "control-only name", () => call(queues, "POST", owner, { action: "save", name: "\u0001", desks: [SLUG] }, {}));
  assertCode(blankName, 400, "name", "refuseSave", "control-only name");
  check("refuseSave", JSON.stringify(lib.mem) === memBeforeBlank && Object.prototype.hasOwnProperty.call(acc, "queues") === hadQueues,
    "a refused name save does not write acc.queues or the store");
  const afterFull = await call(queues, "GET", owner, {}, {});
  check("queueCap", afterFull.body && afterFull.body.queues && afterFull.body.queues.length === 12,
    "a refused 13th queue is not stored");
  // Same name + same desks on an existing row is still a no-op at the cap.
  // Use the stored Shop desks so a dropped dedupe (Shop kept [slug, slug]) still no-ops.
  const shopRow = ((afterFull.body && afterFull.body.queues) || []).find((q) => q && q.name === "Shop");
  const noopFull = await call(queues, "POST", owner, { action: "save", name: "Shop", desks: (shopRow && shopRow.desks) || [SLUG] }, {});
  assertOk(noopFull, "okTrue", "no-op at the 12 cap");
  check("queueCap", (await call(queues, "GET", owner, {}, {})).body.queues.length === 12,
    "a no-op at the cap does not grow the list");

  // Forget one of ours so we can prove ok:true and then cross-account isolation.
  const forgetOwn = await call(queues, "POST", owner, { action: "forget", id: (shopRow && shopRow.id) || (saved.body && saved.body.queue && saved.body.queue.id) }, {});
  assertOk(forgetOwn, "forgetOk", "forget own");
  check("forgetOk", forgetOwn.body && forgetOwn.body.ok === true && Array.isArray(forgetOwn.body.queues),
    "forget 200 carries ok:true");
  check("forgetOk", forgetOwn.body && Array.isArray(forgetOwn.body.queues) && forgetOwn.body.queues.length === 11 &&
    !forgetOwn.body.queues.some((q) => q && shopRow && q.id === shopRow.id) &&
    JSON.stringify(forgetOwn.body.queues) === JSON.stringify((await call(queues, "GET", owner, {}, {})).body.queues),
    "forget returns {ok:true, queues:[...]} with the remaining queues");
  check("forgetOk", forgetOwn.body && Object.keys(forgetOwn.body).sort().join() === "ok,queues",
    "forget 200 body is exactly {ok, queues}");
  const forgetMissing = await noWrite("refuseSave", "forget of a missing id", () => call(queues, "POST", owner, { action: "forget", id: "no-such-queue" }, {}));
  assertCode(forgetMissing, 404, "id", "crossAcct", "forget missing id");

  // Scoped write: only acc.queues (plus store bookkeeping) may change.
  const scopedName = "Scoped " + Date.now();
  const snapMem = JSON.parse(JSON.stringify(lib.mem));
  const scoped = await call(queues, "POST", owner, { action: "save", name: scopedName, desks: [SLUG] }, {});
  assertOk(scoped, "okTrue", "scoped save");
  const afterMem = lib.mem;
  const memChanged = Object.keys(afterMem).filter((k) => JSON.stringify(afterMem[k]) !== JSON.stringify(snapMem[k]));
  const ai = (afterMem.accounts || []).findIndex((a) => a && a.id === acc.id);
  const accChanged = Object.keys(afterMem.accounts[ai] || {}).filter((k) => JSON.stringify((afterMem.accounts[ai] || {})[k]) !== JSON.stringify((snapMem.accounts[ai] || {})[k]));
  const otherAcc = (afterMem.accounts || []).some((a, i) => i !== ai && JSON.stringify(a) !== JSON.stringify(snapMem.accounts[i]));
  check("saveScope", memChanged.every((k) => k === "accounts" || k === "driver" || k === "savedAt" || k === "rev") && accChanged.join() === "queues" && !otherAcc,
    "save writes only acc.queues, got mem " + JSON.stringify(memChanged) + " acc " + JSON.stringify(accChanged));
  if (scoped.body && scoped.body.queue) await call(queues, "POST", owner, { action: "forget", id: scoped.body.queue.id }, {});

  // Second account — opened late so earlier GETs cannot be polluted by A26.
  const openedB = await call(auth, "POST", { "x-workspace": "beta-books" }, {
    action: "open", slug: "beta-books", biz: "Beta Books", name: "Bea", pin: OWNER_PIN
  }, {});
  if (openedB.statusCode !== 201 || !openedB.body || !openedB.body.account) {
    fail("could not open a second desk, got " + openedB.statusCode);
  } else {
    const pwB = await call(accountHttp, "POST", { "x-workspace": "beta-books", "x-pin": OWNER_PIN }, {
      action: "password", email: "queues-other@example.com", password: PASSWORD
    }, {});
    const loginB = await call(accountHttp, "POST", {}, { action: "login", email: "queues-other@example.com", password: PASSWORD }, {});
    const tokB = loginB.body && loginB.body.session && loginB.body.session.token;
    const accB = (lib.mem.accounts || []).find((a) => a && a.id === openedB.body.account.id);
    const hdrB = { "x-session": tokB };
    const bq = await call(queues, "POST", hdrB, { action: "save", name: "B secret", desks: ["beta-books"] }, {});
    const bid = bq.body && bq.body.queue && bq.body.queue.id;
    const bSnap = JSON.stringify(accB && accB.queues);
    const aList = await call(queues, "GET", owner, {}, {});
    const aSeesB = JSON.stringify(aList.body || {}).indexOf("B secret") >= 0 || (bid && JSON.stringify(aList.body || {}).indexOf(bid) >= 0);
    check("crossAcct", !aSeesB, "GET does not list another account's queues");
    const af = await call(queues, "POST", owner, { action: "forget", id: bid }, {});
    assertCode(af, 404, "id", "crossAcct", "forget other account");
    const aupd = await call(queues, "POST", owner, { action: "save", id: bid, name: "B secret", desks: [SLUG] }, {});
    check("crossAcct", !(aupd.body && aupd.body.queue && aupd.body.queue.id === bid),
      "id lookup does not update another account's queue");
    check("crossAcct", JSON.stringify(accB && accB.queues) === bSnap,
      "the other account's queues are untouched");
    if (aupd.body && aupd.body.queue && aupd.body.queue.id !== bid) await call(queues, "POST", owner, { action: "forget", id: aupd.body.queue.id }, {});
    // Same id on two accounts (a forced collision): forgetting ours leaves theirs.
    const mine = await call(queues, "POST", owner, { action: "save", name: "Twin id", desks: [SLUG] }, {});
    const twinId = mine.body && mine.body.queue && mine.body.queue.id;
    if (accB && twinId) {
      accB.queues = (accB.queues || []).concat([{ id: twinId, name: "B twin", desks: ["beta-books"] }]);
      const bTwin = JSON.stringify(accB.queues);
      const fTwin = await call(queues, "POST", owner, { action: "forget", id: twinId }, {});
      assertOk(fTwin, "crossAcct", "forget own twin id");
      check("crossAcct", JSON.stringify(accB.queues) === bTwin && accB.queues.some((q) => q && q.id === twinId && q.name === "B twin"),
        "forget removes only this account's row, never another account's row with the same id");
      accB.queues = accB.queues.filter((q) => q && q.id !== twinId);
    } else {
      check("crossAcct", false, "could not set up the twin-id forget");
    }
  }

  // ---- GET returns at most 12, even when more are stored (older data) ----
  const keep = acc.queues;
  const legacy = [];
  for (let i = 0; i < 14; i++) legacy.push({ id: "qlegacy" + i, name: "Legacy " + i, desks: [SLUG] });
  acc.queues = legacy;
  const capGet = await noWrite("getWrite", "GET with 14 stored", () => call(queues, "GET", owner, {}, {}));
  assertOk(capGet, "getCap", "GET with 14 stored");
  check("getCap", capGet.body && Array.isArray(capGet.body.queues) && capGet.body.queues.length === 12 &&
    capGet.body.queues[0].id === "qlegacy0" && capGet.body.queues[11].id === "qlegacy11",
    "GET returns at most 12 queues, the first 12, got " + (capGet.body && capGet.body.queues && capGet.body.queues.length));
  const capForget = await call(queues, "POST", owner, { action: "forget", id: "qlegacy13" }, {});
  check("getCap", capForget.body && Array.isArray(capForget.body.queues) && capForget.body.queues.length === 12,
    "forget also lists at most 12, got " + (capForget.body && capForget.body.queues && capForget.body.queues.length));
  const capSave = await noWrite("refuseSave", "a new save over 12 stored", () => call(queues, "POST", owner, { action: "save", name: "Over", desks: ["other-shop"] }, {}));
  assertCode(capSave, 409, "full", "queueCap", "a new save over 12 stored");
  acc.queues = keep;

  for (const m of ["PUT", "PATCH", "DELETE", "HEAD"]) {
    const r = await noWrite("method405", m, () => call(queues, m, owner, { action: "save", name: "Via " + m, desks: [SLUG] }, {}));
    assertCode(r, 405, "method", "method405", m);
  }
  const unknownAction = await noWrite("refuseSave", "unknown action", () => call(queues, "POST", owner, { action: "drop", id: "x", name: "X", desks: [SLUG] }, {}));
  assertCode(unknownAction, 400, "action", "refuseSave", "unknown action");

  check("noFetch", outbound.length === 0, "save does not call fetch, got " + JSON.stringify(outbound));
  if (prevFetch) global.fetch = prevFetch; else delete global.fetch;

  try { fs.rmSync(store, { force: true }); } catch (e) {}
  if (failed) {
    console.error("check-account-queues: " + failed + " failed");
    process.exit(1);
  }
  console.log("check-account-queues behavior ok");
}

const MUTANTS = [
  {
    name: "PIN is admitted",
    groups: ["gatePin", "leak403"],
    file: "api/queues.js",
    from: "function gateSession(req) {\n  return queueSession(req);\n}",
    to: "function gateSession(req) {\n  const s = queueSession(req);\n  if (s) return s;\n  const pin = String((req.headers || {})[\"x-pin\"] || \"\");\n  if (!pin) return null;\n  const lib = require(\"./_lib\");\n  const found = lib.deskSeat(req, lib.workspaceOf(req) || (req.query && req.query.workspace) || (req.headers && req.headers[\"x-workspace\"]));\n  const person = found && found.person;\n  const ws = found && found.workspace;\n  if (!person || !ws) return null;\n  const acc = (mem.accounts || []).find((a) => a && ((person.accountId && a.id === person.accountId) || (a.desks || []).indexOf(ws.slug) >= 0));\n  return { accountId: person.accountId || (acc && acc.id) || \"\", personId: person.id, workspace: ws.slug, role: person.role, name: person.name };\n}"
  },
  {
    name: "desk-code session is admitted",
    groups: ["clashSuffix", "gateDesk", "gateRemoved", "getWrite", "leak403", "okTrue"],
    file: "api/queues.js",
    from: "function gateSession(req) {\n  return queueSession(req);\n}",
    to: "function gateSession(req) {\n  const s = queueSession(req);\n  if (s) return s;\n  const from = require(\"./_lib\").sessionFromReq(req, { slide: false });\n  return (from && from.session) || null;\n}"
  },
  {
    name: "stranger is admitted",
    groups: ["gateStranger"],
    file: "api/queues.js",
    from: "function gateSession(req) {\n  return queueSession(req);\n}",
    to: "function gateSession(req) {\n  const s = queueSession(req);\n  if (s) return s;\n  const hdr = req.headers || {};\n  if (hdr[\"x-pin\"] || hdr[\"x-session\"] || (req.query && req.query.session)) return null;\n  const acc = (mem.accounts || [])[0];\n  if (!acc) return null;\n  return { accountId: acc.id, workspace: (acc.desks && acc.desks[0]) || \"\", personId: acc.id + \"_owner\", role: \"owner\", name: acc.name || \"Owner\" };\n}"
  },
  {
    name: "12-queue cap dropped",
    groups: ["forgetOk", "queueCap", "refuseSave"],
    file: "api/queues.js",
    from: "  if (rows.length >= MAX_QUEUES) return refuse(res, 409, \"full\");\n",
    to: ""
  },
  {
    name: "50-desk cap dropped",
    groups: ["deskCap"],
    file: "api/queues.js",
    from: "  if (!desks.length || desks.length > MAX_DESKS) return refuse(res, 400, \"desks\");",
    to: "  if (!desks.length) return refuse(res, 400, \"desks\");"
  },
  {
    name: "emoji cut uses string slice",
    groups: ["emojiCut", "fallbackXtra"],
    file: "api/queues.js",
    from: "  return cutGraphemes(stripped, MAX_NAME).trim();",
    to: "  return stripped.slice(0, MAX_NAME).trim();"
  },
  {
    name: "name clash is not suffixed",
    groups: ["clashCase", "clashSuffix", "deskOrder", "editClash", "number3", "repeatSave", "whitespace"],
    file: "api/queues.js",
    from: "  if (rows.length >= MAX_QUEUES) return refuse(res, 409, \"full\");\n  const savedName = uniqueName(rows, name, \"\");",
    to: "  if (rows.length >= MAX_QUEUES) return refuse(res, 409, \"full\");\n  const savedName = name;"
  },
  {
    name: "unreadable desks are kept",
    groups: ["pendingDesk", "readable", "staleDesk", "zeroDesks"],
    file: "api/queues.js",
    from: "    if (!readable[slug]) return;\n",
    to: ""
  },
  {
    name: "desks are not deduped",
    groups: ["clashCase", "dedupe", "encodeDedupe", "zeroDesks"],
    file: "api/queues.js",
    from: "    if (!slug || seen[slug]) return;",
    to: "    if (!slug) return;"
  },
  {
    name: "removed seat is admitted",
    groups: ["clashSuffix", "gateRemoved", "getWrite", "leak403", "okTrue"],
    file: "api/queues.js",
    from: "function gateSession(req) {\n  return queueSession(req);\n}",
    to: "function gateSession(req) {\n  const lib = require(\"./_lib\");\n  const raw = lib.findSession(lib.sessionTokenOf(req), { slide: false });\n  return raw && lib.sessionProof(raw.proof) === \"password\" && raw.accountId ? raw : null;\n}"
  },
  {
    name: "missing account returns 200",
    groups: ["gateMissing", "leak403"],
    file: "api/queues.js",
    from: "  if (!acc) return refuse(res, 403, \"session\");",
    to: "  if (!acc) return res.status(200).json({ ok: true, queues: [] });"
  },
  {
    name: "403 leaks a header",
    groups: ["leak403"],
    file: "api/queues.js",
    from: "function refuse(res, status, code) {\n",
    to: "function refuse(res, status, code) {\n  res.setHeader(\"X-Accounts\", String((mem.accounts || []).length));\n"
  },
  {
    name: "403 leaks an extra body key",
    groups: ["gateMissing", "leak403"],
    file: "api/queues.js",
    from: "  if (!acc) return refuse(res, 403, \"session\");",
    to: "  if (!acc) return res.status(403).json({ ok: false, error: \"session\", account: session.accountId });"
  },
  {
    name: "GET writes the store",
    groups: ["getWrite"],
    file: "api/queues.js",
    from: "  if (req.method === \"GET\") {\n",
    to: "  if (req.method === \"GET\") {\n    if (!Array.isArray(acc.queues)) acc.queues = [];\n    await save();\n"
  },
  {
    name: "GET stamps the account",
    groups: ["getWrite"],
    file: "api/queues.js",
    from: "  if (req.method === \"GET\") {\n",
    to: "  if (req.method === \"GET\") {\n    acc.queuesReadAt = Date.now();\n"
  },
  {
    name: "pending desks are kept",
    groups: ["pendingDesk", "zeroDesks"],
    file: "api/queues.js",
    from: "    if (d.status === \"pending\" || d.status === \"denied\") return;\n",
    to: ""
  },
  {
    name: "stale acc.desks are readable",
    groups: ["staleDesk", "zeroDesks"],
    file: "api/queues.js",
    from: "  const out = {};\n  (built.desks || []).forEach((d) => {",
    to: "  const out = {};\n  (acc && acc.desks || []).forEach((s) => { out[s] = true; });\n  (built.desks || []).forEach((d) => {"
  },
  {
    name: "desks dedupe on the raw item",
    groups: ["encodeDedupe"],
    file: "api/queues.js",
    from: "    if (!slug || seen[slug]) return;\n    if (!readable[slug]) return;\n    seen[slug] = true;",
    to: "    if (!slug || seen[item]) return;\n    if (!readable[slug]) return;\n    seen[item] = true;"
  },
  {
    name: "numbering stops after 2",
    groups: ["clashCase", "number3", "repeatSave"],
    file: "api/queues.js",
    from: "    if (!nameClash(queues, candidate, exceptId)) return candidate;\n    n += 1;",
    to: "    return candidate;\n    n += 1;"
  },
  {
    name: "PUT is answered 200",
    groups: ["method405"],
    file: "api/queues.js",
    from: "  if (req.method !== \"POST\") return refuse(res, 405, \"method\");",
    to: "  if (req.method !== \"POST\") return res.status(200).json({ ok: true, queues: [] });"
  },
  {
    name: "outbound fetch on save",
    groups: ["noFetch"],
    file: "api/queues.js",
    from: "  rows.push(row);\n",
    to: "  rows.push(row);\n  try { fetch(\"https://example.invalid/q\").catch(function () {}); } catch (e) {}\n"
  },
  {
    name: "desks compared in order",
    groups: ["clashCase", "deskOrder"],
    file: "api/queues.js",
    from: "  return (desks || []).slice().sort().join(\"\\n\");",
    to: "  return (desks || []).slice().join(\"\\n\");"
  },
  {
    name: "refusal still saves",
    groups: ["refuseSave"],
    file: "api/queues.js",
    from: "  if (rows.length >= MAX_QUEUES) return refuse(res, 409, \"full\");",
    to: "  if (rows.length >= MAX_QUEUES) { await save(); return refuse(res, 409, \"full\"); }"
  },
  {
    name: "forget across accounts",
    groups: ["crossAcct"],
    file: "api/queues.js",
    from: "    const rows = queuesOf(acc);\n    const idx",
    to: "    const owner = (mem.accounts || []).find((a) => queuesOf(a).some((q) => q && q.id === id)) || acc;\n    const rows = queuesOf(owner);\n    const idx"
  },
  {
    name: "id lookup across accounts",
    groups: ["crossAcct"],
    file: "api/queues.js",
    from: "  const existing = givenId ? (rows.find((q) => q && q.id === givenId) || null) : null;",
    to: "  const existing = givenId ? ((mem.accounts || []).reduce((o, a) => o.concat(queuesOf(a)), []).find((q) => q && q.id === givenId) || null) : null;"
  },
  {
    name: "forget missing id is 200",
    groups: ["crossAcct", "refuseSave"],
    file: "api/queues.js",
    from: "    if (!id || idx < 0) return refuse(res, 404, \"id\");\n",
    to: ""
  },
  {
    name: "save touches another account key",
    groups: ["saveScope"],
    file: "api/queues.js",
    from: "  rows.push(row);\n",
    to: "  rows.push(row);\n  acc.lastQueueAt = Date.now();\n"
  },
  {
    name: "save touches another mem key",
    groups: ["saveScope"],
    file: "api/queues.js",
    from: "  rows.push(row);\n",
    to: "  rows.push(row);\n  mem.queueLog = (mem.queueLog || []).concat([row.id]);\n"
  },
  {
    name: "fallback ignores flags",
    groups: ["fallbackXtra"],
    file: "api/queues.js",
    from: "    if (isRI(cluster) && i < cps.length && isRI(cps[i])) {",
    to: "    if (false) {"
  },
  {
    name: "fallback ignores skin/VS",
    groups: ["fallbackXtra"],
    file: "api/queues.js",
    from: "      while (i < cps.length && (isVS(cps[i]) || isSkin(cps[i]))) {",
    to: "      while (false) {"
  },
  {
    name: "no trim after cut",
    groups: ["trimAfterCut"],
    file: "api/queues.js",
    from: "  return cutGraphemes(stripped, MAX_NAME).trim();",
    to: "  return cutGraphemes(stripped, MAX_NAME);"
  },
  {
    name: "control chars are kept",
    groups: ["controlPartial", "controlSpace", "controlStrip", "refuseSave"],
    file: "api/queues.js",
    from: "  const stripped = collapseSpace(stripControls(raw)).trim();",
    to: "  const stripped = collapseSpace(raw).trim();"
  },
  {
    name: "control chars are deleted, not spaced",
    groups: ["controlPartial", "controlSpace", "whitespace"],
    file: "api/queues.js",
    from: "  return String(s).replace(/[\\u0000-\\u001f\\u007f-\\u009f]/g, \" \");",
    to: "  return String(s).replace(/[\\u0000-\\u001f\\u007f-\\u009f]/g, \"\");"
  },
  {
    name: "strip only C0 0-8",
    groups: ["controlPartial"],
    file: "api/queues.js",
    from: "/[\\u0000-\\u001f\\u007f-\\u009f]/g, \" \"",
    to: "/[\\u0000-\\u0008]/g, \" \""
  },
  {
    name: "DEL is kept",
    groups: ["controlPartial"],
    file: "api/queues.js",
    from: "/[\\u0000-\\u001f\\u007f-\\u009f]/g, \" \"",
    to: "/[\\u0000-\\u001f\\u0080-\\u009f]/g, \" \""
  },
  {
    name: "C1 controls are kept",
    groups: ["controlPartial"],
    file: "api/queues.js",
    from: "/[\\u0000-\\u001f\\u007f-\\u009f]/g, \" \"",
    to: "/[\\u0000-\\u001f\\u007f]/g, \" \""
  },
  {
    name: "whitespace runs are not collapsed",
    groups: ["controlPartial", "controlSpace", "selfEdit", "whitespace"],
    file: "api/queues.js",
    from: "  const stripped = collapseSpace(stripControls(raw)).trim();",
    to: "  const stripped = stripControls(raw).trim();"
  },
  {
    name: "200 omits ok:true",
    groups: ["getCap", "okTrue"],
    file: "api/queues.js",
    from: "    return res.status(200).json({ ok: true, queues: queuesOf(acc).slice(0, MAX_QUEUES).map(publicQueue) });",
    to: "    return res.status(200).json({ queues: queuesOf(acc).slice(0, MAX_QUEUES).map(publicQueue) });"
  },
  {
    name: "GET lists all accounts",
    groups: ["crossAcct", "getCap"],
    file: "api/queues.js",
    from: "queues: queuesOf(acc).slice(0, MAX_QUEUES).map(publicQueue) });",
    to: "queues: (mem.accounts || []).reduce((o, a) => o.concat(queuesOf(a)), []).slice(0, MAX_QUEUES).map(publicQueue) });"
  },
  {
    name: "GET returns more than 12",
    groups: ["getCap"],
    file: "api/queues.js",
    from: "queues: queuesOf(acc).slice(0, MAX_QUEUES).map(publicQueue) });",
    to: "queues: queuesOf(acc).map(publicQueue) });"
  },
  {
    name: "forget lists more than 12",
    groups: ["getCap"],
    file: "api/queues.js",
    from: "queues: next.slice(0, MAX_QUEUES).map(publicQueue) });",
    to: "queues: next.map(publicQueue) });"
  },
  {
    name: "forget 200 omits ok",
    groups: ["crossAcct", "forgetOk"],
    file: "api/queues.js",
    from: "    return res.status(200).json({ ok: true, queues: next.slice(0, MAX_QUEUES).map(publicQueue) });",
    to: "    return res.status(200).json({ queues: next.slice(0, MAX_QUEUES).map(publicQueue) });"
  },
  {
    name: "forget 200 omits queues",
    groups: ["forgetOk", "getCap"],
    file: "api/queues.js",
    from: "    return res.status(200).json({ ok: true, queues: next.slice(0, MAX_QUEUES).map(publicQueue) });",
    to: "    return res.status(200).json({ ok: true });"
  },
  {
    name: "forget keeps the row",
    groups: ["bodyType", "crossAcct", "clashSuffix", "controlPartial", "deskCap", "encodeDedupe", "forgetOk", "okTrue", "saveScope", "zeroDesks"],
    file: "api/queues.js",
    from: "    const next = rows.filter((q) => q && q.id !== id);",
    to: "    const next = rows.slice();"
  },
  {
    name: "non-array desks are accepted",
    groups: ["nonArray", "refuseSave"],
    file: "api/queues.js",
    from: "  if (!Array.isArray(body.desks)) return refuse(res, 400, \"desks\");",
    to: "  if (!Array.isArray(body.desks)) body.desks = [].concat(body.desks == null ? [] : body.desks);"
  },
  {
    name: "name clash is case-sensitive",
    groups: ["clashCase"],
    file: "api/queues.js",
    from: "  return (queues || []).some((q) => q && q.id !== exceptId && nameKey(q.name) === n);",
    to: "  return (queues || []).some((q) => q && q.id !== exceptId && collapseSpace(String(q.name || \"\")).trim() === collapseSpace(String(name || \"\")).trim());"
  },
  {
    name: "same-set match is case-sensitive",
    groups: ["clashCase", "repeatSave"],
    file: "api/queues.js",
    from: "  const q = nameKey(stored);\n  const n = nameKey(name);",
    to: "  const q = collapseSpace(String(stored || \"\")).trim();\n  const n = collapseSpace(String(name || \"\")).trim();"
  },
  {
    name: "repeat save ignores numbered names",
    groups: ["clashCase", "deskOrder", "repeatSave"],
    file: "api/queues.js",
    from: "  if (q === n) return true;\n  const m = /^(.*) ([0-9]+)$/.exec(q);\n  if (!m) return false;",
    to: "  if (q === n) return true;\n  const m = null;\n  if (!m) return false;"
  },
  {
    name: "repeat save ignores the cut numbered name",
    groups: ["repeatSave"],
    file: "api/queues.js",
    from: "  return m[1] === n || m[1] === nameKey(cutGraphemes(name, room));",
    to: "  return m[1] === n;"
  },
  {
    name: "in-place update keeps the old desk order",
    groups: ["deskOrder"],
    file: "api/queues.js",
    from: "    if ((match.desks || []).join(\"\\n\") !== desks.join(\"\\n\")) {",
    to: "    if (false) {"
  },
  {
    name: "400 name writes empty queues",
    groups: ["nameType", "refuseSave"],
    file: "api/queues.js",
    from: "  const name = cleanName(body && body.name);\n  if (!name) return refuse(res, 400, \"name\");",
    to: "  const name = cleanName(body && body.name);\n  if (!name) { acc.queues = queuesOf(acc); await save(); return refuse(res, 400, \"name\"); }"
  },
  {
    name: "409 swaps acc.queues in memory",
    groups: ["refuseSave"],
    file: "api/queues.js",
    from: "  if (rows.length >= MAX_QUEUES) return refuse(res, 409, \"full\");",
    to: "  if (rows.length >= MAX_QUEUES) { acc.queues = rows.slice(); return refuse(res, 409, \"full\"); }"
  },
  {
    name: "unknown action is a save",
    groups: ["refuseSave"],
    file: "api/queues.js",
    from: "  if (action !== \"save\" && action !== \"forget\") return refuse(res, 400, \"action\");\n",
    to: ""
  },
  {
    name: "non-string id is coerced",
    groups: ["refuseSave"],
    file: "api/queues.js",
    from: "  if (body.id != null && typeof body.id !== \"string\") return refuse(res, 400, \"id\");\n",
    to: ""
  },
  {
    name: "non-string names are coerced",
    groups: ["nameType"],
    file: "api/queues.js",
    from: "  if (typeof raw !== \"string\") return \"\";\n",
    to: "  raw = raw == null ? \"\" : String(raw);\n"
  },
  {
    name: "non-JSON body is uncaught",
    groups: ["bodyType"],
    file: "api/queues.js",
    from: "    else body = await readBody(req);\n  } catch (e) {\n    return null;\n  }",
    to: "    else body = await readBody(req);\n  } catch (e) {\n    throw e;\n  }"
  },
  {
    name: "string req.body is not parsed",
    groups: ["bodyType"],
    file: "api/queues.js",
    from: "    if (typeof req.body === \"string\") body = JSON.parse(req.body);\n    else body = await readBody(req);",
    to: "    body = await readBody(req);"
  },
  {
    name: "non-object JSON body accepted",
    groups: ["bodyType"],
    file: "api/queues.js",
    from: "  if (!body || typeof body !== \"object\" || Array.isArray(body)) return null;",
    to: "  if (body == null) return {};\n  if (typeof body !== \"object\") return { name: body };"
  },
  {
    name: "zero readable desks are saved",
    groups: ["pendingDesk", "staleDesk", "zeroDesks"],
    file: "api/queues.js",
    from: "  if (!desks.length || desks.length > MAX_DESKS) return refuse(res, 400, \"desks\");",
    to: "  if (desks.length > MAX_DESKS) return refuse(res, 400, \"desks\");"
  },
  {
    name: "zero readable desks refusal saves",
    groups: ["zeroDesks"],
    file: "api/queues.js",
    from: "  if (!desks.length || desks.length > MAX_DESKS) return refuse(res, 400, \"desks\");",
    to: "  if (!desks.length) { await save(); return refuse(res, 400, \"desks\"); }\n  if (desks.length > MAX_DESKS) return refuse(res, 400, \"desks\");"
  },
  {
    name: "non-string desk items are coerced",
    groups: ["zeroDesks"],
    file: "api/queues.js",
    from: "    if (typeof item !== \"string\") return;\n",
    to: ""
  },
  {
    name: "edit by id is suffixed against itself",
    groups: ["editClash", "selfEdit"],
    file: "api/queues.js",
    from: "    const savedName = uniqueName(rows, name, existing.id);",
    to: "    const savedName = uniqueName(rows, name, \"\");"
  },
  {
    name: "edit by id ignores another queue's name",
    groups: ["editClash"],
    file: "api/queues.js",
    from: "    const savedName = uniqueName(rows, name, existing.id);",
    to: "    const savedName = name;"
  },
  {
    name: "forget removes from other account",
    groups: ["crossAcct"],
    file: "api/queues.js",
    from: "    acc.queues = next;\n    await save();",
    to: "    (mem.accounts || []).forEach((a) => { if (Array.isArray(a.queues)) a.queues = a.queues.filter((q) => q && q.id !== id); });\n    acc.queues = next;\n    await save();"
  }
];

function applyMutant(m) {
  const full = path.join(root, m.file);
  const src = fs.readFileSync(full, "utf8");
  if (src.indexOf(m.from) < 0) return "anchor missing: " + m.name;
  if (src.indexOf(m.from) !== src.lastIndexOf(m.from)) return "anchor not unique: " + m.name;
  fs.writeFileSync(full, src.split(m.from).join(m.to));
  return "";
}

function restore(snaps) {
  Object.keys(snaps).forEach(function (rel) {
    fs.writeFileSync(path.join(root, rel), snaps[rel]);
  });
}

function runChild(args) {
  return spawnSync(process.execPath, [path.join(root, "scripts/check-account-queues.js")].concat(args || ["--behavior"]), {
    cwd: root,
    encoding: "utf8",
    timeout: 180000,
    env: Object.assign({}, process.env, { AIA_STORE_PATH: path.join(os.tmpdir(), "aia-aq-mut-" + Date.now() + "-" + Math.random().toString(16).slice(2) + ".json") })
  });
}

async function main() {
  if (BEHAVIOR || DROP) {
    await behavior();
    if (failed) process.exit(1);
    return;
  }

  await behavior();
  if (failed) {
    console.error("check-account-queues: behavior failed; not running mutants");
    process.exit(1);
  }

  const snaps = { "api/queues.js": read("api/queues.js") };
  let caught = 0;
  let exclusive = 0;
  let drops = 0;
  // Each mutant: (1) caught; (2) caught by exactly its declared assert groups
  // (one --report run gives the same answer as dropping every group in turn);
  // (3) drop proof: with its groups dropped, the same mutant survives.
  MUTANTS.forEach(function (m) {
    restore(snaps);
    const why = applyMutant(m);
    if (why) {
      fail(why);
      restore(snaps);
      return;
    }
    const r = runChild(["--behavior", "--report"]);
    const d = runChild(["--behavior", "--drop=" + m.groups.join(",")]);
    restore(snaps);
    const outText = (r.stdout || "") + "\n" + (r.stderr || "");
    const groups = outText.split("\n").filter((l) => l.indexOf("GROUPFAIL ") === 0).map((l) => l.slice(10).trim());
    if (r.status) {
      caught += 1;
      const first = outText.split("\n").filter((l) => l.indexOf("FAIL ") === 0)[0] || ("exit " + r.status);
      pass("mutant caught: " + m.name + " (" + first.slice(0, 160) + ")");
    } else {
      fail("mutant survived: " + m.name);
    }
    const want = m.groups.slice().sort().join(",");
    const got = groups.slice().sort().join(",");
    if (r.status && got === want) exclusive += 1;
    else if (r.status) fail("mutant " + m.name + " caught by groups [" + got + "], declared [" + want + "]");
    if (!d.status) {
      drops += 1;
      pass("drop " + m.groups.join(",") + " lets " + m.name + " survive");
    } else {
      fail("drop " + m.groups.join(",") + " still catches " + m.name);
    }
  });
  restore(snaps);
  pass("mutants: " + caught + "/" + MUTANTS.length + " caught, " + exclusive + " by exactly their groups, " + drops + " drop proofs");

  if (failed) {
    console.error("check-account-queues: " + failed + " failed, mutants " + caught + "/" + MUTANTS.length);
    process.exit(1);
  }
  console.log("check-account-queues: mutants " + caught + "/" + MUTANTS.length + " caught, drop proofs ok");
}

main().catch(function (e) {
  console.error("FAIL " + ((e && e.stack) || e));
  try { fs.rmSync(store, { force: true }); } catch (err) {}
  process.exit(1);
});
