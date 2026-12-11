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
const { spawnSync, spawn } = require("child_process");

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
const HOST = "https://qz9kxfake7vm2np4.private.blob.vercel-storage.com/";
function nameOf(u) { return String(u || "").replace(/^https:\/\/[^/]+\//, ""); }
const origLoad = Module._load;
Module._load = function (request) {
  if (request === "@vercel/blob") {
    return {
      async put(key, body, opts) {
        blob.calls.push("put " + key);
        if (key === "aia/store.json") { blob.files[key] = String(body); return { url: HOST + key, pathname: key }; }
        blob.files[key] = String(body);
        if (key.indexOf("aia/faces/") === 0) faceWrites += 1;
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
// Every face object write, in either mode (file fallback or the Blob stand-in).
let faceWrites = 0;
const realWriteFileSync = fs.writeFileSync;
fs.writeFileSync = function (file) {
  if (String(file).indexOf("aia-faces") >= 0) faceWrites += 1;
  return realWriteFileSync.apply(this, arguments);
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

  // ---- Zero-padded character references, URL allow-list, prose ----
  // The check's own decoder: decimal or hex refs with any zero padding, with or
  // without ";", plus the named ones a browser maps to scheme characters.
  function browserDecode(t) {
    let out = String(t || "");
    for (let i = 0; i < 16; i++) {
      const next = out.replace(/&#(?:[xX]([0-9a-fA-F]+)|([0-9]+));?/g, (m, hx, dc) => {
        const cp = parseInt((hx || dc).replace(/^0+/, "") || "0", hx ? 16 : 10);
        return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "\ufffd";
      }).replace(/&(colon|tab|newline|sol|amp);?/gi, (m, n) => ({ colon: ":", tab: "\t", newline: "\n", sol: "/", amp: "&" })[n.toLowerCase()]);
      if (next === out) break;
      out = next;
    }
    return out;
  }
  const PAD = ["&#x000006A;avascript:alert(1)", "&#000000106;avascript:alert(1)", "&#0000000106;avascript:alert(1)", "&#x0000006a;avascript:alert(1)",
    "javascript&#x000003a;alert(1)", "javascript&#0000000058;alert(1)", "&#x00000076;bscript:msgbox(1)", "data&#x000003a;text/html,<b>x</b>",
    "java&#x0000009;script:alert(1)", "&#x6A&#x61vascript:alert(1)", "&#106&#97vascript:alert(1)"];
  const SCRIPTY = /(?:java|vb)[\s\x00-\x1f]*script[\s\x00-\x1f]*:|data[\s\x00-\x1f]*:[\s\x00-\x1f]*text\/html/i;
  let padOk = 0;
  PAD.forEach((c) => {
    const html = "<p>keep</p><a href=\"" + c + "\">x</a><button formaction=\"" + c + "\">b</button><form action=\"" + c + "\"></form><img src=\"" + c + "\"><div title=\"" + c + "\">t</div><p>" + c + "</p>";
    const out = mask.faceScriptsOff(html);
    const bad = out == null || SCRIPTY.test(browserDecode(out)) || /\s(?:href|formaction|action|src)=/i.test(out) || out.indexOf("<p>keep</p>") < 0;
    if (!bad) padOk += 1; else if (!DROPPED.entityPad) fail("padded reference got through: " + JSON.stringify(c) + " -> " + JSON.stringify(out), "entityPad");
  });
  check("entityPad", padOk === PAD.length, "zero-padded and unterminated references are decoded and dropped in href, formaction, action, src, other attributes and text (" + padOk + "/" + PAD.length + ")");
  const keepUrls = "<a href=\"https://ok.example/p?q=1#f\">a</a><a href=\"/rel/x\">b</a><a href=\"page.html\">c</a><a href=\"#top\">d</a><img src=\"https://ok.example/i.png\" srcset=\"s.png 1x, https://ok.example/s2.png 2x\">";
  const keptOut = mask.faceScriptsOff(keepUrls);
  check("urlAllow", keptOut === keepUrls, "https:, relative and # URLs are kept as written, got " + JSON.stringify(keptOut));
  const dropUrls = [["http", "<a href=\"http://evil.example/\">x</a>"], ["protocol-relative", "<a href=\"//evil.example/\">x</a>"], ["mailto", "<a href=\"mailto:a@b.c\">x</a>"],
    ["amp left", "<a href=\"x&amp;amp;y\">x</a>"], ["unknown ref", "<a href=\"x&bogus;y\">x</a>"], ["https no slashes", "<a href=\"https:evil\">x</a>"], ["srcset http", "<img srcset=\"a.png 1x, http://evil.example/b.png 2x\">"],
    ["xlink http", "<svg><a xlink:href=\"http://evil.example/\"><text>t</text></a></svg>"], ["poster ftp", "<video poster=\"ftp://evil.example/p.png\"></video>"], ["background http", "<table background=\"http://evil.example/b.png\"></table>"]];
  dropUrls.forEach(([label, h]) => {
    const out = mask.faceScriptsOff(h);
    check("urlAllow", typeof out === "string" && !/\s(?:href|xlink:href|srcset|poster|background)=/i.test(out), "a " + label + " URL attribute is dropped, got " + JSON.stringify(out));
  });
  // ---- Raw-text / RCDATA breakouts (Probe f75339cd) and a strict shape check ----
  // No HTML parser ships in this repo's deps, so the copy is held to a strict
  // shape: every "<" starts a well-formed tag, attribute names are plain, every
  // value is double-quoted with no raw < > ", no on… attribute, and raw-text
  // element bodies hold no "<".
  function strictProblems(out) {
    if (typeof out !== "string") return "no copy";
    const RAW = /^(style|title|textarea|xmp|noembed|noframes|noscript|script|iframe|plaintext)$/i;
    const TAG = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[a-zA-Z_][a-zA-Z0-9_:.-]*(?:="[^"<>]*")?)*)\s*(\/?)>/;
    let i = 0;
    while ((i = out.indexOf("<", i)) >= 0) {
      const m = TAG.exec(out.slice(i));
      if (!m) return "stray or malformed < at " + i;
      const names = (m[3].match(/\s+[^\s=]+/g) || []).map((x) => x.trim());
      if (names.some((n) => /^on/i.test(n))) return "on… attribute on <" + m[2] + ">";
      i += m[0].length;
      if (!m[1] && RAW.test(m[2])) {
        const end = out.toLowerCase().indexOf("</" + m[2].toLowerCase(), i);
        const body = out.slice(i, end < 0 ? out.length : end);
        if (body.indexOf("<") >= 0) return "< inside raw-text <" + m[2] + ">";
        i += body.length;
      }
    }
    return "";
  }
  const MXSS = [
    "<style><a title=\"</style><img src=x onerror=alert(1)>\"></a></style>",
    "<title><a title=\"</title><img src=x onerror=alert(1)>\"></a></title>",
    "<textarea><a title=\"</textarea><img src=x onerror=alert(1)>\"></a></textarea>",
    "<xmp><a title=\"</xmp><img src=x onerror=alert(1)>\"></a></xmp>",
    "<noembed><a title=\"</noembed><img src=x onerror=alert(1)>\"></a></noembed>",
    "<noframes><a title=\"</noframes><img src=x onerror=alert(1)>\"></a></noframes>",
    "<noscript><a title=\"</noscript><img src=x onerror=alert(1)>\"></a></noscript>",
    "<svg></p><style><a id=\"</style><img src=1 onerror=alert(1)>\">",
    "<p title=\"x<y>z\">value markup</p>", "<p>a < b and <!x> c</p>", "<a <img src=x>t</a>", "<b\"x title=1>t</b>", "<style>p{} <b>x</b></style>"
  ];
  MXSS.forEach((h) => {
    const out = mask.faceScriptsOff(h);
    const why = strictProblems(out);
    check("rawText", why === "", "copy of " + JSON.stringify(h) + " is strict-safe" + (why ? " (" + why + "): " + JSON.stringify(out) : ""));
  });
  // N03 / N04: &colon; and the capitalised &Tab; &NewLine; spell a scheme too.
  ["javascript&colon;alert(1)", "java&Tab;script:alert(1)", "java&NewLine;script:alert(1)", "javascript&COLON;alert(1)"].forEach((c) => {
    const out = mask.faceScriptsOff("<p>keep</p><p>" + c + "</p><div title=\"" + c + "\">t</div>");
    check("namedRefs", typeof out === "string" && !SCRIPTY.test(browserDecode(out)), "named reference " + JSON.stringify(c) + " is decoded and its scheme removed, got " + JSON.stringify(out));
  });
  // N05: decoding runs to a fixed point before the dirty check.
  check("fixedPoint", mask.faceScriptsOff("<p>&amp;#x6A;avascript:alert(1)</p>") === null && mask.faceDirty("<p>&amp;amp;#106;avascript:x</p>") === true, "a doubly encoded scheme fails closed (decoded to a fixed point)");
  // N15: the dirty check counts what the rebuild would change.
  check("dirtyTally", mask.faceDirty("<img src=x onerror=alert(1)>") === true && mask.faceDirty("<style>a<b</style>") === true && mask.faceDirty("<a href=\"http://evil.example/\">x</a>") === true && mask.faceDirty("<p class=\"t\">ok</p>") === false, "the dirty check flags on…, raw-text < and bad URLs, and passes clean markup");
  // N18: #anchors are kept, including ones with ":" in them.
  const anchors = "<a href=\"#top\">a</a><a href=\"#x:y\">b</a><a href=\"#\">c</a>";
  check("anchorKeep", mask.faceScriptsOff(anchors) === anchors, "#anchors are kept as written, got " + JSON.stringify(mask.faceScriptsOff(anchors)));
  // N20: references that would make markup stay references in text.
  const refsText = "<p>a &lt;img src=x onerror=alert(1)&gt; &amp; b &quot;c&quot;</p>";
  check("textRefs", mask.faceScriptsOff(refsText) === refsText, "&lt; &gt; &amp; &quot; in text stay as references, got " + JSON.stringify(mask.faceScriptsOff(refsText)));
  // Viewer seat (used by list rows and hook echoes): a password session with an open seat only.
  const vO = mask.faceViewerOf({ headers: O, query: {} }, SLUG), vH = mask.faceViewerOf({ headers: HL, query: {} }, SLUG);
  check("viewerSeat", vO && vO.person.id === owner.id && vH && vH.person.id === helper.id, "owner and helper password sessions are face viewers");
  check("viewerSeat", !mask.faceViewerOf({ headers: F, query: {} }, SLUG) && !mask.faceViewerOf({ headers: D, query: {} }, SLUG) && !mask.faceViewerOf({ headers: PINH, query: {} }, SLUG) && !mask.faceViewerOf({ headers: S, query: {} }, SLUG), "family, desk-code session, PIN and stranger are not face viewers");
  const vOP = mask.faceViewerOf({ headers: Object.assign({}, HL, { "x-pin": PIN }), query: {} }, SLUG);
  check("viewerSeat", vOP && vOP.person.id === helper.id, "a helper session with the owner's x-pin is still the helper");
  const PROSE = ["<p>once=twice</p>", "once=twice and onion=3, on=off", "<p title=\"a once=b\">x onx=1</p>"];
  PROSE.forEach((h) => {
    const out = mask.faceScriptsOff(h);
    check("prose", out === h, "prose stays as written: " + JSON.stringify(h) + " -> " + JSON.stringify(out));
  });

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
  const w251 = faceWrites;
  const c251 = await capture(O, { faceHtml: "<b>251st</b>" });
  check("deskCap", c251.statusCode === 409 && JSON.stringify(c251.body) === '{"ok":false,"error":"faces_full"}' && mem.jobs.length === n251 && faceObjects().join() === o251, "the 251st is refused 409 faces_full and writes nothing");
  check("deskCap", faceWrites === w251, "the 251st is refused before any object write (" + (faceWrites - w251) + " writes)");
  const repl = await call(jobs, "POST", O, { action: "fill", id: A.id, custom: { faceHtml: FACE + "<i>v2</i>" } });
  check("deskCap", repl.statusCode === 200, "replacing a face at the limit is allowed (it does not add one)");
  // Race: at 249, two owner captures (and two first-face fills) in flight at once.
  // Exactly one lands; the other is 409 faces_full and leaves no object behind.
  const deskFaces = () => mem.jobs.filter((j) => j && j.workspace === SLUG && j.faceStamp).length;
  async function together(bodies) {
    const realNow = Date.now;
    let tick = realNow() + 1000;
    Date.now = () => ++tick; // job ids are Date.now() based
    try { return await Promise.all(bodies.map((b) => call(jobs, "POST", O, b))); } finally { Date.now = realNow; }
  }
  const onePlant = mem.jobs.find((j) => j && /^job_plant_/.test(String(j.id)));
  mem.jobs = mem.jobs.filter((j) => j !== onePlant);
  const objsR = faceObjects().length;
  check("raceCap", deskFaces() === 249, "race starts at 249 faces, got " + deskFaces());
  const race = await together([{ action: "capture", title: "race a", custom: { faceHtml: "<b>race a</b>" } }, { action: "capture", title: "race b", custom: { faceHtml: "<b>race b</b>" } }]);
  const codes = race.map((r) => r.statusCode).sort().join("/");
  check("raceCap", codes === "201/409" && race.some((r) => JSON.stringify(r.body) === '{"ok":false,"error":"faces_full"}') && deskFaces() === 250, "two parallel captures at 249: " + codes + ", count " + deskFaces());
  check("raceCap", faceObjects().length === objsR + 1, "the refused racer leaves no face object (" + (faceObjects().length - objsR) + " new)");
  const raceWon = race.find((r) => r.statusCode === 201);
  if (raceWon) mem.jobs = mem.jobs.filter((j) => !(j && j.id === raceWon.body.job.id));
  const bare = [];
  for (const t of ["fill a", "fill b"]) {
    const r = await capture(O, {}, { title: t });
    bare.push(r.body && r.body.job && r.body.job.id);
  }
  const objsF = faceObjects().length;
  check("raceCap", deskFaces() === 249, "fill race starts at 249 faces, got " + deskFaces());
  const fills = await together(bare.map((id, i) => ({ action: "fill", id: id, custom: { faceHtml: "<b>fill " + i + "</b>" } })));
  const fcodes = fills.map((r) => r.statusCode).sort().join("/");
  check("raceCap", fcodes === "200/409" && deskFaces() === 250 && faceObjects().length === objsF + 1, "two parallel first-face fills at 249: " + fcodes + ", count " + deskFaces() + ", " + (faceObjects().length - objsF) + " new objects");
  mem.jobs = mem.jobs.filter((j) => !/^job_plant_/.test(String(j && j.id)));

  // ---- The 250 cap is per desk ----
  const OTHER = "face-other-desk";
  for (let i = 0; i < 250; i++) {
    mem.jobs.push({ id: "job_oplant_" + i, workspace: OTHER, title: "plant", status: "waiting", faceStamp: { by: owner.id, h: "b".repeat(64), n: 1, ref: "x", share: "", at: "" } });
  }
  const perDesk = await capture(O, { faceHtml: "<b>other desk full</b>" });
  check("deskPer", perDesk.statusCode === 201, "250 faces on another desk do not fill this one, got " + perDesk.statusCode);
  mem.jobs = mem.jobs.filter((j) => !/^job_oplant_/.test(String(j && j.id)));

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

  async function listRow(hdr, id) {
    const l = await call(jobs, "GET", hdr, undefined, {});
    return ((l.body && l.body.jobs) || []).find((j) => j && j.id === id) || null;
  }
  // ---- Probe fixes: share, face_none, &h, Cache-Control, orphan, object by/kind, ref pin, faceInfo ----
  const sc1 = await ownerCard("share bad");
  const scShare = sc1 && sc1.faceStamp && sc1.faceStamp.share;
  const badShare = await call(jobs, "POST", O, { action: "fill", id: sc1 && sc1.id, custom: { faceShare: "everyone" } });
  check("shareBad", badShare.statusCode === 400 && JSON.stringify(badShare.body) === '{"ok":false,"error":"face_bad"}' && stored(sc1.id).faceStamp.share === scShare, "a bad faceShare on fill is refused 400 face_bad and the share stays");
  const objsS = faceObjects().length;
  const badCap = await capture(O, { faceHtml: "<b>x</b>", faceShare: "all" });
  check("shareBad", badCap.statusCode === 400 && JSON.stringify(badCap.body) === '{"ok":false,"error":"face_bad"}' && faceObjects().length === objsS, "a bad faceShare on capture is refused 400 face_bad and writes nothing");

  const nf = await capture(O, {}, { title: "no face yet" });
  const nfId = nf.body && nf.body.job && nf.body.job.id;
  const none409 = await call(jobs, "POST", O, { action: "fill", id: nfId, custom: { faceShare: "helpers" } });
  check("faceNone", none409.statusCode === 409 && JSON.stringify(none409.body) === '{"ok":false,"error":"face_none"}' && !stored(nfId).faceStamp, "Show to helpers on a card with no face is 409 face_none");

  const cc = await ownerCard("cache");
  const hRight = cc.faceStamp.h.slice(0, 16);
  const hBad = hRight === "0".repeat(16) ? "1".repeat(16) : "0".repeat(16);
  const wrongH = await readFace(O, cc.id, { h: hBad });
  check("hWrong", wrongH.statusCode === 404 && JSON.stringify(wrongH.body) === '{"ok":false,"error":"not_found"}' && wrongH.headers["Cache-Control"] === "private, no-store", "a wrong &h= is a plain 404 and is not cached");
  const rightH = await readFace(O, cc.id, { h: hRight });
  const noH = await readFace(O, cc.id);
  check("cachePriv", rightH.statusCode === 200 && rightH.headers["Cache-Control"] === "private, max-age=3600", "a matching &h= is cached private only, got " + rightH.headers["Cache-Control"]);
  check("cachePriv", noH.statusCode === 200 && noH.headers["Cache-Control"] === "private, no-store", "no &h= is private, no-store, got " + noH.headers["Cache-Control"]);

  const oc2 = await ownerCard("orphan");
  const ocRef = oc2.faceStamp.ref;
  const objsO = faceObjects().join();
  ctl.saveFail = true;
  const ocFail = await call(jobs, "POST", O, { action: "fill", id: oc2.id, custom: { faceHtml: "<b>orphan v2</b>" } });
  ctl.saveFail = false;
  check("orphanSave", ocFail.statusCode === 503 && stored(oc2.id).faceStamp.ref === ocRef && faceObjects().join() === objsO, "a refused save on replace keeps the old stamp and leaves no new object");

  // The stored object must name this seat and be a face object.
  function objName(ref) { return PROD_CHILD ? nameOf(ref) : ref.split("/").pop(); }
  function objGet(ref) {
    const n = objName(ref);
    const raw = PROD_CHILD ? lib.blobOpen(blob.files[n]) : fs.readFileSync(path.join(FACE_DIR, n), "utf8");
    return JSON.parse(raw);
  }
  function objPut(ref, rec) {
    const n = objName(ref);
    if (PROD_CHILD) blob.files[n] = lib.blobSeal(JSON.stringify(rec));
    else fs.writeFileSync(path.join(FACE_DIR, n), JSON.stringify(rec));
  }
  const tc = await ownerCard("tamper object");
  let rec0 = null;
  try { rec0 = objGet(tc.faceStamp.ref); } catch (e) { rec0 = null; }
  if (!rec0 || rec0.aia !== "aia-face-1") {
    check("objBy", false, "the face object opens as aia-face-1 before tampering");
    check("objKind", false, "the face object opens as aia-face-1 before tampering");
  } else {
    objPut(tc.faceStamp.ref, Object.assign({}, rec0, { by: helper.id }));
    const byRead = await readFace(O, tc.id);
    objPut(tc.faceStamp.ref, Object.assign({}, rec0, { aia: "aia-face-0" }));
    const kindRead = await readFace(O, tc.id);
    objPut(tc.faceStamp.ref, rec0);
    const backRead = await readFace(O, tc.id);
    check("objBy", byRead.statusCode === 404 && backRead.statusCode === 200, "an object whose by is another seat fails closed");
    check("objKind", kindRead.statusCode === 404 && backRead.statusCode === 200, "an object that is not aia-face-1 fails closed");
  }

  if (PROD_CHILD) {
    const pr = await ownerCard("ref pin");
    const goodRef = pr.faceStamp.ref;
    const goodName = nameOf(goodRef);
    check("refPin", mask.facePathOf(goodRef) === goodName, "our own store's ref resolves");
    const badRefs = [["http", goodRef.replace(/^https:/, "http:")], ["query", goodRef + "?x=1"], ["hash", goodRef + "#x"], ["port", goodRef.replace(".com/", ".com:8443/")]];
    badRefs.forEach(([label, r]) => check("refShape", mask.facePathOf(r) === "", "a " + label + " ref is refused"));
    const otherStore = goodRef.replace("://qz9kxfake7vm2np4.", "://otherstore.");
    const foreign = "https://evil.example.com/" + goodName;
    check("refPin", mask.facePathOf(otherStore) === "" && mask.facePathOf(foreign) === "", "a ref on another Blob store or host is refused");
    const prRow = stored(pr.id);
    for (const [label, r] of badRefs.concat([["other store", otherStore], ["foreign host", foreign]])) {
      prRow.faceStamp.ref = r;
      const rr = await readFace(O, pr.id);
      const row = await listRow(O, pr.id);
      prRow.faceStamp.ref = goodRef;
      check(label === "other store" || label === "foreign host" ? "refPin" : "refShape", rr.statusCode === 404 && row && !row.faceInfo, "a stamp with a " + label + " ref reads 404 and shows no faceInfo");
    }
  }

  // A helper row's faceInfo matches what ?face= serves that helper.
  const ic = await ownerCard("info match");
  await call(jobs, "POST", O, { action: "fill", id: ic.id, custom: { faceShare: "helpers" } });
  const icRow = await listRow(HL, ic.id);
  const icRead = await readFace(HL, ic.id);
  check("infoMatch", icRow && icRow.faceInfo && icRead.statusCode === 200 && icRow.faceInfo.h === icRead.body.h && icRow.faceInfo.run === false && icRead.body.run === false, "a shared helper row's faceInfo matches the copy ?face= serves");
  const ownerSeat = mem.workspaces.find((w) => w && w.slug === SLUG).people.find((x) => x.id === owner.id);
  const oldStatus = ownerSeat.status;
  ownerSeat.status = "removed";
  const icRowGone = await listRow(HL, ic.id);
  const icReadGone = await readFace(HL, ic.id);
  ownerSeat.status = oldStatus;
  check("infoMatch", icRowGone && !icRowGone.faceInfo && icReadGone.statusCode === 404, "a stamp whose owner seat is closed shows no faceInfo and ?face= is 404");
  const icStored = stored(ic.id);
  icStored.faceStamp.share = "everyone";
  const icRowKind = await listRow(HL, ic.id);
  const icRowKindO = await listRow(O, ic.id);
  const icReadKind = await readFace(HL, ic.id);
  icStored.faceStamp.share = "helpers";
  check("infoMatch", icRowKind && !icRowKind.faceInfo && icRowKindO && !icRowKindO.faceInfo && icReadKind.statusCode === 404, "a stamp with a bad share shows no faceInfo and ?face= is 404");

  // Every seat: a list row carries faceInfo exactly when ?face= serves that seat, with the same h and run.
  const smOnly = await ownerCard("seat match only me");
  const smSeats = [["owner", O], ["helper", HL], ["family", F], ["desk-code session", D], ["PIN header", PINH], ["owner + own x-pin", Object.assign({}, O, { "x-pin": PIN })], ["helper + owner x-pin", Object.assign({}, HL, { "x-pin": PIN })], ["stranger", S]];
  for (const [cardLabel, card] of [["Only me", smOnly], ["Shared", ic]]) {
    for (const [seatLabel, hdr] of smSeats) {
      const row = await listRow(hdr, card.id);
      const rf = await readFace(hdr, card.id);
      const info = row && row.faceInfo ? row.faceInfo : null;
      const ok = rf.statusCode === 200 ? !!info && info.h === rf.body.h && info.run === rf.body.run : rf.statusCode === 404 && !info;
      check("seatMatch", !!card && ok, cardLabel + " card, " + seatLabel + ": row faceInfo " + JSON.stringify(info) + " matches ?face= " + rf.statusCode);
    }
  }

  // ---- hook.js echo (push 2): answer() masks faces like GET /api/jobs ----
  // A seated caller of POST /api/hook gets the card back. It must carry no
  // faceStamp (ref, seat id, hash, share) for any seat, and faceInfo must be
  // the same shape the jobs list gives that seat. A stranger gets no card.
  const HSEATS = [["owner", O], ["helper", HL], ["family", F], ["desk-code owner", D], ["PIN header", PINH]];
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
  // faceStore on /api/health and /api/status: "ok" when this production instance
  // knows its own Blob store (same rule as _job-mask faceStoreLabel), else "missing".
  // Existence only: no store id, host or token fragment in the body.
  {
    const HEALTH_KEYS = ["ok", "faceStore", "product", "engine", "store", "files", "pipes", "automation", "accounts", "domain", "rev", "revShort", "dns", "internet", "mail", "wallet", "aiaTld"];
    const STATUS_KEYS = ["ok", "faceStore", "workspace", "label", "status", "answered", "answeredPipes", "note", "pipes", "connections", "inbound", "internet", "mail", "wallet", "aiaTld", "automation", "honesty"];
    // In its own process: health's domain lookups never count as this check's outbound calls.
    function getHealth(url) {
      const src = "const h=require(" + JSON.stringify(path.join(root, "api/health")) + ");const r={statusCode:200,headers:{},setHeader(k,v){this.headers[String(k).toLowerCase()]=v;return this},getHeader(k){return this.headers[String(k).toLowerCase()]},getHeaders(){return this.headers},hasHeader(k){return String(k).toLowerCase() in this.headers},removeHeader(k){delete this.headers[String(k).toLowerCase()]},appendHeader(k,v){k=String(k).toLowerCase();this.headers[k]=k in this.headers?[].concat(this.headers[k],v):v;return this},writeHead(c,a,b){this.statusCode=c;const o=(a&&typeof a==='object')?a:b;if(Array.isArray(o)){for(let i=0;i<o.length;i+=2)this.setHeader(o[i],o[i+1])}else if(o&&typeof o==='object'){Object.keys(o).forEach((k)=>this.setHeader(k,o[k]))}return this},status(c){this.statusCode=c;return this},json(b){this.body=b;return this},send(b){this.body=b;return this},end(b){if(b!==undefined){this.raw=b}return this}};"
        + "(async()=>{const u=" + JSON.stringify(url) + ";await h({method:'GET',headers:{},query:u.indexOf('status')>=0?{view:'status'}:{},url:u},r);process.stdout.write(JSON.stringify({statusCode:r.statusCode,body:r.body===undefined?r.raw:r.body,headers:r.headers}));process.exit(0)})().catch(e=>{process.stdout.write(JSON.stringify({statusCode:0,error:String(e)}));process.exit(0)});";
      const env = { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir(), TMPDIR: os.tmpdir(), AIA_STORE_PATH: process.env.AIA_STORE_PATH, AIA_UPLOAD_DIR: process.env.AIA_UPLOAD_DIR, AIA_TLD_PROBE: "0" };
      if (PROD_CHILD) {
        env.VERCEL_ENV = "production";
        env.AIA_CHECK_PARENT = String(process.pid);
        ["BLOB_READ_WRITE_TOKEN", "BLOB_STORE_ID"].forEach(function (k) { if (process.env[k]) env[k] = process.env[k]; });
      }
      const c = spawnSync(process.execPath, ["-e", src], { cwd: root, env: env, encoding: "utf8", timeout: 60000 });
      try { return JSON.parse(c.stdout); } catch (e) { return { statusCode: 0, body: null }; }
    }
    const hRes = getHealth("/api/health");
    const sRes = getHealth("/api/status");
    const want = PROD_CHILD ? "ok" : "missing";
    const hb = hRes.body || {}, sb = sRes.body || {};
    check("faceStore", hRes.statusCode === 200 && hb.faceStore === want, "/api/health faceStore is " + want + (PROD_CHILD ? " (production, store configured)" : " (off production)") + ", got " + JSON.stringify(hb.faceStore));
    check("faceStore", sRes.statusCode === 200 && sb.faceStore === want, "/api/status faceStore is " + want + ", got " + JSON.stringify(sb.faceStore));
    const hk = Object.keys(hb), sk = Object.keys(sb);
    check("faceStore", JSON.stringify(hk) === JSON.stringify(HEALTH_KEYS), "/api/health keys are the old ones plus faceStore, in order: " + JSON.stringify(hk));
    check("faceStore", JSON.stringify(sk) === JSON.stringify(STATUS_KEYS), "/api/status keys are the old ones plus faceStore, in order: " + JSON.stringify(sk));
    const text = JSON.stringify(hb) + JSON.stringify(sb);
    // faceStore itself must be exactly "ok" or "missing" (a leak appended there fails);
    // the rest of each body must not carry the store id, its label, the token or a store host.
    const secrets = [];
    [hb.faceStore, sb.faceStore].forEach(function (v) { if (v !== "ok" && v !== "missing") secrets.push("faceStore value"); });
    const strip = function (b) { const c = Object.assign({}, b || {}); delete c.faceStore; return JSON.stringify(c); };
    // Scan the rest of each body AND every captured response header (names and
    // values) for the whole store values and for ANY 4+ character piece
    // (case-insensitive) of the store id/label, the token's store-id part, the
    // token's secret tail, or the store's Blob host.
    const hdrText = function (r) { const h = (r && r.headers) || {}; return Object.keys(h).map(function (k) { return k + ": " + (typeof h[k] === "string" ? h[k] : JSON.stringify(h[k])); }).join("\n"); };
    const low = (strip(hb) + "\n" + strip(sb) + "\n" + hdrText(hRes) + "\n" + hdrText(sRes)).toLowerCase();
    const tok = String(process.env.BLOB_READ_WRITE_TOKEN || ""), sid = String(process.env.BLOB_STORE_ID || "");
    const tokParts = /^vercel_blob_rw_/.test(tok) ? tok.split("_") : [];
    const tokId = tokParts.length > 3 ? tokParts[3] : "";
    const tokTail = tokParts.length > 4 ? tokParts.slice(4).join("_") : "";
    const label = (sid || tokId).toLowerCase().replace(/^store_/, "");
    [tok, sid, label].forEach(function (v) { if (v && v.length >= 4 && low.indexOf(v.toLowerCase()) >= 0) secrets.push("store value"); });
    if (/[a-z0-9-]+\.blob\.vercel-storage\.com/i.test(low) || /blob\.vercel-storage\.com/i.test(low)) secrets.push("store host");
    // 4-character windows: any longer piece contains one of them.
    const wins = function (v) { v = String(v || "").toLowerCase(); const o = []; for (let i = 0; i + 4 <= v.length; i++) o.push(v.slice(i, i + 4)); return o; };
    const pieces = [];
    [sid.replace(/^store_/, ""), label, tokId, tokId.replace(/^store_/, ""), tokTail].forEach(function (v) { wins(v).forEach(function (w) { pieces.push([w, "store id/token piece"]); }); });
    if (label) ["blob", "public", "private"].forEach(function (kind) {
      wins(label + "." + kind + ".blob.vercel-storage.com").forEach(function (w) {
        // Windows made only of the generic host suffix (".com", "stor", ...) are not a leak by themselves.
        if (/^[a-z0-9.-]*$/.test(w) && ".public.private.blob.vercel-storage.com".indexOf(w) >= 0) return;
        pieces.push([w, "store host piece"]);
      });
    });
    pieces.forEach(function (p) { if (low.indexOf(p[0]) >= 0 && secrets.indexOf(p[1] + " " + JSON.stringify(p[0])) < 0) secrets.push(p[1] + " " + JSON.stringify(p[0])); });
    check("faceStore", secrets.length === 0, "faceStore is exactly ok/missing and no store id, host or token (or any 4+ character piece of them) shows in the health/status bodies or headers" + (secrets.length ? " (" + secrets.join(", ") + ")" : ""));
  }

  const foreign = outbound.filter((u) => !/blob\.vercel-storage\.com|vercel\.com\/api\/blob/.test(u));
  check("noFetch", foreign.length === 0, "no outbound fetch beyond the Blob stand-in, got " + JSON.stringify(foreign.slice(0, 3)));
}

function runProdChild(args) {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), "aia-face-prod-"));
  const env = { PATH: process.env.PATH, HOME: t, TMPDIR: os.tmpdir(), VERCEL_ENV: "production", BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_Qz9KxFake7Vm2Np4_Wj8HtFake3Yc6Rf5", AIA_CHECK_PARENT: String(process.pid) };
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


// Mutants run in parallel worker processes. Each worker gets its own sandbox:
// api/ and scripts/ are hard-linked from this tree (so nothing here is written),
// and the files mutants touch are private copies (unlink + write, never through
// the hard link). Every mutant still runs the whole behavior in both modes, once
// with --report (which groups failed) and once with --drop=<its groups>.
const MUT_FILES = ["api/jobs.js", "api/_job-mask.js", "api/hook.js", "api/health.js"];
function poolSize() {
  let n = 1;
  try { n = os.availableParallelism ? os.availableParallelism() : os.cpus().length; } catch (e) { n = 1; }
  return Math.max(1, Math.min(6, n));
}
function linkTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  fs.readdirSync(src).forEach(function (name) {
    const s = path.join(src, name), d = path.join(dst, name);
    const st = fs.lstatSync(s);
    if (st.isDirectory()) linkTree(s, d);
    else if (st.isFile()) { try { fs.linkSync(s, d); } catch (e) { fs.copyFileSync(s, d); } }
  });
}
function makeSandbox(dir, orig) {
  // The whole tree except .git and node_modules: api/ lazily requires root files
  // (../aia-register-abi, ../packs/*.json) on some health/status paths.
  fs.readdirSync(root).forEach(function (name) {
    if (name === ".git" || name === "node_modules") return;
    const s = path.join(root, name), d = path.join(dir, name);
    const st = fs.lstatSync(s);
    if (st.isDirectory()) linkTree(s, d);
    else if (st.isFile()) { try { fs.linkSync(s, d); } catch (e) { fs.copyFileSync(s, d); } }
  });
  MUT_FILES.forEach(function (f) {
    const p = path.join(dir, f);
    try { fs.unlinkSync(p); } catch (e) {}
    fs.writeFileSync(p, orig[f]);
  });
}
function setMutant(dir, orig, m) {
  MUT_FILES.forEach(function (f) { fs.writeFileSync(path.join(dir, f), orig[f]); });
  if (!m) return "";
  const src = orig[m.file].toString("utf8");
  if (src.indexOf(m.from) < 0) return "anchor missing: " + m.name;
  if (src.indexOf(m.from) !== src.lastIndexOf(m.from)) return "anchor not unique: " + m.name;
  fs.writeFileSync(path.join(dir, m.file), src.split(m.from).join(m.to));
  return "";
}
function runIn(dir, args) {
  return new Promise(function (resolve) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aia-face-mut-"));
    const child = spawn(process.execPath, [path.join(dir, "scripts", path.basename(__filename))].concat(args), {
      cwd: dir, env: { PATH: process.env.PATH, HOME: tmp, TMPDIR: tmp }
    });
    let out = "", err = "";
    child.stdout.on("data", function (d) { out += d; });
    child.stderr.on("data", function (d) { err += d; });
    const timer = setTimeout(function () { try { child.kill("SIGKILL"); } catch (e) {} }, 600000);
    child.on("error", function (e) { clearTimeout(timer); fs.rmSync(tmp, { recursive: true, force: true }); resolve({ status: 1, stdout: out, stderr: err + String(e) }); });
    child.on("close", function (code, signal) {
      clearTimeout(timer);
      fs.rmSync(tmp, { recursive: true, force: true });
      resolve({ status: code === null ? (signal ? 1 : 0) : code, stdout: out, stderr: err });
    });
  });
}
function groupsOf(text) {
  return Array.from(new Set(text.split("\n").filter((l) => l.indexOf("GROUPFAIL ") === 0).map((l) => l.slice(10).trim()))).sort().join(",");
}
async function runMutants() {
  const orig = {};
  MUT_FILES.forEach(function (f) { orig[f] = fs.readFileSync(path.join(root, f)); });
  const files = Array.from(new Set(MUTS.map((m) => m.file)));
  files.forEach(function (f) { if (MUT_FILES.indexOf(f) < 0) orig[f] = fs.readFileSync(path.join(root, f)); });
  const missing = files.filter(function (f) { return MUT_FILES.indexOf(f) < 0; });
  if (missing.length) { fail("mutant file not sandboxed: " + missing.join(", ")); return; }
  // Sandboxes sit next to the tree so hard links work (tmpBase may be on another device).
  const base = fs.mkdtempSync(path.join(tmpBase, "mut-"));
  const K = Math.min(poolSize(), MUTS.length * 2);
  const boxes = [];
  for (let i = 0; i < K; i++) { const d = path.join(base, "sb" + i); makeSandbox(d, orig); boxes.push(d); }
  const results = MUTS.map(function () { return {}; });
  const jobs = [];
  MUTS.forEach(function (m, i) { jobs.push([i, "r"]); jobs.push([i, "d"]); });
  let next = 0;
  async function worker(d) {
    while (next < jobs.length) {
      const job = jobs[next++];
      const i = job[0], m = MUTS[i];
      const why = setMutant(d, orig, m);
      if (why) { results[i].why = why; continue; }
      if (job[1] === "r") results[i].r = await runIn(d, ["--behavior", "--report"]);
      else results[i].d = await runIn(d, ["--behavior", "--drop=" + m.groups.join(",")]);
    }
  }
  try { await Promise.all(boxes.map(worker)); } finally { fs.rmSync(base, { recursive: true, force: true }); }
  let caught = 0, exact = 0, drops = 0;
  MUTS.forEach(function (m, i) {
    const x = results[i];
    if (x.why) { fail(x.why); return; }
    const want = m.groups.slice().sort().join(",");
    const got = groupsOf(((x.r && x.r.stdout) || "") + "\n" + ((x.r && x.r.stderr) || ""));
    if (x.r && x.r.status) { caught += 1; pass("mutant caught: " + m.name + " [" + got + "]"); } else fail("mutant survived: " + m.name);
    if (x.r && x.r.status && got === want) exact += 1; else if (x.r && x.r.status) fail("mutant " + m.name + " caught by [" + got + "], declared [" + want + "]");
    if (x.d && !x.d.status) { drops += 1; pass("drop " + want + " lets " + m.name + " survive"); } else fail("drop " + want + " still catches " + m.name);
  });
  pass("mutants: " + caught + "/" + MUTS.length + " caught, " + exact + " by exactly their groups, " + drops + " drop proofs");
  console.log("check-card-face-server: mutants " + caught + "/" + MUTS.length + " caught, " + drops + " drop proofs");
}

async function main() {
  try {
    if (PROD_CHILD) { await behavior(); return; }
    if (BEHAVIOR || DROP) { await fullBehavior(); return; }
    await fullBehavior();
    if (failed) { console.error("check-card-face-server: behavior failed; not running mutants"); return; }
    await runMutants();
  } finally {
    try { fs.rmSync(tmpBase, { recursive: true, force: true }); } catch (e) {}
    if (failed) { console.error("check-card-face-server: " + failed + " failed"); process.exitCode = 1; }
  }
}

const J = "api/jobs.js", M = "api/_job-mask.js", K = "api/hook.js", HE = "api/health.js";
const HM = "    job = jobMask.maskFaces(job, seat.person, (seat.workspace && seat.workspace.people) || []);\n";
const MUTS = [
  { name: "helper reads an Only me face", groups: ["onlyMe",  "seatMatch",  "shareCopy"], file: J, from: '  if (seat !== "owner" && stamp.share !== "helpers") return none();', to: "" },
  { name: "helper copy keeps scripts (raw text)", groups: ["scriptsOff"], file: J, from: "  const copy = jobMask.faceScriptsOff(text);", to: "  const copy = text;" },
  { name: "copy keeps <script> blocks", groups: ["scriptsOff", "shareCopy"], file: M, from: '    s = s.replace(/<\\s*script\\b[\\s\\S]*?(?:<\\s*\\/\\s*script[^>]*>|$)/gi, "");\n', to: "" },
  { name: "copy keeps on…= handlers", groups: ["dirtyTally",  "rawText",  "scriptsOff"], file: M, from: "    if (/^on/.test(lower)) { bad.n += 1; return m; }\n", to: "" },
  { name: "copy keeps javascript: URLs", groups: ["entityPad",  "namedRefs",  "scriptsOff"], file: M, from: '    s = s.replace(FACE_SCHEME, "");\n', to: "" },
  { name: "copy skips entity decoding", groups: ["entityPad",  "namedRefs"], file: M, from: "    s = faceDecode(s);\n", to: "" },
  { name: "unguarded site: kill", groups: ["siteKill"], file: J, from: '      if (!body.confirm) return res.status(409).json({ ok: false, error: "Kill needs a second tap from the owner.", job });\n      if (!(await faceMerge(res, job, body, person, face))) return;', to: '      if (!body.confirm) return res.status(409).json({ ok: false, error: "Kill needs a second tap from the owner.", job });\n      mergeFields(job, body);' },
  { name: "unguarded site: qualify", groups: ["siteQualify"], file: J, from: '    if (action === "qualify") {\n      if (!(await faceMerge(res, job, body, person, face))) return;', to: '    if (action === "qualify") {\n      mergeFields(job, body);' },
  { name: "unguarded site: reply", groups: ["siteReply"], file: J, from: '      if (body.custom && typeof body.custom === "object" && !(await faceMerge(res, job, body, person, face))) return;', to: '      if (body.custom && typeof body.custom === "object") mergeFields(job, body);' },
  { name: "unguarded site: fill", groups: ["delFail", "delOrder", "delRemove", "delReplace", "hookInfo", "infoMatch", "orphanSave", "raceCap", "scriptsOff", "shareCopy", "siteFill"], file: J, from: '    if (action === "fill") {\n      if (!(await faceMerge(res, job, body, person, face))) return;', to: '    if (action === "fill") {\n      mergeFields(job, body);' },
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
  { name: "ref leaks to a shared helper", groups: ["hookStamp",  "onlyMe",  "refLeak",  "seatMatch"], file: M, from: "  if (seat === \"helper\" && stamp.share === \"helpers\") return { n: stamp.n, h: stamp.h.slice(0, 16), run: false };", to: "  if (seat === \"helper\") return { n: stamp.n, h: stamp.h.slice(0, 16), run: false, ref: stamp.ref };" },
  { name: "faceStamp kept for non-owners", groups: ["hookEvents", "hookStamp", "onlyMe", "refLeak"], file: M, from: "    delete own().faceStamp;\n", to: "    own();\n    if (faceSeat(person) === \"owner\") delete out.faceStamp;\n" },
  { name: "queue read skips the face mask", groups: ["refLeak"], file: J, from: "  return jobMask.maskFaces(out, person, people);\n}", to: "  return out;\n}" },
  { name: "POST echo skips the face mask", groups: ["capOwner",  "hookInfo",  "refLeak",  "seatMatch"], file: J, from: "    return sendJson(jobMask.maskFaces(jobMask.maskJobsResponse(body, person, shop && shop.people), viewer ? viewer.person : null, people));", to: "    return sendJson(jobMask.maskJobsResponse(body, person, shop && shop.people));" },
  { name: "hash tamper accepted", groups: ["tamperH"], file: M, from: "if (n !== stamp.n || rec.n !== n || h !== stamp.h || rec.h !== h) return null;", to: "if (n !== stamp.n || rec.n !== n) return null;" },
  { name: "size tamper accepted", groups: ["tamperN"], file: M, from: "if (n !== stamp.n || rec.n !== n || h !== stamp.h || rec.h !== h) return null;", to: "if (h !== stamp.h || rec.h !== h) return null;" },
  { name: "seat tamper accepted", groups: ["infoMatch", "tamperBy"], file: M, from: "  if (!faceOwnerSeat(people, stamp.by)) return false;\n", to: "" },
  { name: "ref tamper accepted", groups: ["tamperRef"], file: M, from: "if (!stamp || rec.job !== jobId || rec.by !== stamp.by || rec.path !== name || !name) return null;", to: "if (!stamp || rec.by !== stamp.by || !name) return null;" },
  { name: "old object kept on replace and remove", groups: ["delRemove", "delReplace"], file: J, from: "  await faceDropQuiet(gone);\n  return true;", to: "  return true;" },
  { name: "delete before save", groups: ["delOrder", "orphanSave"], file: J, from: "  if (!gone) return true;\n  if (!(await save())) {", to: "  if (!gone) return true;\n  await faceDropQuiet(gone);\n  if (!(await save())) {" },
  { name: "delete failure restores the stamp", groups: ["delFail"], file: J, from: "async function faceDropQuiet(ref) {\n  try { await faceDelete(ref); return true; } catch (e) { return false; }\n}", to: "async function faceDropQuiet(ref) {\n  await faceDelete(ref);\n  return true;\n}" },
  { name: "stranger reads a face", groups: ["gate",  "seatMatch"], file: J, from: "  const found = jobMask.faceViewerOf(req, workspace);\n  if (!found) return none();\n  const seat = jobMask.faceSeat(found.person);", to: "  const found = jobMask.faceViewerOf(req, workspace) || { person: null, workspace: (mem.workspaces || []).find((w) => w && w.slug === workspace) };\n  const seat = found.person ? jobMask.faceSeat(found.person) : \"owner\";" },
  { name: "PIN or desk code reads a face (no session gate)", groups: ["gate",  "seatMatch"], file: J, from: "  const found = jobMask.faceViewerOf(req, workspace);\n  if (!found) return none();", to: "  const found = deskSeat(req, workspace);\n  if (!found || !found.workspace || found.workspace.slug !== workspace || !found.person) return none();" },
  { name: "desk-code session reads a face", groups: ["gate",  "viewerSeat"], file: M, from: "  const session = lib.queueSession(req);\n", to: "  const session = lib.queueSession(req) || (lib.sessionFromReq(req, { slide: false }) || {}).session;\n" },
  { name: "family counts as helper", groups: ["gate",  "viewerSeat"], file: M, from: "  if (String(person.role || \"\").toLowerCase() === \"helper\") return \"helper\";", to: "  if (String(person.role || \"\").toLowerCase() !== \"owner\") return \"helper\";" },
  { name: "face read served as text/html", groups: ["ctype"], file: J, from: "  res.setHeader(\"Content-Type\", \"application/json; charset=utf-8\");\n  res.setHeader(\"X-Content-Type-Options\", \"nosniff\");", to: "  res.setHeader(\"Content-Type\", \"text/html; charset=utf-8\");\n  res.setHeader(\"X-Content-Type-Options\", \"nosniff\");" },
  { name: "nosniff dropped", groups: ["ctype", "gate"], file: J, from: "  res.setHeader(\"X-Content-Type-Options\", \"nosniff\");\n  res.setHeader(\"Cache-Control\", cache", to: "  res.setHeader(\"Cache-Control\", cache" },
  { name: "share defaults to helpers", groups: ["capOwner", "helperShare", "onlyMe"], file: J, from: "share: capFace.share === \"helpers\" ? \"helpers\" : \"\"", to: "share: capFace.share === \"\" ? \"\" : \"helpers\"" },
  { name: "stamp for a non-owner capture", groups: ["capOthers", "helperShare", "siteFill", "siteQualify", "siteReply", "siteShip"], file: J, from: "  if (jobMask.faceSeat(person) !== \"owner\") return { ignore: true };\n", to: "  if (!person) return { ignore: true };\n" },
  { name: "face text left in custom on capture", groups: ["bodyStamp", "capOthers", "capOwner", "siteFill", "siteKill", "siteQualify", "siteReply", "siteShip"], file: J, from: "      const capClean = faceBodyClean(body);", to: "      const capClean = body;" },
  { name: "refused face still writes", groups: ["deskCap", "sizeCap"], file: J, from: "      if (capFace.error) return faceRefuse(res, capFace.error[0], capFace.error[1]);", to: "      if (capFace.error) { mem.jobs.unshift({ id: \"job_refused\", workspace: workspace, title: \"x\" }); return faceRefuse(res, capFace.error[0], capFace.error[1]); }" },
  { name: "production object not sealed", groups: ["cachePriv",  "capOwner",  "ctype",  "gate",  "infoMatch",  "objBy",  "objKind",  "prodSeal",  "scriptsOff",  "seatMatch",  "shareCopy",  "tamperH"], file: J, from: "    const sealed = lib.blobSeal(rec);", to: "    const sealed = JSON.stringify({ aia: \"aia-blob-1\", plain: rec });" },
  { name: "production object as text/html", groups: ["prodSeal"], file: J, from: "{ contentType: \"application/json\", addRandomSuffix: false, allowOverwrite: false }", to: "{ contentType: \"text/html\", addRandomSuffix: false, allowOverwrite: false }" },
  { name: "unsealed production object accepted", groups: ["prodSeal"], file: J, from: "      if (!wrap || wrap.aia !== \"aia-blob-1\") return null;\n      raw = lib.blobOpen(raw);", to: "      raw = lib.blobOpen(raw);" },
  { name: "hook echo drops the face mask", groups: ["hookEvents", "hookInfo", "hookStamp"], file: K, from: HM, to: "    job = job;\n" },
  { name: "hook echo masks the owner seat only", groups: ["hookEvents", "hookInfo", "hookStamp"], file: K, from: HM, to: "    job = jobMask.faceSeat(seat.person) === \"owner\" ? jobMask.maskFaces(job, seat.person, (seat.workspace && seat.workspace.people) || []) : job;\n" },
  { name: "hook echo skips the helper seat", groups: ["hookEvents", "hookInfo", "hookStamp"], file: K, from: HM, to: "    job = jobMask.faceSeat(seat.person) === \"helper\" ? job : jobMask.maskFaces(job, seat.person, (seat.workspace && seat.workspace.people) || []);\n" },
  { name: "hook echo skips seats that are not viewers", groups: ["hookStamp"], file: K, from: "    job = jobMask.maskFaces(job, seat.person, (seat.workspace && seat.workspace.people) || []);\n", to: "    job = seat.person ? jobMask.maskFaces(job, seat.person, (seat.workspace && seat.workspace.people) || []) : job;\n" },
  { name: "hook echo masks the update event only", groups: ["hookEvents", "hookInfo", "hookStamp"], file: K, from: HM, to: "    job = event === \"update\" ? jobMask.maskFaces(job, seat.person, (seat.workspace && seat.workspace.people) || []) : job;\n" },
  { name: "hook echo blanks only the ref", groups: ["hookEvents", "hookInfo", "hookStamp"], file: K, from: HM, to: "    job = job.faceStamp ? Object.assign({}, job, { faceStamp: Object.assign({}, job.faceStamp, { ref: \"\" }) }) : job;\n" },
  { name: "hook echo gives the mask no people", groups: ["hookInfo"], file: K, from: HM, to: "    job = jobMask.maskFaces(job, seat.person, []);\n" },
  { name: "hook echo masks the stored row in place (hand, done, kill)", groups: ["hookInfo", "hookStored"], file: K, from: HM, to: "    const raw = job;\n    job = jobMask.maskFaces(job, seat.person, (seat.workspace && seat.workspace.people) || []);\n    if (event !== \"update\") delete raw.faceStamp;\n" },
  { name: "hook stranger answer carries the card", groups: ["hookStranger"], file: K, from: "  return res.status(code).json({ ok: true, id: job.id, status: job.status || \"\", event: event });", to: "  return res.status(code).json({ ok: true, id: job.id, status: job.status || \"\", event: event, job: job });" },
  { name: "padded references not decoded", groups: ["entityPad"], file: M, from: "const digits = (hex || dec).replace(/^0+/, \"\") || \"0\";", to: "const digits = (hex || dec).length > 7 ? \"110000000\" : ((hex || dec).replace(/^0+/, \"\") || \"0\");" },
  { name: "references need a semicolon", groups: ["entityPad"], file: M, from: "/&#(?:[xX]([0-9a-fA-F]+)|([0-9]+));?/g, function (m, hex, dec)", to: "/&#(?:[xX]([0-9a-fA-F]+)|([0-9]+));/g, function (m, hex, dec)" },
  { name: "URL attributes allow any scheme", groups: ["dirtyTally",  "entityPad",  "urlAllow"], file: M, from: "  return colon === head.length - 1 && head.slice(0, colon).toLowerCase() === \"https\";", to: "  return true;" },
  { name: "URL keeps & after decoding", groups: ["urlAllow"], file: M, from: "function faceUrlOk(raw) {\n  const d = faceDecodeAll(raw);\n  if (d.indexOf(\"&\") >= 0) return false;\n", to: "function faceUrlOk(raw) {\n  const d = faceDecodeAll(raw);\n" },
  { name: "formaction not a URL attribute", groups: ["entityPad"], file: M, from: "action: 1, formaction: 1, ", to: "action: 1, " },
  { name: "protocol-relative URL allowed", groups: ["urlAllow"], file: M, from: "  if (/^[\\/\\\\]{2}/.test(t)) return false;\n", to: "" },
  { name: "prose handlers renamed", groups: ["prose",  "textRefs"], file: M, from: "    s = faceTagsOff(s);\n", to: "    s = faceTagsOff(s);\n    s = s.replace(/([\\s\"'\\/`])on([a-z]+)([\\s\\x00-\\x1f]*=)/gi, \"$1data-off-$2$3\");\n" },
  { name: "capture race not re-counted", groups: ["raceCap"], file: J, from: "        if (!faceRoom(null, workspace)) {\n", to: "        if (false) {\n" },
  { name: "fill race not re-counted", groups: ["raceCap"], file: J, from: "  if (ask && ask.staged && !faceRoom(job, job.workspace)) {\n", to: "  if (false) {\n" },
  { name: "race loser keeps its object", groups: ["raceCap"], file: J, from: "          await faceDropQuiet(capFace.staged.ref);\n", to: "" },
  { name: "P10 http/query/hash/port refs", groups: ["refShape"], file: M, from: "if (u.protocol !== \"https:\" || u.username || u.password || u.port || u.search || u.hash) return \"\";", to: "if (u.username || u.password) return \"\";" },
  { name: "P11 any Blob store host", groups: ["refPin"], file: M, from: " || u.hostname.split(\".\")[0] !== faceStoreLabel()) return \"\";", to: ") return \"\";" },
  { name: "P23 object by unchecked", groups: ["objBy"], file: M, from: "  if (!stamp || rec.job !== jobId || rec.by !== stamp.by || rec.path !== name || !name) return null;", to: "  if (!stamp || rec.job !== jobId || rec.path !== name || !name) return null;" },
  { name: "P26 object kind unchecked", groups: ["objKind"], file: M, from: "if (!rec || typeof rec !== \"object\" || Array.isArray(rec) || rec.aia !== \"aia-face-1\") return null;", to: "if (!rec || typeof rec !== \"object\" || Array.isArray(rec)) return null;" },
  { name: "P36 cap counted across desks", groups: ["deskPer"], file: J, from: "  return (mem.jobs || []).filter((j) => j && j.workspace === workspace && j.faceStamp).length;", to: "  return (mem.jobs || []).filter((j) => j && j.faceStamp).length;" },
  { name: "P42 bad faceShare accepted", groups: ["shareBad"], file: J, from: "    if (c.faceShare !== \"\" && c.faceShare !== \"helpers\") return { error: [400, \"face_bad\"] };\n", to: "" },
  { name: "P43 face_none silent", groups: ["faceNone"], file: J, from: "    if (job) return { error: [409, \"face_none\"] };", to: "    if (job) return { none: true };" },
  { name: "P48 wrong &h served", groups: ["hWrong"], file: J, from: "  if (want && want !== h) return none();\n", to: "" },
  { name: "P52 public cache", groups: ["cachePriv"], file: J, from: "res.setHeader(\"Cache-Control\", cache ? \"private, max-age=3600\" : \"private, no-store\");", to: "res.setHeader(\"Cache-Control\", cache ? \"public, max-age=3600\" : \"private, no-store\");" },
  { name: "P55 new object orphaned on a failed save", groups: ["orphanSave"], file: J, from: "    if (ask.staged) await faceDropQuiet(ask.staged.ref);\n", to: "" },
  { name: "faceInfo without the stamp check", groups: ["infoMatch", "refPin", "refShape"], file: M, from: "  if (!faceStampOk(stamp, people)) return null;\n  const seat = faceSeat(person);", to: "  const seat = faceSeat(person);" },
  { name: "raw-text bodies parsed as tags", groups: ["rawText"], file: M, from: "    if (FACE_RAW[lower] && m[3] === \">\") {", to: "    if (false) {" },
  { name: "raw-text body keeps <", groups: ["dirtyTally",  "rawText"], file: M, from: "      const clean = body.replace(/</g, \"\");", to: "      const clean = body;" },
  { name: "attribute values not escaped", groups: ["entityPad",  "rawText",  "scriptsOff"], file: M, from: ".replace(/\"/g, \"&quot;\").replace(/</g, \"&lt;\").replace(/>/g, \"&gt;\") + \"\\\"\"", to: ".replace(/\"/g, \"&quot;\") + \"\\\"\"" },
  { name: "stray < kept raw", groups: ["rawText"], file: M, from: "      out += \"&lt;\";\n", to: "      out += \"<\";\n" },
  { name: "attribute names unchecked", groups: ["rawText"], file: M, from: "    if (!FACE_ATTR_NAME.test(name)) { bad.n += 1; return m; }\n", to: "" },
  { name: "tag names unchecked", groups: ["rawText"], file: M, from: "    if (!FACE_TAG_NAME.test(name)) { tally.n += 1; continue; }\n", to: "" },
  { name: "N03 &colon; not known", groups: ["namedRefs"], file: M, from: "const FACE_NAMED = { colon: \":\", ", to: "const FACE_NAMED = { " },
  { name: "N04 named refs case-sensitive", groups: ["namedRefs"], file: M, from: "const ch = FACE_NAMED[name.toLowerCase()];", to: "const ch = FACE_NAMED[name];" },
  { name: "N05 single decode pass", groups: ["fixedPoint"], file: M, from: "for (let i = 0; i < 16; i++) {\n    const next = faceRefs(out, keep);", to: "for (let i = 0; i < 1; i++) {\n    const next = faceRefs(out, keep);" },
  { name: "N15 dirty tally dropped", groups: ["dirtyTally"], file: M, from: "    || faceTagsBad(s)\n", to: "\n" },
  { name: "N18 #anchors refused", groups: ["anchorKeep",  "urlAllow"], file: M, from: "  if (t === \"\" || t.charAt(0) === \"#\") return true;", to: "  if (t === \"\") return true;\n  if (t.charAt(0) === \"#\") return false;" },
  { name: "N20 every ref in text decoded", groups: ["fixedPoint",  "textRefs"], file: M, from: "function faceDecode(s) {\n  return faceFixed(s, function (ch) { return /^[A-Za-z0-9:\\/\\t\\n\\r ]$/.test(ch); });", to: "function faceDecode(s) {\n  return faceFixed(s, function (ch) { return true; });" },
  { name: "viewer is plain deskSeat (no session gate, x-pin kept, no seat match)", groups: ["gate",  "viewerSeat"], file: M, from: "  const session = lib.queueSession(req);\n  if (!session) return null;\n  const headers = Object.assign({}, (req && req.headers) || {});\n  delete headers[\"x-pin\"];\n  headers[\"x-workspace\"] = workspace;\n  const query = Object.assign({}, (req && req.query) || {});\n  query.workspace = workspace;\n  const found = lib.deskSeat({ headers: headers, query: query, method: \"GET\" }, workspace);\n  const person = found && found.person;\n  const ws = found && found.workspace;\n  if (!person || !ws || ws.slug !== workspace) return null;\n  if (person.status === \"pending\" || person.status === \"denied\") return null;\n  const mine = (person.accountId && person.accountId === session.accountId) || (ws.slug === session.workspace && person.id && person.id === session.personId);\n  if (!mine || !faceSeat(person)) return null;", to: "  const found = lib.deskSeat(req, workspace);\n  const person = found && found.person;\n  const ws = found && found.workspace;\n  if (!person || !ws || ws.slug !== workspace || !faceSeat(person)) return null;" },
  { name: "viewer accepts any seat kind", groups: ["viewerSeat"], file: M, from: "  if (!mine || !faceSeat(person)) return null;", to: "  if (!mine) return null;" },
  { name: "list rows by the deskSeat person", groups: ["hookInfo",  "seatMatch"], file: J, from: "viewer ? viewer.person : null, people));", to: "person, people));" },
  { name: "hook echo by the deskSeat person", groups: ["hookInfo"], file: K, from: "    const seat = jobMask.faceViewerOf(req, workspace) || { person: null, workspace: deskSeat(req, workspace).workspace };\n", to: "    const seat = deskSeat(req, workspace);\n" },
  { name: "maskFaces keeps faceInfo with no viewer", groups: ["hookInfo",  "seatMatch"], file: M, from: "  } else if (!person && hasOwn(node, \"faceInfo\")) {\n    delete own().faceInfo;\n  }\n", to: "  }\n" },
  { name: "health faceStore leaks part of the store id", groups: ["faceStore"], file: HE, from: "  return /^[a-z0-9-]+$/.test(id) ? \"ok\" : \"missing\";\n", to: "  return /^[a-z0-9-]+$/.test(id) ? \"ok:\" + id.slice(0, 4) : \"missing\";\n" },
  { name: "health faceStore always ok", groups: ["faceStore"], file: HE, from: "  return /^[a-z0-9-]+$/.test(id) ? \"ok\" : \"missing\";\n", to: "  return \"ok\";\n" },
  { name: "health drops an existing key (dns)", groups: ["faceStore"], file: HE, from: "    dns: \"pointed\",\n", to: "" },
  { name: "health product carries the last 6 token characters", groups: ["faceStore"], file: HE, from: "    product: \"Automate It Away\",\n", to: "    product: \"Automate It Away\" + String(require(\"./_lib\").blobToken()).slice(-6),\n" },
  { name: "health product carries the first 4 store id characters", groups: ["faceStore"], file: HE, from: "    product: \"Automate It Away\",\n", to: "    product: \"Automate It Away \" + String(require(\"./_lib\").blobStoreId() || String(require(\"./_lib\").blobToken()).split(\"_\")[3] || \"\").replace(/^store_/, \"\").slice(0, 4),\n" },
  { name: "health sends a token fragment in a response header", groups: ["faceStore"], file: HE, from: "  res.status(200).json({\n    ok: true,\n    faceStore: faceStoreFlag(),\n    product:", to: "  res.setHeader(\"x-face\", String(require(\"./_lib\").blobToken()).slice(-8));\n  res.status(200).json({\n    ok: true,\n    faceStore: faceStoreFlag(),\n    product:" },
  { name: "off-production writes go to Blob", groups: ["capOwner"], file: J, from: "  if (lib.blobAllowed()) {\n    const sealed", to: "  if (true) {\n    const sealed" }
];
module.exports.__muts = MUTS;
if (require.main === module) main().catch((e) => { console.error("FAIL " + ((e && e.stack) || e)); process.exitCode = 1; });
