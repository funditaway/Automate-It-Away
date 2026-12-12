(function () {
  var CARD_TYPES = [
    { id: "task", label: "A task" },
    { id: "chore", label: "An errand" },
    { id: "list", label: "A list" },
    { id: "idea", label: "An idea" },
    { id: "project", label: "A project" },
    { id: "build", label: "A build" },
    { id: "request", label: "A request" },
    { id: "note", label: "A note" },
    { id: "custom", label: "Custom" }
  ];
  var draftBlob = null;
  var faceSharePick = "";
  var FACE_MAX = 1048576;
  var FACE_REQ_MAX = 4000000;
  var FACE_RUN_SANDBOX = "allow-scripts";
  var FACE_OFF_SANDBOX = "";
  var FACE_RUN_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'";
  var FACE_OFF_CSP = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'";
  var FACE_TOO_BIG = "That's too big. Keep it under 1 MB.";
  var FACE_FULL = "Two hundred fifty custom faces is enough on one desk.";
  var PREVIEW_GUARD_KEY = "aia_face_preview_guard";
  function esc(s) {
    return String(s || "").replace(/[&<>"']/g, function (c) {
      return ({ "&": "\u0026amp;", "<": "\u0026lt;", ">": "\u0026gt;", "\"": "\u0026quot;", "'": "\u0027" })[c];
    });
  }
  function headers() {
    var h = { "Content-Type": "application/json" };
    try {
      var ws = localStorage.getItem("aia_ws") || "";
      var tok = localStorage.getItem("aia_session") || "";
      if (ws) h["X-Workspace"] = ws;
      if (tok) h["X-Session"] = tok;
    } catch (e) {}
    return h;
  }
  function deskOpen() {
    try {
      return !!(localStorage.getItem("aia_ws") && localStorage.getItem("aia_session"));
    } catch (e) { return false; }
  }
  function typeOf(id) {
    for (var i = 0; i < CARD_TYPES.length; i++) if (CARD_TYPES[i].id === id) return CARD_TYPES[i];
    return CARD_TYPES[0];
  }
  function labelOf(id) {
    var t = typeOf(id);
    return (t && t.id === id) ? t.label : String(id || "Card");
  }
  function ensureCss() {
    if (document.getElementById("drop-custom-css")) return;
    var css = document.createElement("style");
    css.id = "drop-custom-css";
    css.textContent = "#pane-custom{margin:8px 0;padding:10px 12px;border:1px solid var(--line);border-radius:12px}.card-type-chips{display:flex;flex-wrap:wrap;gap:6px}.card-type-chips button{min-height:40px;padding:6px 10px;border-radius:999px;border:1px solid var(--line);background:var(--card);font:700 12px system-ui}.card-type-chips button.on{background:var(--edit);color:var(--edit-ink)}#custom-ai-box{display:none;margin-top:10px}#custom-ai-box.on{display:block}#custom-ai-draft{display:none;margin-top:8px;border-left:3px solid var(--teal);padding:8px;white-space:pre-wrap}#custom-ai-draft.on{display:block}#custom-ai-row{display:flex;gap:8px;margin-top:8px}#custom-ai-row button{flex:1;min-height:44px;border-radius:10px;font:700 13px system-ui}#custom-ask{background:var(--edit)}#custom-yes{background:var(--teal);color:#fff;border:0}.card-type-badge{display:inline-block;padding:2px 8px;border-radius:999px;background:var(--banner);font:700 11px system-ui;margin-right:6px}#custom-face-box{margin-top:12px}#custom-face-html{width:100%;min-height:120px;box-sizing:border-box}#custom-face-picks{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0}#custom-face-picks button,#custom-face-preview{min-height:44px;padding:8px 12px;border-radius:999px;font-weight:800}#custom-face-picks button[aria-pressed=true]{background:#0d6b6b;color:#fff}#custom-face-slot iframe{display:block;width:100%;height:min(40vh,320px);border:0;border-radius:8px;background:#0c1116}";
    document.head.appendChild(css);
  }
  function paintTypes(on) {
    var box = document.getElementById("card-type-chips");
    if (!box) return on || "custom";
    var cur = on || "custom";
    box.innerHTML = CARD_TYPES.map(function (t) {
      return "<button type=\"button\" class=\"" + (t.id === cur ? "on" : "") + "\" data-card-type=\"" + t.id + "\">" + esc(t.label) + "</button>";
    }).join("");
    return cur;
  }
  function setType(id) {
    var t = typeOf(id);
    var kind = document.getElementById("kind");
    if (kind) {
      if (![].some.call(kind.options, function (o) { return o.value === t.id; })) {
        var opt = document.createElement("option");
        opt.value = t.id; opt.textContent = t.label; kind.appendChild(opt);
      }
      kind.value = t.id;
    }
    paintTypes(t.id);
    window.__aiaCardType = t.id;
  }
  function ensurePane() {
    ensureCss();
    var pane = document.getElementById("pane-custom");
    if (!pane) return null;
    if (!document.getElementById("card-type-chips")) {
      var wrap = document.createElement("div");
      wrap.innerHTML = "<label class=\"lbl\">Card type</label><div id=\"card-type-chips\" class=\"card-type-chips\" role=\"group\" aria-label=\"Card type\"></div><div id=\"custom-ai-box\"><p class=\"muted\">A Desk AI drafts. You still tap Yes, then Start.</p><textarea id=\"custom-ai-ask\" rows=\"2\" placeholder=\"What should Desk AI draft?\" style=\"width:100%\"></textarea><div id=\"custom-ai-row\"><button type=\"button\" id=\"custom-ask\">Ask Desk AI to draft</button><button type=\"button\" id=\"custom-yes\" hidden>Use draft</button><button type=\"button\" id=\"custom-stop\" hidden>Clear</button></div><div id=\"custom-ai-draft\"></div></div>";
      pane.appendChild(wrap);
      setType(window.__aiaCardType || "custom");
      pane.addEventListener("click", function (e) {
        var b = e.target && e.target.closest && e.target.closest("[data-card-type]");
        if (b) setType(b.getAttribute("data-card-type"));
        if (e.target && e.target.id === "custom-ask") askDesk();
        if (e.target && e.target.id === "custom-yes") useDraft();
        if (e.target && e.target.id === "custom-stop") clearDraft();
      });
    }
    var box = document.getElementById("custom-ai-box");
    if (box) box.classList.add("on");
    ensureLook();
    return pane;
  }
  function show(on) {
    ensurePane();
    var pane = document.getElementById("pane-custom");
    if (pane) pane.hidden = !on;
    var box = document.getElementById("custom-ai-box");
    if (box) box.classList.toggle("on", !!on);
    if (on) paintTypes(window.__aiaCardType || "custom");
    ensureLook();
  }
  function clearDraft() {
    draftBlob = null;
    var d = document.getElementById("custom-ai-draft");
    if (d) { d.textContent = ""; d.classList.remove("on"); }
    var y = document.getElementById("custom-yes");
    var s = document.getElementById("custom-stop");
    if (y) y.hidden = true;
    if (s) s.hidden = true;
  }
  function useDraft() {
    if (!draftBlob) return;
    var title = document.getElementById("title");
    var note = document.getElementById("note");
    var name = document.getElementById("custom-name");
    if (title && draftBlob.title) title.value = draftBlob.title;
    if (note && draftBlob.notes) note.value = draftBlob.notes;
    if (name && draftBlob.customName) name.value = draftBlob.customName;
    if (draftBlob.cardType) setType(draftBlob.cardType);
    clearDraft();
  }
  async function askDesk() {
    var err = document.getElementById("err");
    var draftEl = document.getElementById("custom-ai-draft");
    var askEl = document.getElementById("custom-ai-ask");
    var prompt = ((askEl && askEl.value) || "").trim();
    var name = ((document.getElementById("custom-name") && document.getElementById("custom-name").value) || "").trim();
    var title = ((document.getElementById("title") && document.getElementById("title").value) || "").trim();
    var note = ((document.getElementById("note") && document.getElementById("note").value) || "").trim();
    if (!deskOpen()) { if (err) { err.style.display = "block"; err.textContent = "Open a desk first."; } return; }
    if (!prompt && !name && !title && !note) { if (err) { err.style.display = "block"; err.textContent = "Name it or tell Desk AI."; } return; }
    var askBtn = document.getElementById("custom-ask");
    if (askBtn) { askBtn.disabled = true; askBtn.textContent = "Drafting…"; }
    try {
      var body = {
        action: "suggest",
        kind: window.__aiaCardType || "custom",
        title: title || name || "Custom Drop",
        notes: [prompt, note].filter(Boolean).join("\n"),
        custom: { customDrop: true, cardType: window.__aiaCardType || "custom", name: name || title }
      };
      var r = await fetch("/api/jobs", { method: "POST", headers: headers(), body: JSON.stringify(body) });
      var out = await r.json().catch(function () { return {}; });
      if (!r.ok) { if (err) { err.style.display = "block"; err.textContent = out.error || "Draft failed."; } return; }
      draftBlob = {
        title: out.title || body.title,
        notes: out.notes || out.draft || out.suggestion || body.notes,
        customName: name || "",
        cardType: out.kind || body.kind || "custom"
      };
      if (draftEl) {
        draftEl.classList.add("on");
        draftEl.textContent = "Desk AI draft:\n" + (draftBlob.title ? ("Title: " + draftBlob.title + "\n") : "") + (draftBlob.notes || "");
      }
      var y = document.getElementById("custom-yes");
      var s = document.getElementById("custom-stop");
      if (y) y.hidden = false;
      if (s) s.hidden = false;
    } catch (ex) {
      if (err) { err.style.display = "block"; err.textContent = "Could not reach Desk AI."; }
    } finally {
      if (askBtn) { askBtn.disabled = false; askBtn.textContent = "Ask Desk AI to draft"; }
    }
  }
  function isOwner() {
    try { return String(localStorage.getItem("aia_role") || "").toLowerCase() === "owner"; }
    catch (e) { return false; }
  }
  function utf8Bytes(text) {
    var s = String(text || "");
    if (typeof TextEncoder === "function") return new TextEncoder().encode(s).length;
    var n = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xD800 && c <= 0xDBFF) { n += 4; i += 1; }
      else n += 3;
    }
    return n;
  }
  function kbLabel(bytes) {
    var n = bytes > 0 ? Math.ceil(bytes / 1024) : 0;
    return n + " KB of 1 MB";
  }
  function faceText() {
    var el = document.getElementById("custom-face-html");
    return el && typeof el.value === "string" ? el.value : "";
  }
  function showBig(on) {
    var big = document.getElementById("custom-face-big");
    if (!big) return;
    big.hidden = !on;
    big.textContent = on ? FACE_TOO_BIG : "";
  }
  function paintCount() {
    var bytes = utf8Bytes(faceText());
    var count = document.getElementById("custom-face-count");
    if (count) count.textContent = kbLabel(bytes);
    showBig(overCap(faceText()));
  }
  function pickButton(which) {
    var pane = document.getElementById("custom-face-box");
    var found = null;
    function walk(el) {
      if (found || !el || !el.tagName) return;
      if (el.getAttribute && el.getAttribute("data-face-pick") === which) { found = el; return; }
      var kids = el.children || [];
      for (var i = 0; i < kids.length; i++) walk(kids[i]);
    }
    walk(pane);
    return found;
  }
  function paintPicks() {
    var onlyMe = faceSharePick !== "helpers";
    var me = pickButton("me");
    var them = pickButton("helpers");
    if (me) me.setAttribute("aria-pressed", onlyMe ? "true" : "false");
    if (them) them.setAttribute("aria-pressed", onlyMe ? "false" : "true");
  }
  function faceSrcdoc(html) {
    return "<meta http-equiv=\"Content-Security-Policy\" content=\"" + FACE_RUN_CSP + "\">" + String(html || "");
  }
  function shortHash(text) {
    var h = 5381;
    var s = String(text || "");
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return ("00000000" + h.toString(16)).slice(-8);
  }
  function writeGuard(text) {
    var h8 = shortHash(text);
    try { localStorage.setItem(PREVIEW_GUARD_KEY, JSON.stringify({ h: h8, at: Date.now() })); } catch (e) {}
    return h8;
  }
  function previewFace() {
    var text = faceText();
    var slot = document.getElementById("custom-face-slot");
    if (!slot) return;
    slot.textContent = "";
    if (!text || overCap(text) || text.indexOf("\u0000") >= 0) { showBig(true); return; }
    var fr = document.createElement("iframe");
    fr.className = "queue-face-frame";
    fr.setAttribute("sandbox", FACE_RUN_SANDBOX);
    fr.setAttribute("csp", FACE_RUN_CSP);
    fr.setAttribute("allow", "");
    fr.setAttribute("referrerpolicy", "no-referrer");
    fr.setAttribute("loading", "lazy");
    fr.style.height = "min(40vh, 320px)";
    fr.setAttribute("title", "Custom face");
    var loads = 0;
    fr.addEventListener("load", function () {
      loads += 1;
      if (loads > 1) { slot.textContent = ""; slot.textContent = "Face stopped."; }
    });
    writeGuard(text);
    fr.srcdoc = faceSrcdoc(text);
    slot.appendChild(fr);
  }
  function ensureLook() {
    var pane = document.getElementById("pane-custom");
    var old = document.getElementById("custom-face-box");
    if (!isOwner()) {
      if (old && old.parentNode) old.parentNode.removeChild(old);
      return;
    }
    if (!pane || old) return;
    var box = document.createElement("div");
    box.id = "custom-face-box";
    var lab = document.createElement("label");
    lab.className = "lbl";
    lab.setAttribute("for", "custom-face-html");
    lab.textContent = "Custom look";
    var help = document.createElement("p");
    help.className = "muted";
    help.textContent = "Paste your own look for this card. It shows on the card only. It can't tap Yes, Stop, or Kill.";
    var ta = document.createElement("textarea");
    ta.id = "custom-face-html";
    ta.rows = 6;
    var count = document.createElement("p");
    count.id = "custom-face-count";
    count.className = "muted";
    count.textContent = "0 KB of 1 MB";
    var big = document.createElement("p");
    big.id = "custom-face-big";
    big.setAttribute("role", "status");
    big.hidden = true;
    var picks = document.createElement("div");
    picks.className = "custom-face-picks";
    var me = document.createElement("button");
    me.type = "button";
    me.setAttribute("data-face-pick", "me");
    me.setAttribute("aria-pressed", "true");
    me.textContent = "Only me";
    var them = document.createElement("button");
    them.type = "button";
    them.setAttribute("data-face-pick", "helpers");
    them.setAttribute("aria-pressed", "false");
    them.textContent = "Show to helpers";
    var prev = document.createElement("button");
    prev.type = "button";
    prev.id = "custom-face-preview";
    prev.textContent = "Preview";
    var slot = document.createElement("div");
    slot.id = "custom-face-slot";
    picks.appendChild(me);
    picks.appendChild(them);
    box.appendChild(lab);
    box.appendChild(help);
    box.appendChild(ta);
    box.appendChild(count);
    box.appendChild(big);
    box.appendChild(picks);
    box.appendChild(prev);
    box.appendChild(slot);
    pane.appendChild(box);
    ta.addEventListener("input", paintCount);
    me.addEventListener("click", function () { faceSharePick = ""; paintPicks(); });
    them.addEventListener("click", function () { faceSharePick = "helpers"; paintPicks(); });
    prev.addEventListener("click", previewFace);
    paintCount();
  }
  function oneCard(item, text) {
    var notes = String(item.notes || "");
    if (!String(notes).trim()) notes = String(item.title || "");
    item.notes = notes.split(/\r?\n/).map(function (s) { return String(s).trim(); }).filter(Boolean).join(" / ");
    if (String(item.kind || "").toLowerCase() === "list") item.kind = "task";
    item.custom.faceHtml = text;
    item.custom.faceShare = faceSharePick === "helpers" ? "helpers" : "";
    return item;
  }
  function overCap(text) {
    return utf8Bytes(text) > FACE_MAX;
  }
  function applyFace(item) {
    if (!item || !isOwner()) return item;
    var text = faceText();
    if (!text) return item;
    item.custom = item.custom || {};
    if (text.indexOf("\u0000") >= 0 || overCap(text)) return item;
    return oneCard(item, text);
  }
  function faceWanted() {
    if (!isOwner()) return false;
    var pane = document.getElementById("pane-custom");
    if (!pane || pane.hidden) return false;
    return !!faceText();
  }
  function faceBlocked(text, raw) {
    if (overCap(text)) return true;
    if (utf8Bytes(raw) > FACE_REQ_MAX) return true;
    return false;
  }
  function mapFaceError(data) {
    if (!data || typeof data !== "object") return data;
    if (data.error === "faces_full") data.error = FACE_FULL;
    else if (data.error === "face_too_big") {
      data.error = FACE_TOO_BIG;
      showBig(true);
    }
    return data;
  }
  function wrapSend() {
    if (window.__aiaDropFaceFetch || typeof window.fetch !== "function") return;
    window.__aiaDropFaceFetch = true;
    var real = window.fetch;
    var jobsPost = { method: "POST", url: "/api/jobs" };
    function isCapture(method, url, data) {
      if (method !== jobsPost.method) return false;
      var path = String(url || "");
      var q = path.indexOf("?");
      if (q >= 0) path = path.slice(0, q);
      if (path.length > 1 && path.charAt(path.length - 1) === "/") path = path.slice(0, -1);
      if (path !== jobsPost.url) return false;
      return !!(data && data.action === "capture");
    }
    window.fetch = function (url, init) {
      var method = String((init && init.method) || "GET").toUpperCase();
      var nextInit = init;
      if (init && init.body && faceWanted()) {
        var data = null;
        try { data = JSON.parse(String(init.body)); } catch (e) { data = null; }
        if (isCapture(method, url, data)) {
          var text = faceText();
          var next = stamp(data);
          var raw = JSON.stringify(next);
          if (faceBlocked(text, raw)) {
            showBig(true);
            return Promise.resolve({ ok: false, status: 413, json: function () { return Promise.resolve({ ok: false, error: FACE_TOO_BIG }); } });
          }
          nextInit = Object.assign({}, init, { body: raw });
        }
      }
      return Promise.resolve(real.call(window, url, nextInit)).then(function (res) {
        if (!res || typeof res.json !== "function" || res._aiaFaceErr) return res;
        var read = res.json.bind(res);
        res.json = function () {
          return Promise.resolve(read()).then(function (body) { return mapFaceError(body); });
        };
        res._aiaFaceErr = true;
        return res;
      });
    };
  }
  function stamp(item) {
    if (!item) return item;
    item.custom = item.custom || {};
    item.custom.customDrop = true;
    item.custom.cardType = window.__aiaCardType || item.kind || "custom";
    var name = document.getElementById("custom-name");
    if (name && name.value) item.custom.name = name.value.trim();
    if (!item.kind) item.kind = item.custom.cardType;
    applyFace(item);
    return item;
  }
  function badgeHtml(id) {
    return "<span class=\"card-type-badge\">" + esc(labelOf(id)) + "</span>";
  }
  function wrapPackFace() {
    if (window.__aiaDropCustomPack || !window.AIAPackCard || !AIAPackCard.faceOf) return;
    window.__aiaDropCustomPack = true;
    var prev = AIAPackCard.faceOf.bind(AIAPackCard);
    AIAPackCard.faceOf = function (job) {
      var html = prev(job);
      try {
        var ct = job && job.custom && (job.custom.cardType || (job.custom.customDrop && job.kind));
        if (ct && String(html).indexOf("card-type-badge") < 0) {
          html = badgeHtml(ct) + " · Yes, then Start " + html;
        }
      } catch (e) {}
      return html;
    };
  }
  function hookMode() {
    ensurePane();
    wrapPackFace();
    function bind(id, attr, val) {
      var el = document.getElementById(id);
      if (!el || el.__aiaCustomHook) return;
      el.__aiaCustomHook = true;
      el.addEventListener("click", function (e) {
        var b = e.target && e.target.closest && e.target.closest("[" + attr + "]");
        if (b) show(b.getAttribute(attr) === val);
      });
    }
    bind("modes", "data-mode", "custom");
    bind("ways-chips", "data-way", "custom");
    var send = document.getElementById("drop-send");
    if (send && !send.__aiaCustomStamp) {
      send.__aiaCustomStamp = true;
      send.addEventListener("click", function () {
        try {
          if (window.__aiaPendingCapture) stamp(window.__aiaPendingCapture);
        } catch (e) {}
      }, true);
    }
  }
  function boot() {
    ensureCss();
    wrapSend();
    hookMode();
    try {
      if ((new URLSearchParams(location.search || "").get("mode") || "") === "custom") show(true);
    } catch (e) {}
  }
  window.AIADropCustom = {
    show: show, stamp: stamp, CARD_TYPES: CARD_TYPES, setType: setType, labelOf: labelOf,
    FACE_MAX: FACE_MAX, FACE_REQ_MAX: FACE_REQ_MAX,
    RUN_SANDBOX: FACE_RUN_SANDBOX, OFF_SANDBOX: FACE_OFF_SANDBOX,
    RUN_CSP: FACE_RUN_CSP, OFF_CSP: FACE_OFF_CSP
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
  setTimeout(boot, 120);
  setTimeout(wrapPackFace, 400);
  setTimeout(hookMode, 200);
})();
