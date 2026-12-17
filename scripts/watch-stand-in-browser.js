// Stand-in for playwright-core, used only by scripts/check-watch-pages.js.
// It opens no browser. It notes what the recorder asks for, answers like a page would, and drives the
// recorder's request guard by hand: reads and writes to its own site and to other sites, redirects,
// web sockets, and every page.goto the recorder makes.
"use strict";
const fs = require("fs");
function log(o) { fs.appendFileSync(process.env.STUB_LOG, JSON.stringify(o) + "\n"); }
const START = new URL(process.env.WATCH_HOST || "http://localhost:8123");
function own(port) { const u = new URL(START.href); if (port) u.port = port; return u.origin; }
function urlOf(p) { if (p === "@own") return own("9999") + "/ok"; if (p[0] === "/") return own("") + p; return p; }
const CASES = [
  ["GET", "/api/jobs", ""], ["GET", "/desk", ""], ["POST", "/api/desks", ""], ["POST", "/api/jobs", ""], ["PUT", "/api/jobs", ""],
  ["PATCH", "/api/desks", ""], ["DELETE", "/api/jobs", ""],
  ["GET", "http://www.automateitaway.com/desk", "other"], ["GET", "http://automateitaway.com./desk", "other"], ["GET", "http://other-site.example/x", "other"],
  ["HEAD", "http://76.76.21.21/x", "other"], ["POST", "http://www.automateitaway.com/api/jobs", "other"], ["GET", "@own", "own"],
  // Redirects answered by the recorded site itself. Chrome would follow these on its own, so the recorder must read them first.
  ["GET", "/redir-prod", "redir-other"], ["GET", "/redir-prod-dot", "redir-other"], ["GET", "/redir-ip", "redir-other"], ["GET", "/redir-slashes", "redir-other"],
  ["GET", "/redir-garbage", "redir-other"], ["GET", "/redir-other-port-name", "redir-other"], ["GET", "/redir-same", "redir-own"], ["GET", "/redir-none", "redir-own"],
  ["GET", "/fetch-fails", "fails"], ["GET", "/redir-chain-ok", "chain-own"], ["GET", "/redir-chain-prod", "chain-other"], ["GET", "/redir-chain-ip", "chain-other"]
];
// What the recorded site answers to those reads: a redirect, with where it points.
const REDIRECTS = { "/redir-prod": "https://www.automateitaway.com/desk", "/redir-prod-dot": "https://automateitaway.com./desk", "/redir-ip": "http://76.76.21.21/x",
  "/redir-slashes": "//www.automateitaway.com/x", "/redir-garbage": "http://[bad", "/redir-other-port-name": "http://evil-" + START.hostname + ":9999/x", "/redir-same": "/desk", "/redir-none": "",
  "/redir-chain-ok": "/redir-same", "/redir-chain-prod": "/redir-prod", "/redir-chain-ip": "/redir-ip" };
async function call(handler, method, url) {
  const seen = { method: method, url: url, fulfilled: false, continued: false, fetched: false, aborted: false, mark: "", body: "" };
  const route = {
    request: function () { return { method: function () { return method; }, url: function () { return url; }, postData: function () { return "{}"; },
        isNavigationRequest: function () { return method === "GET" && /^\/(desk|redir-|api\/status)?/.test(new URL(url, own("")).pathname) && new URL(url, own("")).pathname.indexOf("/redir") !== 0 || method === "GET" && new URL(url, own("")).pathname === "/desk"; },
        frame: function () { const f = { page: function () { return { mainFrame: function () { return f; } }; } }; return f; } }; },
    fulfill: async function (o) { seen.fulfilled = true; seen.mark = (o.headers || {})["x-watch-guard"] || ""; seen.fromResponse = !!o.response; seen.body = String(o.body || ""); },
    continue: async function () { seen.continued = true; },
    abort: async function () { seen.aborted = true; },
    fetch: async function (o) {
      if (new URL(url, own("")).pathname === "/fetch-fails") { seen.fetched = true; throw new Error("net::ERR_FAILED"); }
      seen.fetched = true; seen.fetches = (seen.fetches || 0) + 1; seen.maxRedirects = o && o.maxRedirects;
      if (o && o.url) { seen.hops = (seen.hops || []).concat([String(o.url)]); url = String(o.url); }
      const p = new URL(url, own("")).pathname;
      const redirect = Object.prototype.hasOwnProperty.call(REDIRECTS, p);
      return { status: function () { return redirect ? 302 : 200; }, headers: function () { return redirect && REDIRECTS[p] ? { location: REDIRECTS[p] } : {}; },
        json: async function () { return {}; } };
    }
  };
  await handler(route);
  return seen;
}
async function drive(handler) {
  for (const c of CASES) {
    const seen = await call(handler, c[0], urlOf(c[1]));
    log(Object.assign({ ev: "probe", path: c[1], group: c[2] }, seen));
  }
}
async function driveSockets(wsHandler) {
  for (const u of [own("") .replace("http", "ws") + "/live", "ws://www.automateitaway.com/live", "ws://other-site.example/x"]) {
    const seen = { ev: "ws", url: u, closed: false, connected: false };
    await wsHandler({ url: function () { return u; }, close: function () { seen.closed = true; }, connectToServer: function () { seen.connected = true; } });
    log(seen);
  }
}
// A page that says yes to anything the recorder's steps ask for.
function loc() {
  const base = { count: async function () { return 1; }, boundingBox: async function () { return { x: 10, y: 800, width: 100, height: 40 }; },
    nth: function () { return loc(); }, first: function () { return loc(); }, last: function () { return loc(); }, elementHandle: async function () { return {}; } };
  return new Proxy(base, { get: function (o, k) { if (k in o) return o[k]; if (k === "then") return undefined; return async function () { return undefined; }; } });
}
exports.chromium = { launch: async function (opts) {
  log({ ev: "launch", args: (opts && opts.args) || [] });
  return { newContext: async function (opts) {
    log({ ev: "context", opts: opts });
    let handler = null, wsHandler = null;
    const cdp = { cb: null, on: function (n, cb) { if (n === "Page.screencastFrame") this.cb = cb; },
      send: async function (m) { if (m === "Page.startScreencast" && this.cb) { const t = Date.now() / 1000; this.cb({ data: "AA==", metadata: { timestamp: t - 2 }, sessionId: 1 }); this.cb({ data: "AA==", metadata: { timestamp: t - 1 }, sessionId: 2 }); } } };
    return {
      route: async function (p, h) { handler = h; log({ ev: "route", pattern: p }); },
      routeWebSocket: async function (p, h) { wsHandler = h; log({ ev: "wsroute" }); },
      on: function (n) { log({ ev: "on", name: n }); },
      addInitScript: async function (fn, arg) { log({ ev: "init", src: String(fn), arg: arg === undefined ? null : arg }); },
      newPage: async function () {
        if (handler) await drive(handler);
        if (wsHandler) await driveSockets(wsHandler);
        return {
          goto: async function (url) {
            const seen = handler ? await call(handler, "GET", String(url)) : { aborted: false };
            log({ ev: "goto", url: String(url), aborted: !!seen.aborted, continued: !!seen.continued, passed: !!(seen.fetched && seen.fulfilled) });
            if (seen.aborted) throw new Error("net::ERR_BLOCKED_BY_CLIENT");
          },
          evaluate: async function () {}, on: function () {}, screenshot: async function () {}, mainFrame: function () { return {}; },
          locator: function () { return loc(); }, getByRole: function () { return loc(); }, waitForLoadState: async function () {}, url: function () { return own(""); }
        };
      },
      newCDPSession: async function () { return cdp; },
      close: async function () {}
    };
  }, close: async function () {} };
} };
