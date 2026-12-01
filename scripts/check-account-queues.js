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
function fail(msg) {
  failed += 1;
  console.error("FAIL " + msg);
}
function pass(msg) { console.log("ok  " + msg); }
function on(group) { return !DROP || DROP !== group; }
function check(group, cond, msg) {
  if (!on(group)) return;
  if (cond) pass(msg);
  else fail(msg);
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
  await handler({
    method: method,
    headers: headers || {},
    body: body || {},
    query: query || {},
    url: "/api/queues"
  }, res);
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

  const auth = require(path.join(root, "api/auth"));
  const accountHttp = require(path.join(root, "api/_account-http"));
  const queues = require(path.join(root, "api/queues"));
  const lib = require(path.join(root, "api/_lib"));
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

  // Later asserts are not about the gate. Clear any row a gate mutant may have written.
  acc.queues = [];

  const firstGet = await call(queues, "GET", owner, {}, {});
  assertOk(firstGet, "okTrue", "owner GET of empty queues");
  check("okTrue", firstGet.body && Array.isArray(firstGet.body.queues) && firstGet.body.queues.length === 0,
    "owner GET starts with no queues");
  check("source", acc.queues == null || (Array.isArray(acc.queues) && acc.queues.length === 0),
    "GET does not invent a stored queues array");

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
  } finally {
    if (Segmenter) Intl.Segmenter = Segmenter;
  }

  // Control strip on a name that would otherwise stay
  const ctrl = await call(queues, "POST", owner, { action: "save", name: "Hi\u0001There", desks: ["other-shop"] }, {});
  assertOk(ctrl, "okTrue", "control-strip save");
  check("controlStrip", ctrl.body && ctrl.body.name === "HiThere",
    "control characters are stripped from the name, got " + JSON.stringify(ctrl.body && ctrl.body.name));
  check("controlStrip", ctrl.body && String(ctrl.body.name).indexOf("\u0001") < 0,
    "no control character remains in the saved name");

  // ---- Non-array desks ----
  const bad1 = await call(queues, "POST", owner, { action: "save", name: "Bad", desks: SLUG }, {});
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
  const thirteenth = await call(queues, "POST", owner, { action: "save", name: "The thirteenth", desks: ["other-shop"] }, {});
  assertCode(thirteenth, 409, "full", "queueCap", "13th queue");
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
    groups: ["gatePin"],
    file: "api/queues.js",
    from: "function gateSession(req) {\n  return queueSession(req);\n}",
    to: "function gateSession(req) {\n  const s = queueSession(req);\n  if (s) return s;\n  const pin = String((req.headers || {})[\"x-pin\"] || \"\");\n  if (!pin) return null;\n  const lib = require(\"./_lib\");\n  const found = lib.deskSeat(req, lib.workspaceOf(req) || (req.query && req.query.workspace) || (req.headers && req.headers[\"x-workspace\"]));\n  const person = found && found.person;\n  const ws = found && found.workspace;\n  if (!person || !ws) return null;\n  const acc = (mem.accounts || []).find((a) => a && ((person.accountId && a.id === person.accountId) || (a.desks || []).indexOf(ws.slug) >= 0));\n  return { accountId: person.accountId || (acc && acc.id) || \"\", personId: person.id, workspace: ws.slug, role: person.role, name: person.name };\n}"
  },
  {
    name: "desk-code session is admitted",
    groups: ["gateDesk"],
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
    groups: ["queueCap"],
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
    groups: ["emojiCut"],
    file: "api/queues.js",
    from: "  return cutGraphemes(stripped, MAX_NAME).trim();",
    to: "  return stripped.slice(0, MAX_NAME).trim();"
  },
  {
    name: "control chars are kept",
    groups: ["controlStrip"],
    file: "api/queues.js",
    from: "  const stripped = stripControls(raw).trim();",
    to: "  const stripped = String(raw == null ? \"\" : raw).trim();"
  },
  {
    name: "name clash is not suffixed",
    groups: ["clashSuffix"],
    file: "api/queues.js",
    from: "  if (rows.length >= MAX_QUEUES) return refuse(res, 409, \"full\");\n  const savedName = uniqueName(rows, name, \"\");",
    to: "  if (rows.length >= MAX_QUEUES) return refuse(res, 409, \"full\");\n  const savedName = name;"
  },
  {
    name: "unreadable desks are kept",
    groups: ["readable"],
    file: "api/queues.js",
    from: "    if (!readable[slug]) return;\n",
    to: ""
  },
  {
    name: "desks are not deduped",
    groups: ["dedupe"],
    file: "api/queues.js",
    from: "    if (!slug || seen[slug]) return;",
    to: "    if (!slug) return;"
  },
  {
    name: "non-array desks are accepted",
    groups: ["nonArray"],
    file: "api/queues.js",
    from: "  if (!body || !Array.isArray(body.desks)) return refuse(res, 400, \"desks\");",
    to: "  if (!body) return refuse(res, 400, \"desks\");\n  if (!Array.isArray(body.desks)) body.desks = [].concat(body.desks == null ? [] : body.desks);"
  },
  {
    name: "200 omits ok:true",
    groups: ["okTrue"],
    file: "api/queues.js",
    from: "    return res.status(200).json({ ok: true, queues: queuesOf(acc).map(publicQueue) });",
    to: "    return res.status(200).json({ queues: queuesOf(acc).map(publicQueue) });"
  }
];

const DROPS = [
  { name: "gatePin", expect: ["PIN is admitted"] },
  { name: "gateDesk", expect: ["desk-code session is admitted"] },
  { name: "gateStranger", expect: ["stranger is admitted"] },
  { name: "queueCap", expect: ["12-queue cap dropped"] },
  { name: "deskCap", expect: ["50-desk cap dropped"] },
  { name: "emojiCut", expect: ["emoji cut uses string slice"] },
  { name: "controlStrip", expect: ["control chars are kept"] },
  { name: "clashSuffix", expect: ["name clash is not suffixed"] },
  { name: "readable", expect: ["unreadable desks are kept"] },
  { name: "dedupe", expect: ["desks are not deduped"] },
  { name: "nonArray", expect: ["non-array desks are accepted"] },
  { name: "okTrue", expect: ["200 omits ok:true"] }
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
  MUTANTS.forEach(function (m) {
    restore(snaps);
    const why = applyMutant(m);
    if (why) {
      fail(why);
      restore(snaps);
      return;
    }
    const r = runChild(["--behavior"]);
    restore(snaps);
    if (r.status) {
      caught += 1;
      const first = ((r.stderr || "") + "\n" + (r.stdout || "")).split("\n").filter((l) => l.indexOf("FAIL ") === 0)[0] || ("exit " + r.status);
      pass("mutant caught: " + m.name + " (" + first.slice(0, 160) + ")");
    } else {
      fail("mutant survived: " + m.name);
    }
  });
  restore(snaps);
  pass("mutants: " + caught + "/" + MUTANTS.length + " caught");

  DROPS.forEach(function (drop) {
    restore(snaps);
    const expect = drop.expect.slice();
    let survived = [];
    MUTANTS.forEach(function (m) {
      restore(snaps);
      const why = applyMutant(m);
      if (why) { fail("drop " + drop.name + " " + why); restore(snaps); return; }
      const r = runChild(["--behavior", "--drop=" + drop.name]);
      restore(snaps);
      if (!r.status) survived.push(m.name);
    });
    const unexpected = survived.filter((n) => expect.indexOf(n) < 0);
    const missing = expect.filter((n) => survived.indexOf(n) < 0);
    if (unexpected.length || missing.length) {
      fail("drop " + drop.name + " expected survivors " + JSON.stringify(expect) + " got " + JSON.stringify(survived));
    } else {
      pass("drop " + drop.name + " lets " + expect.join(", ") + " survive (" + survived.length + " survived)");
    }
  });
  restore(snaps);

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
