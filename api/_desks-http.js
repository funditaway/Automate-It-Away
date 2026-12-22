const lib = require("./_lib");
const {
  cors, mem, save, ready, readBody, slugify, workspaceOf, personOf, isOwner
} = lib;
const {
  publicDesk, applyDeskEdit, setDeskClosed, setDeskCode, exportDesk, wipeDesk,
  adminPinOk, canDesk, setDeskPerms, setSeatCan, logDesk, exploreDesk, deskEventsOf
} = require("./_desk");
const { historyOf, filterHistory, facetsOf, accountRoadmapOf, isPriorityJob, capCard, needsOf } = require("./_history");
const packHandler = require("./_packs");

function deskClosed(ws) {
  return !!(ws && (ws.closed === true || ws.accepts === false));
}
function deskListed(ws) {
  if (!ws || deskClosed(ws)) return false;
  if (ws.listed === true) return true;
  return String(ws.visibility || "").toLowerCase() === "public";
}
function isProbeDesk(row) {
  const name = String((row && (row.biz || row.name || row.account)) || "");
  const slug = String((row && row.slug) || "");
  return /probe|stranger[- ]path|^test[- ]/i.test(name + " " + slug);
}
function listedCard(row) {
  if (!row || !deskListed(row)) return null;
  return { slug: row.slug, name: row.biz || row.name || row.slug, city: row.city || "", does: row.does || "", listed: true, aia: require("./_aia-net").of(row.aia || row.slug, row.slug).name, drop: "/drop?ws=" + encodeURIComponent(row.slug) };
}
function searchListedDesks(query) {
  const q = String(query || "").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 80);
  const rows = (mem.workspaces || []).filter((row) => !isProbeDesk(row)).map(listedCard).filter(Boolean);
  if (!q) return rows.slice(0, 20);
  return rows.filter((d) => [d.name, d.slug, d.city, d.does].join(" ").toLowerCase().indexOf(q) >= 0).slice(0, 20);
}
function setDeskListed(ws, on) {
  if (!ws) return { ok: false, error: "No desk." };
  ws.listed = !!on;
  ws.visibility = ws.listed ? "public" : "private";
  return { ok: true, listed: deskListed(ws) };
}
function confirmName(row, text) {
  const raw = String(text || "").trim().toLowerCase();
  if (!raw) return false;
  return raw === String(row.slug || "").toLowerCase() || raw === String(row.biz || "").trim().toLowerCase() || raw === String(row.name || "").trim().toLowerCase() || raw === "delete " + String(row.slug || "").toLowerCase();
}
function authReq(req, slug, pin) {
  const headers = Object.assign({}, (req && req.headers) || {});
  headers["x-workspace"] = slug;
  if (pin != null) headers["x-pin"] = pin;
  return { headers, query: (req && req.query) || {} };
}
function gate(req, slug) {
  const pin = (req.headers && req.headers["x-pin"]) || "";
  const { workspace: row, person, pending } = personOf(authReq(req, slug, pin), slug);
  return { row, person, pending };
}
function deny(res, msg) { return res.status(403).json({ ok: false, error: msg || "Not allowed on this desk." }); }

// Approved wording (plan section 10): line 6 and line 13.
const DECISION_NOTICE_LINE = "Your decisions on this desk are saved, with what was recommended. The desk owner can see them.";
const DECISION_EMPTY_LINE = "No decisions yet.";
const DECISION_ROW_KEYS = ["id", "desk", "acct", "seat", "role", "at", "q", "opt", "optLabel", "rec", "recLabel", "match", "why"];

function decisionHistory(req, res, body) {
  const incoming = Array.isArray(body.desks) ? body.desks : [];
  const one = slugify(body.slug || body.workspace || "");
  const asked = incoming.length ? incoming : (one ? [{ slug: one, pin: body.pin || (req.headers && req.headers["x-pin"]) }] : []);
  const desks = [];
  const opened = [];
  let sawAi = false;
  asked.slice(0, 32).forEach((item) => {
    const slug = slugify((item && (item.slug || item.biz || item.name)) || "");
    const pin = item && item.pin != null ? String(item.pin) : "";
    if (!slug || (!pin && !lib.sessionTokenOf(req)) || (pin && pin.length < 4)) return;
    const { workspace: row, person } = personOf(authReq(req, slug, pin), slug);
    // A desk the caller did not open (another customer's, a wrong code, a waiting, denied or removed seat) is
    // left out entirely: never listed, counted or named.
    if (!row || !person) return;
    if (require("./_ais").actorIsDeskAi(person)) { sawAi = true; return; }
    // Only the slug and name of a desk this seat opened: no seat list, so no other seat names.
    desks.push({ ok: true, slug: row.slug, name: row.biz || row.name || row.slug });
    opened.push({ row: row, person: person });
  });
  if (!opened.length) {
    if (sawAi) return deny(res, "Desk AIs never read decisions.");
    return res.status(401).json({ ok: false, error: "Desk code required." });
  }
  const all = Array.isArray(mem.decisions) ? mem.decisions : [];
  const ownerAccts = new Set();
  const staffKeys = new Set();
  let staff = false;
  opened.forEach((o) => {
    const acct = o.row.accountId ? String(o.row.accountId) : "";
    if (!acct) return; // a desk with no account reads nothing
    if (isOwner(o.person)) ownerAccts.add(acct);
    else {
      staff = true;
      const deskId = lib.decisionDeskId(o.row.slug);
      const seatId = o.person.id ? String(o.person.id) : "";
      if (deskId && seatId) staffKeys.add(acct + "\u0000" + deskId + "\u0000" + seatId);
    }
  });
  // Owner narrowing: seat=<id> keeps one seat's records; desk=<slug> keeps one opened desk of this account.
  const seatWant = String(body.seat || body.seatId || "").trim();
  const deskWantSlug = slugify(body.desk || body.seatDesk || "");
  const deskWantRow = deskWantSlug ? opened.find((o) => o.row.slug === deskWantSlug) : null;
  const deskWant = deskWantRow ? lib.decisionDeskId(deskWantRow.row.slug) : "";
  const picked = [];
  const seen = new Set();
  all.forEach((r) => {
    if (!r || typeof r !== "object") return;
    const acct = String(r.acct == null ? "" : r.acct);
    if (!acct) return;
    const seat = String(r.seat == null ? "" : r.seat);
    const desk = String(r.desk == null ? "" : r.desk);
    const owner = ownerAccts.has(acct);
    if (!owner && !staffKeys.has(acct + "\u0000" + desk + "\u0000" + seat)) return;
    if (owner && seatWant && seat !== seatWant) return;
    if (owner && deskWant && String(r.desk) !== deskWant) return;
    const key = acct + "\u0000" + String(r.id);
    if (seen.has(key)) return;
    seen.add(key);
    picked.push({ r: r, owner: owner });
  });
  picked.sort((a, b) => String(b.r.at || "").localeCompare(String(a.r.at || "")));
  const nameOf = function (acct, desk, seat) {
    const live = (mem.workspaces || []).find((w) => w && String(w.accountId || "") === acct && lib.decisionDeskId(w.slug) === desk);
    if (!live) return "";
    const p = (live.people || []).find((x) => x && String(x.id) === seat);
    return p && p.name ? String(p.name).slice(0, 40) : "";
  };
  const labelOf = function (acct, desk) {
    const live = (mem.workspaces || []).find((w) => w && String(w.accountId || "") === acct && lib.decisionDeskId(w.slug) === desk);
    return live ? String(live.biz || live.name || live.slug) : "";
  };
  const items = picked.map((x) => {
    const out = {};
    DECISION_ROW_KEYS.forEach((k) => { if (x.r[k] !== undefined) out[k] = x.r[k]; });
    if (x.owner) {
      const sname = nameOf(String(x.r.acct), String(x.r.desk || ""), String(x.r.seat || ""));
      if (sname) out.seatName = sname;
      const label = labelOf(String(x.r.acct), String(x.r.desk || ""));
      if (label) out.deskName = label;
    }
    return out;
  });
  const out = { ok: true, format: "aia.desk.v1", decisions: true, scope: ownerAccts.size && !staff ? "team" : (staff && !ownerAccts.size ? "mine" : "mixed"), desks: desks, count: items.length, items: items };
  if (staff) out.notice = DECISION_NOTICE_LINE;
  if (!items.length) out.empty = DECISION_EMPTY_LINE;
  return res.status(200).json(out);
}

module.exports = async function handler(req, res) {
  cors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  await ready();
  if (req.query && String(req.query.packs) === "1") return packHandler(req, res);

  if (req.method === "GET") {
    const q = req.query || {};
    if (q.q != null || q.search != null || q.listed === "1" || q.public === "1") {
      const term = q.q != null ? q.q : q.search;
      return res.status(200).json({ ok: true, listed: true, q: String(term || "").slice(0, 80), desks: searchListedDesks(term) });
    }
    const slug = workspaceOf(req);
    const { row, person, pending } = gate(req, slug);
    if (!row) return res.status(404).json({ ok: false, error: "No desk with that name." });
    if (pending) return res.status(403).json({ ok: false, pending: true, error: "That seat is waiting on the owner." });
    if (!person) return res.status(401).json({ ok: false, error: "Desk code required." });
    if (req.query && (req.query.explore === "1" || req.query.audit === "1")) {
      if (!canDesk(person, row, "explore")) return deny(res, "No explore on this seat.");
      return res.status(200).json({ ok: true, explore: exploreDesk(row, person) });
    }
    return res.status(200).json({ ok: true, desk: publicDesk(row, person) });
  }

  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Use GET or POST." });
  const body = await readBody(req);
  const action = String(body.action || "list").toLowerCase();

  if (["packs", "pack-search", "marketplace", "list-pack", "publish-pack", "submit-pack", "test-pack", "unlist-pack", "use-pack", "install-pack", "buy-pack", "preview-pack", "studio-draft", "grok-pack", "private-pack", "save-ai", "attach-ai", "remove-ai", "download-pack", "export-pack", "install-aia", "import-pack", "install-file", "remove-pack", "uninstall-pack", "rollback-pack", "install-history"].indexOf(action) >= 0) {
    req.body = body;
    return packHandler(req, res);
  }

  if (action === "search" || action === "find") {
    return res.status(200).json({ ok: true, listed: true, q: String(body.q || body.query || body.name || "").slice(0, 80), desks: searchListedDesks(body.q || body.query || body.name) });
  }

  if (action === "list") {
    const incoming = Array.isArray(body.desks) ? body.desks : [];
    const desks = [];
    incoming.slice(0, 32).forEach((item) => {
      const slug = slugify((item && (item.slug || item.biz || item.name)) || "");
      const pin = item && item.pin != null ? String(item.pin) : "";
      if (!slug || (!pin && !lib.sessionTokenOf(req)) || (pin && pin.length < 4)) return;
      const { workspace: row, person } = personOf(authReq(req, slug, pin), slug);
      if (!row || !person) { desks.push({ slug, ok: false, error: "Desk name or code does not match." }); return; }
      desks.push(Object.assign({ ok: true }, publicDesk(row, person)));
    });
    return res.status(200).json({ ok: true, desks });
  }

  if (action === "mine") {
    const slug = slugify(body.slug || body.workspace || workspaceOf(req));
    const pin = String((req.headers && req.headers["x-pin"]) || body.pin || "");
    const { workspace: row, person, pending } = personOf(authReq(req, slug, pin), slug);
    if (pending) return res.status(403).json({ ok: false, pending: true, error: "That seat is waiting on the owner." });
    if (!row || !person) return res.status(401).json({ ok: false, error: "Desk code does not match." });
    const { homeAccount, queueForPerson } = require("./_account");
    const acc = homeAccount(person, row, req);
    const mine = queueForPerson(person, acc, row.slug);
    const mail = require("./_aia-mail");
    const aia = (acc && (acc.aia || (acc.handle ? acc.handle + ".aia" : ""))) || (row.aia || "");
    return res.status(200).json({
      ok: true,
      you: lib.viewSeat(lib.publicPerson(person), person, person, acc && acc.id),
      account: acc ? { id: acc.id, name: acc.name, handle: acc.handle || "", aia: aia, internet: "AIA Internet" } : null,
      handle: acc && acc.handle || "",
      at: aia,
      aia: aia,
      owned: mine.owned,
      member: mine.member,
      desks: mine.desks,
      kinds: ["family", "friend", "helper", "member", "staff"],
      mail: acc ? mail.listForAccount(acc) : mail.listForDesk(row.slug),
      mx: mail.statusOf(),
      note: mail.HOLD_NOTE
    });
  }

  // ABL-14 Slice D3: action "history" with decisions: true reads the decision log (mem.decisions) for History.
  // The account comes from each desk the caller's own seat opened (row.accountId), never from the request.
  // Owner seat: every record of that account, deleted desks included (under the scrambled desk id, no shop name),
  // with seat display names. Staff (every other open seat): only records with seat === their own seat id, plus line 6.
  // Desk AIs are refused. Read-only: copies rows, never changes mem.decisions or a job.
  if (action === "history" && (body.decisions === true || body.decisions === "1" || body.decisions === "true")) {
    return decisionHistory(req, res, body);
  }

  if (action === "history" || action === "timeline") {
    const incoming = Array.isArray(body.desks) ? body.desks : [];
    const one = slugify(body.slug || body.workspace || "");
    const asked = incoming.length ? incoming : (one ? [{ slug: one, pin: body.pin || (req.headers && req.headers["x-pin"]) }] : []);
    const advanced = body.advanced === true || body.advanced === "1" || body.audit === true || body.audit === "1";
    const items = [];
    const desks = [];
    const opened = [];
    asked.slice(0, 32).forEach((item) => {
      const slug = slugify((item && (item.slug || item.biz || item.name)) || "");
      const pin = item && item.pin != null ? String(item.pin) : "";
      if (!slug || (!pin && !lib.sessionTokenOf(req)) || (pin && pin.length < 4)) return;
      const { workspace: row, person } = personOf(authReq(req, slug, pin), slug);
      if (!row || !person) { desks.push({ slug, ok: false, error: "Desk name or code does not match." }); return; }
      desks.push(Object.assign({ ok: true }, publicDesk(row, person)));
      opened.push(row);
      const jobs = (mem.jobs || []).filter((j) => j && j.workspace === slug);
      const audit = advanced ? (mem.audit || []).filter((a) => a && (!a.workspace || a.workspace === slug)).slice(0, 40) : [];
      historyOf(row, jobs, deskEventsOf(slug, advanced ? 40 : 20), { audit, viewer: person }).items.forEach((it) => items.push(it));
    });
    items.sort((a, b) => String(b.t || "").localeCompare(String(a.t || "")));
    // seat=<id>&desk=<slug>: one seat's cards on one opened desk, by seat id; a legacy name-only card only
    // when exactly one seat on that desk has the name (exact, never partial). Desk events and audit rows
    // carry names only, so they are left out. A seat or desk not opened here: no items.
    const seatWant = String(body.seat || body.seatId || "").trim();
    if (seatWant) {
      const deskWant = slugify(body.desk || body.seatDesk || (opened.length === 1 ? opened[0].slug : ""));
      const seatRow = opened.find((r) => r.slug === deskWant);
      const seat = seatRow && (seatRow.people || []).find((p) => p && p.id === seatWant);
      const touch = require("./_fields").jobTouchesSeat;
      const kept = items.filter((it) => {
        if (!seat || it.kind !== "job" || it.slug !== deskWant) return false;
        const job = (mem.jobs || []).find((j) => j && j.id === it.id && j.workspace === deskWant);
        return touch(job, seat, seatRow);
      });
      items.length = 0;
      kept.forEach((it) => items.push(it));
    }
    const shown = filterHistory(items, body);
    const counts = { need: 0, doing: 0, wait: 0, ext: 0, done: 0, stopped: 0, past: 0, now: 0, next: 0, all: items.length };
    items.forEach((it) => { if (counts[it.lane] != null) counts[it.lane] += 1; if (it.when && counts[it.when] != null) counts[it.when] += 1; });
    return res.status(200).json({ ok: true, format: "aia.desk.v1", advanced: !!advanced, desks, account: accountRoadmapOf(desks), counts, facets: facetsOf(items), items: shown.slice(0, advanced ? 120 : 80) });
  }

  if (action === "priority" || action === "cap") {
    const incoming = Array.isArray(body.desks) ? body.desks : [];
    const one = slugify(body.slug || body.workspace || "");
    const asked = incoming.length ? incoming : (one ? [{ slug: one, pin: body.pin || (req.headers && req.headers["x-pin"]) }] : []);
    const desks = [];
    const items = [];
    asked.slice(0, 32).forEach((item) => {
      const slug = slugify((item && (item.slug || item.biz || item.name)) || "");
      const pin = item && item.pin != null ? String(item.pin) : "";
      if (!slug || (!pin && !lib.sessionTokenOf(req)) || (pin && pin.length < 4)) return;
      const { workspace: row, person } = personOf(authReq(req, slug, pin), slug);
      if (!row || !person) { desks.push({ slug, ok: false, error: "Desk name or code does not match." }); return; }
      desks.push(Object.assign({ ok: true }, publicDesk(row, person)));
      (mem.jobs || []).filter((j) => j && j.workspace === slug && isPriorityJob(j)).forEach((j) => {
        const card = capCard(j, row);
        if (card) { card.needsFull = needsOf(j, { staff: person.role === "employee" }); items.push(card); }
      });
    });
    items.sort((a, b) => String(b.t || "").localeCompare(String(a.t || "")));
    return res.status(200).json({ ok: true, format: "aia.desk.v1", cap: true, desks, count: items.length, items: items.slice(0, 12) });
  }

  const slug = slugify(body.slug || body.workspace || workspaceOf(req));
  const pin = String((req.headers && req.headers["x-pin"]) || body.pin || "");
  const { workspace: row, person, pending } = personOf(authReq(req, slug, pin), slug);
  if (!row) return res.status(404).json({ ok: false, error: "No desk with that name." });
  if (pending) return res.status(403).json({ ok: false, pending: true, error: "That seat is waiting on the owner." });
  if (!person) return res.status(401).json({ ok: false, error: "Desk code does not match." });

  if (action === "mail" || action === "aia-mail" || action === "mail-identity" || action === "mail-list") {
    const mail = require("./_aia-mail");
    if (mail.wantsSend(body)) return res.status(409).json(mail.sendHold());
    const { homeAccount } = require("./_account");
    const acc = homeAccount(person, row, req);
    return res.status(200).json({
      ok: true,
      mail: acc ? mail.listForAccount(acc) : mail.listForDesk(row.slug),
      deskMail: mail.listForDesk(row.slug),
      mx: mail.statusOf(),
      note: mail.HOLD_NOTE,
      desk: publicDesk(row, person)
    });
  }
  if (action === "mail-add" || action === "add-mail" || action === "save-mail" || action === "create-mail") {
    if (!isOwner(person)) return deny(res, "Only the owner can create a .aia email.");
    const mail = require("./_aia-mail");
    if (mail.wantsSend(body)) return res.status(409).json(mail.sendHold());
    const { homeAccount } = require("./_account");
    const acc = homeAccount(person, row, req);
    const made = mail.createIdentity(acc, row, body);
    if (!made.ok) return res.status(made.status || 400).json({ ok: false, error: made.error, mx: mail.statusOf() });
    logDesk("aia-mail", row, person, { address: made.identity && made.identity.address });
    await save();
    return res.status(200).json({
      ok: true,
      identity: made.identity,
      mail: made.mail,
      mx: mail.statusOf(),
      desk: publicDesk(row, person),
      hint: (made.identity && made.identity.address) + " is bound to this desk. Identities work on the desk now. Internet mail is off until mail delivery is connected."
    });
  }
  if (action === "mail-remove" || action === "remove-mail") {
    if (!isOwner(person)) return deny(res, "Only the owner can remove a .aia email.");
    const mail = require("./_aia-mail");
    const { homeAccount } = require("./_account");
    const acc = homeAccount(person, row, req);
    const gone = mail.removeIdentity(acc, body.id || body.address || body.email || body.mail);
    if (!gone.ok) return res.status(gone.status || 400).json({ ok: false, error: gone.error });
    logDesk("aia-mail-remove", row, person, { address: gone.removed });
    await save();
    return res.status(200).json({
      ok: true,
      removed: gone.removed,
      mail: gone.mail,
      mx: mail.statusOf(),
      desk: publicDesk(row, person)
    });
  }
  if (action === "mail-send" || action === "send-mail") {
    return res.status(409).json(require("./_aia-mail").sendHold());
  }

  if (action === "listed" || action === "visibility") {
    if (!isOwner(person)) return deny(res, "Only the owner can list this desk in public search.");
    const on = body.listed != null ? !!body.listed : String(body.visibility || "").toLowerCase() === "public";
    setDeskListed(row, on);
    logDesk(on ? "listed" : "unlisted", row, person);
    await save();
    return res.status(200).json({ ok: true, listed: deskListed(row), visibility: deskListed(row) ? "public" : "private", desk: publicDesk(row, person) });
  }
  if (action === "handle" || action === "aia" || action === "aia-name") {
    if (!isOwner(person)) return deny(res, "Only the owner can set the .aia name.");
    const net = require("./_aia-net");
    const named = net.parseName(body.aia || body.aiaName || body.handle || body.at || body.host, row.slug);
    if (!named.ok) return res.status(400).json({ ok: false, error: named.error });
    const saved = applyDeskEdit(row, { aia: named.name });
    if (!saved.ok) return res.status(400).json(saved);
    const { accountForDesk } = require("./_account");
    const aiaAdmin = require("./_aia-admin");
    const acc = accountForDesk(row);
    let handle = named.label;
    if (acc) {
      const set = aiaAdmin.setAccountHandle(acc, named.name, { allowReserved: aiaAdmin.isPlatformAccount(acc) || aiaAdmin.isReviewerDesk(row) });
      if (!set.ok) return res.status(set.status || 409).json({ ok: false, error: set.error });
      handle = set.handle;
    }
    logDesk("aia", row, person, { aia: named.name });
    await save();
    return res.status(200).json({
      ok: true,
      aia: named.name,
      file: named.file,
      handle: handle,
      at: named.name,
      internet: net.INTERNET,
      chain: false,
      owned: false,
      net: net.publicNet(named),
      desk: publicDesk(row, person),
      note: net.statusOf().note
    });
  }
  if (action === "explore" || action === "audit" || action === "gone" || action === "deleted") {
    if (action === "gone" || action === "deleted") {
      let events = deskEventsOf(slug, 25).filter((e) => e && e.action === "delete");
      if (!events.length) {
        events = (mem.audit || []).filter((a) => a && a.workspace === slug && /delete/i.test(String(a.action || ""))).slice(0, 25)
          .map((a) => ({ t: a.t, action: "delete", slug: a.workspace, name: slug, by: a.agent, extra: { note: a.action } }));
      }
      if (!events.length) return res.status(404).json({ ok: false, error: "No deletion log for that name on this store." });
      return res.status(200).json({ ok: true, live: !!row, events });
    }
    if (!canDesk(person, row, "explore")) return deny(res, "No explore on this seat.");
    return res.status(200).json({ ok: true, explore: exploreDesk(row, person) });
  }
  if (action === "leave") {
    const { leaveSeat } = require("./_account");
    const left = leaveSeat(row, person);
    if (!left.ok) return res.status(left.status || 400).json({ ok: false, error: left.error });
    logDesk("leave", row, person, { kind: left.kind });
    await save();
    return res.status(200).json({ ok: true, left: left.left, name: left.name, hint: "You left. Account stays yours. AIA does not send." });
  }
  if (action === "ask" || action === "permission") {
    const { requestPermission } = require("./_account");
    const made = requestPermission(row, person, body.kind || body.want || body.permission || "member");
    if (!made.ok) return res.status(made.status || 400).json({ ok: false, error: made.error });
    logDesk("ask", row, person, { kind: body.kind || body.want || "member" });
    await save();
    return res.status(202).json(made);
  }
  if (action === "update" || action === "edit") {
    if (!canDesk(person, row, "update")) return deny(res, "This seat cannot edit the shop.");
    if (body.listed != null || body.visibility != null) {
      if (!isOwner(person)) return deny(res, "Only the owner can list this desk in public search.");
      setDeskListed(row, body.listed != null ? !!body.listed : String(body.visibility).toLowerCase() === "public");
    }
    const saved = applyDeskEdit(row, body);
    if (!saved.ok) return res.status(400).json(saved);
    logDesk("edit", row, person, { biz: row.biz, does: row.does, instructions: row.instructions, listed: deskListed(row) });
    await save();
    return res.status(200).json({ ok: true, desk: publicDesk(row, person), listed: deskListed(row) });
  }
  if (action === "close" || action === "open" || action === "reopen") {
    if (!canDesk(person, row, action === "close" ? "close" : "open")) return deny(res, "This seat cannot close the desk.");
    setDeskClosed(row, action === "close");
    logDesk(action === "close" ? "close" : "open", row, person);
    await save();
    return res.status(200).json({ ok: true, desk: publicDesk(row, person) });
  }
  if (action === "code") {
    if (!isOwner(person)) return deny(res, "Only the owner can change the owner desk code.");
    const saved = setDeskCode(row, body.nextPin || body.newPin || body.code);
    if (!saved.ok) return res.status(400).json(saved);
    logDesk("code", row, person);
    await save();
    return res.status(200).json({ ok: true, desk: publicDesk(row, person) });
  }
  if (action === "export") {
    if (!canDesk(person, row, "export") && !canDesk(person, row, "explore")) return deny(res, "This seat cannot export the desk.");
    logDesk("export", row, person);
    await save();
    return res.status(200).json({ ok: true, pack: exportDesk(row, person) });
  }
  if (action === "perms") {
    if (!isOwner(person)) return deny(res, "Only the owner sets helper permissions.");
    const saved = setDeskPerms(row, body.perms || body);
    if (!saved.ok) return res.status(400).json(saved);
    logDesk("perms", row, person, saved.perms);
    await save();
    return res.status(200).json({ ok: true, desk: publicDesk(row, person), perms: saved.perms });
  }
  if (action === "seat") {
    if (!isOwner(person)) return deny(res, "Only the owner edits a helper seat.");
    const saved = setSeatCan(row, body.id || body.personId, body);
    if (!saved.ok) return res.status(400).json(saved);
    logDesk("seat", row, person, { id: body.id, can: saved.person && saved.person.can });
    await save();
    return res.status(200).json({ ok: true, person: saved.person, desk: publicDesk(row, person) });
  }
  if (action === "delete") {
    if (!isOwner(person)) return deny(res, "Only the owner can delete this desk.");
    if (!confirmName(row, body.confirm || body.say)) {
      return res.status(409).json({ ok: false, error: "Type the shop name to delete this desk. Cards on it go with it. The deletion log stays.", need: row.biz || row.slug });
    }
    const wiped = wipeDesk(row.slug, person);
    if (!wiped.ok) return res.status(409).json(wiped);
    await save();
    return res.status(200).json({ ok: true, deleted: wiped.slug, name: wiped.name, event: wiped.event });
  }
  return res.status(400).json({ ok: false, error: "Unknown desk action.", actions: ["list", "search", "mine", "packs", "list-pack", "submit-pack", "test-pack", "unlist-pack", "use-pack", "install-pack", "preview-pack", "studio-draft", "remove-pack", "uninstall-pack", "rollback-pack", "install-history", "listed", "history", "priority", "explore", "update", "close", "open", "code", "export", "perms", "seat", "delete", "mail", "mail-add", "mail-remove", "leave", "ask"] });
};
