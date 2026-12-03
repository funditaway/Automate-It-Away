#!/usr/bin/env node
require("./_env-guard");
// Custom card faces, server push C1 (api/jobs.js + api/_job-mask.js).
// job.faceStamp is server-only; the face text lives in its own object
// (sealed blobPutAt in production, upload.js's file fallback elsewhere).
// Only the owner writes a face; helpers see a scripts-off copy only with
// Show to helpers; every response drops faceStamp; GET ?face= is session-only
// JSON with nosniff. Caps: 1048576 raw UTF-8 bytes per face, 250 per desk.
// Usage: node scripts/check-card-face-server.js            (behavior + mutants)
//        node scripts/check-card-face-server.js --behavior (behavior only)
const fs = require("fs");
const os = require("os");
const path = require("path");
const Module = require("module");
const { spawnSync } = require("child_process");

const BEHAVIOR = process.argv.indexOf("--behavior") >= 0;
const PROD_CHILD = process.argv.indexOf("--prod-child") >= 0;
const REPORT = process.argv.indexOf("--report") >= 0;
const DROP = (process.argv.find((a) => a.indexOf("--drop=") === 0) || "").slice(7);
const DROPPED = {};
DROP.split(",").filter(Boolean).forEach((g) => { DROPPED[g] = true; });
const root = path.join(__dirname, "..");
const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "aia-face-"));
if (!PROD_CHILD) {
  Object.keys(process.env).forEach(function (k) {
    if (/BLOB|VERCEL|XAI|GROK|OPENAI|ANTHROPIC/.test(k)) delete process.env[k];
  });
}
process.env.AIA_STORE_PATH = path.join(tmpBase, "store.json");
process.env.AIA_UPLOAD_DIR = path.join(tmpBase, "up");
const FACE_DIR = path.join(process.env.AIA_UPLOAD_DIR, "aia-faces");

let failed = 0;
const failedGroups = {};
function fail(msg, group) {
  failed += 1;
  const g = group || "_";
  if (REPORT && !failedGroups[g]) console.log("GROUPFAIL " + g);
  failedGroups[g] = true;
  console.error("FAIL " + msg);
}
function pass(msg) { console.log("ok  " + msg); }
function check(group, cond, msg) {
  if (DROPPED[group]) return;
  if (cond) pass(msg); else fail(msg, group);
}

// Blob stand-in: the only network seam. Records every call.
const blob = { files: Object.create(null), meta: Object.create(null), calls: [], delFail: false };
const HOST = "https://teststore.private.blob.vercel-storage.com/";
function nameOf(u) { return String(u || "").replace(/^https:\/\/[^/]+\//, ""); }
const origLoad = Module._load;
Module._load = function (request) {
  if (request === "@vercel/blob") {
    return {
      async put(key, body, opts) {
        blob.calls.push("put " + key);
        if (key === "aia/store.json") { blob.files[key] = String(body); return { url: HOST + key, pathname: key }; }
        blob.files[key] = String(body);
        blob.meta[key] = Object.assign({}, opts || {});
        return { url: HOST + key, downloadUrl: HOST + key + "?download=1", pathname: key };
      },
      async get(key) {
        blob.calls.push("get " + nameOf(key));
        const n = nameOf(key);
        if (!(n in blob.files)) return null;
        const raw = blob.files[n];
        return { statusCode: 200, stream: { text: async () => raw }, blob: { url: HOST + n } };
      },
      async head(key) {
        blob.calls.push("head " + nameOf(key));
        const n = nameOf(key);
        if (!(n in blob.files)) throw new Error("Vercel Blob: The requested blob does not exist");
        return { pathname: n, url: HOST + n };
      },
      async del(key) {
        blob.calls.push("del " + nameOf(key));
        if (blob.delFail) throw new Error("Vercel Blob: 500 Internal Server Error");
        delete blob.files[nameOf(key)];
      },
      async list() { blob.calls.push("list"); return { blobs: [], hasMore: false }; },
      async copy() { throw new Error("no copy"); }
    };
  }
  return origLoad.apply(this, arguments);
};
const outbound = [];
global.fetch = async function (u) { outbound.push(String(u)); throw new Error("no network in this check"); };

function mockRes() {
  return {
    headers: {}, statusCode: 200, body: null, raw: null,
    setHeader(k, v) { this.headers[k] = v; },
    getHeader(k) { return this.headers[k]; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    send(b) { this.body = b; return this; },
    end(b) { if (b !== undefined) { this.raw = b; try { this.body = JSON.parse(b); } catch (e) { this.body = b; } } return this; }
  };
}
async function call(handler, method, headers, body, query) {
  const res = mockRes();
  try {
    await handler({ method, headers: headers || {}, body: body === undefined ? {} : body, query: query || {}, url: "/api/jobs", on(ev, fn) { if (ev === "end") setImmediate(fn); } }, res);
  } catch (e) { res.threw = String((e && e.stack) || e); }
  return res;
}
const SLUG = "face-desk";
const PIN = "4821";

function filesNow() {
  try { return fs.readdirSync(FACE_DIR).sort(); } catch (e) { return []; }
}
function faceObjects() {
  return PROD_CHILD ? Object.keys(blob.files).filter((k) => k.indexOf("aia/faces/") === 0).sort() : filesNow();
}

async function behavior() {
  const lib = require(path.join(root, "api/_lib"));
  const realSave = lib.save;
  const ctl = { saveFail: false, saves: 0 };
  lib.save = async function () { ctl.saves += 1; if (ctl.saveFail) return false; return realSave.apply(this, arguments); };
  const mask = require(path.join(root, "api/_job-mask"));
  const jobs = require(path.join(root, "api/jobs"));
  const hook = require(path.join(root, "api/hook"));
  await lib.ready();
  const mem = lib.mem;
  mem.accounts = mem.accounts || [];
  mem.workspaces = mem.workspaces || [];
  const ownerAcc = { id: "acct_face_owner", name: "Owner", email: "owner-face@example.test", desks: [SLUG] };
  const helperAcc = { id: "acct_face_helper", name: "Hal", email: "hal-face@example.test", desks: [SLUG] };
  const familyAcc = { id: "acct_face_family", name: "Fay", email: "fay-face@example.test", desks: [SLUG] };
  mem.accounts.push(ownerAcc, helperAcc, familyAcc);
  const owner = { id: "p_face_owner", name: "Owen Owner", role: "owner", kind: "owner", status: "approved", accountId: ownerAcc.id, pin: lib.hashPin(PIN) };
  const helper = { id: "p_face_helper", name: "Hal Helper", role: "helper", kind: "helper", status: "approved", accountId: helperAcc.id };
  const family = { id: "p_face_family", name: "Fay Family", role: "family", kind: "family", status: "approved", accountId: familyAcc.id };
  const ws = { slug: SLUG, biz: "Face Desk", accountId: ownerAcc.id, people: [owner, helper, family] };
  mem.workspaces.push(ws);
  function tok(r) { return typeof r === "string" ? r : (r && (r.token || (r.session && r.session.token))) || ""; }
  const H = (t) => ({ "x-workspace": SLUG, "x-session": t });
  const oTok = tok(lib.issueSession(owner, ws, ownerAcc, { headers: {} }, "password"));
  const hTok = tok(lib.issueSession(helper, ws, helperAcc, { headers: {} }, "password"));
  const fTok = tok(lib.issueSession(family, ws, familyAcc, { headers: {} }, "password"));
  const dTok = tok(lib.issueSession(owner, ws, null, { headers: {} }, "pin"));
  if (!oTok || !hTok || !fTok) { fail("could not issue sessions"); return; }
  const O = H(oTok), HL = H(hTok), F = H(fTok), D = H(dTok), PINH = { "x-workspace": SLUG, "x-pin": PIN }, S = { "x-workspace": SLUG };
  await realSave();

  const FACE = "<html><body><h1 class=t>Hi</h1><script>window.SECRET_SCRIPT_X=1</script><p onclick=\"evil()\">x</p></body></html>";
  const stored = (id) => mem.jobs.find((j) => j && j.id === id);
  async function capture(hdr, custom, extra) {
    await new Promise((r) => setTimeout(r, 3)); // job ids are Date.now() based
    return call(jobs, "POST", hdr, Object.assign({ action: "capture", title: "Face card " + Math.random().toString(36).slice(2, 7), notes: "one", custom: custom }, extra || {}));
  }
  async function readFace(hdr, id, q) { return call(jobs, "GET", hdr, undefined, Object.assign({ face: id }, q || {})); }
  function noFaceKeys(j) { return !!j && !(j.custom && ("faceHtml" in j.custom || "faceShare" in j.custom || "faceStamp" in j.custom)); }

  // ---- Owner capture ----
  const objs0 = faceObjects().length;
  const oc = await capture(O, { faceHtml: FACE });
  const ocJob = oc.body && oc.body.job;
  const A = ocJob ? stored(ocJob.id) : null;
  check("capOwner", oc.statusCode === 201 && A && A.faceStamp && A.faceStamp.by === owner.id && A.faceStamp.share === "", "owner capture stamps the card (by owner seat, Only me)");
  check("capOwner", A && A.faceStamp && A.faceStamp.n === Buffer.byteLength(FACE) && /^[0-9a-f]{64}$/.test(A.faceStamp.h), "stamp carries raw byte size and sha-256");
  check("capOwner", faceObjects().length === objs0 + 1, "owner capture writes one face object");
  check("capOwner", noFaceKeys(A) && JSON.stringify(A).indexOf("SECRET_SCRIPT_X") < 0, "the job row holds no face text");
  check("capOwner", ocJob && ocJob.faceInfo && ocJob.faceInfo.run === true && ocJob.faceInfo.share === "" && !("faceStamp" in ocJob), "owner capture echo has faceInfo, no faceStamp");
  if (!A || !A.faceStamp) { check("capOwner", false, "owner capture produced no stamped card; later asserts need it"); return; }
  const ownRead = await readFace(O, A && A.id);
  check("capOwner", ownRead.statusCode === 200 && ownRead.body && ownRead.body.html === FACE && ownRead.body.run === true, "owner GET ?face= returns the exact text");

  // ---- content type ----
  check("ctype", ownRead.headers["Content-Type"] === "application/json; charset=utf-8", "face read is application/json, got " + ownRead.headers["Content-Type"]);
  check("ctype", ownRead.headers["X-Content-Type-Options"] === "nosniff", "face read sends nosniff");
  check("ctype", typeof ownRead.raw === "string" && ownRead.raw.charAt(0) === "{", "face read body is a JSON string written raw");
  const ownCached = await readFace(O, A && A.id, { h: A && A.faceStamp ? A.faceStamp.h.slice(0, 16) : "" });
  check("ctype", ownCached.statusCode === 200 && ownCached.headers["Content-Type"] === "application/json; charset=utf-8" && ownCached.headers["X-Content-Type-Options"] === "nosniff", "hash-keyed face read is JSON with nosniff");

  // ---- Others capture ----
  const before = faceObjects().length;
  const sc = await capture(S, { faceHtml: FACE });
  const hc = await capture(HL, { faceHtml: FACE, faceShare: "helpers" });
  const fc = await capture(F, { faceHtml: FACE });
  const others = [sc, hc, fc].map((r) => r.body && r.body.job && stored(r.body.job.id));
  check("capOthers", [sc, hc, fc].every((r) => r.statusCode === 201) && others.every((j) => j && !j.faceStamp && noFaceKeys(j)), "stranger, helper and family captures land with no stamp and no face text");
  check("capOthers", faceObjects().length === before, "no face object written for non-owner captures");

  // ---- body / hook cannot set faceStamp ----
  const forged = { by: owner.id, h: "a".repeat(64), n: 5, ref: "file:aia/faces/00000000-0000-4000-8000-000000000000-0000000000000000", share: "helpers" };
  const bc = await call(jobs, "POST", O, { action: "capture", title: "Forge", notes: "n", faceStamp: forged, custom: { faceStamp: forged } });
  const bj = bc.body && bc.body.job && stored(bc.body.job.id);
  check("bodyStamp", bj && !bj.faceStamp && noFaceKeys(bj), "capture body faceStamp is ignored");
  const bf = await call(jobs, "POST", HL, { action: "fill", id: bj && bj.id, faceStamp: forged, custom: { faceStamp: forged } });
  check("bodyStamp", bf.statusCode === 200 && bj && !bj.faceStamp, "fill body faceStamp is ignored");
  const hk = await call(hook, "POST", S, { event: "capture", title: "Hooked", notes: "n", faceStamp: forged, custom: { faceStamp: forged, faceHtml: FACE } });
  const hkJob = mem.jobs.find((j) => j && j.title === "Hooked");
  check("bodyStamp", hk.statusCode < 300 && hkJob && !hkJob.faceStamp, "hook capture cannot set faceStamp");
  const hkU = await call(hook, "POST", S, { event: "update", id: bj && bj.id, notes: "u", faceStamp: forged });
  check("bodyStamp", hkU.statusCode < 300 && bj && !bj.faceStamp, "hook update cannot set faceStamp");
  const ownerList0 = await call(jobs, "GET", O, undefined, {});
  const hkRow = ((ownerList0.body && ownerList0.body.jobs) || []).find((j) => j && j.id === (hkJob && hkJob.id));
  check("bodyStamp", hkRow && !hkRow.faceInfo && !(hkRow.custom && "faceHtml" in hkRow.custom), "a pipe-written faceHtml is not sent and has no faceInfo");

  // ---- Only me / share ----
  const hRead = await readFace(HL, A.id);
  check("onlyMe", hRead.statusCode === 404 && JSON.stringify(hRead.body) === '{"ok":false,"error":"not_found"}', "helper GET ?face= on an Only me face is 404");
  const hList = await call(jobs, "GET", HL, undefined, {});
  const hRowA = ((hList.body && hList.body.jobs) || []).find((j) => j && j.id === A.id);
  check("onlyMe", hRowA && !hRowA.faceInfo && !hRowA.faceStamp, "helper list row has no faceInfo for Only me");
  const hShare = await call(jobs, "POST", HL, { action: "fill", id: A.id, custom: { faceShare: "helpers" } });
  check("helperShare", hShare.statusCode === 200 && A.faceStamp && A.faceStamp.share === "", "a helper cannot switch Show to helpers");
  const oShare = await call(jobs, "POST", O, { action: "fill", id: A.id, custom: { faceShare: "helpers" } });
  check("shareCopy", oShare.statusCode === 200 && A.faceStamp.share === "helpers", "owner switches Show to helpers");
  const hCopy = await readFace(HL, A.id);
  const copyText = hCopy.body && hCopy.body.html;
  check("shareCopy", hCopy.statusCode === 200 && hCopy.body.run === false && typeof copyText === "string" && copyText.indexOf("<h1") >= 0, "helper gets a copy when shared");
  check("scriptsOff", typeof copyText === "string" && !/<script/i.test(copyText) && copyText.indexOf("SECRET_SCRIPT_X") < 0 && !/[\s"'\/`]on[a-z]+\s*=/i.test(copyText), "helper copy carries no script and no handlers");
  const hList2 = await call(jobs, "GET", HL, undefined, {});
  const hRowA2 = ((hList2.body && hList2.body.jobs) || []).find((j) => j && j.id === A.id);
  check("shareCopy", hRowA2 && hRowA2.faceInfo && hRowA2.faceInfo.run === false && !("share" in hRowA2.faceInfo), "helper list row has faceInfo run:false when shared");
  const famRead = await readFace(F, A.id);
  check("gate", famRead.statusCode === 404, "a family seat gets 404 even when shared");
  await call(jobs, "POST", O, { action: "fill", id: A.id, custom: { faceShare: "" } });
  const hBack = await readFace(HL, A.id);
  check("shareCopy", A.faceStamp.share === "" && hBack.statusCode === 404, "owner switches back; helper gets nothing");

  // ---- Gate on GET ?face= ----
  for (const [label, hdr] of [["stranger", S], ["PIN", PINH], ["desk-code session", D]]) {
    const r = await readFace(hdr, A.id);
    check("gate", r.statusCode === 404 && JSON.stringify(r.body) === '{"ok":false,"error":"not_found"}' && r.headers["X-Content-Type-Options"] === "nosniff", label + " GET ?face= is the plain 404 code");
  }
  const pinSession = await readFace(Object.assign({}, O, { "x-pin": PIN }), A.id);
  check("gate", pinSession.statusCode === 200, "owner session with a PIN header still reads (PIN is ignored, not used)");

  // ---- Copy battery ----
  const hostile = [
    "<script>a()</script>", "<SCRIPT src=x></SCRIPT>", "<scr<script>ipt>alert(1)</scr</script>ipt>", "<script>unclosed(1)",
    "<img src=x onerror=alert(1)>", "<svg/onload=alert(1)>", "<a href=\"javascript:alert(1)\">x</a>", "<a href=\"&#106;avascript:alert(1)\">x</a>",
    "<a href=\"java\tscript:alert(1)\">x</a>", "<a href=\"&#x6A;&#x61;vascript&colon;x\">x</a>", "<iframe srcdoc=\"<script>x</script>\"></iframe>",
    "<meta http-equiv=refresh content=\"0;url=javascript:x\">", "<base href=//evil>", "<form action=//evil><input></form>", "<object data=x></object><embed src=x>",
    "<link rel=stylesheet href=//evil>", "<div style=\"background:url(javascript:x)\">s</div>", "<svg><a xlink:href=\"javascript:x\"><text>t</text></a></svg>",
    "<img alt=\">\" onerror=\"x()\">", "<a href=\"data:text/html,<script>x</script>\">d</a>", "<!--<script>x</script>--><b onmouseover=x>b</b>",
    "<IMG SRC=x OnErRoR=x>", "<a href=x &#111;nclick=x>o</a>", "<style>@import 'javascript:x';</style>"
  ];
  let battery = 0;
  hostile.forEach((h) => {
    const out = mask.faceScriptsOff("<p>keep</p>" + h);
    const bad = out == null || /<\s*\/?\s*(script|iframe|object|embed|form|meta|base|link)\b/i.test(out) || /[\s"'\/`]on[a-z]+\s*=/i.test(out) || /javascript\s*:/i.test(out) || /data\s*:\s*text\/html/i.test(out) || out.indexOf("<p>keep</p>") < 0;
    if (!bad) battery += 1; else if (!DROPPED.scriptsOff) fail("scripts-off copy failed on " + JSON.stringify(h) + " -> " + JSON.stringify(out), "scriptsOff");
  });
  check("scriptsOff", battery === hostile.length, "scripts-off copy cleans " + battery + "/" + hostile.length + " hostile inputs");

  // ---- Helper at each merge site cannot change or blank ----
  async function ownerCard(label) {
    const r = await capture(O, { faceHtml: "<b>" + label + "</b>" });
    return r.body && r.body.job && stored(r.body.job.id);
  }
  const SITES = [["qualify", "siteQualify"], ["reply", "siteReply"], ["fill", "siteFill"], ["ship", "siteShip"]];
  for (const [action, group] of SITES) {
    const card = await ownerCard(action);
    const stamp0 = JSON.stringify(card && card.faceStamp);
    const objs = faceObjects().join();
    const extra = action === "reply" ? { text: "helper reply" } : {};
    await new Promise((r) => setTimeout(r, 3));
    const r1 = await call(jobs, "POST", HL, Object.assign({ action, id: card && card.id, custom: { faceHtml: "<i>helper</i>", faceShare: "helpers" } }, extra));
    const r2 = await call(jobs, "POST", HL, Object.assign({ action, id: card && card.id, custom: { faceHtml: "" } }, extra));
    check(group, card && r1.statusCode < 500 && r2.statusCode < 500 && JSON.stringify(card.faceStamp) === stamp0, "helper " + action + " cannot change or blank the owner's face");
    check(group, faceObjects().join() === objs, "helper " + action + " writes or deletes no face object");
    check(group, noFaceKeys(card), "helper " + action + " leaves no face text in custom");
  }
  // Kill is owner-only (403 first). The owner's kill goes through the guarded merge.
  const kcard = await ownerCard("kill");
  const k0 = JSON.stringify(kcard.faceStamp);
  const hk403 = await call(jobs, "POST", HL, { action: "kill", id: kcard.id, confirm: true, custom: { faceHtml: "" } });
  check("siteKill", hk403.statusCode === 403 && JSON.stringify(kcard.faceStamp) === k0, "helper kill is refused and the face stays");
  const kOld = kcard.faceStamp.ref;
  const okill = await call(jobs, "POST", O, { action: "kill", id: kcard.id, confirm: true, custom: { faceHtml: "<b>after kill</b>" } });
  check("siteKill", okill.statusCode === 200 && kcard.faceStamp && kcard.faceStamp.ref !== kOld && noFaceKeys(kcard), "owner kill with a face re-stamps through the guarded merge, no text in custom");

  // ---- Size cap ----
  const atCap = "x".repeat(1048576);
  const capOk = await capture(O, { faceHtml: atCap });
  const capJob = capOk.body && capOk.body.job && stored(capOk.body.job.id);
  check("sizeCap", capOk.statusCode === 201 && capJob && capJob.faceStamp && capJob.faceStamp.n === 1048576, "a face of exactly 1048576 bytes is accepted");
  const memA = JSON.stringify(mem.jobs.length);
  const objsA = faceObjects().join();
  const over = await capture(O, { faceHtml: atCap + "x" });
  check("sizeCap", over.statusCode === 413 && JSON.stringify(over.body) === '{"ok":false,"error":"face_too_big"}', "1048577 bytes is refused 413 face_too_big");
  check("sizeCap", JSON.stringify(mem.jobs.length) === memA && faceObjects().join() === objsA, "a refused face writes nothing");
  const wide = "é".repeat(600000);
  const wideR = await capture(O, { faceHtml: wide });
  check("sizeBytes", wide.length <= 1048576 && wideR.statusCode === 413, "the cap counts UTF-8 bytes, not characters");
  const nul = await capture(O, { faceHtml: "a\u0000b" });
  const obj = await capture(O, { faceHtml: { toString() { return "x"; } } });
  check("sizeCap", nul.statusCode === 400 && obj.statusCode === 400 && nul.body.error === "face_bad", "NUL and non-string faces are refused 400 face_bad");
  if (capJob) await call(jobs, "POST", O, { action: "fill", id: capJob.id, custom: { faceHtml: "" } });

  // ---- 250 per desk ----
  const have = mem.jobs.filter((j) => j && j.workspace === SLUG && j.faceStamp).length;
  for (let i = have; i < 249; i++) {
    mem.jobs.push({ id: "job_plant_" + i, workspace: SLUG, title: "plant", status: "waiting", faceStamp: { by: owner.id, h: "b".repeat(64), n: 1, ref: "x", share: "", at: "" } });
  }
  const c250 = await capture(O, { faceHtml: "<b>250th</b>" });
  check("deskCap", c250.statusCode === 201 && mem.jobs.filter((j) => j && j.workspace === SLUG && j.faceStamp).length === 250, "the 250th face on a desk is accepted");
  const n251 = mem.jobs.length;
  const o251 = faceObjects().join();
  const c251 = await capture(O, { faceHtml: "<b>251st</b>" });
  check("deskCap", c251.statusCode === 409 && JSON.stringify(c251.body) === '{"ok":false,"error":"faces_full"}' && mem.jobs.length === n251 && faceObjects().join() === o251, "the 251st is refused 409 faces_full and writes nothing");
  const repl = await call(jobs, "POST", O, { action: "fill", id: A.id, custom: { faceHtml: FACE + "<i>v2</i>" } });
  check("deskCap", repl.statusCode === 200, "replacing a face at the limit is allowed (it does not add one)");
  mem.jobs = mem.jobs.filter((j) => !/^job_plant_/.test(String(j && j.id)));

  // ---- ref never leaves the server ----
  const refs = mem.jobs.filter((j) => j && j.faceStamp).map((j) => j.faceStamp.ref);
  function leaks(res) {
    const t = JSON.stringify(res.body || "");
    return t.indexOf("faceStamp") >= 0 || t.indexOf("aia/faces/") >= 0 || refs.some((r) => t.indexOf(r) >= 0);
  }
  const seats = [["owner", O], ["helper", HL], ["family", F]];
  for (const [label, hdr] of seats) {
    const g = await call(jobs, "GET", hdr, undefined, {});
    const q = await call(jobs, "GET", hdr, undefined, { desks: "all" });
    const e = await call(jobs, "POST", hdr, { action: "say", id: A.id, text: "hi" });
    check("refLeak", g.statusCode === 200 && !leaks(g), label + " list and cap carry no faceStamp or ref");
    check("refLeak", q.statusCode === 200 && (q.body.jobs || []).length > 0 && !leaks(q), label + " account queue read carries no faceStamp or ref");
    check("refLeak", e.statusCode === 200 && !leaks(e), label + " POST echo carries no faceStamp or ref");
  }
  const strangerEcho = await capture(S, { faceHtml: FACE });
  check("refLeak", !leaks(strangerEcho), "stranger capture echo carries no faceStamp or ref");

  // ---- Tamper (fail closed) ----
  async function tampered(label, group, edit, undo) {
    edit();
    const r = await readFace(O, A.id);
    undo();
    check(group, r.statusCode === 404, label + " tamper fails closed (404), got " + r.statusCode);
  }
  const SA = () => stored(A.id);
  const keep = Object.assign({}, SA().faceStamp);
  const restore = () => { SA().faceStamp = Object.assign({}, keep); };
  await tampered("hash", "tamperH", () => { SA().faceStamp.h = "c".repeat(64); }, restore);
  await tampered("size", "tamperN", () => { SA().faceStamp.n = keep.n + 1; }, restore);
  await tampered("seat", "tamperBy", () => { SA().faceStamp.by = helper.id; }, restore);
  const other = mem.jobs.find((j) => j && j.faceStamp && j.id !== A.id);
  await tampered("ref", "tamperRef", () => { SA().faceStamp.ref = other.faceStamp.ref; }, restore);
  const okAgain = await readFace(O, A.id);
  check("tamperH", okAgain.statusCode === 200, "untampered face still reads");
  const liveWs = () => mem.workspaces.find((w) => w && w.slug === SLUG);
  const liveOwner = () => liveWs().people.find((p) => p && p.id === owner.id);
  liveOwner().role = "helper"; liveOwner().kind = "helper";
  const demoted = await readFace(H(oTok), A.id);
  const demotedSeat = mask.faceStampOk(SA().faceStamp, liveWs().people);
  liveOwner().role = "owner"; liveOwner().kind = "owner";
  check("tamperBy", !demotedSeat && demoted.statusCode === 404, "a stamp whose seat is no longer the owner fails closed");
  const twinA = await capture(O, { faceHtml: "<b>twin</b>" });
  const twinB = await capture(O, { faceHtml: "<b>twin</b>" });
  const TA = twinA.body && twinA.body.job && stored(twinA.body.job.id);
  const TB = twinB.body && twinB.body.job && stored(twinB.body.job.id);
  const taRef = TA && TA.faceStamp.ref;
  if (TA && TB) TA.faceStamp.ref = TB.faceStamp.ref;
  const twinRead = await readFace(O, TA && TA.id);
  if (TA) TA.faceStamp.ref = taRef;
  check("tamperRef", twinRead.statusCode === 404, "a ref swapped to another card's object with the same text fails closed");

  // ---- Replace / remove delete the old object ----
  const rc = await ownerCard("replace");
  const oldRef = rc.faceStamp.ref;
  const oldObj = PROD_CHILD ? nameOf(oldRef) : oldRef.split("/").pop();
  await call(jobs, "POST", O, { action: "fill", id: rc.id, custom: { faceHtml: "<b>new</b>" } });
  check("delReplace", rc.faceStamp && rc.faceStamp.ref !== oldRef && faceObjects().indexOf(oldObj) < 0, "replace deletes the old object");
  const newRef = rc.faceStamp.ref;
  const newObj = PROD_CHILD ? nameOf(newRef) : newRef.split("/").pop();
  check("delReplace", faceObjects().indexOf(newObj) >= 0, "the new object is kept");
  // Save refused during remove: the old object stays and the stamp is kept.
  ctl.saveFail = true;
  const rmFail = await call(jobs, "POST", O, { action: "fill", id: rc.id, custom: { faceHtml: "" } });
  ctl.saveFail = false;
  check("delOrder", rmFail.statusCode >= 500 && rc.faceStamp && rc.faceStamp.ref === newRef && faceObjects().indexOf(newObj) >= 0, "a refused save on remove keeps the stamp and its object (no orphaned stamp)");
  const rm = await call(jobs, "POST", O, { action: "fill", id: rc.id, custom: { faceHtml: "" } });
  check("delRemove", rm.statusCode === 200 && !rc.faceStamp && faceObjects().indexOf(newObj) < 0, "remove clears the stamp and deletes the object");
  // Delete failure: stamp still cleared, answer still 200.
  const dc = await ownerCard("delfail");
  const dObj = PROD_CHILD ? nameOf(dc.faceStamp.ref) : dc.faceStamp.ref.split("/").pop();
  if (PROD_CHILD) blob.delFail = true;
  else { fs.unlinkSync(path.join(FACE_DIR, dObj)); fs.mkdirSync(path.join(FACE_DIR, dObj)); fs.writeFileSync(path.join(FACE_DIR, dObj, "pin"), "x"); }
  const df = await call(jobs, "POST", O, { action: "fill", id: dc.id, custom: { faceHtml: "" } });
  blob.delFail = false;
  const disk = fs.existsSync(process.env.AIA_STORE_PATH) ? fs.readFileSync(process.env.AIA_STORE_PATH, "utf8") : "";
  check("delFail", df.statusCode === 200 && !df.threw && df.body && df.body.ok === true && !dc.faceStamp && (PROD_CHILD || disk.indexOf(dObj) < 0), "a failed delete never leaves a stamp behind");

  // ---- hook.js echo (push 2): answer() masks faces like GET /api/jobs ----
  // A seated caller of POST /api/hook gets the card back. It must carry no
  // faceStamp (ref, seat id, hash, share) for any seat, and faceInfo must be
  // the same shape the jobs list gives that seat. A stranger gets no card.
  const HSEATS = [["owner", O], ["helper", HL], ["family", F], ["desk-code owner", D]];
  async function listRow(hdr, id) {
    const l = await call(jobs, "GET", hdr, undefined, {});
    return ((l.body && l.body.jobs) || []).find((j) => j && j.id === id) || null;
  }
  function stampLeak(echo, stamp) {
    const t = JSON.stringify(echo || "");
    const bits = [];
    if (/"faceStamp"/.test(t)) bits.push("faceStamp");
    if (t.indexOf(stamp.ref) >= 0 || t.indexOf(stamp.ref.split("/").pop()) >= 0) bits.push("ref");
    if (t.indexOf(stamp.h) >= 0) bits.push("hash");
    if (t.indexOf('"by":"' + stamp.by + '"') >= 0) bits.push("seat");
    return bits.join("+");
  }
  const HSTAMP = {};
  async function hookEcho(group, label, card, event, extra) {
    HSTAMP[card.id] = HSTAMP[card.id] || JSON.parse(JSON.stringify(stored(card.id).faceStamp));
    const stamp = HSTAMP[card.id];
    for (const [seat, hdr] of HSEATS) {
      const r = await call(hook, "POST", hdr, Object.assign({ event: event, id: card.id, notes: "echo " + seat }, extra || {}));
      const job = r.body && r.body.job;
      check("hookEcho", r.statusCode === 200 && !r.threw && job && job.id === card.id, label + " " + event + " as " + seat + " answers with the card");
      check("hookStamp", stampLeak(r.body, stamp) === "", label + " " + event + " echo to " + seat + " leaks no faceStamp, ref, seat or hash" + (stampLeak(r.body, stamp) ? " (leaks " + stampLeak(r.body, stamp) + ")" : ""));
      const row = await listRow(hdr, card.id);
      check("hookInfo", !!job && JSON.stringify(job.faceInfo === undefined ? null : job.faceInfo) === JSON.stringify(row && row.faceInfo !== undefined ? row.faceInfo : null), label + " " + event + " echo to " + seat + " has the same faceInfo as the jobs list (" + JSON.stringify(job && job.faceInfo) + ")");
      check("hookStored", !!stored(card.id).faceStamp && stored(card.id).faceStamp.ref === stamp.ref && stored(card.id).faceStamp.h === stamp.h && stored(card.id).faceStamp.by === stamp.by, label + " " + event + " echo to " + seat + " leaves the stored stamp as it was");
    }
    const st = await call(hook, "POST", S, { event: event, id: card.id, notes: "echo stranger" }, undefined);
    check("hookStranger", st.statusCode === 200 && st.body && st.body.id === card.id && !("job" in st.body) && stampLeak(st.body, stamp) === "", label + " " + event + " to a stranger is id and status only");
  }
  const HA = stored(A.id);
  check("hookInfo", HA.faceStamp.share === "", "hook echo base card is Only me");
  await hookEcho("a", "Only me card", HA, "update");
  const hs = await call(jobs, "POST", O, { action: "fill", id: HA.id, custom: { faceShare: "helpers" } });
  check("hookInfo", hs.statusCode === 200 && stored(HA.id).faceStamp.share === "helpers", "hook echo base card is switched to Show to helpers");
  await hookEcho("a", "Shared card", HA, "update");
  for (const ev of ["hand", "done", "kill"]) {
    const hc2 = await ownerCard("hook " + ev);
    if (!hc2 || !hc2.faceStamp) { check("hookEvents", false, "hook " + ev + " card could not be made"); continue; }
    await call(jobs, "POST", O, { action: "fill", id: hc2.id, custom: { faceShare: "helpers" } });
    await hookEcho("a", "Shared card", hc2, ev, ev === "kill" ? { reason: "stop" } : {});
    const probe = await call(hook, "POST", HL, { event: ev, id: hc2.id });
    check("hookEvents", !!(probe.body && (probe.body.job || probe.body.error)) && JSON.stringify(probe.body).indexOf('"faceStamp"') < 0, "hook " + ev + " never answers with a faceStamp, even on a repeat");
  }
  const capEcho = await call(hook, "POST", O, { event: "capture", title: "Echo capture", notes: "n", faceStamp: forged, custom: { faceStamp: forged, faceHtml: FACE } });
  check("hookEvents", capEcho.statusCode === 201 && capEcho.body && capEcho.body.job && JSON.stringify(capEcho.body).indexOf("faceStamp") < 0 && JSON.stringify(capEcho.body).indexOf("SECRET_SCRIPT_X") < 0 && !capEcho.body.job.faceInfo, "hook capture echo to the owner has no faceStamp, no face text and no faceInfo");

  if (PROD_CHILD) {
    const names = faceObjects();
    check("prodSeal", names.length > 0 && names.every((n) => /^aia\/faces\/[0-9a-f-]{36}-[0-9a-f]{16}$/.test(n) && n.indexOf(SLUG) < 0), "production objects live at aia/faces/<uuid>-<hex>, no desk or job id");
    check("prodSeal", names.every((n) => blob.meta[n] && blob.meta[n].contentType === "application/json"), "production objects are written as application/json");
    check("prodSeal", names.every((n) => { try { return JSON.parse(blob.files[n]).aia === "aia-blob-1" && blob.files[n].indexOf("SECRET_SCRIPT_X") < 0 && blob.files[n].indexOf("aia-face-1") < 0; } catch (e) { return false; } }), "production objects are sealed (no plaintext)");
    const objName = nameOf(SA().faceStamp.ref);
    const saved = blob.files[objName];
    const realText = okAgain.body && okAgain.body.html;
    blob.files[objName] = JSON.stringify({ aia: "aia-face-1", job: A.id, by: owner.id, h: SA().faceStamp.h, n: SA().faceStamp.n, path: objName, face: realText });
    const unsealed = await readFace(O, A.id);
    blob.files[objName] = saved;
    check("prodSeal", unsealed.statusCode === 404, "an unsealed production object fails closed");
    const swapped = blob.files[nameOf(other.faceStamp.ref)];
    blob.files[objName] = swapped;
    const sw = await readFace(O, A.id);
    blob.files[objName] = saved;
    check("tamperRef", sw.statusCode === 404, "a swapped production object fails closed");
  } else {
    check("prodOnly", blob.calls.filter((c) => c.indexOf("aia/faces") >= 0).length === 0, "off production no Blob call touches faces");
  }
  const foreign = outbound.filter((u) => !/blob\.vercel-storage\.com|vercel\.com\/api\/blob/.test(u));
  check("noFetch", foreign.length === 0, "no outbound fetch beyond the Blob stand-in, got " + JSON.stringify(foreign.slice(0, 3)));
}

function runProdChild(args) {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), "aia-face-prod-"));
  const env = { PATH: process.env.PATH, HOME: t, TMPDIR: os.tmpdir(), VERCEL_ENV: "production", BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_FAKESTORE_fakefakefake", AIA_CHECK_PARENT: String(process.pid) };
  const r = spawnSync(process.execPath, [__filename, "--prod-child"].concat(args), { env, cwd: root, encoding: "utf8", timeout: 240000, maxBuffer: 64 * 1024 * 1024 });
  fs.rmSync(t, { recursive: true, force: true });
  return r;
}

async function fullBehavior() {
  await behavior();
  const extra = [];
  if (REPORT) extra.push("--report");
  if (DROP) extra.push("--drop=" + DROP);
  const r = runProdChild(extra);
  const out = (r.stdout || "") + (r.stderr || "");
  out.split("\n").forEach((l) => {
    if (!l) return;
    if (l.indexOf("GROUPFAIL ") === 0) { const g = l.slice(10).trim(); if (!failedGroups[g]) { failedGroups[g] = true; console.log(l); } return; }
    console.log("[prod] " + l);
  });
  if (r.status !== 0) { failed += 1; if (!out.match(/^FAIL /m)) console.error("FAIL prod child exit " + r.status); }
}


function applyMutant(m) {
  const full = path.join(root, m.file);
  const src = fs.readFileSync(full, "utf8");
  if (src.indexOf(m.from) < 0) return "anchor missing: " + m.name;
  if (src.indexOf(m.from) !== src.lastIndexOf(m.from)) return "anchor not unique: " + m.name;
  fs.writeFileSync(full, src.split(m.from).join(m.to));
  return "";
}
function runChild(args) {
  return spawnSync(process.execPath, [__filename].concat(args), { cwd: root, encoding: "utf8", timeout: 600000, maxBuffer: 64 * 1024 * 1024, env: { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir(), TMPDIR: os.tmpdir() } });
}

async function main() {
  try {
    if (PROD_CHILD) { await behavior(); return; }
    if (BEHAVIOR || DROP) { await fullBehavior(); return; }
    await fullBehavior();
    if (failed) { console.error("check-card-face-server: behavior failed; not running mutants"); return; }
    const files = Array.from(new Set(MUTS.map((m) => m.file)));
    const snaps = {};
    files.forEach((f) => { snaps[f] = fs.readFileSync(path.join(root, f), "utf8"); });
    const restore = () => files.forEach((f) => fs.writeFileSync(path.join(root, f), snaps[f]));
    let caught = 0, exact = 0, drops = 0;
    try {
      MUTS.forEach(function (m) {
        restore();
        const why = applyMutant(m);
        if (why) { fail(why); return; }
        const r = runChild(["--behavior", "--report"]);
        const d = runChild(["--behavior", "--drop=" + m.groups.join(",")]);
        restore();
        const text = (r.stdout || "") + "\n" + (r.stderr || "");
        const got = Array.from(new Set(text.split("\n").filter((l) => l.indexOf("GROUPFAIL ") === 0).map((l) => l.slice(10).trim()))).sort().join(",");
        const want = m.groups.slice().sort().join(",");
        if (r.status) { caught += 1; pass("mutant caught: " + m.name + " [" + got + "]"); } else fail("mutant survived: " + m.name);
        if (r.status && got === want) exact += 1; else if (r.status) fail("mutant " + m.name + " caught by [" + got + "], declared [" + want + "]");
        if (!d.status) { drops += 1; pass("drop " + want + " lets " + m.name + " survive"); } else fail("drop " + want + " still catches " + m.name);
      });
    } finally { restore(); }
    pass("mutants: " + caught + "/" + MUTS.length + " caught, " + exact + " by exactly their groups, " + drops + " drop proofs");
    console.log("check-card-face-server: mutants " + caught + "/" + MUTS.length + " caught, " + drops + " drop proofs");
  } finally {
    try { fs.rmSync(tmpBase, { recursive: true, force: true }); } catch (e) {}
    if (failed) { console.error("check-card-face-server: " + failed + " failed"); process.exitCode = 1; }
  }
}

const J = "api/jobs.js", M = "api/_job-mask.js", K = "api/hook.js";
const HM = "    job = jobMask.maskFaces(job, seat.person, (seat.workspace && seat.workspace.people) || []);\n";
const MUTS = [
  { name: "helper reads an Only me face", groups: ["onlyMe", "shareCopy"], file: J, from: '  if (seat !== "owner" && stamp.share !== "helpers") return none();', to: "" },
  { name: "helper copy keeps scripts (raw text)", groups: ["scriptsOff"], file: J, from: "  const copy = jobMask.faceScriptsOff(text);", to: "  const copy = text;" },
  { name: "copy keeps <script> blocks", groups: ["scriptsOff", "shareCopy"], file: M, from: '    s = s.replace(/<\\s*script\\b[\\s\\S]*?(?:<\\s*\\/\\s*script[^>]*>|$)/gi, "");\n', to: "" },
  { name: "copy keeps on…= handlers", groups: ["scriptsOff", "shareCopy"], file: M, from: '    s = s.replace(FACE_ON, "$1data-off-$2$3");\n', to: "" },
  { name: "copy keeps javascript: URLs", groups: ["scriptsOff"], file: M, from: '    s = s.replace(FACE_SCHEME, "");\n', to: "" },
  { name: "copy skips entity decoding", groups: ["scriptsOff"], file: M, from: "    s = faceDecode(s);\n", to: "" },
  { name: "unguarded site: kill", groups: ["siteKill"], file: J, from: '      if (!body.confirm) return res.status(409).json({ ok: false, error: "Kill needs a second tap from the owner.", job });\n      if (!(await faceMerge(res, job, body, person, face))) return;', to: '      if (!body.confirm) return res.status(409).json({ ok: false, error: "Kill needs a second tap from the owner.", job });\n      mergeFields(job, body);' },
  { name: "unguarded site: qualify", groups: ["siteQualify"], file: J, from: '    if (action === "qualify") {\n      if (!(await faceMerge(res, job, body, person, face))) return;', to: '    if (action === "qualify") {\n      mergeFields(job, body);' },
  { name: "unguarded site: reply", groups: ["siteReply"], file: J, from: '      if (body.custom && typeof body.custom === "object" && !(await faceMerge(res, job, body, person, face))) return;', to: '      if (body.custom && typeof body.custom === "object") mergeFields(job, body);' },
  { name: "unguarded site: fill", groups: ["delFail", "delOrder", "delRemove", "delReplace", "hookInfo", "scriptsOff", "shareCopy", "siteFill"], file: J, from: '    if (action === "fill") {\n      if (!(await faceMerge(res, job, body, person, face))) return;', to: '    if (action === "fill") {\n      mergeFields(job, body);' },
  { name: "unguarded site: ship", groups: ["siteShip"], file: J, from: "A person taps Yes.\", never: ais.NEVER.slice(), job });\n      if (!(await faceMerge(res, job, body, person, face))) return;", to: "A person taps Yes.\", never: ais.NEVER.slice(), job });\n      if (!(await faceMerge(res, job, body, person, faceAsk(body, Object.assign({}, person, { role: \"owner\" }), job, workspace)))) return;" },
  { name: "helper acts as owner at qualify", groups: ["siteQualify"], file: J, from: '    if (action === "qualify") {\n      if (!(await faceMerge(res, job, body, person, face))) return;', to: '    if (action === "qualify") {\n      if (!(await faceMerge(res, job, body, person, faceAsk(body, Object.assign({}, person, { role: "owner" }), job, workspace)))) return;' },
  { name: "helper acts as owner at fill", groups: ["helperShare", "siteFill"], file: J, from: '    if (action === "fill") {\n      if (!(await faceMerge(res, job, body, person, face))) return;', to: '    if (action === "fill") {\n      if (!(await faceMerge(res, job, body, person, faceAsk(body, Object.assign({}, person, { role: "owner" }), job, workspace)))) return;' },
  { name: "helper acts as owner at reply", groups: ["siteReply"], file: J, from: '      if (!(await faceStage(res, job, person, face))) return;\n      const said', to: '      const face2 = faceAsk(body, Object.assign({}, person, { role: "owner" }), job, workspace);\n      if (!(await faceStage(res, job, person, face2))) return;\n      const said' },
  { name: "body sets faceStamp", groups: ["bodyStamp"], file: J, from: "      const lead = jobs[0];\n", to: "      const lead = jobs[0];\n      if (body.faceStamp) lead.faceStamp = body.faceStamp;\n" },
  { name: "hook sets faceStamp", groups: ["bodyStamp", "hookEvents"], file: "api/hook.js", from: "    job.log = [identity ? (\"Mail · \" + identity.address) : \"Captured from a hook\"];\n", to: "    job.log = [identity ? (\"Mail · \" + identity.address) : \"Captured from a hook\"];\n    if (body.faceStamp) job.faceStamp = body.faceStamp;\n" },
  { name: "size cap off by one", groups: ["sizeCap"], file: J, from: "  else if (jobMask.faceBytes(text) > jobMask.FACE_MAX)", to: "  else if (jobMask.faceBytes(text) >= jobMask.FACE_MAX)" },
  { name: "cap counts characters", groups: ["sizeBytes"], file: J, from: "  else if (jobMask.faceBytes(text) > jobMask.FACE_MAX)", to: "  else if (text.length > jobMask.FACE_MAX)" },
  { name: "cap counts sealed bytes", groups: ["sizeCap"], file: J, from: "  else if (jobMask.faceBytes(text) > jobMask.FACE_MAX)", to: "  else if (jobMask.faceBytes(require(\"./_lib\").blobSeal(JSON.stringify({ face: text }))) > jobMask.FACE_MAX)" },
  { name: "250 cap off by one", groups: ["deskCap"], file: J, from: "faceCount(workspace) >= jobMask.FACE_DESK_MAX", to: "faceCount(workspace) > jobMask.FACE_DESK_MAX" },
  { name: "250 cap removed", groups: ["deskCap"], file: J, from: "  if (ask.text && !had && faceCount(workspace) >= jobMask.FACE_DESK_MAX) return { error: [409, \"faces_full\"] };\n", to: "" },
  { name: "ref leaks to the owner", groups: ["hookStamp", "refLeak"], file: M, from: "  if (seat === \"owner\") return { n: stamp.n, h: stamp.h.slice(0, 16), run: true, share: stamp.share };", to: "  if (seat === \"owner\") return { n: stamp.n, h: stamp.h.slice(0, 16), run: true, share: stamp.share, ref: stamp.ref };" },
  { name: "ref leaks to a shared helper", groups: ["hookStamp", "onlyMe", "refLeak"], file: M, from: "  if (seat === \"helper\" && stamp.share === \"helpers\") return { n: stamp.n, h: stamp.h.slice(0, 16), run: false };", to: "  if (seat === \"helper\") return { n: stamp.n, h: stamp.h.slice(0, 16), run: false, ref: stamp.ref };" },
  { name: "faceStamp kept for non-owners", groups: ["hookEvents", "hookStamp", "onlyMe", "refLeak"], file: M, from: "    delete own().faceStamp;\n", to: "    own();\n    if (faceSeat(person) === \"owner\") delete out.faceStamp;\n" },
  { name: "queue read skips the face mask", groups: ["refLeak"], file: J, from: "  return jobMask.maskFaces(out, person, people);\n}", to: "  return out;\n}" },
  { name: "POST echo skips the face mask", groups: ["capOwner", "refLeak"], file: J, from: "    return sendJson(jobMask.maskFaces(jobMask.maskJobsResponse(body, person, shop && shop.people), person, people));", to: "    return sendJson(jobMask.maskJobsResponse(body, person, shop && shop.people));" },
  { name: "hash tamper accepted", groups: ["tamperH"], file: M, from: "if (n !== stamp.n || rec.n !== n || h !== stamp.h || rec.h !== h) return null;", to: "if (n !== stamp.n || rec.n !== n) return null;" },
  { name: "size tamper accepted", groups: ["tamperN"], file: M, from: "if (n !== stamp.n || rec.n !== n || h !== stamp.h || rec.h !== h) return null;", to: "if (h !== stamp.h || rec.h !== h) return null;" },
  { name: "seat tamper accepted", groups: ["tamperBy"], file: M, from: "  if (!faceOwnerSeat(people, stamp.by)) return false;\n", to: "" },
  { name: "ref tamper accepted", groups: ["tamperRef"], file: M, from: "if (!stamp || rec.job !== jobId || rec.by !== stamp.by || rec.path !== name || !name) return null;", to: "if (!stamp || rec.by !== stamp.by || !name) return null;" },
  { name: "old object kept on replace and remove", groups: ["delRemove", "delReplace"], file: J, from: "  await faceDropQuiet(gone);\n  return true;", to: "  return true;" },
  { name: "delete before save", groups: ["delOrder"], file: J, from: "  if (!gone) return true;\n  if (!(await save())) {", to: "  if (!gone) return true;\n  await faceDropQuiet(gone);\n  if (!(await save())) {" },
  { name: "delete failure restores the stamp", groups: ["delFail"], file: J, from: "async function faceDropQuiet(ref) {\n  try { await faceDelete(ref); return true; } catch (e) { return false; }\n}", to: "async function faceDropQuiet(ref) {\n  await faceDelete(ref);\n  return true;\n}" },
  { name: "stranger reads a face", groups: ["gate"], file: J, from: "  const session = queueSession(req);\n  if (!session) return none();\n  const found = deskSeat(queueReq(req, workspace), workspace);\n  if (!found || !found.workspace || found.workspace.slug !== workspace || !queueSeatOk(found, session)) return none();\n  const seat = jobMask.faceSeat(found.person);", to: "  const session = queueSession(req);\n  const found = deskSeat(queueReq(req, workspace), workspace);\n  const seat = session && found && found.person && queueSeatOk(found, session) ? jobMask.faceSeat(found.person) : \"owner\";" },
  { name: "PIN or desk code reads a face (no session gate)", groups: ["gate"], file: J, from: "  const session = queueSession(req);\n  if (!session) return none();\n  const found = deskSeat(queueReq(req, workspace), workspace);\n  if (!found || !found.workspace || found.workspace.slug !== workspace || !queueSeatOk(found, session)) return none();", to: "  const found = deskSeat(req, workspace);\n  if (!found || !found.workspace || found.workspace.slug !== workspace || !found.person) return none();" },
  { name: "desk-code session reads a face", groups: ["gate"], file: J, from: "  const session = queueSession(req);\n  if (!session) return none();\n  const found", to: "  const session = queueSession(req) || (require(\"./_lib\").sessionFromReq(req, { slide: false }) || {}).session;\n  if (!session) return none();\n  const found" },
  { name: "family counts as helper", groups: ["gate"], file: M, from: "  if (String(person.role || \"\").toLowerCase() === \"helper\") return \"helper\";", to: "  if (String(person.role || \"\").toLowerCase() !== \"owner\") return \"helper\";" },
  { name: "face read served as text/html", groups: ["ctype"], file: J, from: "  res.setHeader(\"Content-Type\", \"application/json; charset=utf-8\");\n  res.setHeader(\"X-Content-Type-Options\", \"nosniff\");", to: "  res.setHeader(\"Content-Type\", \"text/html; charset=utf-8\");\n  res.setHeader(\"X-Content-Type-Options\", \"nosniff\");" },
  { name: "nosniff dropped", groups: ["ctype", "gate"], file: J, from: "  res.setHeader(\"X-Content-Type-Options\", \"nosniff\");\n  res.setHeader(\"Cache-Control\", cache", to: "  res.setHeader(\"Cache-Control\", cache" },
  { name: "share defaults to helpers", groups: ["capOwner", "helperShare", "onlyMe"], file: J, from: "share: capFace.share === \"helpers\" ? \"helpers\" : \"\"", to: "share: capFace.share === \"\" ? \"\" : \"helpers\"" },
  { name: "stamp for a non-owner capture", groups: ["capOthers", "helperShare", "siteFill", "siteQualify", "siteReply", "siteShip"], file: J, from: "  if (jobMask.faceSeat(person) !== \"owner\") return { ignore: true };\n", to: "  if (!person) return { ignore: true };\n" },
  { name: "face text left in custom on capture", groups: ["bodyStamp", "capOthers", "capOwner", "siteFill", "siteKill", "siteQualify", "siteReply", "siteShip"], file: J, from: "      const capClean = faceBodyClean(body);", to: "      const capClean = body;" },
  { name: "refused face still writes", groups: ["deskCap", "sizeCap"], file: J, from: "      if (capFace.error) return faceRefuse(res, capFace.error[0], capFace.error[1]);", to: "      if (capFace.error) { mem.jobs.unshift({ id: \"job_refused\", workspace: workspace, title: \"x\" }); return faceRefuse(res, capFace.error[0], capFace.error[1]); }" },
  { name: "production object not sealed", groups: ["capOwner", "ctype", "gate", "prodSeal", "scriptsOff", "shareCopy", "tamperH"], file: J, from: "    const sealed = lib.blobSeal(rec);", to: "    const sealed = JSON.stringify({ aia: \"aia-blob-1\", plain: rec });" },
  { name: "production object as text/html", groups: ["prodSeal"], file: J, from: "{ contentType: \"application/json\", addRandomSuffix: false, allowOverwrite: false }", to: "{ contentType: \"text/html\", addRandomSuffix: false, allowOverwrite: false }" },
  { name: "unsealed production object accepted", groups: ["prodSeal"], file: J, from: "      if (!wrap || wrap.aia !== \"aia-blob-1\") return null;\n      raw = lib.blobOpen(raw);", to: "      raw = lib.blobOpen(raw);" },
  { name: "hook echo drops the face mask", groups: ["hookEvents", "hookInfo", "hookStamp"], file: K, from: HM, to: "    job = job;\n" },
  { name: "hook echo masks the owner seat only", groups: ["hookEvents", "hookInfo", "hookStamp"], file: K, from: HM, to: "    job = jobMask.faceSeat(seat.person) === \"owner\" ? jobMask.maskFaces(job, seat.person, (seat.workspace && seat.workspace.people) || []) : job;\n" },
  { name: "hook echo skips the helper seat", groups: ["hookEvents", "hookInfo", "hookStamp"], file: K, from: HM, to: "    job = jobMask.faceSeat(seat.person) === \"helper\" ? job : jobMask.maskFaces(job, seat.person, (seat.workspace && seat.workspace.people) || []);\n" },
  { name: "hook echo skips the family seat", groups: ["hookStamp"], file: K, from: HM, to: "    job = String(seat.person.role || \"\") === \"family\" ? job : jobMask.maskFaces(job, seat.person, (seat.workspace && seat.workspace.people) || []);\n" },
  { name: "hook echo masks the update event only", groups: ["hookEvents", "hookInfo", "hookStamp"], file: K, from: HM, to: "    job = event === \"update\" ? jobMask.maskFaces(job, seat.person, (seat.workspace && seat.workspace.people) || []) : job;\n" },
  { name: "hook echo blanks only the ref", groups: ["hookEvents", "hookInfo", "hookStamp"], file: K, from: HM, to: "    job = job.faceStamp ? Object.assign({}, job, { faceStamp: Object.assign({}, job.faceStamp, { ref: \"\" }) }) : job;\n" },
  { name: "hook echo gives the mask no people", groups: ["hookInfo"], file: K, from: HM, to: "    job = jobMask.maskFaces(job, seat.person, []);\n" },
  { name: "hook echo masks the stored row in place (hand, done, kill)", groups: ["hookInfo", "hookStored"], file: K, from: HM, to: "    const raw = job;\n    job = jobMask.maskFaces(job, seat.person, (seat.workspace && seat.workspace.people) || []);\n    if (event !== \"update\") delete raw.faceStamp;\n" },
  { name: "hook stranger answer carries the card", groups: ["hookStranger"], file: K, from: "  return res.status(code).json({ ok: true, id: job.id, status: job.status || \"\", event: event });", to: "  return res.status(code).json({ ok: true, id: job.id, status: job.status || \"\", event: event, job: job });" },
  { name: "off-production writes go to Blob", groups: ["capOwner"], file: J, from: "  if (lib.blobAllowed()) {\n    const sealed", to: "  if (true) {\n    const sealed" }
];
module.exports.__muts = MUTS;
if (require.main === module) main().catch((e) => { console.error("FAIL " + ((e && e.stack) || e)); process.exitCode = 1; });
