#!/usr/bin/env node
// Records one How-to video of the desk in headless Chrome.
//
// Safety, on every run:
// - Every request that is not a read (POST, PUT, PATCH, DELETE, ...) gets a
//   fake success here and never reaches the server. Nothing is created,
//   changed, sent or charged. The proof goes to guard.json.
// - Service workers are blocked so no request can slip past the guard.
// - Private words are blurred before a frame is drawn: desk names, card
//   titles and bodies, people, emails and codes.
//
// Needs a signed-in browser state file made outside this repo (WATCH_STATE).
// Usage: WATCH_STATE=... WATCH_WORK=/tmp/watch node scripts/watch/record.js drop-work
"use strict";
const fs = require("fs");
const path = require("path");
const T = require("./tutorials");

function loadPlaywright() {
  if (process.env.PLAYWRIGHT_CORE) return require(process.env.PLAYWRIGHT_CORE);
  return require("playwright-core");
}
const { chromium } = loadPlaywright();

const slug = process.argv[2];
const t = T[slug];
if (!t) { console.error("Unknown video: " + slug); process.exit(1); }
// No default host: say where to record. Only this computer is allowed unless WATCH_ALLOW_LIVE=1 is set on purpose.
const gate = require("./gate").hostGate(process.env.WATCH_HOST, process.env);
if (!gate.ok) { console.error(gate.say); process.exit(1); }
const BASE = gate.base;
const LIVE = process.env.WATCH_ALLOW_LIVE === "1";
const sameHost = require("./gate").sameHost;
// Desk owner code for the blur pattern. Read from the environment, never printed.
const SECRET = process.env.AIA_DESK_OWNER_CODE || "";
if (!t.signedOut && !SECRET) { console.error("Set AIA_DESK_OWNER_CODE so the code is blurred if it ever shows."); process.exit(1); }
const STATE = process.env.WATCH_STATE;
const CHROME = process.env.CHROME || "/usr/bin/google-chrome";
const work = path.join(process.env.WATCH_WORK || "/tmp/watch", slug);
const voice = JSON.parse(fs.readFileSync(path.join(work, "voice.json"), "utf8"));
const GAP = t.gap || 2200; // quiet time after each line, in ms
const W = 390, H = 844, SCALE = 2;

// Spots that show the desk name, people or real card words.
const BLUR = [
  "#who-chip", "#who-line", "#queue-desk-buttons button", ".queue-id-desk", ".queue-history li",
  "#pack-chips button", "#desk-ais", "#aia-wallet", "#drop-on b", "#desk-on", "#desk-chips button",
"#cs-desk-name", ".rec-blur"
];
const CARD_TEXT = ":is(article.item, article.q-card, .q-card) button[data-queue-desk], .queue-history li";

function pageSetup(opts) {
  const blurList = opts.blur, cardText = opts.card;
  // Runs in the page before its own scripts.
  const css = blurList.join(",") + "{filter:blur(7px)!important}" +
    cardText + "{filter:blur(6px)!important}" +
    "#rec-ring{position:fixed;z-index:2147483647;pointer-events:none;border:4px solid #f59e0b;border-radius:14px;box-shadow:0 0 0 4px rgba(245,158,11,.35);transition:opacity .25s;opacity:0}" +
    "#rec-dot{position:fixed;z-index:2147483647;pointer-events:none;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;background:rgba(245,158,11,.55);border:3px solid #fff;opacity:0;transform:scale(.6);transition:opacity .2s,transform .2s}";
  // The blur goes in at document start, before anything is painted, so no frame shows a name unblurred.
  const blurStyle = document.createElement("style");
  blurStyle.id = "rec-blur-style";
  blurStyle.textContent = css;
  function putStyle() {
    const root = document.head || document.documentElement;
    if (!root) return false;
    root.appendChild(blurStyle);
    return true;
  }
  // At the very first moment the page may have no root yet; wait for it, still before any paint.
  if (!putStyle()) {
    const waitRoot = new MutationObserver(function () { if (putStyle()) waitRoot.disconnect(); });
    waitRoot.observe(document, { childList: true });
  }
  // Words that name this desk or a person-made pack: wrap them so they blur.
  // The desk owner code is not written here. It is passed in from the environment by the recorder.
  const secret = String(opts.secret || "").replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");
  const NAME = new RegExp("(\\S+\\.aia\\b|\\baia\\b" + (secret ? "|\\b" + secret + "\\b" : "") + "|[\\w.+-]+@[\\w-]+\\.[\\w.]+|(?:·\\s*)AIA\\b|\\bAIA(?=\\s*·)|\\bAIA(?=\\.\\s|\\.$))", "g");
  function wrap(root) {
    if (!root || !root.querySelectorAll) return;
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    const hits = [];
    let n;
    while ((n = walk.nextNode())) {
      const p = n.parentElement;
      if (!p || p.closest("script,style,.rec-blur,.brand-short,#rec-ring")) continue;
      NAME.lastIndex = 0;
      if (NAME.test(n.nodeValue)) hits.push(n);
    }
    hits.forEach(function (node) {
      const frag = document.createDocumentFragment();
      let last = 0;
      const s = node.nodeValue;
      NAME.lastIndex = 0;
      let m;
      while ((m = NAME.exec(s))) {
        frag.appendChild(document.createTextNode(s.slice(last, m.index)));
        const b = document.createElement("span");
        b.className = "rec-blur";
        b.textContent = m[0];
        frag.appendChild(b);
        last = m.index + m[0].length;
      }
      frag.appendChild(document.createTextNode(s.slice(last)));
      node.parentNode.replaceChild(frag, node);
    });
  }
  function boot() {
    const ring = document.createElement("div"); ring.id = "rec-ring";
    const dot = document.createElement("div"); dot.id = "rec-dot";
    document.body.appendChild(ring); document.body.appendChild(dot);
    wrap(document.body);
  }
  // Watch for new words from document start, not from DOMContentLoaded.
  new MutationObserver(function (ms) {
    ms.forEach(function (m) {
      if (m.type === "characterData") wrap(m.target.parentElement);
      else m.addedNodes.forEach(function (a) { if (a.nodeType === 1) wrap(a); else if (a.nodeType === 3) wrap(a.parentElement); });
    });
  }).observe(document, { childList: true, subtree: true, characterData: true });
  window.__recRing = function (x, y, w, h, tap) {
    const ring = document.getElementById("rec-ring");
    const dot = document.getElementById("rec-dot");
    if (!ring) return;
    ring.style.left = (x - 6) + "px"; ring.style.top = (y - 6) + "px";
    ring.style.width = (w + 4) + "px"; ring.style.height = (h + 4) + "px";
    ring.style.opacity = "1";
    if (tap) {
      dot.style.left = (x + w / 2) + "px"; dot.style.top = (y + h / 2) + "px";
      dot.style.opacity = "1"; dot.style.transform = "scale(1)";
      setTimeout(function () { dot.style.opacity = "0"; dot.style.transform = "scale(.6)"; }, 500);
    }
  };
  window.__recHide = function () { const r = document.getElementById("rec-ring"); if (r) r.style.opacity = "0"; };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
}

// Made-up answers for the requests the guard stops, so the screen shows
// what a person would see. None of this reaches the server.
// Practice cards: every card read (GET /api/jobs...) is answered from this
// list, so no real card ever reaches the screen. A drop adds its card here.
const practice = { cards: [], n: 0 };
function practiceCard(title, notes, kind, files) {
  practice.n += 1;
  const at = new Date(Date.now() - 60000 * practice.n).toISOString();
  const card = { id: "practice-" + practice.n, slug: "aia", workspace: "aia", desk: "aia", title: title, status: "waiting",
    notes: notes || "", kind: kind || "task", from: "Drop", createdAt: at, decide: true,
    needs: [{ id: "yes" }, { id: "stop" }, { id: "kill" }] };
  if (files && files.length) card.files = files;
  return card;
}
function practiceStart(slug) {
  if (slug === "drop-work" || slug === "drop-file") return [];
  return [practiceCard("Grocery list", "Milk, eggs, and bread for Friday.", "list")];
}

// A made-up sign-in answer so the clip goes straight to the Queue, like a real sign-in does.
// It reuses the recorder's own saved session; nothing is sent anywhere.
const loginAnswer = { value: null };
function loadLoginAnswer() {
  const saved = JSON.parse(fs.readFileSync(STATE, "utf8"));
  const origin = (saved.origins || []).find(function (o) { return BASE.indexOf(o.origin) === 0; }) || { localStorage: [] };
  const get = function (k) { const it = origin.localStorage.find(function (x) { return x.name === k; }); return it ? it.value : ""; };
  loginAnswer.value = { ok: true, workspace: { slug: get("aia_ws"), biz: "Your shop", name: "Your shop" },
    session: { token: get("aia_session") }, you: { role: "owner", name: "" } };
}

function fakeAnswer(pathname, body) {
  let a = {};
  try { a = JSON.parse(body || "{}"); } catch (e) { a = {}; }
  if (pathname === "/api/auth" && a.action === "login" && loginAnswer.value) return loginAnswer.value;
  if (pathname === "/api/desks" && a.action === "mine") {
    return { ok: true, owned: [{ slug: "aia", name: "aia", role: "owner", yours: "own" }] };
  }
  if (pathname === "/api/jobs" && a.action === "capture") {
    const card = practiceCard(a.title || "Card", a.notes, a.kind, a.files);
    practice.cards.unshift(card);
    return { ok: true, jobs: [card] };
  }
  if (pathname === "/api/desks" && a.action === "studio-draft") {
    return { ok: true, pack: {
      name: "Trash day helper",
      does: "Reminds you to take out the trash every Monday.",
      ais: [{ name: "Trash day helper", does: "Sends you a reminder every Monday morning." }],
      rules: ["Nothing goes out unless you send it yourself."]
    } };
  }
  if (pathname === "/api/upload") {
    let files = Array.isArray(a.files) ? a.files : [a];
    return { ok: true, files: files.map(function (f, i) { return { name: f.name, url: "/practice/file-" + i }; }) };
  }
  return { ok: true };
}

const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

async function main() {
  // Reads are fetched here with redirects off, so Chrome never follows a redirect on its own and unseen.
  // A redirect to another host is stopped; anything else is handed to the page as it came.
  async function readThrough(route, q) {
    // Follows redirects here, hop by hop, each hop fetched with redirects off, and checks every hop's host.
    // Chrome is never handed a 3xx, so it can never follow a later hop on its own and unseen.
    const hops = [];
    let url = q.url();
    for (let hop = 0; hop < 10; hop++) {
      let res;
      try { res = hop === 0 ? await route.fetch({ maxRedirects: 0 }) : await route.fetch({ url: url, maxRedirects: 0 }); }
      catch (e) { await route.abort("failed").catch(function () {}); return null; }
      const st = res.status();
      if (st < 300 || st >= 400) {
        if (hops.length === 0 || q.isNavigationRequest()) return { res: res, hops: hops, final: url };
        return { res: res, hops: [], final: url };
      }
      const loc = res.headers()["location"];
      if (!loc || [301, 302, 303, 307, 308].indexOf(st) < 0) return { res: res, hops: [], final: url };
      let next;
      try { next = new URL(loc, url); } catch (e) { next = null; }
      if (!LIVE && (!next || !sameHost(next.hostname, gate.host))) {
        const to = next ? next.hostname : "?";
        guard.blockedHosts.push(to); guard.blockedRedirects.push(to);
        await route.abort("blockedbyclient");
        return null;
      }
      hops.push({ status: st, location: next ? next.href : loc });
      url = next ? next.href : url;
    }
    await route.abort("blockedbyclient");
    return null;
  }
  // Hands the answer to Chrome. A page that was reached through redirects on the same site is shown at its final address.
  async function handOver(route, q, got) {
    if (got.hops.length && q.isNavigationRequest() && q.frame() === q.frame().page().mainFrame()) {
      const safe = JSON.stringify(got.final).split("<").join("\\u003c");
      return route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><script>location.replace(" + safe + ")</script>" });
    }
    return route.fulfill({ response: got.res });
  }
  // Second net, in Chrome itself: unless WATCH_ALLOW_LIVE=1, no name except the recorded site's own can be looked up.
  // A redirect that Chrome follows on its own can then not reach another host by name.
  const chromeArgs = ["--no-sandbox"];
  if (!LIVE) chromeArgs.push("--host-resolver-rules=" + require("./gate").resolverRules(gate.host));
  // A proxy set in the environment would look names up itself, past the rule above. So no proxy unless WATCH_ALLOW_LIVE=1.
  if (!LIVE) chromeArgs.push("--no-proxy-server");
  const browser = await chromium.launch({ executablePath: CHROME, args: chromeArgs });
  const ctx = await browser.newContext({
    viewport: { width: W, height: H }, deviceScaleFactor: SCALE,
    storageState: t.signedOut ? undefined : STATE,
    serviceWorkers: "block"
  });
  const guard = { intercepted: [], reads: 0, practiceReads: [], passedNonGet: [], blockedHosts: [], blockedRedirects: [] };
  practice.cards = practiceStart(slug);
  if (slug === "sign-in") loadLoginAnswer();
  await ctx.route("**/*", async function (route) {
    const q = route.request();
    const m = q.method();
    if (m === "GET" || m === "HEAD" || m === "OPTIONS") {
      const u = new URL(q.url());
      // Reads go only to the site being recorded. A redirect, a link or a script that points anywhere else is stopped here,
      // so a saved session can never reach another host. (Only WATCH_ALLOW_LIVE=1 lifts this.)
      if (!LIVE && !sameHost(u.hostname, gate.host)) { guard.blockedHosts.push(u.hostname); return route.abort("blockedbyclient"); }
      // Card reads: practice cards only. Named queues: none.
      if (u.pathname === "/api/jobs" || u.pathname.indexOf("/api/jobs/") === 0) {
        guard.practiceReads.push(u.pathname + u.search);
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, jobs: practice.cards }) });
      }
      if (u.pathname === "/api/queues") {
        guard.practiceReads.push(u.pathname);
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, queues: [] }) });
      }
      // Desk AI status: read it for real, then show it as able to draft on screen only.
      if (u.pathname === "/api/status" || u.pathname === "/api/health") {
        guard.practiceReads.push(u.pathname + " (Desk AI shown as on)");
        const got = await readThrough(route, q);
        if (!got) return;
        const res = got.res;
        let h = {};
        try { h = await res.json(); } catch (e) { h = {}; }
        h.automation = Object.assign({}, h.automation, { deskAi: { on: true, note: "A Desk AI can draft." } });
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(h) });
      }
      guard.reads++;
      const got = await readThrough(route, q);
      if (!got) return;
      return handOver(route, q, got);
    }
    const u = new URL(q.url());
    let action = "";
    try { action = (JSON.parse(q.postData() || "{}").action) || ""; } catch (e) { action = ""; }
    guard.intercepted.push({ method: m, path: u.pathname, action: action });
    return route.fulfill({ status: 200, contentType: "application/json", headers: { "x-watch-guard": "fake" }, body: JSON.stringify(fakeAnswer(u.pathname, q.postData())) });
  });
  // Web sockets follow the same rule.
  if (typeof ctx.routeWebSocket === "function") {
    await ctx.routeWebSocket(/.*/, function (ws) {
      let host = "";
      try { host = new URL(ws.url()).hostname; } catch (e) { host = ""; }
      if (!LIVE && !sameHost(host, gate.host)) { guard.blockedHosts.push(host); ws.close(); } else ws.connectToServer();
    });
  }
  // Second net: every non-read that got an answer must carry the guard mark.
  ctx.on("requestfinished", async function (req) {
    const m = req.method();
    if (m === "GET" || m === "HEAD" || m === "OPTIONS") return;
    const res = await req.response().catch(function () { return null; });
    const mark = res && res.headers()["x-watch-guard"];
    if (mark !== "fake") guard.passedNonGet.push(m + " " + req.url());
  });
  ctx.on("requestfailed", function (req) {
    const m = req.method();
    if (m !== "GET" && m !== "HEAD" && m !== "OPTIONS") guard.passedNonGet.push("failed? " + m + " " + req.url());
  });
  await ctx.addInitScript(pageSetup, { blur: BLUR, card: CARD_TEXT, secret: SECRET });

  const page = await ctx.newPage();
  // Sharp frames: Chrome's own screencast at full phone pixels.
  const frameDir = path.join(work, "frames");
  fs.rmSync(frameDir, { recursive: true, force: true });
  fs.mkdirSync(frameDir, { recursive: true });
  const frames = [];
  const cdp = await ctx.newCDPSession(page);
  cdp.on("Page.screencastFrame", function (f) {
    const file = path.join(frameDir, String(frames.length).padStart(5, "0") + ".jpg");
    fs.writeFileSync(file, Buffer.from(f.data, "base64"));
    frames.push({ file: file, at: f.metadata.timestamp });
    cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(function () {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: W * SCALE, maxHeight: H * SCALE, everyNthFrame: 1 });
  await page.goto(BASE + t.start, { waitUntil: "networkidle" }).catch(function () {});
  await sleep(1200);
  const h = helpers(page);
  if (process.env.WATCH_DEBUG) page.on("framenavigated", function (f) { if (f === page.mainFrame()) console.log("at " + new URL(f.url()).pathname); });
  if (ACTIONS[slug].before) await ACTIONS[slug].before(h);
  const t0 = Date.now();
  const marks = [];
  const steps = ACTIONS[slug].steps;
  for (let i = 0; i < voice.length; i++) {
    const s = Date.now();
    marks.push((s - t0) / 1000);
    if (i > 0 && steps[i - 1]) {
      try { await steps[i - 1](h); if (process.env.WATCH_SHOTS) await page.screenshot({ path: path.join(work, "step-" + i + ".png") }); } catch (e) {
        await page.screenshot({ path: path.join(work, "fail.png") }).catch(function () {});
        throw e;
      }
    }
    const want = voice[i].dur * 1000 + GAP;
    const spent = Date.now() - s;
    if (spent < want) await sleep(want - spent);
    await page.evaluate(function () { if (window.__recHide) window.__recHide(); }).catch(function () {});
  }
  await sleep(800);
  const end = (Date.now() - t0) / 1000;
  await cdp.send("Page.stopScreencast").catch(function () {});
  await ctx.close();
  await browser.close();
  // A concat list: each frame shows until the next one, from t0 to the end.
  const start = t0 / 1000;
  let list = "ffconcat version 1.0\n";
  let first = 0;
  for (let i = 0; i < frames.length; i++) if (frames[i].at <= start) first = i;
  for (let i = first; i < frames.length; i++) {
    const from = Math.max(frames[i].at, start);
    const to = i + 1 < frames.length ? frames[i + 1].at : start + end;
    if (to <= from) continue;
    list += "file '" + frames[i].file + "'\nduration " + (to - from).toFixed(3) + "\n";
  }
  list += "file '" + frames[frames.length - 1].file + "'\n";
  const raw = path.join(work, "frames.txt");
  fs.writeFileSync(raw, list);
  fs.writeFileSync(path.join(work, "timing.json"), JSON.stringify({ raw: raw, frames: frames.length, marks: marks, end: end }, null, 2));
  fs.writeFileSync(path.join(work, "guard.json"), JSON.stringify(guard, null, 2));
  console.log(slug + ": " + end.toFixed(1) + "s · reads " + guard.reads + " · stopped " + guard.intercepted.length + " · passed " + guard.passedNonGet.length);
}

function helpers(page) {
  async function ring(loc, tap) {
    const el = await loc.elementHandle({ timeout: 5000 });
    await page.evaluate(function (e) {
      const r = e.getBoundingClientRect();
      if (r.top < 90 || r.bottom > innerHeight - 170) e.scrollIntoView({ behavior: "smooth", block: "center" });
    }, el);
    await sleep(500);
    const b = await loc.boundingBox();
    if (b) await page.evaluate(function (a) { window.__recRing(a.x, a.y, a.width, a.height, a.tap); }, { x: b.x, y: b.y, width: b.width, height: b.height, tap: !!tap });
    await sleep(tap ? 450 : 300);
  }
  async function tap(loc) {
    await ring(loc, true);
    await loc.click();
    await page.evaluate(function () { if (window.__recHide) window.__recHide(); }).catch(function () {});
  }
  async function nav(name) {
    const links = page.getByRole("link", { name: name, exact: true });
    const n = await links.count();
    for (let i = n - 1; i >= 0; i--) {
      const b = await links.nth(i).boundingBox();
      if (b && b.y > H - 120) { await tap(links.nth(i)); await page.waitForLoadState("networkidle").catch(function () {}); await sleep(700); return; }
    }
    throw new Error("No bottom tab " + name);
  }
  async function type(loc, text) { await tap(loc); await loc.pressSequentially(text, { delay: 55 }); }
  async function scrollTo(loc) {
    await page.evaluate(function (el) { el.scrollIntoView({ behavior: "smooth", block: "center" }); }, await loc.elementHandle());
    await sleep(700);
  }
  return { page: page, ring: ring, tap: tap, nav: nav, type: type, scrollTo: scrollTo, sleep: sleep };
}

const ACTIONS = {
  "drop-work": {
    steps: [
      async function (h) { await h.nav("Drop"); },
      async function (h) {
        await h.tap(h.page.locator("#drop-step-tabs > *").nth(0));
        await h.sleep(400);
        await h.tap(h.page.locator("#desk-chips button").first());
      },
      async function (h) {
        await h.tap(h.page.locator("#drop-step-tabs > *").nth(2));
        await h.sleep(300);
        await h.tap(h.page.locator("button[data-quick=list]:visible, button[data-card-type=list]:visible").first());
      },
      async function (h) { await h.type(h.page.locator("#title"), "Grocery list"); },
      async function (h) { await h.type(h.page.locator("#note"), "Milk, eggs, and bread for Friday."); },
      async function (h) { await h.tap(h.page.locator("#drop-send")); },
      async function (h) { await h.sleep(300); await h.nav("Queue"); }
    ]
  },
  "drop-file": {
    steps: [
      async function (h) {
        await h.nav("Drop");
        // The drop needs a title. Fill it before the Card step shows.
        await h.page.locator("#title").fill("Receipts", { force: true }).catch(function () {});
      },
      async function (h) {
        await h.tap(h.page.locator("#drop-step-tabs > *").nth(2));
        await h.scrollTo(h.page.locator("#photo"));
      },
      async function (h) {
        const photo = h.page.locator("#photo");
        await h.ring(photo, true);
        await photo.setInputFiles(PRACTICE_FILES);
        await h.sleep(300);
      },
      async function (h) { await h.ring(h.page.locator("#file-list"), false); },
      async function (h) { await h.tap(h.page.locator("#drop-send")); },
      async function (h) { await h.sleep(300); await h.nav("Queue"); }
    ]
  },
  "draft-pack": {
    steps: [
      async function (h) { await h.nav("Create"); },
      async function (h) { await h.type(h.page.locator("#cs-words"), "Remind me to take out the trash every Monday."); },
      async function (h) { await h.tap(h.page.locator("#cs-draft-pack")); },
      async function (h) {
        await h.sleep(300);
        await h.page.evaluate(function () {
          const r = document.getElementById("cs-pack-review");
          if (r) window.scrollTo({ top: r.getBoundingClientRect().top + window.scrollY - 100, behavior: "smooth" });
        });
        await h.sleep(800);
      },
      async function (h) { await h.ring(h.page.locator("#cs-pack-yes"), false); },
      async function (h) { await h.tap(h.page.locator("#cs-pack-stop")); await h.sleep(300); await h.scrollTo(h.page.locator("#cs-words")); }
    ]
  }
};

ACTIONS["yes-stop"] = {
  steps: [
    async function (h) { await h.nav("Queue"); },
    async function (h) { await h.tap(h.page.locator("article.item h3:visible").first()); await h.sleep(700); },
    async function (h) { await h.ring(h.page.locator("article.item:visible").first(), false); },
    async function (h) { await h.ring(h.page.locator("article.item button.q-yes:visible").first(), false); },
    async function (h) { await h.ring(h.page.locator("article.item button.q-stop:visible").first(), false); },
    async function (h) { await h.sleep(200); }
  ]
};
ACTIONS["sign-in"] = {
  steps: [
    async function (h) {
      const link = h.page.getByRole("link", { name: /^sign in$/i }).filter({ visible: true }).first();
      if (await link.count()) { await h.tap(link); await h.page.waitForLoadState("networkidle").catch(function () {}); }
      if (!/\/login/.test(h.page.url())) await h.page.goto(BASE + "/login", { waitUntil: "networkidle" }).catch(function () {});
      await h.sleep(600);
    },
    async function (h) { await h.type(h.page.locator("input[name=slug]"), "your-shop"); },
    async function (h) { await h.type(h.page.locator("input[name=pin]"), "1234"); },
    async function (h) { await h.tap(h.page.locator("#door-email")); await h.sleep(400); await h.ring(h.page.locator("input[name=email]"), false); },
    async function (h) {
      await h.tap(h.page.locator("#door-desk")); await h.sleep(300);
      await h.tap(h.page.locator("#open-queue"));
      // The made-up sign-in answer sends the page straight to the Queue.
      await h.page.waitForURL(function (u) { return /\/desk/.test(String(u)); }, { timeout: 8000 }).catch(function () {});
      await h.page.waitForLoadState("networkidle").catch(function () {});
    },
    async function (h) { await h.sleep(300); }
  ]
};

const PRACTICE_FILES = [1, 2].map(function (n) {
  return path.join(process.env.WATCH_FILES || path.join(work, ".."), "photo-" + n + ".jpg");
});

main().catch(function (e) { console.error(e); process.exit(1); });
