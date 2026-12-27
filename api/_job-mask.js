// Names on a job read, for a seat that is not the owner.
// One helper for GET /api/jobs, the queue read, and any jobs response that
// echoes a card. The stored row is never written. Callers pass a copy in
// only by reading what this returns.
// actorLabel is left as stored. The card-thread read path redacts that label.
// actorKind, role, kind, and whoKind stay so the desk can still show who-kind.
const crypto = require("crypto");
const { isOwner, blobAllowed, blobStoreId, blobToken } = require("./_lib");

const BLANK = {
  from: 1,
  contactName: 1,
  whoTapped: 1,
  assignee: 1,
  doneBy: 1,
  sentByAgent: 1,
  priorityBy: 1,
  who: 1,
  email: 1
};
const SKIP = {
  actorLabel: 1,
  actorKind: 1,
  role: 1,
  kind: 1,
  whoKind: 1,
  requestedKind: 1,
  droppedByKind: 1,
  status: 1,
  id: 1,
  step: 1,
  rail: 1,
  pack: 1,
  provider: 1,
  workspace: 1,
  slug: 1,
  desk: 1,
  accountId: 1,
  personId: 1,
  assigneeId: 1,
  whoTappedId: 1,
  doneById: 1,
  cardId: 1,
  aiId: 1,
  walletId: 1
};
const ROLE_WORD = {
  owner: 1, helper: 1, family: 1, employee: 1, friend: 1, member: 1, staff: 1,
  agent: 1, human: 1, ai: 1, si: 1, ext: 1, desk: 1, drop: 1, widget: 1, grok: 1,
  capture: 1, create: 1, webhook: 1, hook: 1, pipe: 1, worker: 1, system: 1,
  note: 1, ask: 1, tell: 1, follow: 1, rec: 1, then: 1, "desk-chat": 1,
  doer: 1, rail: 1, foreman: 1, mapper: 1, packer: 1, builder: 1
};

function roleWord(value) {
  return ROLE_WORD[String(value || "").trim().toLowerCase()] === true;
}

// A channel tag is one lowercase token (widget, onboard, desk-chat).
// A person's name is not. Those tags stay so the card still shows where it came from.
function channelFrom(value) {
  const s = String(value || "").trim();
  if (!s || roleWord(s)) return true;
  return /^[a-z0-9][a-z0-9-]{0,40}$/.test(s);
}

// A stranger has no seat. This mask is for seated non-owners only.
function seatSeesNames(person) {
  if (!person) return true;
  return isOwner(person);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function escapeReg(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function addName(found, value) {
  const s = String(value || "").trim();
  if (s.length < 3 || roleWord(s) || channelFrom(s)) return;
  const low = s.toLowerCase();
  for (let i = 0; i < found.length; i++) {
    if (found[i].toLowerCase() === low) return;
  }
  found.push(s);
}

function personish(node) {
  if (!node || typeof node !== "object" || Array.isArray(node)) return false;
  if (node.url || node.bytes != null || node.type) return false;
  return !!(node.role || node.actorKind || node.deskAi || node.whoKind || node.crew || node.kind);
}

function collectFrom(node, found) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    node.forEach(function (item) { collectFrom(item, found); });
    return;
  }
  Object.keys(node).forEach(function (k) {
    const v = node[k];
    if (typeof v === "string") {
      if (k === "actorLabel" && (redactedHuman(v) || roleWord(v))) return;
      if (BLANK[k] || k === "actorLabel" || (k === "name" && personish(node))) addName(found, v);
      else if (k === "label" && (node.does || node.crew || node.deskAi)) addName(found, v);
      return;
    }
    if (v && typeof v === "object") collectFrom(v, found);
  });
}

function namesFor(node, people) {
  const found = [];
  collectFrom(node, found);
  (people || []).forEach(function (p) { if (p) addName(found, p.name); });
  found.sort(function (a, b) { return b.length - a.length; });
  return found;
}

// readTalk's human label. It is not a channel tag (the tag test is lowercase)
// and not a seat name. A later mask pass must leave it so the card-thread
// read stays the writer of that label.
function redactedHuman(value) {
  return value === "You";
}

function shouldBlank(key, value, node) {
  if (typeof value !== "string") return false;
  if (key === "name") return personish(node);
  if (!BLANK[key]) return false;
  if (key === "from" && (channelFrom(value) || redactedHuman(value))) return false;
  if (key === "who" && roleWord(value)) return false;
  return true;
}

function blankNames(node) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    node.forEach(blankNames);
    return;
  }
  Object.keys(node).forEach(function (k) {
    const v = node[k];
    if (shouldBlank(k, v, node)) {
      node[k] = "";
      return;
    }
    if (v && typeof v === "object") blankNames(v);
  });
}

function replaceNames(text, names) {
  let out = String(text);
  // Longest first, then the rest. One field can hold two names ("Dana told Lee").
  for (let i = 0; i < names.length; i++) {
    const re = new RegExp("(^|[^A-Za-z0-9])" + escapeReg(names[i]) + "([^A-Za-z0-9]|$)", "gi");
    out = out.replace(re, function (_m, before, after) { return (before || "") + (after || ""); });
  }
  return out;
}

// Only the lines that are built from a person's name. Card title, notes, and
// draft text stay, so a title that happens to include a seat name still reads.
function scrubSelected(node, names) {
  if (!node || typeof node !== "object" || !names.length) return;
  if (Array.isArray(node)) {
    node.forEach(function (item) { scrubSelected(item, names); });
    return;
  }
  ["next", "needLine", "followNote"].forEach(function (k) {
    if (typeof node[k] === "string") node[k] = replaceNames(node[k], names);
  });
  if (typeof node.label === "string" && (node.does || node.crew || node.deskAi)) {
    node.label = replaceNames(node.label, names);
  }
  if (Array.isArray(node.log)) {
    node.log = node.log.map(function (line) {
      return typeof line === "string" ? replaceNames(line, names) : line;
    });
  }
  // desk.name is the shop label. When that label is a person's name, a
  // non-owner read must not carry it. The stored desk row is not written.
  if (node.desk && typeof node.desk === "object" && !Array.isArray(node.desk) && typeof node.desk.name === "string") {
    node.desk.name = replaceNames(node.desk.name, names);
  }
  Object.keys(node).forEach(function (k) {
    if (k === "log" || k === "thread" || k === "replies" || k === "you" || k === "people" || k === "draft" || k === "agentDraft") return;
    const v = node[k];
    if (v && typeof v === "object") scrubSelected(v, names);
  });
}

function scrubRows(list, names, keys) {
  if (!names.length) return;
  (list || []).forEach(function (row) {
    if (!row || typeof row !== "object") return;
    keys.forEach(function (k) {
      if (typeof row[k] !== "string") return;
      if (k === "from" && channelFrom(row[k])) return;
      row[k] = replaceNames(row[k], names);
    });
  });
}

// actorKind stays. role, kind, and whoKind stay. This walk does not delete them.
function keepRoleTags(node) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    node.forEach(keepRoleTags);
    return;
  }
  Object.keys(node).forEach(function (k) {
    if (k === "actorKind" || k === "role" || k === "kind" || k === "whoKind") return;
    const v = node[k];
    if (v && typeof v === "object") keepRoleTags(v);
  });
}

function applyMask(node, people) {
  const names = namesFor(node, people);
  blankNames(node);
  scrubSelected(node, names);
  scrubRows(node && node.inbox, names, ["text", "from"]);
  scrubRows(node && node.audit, names, ["action", "agent"]);
  scrubRows(node && node.money, names, ["who", "what"]);
  keepRoleTags(node);
}

function maskJob(job, person, people) {
  if (!job || typeof job !== "object") return job;
  if (seatSeesNames(person)) return job;
  const copy = clone(job);
  applyMask(copy, people);
  return copy;
}

function maskText(text, person, people, job) {
  if (text == null || seatSeesNames(person)) return text;
  return replaceNames(String(text), namesFor(job, people));
}

function maskNeeds(actions, person, people, job) {
  if (!actions || seatSeesNames(person)) return actions;
  const names = namesFor(job, people);
  return actions.map(function (action) {
    if (!action || typeof action !== "object") return action;
    const out = Object.assign({}, action);
    if (typeof out.label === "string") out.label = replaceNames(out.label, names);
    if (typeof out.href === "string") out.href = replaceNames(out.href, names);
    return out;
  });
}

function callerName(person) {
  return person && person.name ? String(person.name) : "";
}

// Id when both sides have one. A nameless row is not the caller.
function isCallerSeat(row, person) {
  if (!row || !person) return false;
  if (person.id && row.id) return String(row.id) === String(person.id);
  const mine = callerName(person);
  return !!mine && row.name === mine;
}

// Non-owners keep their own seat name. Every other seat name is cleared.
// Role, kind, and the other display fields stay.
function maskSeatList(list, person) {
  return (list || []).map(function (row) {
    if (!row || typeof row !== "object" || Array.isArray(row)) return row;
    const copy = Object.assign({}, row);
    if (!isCallerSeat(copy, person) && typeof copy.name === "string") copy.name = "";
    return copy;
  });
}

// you.name is the caller's own name. Another person's name does not stay.
function maskYouBlock(you, person) {
  if (!you || typeof you !== "object" || Array.isArray(you)) return you;
  const copy = Object.assign({}, you);
  copy.name = callerName(person);
  return copy;
}

function maskCardNeeds(card, person, people) {
  if (!card || typeof card !== "object" || Array.isArray(card)) return;
  if (Array.isArray(card.needs)) card.needs = maskNeeds(card.needs, person, people, card);
}

// Say and the other echoes return the stored card. maskNeeds has to run
// while the name fields are still on that copy, before they are blanked.
function maskResponseNeeds(body, person, people) {
  maskCardNeeds(body.job, person, people);
  ["jobs", "cap"].forEach(function (key) {
    if (!Array.isArray(body[key])) return;
    body[key].forEach(function (card) { maskCardNeeds(card, person, people); });
  });
}

// Job output is owner-only, same as the desk Output box. output, outputs,
// result, and results are removed from the response copy for every caller
// who is not the desk owner (helper, employee, family, friend, desk AI,
// unknown role, or no seat). The stored card is not written.
// A talk line's own output string stays only when that line is a direct
// element of the job's own thread or replies. The same shape inside custom,
// or anywhere else, is output and goes. Nested output on a talk line still
// goes. Past 24 levels the rest of that branch is left off the copy.
const OUTPUT_KEYS = { output: 1, outputs: 1, result: 1, results: 1 };

function seatSeesJobOutput(person) {
  return !!(person && isOwner(person));
}

function talkOutputSlot(node, key, slot) {
  if (key !== "output") return false;
  if (slot !== true) return false;
  if (!node || typeof node !== "object" || Array.isArray(node)) return false;
  if (typeof node.output !== "string") return false;
  if (node.workspace || node.title) return false;
  if (typeof node.actorKind === "string" && node.actorKind) return true;
  if (typeof node.input === "string" && (typeof node.text === "string" || typeof node.kind === "string")) return true;
  return false;
}

function stripJobOutput(node, depth, slot) {
  const d = depth || 0;
  if (d > 24) return undefined;
  if (!node || typeof node !== "object") return node;
  if (Array.isArray(node)) {
    let changed = false;
    const list = [];
    node.forEach(function (item) {
      const next = stripJobOutput(item, d + 1, false);
      if (next === undefined) { changed = true; return; }
      if (next !== item) changed = true;
      list.push(next);
    });
    return changed ? list : node;
  }
  let out = node;
  function own() {
    if (out === node) out = Object.assign({}, node);
    return out;
  }
  Object.keys(node).forEach(function (k) {
    if (OUTPUT_KEYS[k] && !talkOutputSlot(node, k, slot)) {
      delete own()[k];
      return;
    }
    const v = out[k];
    if (!v || typeof v !== "object") return;
    let next;
    if (d === 0 && (k === "thread" || k === "replies") && Array.isArray(v)) {
      let changed = false;
      const list = [];
      v.forEach(function (item) {
        const row = stripJobOutput(item, d + 1, true);
        if (row === undefined) { changed = true; return; }
        if (row !== item) changed = true;
        list.push(row);
      });
      next = changed ? list : v;
    } else {
      next = stripJobOutput(v, d + 1, false);
    }
    if (next === undefined) delete own()[k];
    else if (next !== v) own()[k] = next;
  });
  return out;
}

function stripJobsOutput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return body;
  const one = ["job", "nextJob"];
  const many = ["jobs", "cap"];
  let out = body;
  function own() {
    if (out === body) out = Object.assign({}, body);
    return out;
  }
  one.forEach(function (k) {
    if (!body[k] || typeof body[k] !== "object" || Array.isArray(body[k])) return;
    const next = stripJobOutput(body[k], 0);
    if (next !== body[k]) own()[k] = next;
  });
  many.forEach(function (k) {
    if (!Array.isArray(body[k])) return;
    let changed = false;
    const list = body[k].map(function (item) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return item;
      const next = stripJobOutput(item, 0, false);
      if (next !== item) changed = true;
      return next;
    });
    if (changed) own()[k] = list;
  });
  return out;
}

// Card, thread, and the other read rows are masked. For a non-owner, the
// people list keeps only that caller's name, and you.name is only theirs.
// Title, notes, draft, and thread reply text stay. Those are free text.
// Output and result fields are removed here too, including for a stranger,
// who otherwise skips the name mask. Owners keep every output field.
function maskJobsResponse(body, person, people) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return body;
  if (!seatSeesJobOutput(person)) body = stripJobsOutput(body);
  if (seatSeesNames(person)) return body;
  const hadYou = Object.prototype.hasOwnProperty.call(body, "you");
  const hadPeople = Object.prototype.hasOwnProperty.call(body, "people");
  const copy = clone(body);
  if (hadYou) delete copy.you;
  if (hadPeople) delete copy.people;
  maskResponseNeeds(copy, person, people);
  applyMask(copy, people);
  if (hadYou) copy.you = maskYouBlock(body.you, person);
  if (hadPeople) copy.people = maskSeatList(body.people, person);
  return copy;
}

// ---- Custom card faces (C1) ----
// The face text never rides on a job row. job.faceStamp is server-only (top
// level, not on pickFields' list, so no body and no hook can set it) and holds
// { by: owner seat id, h: sha-256 hex, n: raw UTF-8 bytes, ref, share, at }.
// Every response drops faceStamp (ref included) for every seat. A row carries
// faceInfo instead: the owner gets { n, h, run: true, share }; a helper gets
// { n, h, run: false } only when share is "helpers"; anyone else gets nothing.
// The cap counts raw UTF-8 bytes of the text, not the sealed object.
const FACE_MAX = 1048576;
const FACE_DESK_MAX = 250;
const FACE_KEYS = ["faceHtml", "faceShare", "faceStamp", "faceInfo"];
const FACE_NAME = /^aia\/faces\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[0-9a-f]{16}$/;
const FACE_HOST = /^[a-z0-9-]+\.(public|private)\.blob\.vercel-storage\.com$/;

function hasOwn(node, key) {
  return !!node && Object.prototype.hasOwnProperty.call(node, key);
}

function faceBytes(text) {
  return Buffer.byteLength(String(text), "utf8");
}

function faceHash(text) {
  return crypto.createHash("sha256").update(String(text), "utf8").digest("hex");
}

function faceTextOk(text) {
  return typeof text === "string" && text.length > 0 && text.indexOf("\u0000") < 0 && faceBytes(text) <= FACE_MAX;
}

// Our own store's host label: the store id (BLOB_STORE_ID, or the id inside a
// vercel_blob_rw_<id>_ token), lower case, without "store_". "" when unknown,
// so a production ref fails closed rather than trusting another store.
function faceStoreLabel() {
  let id = String((blobStoreId && blobStoreId()) || "");
  if (!id) {
    const t = String((blobToken && blobToken()) || "");
    if (/^vercel_blob_rw_/.test(t)) id = t.split("_")[3] || "";
  }
  id = id.toLowerCase().replace(/^store_/, "");
  return /^[a-z0-9-]+$/.test(id) ? id : "";
}

// Production refs are a Blob URL for aia/faces/<uuid>-<hex>; a preview or
// local run keeps the file driver ("file:aia/faces/..."). Anything else is "".
function facePathOf(ref) {
  const s = typeof ref === "string" ? ref : "";
  if (!s) return "";
  if (blobAllowed()) {
    let u = null;
    try { u = new URL(s); } catch (e) { return ""; }
    if (u.protocol !== "https:" || u.username || u.password || u.port || u.search || u.hash) return "";
    if (!FACE_HOST.test(u.hostname) || u.hostname.split(".")[0] !== faceStoreLabel()) return "";
    const name = u.pathname.slice(1);
    return FACE_NAME.test(name) ? name : "";
  }
  const m = /^file:(.+)$/.exec(s);
  return m && FACE_NAME.test(m[1]) ? m[1] : "";
}

function faceSeatOpen(p) {
  return !!(p && p.status !== "pending" && p.status !== "denied" && p.status !== "removed");
}

function faceOwnerSeat(people, id) {
  if (typeof id !== "string" || !id) return false;
  return (people || []).some(function (p) {
    return p && String(p.id || "") === id && faceSeatOpen(p) && isOwner(p) && !p.deskAi;
  });
}

// "owner", "helper" (a helper seat, never family, friend, staff or a desk AI), or "".
function faceSeat(person) {
  if (!person || person.deskAi || !faceSeatOpen(person)) return "";
  if (isOwner(person)) return "owner";
  if (String(person.role || "").toLowerCase() === "helper") return "helper";
  return "";
}

function faceStampOk(stamp, people) {
  if (!stamp || typeof stamp !== "object" || Array.isArray(stamp)) return false;
  if (!faceOwnerSeat(people, stamp.by)) return false;
  if (typeof stamp.h !== "string" || !/^[0-9a-f]{64}$/.test(stamp.h)) return false;
  if (!Number.isInteger(stamp.n) || stamp.n < 1 || stamp.n > FACE_MAX) return false;
  if (stamp.share !== "" && stamp.share !== "helpers") return false;
  return !!facePathOf(stamp.ref);
}

function faceInfoFor(stamp, person, people) {
  if (!faceStampOk(stamp, people)) return null;
  const seat = faceSeat(person);
  if (seat === "owner") return { n: stamp.n, h: stamp.h.slice(0, 16), run: true, share: stamp.share };
  if (seat === "helper" && stamp.share === "helpers") return { n: stamp.n, h: stamp.h.slice(0, 16), run: false };
  return null;
}

// The opened object must name this job, this seat, this path, this hash and
// this size, and its text must hash and measure the same. Else null.
function faceRecordText(rec, stamp, jobId, name) {
  if (!rec || typeof rec !== "object" || Array.isArray(rec) || rec.aia !== "aia-face-1") return null;
  if (!stamp || rec.job !== jobId || rec.by !== stamp.by || rec.path !== name || !name) return null;
  if (!faceTextOk(rec.face)) return null;
  const n = faceBytes(rec.face);
  const h = faceHash(rec.face);
  if (n !== stamp.n || rec.n !== n || h !== stamp.h || rec.h !== h) return null;
  return rec.face;
}

const FACE_GAP = "[\\s\\x00-\\x1f]*";
function faceSpaced(word) {
  return word.split("").join(FACE_GAP);
}
const FACE_SCHEME = new RegExp("(?:" + faceSpaced("java") + "|" + faceSpaced("vb") + ")" + FACE_GAP + faceSpaced("script") + FACE_GAP + ":", "gi");
const FACE_DATA = new RegExp(faceSpaced("data") + FACE_GAP + ":" + FACE_GAP + "(?:text\\/html|image\\/svg|application\\/|text\\/xml|text\\/javascript)", "gi");
const FACE_TAGS = /<\s*\/?\s*(?:iframe|frameset|frame|object|embed|applet|form|meta|base|link|portal)\b[^>]*>?/gi;
// URL-type attributes: only https:, a relative path or #fragment survive.
const FACE_URL_ATTRS = { href: 1, src: 1, action: 1, formaction: 1, "xlink:href": 1, poster: 1, background: 1, srcset: 1, imagesrcset: 1, data: 1, codebase: 1, cite: 1, longdesc: 1, usemap: 1, lowsrc: 1, dynsrc: 1, manifest: 1, icon: 1, archive: 1, classid: 1, profile: 1 };
const FACE_NAMED = { colon: ":", tab: "\t", newline: "\n", sol: "/", lpar: "(", rpar: ")", period: ".", comma: ",", excl: "!", quot: "\"", apos: "'", amp: "&", lt: "<", gt: ">", nbsp: "\u00a0", num: "#", percnt: "%", equals: "=", plus: "+", bsol: "\\", semi: ";", quest: "?", commat: "@", grave: "`", hyphen: "-", dash: "-", lowbar: "_" };

// One pass of character references: decimal or hex with any zero padding,
// with or without ";", and the named ones above. keep(ch) picks what decodes.
function faceRefs(s, keep) {
  return String(s).replace(/&#(?:[xX]([0-9a-fA-F]+)|([0-9]+));?/g, function (m, hex, dec) {
    const digits = (hex || dec).replace(/^0+/, "") || "0";
    let cp = digits.length > 8 ? 0x110000 : parseInt(digits, hex ? 16 : 10);
    if (!(cp > 0 && cp <= 0x10ffff) || (cp >= 0xd800 && cp <= 0xdfff)) cp = 0xfffd;
    const ch = String.fromCodePoint(cp);
    return keep(ch) ? ch : m;
  }).replace(/&([a-zA-Z]+);?/g, function (m, name) {
    const ch = FACE_NAMED[name.toLowerCase()];
    return ch !== undefined && keep(ch) ? ch : m;
  });
}
function faceFixed(s, keep) {
  let out = String(s == null ? "" : s);
  for (let i = 0; i < 16; i++) {
    const next = faceRefs(out, keep);
    if (next === out) break;
    out = next;
  }
  return out;
}
// Letters, digits, ":" "/" and spaces decode in place (they spell a scheme but
// never make markup). faceDecodeAll decodes every reference it knows.
function faceDecode(s) {
  return faceFixed(s, function (ch) { return /^[A-Za-z0-9:\/\t\n\r ]$/.test(ch); });
}
function faceDecodeAll(s) {
  return faceFixed(s, function () { return true; });
}

// An attribute value that is a URL: decoded to a fixed point, it must have no
// "&" left and be https:, relative, or #fragment. Anything else is dropped.
function faceUrlOk(raw) {
  const d = faceDecodeAll(raw);
  if (d.indexOf("&") >= 0) return false;
  const t = d.replace(/[\t\n\r]/g, "").replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, "");
  if (/[\x00-\x1f\x7f]/.test(t)) return false;
  if (t === "" || t.charAt(0) === "#") return true;
  if (/^[\/\\]{2}/.test(t)) return false;
  const head = t.split(/[\/?#]/)[0];
  const colon = head.indexOf(":");
  if (colon < 0) return true;
  return colon === head.length - 1 && head.slice(0, colon).toLowerCase() === "https";
}
function faceSrcsetOk(raw) {
  const d = faceDecodeAll(raw);
  if (d.indexOf("&") >= 0) return false;
  return d.split(",").every(function (part) {
    const url = part.trim().split(/\s+/)[0] || "";
    return faceUrlOk(url);
  });
}
// Every attribute is written back double-quoted with " < > escaped, so no value
// can close a tag or an element under any parser.
function faceAttrQuote(v) {
  return "\"" + String(v).replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;") + "\"";
}
// The copy is rebuilt from tokens, so every "<" in it starts a tag written here:
// - a tag name or attribute name with odd characters is dropped;
// - every on… attribute is dropped by name; a URL attribute that fails faceUrlOk is dropped;
// - a "<" that does not start a tag is written as &lt;;
// - raw-text and RCDATA bodies (style, title, textarea, xmp, noembed, noframes,
//   noscript, script, iframe, plaintext) are text: their "<" are removed, so they
//   hold no tag whether a parser reads them as text or as markup.
// Text between tags (prose like "once=twice") is otherwise untouched.
const FACE_RAW = { style: 1, title: 1, textarea: 1, xmp: 1, noembed: 1, noframes: 1, noscript: 1, script: 1, iframe: 1, plaintext: 1 };
const FACE_TAG_NAME = /^[a-zA-Z][a-zA-Z0-9-]*$/;
const FACE_ATTR_NAME = /^[a-zA-Z_][a-zA-Z0-9_:.-]*$/;
const FACE_START = /<([a-zA-Z][^\s\/>\x00]*)((?:[^>"']|"[^"]*(?:"|$)|'[^']*(?:'|$))*)(>|$)/y;
const FACE_END = /<\/([a-zA-Z][^\s\/>\x00]*)[^>]*(>|$)/y;
const FACE_ATTR = /([^\s"'>\/=\x00][^\s"'>\/=\x00]*)(?:[\s\x00-\x1f]*=[\s\x00-\x1f]*("[^"]*"?|'[^']*'?|[^\s>]+))?/g;
function faceAttrs(attrText, bad) {
  const out = [];
  String(attrText).replace(FACE_ATTR, function (m, name, value) {
    const lower = name.toLowerCase();
    let raw = value === undefined ? null : value;
    if (raw !== null && (raw.charAt(0) === "\"" || raw.charAt(0) === "'")) {
      const q = raw.charAt(0);
      raw = raw.length > 1 && raw.charAt(raw.length - 1) === q ? raw.slice(1, -1) : raw.slice(1);
    }
    if (!FACE_ATTR_NAME.test(name)) { bad.n += 1; return m; }
    if (/^on/.test(lower)) { bad.n += 1; return m; }
    if (FACE_URL_ATTRS[lower] && raw !== null) {
      const ok = lower === "srcset" || lower === "imagesrcset" ? faceSrcsetOk(raw) : faceUrlOk(raw);
      if (!ok) { bad.n += 1; return m; }
      out.push(name + "=" + faceAttrQuote(faceDecodeAll(raw)));
      return m;
    }
    if (raw !== null && /[<>"]/.test(raw)) bad.n += 1;
    out.push(raw === null ? name : name + "=" + faceAttrQuote(raw));
    return m;
  });
  return out;
}
function faceTagsOff(s, bad) {
  const tally = bad || { n: 0 };
  const src = String(s);
  let out = "";
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf("<", i);
    if (lt < 0) { out += src.slice(i); break; }
    out += src.slice(i, lt);
    FACE_END.lastIndex = lt;
    let m = FACE_END.exec(src);
    if (m) {
      i = lt + m[0].length;
      if (FACE_TAG_NAME.test(m[1])) out += "</" + m[1] + m[2];
      else tally.n += 1;
      continue;
    }
    FACE_START.lastIndex = lt;
    m = FACE_START.exec(src);
    if (!m) {
      out += "&lt;";
      tally.n += 1;
      i = lt + 1;
      continue;
    }
    i = lt + m[0].length;
    const name = m[1];
    if (!FACE_TAG_NAME.test(name)) { tally.n += 1; continue; }
    const lower = name.toLowerCase();
    const attrs = faceAttrs(m[2], tally);
    const self = m[3] === ">" && /(?:^|[\s"'])\/\s*$/.test(m[2]) && !FACE_RAW[lower] ? " /" : "";
    const tag = "<" + name + (attrs.length ? " " + attrs.join(" ") : "") + self + m[3];
    out += tag;
    if (FACE_RAW[lower] && m[3] === ">") {
      const endRe = new RegExp("<\\/" + lower + "(?=[\\s\\/>]|$)", "gi");
      endRe.lastIndex = i;
      const e = endRe.exec(src);
      const body = src.slice(i, e ? e.index : src.length);
      const clean = body.replace(/</g, "");
      if (clean !== body) tally.n += 1;
      out += clean;
      i += body.length;
    }
  }
  return out;
}
function faceTagsBad(s) {
  const tally = { n: 0 };
  faceTagsOff(s, tally);
  return tally.n > 0;
}

function faceDirty(s) {
  const d = faceDecode(s);
  const all = faceDecodeAll(s);
  return /<\s*\/?\s*(?:script|iframe|frameset|frame|object|embed|applet|form|meta|base|link|portal)\b/i.test(d)
    || faceTagsBad(s)
    || new RegExp(FACE_SCHEME.source, "i").test(all)
    || new RegExp(FACE_DATA.source, "i").test(all);
}

// The helper copy: markup and CSS, no script text. Not the boundary (the
// helper frame is sandbox="" with script-src 'none'); it keeps the owner's
// code off a helper's phone. Repeats until nothing changes; null if still dirty.
function faceScriptsOff(html) {
  let s = String(html == null ? "" : html);
  for (let pass = 0; pass < 12; pass++) {
    const before = s;
    s = faceDecode(s);
    s = s.replace(/<!--[\s\S]*?(?:-->|$)/g, "");
    s = s.replace(/<!\[CDATA\[[\s\S]*?(?:\]\]>|$)/gi, "");
    s = s.replace(/<\s*script\b[\s\S]*?(?:<\s*\/\s*script[^>]*>|$)/gi, "");
    s = s.replace(FACE_TAGS, "");
    s = faceTagsOff(s);
    s = s.replace(FACE_SCHEME, "");
    s = s.replace(FACE_DATA, "");
    if (s === before) break;
  }
  return faceDirty(s) ? null : s;
}

// The seat GET /api/jobs?face= answers for, or null: a password aia_session with
// an open seat on this desk (x-pin ignored). PIN, desk-code and x-pin-only
// callers get null. Returns { person, workspace }. faceInfo uses the same seat.
function faceViewerOf(req, workspace) {
  if (!workspace) return null;
  const lib = require("./_lib");
  const session = lib.queueSession(req);
  if (!session) return null;
  const headers = Object.assign({}, (req && req.headers) || {});
  delete headers["x-pin"];
  headers["x-workspace"] = workspace;
  const query = Object.assign({}, (req && req.query) || {});
  query.workspace = workspace;
  const found = lib.deskSeat({ headers: headers, query: query, method: "GET" }, workspace);
  const person = found && found.person;
  const ws = found && found.workspace;
  if (!person || !ws || ws.slug !== workspace) return null;
  if (person.status === "pending" || person.status === "denied") return null;
  const mine = (person.accountId && person.accountId === session.accountId) || (ws.slug === session.workspace && person.id && person.id === session.personId);
  if (!mine || !faceSeat(person)) return null;
  return { person: person, workspace: ws };
}

// Copy-on-write walk: any object carrying faceStamp loses it (faceInfo by
// seat instead), and any custom block loses the face keys. Input is never written.
function maskFaces(node, person, people, depth) {
  const d = depth || 0;
  if (!node || typeof node !== "object" || d > 24) return node;
  if (Array.isArray(node)) {
    let changed = false;
    const list = node.map(function (item) {
      const next = maskFaces(item, person, people, d + 1);
      if (next !== item) changed = true;
      return next;
    });
    return changed ? list : node;
  }
  let out = node;
  function own() {
    if (out === node) out = Object.assign({}, node);
    return out;
  }
  if (hasOwn(node, "faceStamp")) {
    const info = faceInfoFor(node.faceStamp, person, people);
    delete own().faceStamp;
    if (info) out.faceInfo = info;
    else delete out.faceInfo;
  } else if (!person && hasOwn(node, "faceInfo")) {
    delete own().faceInfo;
  }
  const c = node.custom;
  if (c && typeof c === "object" && !Array.isArray(c) && FACE_KEYS.some(function (k) { return hasOwn(c, k); })) {
    const copy = Object.assign({}, c);
    FACE_KEYS.forEach(function (k) { delete copy[k]; });
    own().custom = copy;
  }
  Object.keys(out).forEach(function (k) {
    const v = out[k];
    if (!v || typeof v !== "object") return;
    const next = maskFaces(v, person, people, d + 1);
    if (next !== v) own()[k] = next;
  });
  return out;
}

module.exports = {
  seatSeesNames,
  seatSeesJobOutput,
  stripJobOutput,
  stripJobsOutput,
  maskJob,
  maskText,
  maskNeeds,
  maskJobsResponse,
  FACE_MAX,
  FACE_DESK_MAX,
  FACE_KEYS,
  faceBytes,
  faceHash,
  faceTextOk,
  facePathOf,
  faceSeat,
  faceStampOk,
  faceInfoFor,
  faceRecordText,
  faceScriptsOff,
  faceDirty,
  faceViewerOf,
  maskFaces
};
