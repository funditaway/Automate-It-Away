#!/usr/bin/env node
require("./_env-guard");
// Owner-only Output on a desk job card (job-output.js).
// Text only. Yes / Stop / Kill stay outside the box and still run.
// A stopped job is never started again from this box.
// Usage: node scripts/check-job-output.js
//        node scripts/check-job-output.js --mutants
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const MUTANTS = process.argv.indexOf("--mutants") >= 0;
const FILES = ["job-output.js", "queue-login.js", "desk-nav.js", "desk-card.js"];

function read(rel) { return fs.readFileSync(path.join(root, rel), "utf8"); }

function walk(el, fn) {
  if (!el || !el.tagName) return;
  fn(el);
  (el.children || []).forEach((c) => walk(c, fn));
}
function leafText(el) {
  const out = [];
  walk(el, (n) => { if (!n.children || !n.children.length) out.push(String(n.text == null ? n.textContent || "" : n.text)); });
  return out;
}
function tagsOf(el) {
  const out = [];
  walk(el, (n) => out.push(n.tagName));
  return out;
}
function boxOf(card) {
  return (card.children || []).find((c) => c.getAttribute && c.getAttribute("data-job-output") !== null) || null;
}
function byClass(card, cls) {
  let found = null;
  walk(card, (n) => { if (!found && n.className === cls) found = n; });
  return found;
}
function buttons(card) {
  const out = [];
  walk(card, (n) => { if (n.tagName === "BUTTON") out.push(n); });
  return out;
}

function makeEl(document, tag) {
  const el = {
    tagName: String(tag || "div").toUpperCase(),
    className: "",
    hidden: false,
    disabled: false,
    type: "",
    value: "",
    text: "",
    href: "",
    id: "",
    attrs: {},
    children: [],
    parentNode: null,
    style: {},
    listeners: {},
    ownerDocument: document,
    unsafeHtml: ""
  };
  el.classList = {
    contains(name) { return (" " + el.className + " ").indexOf(" " + name + " ") >= 0; },
    add(name) { if (!el.classList.contains(name)) el.className = (el.className + " " + name).trim(); },
    remove(name) { el.className = el.className.split(/\s+/).filter((p) => p && p !== name).join(" "); },
    toggle(name, on) {
      const has = el.classList.contains(name);
      const next = on === undefined ? !has : !!on;
      if (next) el.classList.add(name); else el.classList.remove(name);
      return next;
    }
  };
  el.setAttribute = (k, v) => { el.attrs[k] = String(v); if (k === "class") el.className = String(v); if (k === "id") el.id = String(v); };
  el.getAttribute = (k) => (Object.prototype.hasOwnProperty.call(el.attrs, k) ? el.attrs[k] : null);
  el.appendChild = (c) => {
    if (c && c.parentNode && c.parentNode.removeChild) c.parentNode.removeChild(c);
    if (c) { c.parentNode = el; el.children.push(c); }
    return c;
  };
  el.insertBefore = (c, ref) => {
    if (c && c.parentNode && c.parentNode.removeChild) c.parentNode.removeChild(c);
    if (c) c.parentNode = el;
    const i = ref ? el.children.indexOf(ref) : -1;
    if (i < 0) el.children.push(c); else el.children.splice(i, 0, c);
    return c;
  };
  el.removeChild = (c) => {
    const i = el.children.indexOf(c);
    if (i >= 0) el.children.splice(i, 1);
    if (c) c.parentNode = null;
    return c;
  };
  el.replaceChildren = (...nodes) => { el.children.splice(0, el.children.length); nodes.forEach((n) => el.appendChild(n)); };
  Object.defineProperty(el, "firstChild", { get: () => el.children[0] || null });
  Object.defineProperty(el, "nextSibling", {
    get() {
      if (!el.parentNode) return null;
      const i = el.parentNode.children.indexOf(el);
      return i >= 0 ? el.parentNode.children[i + 1] || null : null;
    }
  });
  Object.defineProperty(el, "textContent", {
    get() { return el.children.length ? el.children.map((c) => c.textContent || "").join("") : el.text; },
    set(v) { el.text = v == null ? "" : String(v); el.children.splice(0, el.children.length); }
  });
  Object.defineProperty(el, "innerHTML", {
    get() { return el.unsafeHtml || ""; },
    set(v) {
      const s = String(v);
      el.unsafeHtml = s;
      el.text = "";
      el.children.splice(0, el.children.length);
      if (/<[a-z!/]/i.test(s)) {
        const bad = makeEl(document, /<img\b/i.test(s) ? "img" : "script");
        bad.text = s;
        el.appendChild(bad);
      } else el.text = s;
    }
  });
  el.addEventListener = (ev, fn) => { (el.listeners[ev] = el.listeners[ev] || []).push(fn); };
  el.closest = (sel) => {
    const m = String(sel).match(/^\[([a-z0-9-]+)\]$/i);
    for (let n = el; n; n = n.parentNode) {
      if (m && n.getAttribute && n.getAttribute(m[1]) !== null) return n;
    }
    return null;
  };
  el.querySelector = (sel) => {
    let found = null;
    const m = String(sel).match(/^\[([a-z0-9-]+)\]$/i);
    walk(el, (n) => { if (!found && m && n.getAttribute && n.getAttribute(m[1]) !== null) found = n; });
    return found;
  };
  el.focus = () => {};
  el.select = () => {};
  return el;
}

function makeDocument() {
  const listeners = {};
  const document = {
    readyState: "loading",
    hidden: false,
    visibilityState: "visible",
    listeners,
    addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
    execCommand() { return false; },
    createElement(tag) { return makeEl(document, tag); }
  };
  const html = makeEl(document, "html");
  const head = makeEl(document, "head");
  const body = makeEl(document, "body");
  const main = makeEl(document, "main");
  const h1 = makeEl(document, "h1");
  h1.className = "page-title";
  h1.textContent = "Queue";
  const banner = makeEl(document, "div"); banner.id = "banner";
  const queue = makeEl(document, "div"); queue.id = "queue";
  const sheet = makeEl(document, "div"); sheet.id = "sheet";
  const sheetCard = makeEl(document, "div"); sheetCard.id = "sheet-card";
  const talk = makeEl(document, "textarea"); talk.id = "talk";
  sheetCard.appendChild(talk);
  sheet.appendChild(sheetCard);
  main.appendChild(h1);
  main.appendChild(banner);
  main.appendChild(queue);
  body.appendChild(main);
  body.appendChild(sheet);
  html.appendChild(head);
  html.appendChild(body);
  document.documentElement = html;
  document.head = head;
  document.body = body;
  document.getElementById = (id) => {
    let found = null;
    walk(html, (n) => { if (!found && (n.id === id || (n.attrs && n.attrs.id === id))) found = n; });
    return found;
  };
  document.querySelector = (sel) => {
    const parts = String(sel || "").split(",").map((s) => s.trim());
    let found = null;
    walk(html, (n) => {
      if (found) return;
      if (parts.indexOf("main h1") >= 0 && n.tagName === "H1" && n.parentNode && n.parentNode.tagName === "MAIN") found = n;
      else if (parts.indexOf("h1.page-title") >= 0 && n.tagName === "H1" && n.classList.contains("page-title")) found = n;
    });
    return found;
  };
  return document;
}

function memStore(seed) {
  const m = Object.assign({}, seed || {});
  return {
    getItem(k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
    setItem(k, v) { m[k] = String(v); },
    removeItem(k) { delete m[k]; }
  };
}

function fadesOut(v) {
  if (v == null || v === "") return false;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return n === 0;
}
function scaledAway(v) {
  return /scale[xy]?\(\s*0(?:\.0+)?(?:\s*,|\s*\))/i.test(String(v || ""));
}
function stillShown(el) {
  if (!el || el.hidden === true) return false;
  const s = el.style || {};
  if (s.display === "none") return false;
  const vis = String(s.visibility || "");
  if (vis === "hidden" || vis === "collapse") return false;
  if (fadesOut(s.opacity)) return false;
  const pe = s.pointerEvents != null ? s.pointerEvents : s["pointer-events"];
  if (pe === "none") return false;
  const transform = s.transform != null ? s.transform : s["transform"];
  if (scaledAway(transform)) return false;
  return true;
}
function ancestorsOf(el, card) {
  const out = [];
  for (let n = el && el.parentNode; n && n !== card; n = n.parentNode) out.push(n);
  return out;
}
function stopChainShown(stop, card) {
  if (!stillShown(stop) || !card) return false;
  const chain = ancestorsOf(stop, card);
  const controls = chain.find((n) => n.getAttribute && n.getAttribute("data-queue-controls") !== null);
  const action = chain.find((n) => n.getAttribute && n.getAttribute("data-queue-part") === "action");
  return !!(controls && action && chain.every(stillShown));
}
function cssFaults(css) {
  const text = String(css || "");
  const bad = [];
  if (/(?<![\w-])position\s*:/i.test(text)) bad.push("position");
  if (/(?<![\w-])inset\s*:/i.test(text)) bad.push("inset");
  if (/z-index\s*:/i.test(text)) bad.push("z-index");
  if (/display\s*:\s*none\b/i.test(text)) bad.push("display:none");
  if (/visibility\s*:\s*hidden\b/i.test(text)) bad.push("visibility:hidden");
  if (/visibility\s*:\s*collapse\b/i.test(text)) bad.push("visibility:collapse");
  if (/opacity\s*:\s*0(?:\.0+)?(?:\s*[;}!]|$)/i.test(text)) bad.push("opacity:0");
  if (/pointer-events\s*:\s*none\b/i.test(text)) bad.push("pointer-events:none");
  if (/(?<![\w-])transform\s*:/i.test(text)) bad.push("transform");
  if (text.indexOf("~") >= 0) bad.push("sibling selector");
  if (text.indexOf("+") >= 0) bad.push("adjacent selector");
  if (/:has\s*\(/i.test(text)) bad.push(":has");
  const rules = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(text))) rules.push(m[1].trim());
  if (!rules.length) bad.push("no rules");
  rules.forEach((group) => {
    group.split(",").forEach((part) => {
      const sel = part.trim();
      if (!/^\.job-output(?:-[a-z0-9-]+)?$/.test(sel)) bad.push("selector " + sel);
    });
  });
  return bad;
}

function bootOutput(src, opts) {
  const document = opts.document || makeDocument();
  if (opts.ready) document.readyState = opts.ready;
  const fetches = [];
  const sandbox = {
    window: null,
    document,
    localStorage: opts.local || memStore({}),
    sessionStorage: memStore({}),
    navigator: opts.navigator || { clipboard: { writeText: () => Promise.resolve() } },
    fetch(url) { fetches.push(String(url)); return Promise.resolve({ ok: true, json: () => Promise.resolve({}) }); },
    setInterval() { return 1; },
    clearInterval() {},
    setTimeout(fn) { if (opts.timers) opts.timers.push(fn); return 1; },
    clearTimeout() {},
    queueMicrotask: typeof queueMicrotask === "function" ? queueMicrotask : (fn) => Promise.resolve().then(fn),
    MutationObserver: function MutationObserver() {},
    console,
    Object, Array, String, Number, Promise, Error, JSON, RegExp
  };
  sandbox.MutationObserver.prototype = { observe() {}, disconnect() {} };
  sandbox.window = sandbox;
  if (typeof opts.card === "function") sandbox.card = opts.card;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: "job-output.js", timeout: 2000 });
  return { sandbox, document, fetches, api: sandbox.AIAJobOutput };
}

function cardWithTaps(document) {
  const card = document.createElement("article");
  const row = document.createElement("div");
  row.className = "queue-controls";
  row.setAttribute("data-queue-controls", "yes,stop,kill");
  const yes = document.createElement("button");
  yes.className = "go q-yes";
  yes.setAttribute("data-queue-yes", "j1");
  yes.textContent = "Yes";
  const stop = document.createElement("button");
  stop.className = "kill q-stop";
  stop.setAttribute("data-queue-stop", "j1");
  stop.textContent = "Stop";
  const kill = document.createElement("button");
  kill.className = "edit";
  kill.setAttribute("data-queue-kill", "j1");
  kill.textContent = "Kill";
  let yesN = 0, stopN = 0, killN = 0;
  yes.addEventListener("click", () => { yesN += 1; });
  stop.addEventListener("click", () => { stopN += 1; });
  kill.addEventListener("click", () => { killN += 1; });
  row.appendChild(yes); row.appendChild(stop); row.appendChild(kill);
  card.appendChild(row);
  return {
    card, row, yes, stop, kill,
    taps() { return { yes: yesN, stop: stopN, kill: killN }; },
    fire(el) { (el.listeners.click || []).forEach((fn) => fn({ target: el, preventDefault() {}, stopPropagation() {} })); }
  };
}

const HOSTILE = "<img src=x onerror=alert(1)><script>alert(1)</script>";
const LONG = ("north door before nine. ").repeat(200);
const MULTI = "Line one\nLine two\n\nLine three";

function runUnit(src) {
  const bad = [];
  function ok(cond, msg) { if (!cond) bad.push(msg); }
  let page;
  try { page = bootOutput(src, { ready: "complete", local: memStore({ aia_role: "helper", aia_kind: "helper" }) }); }
  catch (e) { bad.push("job-output.js did not load: " + (e && e.message)); return bad; }
  const api = page.api;
  ok(api && typeof api.attach === "function" && typeof api.view === "function", "Output view is available");
  if (!api) return bad;
  const doc = page.document;

  ok(api.ownerHere() === false, "a helper seat is not the owner");
  const ownerPage = bootOutput(src, { ready: "complete", local: memStore({ aia_role: "owner" }) });
  ok(ownerPage.api.ownerHere() === true, "the owner seat is the owner");
  const kindPage = bootOutput(src, { ready: "complete", local: memStore({ aia_kind: "owner" }) });
  ok(kindPage.api.ownerHere() === true, "an owner kind is the owner");
  const nonePage = bootOutput(src, { ready: "complete", local: memStore({}) });
  ok(nonePage.api.ownerHere() === false, "a visitor with no seat is not the owner");

  function show(job, owner) {
    const shell = cardWithTaps(doc);
    const before = page.fetches.length;
    const node = api.attach(shell.card, job, owner);
    return { shell, node, fetches: page.fetches.length - before };
  }

  [false, null, undefined, 0, 1, "true", "owner", "helper"].forEach((who) => {
    const seen = show({ id: "h", status: "waiting", title: "Hidden", output: "SECRET-OUTPUT" }, who);
    ok(!seen.node && !boxOf(seen.shell.card), "not the owner (" + String(who) + "): no Output box");
    ok(leafText(seen.shell.card).join("\n").indexOf("SECRET-OUTPUT") < 0, "not the owner (" + String(who) + "): output text is absent");
  });

  const waiting = show({ id: "w", status: "waiting", title: "Oak dresser" }, true);
  ok(waiting.node && byClass(waiting.node, "job-output-note").textContent === "Waiting.", "waiting with nothing yet says Waiting.");
  ok(!byClass(waiting.node, "job-output-text") && !byClass(waiting.node, "job-output-copy"), "waiting with nothing yet has no body and no Copy");
  ok(stillShown(waiting.shell.row) && stillShown(waiting.shell.yes) && stillShown(waiting.shell.stop) && stillShown(waiting.shell.kill), "Yes, Stop, and Kill stay visible beside Output");
  const sameEmpty = cardWithTaps(doc);
  const emptyJob = { id: "same-empty", status: "waiting", title: "Same", output: "" };
  api.attach(sameEmpty.card, emptyJob, true);
  ok(byClass(boxOf(sameEmpty.card), "job-output-note").textContent === "Waiting.", "the same card starts as Waiting.");
  emptyJob.status = "killed";
  api.attach(sameEmpty.card, emptyJob, true);
  ok(byClass(boxOf(sameEmpty.card), "job-output-note").textContent === "Stopped.", "the same empty result says Stopped. when the job is killed");
  ok(leafText(boxOf(sameEmpty.card)).indexOf("Waiting.") < 0, "the same empty result drops Waiting. when the job is killed");
  const sameText = cardWithTaps(doc);
  const sameJob = { id: "same-text", status: "running", title: "Same", output: "Same line" };
  api.attach(sameText.card, sameJob, true);
  ok(byClass(boxOf(sameText.card), "job-output-note").textContent === "Still working." && byClass(boxOf(sameText.card), "job-output-text").textContent === "Same line", "the same card starts as Still working.");
  sameJob.status = "done";
  api.attach(sameText.card, sameJob, true);
  const doneSame = boxOf(sameText.card);
  ok(byClass(doneSame, "job-output-text").textContent === "Same line", "the same result text stays when the job is done");
  ok(leafText(doneSame).indexOf("Still working.") < 0 && leafText(doneSame).indexOf("Nothing back yet.") < 0, "the same result drops Still working. when the job is done");

  const running = show({ id: "r", status: "out", offDesk: true, awaiting: "writeback", title: "Flyers", output: "" }, true);
  ok(byClass(running.node, "job-output-note").textContent === "Still working.", "a running job with nothing yet says Still working.");

  const runText = show({ id: "rt", status: "running", title: "Flyers", output: MULTI }, true);
  ok(byClass(runText.node, "job-output-note").textContent === "Still working.", "a running job with a result still says Still working.");
  ok(byClass(runText.node, "job-output-text").textContent === MULTI, "multi-line output keeps its line breaks");
  ok(byClass(runText.node, "job-output-text").style.whiteSpace === "pre-wrap", "multi-line output wraps as text");
  ok(byClass(runText.node, "job-output-text").style.maxHeight === "240px", "long output scrolls inside the box");

  const held = show({ id: "hd", status: "held", title: "Hold the table", draft: "Bring the cloth." }, true);
  ok(byClass(held.node, "job-output-note").textContent === "Waiting." && byClass(held.node, "job-output-text").textContent === "Bring the cloth.", "a waiting job shows its text under Waiting.");

  const done = show({ id: "d", status: "shipped", title: "Sent the flyers", output: "They are at the shop." }, true);
  ok(!leafText(done.node).some((t) => t === "Nothing back yet."), "done with output does not say nothing is back");
  ok(byClass(done.node, "job-output-text").textContent === "They are at the shop.", "done with output shows that text");
  const doneEmpty = show({ id: "de", status: "done", title: "Sent" }, true);
  ok(byClass(doneEmpty.node, "job-output-note").textContent === "Nothing back yet.", "done with nothing yet says Nothing back yet.");
  ok(!byClass(doneEmpty.node, "job-output-copy"), "done with nothing yet has no Copy");

  const killed = { id: "k", status: "killed", title: "Stopped job", output: "Partial note\nsecond line" };
  const stopped = show(killed, true);
  ok(killed.status === "killed", "reading a killed job does not change it");
  ok(byClass(stopped.node, "job-output-note").textContent === "Stopped.", "a killed job says Stopped.");
  ok(byClass(stopped.node, "job-output-text").textContent === "Partial note\nsecond line", "a killed job still shows the text it already had");
  ok(buttons(stopped.node).every((b) => b.textContent === "Copy"), "a killed job's Output box has no button but Copy");
  ok(leafText(stopped.node).join(" ").indexOf("Start again") < 0, "a killed job has no way to start again");
  const stoppedEmpty = show({ id: "ke", status: "stopped", title: "Halted" }, true);
  ok(byClass(stoppedEmpty.node, "job-output-note").textContent === "Stopped." && !byClass(stoppedEmpty.node, "job-output-copy"), "stopped with nothing yet says Stopped. and has no Copy");

  const order = show({ id: "o", status: "waiting", title: "Card", output: "from output", result: "from result", draft: "from draft", needLine: "SECRET-NEED", dispatch: { note: "SECRET-DISPATCH" } }, true);
  ok(byClass(order.node, "job-output-text").textContent === "from output", "a stored output wins over the draft");
  const needOnly = show({ id: "nl", status: "waiting", title: "Card", needLine: "SECRET-NEED", next: "SECRET-NEXT" }, true);
  const dispatchOnly = show({ id: "dp", status: "waiting", title: "Card", dispatch: { note: "SECRET-DISPATCH" } }, true);
  ok(leafText(needOnly.node).join("\n").indexOf("SECRET-NEED") < 0 && leafText(needOnly.node).join("\n").indexOf("SECRET-NEXT") < 0, "a need line is not output");
  ok(leafText(dispatchOnly.node).join("\n").indexOf("SECRET-DISPATCH") < 0, "a dispatch note is not output");
  const resultWins = show({ id: "rw", status: "shipped", title: "Card", result: "from result", draft: "from draft" }, true);
  ok(byClass(resultWins.node, "job-output-text").textContent === "from result", "a stored result wins over the draft");
  const titleSkip = show({ id: "ts", status: "waiting", title: "Call the printer", draft: "Call the printer" }, true);
  ok(!byClass(titleSkip.node, "job-output-text"), "output that only repeats the title is left out");

  const structured = show({ id: "st", status: "shipped", title: "List", output: { summary: "Bag one\nBag two", code: "E123", sha: "abc" } }, true);
  ok(byClass(structured.node, "job-output-text").textContent === "Bag one\nBag two", "structured output shows its text, not a code");
  const lines = show({ id: "ln", status: "shipped", title: "List", output: ["Bag one", "Bag two"] }, true);
  ok(byClass(lines.node, "job-output-text").textContent === "Bag one\nBag two", "a list of lines stays one line each");
  const ai = show({ id: "ai", status: "out", offDesk: true, title: "Card", agentDraft: { text: "Desk draft", name: "Helper AI" } }, true);
  ok(byClass(ai.node, "job-output-text").textContent === "Desk draft", "a desk draft is shown as output text");
  ok(leafText(ai.node).join(" ").indexOf("Helper AI") < 0, "a desk draft does not show a crew name");

  const hostile = show({ id: "x", status: "shipped", title: "Card", output: HOSTILE }, true);
  const body = byClass(hostile.node, "job-output-text");
  ok(body && body.textContent === HOSTILE && body.children.length === 0, "hostile output is text, not markup");
  ok(tagsOf(hostile.node).indexOf("SCRIPT") < 0 && tagsOf(hostile.node).indexOf("IMG") < 0, "hostile output creates no script or image");
  ok(!hostile.node.unsafeHtml, "the Output box does not take raw markup");

  const longJob = show({ id: "lg", status: "shipped", title: "Card", output: LONG }, true);
  const longBody = byClass(longJob.node, "job-output-text");
  ok(longBody && longBody.textContent === LONG && longBody.textContent.length > 60, "very long output is kept in full");

  const taps = waiting.shell;
  ok(taps.yes.parentNode === taps.row && taps.stop.parentNode === taps.row && taps.kill.parentNode === taps.row, "Yes, Stop, and Kill stay in their own row");
  ok(boxOf(taps.card).parentNode === taps.card && taps.row.children.indexOf(boxOf(taps.card)) < 0, "the Output box is not inside the Yes / Stop / Kill row");
  ok(!taps.yes.disabled && !taps.stop.disabled && !taps.kill.disabled, "Yes, Stop, and Kill stay enabled");
  taps.fire(taps.yes); taps.fire(taps.stop); taps.fire(taps.kill);
  ok(taps.taps().yes === 1 && taps.taps().stop === 1 && taps.taps().kill === 1, "Yes, Stop, and Kill still receive their clicks");
  ok(waiting.fetches === 0 && stopped.fetches === 0, "showing Output does not call the desk");

  const freshJob = { id: "f", status: "shipped", title: "Card", output: "one" };
  const freshShell = cardWithTaps(doc);
  api.attach(freshShell.card, freshJob, true);
  ok(api.fresh(freshShell.card, freshJob, true) === true, "an unchanged output stays put");
  ok(api.fresh(freshShell.card, { id: "f", status: "shipped", title: "Card", output: "two" }, true) === false, "a changed output is noticed");
  ok(api.fresh(freshShell.card, freshJob, false) === false, "a non-owner is noticed");
  const again = api.attach(taps.card, { id: "w", status: "waiting", title: "Oak dresser" }, false);
  ok(again === null && !boxOf(taps.card), "a seat that is no longer the owner loses the Output box");
  ok(taps.yes.parentNode === taps.row && taps.stop.parentNode === taps.row, "taking Output away leaves Yes and Stop where they were");

  const copyShell = show({ id: "cp", status: "shipped", title: "Card", output: MULTI + "\n" + LONG.slice(0, 80) }, true);
  const copyBtn = byClass(copyShell.node, "job-output-copy");
  ok(copyBtn && copyBtn.textContent === "Copy" && copyBtn.type === "button" && copyBtn.parentNode === copyShell.node, "Copy sits inside the Output box");
  let copied = null;
  page.sandbox.navigator.clipboard = { writeText(t) { copied = t; return Promise.resolve(); } };
  (copyBtn.listeners.click || []).forEach((fn) => fn({ target: copyBtn, preventDefault() {}, stopPropagation() {} }));
  return Promise.resolve().then(() => {
    ok(copied === MULTI + "\n" + LONG.slice(0, 80), "Copy takes the full output, line breaks included");
    ok(copyBtn.textContent === "Copied.", "Copy says Copied. after it works");
    const css = doc.getElementById("job-output-css");
    ok(css && css.textContent.indexOf(".kill") < 0 && css.textContent.indexOf("queue-controls") < 0 && css.textContent.indexOf("q-yes") < 0 && css.textContent.indexOf("q-stop") < 0, "Output styles do not touch Yes, Stop, or Kill");
    const cover = cssFaults(css && css.textContent);
    ok(!cover.length, "Output styles stay on the Output box (" + cover.join(", ") + ")");
    ok(src.indexOf("innerHTML") < 0 && src.indexOf("insertAdjacentHTML") < 0, "output text is not written as markup");
    const shown = ["Output", "Still working.", "Waiting.", "Nothing back yet.", "Stopped.", "Copy", "Copied."];
    shown.forEach((s) => ok(src.indexOf(JSON.stringify(s)) >= 0, "visible words include " + JSON.stringify(s)));
    ok(!/\b(PASS|FAIL|SHA|Doer|Worker|Rail)\b/.test(shown.join(" ")), "visible words stay in plain English");
    return bad;
  });
}

function answerFor(state) {
  return (call) => {
    const url = String(call.url || "");
    if (url.indexOf("/api/queues") >= 0) return { status: 200, body: { ok: true, queues: [] } };
    if (url.indexOf("/api/desks") >= 0) return { status: 200, body: { ok: true, owned: state.owned, member: state.member, desks: [] } };
    if (call.method === "POST" && url.indexOf("/api/jobs") >= 0) {
      state.posts.push(String(call.body || ""));
      try {
        const body = JSON.parse(call.body || "{}");
        if (body.action === "kill") state.jobs.forEach((j) => { if (String(j.id) === String(body.id)) j.status = "killed"; });
      } catch (e) {}
      return { status: 200, body: { ok: true } };
    }
    if (url.indexOf("/api/jobs") >= 0) return { status: 200, body: { ok: true, jobs: JSON.parse(JSON.stringify(state.jobs)) } };
    return { status: 200, body: { ok: true } };
  };
}

function startQueue(jobSrc, queueSrc, state, opts) {
  const document = makeDocument();
  const calls = [];
  const timers = [];
  let timerId = 0;
  const sandbox = {
    document,
    localStorage: memStore(opts.local || { aia_session: "sess-output", aia_name: "Ann", aia_role: "helper" }),
    sessionStorage: memStore({}),
    navigator: { clipboard: { writeText: () => Promise.resolve() } },
    location: { href: "http://127.0.0.1/desk.html", pathname: "/desk.html", search: "", hash: "" },
    history: { pushState() {} },
    URL, URLSearchParams, JSON, Object, Array, String, Number, Promise, Error, TypeError, Math, Date,
    encodeURIComponent, decodeURIComponent, console,
    AbortController,
    setTimeout(fn, ms) {
      const id = ++timerId;
      timers.push({ id, fn, ms: ms || 0, cleared: false });
      return id;
    },
    clearTimeout(id) { timers.forEach((t) => { if (t.id === id) t.cleared = true; }); },
    setInterval() { return 1; },
    clearInterval() {},
    queueMicrotask: typeof queueMicrotask === "function" ? queueMicrotask : (fn) => Promise.resolve().then(fn),
    MutationObserver: function MutationObserver() {},
    scrollX: 0, scrollY: 0, scrollTo() {},
    fetch(url, init) {
      const call = { url: String(url), method: String((init && init.method) || "GET").toUpperCase(), body: init && init.body ? String(init.body) : "" };
      calls.push(call);
      const r = answerFor(state)(call);
      return Promise.resolve({ ok: r.status >= 200 && r.status < 300, status: r.status, json: () => Promise.resolve(r.body) });
    },
    addEventListener() {},
    AIADesks: { slugify: (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40), add() {}, list: () => [], open() {} }
  };
  sandbox.MutationObserver.prototype = { observe() {}, disconnect() {} };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(jobSrc, sandbox, { filename: "job-output.js", timeout: 2000 });
  vm.runInContext(queueSrc, sandbox, { filename: "queue-login.js", timeout: 2000 });
  const errors = [];
  (document.listeners.DOMContentLoaded || []).forEach((fn) => {
    Promise.resolve().then(fn).catch((e) => { errors.push(e); });
  });
  function articles() {
    const box = document.getElementById("queue-all-cards");
    const out = [];
    if (box) walk(box, (n) => { if (n.tagName === "ARTICLE") out.push(n); });
    return out;
  }
  function article(key) { return articles().find((n) => n.getAttribute("data-queue-card") === key) || null; }
  function click(el) {
    const list = document.getElementById("queue-all-cards");
    const fns = (list && list.listeners && list.listeners.click) || [];
    const tasks = [];
    fns.forEach((fn) => {
      try {
        const r = fn({ target: el, preventDefault() {}, stopPropagation() {} });
        if (r && typeof r.then === "function") tasks.push(r.catch((e) => { errors.push(e); }));
      } catch (e) { errors.push(e); }
    });
    return Promise.all(tasks);
  }
  return { document, sandbox, calls, errors, articles, article, click, timers };
}

const tick = () => new Promise((r) => setImmediate(r));
async function settle(n) { for (let i = 0; i < (n || 40); i++) await tick(); }

function plantCard(document, parent, id) {
  const art = document.createElement("article");
  art.setAttribute("data-job", id);
  const row = document.createElement("div");
  row.className = "queue-controls";
  row.setAttribute("data-queue-controls", "yes,stop,kill");
  ["Yes", "Stop", "Kill"].forEach((name) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = name;
    b.className = name === "Yes" ? "go" : (name === "Stop" ? "kill" : "edit");
    row.appendChild(b);
  });
  art.appendChild(row);
  parent.appendChild(art);
  return art;
}

async function runPainter(src) {
  const bad = [];
  function ok(cond, msg) { if (!cond) bad.push(msg); }
  async function paintAs(local) {
    const page = bootOutput(src, {
      ready: "complete",
      local: memStore(local),
      card() { return ""; }
    });
    const doc = page.document;
    const recent = doc.createElement("div");
    recent.id = "recent";
    doc.body.appendChild(recent);
    const queue = doc.getElementById("queue");
    const q = plantCard(doc, queue, "q1");
    const r = plantCard(doc, recent, "r1");
    page.sandbox.card({ id: "q1", status: "waiting", title: "Queue card", output: "QUEUE-SECRET" });
    page.sandbox.card({ id: "r1", status: "shipped", title: "Recent card", output: "RECENT-SECRET" });
    await settle(5);
    return { q, r };
  }
  try {
    const helper = await paintAs({ aia_role: "employee", aia_kind: "employee" });
    [helper.q, helper.r].forEach((card) => {
      const where = card.getAttribute("data-job") === "q1" ? "queue" : "recent";
      ok(!boxOf(card), "a helper sees no Output on the " + where + " card");
      ok(leafText(card).join("\n").indexOf("QUEUE-SECRET") < 0 && leafText(card).join("\n").indexOf("RECENT-SECRET") < 0, "a helper's " + where + " card has no output text");
      const row = card.children.find((c) => c.getAttribute && c.getAttribute("data-queue-controls") !== null);
      ok(stillShown(row), "a helper's " + where + " taps stay visible");
    });
    const owner = await paintAs({ aia_role: "owner", aia_kind: "owner" });
    ok(boxOf(owner.q) && byClass(boxOf(owner.q), "job-output-text").textContent === "QUEUE-SECRET", "the owner sees Output on the queue card");
    ok(boxOf(owner.r) && byClass(boxOf(owner.r), "job-output-text").textContent === "RECENT-SECRET", "the owner sees Output on the recent card");
    [owner.q, owner.r].forEach((card) => {
      const row = card.children.find((c) => c.getAttribute && c.getAttribute("data-queue-controls") !== null);
      const yes = row && row.children.find((b) => b.textContent === "Yes");
      const stop = row && row.children.find((b) => b.textContent === "Stop");
      const kill = row && row.children.find((b) => b.textContent === "Kill");
      ok(stillShown(row) && stillShown(yes) && stillShown(stop) && stillShown(kill), "owner taps stay visible on " + card.getAttribute("data-job"));
      ok(boxOf(card).parentNode === card && row.parentNode === card, "Output does not sit inside the taps on " + card.getAttribute("data-job"));
    });
  } catch (e) {
    bad.push("desk card painter did not run: " + (e && (e.stack || e.message || e)));
  }
  return bad;
}

async function runSheet(jobSrc, cardSrc) {
  const bad = [];
  function ok(cond, msg) { if (!cond) bad.push(msg); }
  const secret = "SHEET-SECRET-OUTPUT";
  async function openAs(storage, roleName) {
    const document = makeDocument();
    const sandbox = {
      document,
      localStorage: memStore(storage),
      sessionStorage: memStore({}),
      location: { href: "http://127.0.0.1/desk.html", pathname: "/desk.html", search: "", hash: "" },
      URLSearchParams,
      encodeURIComponent,
      console,
      setTimeout() { return 1; },
      clearTimeout() {},
      setInterval() { return 1; },
      clearInterval() {},
      queueMicrotask: typeof queueMicrotask === "function" ? queueMicrotask : (fn) => Promise.resolve().then(fn),
      MutationObserver: function MutationObserver() {},
      JSON, Object, Array, String, Number, Promise, Error, RegExp, Math, Date,
      role: roleName,
      JOBS: [{ id: "sheet1", title: "Sheet card", status: "waiting", draft: "plain draft", output: secret }],
      FIELDS: [],
      PEOPLE: [],
      labelStatus(s) { return String(s || ""); },
      esc(s) {
        return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
      },
      api: async () => ({ data: { workspace: { people: [] } } }),
      load: async () => {}
    };
    sandbox.MutationObserver.prototype = { observe() {}, disconnect() {} };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(jobSrc, sandbox, { filename: "job-output.js", timeout: 2000 });
    vm.runInContext(cardSrc, sandbox, { filename: "desk-card.js", timeout: 2000 });
    await sandbox.openJob("sheet1");
    const sheet = document.getElementById("sheet-card");
    return { sheet, box: sheet && boxOf(sheet), text: sheet ? leafText(sheet).join("\n") : "" };
  }
  try {
    const helper = await openAs({ aia_role: "employee", aia_kind: "employee" }, "employee");
    ok(!helper.box && helper.text.indexOf(secret) < 0, "a helper's open card shows no Output");
    const visitor = await openAs({}, "");
    ok(!visitor.box && visitor.text.indexOf(secret) < 0, "a visitor's open card shows no Output");
    const blankKind = await openAs({ aia_kind: "" }, "");
    ok(!blankKind.box && blankKind.text.indexOf(secret) < 0, "an empty seat kind shows no Output");
    const owner = await openAs({ aia_role: "owner", aia_kind: "owner" }, "owner");
    ok(!!owner.box && byClass(owner.box, "job-output-text").textContent === secret, "the owner's open card shows Output");
  } catch (e) {
    bad.push("open card did not run: " + (e && (e.stack || e.message || e)));
  }
  return bad;
}

async function runQueue(jobSrc, queueSrc) {
  const bad = [];
  function ok(cond, msg) { if (!cond) bad.push(msg); }
  const multi = "Flyers moved.\nDoor 2 is open.";
  const state = {
    owned: [{ slug: "north", name: "North", yours: "own" }],
    member: [{ slug: "south", name: "South", yours: "member" }],
    posts: [],
    jobs: [
      { id: "run1", title: "Run north", slug: "north", status: "out", offDesk: true, awaiting: "writeback", output: multi, draft: "short draft", needs: [] },
      { id: "need1", title: "Needs north", slug: "north", status: "waiting", decide: true, needs: [{ id: "yes" }, { id: "stop" }, { id: "kill" }], draft: "Please check the door.", output: "" },
      { id: "wait1", title: "Wait north", slug: "north", status: "waiting", needs: [] },
      { id: "south1", title: "Run south", slug: "south", status: "out", offDesk: true, draft: "SECRET-SOUTH-OUTPUT", needs: [] }
    ]
  };
  let page;
  try { page = startQueue(jobSrc, queueSrc, state, {}); }
  catch (e) { bad.push("queue did not boot: " + (e && (e.stack || e.message || e))); return bad; }
  await settle(50);
  if (page.errors.length) bad.push("queue boot error: " + page.errors[0]);
  const run = page.article("run1@north");
  const need = page.article("need1@north");
  const wait = page.article("wait1@north");
  const south = page.article("south1@south");
  ok(!!run && !!need && !!wait && !!south, "the queue painted the four open cards");
  const runBox = run && boxOf(run);
  ok(runBox && byClass(runBox, "job-output-text") && byClass(runBox, "job-output-text").textContent === multi, "the owner's running card shows the full output");
  ok(runBox && byClass(runBox, "job-output-note").textContent === "Still working.", "the owner's running card says Still working.");
  let clipped = null;
  if (run) walk(run, (n) => { if (n.getAttribute && n.getAttribute("data-queue-part") === "output") clipped = n; });
  ok(clipped && clipped.hidden === true, "the short output line is tucked away so it is not shown twice");
  const stop = run && buttons(run).find((b) => b.getAttribute("data-queue-stop") !== null);
  ok(stop && stop.parentNode !== runBox && !stop.disabled && stopChainShown(stop, run), "Stop on a running card stays outside Output, and every part around it stays visible");
  ok(need && boxOf(need) && byClass(boxOf(need), "job-output-text").textContent === "Please check the door.", "a waiting card shows its text");
  const needBtns = need ? {
    yes: buttons(need).find((b) => b.getAttribute("data-queue-yes") !== null),
    stop: buttons(need).find((b) => b.getAttribute("data-queue-stop") !== null),
    kill: buttons(need).find((b) => b.getAttribute("data-queue-kill") !== null)
  } : {};
  ok(needBtns.yes && needBtns.stop && needBtns.kill, "Yes, Stop, and Kill are still on the waiting card");
  ok([needBtns.yes, needBtns.stop, needBtns.kill].every((b) => b && b.parentNode !== boxOf(need) && boxOf(need).parentNode !== b.parentNode), "Yes, Stop, and Kill are outside the Output box");
  ok(wait && boxOf(wait) && byClass(boxOf(wait), "job-output-note").textContent === "Waiting.", "a waiting card with nothing yet says Waiting.");
  const southText = south ? leafText(south).join("\n") : "";
  ok(south && !boxOf(south) && southText.indexOf("SECRET-SOUTH-OUTPUT") < 0, "a desk this seat does not own shows no Output");
  const newer = "Flyers moved to the side door.";
  state.jobs.forEach((j) => { if (j.id === "run1") j.output = newer; });
  const live = (page.timers || []).filter((t) => !t.cleared && t.ms >= 15000);
  ok(live.length > 0, "the queue schedules another read");
  if (live.length) live[live.length - 1].fn();
  await settle(40);
  const repainted = page.article("run1@north");
  const repaintBox = repainted && boxOf(repainted);
  const repaintBody = repaintBox && byClass(repaintBox, "job-output-text");
  ok(repaintBody && repaintBody.textContent === newer, "a new poll shows the new output");
  const repaintStop = repainted && buttons(repainted).find((b) => b.getAttribute("data-queue-stop") !== null);
  ok(repaintStop && repaintStop.parentNode !== repaintBox && stopChainShown(repaintStop, repainted), "Stop and every part around it stay visible after the new output");
  if (needBtns.yes) await page.click(needBtns.yes);
  await settle(20);
  ok(state.posts.some((p) => p.indexOf('"action":"ship"') >= 0), "Yes still sends");
  if (needBtns.stop) await page.click(needBtns.stop);
  await settle(5);
  const sheet = page.document.getElementById("sheet");
  ok(sheet && sheet.classList.contains("on"), "Stop still opens its check");
  let confirm = null;
  walk(page.document.getElementById("sheet-card"), (n) => {
    if (!confirm && n.getAttribute && n.getAttribute("data-queue-stop-confirm") !== null) confirm = n;
  });
  if (confirm) (confirm.listeners.click || []).forEach((fn) => { try { const r = fn({ target: confirm }); if (r && r.then) r.catch((e) => page.errors.push(e)); } catch (e) { page.errors.push(e); } });
  await settle(20);
  ok(state.posts.some((p) => p.indexOf('"action":"kill"') >= 0), "Stop still confirms");
  ok(state.jobs.every((j) => j.id !== "need1" || j.status === "killed"), "a killed job stays killed");
  ok(!state.posts.some((p) => /"action"\s*:\s*"(waiting|unkill|revive)"/.test(p)), "nothing tries to undo a kill");
  if (needBtns.kill) {
    const killCard = page.article("need1@north");
    const killBtn = killCard && buttons(killCard).find((b) => b.getAttribute("data-queue-kill") !== null);
    if (killBtn) {
      await page.click(killBtn);
      ok(page.document.getElementById("sheet").classList.contains("on"), "Kill still opens its check");
    }
  }
  const runNow = page.article("run1@north");
  const copy = runNow && byClass(boxOf(runNow) || runNow, "job-output-copy");
  const postsBefore = state.posts.length;
  if (copy) {
    let bubbled = false;
    (copy.listeners.click || []).forEach((fn) => fn({ target: copy, preventDefault() {}, stopPropagation() { bubbled = true; } }));
    await page.click(copy);
    await settle(5);
    ok(bubbled, "Copy does not fall through to the card taps");
    ok(state.posts.length === postsBefore, "Copy does not send anything");
  } else bad.push("running card has no Copy");
  const signedOut = startQueue(jobSrc, queueSrc, { owned: [], member: [], posts: [], jobs: state.jobs }, { local: {} });
  await settle(30);
  ok(!signedOut.articles().length || signedOut.articles().every((a) => !boxOf(a)), "a visitor who is signed out sees no Output");
  ok(queueSrc.indexOf("ownsDesk(cardDesk(j))") >= 0, "the queue asks the desk owner, not a stored role name");
  return bad;
}

function runWiring(files) {
  const bad = [];
  function ok(cond, msg) { if (!cond) bad.push(msg); }
  const nav = files["desk-nav.js"] || "";
  const card = files["desk-card.js"] || "";
  const queue = files["queue-login.js"] || "";
  const job = files["job-output.js"] || "";
  const jobAt = nav.indexOf('loadQueue("job-output.js"');
  const queueAt = nav.indexOf('loadQueue("queue-login.js"');
  ok(jobAt >= 0 && queueAt > jobAt, "the desk loads Output before the queue paints");
  ok(nav.indexOf('name === "job-output.js"') >= 0, "Output loads in order with the queue");
  ok(card.indexOf('AIAJobOutput.attach(document.getElementById("sheet-card"), j, seatOwns)') >= 0, "the open card asks for Output");
  ok(queue.indexOf("noteJobOutput(card, j);") >= 0 && queue.indexOf("noteJobOutput(el, j);") >= 0, "queue cards ask for Output when they paint and when they update");
  ok(job.indexOf("api/") < 0, "Output adds no api route");
  ok(!/\bCollect\b/.test(job), "Collect stays untouched");
  return bad;
}

async function suite(files) {
  const unit = await runUnit(files["job-output.js"]);
  const painter = await runPainter(files["job-output.js"]);
  const sheet = await runSheet(files["job-output.js"], files["desk-card.js"]);
  const queue = await runQueue(files["job-output.js"], files["queue-login.js"]);
  const wiring = runWiring(files);
  return unit.concat(painter, sheet, queue, wiring);
}

function apply(text, find, repl) {
  if (text.indexOf(find) < 0) return { error: "ANCHOR GONE" };
  if (text.indexOf(find) !== text.lastIndexOf(find)) return { error: "ANCHOR NOT UNIQUE" };
  return { text: text.replace(find, repl) };
}

const MUTANT_LIST = [
  ["helper treated as owner", "job-output.js", 'return role === "owner" || kind === "owner";', 'return role === "owner" || kind === "owner" || role === "helper";'],
  ["owner gate inverted", "job-output.js", "    if (owner !== true) return null;\n", "    if (owner === true) return null;\n"],
  ["old Output box stays for a non-owner", "job-output.js", "    if (owner !== true) {\n      if (old && old.parentNode) old.parentNode.removeChild(old);\n      return null;\n    }\n", "    if (owner !== true) return null;\n"],
  ["output written as markup", "job-output.js", "      body.textContent = view.text;", "      body.innerHTML = view.text;"],
  ["line breaks collapsed", "job-output.js", "      return flat;", "      return flat.replace(/\\s+/g, \" \");"],
  ["long output cut off", "job-output.js", "      return flat;", "      return flat.length > 60 ? flat.slice(0, 60) : flat;"],
  ["killed job says Killed", "job-output.js", 'var STOPPED = "Stopped.";', 'var STOPPED = "Killed";'],
  ["done with nothing says nothing", "job-output.js", 'if (phase === "done") return text ? "" : EMPTY_DONE;', 'if (phase === "done") return "";'],
  ["waiting and running notes swapped", "job-output.js", "return runningLike(job) ? WORKING : WAITING;", "return runningLike(job) ? WAITING : WORKING;"],
  ["need line used as output", "job-output.js", "var list = [job.output, job.result, job.draft, ai, job.followNote, lastRec(job)];", "var list = [job.output, job.result, job.draft, ai, job.followNote, lastRec(job), job.needLine];"],
  ["title repeated as output", "job-output.js", 'if (flat.replace(/\\s+/g, " ").trim() === title) continue;', "if (false) continue;"],
  ["killed job can be started again", "job-output.js", "    if (view.copy) {", "    if (view.phase === \"stopped\") {\n      var again = doc.createElement(\"button\");\n      again.type = \"button\";\n      again.textContent = \"Start again\";\n      box.appendChild(again);\n    }\n    if (view.copy) {"],
  ["killed job is un-killed", "job-output.js", "    var view = viewOf(job, true);", "    if (job && job.status === \"killed\") job.status = \"waiting\";\n    var view = viewOf(job, true);"],
  ["Output calls the desk", "job-output.js", "    var node = paint(doc, view);", "    try { fetch(\"/api/jobs\"); } catch (e) {}\n    var node = paint(doc, view);"],
  ["Output box moved into Yes / Stop / Kill", "job-output.js", "    if (before && before.parentNode === card && card.insertBefore) card.insertBefore(node, before);\n    else card.appendChild(node);", "    var controls = null;\n    var crowd = card.children || [];\n    for (var c = 0; c < crowd.length; c++) {\n      if (crowd[c] && crowd[c].getAttribute && crowd[c].getAttribute(\"data-queue-controls\") !== null) controls = crowd[c];\n    }\n    if (controls) controls.appendChild(node);\n    else if (before && before.parentNode === card && card.insertBefore) card.insertBefore(node, before);\n    else card.appendChild(node);"],
  ["Output styles hide Kill", "job-output.js", ".job-output-copy{display:inline-block;", ".job-output-copy{display:inline-block;.kill{display:none}"],
  ["label says PASS", "job-output.js", 'var LABEL = "Output";', 'var LABEL = "PASS";'],
  ["a changed output is left on the card", "job-output.js", "return haveSig === sigFor(job, owner);", "return true;"],
  ["every seat is treated as the owner", "queue-login.js", "box.attach(card, j, ownsDesk(cardDesk(j)));", "box.attach(card, j, true);"],
  ["no seat is treated as the owner", "queue-login.js", "box.attach(card, j, ownsDesk(cardDesk(j)));", "box.attach(card, j, false);"],
  ["queue cards never ask for Output", "queue-login.js", "    noteJobOutput(card, j);\n", ""],
  ["desk loads the queue before Output", "desk-nav.js", "    loadQueue(\"job-output.js\", \"data-aia-job-output\");\n", ""],
  ["open card never asks for Output", "desk-card.js", "      window.AIAJobOutput.attach(document.getElementById(\"sheet-card\"), j, seatOwns);\n", ""],
  ["open card treats every seat as the owner", "desk-card.js", "seatOwns = localStorage.getItem(\"aia_role\") === \"owner\" || localStorage.getItem(\"aia_kind\") === \"owner\";", "seatOwns = true;"],
  ["open card treats anyone who is not staff as the owner", "desk-card.js", "localStorage.getItem(\"aia_role\") === \"owner\" || localStorage.getItem(\"aia_kind\") === \"owner\"", "localStorage.getItem(\"aia_role\") !== \"employee\""],
  ["open card treats any seat kind as the owner", "desk-card.js", "localStorage.getItem(\"aia_role\") === \"owner\" || localStorage.getItem(\"aia_kind\") === \"owner\"", "!!localStorage.getItem(\"aia_kind\")"],
  ["desk cards treat every seat as the owner", "job-output.js", "attach(cards[i], remembered[id], ownerHere());", "attach(cards[i], remembered[id], true);"],
  ["desk cards drop Output for the owner", "job-output.js", "attach(cards[i], remembered[id], ownerHere());", "attach(cards[i], remembered[id], false);"],
  ["desk cards forget the job", "job-output.js", "          try { remember(job); } catch (e) {}", ""],
  ["recent cards are skipped", "job-output.js", "var roots = [\"queue\", \"recent\"];", "var roots = [\"queue\"];"],
  ["Output covers the card", "job-output.js", ".job-output{margin:8px 0;", ".job-output{position:fixed;inset:0;z-index:9999;margin:8px 0;"],
  ["Output hides the taps beside it", "job-output.js", ".job-output-copy{display:inline-block;", ".job-output~*{display:none}.job-output-copy{display:inline-block;"],
  ["Yes is hidden", "job-output.js", ".job-output-copy{display:inline-block;", ".go{visibility:hidden}.job-output-copy{display:inline-block;"],
  ["the tap row is hidden with the short output", "job-output.js", "el.getAttribute(\"data-queue-part\") === \"output\"", "el.getAttribute(\"data-queue-part\") === \"output\" || el.getAttribute(\"data-queue-controls\") !== null"],
  ["a new poll keeps the old output", "queue-login.js", "    if (window.AIAJobOutput && typeof AIAJobOutput.fresh === \"function\") {\n      try { if (AIAJobOutput.fresh(el, j, ownsDesk(cardDesk(j))) === false) return false; } catch (e) {}\n    }\n", ""],
  ["Output rule targets Yes", "job-output.js", ".job-output-label{", ".go{opacity:0}.job-output-label{"],
  ["Output rule sits next to Stop", "job-output.js", ".job-output-note{", ".job-output+.edit{color:inherit}.job-output-note{"],
  ["Output rule reaches the decide row", "job-output.js", ".job-output-text{", ".job-output~.sheet-decide{color:inherit}.job-output-text{"],
  ["Output rule uses :has", "job-output.js", ".job-output{margin:8px 0;", ".job-output:has(.go){color:inherit}.job-output{margin:8px 0;"],
  ["Output rule targets the decide row", "job-output.js", ".job-output-copy{display:inline-block;", ".edit{pointer-events:none}.sheet-decide{opacity:0}.job-output-copy{display:inline-block;"],
  ["taps are see-through and dead", "job-output.js", "    walk(card, function (el) {\n      if (el !== card && el.getAttribute && el.getAttribute(\"data-queue-part\") === \"output\") {", "    walk(card, function (el) {\n      if (el.getAttribute && el.getAttribute(\"data-queue-controls\") !== null && el.style) { el.style.opacity = 0; el.style.pointerEvents = \"none\"; }\n      if (el !== card && el.getAttribute && el.getAttribute(\"data-queue-part\") === \"output\") {"],
  ["taps are collapsed", "job-output.js", "    walk(card, function (el) {\n      if (el !== card && el.getAttribute && el.getAttribute(\"data-queue-part\") === \"output\") {", "    walk(card, function (el) {\n      if (el.style && /(^|\\s)(go|kill|edit)(\\s|$)/.test(el.className || \"\")) el.style.visibility = \"collapse\";\n      if (el !== card && el.getAttribute && el.getAttribute(\"data-queue-part\") === \"output\") {"],
  ["repaint ignores the job status", "job-output.js", "    return view.phase + \"\\n\" + view.note + \"\\n\" + view.text;", "    return view.text;"],
  ["running taps fade to zero", "job-output.js", "    walk(card, function (el) {\n      if (el !== card && el.getAttribute && el.getAttribute(\"data-queue-part\") === \"output\") {", "    walk(card, function (el) {\n      if (el.getAttribute && el.getAttribute(\"data-queue-controls\") !== null && el.style) el.style.opacity = \"0\";\n      if (el !== card && el.getAttribute && el.getAttribute(\"data-queue-part\") === \"output\") {"],
  ["running taps fade to 0.00", "job-output.js", "    walk(card, function (el) {\n      if (el !== card && el.getAttribute && el.getAttribute(\"data-queue-part\") === \"output\") {", "    walk(card, function (el) {\n      if (el.getAttribute && el.getAttribute(\"data-queue-controls\") !== null && el.style) el.style.opacity = \"0.00\";\n      if (el !== card && el.getAttribute && el.getAttribute(\"data-queue-part\") === \"output\") {"],
  ["running taps scale away", "job-output.js", "    walk(card, function (el) {\n      if (el !== card && el.getAttribute && el.getAttribute(\"data-queue-part\") === \"output\") {", "    walk(card, function (el) {\n      if (el.getAttribute && el.getAttribute(\"data-queue-controls\") !== null && el.style) el.style.transform = \"scale(0)\";\n      if (el !== card && el.getAttribute && el.getAttribute(\"data-queue-part\") === \"output\") {"]
];

async function main() {
  const files = {};
  FILES.forEach((rel) => { files[rel] = read(rel); });
  if (!MUTANTS) {
    const bad = await suite(files);
    if (bad.length) {
      bad.forEach((m) => console.error("FAIL " + m));
      console.error(bad.length + " failed");
      process.exit(1);
    }
    console.log("ok  job output view");
    console.log("passed");
    return;
  }
  const control = await suite(files);
  if (control.length) {
    control.forEach((m) => console.error("FAIL control: " + m));
    process.exit(1);
  }
  console.log("control | PASS");
  let caught = 0;
  for (const row of MUTANT_LIST) {
    const copy = Object.assign({}, files);
    const applied = apply(copy[row[1]], row[2], row[3]);
    if (applied.error) {
      console.error("FAIL mutant not applied: " + row[0] + " (" + applied.error + ")");
      process.exit(1);
    }
    copy[row[1]] = applied.text;
    let bad = [];
    try { bad = await suite(copy); }
    catch (e) { bad = ["threw " + (e && e.message)]; }
    if (!bad.length) {
      console.error("FAIL mutant survived: " + row[0]);
      process.exit(1);
    }
    caught += 1;
    console.log("caught | " + row[0]);
  }
  console.log("mutants " + caught + " / " + MUTANT_LIST.length + " caught");
}

main().catch((e) => { console.error("FAIL " + (e && (e.stack || e.message || e))); process.exit(1); });
