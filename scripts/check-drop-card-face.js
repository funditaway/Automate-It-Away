#!/usr/bin/env node
require("./_env-guard");
// Custom look on the Create drop (drop-custom.js).
// Only the desk owner sees the box. Only me is the default. The counter and the
// refusal say 1 MB. A face is one card. Preview uses the same frame rules as the Queue.
// Usage: node scripts/check-drop-card-face.js
//        node scripts/check-drop-card-face.js --mutants
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const MUTANTS = process.argv.indexOf("--mutants") >= 0;
let failed = 0;
let passed = 0;
function fail(msg) { failed += 1; console.error("FAIL " + msg); }
function ok(cond, msg) { if (cond) { passed += 1; console.log("ok  " + msg); } else fail(msg); }

function el(tag) {
  const node = {
    tagName: String(tag || "div").toUpperCase(), className: "", hidden: false, value: "", text: "",
    attrs: {}, children: [], parentNode: null, style: {}, listeners: {}, _order: [], _srcdoc: ""
  };
  Object.defineProperty(node, "id", { get: () => node.attrs.id || "", set: (v) => { node.attrs.id = String(v); } });
  Object.defineProperty(node, "srcdoc", {
    get: () => node._srcdoc,
    set: (v) => { node._order.push("srcdoc"); node._srcdoc = String(v); }
  });
  node.classList = {
    add(name) {
      const parts = String(node.className || "").split(/\s+/).filter(Boolean);
      if (parts.indexOf(name) < 0) parts.push(name);
      node.className = parts.join(" ");
    },
    remove(name) { node.className = String(node.className || "").split(/\s+/).filter((p) => p && p !== name).join(" "); },
    toggle(name, on) { if (on) this.add(name); else this.remove(name); },
    contains(name) { return String(node.className || "").split(/\s+/).indexOf(name) >= 0; }
  };
  node.setAttribute = (k, v) => { node._order.push("set:" + k); node.attrs[k] = String(v); };
  node.getAttribute = (k) => (Object.prototype.hasOwnProperty.call(node.attrs, k) ? node.attrs[k] : null);
  node.appendChild = (c) => {
    if (c && c.parentNode && c.parentNode.removeChild) c.parentNode.removeChild(c);
    if (c) { c.parentNode = node; if (c.tagName === "IFRAME") c._order.push("append"); }
    node.children.push(c);
    return c;
  };
  node.removeChild = (c) => {
    const i = node.children.indexOf(c);
    if (i >= 0) node.children.splice(i, 1);
    if (c) c.parentNode = null;
    return c;
  };
  node.addEventListener = (ev, fn) => { (node.listeners[ev] = node.listeners[ev] || []).push(fn); };
  Object.defineProperty(node, "textContent", {
    get: () => (node.children.length ? node.children.map((c) => c.textContent || "").join("") : node.text),
    set: (v) => { node.text = v == null ? "" : String(v); node.children.splice(0, node.children.length); }
  });
  Object.defineProperty(node, "innerHTML", { get: () => "", set: () => {} });
  return node;
}
function walk(node, fn) { if (!node || !node.tagName) return; fn(node); (node.children || []).forEach((c) => walk(c, fn)); }
function byId(root, id) { let f = null; walk(root, (n) => { if (!f && n.id === id) f = n; }); return f; }

function boot(src, role) {
  const sent = [];
  const head = el("head");
  const body = el("body");
  const pane = el("div");
  pane.id = "pane-custom";
  body.appendChild(pane);
  const document = {
    readyState: "complete", head, body,
    createElement: (tag) => el(tag),
    getElementById: (id) => byId(body, id) || byId(head, id),
    addEventListener() {}
  };
  const store = { aia_ws: "north", aia_session: "sess" };
  if (role) store.aia_role = role;
  const realFetch = (url, init) => {
    sent.push({ url: String(url), method: String((init && init.method) || "GET").toUpperCase(), body: init && init.body ? String(init.body) : "" });
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true, error: init && init._error }) });
  };
  const sandbox = {
    document, URL, URLSearchParams, JSON, Object, Array, String, Number, Promise, Math, Date,
    encodeURIComponent, decodeURIComponent, console, TextEncoder,
    setTimeout: (fn) => { fn(); return 1; },
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; }
    },
    fetch: realFetch,
    addEventListener() {}
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: "drop-custom.js", timeout: 2000 });
  return { document, sandbox, sent, store, pane };
}

function find(root, pred) {
  const out = [];
  walk(root, (n) => { if (pred(n)) out.push(n); });
  return out;
}

async function behavior(src, queueSrc) {
  const qRun = (queueSrc.match(/var FACE_RUN_CSP = "([^"]+)"/) || [])[1];
  const dRun = (src.match(/var FACE_RUN_CSP = "([^"]+)"/) || [])[1];
  const qOff = (queueSrc.match(/var FACE_OFF_CSP = "([^"]+)"/) || [])[1];
  const dOff = (src.match(/var FACE_OFF_CSP = "([^"]+)"/) || [])[1];
  const qSand = (queueSrc.match(/var FACE_RUN_SANDBOX = "([^"]+)"/) || [])[1];
  const dSand = (src.match(/var FACE_RUN_SANDBOX = "([^"]+)"/) || [])[1];
  ok(qRun && qRun === dRun && qOff === dOff && qSand === dSand, "[frame] Queue and Drop use the same frame rules");

  const helper = boot(src, "helper");
  ok(!helper.document.getElementById("custom-face-box"), "[gate] a helper does not see Custom look");
  const stranger = boot(src, "");
  ok(!stranger.document.getElementById("custom-face-box"), "[gate] a visitor with no role does not see Custom look");
  const secret = el("textarea");
  secret.id = "custom-face-html";
  secret.value = "<p>Secret look</p>";
  helper.document.body.appendChild(secret);
  const hiddenItem = { kind: "task", title: "T", notes: "n", custom: {} };
  helper.sandbox.AIADropCustom.stamp(hiddenItem);
  ok(!hiddenItem.custom.faceHtml && !hiddenItem.custom.faceShare, "[gate] a helper's drop does not attach a look");

  const page = boot(src, "owner");
  const box = page.document.getElementById("custom-face-box");
  ok(!!box, "[gate] the owner sees Custom look");
  const texts = find(box, (n) => !n.children.length && n.text).map((n) => n.text);
  ok(texts.indexOf("Custom look") >= 0, "[words] Custom look");
  ok(texts.indexOf("Paste your own look for this card. It shows on the card only. It can't tap Yes, Stop, or Kill.") >= 0, "[words] the paste line");
  ok(texts.indexOf("Preview") >= 0 && texts.indexOf("Only me") >= 0 && texts.indexOf("Show to helpers") >= 0, "[words] Preview and the share choice");
  ok((page.document.getElementById("custom-face-count").textContent || "") === "0 KB of 1 MB", "[size] counter starts at 0 KB of 1 MB");
  const only = find(box, (n) => n.getAttribute && n.getAttribute("data-face-pick") === "me")[0];
  const shown = find(box, (n) => n.getAttribute && n.getAttribute("data-face-pick") === "helpers")[0];
  ok(only && only.getAttribute("aria-pressed") === "true" && shown && shown.getAttribute("aria-pressed") === "false", "[share] Only me is selected");

  const ta = page.document.getElementById("custom-face-html");
  ta.value = "Hello";
  (ta.listeners.input || []).forEach((fn) => fn());
  ok(page.document.getElementById("custom-face-count").textContent === "1 KB of 1 MB", "[size] a short look counts as 1 KB of 1 MB");
  ok(page.document.getElementById("custom-face-big").hidden === true, "[size] a short look is not refused");

  const frozenQueue = JSON.stringify([{ h: "abcdef01", at: 1 }]);
  page.store.aia_face_guard = frozenQueue;
  const preview = page.document.getElementById("custom-face-preview");
  (preview.listeners.click || []).forEach((fn) => fn());
  const fr = find(page.document.getElementById("custom-face-slot"), (n) => n.tagName === "IFRAME")[0];
  const sandAt = fr ? fr._order.lastIndexOf("set:sandbox") : -1;
  const srcAt = fr ? fr._order.indexOf("srcdoc") : -1;
  const appAt = fr ? fr._order.indexOf("append") : -1;
  ok(fr && fr.getAttribute("sandbox") === "allow-scripts" && fr.getAttribute("csp") === dRun && fr.getAttribute("allow") === "" && fr.getAttribute("referrerpolicy") === "no-referrer", "[preview] the frame matches the Queue");
  ok(fr && sandAt >= 0 && sandAt < srcAt && srcAt < appAt && fr._srcdoc.indexOf("<meta http-equiv=\"Content-Security-Policy\"") === 0 && fr._srcdoc.indexOf("Hello") > 0, "[preview] sandbox, then the policy, then the look");
  ok(fr && fr.style.position !== "fixed" && !/position\s*:\s*fixed/i.test((page.document.getElementById("drop-custom-css") || {}).textContent || ""), "[preview] the look does not cover the page");
  const loads = (fr && fr.listeners && fr.listeners.load) || [];
  ok(loads.length === 1, "[preview] the look watches its own loads");
  loads[0]();
  ok(find(page.document.getElementById("custom-face-slot"), (n) => n.tagName === "IFRAME").length === 1, "[preview] the first paint stays");
  loads[0]();
  ok(find(page.document.getElementById("custom-face-slot"), (n) => n.tagName === "IFRAME").length === 0 && page.document.getElementById("custom-face-slot").textContent === "Face stopped.", "[preview] a second load stops the look");
  let note = null;
  try { note = JSON.parse(page.store.aia_face_preview_guard || "null"); } catch (e) { note = { bad: true }; }
  ok(note && /^[0-9a-f]{8}$/.test(note.h) && Object.keys(note).sort().join(",") === "at,h" && JSON.stringify(note).indexOf("Hello") < 0, "[note] preview keeps a short code only");
  ok(page.store.aia_face_guard === frozenQueue, "[note] preview does not clear a frozen Queue face");
  ok(Object.keys(page.store).every((k) => String(page.store[k]).indexOf("Hello") < 0), "[note] preview stores no look text");

  ta.value = "a".repeat(30000);
  (ta.listeners.input || []).forEach((fn) => fn());
  ok(page.document.getElementById("custom-face-big").hidden === true, "[size] 30000 bytes is still under 1 MB");
  ta.value = "b".repeat(1048576);
  (ta.listeners.input || []).forEach((fn) => fn());
  ok(page.document.getElementById("custom-face-big").hidden === true && page.document.getElementById("custom-face-count").textContent === "1024 KB of 1 MB", "[size] 1048576 bytes is the full 1 MB");
  ta.value = "c".repeat(1048577);
  (ta.listeners.input || []).forEach((fn) => fn());
  ok(page.document.getElementById("custom-face-big").textContent === "That's too big. Keep it under 1 MB.", "[size] one byte over is refused");
  const overSent = page.sent.length;
  const overRes = await page.sandbox.fetch("/api/jobs", { method: "POST", body: JSON.stringify({ action: "capture", title: "t", notes: "n", kind: "task", custom: {} }) });
  const overBody = await overRes.json();
  ok(page.sent.length === overSent && overBody.error === "That's too big. Keep it under 1 MB.", "[size] 1048577 bytes is refused before it is sent");
  ta.value = "a".repeat(1048576);
  (ta.listeners.input || []).forEach((fn) => fn());
  const fullSent = page.sent.length;
  await page.sandbox.fetch("/api/jobs", { method: "POST", body: JSON.stringify({ action: "capture", title: "t", notes: "n", kind: "task", custom: {} }) });
  ok(page.sent.length === fullSent + 1, "[size] 1048576 bytes is sent");
  let fullBody = {};
  try { fullBody = JSON.parse(page.sent[page.sent.length - 1].body); } catch (e) { fullBody = {}; }
  ok(fullBody.custom && fullBody.custom.faceHtml && fullBody.custom.faceHtml.length === 1048576, "[size] the full look is attached");
  const wide = "é".repeat(524289);
  ok(wide.length < 1048576 && Buffer.byteLength(wide, "utf8") > 1048576, "[size] the wide sample is over a megabyte of bytes and under a megabyte of characters");
  ta.value = wide;
  (ta.listeners.input || []).forEach((fn) => fn());
  const wideSent = page.sent.length;
  const wideRes = await page.sandbox.fetch("/api/jobs", { method: "POST", body: JSON.stringify({ action: "capture", title: "t", notes: "n", kind: "task", custom: {} }) });
  const wideBody = await wideRes.json();
  ok(page.sent.length === wideSent && wideBody.error === "That's too big. Keep it under 1 MB.", "[size] a look over 1048576 bytes is refused");

  ta.value = "<p>Hi</p>";
  (ta.listeners.input || []).forEach((fn) => fn());
  const item = { kind: "list", title: "Groceries", notes: "milk\neggs\nbread", custom: {} };
  page.sandbox.AIADropCustom.stamp(item);
  ok(item.kind === "task" && item.notes === "milk / eggs / bread" && item.custom.faceHtml === "<p>Hi</p>" && item.custom.faceShare === "" && item.custom.cardType, "[stamp] one card, Only me, the look is attached (" + item.kind + " / " + item.notes + ")");
  const empty = { kind: "task", title: "Door", notes: "", custom: {} };
  page.sandbox.AIADropCustom.stamp(empty);
  ok(empty.notes === "Door" && empty.custom.faceHtml === "<p>Hi</p>", "[stamp] an empty note uses the title");
  (shown.listeners.click || []).forEach((fn) => fn());
  const shared = { kind: "task", title: "Door", notes: "x", custom: {} };
  page.sandbox.AIADropCustom.stamp(shared);
  ok(shared.custom.faceShare === "helpers" && shown.getAttribute("aria-pressed") === "true", "[share] Show to helpers is a choice");

  ta.value = "z";
  const huge = JSON.stringify({ action: "capture", title: "t", notes: "n".repeat(4000000), kind: "task", custom: {} });
  const before = page.sent.length;
  const refused = await page.sandbox.fetch("/api/jobs", { method: "POST", body: huge });
  const refusedBody = await refused.json();
  ok(page.sent.length === before && refusedBody.error === "That's too big. Keep it under 1 MB.", "[size] a request over 4 MB is refused before it is sent");

  const errFetch = (url, init) => Promise.resolve({
    ok: false, status: 409,
    json: () => Promise.resolve({ ok: false, error: "faces_full" })
  });
  page.sandbox.fetch = (function (real) {
    return function (url, init) {
      const method = String((init && init.method) || "GET").toUpperCase();
      if (method === "POST") return real(url, init);
      return errFetch(url, init);
    };
  })(page.sandbox.fetch);
  // The wrap already replaced fetch. Call the wrapped fetch with a small capture and a stubbed inner that returns faces_full.
  // Rebuild a page whose inner fetch returns faces_full.
  const full = boot(src, "owner");
  const saved = full.sandbox.fetch;
  // boot already wrapped fetch around the original. Replace by re-running is hard.
  // Instead, the wrapped fetch calls the original. Swap the original by patching sent responses:
  full.sandbox.fetch = saved;
  const inner = full.sent;
  // Rebind: call wrapped fetch; the original pushes to sent and returns ok.
  // Patch by replacing window fetch's closed-over real is impossible.
  // Do a direct map check by posting through a fresh boot whose real fetch returns faces_full.
  void inner;
  const mapped = bootMapped(src);
  const ta2 = mapped.document.getElementById("custom-face-html");
  ta2.value = "<b>x</b>";
  const res = await mapped.sandbox.fetch("/api/jobs", { method: "POST", body: JSON.stringify({ action: "capture", title: "t", notes: "n", kind: "task", custom: {} }) });
  const body = await res.json();
  ok(body.error === "Two hundred fifty custom faces is enough on one desk.", "[cap] a full desk says the plain line (" + body.error + ")");
  ok(mapped.sent.length === 1, "[cap] the full-desk reply comes back from the send");
  const tooBig = bootMapped(src, "face_too_big");
  tooBig.document.getElementById("custom-face-html").value = "<b>y</b>";
  const tooRes = await tooBig.sandbox.fetch("/api/jobs", { method: "POST", body: JSON.stringify({ action: "capture", title: "t", notes: "n", kind: "task", custom: {} }) });
  const tooBody = await tooRes.json();
  const tooLine = tooBig.document.getElementById("custom-face-big").textContent;
  ok(tooBody.error === "That's too big. Keep it under 1 MB." && tooLine === "That's too big. Keep it under 1 MB." && tooBody.error.indexOf("face_too_big") < 0 && tooLine.indexOf("face_too_big") < 0, "[size] a too-big reply is the plain line (" + tooBody.error + " / " + tooLine + ")");

  const gate = boot(src, "owner");
  const gateTa = gate.document.getElementById("custom-face-html");
  gateTa.value = "<p>Gate</p>";
  async function attached(method, url, action) {
    const n = gate.sent.length;
    await gate.sandbox.fetch(url, { method: method, body: JSON.stringify({ action: action, title: "t", notes: "n", kind: "task", custom: {} }) });
    if (gate.sent.length === n) return "";
    let body = {};
    try { body = JSON.parse(gate.sent[gate.sent.length - 1].body); } catch (e) { body = {}; }
    return body.custom && body.custom.faceHtml ? body.custom.faceHtml : "";
  }
  ok(await attached("POST", "/api/jobs", "capture") === "<p>Gate</p>", "[gate] a capture on /api/jobs attaches the look");
  ok(await attached("GET", "/api/jobs", "capture") === "", "[gate] a GET does not attach the look");
  ok(await attached("PUT", "/api/jobs", "capture") === "", "[gate] a PUT does not attach the look");
  ok(await attached("POST", "/api/other", "capture") === "", "[gate] another endpoint does not attach the look");
  ok(await attached("POST", "/api/desk", "capture") === "", "[gate] a desk endpoint does not attach the look");
  ok(await attached("POST", "/api/", "capture") === "", "[gate] an /api/ prefix does not attach the look");
  ok(await attached("POST", "/api/jobs", "fill") === "", "[gate] a fill does not attach the look");

  await realOneCard(src);
}

function bootMapped(src, error) {
  const sent = [];
  const head = el("head");
  const body = el("body");
  const pane = el("div");
  pane.id = "pane-custom";
  body.appendChild(pane);
  const document = {
    readyState: "complete", head, body,
    createElement: (tag) => el(tag),
    getElementById: (id) => byId(body, id) || byId(head, id),
    addEventListener() {}
  };
  const store = { aia_role: "owner", aia_ws: "north", aia_session: "sess" };
  const sandbox = {
    document, URL, URLSearchParams, JSON, Object, Array, String, Number, Promise, Math, Date,
    encodeURIComponent, decodeURIComponent, console, TextEncoder,
    setTimeout: (fn) => { fn(); return 1; },
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; }
    },
    fetch(url, init) {
      sent.push({ url: String(url), body: init && init.body ? String(init.body) : "" });
      return Promise.resolve({ ok: false, status: 413, json: () => Promise.resolve({ ok: false, error: error || "faces_full" }) });
    },
    addEventListener() {}
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: "drop-custom.js", timeout: 2000 });
  return { document, sandbox, sent };
}

async function realOneCard(src) {
  const os = require("os");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aia-drop-face-"));
  process.env.AIA_STORE_PATH = path.join(tmp, "store.json");
  process.env.AIA_UPLOAD_DIR = path.join(tmp, "up");
  const lib = require(path.join(root, "api/_lib"));
  const jobs = require(path.join(root, "api/jobs"));
  await lib.ready();
  const mem = lib.mem;
  mem.accounts = mem.accounts || [];
  mem.workspaces = mem.workspaces || [];
  mem.jobs = mem.jobs || [];
  const slug = "drop-face-" + Date.now().toString(36);
  const acc = { id: "acct_drop_face", name: "Owner", email: "drop-face@example.test", desks: [slug] };
  mem.accounts.push(acc);
  const owner = { id: "p_drop_face", name: "Owen", role: "owner", kind: "owner", status: "approved", accountId: acc.id };
  const ws = { slug: slug, biz: "Drop Face", accountId: acc.id, people: [owner] };
  mem.workspaces.push(ws);
  const issued = lib.issueSession(owner, ws, acc, { headers: {} }, "password");
  const token = typeof issued === "string" ? issued : (issued && (issued.token || (issued.session && issued.session.token))) || "";
  ok(!!token, "[server] an owner session was issued");
  const page = boot(src, "owner");
  page.document.getElementById("custom-face-html").value = "<p>One</p>";
  const item = { action: "capture", kind: "list", title: "Groceries", notes: "milk\neggs", from: "drop", custom: {} };
  page.sandbox.AIADropCustom.stamp(item);
  const res = mockRes();
  await jobs({
    method: "POST",
    headers: { "x-workspace": slug, "x-session": token, "content-type": "application/json" },
    body: item,
    query: {},
    url: "/api/jobs"
  }, res);
  const n = (res.body && res.body.jobs && res.body.jobs.length) || 0;
  const stored = (mem.jobs || []).filter((j) => j && j.workspace === slug);
  ok(res.statusCode === 201 && n === 1 && stored.length === 1, "[server] a multi-line note with a look makes one card (" + res.statusCode + ", jobs " + n + ", stored " + stored.length + ")");
  ok(stored[0] && stored[0].kind === "task" && stored[0].notes === "milk / eggs" && stored[0].faceStamp && stored[0].faceStamp.share === "" && !(stored[0].custom && stored[0].custom.faceHtml), "[server] the one card is a task, Only me, and the text is not on the row");
  fs.rmSync(tmp, { recursive: true, force: true });
}

function mockRes() {
  return {
    headers: {}, statusCode: 200, body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    end(b) { if (b !== undefined) { try { this.body = JSON.parse(b); } catch (e) { this.body = b; } } return this; }
  };
}

const MUTANT_LIST = [
  ["share defaults to helpers", "drop-custom.js", '  var faceSharePick = "";', '  var faceSharePick = "helpers";'],
  ["refusal line missing", "drop-custom.js", '  var FACE_TOO_BIG = "That\'s too big. Keep it under 1 MB.";', '  var FACE_TOO_BIG = "Could not send.";'],
  ["cap falls back to 24 KB", "drop-custom.js", "  var FACE_MAX = 1048576;", "  var FACE_MAX = 24576;"],
  ["request size check removed", "drop-custom.js", "    if (utf8Bytes(raw) > FACE_REQ_MAX) return true;\n", ""],
  ["preview allows same origin", "drop-custom.js", '    fr.setAttribute("sandbox", FACE_RUN_SANDBOX);', '    fr.setAttribute("sandbox", "allow-scripts allow-same-origin");'],
  ["list stays a list", "drop-custom.js", '    if (String(item.kind || "").toLowerCase() === "list") item.kind = "task";\n', ""],
  ["preview uses the queue note", "drop-custom.js", '  var PREVIEW_GUARD_KEY = "aia_face_preview_guard";', '  var PREVIEW_GUARD_KEY = "aia_face_guard";'],
  ["preview second load ignored", "drop-custom.js", "      if (loads > 1) { slot.textContent = \"\"; slot.textContent = \"Face stopped.\"; }", "      if (false) { slot.textContent = \"\"; slot.textContent = \"Face stopped.\"; }"],
  ["preview frame is fixed", "drop-custom.js", "    fr.style.height = \"min(40vh, 320px)\";", "    fr.style.height = \"min(40vh, 320px)\";\n    fr.style.position = \"fixed\";"],
  ["preview css is fixed", "drop-custom.js", "height:min(40vh,320px);border:0;border-radius:8px;background:#0c1116}", "height:min(40vh,320px);border:0;border-radius:8px;background:#0c1116;position:fixed}"],
  ["cap uses greater or equal", "drop-custom.js", "    return utf8Bytes(text) > FACE_MAX;", "    return utf8Bytes(text) >= FACE_MAX;"],
  ["cap counts characters", "drop-custom.js", "    return utf8Bytes(text) > FACE_MAX;", "    return String(text || \"\").length > FACE_MAX;"],
  ["face_too_big stays a code", "drop-custom.js", "    else if (data.error === \"face_too_big\") {\n      data.error = FACE_TOO_BIG;\n      showBig(true);\n    }\n", ""],
  ["stranger is an owner", "drop-custom.js", "    try { return String(localStorage.getItem(\"aia_role\") || \"\").toLowerCase() === \"owner\"; }", "    try { return true || String(localStorage.getItem(\"aia_role\") || \"\").toLowerCase() === \"owner\"; }"],
  ["helper can attach a look", "drop-custom.js", "    if (!item || !isOwner()) return item;", "    if (!item) return item;"],
  ["any method attaches a look", "drop-custom.js", "      if (method !== jobsPost.method) return false;\n", ""],
  ["any api path attaches a look", "drop-custom.js", "      if (path !== jobsPost.url) return false;\n", "      if (path.indexOf(\"/api/\") < 0) return false;\n"],
  ["any action attaches a look", "drop-custom.js", "      return !!(data && data.action === \"capture\");", "      return true;"]
];

function runMutants() {
  const { spawnSync } = require("child_process");
  const skip = new Set([".git", "node_modules"]);
  const copy = (src, dst) => {
    fs.mkdirSync(dst, { recursive: true });
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      if (skip.has(e.name)) continue;
      const s = path.join(src, e.name), d = path.join(dst, e.name);
      if (e.isDirectory()) copy(s, d); else if (e.isFile()) fs.copyFileSync(s, d);
    }
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aia-drop-mut-"));
  copy(root, dir);
  if (fs.existsSync(path.join(root, "node_modules"))) {
    try { fs.symlinkSync(fs.realpathSync(path.join(root, "node_modules")), path.join(dir, "node_modules")); } catch (e) {}
  }
  const run = () => {
    const h = fs.mkdtempSync(path.join(os.tmpdir(), "aia-drop-home-"));
    const r = spawnSync(process.execPath, [path.join(dir, "scripts/check-drop-card-face.js")], {
      cwd: dir, env: { PATH: process.env.PATH || "", HOME: h, TMPDIR: h }, encoding: "utf8", timeout: 120000
    });
    fs.rmSync(h, { recursive: true, force: true });
    return r;
  };
  const control = run();
  console.log("control | " + (control.status === 0 ? "PASS" : "FAIL"));
  if (control.status !== 0) {
    console.log((control.stderr || "").slice(0, 2000));
    process.exit(1);
  }
  let caught = 0;
  let bad = 0;
  for (const [name, file, find, repl] of MUTANT_LIST) {
    const p = path.join(dir, file);
    const cur = fs.readFileSync(p, "utf8");
    if (cur.indexOf(find) < 0 || cur.indexOf(find) !== cur.lastIndexOf(find)) {
      console.log("mutant | " + name + " | ANCHOR");
      bad += 1;
      continue;
    }
    fs.writeFileSync(p, cur.replace(find, () => repl));
    const r = run();
    fs.writeFileSync(p, cur);
    const first = ((r.stdout || "") + "\n" + (r.stderr || "")).split("\n").find((l) => l.indexOf("FAIL") === 0) || "";
    if (r.status) { caught += 1; console.log("mutant | " + name + " | CAUGHT | " + first.slice(0, 160)); }
    else { bad += 1; console.log("mutant | " + name + " | SURVIVED"); }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log("SCORE " + caught + "/" + MUTANT_LIST.length);
  process.exit(caught === MUTANT_LIST.length && !bad ? 0 : 1);
}

if (MUTANTS) runMutants();
else {
  const src = fs.readFileSync(path.join(root, "drop-custom.js"), "utf8");
  const queueSrc = fs.readFileSync(path.join(root, "queue-card-face.js"), "utf8");
  behavior(src, queueSrc).then(() => {
    if (failed) { console.error("check-drop-card-face: " + failed + " failed, " + passed + " ok"); process.exit(1); }
    console.log("check-drop-card-face: " + passed + " ok");
  }).catch((e) => { console.error("FAIL crash " + ((e && e.stack) || e)); process.exit(1); });
}
