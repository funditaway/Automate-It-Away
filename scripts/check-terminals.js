#!/usr/bin/env node
require("./_env-guard");
// Human desks and project desks under terminals, on the account.
// Password session only. No new API function, no new store, no env, no spend.
// Stop and Kill stay human. A killed job is never un-killed by this slice.
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const store = path.join(os.tmpdir(), "aia-terminals-" + Date.now() + "-" + process.pid + ".json");
process.env.AIA_STORE_PATH = store;
Object.keys(process.env).forEach(function (k) {
  if (/BLOB|VERCEL|XAI|GROK|OPENAI|ANTHROPIC/.test(k)) delete process.env[k];
});
delete global.__aia;
delete global.__aiaHydrate;

let failed = 0;
function fail(msg) { failed += 1; console.error("FAIL " + msg); }
function pass(msg) { console.log("ok  " + msg); }
function check(cond, msg) { if (cond) pass(msg); else fail(msg); }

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

async function call(handler, method, headers, body, query, url) {
  const res = mockRes();
  const q = query || {};
  const qs = Object.keys(q).map((k) => k + "=" + encodeURIComponent(q[k])).join("&");
  try {
    await handler({
      method: method,
      headers: headers || {},
      body: body === undefined ? {} : body,
      query: q,
      url: (url || "/api/auth") + (qs ? "?" + qs : "")
    }, res);
  } catch (e) {
    res.threw = String((e && e.message) || e);
  }
  return res;
}

function read(rel) { return fs.readFileSync(path.join(root, rel), "utf8"); }

// A small document that actually builds elements. textContent stays text.
// innerHTML, outerHTML, and insertAdjacentHTML parse tags, so a markup sink
// shows up as img / svg / script children. HTML comments are not elements.
const VOID_TAGS = { img: 1, input: 1, br: 1, meta: 1, link: 1, path: 1, source: 1, hr: 1, area: 1, base: 1, col: 1, embed: 1, wbr: 1 };

function walk(el, fn) {
  if (!el) return;
  fn(el);
  (el.children || []).forEach(function (child) { walk(child, fn); });
}

function matchSimple(el, part) {
  let rest = part;
  if (rest.charAt(0) === "#") {
    const cut = rest.search(/[\[.]/);
    const id = cut < 0 ? rest.slice(1) : rest.slice(1, cut);
    if ((el.id || el.getAttribute("id")) !== id) return false;
    rest = cut < 0 ? "" : rest.slice(cut);
  }
  if (!rest) return true;
  if (rest.charAt(0) === ".") {
    const cls = rest.slice(1);
    return new RegExp("(^|\\s)" + cls + "(\\s|$)").test(el.className || "");
  }
  const br = rest.indexOf("[");
  const tag = (br < 0 ? rest : rest.slice(0, br)).toUpperCase();
  if (tag && el.tagName !== tag) return false;
  if (br < 0) return true;
  const attr = rest.slice(br).match(/^\[\s*([^\s=~\]]+)\s*=\s*["']?([^"'\]]*)["']?\s*\]$/);
  if (!attr) return false;
  return el.getAttribute(attr[1]) === attr[2];
}

function makeDocument() {
  const byId = Object.create(null);
  const sinks = [];
  function register(el) {
    const id = el.id || (el.getAttribute && el.getAttribute("id"));
    if (id) byId[id] = el;
  }
  function applyAttrs(el, raw) {
    const re = /([:@\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let found;
    while ((found = re.exec(raw))) {
      const key = found[1].toLowerCase();
      const val = found[2] != null ? found[2] : found[3] != null ? found[3] : found[4] != null ? found[4] : "";
      el.setAttribute(key, val);
      if (key === "id") el.id = val;
      if (key === "class") el.className = val;
      if (key === "hidden") el.hidden = true;
      if (key === "href") el.href = val;
      if (key === "src") el.src = val;
    }
  }
  function parseInto(parent, html) {
    const root = make("div");
    const stack = [root];
    const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:-]*)([^>]*?)(\/?)>|([^<]+)/g;
    let found;
    while ((found = re.exec(String(html)))) {
      if (found[0].indexOf("<!--") === 0) continue;
      if (found[5] != null) {
        const cur = stack[stack.length - 1];
        if (found[5]) cur._text += found[5];
        continue;
      }
      const closing = found[1] === "/";
      const tag = found[2].toLowerCase();
      if (closing) {
        for (let i = stack.length - 1; i >= 1; i--) {
          const top = stack.pop();
          if (top.tagName === tag.toUpperCase()) break;
        }
        continue;
      }
      const el = make(tag);
      applyAttrs(el, found[3] || "");
      stack[stack.length - 1].appendChild(el);
      const self = found[4] === "/" || VOID_TAGS[tag];
      if (!self) stack.push(el);
    }
    while (root.firstChild) parent.appendChild(root.firstChild);
  }
  function make(tag) {
    const el = {
      tagName: String(tag || "div").toUpperCase(),
      children: [],
      attrs: Object.create(null),
      parent: null,
      id: "",
      className: "",
      hidden: false,
      href: "",
      src: "",
      value: "",
      _text: "",
      listeners: Object.create(null),
      style: {},
      classList: null
    };
    el.classList = {
      toggle: function (cls, on) {
        const parts = String(el.className || "").split(/\s+/).filter(Boolean);
        const has = parts.indexOf(cls) >= 0;
        const want = on === undefined ? !has : !!on;
        const next = parts.filter(function (c) { return c !== cls; });
        if (want) next.push(cls);
        el.className = next.join(" ");
        el.attrs.class = el.className;
      },
      add: function (cls) { el.classList.toggle(cls, true); },
      remove: function (cls) { el.classList.toggle(cls, false); },
      contains: function (cls) { return String(el.className || "").split(/\s+/).indexOf(cls) >= 0; }
    };
    el.setAttribute = function (key, val) {
      const k = String(key).toLowerCase();
      el.attrs[k] = String(val);
      if (k === "id") { el.id = String(val); byId[el.id] = el; }
      if (k === "class") el.className = String(val);
      if (k === "href") el.href = String(val);
      if (k === "src") el.src = String(val);
      if (k === "hidden") el.hidden = true;
    };
    el.getAttribute = function (key) {
      const k = String(key).toLowerCase();
      return Object.prototype.hasOwnProperty.call(el.attrs, k) ? el.attrs[k] : null;
    };
    el.appendChild = function (child) {
      if (!child) return child;
      if (child.parent) child.parent.removeChild(child);
      child.parent = el;
      el.children.push(child);
      if (child.id) byId[child.id] = child;
      return child;
    };
    el.removeChild = function (child) {
      const i = el.children.indexOf(child);
      if (i >= 0) el.children.splice(i, 1);
      if (child) child.parent = null;
      return child;
    };
    el.addEventListener = function (type, fn) {
      el.listeners[type] = el.listeners[type] || [];
      el.listeners[type].push(fn);
    };
    el.removeEventListener = function () {};
    el.click = function () {
      (el.listeners.click || []).forEach(function (fn) { fn.call(el, { type: "click", target: el, preventDefault: function () {} }); });
    };
    el.focus = function () {};
    el.querySelectorAll = function (sel) { return queryAll(el, sel); };
    el.querySelector = function (sel) { return queryAll(el, sel)[0] || null; };
    Object.defineProperty(el, "textContent", {
      get: function () { return el._text; },
      set: function (val) { el._text = val == null ? "" : String(val); el.children = []; }
    });
    Object.defineProperty(el, "innerHTML", {
      get: function () { return ""; },
      set: function (val) {
        sinks.push({ how: "innerHTML", html: String(val) });
        el.children = [];
        el._text = "";
        parseInto(el, val);
      }
    });
    Object.defineProperty(el, "outerHTML", {
      get: function () { return ""; },
      set: function (val) {
        sinks.push({ how: "outerHTML", html: String(val) });
        el.children = [];
        el._text = "";
        parseInto(el, val);
      }
    });
    el.insertAdjacentHTML = function (where, val) {
      sinks.push({ how: "insertAdjacentHTML", html: String(val) });
      parseInto(where === "afterbegin" ? el : el, val);
    };
    Object.defineProperty(el, "firstChild", { get: function () { return el.children[0] || null; } });
    return el;
  }
  function queryAll(rootEl, sel) {
    const parts = String(sel || "").trim().split(/\s+/).filter(Boolean);
    let nodes = [rootEl];
    parts.forEach(function (part) {
      const next = [];
      nodes.forEach(function (node) {
        walk(node, function (el) {
          if (el !== node && matchSimple(el, part)) next.push(el);
        });
      });
      nodes = next;
    });
    return nodes;
  }
  const doc = {
    byId: byId,
    sinks: sinks,
    make: make,
    nodeType: 9,
    readyState: "complete",
    documentElement: null,
    head: null,
    body: null,
    createElement: make,
    getElementById: function (id) { return byId[id] || null; },
    addEventListener: function () {},
    querySelectorAll: function (sel) { return queryAll(doc.body || make("body"), sel); },
    querySelector: function (sel) { return (doc.querySelectorAll(sel) || [])[0] || null; }
  };
  doc.documentElement = make("html");
  doc.head = make("head");
  doc.body = make("body");
  return { doc: doc, parseInto: parseInto, make: make };
}

function documentFromHTML(html) {
  const built = makeDocument();
  const holder = built.make("div");
  built.parseInto(holder, html);
  function take(tag) {
    let found = null;
    walk(holder, function (el) { if (!found && el.tagName === tag) found = el; });
    return found;
  }
  const body = take("BODY");
  const head = take("HEAD");
  if (head) built.doc.head = head;
  if (body) built.doc.body = body;
  walk(built.doc.head, function (el) { if (el.id) built.doc.byId[el.id] = el; });
  walk(built.doc.body, function (el) { if (el.id) built.doc.byId[el.id] = el; });
  return built.doc;
}

function visibleText(el) {
  if (!el) return "";
  let text = el._text || "";
  (el.children || []).forEach(function (child) { text += visibleText(child); });
  return text;
}

function badMarkup(el) {
  const hits = [];
  walk(el, function (node) {
    if (node !== el && /^(IMG|SVG|SCRIPT)$/.test(node.tagName)) hits.push(node.tagName);
  });
  return hits;
}

function findTagText(rootEl, tag, text) {
  let found = null;
  walk(rootEl, function (el) {
    if (!found && el.tagName === tag && el.textContent === text) found = el;
  });
  return found;
}

function runScript(src, doc, extras) {
  const sandbox = {
    console: console,
    Promise: Promise,
    Array: Array,
    Object: Object,
    String: String,
    Number: Number,
    Boolean: Boolean,
    JSON: JSON,
    Error: Error,
    RegExp: RegExp,
    Math: Math,
    Date: Date,
    isFinite: isFinite,
    parseInt: parseInt,
    parseFloat: parseFloat,
    encodeURIComponent: encodeURIComponent,
    decodeURIComponent: decodeURIComponent,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    document: doc,
    localStorage: extras.localStorage,
    fetch: extras.fetch,
    location: extras.location,
    navigator: { userAgent: "aia-check" }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.parent = sandbox;
  sandbox.self = sandbox;
  sandbox.addEventListener = function () {};
  sandbox.removeEventListener = function () {};
  vm.runInNewContext(src, sandbox, { filename: extras.filename || "page.js" });
  return sandbox;
}

function memoryStorage(seed) {
  const mem = Object.assign(Object.create(null), seed || {});
  return {
    getItem: function (key) { return Object.prototype.hasOwnProperty.call(mem, key) ? mem[key] : null; },
    setItem: function (key, val) { mem[key] = String(val); },
    removeItem: function (key) { delete mem[key]; }
  };
}

async function settle() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise(function (resolve) { setImmediate(resolve); });
}

function harnessChecks(page, moreHtml, vercelText, navSrc) {
  const doc = documentFromHTML(page);
  const scripts = [];
  walk(doc.body, function (el) { if (el.tagName === "SCRIPT" && el.getAttribute("src")) scripts.push(el.getAttribute("src")); });
  walk(doc.head, function (el) { if (el.tagName === "SCRIPT" && el.getAttribute("src")) scripts.push(el.getAttribute("src")); });
  check(scripts.some(function (src) { return /(^|\/)desk-nav\.js$/.test(src); }), "H1 terminals.html loads desk-nav.js (" + scripts.join(", ") + ")");
  const bottom = doc.getElementById("desk-nav");
  const tabs = bottom ? (bottom.children || []).filter(function (el) { return el.tagName === "A" && el.getAttribute("data-tab"); }) : [];
  const tabIds = tabs.map(function (el) { return el.getAttribute("data-tab"); });
  check(tabIds.join(",") === "queue,drop,create,history,more", "H2 bottom nav is Queue Drop Create History More (" + tabIds.join(",") + ")");

  const navDoc = documentFromHTML(page);
  runScript(navSrc, navDoc, {
    filename: "desk-nav.js",
    localStorage: memoryStorage({}),
    fetch: function () { return Promise.reject(new Error("desk-nav must not fetch")); },
    location: { pathname: "/terminals", search: "", hash: "" }
  });
  const moreTab = navDoc.querySelectorAll("#desk-nav [data-tab=more]")[0];
  const queueTab = navDoc.querySelectorAll("#desk-nav [data-tab=queue]")[0];
  check(!!moreTab && moreTab.classList.contains("on"), "H3 /terminals lights the More tab");
  check(!queueTab || !queueTab.classList.contains("on"), "H3 /terminals does not light Queue");

  const moreDoc = documentFromHTML(moreHtml);
  let tile = null;
  walk(moreDoc.body, function (el) {
    if (tile || el.tagName !== "A") return;
    const text = visibleText(el);
    if (text.indexOf("Terminals") >= 0 && text.indexOf("People and projects, each with a desk for tasks and jobs.") >= 0) tile = el;
  });
  check(!!tile && tile.getAttribute("href") === "/terminals", "H4 More tile href is /terminals (" + (tile && tile.getAttribute("href")) + ")");

  let vercel;
  try { vercel = JSON.parse(vercelText); } catch (e) { vercel = null; }
  const rewrite = vercel && (vercel.rewrites || []).find(function (row) { return row && row.source === "/terminals"; });
  check(!!rewrite && rewrite.destination === "/terminals.html", "H5 /terminals rewrites to /terminals.html (" + (rewrite && rewrite.destination) + ")");
}

async function pageBehavior(pageSrc, uiSrc) {
  const IMG = "<img src=x onerror=alert(1)>";
  const SVG = "<svg onload=alert(1)>";
  const needsJob = {
    id: "job_need", status: "waiting", decide: true, kind: "task", title: "Call the school",
    needs: [{ id: "yes" }, { id: "stop" }, { id: "kill" }]
  };
  const runningJob = { id: "job_run", status: "out", kind: "note", title: "Going" };

  function boot(storage, youRole, jobs) {
    const doc = documentFromHTML(pageSrc);
    const posts = [];
    const fetch = function (url, opts) {
      const method = (opts && opts.method) || "GET";
      const rec = { url: String(url), method: method, body: opts && opts.body };
      if (method !== "GET") posts.push(rec);
      let body;
      if (String(url).indexOf("/api/jobs") >= 0) {
        body = { ok: true, jobs: jobs || [], you: { role: youRole, kind: youRole } };
      } else if (method === "GET") {
        body = {
          ok: true,
          master: { name: "Ada Home" },
          terminals: [{
            id: "t_ui",
            name: IMG,
            queues: [],
            humans: [{ id: "h_ui", name: SVG, desk: "ada" }],
            projects: []
          }],
          desks: [{ slug: "ada", name: "Ada" }],
          queues: []
        };
      } else {
        body = { ok: true, terminals: [], desks: [], queues: [] };
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: function () { return Promise.resolve(body); }
      });
    };
    const box = runScript(uiSrc, doc, {
      filename: "terminals.js",
      localStorage: storage,
      fetch: fetch,
      location: { pathname: "/terminals", search: "", hash: "" }
    });
    return { doc: doc, posts: posts, box: box };
  }

  const signedOut = boot(memoryStorage({}), "owner", [needsJob]);
  await settle();
  const leaked = visibleText(signedOut.doc.getElementById("terminal-list"));
  check(signedOut.doc.getElementById("signed-out").hidden === false, "U5 signed out shows Sign in");
  check(signedOut.doc.getElementById("home").hidden === true, "U5 signed out hides terminals");
  check(leaked.indexOf(IMG) < 0, "U5 signed out does not paint terminals");
  check(signedOut.posts.length === 0, "U5 signed out sends nothing");

  const deniedStore = memoryStorage({ aia_session: "tok-denied" });
  const deniedDoc = documentFromHTML(pageSrc);
  const deniedPosts = [];
  runScript(uiSrc, deniedDoc, {
    filename: "terminals.js",
    localStorage: deniedStore,
    fetch: function (url, opts) {
      if (((opts && opts.method) || "GET") !== "GET") deniedPosts.push(url);
      return Promise.resolve({
        ok: false,
        status: 403,
        json: function () { return Promise.resolve({ ok: false, error: "Sign in to open terminals." }); }
      });
    },
    location: { pathname: "/terminals", search: "", hash: "" }
  });
  await settle();
  check(deniedDoc.getElementById("signed-out").hidden === false && deniedDoc.getElementById("home").hidden === true, "U5 a refused sign-in shows Sign in and hides terminals");

  async function openDesk(role) {
    const live = boot(memoryStorage({ aia_session: "tok-live" }), role, role === "owner" ? [needsJob, runningJob] : [needsJob, runningJob]);
    await settle();
    const openTerminal = findTagText(live.doc.getElementById("terminal-list"), "BUTTON", "Open");
    check(!!openTerminal, "terminal Open button is painted for " + role);
    if (openTerminal) openTerminal.click();
    const title = live.doc.getElementById("one-name");
    check(title && title.textContent === IMG && badMarkup(title).length === 0, "U2 terminal name is plain text (" + badMarkup(title).join(",") + ")");
    check(live.doc.sinks.every(function (s) { return !/<\s*(img|svg|script)\b/i.test(s.html); }), "U2 no markup sink while painting the terminal");
    const openDeskBtn = findTagText(live.doc.getElementById("human-list"), "BUTTON", "Open");
    check(!!openDeskBtn, "desk Open button is painted for " + role);
    if (openDeskBtn) openDeskBtn.click();
    await settle();
    const deskTitle = live.doc.getElementById("desk-name");
    const linkHeads = [];
    walk(live.doc.getElementById("human-list"), function (el) { if (el.tagName === "H2") linkHeads.push(el); });
    check(linkHeads.length === 1 && linkHeads[0].textContent === SVG && badMarkup(linkHeads[0]).length === 0, "U3 desk link name is plain text");
    check(deskTitle && deskTitle.textContent === SVG && badMarkup(deskTitle).length === 0, "U3 open desk name is plain text");
    return live;
  }

  const owner = await openDesk("owner");
  const beforeStop = owner.posts.length;
  const stopBtn = findTagText(owner.doc.getElementById("task-list"), "BUTTON", "Stop");
  const killBtn = findTagText(owner.doc.getElementById("task-list"), "BUTTON", "Kill");
  check(!!stopBtn && !!killBtn, "owner Needs you card shows Stop and Kill");
  if (stopBtn) stopBtn.click();
  await settle();
  check(owner.doc.getElementById("stop-sheet").hidden === false, "U1 Stop opens Stop?");
  check(visibleText(owner.doc.getElementById("stop-sheet")).indexOf("Stop?") >= 0, "U1 the sheet says Stop?");
  check(owner.posts.length === beforeStop, "U1 Stop sends no POST on the first tap (" + owner.posts.length + ")");
  owner.doc.getElementById("stop-keep").click();
  await settle();
  const beforeKill = owner.posts.length;
  if (killBtn) killBtn.click();
  await settle();
  check(owner.doc.getElementById("stop-sheet").hidden === false, "U1 Kill opens Stop?");
  check(owner.posts.length === beforeKill, "U1 Kill sends no POST on the first tap");

  needsJob.status = "killed";
  owner.doc.getElementById("stop-yes").click();
  await settle();
  check(owner.posts.length === beforeKill, "U7 confirming Stop? does not post when the card is already stopped");
  needsJob.status = "waiting";
  if (killBtn) killBtn.click();
  await settle();
  const beforeYes = owner.posts.length;
  owner.doc.getElementById("stop-yes").click();
  await settle();
  check(owner.posts.length === beforeYes + 1, "U7 confirming Stop? posts once (" + owner.posts.length + ")");
  let posted = null;
  try { posted = JSON.parse(owner.posts[owner.posts.length - 1].body); } catch (e) { posted = null; }
  check(posted && posted.action === "kill" && posted.confirm === true && posted.id === "job_need", "U7 the confirmed post is Kill");

  const guest = await openDesk("member");
  const guestStop = findTagText(guest.doc.getElementById("task-list"), "BUTTON", "Stop");
  const guestKill = findTagText(guest.doc.getElementById("task-list"), "BUTTON", "Kill");
  const guestYes = findTagText(guest.doc.getElementById("task-list"), "BUTTON", "Yes");
  const runStop = findTagText(guest.doc.getElementById("job-list"), "BUTTON", "Stop");
  check(!guestStop && !guestKill && !!guestYes, "U4 a non-owner Needs you card has Yes and no Stop or Kill");
  check(!runStop, "U4 a non-owner Running card has no Stop");
}

async function main() {
  const page = read("terminals.html");
  const ui = read("terminals.js");
  const apiSrc = read("api/_terminals.js");
  const authSrc = read("api/auth.js");
  const more = read("more.html");
  const tip = read("aia-tip.js");
  const vercel = read("vercel.json");
  const pkg = read("package.json");
  const nav = read("desk-nav.js");
  harnessChecks(page, more, vercel, nav);
  await pageBehavior(page, ui);

  const onScreen = [
    "Terminals",
    "This account is the master terminal. A terminal holds queues, people, and projects.",
    "People and projects each have a desk. Tasks and jobs sit on that desk. Yes, Stop, and Kill stay yours. A stopped job stays stopped.",
    "Sign in to open terminals.",
    "Sign in",
    "For example, Home",
    "No terminals yet.",
    "All terminals",
    "Queues",
    "Pick a queue this account already has.",
    "No queues on this terminal.",
    "Add a queue",
    "Name a queue on the Queue page first.",
    "Open queue",
    "People",
    "A person has a desk for tasks and jobs.",
    "For example, Ada",
    "Desk code",
    "4 digits",
    "Open desk",
    "Use a desk I have",
    "Projects",
    "A project has a desk for tasks and jobs.",
    "For example, Roof",
    "Open on the queue",
    "Forget this desk",
    "Tasks",
    "No tasks on this desk.",
    "What is the task?",
    "Call the school",
    "Jobs",
    "No jobs on this desk.",
    "Forget this terminal? The desks stay. Nothing is stopped.",
    "Forget this desk here? The desk stays on the account. Nothing is stopped.",
    "Stop?",
    "Nothing goes out.",
    "Keep the card",
    "Yes",
    "Stop",
    "Kill",
    "Couldn't load terminals. Try again.",
    "Couldn't save. Try again.",
    "Couldn't forget. Try again.",
    "Couldn't load this desk. Try again.",
    "Nothing changed.",
    "A stopped job stays stopped.",
    "Give this a name.",
    "People and projects, each with a desk for tasks and jobs."
  ];
  const face = page + "\n" + ui + "\n" + more + "\n" + tip;
  onScreen.forEach(function (line) {
    check(face.indexOf(line) >= 0, "on-screen: " + line);
  });
  ["Master Control", "control center", "HOLD", "Doer", "Worker", "Rail", "Collect", "PASS", "FAIL", "bank-grade", "unhackable"].forEach(function (bad) {
    check(page.indexOf(bad) < 0 && ui.indexOf(bad) < 0, "terminals face hides " + bad);
  });
  check(page.indexOf("innerHTML") < 0 && ui.indexOf("innerHTML") < 0, "no innerHTML");
  check(ui.indexOf("setItem") < 0, "terminals.js does not write storage");
  check(ui.indexOf('getItem("aia_session")') >= 0 || ui.indexOf("getItem('aia_session')") >= 0, "reads the existing session only");
  check(!/action:\s*"reply"/.test(ui) && !/action:\s*"collect"/.test(ui), "no reply or collect post");
  check(ui.indexOf('action: "ship"') >= 0 && ui.indexOf('action: "kill"') >= 0, "Yes ships and Stop or Kill kills");
  check(apiSrc.indexOf("process.env") < 0 && ui.indexOf("process.env") < 0, "no env read");
  check(apiSrc.indexOf("mem.jobs") < 0 && apiSrc.indexOf("fetch(") < 0, "terminals API does not touch jobs or the network");
  check(!fs.existsSync(path.join(root, "api/terminals.js")), "no new public API function file");
  const fns = fs.readdirSync(path.join(root, "api")).filter((f) => /\.js$/.test(f) && f[0] !== "_");
  check(fns.length === 13, "public API function count stays 13, got " + fns.length);
  check(vercel.indexOf('"/terminals"') >= 0 && vercel.indexOf("/terminals.html") >= 0, "page rewrite");
  check(vercel.indexOf('"/api/terminals"') >= 0 && vercel.indexOf("/api/auth?via=terminals") >= 0, "API rewrite onto the existing auth function");
  check(authSrc.indexOf('wantsTerminals(req)') >= 0 && authSrc.indexOf('require("./_terminals")') >= 0, "auth routes terminals");
  check(more.indexOf('href="/terminals"') >= 0, "More links to Terminals");
  check(tip.indexOf('"more-terminals"') >= 0, "tip for the More tile");
  check(nav.indexOf("terminals") >= 0, "desk nav treats the page as More");
  check(pkg.indexOf("check-terminals.js") >= 0, "package.json runs this check");
  check(page.indexOf('data-tab="queue"') >= 0 && page.indexOf('id="desk-nav"') >= 0, "page keeps the desk tabs");

  const uiApi = require(path.join(root, "terminals.js"));
  const killed = { id: "job_killed", status: "killed", kind: "task", title: "Old", decide: true, needs: [{ id: "yes" }, { id: "stop" }, { id: "kill" }] };
  check(uiApi.tapBody(killed, "yes", true) === null, "Yes is refused on a killed job");
  check(uiApi.tapBody(killed, "stop", true) === null, "Stop is refused on a killed job");
  check(uiApi.tapBody(killed, "kill", true) === null, "Kill is refused on a killed job");
  check(uiApi.controlsFor(killed, true).yes === false && uiApi.controlsFor(killed, true).kill === false, "killed job has no buttons");
  check(uiApi.workState(killed) === "Stopped", "killed job reads Stopped");
  const needs = { id: "job_need", status: "waiting", decide: true, kind: "task", title: "Call", needs: [{ id: "yes" }, { id: "stop" }, { id: "kill" }] };
  const yes = uiApi.tapBody(needs, "yes", false);
  check(yes && yes.action === "ship" && yes.confirm === false && uiApi.allowedPost(yes), "Yes is a ship tap");
  const ask = uiApi.tapBody(needs, "kill", false);
  check(ask && ask.ask === true && !ask.action, "Kill asks before it posts");
  const kill = uiApi.tapBody(needs, "kill", true);
  check(kill && kill.action === "kill" && kill.confirm === true && uiApi.allowedPost(kill), "confirmed Kill posts kill");
  check(uiApi.allowedPost({ action: "reply", id: "job_need" }) === false, "reply is not a tap");
  check(uiApi.allowedPost({ action: "collect", id: "job_need" }) === false, "collect is not a tap");
  const running = { id: "job_run", status: "out", title: "Going" };
  check(uiApi.controlsFor(running, true).yes === false && uiApi.controlsFor(running, true).stop === true && uiApi.controlsFor(running, true).kill === false, "a running card has Stop only");
  check(uiApi.controlsFor(running, false).stop === false, "Stop on a running card is for the owner");
  const split = uiApi.splitWork([{ kind: "task", id: "a" }, { kind: "note", id: "b" }, { id: "c" }]);
  check(split.tasks.length === 1 && split.jobs.length === 2, "tasks and jobs are split by kind");

  const lib = require(path.join(root, "api/_lib"));
  const realSave = lib.save;
  let saveCalls = 0;
  lib.save = function () { saveCalls += 1; return realSave.apply(this, arguments); };
  const auth = require(path.join(root, "api/auth"));
  const jobs = require(path.join(root, "api/jobs"));
  await lib.ready();

  const EMAIL = "ada-terminals@example.test";
  const PASSWORD = "ada-secret-1";
  const SLUG = "ada-home";
  async function openDesk(slug, biz) {
    return call(auth, "POST", { "x-workspace": slug }, {
      action: "open", slug: slug, biz: biz, name: biz, pin: "4821"
    }, {});
  }
  const opened = await openDesk(SLUG, "Ada Home");
  check(opened.statusCode === 201, "opened a home desk " + opened.statusCode + " " + (opened.threw || ""));
  const pw = await call(auth, "POST", { "x-workspace": SLUG, "x-pin": "4821" }, {
    action: "password", email: EMAIL, password: PASSWORD
  }, {});
  check(pw.statusCode === 200, "set a password " + pw.statusCode + " " + JSON.stringify(pw.body && pw.body.error));
  const login = await call(auth, "POST", {}, { action: "login", email: EMAIL, password: PASSWORD }, {});
  const token = login.body && login.body.session && login.body.session.token;
  check(login.statusCode === 200 && !!token, "password session");
  const owner = { "x-session": token };
  const acc = (lib.mem.accounts || []).find((a) => a && a.email === EMAIL);
  check(!!acc, "account exists");

  const pinLogin = await call(auth, "POST", { "x-workspace": SLUG }, { action: "login", slug: SLUG, pin: "4821" }, {});
  const pinTok = pinLogin.body && pinLogin.body.session && pinLogin.body.session.token;
  check(!!pinTok, "desk-code session issued");
  const pinGet = await call(auth, "GET", { "x-session": pinTok || "" }, {}, { via: "terminals" });
  check(pinGet.statusCode === 403 && pinGet.body && pinGet.body.error === "Sign in to open terminals." && !pinGet.body.terminals, "a desk-code session cannot open terminals");

  const stranger = await call(auth, "GET", {}, {}, { via: "terminals" });
  check(stranger.statusCode === 403 && stranger.body && !stranger.body.terminals, "a stranger cannot open terminals");
  const desksVia = await call(auth, "GET", {}, {}, { via: "desks" });
  check(!desksVia.body || desksVia.body.error !== "Sign in to open terminals.", "the desks route is not terminals");

  if (!acc || !token) {
    console.error("check-terminals: " + failed + " failed");
    process.exit(1);
  }

  lib.mem.jobs = lib.mem.jobs || [];
  const killedJob = { id: "job_stay_killed", workspace: SLUG, title: "Stay stopped", status: "killed", kind: "task", charged: false };
  lib.mem.jobs.push(killedJob);
  const moneyBefore = (lib.mem.money || []).length;
  const savesBefore = saveCalls;

  const blank = await call(auth, "POST", owner, { action: "save", name: "   " }, { via: "terminals" });
  check(blank.statusCode === 400 && blank.body && blank.body.error === "Give this a name.", "blank name refused");
  check(saveCalls === savesBefore, "blank name does not save");
  const weird = await call(auth, "POST", owner, { action: "save", name: { toString: function () { return "Nope"; } } }, { via: "terminals" });
  check(weird.statusCode === 400, "a non-string name is refused");

  const made = await call(auth, "POST", owner, { action: "save", name: "  Home   " }, { via: "terminals" });
  check(made.statusCode === 200 && made.body && made.body.ok === true, "saves a terminal");
  const term = made.body && made.body.terminals && made.body.terminals[0];
  check(term && term.name === "Home" && term.humans && term.projects && term.queues, "terminal shape is name, people, projects, queues");
  check(JSON.stringify(made.body).indexOf("4821") < 0 && JSON.stringify(acc.terminals).indexOf("token") < 0, "the reply holds no desk code");

  const savesSame = saveCalls;
  const again = await call(auth, "POST", owner, { action: "save", id: term.id, name: "Home" }, { via: "terminals" });
  check(again.statusCode === 200 && saveCalls === savesSame, "saving the same name does not write");

  const clash = await call(auth, "POST", owner, { action: "save", name: "home" }, { via: "terminals" });
  check(clash.statusCode === 409 && clash.body.error === "That name is already a terminal.", "same name is refused");

  const longName = "N".repeat(50);
  const cut = await call(auth, "POST", owner, { action: "save", id: term.id, name: longName }, { via: "terminals" });
  check(cut.statusCode === 200 && cut.body.terminals[0].name.length === 40, "name cuts at 40 characters");
  await call(auth, "POST", owner, { action: "save", id: term.id, name: "Home" }, { via: "terminals" });

  const hostile = await call(auth, "POST", owner, { action: "save", name: "<img src=x onerror=alert(1)>" }, { via: "terminals" });
  const hostileName = hostile.body && hostile.body.terminals && hostile.body.terminals[1] && hostile.body.terminals[1].name;
  check(hostile.statusCode === 200 && hostileName === "<img src=x onerror=alert(1)>", "a name is stored as text");
  const hostileId = hostile.body.terminals[1].id;
  await call(auth, "POST", owner, { action: "forget", id: hostileId }, { via: "terminals" });

  for (let i = 0; i < 11; i++) {
    await call(auth, "POST", owner, { action: "save", name: "T" + i }, { via: "terminals" });
  }
  const full = await call(auth, "POST", owner, { action: "save", name: "Too many" }, { via: "terminals" });
  check(full.statusCode === 409 && full.body.error === "This account already has 12 terminals.", "12 terminal cap");
  const ids = (acc.terminals || []).map((t) => t && t.id);
  for (let i = 1; i < ids.length; i++) await call(auth, "POST", owner, { action: "forget", id: ids[i] }, { via: "terminals" });

  const openedDesk = await call(auth, "POST", owner, {
    action: "open-desk", terminalId: term.id, side: "human", name: "Ada", pin: "2468"
  }, { via: "terminals" });
  check(openedDesk.statusCode === 200, "opens a human desk " + openedDesk.statusCode + " " + JSON.stringify(openedDesk.body && openedDesk.body.error));
  const human = openedDesk.body && openedDesk.body.terminals[0].humans[0];
  check(human && human.name === "Ada" && human.desk === "ada", "human desk is linked by name");
  const ada = (lib.mem.workspaces || []).find((w) => w && w.slug === "ada");
  check(!!ada && ada.accountId === acc.id && ada.pin !== "2468" && String(ada.pin || "").indexOf("2468") < 0, "new desk is on this account and the code is not stored raw");
  check(JSON.stringify(acc.terminals).indexOf("2468") < 0, "terminal row has no desk code");
  const ownerSeat = ada && (ada.people || []).find((p) => p && p.role === "owner");
  check(!!ownerSeat && ownerSeat.accountId === acc.id, "owner seat carries this account");

  const project = await call(auth, "POST", owner, {
    action: "open-desk", terminalId: term.id, side: "project", name: "Roof", pin: "1357"
  }, { via: "terminals" });
  check(project.statusCode === 200 && project.body.terminals[0].projects[0].desk === "roof", "opens a project desk");
  const badPin = await call(auth, "POST", owner, {
    action: "open-desk", terminalId: term.id, side: "project", name: "Shed", pin: "12ab"
  }, { via: "terminals" });
  check(badPin.statusCode === 400 && badPin.body.error === "Desk code is digits only.", "desk code is digits");
  check(!(lib.mem.workspaces || []).some((w) => w && w.slug === "shed"), "a bad code does not open a desk");

  const dup = await call(auth, "POST", owner, {
    action: "open-desk", terminalId: term.id, side: "project", name: "Ada", pin: "9999"
  }, { via: "terminals" });
  check(dup.statusCode === 409, "a desk name already open is refused");

  lib.mem.workspaces.push({
    slug: "constructor",
    biz: "Constructor",
    accountId: acc.id,
    people: [{ id: "p_con", name: "Ada", role: "owner", kind: "owner", status: "approved", accountId: acc.id }]
  });
  acc.desks = (acc.desks || []).concat(["constructor"]);
  const added = await call(auth, "POST", owner, {
    action: "add-desk", terminalId: term.id, side: "human", desk: "constructor"
  }, { via: "terminals" });
  check(added.statusCode === 200 && added.body.terminals[0].humans.some((h) => h && h.desk === "constructor"), "a desk named constructor can be linked");

  const foreign = await call(auth, "POST", owner, {
    action: "add-desk", terminalId: term.id, side: "project", desk: "not-your-desk"
  }, { via: "terminals" });
  check(foreign.statusCode === 400 && foreign.body.error === "That desk is not on this account.", "another account's desk is refused");

  acc.queues = [{ id: "q_home", name: "Front counter", desks: [SLUG, "ada"] }];
  const qadd = await call(auth, "POST", owner, {
    action: "add-queue", terminalId: term.id, queueId: "q_home"
  }, { via: "terminals" });
  check(qadd.statusCode === 200 && qadd.body.terminals[0].queues[0].name === "Front counter", "a queue already on the account can sit on the terminal");
  check(acc.queues.length === 1 && acc.queues[0].id === "q_home", "linking a queue does not rewrite the queue");
  const qforget = await call(auth, "POST", owner, {
    action: "forget-queue", terminalId: term.id, queueId: "q_home"
  }, { via: "terminals" });
  check(qforget.body.terminals[0].queues.length === 0 && acc.queues.length === 1, "forgetting a queue on the terminal leaves the queue");

  const unknown = await call(auth, "POST", owner, { action: "drop", terminalId: term.id }, { via: "terminals" });
  check(unknown.statusCode === 400, "unknown action refused");

  check(killedJob.status === "killed", "a killed job stays killed after terminal writes");
  const cap = await call(jobs, "POST", Object.assign({ "x-workspace": "ada" }, owner), {
    action: "capture", title: "Call the school", kind: "task"
  }, { workspace: "ada" });
  check(cap.statusCode === 201, "a task can be added on the human desk " + cap.statusCode + " " + JSON.stringify(cap.body && cap.body.error));
  check(killedJob.status === "killed", "adding a task does not un-kill");
  const adaKilled = { id: "job_ada_killed", workspace: "ada", title: "Already stopped", status: "killed", kind: "job", charged: false };
  lib.mem.jobs.push(adaKilled);
  const cap2 = await call(jobs, "POST", Object.assign({ "x-workspace": "ada" }, owner), {
    action: "capture", title: "Second task", kind: "task"
  }, { workspace: "ada" });
  check(cap2.statusCode === 201 && adaKilled.status === "killed" && killedJob.status === "killed", "a second task leaves killed jobs killed");
  const listed = await call(jobs, "GET", Object.assign({ "x-workspace": "ada" }, owner), {}, { workspace: "ada" });
  const listedKilled = listed.body && (listed.body.jobs || []).find((j) => j && j.id === "job_ada_killed");
  check(listed.statusCode === 200 && listedKilled && listedKilled.status === "killed", "the desk list still shows the killed job as killed");

  const forgetDesk = await call(auth, "POST", owner, {
    action: "forget-desk", terminalId: term.id, side: "human", linkId: human.id
  }, { via: "terminals" });
  check(forgetDesk.statusCode === 200 && !forgetDesk.body.terminals[0].humans.some((h) => h && h.id === human.id), "forget removes the link");
  check(!!(lib.mem.workspaces || []).find((w) => w && w.slug === "ada"), "forget does not delete the desk");
  check(killedJob.status === "killed" && adaKilled.status === "killed", "forget does not un-kill");

  const beforeForget = saveCalls;
  const forgetMissing = await call(auth, "POST", owner, { action: "forget", id: "t_missing" }, { via: "terminals" });
  check(forgetMissing.statusCode === 200 && saveCalls === beforeForget, "forgetting a missing terminal does not write");
  const forgot = await call(auth, "POST", owner, { action: "forget", id: term.id }, { via: "terminals" });
  check(forgot.statusCode === 200 && !(forgot.body.terminals || []).some((t) => t && t.id === term.id), "forget removes the terminal");
  check((lib.mem.workspaces || []).some((w) => w && w.slug === "roof"), "the project desk stays after the terminal is forgotten");

  const otherOpen = await openDesk("bo-home", "Bo Home");
  check(otherOpen.statusCode === 201, "second account opens");
  await call(auth, "POST", { "x-workspace": "bo-home", "x-pin": "4821" }, {
    action: "password", email: "bo-terminals@example.test", password: "bo-secret-1"
  }, {});
  const boLogin = await call(auth, "POST", {}, {
    action: "login", email: "bo-terminals@example.test", password: "bo-secret-1"
  }, {});
  const bo = { "x-session": boLogin.body && boLogin.body.session && boLogin.body.session.token };
  const boList = await call(auth, "GET", bo, {}, { via: "terminals" });
  const boNames = ((boList.body && boList.body.terminals) || []).map((t) => t && t.name);
  const boSlugs = ((boList.body && boList.body.desks) || []).map((d) => d && d.slug);
  check(boList.statusCode === 200 && boNames.length === 0 && boSlugs.indexOf("ada") < 0 && boSlugs.indexOf("roof") < 0, "another account does not see these terminals or desks");
  const boMade = await call(auth, "POST", bo, { action: "save", name: "Bo terminal" }, { via: "terminals" });
  const boId = boMade.body && boMade.body.terminals && boMade.body.terminals[0] && boMade.body.terminals[0].id;
  const sneak = await call(auth, "POST", bo, {
    action: "add-desk", terminalId: boId, side: "human", desk: "ada"
  }, { via: "terminals" });
  check(sneak.statusCode === 400 && sneak.body && sneak.body.error === "That desk is not on this account.", "another account cannot attach this desk");

  const capSave = await call(auth, "POST", owner, { action: "save", name: "Cap box" }, { via: "terminals" });
  const capId = capSave.body && capSave.body.terminals && capSave.body.terminals[0] && capSave.body.terminals[0].id;
  const capRow = (acc.terminals || []).find(function (row) { return row && row.id === capId; });
  check(capSave.statusCode === 200 && !!capRow, "A5 setup terminal");

  const boRow = (lib.mem.workspaces || []).find(function (w) { return w && w.slug === "bo-home"; });
  const boPin = boRow && boRow.pin;
  const boAccountId = boRow && boRow.accountId;
  const wsCount = (lib.mem.workspaces || []).length;
  const takeover = await call(auth, "POST", owner, {
    action: "open-desk", terminalId: capId, side: "human", name: "Bo Home", pin: "9090"
  }, { via: "terminals" });
  check(takeover.statusCode === 409 && takeover.body && /already open/i.test(String(takeover.body.error || "")), "A1 another account's desk name is already open");
  check((lib.mem.workspaces || []).length === wsCount && (lib.mem.workspaces || []).filter(function (w) { return w && w.slug === "bo-home"; }).length === 1, "A1 the existing desk row is unchanged");
  check(boRow && boRow.pin === boPin && boRow.accountId === boAccountId, "A1 the other account still owns that desk");
  const attackLogin = await call(auth, "POST", { "x-workspace": "bo-home" }, { action: "login", slug: "bo-home", pin: "9090" }, {});
  check(attackLogin.statusCode === 401, "A1 the new code does not open that desk (" + attackLogin.statusCode + ")");

  lib.mem.workspaces.push({
    slug: "pend-seat", biz: "Pending Seat", accountId: "acct_other",
    people: [{ id: "p_pend_t", name: "Ada", role: "helper", kind: "helper", status: "pending", accountId: acc.id }]
  });
  lib.mem.workspaces.push({
    slug: "deny-seat", biz: "Denied Seat", accountId: "acct_other",
    people: [{ id: "p_deny_t", name: "Ada", role: "helper", kind: "helper", status: "denied", accountId: acc.id }]
  });
  const seatList = await call(auth, "GET", owner, {}, { via: "terminals" });
  const seatSlugs = ((seatList.body && seatList.body.desks) || []).map(function (d) { return d && d.slug; });
  check(seatList.statusCode === 200 && seatSlugs.indexOf("ada") >= 0, "A4 an open desk is still listed");
  check(seatSlugs.indexOf("pend-seat") < 0 && seatSlugs.indexOf("deny-seat") < 0, "A4 pending and denied seats are not readable desks (" + seatSlugs.join(",") + ")");

  capRow.humans = [];
  for (let i = 0; i < 24; i++) capRow.humans.push({ id: "h_cap_" + i, name: "H" + i, desk: "seed-" + i });
  lib.mem.workspaces.push({
    slug: "cap-extra", biz: "Cap Extra", accountId: acc.id,
    people: [{ id: "p_cap_extra", name: "Ada", role: "owner", kind: "owner", status: "approved", accountId: acc.id }]
  });
  acc.desks = (acc.desks || []).concat(["cap-extra"]);
  const deskCap = await call(auth, "POST", owner, {
    action: "add-desk", terminalId: capId, side: "human", desk: "cap-extra"
  }, { via: "terminals" });
  check((deskCap.statusCode === 400 || deskCap.statusCode === 409) && capRow.humans.length === 24, "A5 a 25th desk is refused (" + deskCap.statusCode + ", " + capRow.humans.length + ")");

  capRow.queues = [];
  acc.queues = [];
  for (let i = 0; i < 12; i++) {
    const id = "q_cap_" + i;
    acc.queues.push({ id: id, name: "Q" + i, desks: [SLUG] });
    capRow.queues.push(id);
  }
  acc.queues.push({ id: "q_cap_extra", name: "Q extra", desks: [SLUG] });
  const queueCap = await call(auth, "POST", owner, {
    action: "add-queue", terminalId: capId, queueId: "q_cap_extra"
  }, { via: "terminals" });
  check((queueCap.statusCode === 400 || queueCap.statusCode === 409) && capRow.queues.length === 12 && capRow.queues.indexOf("q_cap_extra") < 0, "A6 a 13th queue is refused (" + queueCap.statusCode + ")");

  const boAcc = (lib.mem.accounts || []).find(function (a) { return a && a.email === "bo-terminals@example.test"; });
  if (boAcc) boAcc.queues = [{ id: "q_bo_only", name: "Bo private", desks: ["bo-home"] }];
  const foreignQueue = await call(auth, "POST", owner, {
    action: "add-queue", terminalId: capId, queueId: "q_bo_only"
  }, { via: "terminals" });
  const storedQueues = JSON.stringify(capRow.queues || []);
  check(foreignQueue.statusCode === 400 || foreignQueue.statusCode === 403 || foreignQueue.statusCode === 404, "A7 a queue from another account is refused (" + foreignQueue.statusCode + ")");
  check(storedQueues.indexOf("q_bo_only") < 0 && JSON.stringify(foreignQueue.body || {}).indexOf("Bo private") < 0, "A7 the foreign queue is not stored");

  const shortPins = ["123", "12", "", 123, 1234, null];
  for (let s = 0; s < shortPins.length; s++) {
    const pin = shortPins[s];
    const name = "Pin case " + s;
    const before = (lib.mem.workspaces || []).length;
    const bad = await call(auth, "POST", owner, {
      action: "open-desk", terminalId: capId, side: "project", name: name, pin: pin
    }, { via: "terminals" });
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    check(bad.statusCode === 400 && (lib.mem.workspaces || []).length === before && !(lib.mem.workspaces || []).some(function (w) { return w && w.slug === slug; }), "A8 desk code " + JSON.stringify(pin) + " is refused (" + bad.statusCode + ")");
  }

  capRow.humans = [{ id: "h_ada_link", name: "Ada", desk: "ada" }];
  capRow.projects = [];
  const bothSides = await call(auth, "POST", owner, {
    action: "add-desk", terminalId: capId, side: "project", desk: "ada"
  }, { via: "terminals" });
  check(bothSides.statusCode === 409 && !(capRow.projects || []).some(function (row) { return row && row.desk === "ada"; }), "A14 the same desk cannot sit on people and projects (" + bothSides.statusCode + ")");
  check((capRow.humans || []).some(function (row) { return row && row.desk === "ada"; }), "A14 the people link stays");

  check(killedJob.status === "killed" && adaKilled.status === "killed", "killed jobs stay killed at the end");
  check((lib.mem.money || []).length === moneyBefore, "no money rows");
  check(!lib.mem.jobs.some((j) => j && j.charged === true), "nothing is charged");

  const notArray = (lib.mem.accounts || []).find((a) => a && a.email === EMAIL);
  notArray.terminals = "nope";
  const readBad = await call(auth, "GET", owner, {}, { via: "terminals" });
  check(readBad.statusCode === 200 && Array.isArray(readBad.body.terminals) && readBad.body.terminals.length === 0, "a bad stored list reads as none");

  try { fs.unlinkSync(store); } catch (e) {}
  if (failed) {
    console.error("check-terminals: " + failed + " failed");
    process.exit(1);
  }
  console.log("check-terminals: ok");
}

main().catch(function (e) {
  console.error("FAIL check-terminals: " + (e && e.stack ? e.stack : e));
  process.exit(1);
});
