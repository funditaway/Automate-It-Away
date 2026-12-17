// Where the recorder may record.
// Only this computer (localhost or 127.0.0.1) unless WATCH_ALLOW_LIVE is exactly 1.
// The host is cleaned first (decoded, lowercase, no port, no trailing dots), so a
// trailing dot, a %2E, or capital letters cannot sneak past.
"use strict";

const HERE = ["localhost", "127.0.0.1"];

function refuse(say) { return { ok: false, say: say, base: "", host: "" }; }

function cleanHost(name) {
  let h = String(name || "");
  for (let i = 0; i < 3; i++) {
    try { const d = decodeURIComponent(h); if (d === h) break; h = d; } catch (e) { break; }
  }
  h = h.replace(/[。．｡]/g, ".").toLowerCase().replace(/\.+$/, "");
  return h;
}

function hostGate(raw, env) {
  const text = String(raw == null ? "" : raw).trim().replace(/\/+$/, "");
  if (!text) return refuse("Set WATCH_HOST to the site to record, like http://localhost with its port");
  if (!/^https?:\/\/[^/\s]+$/.test(text)) return refuse("Set WATCH_HOST to the site to record, like http://localhost with its port");
  let u;
  try { u = new URL(text); } catch (e) { return refuse("WATCH_HOST is not a web address"); }
  if (u.username || u.password || u.search || u.hash) return refuse("WATCH_HOST must be just the site and its port");
  const host = cleanHost(u.hostname);
  if (!host || !/^[a-z0-9.-]+$/.test(host)) return refuse("WATCH_HOST is not a plain host name");
  const live = !!env && env.WATCH_ALLOW_LIVE === "1";
  if (!live && HERE.indexOf(host) < 0) {
    return refuse("Recording is allowed only on localhost or 127.0.0.1. Set WATCH_ALLOW_LIVE=1 to record on another site on purpose.");
  }
  return { ok: true, say: "", host: host, base: u.protocol + "//" + u.host };
}

// Is this host name the host the recorder was started on? Same cleaning as the gate, port ignored.
function sameHost(name, host) {
  return !!host && cleanHost(name) === host;
}

// Chrome's own name lookup, shut for every name except the recorded site's.
function resolverRules(host) {
  return "MAP * ~NOTFOUND, EXCLUDE " + host;
}

module.exports = { hostGate: hostGate, cleanHost: cleanHost, sameHost: sameHost, resolverRules: resolverRules };
