#!/usr/bin/env node
"use strict";
require("./_env-guard");
// Speak a Pack, server side. studioDraft with kind "pack" asks for a whole Pack spec, so it sends a
// higher max_tokens (2000, sized from a measured full Pack JSON, with headroom) and a schema that names
// face and useCategories exactly as the private-pack path reads them. kind "ai" (and any other kind)
// stays byte-identical: 500 tokens, the same prompt, the same request body. A cut-off, malformed or
// nameless reply is bad-json (the screen then shows the local starter), never a half Pack. The server
// still forces never = send, stop, pay, collect hold, at most 3 Desk AIs, ask a number >= 0 (and 0 over
// the $250 line), keeps the 14 s timeout and the 800-char brief. Fake keys and a stubbed fetch only.
// Usage: node scripts/check-speak-pack-api.js
//        node scripts/check-speak-pack-api.js --mutants
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const MUTANTS_MODE = process.argv.indexOf("--mutants") >= 0;
const REPORT = process.argv.indexOf("--report") >= 0;
const DROP = (process.argv.find(function (a) { return a.indexOf("--drop=") === 0; }) || "").slice(7);
const DROPPED = {};
DROP.split(",").filter(Boolean).forEach(function (g) { DROPPED[g] = true; });
const root = path.join(__dirname, "..");

// sha256 of the request body kind "ai" sent on 958ffeb8, per provider, for the fixed brief below.
const AI_GOLDEN = {
  grok: "a85547e57e27b56c6d360981e3509111e46c0856c34144d91fa406c4088326ae",
  openai: "d0a68ffd69621d9cb98d7a3969113a7aafa41a14a5e2a2fa02581f0f941a33a3",
  anthropic: "17bfb89f573a574a6e9886d66e1443ec304578be394e4d36f4bdca264e71211a",
  gemini: "7faf90148c2e648b693a4286e314e1604e69e950f095eb5f61289abbfe0ad9dd"
};
// sha256 of STUDIO_SYSTEM on 958ffeb8 (what kind "ai" sends as the system prompt).
const AI_SYSTEM_SHA = "7756488c5cba633b4a1562896d79e8fb81ad46be13facb8c8ebafe27fc1c3eab";
const PACK_MAX = 2000;
const BRIEF = "An app where a musician records or writes a song, builds a demo and an EPK, drafts label pitches and fan posts.";

let failed = 0;
const failedGroups = {};
function fail(msg, group) {
  failed += 1;
  const g = group || "_";
  if (REPORT && !failedGroups[g]) console.log("GROUPFAIL " + g);
  failedGroups[g] = true;
  console.error("FAIL " + msg);
}
function pass(msg) { console.log("ok   " + msg); }
function check(group, cond, msg) {
  if (DROPPED[group]) return;
  if (cond) pass(msg); else fail(msg, group);
}
function sha(s) { return crypto.createHash("sha256").update(String(s)).digest("hex"); }

async function behavior() {
  const store = path.join(os.tmpdir(), "aia-speak-pack-" + process.pid + "-" + Date.now() + ".json");
  process.env.AIA_STORE_PATH = store;
  process.env.AIA_UPLOAD_DIR = path.join(os.tmpdir(), "aia-speak-pack-up-" + process.pid);
  ["XAI_API_KEY", "GROK_API_KEY", "AIA_GROK_KEY"].forEach(function (k) { delete process.env[k]; });
  process.env.AIA_CONNECT_SECRET = "speak-pack-connect-secret";
  delete global.__aia;
  delete global.__aiaHydrate;

  const grok = require("../api/_grok");
  const connections = require("../api/connections");
  const packHandler = require("../api/_packs");
  const useCats = require("../api/_use-categories");
  const lib = require("../api/_lib");
  const { mem, hashPin, ensurePeople, ready } = lib;

  function mockRes() {
    return { headers: {}, statusCode: 200, body: null, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; }, end() { return this; } };
  }
  async function call(handler, method, headers, body) {
    const res = mockRes();
    await handler({ method: method, headers: headers || {}, body: body || {}, query: {} }, res);
    return res;
  }

  await ready();
  const slug = "speak-pack";
  const pin = "4821";
  const shop = { slug: slug, name: "Ada", biz: slug, pin: hashPin(pin), createdAt: new Date().toISOString(), people: [], rules: [] };
  ensurePeople(shop);
  if (!Array.isArray(mem.workspaces)) mem.workspaces = [];
  mem.workspaces.unshift(shop);
  const owner = { "x-workspace": slug, "x-pin": pin };

  async function bind(provider) {
    mem.connections = [];
    const r = await call(connections, "POST", owner, { action: "ai", provider: provider, key: "fake-" + provider + "-speak-pack-key-0001" });
    return r.statusCode === 201;
  }

  // The model's reply and the one outbound request, captured.
  const realFetch = global.fetch;
  const realTimeout = AbortSignal.timeout;
  let reply = "";
  let mode = "ok";
  let sent = null;
  let timeouts = [];
  AbortSignal.timeout = function (ms) { timeouts.push(ms); return realTimeout.call(AbortSignal, ms); };
  global.fetch = async function (url, init) {
    sent = { url: String(url), body: String((init && init.body) || ""), signal: init && init.signal };
    if (mode === "throw") throw new Error("socket hang up");
    if (mode === "http") return { ok: false, status: 500, json: async function () { return { error: { message: "upstream broke" } }; } };
    const text = reply;
    return {
      ok: true,
      status: 200,
      json: async function () {
        if (/anthropic/.test(sent.url)) return { content: [{ type: "text", text: text }] };
        if (/googleapis/.test(sent.url)) return { output_text: text };
        return { choices: [{ message: { content: text } }] };
      }
    };
  };

  // The measured full Pack: 3 Desk AIs, 3 workflows with 2 rules each, face, useCategories, queue, bots mirrored.
  const aiRow = function (name, role, does, prompt) { return { name: name, aia: name.toLowerCase().replace(/ /g, "-") + ".aia", role: role, does: does, prompt: prompt, steps: "qualify,do,follow" }; };
  const full = {
    name: "Recorditaway", aia: "recorditaway.aia",
    does: "Turn a song idea into a demo plan, an EPK, label pitch drafts and fan posts. You tap Yes on everything.",
    niche: "Music", fields: "title:text,genre:text,mood:text,whenReleased:text,link:text,labelName:text,notes:text",
    kinds: "song,demo,epk,pitch,post",
    rule: "Every song idea becomes a card. Drafts only: demo plan, EPK, label pitch, fan post. Nothing is sent. You tap Yes or Stop.",
    workflows: [
      { name: "Song to demo", delay: null, branch: "", rules: [
        { when: "drop", ifTag: "song", contains: "idea", then: "draft", tag: "demo", text: "Draft a one page demo plan: tempo, key, instruments, three takes to record, and a rough budget note." },
        { when: "status", ifTag: "demo", contains: "", then: "notify", tag: "demo-ready", text: "Demo plan is ready on the card. Review it, then tap Yes or Stop." }] },
      { name: "EPK", delay: null, branch: "", rules: [
        { when: "drop", ifTag: "epk", contains: "bio", then: "draft", tag: "epk", text: "Draft a short artist bio, three press lines and a track list for the press kit. No claims about deals or signings." },
        { when: "status", ifTag: "epk", contains: "", then: "queue", tag: "epk-review", text: "Put the EPK draft in the queue for the artist to check." }] },
      { name: "Label pitch and fans", delay: "2d", branch: "", rules: [
        { when: "drop", ifTag: "pitch", contains: "label", then: "draft", tag: "pitch", text: "Draft a short, polite pitch email to the label contact with one link. Do not promise anything. Wait for Yes." },
        { when: "drop", ifTag: "post", contains: "release", then: "draft", tag: "fan-post", text: "Draft a fan post with the release date and one link. Wait for Yes before anyone posts it." }] }
    ],
    ask: 0,
    ais: [
      aiRow("Demo Planner", "Doer", "Plans the demo from a song idea.", "You help a musician plan a demo from their idea. Draft the plan: tempo, key, instruments, takes. Keep it short and plain. You cannot send, pay or post. Hand the draft back for a Yes or Stop."),
      aiRow("EPK Writer", "Worker", "Drafts the artist bio and press lines.", "You draft a short bio, three press lines and a track list from the artist's notes. Never claim a record deal, signing or guarantee. Draft only. The artist taps Yes or Stop before anything leaves the desk."),
      aiRow("Pitch Drafter", "Packer", "Drafts label pitches and fan posts.", "You draft a polite label pitch email and a fan post for a release. One link, no promises, no deal talk. Draft only, nothing is sent. The artist reviews, then taps Copy, Text, Email or Hand to.")
    ],
    face: { who: { key: "title", label: "Which song" }, what: { key: "notes", label: "What it needs" }, when: { key: "whenReleased", label: "Release date" }, where: { key: "labelName", label: "Label or venue" }, how: "Draft the next step for this song: demo plan, EPK, pitch or fan post. You tap Yes or Stop. Nothing sends. Collect stays HOLD." },
    useCategories: ["Music", "Entertainment", "Professional Services & Self-Promotion"],
    dropHint: "Say or type the song idea, who it is for, and when you want it out.",
    queue: { badge: "Recorditaway", empty: "Drop a song idea, a bio, a label contact or a release date. Drafts wait for your Yes.", chips: "song,demo,epk,pitch,post" }
  };
  const withBots = Object.assign({}, full, { bots: full.ais });
  const fullPretty = JSON.stringify(withBots, null, 2);
  const fullCompact = JSON.stringify(withBots);

  async function draftWith(provider, text, opts) {
    const o = opts || {};
    mode = "ok";
    reply = text;
    sent = null;
    timeouts = [];
    const out = await grok.studioDraft(o.brief != null ? o.brief : BRIEF, slug, o.noKind ? {} : { kind: o.kind });
    return { out: out, sent: sent, body: sent ? JSON.parse(sent.body) : null, timeouts: timeouts };
  }
  function systemOf(body) {
    const m = (body.messages || []).find(function (x) { return x && x.role === "system"; });
    return String(m ? m.content : (body.system || body.system_instruction || ""));
  }
  function userOf(body) {
    const m = (body.messages || []).find(function (x) { return x && x.role === "user"; });
    return JSON.parse(String(m ? m.content : (body.input || "{}")));
  }
  function tokensOf(body) { return body.max_tokens; }

  const providers = ["grok", "openai", "anthropic", "gemini"];
  const packSys = {};
  for (let i = 0; i < providers.length; i++) {
    const p = providers[i];
    check("bind", await bind(p), p + " desk key binds");
    const packRun = await draftWith(p, fullCompact, { kind: "pack" });
    check("packBody", !!packRun.body && packRun.out && packRun.out.ok === true, p + " kind pack drafts the full Pack");
    if (!packRun.body) continue;
    const sys = systemOf(packRun.body);
    packSys[p] = sys;
    if (p === "gemini") check("packTokens", tokensOf(packRun.body) === undefined, "gemini body sets no max_tokens (the Interactions API has no such field here)");
    else if (p === "anthropic") check("packTokensAnthropic", tokensOf(packRun.body) === PACK_MAX, "anthropic kind pack sends max_tokens " + PACK_MAX + ", got " + tokensOf(packRun.body));
    else check("packTokens", tokensOf(packRun.body) === PACK_MAX && tokensOf(packRun.body) > 500, p + " kind pack sends max_tokens " + PACK_MAX + " (more than 500), got " + tokensOf(packRun.body));
    check("faceHint", sys.indexOf('"face":{"who":{"key":"","label":""},"what":{"key":"","label":""},"when":{"key":"","label":""},"where":{"key":"","label":""},"how":""}') >= 0, p + " kind pack schema names face who/what/when/where/how");
    check("catHint", sys.indexOf('"useCategories":[""]') >= 0 && /useCategories is 1 to 3 labels/.test(sys), p + " kind pack schema names useCategories");
    const labels = useCats.flatten().map(function (r) { return r.label; });
    check("catLabels", labels.length > 50 && labels.every(function (l) { return sys.indexOf(l) >= 0; }), p + " kind pack prompt lists all " + labels.length + " AIA Use Categories labels");
    check("askHint", sys.indexOf('"ask":0') >= 0 && /ask stays 0/.test(sys), p + " kind pack schema keeps ask 0");
    check("aisHint", /At most 3 ais/.test(sys) && sys.indexOf('"bots":[') < 0, p + " kind pack asks for at most 3 ais and leaves bots out of the schema");
    check("packSystemBase", sys.indexOf("I cannot send, pay, or bind anything") >= 0 && sys.indexOf("Collect stays HOLD") >= 0 && sys.indexOf("Never Send, Stop, or pay") >= 0, p + " kind pack keeps the draft-only and Collect HOLD words");
    const user = userOf(packRun.body);
    check("requestNever", JSON.stringify(user.never) === JSON.stringify(["send", "stop", "pay", "bind", "mail"]), p + " kind pack request names never send/stop/pay/bind/mail");
    check("requestCollect", user.collect === "hold" && user.kind === "pack" && user.chain === false, p + " kind pack request says collect hold, kind pack, chain false");
    check("briefCap", String(user.brief) === BRIEF, p + " kind pack request carries the brief");
    check("timeout14s", packRun.timeouts.length === 1 && packRun.timeouts[0] === 14000, p + " kind pack keeps the 14 s timeout, got " + JSON.stringify(packRun.timeouts));

    const aiRun = await draftWith(p, fullCompact, { kind: "ai" });
    check("aiTokens", p === "gemini" ? tokensOf(aiRun.body) === undefined : tokensOf(aiRun.body) === 500, p + " kind ai stays at max_tokens 500" + (p === "gemini" ? " (none)" : ""));
    check("aiPrompt", sha(systemOf(aiRun.body)) === AI_SYSTEM_SHA, p + " kind ai system prompt is byte-identical to 958ffeb8");
    check("aiBody", sha(aiRun.sent.body) === AI_GOLDEN[p], p + " kind ai request body is byte-identical to 958ffeb8 (" + sha(aiRun.sent.body).slice(0, 12) + ")");
    check("aiTimeout", aiRun.timeouts.length === 1 && aiRun.timeouts[0] === 14000, p + " kind ai keeps the 14 s timeout");
    check("aiNoHints", systemOf(aiRun.body).indexOf('"face"') < 0 && systemOf(aiRun.body).indexOf("useCategories") < 0, p + " kind ai prompt does not mention face or useCategories");

    const otherRun = await draftWith(p, fullCompact, { kind: "Anything-Else" });
    check("kindRouting", sha(otherRun.sent.body.replace("anything-else", "ai")) === AI_GOLDEN[p], p + " an unknown kind is the unchanged ai request (kind lowercased)");
    const noKind = await draftWith(p, fullCompact, { noKind: true });
    check("kindRouting", p === "gemini" ? systemOf(noKind.body) === packSys[p] : (tokensOf(noKind.body) === PACK_MAX && systemOf(noKind.body) === packSys[p]), p + " no kind defaults to pack");
    const upper = await draftWith(p, fullCompact, { kind: "PACK" });
    check("kindRouting", systemOf(upper.body) === packSys[p], p + " kind PACK is lowercased to pack");
  }

  // Headroom: the measured full Pack, pretty-printed with ais and bots both written, fits under the cap at 3 bytes a token.
  check("headroom", Math.ceil(fullPretty.length / 3) <= PACK_MAX && fullPretty.length > 5000, "full Pack JSON " + fullCompact.length + " B compact, " + fullPretty.length + " B pretty (about " + Math.ceil(fullPretty.length / 3.2) + " tokens at 3.2 B each) fits under " + PACK_MAX);
  await bind("grok");
  const cap = await draftWith("grok", fullCompact, { kind: "pack" });
  check("headroom", tokensOf(cap.body) >= Math.ceil(fullPretty.length / 3), "sent max_tokens " + tokensOf(cap.body) + " covers the measured Pack");

  // The whole Pack comes back whole, and is accepted by the private-pack path with face and useCategories intact.
  const whole = cap.out && cap.out.pack;
  check("fullPack", !!whole && whole.name === "Recorditaway" && whole.ais.length === 3 && whole.bots.length === 3 && whole.workflows.length === 3 && whole.queue && whole.queue.badge === "Recorditaway", "the full Pack comes back whole (name, 3 Desk AIs, bots mirrored, 3 workflows, queue)");
  check("fullPack", !!whole && JSON.stringify(whole.face) === JSON.stringify(full.face), "face comes back exactly as drafted");
  check("fullPack", !!whole && JSON.stringify(whole.useCategories) === JSON.stringify(full.useCategories), "useCategories come back exactly as drafted");
  check("fullPack", !!whole && whole.dropHint === full.dropHint && whole.fields === full.fields && whole.kinds === full.kinds && whole.rule === full.rule, "dropHint, fields, kinds and rule come back as drafted");
  check("fullPack", cap.out && cap.out.provider === "grok" && cap.out.source === "desk", "the draft names its provider and the desk key source");
  const saved = await call(packHandler, "POST", owner, Object.assign({ action: "private-pack" }, whole));
  const sp = saved.body && saved.body.pack;
  check("roundTrip", saved.statusCode === 200 && saved.body && saved.body.ok === true, "private-pack accepts the drafted Pack (" + saved.statusCode + ")");
  check("roundTrip", !!sp && sp.face && sp.face.who && sp.face.who.key === "title" && sp.face.how === full.face.how && sp.face.where.label === "Label or venue", "private-pack keeps the drafted face");
  const savedCats = ((sp && sp.useCategories) || []).map(function (c) { return typeof c === "string" ? c : c.label; });
  check("roundTrip", JSON.stringify(savedCats) === JSON.stringify(full.useCategories), "private-pack keeps the drafted useCategories (" + JSON.stringify(savedCats) + ")");
  check("roundTrip", saved.body && saved.body.charged === false && JSON.stringify(saved.body.never) === JSON.stringify(["send", "stop", "pay"]), "private-pack answers charged false and never send/stop/pay");
  check("roundTrip", !!sp && sp.ask === 0 && sp.priced === false && sp.visibility === "private", "private-pack saves it private with ask 0");
  const hold = saved.body && saved.body.collectHold;
  check("collect", !!hold && JSON.stringify(hold).toLowerCase().indexOf("hold") >= 0, "private-pack answers Collect HOLD");

  // Invariants on a hostile reply.
  async function hostile(patch) {
    const r = await draftWith("grok", JSON.stringify(Object.assign({}, full, patch)), { kind: "pack" });
    return r.out && r.out.pack;
  }
  const bad = await hostile({ never: ["x"], collect: "release", ais: full.ais.concat(full.ais, full.ais), bots: full.ais.concat(full.ais, full.ais), ask: -4 });
  check("never", !!bad && JSON.stringify(bad.never) === JSON.stringify(["send", "stop", "pay"]), "never is forced to send/stop/pay over the model's own");
  check("collect", !!bad && bad.collect === "hold", "collect is forced to hold over the model's own");
  check("aisCap", !!bad && bad.ais.length === 3, "a 9-Desk-AI reply is cut to 3 (ais), got " + (bad && bad.ais.length));
  check("botsCap", !!bad && bad.bots.length === 3, "a 9-bot reply is cut to 3 (bots), got " + (bad && bad.bots.length));
  check("askZero", !!bad && bad.ask === 0, "a negative ask becomes 0");
  const nan = await hostile({ ask: "lots" });
  check("askZero", !!nan && nan.ask === 0, "a non-number ask becomes 0");
  const over = await hostile({ ask: 300, rule: "Ask over $250 first" });
  check("ask250", !!over && over.ask === 0 && over.rule.indexOf("$250") < 0, "anything naming $250 sets ask 0 and drops the $250 from the rule");
  const noNever = await hostile({ never: undefined, collect: undefined });
  check("never", !!noNever && JSON.stringify(noNever.never) === JSON.stringify(["send", "stop", "pay"]), "never is set when the model leaves it out");
  check("collect", !!noNever && noNever.collect === "hold", "collect is set to hold when the model leaves it out");
  const aisOnly = await hostile({ bots: undefined });
  check("fullPack", !!aisOnly && aisOnly.bots.length === 3 && aisOnly.bots[0].name === "Demo Planner", "bots are copied from ais when the model leaves them out");
  const longBrief = await draftWith("grok", fullCompact, { kind: "pack", brief: "x".repeat(2000) });
  check("briefCap", String(userOf(longBrief.body).brief).length === 800, "a 2000-char brief is cut to 800 in the request, got " + String(userOf(longBrief.body).brief).length);
  sent = null;
  const none = await draftWith("grok", fullCompact, { kind: "pack", brief: "   " });
  check("briefCap", none.out && none.out.ok === false && none.out.reason === "no-brief" && none.sent === null, "an empty brief is no-brief and sends nothing");

  // Cut-off, malformed and stray replies: bad-json, no pack, never throws.
  const cut = JSON.stringify(Object.assign({}, full, { bots: full.ais }));
  const cases = [
    ["cut mid-object", cut.slice(0, 1800)],
    ["cut inside a string", cut.slice(0, cut.indexOf("Plans the demo") + 9)],
    ["cut after a comma", cut.slice(0, cut.indexOf('"workflows"') - 1)],
    ["cut inside the last ai", cut.slice(0, cut.lastIndexOf("Drafts label pitches") + 5)],
    ["fenced and cut", "```json\n" + cut.slice(0, 2500)],
    ["cut right after face", cut.slice(0, cut.indexOf('"useCategories"') - 1)],
    ["prose, no JSON", "Sorry, I cannot draft that pack right now."],
    ["empty", ""],
    ["lone brace", "{"],
    ["empty object", "{}"],
    ["object with no name", "{\"does\":\"Draft songs\",\"ais\":[{\"name\":\"A\"}]}"],
    ["blank name", "{\"name\":\"   \",\"ais\":[]}"],
    ["name not text", "{\"name\":{\"x\":1},\"ais\":[]}"],
    ["array of packs cut", "[" + cut.slice(0, 900)],
    ["array holding a no-name object", "[{\"does\":\"x\"}]"],
    ["json with trailing prose and a brace", "{\"does\":\"x\"} then {oops"]
  ];
  for (let i = 0; i < cases.length; i++) {
    let r = null;
    let threw = "";
    try { r = await draftWith("grok", cases[i][1], { kind: "pack" }); } catch (e) { threw = String(e && e.message); }
    const o = r && r.out;
    check("truncFallback", !threw && !!o && o.ok === false && o.reason === "bad-json" && !("pack" in o) && !o.pack, "pack reply '" + cases[i][0] + "' is bad-json with no Pack" + (threw ? " (threw " + threw + ")" : ""));
  }
  const keep = await draftWith("grok", "{\"name\":\"Whole\",\"ais\":[]}", { kind: "pack" });
  check("truncFallback", keep.out && keep.out.ok === true && keep.out.pack.name === "Whole", "a small but whole named Pack is still accepted");
  const aiEmpty = await draftWith("grok", "{}", { kind: "ai" });
  check("aiParse", aiEmpty.out && aiEmpty.out.ok === true && !!aiEmpty.out.pack, "kind ai still accepts a nameless object as before (unchanged)");
  check("collect", aiEmpty.out && aiEmpty.out.pack && aiEmpty.out.pack.collect === "hold" && JSON.stringify(aiEmpty.out.pack.never) === JSON.stringify(["send", "stop", "pay"]), "kind ai still forces collect hold and never send/stop/pay");
  const aiCut = await draftWith("grok", cut.slice(0, 1800), { kind: "ai" });
  check("aiParse", aiCut.out && aiCut.out.ok === false && aiCut.out.reason === "bad-json", "kind ai cut-off reply is still bad-json");
  const aiMany = await draftWith("grok", JSON.stringify(Object.assign({}, full, { ais: full.ais.concat(full.ais), bots: undefined })), { kind: "ai" });
  check("aiParse", aiMany.out && aiMany.out.pack && aiMany.out.pack.ais.length === 6, "kind ai output is not cut to 3 here (unchanged)");

  // HTTP and network failures fall back, never throw.
  mode = "http";
  const h = await grok.studioDraft(BRIEF, slug, { kind: "pack" });
  check("errFallback", h && h.ok === false && h.reason === "http-500" && !h.pack, "an upstream 500 is http-500 with no Pack");
  mode = "throw";
  let netThrew = "";
  let n = null;
  try { n = await grok.studioDraft(BRIEF, slug, { kind: "pack" }); } catch (e) { netThrew = String(e && e.message); }
  check("errFallback", !netThrew && n && n.ok === false && n.reason === "net" && !n.pack, "a network failure is net with no Pack, not a throw" + (netThrew ? " (threw)" : ""));
  mode = "ok";

  // No desk key: nothing is sent.
  mem.connections = [];
  sent = null;
  const noKey = await grok.studioDraft(BRIEF, slug, { kind: "pack" });
  check("needsKey", noKey && noKey.ok === false && noKey.skipped === true && noKey.reason === "needsKey" && sent === null, "no desk key is needsKey and sends nothing");

  global.fetch = realFetch;
  AbortSignal.timeout = realTimeout;
  try { fs.rmSync(store, { force: true }); } catch (e) {}
}

const G = "api/_grok.js";
const MUTS = [
  { name: "pack max_tokens left at 500 (grok, openai)", groups: ["headroom", "kindRouting", "packTokens"], file: G, from: "      max_tokens: kind === \"pack\" ? STUDIO_PACK_MAX_TOKENS : STUDIO_AI_MAX_TOKENS,\n      messages: [", to: "      max_tokens: STUDIO_AI_MAX_TOKENS,\n      messages: [" },
  { name: "pack max_tokens left at 500 (anthropic)", groups: ["kindRouting", "packTokensAnthropic"], file: G, from: "max_tokens: kind === \"pack\" ? STUDIO_PACK_MAX_TOKENS : STUDIO_AI_MAX_TOKENS, temperature: 0.2, system:", to: "max_tokens: STUDIO_AI_MAX_TOKENS, temperature: 0.2, system:" },
  { name: "pack max_tokens 1200, under the measured Pack", groups: ["headroom", "kindRouting", "packTokens", "packTokensAnthropic"], file: G, from: "const STUDIO_PACK_MAX_TOKENS = 2000;", to: "const STUDIO_PACK_MAX_TOKENS = 1200;" },
  { name: "kind ai max_tokens raised to 2000", groups: ["aiBody", "aiTokens", "kindRouting"], file: G, from: "const STUDIO_AI_MAX_TOKENS = 500;", to: "const STUDIO_AI_MAX_TOKENS = 2000;" },
  { name: "kind ai max_tokens cut to 400", groups: ["aiBody", "aiTokens", "kindRouting"], file: G, from: "const STUDIO_AI_MAX_TOKENS = 500;", to: "const STUDIO_AI_MAX_TOKENS = 400;" },
  { name: "kind ai gets the pack prompt", groups: ["aiBody", "aiNoHints", "aiPrompt", "kindRouting"], file: G, from: "  if (kind !== \"pack\") return STUDIO_SYSTEM;\n", to: "" },
  { name: "kind pack keeps the old prompt (no face, no useCategories)", groups: ["aisHint", "askHint", "catHint", "catLabels", "faceHint"], file: G, from: "  if (kind !== \"pack\") return STUDIO_SYSTEM;", to: "  return STUDIO_SYSTEM;" },
  { name: "face schema hint dropped", groups: ["faceHint"], file: G, from: "const STUDIO_FACE_SCHEMA = \"\\\"face\\\":{\\\"who\\\":{\\\"key\\\":\\\"\\\",\\\"label\\\":\\\"\\\"},\\\"what\\\":{\\\"key\\\":\\\"\\\",\\\"label\\\":\\\"\\\"},\\\"when\\\":{\\\"key\\\":\\\"\\\",\\\"label\\\":\\\"\\\"},\\\"where\\\":{\\\"key\\\":\\\"\\\",\\\"label\\\":\\\"\\\"},\\\"how\\\":\\\"\\\"},\\\"useCategories\\\"", to: "const STUDIO_FACE_SCHEMA = \"\\\"useCategories\\\"" },
  { name: "useCategories schema hint dropped", groups: ["catHint"], file: G, from: "\\\"how\\\":\\\"\\\"},\\\"useCategories\\\":[\\\"\\\"],\";", to: "\\\"how\\\":\\\"\\\"},\";" },
  { name: "useCategories labels not listed", groups: ["catLabels"], file: G, from: "    labels = require(\"./_use-categories\").flatten().map(function (row) { return row.label; }).join(\" | \");", to: "    labels = \"\";" },
  { name: "bots left in the pack schema", groups: ["aisHint"], file: G, from: "STUDIO_SYSTEM.split(STUDIO_BOTS_SCHEMA).join(\"\").split(", to: "STUDIO_SYSTEM.split(" },
  { name: "at most 3 ais hint dropped", groups: ["aisHint"], file: G, from: "At most 3 ais and 3 workflows. ", to: "" },
  { name: "ask 0 hint dropped", groups: ["askHint"], file: G, from: " ask stays 0.\";", to: "\";" },
  { name: "never dropped from the draft", groups: ["collect", "never"], file: G, from: "    parsed.never = [\"send\", \"stop\", \"pay\"];\n", to: "" },
  { name: "never altered (pay dropped)", groups: ["collect", "never"], file: G, from: "    parsed.never = [\"send\", \"stop\", \"pay\"];", to: "    parsed.never = [\"send\", \"stop\"];" },
  { name: "collect not forced to hold", groups: ["collect"], file: G, from: "    parsed.collect = \"hold\";\n", to: "" },
  { name: "negative or NaN ask kept", groups: ["askZero"], file: G, from: "      parsed.ask = Number.isFinite(n) && n >= 0 ? n : 0;", to: "      parsed.ask = n;" },
  { name: "$250 ask kept", groups: ["ask250"], file: G, from: "      parsed.ask = 0;\n      if (parsed.rule)", to: "      if (parsed.rule)" },
  { name: "ais not cut to 3", groups: ["aisCap"], file: G, from: "      if (Array.isArray(parsed.ais)) parsed.ais = parsed.ais.slice(0, 3);\n", to: "" },
  { name: "bots not cut to 3", groups: ["botsCap"], file: G, from: "      if (Array.isArray(parsed.bots)) parsed.bots = parsed.bots.slice(0, 3);\n", to: "" },
  { name: "Desk AI cap is 4", groups: ["aisCap"], file: G, from: "parsed.ais = parsed.ais.slice(0, 3);", to: "parsed.ais = parsed.ais.slice(0, 4);" },
  { name: "nameless Pack accepted", groups: ["truncFallback"], file: G, from: "typeof parsed.name !== \"string\" || !parsed.name.trim()", to: "false" },
  { name: "cut-off JSON salvaged into a half Pack", groups: ["aiParse", "truncFallback"], file: G, from: "  } catch (e) {\n    return null;\n  }\n}\n\nfunction applyGrok", to: "  } catch (e) {\n    return { name: raw.slice(start + 1, start + 40) };\n  }\n}\n\nfunction applyGrok" },
  { name: "timeout 30 s", groups: ["aiTimeout", "timeout14s"], file: G, from: "AbortSignal.timeout(14000)", to: "AbortSignal.timeout(30000)" },
  { name: "brief cap 1000", groups: ["briefCap"], file: G, from: "const text = String(brief || \"\").trim().slice(0, 800);", to: "const text = String(brief || \"\").trim().slice(0, 1000);" },
  { name: "request never list shortened", groups: ["aiBody", "kindRouting", "requestNever"], file: G, from: "never: [\"send\", \"stop\", \"pay\", \"bind\", \"mail\"], collect: \"hold\"", to: "never: [\"send\", \"stop\", \"pay\"], collect: \"hold\"" },
  { name: "request collect not hold", groups: ["aiBody", "kindRouting", "requestCollect"], file: G, from: "collect: \"hold\", aisBound", to: "collect: \"auto\", aisBound" },
  { name: "face stripped from the draft", groups: ["fullPack", "roundTrip"], file: G, from: "    if (kind === \"pack\") {\n      if (Array.isArray(parsed.ais))", to: "    if (kind === \"pack\") {\n      delete parsed.face;\n      if (Array.isArray(parsed.ais))" },
  { name: "useCategories stripped from the draft", groups: ["fullPack", "roundTrip"], file: G, from: "    if (kind === \"pack\") {\n      if (Array.isArray(parsed.ais))", to: "    if (kind === \"pack\") {\n      delete parsed.useCategories;\n      if (Array.isArray(parsed.ais))" },
  { name: "default kind is ai", groups: ["kindRouting"], file: G, from: "|| \"pack\").toLowerCase();", to: "|| \"ai\").toLowerCase();" },
  { name: "kind not lowercased", groups: ["kindRouting"], file: G, from: "const kind = String((opts && opts.kind) || \"pack\").toLowerCase();", to: "const kind = String((opts && opts.kind) || \"pack\");" },
  { name: "network error thrown", groups: ["errFallback"], file: G, from: "    return passRules({ ok: false, skipped: false, reason: \"net\", error: clip(e && e.message, 80) });", to: "    throw e;" },
  { name: "kind ai system prompt edited", groups: ["aiBody", "aiPrompt", "kindRouting"], file: G, from: "Never auto-mail. Desk AIs", to: "Never auto-mail! Desk AIs" },
  { name: "gemini ignores the pack prompt", groups: ["aisHint", "askHint", "catHint", "catLabels", "faceHint"], file: G, from: "        system_instruction: studioSystem(kind),", to: "        system_instruction: STUDIO_SYSTEM," },
  { name: "anthropic ignores the pack prompt", groups: ["aisHint", "askHint", "catHint", "catLabels", "faceHint"], file: G, from: "system: studioSystem(kind), messages:", to: "system: STUDIO_SYSTEM, messages:" }
];

function applyMutant(dir, m) {
  const full = path.join(dir, m.file);
  const src = fs.readFileSync(full, "utf8");
  if (src.indexOf(m.from) < 0) return "anchor missing: " + m.name;
  if (src.indexOf(m.from) !== src.lastIndexOf(m.from)) return "anchor not unique: " + m.name;
  fs.writeFileSync(full, src.split(m.from).join(m.to));
  return "";
}
function runCopy(dir, args) {
  return spawnSync(process.execPath, [path.join(dir, "scripts/check-speak-pack-api.js")].concat(args), {
    cwd: dir, encoding: "utf8", timeout: 180000, maxBuffer: 32 * 1024 * 1024,
    env: { PATH: process.env.PATH, HOME: process.env.HOME || os.tmpdir(), TMPDIR: os.tmpdir() }
  });
}

async function mutants() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aia-speak-pack-mut-"));
  const dir = path.join(tmp, "repo");
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.cpSync(path.join(root, "api"), path.join(dir, "api"), { recursive: true });
  fs.cpSync(path.join(root, "data"), path.join(dir, "data"), { recursive: true });
  ["_env-guard.js", "check-speak-pack-api.js"].forEach(function (f) { fs.copyFileSync(path.join(root, "scripts", f), path.join(dir, "scripts", f)); });
  const snaps = {};
  Array.from(new Set(MUTS.map(function (m) { return m.file; }))).forEach(function (f) { snaps[f] = fs.readFileSync(path.join(dir, f), "utf8"); });
  const restore = function () { Object.keys(snaps).forEach(function (f) { fs.writeFileSync(path.join(dir, f), snaps[f]); }); };
  let caught = 0, exact = 0, drops = 0;
  try {
    const control = runCopy(dir, ["--behavior"]);
    if (control.status === 0) pass("control: the unmodified copy passes"); else fail("control: the unmodified copy failed: " + String((control.stderr || "").split("\n").find(function (l) { return l.indexOf("FAIL") === 0; }) || control.error || control.status).slice(0, 200));
    if (failed) return;
    for (let i = 0; i < MUTS.length; i++) {
      const m = MUTS[i];
      restore();
      const why = applyMutant(dir, m);
      if (why) { fail(why); continue; }
      const r = runCopy(dir, ["--behavior", "--report"]);
      const d = runCopy(dir, ["--behavior", "--drop=" + m.groups.join(",")]);
      restore();
      const text = (r.stdout || "") + "\n" + (r.stderr || "");
      const got = Array.from(new Set(text.split("\n").filter(function (l) { return l.indexOf("GROUPFAIL ") === 0; }).map(function (l) { return l.slice(10).trim(); }))).sort().join(",");
      const want = m.groups.slice().sort().join(",");
      if (r.status) { caught += 1; pass("mutant caught: " + m.name + " [" + got + "]"); } else fail("mutant survived: " + m.name);
      if (r.status && got === want) exact += 1; else if (r.status) fail("mutant " + m.name + " caught by [" + got + "], declared [" + want + "]");
      if (!d.status) { drops += 1; pass("drop " + want + " lets " + m.name + " survive"); } else fail("drop " + want + " still catches " + m.name);
    }
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }
  pass("mutants: " + caught + "/" + MUTS.length + " caught, " + exact + " by exactly their groups, " + drops + " drop proofs");
  console.log("check-speak-pack-api: mutants " + caught + "/" + MUTS.length + " caught, " + exact + " exact, " + drops + " drop proofs");
}

async function main() {
  try {
    if (MUTANTS_MODE) await mutants();
    else await behavior();
  } catch (e) {
    failed += 1;
    console.error("FAIL " + (e && e.stack || e));
  }
  if (failed) { console.error("check-speak-pack-api: " + failed + " failed"); process.exitCode = 1; } else if (!MUTANTS_MODE) console.log("check-speak-pack-api: ok");
}
main().then(function () { process.exit(process.exitCode || 0); });
