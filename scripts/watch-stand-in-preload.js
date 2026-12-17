// Used only by scripts/check-watch-pages.js: loaded before the recorder in a child process.
// Any request node itself tries to make is noted and refused, and waits are made short.
"use strict";
const fs = require("fs");
function note(via) { try { fs.appendFileSync(process.env.STUB_LOG, JSON.stringify({ ev: "net", via: via }) + "\n"); } catch (e) {} }
globalThis.fetch = function () { note("fetch"); return Promise.reject(new Error("blocked")); };
["http", "https"].forEach(function (m) { const x = require(m); x.request = x.get = function () { note(m); throw new Error("blocked"); }; });
require("net").Socket.prototype.connect = function () { note("net"); throw new Error("blocked"); };
require("dns").lookup = function () { note("dns"); throw new Error("blocked"); };
const st = globalThis.setTimeout;
globalThis.setTimeout = function (fn, ms) { return st.apply(this, [fn, 0].concat([].slice.call(arguments, 2))); };
