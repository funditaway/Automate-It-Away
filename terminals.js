/* Terminals: people and projects have desks for tasks and jobs.
   Reads aia_session. Does not write storage. Does not send reply or collect.
   A killed job never gets Yes, Stop, or Kill from here. */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.AIATerminals = api;
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { api.mount(document); });
    else api.mount(document);
  }
})(typeof window !== "undefined" ? window : globalThis, function () {
  var LOAD = "Couldn't load terminals. Try again.";
  var SAVE = "Couldn't save. Try again.";
  var FORGET = "Couldn't forget. Try again.";
  var DESK_LOAD = "Couldn't load this desk. Try again.";
  var NOTHING = "Nothing changed.";
  var STAYS = "A stopped job stays stopped.";

  function sessionToken() {
    try { return localStorage.getItem("aia_session") || ""; } catch (e) { return ""; }
  }

  function workState(job) {
    if (!job || typeof job !== "object") return "";
    var st = typeof job.status === "string" ? job.status : "";
    if (st === "killed") return "Stopped";
    if (st === "shipped") return "Sent";
    if (st === "out") return "Running";
    var open = st === "waiting" || st === "held" || st === "exception";
    if (!open) return "";
    if (job.awaiting === "writeback" || job.offDesk === true) return "Running";
    if ((st === "waiting" || st === "held") && job.decide === true) return "Needs you";
    if (typeof job.draft === "string" && job.draft.trim()) return "Drafted";
    return "Open";
  }

  function controlsFor(job, own) {
    var none = { yes: false, stop: false, kill: false };
    if (!job || typeof job !== "object") return none;
    if (job.status === "killed" || job.status === "shipped") return none;
    var state = workState(job);
    if (state === "Running") return { yes: false, stop: !!own, kill: false };
    if (state !== "Needs you") return none;
    var needs = Array.isArray(job.needs) ? job.needs : [];
    function has(id) {
      for (var i = 0; i < needs.length; i++) if (needs[i] && needs[i].id === id) return true;
      return false;
    }
    return {
      yes: has("yes"),
      stop: !!own && has("stop"),
      kill: !!own && has("kill")
    };
  }

  function safeId(id) {
    return String(id == null ? "" : id).replace(/[^a-zA-Z0-9_-]/g, "");
  }

  // First tap on Stop or Kill only asks. The second tap is the only kill post.
  // Yes is ship with confirm false. Nothing else is ever returned.
  function tapBody(job, which, confirmed) {
    if (!job || job.status === "killed" || job.status === "shipped") return null;
    var c = controlsFor(job, true);
    var id = safeId(job.id);
    if (!id) return null;
    if (which === "yes") {
      if (!c.yes) return null;
      var amt = Number(job.amount || job.ask || 0);
      return { action: "ship", id: id, confirm: false, amount: Number.isFinite(amt) ? amt : 0 };
    }
    if (which !== "stop" && which !== "kill") return null;
    if (which === "stop" && !c.stop) return null;
    if (which === "kill" && !c.kill) return null;
    if (!confirmed) return { ask: true };
    return { action: "kill", id: id, confirm: true };
  }

  function allowedPost(body) {
    if (!body || body.ask) return false;
    if (body.action === "ship" && body.confirm === false && body.id) return true;
    if (body.action === "kill" && body.confirm === true && body.id) return true;
    return false;
  }

  function splitWork(jobs) {
    var tasks = [];
    var rest = [];
    (jobs || []).forEach(function (job) {
      if (!job || typeof job !== "object") return;
      if (job.kind === "task") tasks.push(job);
      else rest.push(job);
    });
    return { tasks: tasks, jobs: rest };
  }

  function mount(doc) {
    if (!doc || !doc.getElementById) return;
    var banner = doc.getElementById("banner");
    var tryAgain = doc.getElementById("try-again");
    var signedOut = doc.getElementById("signed-out");
    var home = doc.getElementById("home");
    var one = doc.getElementById("one");
    var deskView = doc.getElementById("desk");
    var list = doc.getElementById("terminal-list");
    var data = { terminals: [], desks: [], queues: [] };
    var openId = "";
    var openDesk = null;
    var pendingTap = null;
    var pendingForget = null;

    function say(text) {
      if (!banner) return;
      banner.hidden = !text;
      banner.textContent = text || "";
    }

    function show(which) {
      if (signedOut) signedOut.hidden = which !== "out";
      if (home) home.hidden = which !== "home";
      if (one) one.hidden = which !== "one";
      if (deskView) deskView.hidden = which !== "desk";
    }

    function headers(desk) {
      var h = { Accept: "application/json", "Content-Type": "application/json" };
      var tok = sessionToken();
      if (tok) h["X-Session"] = tok;
      if (desk) h["X-Workspace"] = desk;
      return h;
    }

    async function api(method, body) {
      var res = await fetch("/api/auth?via=terminals", {
        method: method,
        credentials: "same-origin",
        headers: headers(""),
        body: method === "GET" ? undefined : JSON.stringify(body || {})
      });
      var json = null;
      try { json = await res.json(); } catch (e) { json = null; }
      return { status: res.status, body: json };
    }

    function button(cls, label, on) {
      var b = doc.createElement("button");
      b.type = "button";
      b.className = cls;
      b.textContent = label;
      b.addEventListener("click", on);
      return b;
    }

    function hideAsks() {
      ["forget-terminal", "forget-desk-ask", "stop-sheet"].forEach(function (id) {
        var el = doc.getElementById(id);
        if (el) el.hidden = true;
      });
      pendingTap = null;
      pendingForget = null;
    }

    function terminalById(id) {
      var rows = data.terminals || [];
      for (var i = 0; i < rows.length; i++) if (rows[i] && rows[i].id === id) return rows[i];
      return null;
    }

    function fillSelect(select, rows, labelOf, valueOf) {
      if (!select) return;
      while (select.firstChild) select.removeChild(select.firstChild);
      rows.forEach(function (row) {
        var opt = doc.createElement("option");
        opt.value = valueOf(row);
        opt.textContent = labelOf(row);
        select.appendChild(opt);
      });
    }

    function renderLinks(box, rows, side) {
      if (!box) return;
      while (box.firstChild) box.removeChild(box.firstChild);
      (rows || []).forEach(function (link) {
        var card = doc.createElement("article");
        card.className = "card";
        var h = doc.createElement("h2");
        h.textContent = link.name || "";
        card.appendChild(h);
        var row = doc.createElement("div");
        row.className = "row";
        row.appendChild(button("go", "Open", function () { openLink(link, side); }));
        card.appendChild(row);
        box.appendChild(card);
      });
    }

    function renderQueues(term) {
      var box = doc.getElementById("queue-list");
      var empty = doc.getElementById("queues-empty");
      var form = doc.getElementById("add-queue");
      var none = doc.getElementById("no-queues");
      var queues = (term && term.queues) || [];
      if (box) {
        while (box.firstChild) box.removeChild(box.firstChild);
        queues.forEach(function (q) {
          var card = doc.createElement("article");
          card.className = "card";
          var h = doc.createElement("h2");
          h.textContent = q.name || "";
          card.appendChild(h);
          var row = doc.createElement("div");
          row.className = "row";
          var a = doc.createElement("a");
          a.className = "go";
          a.textContent = "Open queue";
          var desks = Array.isArray(q.desks) ? q.desks.filter(function (s) { return typeof s === "string" && s; }) : [];
          a.href = "/desk?desks=" + desks.map(function (s) { return encodeURIComponent(s); }).join(",");
          row.appendChild(a);
          row.appendChild(button("edit", "Forget", function () {
            send({ action: "forget-queue", terminalId: term.id, queueId: q.id }, FORGET);
          }));
          card.appendChild(row);
          box.appendChild(card);
        });
      }
      if (empty) empty.hidden = queues.length !== 0;
      var accountQueues = data.queues || [];
      if (form) form.hidden = !accountQueues.length;
      if (none) none.hidden = !!accountQueues.length;
      fillSelect(doc.getElementById("queue-pick"), accountQueues, function (q) { return q.name || ""; }, function (q) { return q.id || ""; });
    }

    function renderHome() {
      if (!list) return;
      while (list.firstChild) list.removeChild(list.firstChild);
      var rows = data.terminals || [];
      if (!rows.length) {
        var p = doc.createElement("p");
        p.className = "meta";
        p.textContent = "No terminals yet.";
        list.appendChild(p);
        return;
      }
      rows.forEach(function (t) {
        var card = doc.createElement("article");
        card.className = "card";
        var h = doc.createElement("h2");
        h.textContent = t.name || "";
        card.appendChild(h);
        var row = doc.createElement("div");
        row.className = "row";
        row.appendChild(button("go", "Open", function () { showOne(t.id); }));
        row.appendChild(button("edit", "Forget this terminal", function () {
          pendingForget = t.id;
          var box = doc.getElementById("forget-terminal");
          if (box) box.hidden = false;
        }));
        card.appendChild(row);
        list.appendChild(card);
      });
    }

    function showOne(id) {
      hideAsks();
      openId = id;
      var term = terminalById(id);
      if (!term) { show("home"); renderHome(); return; }
      var title = doc.getElementById("one-name");
      if (title) title.textContent = term.name || "";
      renderQueues(term);
      renderLinks(doc.getElementById("human-list"), term.humans, "human");
      renderLinks(doc.getElementById("project-list"), term.projects, "project");
      var desks = data.desks || [];
      ["human", "project"].forEach(function (side) {
        var form = doc.getElementById(side === "human" ? "use-human" : "use-project");
        var select = doc.getElementById(side === "human" ? "human-have" : "project-have");
        if (form) form.hidden = !desks.length;
        fillSelect(select, desks, function (d) { return d.name || ""; }, function (d) { return d.slug || ""; });
      });
      show("one");
    }

    function paintWork(box, jobs, own) {
      if (!box) return;
      while (box.firstChild) box.removeChild(box.firstChild);
      (jobs || []).forEach(function (job) {
        var card = doc.createElement("article");
        card.className = "card";
        var h = doc.createElement("h3");
        h.textContent = job.title || "";
        var st = doc.createElement("p");
        st.className = "meta";
        st.textContent = workState(job) || "Open";
        card.appendChild(h);
        card.appendChild(st);
        var c = controlsFor(job, own);
        if (c.yes || c.stop || c.kill) {
          var row = doc.createElement("div");
          row.className = "row";
          if (c.yes) row.appendChild(button("go", "Yes", function () { runTap(job, "yes"); }));
          if (c.stop) row.appendChild(button("kill", "Stop", function () { runTap(job, "stop"); }));
          if (c.kill) row.appendChild(button("kill", "Kill", function () { runTap(job, "kill"); }));
          card.appendChild(row);
        }
        box.appendChild(card);
      });
    }

    async function openLink(link, side) {
      hideAsks();
      openDesk = { link: link, side: side, slug: link.desk };
      var title = doc.getElementById("desk-name");
      if (title) title.textContent = link.name || "";
      var jump = doc.getElementById("desk-queue");
      if (jump) jump.href = "/desk?workspace=" + encodeURIComponent(link.desk || "");
      show("desk");
      await loadWork();
    }

    async function loadWork() {
      if (!openDesk) return;
      var res;
      try {
        res = await fetch("/api/jobs?workspace=" + encodeURIComponent(openDesk.slug), {
          credentials: "same-origin",
          headers: headers(openDesk.slug)
        });
      } catch (e) {
        say(DESK_LOAD);
        return;
      }
      var json = null;
      try { json = await res.json(); } catch (e2) { json = null; }
      if (!res.ok || !json) { say(DESK_LOAD); return; }
      var you = json.you || {};
      var own = you.role === "owner" || you.kind === "owner";
      var parts = splitWork(json.jobs || []);
      var tasksEmpty = doc.getElementById("tasks-empty");
      var jobsEmpty = doc.getElementById("jobs-empty");
      if (tasksEmpty) tasksEmpty.hidden = parts.tasks.length !== 0;
      if (jobsEmpty) jobsEmpty.hidden = parts.jobs.length !== 0;
      paintWork(doc.getElementById("task-list"), parts.tasks, own);
      paintWork(doc.getElementById("job-list"), parts.jobs, own);
    }

    function runTap(job, which) {
      var body = tapBody(job, which, false);
      if (!body) {
        if (job && job.status === "killed") say(STAYS);
        else say(NOTHING);
        return;
      }
      if (body.ask) {
        pendingTap = { job: job, which: which };
        var line = doc.getElementById("stop-line");
        if (line) line.textContent = job.title || "";
        var sheet = doc.getElementById("stop-sheet");
        if (sheet) sheet.hidden = false;
        return;
      }
      postTap(openDesk && openDesk.slug, body);
    }

    async function postTap(slug, body) {
      if (!allowedPost(body) || !slug) { say(NOTHING); return; }
      var res;
      try {
        res = await fetch("/api/jobs?workspace=" + encodeURIComponent(slug), {
          method: "POST",
          credentials: "same-origin",
          headers: headers(slug),
          body: JSON.stringify(body)
        });
      } catch (e) {
        say(NOTHING);
        return;
      }
      if (!res.ok) { say(NOTHING); return; }
      say("");
      await loadWork();
    }

    async function send(body, failLine) {
      var res;
      try { res = await api("POST", body); } catch (e) { say(failLine); return null; }
      if (!res.body || res.body.ok !== true) {
        say((res.body && res.body.error) || failLine);
        return null;
      }
      data = res.body;
      say("");
      return res.body;
    }

    async function load() {
      if (tryAgain) tryAgain.hidden = true;
      if (!sessionToken()) { show("out"); return; }
      var res;
      try { res = await api("GET"); } catch (e) { say(LOAD); if (tryAgain) tryAgain.hidden = false; show("home"); return; }
      if (!res.body || res.body.ok !== true) {
        say((res.body && res.body.error) || LOAD);
        if (tryAgain) tryAgain.hidden = false;
        if (res.status === 403) show("out");
        else show("home");
        return;
      }
      data = res.body;
      if (openDesk) { show("desk"); await loadWork(); return; }
      if (openId && terminalById(openId)) showOne(openId);
      else { show("home"); renderHome(); }
    }

    var newForm = doc.getElementById("new-terminal");
    if (newForm) newForm.addEventListener("submit", async function (ev) {
      ev.preventDefault();
      var input = doc.getElementById("terminal-name");
      var name = input ? String(input.value || "") : "";
      var saved = await send({ action: "save", name: name }, SAVE);
      if (!saved) return;
      if (input) input.value = "";
      var rows = saved.terminals || [];
      var last = rows[rows.length - 1];
      if (last) showOne(last.id);
      else { show("home"); renderHome(); }
    });

    function wireOpen(formId, nameId, pinId) {
      var form = doc.getElementById(formId);
      if (!form) return;
      form.addEventListener("submit", async function (ev) {
        ev.preventDefault();
        var nameEl = doc.getElementById(nameId);
        var pinEl = doc.getElementById(pinId);
        var side = form.getAttribute("data-side");
        var saved = await send({
          action: "open-desk",
          terminalId: openId,
          side: side,
          name: nameEl ? nameEl.value : "",
          pin: pinEl ? pinEl.value : ""
        }, SAVE);
        if (!saved) return;
        if (nameEl) nameEl.value = "";
        if (pinEl) pinEl.value = "";
        var term = terminalById(openId);
        var links = term ? (side === "project" ? term.projects : term.humans) : [];
        var link = links.length ? links[links.length - 1] : null;
        if (link) openLink(link, side);
        else showOne(openId);
      });
    }
    wireOpen("open-human", "human-name", "human-pin");
    wireOpen("open-project", "project-name", "project-pin");

    function wireUse(formId, selectId) {
      var form = doc.getElementById(formId);
      if (!form) return;
      form.addEventListener("submit", async function (ev) {
        ev.preventDefault();
        var select = doc.getElementById(selectId);
        var side = form.getAttribute("data-side");
        var saved = await send({
          action: "add-desk",
          terminalId: openId,
          side: side,
          desk: select ? select.value : ""
        }, SAVE);
        if (!saved) return;
        var term = terminalById(openId);
        var links = term ? (side === "project" ? term.projects : term.humans) : [];
        var want = select ? select.value : "";
        var link = null;
        for (var i = 0; i < links.length; i++) if (links[i] && links[i].desk === want) link = links[i];
        if (link) openLink(link, side);
        else showOne(openId);
      });
    }
    wireUse("use-human", "human-have");
    wireUse("use-project", "project-have");

    var addQueue = doc.getElementById("add-queue");
    if (addQueue) addQueue.addEventListener("submit", async function (ev) {
      ev.preventDefault();
      var select = doc.getElementById("queue-pick");
      var saved = await send({
        action: "add-queue",
        terminalId: openId,
        queueId: select ? select.value : ""
      }, SAVE);
      if (saved) showOne(openId);
    });

    var addTask = doc.getElementById("add-task");
    if (addTask) addTask.addEventListener("submit", async function (ev) {
      ev.preventDefault();
      if (!openDesk) return;
      var input = doc.getElementById("task-title");
      var title = input ? String(input.value || "").trim() : "";
      if (!title) { say("Give this a name."); return; }
      var res;
      try {
        res = await fetch("/api/jobs?workspace=" + encodeURIComponent(openDesk.slug), {
          method: "POST",
          credentials: "same-origin",
          headers: headers(openDesk.slug),
          body: JSON.stringify({ action: "capture", title: title, kind: "task" })
        });
      } catch (e) { say(SAVE); return; }
      if (!res.ok) { say(SAVE); return; }
      if (input) input.value = "";
      say("");
      await loadWork();
    });

    var back = doc.getElementById("back");
    if (back) back.addEventListener("click", function () {
      hideAsks();
      openId = "";
      show("home");
      renderHome();
    });
    var deskBack = doc.getElementById("desk-back");
    if (deskBack) deskBack.addEventListener("click", function () {
      hideAsks();
      openDesk = null;
      if (openId) showOne(openId);
      else { show("home"); renderHome(); }
    });
    var forgetDesk = doc.getElementById("forget-desk");
    if (forgetDesk) forgetDesk.addEventListener("click", function () {
      var box = doc.getElementById("forget-desk-ask");
      if (box) box.hidden = false;
    });
    var forgetDeskYes = doc.getElementById("forget-desk-yes");
    if (forgetDeskYes) forgetDeskYes.addEventListener("click", async function () {
      if (!openDesk) return;
      var saved = await send({
        action: "forget-desk",
        terminalId: openId,
        side: openDesk.side,
        linkId: openDesk.link && openDesk.link.id
      }, FORGET);
      hideAsks();
      openDesk = null;
      if (saved) showOne(openId);
    });
    var forgetDeskKeep = doc.getElementById("forget-desk-keep");
    if (forgetDeskKeep) forgetDeskKeep.addEventListener("click", hideAsks);
    var forgetYes = doc.getElementById("forget-terminal-yes");
    if (forgetYes) forgetYes.addEventListener("click", async function () {
      var id = pendingForget;
      hideAsks();
      if (!id) return;
      var saved = await send({ action: "forget", id: id }, FORGET);
      if (!saved) return;
      openId = "";
      show("home");
      renderHome();
    });
    var forgetKeep = doc.getElementById("forget-terminal-keep");
    if (forgetKeep) forgetKeep.addEventListener("click", hideAsks);
    var stopYes = doc.getElementById("stop-yes");
    if (stopYes) stopYes.addEventListener("click", function () {
      var pending = pendingTap;
      var sheet = doc.getElementById("stop-sheet");
      if (sheet) sheet.hidden = true;
      pendingTap = null;
      if (!pending || !openDesk) return;
      var body = tapBody(pending.job, pending.which, true);
      postTap(openDesk.slug, body);
    });
    var stopKeep = doc.getElementById("stop-keep");
    if (stopKeep) stopKeep.addEventListener("click", function () {
      pendingTap = null;
      var sheet = doc.getElementById("stop-sheet");
      if (sheet) sheet.hidden = true;
    });
    if (tryAgain) tryAgain.addEventListener("click", function () { say(""); load(); });

    load();
  }

  return {
    mount: mount,
    workState: workState,
    controlsFor: controlsFor,
    tapBody: tapBody,
    allowedPost: allowedPost,
    splitWork: splitWork,
    sessionToken: sessionToken,
    LOAD: LOAD,
    SAVE: SAVE,
    FORGET: FORGET,
    DESK_LOAD: DESK_LOAD,
    NOTHING: NOTHING,
    STAYS: STAYS
  };
});
