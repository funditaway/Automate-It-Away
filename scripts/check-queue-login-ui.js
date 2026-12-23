require("./_env-guard");
// Queue sign-in is an account login. The Queue page lists every desk.
// Shop name + code still opens that one desk with ?workspace= on the same Queue.
// Empty and signed-out states give exactly one next step: signed out -> Sign in (/login);
// signed in with desks -> Drop (/drop); no desks yet -> Create a desk (/onboard).
// signin-first.js: signed-out Drop, Create and History show Sign in first -> /login; a shared
// drop link, the widget, a saved desk or a session keeps the page. History empty -> /login.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { execSync } = require("child_process");

const root = path.join(__dirname, "..");
const main = require("./_api-freeze").BASE; // on main; survives squash-land
// Freeze runs this check once per api mutant. --no-mutants keeps the behavior suite and skips the
// named self-mutants and drops, which are only needed on a direct run.
const NQ_NO_MUTANTS = process.argv.indexOf("--no-mutants") >= 0;
let bad = 0;
let okN = 0;
function fail(msg) { bad += 1; console.error("FAIL " + msg); }
function ok(msg) { okN += 1; console.log("ok " + msg); }
// D01: a page that throws outside an awaited promise (a floating async call, a timer, a listener) used to
// kill the whole process with no FAIL line. Record it as a FAIL line instead.
const nqUncaught = [];
function nqNoteUncaught(kind, e) {
  const msg = kind + " " + String((e && e.stack) || e).split("\n").slice(0, 3).join(" | ").slice(0, 400);
  nqUncaught.push(msg);
  fail(msg);
}
process.on("uncaughtException", function (e) { nqNoteUncaught("uncaught exception:", e); });
process.on("unhandledRejection", function (e) { nqNoteUncaught("unhandled rejection:", e); });
function read(rel) { return fs.readFileSync(path.join(root, rel), "utf8"); }

const BAD = [
  /desk login/i,
  /sign in to your desk/i,
  /sign-in to your desk/i,
  /sign in to this desk/i,
  /sign in to the desk/i,
  /desk sign-in/i,
  /desk sign in/i
];
const COPY_FILES = [
  "login.html",
  "onboard.html",
  "help.html",
  "theme.js",
  "legal.html",
  "examples.html",
  "setup.html",
  "doors.js",
  "login-doors.js",
  "queue-login.js"
];
COPY_FILES.forEach(function (name) {
  const text = read(name);
  let hit = "";
  BAD.forEach(function (re) {
    if (re.test(text)) hit = re.source;
  });
  if (hit) fail(name + " still has desk-login wording (" + hit + ")");
  else ok(name + " has no desk-login wording");
});

const login = read("login.html");
const onboard = read("onboard.html");
const help = read("help.html");
const theme = read("theme.js");
const picker = read("queue-login.js");
const nav = read("desk-nav.js");

if (login.indexOf("Sign in to your Queue") < 0) fail("login.html missing Sign in to your Queue");
else ok("login.html says Sign in to your Queue");
if (login.indexOf("Open my Queue") < 0) fail("login.html missing Open my Queue");
else ok("login.html says Open my Queue");
if (login.indexOf('location.href = "desk.html"') < 0) fail("email sign-in must land on the Queue");
else ok("email sign-in lands on the Queue");
if (login.indexOf("desk.html?workspace=") < 0) fail("shop name + code must stay on the Queue with ?workspace=");
else ok("shop name + code uses ?workspace= on the Queue");
if (login.indexOf("AIADesks.open") < 0 || login.indexOf("if (!r.ok)") < 0) fail("login still has to keep the desk after a real sign-in");
else ok("login still keeps the desk after a real sign-in");

if (onboard.indexOf("Open your Queue") < 0 && onboard.indexOf("Open my Queue") < 0) fail("sign-up missing Queue copy");
else ok("sign-up says Queue");
if (onboard.indexOf('location.href = "desk.html"') < 0) fail("sign-up must land on the Queue");
else ok("sign-up lands on the Queue");
if (onboard.indexOf("Sign in to your Queue") < 0) fail("sign-up header missing Sign in to your Queue");
else ok("sign-up links to Sign in to your Queue");

if (help.indexOf("Sign in to your Queue") < 0 || help.indexOf("Open my Queue") < 0) fail("help missing Queue sign-in copy");
else ok("help says Sign in to your Queue");
if (theme.indexOf("Sign in to your Queue") < 0 || theme.indexOf("Open my Queue") < 0) fail("header/footer missing Queue account link");
else ok("header and footer say Queue");
if (theme.indexOf("Desk name + code") < 0) fail("theme.js dropped Desk name + code");
else ok("shop-name door copy still in the header chip title");

if (picker.indexOf("All desks") < 0 || picker.indexOf("Add a desk") < 0) fail("desk picker missing All desks or Add a desk");
else ok("desk picker has All desks and Add a desk");
if (picker.indexOf('id="queue-desk-picker"') < 0 && picker.indexOf("queue-desk-picker") < 0) fail("picker root missing");
else ok("picker root is queue-desk-picker");
if (picker.indexOf('action: "mine"') < 0 && picker.indexOf("action:\"mine\"") < 0) fail("picker must keep POST /api/desks action mine as fallback");
else ok("mine fallback is POST /api/desks action mine");
if (picker.indexOf("data.desks") < 0 || picker.indexOf("data.queue.desks") < 0) fail("picker must use desks or queue.desks from the login reply");
else ok("login reply desks are used (desks, or queue.desks)");
if (login.indexOf("aia_queue_login_reply") < 0 || login.indexOf("data.queue.desks") < 0) fail("email sign-in must store the login reply desks");
else ok("email sign-in stores the login reply desks");
if (picker.indexOf("workspace") < 0 || picker.indexOf("searchParams") < 0) fail("desk filter must use the ?workspace= query");
else ok("desk filter uses ?workspace=");
if (picker.indexOf("/api/jobs?desks=all") < 0) fail("All desks must call GET /api/jobs?desks=all");
else ok("All desks calls GET /api/jobs?desks=all");
if (picker.indexOf("scope=account") >= 0) fail("scope=account probe must be gone");
else ok("scope=account probe is gone");
if (picker.indexOf("hasOwnProperty.call") < 0 || picker.indexOf('"slug"') < 0) fail("slug guard missing");
else ok("slug guard requires every card to have a slug");
if (picker.indexOf("/api/jobs?workspace=") < 0) fail("one desk and the fallback must use ?workspace=");
else ok("one desk and the per-desk fallback use ?workspace=");
if (picker.indexOf("queue-desk-label") < 0 || picker.indexOf("j.desk") < 0 || picker.indexOf("j.slug") < 0) fail("All desks cards must label the desk from desk or slug");
else ok("All desks cards show a desk label from desk or slug");
if (nav.indexOf("queue-login.js") < 0) fail("desk-nav must load the Queue picker");
else ok("Queue page loads the picker");

["checkout", "charge", "buy-pack"].forEach(function (bit) {
  if (picker.indexOf(bit) >= 0) fail("queue-login.js must not " + bit);
  else ok("queue-login.js has no " + bit);
});

ok(require("./_desk-html-pin").check(root), "desk.html matches its byte and SHA-256 pin");
ok(require("./_desk-html-pin").check(root), "desk.html matches its byte and SHA-256 pin");

const pkg = read("package.json");
if (pkg.indexOf("node scripts/check-queue-login-ui.js") < 0) fail("npm test must run check-queue-login-ui");
else ok("npm test runs check-queue-login-ui");

const apiFreeze = require("./_api-freeze").check(root);
if (apiFreeze.ok) ok("api/ frozen vs " + apiFreeze.base.slice(0, 7) + " (blob pin)");
else {
  apiFreeze.problems.forEach(function (p) { fail(p); });
  // A broken api pin is already a failure. Do not walk the Queue pages for every freeze mutant.
  console.error("check-queue-login-ui: " + okN + " ok, " + bad + " failed");
  process.exit(1);
}

let before = [];
try {
  before = execSync("git ls-tree -r --name-only " + main + " -- api", { cwd: root, encoding: "utf8" })
    .split("\n")
    .filter(function (p) { return /^api\/[a-z][^/]*\.js$/.test(p) && p.indexOf("/_") < 0; });
} catch (e) {
  fail("could not list api routes on " + main);
}
const now = fs.readdirSync(path.join(root, "api")).filter(function (f) {
  return /^[a-z].*\.js$/.test(f) && f.indexOf("_") !== 0;
}).map(function (f) { return "api/" + f; });
const known = {};
before.forEach(function (p) { known[p] = true; });
// Allowed new public api routes vs the freeze base (queues + hosted Grok Bot MCP).
const allowedNewApiRoutes = { "api/queues.js": true, "api/mcp.js": true };
function unexpectedNewApiRoutes(current, baseKnown) {
  return current.filter(function (p) { return !baseKnown[p] && !allowedNewApiRoutes[p]; });
}
const added = unexpectedNewApiRoutes(now, known);
if (added.length) fail("new api route files: " + added.join(", "));
else ok("no unexpected new api route files vs " + main.slice(0, 7));
// Proof (no extra ok/fail on the live tree): a different new api file still fails this guard.
if (unexpectedNewApiRoutes(["api/queues.js", "api/mcp.js", "api/zz-other.js"], known).join() !== "api/zz-other.js") {
  fail("new api route files: api/zz-other.js");
}

// Behavioral reads. queue-login.js is loaded as-is in a tiny DOM with a stubbed fetch.
const NORTH = { slug: "north", name: "North Shop" };
const SOUTH = { slug: "south", name: "South Shop" };
const REPLY_KEY = "aia_queue_login_reply";

function job(desk, extra) {
  return Object.assign({
    id: "job-" + desk.slug,
    title: desk.name + " card",
    status: "waiting",
    slug: desk.slug,
    desk: desk.slug
  }, extra || {});
}

function replyJson(desks, queueDesks) {
  const body = {};
  if (desks) body.desks = desks;
  if (queueDesks) body.queue = { desks: queueDesks };
  return JSON.stringify(body);
}

// Moving a node that already has a parent takes it out of that parent (as in a browser).
function nqAdopt(parent, c) {
  if (c.parentNode && c.parentNode.children) {
    const i = c.parentNode.children.indexOf(c);
    if (i >= 0) c.parentNode.children.splice(i, 1);
  }
  c.parentNode = parent;
}
// Element children only (text nodes from textContent do not count: the text is still plain text).
function nqElemKids(el) { return (el.children || []).filter(function (c) { return !c.__isText && c.tagName !== "#comment"; }).length; }
function makeEl(tag) {
  const el = {
    tagName: String(tag || "div").toUpperCase(),
    className: "",
    value: "",
    type: "",
    text: "",
    attrs: {},
    children: [],
    parentNode: null,
    style: {}
  };
  let hiddenFlag = false;
  Object.defineProperty(el, "hidden", {
    get: function () { return hiddenFlag; },
    set: function (v) { hiddenFlag = !!v; if (hiddenFlag) el.attrs.hidden = ""; else delete el.attrs.hidden; }
  });
  Object.defineProperty(el, "id", {
    get: function () { return el.attrs.id || ""; },
    set: function (v) { el.attrs.id = String(v); }
  });
  el.classList = {
    toggle: function (name, on) {
      const parts = String(el.className || "").split(/\s+/).filter(Boolean).filter(function (p) { return p !== name; });
      const has = String(el.className || "").split(/\s+/).indexOf(name) >= 0;
      const next = on === undefined ? !has : !!on;
      if (next) parts.push(name);
      el.className = parts.join(" ");
      return next;
    },
    contains: function (name) { return String(el.className || "").split(/\s+/).indexOf(name) >= 0; }
  };
  el.setAttribute = function (k, v) {
    el.attrs[k] = String(v);
    if (k === "id") el.id = String(v);
    if (k === "class") el.className = String(v);
    if (k === "hidden") el.hidden = true;
    if (typeof el.__onAttr === "function") el.__onAttr(k, el.attrs[k]);
  };
  el.getAttribute = function (k) {
    if (Object.prototype.hasOwnProperty.call(el.attrs, k)) return el.attrs[k];
    if (k === "hidden" && el.hidden) return "";
    return null;
  };
  el.setAttributeNS = function (ns, k, v) { el.setAttribute(String(k).replace(/^.*:/, ""), v); };
  el.removeAttribute = function (k) { delete el.attrs[k]; if (k === "hidden") el.hidden = false; };
  el.hasAttribute = function (k) { return el.getAttribute(k) !== null; };
  Object.defineProperty(el, "outerHTML", {
    get: function () { return "<" + String(el.tagName).toLowerCase() + ">" + el.textContent + "</" + String(el.tagName).toLowerCase() + ">"; },
    set: function (v) {
      const p = el.parentNode; if (!p) return;
      const t = nqAugment(makeEl("span")); t.__html = String(v);
      const i = p.children.indexOf(el); p.children.splice(i, 1, t); t.parentNode = p; el.parentNode = null;
      if (typeof el.__onText === "function") el.__onText(nqHtmlText(String(v)));
    }
  });
  el.appendChild = function (c) {
    if (c && c.__isFragment) { const kids = c.children.splice(0); kids.forEach(function (k) { el.appendChild(k); }); return c; }
    nqAdopt(el, c); el.children.push(c); return c;
  };
  el.insertBefore = function (c, ref) {
    if (c && c.__isFragment) { const kids = c.children.splice(0); const at = ref ? kids.indexOf(ref) : -1; if (at >= 0) throw new Error("fragment contains ref"); kids.forEach(function (k) { el.insertBefore(k, ref); }); return c; }
    nqAdopt(el, c);
    const i = ref ? el.children.indexOf(ref) : -1;
    if (i < 0) el.children.push(c);
    else el.children.splice(i, 0, c);
    return c;
  };
  el.replaceChildren = function () {
    const nodes = Array.prototype.slice.call(arguments);
    el.children.forEach(function (c) { c.parentNode = null; });
    el.children.splice(0, el.children.length);
    nodes.forEach(function (n) { if (n && typeof n === "object" && n.tagName) el.appendChild(n); else { const t = makeEl("#text"); t.__isText = true; t.textContent = n; el.appendChild(t); } });
  };
  Object.defineProperty(el, "nextSibling", {
    get: function () {
      if (!el.parentNode) return null;
      const i = el.parentNode.children.indexOf(el);
      return i >= 0 ? el.parentNode.children[i + 1] || null : null;
    }
  });
  Object.defineProperty(el, "textContent", {
    get: function () {
      if (el.children.length) return el.children.map(function (c) { return c.textContent || ""; }).join("");
      return el.text;
    },
    set: function (v) {
      // Real DOM: setting textContent replaces all children with one text node (none when empty).
      el.children.forEach(function (c) { c.parentNode = null; });
      el.children.splice(0, el.children.length);
      el.text = "";
      const s = v == null ? "" : String(v);
      if (s !== "") { const t = makeEl("#text"); t.__isText = true; t.text = s; nqAdopt(el, t); el.children.push(t); }
      if (typeof el.__onText === "function") el.__onText(s);
    }
  });
  el.addEventListener = function () {};
  return el;
}

function walk(el, fn) {
  if (!el || !el.tagName) return;
  fn(el);
  (el.children || []).forEach(function (c) { walk(c, fn); });
}

function makeDocument() {
  const documentElement = makeEl("html");
  const head = makeEl("head");
  const body = makeEl("body");
  const main = makeEl("main");
  const h1 = makeEl("h1");
  h1.className = "page-title";
  h1.textContent = "Queue";
  const banner = makeEl("div");
  banner.id = "banner";
  const queue = makeEl("div");
  queue.id = "queue";
  main.appendChild(h1);
  main.appendChild(banner);
  main.appendChild(queue);
  const ws = makeEl("input");
  ws.id = "ws";
  body.appendChild(main);
  body.appendChild(ws);
  documentElement.appendChild(head);
  documentElement.appendChild(body);
  const listeners = {};
  function matches(el, sel) {
    if (sel === "h1.page-title") return el.tagName === "H1" && String(el.className).split(/\s+/).indexOf("page-title") >= 0;
    if (sel === "main h1") return el.tagName === "H1" && el.parentNode && el.parentNode.tagName === "MAIN";
    return false;
  }
  const document = {
    documentElement: documentElement,
    head: head,
    body: body,
    readyState: "loading",
    listeners: listeners,
    createElement: makeEl,
    addEventListener: function (ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
    getElementById: function (id) {
      let found = null;
      walk(documentElement, function (el) { if (!found && el.id === id) found = el; });
      return found;
    },
    querySelector: function (sel) {
      const parts = String(sel || "").split(",").map(function (s) { return s.trim(); });
      let found = null;
      walk(documentElement, function (el) {
        if (!found && parts.some(function (p) { return matches(el, p); })) found = el;
      });
      return found;
    }
  };
  return document;
}

function memStore(seed) {
  const m = Object.assign({}, seed || {});
  return {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
    setItem: function (k, v) { m[k] = String(v); },
    removeItem: function (k) { delete m[k]; }
  };
}

function http(status, body) {
  return { status: status, body: body };
}

function route(spec, url) {
  const u = String(url);
  if (u.indexOf("/api/jobs?desks=all") >= 0) return spec.all;
  if (u.indexOf("/api/jobs?scope=account") >= 0) return spec.all;
  const wm = u.match(/\/api\/jobs\?workspace=([^&]+)/);
  if (wm) {
    const slug = decodeURIComponent(wm[1]);
    return http(200, { ok: true, jobs: [job(slug === "south" ? SOUTH : NORTH)] });
  }
  if (u.indexOf("/api/jobs") >= 0) return http(200, { ok: true, jobs: [] });
  if (u.indexOf("/api/desks") >= 0) {
    return http(200, { ok: true, desks: [NORTH, SOUTH], owned: [NORTH], member: [SOUTH] });
  }
  return http(200, { ok: true });
}

async function bootPage(src, spec) {
  const calls = [];
  const document = makeDocument();
  const local = memStore(spec.signedOut ? {} : Object.assign({ aia_session: "sess-test", aia_ws: "north" }, spec.local || {}));
  const session = memStore(spec.session || {});
  const location = {
    href: "http://127.0.0.1/desk.html" + (spec.search || ""),
    pathname: "/desk.html",
    search: spec.search || "",
    hash: ""
  };
  function MutationObserver() {}
  MutationObserver.prototype.observe = function () {};
  MutationObserver.prototype.disconnect = function () {};
  const sandbox = {
    URL: URL,
    URLSearchParams: URLSearchParams,
    JSON: JSON,
    Object: Object,
    Array: Array,
    String: String,
    Number: Number,
    Promise: Promise,
    Error: Error,
    Math: Math,
    Date: Date,
    encodeURIComponent: encodeURIComponent,
    decodeURIComponent: decodeURIComponent,
    console: console,
    document: document,
    location: location,
    history: { pushState: function () {} },
    localStorage: local,
    sessionStorage: session,
    MutationObserver: MutationObserver,
    fetch: function (url, init) {
      calls.push({
        url: String(url),
        method: (init && init.method) || "GET",
        body: init && init.body ? String(init.body) : ""
      });
      const res = route(spec, url);
      return Promise.resolve({
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        json: function () { return Promise.resolve(res.body); }
      });
    },
    addEventListener: function () {},
    AIADesks: {
      slugify: function (s) {
        return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
      },
      add: function () {},
      list: function () { return []; },
      open: function (row) { if (row && row.slug) local.setItem("aia_ws", row.slug); }
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  try {
    vm.runInContext(src, sandbox, { filename: "queue-login.js" });
    const fns = document.listeners.DOMContentLoaded || [];
    for (let i = 0; i < fns.length; i++) await fns[i]();
  } catch (e) {
    return { threw: (e && e.stack) || String(e), calls: calls, labels: [], buttons: [], titles: [], nexts: [], texts: [], signedOutClass: false, pickerHidden: false };
  }
  const labels = [];
  const buttons = [];
  const titles = [];
  const nexts = [];
  const texts = [];
  walk(document.documentElement, function (el) {
    if (String(el.className).split(/\s+/).indexOf("queue-desk-label") >= 0) labels.push(el.textContent);
    if (el.tagName === "BUTTON") buttons.push(el.textContent);
    if (el.tagName === "H3") titles.push(el.textContent);
  });
  const cardsBox = document.getElementById("queue-all-cards");
  walk(cardsBox, function (el) {
    if (el.tagName === "A") nexts.push({ href: el.href || el.getAttribute("href") || "", text: el.textContent });
    if (el.tagName === "P") texts.push(el.textContent);
  });
  const pickerEl = document.getElementById("queue-desk-picker");
  return {
    threw: "", calls: calls, labels: labels, buttons: buttons, titles: titles, nexts: nexts, texts: texts,
    signedOutClass: document.documentElement.classList.contains("queue-signed-out"),
    pickerHidden: !!(pickerEl && pickerEl.hidden)
  };
}

function desksAll(calls) { return calls.filter(function (c) { return c.url.indexOf("/api/jobs?desks=all") >= 0; }); }
function scopeAccount(calls) { return calls.filter(function (c) { return c.url.indexOf("scope=account") >= 0; }); }
function workspaces(calls) {
  return calls.map(function (c) {
    const m = String(c.url).match(/\/api\/jobs\?workspace=([^&]+)/);
    return m ? decodeURIComponent(m[1]) : "";
  }).filter(Boolean);
}
function mines(calls) {
  return calls.filter(function (c) {
    return c.method === "POST" && c.url.indexOf("/api/desks") >= 0 && c.body.indexOf('"mine"') >= 0;
  });
}

function bothDesks(list) { return list.indexOf("north") >= 0 && list.indexOf("south") >= 0; }

async function behaviorFaults(src) {
  const stored = replyJson([NORTH, SOUTH], [NORTH, SOUTH]);
  const queueOnly = replyJson(null, [NORTH, SOUTH]);
  const cases = [
    {
      name: "all slugs",
      spec: {
        session: { [REPLY_KEY]: stored },
        all: http(200, { ok: true, jobs: [job(NORTH), job(SOUTH)] })
      },
      check: function (r) {
        const f = [];
        if (desksAll(r.calls).length !== 1) f.push("expected one GET /api/jobs?desks=all, saw " + r.calls.map(function (c) { return c.method + " " + c.url; }).join(" | "));
        if (workspaces(r.calls).length) f.push("per-desk fetch on a real all-desks read");
        if (mines(r.calls).length) f.push("POST mine on the first open after a login reply");
        if (scopeAccount(r.calls).length) f.push("scope=account was called");
        if (r.labels.indexOf("North Shop") < 0 || r.labels.indexOf("South Shop") < 0) f.push("desk labels missing (" + r.labels.join(", ") + ")");
        return f;
      }
    },
    {
      name: "missing slug",
      spec: {
        session: { [REPLY_KEY]: stored },
        all: http(200, { ok: true, jobs: [{ id: "bare", title: "No slug", status: "waiting", desk: "north" }] })
      },
      check: function (r) {
        return bothDesks(workspaces(r.calls)) ? [] : ["missing slug was trusted; workspace calls: " + workspaces(r.calls).join(",")];
      }
    },
    {
      name: "empty slug",
      spec: {
        session: { [REPLY_KEY]: stored },
        all: http(200, { ok: true, jobs: [{ id: "blank", title: "Blank slug", status: "waiting", slug: "", desk: "" }] })
      },
      check: function (r) {
        return bothDesks(workspaces(r.calls)) ? [] : ["empty slug was trusted; workspace calls: " + workspaces(r.calls).join(",")];
      }
    },
    {
      name: "ok false",
      spec: {
        session: { [REPLY_KEY]: stored },
        all: http(200, { ok: false, jobs: [job(NORTH), job(SOUTH)] })
      },
      check: function (r) {
        return bothDesks(workspaces(r.calls)) ? [] : ["ok:false reply was trusted; workspace calls: " + workspaces(r.calls).join(",")];
      }
    },
    {
      name: "403",
      spec: {
        session: { [REPLY_KEY]: stored },
        all: http(403, { ok: false, error: "No desk with that name." })
      },
      check: function (r) {
        return bothDesks(workspaces(r.calls)) ? [] : ["403 reply was trusted; workspace calls: " + workspaces(r.calls).join(",")];
      }
    },
    {
      name: "empty list",
      spec: {
        session: { [REPLY_KEY]: stored },
        all: http(200, { ok: true, jobs: [] })
      },
      check: function (r) {
        const f = [];
        if (desksAll(r.calls).length !== 1) f.push("empty list did not call desks=all");
        if (workspaces(r.calls).length) f.push("empty list fell back to per-desk reads");
        return f;
      }
    },
    {
      name: "no stored reply",
      spec: {
        session: {},
        all: http(200, { ok: true, jobs: [job(NORTH), job(SOUTH)] })
      },
      check: function (r) {
        const f = [];
        if (!mines(r.calls).length) f.push("reload without a stored reply did not POST action mine");
        if (r.buttons.indexOf("North Shop") < 0 || r.buttons.indexOf("South Shop") < 0) f.push("mine desks did not reach the picker (" + r.buttons.join(", ") + ")");
        return f;
      }
    },
    {
      name: "queue.desks only",
      spec: {
        session: { [REPLY_KEY]: queueOnly },
        all: http(200, { ok: true, jobs: [job(NORTH), job(SOUTH)] })
      },
      check: function (r) {
        const f = [];
        if (mines(r.calls).length) f.push("queue.desks was ignored and mine ran");
        if (r.buttons.indexOf("North Shop") < 0 || r.buttons.indexOf("South Shop") < 0) f.push("queue.desks did not fill the picker");
        return f;
      }
    },
    {
      name: "signed out",
      spec: { signedOut: true, session: {}, all: http(200, { ok: true, jobs: [job(NORTH)] }) },
      check: function (r) {
        const f = [];
        if (r.nexts.length !== 1) f.push("signed out must show exactly one next step (" + r.nexts.map(function (n) { return n.text + " " + n.href; }).join(", ") + ")");
        else if (r.nexts[0].href !== "/login" || r.nexts[0].text !== "Sign in") f.push("signed out next step must be Sign in -> /login (" + r.nexts[0].text + " " + r.nexts[0].href + ")");
        if (!r.signedOutClass) f.push("signed out must hide the desk tools (queue-signed-out)");
        if (!r.pickerHidden) f.push("signed out must hide the desk picker");
        if (r.calls.some(function (c) { return c.url.indexOf("/api/jobs") >= 0; })) f.push("signed out must not read cards");
        return f;
      }
    },
    {
      name: "empty all desks",
      spec: { session: { [REPLY_KEY]: stored }, all: http(200, { ok: true, jobs: [] }) },
      check: function (r) {
        const f = [];
        if (r.nexts.length !== 1) f.push("empty All desks must show exactly one next step (" + r.nexts.map(function (n) { return n.text + " " + n.href; }).join(", ") + ")");
        else if (r.nexts[0].href !== "/drop" || !/^Drop/.test(r.nexts[0].text)) f.push("empty All desks next step must be Drop -> /drop (" + r.nexts[0].text + " " + r.nexts[0].href + ")");
        if (r.signedOutClass || r.pickerHidden) f.push("signed in must keep the desk tools and picker");
        if (!r.texts.some(function (t) { return /Nothing waiting in this Queue/.test(t); })) f.push("empty All desks must say nothing is waiting");
        return f;
      }
    },
    {
      name: "no desks yet",
      spec: { session: { [REPLY_KEY]: replyJson([], null) }, all: http(200, { ok: true, jobs: [] }) },
      check: function (r) {
        const f = [];
        if (r.nexts.length !== 1) f.push("no desks must show exactly one next step (" + r.nexts.map(function (n) { return n.text + " " + n.href; }).join(", ") + ")");
        else if (r.nexts[0].href !== "/onboard" || !/^Create/.test(r.nexts[0].text)) f.push("no desks next step must be Create a desk -> /onboard (" + r.nexts[0].text + " " + r.nexts[0].href + ")");
        return f;
      }
    },
    {
      name: "cards waiting",
      spec: { session: { [REPLY_KEY]: stored }, all: http(200, { ok: true, jobs: [job(NORTH)] }) },
      check: function (r) {
        const f = [];
        if (r.nexts.length) f.push("cards waiting must not show an empty-state step");
        if (r.signedOutClass) f.push("signed in must not hide desk tools");
        return f;
      }
    },
    {
      name: "one desk",
      spec: {
        search: "?workspace=south",
        session: { [REPLY_KEY]: stored },
        all: http(200, { ok: true, jobs: [job(NORTH), job(SOUTH)] })
      },
      check: function (r) {
        const f = [];
        if (workspaces(r.calls).indexOf("south") < 0) f.push("one desk did not call ?workspace=south (" + r.calls.map(function (c) { return c.url; }).join(" | ") + ")");
        if (mines(r.calls).length) f.push("one desk called mine even though the login reply had desks");
        if (r.titles.indexOf("South Shop card") < 0) f.push("one desk did not show that desk's card");
        return f;
      }
    }
  ];
  const faults = [];
  for (let i = 0; i < cases.length; i++) {
    const item = cases[i];
    const result = await bootPage(src, item.spec);
    const found = result.threw ? [result.threw.split("\n")[0]] : item.check(result);
    found.forEach(function (msg) { faults.push(item.name + ": " + msg); });
  }
  (await staleLoadFaults(src)).forEach(function (msg) { faults.push(msg); });
  return faults;
}

// Two overlapping loads: All desks starts first and answers last; a newer pick of one desk
// answers first. The late All desks answer must not overwrite the newer desk's cards.
async function staleLoadFaults(src) {
  const calls = [];
  const document = makeDocument();
  const local = memStore({ aia_session: "sess-test", aia_ws: "north" });
  const session = memStore({ [REPLY_KEY]: replyJson([NORTH, SOUTH], null) });
  const location = { href: "http://127.0.0.1/desk.html", pathname: "/desk.html", search: "", hash: "" };
  const winListeners = {};
  let releaseAll = null;
  function MutationObserver() {}
  MutationObserver.prototype.observe = function () {};
  MutationObserver.prototype.disconnect = function () {};
  function reply(status, body) {
    return { ok: status >= 200 && status < 300, status: status, json: function () { return Promise.resolve(body); } };
  }
  const sandbox = {
    URL: URL, URLSearchParams: URLSearchParams, JSON: JSON, Object: Object, Array: Array, String: String,
    Number: Number, Promise: Promise, Error: Error, Math: Math, Date: Date,
    encodeURIComponent: encodeURIComponent, decodeURIComponent: decodeURIComponent, console: console,
    document: document, location: location, history: { pushState: function () {} },
    localStorage: local, sessionStorage: session, MutationObserver: MutationObserver,
    fetch: function (url, init) {
      const u = String(url);
      calls.push({ url: u, method: (init && init.method) || "GET", body: init && init.body ? String(init.body) : "" });
      if (u.indexOf("/api/jobs?desks=all") >= 0) {
        return new Promise(function (resolve) {
          releaseAll = function () { resolve(reply(200, { ok: true, jobs: [job(NORTH, { title: "Stale north card" }), job(SOUTH, { title: "Stale south card" })] })); };
        });
      }
      return Promise.resolve(reply(route({ all: http(200, { ok: true, jobs: [] }) }, url).status, route({ all: http(200, { ok: true, jobs: [] }) }, url).body));
    },
    addEventListener: function (ev, fn) { (winListeners[ev] = winListeners[ev] || []).push(fn); },
    AIADesks: {
      slugify: function (s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40); },
      add: function () {}, list: function () { return []; },
      open: function (row) { if (row && row.slug) local.setItem("aia_ws", row.slug); }
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  const tick = async function () { for (let i = 0; i < 20; i++) await new Promise(function (r) { setImmediate(r); }); };
  function titles() {
    const out = [];
    walk(document.documentElement, function (el) { if (el.tagName === "H3") out.push(el.textContent); });
    return out;
  }
  try {
    vm.runInContext(src, sandbox, { filename: "queue-login.js" });
    const fns = document.listeners.DOMContentLoaded || [];
    fns.forEach(function (fn) { fn(); });
    await tick();
    if (!releaseAll) return ["stale load: All desks read never started (" + calls.map(function (c) { return c.url; }).join(" | ") + ")"];
    location.search = "?workspace=south";
    location.href = "http://127.0.0.1/desk.html?workspace=south";
    (winListeners.popstate || []).forEach(function (fn) { fn({}); });
    await tick();
    const newer = titles();
    if (newer.indexOf("South Shop card") < 0) return ["stale load: the newer desk pick did not paint (" + newer.join(", ") + ")"];
    releaseAll();
    await tick();
    const after = titles();
    const f = [];
    if (after.some(function (t) { return /^Stale /.test(t); })) f.push("stale load: an older All desks answer overwrote the newer desk pick (" + after.join(", ") + ")");
    if (after.indexOf("South Shop card") < 0) f.push("stale load: the newer desk's card is gone (" + after.join(", ") + ")");
    return f;
  } catch (e) {
    return ["stale load threw " + ((e && e.message) || e)];
  }
}

function loginBehavior(html) {
  const faults = [];
  const m = String(html).match(/sessionStorage\.setItem\("aia_queue_login_reply",\s*JSON\.stringify\(\{([\s\S]*?)\}\)\)/);
  if (!m) return ["login.html does not store the sign-in reply for the Queue"];
  const data = {
    desks: [{ slug: "from-desks", name: "From desks" }],
    queue: { desks: [{ slug: "from-queue", name: "From queue" }] }
  };
  let parsed;
  try {
    parsed = JSON.parse(vm.runInNewContext("JSON.stringify({" + m[1] + "})", { data: data, JSON: JSON, Array: Array }));
  } catch (e) {
    return ["login.html reply store did not run (" + (e && e.message) + ")"];
  }
  if (!parsed || !Array.isArray(parsed.desks) || !parsed.desks[0] || parsed.desks[0].slug !== "from-desks") {
    faults.push("login.html does not store reply.desks");
  }
  if (!parsed || !parsed.queue || !Array.isArray(parsed.queue.desks) || !parsed.queue.desks[0] || parsed.queue.desks[0].slug !== "from-queue") {
    faults.push("login.html does not store reply.queue.desks");
  }
  return faults;
}

// Signed-out Drop, Create and History: signin-first.js runs in a tiny DOM per page.
function signinPage(src, spec) {
  const documentElement = makeEl("html");
  const head = makeEl("head");
  const body = makeEl("body");
  const main = makeEl("main");
  const tool = makeEl("div");
  tool.id = "tool";
  main.appendChild(tool);
  body.appendChild(main);
  documentElement.appendChild(head);
  documentElement.appendChild(body);
  const rootClasses = (spec.rootClass || "").split(/\s+/).filter(Boolean);
  documentElement.classList.add = function (c) { if (rootClasses.indexOf(c) < 0) rootClasses.push(c); };
  documentElement.classList.contains = function (c) { return rootClasses.indexOf(c) >= 0; };
  Object.defineProperty(main, "firstChild", { get: function () { return main.children[0] || null; } });
  const document = {
    documentElement: documentElement, head: head, body: body, readyState: "complete", createElement: makeEl,
    addEventListener: function () {},
    getElementById: function (id) { let found = null; walk(documentElement, function (el) { if (!found && el.id === id) found = el; }); return found; },
    querySelector: function (sel) { return sel === "main" ? main : null; }
  };
  const sandbox = {
    document: document, console: console, JSON: JSON, String: String, Object: Object,
    location: { pathname: spec.path, search: spec.search || "", href: "http://127.0.0.1" + spec.path + (spec.search || "") },
    localStorage: memStore(spec.local || {}),
    AIADesks: { list: function () { return spec.saved || []; } }
  };
  sandbox.window = sandbox;
  try { vm.runInNewContext(src, sandbox, { filename: "signin-first.js" }); }
  catch (e) { return { threw: (e && e.message) || String(e) }; }
  const box = document.getElementById("signin-first");
  const links = [];
  walk(box, function (el) { if (el.tagName === "A") links.push({ href: el.href || el.getAttribute("href") || "", text: el.textContent }); });
  const css = document.getElementById("signin-first-css");
  return { threw: "", box: box, first: main.children[0] === box, links: links, hides: rootClasses.indexOf("signin-first") >= 0, css: css ? css.textContent : "" };
}
function signinFaults(src) {
  const f = [];
  [["/drop", "Drop"], ["/create.html", "Create"], ["/history", "History"]].forEach(function (pg) {
    const r = signinPage(src, { path: pg[0] });
    if (r.threw) { f.push(pg[0] + " threw " + r.threw); return; }
    if (!r.box || !r.first) { f.push(pg[1] + " signed out must lead with Sign in first"); return; }
    if (r.links.length !== 1 || r.links[0].href !== "/login" || r.links[0].text !== "Sign in") f.push(pg[1] + " signed out must have one Sign in link to /login (" + r.links.map(function (l) { return l.text + " " + l.href; }).join(", ") + ")");
    if (!/Sign in first/.test(r.box.textContent)) f.push(pg[1] + " must say Sign in first");
    if (!r.hides || !/html\.signin-first main > :not\(#signin-first\)\{display:none!important\}/.test(r.css)) f.push(pg[1] + " signed out must hide the working-looking tools");
  });
  [
    ["signed in", { path: "/drop", local: { aia_session: "s" } }],
    ["desk code", { path: "/create", local: { aia_pin: "4821" } }],
    ["shared drop link", { path: "/drop", search: "?ws=north" }],
    ["shared workspace link", { path: "/drop", search: "?workspace=north" }],
    ["saved desk", { path: "/drop", saved: [{ slug: "north" }] }],
    ["widget", { path: "/drop", rootClass: "widget" }],
    ["other page", { path: "/desk" }]
  ].forEach(function (c) {
    const r = signinPage(src, c[1]);
    if (r.threw) f.push(c[0] + " threw " + r.threw);
    else if (r.box || r.hides) f.push(c[0] + " must keep the normal page");
  });
  return f;
}
function historyFaults(html) {
  const f = [];
  const line = (String(html).match(/if\(!asked\.length\)\{[^\n]*/) || [""])[0];
  if (!line) return ["history.html empty state missing"];
  if (line.indexOf('href=\\"/login\\"') < 0) f.push("History empty state must link to /login");
  if (line.indexOf("/onboard") >= 0) f.push("History empty state must not send strangers to /onboard");
  return f;
}
function pagesLoadSigninFirst() {
  return ["drop.html", "create.html", "history.html"].filter(function (p) { return read(p).indexOf('<script src="signin-first.js"></script>') < 0; });
}

const MUTANTS = [
  ["V1 drop the everyCardHasSlug gate from readAllDesks", "queue-login.js",
    "      if (!rows || !everyCardHasSlug(rows)) return null;\n",
    "      if (!rows) return null;\n"],
  ["V3 allow an empty slug through", "queue-login.js",
    "      if (String(card.slug || \"\").trim() === \"\") return false;\n",
    "      if (!(\"slug\" in card)) return false;\n"],
  ["V5 per-desk fallback fetch loses ?workspace=", "queue-login.js",
    "          var part = await jobsForDesk(desks[i]);\n",
    "          var part = await fetch(\"/api/jobs\", { headers: headersFor(desks[i].slug) }).then(function (r) { return r.json().catch(function () { return {}; }); }).then(function (data) { return Array.isArray(data.jobs) ? data.jobs.map(function (j) { return mapCard(j, desks[i]); }) : []; });\n"],
  ["V6 drop the data.ok !== true check", "queue-login.js",
    "      if (!r.ok || !data || data.ok !== true || data.error) return null;\n",
    "      if (!r.ok || !data || data.error) return null;\n"],
  ["V8 login.html stops passing desks from the sign-in reply", "login.html",
    "              desks: data.desks,\n",
    ""],
  ["V10 force the all-desks path", "queue-login.js",
    "      if (!r.ok || !data || data.ok !== true || data.error) return null;\n      var rows = Array.isArray(data.jobs) ? data.jobs : null;\n      if (!rows || !everyCardHasSlug(rows)) return null;\n      return rows;\n",
    "      var rows = data && Array.isArray(data.jobs) ? data.jobs : [];\n      return rows;\n"],
  ["desks=all call removed", "queue-login.js",
    "    if (!tok) return null;\n    try {\n      var r = await fetch(\"/api/jobs?desks=all\", {\n",
    "    if (!tok) return null;\n    return null; try {\n      var r = await fetch(\"/api/jobs?desks=all\", {\n"],
  ["mine fallback removed when the reply is absent", "queue-login.js",
    "      var mine = await loadMine();\n      desks = mine ? fromMine(mine) : fromPhone();\n",
    "      var mine = null;\n      desks = fromPhone();\n"],
  ["scope=account reintroduced", "queue-login.js",
    "\"/api/jobs?desks=all\"",
    "\"/api/jobs?scope=account\""],
  ["per-card desk label removed", "queue-login.js",
    "      if (mode === \"all\") {\n        var lab = document.createElement(\"p\");\n        lab.className = \"queue-desk-label\";\n        sayWords(lab, deskLabelSay(j));\n        card.appendChild(lab);\n      }\n",
    ""],
  ["one-desk view not using ?workspace=", "queue-login.js",
    "      next = await jobsForDesk(desk);\n",
    "      next = [];\n"],
  ["login reply ignored so mine always runs", "queue-login.js",
    "    if (fromReply) {\n",
    "    if (fromReply && false) {\n"],
  ["login reply queue.desks ignored", "queue-login.js",
    "    if (!rows && data.queue && Array.isArray(data.queue.desks)) rows = data.queue.desks;\n",
    "    if (false && data.queue && Array.isArray(data.queue.desks)) rows = data.queue.desks;\n"],
  ["stale-load guard removed (every gen !== loadGen check)", "queue-login.js",
    "if (gen !== loadGen) return;",
    "/* no stale-load guard */",
    "all"],
  ["signed-out step goes to sign-up", "queue-login.js",
    "It keeps every desk and card in one place.\", \"/login\", \"Sign in\");",
    "It keeps every desk and card in one place.\", \"/onboard\", \"Start free\");"],
  ["signed-out step dropped to plain text", "queue-login.js",
    "    if (out) {\n      emptyState(box,",
    "    if (out) {\n      return; emptyState(box,"],
  ["signed-out keeps desk tools and picker", "queue-login.js",
    "    markSignedOut(out);\n",
    ""],
  ["signed-out class never set", "queue-login.js",
    "root.classList.toggle(\"queue-signed-out\", !!on);",
    "root.classList.toggle(\"queue-signed-out\", false);"],
  ["empty All desks goes to Create", "queue-login.js",
    "Drop a card to start.\", \"/drop\", \"Drop a card\");",
    "Drop a card to start.\", \"/create\", \"Create\");"],
  ["no-desk step goes to Drop", "queue-login.js",
    "Create a desk to start.\", \"/onboard\", \"Create a desk\");",
    "Create a desk to start.\", \"/drop\", \"Drop a card\");"],
  ["empty state shows two steps", "queue-login.js",
    "    wrap.appendChild(go);\n",
    "    wrap.appendChild(go);\n    var go2 = document.createElement(\"a\"); go2.className = \"edit\"; go2.href = \"/create\"; go2.textContent = \"Create\"; wrap.appendChild(go2);\n"],
  ["empty state has no step", "queue-login.js",
    "    wrap.appendChild(go);\n",
    ""],
  ["sign-in-first link goes to sign-up", "signin-first.js",
    "go.href = \"/login\";",
    "go.href = \"/onboard\";"],
  ["sign-in-first ignores the session", "signin-first.js",
    "if (signedIn() || widget()) return false;",
    "if (widget()) return false;"],
  ["sign-in-first blocks the widget", "signin-first.js",
    "if (signedIn() || widget()) return false;",
    "if (signedIn()) return false;"],
  ["sign-in-first blocks shared drop links", "signin-first.js",
    "if (page === \"drop\" && (sharedLink() || savedDesks())) return false;",
    "if (page === \"drop\" && savedDesks()) return false;"],
  ["sign-in-first blocks saved desks", "signin-first.js",
    "if (page === \"drop\" && (sharedLink() || savedDesks())) return false;",
    "if (page === \"drop\" && sharedLink()) return false;"],
  ["sign-in-first leaves tools showing", "signin-first.js",
    "\"html.signin-first main > :not(#signin-first){display:none!important}\" +",
    "\"\" +"],
  ["sign-in-first skips Create", "signin-first.js",
    "create: \"Create\", ",
    ""],
  ["History empty state back to /onboard", "history.html",
    "<a href=\\\"/login\\\">Sign in</a>",
    "<a href=\\\"/onboard\\\">Open a desk</a>"]
];
function applyMutant(orig, row) {
  return row[4] === "all" ? orig.split(row[2]).join(row[3]) : orig.replace(row[2], row[3]);
}

async function finish() {
  // Let floating promises settle so a late throw is recorded before the summary.
  for (let i = 0; i < 5; i++) await new Promise(function (r) { setImmediate(r); });
  if (bad) {
    console.error("check-queue-login-ui: " + okN + " ok, " + bad + " failed");
    process.exit(1);
  }
  console.log("check-queue-login-ui: " + okN + " ok, 0 failed");
}

async function behaviors() {
  const src = read("queue-login.js");
  const html = read("login.html");
  const live = await behaviorFaults(src);
  if (live.length) live.forEach(function (msg) { fail("unmutated " + msg); });
  else ok("unmutated queue-login.js passes the desk reads");
  const stored = loginBehavior(html);
  if (stored.length) stored.forEach(function (msg) { fail(msg); });
  else ok("login.html stores reply.desks and reply.queue.desks");
  const signin = read("signin-first.js");
  const historyHtml = read("history.html");
  const sf = signinFaults(signin);
  if (sf.length) sf.forEach(function (msg) { fail("unmutated " + msg); });
  else ok("signed-out Drop, Create and History show Sign in first with one /login link; shared links, widget, saved desks and signed-in keep the page");
  const hf = historyFaults(historyHtml);
  if (hf.length) hf.forEach(function (msg) { fail(msg); });
  else ok("History empty state links to /login");
  const missing = pagesLoadSigninFirst();
  if (missing.length) fail("pages must load signin-first.js: " + missing.join(", "));
  else ok("drop.html, create.html and history.html load signin-first.js");
  const SRCS = { "queue-login.js": src, "login.html": html, "signin-first.js": signin, "history.html": historyHtml };
  async function faultsFor(file, text) {
    if (file === "login.html") return loginBehavior(text);
    if (file === "signin-first.js") return signinFaults(text);
    if (file === "history.html") return historyFaults(text);
    return behaviorFaults(text);
  }

  let caught = 0;
  MUTANTS.forEach(function (row) {
    const name = row[0];
    const file = row[1];
    const find = row[2];
    const repl = row[3];
    const orig = SRCS[file];
    if (orig.indexOf(find) < 0) { fail(name + " ANCHOR GONE"); return; }
    if (row[4] !== "all" && orig.indexOf(find) !== orig.lastIndexOf(find)) { fail(name + " ANCHOR NOT UNIQUE"); return; }
    const next = applyMutant(orig, row);
    if (next === orig) { fail(name + " NO-OP"); return; }
  });
  if (bad) return;

  for (let i = 0; i < MUTANTS.length; i++) {
    const name = MUTANTS[i][0];
    const file = MUTANTS[i][1];
    const find = MUTANTS[i][2];
    const repl = MUTANTS[i][3];
    const faults = await faultsFor(file, applyMutant(SRCS[file], MUTANTS[i]));
    if (faults.length) {
      caught += 1;
      ok("caught " + name + " (" + faults[0] + ")");
    } else fail("SURVIVED " + name);
  }
  if (caught === MUTANTS.length) ok("mutants " + caught + "/" + MUTANTS.length + " caught");
  else fail("mutants " + caught + "/" + MUTANTS.length + " caught");
}


// ---------------------------------------------------------------------------------------------
// Named queues on the AIA account (GET/POST /api/queues; picker, open, forget in queue-login.js).
// Old phone rows in aia_queues (desk-switch.js) move to the account once, quietly.
// Real desk-switch.js and queue-login.js run together in a small DOM that can click, against a stub of
// api/queues.js at Switch's tip 55742d2d built from its contract (line numbers below are in that file).
// Each assert group (N1..N10 from #613, A1..A6 for the account) is named so the drop proofs can say
// which group must fail when its code is gone. This section runs on its own, even when an earlier part
// of this check failed.
const EAST = { slug: "east", name: "East Shop" };
const NQ_NEW = [
  "Name these desks",
  "Name this queue",
  "For example, Front counter",
  "Save",
  "Cancel",
  "Forget this queue",
  " in this queue.",
  ". Drop a card to start.",
  "A queue is a set of desks on your AIA account.",
  "Give this a name.",
  "Pick at least one desk.",
  "This account already has 12 queues.",
  "Couldn't save. Try again.",
  "Couldn't load. Try again."
];
// #613 phone lines that this slice replaces; they must be gone from the screen code.
const NQ_GONE = [
  "A queue is a set of desks. It stays on this phone. Nothing is sent.",
  "This phone already has 12 queues."
];
const NQ_SOME = "Couldn't load every desk, so some cards may be missing. Try again.";
const NQ_FAILED = "Couldn't load your Queue. Try again.";
const AQ_SAVE_FAILED = "Couldn't save. Try again.";
const AQ_LOAD_FAILED = "Couldn't load. Try again.";
const AQ_FULL = "This account already has 12 queues.";

// Visible queue-string set in queue-login.js. After comments are stripped, a literal is
// visible copy if it is a phrase (a letter, whitespace, then a letter) or a single
// capitalised word that may end in ".", "!" or "?", and it is not CSS, a selector, a
// URL, or code (does not start with "#", ".", "[", "/", or "@"; does not contain "{",
// "}", "=" or ";"; is not a kebab-case token or a data-* / application/* string; does
// not start with a lowercase letter). That is the full set of on-screen Queue words,
// including the #613 labels still in use and the 4 account-queue lines. A 5th line
// such as "Forgotten." must fail the pin.
const NQ_VISIBLE = [
  " in this Queue.",
  " in this queue.",
  "A queue is a set of desks on your AIA account.",
  "Accept",
  "Add a desk",
  "All desks",
  "Cancel",
  "Card",
  "Could not reach AIA. Nothing changed.",
  "Couldn't load every desk, so some cards may be missing. Try again.",
  "Couldn't load your Queue. Try again.",
  "Couldn't load. Try again.",
  "Couldn't refresh. Trying again soon.",
  "Couldn't save. Try again.",
  "Create a desk",
  "Desk",
  "Desks in this Queue",
  "Done",
  "Drafted",
  "Drop a card",
  "Every desk in this Queue.",
  "For example, Front counter",
  "Forget this queue",
  "Give this a name.",
  "Keep the card",
  "Kill",
  "Loading your Queue…",
  "Name these desks",
  "Name this queue",
  "Needs you",
  "No desks in this Queue yet. Create a desk to start.",
  "Nothing changed.",
  "Nothing waiting in ",
  "Nothing waiting in this Queue. Drop a card to start.",
  "Nothing waiting on ",
  "Open",
  "Pause",
  "Pick at least one desk.",
  "Pick this desk in the Queue to decide.",
  "Running",
  "Save",
  "Sent",
  "Show this desk",
  "Sign in",
  "Sign in to see your Queue. It keeps every desk and card in one place.",
  "Stop",
  "Stop?",
  "Stopped",
  "This account already has 12 queues.",
  "This desk",
  "Try again",
  "Up to date",
  "Updated just now",
  "Waiting on a person",
  "Waiting on the owner",
  "Yes",
  // #616 job view and #618 ID strip, as they are in queue-login.js on main cc6aba50.
  // Decision cards D4 (James-approved lines 1, 4 and 6, Route 1 OK by Build lead and Probe).
  "Recommended",
  "Pick one. Your pick is saved. Nothing is sent.",
  "Your decisions on this desk are saved, with what was recommended. The desk owner can see them.",
  "Action",
  "After a Yes",
  "Booking",
  "Build",
  "Call",
  "Captured",
  "Captured.",
  "Custom",
  "Delivery",
  "Drops",
  "Email",
  "Errand",
  "Estimate",
  "Files",
  "Form",
  "From a member",
  "From chat",
  "From email",
  "From the site",
  "From you",
  "Groceries",
  "History",
  "Idea",
  "Invoice",
  "Keys",
  "List",
  "Message",
  "Note",
  "Output",
  "Package",
  "Photo",
  "Pickup",
  "Project",
  "Quote",
  "Reminder",
  "Repair",
  "Request",
  "Return",
  "Ride",
  "School",
  "Showing the last 3. The rest are in History.",
  "Site",
  "Task",
  "Text"
];

function nqStripComments(s) {
  let out = "", i = 0;
  while (i < s.length) {
    if (s.startsWith("//", i)) { while (i < s.length && s[i] !== "\n") i++; continue; }
    if (s.startsWith("/*", i)) { const j = s.indexOf("*/", i + 2); i = j < 0 ? s.length : j + 2; continue; }
    const c = s[i];
    if (c === '"' || c === "'") {
      const q = c; out += c; i++;
      while (i < s.length) {
        if (s[i] === "\\") { out += s.slice(i, i + 2); i += 2; continue; }
        out += s[i];
        if (s[i] === q) { i++; break; }
        i++;
      }
      continue;
    }
    out += c; i++;
  }
  return out;
}
function nqUnescape(s) {
  return s.replace(/\\u([0-9a-fA-F]{4})/g, function (_, h) { return String.fromCharCode(parseInt(h, 16)); })
    .replace(/\\x([0-9a-fA-F]{2})/g, function (_, h) { return String.fromCharCode(parseInt(h, 16)); })
    .replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\t/g, "\t")
    .replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
}
function nqVisibleStrings(src) {
  const re = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'/g;
  const out = {};
  const clean = nqStripComments(src);
  let m;
  while ((m = re.exec(clean))) {
    const t = nqUnescape(m[1] != null ? m[1] : m[2]);
    if (!/[A-Za-z].*\s.*[A-Za-z]|^[A-Z][a-z]+[.!?]?$/.test(t)) continue;
    if (/^[#.\\[/@]|[{}=;]|^\\w+-\\w+$|^data-|application\//.test(t)) continue;
    if (/^[a-z]/.test(t)) continue;
    out[t] = true;
  }
  return Object.keys(out).sort();
}

// Second source scan: every "...", '...' and `...` literal, comments skipped. A template literal with a
// letter, or a quoted literal that starts lower case and has two words, counts as words unless it is a
// class name or selector (className =, classList, querySelector, closest, controlButton's class) or CSS
// ({...} rules). The set is pinned (NQ_SOURCE_LOWER, empty on main cc6aba50 and on #615). Also flags a
// CSS content:"..." with words.
const NQ_SOURCE_LOWER = [];
function nqLiterals(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    if (src.startsWith("//", i)) { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (src.startsWith("/*", i)) { const j = src.indexOf("*/", i + 2); i = j < 0 ? src.length : j + 2; continue; }
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1, raw = "";
      while (j < src.length && src[j] !== c) {
        if (src[j] === "\\") { raw += src.slice(j, j + 2); j += 2; continue; }
        if (c !== "`" && src[j] === "\n") break;
        raw += src[j]; j++;
      }
      out.push({ q: c, text: nqUnescape(raw), before: src.slice(Math.max(0, i - 48), i) });
      i = j + 1;
      continue;
    }
    i++;
  }
  return out;
}
function nqLowerStrings(src) {
  const found = {};
  nqLiterals(src).forEach(function (l) {
    const t = l.text;
    const cssWords = nqCssContent(t).filter(function (x) { return /[A-Za-z]/.test(x); });
    cssWords.forEach(function (x) { found["css content: " + x] = true; });
    if (/[{}]/.test(t) && /:/.test(t)) return; // CSS rules
    if (/(className\s*=\s*|classList\.\w+\(\s*|querySelector(All)?\(\s*|closest\(\s*|matches\(\s*|controlButton\(\s*)$/.test(l.before)) return;
    if (l.q === "`") { if (/[A-Za-z]/.test(t)) found[t] = true; return; }
    if (/^[a-z]/.test(t) && /[A-Za-z]\s+[A-Za-z]/.test(t)) found[t] = true;
  });
  return Object.keys(found).sort();
}

// ---- Round 8: one approved word path. Sink scan (every DOM text write outside say()), SAY_WORDS table
// check (every key/value approved, key == value), and say() key/slot check (literal keys must be table
// keys; other key/slot expressions must be a listed source). The one named exception is the <style>
// element text `css.textContent =` (CSS rules only, no content: words); it must appear exactly once.
// Minimal JS tokenizer for the sink scan: comments, strings, templates, regex literals, punctuation, words.
function nqTokenize(src) {
  const toks = [];
  let i = 0;
  const n = src.length;
  function prevSig() { for (let k = toks.length - 1; k >= 0; k--) if (toks[k].t !== "nl") return toks[k]; return null; }
  function regexAllowed() {
    const p = prevSig();
    if (!p) return true;
    if (p.t === "word") return /^(return|typeof|instanceof|in|of|new|delete|void|throw|case|do|else|yield|await)$/.test(p.v);
    if (p.t === "punct") return !/^[)\]}]$/.test(p.v) && p.v !== "++" && p.v !== "--";
    return false;
  }
  while (i < n) {
    const c = src[i];
    if (c === "\n") { toks.push({ t: "nl", v: "\n", i: i }); i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (src.startsWith("//", i)) { while (i < n && src[i] !== "\n") i++; continue; }
    if (src.startsWith("/*", i)) { const j = src.indexOf("*/", i + 2); i = j < 0 ? n : j + 2; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1, raw = "";
      while (j < n && src[j] !== c) { if (src[j] === "\\") { raw += src.slice(j, j + 2); j += 2; continue; } raw += src[j]; j++; }
      toks.push({ t: "str", v: raw, q: c, i: i }); i = j + 1; continue;
    }
    if (c === "`") {
      // template: parts of text and ${} expressions (expressions tokenized inline, marked depth)
      let j = i + 1, raw = "";
      const start = i;
      const parts = [];
      while (j < n && src[j] !== "`") {
        if (src[j] === "\\") { raw += src.slice(j, j + 2); j += 2; continue; }
        if (src.startsWith("${", j)) {
          parts.push({ text: raw }); raw = "";
          let depth = 1, k = j + 2;
          while (k < n && depth) { if (src[k] === "{") depth++; else if (src[k] === "}") depth--; if (depth) k++; }
          parts.push({ expr: src.slice(j + 2, k) });
          j = k + 1; continue;
        }
        raw += src[j]; j++;
      }
      parts.push({ text: raw });
      toks.push({ t: "tpl", parts: parts, i: start }); i = j + 1; continue;
    }
    if (c === "/" && regexAllowed()) {
      let j = i + 1, cls = false;
      while (j < n) {
        if (src[j] === "\\") { j += 2; continue; }
        if (src[j] === "[") cls = true;
        else if (src[j] === "]") cls = false;
        else if (src[j] === "/" && !cls) break;
        else if (src[j] === "\n") break;
        j++;
      }
      j++; while (j < n && /[a-z]/.test(src[j])) j++;
      toks.push({ t: "regex", v: src.slice(i, j), i: i }); i = j; continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1; while (j < n && /[\w$]/.test(src[j])) j++;
      toks.push({ t: "word", v: src.slice(i, j), i: i }); i = j; continue;
    }
    if (/[0-9]/.test(c)) {
      let j = i + 1; while (j < n && /[\w.]/.test(src[j])) j++;
      toks.push({ t: "num", v: src.slice(i, j), i: i }); i = j; continue;
    }
    const three = src.slice(i, i + 3), two = src.slice(i, i + 2);
    if (["===", "!==", "**=", "...", ">>>", "&&=", "||=", "??="].includes(three)) { toks.push({ t: "punct", v: three, i: i }); i += 3; continue; }
    if (["==", "!=", "<=", ">=", "&&", "||", "??", "=>", "++", "--", "+=", "-=", "*=", "/=", "**", "?.", "<<", ">>"].includes(two)) { toks.push({ t: "punct", v: two, i: i }); i += 2; continue; }
    toks.push({ t: "punct", v: c, i: i }); i++;
  }
  return toks;
}
function nqTok(src) { return nqTokenize(src).filter(function (t) { return t.t !== "nl"; }); }
function lineOf(src, i) { let n = 1; for (let k = 0; k < i; k++) if (src[k] === "\n") n++; return n; }
function helperRange(src) {
  const a = src.indexOf("// SAY-HELPER-BEGIN"), b = src.indexOf("// SAY-HELPER-END");
  return a >= 0 && b > a ? [a, b] : null;
}
function nqUnesc(raw) {
  return raw.replace(/\\u([0-9a-fA-F]{4})/g, function (_, h) { return String.fromCharCode(parseInt(h, 16)); })
    .replace(/\\x([0-9a-fA-F]{2})/g, function (_, h) { return String.fromCharCode(parseInt(h, 16)); })
    .replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\t/g, "\t")
    .replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
}
function argsOf(T, open) {
  const args = []; let depth = 0, cur = [];
  for (let k = open; k < T.length; k++) {
    const t = T[k];
    if (t.t === "punct" && "([{".includes(t.v)) { depth++; if (depth === 1) continue; }
    if (t.t === "punct" && ")]}".includes(t.v)) { depth--; if (depth === 0) { if (cur.length) args.push(cur); return { args: args, end: k }; continue; } }
    if (t.t === "punct" && t.v === "," && depth === 1) { args.push(cur); cur = []; continue; }
    cur.push(t);
  }
  return { args: args, end: T.length };
}
const isStr = function (t) { return t && (t.t === "str" || t.t === "tpl"); };
const litVal = function (t) { return t.t === "str" ? nqUnesc(t.v) : t.parts.map(function (p) { return p.text != null ? nqUnesc(p.text) : "${}"; }).join(""); };
function txt(ts) {
  return ts.map(function (t) { return t.t === "str" ? JSON.stringify(litVal(t)) : t.t === "tpl" ? "`" + litVal(t) + "`" : t.v; }).join(" ");
}

// ---------------- sink scan ----------------
const ASSIGN = ["=", "+=", "-=", "*=", "/=", "||=", "&&=", "??="];
const TEXT_PROPS = ["textContent", "innerText", "innerHTML", "outerHTML", "nodeValue", "data"];
const INSERT_METHODS = ["append", "prepend", "before", "after", "replaceWith", "replaceChildren"];
const ARIA_STATE = {
  "aria-hidden": ["true", "false"], "aria-pressed": ["true", "false", "mixed"], "aria-live": ["polite", "assertive", "off"],
  "aria-expanded": ["true", "false"], "aria-selected": ["true", "false"], "aria-checked": ["true", "false", "mixed"],
  "aria-disabled": ["true", "false"], "aria-busy": ["true", "false"], "aria-modal": ["true", "false"],
  "aria-current": ["true", "false", "page", "step", "location", "date", "time"]
};
const SHOWN_ATTR = /^(title|placeholder|alt|aria-.+|label)$/i;

function nqSinkFaults(file, src) {
  const f = [];
  const T = nqTok(src);
  const hr = file === "queue-login.js" ? helperRange(src) : null;
  if (file === "queue-login.js" && !hr) f.push(file + ": sink scan: SAY-HELPER markers missing");
  const inHelper = function (t) { return hr && t.i >= hr[0] && t.i < hr[1]; };
  let cssSites = 0;
  const P = function (k, v) { return T[k] && T[k].t === "punct" && T[k].v === v; };
  const W = function (k, v) { return T[k] && T[k].t === "word" && T[k].v === v; };
  for (let k = 0; k < T.length; k++) {
    const t = T[k];
    let at = null;
    const AT = function () { if (at === null) at = file + ":" + lineOf(src, t.i); return at; };
    let prop = null, after = -1;
    if (P(k, ".") && T[k + 1] && T[k + 1].t === "word") { prop = T[k + 1].v; after = k + 2; }
    else if (P(k, "[") && T[k + 1] && T[k + 1].t === "str" && P(k + 2, "]")) { prop = litVal(T[k + 1]); after = k + 3; }
    if (prop !== null && T[after] && T[after].t === "punct" && ASSIGN.includes(T[after].v) && !inHelper(t)) {
      const recv = T[k - 1];
      if (TEXT_PROPS.includes(prop) || (prop === "value" && !(recv && recv.t === "word" && /Event$/.test(recv.v)))) {
        if (file === "queue-login.js" && prop === "textContent" && recv && recv.t === "word" && recv.v === "css") cssSites++;
        else f.push(AT() + ": sink scan: ." + prop + " " + T[after].v + " outside say()");
      }
      if (prop === "title" && recv && recv.t === "word" && recv.v === "document") f.push(AT() + ": sink scan: document.title " + T[after].v);
    }
    if (W(k, "defineProperty") && P(k + 1, "(")) {
      const a = argsOf(T, k + 1).args;
      if (a[1] && a[1].length === 1 && isStr(a[1][0]) && TEXT_PROPS.concat(["value", "title"]).includes(litVal(a[1][0]))) f.push(AT() + ": sink scan: defineProperty on " + litVal(a[1][0]));
    }
    if (t.t === "word" && P(k + 1, "(") && !inHelper(t)) {
      const nm = t.v;
      const dot = P(k - 1, ".") || P(k - 1, "]");
      const isDecl = T[k - 1] && T[k - 1].t === "word" && T[k - 1].v === "function";
      if (/^insertAdjacent/.test(nm) && dot) f.push(AT() + ": sink scan: " + nm + "() outside say()");
      if (nm === "createTextNode" && dot) f.push(AT() + ": sink scan: createTextNode() outside say()");
      if (["setAttribute", "setAttributeNS"].includes(nm) && dot) {
        const a = argsOf(T, k + 1).args;
        const ai = nm === "setAttributeNS" ? 1 : 0;
        const an = a[ai] && a[ai].length === 1 && a[ai][0].t === "str" ? litVal(a[ai][0]) : null;
        if (an !== null && SHOWN_ATTR.test(an)) {
          const stateOk = ARIA_STATE[an.toLowerCase()];
          const vals = a[ai + 1] || [];
          const allState = stateOk && vals.some(isStr) && vals.every(function (x) { return x.t === "str" ? stateOk.includes(litVal(x)) : (x.t !== "tpl" && !(x.t === "word" && ["String", "concat", "join"].includes(x.v))); });
          if (!allState) f.push(AT() + ": sink scan: " + nm + "(\"" + an + "\") outside say()");
        }
      }
      if (["alert", "confirm", "prompt"].includes(nm) && !dot && !isDecl) f.push(AT() + ": sink scan: " + nm + "()");
      if (INSERT_METHODS.includes(nm) && dot) {
        const a = argsOf(T, k + 1).args;
        if (a.some(function (x) { return x.some(isStr); })) f.push(AT() + ": sink scan: " + nm + "() with a string outside say()");
      }
    }
    if (W(k, "Text") && T[k - 1] && T[k - 1].t === "word" && T[k - 1].v === "new" && !inHelper(t)) f.push(AT() + ": sink scan: new Text()");
  }
  if (file === "queue-login.js" && hr && cssSites !== 1) f.push(file + ": sink scan: expected exactly 1 named CSS exception (css.textContent =), saw " + cssSites);
  return f;
}

// ---------------- SAY_WORDS table ----------------
function nqTableCheck(src, approved) {
  const f = [];
  const T = nqTok(src);
  let start = -1;
  for (let k = 0; k < T.length; k++) {
    if (T[k].t === "word" && T[k].v === "SAY_WORDS" && T[k + 1] && T[k + 1].v === "=" && T[k + 2] && T[k + 2].v === "{") { start = k + 2; break; }
  }
  const keys = new Set();
  if (start < 0) { f.push("queue-login.js: table check: SAY_WORDS not found"); return { f: f, keys: keys }; }
  const hr = helperRange(src);
  if (!hr || T[start].i < hr[0] || T[start].i > hr[1]) f.push("queue-login.js: table check: SAY_WORDS is outside the SAY-HELPER markers");
  let k = start + 1, n = 0;
  while (k < T.length && !(T[k].t === "punct" && T[k].v === "}")) {
    const key = T[k], val = T[k + 2];
    if (!key || key.t !== "str" || !(T[k + 1] && T[k + 1].v === ":") || !val || val.t !== "str") {
      f.push("queue-login.js:" + lineOf(src, (key || T[start]).i) + ": table check: SAY_WORDS entry is not \"literal\": \"literal\""); break;
    }
    const kv = litVal(key), vv = litVal(val);
    n++;
    keys.add(kv);
    if (!approved(kv)) f.push("queue-login.js:" + lineOf(src, key.i) + ": table check: key not approved " + JSON.stringify(kv));
    if (!approved(vv)) f.push("queue-login.js:" + lineOf(src, key.i) + ": table check: value not approved " + JSON.stringify(vv));
    if (kv !== vv) f.push("queue-login.js:" + lineOf(src, key.i) + ": table check: key differs from its value " + JSON.stringify(kv) + " / " + JSON.stringify(vv));
    k += 3;
    if (T[k] && T[k].v === ",") k++;
    else if (!(T[k] && T[k].v === "}")) { f.push("queue-login.js:" + lineOf(src, T[k].i) + ": table check: bad SAY_WORDS entry separator"); break; }
  }
  // no later writes to SAY_WORDS
  for (let j = 0; j < T.length; j++) {
    if (T[j].t === "word" && T[j].v === "SAY_WORDS" && j !== start - 2) {
      const nx = T[j + 1];
      if (nx && ((nx.t === "punct" && ASSIGN.includes(nx.v)) || ((nx.v === "." || nx.v === "[") ))) {
        // SAY_WORDS.x = / SAY_WORDS[x] = / Object.assign(SAY_WORDS
        let m = j + 1, depth = 0;
        while (T[m] && !(depth === 0 && T[m].t === "punct" && [";", ",", ")", "}"].includes(T[m].v))) { if ("([{".includes(T[m].v)) depth++; if (")]}".includes(T[m].v)) depth--; m++; }
        const seg = T.slice(j + 1, m);
        if (seg.some(function (x) { return x.t === "punct" && ASSIGN.includes(x.v); })) f.push("queue-login.js:" + lineOf(src, T[j].i) + ": table check: SAY_WORDS changed after its definition");
      }
      if (T[j - 1] && T[j - 1].t === "word" && T[j - 1].v === "delete") f.push("queue-login.js:" + lineOf(src, T[j].i) + ": table check: SAY_WORDS entry deleted");
    }
  }
  return { f: f, keys: keys, entries: n };
}

// ---------------- say() key and slot check ----------------
// Calls whose argument carries a table key (or words object), by argument index.
const KEY_CALLS = { say: [1], sayKey: [0], sayWords: [1], namedButton: [2], emptyState: [1, 3], errorState: [1], setLiveStatus: [0], controlButton: [4], jobPart: [1] };
// Key-returning helpers: their return values / sayKey keys must be keys too.
const KEY_FUNCS = ["idFromSay", "deskLabelSay", "bannerSay", "statusLineSay", "cardTitleSay", "cardNextSay"];
const KEY_CONSTS = ["ALL_BANNER", "NAME_OPEN", "NAME_HEAD", "NAME_HINT", "NAME_HELP", "NAME_SAVE", "NAME_CANCEL", "NAME_FORGET", "QUEUES_LOAD_FAILED", "LOAD_FAILED", "SOME_FAILED", "LIVE_OK", "LIVE_NOW", "LIVE_FAIL", "NOTHING_CHANGED", "NO_REACH", "STATE_NEEDS", "STATE_DRAFTED", "STATE_RUNNING", "STATE_DONE", "ID_CARD", "PART_ACTION", "PART_HISTORY", "PART_INPUT", "PART_OUTPUT", "HISTORY_MORE"];
// Non-literal key sources: values that are approved words or come from the table.
const KEY_SOURCES = [
  "NAME_ERRORS [ code ] || NAME_ERRORS . save", "NAME_ERRORS [ code ]", "NAME_ERRORS . save",
  "queueState ( j )", "statusLine ( j )", "plainStatus ( j && j . status )", "plainStatus ( s )",
  "p . word", "label", "key", "namedNote", "text", "words", "w . k", "p . deskSay . k", "p . fromSay . k", "words . k"
];
// Whole key expressions that contain a ternary (checked as one piece).
const KEY_WHOLE = [
  "openQueue ? sayKey ( \"Nothing waiting in {}. Drop a card to start.\" , [ openQueue . name ] ) : named ? sayKey ( \"Nothing waiting on {}. Drop a card to start.\" , [ named . name ] ) : \"Nothing waiting in this Queue. Drop a card to start.\""
];
// Slot sources: data the page was handed (never built words).
const SLOT_SOURCES = [
  "d . name", "d . slug", "j . title || \"\"", "j . title", "p . letter", "row . label", "row . quote", "row . time", "slug", "text",
  "String ( raw )", "j . needLine", "j . next", "known . name", "mode", "name", "named . name", "openQueue . name", "q . name", "row . name",
  "p . deskSay . s", "p . fromSay . s", "w . s", "words . s"
];

// split token list at top-level punct
function splitTop(ts, ops) {
  const parts = []; let depth = 0, cur = [];
  for (let k = 0; k < ts.length; k++) {
    const t = ts[k];
    if (t.t === "punct" && "([{".includes(t.v)) depth++;
    if (t.t === "punct" && ")]}".includes(t.v)) depth--;
    if (depth === 0 && t.t === "punct" && ops.includes(t.v)) { parts.push({ sep: t.v, items: cur }); cur = []; continue; }
    cur.push(t);
  }
  parts.push({ sep: null, items: cur });
  return parts;
}
function checkKeyExpr(ts, keys, where, f) {
  if (!ts.length) return;
  if (KEY_WHOLE.includes(txt(ts))) return;
  // ternary
  const q = splitTop(ts, ["?"]);
  if (q.length > 1) {
    const rest = q.slice(1).reduce(function (a, p) { return a.concat(p.items); }, []);
    const c = splitTop(rest, [":"]);
    if (c.length < 2) { f.push(where + ": key check: bad ternary in key " + txt(ts)); return; }
    for (let i = 0; i < c.length; i++) checkKeyExpr(c[i].items, keys, where, f);
    return;
  }
  const o = splitTop(ts, ["||"]);
  if (o.length > 1) { o.forEach(function (p) { checkKeyExpr(p.items, keys, where, f); }); return; }
  if (ts.length >= 2 && ts[0].t === "punct" && ts[0].v === "(" && ts[ts.length - 1].v === ")") { checkKeyExpr(ts.slice(1, -1), keys, where, f); return; }
  if (ts.length === 1 && ts[0].t === "str") {
    const v = litVal(ts[0]);
    if (!keys.has(v)) f.push(where + ": key check: key not in SAY_WORDS " + JSON.stringify(v));
    return;
  }
  // sayKey(...) : its key is checked as a call of its own
  if (ts[0].t === "word" && ts[0].v === "sayKey" && ts[1] && ts[1].v === "(") return;
  if (KEY_FUNCS.concat(["queueState", "statusLine"]).includes(ts[0].t === "word" ? ts[0].v : "") && ts[1] && ts[1].v === "(") return;
  const s = txt(ts);
  if (KEY_CONSTS.includes(s) || KEY_SOURCES.includes(s)) return;
  f.push(where + ": key check: key expression not allowed " + s);
}
function checkSlotExpr(ts, keys, where, f) {
  if (!ts.length || (ts.length === 1 && ts[0].t === "word" && ts[0].v === "null")) return;
  if (!(ts[0].t === "punct" && ts[0].v === "[" && ts[ts.length - 1].v === "]")) { 
    const s = txt(ts);
    if (SLOT_SOURCES.includes(s)) return;
    f.push(where + ": slot check: slot expression not allowed " + s); return;
  }
  const inner = ts.slice(1, -1);
  splitTop(inner, [","]).forEach(function (p) {
    const it = p.items;
    if (!it.length) return;
    // sayKey(...) slot: checked as its own call
    if (it[0].t === "word" && it[0].v === "sayKey" && it[1] && it[1].v === "(") return;
    if (it.some(isStr)) {
      // literal slot allowed only if it is a table key ("")
      const lits = it.filter(isStr);
      const joined = txt(it);
      if (SLOT_SOURCES.includes(joined)) return;
      if (lits.every(function (x) { return keys.has(litVal(x)); }) && !/[+`]/.test(joined)) return;
      f.push(where + ": slot check: literal in a slot " + joined); return;
    }
    const s = txt(it);
    if (SLOT_SOURCES.includes(s)) return;
    f.push(where + ": slot check: slot expression not allowed " + s);
  });
}
function funcBody(T, name) {
  for (let k = 0; k < T.length; k++) {
    if (T[k].t === "word" && T[k].v === "function" && T[k + 1] && T[k + 1].v === name) {
      let m = k + 2; while (T[m] && T[m].v !== "{") m++;
      let depth = 0, e = m;
      for (; e < T.length; e++) { if (T[e].v === "{") depth++; if (T[e].v === "}") { depth--; if (!depth) break; } }
      return T.slice(m + 1, e);
    }
  }
  return null;
}
function nqKeyFaults(file, src, keys) {
  const f = [];
  const T = nqTok(src);
  const hr = helperRange(src);
  for (let k = 0; k < T.length; k++) {
    const t = T[k];
    if (t.t !== "word" || !KEY_CALLS.hasOwnProperty(t.v)) continue;
    if (!(T[k + 1] && T[k + 1].v === "(")) continue;
    if (T[k - 1] && T[k - 1].t === "word" && T[k - 1].v === "function") continue;
    if (T[k - 1] && T[k - 1].v === ".") continue;
    if (hr && t.i >= hr[0] && t.i < hr[1]) continue;
    const a = argsOf(T, k + 1).args;
    const where = file + ":" + lineOf(src, t.i) + " " + t.v + "()";
    KEY_CALLS[t.v].forEach(function (idx) { if (a[idx]) checkKeyExpr(a[idx], keys, where, f); });
    if (t.v === "say" || t.v === "sayKey") { const si = t.v === "say" ? 2 : 1; if (a[si]) checkSlotExpr(a[si], keys, where, f); }
    // how argument of say(): attribute name must be a shown attribute or 1 (value)
    if (t.v === "say" && a[3]) {
      const h = a[3];
      const ok = (h.length === 1 && ((h[0].t === "str" && /^(aria-label|placeholder|title)$/.test(litVal(h[0]))) || (h[0].t === "num" && h[0].v === "1"))) || txt(h) === "how";
      if (!ok) f.push(where + ": key check: say() how argument not allowed " + txt(h));
    }
  }
  if (file === "queue-login.js") {
    KEY_FUNCS.forEach(function (fn) {
      const body = funcBody(T, fn);
      if (!body) { f.push(file + ": key check: key helper " + fn + " missing"); return; }
      for (let k = 0; k < body.length; k++) {
        if (body[k].t === "word" && body[k].v === "return") {
          let m = k + 1, depth = 0; const ex = [];
          while (body[m] && !(depth === 0 && body[m].t === "punct" && body[m].v === ";")) { if ("([{".includes(body[m].v)) depth++; if (")]}".includes(body[m].v)) depth--; ex.push(body[m]); m++; }
          checkKeyExpr(ex, keys, file + ":" + lineOf(src, body[k].i) + " " + fn + " return", f);
        }
      }
    });
  }
  return f;
}

function nqSayScan(srcs, approved) {
  const f = [];
  const ql = srcs["queue-login.js"], ds = srcs["desk-switch.js"];
  f.push.apply(f, nqSinkFaults("queue-login.js", ql));
  f.push.apply(f, nqSinkFaults("desk-switch.js", ds));
  const tb = nqTableCheck(ql, approved);
  f.push.apply(f, tb.f);
  f.push.apply(f, nqKeyFaults("queue-login.js", ql, tb.keys));
  return f;
}

// Allow-list source scan. Every "...", '...' and `...` literal with a letter in queue-login.js and
// desk-switch.js must be an approved on-screen string (NQ_VISIBLE, NQ_MAIN_SHOWN, NQ_SOURCE_SHOWN) or a
// listed non-visible token (NQ_SOURCE_TOKENS: classes, selectors, ids, attribute and storage keys, API
// paths, header and event names, kinds, CSS rules). Both lists were taken from queue-login.js and
// desk-switch.js as they are on main cc6aba50 (0 unlisted there); NQ_SOURCE_TOKENS_615 are the 10
// non-visible tokens #615 adds ("full" is already a main token). Pieces of a join or concat are literals too, so they are checked one by one.
// On-screen pieces on main cc6aba50 that the visible list above does not hold (joins, phone lines #615 retires, desk steps).
const NQ_SOURCE_SHOWN = [
  "A queue is a set of desks. It stays on this phone. Nothing is sent.",
  "This phone already has 12 queues.",
  "From ",
  " on ",
  "All desks · ",
  "No desk",
  "Capture",
  "Qualify",
  "Do",
  "Collect",
  "Follow",
  ". Stop closes this card. It can't take back anything already sent.",
  ". Nothing goes out.",
  ". Drop a card to start."
];
// Non-visible tokens on main cc6aba50.
const NQ_SOURCE_TOKENS = [
  "aia_queue_login_reply",
  "all",
  "function",
  "aia_session",
  "aia_pin",
  "Content-Type",
  "application/json",
  "aia_ws",
  "X-Session",
  "X-Workspace",
  "X-Pin",
  "workspace",
  "desks",
  "exception",
  "held",
  "waiting",
  "shipped",
  "killed",
  "object",
  "string",
  "out",
  "writeback",
  "sheet",
  "sheet-card",
  "yes",
  "stop",
  "kill",
  "button",
  "data-queue-on",
  "div",
  "row queue-controls",
  "data-queue-controls",
  "go q-yes",
  "data-queue-yes",
  "kill q-stop",
  "data-queue-stop",
  "kill q-kill",
  "data-queue-kill",
  "p",
  "meta queue-state",
  "data-queue-state",
  "walk-in",
  "return",
  "package",
  "person",
  "paper",
  "everyday",
  "widget",
  "card",
  "plain",
  "you",
  "drop",
  "desk",
  "onboard",
  "member",
  "email",
  "desk-chat",
  "then",
  "queue-idface",
  "data-queue-idface",
  "data-queue-kind",
  "data-queue-tint",
  "span",
  "queue-id-mark",
  "aria-hidden",
  "true",
  "queue-id-info",
  "queue-id-kind",
  "queue-id-from",
  "queue-id-desk",
  "ask",
  "rec",
  "short",
  "numeric",
  "2-digit",
  "T",
  "[object Date]",
  "queue-part",
  "data-queue-part",
  "queue-part-label",
  "queue-job",
  "data-queue-job",
  "action",
  "history",
  "ol",
  "queue-history",
  "li",
  "meta",
  "data-queue-history-more",
  "input",
  "queue-part-text",
  "output",
  "aia_name",
  "aia_role",
  "/api/jobs",
  "POST",
  "queue-all-cards",
  "data-queue-card",
  "data-queue-tap-note",
  "role",
  "status",
  "ship",
  "h3",
  "row",
  "data-queue-stop-confirm",
  "edit",
  "click",
  "on",
  "owner",
  "queue-login-css",
  "style",
  "#queue-desk-picker{margin:0 0 12px}",
  "#queue-desk-picker .queue-picker-label{font-weight:800;margin:0 0 8px;color:var(--heading,#0a4f4f)}",
  "#queue-desk-picker .queue-picker-row,#queue-desk-buttons{display:flex;flex-wrap:wrap;gap:8px;align-items:center}",
  "#queue-desk-picker button,#queue-desk-picker a{min-height:44px;border-radius:999px;border:1px solid var(--line,#d5e0e0);background:var(--card,#fff);color:inherit;font:700 14px/1.2 inherit;padding:8px 14px;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center}",
  "#queue-desk-picker button.on{background:#0d6b6b;color:#fff;border-color:#0d6b6b}",
  "#queue-all-cards .item{background:var(--card,#fff);border:1px solid var(--line,#d5e0e0);border-radius:14px;padding:14px;margin:10px 0}",
  "#queue-all-cards h3{margin:4px 0;font-size:1.05rem}",
  "#queue-all-cards .meta{font-size:13px;color:var(--muted,#5c6b73);margin:0 0 8px}",
  "#queue-all-cards .queue-desk-label{display:block;font-size:12px;font-weight:700;color:var(--muted,#5c6b73);margin:0 0 4px}",
  "#queue-all-cards .queue-idface{display:flex;gap:10px;align-items:center;margin:-14px -14px 10px;padding:10px 14px;border-bottom:1px solid var(--line,#d5e0e0);border-radius:14px 14px 0 0;background:var(--card,#fff);background:color-mix(in srgb,#0d6b6b 12%,var(--card,#fff))}",
  "#queue-all-cards .queue-idface[data-queue-tint=person]{background:var(--card,#fff);background:color-mix(in srgb,#1a5f8a 14%,var(--card,#fff))}",
  "#queue-all-cards .queue-idface[data-queue-tint=paper]{background:var(--card,#fff);background:color-mix(in srgb,#6b4f1a 12%,var(--card,#fff))}",
  "#queue-all-cards .queue-idface[data-queue-tint=everyday]{background:var(--card,#fff);background:color-mix(in srgb,#2e6b2e 12%,var(--card,#fff))}",
  "#queue-all-cards .queue-id-mark{flex:0 0 36px;width:36px;height:36px;border-radius:50%;background:#0d6b6b;color:#fff;font:800 16px/36px system-ui,sans-serif;text-align:center}",
  "#queue-all-cards .queue-idface[data-queue-tint=person] .queue-id-mark{background:#1a5f8a}",
  "#queue-all-cards .queue-idface[data-queue-tint=paper] .queue-id-mark{background:#6b4f1a}",
  "#queue-all-cards .queue-idface[data-queue-tint=everyday] .queue-id-mark{background:#2e6b2e}",
  "#queue-all-cards .queue-id-info{min-width:0}",
  "#queue-all-cards .queue-id-kind{font-size:14px;font-weight:800;color:var(--heading,#0a4f4f);margin:0}",
  "#queue-all-cards .queue-id-from,#queue-all-cards .queue-id-desk{font-size:13px;color:var(--ink,#1a2332);margin:0;overflow-wrap:anywhere}",
  "#queue-all-cards .queue-idface ~ .queue-desk-label{display:none}",
  "#queue-all-cards .queue-state{font-weight:800;color:var(--heading,#0a4f4f);margin:0 0 4px}",
  "#queue-all-cards .queue-controls{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 8px}",
  "#queue-all-cards .queue-controls button{min-height:44px;padding:8px 16px;border-radius:999px;font-weight:800;cursor:pointer}",
  "#queue-all-cards .queue-part{margin:0 0 8px}",
  "#queue-all-cards .queue-part-label{font-size:12px;font-weight:800;color:var(--heading,#0a4f4f);margin:0 0 2px}",
  "#queue-all-cards .queue-part-text{font-size:14px;margin:0;overflow-wrap:anywhere}",
  "#queue-all-cards .queue-history{list-style:none;margin:0;padding:0 0 0 10px;border-left:2px solid var(--line,#d5e0e0);font-size:13px}",
  "#queue-all-cards .queue-history li{margin:0 0 4px;overflow-wrap:anywhere}",
  "#queue-empty-next{background:var(--card,#fff);border:1px solid var(--line,#d5e0e0);border-radius:14px;padding:16px;margin:10px 0}",
  "#queue-empty-next .meta{font-size:15px;margin:0 0 12px}",
  "#queue-empty-next a.go{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:10px 18px;border-radius:999px;font-weight:800;text-decoration:none}",
  "#queue-all-cards [data-queue-error]{background:var(--card,#fff);border:1px solid var(--line,#d5e0e0);border-radius:14px;padding:16px;margin:10px 0}",
  "#queue-all-cards [data-queue-error] p{font-size:15px;margin:0 0 12px}",
  "#queue-all-cards [data-queue-retry]{min-height:44px;padding:10px 18px;border-radius:999px;font-weight:800;cursor:pointer}",
  "#queue-desk-picker[hidden]{display:none!important}",
  "#queue-named{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0 0}",
  "#queue-named-sheet{background:var(--card,#fff);border:1px solid var(--line,#d5e0e0);border-radius:14px;padding:14px;margin:10px 0 0}",
  "#queue-named-sheet h2{font-size:1.05rem;margin:0 0 8px}",
  "#queue-named-sheet input{width:100%;min-height:44px;box-sizing:border-box;border:1px solid var(--line,#d5e0e0);border-radius:10px;padding:8px 12px;font:inherit}",
  "#queue-named-sheet .meta{font-size:13px;color:var(--muted,#5c6b73);margin:6px 0 10px}",
  "#queue-named-sheet .queue-named-desks,#queue-named-sheet .queue-named-actions{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 10px}",
  "#queue-named-sheet button[aria-pressed=true]{background:#0d6b6b;color:#fff;border-color:#0d6b6b}",
  "#queue-named-sheet [data-queue-named-error]{font-weight:700;margin:0 0 10px}",
  "#queue-named-sheet [data-queue-named-error][hidden]{display:none!important}",
  "#queue-live-status{font-size:13px;color:var(--muted,#5c6b73);margin:0 0 8px}",
  "#queue-live-status[hidden]{display:none!important}",
  "html.queue-signed-out main > :not(h1):not(#queue-all-cards){display:none!important}",
  "@media (max-width:640px){",
  "#queue-desk-picker .queue-picker-row,#queue-desk-buttons{flex-direction:column;align-items:stretch;width:100%}",
  "#queue-desk-picker button,#queue-desk-picker a{width:100%}",
  "queue",
  "banner",
  "desk-view",
  "aia_desk_name",
  "ws",
  "queue-desk-buttons",
  "queue-all-desks",
  "data-queue-desk",
  "a",
  "queue-pause",
  "data-queue-pause",
  "/account#acct-desk-",
  "x",
  "queue-desk-picker",
  "queue-named",
  "data-queue-named",
  "data-queue-name-open",
  "data-queue-forget",
  "queue-named-sheet",
  "h2",
  "text",
  "queue-named-name",
  "maxlength",
  "autocomplete",
  "off",
  "aria-label",
  "placeholder",
  "queue-named-desks",
  "data-queue-name-pick",
  "aria-pressed",
  "false",
  "data-queue-named-error",
  "alert",
  "queue-named-actions",
  "data-queue-name-save",
  "data-queue-name-cancel",
  "name",
  "q:",
  "queue-empty-next",
  "go",
  "queue-next-step",
  "data-queue-error",
  "data-queue-retry",
  "queue-signed-out",
  "article",
  "item",
  "queue-desk-label",
  "data-queue-status",
  "data-queue-next",
  "H3",
  "BUTTON",
  "INPUT",
  "TEXTAREA",
  "SELECT",
  "id",
  "queue-live-status",
  "aria-live",
  "polite",
  "undefined",
  "visibilitychange",
  "focus",
  "focusout",
  "class",
  "/login",
  "/onboard",
  "/drop",
  "own",
  "denied",
  "pending",
  "owned",
  "/api/desks",
  "mine",
  "slug",
  "number",
  "/api/jobs?desks=all",
  "/api/jobs?desks=",
  "/api/jobs?workspace=",
  "[data-queue-retry]",
  "main h1, h1.page-title",
  "tabindex",
  "hidden",
  "nav",
  "queue-picker-label",
  "queue-picker-row",
  "queue-add-desk",
  "[data-queue-named]",
  "[data-queue-name-open]",
  "[data-queue-name-pick]",
  "[data-queue-name-save]",
  "[data-queue-name-cancel]",
  "[data-queue-forget]",
  "[data-queue-desk]",
  "[data-queue-yes]",
  "[data-queue-stop]",
  "[data-queue-kill]",
  "popstate",
  "loading",
  "DOMContentLoaded",
  "aia_desks",
  "aia_queue_view",
  "null",
  "many",
  "one",
  "aia_photo",
  "aia_acct",
  "/drop?ws=",
  "capture",
  "qualify",
  "do",
  "collect",
  "follow",
  "aia_queues",
  "full",
  "q"
];
// Non-visible tokens #615 adds (account queues API: states, path, method, actions, error codes, two data keys).
const NQ_SOURCE_TOKENS_615 = [
  "idle",
  "ok",
  "/api/queues",
  "GET",
  "error",
  "save",
  "data-queue-named-retry",
  "data-queue-named-note",
  "forget",
  "[data-queue-named-retry]"
];
function nqUnlistedLiterals(src) {
  // Round 8: NQ_RENDER_JOINS are the approved joins; NQ_SAY_STRUCT are the two structural keys of the
  // say() table (the empty text and the bare data slot "{}").
  const ok = new Set(NQ_VISIBLE.concat(NQ_MAIN_SHOWN, NQ_SOURCE_SHOWN, NQ_SOURCE_TOKENS, NQ_SOURCE_TOKENS_615, NQ_RENDER_JOINS, ["", "{}", "1e-7"]));
  const out = [];
  nqLiterals(src).forEach(function (l) { if (/[A-Za-z]/.test(l.text) && !ok.has(l.text) && out.indexOf(l.text) < 0) out.push(l.text); });
  return out;
}
// idFrom stores the From line and idFromSay paints it. The two must stay the same choice, or a change
// to only the stored line would leave the words on screen untouched.
function nqGrabFn(src, name) {
  const key = "function " + name + "(";
  const i = src.indexOf(key);
  if (i < 0) return null;
  const b = src.indexOf("{", i);
  if (b < 0) return null;
  let depth = 0;
  for (let k = b; k < src.length; k++) {
    if (src[k] === "{") depth++;
    else if (src[k] === "}") { depth--; if (!depth) return src.slice(b + 1, k); }
  }
  return null;
}
function nqCanonSayReturns(body) {
  return body
    .replace(/return sayKey\("From \{\}", \[name\]\);/g, 'return "From " + name;')
    .replace(/return sayKey\("((?:\\.|[^"\\])*)"\);/g, 'return "$1";');
}
function nqLinePairFaults(src) {
  const f = [];
  const a = nqGrabFn(src, "idFrom");
  const b = nqGrabFn(src, "idFromSay");
  if (a == null || b == null) f.push("queue-login.js: From line pair: idFrom and idFromSay must both exist");
  else if (a.replace(/\s+/g, " ").trim() !== nqCanonSayReturns(b).replace(/\s+/g, " ").trim()) f.push("queue-login.js: From line pair: the stored From line and the say() From line disagree");
  if (src.indexOf("say(from, p.fromSay.k, p.fromSay.s);") < 0) f.push("queue-login.js: From line pair: the From line is not painted through say()");
  if (src.indexOf("say(desk, p.deskSay.k, p.deskSay.s);") < 0) f.push("queue-login.js: desk line pair: the desk line is not painted through say()");
  const desk = nqGrabFn(src, "deskLabelText");
  const deskSay = nqGrabFn(src, "deskLabelSay");
  if (!desk || !deskSay) f.push("queue-login.js: desk line pair: deskLabelText and deskLabelSay must both exist");
  else {
    if ((desk.match(/"Desk"/g) || []).length !== 1 || (deskSay.match(/sayKey\("Desk"\)/g) || []).length !== 1) f.push("queue-login.js: desk line pair: Desk must be the same fallback on both paths");
    if (desk.indexOf("known.name") < 0 || deskSay.indexOf("known.name") < 0) f.push("queue-login.js: desk line pair: both paths must use the desk's name");
  }
  return f;
}
// The source-only part of N10 (no page needed): unlisted literals and the lower-case/template scan.
function nqSourceFaults(srcs) {
  const f = [];
  [["queue-login.js", srcs["queue-login.js"]], ["desk-switch.js", srcs["desk-switch.js"]]].forEach(function (x) {
    const un = nqUnlistedLiterals(x[1]);
    if (un.length) f.push(x[0] + " has unlisted words or tokens " + JSON.stringify(un));
    const low = nqLowerStrings(x[1]).filter(function (t) { return NQ_SOURCE_LOWER.indexOf(t) < 0; });
    if (low.length) f.push(x[0] + " has lower-case, template or CSS-content words " + JSON.stringify(low));
  });
  f.push.apply(f, nqLinePairFaults(srcs["queue-login.js"]));
  f.push.apply(f, nqSayScan(srcs, nqSayApproved));
  return f;
}
// Approved strings for the SAY_WORDS table: the approved on-screen lists plus the render joins, the
// empty text, and the bare data slot "{}".
function nqSayApproved(s) {
  return s === "" || s === "{}" || NQ_VISIBLE.concat(NQ_MAIN_SHOWN, NQ_SOURCE_SHOWN, NQ_RENDER_JOINS).indexOf(s) >= 0;
}

function nqAugment(el) {
  if (el.__nq) return el;
  el.__nq = true;
  el.listeners = {};
  el.addEventListener = function (ev, fn) { (el.listeners[ev] = el.listeners[ev] || []).push(fn); };
  el.removeChild = function (c) {
    const i = el.children.indexOf(c);
    if (i < 0) throw new Error("NotFoundError: node is not a child");
    el.children.splice(i, 1);
    c.parentNode = null;
    return c;
  };
  function kids(list) {
    return Array.prototype.map.call(list, function (n) {
      if (n && typeof n === "object" && n.tagName) return n;
      const t = nqAugment(makeEl("#text"));
      t.__isText = true; t.__onText = el.__onText; t.__onAttr = el.__onAttr;
      t.text = String(n);
      return t;
    });
  }
  function sib(el, dir) {
    const p = el.parentNode;
    if (!p) return null;
    const i = p.children.indexOf(el);
    return i < 0 ? null : p.children[i + dir] || null;
  }
  function insertAt(parent, nodes, index) {
    nodes.forEach(function (n, k) { nqAdopt(parent, n); parent.children.splice(index + k, 0, n); });
  }
  Object.defineProperty(el, "firstChild", { get: function () { return el.children[0] || null; } });
  Object.defineProperty(el, "lastChild", { get: function () { return el.children[el.children.length - 1] || null; } });
  Object.defineProperty(el, "childNodes", { get: function () { return el.children.slice(); } });
  Object.defineProperty(el, "parentElement", { get: function () { return el.parentNode && el.parentNode.tagName && el.parentNode.tagName !== "#document" ? el.parentNode : null; } });
  Object.defineProperty(el, "previousSibling", { get: function () { return sib(el, -1); } });
  Object.defineProperty(el, "nextElementSibling", { get: function () { let n = sib(el, 1); while (n && n.__isText) n = sib(n, 1); return n; } });
  Object.defineProperty(el, "previousElementSibling", { get: function () { let n = sib(el, -1); while (n && n.__isText) n = sib(n, -1); return n; } });
  Object.defineProperty(el, "nodeType", { get: function () { return el.__isText ? 3 : el.__isFragment ? 11 : el.tagName === "#comment" ? 8 : 1; } });
  Object.defineProperty(el, "nodeName", { get: function () { return el.__isText ? "#text" : el.__isFragment ? "#document-fragment" : el.tagName; } });
  Object.defineProperty(el, "nodeValue", {
    get: function () { return el.__isText || el.tagName === "#comment" ? el.text : null; },
    set: function (v) { if (el.__isText || el.tagName === "#comment") { el.text = v == null ? "" : String(v); if (typeof el.__onText === "function" && el.__isText) el.__onText(el.text); } }
  });
  Object.defineProperty(el, "data", {
    get: function () { return el.__isText || el.tagName === "#comment" ? el.text : undefined; },
    set: function (v) { el.nodeValue = v; }
  });
  el.hasChildNodes = function () { return el.children.length > 0; };
  el.contains = function (n) { for (let x = n; x; x = x.parentNode) if (x === el) return true; return false; };
  el.cloneNode = function (deep) {
    const c = nqAugment(makeEl(el.tagName));
    c.className = el.className; c.hidden = el.hidden; c.value = el.value; c.type = el.type; c.text = el.text;
    c.attrs = Object.assign({}, el.attrs);
    c.__isText = el.__isText; c.__isFragment = el.__isFragment; c.__onText = el.__onText; c.__onAttr = el.__onAttr;
    if (deep) el.children.forEach(function (k) { const kk = k.cloneNode(true); kk.parentNode = c; c.children.push(kk); });
    return c;
  };
  el.after = function () {
    const p = el.parentNode; if (!p) return;
    const i = p.children.indexOf(el);
    insertAt(p, kids(arguments), i + 1);
  };
  el.before = function () {
    const p = el.parentNode; if (!p) return;
    const i = p.children.indexOf(el);
    insertAt(p, kids(arguments), i);
  };
  el.replaceWith = function () {
    const p = el.parentNode; if (!p) return;
    const i = p.children.indexOf(el);
    p.children.splice(i, 1); el.parentNode = null;
    insertAt(p, kids(arguments), i);
  };
  el.remove = function () { if (el.parentNode) el.parentNode.removeChild(el); };
  el.insertAdjacentElement = function (pos, node) {
    const where = String(pos).toLowerCase();
    if (where === "beforebegin") { el.before(node); return node; }
    if (where === "afterend") { el.after(node); return node; }
    if (where === "afterbegin") { insertAt(el, [node], 0); return node; }
    if (where === "beforeend") { el.appendChild(node); return node; }
    throw new Error("SyntaxError: bad position");
  };
  el.appendData = function (t) { if (el.__isText) el.nodeValue = el.text + String(t); };
  const ds = {};
  el.dataset = new Proxy(ds, {
    get: function (t, k) { if (typeof k !== "string") return undefined; const a = "data-" + k.replace(/[A-Z]/g, function (c) { return "-" + c.toLowerCase(); }); const v = el.getAttribute(a); return v === null ? undefined : v; },
    set: function (t, k, v) { const a = "data-" + k.replace(/[A-Z]/g, function (c) { return "-" + c.toLowerCase(); }); el.setAttribute(a, v); return true; },
    has: function (t, k) { const a = "data-" + k.replace(/[A-Z]/g, function (c) { return "-" + c.toLowerCase(); }); return el.getAttribute(a) !== null; },
    deleteProperty: function (t, k) { const a = "data-" + k.replace(/[A-Z]/g, function (c) { return "-" + c.toLowerCase(); }); delete el.attrs[a]; return true; }
  });
  ["add", "remove", "toggle"].forEach(function (m) {
    if (typeof el.classList[m] === "function" && m !== "toggle") return;
    if (m === "add") el.classList.add = function () { const parts = String(el.className || "").split(/\s+/).filter(Boolean); Array.prototype.forEach.call(arguments, function (c) { if (parts.indexOf(c) < 0) parts.push(c); }); el.className = parts.join(" "); };
    if (m === "remove") el.classList.remove = function () { const drop = Array.prototype.slice.call(arguments); el.className = String(el.className || "").split(/\s+/).filter(Boolean).filter(function (p) { return drop.indexOf(p) < 0; }).join(" "); };
  });
  el.classList.replace = function (a, b) { const parts = String(el.className || "").split(/\s+/).filter(Boolean); const i = parts.indexOf(a); if (i < 0) return false; parts[i] = b; el.className = parts.join(" "); return true; };
  el.focus = function () {};
  el.closest = function (sel) {
    const m = String(sel).match(/^\[([a-z-]+)\]$/);
    for (let n = el; n; n = n.parentNode) {
      if (m && n.getAttribute && n.getAttribute(m[1]) !== null) return n;
    }
    return null;
  };
  el.querySelector = function (sel) {
    const m = String(sel).match(/^\[([a-z-]+)\]$/);
    let found = null;
    walk(el, function (n) { if (!found && m && n !== el && n.getAttribute(m[1]) !== null) found = n; });
    return found;
  };
  Object.defineProperty(el, "innerHTML", {
    get: function () { return el.__html || ""; },
    set: function (v) {
      el.__html = String(v); el.text = ""; el.children.splice(0, el.children.length); el.children.push(nqAugment(makeEl("img")));
      if (typeof el.__onText === "function") el.__onText(nqHtmlText(el.__html));
    }
  });
  // Every other way a page can put words on screen goes through textContent or setAttribute, so the
  // rendered-words pin sees it: innerText, the shown attributes as properties, append/prepend with text,
  // insertAdjacentText/HTML.
  Object.defineProperty(el, "innerText", {
    get: function () { return el.textContent; },
    set: function (v) { el.textContent = v; }
  });
  [["title", "title"], ["placeholder", "placeholder"], ["alt", "alt"], ["ariaLabel", "aria-label"], ["ariaDescription", "aria-description"],
    ["ariaRoleDescription", "aria-roledescription"], ["ariaPlaceholder", "aria-placeholder"], ["ariaValueText", "aria-valuetext"]].forEach(function (pa) {
    Object.defineProperty(el, pa[0], {
      get: function () { return el.getAttribute(pa[1]) || ""; },
      set: function (v) { el.setAttribute(pa[1], v); }
    });
  });
  function nodes(list) {
    return Array.prototype.map.call(list, function (n) {
      if (n && typeof n === "object" && n.tagName) return n;
      const t = nqAugment(makeEl("#text"));
      t.__onText = el.__onText; t.__onAttr = el.__onAttr;
      t.__isText = true;
      t.textContent = n;
      return t;
    });
  }
  el.append = function () { nodes(arguments).forEach(function (n) { el.appendChild(n); }); };
  el.prepend = function () { nodes(arguments).reverse().forEach(function (n) { el.insertBefore(n, el.children[0] || null); }); };
  el.insertAdjacentText = function (pos, t) { el.append(String(t)); };
  el.insertAdjacentHTML = function (pos, h) {
    el.appendChild(nqAugment(makeEl("img")));
    if (typeof el.__onText === "function") el.__onText(nqHtmlText(String(h)));
  };
  return el;
}
function nqHtmlText(h) { return String(h).replace(/<[^>]*>/g, " "); }

// Stub of api/queues.js@55742d2d, by its contract.
function aqServer(spec) {
  const S = {
    rows: JSON.parse(JSON.stringify(spec.server || [])),
    readable: spec.readable || ["north", "south", "east"],
    gets: 0, posts: [], n: 0
  };
  // L20-22 stripControls, L93-96 cleanName: drop control characters, trim, cut to 40 (L9), trim.
  function cleanName(raw) {
    return Array.from(String(raw == null ? "" : raw).replace(/[\u0000-\u001f\u007f]/g, "").trim()).slice(0, 40).join("").trim();
  }
  function slug(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40); }
  // L106-109 nameClash (any case), L116-126 uniqueName: " 2", " 3", ... within 40.
  function clash(name, except) { const n = name.toLowerCase(); return S.rows.some(function (q) { return q.id !== except && String(q.name).toLowerCase() === n; }); }
  function unique(name, except) {
    if (!clash(name, except)) return name;
    for (let k = 2; ; k++) {
      const suffix = " " + k;
      const cand = Array.from(name).slice(0, 40 - suffix.length).join("") + suffix;
      if (!clash(cand, except)) return cand;
    }
  }
  function key(d) { return (d || []).slice().sort().join("\n"); } // L98-104 sameDesks
  function pub(q) { return { id: q.id, name: q.name, desks: q.desks.slice() }; } // L140-142
  S.handle = function (method, headers, body) {
    // L188-191: no password session (or no account) -> 403 { ok:false, error:"session" }.
    if (!headers || headers["X-Session"] !== "sess-test") return http(403, { ok: false, error: "session" });
    if (method === "GET") { S.gets += 1; return http(200, { ok: true, queues: S.rows.map(pub) }); } // L193-195
    if (method !== "POST") return http(405, { ok: false, error: "method" }); // L197
    S.posts.push(body);
    const action = String((body && (body.action || (body.forget ? "forget" : "save"))) || "save").toLowerCase(); // L200
    if (action === "forget") { // L202-211
      const id = String((body && (body.id || body.queueId)) || "").trim();
      const idx = S.rows.findIndex(function (q) { return q.id === id; });
      if (!id || idx < 0) return http(404, { ok: false, error: "id" });
      S.rows = S.rows.filter(function (q) { return q.id !== id; });
      return http(200, { ok: true, queues: S.rows.map(pub) });
    }
    const name = cleanName(body && body.name); // L213-214
    if (!name) return http(400, { ok: false, error: "name" });
    if (!body || !Array.isArray(body.desks)) return http(400, { ok: false, error: "desks" }); // L215
    const seen = {}; const desks = []; // L161-172 cleanDesks: readable desks only, de-duplicated
    body.desks.forEach(function (d) { const s = slug(d); if (!s || seen[s] || S.readable.indexOf(s) < 0) return; seen[s] = true; desks.push(s); });
    if (!desks.length || desks.length > 50) return http(400, { ok: false, error: "desks" }); // L216-217
    const givenId = String((body && (body.id || body.queueId)) || "").trim(); // L221-222
    const existing = givenId ? (S.rows.find(function (q) { return q.id === givenId; }) || null) : null;
    const match = S.rows.find(function (q) { return String(q.name).toLowerCase() === name.toLowerCase() && key(q.desks) === key(desks); }) || null; // L225
    if (match && (!existing || existing.id === match.id)) { // L226-234
      if (existing) { existing.name = name; existing.desks = desks.slice(); return http(200, { ok: true, queue: pub(existing), name: existing.name }); }
      return http(200, { ok: true, queue: pub(match), name: match.name });
    }
    if (existing) { // L236-242
      const saved = unique(name, existing.id);
      existing.name = saved; existing.desks = desks.slice();
      return http(200, { ok: true, queue: pub(existing), name: saved });
    }
    if (S.rows.length >= 12) return http(409, { ok: false, error: "full" }); // L244 (MAX_QUEUES L8)
    const saved = unique(name, ""); // L245-250
    const row = { id: "q" + (++S.n) + "x", name: saved, desks: desks.slice() };
    S.rows.push(row);
    return http(200, { ok: true, queue: pub(row), name: saved });
  };
  return S;
}

function nqRoute(spec, u, init, server) {
  const method = (init && init.method) || "GET";
  if (u === "/api/queues") {
    const body = init && init.body ? JSON.parse(String(init.body)) : null;
    if (method === "GET" && spec.queuesGet) { const r = spec.queuesGet(server); if (r) return r; }
    if (method === "POST" && spec.queuesPost) { const r = spec.queuesPost(body, server); if (r) { server.posts.push(body); return r; } }
    return server.handle(method, (init && init.headers) || {}, body);
  }
  if (method === "POST" && u.indexOf("/api/desks") >= 0) return http(200, { ok: true, desks: [NORTH, SOUTH, EAST] });
  if (u.indexOf("/api/jobs?desks=all") >= 0) return spec.all || http(200, { ok: true, jobs: [job(NORTH), job(SOUTH), job(EAST)] });
  const lm = u.match(/\/api\/jobs\?desks=([^&]+)/);
  if (lm) return spec.listed ? spec.listed(decodeURIComponent(lm[1]).split(",")) : http(403, { ok: false, error: "No desk with that name." });
  const wm = u.match(/\/api\/jobs\?workspace=([^&]+)/);
  if (wm) {
    const slug = decodeURIComponent(wm[1]);
    if (spec.desk && spec.desk[slug]) return spec.desk[slug];
    const d = slug === "south" ? SOUTH : slug === "east" ? EAST : NORTH;
    return http(200, { ok: true, jobs: [job(d)] });
  }
  return http(404, { ok: false });
}

function nqPhoneSeedNames(spec) {
  try {
    const rows = JSON.parse(((spec && spec.local) || {}).aia_queues || "null");
    if (!Array.isArray(rows)) return [];
    return rows.map(function (r) { return r && typeof r.name === "string" ? r.name : ""; }).filter(Boolean);
  } catch (e) { return []; }
}
function nqLooksLikeQueueRow(o) {
  return !!(o && typeof o === "object" && typeof o.name === "string" && (Array.isArray(o.slugs) || Array.isArray(o.desks)));
}
const nqWalkMemo = new Map();
function nqWalkQueueNames(value, found) {
  if (value == null) return;
  let v = value;
  if (typeof v === "string") {
    // Only text that starts like JSON an object, array or string can hold a queue row (numbers, true,
    // false and null cannot); a remembered answer is reused for the same text.
    if (!/^\s*[\[{"]/.test(v)) return;
    if (nqWalkMemo.has(v)) { nqWalkMemo.get(v).forEach(function (n) { found.push(n); }); return; }
    const here = [];
    try { nqWalkQueueNames(JSON.parse(v), here); } catch (e) {}
    if (nqWalkMemo.size < 5000) nqWalkMemo.set(v, here);
    here.forEach(function (n) { found.push(n); });
    return;
  }
  if (Array.isArray(v)) { v.forEach(function (x) { nqWalkQueueNames(x, found); }); return; }
  if (v && typeof v === "object") {
    if (nqLooksLikeQueueRow(v)) found.push(v.name);
    Object.keys(v).forEach(function (k) { nqWalkQueueNames(v[k], found); });
  }
}
function nqSpyStore(seed, kind, writes, phoneWrites) {
  const m = Object.assign({}, seed || {});
  function rec(op, key, value) {
    const row = { store: kind, op: op, key: String(key) };
    if (value !== undefined) row.value = String(value);
    writes.push(row);
    if (kind === "local" && phoneWrites && String(key) === "aia_queues") {
      if (op === "set" || op === "key") phoneWrites.push({ op: "set", value: String(value) });
      else phoneWrites.push({ op: "remove" });
    }
  }
  const api = {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
    setItem: function (k, v) { rec("set", k, v); m[k] = String(v); },
    removeItem: function (k) { rec("remove", k); delete m[k]; },
    key: function (i) { return Object.keys(m)[i] || null; }
  };
  Object.defineProperty(api, "length", { get: function () { return Object.keys(m).length; } });
  api._map = m;
  return new Proxy(api, {
    set: function (t, prop, val) {
      if (prop === "length" || prop === "_map") return true;
      if (typeof prop === "string" && !Object.prototype.hasOwnProperty.call(api, prop) && typeof t[prop] !== "function") {
        rec("key", prop, val);
        m[prop] = String(val);
        return true;
      }
      t[prop] = val;
      return true;
    },
    deleteProperty: function (t, prop) {
      rec("key-del", prop);
      delete m[prop];
      return true;
    },
    get: function (t, prop) {
      if (prop in t) {
        const v = t[prop];
        return typeof v === "function" ? v.bind(t) : v;
      }
      if (Object.prototype.hasOwnProperty.call(m, prop)) return m[prop];
      return undefined;
    },
    has: function (t, prop) { return prop in t || Object.prototype.hasOwnProperty.call(m, prop); },
    ownKeys: function () { return Object.keys(api).concat(Object.keys(m)); }
  });
}
function nqNameStoreFaults(p) {
  const faults = [];
  const allowed = {};
  (p.seedPhoneNames || []).forEach(function (n) { allowed[n] = true; });
  const account = [];
  (p.rows() || []).forEach(function (r) { if (r && r.name) account.push(r.name); });
  (p.chips() || []).forEach(function (c) { if (c.textContent) account.push(c.textContent); });
  function unique(list) {
    const s = {}; const out = [];
    list.forEach(function (n) { if (n && !s[n]) { s[n] = true; out.push(n); } });
    return out;
  }
  function check(store, key, value, via) {
    if (value == null) return;
    const found = [];
    nqWalkQueueNames(value, found);
    const s = String(value);
    account.forEach(function (n) { if (n && s.indexOf(n) >= 0) found.push(n); });
    const names = unique(found);
    if (!names.length) return;
    if (store === "local" && key === "aia_queues") {
      // The quiet move may rewrite leftover phone rows; only flag an account name that was not already on the phone.
      const extra = names.filter(function (n) { return account.indexOf(n) >= 0 && !allowed[n]; });
      if (!extra.length) return;
      faults.push(via + " local aia_queues wrote account name " + extra.join(", "));
      return;
    }
    faults.push(via + " " + store + " " + key + " holds queue name " + names.join(", "));
  }
  (p.storeWrites || []).forEach(function (w) {
    if (w.op === "set" || w.op === "key") check(w.store, w.key, w.value, "write");
  });
  ["local", "session"].forEach(function (kind) {
    const st = kind === "local" ? p.local : p.session;
    const map = st && st._map;
    if (!map) return;
    Object.keys(map).forEach(function (k) { check(kind, k, map[k], "stored"); });
  });
  return unique(faults);
}

// Rendered-words pin. A line on screen passes only if it is one of the fixed lines below, a string the
// page was handed (a queue or desk name from a reply, storage or the name field, cleaned the way the
// page cleans it), or one of the joins in NQ_RENDER_JOINS with only such strings in the {} slots.
const NQ_SHOWN_ATTRS = ["aria-label", "aria-description", "aria-roledescription", "aria-placeholder", "aria-valuetext", "title", "placeholder", "alt"];
// #616 job view and #618 ID strip, as they are on main cc6aba50 (queue-login.js). The source list above
// cannot see the two in the kind map with a dash.
const NQ_MAIN_SHOWN = ["Follow-up", "Walk-in"];
// The page heading desk.html gives the Queue (makeDocument).
const NQ_PAGE_SHOWN = ["Queue"];
// queue-login.js joins, fixed parts as written there; {} is a string the page was handed, or empty.
const NQ_RENDER_JOINS = [
  "{} in this queue.",
  "{} in this Queue.",
  "Nothing waiting in {}. Drop a card to start.",
  "Nothing waiting on {}. Drop a card to start.",
  "{}. Nothing goes out.",
  // #616 and #618 on main cc6aba50.
  "{}. Stop closes this card. It can't take back anything already sent.",
  "{} · ",
  "From {}"
];
// CSS content:"..." / content:'...' puts words on screen too (::before / ::after).
function nqCssContent(css) {
  const out = [];
  const re = /content\s*:\s*(["'])((?:\\.|(?!\1)[^\\])*)\1/g;
  let m;
  while ((m = re.exec(String(css || "")))) out.push(m[2]);
  return out;
}
function nqCssAttrs(css) {
  const out = [];
  const re = /content\s*:[^;}]*?attr\(\s*([\w-]+)\s*\)/g;
  let m;
  while ((m = re.exec(String(css || "")))) out.push(m[1]);
  return out;
}
function nqNorm(t) { return t == null ? "" : String(t).replace(/\s+/g, " ").trim(); }
function nqUnshown(el) {
  for (let n = el; n; n = n.parentNode) if (n.tagName === "STYLE" || n.tagName === "SCRIPT") return true;
  return false;
}
function nqAddData(out, v, depth) {
  depth = depth || 0;
  if (v == null || depth > 8) return;
  if (typeof v === "string") {
    const forms = [v, nqNorm(v), nqNorm(v.replace(/[\u0000-\u001f\u007f]/g, "")), nqNorm(v.replace(/[\u0000-\u001f\u007f]/g, " "))];
    forms.slice().forEach(function (f) { forms.push(nqNorm(Array.from(f).slice(0, 40).join(""))); });
    forms.forEach(function (f) { if (f) out.add(f); });
    if (/^[\[{]/.test(v.trim())) { try { nqAddData(out, JSON.parse(v), depth + 1); } catch (e) {} }
    return;
  }
  if (typeof v === "number") { nqAddData(out, String(v), depth); return; }
  if (typeof v !== "object") return;
  Object.keys(v).forEach(function (k) { nqAddData(out, v[k], depth + 1); });
}
// A declaration block hides the element when it (or an inline style) takes the words off the screen.
// Values are parsed (numbers, units, color alpha), not matched as whole strings.
function nqStyleDecls(block) {
  const map = {};
  String(block || "").split(";").forEach(function (part) {
    const i = part.indexOf(":");
    if (i < 0) return;
    const k = part.slice(0, i).trim().toLowerCase();
    const v = part.slice(i + 1).trim().toLowerCase().replace(/\s*!important\s*$/i, "").trim();
    if (k) map[k] = v;
  });
  return map;
}
function nqUnwrapCalc(raw) {
  const s = String(raw == null ? "" : raw).trim().toLowerCase();
  const m = s.match(/^calc\(\s*([^)]*)\s*\)$/);
  return m ? m[1].trim() : s;
}
// One CSS number, including scientific notation and calc(0): "1e-7", "0e0", ".0", "0.01px", "calc(0)".
function nqCssNumber(raw) {
  const s = nqUnwrapCalc(raw);
  if (!s) return null;
  const m = s.match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(px|em|rem|%|pt|vh|vw|ex|ch|cm|mm|in|pc)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  if (!isFinite(n)) return null;
  return { n: n, unit: m[2] || "" };
}
function nqOpacityHides(raw) {
  const p = nqCssNumber(raw);
  if (!p || (p.unit && p.unit !== "%")) return false;
  const n = p.unit === "%" ? p.n / 100 : p.n;
  return n < 0.5;
}
function nqLengthZero(raw) {
  const p = nqCssNumber(raw);
  return !!(p && p.n === 0);
}
// A font size under 1px (0, 0px, 0.01px, 0em, calc(0)) cannot be read.
function nqFontTiny(raw) {
  const p = nqCssNumber(raw);
  if (!p) return false;
  const n = Math.abs(p.n);
  if (p.unit === "px" || p.unit === "") return n < 1;
  if (p.unit === "em" || p.unit === "rem") return n < 0.0625;
  if (p.unit === "%") return n < 6;
  return n === 0;
}
function nqScalePartsHide(raw) {
  const parts = nqUnwrapCalc(raw).split(/[\s,]+/).filter(Boolean);
  if (!parts.length) return false;
  return parts.some(function (part) {
    const p = nqCssNumber(part);
    if (!p || (p.unit && p.unit !== "%")) return false;
    const n = p.unit === "%" ? p.n / 100 : p.n;
    return Math.abs(n) < 0.5;
  });
}
function nqOffscreen(raw) {
  const p = nqCssNumber(raw);
  return !!(p && p.n <= -9999);
}
function nqColorHides(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s || s === "inherit" || s === "initial" || s === "unset" || s === "currentcolor" || s.slice(0, 4) === "var(") return false;
  if (s === "transparent") return true;
  if (s.charAt(0) === "#") {
    const h = s.slice(1);
    let a = null;
    if (h.length === 4 && /^[0-9a-f]{4}$/.test(h)) a = parseInt(h.charAt(3) + h.charAt(3), 16) / 255;
    else if (h.length === 8 && /^[0-9a-f]{8}$/.test(h)) a = parseInt(h.slice(6), 16) / 255;
    return a != null && a < 0.5;
  }
  const m = s.match(/^(?:rgba?|hsla?)\(\s*([^)]*)\)$/);
  if (!m) return false;
  const inner = m[1];
  const slash = inner.lastIndexOf("/");
  let alpha = null;
  if (slash >= 0) alpha = inner.slice(slash + 1);
  else {
    const parts = inner.split(",");
    if (parts.length >= 4) alpha = parts[parts.length - 1];
  }
  return alpha != null && nqOpacityHides(alpha);
}
function nqFilterHides(raw) {
  const s = String(raw || "").toLowerCase();
  const re = /opacity\(\s*([^)]*)\)/g;
  let m;
  while ((m = re.exec(s))) if (nqOpacityHides(m[1])) return true;
  return false;
}
function nqTransformHides(raw) {
  const s = String(raw || "").toLowerCase();
  let m;
  const scale = /scale(?:3d|[xyz])?\(\s*([^)]*)\)/g;
  while ((m = scale.exec(s))) {
    const parts = m[1].split(",");
    for (let i = 0; i < parts.length; i++) {
      const p = nqCssNumber(parts[i]);
      if (p && (p.unit === "" || p.unit === "%") && Math.abs(p.unit === "%" ? p.n / 100 : p.n) < 0.05) return true;
    }
  }
  const move = /translate(?:3d|[xyz])?\(\s*([^)]*)\)/g;
  while ((m = move.exec(s))) {
    const parts = m[1].split(",");
    for (let i = 0; i < parts.length; i++) if (nqOffscreen(parts[i])) return true;
  }
  const matrix = /matrix\(\s*([^)]*)\)/g;
  while ((m = matrix.exec(s))) {
    const parts = m[1].split(",").map(nqCssNumber);
    if (parts.length >= 4 && parts[0] && parts[3] && Math.abs(parts[0].n) < 0.05 && Math.abs(parts[3].n) < 0.05) return true;
  }
  return false;
}
function nqClipHides(raw) {
  const s = String(raw || "").trim().toLowerCase().replace(/\s+/g, "");
  if (!s || s === "none" || s === "auto") return false;
  if (s.indexOf("inset(100%") === 0 || s === "inset(50%)" || s === "polygon()") return true;
  const rad = s.match(/^(?:circle|ellipse)\(([^),]*)/);
  if (rad && nqLengthZero(rad[1])) return true;
  const rect = s.match(/^rect\(([^)]*)\)/);
  if (rect) {
    const parts = rect[1].split(",");
    if (parts.length === 4 && parts.every(nqLengthZero)) return true;
  }
  return false;
}
function nqBoxClipped(map) {
  const zero = nqLengthZero(map.height) || nqLengthZero(map.width) || nqLengthZero(map["max-height"]) || nqLengthZero(map["max-width"]);
  if (!zero) return false;
  const ov = [map.overflow, map["overflow-x"], map["overflow-y"]];
  for (let i = 0; i < ov.length; i++) if (ov[i] === "hidden" || ov[i] === "clip") return true;
  return false;
}
function nqHideReasonFromDecls(map) {
  if (!map) return "";
  if (map.display === "none") return "display:none";
  if (map.visibility === "hidden" || map.visibility === "collapse") return "visibility:" + map.visibility;
  if (map["content-visibility"] === "hidden") return "content-visibility:hidden";
  if (map.opacity != null && map.opacity !== "" && nqOpacityHides(map.opacity)) return "opacity:" + map.opacity;
  if (map.zoom != null && map.zoom !== "" && map.zoom !== "normal" && nqOpacityHides(map.zoom)) return "zoom:" + map.zoom;
  if (map.scale != null && map.scale !== "" && map.scale !== "none" && nqScalePartsHide(map.scale)) return "scale:" + map.scale;
  if (map.filter && nqFilterHides(map.filter)) return "filter:opacity(0)";
  if (map.color && nqColorHides(map.color)) return "color:transparent";
  const fill = map["-webkit-text-fill-color"] || map["webkit-text-fill-color"];
  if (fill && nqColorHides(fill)) return "webkit-text-fill-color";
  if (map["font-size"] && nqFontTiny(map["font-size"])) return "font-size:0";
  if (nqBoxClipped(map)) return "clipped box";
  if (map.transform && nqTransformHides(map.transform)) return "transform";
  if (map.translate && map.translate !== "none" && String(map.translate).trim().toLowerCase().split(/[\s,]+/).some(nqOffscreen)) return "translate";
  if (map["clip-path"] && nqClipHides(map["clip-path"])) return "clip-path";
  if (map.clip && nqClipHides(map.clip)) return "clip";
  if (nqOffscreen(map.left) || nqOffscreen(map.top) || nqOffscreen(map["text-indent"]) || nqOffscreen(map["margin-left"]) || nqOffscreen(map["margin-top"])) return "off-screen";
  return "";
}
function nqElInlineMap(el) {
  const map = {};
  const attr = el.getAttribute && el.getAttribute("style");
  if (attr) Object.assign(map, nqStyleDecls(attr));
  const st = el.style;
  if (st && typeof st === "object") {
    const keys = Object.keys(st);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (st[k] == null || st[k] === "") continue;
      const key = String(k).replace(/[A-Z]/g, function (c) { return "-" + c.toLowerCase(); }).toLowerCase();
      if (key === "css-text") Object.assign(map, nqStyleDecls(st[k]));
      else map[key] = String(st[k]).trim().toLowerCase();
    }
  }
  return map;
}
// Stylesheet rules that hide, for simple selectors (no combinators, no :pseudo). Later rules overlay.
function nqHideRules(doc) {
  const rules = [];
  const root = doc && (doc.documentElement || doc);
  walk(root, function (el) {
    if (!el || el.tagName !== "STYLE") return;
    const re = /([^{}]+)\{([^{}]*)\}/g;
    let m;
    while ((m = re.exec(String(el.textContent || "")))) {
      const block = nqStyleDecls(m[2]);
      if (!nqHideReasonFromDecls(block)) continue;
      m[1].split(",").forEach(function (sel) {
        sel = sel.trim();
        if (!sel || /[:()>~+]/.test(sel)) return;
        rules.push({ sel: sel, map: block });
      });
    }
  });
  return rules;
}
function nqSimpleSelMatch(el, sel) {
  if (!el || !el.tagName) return false;
  const bits = String(sel).match(/^[a-zA-Z][\w-]*|[#.][\w-]+|\[[^\]]+\]/g) || [];
  if (!bits.length || bits.join("") !== sel) return false;
  return bits.every(function (b) {
    if (b[0] === "#") return el.id === b.slice(1);
    if (b[0] === ".") return String(el.className || "").split(/\s+/).indexOf(b.slice(1)) >= 0;
    if (b[0] === "[") {
      const m = b.match(/^\[([\w-]+)(?:=["']?([^"'\]]*)["']?)?\]$/);
      if (!m) return false;
      const v = el.getAttribute(m[1]);
      return v !== null && (m[2] === undefined || v === m[2]);
    }
    return String(el.tagName).toLowerCase() === b.toLowerCase();
  });
}
function nqNodeHideReason(el, rules) {
  if (!el || !el.tagName || el.__isText) return "";
  if (el.hidden || (el.getAttribute && el.getAttribute("hidden") !== null)) return "hidden";
  if (el.inert === true || (el.getAttribute && el.getAttribute("inert") !== null)) return "inert";
  const aria = el.getAttribute && el.getAttribute("aria-hidden");
  if (aria != null && /^true$/i.test(String(aria).trim())) return "aria-hidden";
  const map = {};
  (rules || []).forEach(function (r) { if (nqSimpleSelMatch(el, r.sel)) Object.assign(map, r.map); });
  Object.assign(map, nqElInlineMap(el));
  return nqHideReasonFromDecls(map);
}
function nqChainHideReason(el, rules) {
  for (let n = el; n && n.tagName; n = n.parentNode) {
    const why = nqNodeHideReason(n, rules);
    if (why) return why;
  }
  return "";
}
// The account queues row and the name form must be on screen. The error line may stay hidden until it has text.
function nqQueueFaceFaults(doc) {
  if (!doc || !doc.getElementById) return [];
  // Signed out, the desk picker is hidden on purpose (the sign-in step is the screen). A queues row
  // left inside it, as on a sign-out during the quiet move, is not a visible control.
  const root = doc.documentElement;
  if (root && root.classList && root.classList.contains("queue-signed-out")) return [];
  const rules = nqHideRules(doc);
  const faults = [];
  function check(root, label) {
    if (!root) return;
    let why = "";
    walk(root, function (el) {
      if (why || !el.tagName || el.__isText || el.tagName === "STYLE" || el.tagName === "SCRIPT") return;
      const err = el.getAttribute && el.getAttribute("data-queue-named-error") !== null;
      if (err && (el.hidden || el.getAttribute("hidden") !== null)) return;
      why = nqChainHideReason(el, rules);
    });
    if (why) faults.push(label + " is not visible (" + why + ")");
  }
  check(doc.getElementById("queue-named"), "account queues row");
  check(doc.getElementById("queue-named-sheet"), "account queues form");
  return faults;
}
function nqRenderFaults(p) {
  if (!p.snap) return [];
  p.snap();
  const fixed = NQ_VISIBLE.concat(NQ_MAIN_SHOWN, NQ_PAGE_SHOWN);
  const slot = p.data;
  const fixedSet = new Set(fixed);
  // #618 ID strip mark: the first letter or digit, upper case, of a listed line or a handed string.
  function idLetter(x) { const m = String(x || "").match(/[A-Za-z0-9\u00C0-\u024F]/); return m ? m[0].toUpperCase() : ""; }
  const letters = {};
  fixed.concat(Array.from(p.data)).forEach(function (x) { const l = idLetter(x); if (l) letters[l] = true; });
  function slotOk(v) { return v === "" || slot.has(nqNorm(v)); }
  function join(t, parts) {
    // parts: fixed pieces around the {} slots; parts[0] before the first slot, last after the last.
    if (!t.startsWith(parts[0])) return false;
    return (function rest(pos, k) {
      if (k === parts.length) return pos === t.length;
      const piece = parts[k];
      for (let at = t.indexOf(piece, pos); at >= 0; at = t.indexOf(piece, at + 1)) {
        if (k === parts.length - 1 && at + piece.length !== t.length) continue;
        if (slotOk(t.slice(pos, at)) && rest(at + piece.length, k + 1)) return true;
        if (!piece) break;
      }
      return false;
    })(parts[0].length, 1);
  }
  const faults = [];
  p.rendered.forEach(function (t) {
    if (fixedSet.has(t) || p.data.has(t)) return;
    if (t.length === 1 && letters[t]) return;
    if (NQ_RENDER_JOINS.some(function (j) { return join(t, j.split("{}")); })) return;
    faults.push("unlisted words on screen " + JSON.stringify(t));
  });
  nqQueueFaceFaults(p.document).forEach(function (m) { faults.push(m); });
  return faults;
}

const nqOpenPages = [];
// One compile per source text: every page runs the same vm.Script in its own context.
const nqScripts = new Map();
function nqScript(src, filename) {
  const key = filename + "\n" + src;
  if (!nqScripts.has(key)) nqScripts.set(key, new vm.Script(src, { filename: filename }));
  return nqScripts.get(key);
}

async function nqPage(srcs, spec) {
  spec = spec || {};
  const calls = [];
  const pushed = [];
  const phoneWrites = [];
  const storeWrites = [];
  const server = aqServer(spec);
  const document = makeDocument();
  // Rendered words: every text or shown attribute the page writes, plus a look at the whole page after
  // each click and each wait. data holds the strings the page was given (replies, storage, typing).
  const rendered = new Set();
  const dialogs = [];
  const data = new Set();
  const stepNotes = new Set();
  const attached = new Set();
  const visWrites = [];
  function note(t) { const v = nqNorm(t); if (v) { rendered.add(v); stepNotes.add(v); } }
  // A write counts as visible unless the element (or an ancestor) is hidden at the moment of the write.
  function noteAt(el, t) {
    const v = nqNorm(t);
    if (!v) return;
    rendered.add(v); stepNotes.add(v);
    if (!hiddenSels) hiddenSels = nqCssHiddenSelectors();
    if (!nqIsHidden(el, hiddenSels)) visWrites.push({ el: el, v: v });
  }
  // A written word counts for the visible screen if its element was not hidden when written and, if the
  // element is still in the document at the step, is not hidden then either (D05: a row hidden right after
  // its text was written). A word that was shown and then removed (e.g. "Loading your Queue…") still counts.
  function nqAttached(el) {
    for (let n = el; n; n = n.parentNode) if (n === document || n === document.documentElement) return true;
    return false;
  }
  function hook(el) {
    nqAugment(el);
    if (!el.__nqListen) {
      el.__nqListen = true;
      const addL = el.addEventListener;
      el.addEventListener = function (ev, fn) { attached.add("element " + ev); return addL.call(el, ev, fn); };
    }
    el.__onText = function (t) { if (!nqUnshown(el)) noteAt(el, t); else nqCssContent(t).forEach(note); };
    el.__onAttr = function (k, v) { if (NQ_SHOWN_ATTRS.indexOf(k) >= 0) noteAt(el, v); };
    if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") {
      // A value the page itself puts in a field shows on screen; a value the flow types is handed data.
      let val = el.value == null ? "" : String(el.value);
      Object.defineProperty(el, "value", {
        get: function () { return val; },
        set: function (v) {
          val = v == null ? "" : String(v);
          if (/[\s(](queue-login|desk-switch)\.js:/.test(String(new Error().stack))) { el.__pageSet = true; if (!/^hidden$/i.test(el.type || el.getAttribute("type") || "")) noteAt(el, val); }
          else { el.__pageSet = false; nqAddData(data, val); }
        }
      });
    }
    return el;
  }
  // D05-D10: an element the user cannot see: the hidden attribute/property, aria-hidden="true", an inline
  // display:none / visibility:hidden, or a stylesheet rule "selector{display:none}" that matches it; or any
  // ancestor of such an element.
  function nqCssHiddenSelectors() {
    const out = [];
    walk(document.documentElement, function (st) {
      if (st.tagName !== "STYLE") return;
      const re = /([^{}]+)\{([^{}]*)\}/g;
      let m;
      while ((m = re.exec(String(st.textContent || "")))) {
        if (!nqHideReasonFromDecls(nqStyleDecls(m[2]))) continue;
        m[1].split(",").forEach(function (sel) { sel = sel.trim(); if (sel && !/:(hover|focus|active)|::/.test(sel)) out.push(sel); });
      }
    });
    return out;
  }
  function nqSelMatch(el, sel) {
    // compound selectors only: tag, #id, .class, [attr], [attr=value]; descendant/child combinators.
    const parts = sel.replace(/\s*>\s*/g, ">").split(/\s+/).filter(Boolean);
    function compound(node, comp) {
      if (!node || !node.tagName || node.__isText) return false;
      const bits = comp.match(/^[a-zA-Z][\w-]*|[#.][\w-]+|\[[^\]]+\]/g) || [];
      if (!bits.length || bits.join("") !== comp) return false;
      return bits.every(function (b) {
        if (b[0] === "#") return node.id === b.slice(1);
        if (b[0] === ".") return String(node.className || "").split(/\s+/).indexOf(b.slice(1)) >= 0;
        if (b[0] === "[") {
          const m = b.match(/^\[([\w-]+)(?:=["']?([^"'\]]*)["']?)?\]$/);
          if (!m) return false;
          const v = node.getAttribute(m[1]);
          return v !== null && (m[2] === undefined || v === m[2]);
        }
        return String(node.tagName).toLowerCase() === b.toLowerCase();
      });
    }
    let node = el;
    let i = parts.length - 1;
    let last = parts[i];
    let childOnly = false;
    if (last[0] === ">") { childOnly = true; last = last.slice(1); }
    if (!compound(node, last)) return false;
    for (i = i - 1; i >= 0; i--) {
      let comp = parts[i];
      let direct = false;
      if (comp[comp.length - 1] === ">") { direct = true; comp = comp.slice(0, -1); }
      if (comp[0] === ">") { childOnly = true; comp = comp.slice(1); }
      if (childOnly || direct) { node = node.parentNode; if (!compound(node, comp)) return false; }
      else { let p = node.parentNode, hit = false; while (p) { if (compound(p, comp)) { hit = true; break; } p = p.parentNode; } if (!hit) return false; node = p; }
      childOnly = false;
    }
    return true;
  }
  function nqHiddenSelf(el, sels) {
    if (el.hidden) return true;
    const h = el.getAttribute("hidden");
    if (h !== null) return true;
    // aria-hidden is left out on purpose: the ID-strip letter (span.queue-id-mark aria-hidden="true") is painted
    // on screen, and counting it hidden loses the pinned "C" in 192 of 299 baseline states. The account queues
    // row is checked on its own (nqQueueFaceFaults), and that check does count aria-hidden.
    if (nqHideReasonFromDecls(nqElInlineMap(el))) return true;
    for (const sel of sels) if (nqSelMatch(el, sel)) return true;
    return false;
  }
  function nqIsHidden(el, sels) {
    for (let n = el; n && n.tagName; n = n.parentNode) if (nqHiddenSelf(n, sels)) return true;
    return false;
  }
  function lookAll(put, values, hideSels, vputTop) {
    const cssAttrs = {};
    (function look(el, hid) {
      if (!el || !el.tagName || el.tagName === "SCRIPT") return;
      if (hideSels && !hid && nqHiddenSelf(el, hideSels)) hid = true;
      const vput = hid || !vputTop ? function () {} : vputTop;
      if (el.tagName === "STYLE") { nqCssContent(el.textContent).forEach(put); nqCssAttrs(el.textContent).forEach(function (a) { cssAttrs[a] = true; }); return; }
      if (!el.children.length) { put(el.text); vput(el.text); }
      if (el.__html) { put(nqHtmlText(el.__html)); vput(nqHtmlText(el.__html)); }
      NQ_SHOWN_ATTRS.forEach(function (k) { const v = el.getAttribute(k); if (v !== null) { put(v); vput(v); } });
      if (el.tagName === "INPUT" && /^(button|submit|reset)$/i.test(el.type || el.getAttribute("type") || "")) { put(el.value); vput(el.value); }
      else if (values && el.__pageSet && !/^hidden$/i.test(el.type || el.getAttribute("type") || "")) { put(el.value); vput(el.value); }
      el.children.forEach(function (c) { look(c, hid); });
    })(document.documentElement, false);
    // content:attr(x) shows the value of attribute x on whatever the rule hits; count it on every element.
    const names = Object.keys(cssAttrs);
    if (names.length) walk(document.documentElement, function (el) { names.forEach(function (a) { const v = el.getAttribute && el.getAttribute(a); if (v !== null && v !== undefined) put(v); }); });
  }
  // A look at the page feeds the global pin only; a step's own list is the screen then plus what was written.
  function snap() { lookAll(function (t) { const v = nqNorm(t); if (v) rendered.add(v); }, false); }
  let hiddenSels = null;
  // The whole screen now, plus every word written and every pop-up since the last step (state sweep).
  let dialogsSeen = 0;
  const visOut = new Set();
  let visFrom = 0;
  function step() {
    const out = new Set();
    if (!hiddenSels) hiddenSels = nqCssHiddenSelectors();
    visOut.clear();
    lookAll(function (t) { const v = nqNorm(t); if (v) out.add(v); }, true, hiddenSels, function (t) { const v = nqNorm(t); if (v) visOut.add(v); });
    if (docTitle) out.add(nqNorm(docTitle));
    stepNotes.forEach(function (v) { out.add(v); });
    dialogs.slice(dialogsSeen).forEach(function (d) { out.add("pop-up: " + nqNorm(d)); });
    dialogsSeen = dialogs.length;
    stepNotes.clear();
    const all = Array.from(out).sort();
    // Visible screen: what is on screen now and not hidden, plus words written while visible since the step before.
    const vis = new Set(visOut);
    visWrites.slice(visFrom).forEach(function (w) { if (!nqAttached(w.el) || !nqIsHidden(w.el, hiddenSels)) vis.add(w.v); });
    visFrom = visWrites.length;
    dialogs.forEach(function (d) { vis.add("pop-up: " + nqNorm(d)); });
    if (docTitle) vis.add(nqNorm(docTitle));
    stepVisible = Array.from(vis).sort();
    return all;
  }
  let stepVisible = [];
  walk(document.documentElement, hook);
  document.createElement = function (tag) { return hook(makeEl(tag)); };
  document.createTextNode = function (t) { const n = hook(makeEl("#text")); n.__isText = true; n.textContent = t; return n; };
  document.createDocumentFragment = function () { const f = hook(makeEl("#fragment")); f.__isFragment = true; return f; };
  document.createComment = function (t) { const n = hook(makeEl("#comment")); n.text = String(t == null ? "" : t); return n; };
  let docTitle = "";
  Object.defineProperty(document, "title", {
    get: function () { return docTitle; },
    set: function (v) { docTitle = v == null ? "" : String(v); note(docTitle); }
  });
  const seed = spec.signedOut ? Object.assign({}, spec.local || {}) : Object.assign(
    spec.pinOnly ? { aia_pin: "4321", aia_ws: "east", aia_desk_name: "East Shop" }
      : { aia_session: "sess-test", aia_ws: "east", aia_desk_name: "East Shop", aia_role: "owner", aia_name: "Ann" },
    spec.local || {});
  const local = nqSpyStore(seed, "local", storeWrites, phoneWrites);
  server.local = local; // lets a flow look at the phone, or sign out, at the moment the account answers
  const session = nqSpyStore({ [REPLY_KEY]: replyJson(spec.desks || [NORTH, SOUTH, EAST], null) }, "session", storeWrites, null);
  nqAddData(data, seed);
  nqAddData(data, replyJson(spec.desks || [NORTH, SOUTH, EAST], null));
  const search = spec.search || "";
  const location = { href: "http://127.0.0.1/desk.html" + search, pathname: "/desk.html", search: search, hash: "" };
  const winListeners = {};
  function MutationObserver() {}
  MutationObserver.prototype.observe = function () {};
  MutationObserver.prototype.disconnect = function () {};
  const spies = { open: 0, switchTo: 0, setView: 0, load: 0 };
  const sandbox = {
    URL: URL, URLSearchParams: URLSearchParams, JSON: JSON, Object: Object, Array: Array, String: String,
    Number: Number, Promise: Promise, Error: Error, Math: Math, Date: Date,
    encodeURIComponent: encodeURIComponent, decodeURIComponent: decodeURIComponent, console: console,
    document: document, location: location,
    history: {
      pushState: function (st, t, next) {
        pushed.push(String(next));
        const u = new URL(String(next), "http://127.0.0.1");
        location.search = u.search;
        location.href = u.href;
      }
    },
    localStorage: local, sessionStorage: session, MutationObserver: MutationObserver,
    fetch: function (url, init) {
      const u = String(url);
      calls.push({ url: u, method: (init && init.method) || "GET", body: init && init.body ? String(init.body) : "", headers: (init && init.headers) || {} });
      const res = nqRoute(spec, u, init, server);
      nqAddData(data, res.body);
      if (res.status === "throw") return Promise.reject(new Error("network"));
      if (res.status === "hang") {
        // No answer: only an abort (the page's own timer on the fake clock) ends the wait.
        return new Promise(function (resolve, reject) {
          const sig = init && init.signal;
          const gone = function () { const e = new Error("The operation was aborted."); e.name = "AbortError"; reject(e); };
          if (sig && sig.aborted) gone();
          else if (sig && typeof sig.addEventListener === "function") sig.addEventListener("abort", gone);
        });
      }
      return Promise.resolve({
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        json: function () { return res.body === "not json" ? Promise.reject(new Error("bad json")) : Promise.resolve(res.body); }
      });
    },
    addEventListener: function (ev, fn) { attached.add("window " + ev); (winListeners[ev] = winListeners[ev] || []).push(fn); },
    load: function () { spies.load += 1; },
    // Pop-up words count as on screen: alert, confirm (answers yes, so the flow goes on) and prompt.
    alert: function (t) { dialogs.push("alert " + t); note(t); },
    confirm: function (t) { dialogs.push("confirm " + t); note(t); return true; },
    prompt: function (t, d) { dialogs.push("prompt " + t); note(t); note(d); return null; }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  // new Text(data) / new Comment(data), as in a browser.
  sandbox.Text = function Text(t) { return document.createTextNode(t == null ? "" : t); };
  sandbox.Comment = function Comment(t) { return document.createComment(t == null ? "" : t); };
  // spec.clock: timers and AbortController on a fake clock (nothing waits for real time); advance() runs them.
  const clock = { now: 0, seq: 0, timers: [] };
  if (spec.clock) {
    sandbox.setTimeout = function (fn, ms) { const id = ++clock.seq; clock.timers.push({ id: id, at: clock.now + Math.max(0, Number(ms) || 0), fn: fn }); return id; };
    sandbox.clearTimeout = function (id) { clock.timers = clock.timers.filter(function (t) { return t.id !== id; }); };
    sandbox.setInterval = function (fn, ms) { const id = ++clock.seq; clock.timers.push({ id: id, at: clock.now + Math.max(1, Number(ms) || 1), fn: fn, every: Math.max(1, Number(ms) || 1) }); return id; };
    sandbox.clearInterval = sandbox.clearTimeout;
    sandbox.AbortController = AbortController;
  }
  const docAdd = document.addEventListener;
  document.addEventListener = function (ev, fn) { attached.add("document " + ev); return docAdd.call(document, ev, fn); };
  vm.createContext(sandbox);
  const tick = async function () { for (let i = 0; i < 40; i++) await new Promise(function (r) { setImmediate(r); }); snap(); };
  async function advance(ms) {
    const end = clock.now + ms;
    for (let n = 0; n < 400; n++) {
      let next = null;
      clock.timers.forEach(function (t) { if (t.at <= end && (!next || t.at < next.at || (t.at === next.at && t.id < next.id))) next = t; });
      if (!next) break;
      clock.now = next.at;
      if (next.every) next.at += next.every;
      else clock.timers = clock.timers.filter(function (t) { return t !== next; });
      try { next.fn(); } catch (e) {}
      for (let i = 0; i < 10; i++) await new Promise(function (r) { setImmediate(r); });
    }
    clock.now = end;
    await tick();
  }
  nqScript(srcs["desk-switch.js"], "desk-switch.js").runInContext(sandbox);
  const D = sandbox.AIADesks;
  if (D) {
    ["open", "switchTo", "setView"].forEach(function (k) {
      const orig = D[k];
      if (typeof orig === "function") D[k] = function () { spies[k] += 1; return orig.apply(D, arguments); };
    });
  }
  nqScript(srcs["queue-login.js"], "queue-login.js").runInContext(sandbox);
  const fns = document.listeners.DOMContentLoaded || [];
  for (let i = 0; i < fns.length; i++) {
    // On the fake clock a read may hang until advance() aborts it, so the boot is not awaited to the end.
    if (spec.clock) await Promise.race([Promise.resolve(fns[i]()), (async function () { for (let k = 0; k < 200; k++) await new Promise(function (r) { setImmediate(r); }); })()]);
    else await fns[i]();
  }
  await tick();
  function all(pred) { const out = []; walk(document.documentElement, function (el) { if (pred(el)) out.push(el); }); return out; }
  function attr(name) { return all(function (el) { return el.getAttribute(name) !== null; }); }
  function byText(tag, text) { return all(function (el) { return el.tagName === tag && el.textContent === text; })[0] || null; }
  async function click(el) {
    if (!el) throw new Error("nothing to click");
    snap();
    for (let n = el; n; n = n.parentNode) {
      ((n.listeners && n.listeners.click) || []).forEach(function (fn) { fn({ target: el }); });
    }
    ((document.listeners && document.listeners.click) || []).forEach(function (fn) { fn({ target: el }); });
    snap();
  }
  function qcalls(method) { return calls.filter(function (c) { return c.url === "/api/queues" && (!method || c.method === method); }); }
  const page = {
    document: document, local: local, session: session, calls: calls, pushed: pushed, spies: spies, tick: tick, click: click,
    all: all, attr: attr, byText: byText, server: server, qcalls: qcalls, phoneWrites: phoneWrites,
    storeWrites: storeWrites, seedPhoneNames: nqPhoneSeedNames(spec), rendered: rendered, data: data, snap: snap, dialogs: dialogs,
    location: location, winListeners: winListeners, D: D, step: step, stepVisible: function () { return stepVisible; }, advance: advance, attached: attached, sandbox: sandbox,
    rows: function () { return server.rows; },
    banner: function () { return document.getElementById("banner").textContent; },
    titles: function () { return all(function (el) { return el.tagName === "H3"; }).map(function (el) { return el.textContent; }); },
    labels: function () { return all(function (el) { return el.className === "queue-desk-label"; }).map(function (el) { return el.textContent; }); },
    cardTexts: function () { const out = []; walk(document.getElementById("queue-all-cards"), function (el) { if (el.tagName === "P") out.push(el.textContent); }); return out; },
    namedTexts: function () { const out = []; walk(document.getElementById("queue-named"), function (el) { if (!el.children.length) out.push(el.textContent); }); return out; },
    alerts: function () { return all(function (el) { return el.getAttribute("role") === "alert" && !el.hidden && el.textContent; }).map(function (el) { return el.textContent; }); },
    chips: function () { return attr("data-queue-named"); },
    picks: function () { return attr("data-queue-name-pick"); },
    errText: function () { const e = attr("data-queue-named-error")[0]; return e && !e.hidden ? e.textContent : ""; },
    sheet: function () { return document.getElementById("queue-named-sheet"); },
    input: function () { return document.getElementById("queue-named-name"); }
  };
  nqOpenPages.push(page);
  return page;
}

function nqSeed(n, extra) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(Object.assign({ id: "q" + i, name: "Set " + i, desks: ["north"] }, extra || {}));
  return out;
}
function aqOne(name, desks, id) { return [{ id: id || "qa", name: name || "Front counter", desks: desks || ["north", "south"] }]; }
function nqListedOk(slugs) {
  return http(200, { ok: true, jobs: slugs.map(function (s) { return job(s === "south" ? SOUTH : s === "east" ? EAST : NORTH); }) });
}
function nqListed(calls) { return calls.filter(function (c) { return /\/api\/jobs\?desks=/.test(c.url) && c.url.indexOf("desks=all") < 0; }); }
function nqDeskReads(calls) { return workspaces(calls); }
function nqPressed(p, slug) {
  const b = p.picks().filter(function (el) { return el.getAttribute("data-queue-name-pick") === slug; })[0];
  return b ? b.getAttribute("aria-pressed") : "missing";
}
async function nqTogglePick(p, slug) {
  const b = p.picks().filter(function (el) { return el.getAttribute("data-queue-name-pick") === slug; })[0];
  await p.click(b);
}
async function nqSave(p, name, unpick) {
  await p.click(p.attr("data-queue-name-open")[0]);
  const input = p.input();
  if (!input) throw new Error("no name field");
  input.value = name;
  for (let i = 0; i < (unpick || []).length; i++) await nqTogglePick(p, unpick[i]);
  await p.click(p.attr("data-queue-name-save")[0]);
  await p.tick();
}
function bodyOf(c) { try { return JSON.parse(c.body || "null"); } catch (e) { return null; } }
// Every fetch the Queue may make: the existing reads plus GET/POST /api/queues with save or forget bodies.
function nqFetchFaults(calls, listedOk) {
  const f = [];
  calls.forEach(function (c) {
    const u = c.url;
    if (c.method === "GET" && u === "/api/jobs?desks=all") return;
    if (c.method === "GET" && /^\/api\/jobs\?workspace=[a-z0-9-]+$/.test(u)) return;
    if (c.method === "POST" && u === "/api/desks" && JSON.parse(c.body || "{}").action === "mine" && Object.keys(JSON.parse(c.body)).length === 1) return;
    const lm = u.match(/^\/api\/jobs\?desks=([a-z0-9,-]+)$/);
    if (c.method === "GET" && lm && listedOk.indexOf(lm[1]) >= 0) return;
    if (u === "/api/queues" && c.method === "GET" && !c.body) return;
    if (u === "/api/queues" && c.method === "POST") {
      const b = bodyOf(c) || {};
      const keys = Object.keys(b).sort().join(",");
      if (b.action === "save" && (keys === "action,desks,name" || keys === "action,desks,id,name")) return;
      if (b.action === "forget" && keys === "action,id") return;
    }
    f.push("unexpected fetch " + c.method + " " + u + (c.body ? " " + c.body : ""));
  });
  return f;
}

// ---- State sweep (S1). Every state the Queue can be in, reached on purpose: 0..14 account queues, every
// answer the code branches on (plus catch-all 4xx/5xx, a network error, a bad body and a timeout) on each
// read and write, and every event the page listens for (plus the usual window and document events).
// After each step the whole screen (plus every word written and every pop-up since the step before) must
// equal that state's pinned list, so a listed word, a handed name or two approved lines in the wrong
// state fail. The pinned lists were taken from this head's behaviour (same as main's for every state main
// has); NQ_STATE_* below.
//
// Listeners: NQ_LISTENERS is every addEventListener in queue-login.js and desk-switch.js (target kind and
// event), taken from the source and pinned. A listener in the source that is not pinned, an event name
// that is not a plain string, an on<event> handler, or a listener added at run time that is not pinned fails.
const NQ_LISTENERS = ["document DOMContentLoaded", "document click", "document focusout", "document input", "document visibilitychange", "element click", "window focus", "window popstate"];
const NQ_FIRE_EXTRA = ["window storage", "window hashchange", "window online", "window offline", "window pageshow", "window pagehide", "window blur",
  "window resize", "window message", "window beforeunload", "window load", "window error", "document keydown", "document change", "document submit"];
const NQ_SWEEP_STATUSES = [
  ["200 not ok", function () { return http(200, { ok: false }); }],
  ["204 empty", function () { return http(204, null); }],
  ["200 bad body", function () { return http(200, "not json"); }],
  ["400 name", function () { return http(400, { ok: false, error: "name" }); }],
  ["400 desks", function () { return http(400, { ok: false, error: "desks" }); }],
  ["400 other", function () { return http(400, { ok: false, error: "bad" }); }],
  ["401", function () { return http(401, { ok: false, error: "session" }); }],
  ["403", function () { return http(403, { ok: false, error: "session" }); }],
  ["404 id", function () { return http(404, { ok: false, error: "id" }); }],
  ["404", function () { return http(404, { ok: false }); }],
  ["405", function () { return http(405, { ok: false, error: "method" }); }],
  ["408", function () { return http(408, {}); }],
  ["409 full", function () { return http(409, { ok: false, error: "full" }); }],
  ["410", function () { return http(410, {}); }],
  ["413", function () { return http(413, {}); }],
  ["418", function () { return http(418, {}); }],
  ["422", function () { return http(422, { ok: false }); }],
  ["429", function () { return http(429, { ok: false, error: "rate" }); }],
  ["500", function () { return http(500, {}); }],
  ["501", function () { return http(501, {}); }],
  ["502", function () { return http(502, {}); }],
  ["503", function () { return http(503, {}); }],
  ["504", function () { return http(504, {}); }],
  ["599", function () { return http(599, {}); }],
  ["network", function () { return { status: "throw" }; }],
  ["timeout", function () { return { status: "hang" }; }]
];
const NQ_SWEEP_WAIT_MS = 8001; // queue-login.js QUEUE_WAIT_MS is 8000

function nqListenerSourceFaults(srcs) {
  const f = [];
  const found = new Set();
  ["queue-login.js", "desk-switch.js"].forEach(function (file) {
    const src = nqStripComments(srcs[file]);
    const re = /([A-Za-z_$][\w$]*)\s*\.\s*addEventListener\s*\(\s*([^,)]*)/g;
    let m;
    while ((m = re.exec(src))) {
      const lit = m[2].trim().match(/^"([A-Za-z]+)"$/);
      if (!lit) { f.push(file + " adds a listener whose event is not a plain string: " + m[0].slice(0, 80)); continue; }
      const kind = m[1] === "window" ? "window" : m[1] === "document" ? "document" : "element";
      found.add(kind + " " + lit[1]);
    }
    if (/\baddEventListener\s*\(/.test(src.replace(re, ""))) f.push(file + " adds a listener the pin cannot read");
    const on = src.match(/\.\s*on[a-z]+\s*=[^=]/g);
    if (on) f.push(file + " sets an on<event> handler " + JSON.stringify(on));
  });
  found.forEach(function (k) { if (NQ_LISTENERS.indexOf(k) < 0) f.push("listener not pinned (no sweep coverage): " + k); });
  NQ_LISTENERS.forEach(function (k) { if (!found.has(k)) f.push("pinned listener gone from the source: " + k); });
  return f;
}

function nqExpandScreen(code) {
  const out = [];
  String(code).split(",").forEach(function (part) {
    if (!part) return;
    const r = part.split("-");
    const a = parseInt(r[0], 36), b = r.length > 1 ? parseInt(r[1], 36) : a;
    for (let i = a; i <= b; i++) out.push(NQ_STATE_POOL[i]);
  });
  return out;
}

async function nqSweep(srcs, add) {
  const states = {};
  const visStates = {};
  const seen = [];
  function rec(p, name) {
    if (Object.prototype.hasOwnProperty.call(states, name)) { add("S1", "state recorded twice " + name); return; }
    states[name] = p.step();
    visStates[name] = p.stepVisible();
  }
  async function fire(p, kv) {
    const sp = kv.indexOf(" "), kind = kv.slice(0, sp), ev = kv.slice(sp + 1);
    const body = p.document.body;
    const e = { type: ev, target: body, key: "aia_queues", newValue: null, oldValue: null, persisted: false, data: null,
      preventDefault: function () {}, stopPropagation: function () {} };
    if (kind === "window") {
      (p.winListeners[ev] || []).slice().forEach(function (fn) { try { fn(e); } catch (x) {} });
      if (typeof p.sandbox["on" + ev] === "function") { try { p.sandbox["on" + ev](e); } catch (x) {} }
    } else if (kind === "document") {
      ((p.document.listeners && p.document.listeners[ev]) || []).slice().forEach(function (fn) { try { fn(e); } catch (x) {} });
      if (typeof p.document["on" + ev] === "function") { try { p.document["on" + ev](e); } catch (x) {} }
    } else {
      p.all(function (el) { return el.listeners && el.listeners[ev] && el.listeners[ev].length; }).forEach(function (el) {
        el.listeners[ev].slice().forEach(function (fn) { try { fn({ type: ev, target: el, preventDefault: function () {}, stopPropagation: function () {} }); } catch (x) {} });
      });
    }
    await p.tick();
  }
  function done(p) { seen.push(p); }

  // 0..14 account queues: load, open a queue, the name form, a save, a forget, then the clock.
  for (let n = 0; n <= 14; n++) {
    const p = await nqPage(srcs, { server: nqSeed(n), listed: nqListedOk, clock: true });
    const at = "queues " + n + ": ";
    rec(p, at + "loaded");
    if (p.chips().length) { await p.click(p.chips()[0]); await p.tick(); }
    rec(p, at + "queue open");
    const open = p.attr("data-queue-name-open")[0];
    if (open) {
      await p.click(open);
      rec(p, at + "name form");
      const input = p.input();
      if (input) {
        input.value = "Sweep";
        const save = p.attr("data-queue-name-save")[0];
        if (save) { await p.click(save); await p.tick(); }
      }
    }
    rec(p, at + "saved");
    const cancel = p.attr("data-queue-name-cancel")[0];
    if (cancel) await p.click(cancel);
    if (p.chips().length) { await p.click(p.chips()[0]); await p.tick(); }
    const forget = p.byText("BUTTON", "Forget this queue");
    if (forget) { await p.click(forget); await p.tick(); }
    rec(p, at + "forgot");
    await p.advance(65000);
    rec(p, at + "clock");
    done(p);
  }

  // Every answer on every read and write the Queue makes, one page per answer: the first GET /api/queues,
  // the all-desks and per-desk reads at boot, the queue's cards, the first save and the first forget all
  // get it; a second try gets a good answer.
  for (const st of NQ_SWEEP_STATUSES) {
    const name = st[0], res = st[1];
    const hang = name === "timeout";
    let g = 0, k = 0, f = 0, c = 0;
    const p = await nqPage(srcs, {
      server: nqSeed(3), clock: true, all: res(), desk: { north: res(), south: res(), east: res() },
      queuesGet: function () { g += 1; return g === 1 ? res() : null; },
      listed: function (slugs) { c += 1; return c === 1 ? res() : nqListedOk(slugs); },
      queuesPost: function (b) {
        if (b && b.action === "save") { k += 1; return k === 1 ? res() : null; }
        if (b && b.action === "forget") { f += 1; return f === 1 ? res() : null; }
        return null;
      }
    });
    const at = "answer " + name + ": ";
    async function settle(what) { if (hang) { rec(p, at + what + " waiting"); await p.advance(NQ_SWEEP_WAIT_MS); } rec(p, at + what); }
    await settle("load");
    const retry = p.attr("data-queue-named-retry")[0];
    if (retry) { await p.click(retry); await p.tick(); }
    rec(p, at + "load try again");
    if (p.chips().length) { await p.click(p.chips()[0]); await p.tick(); }
    await settle("queue cards");
    const open = p.attr("data-queue-name-open")[0];
    if (open) {
      await p.click(open);
      if (p.input()) p.input().value = "Sweep";
      const save = p.attr("data-queue-name-save")[0];
      if (save) { await p.click(save); await p.tick(); }
    }
    await settle("save");
    const cancel = p.attr("data-queue-name-cancel")[0];
    if (cancel) await p.click(cancel);
    if (p.chips().length) { await p.click(p.chips()[0]); await p.tick(); }
    const forget = p.byText("BUTTON", "Forget this queue");
    if (forget) { await p.click(forget); await p.tick(); }
    await settle("forget");
    done(p);
  }

  // Every event, at 0, 5 and 12 queues.
  const fireList = NQ_LISTENERS.filter(function (k) { return k !== "document DOMContentLoaded"; }).concat(NQ_FIRE_EXTRA);
  for (const n of [0, 5, 12]) {
    const p = await nqPage(srcs, { server: nqSeed(n), listed: nqListedOk, clock: true });
    rec(p, "events at " + n + ": loaded");
    for (const kv of fireList) { await fire(p, kv); rec(p, "events at " + n + ": " + kv); }
    p.document.hidden = true;
    await fire(p, "document visibilitychange");
    rec(p, "events at " + n + ": hidden");
    p.document.hidden = false;
    await fire(p, "document visibilitychange");
    await p.advance(65000);
    rec(p, "events at " + n + ": shown, clock");
    done(p);
  }

  // Run-time listeners must all be pinned.
  const rt = new Set();
  seen.forEach(function (p) { p.attached.forEach(function (k) { rt.add(k); }); });
  rt.forEach(function (k) { if (NQ_LISTENERS.indexOf(k) < 0) add("S1", "listener added at run time is not pinned: " + k); });
  nqListenerSourceFaults(srcs).forEach(function (m) { add("S1", m); });

  nqSweepLast = states; nqSweepVis = visStates;
  if (!NQ_STATES) { add("S1", "no pinned state lists"); return states; }
  Object.keys(states).forEach(function (name) {
    if (!Object.prototype.hasOwnProperty.call(NQ_STATES, name)) { add("S1", "state not pinned " + name); return; }
    const want = nqExpandScreen(NQ_STATE_SCREENS[NQ_STATES[name]]);
    const wantSet = new Set(want), got = new Set(states[name]);
    states[name].forEach(function (t) { if (!wantSet.has(t)) add("S1", "state " + name + " shows unpinned text " + JSON.stringify(t)); });
    // Hidden text cannot satisfy a pin: a pinned line must be visible (D05-D10).
    const vis = new Set(visStates[name] || []);
    want.forEach(function (t) { if (!vis.has(t)) add("S1", "state " + name + " lost pinned text " + JSON.stringify(t) + (got.has(t) ? " (hidden)" : "")); });
  });
  Object.keys(NQ_STATES).forEach(function (name) { if (!Object.prototype.hasOwnProperty.call(states, name)) add("S1", "pinned state not reached " + name); });
  return states;
}
let nqSweepLast = null, nqSweepVis = null;
// NQ_STATE_PIN_BEGIN
// Pinned per-state screens: 299 states, 100 distinct screens, 49 strings.
// A screen lists pool indexes (base 36, a-b is a run).
const NQ_STATE_POOL = [
  "A queue is a set of desks on your AIA account.",
  "Add a desk",
  "All desks",
  "C",
  "Cancel",
  "Card",
  "Couldn't load your Queue. Try again.",
  "Couldn't load. Try again.",
  "Couldn't save. Try again.",
  "Desks in this Queue",
  "East Shop",
  "East Shop card",
  "Every desk in this Queue.",
  "For example, Front counter",
  "Forget this queue",
  "Give this a name.",
  "Loading your Queue…",
  "Name these desks",
  "Name this queue",
  "Needs you",
  "North Shop",
  "North Shop card",
  "Pick at least one desk.",
  "Pick this desk in the Queue to decide.",
  "Queue",
  "Save",
  "Set 0",
  "Set 0 in this queue.",
  "Set 1",
  "Set 10",
  "Set 11",
  "Set 12",
  "Set 2",
  "Set 3",
  "Set 4",
  "Set 5",
  "Set 6",
  "Set 7",
  "Set 8",
  "Set 9",
  "Show this desk",
  "South Shop",
  "South Shop card",
  "Sweep",
  "Sweep in this queue.",
  "This account already has 12 queues.",
  "Try again",
  "Up to date",
  "Updated just now"
];
const NQ_STATE_SCREENS = [
  "1-3,5,9-c,g-h,j-l,n-o,14-16,1b",
  "1-3,5,9-c,h,j-l,n-o,14-16,1b",
  "0-5,9-d,h-l,n-p,14-16,1b",
  "1-3,5,9-c,h,j-l,n-o,14-17,1b",
  "1-3,5,9-c,e,h,j-l,n-o,14-18,1b",
  "1-3,5,9-c,h,j-l,n-o,14-16,1c",
  "1-3,5,9-c,g-h,j-l,n-o,q,14-16,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-r,14-15,1b",
  "0-5,9-a,d-e,h-l,n-r,14-15,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-r,14-15,17,1b",
  "1-3,5,9-c,e,h,j-l,n-o,q,14-17,1b",
  "1-3,5,9-c,h,j-l,n-o,14-17,1c",
  "1-3,5,9-c,g-h,j-l,n-o,q,s,14-16,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-s,14-15,1b",
  "0-5,9-a,d-e,h-l,n-s,14-15,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-s,14-15,17,1b",
  "1-3,5,9-c,e,h,j-l,n-o,q,s,14-17,1b",
  "1-3,5,9-c,h,j-l,n-o,s,14-17,1c",
  "1-3,5,9-c,g-h,j-l,n-o,q,s,w,14-16,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-s,w,14-15,1b",
  "0-5,9-a,d-e,h-l,n-s,w,14-15,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-s,w,14-15,17,1b",
  "1-3,5,9-c,e,h,j-l,n-o,q,s,w,14-17,1b",
  "1-3,5,9-c,h,j-l,n-o,s,w,14-17,1c",
  "1-3,5,9-c,g-h,j-l,n-o,q,s,w-x,14-16,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-s,w-x,14-15,1b",
  "0-5,9-a,d-e,h-l,n-s,w-x,14-15,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-s,w-x,14-15,17,1b",
  "1-3,5,9-c,e,h,j-l,n-o,q,s,w-x,14-17,1b",
  "1-3,5,9-c,h,j-l,n-o,s,w-x,14-17,1c",
  "1-3,5,9-c,g-h,j-l,n-o,q,s,w-y,14-16,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-s,w-y,14-15,1b",
  "0-5,9-a,d-e,h-l,n-s,w-y,14-15,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-s,w-y,14-15,17,1b",
  "1-3,5,9-c,e,h,j-l,n-o,q,s,w-y,14-17,1b",
  "1-3,5,9-c,h,j-l,n-o,s,w-y,14-17,1c",
  "1-3,5,9-c,g-h,j-l,n-o,q,s,w-z,14-16,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-s,w-z,14-15,1b",
  "0-5,9-a,d-e,h-l,n-s,w-z,14-15,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-s,w-z,14-15,17,1b",
  "1-3,5,9-c,e,h,j-l,n-o,q,s,w-z,14-17,1b",
  "1-3,5,9-c,h,j-l,n-o,s,w-z,14-17,1c",
  "1-3,5,9-c,g-h,j-l,n-o,q,s,w-10,14-16,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-s,w-10,14-15,1b",
  "0-5,9-a,d-e,h-l,n-s,w-10,14-15,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-s,w-10,14-15,17,1b",
  "1-3,5,9-c,e,h,j-l,n-o,q,s,w-10,14-17,1b",
  "1-3,5,9-c,h,j-l,n-o,s,w-10,14-17,1c",
  "1-3,5,9-c,g-h,j-l,n-o,q,s,w-11,14-16,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-s,w-11,14-15,1b",
  "0-5,9-a,d-e,h-l,n-s,w-11,14-15,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-s,w-11,14-15,17,1b",
  "1-3,5,9-c,e,h,j-l,n-o,q,s,w-11,14-17,1b",
  "1-3,5,9-c,h,j-l,n-o,s,w-11,14-17,1c",
  "1-3,5,9-c,g-h,j-l,n-o,q,s,w-12,14-16,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-s,w-12,14-15,1b",
  "0-5,9-a,d-e,h-l,n-s,w-12,14-15,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-s,w-12,14-15,17,1b",
  "1-3,5,9-c,e,h,j-l,n-o,q,s,w-12,14-17,1b",
  "1-3,5,9-c,h,j-l,n-o,s,w-12,14-17,1c",
  "1-3,5,9-c,g-h,j-l,n-o,q,s,w-16,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-s,w-15,1b",
  "0-5,9-a,d-e,h-l,n-s,w-15,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-s,w-15,17,1b",
  "1-3,5,9-c,e,h,j-l,n-o,q,s,w-17,1b",
  "1-3,5,9-c,h,j-l,n-o,s,w-17,1c",
  "1-3,5,9-c,g-h,j-l,n-o,q,s-t,w-16,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-t,w-15,1b",
  "0-5,9-a,d-e,h-l,n-t,w-15,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-t,w-15,17,1b",
  "1-3,5,9-c,e,h,j-l,n-o,q,s-t,w-17,1b",
  "1-3,5,9-c,h,j-l,n-o,s-t,w-17,1c",
  "1-3,5,9-c,g-h,j-l,n-o,q,s-u,w-16,1b",
  "1-3,5,9-a,e,h,j-l,n-o,q-u,w-15,1b",
  "0-5,9-a,d-e,h-l,n-u,w-15,1b",
  "0-5,9-a,d-e,h-l,n-u,w-15,19,1b",
  "1-3,5,9-c,e,h,j-l,n-o,q,s-u,w-16,1b",
  "1-3,5,9-c,h,j-l,n-o,s-u,w-16,1c",
  "1-3,5,9-c,e,h,j-l,n-o,q,s-16,1b",
  "1-3,5,9-c,h,j-l,n-o,s-16,1c",
  "1-2,6-7,9-a,c,g,k,o,15,1a",
  "1-2,6,9-a,c,h,k,o,q,s,w,15,1a",
  "1-2,6,9-a,e,g-h,k,o,q-s,w,15,1a",
  "0-2,4,6,8-a,d-e,h-i,k,o-s,w,15,1a",
  "1-3,5,8-a,e,g-h,j-l,n-o,q-s,w,14-15,1b",
  "0-2,4,6,9-a,d-f,h-i,k,o-s,w,15,1a",
  "0-2,4,6,9-a,d-e,h-i,k,m,o-s,w,15,1a",
  "1-3,5-6,9-a,c,e,g-h,j-l,n-o,q,s,w,14-15,1a-1b",
  "0-2,4,6,9-a,d-e,h-i,k,o-s,w,15,19-1a",
  "1-2,9-a,c,g,k,o,15",
  "1-2,6-7,9-a,c,k,o,15,1a",
  "1-2,9-a,e,g-h,k,o,q-s,w,15",
  "1-2,6,9-a,e,h,k,o,q-s,w,15,1a",
  "0-2,4,6,9-a,d-e,h-i,k,o-s,w,15,1a",
  "1-3,5,9-a,e,g-h,j-l,n-o,q-s,w,14-15,1b",
  "1-3,5,8-a,e,h,j-l,n-o,q-s,w,14-15,1b",
  "1-3,5,9-c,h,j-l,n-o,q,s,w-y,14-16,1b",
  "1-3,5,9-c,h,j-l,n-o,q,s,w-y,14-16,1c",
  "1-3,5,9-c,h,j-l,n-o,q,s-u,w-16,1b",
  "1-3,5,9-c,h,j-l,n-o,q,s-u,w-16,1c"
];
const NQ_STATES = {
  "queues 0: loaded": 0,
  "queues 0: queue open": 1,
  "queues 0: name form": 2,
  "queues 0: saved": 3,
  "queues 0: forgot": 4,
  "queues 0: clock": 5,
  "queues 1: loaded": 6,
  "queues 1: queue open": 7,
  "queues 1: name form": 8,
  "queues 1: saved": 9,
  "queues 1: forgot": 10,
  "queues 1: clock": 11,
  "queues 2: loaded": 12,
  "queues 2: queue open": 13,
  "queues 2: name form": 14,
  "queues 2: saved": 15,
  "queues 2: forgot": 16,
  "queues 2: clock": 17,
  "queues 3: loaded": 18,
  "queues 3: queue open": 19,
  "queues 3: name form": 20,
  "queues 3: saved": 21,
  "queues 3: forgot": 22,
  "queues 3: clock": 23,
  "queues 4: loaded": 24,
  "queues 4: queue open": 25,
  "queues 4: name form": 26,
  "queues 4: saved": 27,
  "queues 4: forgot": 28,
  "queues 4: clock": 29,
  "queues 5: loaded": 30,
  "queues 5: queue open": 31,
  "queues 5: name form": 32,
  "queues 5: saved": 33,
  "queues 5: forgot": 34,
  "queues 5: clock": 35,
  "queues 6: loaded": 36,
  "queues 6: queue open": 37,
  "queues 6: name form": 38,
  "queues 6: saved": 39,
  "queues 6: forgot": 40,
  "queues 6: clock": 41,
  "queues 7: loaded": 42,
  "queues 7: queue open": 43,
  "queues 7: name form": 44,
  "queues 7: saved": 45,
  "queues 7: forgot": 46,
  "queues 7: clock": 47,
  "queues 8: loaded": 48,
  "queues 8: queue open": 49,
  "queues 8: name form": 50,
  "queues 8: saved": 51,
  "queues 8: forgot": 52,
  "queues 8: clock": 53,
  "queues 9: loaded": 54,
  "queues 9: queue open": 55,
  "queues 9: name form": 56,
  "queues 9: saved": 57,
  "queues 9: forgot": 58,
  "queues 9: clock": 59,
  "queues 10: loaded": 60,
  "queues 10: queue open": 61,
  "queues 10: name form": 62,
  "queues 10: saved": 63,
  "queues 10: forgot": 64,
  "queues 10: clock": 65,
  "queues 11: loaded": 66,
  "queues 11: queue open": 67,
  "queues 11: name form": 68,
  "queues 11: saved": 69,
  "queues 11: forgot": 70,
  "queues 11: clock": 71,
  "queues 12: loaded": 72,
  "queues 12: queue open": 73,
  "queues 12: name form": 74,
  "queues 12: saved": 75,
  "queues 12: forgot": 76,
  "queues 12: clock": 77,
  "queues 13: loaded": 72,
  "queues 13: queue open": 73,
  "queues 13: name form": 74,
  "queues 13: saved": 75,
  "queues 13: forgot": 78,
  "queues 13: clock": 79,
  "queues 14: loaded": 72,
  "queues 14: queue open": 73,
  "queues 14: name form": 74,
  "queues 14: saved": 75,
  "queues 14: forgot": 78,
  "queues 14: clock": 79,
  "answer 200 not ok: load": 80,
  "answer 200 not ok: load try again": 81,
  "answer 200 not ok: queue cards": 82,
  "answer 200 not ok: save": 83,
  "answer 200 not ok: forget": 84,
  "answer 204 empty: load": 80,
  "answer 204 empty: load try again": 81,
  "answer 204 empty: queue cards": 82,
  "answer 204 empty: save": 83,
  "answer 204 empty: forget": 84,
  "answer 200 bad body: load": 80,
  "answer 200 bad body: load try again": 81,
  "answer 200 bad body: queue cards": 82,
  "answer 200 bad body: save": 83,
  "answer 200 bad body: forget": 84,
  "answer 400 name: load": 80,
  "answer 400 name: load try again": 81,
  "answer 400 name: queue cards": 82,
  "answer 400 name: save": 85,
  "answer 400 name: forget": 84,
  "answer 400 desks: load": 80,
  "answer 400 desks: load try again": 81,
  "answer 400 desks: queue cards": 82,
  "answer 400 desks: save": 86,
  "answer 400 desks: forget": 84,
  "answer 400 other: load": 80,
  "answer 400 other: load try again": 81,
  "answer 400 other: queue cards": 82,
  "answer 400 other: save": 83,
  "answer 400 other: forget": 84,
  "answer 401: load": 80,
  "answer 401: load try again": 81,
  "answer 401: queue cards": 82,
  "answer 401: save": 83,
  "answer 401: forget": 84,
  "answer 403: load": 80,
  "answer 403: load try again": 81,
  "answer 403: queue cards": 82,
  "answer 403: save": 83,
  "answer 403: forget": 84,
  "answer 404 id: load": 80,
  "answer 404 id: load try again": 81,
  "answer 404 id: queue cards": 82,
  "answer 404 id: save": 83,
  "answer 404 id: forget": 87,
  "answer 404: load": 80,
  "answer 404: load try again": 81,
  "answer 404: queue cards": 82,
  "answer 404: save": 83,
  "answer 404: forget": 84,
  "answer 405: load": 80,
  "answer 405: load try again": 81,
  "answer 405: queue cards": 82,
  "answer 405: save": 83,
  "answer 405: forget": 84,
  "answer 408: load": 80,
  "answer 408: load try again": 81,
  "answer 408: queue cards": 82,
  "answer 408: save": 83,
  "answer 408: forget": 84,
  "answer 409 full: load": 80,
  "answer 409 full: load try again": 81,
  "answer 409 full: queue cards": 82,
  "answer 409 full: save": 88,
  "answer 409 full: forget": 84,
  "answer 410: load": 80,
  "answer 410: load try again": 81,
  "answer 410: queue cards": 82,
  "answer 410: save": 83,
  "answer 410: forget": 84,
  "answer 413: load": 80,
  "answer 413: load try again": 81,
  "answer 413: queue cards": 82,
  "answer 413: save": 83,
  "answer 413: forget": 84,
  "answer 418: load": 80,
  "answer 418: load try again": 81,
  "answer 418: queue cards": 82,
  "answer 418: save": 83,
  "answer 418: forget": 84,
  "answer 422: load": 80,
  "answer 422: load try again": 81,
  "answer 422: queue cards": 82,
  "answer 422: save": 83,
  "answer 422: forget": 84,
  "answer 429: load": 80,
  "answer 429: load try again": 81,
  "answer 429: queue cards": 82,
  "answer 429: save": 83,
  "answer 429: forget": 84,
  "answer 500: load": 80,
  "answer 500: load try again": 81,
  "answer 500: queue cards": 82,
  "answer 500: save": 83,
  "answer 500: forget": 84,
  "answer 501: load": 80,
  "answer 501: load try again": 81,
  "answer 501: queue cards": 82,
  "answer 501: save": 83,
  "answer 501: forget": 84,
  "answer 502: load": 80,
  "answer 502: load try again": 81,
  "answer 502: queue cards": 82,
  "answer 502: save": 83,
  "answer 502: forget": 84,
  "answer 503: load": 80,
  "answer 503: load try again": 81,
  "answer 503: queue cards": 82,
  "answer 503: save": 83,
  "answer 503: forget": 84,
  "answer 504: load": 80,
  "answer 504: load try again": 81,
  "answer 504: queue cards": 82,
  "answer 504: save": 83,
  "answer 504: forget": 84,
  "answer 599: load": 80,
  "answer 599: load try again": 81,
  "answer 599: queue cards": 82,
  "answer 599: save": 83,
  "answer 599: forget": 84,
  "answer network: load": 80,
  "answer network: load try again": 81,
  "answer network: queue cards": 82,
  "answer network: save": 83,
  "answer network: forget": 84,
  "answer timeout: load waiting": 89,
  "answer timeout: load": 90,
  "answer timeout: load try again": 81,
  "answer timeout: queue cards waiting": 91,
  "answer timeout: queue cards": 92,
  "answer timeout: save waiting": 93,
  "answer timeout: save": 83,
  "answer timeout: forget waiting": 94,
  "answer timeout: forget": 95,
  "events at 0: loaded": 0,
  "events at 0: document click": 1,
  "events at 0: document focusout": 1,
  "events at 0: document input": 1,
  "events at 0: document visibilitychange": 1,
  "events at 0: element click": 1,
  "events at 0: window focus": 1,
  "events at 0: window popstate": 1,
  "events at 0: window storage": 1,
  "events at 0: window hashchange": 1,
  "events at 0: window online": 1,
  "events at 0: window offline": 1,
  "events at 0: window pageshow": 1,
  "events at 0: window pagehide": 1,
  "events at 0: window blur": 1,
  "events at 0: window resize": 1,
  "events at 0: window message": 1,
  "events at 0: window beforeunload": 1,
  "events at 0: window load": 1,
  "events at 0: window error": 1,
  "events at 0: document keydown": 1,
  "events at 0: document change": 1,
  "events at 0: document submit": 1,
  "events at 0: hidden": 1,
  "events at 0: shown, clock": 5,
  "events at 5: loaded": 30,
  "events at 5: document click": 96,
  "events at 5: document focusout": 96,
  "events at 5: document input": 96,
  "events at 5: document visibilitychange": 96,
  "events at 5: element click": 96,
  "events at 5: window focus": 96,
  "events at 5: window popstate": 96,
  "events at 5: window storage": 96,
  "events at 5: window hashchange": 96,
  "events at 5: window online": 96,
  "events at 5: window offline": 96,
  "events at 5: window pageshow": 96,
  "events at 5: window pagehide": 96,
  "events at 5: window blur": 96,
  "events at 5: window resize": 96,
  "events at 5: window message": 96,
  "events at 5: window beforeunload": 96,
  "events at 5: window load": 96,
  "events at 5: window error": 96,
  "events at 5: document keydown": 96,
  "events at 5: document change": 96,
  "events at 5: document submit": 96,
  "events at 5: hidden": 96,
  "events at 5: shown, clock": 97,
  "events at 12: loaded": 72,
  "events at 12: document click": 98,
  "events at 12: document focusout": 98,
  "events at 12: document input": 98,
  "events at 12: document visibilitychange": 98,
  "events at 12: element click": 98,
  "events at 12: window focus": 98,
  "events at 12: window popstate": 98,
  "events at 12: window storage": 98,
  "events at 12: window hashchange": 98,
  "events at 12: window online": 98,
  "events at 12: window offline": 98,
  "events at 12: window pageshow": 98,
  "events at 12: window pagehide": 98,
  "events at 12: window blur": 98,
  "events at 12: window resize": 98,
  "events at 12: window message": 98,
  "events at 12: window beforeunload": 98,
  "events at 12: window load": 98,
  "events at 12: window error": 98,
  "events at 12: document keydown": 98,
  "events at 12: document change": 98,
  "events at 12: document submit": 98,
  "events at 12: hidden": 98,
  "events at 12: shown, clock": 99
};
// NQ_STATE_PIN_END
function nqStateTable(states) {
  const fam = {};
  Object.keys(states).forEach(function (n) {
    const f = /^queues /.test(n) ? "queue counts 0-14" : /^events /.test(n) ? "events" : "answers (" + NQ_SWEEP_STATUSES.length + " kinds)";
    (fam[f] = fam[f] || []).push(n);
  });
  const distinct = new Set(Object.keys(states).map(function (n) { return states[n].join("\u0001"); })).size;
  const lines = Object.keys(fam).map(function (f) { return f + ": " + fam[f].length + " states"; });
  return { total: Object.keys(states).length, distinct: distinct, lines: lines };
}

async function nqGroups(srcs, opt) {
  const G = {};
  function add(g, msg) { (G[g] = G[g] || []).push(msg); }
  nqOpenPages.length = 0;
  const ran = [];
  Object.defineProperty(G, "__ran", { value: ran, enumerable: false });
  async function run(g, fn) {
    // opt.only: just these groups (a drop names one); opt.stop: stop at the first group that fails (a mutant).
    if (opt && opt.only && opt.only.indexOf(g) < 0) return;
    if (opt && opt.stop && Object.keys(G).some(function (k) { return G[k].length; })) return;
    ran.push(g);
    const from = nqOpenPages.length;
    try { await fn(); } catch (e) { add(g, "threw " + ((e && e.message) || e)); }
    nqOpenPages.slice(from).forEach(function (p) {
      nqNameStoreFaults(p).forEach(function (m) { add(g, m); });
      nqRenderFaults(p).forEach(function (m) { add(g, m); });
    });
  }

  // N1 save / open / forget round-trip on the account, with desk labels and the queue banner.
  await run("N1", async function () {
    const p = await nqPage(srcs, { listed: nqListedOk });
    if (p.qcalls("GET").length !== 1) add("N1", "signed in must read GET /api/queues once, saw " + p.qcalls("GET").length);
    if (!p.byText("BUTTON", "Name these desks")) add("N1", "no Name these desks button");
    if (p.chips().length) add("N1", "a chip before any save");
    await p.click(p.attr("data-queue-name-open")[0]);
    if (!p.sheet()) { add("N1", "Name these desks did not open the form"); return; }
    if (!p.byText("H2", "Name this queue")) add("N1", "form heading is not Name this queue");
    if (!p.input() || p.input().getAttribute("placeholder") !== "For example, Front counter") add("N1", "name field hint missing");
    if (!p.byText("P", "A queue is a set of desks on your AIA account.")) add("N1", "help line missing");
    if (!p.byText("BUTTON", "Save") || !p.byText("BUTTON", "Cancel")) add("N1", "Save or Cancel missing");
    if (p.picks().length !== 3 || ["north", "south", "east"].some(function (s) { return nqPressed(p, s) !== "true"; })) add("N1", "All desks must pre-pick every desk on the list");
    p.input().value = "  Front \t  counter  ";
    await nqTogglePick(p, "east");
    const before = p.calls.length;
    await p.click(p.attr("data-queue-name-save")[0]);
    await p.tick();
    const posted = p.calls.slice(before);
    if (posted.length !== 1 || posted[0].url !== "/api/queues" || posted[0].method !== "POST") add("N1", "Save must make exactly one POST /api/queues, saw " + posted.map(function (c) { return c.method + " " + c.url; }).join(" | "));
    else if (JSON.stringify(bodyOf(posted[0])) !== '{"action":"save","name":"Front counter","desks":["north","south"]}') add("N1", "save body " + posted[0].body);
    const r = p.rows();
    if (r.length !== 1 || r[0].name !== "Front counter" || JSON.stringify(r[0].desks) !== '["north","south"]') { add("N1", "account did not get one Front counter row: " + JSON.stringify(r)); return; }
    if (p.local.getItem("aia_queues") !== null) add("N1", "save wrote to the phone list");
    if (p.sheet()) add("N1", "form still open after Save");
    const chip = p.chips()[0];
    if (!chip || chip.textContent !== "Front counter" || p.chips().length !== 1) { add("N1", "no Front counter chip"); return; }
    if (p.attr("data-queue-forget").length) add("N1", "Forget shows before a queue is open");
    await p.click(chip);
    const now = p.titles();
    if (now.indexOf("East Shop card") >= 0) add("N1", "a desk outside the queue painted on open (" + now.join(", ") + ")");
    await p.tick();
    const listed = nqListed(p.calls);
    if (listed.length !== 1 || listed[0].url !== "/api/jobs?desks=north,south") add("N1", "open must call GET /api/jobs?desks=north,south once (" + p.calls.map(function (c) { return c.url; }).join(" | ") + ")");
    if (nqDeskReads(p.calls).length) add("N1", "per-desk reads on a good list read");
    if (p.banner() !== "Front counter in this queue.") add("N1", "banner is " + JSON.stringify(p.banner()));
    const t = p.titles();
    if (t.indexOf("North Shop card") < 0 || t.indexOf("South Shop card") < 0 || t.indexOf("East Shop card") >= 0) add("N1", "queue cards wrong (" + t.join(", ") + ")");
    const l = p.labels();
    if (l.indexOf("North Shop") < 0 || l.indexOf("South Shop") < 0) add("N1", "queue cards must keep their desk names (" + l.join(", ") + ")");
    if (!p.chips()[0] || p.chips()[0].className !== "on") add("N1", "open chip not marked on");
    if (p.pushed[p.pushed.length - 1] !== "/desk.html?desks=north%2Csouth") add("N1", "URL is " + p.pushed[p.pushed.length - 1]);
    const forget = p.byText("BUTTON", "Forget this queue");
    if (!forget) { add("N1", "no Forget this queue while open"); return; }
    const id = r[0].id;
    const pre = p.calls.length;
    await p.click(forget);
    await p.tick();
    const fposts = p.calls.slice(pre).filter(function (c) { return c.method !== "GET"; });
    if (fposts.length !== 1 || JSON.stringify(bodyOf(fposts[0])) !== JSON.stringify({ action: "forget", id: id })) add("N1", "Forget must make exactly one POST /api/queues forget, saw " + fposts.map(function (c) { return c.method + " " + c.url + " " + c.body; }).join(" | "));
    if (p.rows().length) add("N1", "Forget left the account row " + JSON.stringify(p.rows()));
    if (p.chips().length) add("N1", "chip still there after Forget");
    if (p.attr("data-queue-forget").length) add("N1", "Forget still shown after Forget");
    if (p.banner() !== "Every desk in this Queue.") add("N1", "after Forget the banner is " + JSON.stringify(p.banner()));
    const desksLeft = p.attr("data-queue-desk").map(function (el) { return el.textContent; });
    if (["North Shop", "South Shop", "East Shop"].some(function (n) { return desksLeft.indexOf(n) < 0; })) add("N1", "desks left the picker after Forget");
    if (p.phoneWrites.length) add("N1", "the phone list was written " + JSON.stringify(p.phoneWrites));
  });

  // N2 at most 12 queues on the account.
  await run("N2", async function () {
    const p = await nqPage(srcs, { server: nqSeed(12) });
    if (p.chips().length !== 12) add("N2", "12 account queues must show 12 chips, saw " + p.chips().length);
    const before = p.qcalls("POST").length;
    await nqSave(p, "Thirteenth");
    if (p.errText() !== AQ_FULL) add("N2", "13th queue error is " + JSON.stringify(p.errText()));
    if (p.rows().length !== 12) add("N2", "13th queue was stored");
    if (p.qcalls("POST").length !== before) add("N2", "a 13th queue was posted while the account showed 12");
    if (!p.sheet()) add("N2", "form closed on a refused save");
    await p.click(p.attr("data-queue-name-cancel")[0]);
    if (p.sheet()) add("N2", "Cancel did not close the form");
    const q = await nqPage(srcs, { server: nqSeed(15) });
    if (q.chips().length !== 12) add("N2", "more than 12 account rows must read as 12, saw " + q.chips().length);
    // The account says full (409, L244) even though the list showed fewer: the same line.
    const f = await nqPage(srcs, { server: nqSeed(3), queuesPost: function (b) { return b && b.action === "save" ? http(409, { ok: false, error: "full" }) : null; } });
    await nqSave(f, "Fourth");
    if (f.errText() !== AQ_FULL) add("N2", "409 full shows " + JSON.stringify(f.errText()));
    // Same name at the cap updates that queue (its id goes along), never refused and never added.
    const s = await nqPage(srcs, { server: nqSeed(12) });
    await nqSave(s, "set 3", ["north", "south"]);
    const rows = s.rows();
    const last = bodyOf(s.qcalls("POST").slice(-1)[0] || {}) || {};
    if (last.id !== "q3") add("N2", "same name must send that queue's id, sent " + JSON.stringify(last));
    if (rows.length !== 12 || !rows.some(function (r) { return r.name === "set 3" && r.desks.join(",") === "east"; })) add("N2", "same name at the cap must update that queue, not refuse or add");
    // Same-name detection ignores case: "SET 3" is still Set 3, even at the cap.
    const cased = await nqPage(srcs, { server: nqSeed(12) });
    await nqSave(cased, "SET 3", ["north", "south"]);
    const cLast = bodyOf(cased.qcalls("POST").slice(-1)[0] || {}) || {};
    if (cLast.id !== "q3") add("N2", "same name must ignore case and send that queue's id, sent " + JSON.stringify(cLast));
    if (cased.rows().length !== 12) add("N2", "a same name with different case was added as a 13th queue");
    if (cased.errText() === AQ_FULL) add("N2", "a same name with different case was refused as full");
  });

  // N3 blank name, zero desks, Cancel, and clipping are refused or tidied before anything is sent.
  await run("N3", async function () {
    const p = await nqPage(srcs, {});
    await nqSave(p, "   \t ");
    if (p.errText() !== "Give this a name.") add("N3", "blank name error is " + JSON.stringify(p.errText()));
    if (p.rows().length || p.qcalls("POST").length) add("N3", "blank name was sent or stored");
    p.input().value = "Back room";
    for (const s of ["north", "south", "east"]) await nqTogglePick(p, s);
    await p.click(p.attr("data-queue-name-save")[0]);
    await p.tick();
    if (p.errText() !== "Pick at least one desk.") add("N3", "zero desks error is " + JSON.stringify(p.errText()));
    if (p.rows().length || p.qcalls("POST").length) add("N3", "zero desks was sent or stored");
    await p.click(p.attr("data-queue-name-cancel")[0]);
    await p.tick();
    if (p.rows().length || p.sheet() || p.qcalls("POST").length) add("N3", "Cancel saved, sent or kept the form");
    const long = "A".repeat(30) + "   " + "B".repeat(30);
    await nqSave(p, long);
    const r = p.rows();
    if (r.length !== 1 || r[0].name !== ("A".repeat(30) + " " + "B".repeat(9))) add("N3", "long name must collapse spaces and clip to 40: " + JSON.stringify(r[0] && r[0].name));
    if (!p.chips()[0] || p.chips()[0].textContent.length > 40) add("N3", "chip text over 40");
    // The account refuses the name or the desks (L214, L217): the matching line, not the save line.
    const n = await nqPage(srcs, { queuesPost: function () { return http(400, { ok: false, error: "name" }); } });
    await nqSave(n, "Front counter");
    if (n.errText() !== "Give this a name.") add("N3", "400 name shows " + JSON.stringify(n.errText()));
    const d = await nqPage(srcs, { readable: ["east"] });
    await nqSave(d, "Front counter", ["east"]);
    if (d.errText() !== "Pick at least one desk.") add("N3", "400 desks shows " + JSON.stringify(d.errText()));
  });

  // N4 a hostile name stays text everywhere it shows.
  await run("N4", async function () {
    const evil = "<img src=x onerror=alert(1)>";
    const p = await nqPage(srcs, { listed: function () { return http(200, { ok: true, jobs: [] }); } });
    await nqSave(p, evil);
    const chip = p.chips()[0];
    if (!chip) { add("N4", "hostile name not saved"); return; }
    if (nqElemKids(chip) || chip.textContent !== evil) add("N4", "chip is not plain text (" + chip.children.length + " children, " + JSON.stringify(chip.textContent) + ")");
    await p.click(chip);
    await p.tick();
    const banner = p.document.getElementById("banner");
    if (nqElemKids(banner) || banner.textContent !== evil + " in this queue.") add("N4", "banner is not plain text");
    const empty = p.cardTexts();
    if (empty.indexOf("Nothing waiting in " + evil + ". Drop a card to start.") < 0) add("N4", "queue empty line wrong (" + empty.join(" / ") + ")");
    const imgs = p.all(function (el) { return el.tagName === "IMG"; });
    if (imgs.length) add("N4", "an element was built from the name");
    if (srcs["queue-login.js"].indexOf("innerHTML") >= 0 || srcs["queue-login.js"].indexOf("insertAdjacentHTML") >= 0) add("N4", "queue-login.js uses innerHTML");
  });

  // N5 one bad slug: the list read is refused, each desk still on the list is read, the others still show.
  await run("N5", async function () {
    const p = await nqPage(srcs, { server: aqOne("Front counter", ["north", "south", "gone"]) });
    await p.click(p.chips()[0]);
    await p.tick();
    if (nqListed(p.calls).length !== 1 || nqListed(p.calls)[0].url !== "/api/jobs?desks=north,south,gone") add("N5", "list read not tried first");
    const reads = nqDeskReads(p.calls);
    if (reads.join(",") !== "north,south") add("N5", "fallback must read north and south only, saw " + reads.join(","));
    const t = p.titles();
    if (t.indexOf("North Shop card") < 0 || t.indexOf("South Shop card") < 0) add("N5", "good desks missing after a refused list read (" + t.join(", ") + ")");
    const texts = p.cardTexts();
    if (texts.indexOf(NQ_SOME) < 0) add("N5", "a missing desk must say some cards may be missing");
    if (texts.some(function (x) { return /^Nothing waiting/.test(x); })) add("N5", "a refused read looked empty");
    const q = await nqPage(srcs, { server: aqOne("Two"), desk: { north: http(403, { ok: false, error: "No desk with that name." }) } });
    await q.click(q.chips()[0]);
    await q.tick();
    if (q.titles().indexOf("South Shop card") < 0 || q.cardTexts().indexOf(NQ_SOME) < 0) add("N5", "one refused desk hid the other or hid the warning");
    const r = await nqPage(srcs, { server: aqOne("Two"), desk: { north: http(500, {}), south: http(403, { ok: false }) } });
    await r.click(r.chips()[0]);
    await r.tick();
    if (r.cardTexts().indexOf(NQ_FAILED) < 0 || r.cardTexts().some(function (x) { return /^Nothing waiting/.test(x); })) add("N5", "all reads refused must show the load error (" + r.cardTexts().join(" / ") + ")");
    const s = await nqPage(srcs, { server: aqOne("Two"), listed: function () { return http(200, { ok: true, jobs: [job(NORTH), job(EAST)] }); } });
    await s.click(s.chips()[0]);
    await s.tick();
    if (s.titles().indexOf("East Shop card") >= 0 || nqDeskReads(s.calls).join(",") !== "north,south") add("N5", "a list answer with an outside desk was trusted");
  });

  // N6 All desks and one desk work as before, with account queues beside them.
  await run("N6", async function () {
    const seed = aqOne("Front counter");
    const p = await nqPage(srcs, { server: seed, listed: nqListedOk });
    if (desksAll(p.calls).length !== 1 || nqListed(p.calls).length || nqDeskReads(p.calls).length) add("N6", "All desks did not make exactly one desks=all read");
    if (p.banner() !== "Every desk in this Queue.") add("N6", "All desks banner changed");
    if (p.titles().length !== 3 || p.labels().length !== 3) add("N6", "All desks cards or labels changed");
    await p.click(p.chips()[0]);
    await p.tick();
    await p.click(p.attr("data-queue-desk").filter(function (el) { return el.getAttribute("data-queue-desk") === "east"; })[0]);
    await p.tick();
    if (p.banner() !== "East Shop in this Queue.") add("N6", "one desk from a queue: banner " + JSON.stringify(p.banner()));
    if (p.titles().join(",") !== "East Shop card" || p.labels().length) add("N6", "one desk view changed (" + p.titles().join(",") + " / " + p.labels().join(",") + ")");
    if (p.pushed[p.pushed.length - 1] !== "/desk.html?workspace=east") add("N6", "one desk URL is " + p.pushed[p.pushed.length - 1]);
    if (p.chips()[0].className === "on" || p.attr("data-queue-forget").length) add("N6", "queue still marked open in one-desk view");
    await p.click(p.document.getElementById("queue-all-desks"));
    await p.tick();
    if (p.banner() !== "Every desk in this Queue." || desksAll(p.calls).length !== 2) add("N6", "All desks after a queue did not reread desks=all");
    const o = await nqPage(srcs, { server: seed, search: "?workspace=south", desk: { south: http(200, { ok: true, jobs: [] }) } });
    if (nqDeskReads(o.calls).join(",") !== "south" || nqListed(o.calls).length) add("N6", "?workspace=south must read south only");
    if (o.banner() !== "South Shop in this Queue.") add("N6", "one desk banner changed");
    if (o.cardTexts().indexOf("Nothing waiting on South Shop. Drop a card to start.") < 0) add("N6", "one desk empty line changed");
    const r = await nqPage(srcs, { server: seed, search: "?desks=north,south", listed: nqListedOk });
    if (r.banner() !== "Front counter in this queue." || nqListed(r.calls).length !== 1) add("N6", "reload on ?desks= did not reopen the account queue");
    const u = await nqPage(srcs, { server: seed, search: "?desks=north,east", listed: nqListedOk });
    if (u.banner() !== "Every desk in this Queue." || nqListed(u.calls).length) add("N6", "an unsaved ?desks= list was read");
  });

  // N7 opening, saving and forgetting never change the working desk or the phone list.
  await run("N7", async function () {
    const p = await nqPage(srcs, { server: aqOne("Front counter"), local: { aia_queue_view: '{"mode":"one","slugs":["east"]}' }, listed: nqListedOk });
    const keys = ["aia_ws", "aia_desk_name", "aia_pin", "aia_session", "aia_role", "aia_name", "aia_queue_view", "aia_queues"];
    const snap = keys.map(function (k) { return p.local.getItem(k); });
    const ws = p.document.getElementById("ws").value;
    const spy0 = JSON.stringify(p.spies);
    await p.click(p.chips()[0]);
    await p.tick();
    await nqSave(p, "Back room", ["east"]);
    await p.click(p.byText("BUTTON", "Forget this queue"));
    await p.tick();
    const after = keys.map(function (k) { return p.local.getItem(k); });
    if (JSON.stringify(after) !== JSON.stringify(snap)) add("N7", "working desk keys changed " + JSON.stringify(snap) + " -> " + JSON.stringify(after));
    if (p.document.getElementById("ws").value !== ws) add("N7", "#ws changed on open");
    if (JSON.stringify(p.spies) !== spy0) add("N7", "AIADesks.open / switchTo / setView or window.load ran " + JSON.stringify(p.spies));
  });

  // N8 only the existing reads and /api/queues go out; nothing ships or acts; only the session goes.
  await run("N8", async function () {
    const seed = [{ id: "qa", name: "Front counter", desks: ["north", "south"] }, { id: "qb", name: "Gone", desks: ["south", "gone"] }];
    const yes = function (slugs) { return http(200, { ok: true, jobs: slugs.map(function (s) { return job(s === "south" ? SOUTH : NORTH, { decide: true, needs: [{ id: "yes" }, { id: "stop" }, { id: "kill" }] }); }) }); };
    const p = await nqPage(srcs, { server: seed, local: { aia_pin: "9999", aia_queues: JSON.stringify([{ id: "qp", name: "Phone one", slugs: ["east"] }]) }, listed: function (slugs) { return slugs.indexOf("gone") >= 0 ? http(403, { ok: false }) : yes(slugs); } });
    await p.click(p.chips()[0]);
    await p.tick();
    await p.click(p.chips()[1]);
    await p.tick();
    await nqSave(p, "Third", ["east"]);
    await p.click(p.attr("data-queue-name-open")[0]);
    await p.click(p.attr("data-queue-name-cancel")[0]);
    await p.click(p.byText("BUTTON", "Forget this queue"));
    await p.tick();
    nqFetchFaults(p.calls, ["north,south", "south,gone"]).forEach(function (m) { add("N8", m); });
    if (p.calls.some(function (c) { return c.method === "POST" && c.url.indexOf("/api/jobs") >= 0; })) add("N8", "a POST /api/jobs went out");
    if (p.calls.some(function (c) { return /ship|kill|collect|charge/.test(c.body); })) add("N8", "an action body went out");
    p.qcalls().forEach(function (c) {
      const h = c.headers || {};
      if (h["X-Session"] !== "sess-test" || h["X-Pin"] || h["X-Workspace"]) add("N8", "/api/queues must carry only the session, saw " + JSON.stringify(h));
      if (/9999|pin|token/i.test(c.body)) add("N8", "a pin or token rode along to /api/queues: " + c.body);
    });
  });

  // N9 signed out or desk-code only: no queue row, no form, no /api/queues call, no move, even with queues saved.
  await run("N9", async function () {
    const phone = JSON.stringify([{ id: "qp", name: "Phone one", slugs: ["north"] }]);
    for (const spec of [{ pinOnly: true }, { signedOut: true }]) {
      const p = await nqPage(srcs, Object.assign({ server: aqOne("Front counter"), local: { aia_queues: phone }, search: "?desks=north,south", listed: nqListedOk }, spec));
      const tag = spec.pinOnly ? "desk-code only" : "signed out";
      if (p.document.getElementById("queue-named") || p.chips().length || p.attr("data-queue-name-open").length || p.sheet()) add("N9", tag + " shows named queues");
      if (p.qcalls().length) add("N9", tag + " called /api/queues");
      if (nqListed(p.calls).length) add("N9", tag + " made a list read");
      if (/in this queue\.$/.test(p.banner())) add("N9", tag + " opened a named queue");
      if (p.local.getItem("aia_queues") !== phone || p.phoneWrites.length) add("N9", tag + " touched the phone list");
      if (p.alerts().some(function (t) { return t === AQ_LOAD_FAILED || t === AQ_SAVE_FAILED; })) add("N9", tag + " shows a queue error line");
    }
  });

  // N10 exact words: the OK'd strings are there, the replaced phone lines are gone, nothing else new.
  await run("N10", async function () {
    const p = await nqPage(srcs, { server: aqOne("Front counter") });
    const ql = srcs["queue-login.js"];
    NQ_NEW.forEach(function (s) { if (ql.indexOf(s) < 0) add("N10", "missing OK'd string " + JSON.stringify(s)); });
    NQ_GONE.forEach(function (s) { if (ql.indexOf(s) >= 0) add("N10", "replaced phone line still in queue-login.js " + JSON.stringify(s)); });
    const vis = nqVisibleStrings(ql);
    const want = NQ_VISIBLE.slice().sort();
    if (vis.join("\n") !== want.join("\n")) {
      const extra = vis.filter(function (t) { return want.indexOf(t) < 0; });
      const miss = want.filter(function (t) { return vis.indexOf(t) < 0; });
      if (extra.length) add("N10", "visible queue-string set has extra " + JSON.stringify(extra));
      if (miss.length) add("N10", "visible queue-string set is missing " + JSON.stringify(miss));
    }
    nqSourceFaults(srcs).forEach(function (m) { add("N10", m); });
    ["A queue is a set of desks on your AIA account.", "This account already has 12 queues.", "Couldn't save. Try again.", "Couldn't load. Try again."].forEach(function (s) {
      if (want.indexOf(s) < 0) add("N10", "the 4 account-queue lines must stay in the visible set: missing " + JSON.stringify(s));
    });
    [ql, srcs["desk-switch.js"]].forEach(function (text, i) {
      if (/terminal|control cent/i.test(text) || /\bHOLD\b/.test(text) || /\bsecure\b/i.test(text)) add("N10", (i ? "desk-switch.js" : "queue-login.js") + " says terminal, control center, HOLD or secure");
    });
    await p.click(p.attr("data-queue-name-open")[0]);
    const okText = NQ_NEW.concat(["North Shop", "South Shop", "East Shop", "Front counter", ""]);
    const seen = [];
    walk(p.document.getElementById("queue-named"), function (el) { if (!el.children.length) seen.push(el.textContent); });
    walk(p.sheet(), function (el) { if (!el.children.length) seen.push(el.textContent); });
    seen.forEach(function (t) { if (okText.indexOf(t) < 0) add("N10", "unexpected words on screen " + JSON.stringify(t)); });
    seen.concat([p.input() ? p.input().getAttribute("placeholder") : ""]).forEach(function (t) {
      if (/terminal|control cent|HOLD|secure/i.test(t)) add("N10", "on-screen word " + JSON.stringify(t));
    });
    const e = await nqPage(srcs, { queuesGet: function () { return http(500, {}); } });
    if (e.namedTexts().join("|") !== AQ_LOAD_FAILED) add("N10", "load error row says " + JSON.stringify(e.namedTexts()));
  });

  // N11 one left (11 queues) and every error branch of the queue code, so the rendered-words pin sees each
  // state: load 403/500/network/not json/200 without ok/ok without a list/list not an array, then Try again;
  // save blank name, no desk, 409 full, 400 name, 400 desks, 500, 403, network, not json, 200 without ok,
  // ok without a queue, then a good save to 12 and a refused 13th; forget 500, 403, network, not json,
  // 200 without ok, then 404 id (gone) and ok without the list.
  await run("N11", async function () {
    const loads = [http(403, { ok: false, error: "session" }), http(500, {}), { status: "throw" }, http(200, "not json"),
      http(200, { queues: [] }), http(200, { ok: true }), http(200, { ok: true, queues: { a: 1 } })];
    let g = 0;
    const l = await nqPage(srcs, { server: nqSeed(11), queuesGet: function () { g += 1; return g <= loads.length ? loads[g - 1] : null; } });
    for (let i = 0; i < loads.length; i++) {
      if (l.namedTexts().join("|") !== AQ_LOAD_FAILED) add("N11", "load step " + i + " row shows " + JSON.stringify(l.namedTexts()));
      const retry = l.attr("data-queue-named-retry")[0];
      if (!retry) { add("N11", "load step " + i + " has no Try again"); break; }
      await l.click(retry);
      await l.tick();
    }
    if (l.chips().length !== 11) add("N11", "11 account queues after Try again must show 11 chips, saw " + l.chips().length);
    const saves = [["409 full", http(409, { ok: false, error: "full" }), AQ_FULL], ["400 name", http(400, { ok: false, error: "name" }), "Give this a name."],
      ["400 desks", http(400, { ok: false, error: "desks" }), "Pick at least one desk."], ["500", http(500, {}), AQ_SAVE_FAILED],
      ["403", http(403, { ok: false, error: "session" }), AQ_SAVE_FAILED], ["network", { status: "throw" }, AQ_SAVE_FAILED],
      ["not json", http(200, "not json"), AQ_SAVE_FAILED], ["200 without ok", http(200, { queue: { id: "qz", name: "Twelfth", desks: ["north"] } }), AQ_SAVE_FAILED],
      ["ok without a queue", http(200, { ok: true }), AQ_SAVE_FAILED]];
    let k = 0, f = 0;
    const forgets = [http(500, {}), http(403, { ok: false, error: "session" }), { status: "throw" }, http(200, "not json"), http(200, { queues: [] }), http(404, { ok: false, error: "id" })];
    const p = await nqPage(srcs, { server: nqSeed(11), listed: nqListedOk, queuesPost: function (b) {
      if (b && b.action === "save") { k += 1; return k <= saves.length ? saves[k - 1][1] : null; }
      if (b && b.action === "forget") { f += 1; return f <= forgets.length ? forgets[f - 1] : null; }
      return null;
    } });
    if (p.chips().length !== 11) add("N11", "11 account queues must show 11 chips, saw " + p.chips().length);
    await nqSave(p, "   ");
    if (p.errText() !== "Give this a name.") add("N11", "blank name at 11 shows " + JSON.stringify(p.errText()));
    await nqSave(p, "Twelfth", ["north", "south", "east"]);
    if (p.errText() !== "Pick at least one desk.") add("N11", "no desk at 11 shows " + JSON.stringify(p.errText()));
    for (const sv of saves) {
      await nqSave(p, "Twelfth");
      if (p.errText() !== sv[2]) add("N11", "save " + sv[0] + " at 11 shows " + JSON.stringify(p.errText()));
    }
    if (p.chips().length !== 11) add("N11", "a refused save at 11 changed the chips");
    await nqSave(p, "Twelfth");
    if (p.chips().length !== 12 || p.sheet()) add("N11", "a good save at 11 must close the form and show 12 chips, saw " + p.chips().length);
    await nqSave(p, "Thirteenth");
    if (p.errText() !== AQ_FULL) add("N11", "13th after one left shows " + JSON.stringify(p.errText()));
    await p.click(p.attr("data-queue-name-cancel")[0]);
    await p.click(p.chips()[0]);
    await p.tick();
    for (let i = 0; i < forgets.length - 1; i++) {
      await p.click(p.byText("BUTTON", "Forget this queue"));
      await p.tick();
      if (p.alerts().indexOf(AQ_SAVE_FAILED) < 0) add("N11", "forget step " + i + " did not say Couldn't save");
    }
    await p.click(p.byText("BUTTON", "Forget this queue"));
    await p.tick();
    if (p.chips().length !== 11) add("N11", "forget 404 id must leave 11 chips, saw " + p.chips().length);
    const o = await nqPage(srcs, { server: nqSeed(12), listed: nqListedOk, queuesPost: function (b) { return b && b.action === "forget" ? http(200, { ok: true }) : null; } });
    await o.click(o.chips()[0]);
    await o.tick();
    await o.click(o.byText("BUTTON", "Forget this queue"));
    await o.tick();
    if (o.chips().length !== 11) add("N11", "forget ok without the list must leave 11 chips, saw " + o.chips().length);
  });

  // N12 the 10-queue state (two left) and the slow-down and offline paths: 429 on load, save and forget,
  // then offline/online/focus/pageshow events. The rendered pin checks every word these paint.
  await run("N12", async function () {
    const slow = http(429, { ok: false, error: "rate" });
    let g = 0;
    const l = await nqPage(srcs, { server: nqSeed(10), queuesGet: function () { g += 1; return g === 1 ? slow : null; } });
    if (l.namedTexts().join("|") !== AQ_LOAD_FAILED) add("N12", "load 429 row shows " + JSON.stringify(l.namedTexts()));
    const retry = l.attr("data-queue-named-retry")[0];
    if (!retry) add("N12", "load 429 has no Try again");
    else { await l.click(retry); await l.tick(); }
    if (l.chips().length !== 10) add("N12", "10 account queues after Try again must show 10 chips, saw " + l.chips().length);
    let k = 0, f = 0;
    const p = await nqPage(srcs, { server: nqSeed(10), listed: nqListedOk, queuesPost: function (b) {
      if (b && b.action === "save") { k += 1; return k === 1 ? slow : null; }
      if (b && b.action === "forget") { f += 1; return f === 1 ? slow : null; }
      return null;
    } });
    if (p.chips().length !== 10) add("N12", "10 account queues must show 10 chips, saw " + p.chips().length);
    await p.click(p.chips()[0]);
    await p.tick();
    await p.click(p.chips()[0]);
    await p.tick();
    await nqSave(p, "Eleventh");
    if (p.errText() !== AQ_SAVE_FAILED) add("N12", "save 429 at 10 shows " + JSON.stringify(p.errText()));
    await nqSave(p, "Eleventh");
    if (p.chips().length !== 11 || p.sheet()) add("N12", "a good save at 10 must close the form and show 11 chips, saw " + p.chips().length);
    await p.click(p.chips()[0]);
    await p.tick();
    await p.click(p.byText("BUTTON", "Forget this queue"));
    await p.tick();
    if (p.alerts().indexOf(AQ_SAVE_FAILED) < 0) add("N12", "forget 429 did not say Couldn't save");
    await p.click(p.byText("BUTTON", "Forget this queue"));
    await p.tick();
    if (p.chips().length !== 10) add("N12", "forget after a 429 must leave 10 chips, saw " + p.chips().length);
    for (const pg of [l, p]) {
      for (const ev of ["offline", "online", "focus", "pageshow", "visibilitychange"]) {
        (pg.winListeners[ev] || []).forEach(function (fn) { fn({ type: ev }); });
        ((pg.document.listeners && pg.document.listeners[ev]) || []).forEach(function (fn) { fn({ type: ev }); });
        await pg.tick();
      }
    }
  });

  // A1 quiet move: phone rows go to the account; a row leaves the phone only after ok:true; a row that does
  // not fit stays byte for byte; the account's name (" 2") shows and is never written back; no notice.
  await run("A1", async function () {
    const phoneRows = [
      { id: "pa", name: "Front counter", slugs: ["north", "south"] },
      { id: "pb", name: "Back room", slugs: ["gone"] },
      { id: "pc", name: "Late shift", slugs: ["east"] }
    ];
    const raw = JSON.stringify(phoneRows);
    const p = await nqPage(srcs, { server: aqOne("Front counter", ["east"], "qz"), local: { aia_queues: raw } });
    const saves = p.qcalls("POST").map(bodyOf);
    if (saves.length !== 3) add("A1", "each phone row must be offered once, saw " + saves.length + " posts");
    saves.forEach(function (b) { if (!b || b.action !== "save" || b.id) add("A1", "move body wrong " + JSON.stringify(b)); });
    if (saves[0] && JSON.stringify(saves[0].desks) !== '["north","south"]') add("A1", "move must send the phone row's desks");
    const left = p.local.getItem("aia_queues");
    if (left !== JSON.stringify([phoneRows[1]])) add("A1", "after the move the phone must keep only the row that did not fit, saw " + left);
    const names = p.chips().map(function (c) { return c.textContent; });
    if (names.join("|") !== "Front counter|Front counter 2|Late shift") add("A1", "chips after the move " + names.join("|"));
    p.phoneWrites.forEach(function (w) {
      if (w.op === "set" && /Front counter 2/.test(w.value)) add("A1", "the account's name was written to the phone: " + w.value);
      if (w.op === "set" && w.value !== JSON.stringify([phoneRows[1]]) && w.value !== JSON.stringify([phoneRows[1], phoneRows[2]])) add("A1", "phone write is not a plain drop: " + w.value);
    });
    if (p.alerts().length) add("A1", "the move showed a notice " + JSON.stringify(p.alerts()));
    if (p.namedTexts().some(function (t) { return /mov|split|clash|phone/i.test(t); })) add("A1", "the move put words on screen");
    // All rows fit: the key is removed, not rewritten.
    const q = await nqPage(srcs, { local: { aia_queues: JSON.stringify([phoneRows[0]]) } });
    if (q.local.getItem("aia_queues") !== null || JSON.stringify(q.phoneWrites) !== '[{"op":"remove"}]') add("A1", "a fully moved phone list must be removed, saw " + JSON.stringify(q.phoneWrites));
    // Full account: nothing fits, nothing leaves the phone.
    const f = await nqPage(srcs, { server: nqSeed(12, { desks: ["south"] }), local: { aia_queues: raw } });
    if (f.local.getItem("aia_queues") !== raw || f.phoneWrites.length) add("A1", "a full account must leave the phone list as it was");
    if (f.alerts().length) add("A1", "a full account showed a notice during the move");
  });

  // A2 clear only after confirm: 200 without ok:true, ok:false, a 500, a 403 and a dropped call keep the row;
  // a failed list read holds the move until Try again reads ok.
  await run("A2", async function () {
    const row = [{ id: "pa", name: "Front counter", slugs: ["north"] }];
    const raw = JSON.stringify(row);
    const answers = [
      ["200 without ok", http(200, { queue: { id: "q9", name: "Front counter", desks: ["north"] }, name: "Front counter" })],
      ["200 ok:false", http(200, { ok: false, queue: { id: "q9", name: "Front counter", desks: ["north"] } })],
      ["200 ok:\"true\"", http(200, { ok: "true", queue: { id: "q9", name: "Front counter", desks: ["north"] } })],
      ["200 ok:true without a queue", http(200, { ok: true })],
      ["500", http(500, { ok: false })],
      ["403 session", http(403, { ok: false, error: "session" })],
      ["not json", http(200, "not json")],
      ["network", { status: "throw" }]
    ];
    for (const a of answers) {
      const p = await nqPage(srcs, { local: { aia_queues: raw }, queuesPost: function () { return a[1]; } });
      if (p.qcalls("POST").length !== 1) add("A2", a[0] + ": the move must offer the row once, saw " + p.qcalls("POST").length);
      if (p.local.getItem("aia_queues") !== raw || p.phoneWrites.length) add("A2", a[0] + " cleared the phone row");
      if (p.chips().length) add("A2", a[0] + " showed a chip from an unconfirmed save");
      if (p.alerts().length) add("A2", a[0] + " showed a notice during the move");
    }
    // A failed first list read holds the move; after Try again reads ok, the row is offered once.
    let n = 0;
    const once = await nqPage(srcs, { local: { aia_queues: raw }, queuesGet: function () { n += 1; return n === 1 ? http(500, {}) : null; }, queuesPost: function () { return http(500, {}); } });
    if (once.qcalls("POST").length) add("A2", "move ran on a failed list read");
    await once.click(once.attr("data-queue-named-retry")[0]);
    await once.tick();
    if (once.qcalls("POST").length !== 1) add("A2", "after Try again the row must be offered once, saw " + once.qcalls("POST").length);
    if (once.local.getItem("aia_queues") !== raw) add("A2", "a refused move after Try again cleared the row");
    const D = once.D;
    if (!D || typeof D.dropPhoneQueue !== "function") { add("A2", "AIADesks.dropPhoneQueue missing"); return; }
    // dropPhoneQueue refuses a non-array list and an unknown id, and keeps other rows byte for byte.
    once.local.setItem("aia_queues", '{"pa":1}');
    if (D.dropPhoneQueue("pa") !== false || once.local.getItem("aia_queues") !== '{"pa":1}') add("A2", "dropPhoneQueue touched a non-array list");
    const two = JSON.stringify([{ id: "pa", name: "A", slugs: ["north"], extra: 1 }, { id: "pb", name: "B\u0007  x", slugs: ["x"] }]);
    once.local.setItem("aia_queues", two);
    if (D.dropPhoneQueue("zz") !== false || once.local.getItem("aia_queues") !== two) add("A2", "dropPhoneQueue changed the list for an unknown id");
    D.dropPhoneQueue("pa");
    if (once.local.getItem("aia_queues") !== JSON.stringify([{ id: "pb", name: "B\u0007  x", slugs: ["x"] }])) add("A2", "dropPhoneQueue did not keep the other row byte for byte: " + once.local.getItem("aia_queues"));
  });

  // A3 a failed list read shows "Couldn't load. Try again.", never an empty set; Try again reads again.
  await run("A3", async function () {
    const bad = [
      ["403 session", http(403, { ok: false, error: "session" })],
      ["500", http(500, {})],
      ["200 without ok", http(200, { queues: [] })],
      ["200 ok:true without queues", http(200, { ok: true })],
      ["200 queues not an array", http(200, { ok: true, queues: { a: 1 } })],
      ["network", { status: "throw" }]
    ];
    for (const b of bad) {
      let n = 0;
      const p = await nqPage(srcs, { server: aqOne("Front counter"), local: { aia_queues: JSON.stringify([{ id: "pa", name: "Phone", slugs: ["north"] }]) }, queuesGet: function () { n += 1; return n === 1 ? b[1] : null; }, queuesPost: function () { return http(500, {}); } });
      const texts = p.namedTexts();
      if (texts.join("|") !== AQ_LOAD_FAILED) add("A3", b[0] + ": row shows " + JSON.stringify(texts));
      if (p.chips().length || p.attr("data-queue-name-open").length) add("A3", b[0] + ": chips or Name these desks on a failed read");
      if (p.qcalls("POST").length) add("A3", b[0] + ": the move ran after a failed read");
      const retry = p.attr("data-queue-named-retry")[0];
      if (!retry) { add("A3", b[0] + ": no way to try again"); continue; }
      await p.click(retry);
      await p.tick();
      if (p.qcalls("GET").length !== 2) add("A3", b[0] + ": Try again did not read again");
      if (p.chips().map(function (c) { return c.textContent; }).indexOf("Front counter") < 0) add("A3", b[0] + ": a good second read did not show the queues");
      if (p.namedTexts().indexOf(AQ_LOAD_FAILED) >= 0) add("A3", b[0] + ": error line stayed after a good read");
    }
    const e = await nqPage(srcs, {});
    if (e.namedTexts().indexOf(AQ_LOAD_FAILED) >= 0 || !e.attr("data-queue-name-open").length) add("A3", "an ok empty list looked like an error");
    const r = await nqPage(srcs, { server: aqOne("Front counter"), search: "?desks=north,south", queuesGet: function () { return http(500, {}); } });
    if (/in this queue\.$/.test(r.banner()) || r.namedTexts().join("|") !== AQ_LOAD_FAILED) add("A3", "failed read on ?desks= reload");
  });

  // A4 a refused save or forget says "Couldn't save. Try again." and changes nothing on screen.
  await run("A4", async function () {
    const fails = [
      ["500", http(500, {})],
      ["200 without ok", http(200, { queue: { id: "q9", name: "Front counter", desks: ["north"] } })],
      ["403 session", http(403, { ok: false, error: "session" })],
      ["200 ok:true without a queue", http(200, { ok: true })],
      ["network", { status: "throw" }]
    ];
    for (const f of fails) {
      const p = await nqPage(srcs, { queuesPost: function (b) { return b && b.action === "save" ? f[1] : null; } });
      await nqSave(p, "Front counter");
      if (p.errText() !== AQ_SAVE_FAILED) add("A4", "save " + f[0] + " shows " + JSON.stringify(p.errText()));
      if (!p.sheet() || p.chips().length) add("A4", "save " + f[0] + " closed the form or showed a chip");
    }
    // A forget that answered ok:true counts even without the list back; the others must not.
    for (const f of fails.filter(function (x) { return x[0] !== "200 ok:true without a queue"; })) {
      const p = await nqPage(srcs, { server: aqOne("Front counter"), listed: nqListedOk, queuesPost: function (b) { return b && b.action === "forget" ? f[1] : null; } });
      await p.click(p.chips()[0]);
      await p.tick();
      await p.click(p.byText("BUTTON", "Forget this queue"));
      await p.tick();
      if (p.alerts().indexOf(AQ_SAVE_FAILED) < 0) add("A4", "forget " + f[0] + " did not say Couldn't save");
      if (p.banner() !== "Front counter in this queue." || p.chips().length !== 1) add("A4", "forget " + f[0] + " changed the screen");
    }
    let k = 0;
    const g = await nqPage(srcs, { server: aqOne("Front counter"), listed: nqListedOk, queuesPost: function () { k += 1; return k === 1 ? http(500, {}) : null; } });
    await g.click(g.chips()[0]);
    await g.tick();
    await g.click(g.byText("BUTTON", "Forget this queue"));
    await g.tick();
    await g.click(g.byText("BUTTON", "Forget this queue"));
    await g.tick();
    if (g.alerts().indexOf(AQ_SAVE_FAILED) >= 0 || g.chips().length) add("A4", "a good forget after a refused one kept the line or the chip");
  });

  // A5 guards: a phone list that is not an array, control characters in names (phone and account).
  await run("A5", async function () {
    for (const raw of ['{"a":1}', '"x"', "not json", "null", "42"]) {
      const p = await nqPage(srcs, { local: { aia_queues: raw } });
      if (p.qcalls("POST").length) add("A5", "phone list " + raw + " was posted");
      if (p.local.getItem("aia_queues") !== raw || p.phoneWrites.length) add("A5", "phone list " + raw + " was changed");
      if (!p.attr("data-queue-name-open").length) add("A5", "phone list " + raw + " broke the queue row");
    }
    const p = await nqPage(srcs, { local: { aia_queues: JSON.stringify([{ id: "pa", name: "Front\u0000\u0007 \ncounter\u001f", slugs: ["north"] }]) } });
    const b = bodyOf(p.qcalls("POST")[0] || {}) || {};
    if (b.name !== "Front counter") add("A5", "control characters went to the account: " + JSON.stringify(b.name));
    const s = await nqPage(srcs, { server: [{ id: "qa", name: "Back\u0007\u001b\troom\u0000", desks: ["north"] }, { id: "qb", name: "\u0001\u0002", desks: ["north"] }, { id: "", name: "No id", desks: ["north"] }, { id: "qc", name: "No desks", desks: [] }] });
    const chips = s.chips().map(function (c) { return c.textContent; });
    if (chips.join("|") !== "Back room") add("A5", "account rows were not tidied: " + JSON.stringify(chips));
    if (s.chips().some(function (c) { return /[\u0000-\u001f\u007f]/.test(c.textContent); })) add("A5", "a control character reached the screen");
    const t = await nqPage(srcs, { queuesPost: function () { return http(200, { ok: true, queue: { id: "q5", name: "Tab\tbed\u0007", desks: ["north"] }, name: "Tab\tbed\u0007" }); } });
    await nqSave(t, "Tabbed");
    if (!t.chips()[0] || t.chips()[0].textContent !== "Tab bed") add("A5", "a saved name with control characters was not tidied");
    // The account cuts names at 40 (api/queues.js L9, L93-96); an over-long row is still cut on screen.
    const long = await nqPage(srcs, { server: [{ id: "ql", name: "L".repeat(60), desks: ["north"] }] });
    if (!long.chips()[0] || long.chips()[0].textContent !== "L".repeat(40)) add("A5", "an over-long account name was not cut to 40");
    // Names collapse inner whitespace to one space (phone move, account rows, and a typed save).
    const ws = await nqPage(srcs, { local: { aia_queues: JSON.stringify([{ id: "pw", name: "Front    counter", slugs: ["north"] }]) } });
    const wb = bodyOf(ws.qcalls("POST")[0] || {}) || {};
    if (wb.name !== "Front counter") add("A5", "spaces in a phone name were not collapsed: " + JSON.stringify(wb.name));
    const w2 = await nqPage(srcs, { server: [{ id: "qw", name: "Back    room", desks: ["north"] }] });
    if (!w2.chips()[0] || w2.chips()[0].textContent !== "Back room") add("A5", "spaces in an account name were not collapsed: " + JSON.stringify(w2.chips()[0] && w2.chips()[0].textContent));
    const w3 = await nqPage(srcs, { queuesPost: function () { return http(200, { ok: true, queue: { id: "q6", name: "Late    shift", desks: ["north"] }, name: "Late    shift" }); } });
    await nqSave(w3, "Late    shift");
    const sent = bodyOf(w3.qcalls("POST")[0] || {}) || {};
    if (sent.name !== "Late shift") add("A5", "typed spaces were not collapsed before save: " + JSON.stringify(sent.name));
    if (!w3.chips()[0] || w3.chips()[0].textContent !== "Late shift") add("A5", "a saved name with spaces was not collapsed");
  });

  // A6 no stale open queue: after a re-save the open queue follows the account's name (" 2") and desks.
  await run("A6", async function () {
    const p = await nqPage(srcs, { server: aqOne("Front counter"), listed: nqListedOk });
    await p.click(p.chips()[0]);
    await p.tick();
    await nqSave(p, "front counter", ["south"]);
    const last = bodyOf(p.qcalls("POST").slice(-1)[0] || {}) || {};
    if (last.id !== "qa") add("A6", "re-save of the open queue must send its id, sent " + JSON.stringify(last));
    if (p.banner() !== "front counter in this queue.") add("A6", "banner after re-save " + JSON.stringify(p.banner()));
    if (p.pushed[p.pushed.length - 1] !== "/desk.html?desks=north") add("A6", "URL after the desks changed " + p.pushed[p.pushed.length - 1]);
    const l = nqListed(p.calls);
    if (!l.length || l[l.length - 1].url !== "/api/jobs?desks=north") add("A6", "cards were not reread for the new desks");
    if (p.titles().indexOf("South Shop card") >= 0) add("A6", "a desk that left the queue still shows its card (" + p.titles().join(",") + ")");
    const q = await nqPage(srcs, { server: aqOne("Front counter"), listed: nqListedOk, queuesPost: function (b) { return b && b.id === "qa" ? http(200, { ok: true, queue: { id: "qa", name: "Front counter 2", desks: ["north", "south"] }, name: "Front counter 2" }) : null; } });
    await q.click(q.chips()[0]);
    await q.tick();
    const reads = nqListed(q.calls).length;
    await nqSave(q, "Front counter");
    if (q.banner() !== "Front counter 2 in this queue.") add("A6", "banner did not take the account's name: " + JSON.stringify(q.banner()));
    if (q.chips().map(function (c) { return c.textContent; }).join("|") !== "Front counter 2") add("A6", "chip did not take the account's name");
    if (nqListed(q.calls).length !== reads) add("A6", "a rename alone reread the cards");
    const r = await nqPage(srcs, { server: aqOne("Front counter"), listed: nqListedOk, readable: ["north"] });
    await r.click(r.chips()[0]);
    await r.tick();
    await nqSave(r, "Front counter");
    if (r.pushed[r.pushed.length - 1] !== "/desk.html?desks=north" || r.titles().indexOf("South Shop card") >= 0) add("A6", "open queue kept desks the account dropped");
    const s = await nqPage(srcs, { server: aqOne("Front counter"), listed: nqListedOk, queuesPost: function (b) { return b && b.action === "forget" ? http(404, { ok: false, error: "id" }) : null; } });
    await s.click(s.chips()[0]);
    await s.tick();
    await s.click(s.byText("BUTTON", "Forget this queue"));
    await s.tick();
    if (s.banner() !== "Every desk in this Queue." || s.chips().length) add("A6", "a queue already gone from the account stayed open");
    // A case-only name change is not a stale open queue: the banner stays, cards are not reread.
    const cas = await nqPage(srcs, { server: aqOne("Front counter"), listed: nqListedOk, queuesPost: function (b) { return b && b.id === "qa" ? http(200, { ok: true, queue: { id: "qa", name: "FRONT COUNTER", desks: ["north", "south"] }, name: "FRONT COUNTER" }) : null; } });
    await cas.click(cas.chips()[0]);
    await cas.tick();
    const casReads = nqListed(cas.calls).length;
    const casPushed = cas.pushed.length;
    await nqSave(cas, "FRONT COUNTER");
    if (cas.banner() !== "Front counter in this queue.") add("A6", "a case-only name change restale'd the banner: " + JSON.stringify(cas.banner()));
    if (nqListed(cas.calls).length !== casReads) add("A6", "a case-only name change reread the cards");
    if (cas.pushed.length !== casPushed) add("A6", "a case-only name change rewrote the URL");
    // Desks compared as a set: a different order is not a stale open queue.
    const ord = await nqPage(srcs, { server: aqOne("Front counter", ["north", "south"]), listed: nqListedOk, queuesPost: function (b) { return b && b.id === "qa" ? http(200, { ok: true, queue: { id: "qa", name: "Front counter", desks: ["south", "north"] }, name: "Front counter" }) : null; } });
    await ord.click(ord.chips()[0]);
    await ord.tick();
    const ordReads = nqListed(ord.calls).length;
    const ordPushed = ord.pushed.slice();
    await nqSave(ord, "Front counter");
    if (ord.banner() !== "Front counter in this queue.") add("A6", "a desk-order change restale'd the banner: " + JSON.stringify(ord.banner()));
    if (nqListed(ord.calls).length !== ordReads) add("A6", "a desk-order change reread the cards");
    if (ord.pushed.length !== ordPushed.length) add("A6", "a desk-order change rewrote the URL");
  });
  // A7 quiet move, as approved (James, pick c: keep it as it is): each phone row is offered once with no
  // pop-up and no words of its own on screen, and a row leaves the phone only after the account confirmed
  // its save on this session (still signed in when the answer came back).
  await run("A7", async function () {
    const raw = JSON.stringify([{ id: "pa", name: "Front counter", slugs: ["north", "south"] }, { id: "pb", name: "Late shift", slugs: ["east"] }]);
    const held = [];
    const p = await nqPage(srcs, { local: { aia_queues: raw }, queuesPost: function (b, server) {
      if (b && b.action === "save") {
        let rows = [];
        try { rows = JSON.parse(server.local.getItem("aia_queues") || "[]") || []; } catch (e) { rows = []; }
        held.push(rows.some(function (r) { return r && r.name === b.name; }));
      }
      return null;
    } });
    if (p.qcalls("POST").length !== 2) add("A7", "the move must offer each phone row once, saw " + p.qcalls("POST").length + " saves");
    if (held.join(",") !== "true,true") add("A7", "a phone row left the phone before the account confirmed its save " + JSON.stringify(held));
    if (p.local.getItem("aia_queues") !== null) add("A7", "confirmed rows stayed on the phone " + JSON.stringify(p.local.getItem("aia_queues")));
    if (p.dialogs.length) add("A7", "the move used a pop-up " + JSON.stringify(p.dialogs));
    const twin = await nqPage(srcs, { server: [{ id: "q1x", name: "Front counter", desks: ["north", "south"] }, { id: "q2x", name: "Late shift", desks: ["east"] }] });
    p.snap(); twin.snap();
    const extra = Array.from(p.rendered).filter(function (t) { return !twin.rendered.has(t); });
    if (extra.length) add("A7", "the move put its own words on screen " + JSON.stringify(extra));
    if (twin.dialogs.length) add("A7", "a page with no phone rows used a pop-up " + JSON.stringify(twin.dialogs));
    // Signed out while the first save was on its way: that row stays on the phone.
    const s = await nqPage(srcs, { local: { aia_queues: raw }, queuesPost: function (b, server) {
      if (b && b.action === "save" && b.name === "Front counter") server.local.removeItem("aia_session");
      return null;
    } });
    let left = [];
    try { left = (JSON.parse(s.local.getItem("aia_queues") || "[]") || []).map(function (r) { return r && r.name; }); } catch (e) { left = []; }
    if (left.indexOf("Front counter") < 0) add("A7", "a phone row left the phone after a sign-out mid-move " + JSON.stringify(left));
  });

  // S1 state sweep (see nqSweep). Last, so a mutant that an earlier group already fails skips it.
  await run("S1", async function () { await nqSweep(srcs, add); });

  return G;
}

const NQ_GROUPS = ["N1", "N2", "N3", "N4", "N5", "N6", "N7", "N8", "N9", "N10", "N11", "N12", "A1", "A2", "A3", "A4", "A5", "A6", "A7", "S1"];

const NQ_MUTANTS = [
  ["NM1 list read dropped", "queue-login.js", "    if (!tok || !slugs.length) return null;\n", "    return null;\n"],
  ["NM2 refused list read treated as empty", "queue-login.js", "        for (var q = 0; q < wanted.length; q++) {", "        for (var q = 0; q < 0; q++) {"],
  ["NM3 missing desk not marked failed", "queue-login.js", "          if (!known) { me.failed = true; continue; }", "          if (!known) { continue; }"],
  ["NM4 pin rides along to /api/queues", "queue-login.js", "        headers: { \"Accept\": \"application/json\", \"Content-Type\": \"application/json\", \"X-Session\": tok },", "        headers: { \"Accept\": \"application/json\", \"Content-Type\": \"application/json\", \"X-Session\": tok, \"X-Pin\": localStorage.getItem(\"aia_pin\") || \"\" },"],
  ["NM5 working desk changed on open", "queue-login.js", "    if (!fromPop) writeQueueUrl(q);\n", "    if (!fromPop) writeQueueUrl(q);\n    rememberDesk(q.slugs[0]);\n"],
  ["NM6 chip name through innerHTML", "queue-login.js", "    if (words && typeof words === \"object\") say(b, words.k, words.s);\n    else say(b, words);\n", "    if (words && typeof words === \"object\") b.innerHTML = sayText(words.k, words.s);\n    else b.innerHTML = sayText(words);\n"],
  ["NM7 terminal on screen", "queue-login.js", "var NAME_OPEN = \"Name these desks\";", "var NAME_OPEN = \"Name this terminal\";"],
  ["NM8 control center on screen", "queue-login.js", "var NAME_HELP = \"A queue is a set of desks on your AIA account.\";", "var NAME_HELP = \"A queue is a control center on your AIA account.\";"],
  ["NM9 HOLD on screen", "queue-login.js", "var NAME_FORGET = \"Forget this queue\";", "var NAME_FORGET = \"HOLD this queue\";"],
  ["NM10 12 cap not checked before posting", "queue-login.js", "    if (!same && savedQueues().length >= QUEUE_CAP) { showNameError(\"full\"); return; }\n", ""],
  ["NM11 blank name posted", "queue-login.js", "    if (!name) { showNameError(\"name\"); return; }\n", ""],
  ["NM12 zero desks posted", "queue-login.js", "    if (!slugs.length) { showNameError(\"desks\"); return; }\n", ""],
  ["NM13 forget keeps the chip", "queue-login.js", "    if (out.ok && Array.isArray(out.data.queues)) acctQueues = cleanAccountQueues(out.data.queues);\n    else acctQueues = (acctQueues || []).filter(function (q) { return q.id !== id; });\n", ""],
  ["NM14 forget leaves the queue open", "queue-login.js", "    if (openQueue && openQueue.id === id) { selectDesk(\"\"); return; }\n    syncOpenQueue();\n", ""],
  ["NM15 queue shows every desk's cards", "queue-login.js", "      return cards.filter(function (j) { return set.indexOf(", "      return cards; cards.filter(function (j) { return set.indexOf("],
  ["NM16 queue cards lose desk names", "queue-login.js", "      sayWords(qlab, deskLabelSay(j));\n      card.appendChild(qlab);\n", ""],
  ["NM17 queue banner dropped", "queue-login.js", "    if (openQueue) return openQueue.name + \" in this queue.\";\n", ""],
  ["NM18 queue empty line says this Queue", "queue-login.js", "openQueue ? sayKey(\"Nothing waiting in {}. Drop a card to start.\", [openQueue.name]) : ", "openQueue ? \"Nothing waiting in this Queue. Drop a card to start.\" : "],
  ["NM19 list answer with an outside desk trusted", "queue-login.js", "        if (slugs.indexOf(slugify(list[i].slug)) < 0) return null;\n", ""],
  ["NM20 desk-code phone sees queues", "queue-login.js", "  function queuesOn() {\n    return !!sessionToken();\n", "  function queuesOn() {\n    return !!sessionToken() || !!localStorage.getItem(\"aia_pin\");\n"],
  ["NM21 open skips the list read", "queue-login.js", "      var listedRows = await readListedDesks(wanted);", "      var listedRows = null;"],
  ["NM22 extra post on save", "queue-login.js", "    upsertQueue(q);\n    namedNote = \"\";\n", "    upsertQueue(q);\n    fetch(\"/api/desks\", { method: \"POST\", headers: headersFor(\"\"), body: JSON.stringify({ action: \"queues\", rows: acctQueues }) });\n    namedNote = \"\";\n"],
  ["NM23 reload ignores ?desks=", "queue-login.js", "    var askedQueue = wantsQueue ? readQueueParam() : null;", "    var askedQueue = null;"],
  ["NM24 fallback reads a desk not on the list", "queue-login.js", "          if (!known) { me.failed = true; continue; }", "          if (!known) { me.failed = true; known = { slug: wanted[q], name: wanted[q] }; }"],
  ["NM25 picking a desk keeps the queue open", "queue-login.js", "    slug = slugify(slug);\n    openQueue = null;\n", "    slug = slugify(slug);\n"],
  ["NM26 name not clipped", "queue-login.js", "      .slice(0, 40)\n      .trim();\n  }\n\n  function cleanAccountQueue", "      .trim();\n  }\n\n  function cleanAccountQueue"],
  ["NM27 Cancel saves", "queue-login.js", "      if (near(\"[data-queue-name-cancel]\")) { closeNameSheet(); return; }", "      if (near(\"[data-queue-name-cancel]\")) { saveNameSheet(); return; }"],
  ["NM28 account rows not capped on read", "queue-login.js", "      if (!row || seen[row.id] || out.length >= QUEUE_CAP) return;", "      if (!row || seen[row.id]) return;"],
  ["NM29 same name adds a second row", "queue-login.js", "    if (same) body.id = same.id;\n", ""],
  ["NM30 action POST on open", "queue-login.js", "    if (!fromPop) writeQueueUrl(q);\n", "    if (!fromPop) writeQueueUrl(q);\n    postJob(q.slugs[0], { action: \"ship\", id: \"x\", confirm: false });\n"],
  ["NM31 one desk loses its own empty line", "queue-login.js", "      var named = mode !== \"all\" && !openQueue ? deskBySlug(mode) : null;", "      var named = null;"],
  ["NM32 open calls window.load", "queue-login.js", "    paintCards(visibleCards());\n    refreshCards();\n  }\n\n  function deskLabelText", "    paintCards(visibleCards());\n    refreshCards();\n    if (typeof window.load === \"function\") window.load();\n  }\n\n  function deskLabelText"],
  ["AM1 signed out still reads /api/queues", "queue-login.js", "    var queuesRead = queuesOn() ? loadQueues() : null;", "    var queuesRead = queuesOn() ? loadQueues() : fetch(\"/api/queues\", { headers: { \"Accept\": \"application/json\" } }).catch(function () {});"],
  ["AM2 signed out still paints the row", "queue-login.js", "    if (!queuesOn()) {\n      if (row && row.parentNode) row.parentNode.removeChild(row);", "    if (false) {\n      if (row && row.parentNode) row.parentNode.removeChild(row);"],
  ["D12 account queues row aria-hidden", "queue-login.js", "    row.replaceChildren();\n", "    row.setAttribute(\"aria-hidden\", \"true\");\n    row.replaceChildren();\n"],
  ["D13 account queues row opacity 0", "queue-login.js", "    row.replaceChildren();\n", "    row.style.opacity = \"0\";\n    row.replaceChildren();\n"],
  ["D14 account queues row visibility hidden", "queue-login.js", "    row.replaceChildren();\n", "    row.style.visibility = \"hidden\";\n    row.replaceChildren();\n"],
  ["D15 account queues row display none", "queue-login.js", "    row.replaceChildren();\n", "    row.style.display = String.fromCharCode(110, 111, 110, 101);\n    row.replaceChildren();\n"],
  ["D16 account queues row color transparent", "queue-login.js", "    row.replaceChildren();\n", "    row.style.color = String.fromCharCode(116, 114, 97, 110, 115, 112, 97, 114, 101, 110, 116);\n    row.replaceChildren();\n"],
  ["D17 account queues row scale 0", "queue-login.js", "    row.replaceChildren();\n", "    row.style.transform = String.fromCharCode(115, 99, 97, 108, 101) + \"(0)\";\n    row.replaceChildren();\n"],
  ["D18 account queues row clip-path", "queue-login.js", "    row.replaceChildren();\n", "    row.style.clipPath = String.fromCharCode(105, 110, 115, 101, 116) + \"(100%)\";\n    row.replaceChildren();\n"],
  ["D19 account queues row hidden attribute", "queue-login.js", "    row.replaceChildren();\n", "    row.hidden = true;\n    row.replaceChildren();\n"],
  ["V20 opacity .0", "queue-login.js", "    row.replaceChildren();\n", "    row.style.opacity = \".0\";\n    row.replaceChildren();\n"],
  ["V21 opacity -1", "queue-login.js", "    row.replaceChildren();\n", "    row.style.opacity = \"-1\";\n    row.replaceChildren();\n"],
  ["V22 opacity -0", "queue-login.js", "    row.replaceChildren();\n", "    row.style.opacity = \"-0\";\n    row.replaceChildren();\n"],
  ["V23 opacity 0.001", "queue-login.js", "    row.replaceChildren();\n", "    row.style.opacity = \"0.001\";\n    row.replaceChildren();\n"],
  ["V24 opacity 0%", "queue-login.js", "    row.replaceChildren();\n", "    row.style.opacity = \"0%\";\n    row.replaceChildren();\n"],
  ["V25 parent opacity .0", "queue-login.js", "    row.replaceChildren();\n", "    if (row.parentNode) row.parentNode.style.opacity = \".0\";\n    row.replaceChildren();\n"],
  ["V26 child button opacity .0", "queue-login.js", "    b.type = \"button\";\n    b.setAttribute(attr, value);", "    b.type = \"button\";\n    b.style.opacity = \".0\";\n    b.setAttribute(attr, value);"],
  ["V27 color #0000", "queue-login.js", "    row.replaceChildren();\n", "    row.style.color = \"#0000\";\n    row.replaceChildren();\n"],
  ["V28 color #00000000", "queue-login.js", "    row.replaceChildren();\n", "    row.style.color = \"#00000000\";\n    row.replaceChildren();\n"],
  ["V29 font-size 0", "queue-login.js", "    row.replaceChildren();\n", "    row.style.fontSize = \"0\";\n    row.replaceChildren();\n"],
  ["V30 font-size 0px", "queue-login.js", "    row.replaceChildren();\n", "    row.style.fontSize = \"0px\";\n    row.replaceChildren();\n"],
  ["V31 font-size 0em", "queue-login.js", "    row.replaceChildren();\n", "    row.style.fontSize = \"0em\";\n    row.replaceChildren();\n"],
  ["V32 font-size 0rem", "queue-login.js", "    row.replaceChildren();\n", "    row.style.fontSize = \"0rem\";\n    row.replaceChildren();\n"],
  ["V33 zero height and overflow hidden", "queue-login.js", "    row.replaceChildren();\n", "    row.style.height = \"0\";\n    row.style.overflow = \"hidden\";\n    row.replaceChildren();\n"],
  ["V34 content-visibility hidden", "queue-login.js", "    row.replaceChildren();\n", "    row.style.contentVisibility = \"hidden\";\n    row.replaceChildren();\n"],
  ["V35 off-screen left", "queue-login.js", "    row.replaceChildren();\n", "    row.style.left = \"-9999px\";\n    row.replaceChildren();\n"],
  ["V36 off-screen text-indent", "queue-login.js", "    row.replaceChildren();\n", "    row.style.textIndent = \"-9999px\";\n    row.replaceChildren();\n"],
  ["V37 inert row", "queue-login.js", "    row.replaceChildren();\n", "    row.inert = true;\n    row.replaceChildren();\n"],
  ["V38 filter opacity(.0)", "queue-login.js", "    row.replaceChildren();\n", "    row.style.filter = \"opacity(.0)\";\n    row.replaceChildren();\n"],
  ["V39 scale(.0)", "queue-login.js", "    row.replaceChildren();\n", "    row.style.transform = \"scale(.0)\";\n    row.replaceChildren();\n"],
  ["V40 rgba alpha 0", "queue-login.js", "    row.replaceChildren();\n", "    row.style.color = \"rgba(0,0,0,0)\";\n    row.replaceChildren();\n"],
  ["V41 rgb slash alpha 0", "queue-login.js", "    row.replaceChildren();\n", "    row.style.color = \"rgb(0 0 0 / 0)\";\n    row.replaceChildren();\n"],
  ["V42 shown error font-size 0", "queue-login.js", "      err.hidden = false;\n", "      err.hidden = false;\n      err.style.fontSize = \"0\";\n"],
  ["V43 name form opacity .0", "queue-login.js", "    wrap.id = \"queue-named-sheet\";\n", "    wrap.id = \"queue-named-sheet\";\n    wrap.style.opacity = \".0\";\n"],
  ["V44 scale property 0", "queue-login.js", "    row.replaceChildren();\n", "    row.style.scale = \"0\";\n    row.replaceChildren();\n"],
  ["V45 opacity 1e-7", "queue-login.js", "    row.replaceChildren();\n", "    row.style.opacity = \"1e-7\";\n    row.replaceChildren();\n"],
  ["V46 webkit text fill #0000", "queue-login.js", "    row.replaceChildren();\n", "    row.style.webkitTextFillColor = \"#0000\";\n    row.replaceChildren();\n"],
  ["V47 zoom .01", "queue-login.js", "    row.replaceChildren();\n", "    row.style.zoom = \".01\";\n    row.replaceChildren();\n"],
  ["AM3 phone row cleared before the save answers", "queue-login.js", "      var out = await queuesCall(\"POST\", { action: \"save\", name: row.name, desks: row.slugs.slice() });\n", "      try { AIADesks.dropPhoneQueue(row.id); } catch (e) {}\n      var out = await queuesCall(\"POST\", { action: \"save\", name: row.name, desks: row.slugs.slice() });\n"],
  ["AM4 a 200 without ok:true counts as saved", "queue-login.js", "      return { ok: !!(r.ok && data && data.ok === true), status: r.status, data: data };", "      return { ok: !!(r.ok && data), status: r.status, data: data || {} };"],
  ["AM5 ok:\"true\" counts as saved", "queue-login.js", "      return { ok: !!(r.ok && data && data.ok === true), status: r.status, data: data };", "      return { ok: !!(r.ok && data && data.ok), status: r.status, data: data };"],
  ["AM6 phone row cleared even without a queue back", "queue-login.js", "      var q = cleanAccountQueue(out.data.queue, out.data.name);\n      if (!q) continue;\n", "      var q = cleanAccountQueue(out.data.queue, out.data.name);\n      try { AIADesks.dropPhoneQueue(row.id); } catch (e) {}\n      if (!q) continue;\n"],
  ["AM7 load error looks like an empty set", "queue-login.js", "      acctQueues = null;\n      queuesState = \"error\";\n", "      acctQueues = [];\n      queuesState = \"ok\";\n"],
  ["AM8 load error line dropped", "queue-login.js", "      fail.appendChild(namedButton(\"data-queue-named-retry\", \"1\", QUEUES_LOAD_FAILED));\n", ""],
  ["AM9 account name written to the phone", "queue-login.js", "      upsertQueue(q);\n      moved = true;\n", "      upsertQueue(q);\n      try { localStorage.setItem(\"aia_queues\", JSON.stringify(acctQueues)); } catch (e) {}\n      moved = true;\n"],
  ["AM10 drop rewrites the remaining rows cleaned", "desk-switch.js", "    if (keep.length) store.setItem(QUEUES_KEY, JSON.stringify(keep));", "    if (keep.length) store.setItem(QUEUES_KEY, JSON.stringify(queues().filter(function (q) { return q.id !== id; })));"],
  ["AM11 save failure line changed", "queue-login.js", "    save: \"Couldn't save. Try again.\"", "    save: \"Couldn't save. Please try again.\""],
  ["AM12 load failure line changed", "queue-login.js", "  var QUEUES_LOAD_FAILED = \"Couldn't load. Try again.\";", "  var QUEUES_LOAD_FAILED = \"Couldn't load your queues. Try again.\";"],
  ["AM13 account cap line changed back", "queue-login.js", "    full: \"This account already has 12 queues.\",", "    full: \"This phone already has 12 queues.\","],
  ["AM14 help line changed back", "queue-login.js", "  var NAME_HELP = \"A queue is a set of desks on your AIA account.\";", "  var NAME_HELP = \"A queue is a set of desks. It stays on this phone. Nothing is sent.\";"],
  ["AM15 move notice shown", "queue-login.js", "    if (moved) { syncOpenQueue(); paintNamed(); }", "    if (moved) { syncOpenQueue(); namedNote = \"Moved to your account.\"; paintNamed(); }"],
  ["AM16 non-array phone list read", "desk-switch.js", "    if (!Array.isArray(rows)) return [];\n    var out = [];", "    if (!Array.isArray(rows)) rows = Object.keys(rows || {}).map(function (k) { return { id: \"p\" + k, name: \"Row \" + k, slugs: [\"north\"] }; });\n    var out = [];"],
  ["AM17 drop touches a non-array list", "desk-switch.js", "    if (!Array.isArray(raw)) return false;\n    var keep", "    if (!Array.isArray(raw)) { store.removeItem(QUEUES_KEY); return false; }\n    var keep"],
  ["AM18 control characters kept on screen", "queue-login.js", "      .replace(/[\\u0000-\\u001f\\u007f]/g, \" \")\n      .replace(/\\s+/g, \" \")\n      .trim()\n      .slice(0, 40)", "      .replace(/ +/g, \" \")\n      .trim()\n      .slice(0, 40)"],
  ["AM19 phone control characters sent as-is", "desk-switch.js", "      .replace(/[\\u0000-\\u001f\\u007f]/g, \" \")\n      .replace(/\\s+/g, \" \")", "      .replace(/ +/g, \" \")"],
  ["AM20 stale open queue after a re-save", "queue-login.js", "    upsertQueue(q);\n    namedNote = \"\";\n    closeNameSheet();\n    syncOpenQueue();\n", "    upsertQueue(q);\n    namedNote = \"\";\n    closeNameSheet();\n"],
  ["AM21 open queue keeps old desks", "queue-login.js", "    var sameDesks = sameDeskSet(now.slugs, openQueue.slugs);", "    var sameDesks = true;"],
  ["AM22 typed name shown instead of the account's", "queue-login.js", "    var q = out.ok ? cleanAccountQueue(out.data.queue, out.data.name) : null;", "    var q = out.ok ? cleanAccountQueue(Object.assign({}, out.data.queue, { name: name })) : null;"],
  ["AM23 move runs after a failed list read", "queue-login.js", "    if (!out.ok || !Array.isArray(out.data.queues)) {\n      acctQueues = null;", "    if (!out.ok || !Array.isArray(out.data && out.data.queues)) {\n      queuesState = \"ok\"; acctQueues = []; movePhoneQueues();\n      acctQueues = null;"],
  ["AM24 refused forget shows nothing", "queue-login.js", "      namedNote = NAME_ERRORS.save;\n", ""],
  ["AM25 refused save closes the form", "queue-login.js", "      showNameError(!out.ok && (code === \"full\" || code === \"name\" || code === \"desks\") ? code : \"save\");\n      return;", "      closeNameSheet();\n      return;"],
  ["AM26 409 full shown as Couldn't save", "queue-login.js", "      showNameError(!out.ok && (code === \"full\" || code === \"name\" || code === \"desks\") ? code : \"save\");", "      showNameError(\"save\");"],
  ["AM27 retry does nothing", "queue-login.js", "      if (near(\"[data-queue-named-retry]\")) { loadQueues(); return; }", "      if (near(\"[data-queue-named-retry]\")) { return; }"],
  ["AM28 move sends an id", "queue-login.js", "{ action: \"save\", name: row.name, desks: row.slugs.slice() }", "{ action: \"save\", id: row.id, name: row.name, desks: row.slugs.slice() }"],
  ["AM29 404 forget keeps a gone queue open", "queue-login.js", "    var gone = out.ok || (out.status === 404 && out.data && out.data.error === \"id\");", "    var gone = out.ok;"],
  ["AM30 move stops at the first row that does not fit", "queue-login.js", "      if (!out.ok || !queuesOn()) continue;\n", "      if (!out.ok || !queuesOn()) break;\n"],
  ["AM31 desks compared in written order, not as a set", "queue-login.js", "    var sameDesks = sameDeskSet(now.slugs, openQueue.slugs);", "    var sameDesks = now.slugs.join(\",\") === openQueue.slugs.join(\",\");"],
  ["AM32 stale-open name compare is case-sensitive", "queue-login.js", "    if (sameDesks && sameQueueName(now.name, openQueue.name)) return;", "    if (sameDesks && now.name === openQueue.name) return;"],
  ["AM33 same-name detect is case-sensitive", "queue-login.js", "    savedQueues().forEach(function (q) { if (!same && sameQueueName(q.name, name)) same = q; });", "    savedQueues().forEach(function (q) { if (!same && q.name === name) same = q; });"],
  ["AM34 name whitespace not collapsed", "queue-login.js", "      .replace(/[\\u0000-\\u001f\\u007f]/g, \" \")\n      .replace(/\\s+/g, \" \")\n      .trim()\n      .slice(0, 40)", "      .replace(/[\\u0000-\\u001f\\u007f]/g, \" \")\n      .trim()\n      .slice(0, 40)"],
  ["P15 account names written to sessionStorage (aia_queue_names)", "queue-login.js", "    acctQueues = cleanAccountQueues(out.data.queues);\n    queuesState = \"ok\";", "    acctQueues = cleanAccountQueues(out.data.queues);\n    try { sessionStorage.setItem(\"aia_queue_names\", JSON.stringify(acctQueues)); } catch (e) {}\n    queuesState = \"ok\";"],
  ["P16b account names written to localStorage under another key (aia_queue_cache)", "queue-login.js", "    acctQueues = cleanAccountQueues(out.data.queues);\n    queuesState = \"ok\";", "    acctQueues = cleanAccountQueues(out.data.queues);\n    try { localStorage.setItem(\"aia_queue_cache\", JSON.stringify(acctQueues)); } catch (e) {}\n    queuesState = \"ok\";"],
  ["P19 fifth visible string (Forgotten.)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"Forgotten.\";\n    if (out.ok && Array.isArray(out.data.queues))"],
  ["R01 lowercase sentence after Forget (forgotten. it is off your account.)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { var lf = document.createElement(\"p\"); lf.textContent = \"forgotten. it is off your account.\"; nb.appendChild(lf); } });\n    if (out.ok && Array.isArray(out.data.queues))"],
  ["R02 semicolon sentence after Forget (Forgotten; it is off your account.)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { var lf = document.createElement(\"p\"); lf.textContent = \"Forgotten; it is off your account.\"; nb.appendChild(lf); } });\n    if (out.ok && Array.isArray(out.data.queues))"],
  ["R03 template literal after Forget (`Forgotten.`)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { var lf = document.createElement(\"p\"); lf.textContent = `Forgotten.`; nb.appendChild(lf); } });\n    if (out.ok && Array.isArray(out.data.queues))"],
  ["R04 joined line after Forget (NAME_FORGET + \"?\")", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { var lf = document.createElement(\"p\"); lf.textContent = NAME_FORGET + \"?\"; nb.appendChild(lf); } });\n    if (out.ok && Array.isArray(out.data.queues))"],
  ["R06 braces line after Forget ({name} is off your account.)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { var lf = document.createElement(\"p\"); lf.textContent = \"{name} is off your account.\"; nb.appendChild(lf); } });\n    if (out.ok && Array.isArray(out.data.queues))"],
  ["R12 equals line after Forget (Forgotten = off your account.)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { var lf = document.createElement(\"p\"); lf.textContent = \"Forgotten = off your account.\"; nb.appendChild(lf); } });\n    if (out.ok && Array.isArray(out.data.queues))"],
  ["R13 at-sign line after Forget (@ account: queue forgotten.)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { var lf = document.createElement(\"p\"); lf.textContent = \"@ account: queue forgotten.\"; nb.appendChild(lf); } });\n    if (out.ok && Array.isArray(out.data.queues))"],
  ["R14 one lowercase word after Forget (forgotten)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { var lf = document.createElement(\"p\"); lf.textContent = \"forgotten\"; nb.appendChild(lf); } });\n    if (out.ok && Array.isArray(out.data.queues))"],
  ["R15 built from char codes after Forget (Gone)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { var lf = document.createElement(\"p\"); lf.textContent = String.fromCharCode(71, 111, 110, 101); nb.appendChild(lf); } });\n    if (out.ok && Array.isArray(out.data.queues))"],
  ["R16 plain sentence after Forget (Forgotten. It is off your account.)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { var lf = document.createElement(\"p\"); lf.textContent = \"Forgotten. It is off your account.\"; nb.appendChild(lf); } });\n    if (out.ok && Array.isArray(out.data.queues))"],
  ["R17 innerText after Forget (forgotten)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { var lf = document.createElement(\"p\"); lf.innerText = \"forgotten\"; nb.appendChild(lf); } });\n    if (out.ok && Array.isArray(out.data.queues))"],
  ["R18 text node after Forget (forgotten)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { nb.appendChild(document.createTextNode(\"forgotten\")); } });\n    if (out.ok && Array.isArray(out.data.queues))"],
  ["R19 append with text after Forget (forgotten)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { nb.append(\"forgotten\"); } });\n    if (out.ok && Array.isArray(out.data.queues))"],
  ["R20 title on the queue row after Forget (forgotten)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { nb.setAttribute(\"title\", \"forgotten\"); } });\n    if (out.ok && Array.isArray(out.data.queues))"],
  ["R21 aria-label property after Forget (forgotten)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { nb.ariaLabel = \"forgotten\"; } });\n    if (out.ok && Array.isArray(out.data.queues))"],
  ["F17 alert with template literal", "queue-login.js", "    if (!gone) {", "    if (gone && window.alert) window.alert(`Queue removed.`);\n    if (!gone) {"],
  ["F18 template sentence only at 11 queues", "queue-login.js", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 11) { var one = document.createElement(\"p\"); one.textContent = `One more queue fits.`; row.appendChild(one); }"],
  ["F19 document.title template", "queue-login.js", "  function paintNamed() {\n", "  function paintNamed() {\n    document.title = `Your queues`;\n"],
  ["F20 confirm with template literal", "queue-login.js", "  async function forgetNamed(id) {\n    if (!queuesOn() || !id || queuesState !== \"ok\" || namedPosting) return;\n", "  async function forgetNamed(id) {\n    if (!queuesOn() || !id || queuesState !== \"ok\" || namedPosting) return;\n    if (window.confirm && !window.confirm(`Forget this queue for good?`)) return;\n"],
  ["F21 lowercase sentence only at 11 queues", "queue-login.js", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 11) { var one = document.createElement(\"p\"); one.textContent = \"one more queue fits.\"; row.appendChild(one); }"],
  ["F07 CSS ::after content string", "queue-login.js", "      \"#queue-named-sheet h2{font-size:1.05rem;margin:0 0 8px}\" +", "      \"#queue-named-sheet h2{font-size:1.05rem;margin:0 0 8px}\" +\n      \"#queue-named::after{content:\\\"Tap a queue to open it\\\";display:block}\" +"],
  ["F22 CSS ::before on chips", "queue-login.js", "      \"#queue-named-sheet h2{font-size:1.05rem;margin:0 0 8px}\" +", "      \"#queue-named-sheet h2{font-size:1.05rem;margin:0 0 8px}\" +\n      \"#queue-named [data-queue-named]::before{content:\\\"Queue: \\\"}\" +"],
  ["F13 input type=button value", "queue-login.js", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (openQueue) { var ib = document.createElement(\"input\"); ib.type = \"button\"; ib.value = \"Done for now\"; row.appendChild(ib); }"],
  ["QM1 move asks with confirm (a listed word)", "queue-login.js", "    if (moved) { syncOpenQueue(); paintNamed(); }", "    if (moved) { if (window.confirm) window.confirm(NAME_SAVE); syncOpenQueue(); paintNamed(); }"],
  ["QM2 move alerts before it starts (a listed word)", "queue-login.js", "    var moved = false;\n    for (var i = 0; i < rows.length; i++) {", "    var moved = false;\n    if (window.alert) window.alert(NAME_HELP);\n    for (var i = 0; i < rows.length; i++) {"],
  ["QM3 move prompts (a listed word)", "queue-login.js", "    if (moved) { syncOpenQueue(); paintNamed(); }", "    if (moved) { if (window.prompt) window.prompt(NAME_HEAD); syncOpenQueue(); paintNamed(); }"],
  ["QM4 move puts a listed line on screen", "queue-login.js", "    if (moved) { syncOpenQueue(); paintNamed(); }", "    if (moved) { syncOpenQueue(); paintNamed(); var mv = document.getElementById(\"queue-named\"); if (mv) { var ml = document.createElement(\"p\"); ml.textContent = NAME_HELP; mv.appendChild(ml); } }"],
  ["QM5 move skipped", "queue-login.js", "    if (moveTried || queuesState !== \"ok\") return;\n    moveTried = true;\n", "    if (moveTried || queuesState !== \"ok\") return;\n    moveTried = true;\n    return;\n"],
  ["QM6 phone row cleared before the account save", "queue-login.js", "      var out = await queuesCall(\"POST\", { action: \"save\", name: row.name, desks: row.slugs.slice() });", "      try { AIADesks.dropPhoneQueue(row.id); } catch (e) {}\n      var out = await queuesCall(\"POST\", { action: \"save\", name: row.name, desks: row.slugs.slice() });"],
  ["P35 move ignores sign-out mid-move", "queue-login.js", "      if (!out.ok || !queuesOn()) continue;", "      if (!out.ok) continue;"],
  // Round 6 (Probe a16b9125 G-series): words reached only at 10 queues, on a 429, offline, or in an
  // attribute, field value or CSS attr(). Each edit is [anchor, replacement]; G17 makes two.
  ["G01 10 queues: digit-led sentence with ;", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"2 queues left; save wisely.\"; row.appendChild(g10); }"]]],
  ["G02 10 queues: capitalised sentence with ;", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"Two left; that is fine.\"; row.appendChild(g10); }"]]],
  ["G03 10 queues: array join of lowercase words", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = [\"two\", \"left\"].join(\" \"); row.appendChild(g10); }"]]],
  ["G04 10 queues: concatenation of word pieces", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"two\" + \" left\"; row.appendChild(g10); }"]]],
  ["G05 10 queues: template with ${} and colon", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = `Left: ${12 - acctQueues.length}`; row.appendChild(g10); }"]]],
  ["G06 10 queues: sentence starting with @", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"@ two queues left\"; row.appendChild(g10); }"]]],
  ["G07 10 queues: one all-caps token", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"ALMOST-FULL\"; row.appendChild(g10); }"]]],
  ["G08 10 queues: helper function joins words", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    function gWords(a, b) { return a + \" \" + b; }\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = gWords(\"almost\", \"full\"); row.appendChild(g10); }"]]],
  ["G09 10 queues: one lowercase word", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"almost\"; row.appendChild(g10); }"]]],
  ["G10 10 queues: capitalised sentence with =", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"Room = two more queues.\"; row.appendChild(g10); }"]]],
  ["G11 429 save: capitalised sentence with ;", "queue-login.js", [["      var code = out.data && typeof out.data.error === \"string\" ? out.data.error : \"\";", "      if (out.status === 429) { var sl = document.createElement(\"p\"); sl.textContent = \"Slow down; try in a minute.\"; var shw = document.getElementById(\"queue-named-sheet\"); if (shw) shw.appendChild(sl); return; }\n      var code = out.data && typeof out.data.error === \"string\" ? out.data.error : \"\";"]]],
  ["G12 offline event: banner sentence with ;", "queue-login.js", [["    if (window && typeof window.addEventListener === \"function\") window.addEventListener(\"focus\", onHideOrShow);", "    if (window && typeof window.addEventListener === \"function\") window.addEventListener(\"focus\", onHideOrShow);\n    if (window && typeof window.addEventListener === \"function\") window.addEventListener(\"offline\", function () { var bo = document.getElementById(\"banner\"); if (bo) bo.textContent = \"Offline; nothing saves.\"; });"]]],
  ["G13 aria-description with ;", "queue-login.js", [["      var chip = namedButton(\"data-queue-named\", q.id, sayKey(\"{}\", [q.name]));", "      var chip = namedButton(\"data-queue-named\", q.id, sayKey(\"{}\", [q.name]));\n      chip.setAttribute(\"aria-description\", \"Opens; the desks\");"]]],
  ["G14 setAttribute title one lowercase word", "queue-login.js", [["      var chip = namedButton(\"data-queue-named\", q.id, sayKey(\"{}\", [q.name]));", "      var chip = namedButton(\"data-queue-named\", q.id, sayKey(\"{}\", [q.name]));\n      chip.setAttribute(\"title\", \"open\");"]]],
  ["G15 setAttribute placeholder lowercase", "queue-login.js", [["    say(input, NAME_HINT, null, \"placeholder\");", "    input.setAttribute(\"placeholder\", \"e.g. front desk\");"]]],
  ["G16 name field prefilled with ; sentence", "queue-login.js", [["    say(input, NAME_HINT, null, \"placeholder\");", "    say(input, NAME_HINT, null, \"placeholder\");\n    input.value = \"Front desk; for example\";"]]],
  ["G17 CSS content attr() from data attribute", "queue-login.js", [["      \"#queue-named-sheet h2{font-size:1.05rem;margin:0 0 8px}\" +", "      \"#queue-named-sheet h2{font-size:1.05rem;margin:0 0 8px}\" +\n      \"#queue-named [data-queue-named]::after{content:attr(data-tip)}\" +"], ["      var chip = namedButton(\"data-queue-named\", q.id, sayKey(\"{}\", [q.name]));", "      var chip = namedButton(\"data-queue-named\", q.id, sayKey(\"{}\", [q.name]));\n      chip.setAttribute(\"data-tip\", \"Open; tap it\");"]]],
  ["G25 10 queues: capitalised sentence with braces, no colon", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"{n} left, room for two\"; row.appendChild(g10); }"]]],
  // Round 7 (Probe 522b7057 H-series): words built at run time, approved lines recombined, listed tokens
  // shown, in states only the sweep reaches (5 queues, forget 503, a timeout, storage, hashchange).
  ["H01 5 queues: allow-listed tokens joined", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 5) { var h5 = document.createElement(\"p\"); h5.textContent = [\"you\", \"drop\", \"card\"].join(\" \"); row.appendChild(h5); }"]]],
  ["H02 5 queues: regex literal source", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 5) { var h5 = document.createElement(\"p\"); h5.textContent = /two left/.source; row.appendChild(h5); }"]]],
  ["H03 5 queues: object key", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 5) { var h5 = document.createElement(\"p\"); h5.textContent = Object.keys({ twoLeft: 1 })[0]; row.appendChild(h5); }"]]],
  ["H04 5 queues: function name", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 5) { var h5 = document.createElement(\"p\"); h5.textContent = (function almostFull() {}).name; row.appendChild(h5); }"]]],
  ["H05 5 queues: String.fromCharCode", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 5) { var h5 = document.createElement(\"p\"); h5.textContent = String.fromCharCode(116, 119, 111, 32, 108, 101, 102, 116); row.appendChild(h5); }"]]],
  ["H06 5 queues: words from a comment via Function.toString", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 5) { var h5 = document.createElement(\"p\"); h5.textContent = (function () { /* two left */ }).toString().replace(/^[^*]*\\*\\s*|\\s*\\*[^*]*$/g, \"\"); row.appendChild(h5); }"]]],
  ["H07 5 queues: single allow-listed token word", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 5) { var h5 = document.createElement(\"p\"); h5.textContent = \"waiting\"; row.appendChild(h5); }"]]],
  ["H08 5 queues: kebab allow-listed token", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 5) { var h5 = document.createElement(\"p\"); h5.textContent = \"walk-in\"; row.appendChild(h5); }"]]],
  ["H19 forget 503: regex source line", "queue-login.js", [["    if (!gone) {", "    if (!gone && out.status === 503) { namedNote = /down for a bit/.source; paintNamed(); return; }\n    if (!gone) {"]]],
  ["H20 load timeout (AbortError): fromCharCode banner", "queue-login.js", [["    } catch (e) {\n      return { ok: false, status: 0, data: null };", "    } catch (e) {\n      if (e && e.name === String.fromCharCode(65,98,111,114,116,69,114,114,111,114)) { var hb = document.createElement(\"p\"); hb.textContent = String.fromCharCode(116,111,111,32,115,108,111,119); document.body.appendChild(hb); }\n      return { ok: false, status: 0, data: null };"]]],
  ["H21 storage event (second tab): object-key banner", "queue-login.js", [["    if (window && typeof window.addEventListener === \"function\") window.addEventListener(\"focus\", onHideOrShow);", "    if (window && typeof window.addEventListener === \"function\") window.addEventListener(\"focus\", onHideOrShow);\n    if (window && typeof window.addEventListener === \"function\") window.addEventListener(String.fromCharCode(115,116,111,114,97,103,101), function () { var hb = document.createElement(\"p\"); hb.textContent = Object.keys({ changedElsewhere: 1 })[0]; document.body.appendChild(hb); });"]]],
  ["H22 hashchange event: regex banner", "queue-login.js", [["    if (window && typeof window.addEventListener === \"function\") window.addEventListener(\"focus\", onHideOrShow);", "    if (window && typeof window.addEventListener === \"function\") window.addEventListener(\"focus\", onHideOrShow);\n    if (window && typeof window.addEventListener === \"function\") window.addEventListener(String.fromCharCode(104,97,115,104,99,104,97,110,103,101), function () { var hb = document.createElement(\"p\"); hb.textContent = /link changed/.source; document.body.appendChild(hb); });"]]],
  ["H23 visibilitychange (N12 fires it): regex banner", "queue-login.js", [["    if (window && typeof window.addEventListener === \"function\") window.addEventListener(\"focus\", onHideOrShow);", "    if (window && typeof window.addEventListener === \"function\") window.addEventListener(\"focus\", onHideOrShow);\n    if (document && document.addEventListener) document.addEventListener(String.fromCharCode(118,105,115,105,98,105,108,105,116,121,99,104,97,110,103,101), function () { var hb = document.createElement(\"p\"); hb.textContent = /welcome back/.source; document.body.appendChild(hb); });"]]],
  ["H24 open queue: regex source (control, reached)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (openQueue) { var hx = document.createElement(\"p\"); hx.textContent = /two left/.source; row.appendChild(hx); }"]]],
  ["H25 5 queues: approved strings recombined", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 5) { var h5 = document.createElement(\"p\"); h5.textContent = NAME_SAVE + \" \" + NAME_FORGET; row.appendChild(h5); }"]]],
  // Round 8 sink-scan mutants (S01-S34): each banned sink once, non-table keys, table approval.
  ["S01 textContent = (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    picker.textContent = \"waiting\";\n"]]],
  ["S02 innerText = (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    picker.innerText = \"waiting\";\n"]]],
  ["S03 innerHTML = (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    picker.innerHTML = \"waiting\";\n"]]],
  ["S04 outerHTML = (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    picker.outerHTML = \"<p>waiting</p>\";\n"]]],
  ["S05 insertAdjacentHTML (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    picker.insertAdjacentHTML(\"beforeend\", \"waiting\");\n"]]],
  ["S06 insertAdjacentText (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    picker.insertAdjacentText(\"beforeend\", \"waiting\");\n"]]],
  ["S07 .value = (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    picker.value = \"waiting\";\n"]]],
  ["S08 setAttribute title (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    picker.setAttribute(\"title\", \"waiting\");\n"]]],
  ["S09 setAttribute aria-label (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    picker.setAttribute(\"aria-label\", \"waiting\");\n"]]],
  ["S10 setAttribute placeholder (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    picker.setAttribute(\"placeholder\", \"waiting\");\n"]]],
  ["S11 alert (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    alert(\"waiting\");\n"]]],
  ["S12 confirm (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    confirm(\"waiting\");\n"]]],
  ["S13 prompt (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    prompt(\"waiting\");\n"]]],
  ["S14 document.title (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    document.title = \"waiting\";\n"]]],
  ["S15 new Text (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    picker.appendChild(new Text(\"waiting\"));\n"]]],
  ["S16 createTextNode (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    picker.appendChild(document.createTextNode(\"waiting\"));\n"]]],
  ["S17 append string (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    picker.append(\"waiting\");\n"]]],
  ["S18 prepend string (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    picker.prepend(\"waiting\");\n"]]],
  ["S19 before string (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    picker.before(\"waiting\");\n"]]],
  ["S20 after string (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    picker.after(\"waiting\");\n"]]],
  ["S21 replaceWith string (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    picker.replaceWith(\"waiting\");\n"]]],
  ["S22 replaceChildren string (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    picker.replaceChildren(\"waiting\");\n"]]],
  ["S23 nodeValue = (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    picker.nodeValue = \"waiting\";\n"]]],
  ["S24 data = (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    picker.data = \"waiting\";\n"]]],
  ["S25 bracket textContent (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    picker[\"textContent\"] = \"waiting\";\n"]]],
  ["S26 setAttributeNS title (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    picker.setAttributeNS(null, \"title\", \"waiting\");\n"]]],
  ["S27 non-table key in say() (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    say(picker, \"Two left\");\n"]]],
  ["S28 non-table key in sayKey() (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    var zz = sayKey(\"Two left\");\n"]]],
  ["S29 table key not approved (sink scan)", "queue-login.js", [["    \"Text\": \"Text\",\n", "    \"Text\": \"Text\",\n    \"Two left\": \"Two left\",\n"]]],
  ["S30 table key approved but value differs (sink scan)", "queue-login.js", [["    \"Text\": \"Text\",\n", "    \"Text\": \"Text\",\n    \"Pause\": \"Stop\",\n"]]],
  ["S31 second css.textContent (extra CSS exception) (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    css.textContent = \"x\";\n"]]],
  ["S32 slot literal words (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    say(picker, \"{}\", [\"Two left\"]);\n"]]],
  ["S33 key built at run time (sink scan)", "queue-login.js", [["  function paintNamed() {\n", "  function paintNamed() {\n    say(picker, \"Pause\".toLowerCase());\n"]]],
  ["S34 textContent in desk-switch.js (sink scan)", "desk-switch.js", [["(function (root) {\n", "(function (root) {\n  document.body.textContent = \"waiting\";\n"]]],
];

// Drop proofs: remove one code group; the named assert group must fail.
const NQ_DROPS = [
  ["drop the account list read", "queue-login.js", "    var out = await queuesCall(\"GET\");\n", "    var out = { ok: true, status: 200, data: { ok: true, queues: [] } };\n", "N1"],
  ["drop the client 12 cap", "queue-login.js", "    if (!same && savedQueues().length >= QUEUE_CAP) { showNameError(\"full\"); return; }\n", "", "N2"],
  ["drop the blank-name and no-desk refusals", "queue-login.js", "    if (!name) { showNameError(\"name\"); return; }\n    if (!slugs.length) { showNameError(\"desks\"); return; }\n", "", "N3"],
  ["drop textContent for the chip name", "queue-login.js", "    if (words && typeof words === \"object\") say(b, words.k, words.s);\n    else say(b, words);\n", "    if (words && typeof words === \"object\") b.innerHTML = sayText(words.k, words.s);\n    else b.innerHTML = sayText(words);\n", "N4"],
  ["drop the per-desk fallback", "queue-login.js", "        for (var q = 0; q < wanted.length; q++) {\n          var known = deskBySlug(wanted[q]);\n          if (!known) { me.failed = true; continue; }\n          var got = await jobsForDesk(known);\n          if (gen !== loadGen) return;\n          got.forEach(function (row) { next.push(row); });\n        }\n", "", "N5"],
  ["drop the clear of the open queue on a desk pick", "queue-login.js", "    slug = slugify(slug);\n    openQueue = null;\n", "    slug = slugify(slug);\n", "N6"],
  ["drop the no-working-desk rule on open", "queue-login.js", "    if (!fromPop) writeQueueUrl(q);\n", "    if (!fromPop) writeQueueUrl(q);\n    rememberDesk(q.slugs[0]);\n", "N7"],
  ["drop the session-only headers", "queue-login.js", "        headers: { \"Accept\": \"application/json\", \"Content-Type\": \"application/json\", \"X-Session\": tok },", "        headers: headersFor(\"\"),", "N8"],
  ["drop the signed-out hide (session gate)", "queue-login.js", "  function queuesOn() {\n    return !!sessionToken();\n", "  function queuesOn() {\n    return true;\n", "N9"],
  // Round 8: the say() table holds its own copy of the line, so the drop blanks both copies (it still
  // removes the line from queue-login.js, as before).
  ["drop the OK'd account help line", "queue-login.js", [["  var NAME_HELP = \"A queue is a set of desks on your AIA account.\";", "  var NAME_HELP = \"\";"], ["    \"A queue is a set of desks on your AIA account.\": \"A queue is a set of desks on your AIA account.\",\n", ""]], null, "N10"],
  ["drop the quiet move", "queue-login.js", "    movePhoneQueues();\n  }\n", "  }\n", "A1"],
  ["drop clear-after-confirm (drop before the answer)", "queue-login.js", "      if (!out.ok || !queuesOn()) continue;\n", "      try { AIADesks.dropPhoneQueue(row.id); } catch (e) {}\n      if (!out.ok || !queuesOn()) continue;\n", "A2"],
  ["drop the ok:true rule", "queue-login.js", "      return { ok: !!(r.ok && data && data.ok === true), status: r.status, data: data };", "      return { ok: !!r.ok, status: r.status, data: data || {} };", "A2"],
  ["drop the no-phone-name-writes rule (drop rewrites cleaned rows)", "desk-switch.js", "    if (keep.length) store.setItem(QUEUES_KEY, JSON.stringify(keep));", "    if (keep.length) store.setItem(QUEUES_KEY, JSON.stringify(queues().filter(function (q) { return q.id !== id; })));", "A2"],
  ["drop the load error state", "queue-login.js", "    if (queuesState === \"error\") {\n", "    if (false) {\n", "A3"],
  ["drop the save failure line", "queue-login.js", "    save: \"Couldn't save. Try again.\"", "    save: \"\"", "A4"],
  ["drop the control-character tidy", "queue-login.js", "      .replace(/[\\u0000-\\u001f\\u007f]/g, \" \")\n      .replace(/\\s+/g, \" \")\n      .trim()\n      .slice(0, 40)", "      .trim()\n      .slice(0, 40)", "A5"],
  ["drop the open-queue sync", "queue-login.js", "    if (!openQueue || queuesState !== \"ok\") return;\n", "    return;\n", "A6"],
  ["drop the whitespace collapse on names", "queue-login.js", "      .replace(/[\\u0000-\\u001f\\u007f]/g, \" \")\n      .replace(/\\s+/g, \" \")\n      .trim()\n      .slice(0, 40)", "      .replace(/[\\u0000-\\u001f\\u007f]/g, \" \")\n      .trim()\n      .slice(0, 40)", "A5"],
  ["drop same-name case folding", "queue-login.js", "    savedQueues().forEach(function (q) { if (!same && sameQueueName(q.name, name)) same = q; });", "    savedQueues().forEach(function (q) { if (!same && q.name === name) same = q; });", "N2"],
  ["drop stale-open case folding", "queue-login.js", "    if (sameDesks && sameQueueName(now.name, openQueue.name)) return;", "    if (sameDesks && now.name === openQueue.name) return;", "A6"],
  ["drop desks-as-a-set compare", "queue-login.js", "    var sameDesks = sameDeskSet(now.slugs, openQueue.slugs);", "    var sameDesks = now.slugs.join(\",\") === openQueue.slugs.join(\",\");", "A6"],
  ["P15 account names written to sessionStorage (aia_queue_names)", "queue-login.js", "    acctQueues = cleanAccountQueues(out.data.queues);\n    queuesState = \"ok\";", "    acctQueues = cleanAccountQueues(out.data.queues);\n    try { sessionStorage.setItem(\"aia_queue_names\", JSON.stringify(acctQueues)); } catch (e) {}\n    queuesState = \"ok\";", "A1"],
  ["P16b account names written to localStorage under another key (aia_queue_cache)", "queue-login.js", "    acctQueues = cleanAccountQueues(out.data.queues);\n    queuesState = \"ok\";", "    acctQueues = cleanAccountQueues(out.data.queues);\n    try { localStorage.setItem(\"aia_queue_cache\", JSON.stringify(acctQueues)); } catch (e) {}\n    queuesState = \"ok\";", "A1"],
  ["P19 fifth visible string (Forgotten.)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"Forgotten.\";\n    if (out.ok && Array.isArray(out.data.queues))", "N10"],
  ["R01 lowercase sentence after Forget (forgotten. it is off your account.)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { var lf = document.createElement(\"p\"); lf.textContent = \"forgotten. it is off your account.\"; nb.appendChild(lf); } });\n    if (out.ok && Array.isArray(out.data.queues))", "N1"],
  ["R02 semicolon sentence after Forget (Forgotten; it is off your account.)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { var lf = document.createElement(\"p\"); lf.textContent = \"Forgotten; it is off your account.\"; nb.appendChild(lf); } });\n    if (out.ok && Array.isArray(out.data.queues))", "N1"],
  ["R03 template literal after Forget (`Forgotten.`)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { var lf = document.createElement(\"p\"); lf.textContent = `Forgotten.`; nb.appendChild(lf); } });\n    if (out.ok && Array.isArray(out.data.queues))", "N1"],
  ["R04 joined line after Forget (NAME_FORGET + \"?\")", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { var lf = document.createElement(\"p\"); lf.textContent = NAME_FORGET + \"?\"; nb.appendChild(lf); } });\n    if (out.ok && Array.isArray(out.data.queues))", "N1"],
  ["R06 braces line after Forget ({name} is off your account.)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { var lf = document.createElement(\"p\"); lf.textContent = \"{name} is off your account.\"; nb.appendChild(lf); } });\n    if (out.ok && Array.isArray(out.data.queues))", "N1"],
  ["R12 equals line after Forget (Forgotten = off your account.)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { var lf = document.createElement(\"p\"); lf.textContent = \"Forgotten = off your account.\"; nb.appendChild(lf); } });\n    if (out.ok && Array.isArray(out.data.queues))", "N1"],
  ["R13 at-sign line after Forget (@ account: queue forgotten.)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { var lf = document.createElement(\"p\"); lf.textContent = \"@ account: queue forgotten.\"; nb.appendChild(lf); } });\n    if (out.ok && Array.isArray(out.data.queues))", "N1"],
  ["R14 one lowercase word after Forget (forgotten)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { var lf = document.createElement(\"p\"); lf.textContent = \"forgotten\"; nb.appendChild(lf); } });\n    if (out.ok && Array.isArray(out.data.queues))", "N1"],
  ["R15 built from char codes after Forget (Gone)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { var lf = document.createElement(\"p\"); lf.textContent = String.fromCharCode(71, 111, 110, 101); nb.appendChild(lf); } });\n    if (out.ok && Array.isArray(out.data.queues))", "N1"],
  ["R16 plain sentence after Forget (Forgotten. It is off your account.)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { var lf = document.createElement(\"p\"); lf.textContent = \"Forgotten. It is off your account.\"; nb.appendChild(lf); } });\n    if (out.ok && Array.isArray(out.data.queues))", "N1"],
  ["R17 innerText after Forget (forgotten)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { var lf = document.createElement(\"p\"); lf.innerText = \"forgotten\"; nb.appendChild(lf); } });\n    if (out.ok && Array.isArray(out.data.queues))", "N1"],
  ["R18 text node after Forget (forgotten)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { nb.appendChild(document.createTextNode(\"forgotten\")); } });\n    if (out.ok && Array.isArray(out.data.queues))", "N1"],
  ["R19 append with text after Forget (forgotten)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { nb.append(\"forgotten\"); } });\n    if (out.ok && Array.isArray(out.data.queues))", "N1"],
  ["R20 title on the queue row after Forget (forgotten)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { nb.setAttribute(\"title\", \"forgotten\"); } });\n    if (out.ok && Array.isArray(out.data.queues))", "N1"],
  ["R21 aria-label property after Forget (forgotten)", "queue-login.js", "    namedNote = \"\";\n    if (out.ok && Array.isArray(out.data.queues))", "    namedNote = \"\";\n    Promise.resolve().then(function () { var nb = document.getElementById(\"queue-named\"); if (nb) { nb.ariaLabel = \"forgotten\"; } });\n    if (out.ok && Array.isArray(out.data.queues))", "N1"],
  ["F17 alert with template literal (N1)", "queue-login.js", "    if (!gone) {", "    if (gone && window.alert) window.alert(`Queue removed.`);\n    if (!gone) {", "N1"],
  ["F17 alert with template literal (N10)", "queue-login.js", "    if (!gone) {", "    if (gone && window.alert) window.alert(`Queue removed.`);\n    if (!gone) {", "N10"],
  ["F18 template sentence only at 11 queues (N11)", "queue-login.js", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 11) { var one = document.createElement(\"p\"); one.textContent = `One more queue fits.`; row.appendChild(one); }", "N11"],
  ["F18 template sentence only at 11 queues (N10)", "queue-login.js", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 11) { var one = document.createElement(\"p\"); one.textContent = `One more queue fits.`; row.appendChild(one); }", "N10"],
  ["F19 document.title template (N1)", "queue-login.js", "  function paintNamed() {\n", "  function paintNamed() {\n    document.title = `Your queues`;\n", "N1"],
  ["F19 document.title template (N10)", "queue-login.js", "  function paintNamed() {\n", "  function paintNamed() {\n    document.title = `Your queues`;\n", "N10"],
  ["F20 confirm with template literal (N1)", "queue-login.js", "  async function forgetNamed(id) {\n    if (!queuesOn() || !id || queuesState !== \"ok\" || namedPosting) return;\n", "  async function forgetNamed(id) {\n    if (!queuesOn() || !id || queuesState !== \"ok\" || namedPosting) return;\n    if (window.confirm && !window.confirm(`Forget this queue for good?`)) return;\n", "N1"],
  ["F20 confirm with template literal (N10)", "queue-login.js", "  async function forgetNamed(id) {\n    if (!queuesOn() || !id || queuesState !== \"ok\" || namedPosting) return;\n", "  async function forgetNamed(id) {\n    if (!queuesOn() || !id || queuesState !== \"ok\" || namedPosting) return;\n    if (window.confirm && !window.confirm(`Forget this queue for good?`)) return;\n", "N10"],
  ["F21 lowercase sentence only at 11 queues (N11)", "queue-login.js", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 11) { var one = document.createElement(\"p\"); one.textContent = \"one more queue fits.\"; row.appendChild(one); }", "N11"],
  ["F21 lowercase sentence only at 11 queues (N10)", "queue-login.js", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 11) { var one = document.createElement(\"p\"); one.textContent = \"one more queue fits.\"; row.appendChild(one); }", "N10"],
  ["F07 CSS ::after content string (N1)", "queue-login.js", "      \"#queue-named-sheet h2{font-size:1.05rem;margin:0 0 8px}\" +", "      \"#queue-named-sheet h2{font-size:1.05rem;margin:0 0 8px}\" +\n      \"#queue-named::after{content:\\\"Tap a queue to open it\\\";display:block}\" +", "N1"],
  ["F07 CSS ::after content string (N10)", "queue-login.js", "      \"#queue-named-sheet h2{font-size:1.05rem;margin:0 0 8px}\" +", "      \"#queue-named-sheet h2{font-size:1.05rem;margin:0 0 8px}\" +\n      \"#queue-named::after{content:\\\"Tap a queue to open it\\\";display:block}\" +", "N10"],
  ["F22 CSS ::before on chips (N1)", "queue-login.js", "      \"#queue-named-sheet h2{font-size:1.05rem;margin:0 0 8px}\" +", "      \"#queue-named-sheet h2{font-size:1.05rem;margin:0 0 8px}\" +\n      \"#queue-named [data-queue-named]::before{content:\\\"Queue: \\\"}\" +", "N1"],
  ["F22 CSS ::before on chips (N10)", "queue-login.js", "      \"#queue-named-sheet h2{font-size:1.05rem;margin:0 0 8px}\" +", "      \"#queue-named-sheet h2{font-size:1.05rem;margin:0 0 8px}\" +\n      \"#queue-named [data-queue-named]::before{content:\\\"Queue: \\\"}\" +", "N10"],
  ["F13 input type=button value (N1)", "queue-login.js", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (openQueue) { var ib = document.createElement(\"input\"); ib.type = \"button\"; ib.value = \"Done for now\"; row.appendChild(ib); }", "N1"],
  ["QM1 move asks with confirm (a listed word)", "queue-login.js", "    if (moved) { syncOpenQueue(); paintNamed(); }", "    if (moved) { if (window.confirm) window.confirm(NAME_SAVE); syncOpenQueue(); paintNamed(); }", "A7"],
  ["QM2 move alerts before it starts (a listed word)", "queue-login.js", "    var moved = false;\n    for (var i = 0; i < rows.length; i++) {", "    var moved = false;\n    if (window.alert) window.alert(NAME_HELP);\n    for (var i = 0; i < rows.length; i++) {", "A7"],
  ["QM3 move prompts (a listed word)", "queue-login.js", "    if (moved) { syncOpenQueue(); paintNamed(); }", "    if (moved) { if (window.prompt) window.prompt(NAME_HEAD); syncOpenQueue(); paintNamed(); }", "A7"],
  ["QM4 move puts a listed line on screen", "queue-login.js", "    if (moved) { syncOpenQueue(); paintNamed(); }", "    if (moved) { syncOpenQueue(); paintNamed(); var mv = document.getElementById(\"queue-named\"); if (mv) { var ml = document.createElement(\"p\"); ml.textContent = NAME_HELP; mv.appendChild(ml); } }", "A7"],
  ["QM5 move skipped", "queue-login.js", "    if (moveTried || queuesState !== \"ok\") return;\n    moveTried = true;\n", "    if (moveTried || queuesState !== \"ok\") return;\n    moveTried = true;\n    return;\n", "A7"],
  ["QM6 phone row cleared before the account save", "queue-login.js", "      var out = await queuesCall(\"POST\", { action: \"save\", name: row.name, desks: row.slugs.slice() });", "      try { AIADesks.dropPhoneQueue(row.id); } catch (e) {}\n      var out = await queuesCall(\"POST\", { action: \"save\", name: row.name, desks: row.slugs.slice() });", "A7"],
  ["P35 move ignores sign-out mid-move", "queue-login.js", "      if (!out.ok || !queuesOn()) continue;", "      if (!out.ok) continue;", "A7"],
  // G-series: each fails the source allow-list (N10) and, run as a page, the rendered pin in N12 or N1.
  ["G01 10 queues: digit-led sentence with ; (source)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"2 queues left; save wisely.\"; row.appendChild(g10); }"]], null, "N10"],
  ["G01 10 queues: digit-led sentence with ; (on screen)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"2 queues left; save wisely.\"; row.appendChild(g10); }"]], null, "N12"],
  ["G02 10 queues: capitalised sentence with ; (source)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"Two left; that is fine.\"; row.appendChild(g10); }"]], null, "N10"],
  ["G02 10 queues: capitalised sentence with ; (on screen)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"Two left; that is fine.\"; row.appendChild(g10); }"]], null, "N12"],
  ["G03 10 queues: array join of lowercase words (source)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = [\"two\", \"left\"].join(\" \"); row.appendChild(g10); }"]], null, "N10"],
  ["G03 10 queues: array join of lowercase words (on screen)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = [\"two\", \"left\"].join(\" \"); row.appendChild(g10); }"]], null, "N12"],
  ["G04 10 queues: concatenation of word pieces (source)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"two\" + \" left\"; row.appendChild(g10); }"]], null, "N10"],
  ["G04 10 queues: concatenation of word pieces (on screen)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"two\" + \" left\"; row.appendChild(g10); }"]], null, "N12"],
  ["G05 10 queues: template with ${} and colon (source)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = `Left: ${12 - acctQueues.length}`; row.appendChild(g10); }"]], null, "N10"],
  ["G05 10 queues: template with ${} and colon (on screen)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = `Left: ${12 - acctQueues.length}`; row.appendChild(g10); }"]], null, "N12"],
  ["G06 10 queues: sentence starting with @ (source)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"@ two queues left\"; row.appendChild(g10); }"]], null, "N10"],
  ["G06 10 queues: sentence starting with @ (on screen)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"@ two queues left\"; row.appendChild(g10); }"]], null, "N12"],
  ["G07 10 queues: one all-caps token (source)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"ALMOST-FULL\"; row.appendChild(g10); }"]], null, "N10"],
  ["G07 10 queues: one all-caps token (on screen)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"ALMOST-FULL\"; row.appendChild(g10); }"]], null, "N12"],
  ["G08 10 queues: helper function joins words (source)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    function gWords(a, b) { return a + \" \" + b; }\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = gWords(\"almost\", \"full\"); row.appendChild(g10); }"]], null, "N10"],
  ["G08 10 queues: helper function joins words (on screen)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    function gWords(a, b) { return a + \" \" + b; }\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = gWords(\"almost\", \"full\"); row.appendChild(g10); }"]], null, "N12"],
  ["G09 10 queues: one lowercase word (source)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"almost\"; row.appendChild(g10); }"]], null, "N10"],
  ["G09 10 queues: one lowercase word (on screen)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"almost\"; row.appendChild(g10); }"]], null, "N12"],
  ["G10 10 queues: capitalised sentence with = (source)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"Room = two more queues.\"; row.appendChild(g10); }"]], null, "N10"],
  ["G10 10 queues: capitalised sentence with = (on screen)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"Room = two more queues.\"; row.appendChild(g10); }"]], null, "N12"],
  ["G11 429 save: capitalised sentence with ; (source)", "queue-login.js", [["      var code = out.data && typeof out.data.error === \"string\" ? out.data.error : \"\";", "      if (out.status === 429) { var sl = document.createElement(\"p\"); sl.textContent = \"Slow down; try in a minute.\"; var shw = document.getElementById(\"queue-named-sheet\"); if (shw) shw.appendChild(sl); return; }\n      var code = out.data && typeof out.data.error === \"string\" ? out.data.error : \"\";"]], null, "N10"],
  ["G11 429 save: capitalised sentence with ; (on screen)", "queue-login.js", [["      var code = out.data && typeof out.data.error === \"string\" ? out.data.error : \"\";", "      if (out.status === 429) { var sl = document.createElement(\"p\"); sl.textContent = \"Slow down; try in a minute.\"; var shw = document.getElementById(\"queue-named-sheet\"); if (shw) shw.appendChild(sl); return; }\n      var code = out.data && typeof out.data.error === \"string\" ? out.data.error : \"\";"]], null, "N12"],
  ["G12 offline event: banner sentence with ; (source)", "queue-login.js", [["    if (window && typeof window.addEventListener === \"function\") window.addEventListener(\"focus\", onHideOrShow);", "    if (window && typeof window.addEventListener === \"function\") window.addEventListener(\"focus\", onHideOrShow);\n    if (window && typeof window.addEventListener === \"function\") window.addEventListener(\"offline\", function () { var bo = document.getElementById(\"banner\"); if (bo) bo.textContent = \"Offline; nothing saves.\"; });"]], null, "N10"],
  ["G12 offline event: banner sentence with ; (on screen)", "queue-login.js", [["    if (window && typeof window.addEventListener === \"function\") window.addEventListener(\"focus\", onHideOrShow);", "    if (window && typeof window.addEventListener === \"function\") window.addEventListener(\"focus\", onHideOrShow);\n    if (window && typeof window.addEventListener === \"function\") window.addEventListener(\"offline\", function () { var bo = document.getElementById(\"banner\"); if (bo) bo.textContent = \"Offline; nothing saves.\"; });"]], null, "N12"],
  ["G13 aria-description with ; (source)", "queue-login.js", [["      var chip = namedButton(\"data-queue-named\", q.id, sayKey(\"{}\", [q.name]));", "      var chip = namedButton(\"data-queue-named\", q.id, sayKey(\"{}\", [q.name]));\n      chip.setAttribute(\"aria-description\", \"Opens; the desks\");"]], null, "N10"],
  ["G13 aria-description with ; (on screen)", "queue-login.js", [["      var chip = namedButton(\"data-queue-named\", q.id, sayKey(\"{}\", [q.name]));", "      var chip = namedButton(\"data-queue-named\", q.id, sayKey(\"{}\", [q.name]));\n      chip.setAttribute(\"aria-description\", \"Opens; the desks\");"]], null, "N1"],
  ["G14 setAttribute title one lowercase word (source)", "queue-login.js", [["      var chip = namedButton(\"data-queue-named\", q.id, sayKey(\"{}\", [q.name]));", "      var chip = namedButton(\"data-queue-named\", q.id, sayKey(\"{}\", [q.name]));\n      chip.setAttribute(\"title\", \"open\");"]], null, "N10"],
  ["G14 setAttribute title one lowercase word (on screen)", "queue-login.js", [["      var chip = namedButton(\"data-queue-named\", q.id, sayKey(\"{}\", [q.name]));", "      var chip = namedButton(\"data-queue-named\", q.id, sayKey(\"{}\", [q.name]));\n      chip.setAttribute(\"title\", \"open\");"]], null, "N1"],
  ["G15 setAttribute placeholder lowercase (source)", "queue-login.js", [["    say(input, NAME_HINT, null, \"placeholder\");", "    input.setAttribute(\"placeholder\", \"e.g. front desk\");"]], null, "N10"],
  ["G15 setAttribute placeholder lowercase (on screen)", "queue-login.js", [["    say(input, NAME_HINT, null, \"placeholder\");", "    input.setAttribute(\"placeholder\", \"e.g. front desk\");"]], null, "N1"],
  ["G16 name field prefilled with ; sentence (source)", "queue-login.js", [["    say(input, NAME_HINT, null, \"placeholder\");", "    say(input, NAME_HINT, null, \"placeholder\");\n    input.value = \"Front desk; for example\";"]], null, "N10"],
  ["G16 name field prefilled with ; sentence (on screen)", "queue-login.js", [["    say(input, NAME_HINT, null, \"placeholder\");", "    say(input, NAME_HINT, null, \"placeholder\");\n    input.value = \"Front desk; for example\";"]], null, "N1"],
  ["G17 CSS content attr() from data attribute (source)", "queue-login.js", [["      \"#queue-named-sheet h2{font-size:1.05rem;margin:0 0 8px}\" +", "      \"#queue-named-sheet h2{font-size:1.05rem;margin:0 0 8px}\" +\n      \"#queue-named [data-queue-named]::after{content:attr(data-tip)}\" +"], ["      var chip = namedButton(\"data-queue-named\", q.id, sayKey(\"{}\", [q.name]));", "      var chip = namedButton(\"data-queue-named\", q.id, sayKey(\"{}\", [q.name]));\n      chip.setAttribute(\"data-tip\", \"Open; tap it\");"]], null, "N10"],
  ["G17 CSS content attr() from data attribute (on screen)", "queue-login.js", [["      \"#queue-named-sheet h2{font-size:1.05rem;margin:0 0 8px}\" +", "      \"#queue-named-sheet h2{font-size:1.05rem;margin:0 0 8px}\" +\n      \"#queue-named [data-queue-named]::after{content:attr(data-tip)}\" +"], ["      var chip = namedButton(\"data-queue-named\", q.id, sayKey(\"{}\", [q.name]));", "      var chip = namedButton(\"data-queue-named\", q.id, sayKey(\"{}\", [q.name]));\n      chip.setAttribute(\"data-tip\", \"Open; tap it\");"]], null, "N1"],
  ["G25 10 queues: capitalised sentence with braces, no colon (source)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"{n} left, room for two\"; row.appendChild(g10); }"]], null, "N10"],
  ["G25 10 queues: capitalised sentence with braces, no colon (on screen)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 10) { var g10 = document.createElement(\"p\"); g10.textContent = \"{n} left, room for two\"; row.appendChild(g10); }"]], null, "N12"],
  // H-series: each fails the state sweep (S1).
  ["H01 5 queues: allow-listed tokens joined (state sweep)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 5) { var h5 = document.createElement(\"p\"); h5.textContent = [\"you\", \"drop\", \"card\"].join(\" \"); row.appendChild(h5); }"]], null, "S1"],
  ["H02 5 queues: regex literal source (state sweep)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 5) { var h5 = document.createElement(\"p\"); h5.textContent = /two left/.source; row.appendChild(h5); }"]], null, "S1"],
  ["H03 5 queues: object key (state sweep)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 5) { var h5 = document.createElement(\"p\"); h5.textContent = Object.keys({ twoLeft: 1 })[0]; row.appendChild(h5); }"]], null, "S1"],
  ["H04 5 queues: function name (state sweep)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 5) { var h5 = document.createElement(\"p\"); h5.textContent = (function almostFull() {}).name; row.appendChild(h5); }"]], null, "S1"],
  ["H05 5 queues: String.fromCharCode (state sweep)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 5) { var h5 = document.createElement(\"p\"); h5.textContent = String.fromCharCode(116, 119, 111, 32, 108, 101, 102, 116); row.appendChild(h5); }"]], null, "S1"],
  ["H06 5 queues: words from a comment via Function.toString (state sweep)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 5) { var h5 = document.createElement(\"p\"); h5.textContent = (function () { /* two left */ }).toString().replace(/^[^*]*\\*\\s*|\\s*\\*[^*]*$/g, \"\"); row.appendChild(h5); }"]], null, "S1"],
  ["H07 5 queues: single allow-listed token word (state sweep)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 5) { var h5 = document.createElement(\"p\"); h5.textContent = \"waiting\"; row.appendChild(h5); }"]], null, "S1"],
  ["H08 5 queues: kebab allow-listed token (state sweep)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 5) { var h5 = document.createElement(\"p\"); h5.textContent = \"walk-in\"; row.appendChild(h5); }"]], null, "S1"],
  ["H19 forget 503: regex source line (state sweep)", "queue-login.js", [["    if (!gone) {", "    if (!gone && out.status === 503) { namedNote = /down for a bit/.source; paintNamed(); return; }\n    if (!gone) {"]], null, "S1"],
  ["H20 load timeout (AbortError): fromCharCode banner (state sweep)", "queue-login.js", [["    } catch (e) {\n      return { ok: false, status: 0, data: null };", "    } catch (e) {\n      if (e && e.name === String.fromCharCode(65,98,111,114,116,69,114,114,111,114)) { var hb = document.createElement(\"p\"); hb.textContent = String.fromCharCode(116,111,111,32,115,108,111,119); document.body.appendChild(hb); }\n      return { ok: false, status: 0, data: null };"]], null, "S1"],
  ["H21 storage event (second tab): object-key banner (state sweep)", "queue-login.js", [["    if (window && typeof window.addEventListener === \"function\") window.addEventListener(\"focus\", onHideOrShow);", "    if (window && typeof window.addEventListener === \"function\") window.addEventListener(\"focus\", onHideOrShow);\n    if (window && typeof window.addEventListener === \"function\") window.addEventListener(String.fromCharCode(115,116,111,114,97,103,101), function () { var hb = document.createElement(\"p\"); hb.textContent = Object.keys({ changedElsewhere: 1 })[0]; document.body.appendChild(hb); });"]], null, "S1"],
  ["H22 hashchange event: regex banner (state sweep)", "queue-login.js", [["    if (window && typeof window.addEventListener === \"function\") window.addEventListener(\"focus\", onHideOrShow);", "    if (window && typeof window.addEventListener === \"function\") window.addEventListener(\"focus\", onHideOrShow);\n    if (window && typeof window.addEventListener === \"function\") window.addEventListener(String.fromCharCode(104,97,115,104,99,104,97,110,103,101), function () { var hb = document.createElement(\"p\"); hb.textContent = /link changed/.source; document.body.appendChild(hb); });"]], null, "S1"],
  ["H23 visibilitychange (N12 fires it): regex banner (state sweep)", "queue-login.js", [["    if (window && typeof window.addEventListener === \"function\") window.addEventListener(\"focus\", onHideOrShow);", "    if (window && typeof window.addEventListener === \"function\") window.addEventListener(\"focus\", onHideOrShow);\n    if (document && document.addEventListener) document.addEventListener(String.fromCharCode(118,105,115,105,98,105,108,105,116,121,99,104,97,110,103,101), function () { var hb = document.createElement(\"p\"); hb.textContent = /welcome back/.source; document.body.appendChild(hb); });"]], null, "S1"],
  ["H24 open queue: regex source (control, reached) (state sweep)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (openQueue) { var hx = document.createElement(\"p\"); hx.textContent = /two left/.source; row.appendChild(hx); }"]], null, "S1"],
  ["H25 5 queues: approved strings recombined (state sweep)", "queue-login.js", [["    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));", "    if (openQueue) row.appendChild(namedButton(\"data-queue-forget\", openQueue.id, NAME_FORGET));\n    if (acctQueues && acctQueues.length === 5) { var h5 = document.createElement(\"p\"); h5.textContent = NAME_SAVE + \" \" + NAME_FORGET; row.appendChild(h5); }"]], null, "S1"]
];

function nqHideSamples() {
  const bad = [];
  function want(map, part) {
    const why = nqHideReasonFromDecls(map);
    if (why.indexOf(part) < 0) bad.push(JSON.stringify(map) + " -> " + why);
  }
  function keep(map) { if (nqHideReasonFromDecls(map)) bad.push("false hide " + JSON.stringify(map)); }
  want({ opacity: ".0" }, "opacity");
  want({ opacity: "-1" }, "opacity");
  want({ opacity: "-0" }, "opacity");
  want({ opacity: "0.001" }, "opacity");
  want({ opacity: "0%" }, "opacity");
  want({ opacity: "1e-7" }, "opacity");
  want({ opacity: "0.0000001" }, "opacity");
  want({ opacity: "0e0" }, "opacity");
  want({ opacity: "calc(0)" }, "opacity");
  want({ scale: "0" }, "scale");
  want({ scale: "0 1" }, "scale");
  want({ zoom: ".01" }, "zoom");
  want({ "-webkit-text-fill-color": "#0000" }, "webkit-text-fill-color");
  want({ translate: "-9999px" }, "translate");
  want({ "margin-left": "-9999px" }, "off-screen");
  want({ "margin-top": "-9999px" }, "off-screen");
  want({ transform: "matrix(0,0,0,0,0,0)" }, "transform");
  want({ "font-size": "0.01px" }, "font-size");
  want({ "font-size": "calc(0)" }, "font-size");
  want({ filter: "opacity(.0)" }, "filter");
  want({ filter: "opacity(0)" }, "filter");
  want({ color: "#0000" }, "color");
  want({ color: "#00000000" }, "color");
  want({ color: "rgba(0, 0, 0, 0)" }, "color");
  want({ color: "hsla(0, 0%, 0%, 0)" }, "color");
  want({ color: "rgb(0 0 0 / 0)" }, "color");
  want({ color: "hsl(0 0% 0% / 0)" }, "color");
  want({ color: "transparent" }, "color");
  want({ "font-size": "0" }, "font-size");
  want({ "font-size": "0px" }, "font-size");
  want({ "font-size": "0em" }, "font-size");
  want({ "font-size": "0rem" }, "font-size");
  want({ "font-size": "0%" }, "font-size");
  want({ height: "0", overflow: "hidden" }, "box");
  want({ width: "0px", "overflow-y": "clip" }, "box");
  want({ "max-height": "0", overflow: "hidden" }, "box");
  want({ "max-width": "0%", "overflow-x": "clip" }, "box");
  want({ "content-visibility": "hidden" }, "content-visibility");
  want({ visibility: "collapse" }, "visibility");
  want({ display: "none" }, "display");
  want({ transform: "scale(.0)" }, "transform");
  want({ transform: "scaleX(0)" }, "transform");
  want({ transform: "scaleY(0)" }, "transform");
  want({ transform: "translateX(-9999px)" }, "transform");
  want({ left: "-9999px" }, "off-screen");
  want({ top: "-9999px" }, "off-screen");
  want({ "text-indent": "-9999px" }, "off-screen");
  want({ "clip-path": "circle(0)" }, "clip");
  want({ "clip-path": "circle(.0)" }, "clip");
  want({ "clip-path": "inset(100%)" }, "clip");
  keep({ opacity: "1" });
  keep({ opacity: "1e0" });
  keep({ scale: "1" });
  keep({ zoom: "1" });
  keep({ transform: "matrix(1,0,0,1,0,0)" });
  keep({ opacity: "0.5" });
  keep({ color: "#fff" });
  keep({ color: "#0d6b6b" });
  keep({ color: "inherit" });
  keep({ color: "var(--muted,#5c6b73)" });
  keep({ "font-size": "13px" });
  keep({ "font-size": "1.05rem" });
  keep({ width: "100%" });
  keep({ height: "0" });
  keep({ display: "flex" });
  keep({ transform: "scale(1)" });
  keep({ "content-visibility": "auto" });
  return bad;
}
async function namedQueues() {
  const hideBad = nqHideSamples();
  if (hideBad.length) fail("css hide parser " + hideBad.slice(0, 4).join("; "));
  else ok("css hide parser reads opacity, color, size, clip, and off-screen values");
  const srcs = { "desk-switch.js": read("desk-switch.js"), "queue-login.js": read("queue-login.js") };
  const live = await nqGroups(srcs);
  const groups = NQ_GROUPS;
  groups.forEach(function (g) {
    if (live[g] && live[g].length) live[g].forEach(function (m) { fail("named " + g + " " + m); });
    else ok("named " + g + " passes");
  });
  Object.keys(live).forEach(function (g) { if (groups.indexOf(g) < 0) fail("named unknown group " + g); });
  if (nqSweepLast) {
    const tb = nqStateTable(nqSweepLast);
    ok("state coverage " + tb.total + " states, " + tb.distinct + " distinct screens, " + NQ_LISTENERS.length + " pinned listeners + " + NQ_FIRE_EXTRA.length + " more events fired");
    tb.lines.forEach(function (l) { ok("state coverage " + l); });
  } else fail("state coverage: the sweep did not run");
  // row[2] is one anchor (row[3] its replacement) or a list of [anchor, replacement] edits made in order.
  function apply(row) {
    const orig = srcs[row[1]];
    const edits = Array.isArray(row[2]) ? row[2] : [[row[2], row[3]]];
    let text = orig;
    for (const e of edits) {
      if (text.indexOf(e[0]) < 0) return { err: "ANCHOR GONE" };
      if (text.indexOf(e[0]) !== text.lastIndexOf(e[0])) return { err: "ANCHOR NOT UNIQUE" };
      text = text.replace(e[0], function () { return e[1]; });
    }
    if (text === orig) return { err: "NO-OP" };
    const next = Object.assign({}, srcs);
    next[row[1]] = text;
    return { srcs: next };
  }
  // A drop that makes the same edit as a mutant reuses that run's group results (same source, same run).
  const seenRuns = new Map();
  // When the source-only part of N10 already fails, that is N10's result for this edit (no page run).
  // A drop that names another group still runs every page.
  // A mutant runs the groups in order and stops at the first that fails (caught or not is all it needs);
  // a drop runs only the group it names. Results for the same edit are shared.
  async function groupsFor(m, want) {
    if (!want || want === "N10") {
      const sf = nqSourceFaults(m.srcs);
      if (sf.length) return { N10: sf };
    }
    const key = JSON.stringify([m.srcs["desk-switch.js"], m.srcs["queue-login.js"]]);
    if (!seenRuns.has(key)) seenRuns.set(key, { G: {}, ran: new Set() });
    const e = seenRuns.get(key);
    const merge = function (g) { Object.keys(g).forEach(function (k) { e.G[k] = g[k]; }); g.__ran.forEach(function (k) { e.ran.add(k); }); };
    if (want) { if (!e.ran.has(want)) merge(await nqGroups(m.srcs, { only: [want] })); }
    else if (!Object.keys(e.G).some(function (k) { return e.G[k].length; })) merge(await nqGroups(m.srcs, { stop: true }));
    return e.G;
  }
  if (NQ_NO_MUTANTS) {
    ok("named mutants and drops skipped (--no-mutants)");
    return;
  }
  let killed = 0;
  for (const row of NQ_MUTANTS) {
    const m = apply(row);
    if (m.err) { fail("named mutant " + row[0] + " " + m.err); continue; }
    const g = await groupsFor(m);
    const hit = groups.filter(function (k) { return g[k] && g[k].length; });
    if (hit.length) { killed += 1; ok("named caught " + row[0] + " by " + hit.join("+") + " (" + g[hit[0]][0] + ")"); }
    else fail("named SURVIVED " + row[0]);
  }
  if (killed === NQ_MUTANTS.length) ok("named mutants " + killed + "/" + NQ_MUTANTS.length + " caught");
  else fail("named mutants " + killed + "/" + NQ_MUTANTS.length + " caught");
  let dropped = 0;
  for (const row of NQ_DROPS) {
    const m = apply(row);
    if (m.err) { fail("named drop " + row[0] + " " + m.err); continue; }
    const g = await groupsFor(m, row[4]);
    if (g[row[4]] && g[row[4]].length) { dropped += 1; ok("named drop " + row[0] + " fails " + row[4] + " (" + g[row[4]][0] + ")"); }
    else fail("named drop " + row[0] + " did not fail " + row[4]);
  }
  if (dropped === NQ_DROPS.length) ok("named drops " + dropped + "/" + NQ_DROPS.length + " fail their group");
  else fail("named drops " + dropped + "/" + NQ_DROPS.length + " fail their group");
}

behaviors().catch(function (e) {
  fail("behavior crash " + (e && e.stack || e));
}).then(namedQueues).catch(function (e) {
  fail("named queues crash " + (e && e.stack || e));
}).then(finish);
