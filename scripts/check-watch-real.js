#!/usr/bin/env node
"use strict";
require("./_env-guard");
// Runs the REAL recorder (scripts/watch/record.js) in REAL Chrome through real playwright-core, against two
// servers on this computer only: the site being recorded (127.0.0.1) and a stand-in for another site (127.0.0.2).
// The recorded site answers with redirects to the other one: for a page jump, an image and a fetch.
// The other server must get zero requests, and guard.json must name each blocked redirect.
// If playwright-core or Chrome is missing this prints SKIPPED and exits 0; it never prints PASS then.
//   node scripts/check-watch-real.js            the real runs
//   node scripts/check-watch-real.js --mutants  the same runs against broken copies of the recorder (each must fail)
// Where playwright-core lives: PLAYWRIGHT_CORE (a path), else require("playwright-core"). Chrome: CHROME, else /usr/bin/google-chrome.
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const cp = require("child_process");

const MUTANTS = process.argv.indexOf("--mutants") >= 0;
const CHROME = process.env.CHROME || "/usr/bin/google-chrome";
function findPlaywright() {
  try { if (process.env.PLAYWRIGHT_CORE) return require.resolve(process.env.PLAYWRIGHT_CORE); } catch (e) { return ""; }
  try { return require.resolve("playwright-core"); } catch (e) { return ""; }
}
const PW = findPlaywright();
if (!PW || !fs.existsSync(CHROME)) {
  console.log("check-watch-real: SKIPPED (" + (!PW ? "playwright-core is not installed; set PLAYWRIGHT_CORE" : "Chrome not found at " + CHROME + "; set CHROME") + "). This is NOT a pass: the real-browser redirect check did not run.");
  process.exit(0);
}
const OTHER_IP = "127.0.0.2";
let failed = 0, passed = 0;
function ok(cond, msg) { if (cond) { passed += 1; console.log("ok " + msg); } else { failed += 1; console.error("FAIL " + msg); } }

function listen(host) {
  return new Promise(function (resolve, reject) {
    const log = [];
    const srv = http.createServer(function (req, res) { srv.handler(req, res, log); });
    srv.on("error", reject);
    srv.listen(0, host, function () { resolve({ srv: srv, log: log, port: srv.address().port }); });
  });
}
// mode: "nav" (the start page itself redirects), "sub" (an image and a fetch redirect), "ok" (nothing redirects)
async function scenario(mode, rootDir, opts) {
  opts = opts || {};
  const other = await listen(OTHER_IP);
  other.srv.handler = function (req, res, log) {
    log.push({ host: String(req.headers.host), path: req.url, cookie: !!req.headers.cookie });
    res.writeHead(200, { "content-type": "text/html" }); res.end("<h1>other</h1>");
  };
  const mine = await listen("127.0.0.1");
  const to = "http://" + OTHER_IP + ":" + other.port;
  mine.srv.handler = function (req, res, log) {
    log.push({ path: req.url, cookie: !!req.headers.cookie });
    const u = req.url.split("?")[0];
    if (u === "/desk" && (mode === "chain" || mode === "proxy")) { res.writeHead(302, { location: "/hop2" }); return res.end(); }
    if (u === "/hop2") { res.writeHead(302, { location: to + "/from-chain" }); return res.end(); }
    if (u === "/desk" && mode === "nav") { res.writeHead(302, { location: to + "/from-nav" }); return res.end(); }
    if (u === "/desk") {
      res.writeHead(200, { "content-type": "text/html" });
      const img = mode === "sub" ? "/r-img" : "/ok-img", fet = mode === "sub" ? "/r-fetch" : "/ok-fetch";
      return res.end('<!doctype html><title>t</title><img src="' + img + '"><img src="/same-redirect"><script>fetch("' + fet + '").then(function(r){return r.text();}).then(function(t){document.title=t;}).catch(function(){});<\/script><p>desk</p>');
    }
    if (u === "/r-img" || u === "/r-fetch") { res.writeHead(302, { location: to + "/from-sub" }); return res.end(); }
    if (u === "/same-redirect") { res.writeHead(302, { location: "/ok-img" }); return res.end(); }
    if (u === "/api/jobs" || u === "/api/status") { res.writeHead(200, { "content-type": "application/json" }); return res.end("{}"); }
    res.writeHead(200, { "content-type": "text/plain" }); res.end("fine");
  };
  const work = path.join(rootDir, "work-" + mode), home = path.join(rootDir, "home-" + mode);
  fs.mkdirSync(path.join(work, "drop-work"), { recursive: true }); fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(work, "drop-work", "voice.json"), JSON.stringify([{ dur: 0.05 }]));
  // A saved sign-in for both names, so a leak would carry a cookie.
  const state = path.join(rootDir, "state-" + mode + ".json");
  fs.writeFileSync(state, JSON.stringify({ cookies: ["127.0.0.1", OTHER_IP].map(function (d) { return { name: "aia_session", value: "FAKE-NOT-A-SESSION", domain: d, path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" }; }), origins: [] }));
  const argsFile = path.join(rootDir, "chrome-args-" + mode + ".txt");
  const wrap = path.join(rootDir, "chrome-" + mode + ".sh");
  fs.writeFileSync(wrap, '#!/bin/sh\nprintf "%s\\n" "$@" > "' + argsFile + '"\nexec "' + CHROME + '" "$@"\n', { mode: 493 });
  // A stand-in proxy on this computer: anything Chrome sends through it is logged.
  let proxy = null;
  if (opts.proxy) {
    proxy = await listen("127.0.0.1");
    proxy.srv.handler = function (req, res, log) { log.push({ host: String(req.headers.host), path: req.url }); res.writeHead(200, { "content-type": "text/plain" }); res.end("proxy"); };
    proxy.srv.on("connect", function (req, sock) { proxy.log.push({ connect: req.url }); sock.end(); });
  }
  const env = { PATH: process.env.PATH, HOME: home, TMPDIR: home, CHROME: wrap, PLAYWRIGHT_CORE: PW, WATCH_HOST: "http://127.0.0.1:" + mine.port,
    WATCH_WORK: work, WATCH_STATE: state, AIA_DESK_OWNER_CODE: "4827" };
  if (proxy) { const p = "http://127.0.0.1:" + proxy.port; env.http_proxy = p; env.HTTP_PROXY = p; env.all_proxy = p; env.ALL_PROXY = p; }
  const recorder = path.join(rootDir, "scripts", "watch", "record.js");
  const res = await new Promise(function (resolve) {
    cp.execFile(process.execPath, [recorder, "drop-work"], { env: env, timeout: 90000, cwd: rootDir }, function (err, so, se) { resolve({ rc: err ? (err.code === undefined ? 1 : err.code) : 0, out: String(so || "") + String(se || "") }); });
  });
  let guard = null;
  try { guard = JSON.parse(fs.readFileSync(path.join(work, "drop-work", "guard.json"), "utf8")); } catch (e) { guard = null; }
  let args = [];
  try { args = fs.readFileSync(argsFile, "utf8").split("\n"); } catch (e) { args = []; }
  const out = { rc: res.rc, out: res.out, guard: guard, args: args, otherHits: other.log.slice(), mineHits: mine.log.slice(), proxyHits: proxy ? proxy.log.slice() : [] };
  if (proxy) await new Promise(function (r) { proxy.srv.close(r); proxy.srv.closeAllConnections && proxy.srv.closeAllConnections(); });
  await new Promise(function (r) { other.srv.close(r); other.srv.closeAllConnections && other.srv.closeAllConnections(); });
  await new Promise(function (r) { mine.srv.close(r); mine.srv.closeAllConnections && mine.srv.closeAllConnections(); });
  return out;
}

// One full set of checks over a recorder in rootDir/scripts/watch. Returns a list of failed claims (empty = all held).
async function runAll(rootDir, label, say) {
  const bad = [];
  function claim(cond, msg) { if (!cond) bad.push(msg); if (say) ok(cond, msg); }
  const nav = await scenario("nav", rootDir), sub = await scenario("sub", rootDir), fine = await scenario("ok", rootDir);
  const chain = await scenario("chain", rootDir), prox = await scenario("proxy", rootDir, { proxy: true });
  claim(chain.rc === 0 && !!chain.guard, label + "real Chrome: the recorder ran to the end on a two-hop chain (rc " + chain.rc + ")");
  claim(chain.mineHits.some(function (h) { return h.path === "/hop2"; }), label + "real Chrome: the two-hop chain was followed to its second hop on the recorded site");
  claim(chain.otherHits.length === 0, label + "real Chrome: a chain localhost -> localhost -> another host sent that host nothing (hits: " + chain.otherHits.length + ")");
  claim(!!chain.guard && Array.isArray(chain.guard.blockedRedirects) && chain.guard.blockedRedirects.indexOf(OTHER_IP) >= 0, label + "real Chrome: guard.json names the blocked second hop of the chain");
  claim(prox.rc === 0 && !!prox.guard, label + "real Chrome: the recorder ran to the end with a proxy set in the environment (rc " + prox.rc + ")");
  claim(prox.proxyHits.length === 0, label + "real Chrome: with http_proxy/HTTP_PROXY/all_proxy set, the proxy got nothing (hits: " + prox.proxyHits.length + ")");
  claim(prox.otherHits.length === 0, label + "real Chrome: with a proxy set, the chain to another host sent that host nothing (hits: " + prox.otherHits.length + ")");
  claim(!!prox.guard && Array.isArray(prox.guard.blockedRedirects) && prox.guard.blockedRedirects.indexOf(OTHER_IP) >= 0, label + "real Chrome: with a proxy set, guard.json names the blocked hop");
  [chain, prox].forEach(function (x, i) {
    claim(x.args.indexOf("--no-proxy-server") >= 0, label + "real Chrome (" + ["chain", "proxy"][i] + "): launched with --no-proxy-server");
  });
  claim(nav.rc === 0 && !!nav.guard, label + "real Chrome: the recorder ran to the end when the start page redirected away (rc " + nav.rc + ")");
  claim(nav.otherHits.length === 0, label + "real Chrome: a redirect from the recorded site to another host sent that host nothing (hits: " + nav.otherHits.length + ")");
  claim(!!nav.guard && Array.isArray(nav.guard.blockedRedirects) && nav.guard.blockedRedirects.indexOf(OTHER_IP) >= 0 && nav.guard.blockedHosts.indexOf(OTHER_IP) >= 0, label + "real Chrome: guard.json names the blocked page redirect");
  claim(sub.rc === 0 && !!sub.guard, label + "real Chrome: the recorder ran to the end when an image and a fetch redirected away (rc " + sub.rc + ")");
  claim(sub.otherHits.length === 0, label + "real Chrome: an image or fetch redirect to another host sent that host nothing (hits: " + sub.otherHits.length + ")");
  claim(!!sub.guard && Array.isArray(sub.guard.blockedRedirects) && sub.guard.blockedRedirects.filter(function (h) { return h === OTHER_IP; }).length >= 2, label + "real Chrome: guard.json names both blocked subresource redirects");
  claim(fine.rc === 0 && !!fine.guard && fine.otherHits.length === 0 && fine.mineHits.some(function (h) { return h.path === "/desk"; }) && fine.mineHits.some(function (h) { return h.path === "/ok-img"; }) && fine.mineHits.some(function (h) { return h.path === "/ok-fetch"; }), label + "real Chrome: with no redirect to another host the recorded site's own pages, image and fetch load as usual");
  claim(fine.mineHits.some(function (h) { return h.path === "/desk" && h.cookie; }), label + "real Chrome: the saved sign-in still goes to the recorded site itself");
  claim(!!fine.guard && fine.guard.blockedRedirects.length === 0 && fine.guard.passedNonGet.length === 0, label + "real Chrome: nothing is blocked or let through when nothing leaves the site");
  [nav, sub, fine].forEach(function (x, i) {
    const flag = x.args.filter(function (a) { return /^--host-resolver-rules=/.test(a); });
    claim(flag.length === 1 && flag[0] === "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", label + "real Chrome (" + ["nav", "sub", "ok"][i] + "): launched with every name shut except 127.0.0.1");
  });
  return bad;
}

function copyRecorder(root) {
  fs.mkdirSync(path.join(root, "scripts", "watch"), { recursive: true });
  ["gate.js", "record.js", "tutorials.js"].forEach(function (n) { fs.copyFileSync(path.join(__dirname, "watch", n), path.join(root, "scripts", "watch", n)); });
  // The recorder reads nothing else of the repo.
}
const MUTANT_LIST = [
  ["reads go to Chrome with route.continue()", "record.js", "const got = await readThrough(route, q);\n      if (!got) return;\n      return handOver(route, q, got);", "return route.continue();"],
  ["the name lookup is not shut in Chrome", "record.js", 'if (!LIVE) chromeArgs.push("--host-resolver-rules=" + require("./gate").resolverRules(gate.host));', ""],
  ["the Location of a redirect is not checked", "record.js", "if (!LIVE && (!next || !sameHost(next.hostname, gate.host))) {", "if (false) {"],
  ["redirects are followed by the fetch", "record.js", "route.fetch({ maxRedirects: 0 })", "route.fetch()"],
  ["only the first hop of a redirect is checked", "record.js", "for (let hop = 0; hop < 10; hop++) {", "for (let hop = 0; hop < 1; hop++) {"],
  ["the proxy flag is not added", "record.js", 'if (!LIVE) chromeArgs.push("--no-proxy-server");', ""]
];
(async function () {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "watch-real-"));
  try {
    if (!MUTANTS) {
      copyRecorder(root);
      const bad = await runAll(root, "", true);
      console.log("check-watch-real: " + (failed ? "FAILED" : "PASSED") + " (" + passed + " ok, " + failed + " failed) in real Chrome " + (cp.spawnSync(CHROME, ["--version"], { encoding: "utf8" }).stdout || "").trim());
      process.exit(bad.length ? 1 : 0);
    }
    let caught = 0;
    for (const m of MUTANT_LIST) {
      const d = fs.mkdtempSync(path.join(os.tmpdir(), "watch-real-m-"));
      copyRecorder(d);
      const f = path.join(d, "scripts", "watch", m[1]);
      let t = fs.readFileSync(f, "utf8");
      if (t.indexOf(m[2]) < 0) { failed += 1; console.error("FAIL mutant no longer applies: " + m[0]); continue; }
      fs.writeFileSync(f, t.replace(m[2], m[3]));
      const bad = await runAll(d, "", false);
      if (bad.length) { caught += 1; console.log("ok mutant caught: " + m[0] + " (" + bad.length + " claims failed)"); } else { failed += 1; console.error("FAIL mutant not caught in real Chrome: " + m[0]); }
      fs.rmSync(d, { recursive: true, force: true });
    }
    console.log("check-watch-real mutants: " + caught + "/" + MUTANT_LIST.length + " caught");
    process.exit(failed ? 1 : 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
})().catch(function (e) {
  if (e && e.code === "EADDRNOTAVAIL") { console.log("check-watch-real: SKIPPED (this computer has no " + OTHER_IP + " loopback address). This is NOT a pass."); process.exit(0); }
  console.error("FAIL check-watch-real crashed: " + e.message); process.exit(1);
});
