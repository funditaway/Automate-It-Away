#!/usr/bin/env node
"use strict";
require("./_env-guard");
// Write it down (ABL-10 Slice 1, push B): wipeDesk in api/_desk.js writes a saved delete record.
// The desk is removed exactly as before. The record says WHO by role, WHAT (a desk), the desk id, where it went
// (gone) and a short hash and size of what was removed. It holds no name, title, person, note or secret, and it
// is saved with the store so it survives a restart (R1: the old deskEvents log did not). Plan: history-trash
// plan.md section 3 (the record) and section 5 Slice 1 push B. No new words, no new store, key or env.
//   saved    a typed-name delete writes one delete/desk/gone record by the owner; none when refused; it survives a restart
//   hash     h is 12 hex and n a positive size, both of the removed bundle (desk, cards, inbox, tickets, intakes, files);
//            connected apps are never part of it
//   removed  the desk and everything on it is gone, other desks stay, the answer and the old deletion log are unchanged
//   noleak   the record is exactly the 9 keys and holds no name, title, person, note, file name, pin or token
//   slugs    a desk whose slug looks like a word from the secret filter (key-west-bakery, token-shop,
//            secret-garden-florist) is a normal desk: 200 and one record (F1)
//   refuse   when the record cannot be written (moves-full) the delete is refused with that code (409) and
//            nothing is removed; the error is never swallowed
// Fake keys only. Usage: node scripts/check-desk-delete-record.js
//                        node scripts/check-desk-delete-record.js --mutants
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const MUTANTS_MODE = process.argv.indexOf("--mutants") >= 0;
const REPORT = process.argv.indexOf("--report") >= 0;
const DROP = (process.argv.find(function (a) { return a.indexOf("--drop=") === 0; }) || "").slice(7);
const DROPPED = {};
DROP.split(",").filter(Boolean).forEach(function (g) { DROPPED[g] = true; });
const root = path.join(__dirname, "..");
const crypto = require("crypto");
// The record names a desk only by this one-way scramble of its slug (an independent copy of the rule).
const scr = function (slug) { return "d" + crypto.createHash("sha256").update("aia-desk:" + slug).digest("hex").slice(0, 16); };
const KEYS = ["at", "who", "did", "kind", "id", "from", "to", "h", "n"];

let failed = 0;
const failedGroups = {};
function fail(msg, group) {
  failed += 1;
  const g = group || "_";
  if (REPORT && !failedGroups[g]) console.log("GROUPFAIL " + g);
  failedGroups[g] = true;
  console.error("FAIL " + msg);
}
function pass(msg) { console.log("ok   " + msg); }
function check(group, cond, msg) {
  if (DROPPED[group]) return;
  if (cond) pass(msg); else fail(msg, group);
}

async function behavior() {
  const store = path.join(os.tmpdir(), "aia-deskdel-" + process.pid + "-" + Date.now() + ".json");
  process.env.AIA_STORE_PATH = store;
  ["XAI_API_KEY", "GROK_API_KEY", "AIA_GROK_KEY"].forEach(function (k) { delete process.env[k]; });
  delete global.__aia;
  delete global.__aiaHydrate;
  global.fetch = async function () { return { status: 200, ok: true, json: async function () { return {}; }, text: async function () { return ""; } }; };
  const lib = require("../api/_lib");
  const auth = require("../api/auth");
  const jobs = require("../api/jobs");
  const desk = require("../api/_desk");
  const mem = lib.mem;
  function mockRes() {
    return { headers: {}, statusCode: 200, body: null, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; }, end() { return this; } };
  }
  async function call(handler, headers, body, query, url) {
    const res = mockRes();
    await handler({ method: "POST", headers: headers || {}, body: body || {}, query: query || {}, url: url || "/api/x" }, res);
    return res;
  }
  await lib.ready();
  const PIN = "4821";
  const NAMES = { biz: "Quartz Bakery Ltd", owner: "Odile Marchetti", helper: "Helena Quill", file: "wedding-cake-quote.pdf", email: "odile@quartz-bakery.example", token: "tok_fake_connection_ZZ9", note: "Deliver to 12 Mulberry Lane" };
  const TITLES = ["Zebra Invoice Alpha", "Zinnia Refund Beta", "Zephyr Order Gamma"];
  async function build(slug, nCards, withConn) {
    const opened = await call(auth, { "x-workspace": slug }, { action: "open", slug: slug, biz: NAMES.biz, name: NAMES.owner, pin: PIN });
    const H = { "x-workspace": slug, "x-pin": PIN };
    for (let i = 0; i < nCards; i++) await call(jobs, H, { action: "capture", title: TITLES[i % 3] + " " + i, notes: NAMES.note, kind: "task" });
    const row = mem.workspaces.find(function (w) { return w.slug === slug; });
    row.people = (row.people || []).concat([{ id: "p_h1", name: NAMES.helper, role: "helper", pin: lib.hashPin("7777"), email: NAMES.email }]);
    mem.inbox.push({ id: "in_" + slug, workspace: slug, text: NAMES.note });
    mem.tickets.push({ id: "tk_" + slug, workspace: slug, title: "Ticket " + NAMES.helper });
    mem.files.push({ id: "f_" + slug, workspace: slug, name: NAMES.file });
    if (withConn) mem.connections.push({ id: "c_" + slug, workspace: slug, provider: "webhook", token: NAMES.token });
    return { slug: slug, H: H, opened: opened, row: row };
  }
  function snapshot(slug) {
    const own = function (a) { return JSON.parse(JSON.stringify((a || []).filter(function (x) { return x && x.workspace === slug; }))); };
    return {
      desk: JSON.parse(JSON.stringify(mem.workspaces.find(function (w) { return w.slug === slug; }))),
      jobs: own(mem.jobs), inbox: own(mem.inbox), tickets: own(mem.tickets), intakes: Array.isArray(mem.intakes) ? own(mem.intakes) : [], files: own(mem.files)
    };
  }
  function del(d, confirm) {
    return call(auth, d.H, { action: "delete", confirm: confirm }, { via: "desks" }, "/api/desks");
  }
  function recs(slug) { return mem.moves.filter(function (r) { return r.did === "delete" && r.kind === "desk" && r.id === scr(slug); }); }
  function childRead() {
    const code = 'const lib=require("./api/_lib");(async()=>{await lib.ready();console.log("@@"+JSON.stringify(lib.mem.moves));process.exit(0)})().catch(function(e){console.log("ERR "+e.message);process.exit(1)})';
    const r = spawnSync(process.execPath, ["-e", code], { cwd: root, encoding: "utf8", timeout: 60000, env: { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir(), TMPDIR: os.tmpdir(), AIA_STORE_PATH: store } });
    const line = String(r.stdout || "").split("\n").filter(function (l) { return l.indexOf("@@") === 0; })[0];
    return line ? JSON.parse(line.slice(2)) : null;
  }

  const A = await build("dd-small", 1, true);
  const B = await build("dd-big", 3, false);
  const keep = await build("dd-keep", 2, true);
  const snapA = snapshot("dd-small");
  const snapB = snapshot("dd-big");
  mem.moves = [];

  // refused first: no typed name
  const noName = await del(A, "");
  check("saved", noName.statusCode === 409 && recs("dd-small").length === 0 && !!mem.workspaces.find(function (w) { return w.slug === "dd-small"; }), "no typed name: 409, desk stays, no record");
  check("removed", noName.statusCode === 409 && mem.jobs.some(function (j) { return j.workspace === "dd-small"; }), "no typed name: the cards stay");

  const resA = await del(A, "dd-small");
  const resB = await del(B, "dd-big");
  check("saved", resA.statusCode === 200 && resA.body && resA.body.ok === true && resA.body.deleted === "dd-small", "the typed name deletes the desk (200)");
  const ra = recs("dd-small"), rb = recs("dd-big");
  check("saved", ra.length === 1 && rb.length === 1, "one delete record per deleted desk");
  const r = ra[0] || {};
  check("saved", r.who === "owner" && r.did === "delete" && r.kind === "desk" && r.id === scr("dd-small") && r.from === "desk:" + scr("dd-small") && r.to === "gone" && /^\d{4}-\d\d-\d\dT/.test(String(r.at)), "the record is the owner's delete of the desk, from desk:dd-small to gone, with a server time");
  const cold = childRead();
  check("saved", !!cold && cold.some(function (x) { return x.did === "delete" && x.kind === "desk" && x.id === scr("dd-small"); }) && cold.some(function (x) { return x.id === scr("dd-big"); }), "a fresh process (a restart) still has both delete records");
  let disk = {};
  try { disk = JSON.parse(fs.readFileSync(store, "utf8")); } catch (e) { /* none */ }
  check("saved", Array.isArray(disk.moves) && disk.moves.some(function (x) { return x.id === scr("dd-small"); }), "the store file holds the record");

  const sealA = lib.moveSeal(snapA), sealB = lib.moveSeal(snapB);
  const rbb = rb[0] || {};
  check("hash", /^[0-9a-f]{12}$/.test(String(r.h)) && Number.isInteger(r.n) && r.n > 0, "the record has a 12-hex hash and a whole size above zero");
  check("hash", r.h === sealA.h && r.n === sealA.n && rbb.h === sealB.h && rbb.n === sealB.n, "h and n are the hash and size of the removed desk, cards, inbox, tickets and files (not its connected apps)");
  check("hash", r.h !== rbb.h && rbb.n > r.n, "a bigger desk has a bigger size and another hash");

  const gone = function (slug) { return !mem.workspaces.some(function (w) { return w.slug === slug; }) && ["jobs", "inbox", "tickets", "connections", "files"].every(function (k) { return !mem[k].some(function (x) { return x && x.workspace === slug; }); }); };
  check("removed", gone("dd-small") && gone("dd-big"), "both desks and their cards, inbox, tickets, files and connected apps are gone");
  check("removed", mem.workspaces.some(function (w) { return w.slug === "dd-keep"; }) && mem.jobs.filter(function (j) { return j.workspace === "dd-keep"; }).length === 2 && mem.connections.some(function (c) { return c.workspace === "dd-keep"; }) && mem.files.some(function (f) { return f.workspace === "dd-keep"; }), "another desk keeps all its rows");
  check("removed", resA.body && resA.body.name === NAMES.biz && resA.body.event && resA.body.event.action === "delete" && resA.body.event.slug === "dd-small" && Object.keys(resA.body).sort().join(",") === "deleted,event,name,ok", "the answer is the same shape as before (ok, deleted, name, event)");
  check("removed", desk.deskEventsOf("dd-small", 5).some(function (e) { return e.action === "delete"; }) && mem.audit.some(function (a) { return /delete/.test(a.action) && a.workspace === "dd-small"; }), "the old deletion log and audit line are still written");
  const again = await del(A, "dd-small");
  check("removed", again.statusCode >= 400, "a second delete finds no desk");
  check("saved", recs("dd-small").length === 1, "and writes no second record");

  const text = JSON.stringify(mem.moves) + JSON.stringify(disk.moves || []);
  ["dd-small", "dd-big"].forEach(function (slug) { check("noleak", text.indexOf(slug) < 0, "the readable slug " + slug + " is nowhere in the saved moves"); check("noleak", text.indexOf(scr(slug)) >= 0, "the scrambled id of " + slug + " is what is saved"); });
  check("noleak", ra.concat(rb).every(function (x) { return JSON.stringify(Object.keys(x)) === JSON.stringify(KEYS); }), "each record is exactly the 9 keys");
  const secrets = [NAMES.biz, NAMES.owner, NAMES.helper, NAMES.file, NAMES.email, NAMES.token, NAMES.note, PIN, "7777", lib.hashPin(PIN), lib.hashPin("7777")].concat(TITLES, ["Quartz", "Zebra", "Zinnia", "Zephyr", "Marchetti"]);
  secrets.forEach(function (s) { check("noleak", text.indexOf(s) < 0, "records and the store file's moves do not hold " + JSON.stringify(s.slice(0, 24))); });
  for (const slug of ["key-west-bakery", "token-shop", "secret-garden-florist"]) {
    const d = await build(slug, 1, true);
    const res = await del(d, slug);
    check("slugs", res.statusCode === 200 && res.body && res.body.deleted === slug, slug + ": the typed name deletes it (200)");
    const rr = recs(slug);
    check("slugs", rr.length === 1 && rr[0].from === "desk:" + scr(slug) && rr[0].to === "gone" && rr[0].who === "owner", slug + ": one delete record, from desk:<scrambled id> to gone");
    let diskMoves = [];
    try { diskMoves = JSON.parse(fs.readFileSync(store, "utf8")).moves || []; } catch (e) { /* none */ }
    check("noleak", JSON.stringify(mem.moves).indexOf(slug) < 0 && JSON.stringify(diskMoves).indexOf(slug) < 0 && JSON.stringify(mem.trash).indexOf(slug) < 0, slug + ": the readable slug is nowhere in the saved moves or Trash");
  }

  const F = await build("dd-full", 2, true);
  const kept = mem.moves;
  const stamp = new Date().toISOString();
  const fullRows = [];
  for (let i = 0; i < 2000; i++) fullRows.push({ at: stamp, who: "owner", did: "kill", kind: "card", id: "job_k" + i, from: "", to: "", h: "", n: "" });
  mem.moves = fullRows;
  const refused = await del(F, "dd-full");
  check("refuse", refused.statusCode === 409 && refused.body && refused.body.ok === false && refused.body.code === "moves-full", "no room for the record: 409 with code moves-full (" + refused.statusCode + ")");
  check("refuse", mem.workspaces.some(function (w) { return w.slug === "dd-full"; }) && mem.jobs.filter(function (j) { return j.workspace === "dd-full"; }).length === 2 && mem.connections.some(function (c) { return c.workspace === "dd-full"; }), "and nothing on the desk is removed");
  check("refuse", mem.moves === fullRows && mem.moves.length === 2000 && recs("dd-full").length === 0, "and no record is written or dropped");
  mem.moves = kept;
  try { fs.unlinkSync(store); } catch (e) { /* none */ }
}

const D = "api/_desk.js";
const LIB = "api/_lib.js";
const H = "api/_desks-http.js";
const MUTS = [
  { name: "wipeDesk skips the record", groups: ["hash", "noleak", "refuse", "saved", "slugs"], file: D, from: "  const noted = lib.writeMove({ who: person", to: "  const noted = { ok: true } || lib.writeMove({ who: person" },
  { name: "the record has no hash", groups: ["hash"], file: D, from: "h: seal.h, n: seal.n });", to: 'h: "", n: seal.n });' },
  { name: "the record has no size", groups: ["hash"], file: D, from: "h: seal.h, n: seal.n });", to: 'h: seal.h, n: "" });' },
  { name: "the desk is not removed", groups: ["removed", "saved"], file: D, from: "  mem().workspaces = (mem().workspaces || []).filter((w) => w && w.slug !== s);\n", to: "" },
  { name: "the cards are not removed", groups: ["removed"], file: D, from: "  mem().jobs = (mem().jobs || []).filter((j) => j && j.workspace !== s);\n", to: "" },
  { name: "a name and the titles leak into the record", groups: ["noleak", "refuse"], file: D, from: "  const noted = lib.writeMove({ who: person", to: "  mem().moves.unshift({ name: row.biz, titles: (mem().jobs || []).filter((j) => j && j.workspace === s).map((j) => j.title).join(), at: new Date().toISOString(), who: \"owner\", did: \"delete\", kind: \"desk\", id: did, from: \"desk:\" + did, to: \"gone\", h: seal.h, n: seal.n }); const noted = { ok: true } || lib.writeMove({ who: person" },
  { name: "a token leaks into the record", groups: ["noleak", "refuse"], file: D, from: "  const noted = lib.writeMove({ who: person", to: "  mem().moves.unshift({ token: (mem().connections || []).map((c) => c.token).join(), at: new Date().toISOString(), who: \"owner\", did: \"delete\", kind: \"desk\", id: did, from: \"desk:\" + did, to: \"gone\", h: seal.h, n: seal.n }); const noted = { ok: true } || lib.writeMove({ who: person" },
  { name: "the record names the person as who", groups: ["hash", "noleak", "refuse", "removed", "saved", "slugs"], file: D, from: 'who: person && lib.MOVE_WHO.indexOf(person.role) >= 0 ? person.role : "system"', to: "who: person.name" },
  { name: "connected apps are hashed into the record", groups: ["hash"], file: D, from: "    files: (mem().files || []).filter((f) => f && f.workspace === s)\n  });", to: "    files: (mem().files || []).filter((f) => f && f.workspace === s),\n    connections: (mem().connections || []).filter((c) => c && c.workspace === s)\n  });" },
  { name: "F1: a desk whose slug looks like a secret word gets no record", groups: ["slugs"], file: D, from: "  const noted = lib.writeMove({ who: person", to: "  const noted = /token|secret|key/.test(s) ? { ok: true } : lib.writeMove({ who: person" },
  { name: "the readable slug is put back in the record id", groups: ["noleak"], file: D, from: "  if (!noted.ok) return { ok: false, code: noted.code };\n", to: "  if (!noted.ok) return { ok: false, code: noted.code };\n  mem().moves.unshift(Object.assign({}, mem().moves[0], { id: s }));\n" },
  { name: "the readable slug is put back in the record from", groups: ["noleak", "saved", "slugs"], file: D, from: "  if (!noted.ok) return { ok: false, code: noted.code };\n", to: "  if (!noted.ok) return { ok: false, code: noted.code };\n  mem().moves[0].from = \"desk:\" + s;\n" },
  { name: "wipeDesk swallows a refused record and deletes anyway", groups: ["refuse"], file: D, from: "  if (!noted.ok) return { ok: false, code: noted.code };\n", to: "" },
  { name: "the desk route ignores a refused wipe", groups: ["refuse"], file: H, from: "    if (!wiped.ok) return res.status(409).json(wiped);\n", to: "" },
  { name: "payload omits moves (the R1 bug): the record is lost on restart", groups: ["saved"], file: LIB, from: "    moves: Array.isArray(mem.moves) ? mem.moves : [],\n", to: "" }
];

function applyMutant(dir, m) {
  const full = path.join(dir, m.file);
  const src = fs.readFileSync(full, "utf8");
  if (src.indexOf(m.from) < 0) return "anchor missing: " + m.name;
  if (src.indexOf(m.from) !== src.lastIndexOf(m.from)) return "anchor not unique: " + m.name;
  if (m.from === m.to) return "mutant changes nothing: " + m.name;
  fs.writeFileSync(full, src.split(m.from).join(m.to));
  return "";
}
function runCopy(dir, args) {
  return spawnSync(process.execPath, [path.join(dir, "scripts/check-desk-delete-record.js")].concat(args), {
    cwd: dir, encoding: "utf8", timeout: 240000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir(), TMPDIR: os.tmpdir() }
  });
}

async function mutants() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aia-deskdel-mut-"));
  const dir = path.join(tmp, "repo");
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.cpSync(path.join(root, "api"), path.join(dir, "api"), { recursive: true });
  if (fs.existsSync(path.join(root, "data"))) fs.cpSync(path.join(root, "data"), path.join(dir, "data"), { recursive: true });
  if (fs.existsSync(path.join(root, "terminals.js"))) fs.copyFileSync(path.join(root, "terminals.js"), path.join(dir, "terminals.js"));
  ["_env-guard.js", "check-desk-delete-record.js"].forEach(function (f) { fs.copyFileSync(path.join(root, "scripts", f), path.join(dir, "scripts", f)); });
  const snaps = {};
  [D, LIB, H].forEach(function (f) { snaps[f] = fs.readFileSync(path.join(dir, f), "utf8"); });
  const restore = function () { Object.keys(snaps).forEach(function (f) { fs.writeFileSync(path.join(dir, f), snaps[f]); }); };
  let caught = 0, exact = 0, drops = 0;
  try {
    const control = runCopy(dir, ["--behavior"]);
    if (control.status === 0) pass("control: the unmodified copy passes"); else fail("control: the unmodified copy failed: " + String((control.stderr || "").split("\n").find(function (l) { return l.indexOf("FAIL") === 0; }) || control.stderr).slice(0, 200));
    if (failed) return;
    for (let i = 0; i < MUTS.length; i++) {
      const m = MUTS[i];
      restore();
      const why = applyMutant(dir, m);
      if (why) { fail(why); continue; }
      const r = runCopy(dir, ["--behavior", "--report"]);
      const d = runCopy(dir, ["--behavior", "--drop=" + m.groups.join(",")]);
      restore();
      const text = (r.stdout || "") + "\n" + (r.stderr || "");
      const got = Array.from(new Set(text.split("\n").filter(function (l) { return l.indexOf("GROUPFAIL ") === 0; }).map(function (l) { return l.slice(10).trim(); }))).sort().join(",");
      const want = m.groups.slice().sort().join(",");
      if (r.status) { caught += 1; pass("mutant caught: " + m.name + " [" + got + "]"); } else fail("mutant survived: " + m.name);
      if (r.status && got === want) exact += 1; else if (r.status) fail("mutant " + m.name + " caught by [" + got + "], declared [" + want + "]");
      if (!d.status) { drops += 1; pass("drop " + want + " lets " + m.name + " survive"); } else fail("drop " + want + " still catches " + m.name);
    }
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* none */ }
  }
  pass("mutants: " + caught + "/" + MUTS.length + " caught, " + exact + " by exactly their groups, " + drops + " drop proofs");
  console.log("check-desk-delete-record: mutants " + caught + "/" + MUTS.length + " caught, " + exact + " exact, " + drops + " drop proofs");
}

async function main() {
  try {
    if (MUTANTS_MODE) await mutants();
    else await behavior();
  } catch (e) {
    failed += 1;
    console.error("FAIL " + (e && e.stack || e));
  }
  if (failed) { console.error("check-desk-delete-record: " + failed + " failed"); process.exitCode = 1; } else if (!MUTANTS_MODE) console.log("check-desk-delete-record: ok");
}
main().then(function () { process.exit(process.exitCode || 0); });
