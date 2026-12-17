/* Custom face on a Queue card.
   The face text stays in its own stored object. This screen only reads faceInfo
   on the jobs list, then GET /api/jobs?face= for the text. Scripts run on their
   own for the owner. A helper gets the server's scripts-off copy, and only when
   the owner picked Show to helpers. Only me is the default.
   Loaded beside the Queue painter so the account-queues screen can stay separate. */
(function () {
  if (window.__aiaCardFaceOn) return;
  window.__aiaCardFaceOn = true;

  var FACE_MAX = 1048576;
  var FACE_SLOTS = 4;
  var FACE_RUN_SANDBOX = "allow-scripts";
  var FACE_OFF_SANDBOX = "";
  var FACE_RUN_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'";
  var FACE_OFF_CSP = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'";
  var GUARD_KEY = "aia_face_guard";
  var LABEL = "Custom face";
  var HIDE = "Hide face";
  var SHOW = "Show face";
  var REMOVE = "Remove face";
  var ASK = "Remove this face? The card stays.";
  var REMOVE_YES = "Remove";
  var REMOVE_NO = "Keep";
  var CANT = "This face can't show.";
  var STOPPED = "Face stopped.";
  var ONLY = "Only me";
  var SHARE = "Show to helpers";
  var NOTHING = "Nothing changed.";
  var NO_REACH = "Could not reach AIA. Nothing changed.";

  var known = {};
  var cache = {};
  var nearOf = {};
  var hidden = {};
  var struck = {};
  var idle = false;
  var pumping = false;
  var watchOn = false;
  var lastTick = 0;
  var lateStreak = 0;
  var windowStart = 0;
  var windowLate = 0;
  var watchLate = false;
  var hideTimer = 0;
  var frozenSet = {};

  function each(list, fn) {
    if (!list) return;
    for (var i = 0; i < list.length; i++) fn(list[i], i);
  }
  function slugify(s) {
    if (window.AIADesks && AIADesks.slugify) return AIADesks.slugify(s);
    return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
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
  function cardKeyOf(j) {
    var id = j && j.id != null ? String(j.id) : "";
    var slug = slugify((j && (j.slug || j.desk || j.workspace)) || "");
    return id ? id + "@" + slug : "";
  }
  function splitKey(key) {
    var i = String(key || "").indexOf("@");
    return { id: i < 0 ? String(key || "") : String(key).slice(0, i), desk: i < 0 ? "" : String(key).slice(i + 1) };
  }
  function keepInfo(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    var h = typeof raw.h === "string" ? raw.h : "";
    if (!/^[0-9a-f]{16}$/.test(h)) return null;
    var n = raw.n;
    if (typeof n !== "number" || n !== Math.floor(n) || n < 1 || n > FACE_MAX) return null;
    if (raw.run !== true && raw.run !== false) return null;
    var info = { n: n, h: h, run: raw.run === true };
    if (info.run) info.share = raw.share === "helpers" ? "helpers" : "";
    return info;
  }
  function readGuards() {
    try {
      var raw = localStorage.getItem(GUARD_KEY);
      if (!raw) return [];
      var o = JSON.parse(raw);
      var list = Array.isArray(o) ? o : (o && typeof o === "object" ? [o] : []);
      var out = [];
      for (var i = 0; i < list.length; i++) {
        var item = list[i];
        if (!item || typeof item.h !== "string" || !/^[0-9a-f]{8}$/.test(item.h) || typeof item.at !== "number") continue;
        out.push({ h: item.h, at: item.at });
      }
      return out;
    } catch (e) { return []; }
  }
  function rememberFrozen() {
    var list = readGuards();
    for (var i = 0; i < list.length; i++) frozenSet[list[i].h] = true;
  }
  rememberFrozen();
  function frozen(h16) {
    return !!frozenSet[String(h16 || "").slice(0, 8)];
  }
  function writeGuard(h16) {
    var h8 = String(h16 || "").slice(0, 8);
    if (!/^[0-9a-f]{8}$/.test(h8)) return;
    var list = readGuards().filter(function (item) { return item.h !== h8; });
    list.push({ h: h8, at: Date.now() });
    try { localStorage.setItem(GUARD_KEY, JSON.stringify(list)); } catch (e) {}
  }
  function clearGuard(h16) {
    var h8 = String(h16 || "").slice(0, 8);
    if (!/^[0-9a-f]{8}$/.test(h8)) return;
    var list = readGuards().filter(function (item) { return item.h !== h8; });
    try {
      if (list.length) localStorage.setItem(GUARD_KEY, JSON.stringify(list));
      else localStorage.removeItem(GUARD_KEY);
    } catch (e) {}
    delete frozenSet[h8];
  }
  function framesWork() {
    try {
      var t = document.createElement("iframe");
      if (!t || typeof t.setAttribute !== "function") return false;
      t.setAttribute("sandbox", FACE_OFF_SANDBOX);
      if (t.getAttribute("sandbox") !== FACE_OFF_SANDBOX) return false;
      t.srcdoc = "x";
      return t.srcdoc === "x";
    } catch (e) { return false; }
  }
  function srcdoc(html, run) {
    var csp = run ? FACE_RUN_CSP : FACE_OFF_CSP;
    return "<meta http-equiv=\"Content-Security-Policy\" content=\"" + csp + "\">" + String(html);
  }
  function headers(desk) {
    var h = { Accept: "application/json" };
    try {
      var tok = localStorage.getItem("aia_session") || "";
      if (tok) h["X-Session"] = tok;
    } catch (e) {}
    if (desk) h["X-Workspace"] = desk;
    return h;
  }
  function noteList(data) {
    if (!data || typeof data !== "object" || !Array.isArray(data.jobs)) return;
    data.jobs.forEach(function (j) {
      var key = cardKeyOf(j);
      if (!key) return;
      if (j && Object.prototype.hasOwnProperty.call(j, "faceInfo")) known[key] = keepInfo(j.faceInfo);
      else known[key] = null;
    });
    setTimeout(function () { sync(); }, 0);
  }
  function isListUrl(url) {
    var u = String(url || "");
    return u.indexOf("/api/jobs") >= 0 && u.indexOf("face=") < 0;
  }
  var realFetch = window.fetch;
  if (typeof realFetch === "function") {
    window.fetch = function (url, init) {
      var method = String((init && init.method) || "GET").toUpperCase();
      var list = method === "GET" && isListUrl(url);
      return Promise.resolve(realFetch.apply(window, arguments)).then(function (res) {
        if (!list || !res || typeof res.json !== "function" || res._aiaFaceList) return res;
        var read = res.json.bind(res);
        res.json = function () {
          return Promise.resolve(read()).then(function (data) {
            noteList(data);
            return data;
          });
        };
        res._aiaFaceList = true;
        return res;
      });
    };
  }
  function loadHtml(info, key) {
    var ck = info.h + (info.run === true ? ":1" : ":0");
    if (Object.prototype.hasOwnProperty.call(cache, ck)) return Promise.resolve(cache[ck]);
    var parts = splitKey(key);
    var q = "/api/jobs?face=" + encodeURIComponent(parts.id) + "&h=" + encodeURIComponent(info.h);
    return fetch(q, { method: "GET", headers: headers(parts.desk) }).then(function (r) {
      if (!r || !r.ok || typeof r.json !== "function") return null;
      return r.json();
    }).then(function (data) {
      if (!data || data.ok === false || typeof data.html !== "string") return null;
      if (data.html.indexOf("\u0000") >= 0 || utf8Bytes(data.html) > FACE_MAX) return null;
      cache[ck] = data.html;
      return data.html;
    }).catch(function () { return null; });
  }
  function ensureCss() {
    if (document.getElementById("aia-card-face-css")) return;
    var css = document.createElement("style");
    css.id = "aia-card-face-css";
    css.textContent =
      "#queue-all-cards .queue-face{margin:8px 0;padding:8px;border:1px solid var(--line,#d5e0e0);border-radius:12px}" +
      "#queue-all-cards .queue-face-label{font-size:12px;font-weight:800;margin:0 0 6px;color:var(--heading,#0a4f4f)}" +
      "#queue-all-cards .queue-face-frame{display:block;width:100%;height:min(40vh,320px);border:0;border-radius:8px;background:#0c1116}" +
      "#queue-all-cards .queue-face-actions{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0 0}" +
      "#queue-all-cards .queue-face-actions button{min-height:44px;padding:8px 12px;border-radius:999px;font-weight:800;cursor:pointer}" +
      "#queue-all-cards .queue-face-note{font-size:13px;margin:6px 0 0}" +
      "#queue-all-cards .queue-face-actions button[aria-pressed=true]{background:#0d6b6b;color:#fff}";
    (document.head || document.documentElement).appendChild(css);
  }
  function faceBox(card) {
    var kids = card.children || [];
    for (var i = 0; i < kids.length; i++) {
      if (kids[i] && kids[i].getAttribute && kids[i].getAttribute("data-queue-face") !== null) return kids[i];
    }
    return null;
  }
  function placeFace(card, box) {
    var kids = card.children || [];
    var next = null;
    for (var i = 0; i < kids.length; i++) {
      if (kids[i] && kids[i].getAttribute && kids[i].getAttribute("data-queue-next") === "1") next = kids[i];
    }
    var ctl = null;
    for (var j = 0; j < kids.length; j++) {
      if (kids[j] && kids[j].getAttribute && kids[j].getAttribute("data-queue-controls") !== null) ctl = kids[j];
    }
    if (ctl) card.insertBefore(box, ctl.nextSibling || null);
    else if (next) card.insertBefore(box, next.nextSibling || null);
    else card.appendChild(box);
  }
  function setNote(box, text) {
    var p = box._note;
    if (!text) {
      if (p && p.parentNode) p.parentNode.removeChild(p);
      box._note = null;
      return;
    }
    if (!p) {
      p = document.createElement("p");
      p.className = "queue-face-note";
      p.setAttribute("role", "status");
      box._note = p;
      box.appendChild(p);
    }
    p.textContent = text;
  }
  function dropFrame(box) {
    var slot = box && box._slot;
    if (!slot) return;
    var kids = slot.children || [];
    for (var i = kids.length - 1; i >= 0; i--) {
      if (kids[i] && kids[i].tagName === "IFRAME" && slot.removeChild) slot.removeChild(kids[i]);
    }
  }
  function mountedFrames() {
    var n = 0;
    var box = document.getElementById("queue-all-cards");
    if (!box) return 0;
    var walk = function (el) {
      if (!el || !el.tagName) return;
    if (el.tagName === "IFRAME" && el.className === "queue-face-frame") n += 1;
    each(el.children, walk);
  };
  each(box.children, walk);
    return n;
  }
  function slotFull(box) {
    if (box && currentFrame(box)) return false;
    var n = mountedFrames();
    var root = document.getElementById("queue-all-cards");
    var kids = root ? root.children || [] : [];
    for (var i = 0; i < kids.length; i++) {
      var b = kids[i] && faceBox(kids[i]);
      if (b && b._loading && !currentFrame(b)) n += 1;
    }
    return n >= FACE_SLOTS;
  }
  function buildChrome(card, key, info) {
    var box = document.createElement("div");
    box.className = "queue-face";
    box.setAttribute("data-queue-face", info.h);
    box.setAttribute("data-face-key", key);
    var lab = document.createElement("p");
    lab.className = "queue-face-label";
    lab.textContent = LABEL;
    var slot = document.createElement("div");
    slot.className = "queue-face-slot";
    slot.setAttribute("data-face-slot", "1");
    box._slot = slot;
    box.appendChild(lab);
    box.appendChild(slot);
    if (info.run === true) {
      var row = document.createElement("div");
      row.className = "queue-face-actions";
      var hide = document.createElement("button");
      hide.type = "button";
      hide.setAttribute("data-face-hide", key);
      hide.textContent = HIDE;
      hide.addEventListener("click", function () { toggleHide(key); });
      var rm = document.createElement("button");
      rm.type = "button";
      rm.setAttribute("data-face-remove", key);
      rm.textContent = REMOVE;
      rm.addEventListener("click", function () { askRemove(key); });
      var me = document.createElement("button");
      me.type = "button";
      me.setAttribute("data-face-share", "");
      me.setAttribute("data-face-key", key);
      me.setAttribute("aria-pressed", "false");
      me.textContent = ONLY;
      me.addEventListener("click", function () { pickShare(key, ""); });
      var them = document.createElement("button");
      them.type = "button";
      them.setAttribute("data-face-share", "helpers");
      them.setAttribute("data-face-key", key);
      them.setAttribute("aria-pressed", "false");
      them.textContent = SHARE;
      them.addEventListener("click", function () { pickShare(key, "helpers"); });
      row.appendChild(hide);
      row.appendChild(rm);
      row.appendChild(me);
      row.appendChild(them);
      box.appendChild(row);
      box._hide = hide;
      paintShare(box, info.share || "");
    }
    placeFace(card, box);
    watchNear(box, key);
    return box;
  }
  function watchNear(box, key) {
    if (typeof IntersectionObserver !== "function") { nearOf[key] = true; return; }
    if (box._watched) return;
    box._watched = true;
    nearOf[key] = false;
    var io = new IntersectionObserver(function (entries) {
      (entries || []).forEach(function (en) {
        var k = en && en.target && en.target.getAttribute && en.target.getAttribute("data-face-key");
        if (!k) return;
        nearOf[k] = !!en.isIntersecting;
        dropFar(k);
        pump();
      });
    }, { rootMargin: "600px" });
    io.observe(box);
  }
  function dropFar(key) {
    if (nearOf[key] !== false) return;
    var card = cardByKey(key);
    var box = card && faceBox(card);
    if (box) dropFrame(box);
  }
  function currentFrame(box) {
    var kids = box && box._slot ? box._slot.children || [] : [];
    for (var i = 0; i < kids.length; i++) if (kids[i] && kids[i].tagName === "IFRAME") return kids[i];
    return null;
  }
  function wantsRun(info, key) {
    if (frozen(info.h)) return false;
    var run = info.run === true && !struck[key];
    return run;
  }
  function ensureChrome(card, key, info) {
    var box = faceBox(card);
    if (!box) box = buildChrome(card, key, info);
    else box.setAttribute("data-queue-face", info.h);
    if (info.run === true) paintShare(box, info.share || "");
    return box;
  }
  function holdFace(card, key, info) {
    var box = ensureChrome(card, key, info);
    if (hidden[key]) { dropFrame(box); if (box._slot) box._slot.hidden = true; return; }
    if (box._slot) box._slot.hidden = false;
    if (struck[key]) { dropFrame(box); setNote(box, STOPPED); return; }
    if (nearOf[key] === false) { dropFrame(box); return; }
    if (!framesWork()) { dropFrame(box); setNote(box, CANT); return; }
    var run = wantsRun(info, key);
    var have = currentFrame(box);
    if (have && have.getAttribute("data-face-h") === info.h && have.getAttribute("data-face-run") === (run ? "1" : "0")) return;
    if (slotFull(box) || box._loading) return;
    var token = info.h + (run ? ":1" : ":0");
    box._token = token;
    box._loading = token;
    loadHtml(info, key).then(function (html) {
      if (box._loading === token) box._loading = "";
      if (!box.parentNode || box._token !== token) return;
      if (html == null) { dropFrame(box); setNote(box, CANT); return; }
      putFrame(box, html, info, key, run);
    });
  }
  function putFrame(box, html, info, key, run) {
    if (hidden[key] || struck[key] || nearOf[key] === false) return;
    var fr = document.createElement("iframe");
    fr.className = "queue-face-frame";
    fr.setAttribute("sandbox", run ? FACE_RUN_SANDBOX : FACE_OFF_SANDBOX);
    fr.setAttribute("csp", run ? FACE_RUN_CSP : FACE_OFF_CSP);
    fr.setAttribute("allow", "");
    fr.setAttribute("referrerpolicy", "no-referrer");
    fr.setAttribute("loading", "lazy");
    fr.setAttribute("data-face-h", info.h);
    fr.setAttribute("data-face-run", run ? "1" : "0");
    fr.style.height = "min(40vh, 320px)";
    fr.style.width = "100%";
    fr.setAttribute("title", LABEL);
    var loads = 0;
    fr.addEventListener("load", function () {
      loads += 1;
      if (loads > 1) strike(key);
    });
    var doc = srcdoc(html, run);
    if (run) writeGuard(info.h);
    fr.srcdoc = doc;
    dropFrame(box);
    box._slot.appendChild(fr);
    if (run) armHealthy(info.h);
    else if (frozen(info.h)) setNote(box, STOPPED);
    else setNote(box, "");
    armWatch();
  }
  function clearFace(card) {
    var box = faceBox(card);
    if (box && box.parentNode) box.parentNode.removeChild(box);
  }
  function sync() {
    var root = document.getElementById("queue-all-cards");
    if (!root) return;
    ensureCss();
    var kids = root.children || [];
    for (var i = 0; i < kids.length; i++) {
      var card = kids[i];
      if (!card || card.tagName !== "ARTICLE" || !card.getAttribute) continue;
      var key = card.getAttribute("data-queue-card") || "";
      if (!key) continue;
      var info = known[key];
      if (!info) clearFace(card);
      else ensureChrome(card, key, info);
    }
    pump();
  }
  function nextJob() {
    var root = document.getElementById("queue-all-cards");
    if (!root) return null;
    var kids = root.children || [];
    for (var i = 0; i < kids.length; i++) {
      var card = kids[i];
      if (!card || card.tagName !== "ARTICLE") continue;
      var key = card.getAttribute && card.getAttribute("data-queue-card");
      var info = key && known[key];
      if (!info || hidden[key] || struck[key] || nearOf[key] === false) continue;
      var box = faceBox(card);
      if (!box) return { card: card, key: key, info: info };
      if (box._loading) continue;
      var run = wantsRun(info, key);
      var have = currentFrame(box);
      if (have && have.getAttribute("data-face-h") === info.h && have.getAttribute("data-face-run") === (run ? "1" : "0")) continue;
      if (slotFull(box)) continue;
      return { card: card, key: key, info: info };
    }
    return null;
  }
  function pump() {
    if (!idle || pumping) return;
    var job = nextJob();
    if (!job) return;
    pumping = true;
    holdFace(job.card, job.key, job.info);
    setTimeout(function () { pumping = false; pump(); }, 300);
  }
  function armHealthy(h16) {
    setTimeout(function () {
      if (watchLate) return;
      clearGuard(h16);
    }, 5000);
  }
  function anyRunning() {
    return mountedFrames() > 0;
  }
  function onTick() {
    if (!anyRunning()) return;
    var now = Date.now();
    if (!lastTick) { lastTick = now; windowStart = now; return; }
    var late = now - lastTick - 250;
    lastTick = now;
    if (late < 0) late = 0;
    if (late > 1500) lateStreak += 1;
    else lateStreak = 0;
    if (now - windowStart > 20000) { windowStart = now; windowLate = 0; }
    windowLate += late;
    if (lateStreak >= 3 || windowLate > 5000) strikeAll();
  }
  function armWatch() {
    if (watchOn || typeof setInterval !== "function") return;
    watchOn = true;
    lastTick = 0;
    setInterval(onTick, 250);
  }
  function strike(key) {
    struck[key] = true;
    watchLate = true;
    var info = known[key];
    if (info) writeGuard(info.h);
    var root = document.getElementById("queue-all-cards");
    if (!root) return;
    var kids = root.children || [];
    for (var i = 0; i < kids.length; i++) {
      var card = kids[i];
      if (!card || !card.getAttribute || card.getAttribute("data-queue-card") !== key) continue;
      var box = faceBox(card);
      if (!box) return;
      dropFrame(box);
      setNote(box, STOPPED);
    }
  }
  function strikeAll() {
    Object.keys(known).forEach(function (key) {
      if (!known[key]) return;
      var root = document.getElementById("queue-all-cards");
      var kids = root ? root.children || [] : [];
      for (var i = 0; i < kids.length; i++) {
        var card = kids[i];
        if (card && card.getAttribute && card.getAttribute("data-queue-card") === key && currentFrame(faceBox(card) || {})) strike(key);
      }
    });
  }
  function dropAllFrames() {
    var root = document.getElementById("queue-all-cards");
    if (!root) return;
    each(root.children, function (card) {
      var box = card && faceBox(card);
      if (box) dropFrame(box);
    });
  }
  function toggleHide(key) {
    hidden[key] = !hidden[key];
    var root = document.getElementById("queue-all-cards");
    var kids = root ? root.children || [] : [];
    for (var i = 0; i < kids.length; i++) {
      var card = kids[i];
      if (!card || !card.getAttribute || card.getAttribute("data-queue-card") !== key) continue;
      var box = faceBox(card);
      if (!box || !box._hide) return;
      box._hide.textContent = hidden[key] ? SHOW : HIDE;
      if (box._slot) box._slot.hidden = !!hidden[key];
      if (hidden[key]) dropFrame(box);
      else pump();
    }
  }
  function say(card, text) {
    var p = null;
    var kids = card.children || [];
    for (var i = 0; i < kids.length; i++) {
      if (kids[i] && kids[i].getAttribute && kids[i].getAttribute("data-face-note") !== null) p = kids[i];
    }
    if (!p) {
      p = document.createElement("p");
      p.className = "meta";
      p.setAttribute("data-face-note", "1");
      p.setAttribute("role", "status");
      card.appendChild(p);
    }
    p.textContent = text;
  }
  function postFill(key, custom) {
    var parts = splitKey(key);
    var id = String(parts.id || "").replace(/[^a-zA-Z0-9_-]/g, "");
    if (!id || !parts.desk) return Promise.resolve({ status: 0, data: {} });
    var body = { action: "fill", id: id, custom: custom };
    return fetch("/api/jobs", { method: "POST", headers: Object.assign({ "Content-Type": "application/json" }, headers(parts.desk)), body: JSON.stringify(body) }).then(function (r) {
      return (r && r.json ? r.json() : Promise.resolve({})).then(function (data) {
        return { status: r ? r.status : 0, data: data || {} };
      });
    }).catch(function () { return { status: 0, data: {} }; });
  }
  function cardByKey(key) {
    var root = document.getElementById("queue-all-cards");
    var kids = root ? root.children || [] : [];
    for (var i = 0; i < kids.length; i++) {
      if (kids[i] && kids[i].getAttribute && kids[i].getAttribute("data-queue-card") === key) return kids[i];
    }
    return null;
  }
  function afterPost(key, out, ok) {
    var card = cardByKey(key);
    if (out && out.status >= 200 && out.status < 300) { if (ok) ok(); return; }
    if (card) say(card, out && out.status ? NOTHING : NO_REACH);
  }
  function doRemove(key) {
    var info = known[key];
    postFill(key, { faceHtml: "" }).then(function (out) {
      afterPost(key, out, function () {
        if (info) clearGuard(info.h);
        known[key] = null;
        delete struck[key];
        var card = cardByKey(key);
        if (card) clearFace(card);
      });
    });
  }
  function closeSheet() {
    var sheet = document.getElementById("sheet");
    if (sheet && sheet.classList) sheet.classList.remove("on");
  }
  function askRemove(key) {
    var sheet = document.getElementById("sheet");
    var host = document.getElementById("sheet-card");
    if (!sheet || !host || typeof host.replaceChildren !== "function") return;
    var h = document.createElement("h3");
    h.textContent = REMOVE;
    var p = document.createElement("p");
    p.className = "meta";
    p.textContent = ASK;
    var row = document.createElement("div");
    row.className = "row";
    var yes = document.createElement("button");
    yes.type = "button";
    yes.textContent = REMOVE_YES;
    yes.addEventListener("click", function () { closeSheet(); doRemove(key); });
    var keep = document.createElement("button");
    keep.type = "button";
    keep.textContent = REMOVE_NO;
    keep.addEventListener("click", function () { closeSheet(); });
    row.appendChild(yes);
    row.appendChild(keep);
    host.replaceChildren(h, p, row);
    sheet.classList.add("on");
  }
  function paintShare(box, share) {
    var onlyMe = share !== "helpers";
    var kids = box.children || [];
    for (var i = 0; i < kids.length; i++) {
      var row = kids[i];
      if (!row || row.className !== "queue-face-actions") continue;
      each(row.children, function (b) {
        if (!b || !b.getAttribute || b.getAttribute("data-face-share") === null) return;
        var on = b.getAttribute("data-face-share") === "helpers" ? !onlyMe : onlyMe;
        b.setAttribute("aria-pressed", on ? "true" : "false");
      });
    }
  }
  function pickShare(key, share) {
    var info = known[key];
    if (!info || info.run !== true) return;
    var next = share === "helpers" ? "helpers" : "";
    if ((info.share || "") === next) return;
    postFill(key, { faceShare: next }).then(function (out) {
      afterPost(key, out, function () {
        info.share = next;
        var card = cardByKey(key);
        var box = card && faceBox(card);
        if (box) paintShare(box, next);
      });
    });
  }
  function whenIdle(fn) {
    if (typeof requestIdleCallback === "function") requestIdleCallback(function () { fn(); }, { timeout: 1500 });
    else setTimeout(fn, 1500);
  }
  function onHide() {
    if (document.hidden) {
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = setTimeout(function () { hideTimer = 0; dropAllFrames(); }, 30000);
      return;
    }
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0; }
    pump();
  }
  function boot() {
    ensureCss();
    if (document.addEventListener) document.addEventListener("visibilitychange", onHide);
    var root = document.body || document.documentElement;
    if (root && typeof MutationObserver === "function") {
      try { new MutationObserver(function () { sync(); }).observe(root, { childList: true, subtree: true }); } catch (e) {}
    }
    whenIdle(function () { idle = true; sync(); });
  }
  window.AIACardFace = {
    FACE_MAX: FACE_MAX,
    FACE_SLOTS: FACE_SLOTS,
    RUN_SANDBOX: FACE_RUN_SANDBOX,
    OFF_SANDBOX: FACE_OFF_SANDBOX,
    RUN_CSP: FACE_RUN_CSP,
    OFF_CSP: FACE_OFF_CSP,
    GUARD_KEY: GUARD_KEY
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
