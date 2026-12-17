/* Owner-only Output on a desk job card.
   Plain text only. The box never holds Yes, Stop, or Kill, and it never
   changes a stopped job back into a live one. No new request. */
(function () {
  if (window.__aiaJobOutputOn) return;
  window.__aiaJobOutputOn = true;

  var LABEL = "Output";
  var WORKING = "Still working.";
  var WAITING = "Waiting.";
  var EMPTY_DONE = "Nothing back yet.";
  var STOPPED = "Stopped.";
  var COPY = "Copy";
  var COPIED = "Copied.";
  var CSS = "" +
    ".job-output{margin:8px 0;padding:8px 10px;border:1px solid var(--line,#d5e0e0);border-radius:10px;background:var(--card,#fff)}" +
    ".job-output-label{font-size:12px;font-weight:800;margin:0 0 4px;color:var(--heading,#0a4f4f)}" +
    ".job-output-note{font-size:14px;margin:0;color:var(--ink,#1a2332)}" +
    ".job-output-text{font:14px/1.45 ui-monospace,Menlo,Consolas,monospace;margin:6px 0 0;white-space:pre-wrap;overflow-wrap:anywhere;max-height:240px;overflow:auto}" +
    ".job-output-copy{display:inline-block;margin-top:8px;min-height:44px;padding:8px 14px;border-radius:999px;font-weight:800;cursor:pointer}";

  var SKIP_KEY = { id: 1, sha: 1, hash: 1, token: 1, pin: 1, secret: 1, password: 1, code: 1, error: 1, errno: 1, stack: 1, statuscode: 1 };

  function ownerHere() {
    try {
      var role = localStorage.getItem("aia_role") || "";
      var kind = localStorage.getItem("aia_kind") || "";
      return role === "owner" || kind === "owner";
    } catch (e) {
      return false;
    }
  }

  function skipKey(key) {
    var k = String(key || "").toLowerCase();
    if (SKIP_KEY[k]) return true;
    if (/secret|token|password/.test(k)) return true;
    return false;
  }

  function flatten(v) {
    if (typeof v === "string") return v;
    if (Array.isArray(v)) {
      var lines = [];
      for (var i = 0; i < v.length; i++) {
        var line = flatten(v[i]);
        if (typeof line === "string" && line.trim()) lines.push(line);
      }
      return lines.join("\n");
    }
    if (v && typeof v === "object") {
      if (typeof v.text === "string" && v.text.trim()) return v.text;
      if (typeof v.body === "string" && v.body.trim()) return v.body;
      if (typeof v.message === "string" && v.message.trim()) return v.message;
      if (typeof v.summary === "string" && v.summary.trim()) return v.summary;
      var keys = Object.keys(v);
      var bits = [];
      for (var k = 0; k < keys.length; k++) {
        if (skipKey(keys[k])) continue;
        var child = v[keys[k]];
        if (typeof child !== "string" || !child.trim()) continue;
        bits.push(child);
      }
      return bits.join("\n");
    }
    return "";
  }

  function lastRec(job) {
    var rows = job && Array.isArray(job.thread) ? job.thread : [];
    for (var i = rows.length - 1; i >= 0; i--) {
      var row = rows[i];
      if (row && row.kind === "rec" && typeof row.text === "string" && row.text.trim()) return row.text;
    }
    return "";
  }

  function textOf(job) {
    if (!job || typeof job !== "object") return "";
    var title = typeof job.title === "string" ? job.title.replace(/\s+/g, " ").trim() : "";
    var ai = job.agentDraft && typeof job.agentDraft === "object" ? job.agentDraft.text : "";
    var list = [job.output, job.result, job.draft, ai, job.followNote, lastRec(job)];
    for (var i = 0; i < list.length; i++) {
      var flat = flatten(list[i]);
      if (typeof flat !== "string") continue;
      if (!flat.trim()) continue;
      if (flat.replace(/\s+/g, " ").trim() === title) continue;
      return flat;
    }
    return "";
  }

  function phaseOf(job) {
    var st = String(job && job.status || "").toLowerCase();
    if (st === "killed" || st === "stopped") return "stopped";
    if (st === "shipped" || st === "done") return "done";
    return "working";
  }

  function runningLike(job) {
    var st = String(job && job.status || "").toLowerCase();
    if (st === "out" || st === "running") return true;
    if (job && (job.awaiting === "writeback" || job.offDesk === true)) return true;
    return false;
  }

  function noteFor(job, phase, text) {
    if (phase === "stopped") return STOPPED;
    if (phase === "done") return text ? "" : EMPTY_DONE;
    return runningLike(job) ? WORKING : WAITING;
  }

  function viewOf(job, owner) {
    if (owner !== true) return null;
    if (!job || typeof job !== "object" || Array.isArray(job)) return null;
    var text = textOf(job);
    var phase = phaseOf(job);
    return { phase: phase, note: noteFor(job, phase, text), text: text, copy: !!text };
  }

  function sigOf(view) {
    return view.phase + "\n" + view.note + "\n" + view.text;
  }

  function walk(el, fn) {
    if (!el) return;
    if (el.tagName) fn(el);
    var kids = el.children || [];
    for (var i = 0; i < kids.length; i++) walk(kids[i], fn);
  }

  function findBox(card) {
    var kids = card && card.children ? card.children : [];
    for (var i = 0; i < kids.length; i++) {
      if (kids[i] && kids[i].getAttribute && kids[i].getAttribute("data-job-output") !== null) return kids[i];
    }
    return null;
  }

  function hasClass(el, name) {
    var c = el && el.className;
    return typeof c === "string" && (" " + c + " ").indexOf(" " + name + " ") >= 0;
  }

  function hideClipped(card) {
    walk(card, function (el) {
      if (el !== card && el.getAttribute && el.getAttribute("data-queue-part") === "output") {
        el.hidden = true;
        if (el.style) el.style.display = "none";
      }
    });
  }

  function place(card, node) {
    var before = null;
    var kids = card.children || [];
    for (var i = 0; i < kids.length; i++) {
      var k = kids[i];
      if (!k) continue;
      if (hasClass(k, "sheet-decide")) before = k;
      if (k.getAttribute && k.getAttribute("data-queue-desk") !== null && String(k.tagName || "").toUpperCase() === "BUTTON") before = k;
    }
    if (before && before.parentNode === card && card.insertBefore) card.insertBefore(node, before);
    else card.appendChild(node);
  }

  function markCopied(button, ok) {
    if (button) button.textContent = ok ? COPIED : COPY;
  }

  function fallbackCopy(text) {
    var body = document && document.body;
    if (!body || !document.createElement || !document.execCommand) return false;
    var area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    if (area.style) area.style.position = "fixed";
    body.appendChild(area);
    var ok = false;
    try {
      if (area.select) area.select();
      ok = !!document.execCommand("copy");
    } catch (e) {
      ok = false;
    }
    if (area.parentNode) area.parentNode.removeChild(area);
    return ok;
  }

  function onCopy(text, button) {
    var nav = window.navigator;
    var clip = nav && nav.clipboard;
    if (clip && typeof clip.writeText === "function") {
      try {
        var pending = clip.writeText(text);
        if (pending && typeof pending.then === "function") {
          pending.then(function () { markCopied(button, true); }, function () { markCopied(button, fallbackCopy(text)); });
          return;
        }
        markCopied(button, true);
        return;
      } catch (e) {}
    }
    markCopied(button, fallbackCopy(text));
  }

  function paint(doc, view) {
    var box = doc.createElement("div");
    box.className = "job-output";
    box.setAttribute("data-job-output", view.phase);
    box.setAttribute("data-job-output-sig", sigOf(view));
    var label = doc.createElement("p");
    label.className = "job-output-label";
    label.textContent = LABEL;
    box.appendChild(label);
    if (view.note) {
      var note = doc.createElement("p");
      note.className = "job-output-note";
      note.textContent = view.note;
      box.appendChild(note);
    }
    if (view.text) {
      var body = doc.createElement("pre");
      body.className = "job-output-text";
      if (body.style) {
        body.style.whiteSpace = "pre-wrap";
        body.style.overflowWrap = "anywhere";
        body.style.maxHeight = "240px";
        body.style.overflow = "auto";
      }
      body.textContent = view.text;
      box.appendChild(body);
    }
    if (view.copy) {
      var button = doc.createElement("button");
      button.type = "button";
      button.className = "job-output-copy";
      button.setAttribute("data-job-output-copy", "1");
      button.textContent = COPY;
      button.addEventListener("click", function (e) {
        if (e && e.preventDefault) e.preventDefault();
        if (e && e.stopPropagation) e.stopPropagation();
        onCopy(view.text, button);
      });
      box.appendChild(button);
    }
    return box;
  }

  function attach(card, job, owner) {
    if (!card || typeof card.appendChild !== "function") return null;
    var old = findBox(card);
    if (owner !== true) {
      if (old && old.parentNode) old.parentNode.removeChild(old);
      return null;
    }
    var view = viewOf(job, true);
    if (!view) {
      if (old && old.parentNode) old.parentNode.removeChild(old);
      return null;
    }
    var sig = sigOf(view);
    if (old && old.getAttribute("data-job-output-sig") === sig) return old;
    var doc = card.ownerDocument || document;
    var node = paint(doc, view);
    hideClipped(card);
    if (old && old.parentNode) old.parentNode.removeChild(old);
    place(card, node);
    return node;
  }

  function ensureCss() {
    if (!document || typeof document.createElement !== "function" || typeof document.getElementById !== "function") return;
    if (document.getElementById("job-output-css")) return;
    var css = document.createElement("style");
    css.id = "job-output-css";
    css.textContent = CSS;
    var head = document.head;
    if (head && head.appendChild) head.appendChild(css);
  }

  var remembered = {};
  var paintSoon = false;
  function remember(job) {
    if (!job || job.id == null) return;
    remembered[String(job.id)] = job;
    if (paintSoon) return;
    paintSoon = true;
    var run = function () {
      paintSoon = false;
      var roots = ["queue", "recent"];
      for (var r = 0; r < roots.length; r++) {
        var root = document.getElementById && document.getElementById(roots[r]);
        if (!root) continue;
        var cards = [];
        walk(root, function (el) {
          if (!el.getAttribute || el.getAttribute("data-job") == null) return;
          var parent = el.parentNode;
          if (parent && (parent.id === "queue" || parent.id === "recent")) cards.push(el);
        });
        for (var i = 0; i < cards.length; i++) {
          var id = cards[i].getAttribute("data-job");
          if (remembered[id]) attach(cards[i], remembered[id], ownerHere());
        }
      }
    };
    if (typeof queueMicrotask === "function") queueMicrotask(run);
    else setTimeout(run, 0);
  }

  function watchPainter() {
    var tries = 0;
    var timer = 0;
    function wrap() {
      tries += 1;
      var fn = window.card;
      if (typeof fn === "function" && !fn.__aiaJobOutput) {
        function wrapped(job, staff) {
          var html = fn.apply(this, arguments);
          try { remember(job); } catch (e) {}
          return html;
        }
        wrapped.__aiaJobOutput = true;
        try { window.card = wrapped; } catch (e2) {}
      }
      if ((window.card && window.card.__aiaJobOutput) || tries > 40) {
        if (timer && typeof clearInterval === "function") clearInterval(timer);
        timer = 0;
      }
    }
    wrap();
    if (!(window.card && window.card.__aiaJobOutput) && typeof setInterval === "function") {
      timer = setInterval(wrap, 250);
    }
  }

  function boot() {
    try { ensureCss(); } catch (e) {}
    try { watchPainter(); } catch (e2) {}
  }

  function sigFor(job, owner) {
    var view = viewOf(job, owner);
    return view ? sigOf(view) : "";
  }

  function fresh(card, job, owner) {
    var have = findBox(card);
    var haveSig = have && have.getAttribute ? (have.getAttribute("data-job-output-sig") || "") : "";
    return haveSig === sigFor(job, owner);
  }

  window.AIAJobOutput = {
    attach: attach,
    view: viewOf,
    text: textOf,
    ownerHere: ownerHere,
    sig: sigFor,
    fresh: fresh
  };

  if (typeof document !== "undefined" && document) {
    if (document.readyState === "loading" && typeof document.addEventListener === "function") document.addEventListener("DOMContentLoaded", boot);
    else boot();
  }
})();
