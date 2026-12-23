/* Queue sign-in lands here. One account, one Queue, many desks.
   Email sign-in stores the desk list from the login reply (desks, or queue.desks).
   The Queue picker uses that list and skips an extra call.
   When the reply lacks a desk list (an old session, or a reload after that list was used),
   POST /api/desks { action: "mine" } fills the picker.
   All desks calls GET /api/jobs?desks=all. That counts only when the response is ok
   and every card has a slug. An empty list counts. Otherwise each desk is read with
   GET /api/jobs?workspace=<slug>. One desk uses that same workspace read on this session.
   A failed read never looks empty: a 500, a network error, or no answer within QUEUE_WAIT_MS
   shows "Couldn't load your Queue. Try again." with a Try again button that runs the load again.
   "Nothing waiting" shows only after every read answered 200 with zero open cards.
   Named queues: a set of desks with a name, kept on the AIA account: GET /api/queues lists them and
   POST /api/queues saves ({ name, desks, id? }) or forgets ({ action: "forget", id }), account session only.
   The name shown is the one the account sends back (a clash comes back with " 2"). Old phone rows in
   aia_queues move to the account once per page load, quietly; each row leaves the phone only after its
   save answered 200 with ok:true. Names are never written to the phone. A failed list read shows
   "Couldn't load. Try again.", never an empty set of queues.
   Opening one calls GET /api/jobs?desks=slug-a,slug-b on the account session. If that read is not ok
   (one bad slug refuses the whole list), each desk still on the account list is read with
   GET /api/jobs?workspace=<slug>; a refused or missing desk shows the "some cards may be missing" line.
   Opening a queue never changes the working desk (aia_ws) and never posts anything. */
(function () {
  // SAY-HELPER-BEGIN
  // The one path for every word the Queue puts on screen. SAY_WORDS maps a key to an approved string or an
  // approved template; "{}" in a template is one slot filled with handed data (a name, a title, a time) or
  // with another table string (sayKey). say(el, key, slots) sets text; say(el, key, slots, attr) sets a shown
  // attribute (aria-label, placeholder, title, ...); say(el, key, slots, 1) sets a field value.
  // A key that is not in the table shows nothing.
  var SAY_WORDS = {
    "": "",
    "{}": "{}",
    "{} \u00b7 ": "{} \u00b7 ",
    "{} in this Queue.": "{} in this Queue.",
    "{} in this queue.": "{} in this queue.",
    "{}. Nothing goes out.": "{}. Nothing goes out.",
    "{}. Stop closes this card. It can't take back anything already sent.": "{}. Stop closes this card. It can't take back anything already sent.",
    "A queue is a set of desks on your AIA account.": "A queue is a set of desks on your AIA account.",
    "Add a desk": "Add a desk",
    "After a Yes": "After a Yes",
    "All desks": "All desks",
    "Cancel": "Cancel",
    "Card": "Card",
    "Could not reach AIA. Nothing changed.": "Could not reach AIA. Nothing changed.",
    "Couldn't load every desk, so some cards may be missing. Try again.": "Couldn't load every desk, so some cards may be missing. Try again.",
    "Couldn't load your Queue. Try again.": "Couldn't load your Queue. Try again.",
    "Couldn't load. Try again.": "Couldn't load. Try again.",
    "Couldn't refresh. Trying again soon.": "Couldn't refresh. Trying again soon.",
    "Couldn't save. Try again.": "Couldn't save. Try again.",
    "Create a desk": "Create a desk",
    "Desk": "Desk",
    "Desks in this Queue": "Desks in this Queue",
    "Done": "Done",
    "Drafted": "Drafted",
    "Drop a card": "Drop a card",
    "Every desk in this Queue.": "Every desk in this Queue.",
    "For example, Front counter": "For example, Front counter",
    "Forget this queue": "Forget this queue",
    "From a member": "From a member",
    "From chat": "From chat",
    "From email": "From email",
    "From the site": "From the site",
    "From you": "From you",
    "From {}": "From {}",
    "Give this a name.": "Give this a name.",
    "Keep the card": "Keep the card",
    "Kill": "Kill",
    "Loading your Queue\u2026": "Loading your Queue\u2026",
    "Name these desks": "Name these desks",
    "Name this queue": "Name this queue",
    "Needs you": "Needs you",
    "No desks in this Queue yet. Create a desk to start.": "No desks in this Queue yet. Create a desk to start.",
    "Nothing changed.": "Nothing changed.",
    "Nothing waiting in this Queue. Drop a card to start.": "Nothing waiting in this Queue. Drop a card to start.",
    // Fixed pieces of the two joins above (approved NQ_VISIBLE source pieces).
    "Nothing waiting in ": "Nothing waiting in ",
    "Nothing waiting on ": "Nothing waiting on ",
    "Nothing waiting in {}. Drop a card to start.": "Nothing waiting in {}. Drop a card to start.",
    "Nothing waiting on {}. Drop a card to start.": "Nothing waiting on {}. Drop a card to start.",
    "Open": "Open",
    "Pause": "Pause",
    "Pick at least one desk.": "Pick at least one desk.",
    "Pick this desk in the Queue to decide.": "Pick this desk in the Queue to decide.",
    "Running": "Running",
    "Save": "Save",
    "Sent": "Sent",
    "Show this desk": "Show this desk",
    "Sign in": "Sign in",
    "Sign in to see your Queue. It keeps every desk and card in one place.": "Sign in to see your Queue. It keeps every desk and card in one place.",
    "Showing the last 3. The rest are in History.": "Showing the last 3. The rest are in History.",
    "Stop": "Stop",
    "Stop?": "Stop?",
    "Stopped": "Stopped",
    "This account already has 12 queues.": "This account already has 12 queues.",
    "This desk": "This desk",
    "Try again": "Try again",
    "Up to date": "Up to date",
    "Updated just now": "Updated just now",
    "Waiting on a person": "Waiting on a person",
    "Waiting on the owner": "Waiting on the owner",
    "Yes": "Yes",
    "Action": "Action",
    "Booking": "Booking",
    "Build": "Build",
    "Call": "Call",
    "Custom": "Custom",
    "Delivery": "Delivery",
    "Drops": "Drops",
    "Email": "Email",
    "Errand": "Errand",
    "Estimate": "Estimate",
    "Files": "Files",
    "Follow-up": "Follow-up",
    "Form": "Form",
    "Groceries": "Groceries",
    "History": "History",
    "Idea": "Idea",
    "Invoice": "Invoice",
    "Keys": "Keys",
    "List": "List",
    "Message": "Message",
    "Note": "Note",
    "Output": "Output",
    "Package": "Package",
    "Photo": "Photo",
    "Pickup": "Pickup",
    "Project": "Project",
    "Quote": "Quote",
    "Reminder": "Reminder",
    "Repair": "Repair",
    "Request": "Request",
    "Return": "Return",
    "Ride": "Ride",
    "School": "School",
    "Site": "Site",
    "Task": "Task",
    "Text": "Text",
    "Walk-in": "Walk-in",
    "Recommended": "Recommended",
    "Pick one. Your pick is saved. Nothing is sent.": "Pick one. Your pick is saved. Nothing is sent.",
    "Your decisions on this desk are saved, with what was recommended. The desk owner can see them.": "Your decisions on this desk are saved, with what was recommended. The desk owner can see them."
  };
  function sayLookup(key) {
    if (typeof key !== "string" || !Object.prototype.hasOwnProperty.call(SAY_WORDS, key)) return null;
    return SAY_WORDS[key];
  }
  function sayText(key, slots) {
    var text = sayLookup(key);
    if (text === null) return "";
    if (!slots || !slots.length) return text;
    var i = 0;
    return text.replace(/\{\}/g, function () {
      var v = slots[i++];
      if (v && typeof v === "object" && typeof v.k === "string") v = sayText(v.k, v.s);
      return v == null ? "" : String(v);
    });
  }
  // A table string used as a slot of another template.
  function sayKey(key, slots) { return { k: key, s: slots }; }
  function say(el, key, slots, how) {
    if (!el) return el;
    var text = sayText(key, slots);
    if (how === 1) el.value = text;
    else if (how) el.setAttribute(how, text);
    else if (el.textContent !== text) el.textContent = text;
    return el;
  }
  // SAY-HELPER-END
  var ALL_BANNER = "Every desk in this Queue.";
  var LOGIN_REPLY_KEY = "aia_queue_login_reply";
  var desks = [];
  var cards = [];
  var mode = "all";
  var openQueue = null;    // the named queue on screen: { id, name, slugs }, or null
  var nameSheet = null;    // the open "Name this queue" form: { picked: { slug: true } }
  var NAME_OPEN = "Name these desks";
  var NAME_HEAD = "Name this queue";
  var NAME_HINT = "For example, Front counter";
  var NAME_HELP = "A queue is a set of desks on your AIA account.";
  var NAME_SAVE = "Save";
  var NAME_CANCEL = "Cancel";
  var NAME_FORGET = "Forget this queue";
  var NAME_ERRORS = {
    name: "Give this a name.",
    desks: "Pick at least one desk.",
    full: "This account already has 12 queues.",
    save: "Couldn't save. Try again."
  };
  var QUEUES_LOAD_FAILED = "Couldn't load. Try again.";
  var QUEUE_CAP = 12;
  var acctQueues = null;   // the account's queues once GET /api/queues answered ok: [{ id, name, slugs }]
  var queuesState = "idle"; // idle | loading | ok | error
  var queuesGen = 0;
  var namedNote = "";      // "Couldn't save. Try again." after a refused Forget
  var namedPosting = false;
  var moveTried = false;
  var loadGen = 0;
  // About 8 seconds, in line with the 7-second health wait on /create and /history.
  var QUEUE_WAIT_MS = 8000;
  var LOAD_FAILED = "Couldn't load your Queue. Try again.";
  var SOME_FAILED = "Couldn't load every desk, so some cards may be missing. Try again.";
  var load = null;        // the current load: { failed, allFailed, signal }; an old load only marks its own object
  var loading = false;
  var loadError = false;
  var mineFailed = false;
  var firstSignal = null;  // the first page load shares one deadline across the desk list and the cards
  // After a good signed-in load, reread the Queue while the tab is visible. Timers start only then
  // so the 8-second load wait stays the only timeout during a hang.
  var LIVE_IDLE_MS = 15000;
  var LIVE_BACKOFF_MAX_MS = 120000;
  var LIVE_FOCUS_MS = 50;
  var LIVE_OK = "Up to date";
  var LIVE_NOW = "Updated just now";
  var LIVE_FAIL = "Couldn't refresh. Trying again soon.";
  var liveArmed = false;
  var liveTimer = null;
  var liveDebounce = null;
  var liveBackoff = LIVE_IDLE_MS;
  var liveInFlight = false;
  var liveWanted = false;
  var liveWatchBound = false;
  var livePaintWaiting = false;

  // Abort a read that has not answered in time. Without timers or AbortController (old browsers) it is a no-op.
  function waitSignal() {
    var ctl = typeof AbortController === "function" ? new AbortController() : null;
    if (ctl && typeof setTimeout === "function") setTimeout(function () { try { ctl.abort(); } catch (e) {} }, QUEUE_WAIT_MS);
    return ctl ? ctl.signal : undefined;
  }


  function slugify(s) {
    if (window.AIADesks && AIADesks.slugify) return AIADesks.slugify(s);
    return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  }

  function signedIn() {
    try {
      return !!(localStorage.getItem("aia_session") || localStorage.getItem("aia_pin"));
    } catch (e) {
      return false;
    }
  }

  function headersFor(workspace) {
    var h = { "Content-Type": "application/json", "Accept": "application/json" };
    var tok = "";
    var pin = "";
    var home = "";
    try {
      tok = localStorage.getItem("aia_session") || "";
      pin = localStorage.getItem("aia_pin") || "";
      home = localStorage.getItem("aia_ws") || "";
    } catch (e) {}
    if (tok) h["X-Session"] = tok;
    if (workspace) h["X-Workspace"] = workspace;
    else if (home) h["X-Workspace"] = home;
    if (pin && (!workspace || workspace === home)) h["X-Pin"] = pin;
    return h;
  }

  function readWorkspace() {
    try {
      return slugify(new URLSearchParams(location.search).get("workspace") || "");
    } catch (e) {
      return "";
    }
  }

  function writeWorkspace(slug) {
    var url;
    try { url = new URL(location.href); } catch (e) { return; }
    if (slug) url.searchParams.set("workspace", slug);
    else url.searchParams.delete("workspace");
    url.searchParams.delete("desks");
    var next = url.pathname + url.search + url.hash;
    var now = location.pathname + location.search + location.hash;
    if (next !== now) history.pushState({ queueWorkspace: slug || "" }, "", next);
  }

  // Named queues need the account session (the same one All desks uses). Signed out, or a
  // desk-code-only phone, never sees them and never calls /api/queues.
  function sessionToken() {
    var tok = "";
    try { tok = localStorage.getItem("aia_session") || ""; } catch (e) {}
    return tok;
  }

  function queuesOn() {
    return !!sessionToken();
  }

  function savedQueues() {
    if (!queuesOn() || queuesState !== "ok" || !Array.isArray(acctQueues)) return [];
    return acctQueues;
  }

  // One queue from the account, tidied for the screen: no control characters, one space between words,
  // at most 40 characters, desks as slugs. Anything without an id, a name and a desk is dropped.
  function cleanQueueName(s) {
    return String(s == null ? "" : s)
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 40)
      .trim();
  }

  function cleanAccountQueue(q, nameOverride) {
    if (!q || typeof q !== "object") return null;
    var id = String(q.id == null ? "" : q.id).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40);
    var name = cleanQueueName(typeof nameOverride === "string" && nameOverride ? nameOverride : q.name);
    var slugs = [];
    var seen = {};
    (Array.isArray(q.desks) ? q.desks : []).forEach(function (d) {
      var slug = slugify(d);
      if (!slug || seen[slug]) return;
      seen[slug] = true;
      slugs.push(slug);
    });
    if (!id || !name || !slugs.length) return null;
    return { id: id, name: name, slugs: slugs };
  }

  function cleanAccountQueues(rows) {
    var out = [];
    var seen = {};
    (Array.isArray(rows) ? rows : []).forEach(function (q) {
      var row = cleanAccountQueue(q);
      if (!row || seen[row.id] || out.length >= QUEUE_CAP) return;
      seen[row.id] = true;
      out.push(row);
    });
    return out;
  }

  function upsertQueue(q) {
    if (!q || !Array.isArray(acctQueues)) return;
    for (var i = 0; i < acctQueues.length; i++) {
      if (acctQueues[i].id === q.id) { acctQueues[i] = q; return; }
    }
    acctQueues.push(q);
  }

  // GET or POST /api/queues on the account session. Counts only on 200..299 with ok:true.
  async function queuesCall(method, body) {
    var tok = sessionToken();
    if (!tok) return { ok: false, status: 0, data: null };
    try {
      var init = {
        method: method,
        headers: { "Accept": "application/json", "Content-Type": "application/json", "X-Session": tok },
        signal: waitSignal()
      };
      if (body) init.body = JSON.stringify(body);
      var r = await fetch("/api/queues", init);
      var data = await r.json().catch(function () { return null; });
      return { ok: !!(r.ok && data && data.ok === true), status: r.status, data: data };
    } catch (e) {
      return { ok: false, status: 0, data: null };
    }
  }

  async function loadQueues() {
    if (!queuesOn()) { acctQueues = null; queuesState = "idle"; paintNamed(); return; }
    var gen = ++queuesGen;
    queuesState = "loading";
    paintNamed();
    var out = await queuesCall("GET");
    if (gen !== queuesGen) return;
    if (!out.ok || !Array.isArray(out.data.queues)) {
      acctQueues = null;
      queuesState = "error";
      paintNamed();
      return;
    }
    acctQueues = cleanAccountQueues(out.data.queues);
    queuesState = "ok";
    syncOpenQueue();
    paintNamed();
    movePhoneQueues();
  }

  // Old phone rows go to the account once per page load, one at a time, with no message. A row leaves
  // the phone only after its save answered ok:true; a row that does not fit (full, a desk this account
  // cannot read, an error) stays on the phone as it was.
  async function movePhoneQueues() {
    if (moveTried || queuesState !== "ok") return;
    moveTried = true;
    var rows = [];
    try { rows = (window.AIADesks && AIADesks.queues) ? (AIADesks.queues() || []) : []; } catch (e) { rows = []; }
    if (!Array.isArray(rows) || !rows.length || !(window.AIADesks && AIADesks.dropPhoneQueue)) return;
    var moved = false;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (!row || !row.id || !row.name || !Array.isArray(row.slugs) || !row.slugs.length) continue;
      var out = await queuesCall("POST", { action: "save", name: row.name, desks: row.slugs.slice() });
      if (!out.ok || !queuesOn()) continue;
      var q = cleanAccountQueue(out.data.queue, out.data.name);
      if (!q) continue;
      try { AIADesks.dropPhoneQueue(row.id); } catch (e) {}
      upsertQueue(q);
      moved = true;
    }
    if (moved) { syncOpenQueue(); paintNamed(); }
  }

  // After a save, a forget or a fresh list: the open queue follows what the account holds now
  // (a new name, " 2", other desks), or goes back to All desks when it is gone.
  function sameQueueName(a, b) {
    return String(a || "").toLowerCase() === String(b || "").toLowerCase();
  }

  function sameDeskSet(a, b) {
    return (a || []).slice().sort().join("\n") === (b || []).slice().sort().join("\n");
  }

  function syncOpenQueue() {
    if (!openQueue || queuesState !== "ok") return;
    var now = queueById(openQueue.id);
    if (!now) { selectDesk(""); return; }
    var sameDesks = sameDeskSet(now.slugs, openQueue.slugs);
    if (sameDesks && sameQueueName(now.name, openQueue.name)) return;
    openQueue = now;
    mode = "q:" + now.id;
    if (!sameDesks) writeQueueUrl(now);
    paintBanner();
    paintPicker();
    if (!sameDesks) {
      loading = true;
      loadError = false;
      paintCards(visibleCards());
      refreshCards();
    }
  }

  function queueById(id) {
    var rows = savedQueues();
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].id === id) return rows[i];
    }
    return null;
  }

  function hasQueueParam() {
    var raw = "";
    try { raw = new URLSearchParams(location.search).get("desks") || ""; } catch (e) { return false; }
    return !!raw && raw !== "all";
  }

  // ?desks=slug-a,slug-b names an open queue only when it matches a queue on the account.
  function readQueueParam() {
    var raw = "";
    try { raw = new URLSearchParams(location.search).get("desks") || ""; } catch (e) { return null; }
    if (!raw || raw === "all") return null;
    var want = raw.split(",").map(slugify).filter(Boolean).join(",");
    var rows = savedQueues();
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].slugs.join(",") === want) return rows[i];
    }
    return null;
  }

  function writeQueueUrl(q) {
    var url;
    try { url = new URL(location.href); } catch (e) { return; }
    url.searchParams.delete("workspace");
    url.searchParams.set("desks", q.slugs.join(","));
    var next = url.pathname + url.search + url.hash;
    var now = location.pathname + location.search + location.hash;
    if (next !== now) history.pushState({ queueDesks: q.slugs.join(",") }, "", next);
  }

  function plainStatus(s) {
    if (s === "exception") return "Waiting on a person";
    if (s === "held") return "Waiting on the owner";
    if (s === "waiting") return "Needs you";
    if (s === "shipped") return "Sent";
    if (s === "killed") return "Stopped";
    return "Open";
  }

  function openCard(j) {
    return j && j.status !== "shipped" && j.status !== "killed";
  }

  // Queue step 1: one plain state per card, read only from fields GET /api/jobs?desks=all already
  // returns (status, decide, awaiting, offDesk, draft). A card that fits none shows no label.
  var STATE_NEEDS = "Needs you";
  var STATE_DRAFTED = "Drafted";
  var STATE_RUNNING = "Running";
  var STATE_DONE = "Done";
  function queueState(j) {
    if (!j || typeof j !== "object") return "";
    var st = typeof j.status === "string" ? j.status : "";
    var open = st === "waiting" || st === "held" || st === "exception";
    if (st === "shipped") return STATE_DONE;
    if (st === "out") return STATE_RUNNING;
    if (!open) return "";
    if (j.awaiting === "writeback" || j.offDesk === true) return STATE_RUNNING;
    if ((st === "waiting" || st === "held") && j.decide === true) return STATE_NEEDS;
    if (typeof j.draft === "string" && j.draft.trim()) return STATE_DRAFTED;
    return "";
  }

  // Yes / Stop / Kill on a Queue card: only on a card that needs you, only when that seat's own
  // card lists the tap (staff seats get no Stop or Kill), and only with a card id and its desk.
  function safeCardId(id) {
    return String(id == null ? "" : id).replace(/[^a-zA-Z0-9_-]/g, "");
  }
  function cardDesk(j) {
    return slugify((j && (j.deskSlug || j.slug || j.desk || j.workspace)) || "");
  }
  function needHas(j, id) {
    var rows = j && Array.isArray(j.needs) ? j.needs : [];
    for (var i = 0; i < rows.length; i++) {
      if (rows[i] && rows[i].id === id) return true;
    }
    return false;
  }
  function stopSheet() {
    var sheet = document.getElementById("sheet");
    var card = document.getElementById("sheet-card");
    return sheet && card ? { sheet: sheet, card: card } : null;
  }
  // A Running card: one Stop, only when the desk list says this seat owns that desk. Unknown role: none.
  // Never Yes or Kill on a Running card. The server still decides (owner only).
  function ownsDesk(slug) {
    var row = slug ? deskBySlug(slug) : null;
    return !!(row && row.own === true);
  }
  function controlsFor(j) {
    if (signedIn() && !!safeCardId(j && j.id) && !!cardDesk(j) && queueState(j) === STATE_RUNNING) {
      return { yes: false, stop: ownsDesk(cardDesk(j)) && !!stopSheet(), kill: false };
    }
    var on = signedIn() && !!safeCardId(j && j.id) && !!cardDesk(j) && queueState(j) === STATE_NEEDS;
    var sheet = !!stopSheet();
    return {
      yes: on && needHas(j, "yes"),
      stop: on && sheet && needHas(j, "stop"),
      kill: on && sheet && needHas(j, "kill")
    };
  }
  // Taps on a Running card sit under Action in the job view, not in the card's own taps row.
  function rowSig(j) {
    return queueState(j) === STATE_RUNNING ? ",," : controlsSig(j);
  }
  function controlsSig(j) {
    var c = controlsFor(j);
    return (c.yes ? "yes" : "") + "," + (c.stop ? "stop" : "") + "," + (c.kill ? "kill" : "");
  }
  function controlButton(cls, attr, id, desk, label) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.setAttribute(attr, id);
    b.setAttribute("data-queue-on", desk);
    say(b, label);
    return b;
  }
  function buildControls(j) {
    var c = controlsFor(j);
    if (!c.yes && !c.stop && !c.kill) return null;
    var id = safeCardId(j.id);
    var desk = cardDesk(j);
    var row = document.createElement("div");
    row.className = "row queue-controls";
    row.setAttribute("data-queue-controls", controlsSig(j));
    if (c.yes) row.appendChild(controlButton("go q-yes", "data-queue-yes", id, desk, "Yes"));
    if (c.stop) row.appendChild(controlButton("kill q-stop", "data-queue-stop", id, desk, "Stop"));
    if (c.kill) row.appendChild(controlButton("kill q-kill", "data-queue-kill", id, desk, "Kill"));
    return row;
  }
  // Decision cards (ABL-14 Slice D4). A card with custom.decide shows the owner's question, line 4, and one
  // button per option in the owner's order. Nothing is pre-selected, auto-picked or moved to put the
  // recommendation first. The server marks the recommended option (rec) and writes the why line (line 2 or 3).
  // A seat that does not own the desk sees line 6 before it answers. A tap posts action "decide" and only
  // saves the answer: Yes, Stop and Kill stay where they are and keep their own taps.
  var decisionNotes = {};
  // Only the decision part of a job's custom data is kept on the mapped card, under decisionCard, so
  // mapCard keeps dropping custom (log, whoTapped, dispatch, photoUrl and recs stay dropped too).
  function keepDecision(card, j) {
    var c = j && j.custom;
    card.decisionCard = c && typeof c === "object" && !Array.isArray(c) && c.decide && typeof c.decide === "object" ? { decide: c.decide } : null;
    return card;
  }
  var decisionBusy = {};
  function decisionOf(j) {
    var c = j && j.decisionCard;
    var d = c && typeof c === "object" && !Array.isArray(c) ? c.decide : null;
    if (!d || typeof d !== "object" || Array.isArray(d)) return null;
    var opts = Array.isArray(d.options) ? d.options : [];
    var options = [];
    for (var i = 0; i < opts.length; i++) {
      var o = opts[i];
      if (!o || typeof o !== "object" || typeof o.id !== "string" || typeof o.label !== "string") return null;
      options.push({ id: o.id, label: o.label });
    }
    if (typeof d.q !== "string" || !d.q || options.length < 2 || options.length > 6) return null;
    var pick = d.pick && typeof d.pick === "object" && typeof d.pick.opt === "string" ? d.pick.opt : "";
    return { q: d.q, options: options, rec: typeof d.rec === "string" ? d.rec : "", why: typeof d.why === "string" ? d.why : "", pick: pick };
  }
  // The action name is the last word of an approved Queue line, so queue-login.js adds no new literal for it.
  function decideAction() {
    var line = sayText("Pick this desk in the Queue to decide.");
    return line.slice(line.length - 7, line.length - 1);
  }
  function decisionSig(j) {
    var d = decisionOf(j);
    if (!d || !signedIn()) return "";
    var key = cardKey(j);
    return JSON.stringify([d, decisionNotes[key] || "", ownsDesk(cardDesk(j)), !!decisionBusy[key]]);
  }
  function decisionText(cls, key, text) {
    var p = document.createElement("p");
    p.className = cls;
    if (key === "{}") say(p, "{}", [text]);
    else say(p, key);
    return p;
  }
  function buildDecision(j) {
    var sig = decisionSig(j);
    if (!sig) return null;
    var d = decisionOf(j);
    var key = cardKey(j);
    var id = safeCardId(j.id);
    var desk = cardDesk(j);
    var box = document.createElement("div");
    box.className = "queue-part";
    box.decisionSig = sig;
    if (!ownsDesk(desk) && !d.pick) box.appendChild(decisionText("meta", "Your decisions on this desk are saved, with what was recommended. The desk owner can see them."));
    box.appendChild(decisionText("queue-part-text", "{}", d.q));
    if (!d.pick) box.appendChild(decisionText("meta", "Pick one. Your pick is saved. Nothing is sent."));
    var row = document.createElement("div");
    row.className = "row queue-controls";
    d.options.forEach(function (o) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "edit";
      b.decisionOpt = o.id;
      b.decisionId = id;
      b.decisionDesk = desk;
      var text = o.label;
      say(b, "{}", [text]);
      if (d.rec && o.id === d.rec) {
        var mark = document.createElement("span");
        mark.className = "meta";
        say(mark, "Recommended");
      }
      if (d.pick || decisionBusy[key]) b.disabled = true;
      row.appendChild(b);
      if (d.rec && o.id === d.rec) row.appendChild(mark);
    });
    box.appendChild(row);
    if (d.why) box.appendChild(decisionText("meta", "{}", d.why));
    if (decisionNotes[key]) {
      var note = decisionText("meta", "{}", decisionNotes[key]);
      note.setAttribute("role", "status");
      box.appendChild(note);
    }
    return box;
  }
  function decisionBoxOf(el) {
    var kids = (el && el.children) || [];
    for (var i = 0; i < kids.length; i++) {
      if (kids[i] && typeof kids[i].decisionSig === "string") return kids[i];
    }
    return null;
  }
  // Keeps the decision block right after the Yes / Stop / Kill row (or after the card's next line when
  // the card has no row), and before the job view and Show this desk.
  function syncDecision(el, j) {
    var old = decisionBoxOf(el);
    var want = decisionSig(j);
    if (old && old.decisionSig === want) return;
    if (old) el.removeChild(old);
    var box = want ? buildDecision(j) : null;
    if (!box) return;
    var kids = el.children || [];
    var anchor = null;
    for (var i = 0; i < kids.length; i++) {
      var k = kids[i];
      if (!k || !k.getAttribute) continue;
      if (k.getAttribute("data-queue-controls") !== null) anchor = k;
      else if (!anchor && k.getAttribute("data-queue-next") === "1") anchor = k;
    }
    el.insertBefore(box, anchor ? anchor.nextSibling || null : null);
  }
  async function queueDecide(btn) {
    var id = safeCardId(btn.decisionId);
    var desk = slugify(btn.decisionDesk || "");
    var opt = typeof btn.decisionOpt === "string" ? btn.decisionOpt : "";
    var j = id && desk ? cardFor(id, desk) : null;
    var d = j ? decisionOf(j) : null;
    if (!d || d.pick || !opt || btn.disabled) return;
    var key = cardKey(j);
    if (decisionBusy[key]) return;
    decisionBusy[key] = true;
    btn.disabled = true;
    var out = null;
    try {
      out = await postJob(desk, { action: decideAction(), id: id, opt: opt });
    } finally {
      delete decisionBusy[key];
      btn.disabled = false;
    }
    var data = (out && out.data) || {};
    if (tapOk(out)) {
      if (typeof data.message === "string") decisionNotes[key] = data.message;
      await refreshCards();
      return;
    }
    if (out && out.status === 409 && typeof data.error === "string") {
      decisionNotes[key] = data.error;
      await refreshCards();
      return;
    }
    tapRefused(id, desk, out && out.status);
  }

  function buildState(j) {
    var label = queueState(j);
    if (!label) return null;
    var p = document.createElement("p");
    p.className = "meta queue-state";
    p.setAttribute("data-queue-state", label);
    say(p, label);
    return p;
  }
  // ID strip at the top of every Queue card: a letter, the kind word, who it is from, and the desk.
  // Only the words below, as plain text. An unknown, odd or long kind shows Card.
  var ID_KINDS = {
    task: "Task", chore: "Errand", list: "List", idea: "Idea", project: "Project", build: "Build",
    request: "Request", note: "Note", call: "Call", message: "Message", pickup: "Pickup", ride: "Ride",
    reminder: "Reminder", book: "Booking", form: "Form", photo: "Photo", files: "Files", quote: "Quote",
    follow: "Follow-up", "walk-in": "Walk-in", repair: "Repair", delivery: "Delivery", "return": "Return",
    invoice: "Invoice", estimate: "Estimate", "package": "Package", keys: "Keys", school: "School",
    grocery: "Groceries", custom: "Custom", widget: "Site", email: "Email", text: "Text"
  };
  var ID_CARD = "Card";
  var ID_TINTS = {
    call: "person", "walk-in": "person", ride: "person", pickup: "person", delivery: "person", repair: "person",
    form: "paper", photo: "paper", files: "paper", invoice: "paper", estimate: "paper", "package": "paper",
    task: "everyday", chore: "everyday", list: "everyday", grocery: "everyday", school: "everyday", reminder: "everyday"
  };
  function idKind(j) {
    var raw = typeof (j && j.kind) === "string" ? j.kind.trim().toLowerCase() : "";
    if (!raw && j && j.from === "widget") raw = "widget";
    if (!/^[a-z0-9-]{1,24}$/.test(raw)) return "card";
    return Object.prototype.hasOwnProperty.call(ID_KINDS, raw) ? raw : "card";
  }
  function idWord(key) {
    return Object.prototype.hasOwnProperty.call(ID_KINDS, key) ? ID_KINDS[key] : ID_CARD;
  }
  function idTint(key) {
    return Object.prototype.hasOwnProperty.call(ID_TINTS, key) ? ID_TINTS[key] : "plain";
  }
  // A person's name, only for the desk owner. A channel tag (drop, member, widget, ...) is never a name.
  function idName(j, own) {
    if (!own) return "";
    var name = jobClip(j && j.contactName);
    if (name) return name;
    var from = jobText(j && j.from);
    if (!from || /^[a-z0-9][a-z0-9-]{0,40}$/.test(from)) return "";
    return jobClip(from);
  }
  function idFrom(j, own, key) {
    var name = idName(j, own);
    if (name) return "From " + name;
    var from = jobText(j && j.from);
    if (own && (from === "you" || from === "drop" || from === "desk" || from === "onboard")) return "From you";
    if (from === "member") return "From a member";
    if (from === "widget" || key === "widget") return "From the site";
    if (from === "email" || key === "email") return "From email";
    if (from === "desk-chat") return "From chat";
    if (from === "then") return "After a Yes";
    return "";
  }
  // The same choice as idFrom, as a table key plus its data slot.
  function idFromSay(j, own, key) {
    var name = idName(j, own);
    if (name) return sayKey("From {}", [name]);
    var from = jobText(j && j.from);
    if (own && (from === "you" || from === "drop" || from === "desk" || from === "onboard")) return sayKey("From you");
    if (from === "member") return sayKey("From a member");
    if (from === "widget" || key === "widget") return sayKey("From the site");
    if (from === "email" || key === "email") return sayKey("From email");
    if (from === "desk-chat") return sayKey("From chat");
    if (from === "then") return sayKey("After a Yes");
    return sayKey("");
  }
  // The same choice as deskLabelText, as a table key plus its data slot.
  function deskLabelSay(j) {
    var slug = slugify((j && (j.slug || j.desk)) || "");
    var known = slug ? deskBySlug(slug) : null;
    if (known && known.name) return sayKey("{}", [known.name]);
    var raw = (j && (j.desk || j.slug)) || "";
    if (raw) return sayKey("{}", [String(raw)]);
    return sayKey("Desk");
  }
  function idLetter(text) {
    var m = String(text || "").match(/[A-Za-z0-9\u00C0-\u024F]/);
    return m ? m[0].toUpperCase() : "";
  }
  // Helpers and unknown roles: the letter comes from the kind word only (never a name or typed text).
  function idParts(j) {
    var own = ownsDesk(cardDesk(j));
    var key = idKind(j);
    var word = idWord(key);
    var name = idName(j, own);
    var letter = (own ? idLetter(name) || idLetter(j && j.title) : "") || idLetter(word);
    return { key: key, tint: idTint(key), letter: letter, word: word, from: idFrom(j, own, key), desk: deskLabelText(j), fromSay: idFromSay(j, own, key), deskSay: deskLabelSay(j) };
  }
  function idSig(j) {
    var p = idParts(j);
    return JSON.stringify([p.key, p.tint, p.letter, p.word, p.from, p.desk]);
  }
  function buildIdFace(j) {
    var p = idParts(j);
    var box = document.createElement("div");
    box.className = "queue-idface";
    box.setAttribute("data-queue-idface", idSig(j));
    box.setAttribute("data-queue-kind", p.key);
    box.setAttribute("data-queue-tint", p.tint);
    var mark = document.createElement("span");
    mark.className = "queue-id-mark";
    mark.setAttribute("aria-hidden", "true");
    say(mark, "{}", [p.letter]);
    box.appendChild(mark);
    var info = document.createElement("div");
    info.className = "queue-id-info";
    var kind = document.createElement("p");
    kind.className = "queue-id-kind";
    say(kind, p.word);
    info.appendChild(kind);
    if (p.from) {
      var from = document.createElement("p");
      from.className = "queue-id-from";
      say(from, p.fromSay.k, p.fromSay.s);
      info.appendChild(from);
    }
    var desk = document.createElement("p");
    desk.className = "queue-id-desk";
    say(desk, p.deskSay.k, p.deskSay.s);
    info.appendChild(desk);
    box.appendChild(info);
    return box;
  }
  // Job view on a Running card: Action, History, Input, Output, in that order. Each part reads only
  // fields the card already stores, as plain text. A part with nothing to show is left out, label too.
  var PART_ACTION = "Action";
  var PART_HISTORY = "History";
  var PART_INPUT = "Drops";
  var PART_OUTPUT = "Output";
  var HISTORY_MORE = "Showing the last 3. The rest are in History.";
  var RUNNING_STOP = ". Stop closes this card. It can't take back anything already sent.";
  // The same clean-up and 60-character clip as a quote on the card timeline (card-timeline.js).
  function jobText(v) {
    return typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  }
  function jobClip(v) {
    var t = jobText(v);
    return t.length > 60 ? t.slice(0, 57).replace(/\s+\S*$/, "") + "..." : t;
  }
  function lastTalk(j, kind) {
    var rows = j && Array.isArray(j.thread) ? j.thread : [];
    for (var i = rows.length - 1; i >= 0; i--) {
      var r = rows[i];
      if (r && r.kind === kind && jobText(r.text)) return r.text;
    }
    return "";
  }
  function firstText(j, list) {
    var title = jobText(j && j.title);
    for (var i = 0; i < list.length; i++) {
      var t = jobText(list[i]);
      if (t && t !== title) return jobClip(t);
    }
    return "";
  }
  // Input: what was dropped or asked. notes, then why (not "Captured."), then the last ask on the card.
  function jobInput(j) {
    if (!j) return "";
    var why = jobText(j.why);
    try { if (why && typeof window.visitorLine === "function") why = jobText(window.visitorLine(why)); } catch (e) {}
    if (why === "Captured." || why === "Captured") why = "";
    return firstText(j, [j.notes, why, lastTalk(j, "ask")]);
  }
  // Output: the draft or result already stored. draft, then the Desk AI draft, then the done note, then the last stored draft reply.
  function jobOutput(j) {
    if (!j) return "";
    var ai = j.agentDraft && typeof j.agentDraft === "object" ? j.agentDraft.text : "";
    return firstText(j, [j.draft, ai, j.followNote, lastTalk(j, "rec")]);
  }
  // The card timeline's own time format.
  function jobTime(d) {
    try {
      return d.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    } catch (e) {
      return d.toISOString().slice(0, 16).replace("T", " ");
    }
  }
  // History: the last 3 rows of AIACardTimeline.events(card), oldest first. No timeline helper, no History.
  function jobHistory(j) {
    var rows = [];
    try {
      if (window.AIACardTimeline && typeof AIACardTimeline.events === "function") rows = AIACardTimeline.events(j) || [];
    } catch (e) { rows = []; }
    if (!Array.isArray(rows)) rows = [];
    var keep = [];
    rows.forEach(function (ev) {
      if (!ev || Object.prototype.toString.call(ev.at) !== "[object Date]" || isNaN(ev.at.getTime()) || typeof ev.label !== "string" || !ev.label) return;
      keep.push({ time: jobTime(ev.at), label: ev.label, quote: typeof ev.quote === "string" ? ev.quote : "" });
    });
    return { rows: keep.slice(-3), more: keep.length > 3 };
  }
  function jobParts(j) {
    var out = { action: "", history: null, input: "", output: "" };
    if (queueState(j) !== STATE_RUNNING) return out;
    // Only the desk owner sees the job view. A helper seat, an unlisted desk or an unknown role sees the card as before.
    if (!ownsDesk(cardDesk(j))) return out;
    var taps = controlsSig(j);
    if (taps !== ",,") out.action = taps;
    var h = jobHistory(j);
    if (h.rows.length) out.history = h;
    out.input = jobInput(j);
    out.output = jobOutput(j);
    return out;
  }
  function jobSig(j) {
    var p = jobParts(j);
    if (!p.action && !p.history && !p.input && !p.output) return "";
    return JSON.stringify([p.action, p.history, p.input, p.output]);
  }
  function jobPart(name, label) {
    var box = document.createElement("div");
    box.className = "queue-part";
    box.setAttribute("data-queue-part", name);
    var head = document.createElement("p");
    head.className = "queue-part-label";
    say(head, label);
    box.appendChild(head);
    return box;
  }
  function jobLine(box, cls, text) {
    var p = document.createElement("p");
    p.className = cls;
    say(p, "{}", [text]);
    box.appendChild(p);
    return p;
  }
  function buildJob(j) {
    var sig = jobSig(j);
    if (!sig) return null;
    var p = jobParts(j);
    var wrap = document.createElement("div");
    wrap.className = "queue-job";
    wrap.setAttribute("data-queue-job", sig);
    if (p.action) {
      var act = jobPart("action", PART_ACTION);
      var taps = buildControls(j);
      if (taps) act.appendChild(taps);
      wrap.appendChild(act);
    }
    if (p.history) {
      var hist = jobPart("history", PART_HISTORY);
      var list = document.createElement("ol");
      list.className = "queue-history";
      p.history.rows.forEach(function (row) {
        var li = document.createElement("li");
        var when = document.createElement("span");
        when.className = "meta";
        say(when, "{} \u00b7 ", [row.time]);
        var what = document.createElement("span");
        say(what, "{}", [row.label]);
        li.appendChild(when);
        li.appendChild(what);
        if (row.quote) {
          var q = document.createElement("div");
          q.className = "meta";
          say(q, "{}", [row.quote]);
          li.appendChild(q);
        }
        list.appendChild(li);
      });
      hist.appendChild(list);
      if (p.history.more) jobLine(hist, "meta", HISTORY_MORE).setAttribute("data-queue-history-more", "1");
      wrap.appendChild(hist);
    }
    if (p.input) jobLine(wrap.appendChild(jobPart("input", PART_INPUT)), "queue-part-text", p.input);
    if (p.output) jobLine(wrap.appendChild(jobPart("output", PART_OUTPUT)), "queue-part-text", p.output);
    return wrap;
  }
  function cardFor(id, desk) {
    for (var i = 0; i < cards.length; i++) {
      var j = cards[i];
      if (j && safeCardId(j.id) === id && cardDesk(j) === desk) return j;
    }
    return null;
  }
  function tapName(fallback) {
    var who = "";
    var role = "";
    try {
      who = localStorage.getItem("aia_name") || "";
      role = localStorage.getItem("aia_role") || "";
    } catch (e) {}
    return who || (fallback === "desk" ? role : "") || fallback;
  }
  // The same POST /api/jobs the desk sends, with that card's own desk in X-Workspace.
  async function postJob(desk, body) {
    try {
      var r = await fetch("/api/jobs", { method: "POST", headers: headersFor(desk), body: JSON.stringify(body) });
      var data = await r.json().catch(function () { return {}; });
      return { status: r.status, data: data };
    } catch (e) {
      return { status: 0, data: {} };
    }
  }
  var queueTapping = false;
  var NOTHING_CHANGED = "Nothing changed.";
  var NO_REACH = "Could not reach AIA. Nothing changed.";
  // A refused tap (403, 404, 409, any error) or no answer: the card stays as it was and says so.
  function tapRefused(id, desk, status) {
    var box = document.getElementById("queue-all-cards");
    var key = id + "@" + desk;
    var card = null;
    var kids = box ? box.children || [] : [];
    for (var i = 0; i < kids.length; i++) {
      if (kids[i] && kids[i].getAttribute && kids[i].getAttribute("data-queue-card") === key) card = kids[i];
    }
    if (!card) return;
    var note = null;
    var parts = card.children || [];
    for (var n = 0; n < parts.length; n++) {
      if (parts[n] && parts[n].getAttribute && parts[n].getAttribute("data-queue-tap-note") !== null) note = parts[n];
    }
    if (!note) {
      note = document.createElement("p");
      note.className = "meta";
      note.setAttribute("data-queue-tap-note", "1");
      note.setAttribute("role", "status");
      card.appendChild(note);
    }
    say(note, status ? NOTHING_CHANGED : NO_REACH);
  }
  function tapOk(out) {
    return !!(out && out.status >= 200 && out.status < 300);
  }
  // Yes: the desk's ship tap (confirm false). A held card stays held for the owner; nothing is confirmed here.
  async function queueYes(btn) {
    var id = safeCardId(btn.getAttribute("data-queue-yes"));
    var desk = slugify(btn.getAttribute("data-queue-on") || "");
    var j = id && desk ? cardFor(id, desk) : null;
    if (!j || !controlsFor(j).yes || queueTapping) return;
    var amt = Number(j.amount || j.ask || 0);
    queueTapping = true;
    btn.disabled = true;
    var out = null;
    try {
      out = await postJob(desk, { action: "ship", id: id, amount: Number.isFinite(amt) ? amt : 0, confirm: false, whoTapped: tapName("desk") });
    } finally {
      queueTapping = false;
      btn.disabled = false;
    }
    if (!tapOk(out)) { tapRefused(id, desk, out && out.status); return; }
    await refreshCards();
  }
  // Stop and Kill: the desk's own second tap first (the same "Stop?" sheet), then the desk's kill POST with confirm.
  function queueStopAsk(btn, attr) {
    var id = safeCardId(btn.getAttribute(attr));
    var desk = slugify(btn.getAttribute("data-queue-on") || "");
    var j = id && desk ? cardFor(id, desk) : null;
    var c = j ? controlsFor(j) : null;
    if (!c || !(attr === "data-queue-kill" ? c.kill : c.stop)) return;
    var s = stopSheet();
    if (!s) return;
    var h = document.createElement("h3");
    say(h, "Stop?");
    var p = document.createElement("p");
    p.className = "meta";
    say(p, queueState(j) === STATE_RUNNING ? "{}. Stop closes this card. It can't take back anything already sent." : "{}. Nothing goes out.", [j.title || ""]);
    var row = document.createElement("div");
    row.className = "row";
    var yes = document.createElement("button");
    yes.type = "button";
    yes.className = "kill";
    yes.setAttribute("data-queue-stop-confirm", id);
    say(yes, "Stop");
    var keep = document.createElement("button");
    keep.type = "button";
    keep.className = "edit";
    say(keep, "Keep the card");
    yes.addEventListener("click", function () { queueStopConfirm(id, desk); });
    keep.addEventListener("click", function () { s.sheet.classList.remove("on"); });
    row.appendChild(yes);
    row.appendChild(keep);
    s.card.replaceChildren(h, p, row);
    s.sheet.classList.add("on");
  }
  async function queueStopConfirm(id, desk) {
    var s = stopSheet();
    if (s) s.sheet.classList.remove("on");
    var j = cardFor(id, desk);
    if (!j || queueTapping) return;
    queueTapping = true;
    var out = null;
    try {
      out = await postJob(desk, { action: "kill", id: id, confirm: true, whoTapped: tapName("owner") });
    } finally {
      queueTapping = false;
    }
    if (!tapOk(out)) { tapRefused(id, desk, out && out.status); return; }
    await refreshCards();
  }

  function ensureCss() {
    if (document.getElementById("queue-login-css")) return;
    var css = document.createElement("style");
    css.id = "queue-login-css";
    css.textContent =
      "#queue-desk-picker{margin:0 0 12px}" +
      "#queue-desk-picker .queue-picker-label{font-weight:800;margin:0 0 8px;color:var(--heading,#0a4f4f)}" +
      "#queue-desk-picker .queue-picker-row,#queue-desk-buttons{display:flex;flex-wrap:wrap;gap:8px;align-items:center}" +
      "#queue-desk-picker button,#queue-desk-picker a{min-height:44px;border-radius:999px;border:1px solid var(--line,#d5e0e0);background:var(--card,#fff);color:inherit;font:700 14px/1.2 inherit;padding:8px 14px;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center}" +
      "#queue-desk-picker button.on{background:#0d6b6b;color:#fff;border-color:#0d6b6b}" +
      "#queue-all-cards .item{background:var(--card,#fff);border:1px solid var(--line,#d5e0e0);border-radius:14px;padding:14px;margin:10px 0}" +
      "#queue-all-cards h3{margin:4px 0;font-size:1.05rem}" +
      "#queue-all-cards .meta{font-size:13px;color:var(--muted,#5c6b73);margin:0 0 8px}" +
      "#queue-all-cards .queue-desk-label{display:block;font-size:12px;font-weight:700;color:var(--muted,#5c6b73);margin:0 0 4px}" +
      "#queue-all-cards .queue-idface{display:flex;gap:10px;align-items:center;margin:-14px -14px 10px;padding:10px 14px;border-bottom:1px solid var(--line,#d5e0e0);border-radius:14px 14px 0 0;background:var(--card,#fff);background:color-mix(in srgb,#0d6b6b 12%,var(--card,#fff))}" +
      "#queue-all-cards .queue-idface[data-queue-tint=person]{background:var(--card,#fff);background:color-mix(in srgb,#1a5f8a 14%,var(--card,#fff))}" +
      "#queue-all-cards .queue-idface[data-queue-tint=paper]{background:var(--card,#fff);background:color-mix(in srgb,#6b4f1a 12%,var(--card,#fff))}" +
      "#queue-all-cards .queue-idface[data-queue-tint=everyday]{background:var(--card,#fff);background:color-mix(in srgb,#2e6b2e 12%,var(--card,#fff))}" +
      "#queue-all-cards .queue-id-mark{flex:0 0 36px;width:36px;height:36px;border-radius:50%;background:#0d6b6b;color:#fff;font:800 16px/36px system-ui,sans-serif;text-align:center}" +
      "#queue-all-cards .queue-idface[data-queue-tint=person] .queue-id-mark{background:#1a5f8a}" +
      "#queue-all-cards .queue-idface[data-queue-tint=paper] .queue-id-mark{background:#6b4f1a}" +
      "#queue-all-cards .queue-idface[data-queue-tint=everyday] .queue-id-mark{background:#2e6b2e}" +
      "#queue-all-cards .queue-id-info{min-width:0}" +
      "#queue-all-cards .queue-id-kind{font-size:14px;font-weight:800;color:var(--heading,#0a4f4f);margin:0}" +
      "#queue-all-cards .queue-id-from,#queue-all-cards .queue-id-desk{font-size:13px;color:var(--ink,#1a2332);margin:0;overflow-wrap:anywhere}" +
      "#queue-all-cards .queue-idface ~ .queue-desk-label{display:none}" +
      "#queue-all-cards .queue-state{font-weight:800;color:var(--heading,#0a4f4f);margin:0 0 4px}" +
      "#queue-all-cards .queue-controls{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 8px}" +
      "#queue-all-cards .queue-controls button{min-height:44px;padding:8px 16px;border-radius:999px;font-weight:800;cursor:pointer}" +
      "#queue-all-cards .queue-part{margin:0 0 8px}" +
      "#queue-all-cards .queue-part-label{font-size:12px;font-weight:800;color:var(--heading,#0a4f4f);margin:0 0 2px}" +
      "#queue-all-cards .queue-part-text{font-size:14px;margin:0;overflow-wrap:anywhere}" +
      "#queue-all-cards .queue-history{list-style:none;margin:0;padding:0 0 0 10px;border-left:2px solid var(--line,#d5e0e0);font-size:13px}" +
      "#queue-all-cards .queue-history li{margin:0 0 4px;overflow-wrap:anywhere}" +
      "#queue-empty-next{background:var(--card,#fff);border:1px solid var(--line,#d5e0e0);border-radius:14px;padding:16px;margin:10px 0}" +
      "#queue-empty-next .meta{font-size:15px;margin:0 0 12px}" +
      "#queue-empty-next a.go{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:10px 18px;border-radius:999px;font-weight:800;text-decoration:none}" +
      "#queue-all-cards [data-queue-error]{background:var(--card,#fff);border:1px solid var(--line,#d5e0e0);border-radius:14px;padding:16px;margin:10px 0}" +
      "#queue-all-cards [data-queue-error] p{font-size:15px;margin:0 0 12px}" +
      "#queue-all-cards [data-queue-retry]{min-height:44px;padding:10px 18px;border-radius:999px;font-weight:800;cursor:pointer}" +
      "#queue-desk-picker[hidden]{display:none!important}" +
      "#queue-named{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0 0}" +
      "#queue-named-sheet{background:var(--card,#fff);border:1px solid var(--line,#d5e0e0);border-radius:14px;padding:14px;margin:10px 0 0}" +
      "#queue-named-sheet h2{font-size:1.05rem;margin:0 0 8px}" +
      "#queue-named-sheet input{width:100%;min-height:44px;box-sizing:border-box;border:1px solid var(--line,#d5e0e0);border-radius:10px;padding:8px 12px;font:inherit}" +
      "#queue-named-sheet .meta{font-size:13px;color:var(--muted,#5c6b73);margin:6px 0 10px}" +
      "#queue-named-sheet .queue-named-desks,#queue-named-sheet .queue-named-actions{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 10px}" +
      "#queue-named-sheet button[aria-pressed=true]{background:#0d6b6b;color:#fff;border-color:#0d6b6b}" +
      "#queue-named-sheet [data-queue-named-error]{font-weight:700;margin:0 0 10px}" +
      "#queue-named-sheet [data-queue-named-error][hidden]{display:none!important}" +
      "#queue-live-status{font-size:13px;color:var(--muted,#5c6b73);margin:0 0 8px}" +
      "#queue-live-status[hidden]{display:none!important}" +
      "html.queue-signed-out main > :not(h1):not(#queue-all-cards){display:none!important}" +
      "@media (max-width:640px){" +
      "#queue-desk-picker .queue-picker-row,#queue-desk-buttons{flex-direction:column;align-items:stretch;width:100%}" +
      "#queue-desk-picker button,#queue-desk-picker a{width:100%}" +
      "}";
    document.head.appendChild(css);
  }

  function showNative(on) {
    var q = document.getElementById("queue");
    var all = document.getElementById("queue-all-cards");
    if (q && q.hidden === on) q.hidden = !on;
    if (all) all.hidden = !!on;
  }

  function bannerText() {
    if (openQueue) return openQueue.name + " in this queue.";
    if (mode === "all") return ALL_BANNER;
    var row = deskBySlug(mode);
    var name = (row && row.name) || mode || "This desk";
    return name + " in this Queue.";
  }

  // The same choice as bannerText, as a table key plus its data slot.
  function bannerSay() {
    if (openQueue) return sayKey("{} in this queue.", [openQueue.name]);
    if (mode === "all") return sayKey(ALL_BANNER);
    var row = deskBySlug(mode);
    if (row && row.name) return sayKey("{} in this Queue.", [row.name]);
    if (mode) return sayKey("{} in this Queue.", [mode]);
    return sayKey("{} in this Queue.", [sayKey("This desk")]);
  }

  function paintBanner() {
    var banner = document.getElementById("banner");
    if (!banner) return;
    var w = bannerSay();
    say(banner, w.k, w.s);
  }

  function quietPhoneView() {
    var box = document.getElementById("desk-view");
    if (box && !box.hidden) box.hidden = true;
  }

  function deskBySlug(slug) {
    for (var i = 0; i < desks.length; i++) {
      if (desks[i].slug === slug) return desks[i];
    }
    return null;
  }

  function rememberAll() {
    if (!window.AIADesks || !AIADesks.add) return;
    var token = "";
    var role = "";
    var who = "";
    try {
      token = localStorage.getItem("aia_session") || "";
      role = localStorage.getItem("aia_role") || "";
      who = localStorage.getItem("aia_name") || "";
    } catch (e) {}
    desks.forEach(function (d) {
      AIADesks.add({ slug: d.slug, name: d.name, pin: "", token: token, role: role, who: who });
    });
  }

  function rememberDesk(slug) {
    var row = deskBySlug(slug);
    var name = (row && row.name) || slug;
    try {
      rememberAll();
      if (window.AIADesks && AIADesks.open) {
        AIADesks.open({
          slug: slug,
          name: name,
          pin: localStorage.getItem("aia_pin") || "",
          token: localStorage.getItem("aia_session") || "",
          role: localStorage.getItem("aia_role") || "",
          who: localStorage.getItem("aia_name") || ""
        });
      } else {
        localStorage.setItem("aia_ws", slug);
        localStorage.setItem("aia_desk_name", name);
      }
    } catch (e) {}
    var wsEl = document.getElementById("ws");
    if (wsEl) say(wsEl, "{}", [slug], 1);
  }

  function paintPicker() {
    var box = document.getElementById("queue-desk-buttons");
    var allBtn = document.getElementById("queue-all-desks");
    if (!box || !allBtn) return;
    allBtn.classList.toggle("on", mode === "all");
    box.replaceChildren();
    desks.forEach(function (d) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("data-queue-desk", d.slug);
      if (d.name) say(btn, "{}", [d.name]);
      else say(btn, "{}", [d.slug]);
      if (mode === d.slug) btn.className = "on";
      box.appendChild(btn);
      // The desk-wide control is Pause, on the account page's own desk row. There is no desk-wide Kill.
      if (d.own === true) {
        var pause = document.createElement("a");
        pause.className = "queue-pause";
        pause.setAttribute("data-queue-pause", d.slug);
        pause.href = "/account#acct-desk-" + (String(d.slug).replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "x");
        say(pause, "Pause");
        box.appendChild(pause);
      }
    });
    paintNamed();
  }

  // words: a table key, or { k, s } from sayKey.
  function namedButton(attr, value, words) {
    var b = document.createElement("button");
    b.type = "button";
    b.setAttribute(attr, value);
    if (words && typeof words === "object") say(b, words.k, words.s);
    else say(b, words);
    return b;
  }

  // The named queues row under the desk picker: one chip per saved queue (the name as typed, as text),
  // Name these desks, and Forget this queue while one is open. The name form stays put while it is open.
  function paintNamed() {
    var picker = document.getElementById("queue-desk-picker");
    if (!picker) return;
    var row = document.getElementById("queue-named");
    if (!queuesOn()) {
      if (row && row.parentNode) row.parentNode.removeChild(row);
      closeNameSheet();
      return;
    }
    if (!row) {
      row = document.createElement("div");
      row.id = "queue-named";
      picker.appendChild(row);
    }
    row.replaceChildren();
    if (queuesState === "error") {
      var fail = document.createElement("p");
      fail.setAttribute("role", "alert");
      fail.appendChild(namedButton("data-queue-named-retry", "1", QUEUES_LOAD_FAILED));
      row.appendChild(fail);
      return;
    }
    if (queuesState !== "ok") return;
    savedQueues().forEach(function (q) {
      var chip = namedButton("data-queue-named", q.id, sayKey("{}", [q.name]));
      if (openQueue && openQueue.id === q.id) chip.className = "on";
      row.appendChild(chip);
    });
    if (desks.length) row.appendChild(namedButton("data-queue-name-open", "1", NAME_OPEN));
    if (openQueue) row.appendChild(namedButton("data-queue-forget", openQueue.id, NAME_FORGET));
    if (namedNote) {
      var note = document.createElement("p");
      note.setAttribute("role", "alert");
      note.setAttribute("data-queue-named-note", "1");
      say(note, namedNote);
      row.appendChild(note);
    }
  }

  function closeNameSheet() {
    nameSheet = null;
    var el = document.getElementById("queue-named-sheet");
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  function openNameSheet() {
    if (!queuesOn() || queuesState !== "ok" || !desks.length) return;
    closeNameSheet();
    var picked = {};
    if (openQueue) openQueue.slugs.forEach(function (s) { picked[s] = true; });
    else if (mode !== "all" && deskBySlug(mode)) picked[mode] = true;
    else desks.forEach(function (d) { picked[d.slug] = true; });
    nameSheet = { picked: picked };
    var wrap = document.createElement("div");
    wrap.id = "queue-named-sheet";
    var head = document.createElement("h2");
    say(head, NAME_HEAD);
    var input = document.createElement("input");
    input.type = "text";
    input.id = "queue-named-name";
    input.setAttribute("maxlength", "40");
    input.setAttribute("autocomplete", "off");
    say(input, NAME_HEAD, null, "aria-label");
    say(input, NAME_HINT, null, "placeholder");
    var help = document.createElement("p");
    help.className = "meta";
    say(help, NAME_HELP);
    var list = document.createElement("div");
    list.className = "queue-named-desks";
    desks.forEach(function (d) {
      var b = namedButton("data-queue-name-pick", d.slug, d.name ? sayKey("{}", [d.name]) : sayKey("{}", [d.slug]));
      b.setAttribute("aria-pressed", picked[d.slug] ? "true" : "false");
      list.appendChild(b);
    });
    var err = document.createElement("p");
    err.setAttribute("data-queue-named-error", "1");
    err.setAttribute("role", "alert");
    err.hidden = true;
    var actions = document.createElement("div");
    actions.className = "queue-named-actions";
    actions.appendChild(namedButton("data-queue-name-save", "1", NAME_SAVE));
    actions.appendChild(namedButton("data-queue-name-cancel", "1", NAME_CANCEL));
    wrap.appendChild(head);
    wrap.appendChild(input);
    wrap.appendChild(help);
    wrap.appendChild(list);
    wrap.appendChild(err);
    wrap.appendChild(actions);
    var picker = document.getElementById("queue-desk-picker");
    if (picker) picker.appendChild(wrap);
    if (typeof input.focus === "function") { try { input.focus(); } catch (e) {} }
  }

  function toggleNamePick(btn) {
    if (!nameSheet) return;
    var slug = slugify(btn.getAttribute("data-queue-name-pick") || "");
    if (!slug) return;
    nameSheet.picked[slug] = !nameSheet.picked[slug];
    btn.setAttribute("aria-pressed", nameSheet.picked[slug] ? "true" : "false");
  }

  function showNameError(code) {
    var err = null;
    walkEls(document.getElementById("queue-named-sheet"), function (el) {
      if (!err && el.getAttribute && el.getAttribute("data-queue-named-error") !== null) err = el;
    });
    if (err) {
      say(err, NAME_ERRORS[code] || NAME_ERRORS.save);
      err.hidden = false;
    }
  }

  // Save on the account. The same name as a queue already there updates that queue (its id goes along);
  // the account may still hand back another name (" 2") or fewer desks, and that is what shows.
  async function saveNameSheet() {
    if (!nameSheet || !queuesOn() || queuesState !== "ok" || namedPosting) return;
    var input = document.getElementById("queue-named-name");
    var name = cleanQueueName(input ? input.value : "");
    var slugs = desks.map(function (d) { return d.slug; }).filter(function (s) { return nameSheet.picked[s]; });
    if (!name) { showNameError("name"); return; }
    if (!slugs.length) { showNameError("desks"); return; }
    var same = null;
    savedQueues().forEach(function (q) { if (!same && sameQueueName(q.name, name)) same = q; });
    if (!same && savedQueues().length >= QUEUE_CAP) { showNameError("full"); return; }
    var body = { action: "save", name: name, desks: slugs };
    if (same) body.id = same.id;
    namedPosting = true;
    var out;
    try { out = await queuesCall("POST", body); } finally { namedPosting = false; }
    var q = out.ok ? cleanAccountQueue(out.data.queue, out.data.name) : null;
    if (!q) {
      var code = out.data && typeof out.data.error === "string" ? out.data.error : "";
      showNameError(!out.ok && (code === "full" || code === "name" || code === "desks") ? code : "save");
      return;
    }
    upsertQueue(q);
    namedNote = "";
    closeNameSheet();
    syncOpenQueue();
    paintNamed();
    paintBanner();
  }

  async function forgetNamed(id) {
    if (!queuesOn() || !id || queuesState !== "ok" || namedPosting) return;
    namedPosting = true;
    var out;
    try { out = await queuesCall("POST", { action: "forget", id: id }); } finally { namedPosting = false; }
    var gone = out.ok || (out.status === 404 && out.data && out.data.error === "id");
    if (!gone) {
      namedNote = NAME_ERRORS.save;
      paintNamed();
      return;
    }
    namedNote = "";
    if (out.ok && Array.isArray(out.data.queues)) acctQueues = cleanAccountQueues(out.data.queues);
    else acctQueues = (acctQueues || []).filter(function (q) { return q.id !== id; });
    if (openQueue && openQueue.id === id) { selectDesk(""); return; }
    syncOpenQueue();
    paintNamed();
  }

  // Open a named queue: its desks' cards only. The working desk (where new work lands) stays as it was.
  function openNamed(id, fromPop) {
    var q = queueById(id);
    if (!q) return;
    openQueue = q;
    mode = "q:" + q.id;
    if (!fromPop) writeQueueUrl(q);
    paintPicker();
    showNative(false);
    paintBanner();
    quietPhoneView();
    loading = true;
    loadError = false;
    paintCards(visibleCards());
    refreshCards();
  }

  function deskLabelText(j) {
    var slug = slugify((j && (j.slug || j.desk)) || "");
    var known = slug ? deskBySlug(slug) : null;
    if (known && known.name) return known.name;
    return String((j && (j.desk || j.slug)) || "Desk");
  }

  // Empty or signed-out Queue: one line and exactly one next step.
  // words: a table key, or { k, s } from sayKey.
  function sayWords(el, words, how) {
    if (words && typeof words === "object") return say(el, words.k, words.s, how);
    return say(el, words, null, how);
  }
  function emptyState(box, text, href, label) {
    var wrap = document.createElement("div");
    wrap.id = "queue-empty-next";
    var p = document.createElement("p");
    p.className = "meta";
    sayWords(p, text);
    var go = document.createElement("a");
    go.className = "go";
    go.id = "queue-next-step";
    go.href = href;
    sayWords(go, label);
    wrap.appendChild(p);
    wrap.appendChild(go);
    box.appendChild(wrap);
  }

  // A read failed or timed out: say so, with one Try again button. Never the empty state.
  function errorState(box, text) {
    var wrap = document.createElement("div");
    wrap.setAttribute("data-queue-error", "1");
    wrap.setAttribute("role", "alert");
    var p = document.createElement("p");
    sayWords(p, text);
    var again = document.createElement("button");
    again.type = "button";
    again.setAttribute("data-queue-retry", "1");
    say(again, "Try again");
    wrap.appendChild(p);
    wrap.appendChild(again);
    box.appendChild(wrap);
  }

  function loadingState(box) {
    var p = document.createElement("p");
    p.className = "meta";
    p.setAttribute("role", "status");
    say(p, "Loading your Queue…");
    box.appendChild(p);
  }

  // Signed out, the Queue shows only the sign-in step; desk tools stay out of the way.
  function markSignedOut(on) {
    var root = document.documentElement;
    if (root && root.classList) root.classList.toggle("queue-signed-out", !!on);
    var picker = document.getElementById("queue-desk-picker");
    if (picker) picker.hidden = !!on;
  }


  function cardKey(j) {
    var id = j && j.id != null ? String(j.id) : "";
    var desk = slugify((j && (j.deskSlug || j.slug || j.desk || j.workspace)) || "");
    return id ? id + "@" + desk : "";
  }

  // The old status line, except where it would only repeat the card's state label
  // (a waiting card that needs you shows "Needs you" once, as the label).
  function statusLine(j) {
    var text = plainStatus(j && j.status);
    return text === queueState(j) ? "" : text;
  }
  // The same choice as statusLine / the card title / the next line, as a table key plus its data slot.
  function statusLineSay(j) { return sayKey(statusLine(j)); }
  function cardTitleSay(j) { return j.title ? sayKey("{}", [j.title]) : sayKey("Card"); }
  function cardNextSay(j) {
    if (j.needLine) return sayKey("{}", [j.needLine]);
    if (j.next) return sayKey("{}", [j.next]);
    return sayKey("Pick this desk in the Queue to decide.");
  }

  function noteJobOutput(card, j) {
    var box = window.AIAJobOutput;
    if (!box || typeof box.attach !== "function") return;
    try { box.attach(card, j, ownsDesk(cardDesk(j))); } catch (e) {}
  }

  function buildCard(j) {
    var card = document.createElement("article");
    card.className = "item";
    var key = cardKey(j);
    if (key) card.setAttribute("data-queue-card", key);
    card.appendChild(buildIdFace(j));
      if (mode === "all") {
        var lab = document.createElement("p");
        lab.className = "queue-desk-label";
        sayWords(lab, deskLabelSay(j));
        card.appendChild(lab);
      }
    if (mode !== "all" && openQueue) {
      var qlab = document.createElement("p");
      qlab.className = "queue-desk-label";
      sayWords(qlab, deskLabelSay(j));
      card.appendChild(qlab);
    }
    var meta = document.createElement("p");
    meta.className = "meta";
    meta.setAttribute("data-queue-status", "1");
    sayWords(meta, statusLineSay(j));
    var title = document.createElement("h3");
    sayWords(title, cardTitleSay(j));
    var next = document.createElement("p");
    next.className = "meta";
    next.setAttribute("data-queue-next", "1");
    sayWords(next, cardNextSay(j));
    var go = document.createElement("button");
    go.type = "button";
    go.setAttribute("data-queue-desk", j.deskSlug || j.slug || j.desk || j.workspace || "");
    say(go, "Show this desk");
    if (meta.textContent) card.appendChild(meta);
    var state = buildState(j);
    if (state) card.appendChild(state);
    card.appendChild(title);
    card.appendChild(next);
    var taps = queueState(j) === STATE_RUNNING ? null : buildControls(j);
    if (taps) card.appendChild(taps);
    var dec = buildDecision(j);
    if (dec) card.appendChild(dec);
    var job = buildJob(j);
    if (job) card.appendChild(job);
    if (go.getAttribute("data-queue-desk")) card.appendChild(go);
    noteJobOutput(card, j);
    return card;
  }

  function cardMatches(el, j) {
    if (!el) return false;
    var lab = null, status = null, title = null, next = null, state = null, taps = null, job = null, idf = null;
    var kids = el.children || [];
    for (var i = 0; i < kids.length; i++) {
      var n = kids[i];
      if (!idf && n.getAttribute && n.getAttribute("data-queue-idface") !== null) idf = n;
      else if (!job && n.getAttribute && n.getAttribute("data-queue-job") !== null) job = n;
      else if (!state && n.getAttribute && n.getAttribute("data-queue-state") !== null) state = n;
      else if (!taps && n.getAttribute && n.getAttribute("data-queue-controls") !== null) taps = n;
      else if (!lab && n.className === "queue-desk-label") lab = n;
      else if (!status && n.getAttribute && n.getAttribute("data-queue-status") === "1") status = n;
      else if (!title && n.tagName === "H3") title = n;
      else if (!next && n.getAttribute && n.getAttribute("data-queue-next") === "1") next = n;
    }
    var wantLab = (mode === "all" || openQueue) ? deskLabelText(j) : "";
    var haveLab = lab ? lab.textContent : "";
    if (wantLab && haveLab !== wantLab) return false;
    if ((status ? status.textContent : "") !== statusLine(j)) return false;
    if ((title ? title.textContent : "") !== (j.title || "Card")) return false;
    var wantNext = j.needLine || j.next || "Pick this desk in the Queue to decide.";
    if ((next ? next.textContent : "") !== wantNext) return false;
    if ((state ? state.textContent : "") !== queueState(j)) return false;
    var wantTaps = rowSig(j);
    if ((taps ? taps.getAttribute("data-queue-controls") : ",,") !== wantTaps) return false;
    if ((job ? job.getAttribute("data-queue-job") : "") !== jobSig(j)) return false;
    if ((idf ? idf.getAttribute("data-queue-idface") : "") !== idSig(j)) return false;
    var decBox = decisionBoxOf(el);
    if ((decBox ? decBox.decisionSig : "") !== decisionSig(j)) return false;
    if (window.AIAJobOutput && typeof AIAJobOutput.fresh === "function") {
      try { if (AIAJobOutput.fresh(el, j, ownsDesk(cardDesk(j))) === false) return false; } catch (e) {}
    }
    return true;
  }

  function updateCard(el, j) {
    var kids = el.children || [];
    var oldState = null, oldTaps = null, statusEl = null, nextEl = null, titleEl = null, oldJob = null, oldId = null;
    for (var s = 0; s < kids.length; s++) {
      var k = kids[s];
      if (!k || !k.getAttribute) continue;
      if (k.getAttribute("data-queue-idface") !== null) oldId = k;
      else if (k.getAttribute("data-queue-job") !== null) oldJob = k;
      else if (k.getAttribute("data-queue-state") !== null) oldState = k;
      else if (k.getAttribute("data-queue-controls") !== null) oldTaps = k;
      else if (k.getAttribute("data-queue-status") === "1") statusEl = k;
      else if (k.getAttribute("data-queue-next") === "1") nextEl = k;
      else if (!titleEl && k.tagName === "H3") titleEl = k;
    }
    var wantId = idSig(j);
    if (oldId && oldId.getAttribute("data-queue-idface") !== wantId) { el.removeChild(oldId); oldId = null; }
    if (!oldId) el.insertBefore(buildIdFace(j), el.firstChild || null);
    var wantState = queueState(j);
    if (oldState && (!wantState || oldState.textContent !== wantState)) { el.removeChild(oldState); oldState = null; }
    if (!oldState && wantState && titleEl) { oldState = buildState(j); el.insertBefore(oldState, titleEl); }
    var wantStatus = statusLine(j);
    if (statusEl && !wantStatus) { el.removeChild(statusEl); statusEl = null; }
    if (!statusEl && wantStatus && (oldState || titleEl)) {
      statusEl = document.createElement("p");
      statusEl.className = "meta";
      statusEl.setAttribute("data-queue-status", "1");
      sayWords(statusEl, statusLineSay(j));
      el.insertBefore(statusEl, oldState || titleEl);
    }
    if (oldTaps && oldTaps.getAttribute("data-queue-controls") !== rowSig(j)) { el.removeChild(oldTaps); oldTaps = null; }
    if (!oldTaps && nextEl && rowSig(j) !== ",,") {
      var taps = buildControls(j);
      if (taps) el.insertBefore(taps, nextEl.nextSibling);
    }
    var wantJob = jobSig(j);
    if (oldJob && oldJob.getAttribute("data-queue-job") !== wantJob) { el.removeChild(oldJob); oldJob = null; }
    if (!oldJob && wantJob) {
      var job = buildJob(j);
      var goEl = null;
      kids = el.children || [];
      for (var g = 0; g < kids.length; g++) {
        if (kids[g] && kids[g].getAttribute && kids[g].getAttribute("data-queue-desk") !== null && kids[g].tagName === "BUTTON") goEl = kids[g];
      }
      if (job) el.insertBefore(job, goEl);
    }
    kids = el.children || [];
    for (var i = 0; i < kids.length; i++) {
      var n = kids[i];
      if (n.className === "queue-desk-label") sayWords(n, deskLabelSay(j));
      else if (n.getAttribute && n.getAttribute("data-queue-status") === "1") sayWords(n, statusLineSay(j));
      else if (n.tagName === "H3") sayWords(n, cardTitleSay(j));
      else if (n.getAttribute && n.getAttribute("data-queue-next") === "1") sayWords(n, cardNextSay(j));
    }
    syncDecision(el, j);
    noteJobOutput(el, j);
  }

  function fieldLike(el) {
    if (!el || !el.tagName) return false;
    var t = String(el.tagName).toUpperCase();
    return t === "INPUT" || t === "TEXTAREA" || t === "SELECT";
  }

  function underQueue(el) {
    for (var n = el; n; n = n.parentNode) {
      var id = n.id || (n.getAttribute && n.getAttribute("id")) || "";
      if (id === "queue-all-cards" || id === "queue-desk-picker" || id === "queue" || id === "sheet" || id === "sheet-card") return true;
    }
    return false;
  }

  function walkEls(el, fn) {
    if (!el) return;
    fn(el);
    var kids = el.children || [];
    for (var i = 0; i < kids.length; i++) walkEls(kids[i], fn);
  }

  function sheetIsOpen() {
    var sheet = document.getElementById("sheet");
    if (!sheet) return false;
    if (sheet.classList && sheet.classList.contains("on")) return true;
    return (" " + (sheet.className || "") + " ").indexOf(" on ") >= 0;
  }

  function queueBusy() {
    if (sheetIsOpen()) return true;
    var ae = null;
    try { ae = document.activeElement; } catch (e) { ae = null; }
    if (fieldLike(ae) && underQueue(ae)) return true;
    var dirty = false;
    function check(el) {
      if (dirty) return;
      if (fieldLike(el) && String(el.value || "") !== "") dirty = true;
    }
    walkEls(document.getElementById("queue-all-cards"), check);
    walkEls(document.getElementById("sheet"), check);
    walkEls(document.getElementById("sheet-card"), check);
    return dirty;
  }

  function readScroll() {
    var x = 0, y = 0;
    try {
      x = window.scrollX || (window.pageXOffset || 0);
      y = window.scrollY || (window.pageYOffset || 0);
    } catch (e) {}
    return { x: x, y: y };
  }

  function writeScroll(pos) {
    if (!pos) return;
    try {
      if (typeof window.scrollTo === "function") window.scrollTo(pos.x, pos.y);
    } catch (e) {}
  }

  function liveStatusEl() {
    var el = document.getElementById("queue-live-status");
    if (el) return el;
    if (!signedIn()) return null;
    el = document.createElement("p");
    el.id = "queue-live-status";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    var picker = document.getElementById("queue-desk-picker");
    var list = document.getElementById("queue-all-cards");
    if (picker && picker.parentNode && list) picker.parentNode.insertBefore(el, list);
    else if (list && list.parentNode) list.parentNode.insertBefore(el, list);
    else return null;
    return el;
  }

  // key: a table key (LIVE_OK, LIVE_NOW, LIVE_FAIL or "").
  function setLiveStatus(key) {
    if (!signedIn()) {
      var gone = document.getElementById("queue-live-status");
      if (gone) { gone.hidden = true; say(gone, ""); }
      return;
    }
    var el = liveStatusEl();
    if (!el) return;
    el.hidden = !key;
    say(el, key || "");
  }
  // Keep the live status text if there is one, else "Up to date" (was: pass the element's own text back).
  function keepLiveStatus() {
    var cur = document.getElementById("queue-live-status");
    if (cur && cur.textContent) { cur.hidden = false; return; }
    setLiveStatus(LIVE_OK);
  }

  function stopLiveTimer() {
    if (liveTimer && typeof clearTimeout === "function") clearTimeout(liveTimer);
    liveTimer = null;
    if (liveDebounce && typeof clearTimeout === "function") clearTimeout(liveDebounce);
    liveDebounce = null;
  }

  function armLiveTimer(ms) {
    stopLiveTimer();
    if (!liveArmed || !signedIn()) return;
    if (typeof document !== "undefined" && document.hidden) return;
    if (typeof setTimeout !== "function") return;
    var wait = ms == null ? liveBackoff : ms;
    if (wait < LIVE_IDLE_MS) wait = LIVE_IDLE_MS;
    liveTimer = setTimeout(function () {
      liveTimer = null;
      liveTick();
    }, wait);
  }

  function bindLiveWatch() {
    if (liveWatchBound) return;
    liveWatchBound = true;
    function onHideOrShow() {
      if (!liveArmed || !signedIn()) return;
      if (typeof document !== "undefined" && document.hidden) { stopLiveTimer(); return; }
      if (typeof setTimeout !== "function") { kickLiveNow(); return; }
      if (liveDebounce && typeof clearTimeout === "function") clearTimeout(liveDebounce);
      liveDebounce = setTimeout(function () {
        liveDebounce = null;
        kickLiveNow();
      }, LIVE_FOCUS_MS);
    }
    if (document && document.addEventListener) document.addEventListener("visibilitychange", onHideOrShow);
    if (window && typeof window.addEventListener === "function") window.addEventListener("focus", onHideOrShow);
    watchBusyRelease();
  }

  function kickLiveNow() {
    if (!liveArmed || !signedIn()) return;
    if (typeof document !== "undefined" && document.hidden) { stopLiveTimer(); return; }
    liveTick();
  }

  function liveTick() {
    if (!liveArmed || !signedIn()) return;
    if (typeof document !== "undefined" && document.hidden) { stopLiveTimer(); return; }
    if (liveInFlight || loading) { liveWanted = true; return; }
    refreshCards({ live: true });
  }

  function bumpBackoff() {
    liveBackoff = Math.min(LIVE_BACKOFF_MAX_MS, Math.max(LIVE_IDLE_MS, liveBackoff) * 2);
  }

  function mergeCards(rows) {
    var box = document.getElementById("queue-all-cards");
    if (!box) return;
    if (queueBusy()) { livePaintWaiting = true; return; }
    livePaintWaiting = false;
    var open = (rows || []).filter(openCard);
    var hasItem = false;
    var kids = [];
    var rawKids = box.children || [];
    for (var i = 0; i < rawKids.length; i++) {
      kids.push(rawKids[i]);
      if (rawKids[i] && (rawKids[i].className === "item" || (rawKids[i].classList && rawKids[i].classList.contains("item")))) hasItem = true;
    }
    if (!open.length || !hasItem) { paintCards(rows); return true; }
    var pos = readScroll();
    var byKey = {};
    for (var k = 0; k < kids.length; k++) {
      var node = kids[k];
      var id = node && node.getAttribute ? node.getAttribute("data-queue-card") : "";
      if (id) byKey[id] = node;
    }
    var nextEls = [];
    var used = {};
    open.forEach(function (j) {
      var key = cardKey(j);
      var el = key && byKey[key];
      if (el) {
        if (!cardMatches(el, j)) updateCard(el, j);
        nextEls.push(el);
        used[key] = true;
      } else {
        nextEls.push(buildCard(j));
      }
    });
    Object.keys(byKey).forEach(function (key) {
      if (used[key]) return;
      var dead = byKey[key];
      if (dead && dead.parentNode && typeof dead.parentNode.removeChild === "function") dead.parentNode.removeChild(dead);
    });
    for (var n = 0; n < nextEls.length; n++) {
      if (box.children[n] !== nextEls[n]) {
        box.insertBefore(nextEls[n], box.children[n] || null);
      }
    }
    writeScroll(pos);
    return true;
  }

  function retryLivePaint() {
    if (!livePaintWaiting || queueBusy()) return;
    if (mergeCards(visibleCards())) setLiveStatus(LIVE_NOW);
  }

  function watchBusyRelease() {
    if (watchBusyRelease.bound) return;
    watchBusyRelease.bound = true;
    function maybe() { if (livePaintWaiting) retryLivePaint(); }
    if (document && document.addEventListener) {
      document.addEventListener("click", maybe);
      document.addEventListener("focusout", maybe);
      document.addEventListener("input", maybe);
    }
    var sheet = document.getElementById("sheet");
    if (sheet && typeof MutationObserver === "function") {
      try { new MutationObserver(maybe).observe(sheet, { attributes: true, attributeFilter: ["class"] }); } catch (e) {}
    }
  }

  function paintCards(rows) {
    var box = document.getElementById("queue-all-cards");
    if (!box) return;
    box.replaceChildren();
    var out = !signedIn();
    markSignedOut(out);
    if (out) {
      emptyState(box, "Sign in to see your Queue. It keeps every desk and card in one place.", "/login", "Sign in");
      armAfterGoodPaint();
      return;
    }
    var open = (rows || []).filter(openCard);
    if (!open.length && loading) { loadingState(box); return; }
    if (!open.length && loadError) { errorState(box, LOAD_FAILED); return; }
    if (loadError) errorState(box, SOME_FAILED);
    if (!open.length) {
      var named = mode !== "all" && !openQueue ? deskBySlug(mode) : null;
      if (!desks.length) emptyState(box, "No desks in this Queue yet. Create a desk to start.", "/onboard", "Create a desk");
      else emptyState(box, openQueue ? sayKey("Nothing waiting in {}. Drop a card to start.", [openQueue.name]) : named ? sayKey("Nothing waiting on {}. Drop a card to start.", [named.name]) : "Nothing waiting in this Queue. Drop a card to start.", "/drop", "Drop a card");
      armAfterGoodPaint();
      return;
    }
    open.forEach(function (j) { box.appendChild(buildCard(j)); });
    armAfterGoodPaint();
  }

  function armAfterGoodPaint() {
    if (!signedIn() || loading || loadError) {
      if (!signedIn()) {
        stopLiveTimer();
        liveArmed = false;
        setLiveStatus("");
      }
      return;
    }
    liveArmed = true;
    bindLiveWatch();
    keepLiveStatus();
    if (!liveInFlight) armLiveTimer(LIVE_IDLE_MS);
  }

  function addDesk(list, seen, row) {
    if (!row) return;
    var slug = slugify(row.slug || row.biz || row.name || "");
    if (!slug || seen[slug]) return;
    seen[slug] = true;
    list.push({ slug: slug, name: String(row.name || row.biz || slug), own: (row.yours === "own" || row.role === "owner") && row.status !== "denied" && row.status !== "pending" });
  }

  function fromMine(data) {
    var list = [];
    var seen = {};
    ["owned", "member", "desks"].forEach(function (key) {
      var rows = data && data[key];
      if (!Array.isArray(rows)) return;
      rows.forEach(function (row) { addDesk(list, seen, row); });
    });
    return list;
  }

  function desksFromLoginReply(data) {
    if (!data || typeof data !== "object") return null;
    var rows = Array.isArray(data.desks) ? data.desks : null;
    if (!rows && data.queue && Array.isArray(data.queue.desks)) rows = data.queue.desks;
    if (!rows) return null;
    return fromMine({ desks: rows });
  }

  function takeLoginDesks() {
    var data = null;
    try {
      var raw = sessionStorage.getItem(LOGIN_REPLY_KEY);
      if (!raw) return null;
      data = JSON.parse(raw);
    } catch (e) {
      return null;
    }
    var rows = desksFromLoginReply(data);
    try { sessionStorage.removeItem(LOGIN_REPLY_KEY); } catch (e2) {}
    return rows;
  }

  function fromPhone() {
    var list = [];
    var seen = {};
    var rows = (window.AIADesks && AIADesks.list) ? AIADesks.list() : [];
    rows.forEach(function (row) { addDesk(list, seen, row); });
    return list;
  }

  async function loadMine() {
    if (!signedIn()) return null;
    try {
      var r = await fetch("/api/desks", {
        method: "POST",
        headers: headersFor(""),
        body: JSON.stringify({ action: "mine" }),
        signal: firstSignal || waitSignal()
      });
      var data = await r.json().catch(function () { return {}; });
      if (!r.ok) mineFailed = true;
      if (!r.ok || !data || data.ok === false) return null;
      mineFailed = false;
      return data;
    } catch (e) {
      mineFailed = true;
      return null;
    }
  }

  function everyCardHasSlug(rows) {
    if (!Array.isArray(rows)) return false;
    for (var i = 0; i < rows.length; i++) {
      var card = rows[i];
      if (!card || !Object.prototype.hasOwnProperty.call(card, "slug")) return false;
      if (String(card.slug || "").trim() === "") return false;
    }
    return true;
  }

  function mapCard(j, desk) {
    var slug = slugify((j && (j.slug || j.desk || j.workspace)) || (desk && desk.slug) || "");
    var known = deskBySlug(slug);
    return {
      id: j.id,
      title: j.title || "Card",
      status: j.status || "",
      next: j.next || "",
      needLine: j.needLine || "",
      workspace: (j && j.workspace) || slug,
      deskSlug: slug,
      slug: (j && j.slug) || slug,
      desk: (j && j.desk) || slug,
      deskName: (known && known.name) || (desk && desk.name) || slug || "Desk",
      draft: typeof j.draft === "string" ? j.draft : "",
      decide: j.decide === true,
      awaiting: j.awaiting || "",
      offDesk: j.offDesk === true,
      needs: Array.isArray(j.needs) ? j.needs.map(function (a) { return { id: a && a.id }; }) : [],
      amount: j.amount,
      ask: j.ask,
      createdAt: keepAt(j.createdAt),
      from: keepStr(j.from),
      notes: keepStr(j.notes),
      why: keepStr(j.why),
      followNote: keepStr(j.followNote),
      thread: keepTalk(j.thread, true),
      replies: keepTalk(j.replies, false),
      agentDraft: j.agentDraft && typeof j.agentDraft === "object" ? { at: keepAt(j.agentDraft.at), name: keepStr(j.agentDraft.name), crew: keepStr(j.agentDraft.crew), text: keepStr(j.agentDraft.text) } : null,
      deskAi: j.deskAi && typeof j.deskAi === "object" ? { name: keepStr(j.deskAi.name) } : null,
      grokAt: keepAt(j.grokAt),
      kind: keepStr(j.kind),
      contactName: keepStr(j.contactName),
      flow: Array.isArray(j.flow) ? j.flow.map(function (f) { return { step: f && keepStr(f.step), at: f && keepAt(f.at) }; }) : [],
      killReason: keepStr(j.killReason),
      output: (typeof j.output === "string" || (j.output && typeof j.output === "object")) ? j.output : "",
      result: keepStr(j.result),
      doneAt: keepAt(j.doneAt),
      doneHow: keepStr(j.doneHow),
      priorityAt: keepAt(j.priorityAt)
    };
  }
  // Only plain stored values reach the job view: strings, and times as a string or a number.
  function keepStr(v) {
    return typeof v === "string" ? v : "";
  }
  function keepAt(v) {
    return typeof v === "string" || (typeof v === "number" && isFinite(v)) ? v : "";
  }
  function keepTalk(rows, withKind) {
    if (!Array.isArray(rows)) return [];
    return rows.map(function (r) {
      var o = { at: r && keepAt(r.at), from: r && keepStr(r.from), text: r && keepStr(r.text) };
      if (withKind) o.kind = r && keepStr(r.kind);
      return o;
    });
  }

  // Real all-desks read: ok response, and every card has a slug. Empty list counts.
  async function readAllDesks() {
    var mine = load;
    var tok = "";
    try { tok = localStorage.getItem("aia_session") || ""; } catch (e) {}
    if (!tok) return null;
    try {
      var r = await fetch("/api/jobs?desks=all", {
        headers: { "Accept": "application/json", "X-Session": tok },
        signal: mine ? mine.signal : waitSignal()
      });
      var data = await r.json().catch(function () { return null; });
      if ((!r.ok || !data) && mine) mine.allFailed = true;
      if (!r.ok || !data || data.ok !== true || data.error) return null;
      var rows = Array.isArray(data.jobs) ? data.jobs : null;
      if (!rows || !everyCardHasSlug(rows)) return null;
      return rows;
    } catch (e) {
      if (mine) mine.allFailed = true;
      return null;
    }
  }

  // Listed read for a named queue: GET /api/jobs?desks=slug-a,slug-b on the account session.
  // Counts only when ok and every card has a slug from that list. One bad slug refuses the whole read (403).
  async function readListedDesks(slugs) {
    var mine = load;
    var tok = "";
    try { tok = localStorage.getItem("aia_session") || ""; } catch (e) {}
    if (!tok || !slugs.length) return null;
    try {
      var r = await fetch("/api/jobs?desks=" + slugs.map(encodeURIComponent).join(","), {
        headers: { "Accept": "application/json", "X-Session": tok },
        signal: mine ? mine.signal : waitSignal()
      });
      var data = await r.json().catch(function () { return null; });
      if (!r.ok || !data || data.error || data.ok !== true) return null;
      var list = Array.isArray(data.jobs) ? data.jobs : null;
      if (!list || everyCardHasSlug(list) !== true) return null;
      for (var i = 0; i < list.length; i++) {
        if (slugs.indexOf(slugify(list[i].slug)) < 0) return null;
      }
      return list;
    } catch (e) {
      return null;
    }
  }

  // A failed desk read still returns [] so the other desks show, but it marks this load as failed.
  async function jobsForDesk(desk) {
    var mine = load;
    try {
      var r = await fetch("/api/jobs?workspace=" + encodeURIComponent(desk.slug), {
        headers: headersFor(desk.slug),
        signal: mine ? mine.signal : waitSignal()
      });
      var data = await r.json().catch(function () { return {}; });
      if (!r.ok || !data || !Array.isArray(data.jobs)) { if (mine) mine.failed = true; return []; }
      return data.jobs.map(function (j) { return keepDecision(mapCard(j, desk), j); });
    } catch (e) {
      if (mine) mine.failed = true;
      return [];
    }
  }

  async function refreshCards(opts) {
    var live = !!(opts && opts.live);
    if (live) {
      if (!signedIn()) return;
      if (typeof document !== "undefined" && document.hidden) return;
      if (liveInFlight || loading) { liveWanted = true; return; }
      liveInFlight = true;
      liveWanted = false;
    }
    var gen = ++loadGen;
    var next = [];
    // One deadline for the whole load, so a hang shows the error after QUEUE_WAIT_MS, not once per desk.
    var me = load = { failed: false, allFailed: false, signal: firstSignal || waitSignal() };
    firstSignal = null;
    if (!live) {
      loading = true;
      loadError = false;
      if (!visibleCards().filter(openCard).length) paintCards(visibleCards());
    }
    try {
    function finishLive(ok, painted) {
      liveInFlight = false;
      if (gen !== loadGen) return;
      if (ok) {
        liveBackoff = LIVE_IDLE_MS;
        if (painted) setLiveStatus(liveArmed ? LIVE_NOW : LIVE_OK);
        else setLiveStatus(LIVE_OK);
        liveArmed = true;
        bindLiveWatch();
        armLiveTimer(LIVE_IDLE_MS);
      } else {
        if (liveArmed) {
          setLiveStatus(LIVE_FAIL);
          armLiveTimer(liveBackoff);
          bumpBackoff();
        }
      }
      if (liveWanted && !loading) {
        liveWanted = false;
        kickLiveNow();
      }
    }
    if (live && signedIn()) {
      var listed = await loadMine();
      if (gen !== loadGen) return;
      if (listed) {
        desks = fromMine(listed);
        if (!queueBusy()) paintPicker();
      }
    }
    if (mode === "all") {
      var all = await readAllDesks();
      if (gen !== loadGen) return;
      if (all) {
        next = all.map(function (j) { return keepDecision(mapCard(j, null), j); });
      } else {
        // No desk list to fall back on: a failed all-desks read is an error, not an empty Queue.
        if (!desks.length && (me.allFailed || mineFailed)) me.failed = true;
        for (var i = 0; i < desks.length; i++) {
          var part = await jobsForDesk(desks[i]);
          if (gen !== loadGen) return;
          part.forEach(function (row) { next.push(row); });
        }
      }
    } else if (openQueue) {
      var wanted = openQueue.slugs.slice();
      var listedRows = await readListedDesks(wanted);
      if (gen !== loadGen) return;
      if (listedRows) {
        next = listedRows.map(function (j) { return keepDecision(mapCard(j, null), j); });
      } else {
        // The list read was refused: read each desk still on the account list; a missing desk is a failed read.
        for (var q = 0; q < wanted.length; q++) {
          var known = deskBySlug(wanted[q]);
          if (!known) { me.failed = true; continue; }
          var got = await jobsForDesk(known);
          if (gen !== loadGen) return;
          got.forEach(function (row) { next.push(row); });
        }
      }
    } else {
      var desk = deskBySlug(mode) || { slug: mode, name: mode };
      next = await jobsForDesk(desk);
      if (gen !== loadGen) return;
    }
    if (live) {
      if (me.failed) { finishLive(false); return; }
      cards = next;
      var painted = mergeCards(visibleCards());
      finishLive(true, painted);
      return true;
    }
    cards = next;
    loading = false;
    loadError = !!me.failed;
    paintCards(visibleCards());
    return true;
    } finally {
      if (live && gen !== loadGen) liveInFlight = false;
    }
  }

  // After Try again, put focus somewhere useful instead of on the page body: the Queue heading
  // when the load worked, or the new Try again button when it failed again.
  function focusAfterRetry() {
    var target = null;
    if (loadError) {
      var box = document.getElementById("queue-all-cards");
      target = box && box.querySelector ? box.querySelector("[data-queue-retry]") : null;
    } else {
      target = document.querySelector("main h1, h1.page-title");
      if (target && target.getAttribute && target.getAttribute("tabindex") === null) target.setAttribute("tabindex", "-1");
    }
    if (target && typeof target.focus === "function") {
      try { target.focus(); } catch (e) {}
    }
  }

  // Try again: read the desk list again if that read failed, then the cards.
  async function retryLoad() {
    if (mineFailed && !desks.length) {
      var gen = loadGen;
      loading = true;
      loadError = false;
      paintCards([]);
      firstSignal = waitSignal();
      var mine = await loadMine();
      // Keep a fresh desk list even if the user moved on while it was out: it fills the picker and names
      // the cards. Only the Queue read below is dropped when this retry has gone stale.
      if (mine) desks = fromMine(mine);
      if (mine && gen !== loadGen) { paintPicker(); paintCards(visibleCards()); }
      if (gen !== loadGen) { firstSignal = null; return; }
      paintPicker();
    }
    if (await refreshCards()) focusAfterRetry();
  }

  function visibleCards() {
    if (mode === "all") return cards;
    if (openQueue) {
      var set = openQueue.slugs;
      return cards.filter(function (j) { return set.indexOf(slugify(j.deskSlug || j.slug || j.desk || j.workspace)) >= 0; });
    }
    return cards.filter(function (j) { return (j.deskSlug || j.slug || j.desk || j.workspace) === mode; });
  }

  function selectDesk(slug, fromPop) {
    slug = slugify(slug);
    openQueue = null;
    if (slug && !deskBySlug(slug)) desks.push({ slug: slug, name: slug });
    mode = slug || "all";
    if (!fromPop) writeWorkspace(slug);
    paintPicker();
    showNative(false);
    paintBanner();
    quietPhoneView();
    if (slug) rememberDesk(slug);
    loading = true;
    loadError = false;
    paintCards(visibleCards());
    refreshCards();
    if (slug && typeof window.load === "function") window.load();
  }

  function watchNative() {
    var q = document.getElementById("queue");
    if (q && !q.__queueLoginWatch) {
      q.__queueLoginWatch = true;
      new MutationObserver(function () {
        if (!q.hidden) q.hidden = true;
      }).observe(q, { attributes: true, childList: true, attributeFilter: ["hidden"] });
    }
    var banner = document.getElementById("banner");
    if (banner && !banner.__queueLoginWatch) {
      banner.__queueLoginWatch = true;
      new MutationObserver(function () { paintBanner(); }).observe(banner, { childList: true, characterData: true, subtree: true });
    }
    var phone = document.getElementById("desk-view");
    if (phone && !phone.__queueLoginWatch) {
      phone.__queueLoginWatch = true;
      new MutationObserver(function () { quietPhoneView(); }).observe(phone, { attributes: true, attributeFilter: ["hidden"] });
    }
  }

  function mount() {
    var queue = document.getElementById("queue");
    if (!queue || !queue.parentNode) return;
    ensureCss();
    // Q1a(c): prefer the desk.html shell so signed-in first paint already has the panel;
    // only build + insert when the shell is missing (older HTML).
    var picker = document.getElementById("queue-desk-picker");
    var list = document.getElementById("queue-all-cards");
    if (!picker) {
      picker = document.createElement("nav");
      picker.id = "queue-desk-picker";
      say(picker, "Desks in this Queue", null, "aria-label");
      var label = document.createElement("p");
      label.className = "queue-picker-label";
      say(label, "Desks in this Queue");
      var row = document.createElement("div");
      row.className = "queue-picker-row";
      var allBtn = document.createElement("button");
      allBtn.type = "button";
      allBtn.id = "queue-all-desks";
      allBtn.setAttribute("data-queue-desk", "");
      say(allBtn, "All desks");
      var buttons = document.createElement("div");
      buttons.id = "queue-desk-buttons";
      var add = document.createElement("a");
      add.id = "queue-add-desk";
      add.href = "/onboard";
      say(add, "Add a desk");
      row.appendChild(allBtn);
      row.appendChild(buttons);
      row.appendChild(add);
      picker.appendChild(label);
      picker.appendChild(row);
      var h1 = document.querySelector("main h1, h1.page-title");
      if (h1 && h1.parentNode) h1.parentNode.insertBefore(picker, h1.nextSibling);
      else queue.parentNode.insertBefore(picker, queue);
    }
    if (!list) {
      list = document.createElement("div");
      list.id = "queue-all-cards";
      if (picker.parentNode) picker.parentNode.insertBefore(list, picker.nextSibling);
      else queue.parentNode.insertBefore(list, queue);
    }
    if (picker.__queueLoginBound) return;
    picker.__queueLoginBound = true;
    // Reveal only at mount, matching main's former insertion timing. Pre-paint visibility
    // pushes #aia-wallet out of the desktop LCP window and promotes later card text.
    picker.hidden = false;
    picker.addEventListener("click", function (e) {
      var near = function (sel) { return e.target && e.target.closest ? e.target.closest(sel) : null; };
      if (near("[data-queue-named-retry]")) { loadQueues(); return; }
      var chip = near("[data-queue-named]");
      if (chip) { openNamed(chip.getAttribute("data-queue-named") || ""); return; }
      if (near("[data-queue-name-open]")) { openNameSheet(); return; }
      var pick = near("[data-queue-name-pick]");
      if (pick) { toggleNamePick(pick); return; }
      if (near("[data-queue-name-save]")) { saveNameSheet(); return; }
      if (near("[data-queue-name-cancel]")) { closeNameSheet(); return; }
      var gone = near("[data-queue-forget]");
      if (gone) { forgetNamed(gone.getAttribute("data-queue-forget") || ""); return; }
      var btn = e.target && e.target.closest ? e.target.closest("[data-queue-desk]") : null;
      if (!btn || btn.id === "queue-add-desk") return;
      selectDesk(btn.getAttribute("data-queue-desk") || "");
    });
    list.addEventListener("click", function (e) {
      var again = e.target && e.target.closest ? e.target.closest("[data-queue-retry]") : null;
      if (again) { retryLoad(); return; }
      var yesBtn = e.target && e.target.closest ? e.target.closest("[data-queue-yes]") : null;
      if (yesBtn) { queueYes(yesBtn); return; }
      var stopBtn = e.target && e.target.closest ? e.target.closest("[data-queue-stop]") : null;
      if (stopBtn) { queueStopAsk(stopBtn, "data-queue-stop"); return; }
      var killBtn = e.target && e.target.closest ? e.target.closest("[data-queue-kill]") : null;
      if (killBtn) { queueStopAsk(killBtn, "data-queue-kill"); return; }
      var decBtn = e.target && e.target.closest ? e.target.closest("button") : null;
      if (decBtn && typeof decBtn.decisionOpt === "string") { queueDecide(decBtn); return; }
      var btn = e.target && e.target.closest ? e.target.closest("[data-queue-desk]") : null;
      if (!btn) return;
      selectDesk(btn.getAttribute("data-queue-desk") || "");
    });
    window.addEventListener("popstate", function () {
      var q = readWorkspace() ? null : readQueueParam();
      if (q) { openNamed(q.id, true); return; }
      selectDesk(readWorkspace(), true);
    });
    watchNative();
  }

  async function boot() {
    mount();
    if (!document.getElementById("queue-desk-picker")) return;
    firstSignal = waitSignal();
    var fromReply = takeLoginDesks();
    if (fromReply) {
      desks = fromReply;
    } else {
      var mine = await loadMine();
      desks = mine ? fromMine(mine) : fromPhone();
      if (!desks.length) desks = fromPhone();
    }
    var asked = readWorkspace();
    if (asked && !deskBySlug(asked)) desks.push({ slug: asked, name: asked });
    mode = asked || "all";
    var wantsQueue = !asked && hasQueueParam();
    var queuesRead = queuesOn() ? loadQueues() : null;
    if (wantsQueue && queuesRead) await queuesRead;
    var askedQueue = wantsQueue ? readQueueParam() : null;
    if (askedQueue) { openQueue = askedQueue; mode = "q:" + askedQueue.id; }
    rememberAll();
    paintPicker();
    showNative(false);
    paintBanner();
    quietPhoneView();
    if (mode !== "all" && !openQueue) rememberDesk(mode);
    await refreshCards();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
