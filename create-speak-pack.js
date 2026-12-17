/* Speak a Pack on Create. Talk or type in the words box, then tap Draft a pack (under Draft it).
   It posts studio-draft with kind pack to /api/desks and shows the draft pack first.
   Nothing is saved until Yes. Yes posts one private-pack: free (ask 0), private, up to 3 Desk AIs,
   not listed. Stop clears the draft, posts nothing, and keeps the words.
   Desk closed, drafting off, or no network: a starter from the words, nothing saved.
   Nothing here sends, pays, or charges. Built with textContent only.
   Loads after create-simple.js and leaves that file's Draft it, Yes, Stop, and Kill as they are. */
(function () {
  var PACK_DRAFT_LABEL = "Draft a pack";
  var PACK_HEAD = "Your draft pack";
  var PACK_NOTE = "Private to this desk. Free, not listed, up to 3 Desk AIs. Yes saves it on this desk. Stop clears the draft and keeps your words.";
  var PACK_SAVED = "{name} is saved as a private pack on this desk. Not listed. Nothing was sent or charged.";
  var PACK_FROM_WORDS = "This starter is made from your words.";
  var PACK_AI_MAX = 3;
  var PACK_RULE_MAX = 8;
  var STEPS = ["qualify", "do", "follow"];

  function clean(s, n) {
    var t = String(s == null ? "" : s).replace(/\s+/g, " ").trim();
    if (!n || t.length <= n) return t;
    return t.slice(0, n).replace(/\s+\S*$/, "").replace(/[.,;:]+$/, "");
  }

  function csv(v) {
    if (Array.isArray(v)) return v.map(function (x) { return clean(x, 60); }).filter(Boolean);
    return String(v == null ? "" : v).split(",").map(function (x) { return clean(x, 60); }).filter(Boolean);
  }

  function simple() {
    return window.AIACreateSimple || null;
  }

  function starter(words) {
    var cs = simple();
    if (cs && typeof cs.starterDraft === "function") return cs.starterDraft(words);
    var w = clean(words, 160);
    return { name: clean(w, 40), job: w, watches: [], drafts: [], needs: [], steps: STEPS.slice() };
  }

  function promptFor(d) {
    var cs = simple();
    if (cs && typeof cs.promptOf === "function") return cs.promptOf(d);
    return clean(d && d.job, 400);
  }

  function packAi(row) {
    if (!row || typeof row !== "object") return null;
    var name = clean(row.name, 40);
    if (!name) return null;
    var base = starter(row.does || name);
    var steps = csv(row.steps).map(function (s) { return s.toLowerCase(); }).filter(function (s) { return STEPS.indexOf(s) >= 0; });
    var out = { name: name, does: clean(row.does, 160) || base.job, prompt: clean(row.prompt, 400) || promptFor(base), steps: steps.length ? steps : STEPS.slice() };
    var role = clean(row.role || row.crew, 16);
    if (role) out.role = role;
    return out;
  }

  function packRules(pack) {
    var out = [];
    function add(t) {
      var s = clean(t, 200);
      if (s && out.indexOf(s) < 0 && out.length < PACK_RULE_MAX) out.push(s);
    }
    if (pack.rule) add(typeof pack.rule === "string" ? pack.rule : pack.rule.text);
    (Array.isArray(pack.rules) ? pack.rules : []).forEach(function (r) { add(typeof r === "string" ? r : r && r.text); });
    return out;
  }

  function packSpec(words, pack) {
    var w = clean(words, 160);
    var base = starter(w);
    var src = pack && typeof pack === "object" ? pack : null;
    var rows = src ? (Array.isArray(src.ais) && src.ais.length ? src.ais : (Array.isArray(src.bots) ? src.bots : [])) : [];
    var seen = {};
    var list = [];
    rows.forEach(function (row) {
      if (list.length >= PACK_AI_MAX) return;
      var ai = packAi(row);
      if (!ai) return;
      var key = ai.name.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      list.push(ai);
    });
    if (!list.length) list.push({ name: base.name, does: base.job, prompt: promptFor(base), steps: (base.steps || STEPS).slice() });
    return {
      source: src ? "aia" : "words",
      name: clean(src && src.name, 48) || base.name,
      does: clean(src && src.does, 200) || base.job,
      ais: list.slice(0, PACK_AI_MAX),
      rules: src ? packRules(src) : [],
      kinds: src ? csv(src.kinds).slice(0, 8) : [],
      fields: src ? csv(src.fields).slice(0, 8) : []
    };
  }

  function packBody(spec) {
    var s = spec || {};
    return {
      action: "private-pack",
      name: clean(s.name, 48),
      does: clean(s.does, 200),
      ask: 0,
      visibility: "private",
      ais: (s.ais || []).slice(0, PACK_AI_MAX).map(function (a) {
        var o = { name: a.name, does: a.does, prompt: a.prompt, steps: (a.steps || []).slice() };
        if (a.role) o.role = a.role;
        return o;
      }),
      rules: (s.rules || []).map(function (t) { return { text: t }; }),
      kinds: (s.kinds || []).slice(),
      fields: (s.fields || []).slice()
    };
  }

  window.AIACreateSpeakPack = { packSpec: packSpec, packBody: packBody };

  var doc = window.document;
  if (!doc || typeof doc.getElementById !== "function") return;
  var root = doc.getElementById("cs");
  if (!root) return;

  function el(id) { return doc.getElementById(id); }
  function hdr() {
    var h = { "Content-Type": "application/json" };
    var ws = localStorage.getItem("aia_ws") || "";
    var pin = localStorage.getItem("aia_pin") || "";
    var tok = localStorage.getItem("aia_session") || "";
    if (ws) h["X-Workspace"] = String(ws).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
    if (tok) h["X-Session"] = tok;
    if (pin) h["X-Pin"] = pin;
    return h;
  }
  function deskOpen() {
    return !!(localStorage.getItem("aia_ws") && (localStorage.getItem("aia_session") || localStorage.getItem("aia_pin")));
  }
  function note(id, text, tone) {
    var n = el(id);
    if (!n) return;
    n.textContent = text || "";
    n.hidden = !text;
    n.className = "cs-note" + (tone ? " is-" + tone : "");
  }
  function show(id, on) {
    var n = el(id);
    if (n) n.hidden = !on;
  }
  function stopVoice() {
    var speech = window.AIASpeech;
    if (speech && typeof speech.stopTalk === "function") speech.stopTalk();
    var btn = el("cs-talk");
    if (!btn) return;
    btn.className = "ghost";
    if (btn.setAttribute) btn.setAttribute("aria-pressed", "false");
  }

  var pendingPack = null;
  var packGen = 0;
  var packBusy = false;
  var packDrafting = false;
  var packBtn = null;
  var packReview = null;
  var packSrc = null;
  var packSpecBox = null;
  var packNoteEl = null;
  var packYes = null;
  var packStop = null;

  function make(tag, cls, id, text) {
    var n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (id) n.id = id;
    if (text != null) n.textContent = text;
    return n;
  }

  function packSay(text, tone) {
    if (!packNoteEl) return;
    packNoteEl.textContent = text || "";
    packNoteEl.hidden = !text;
    packNoteEl.className = "cs-note" + (tone ? " is-" + tone : "");
  }

  /* Any Create step change closes the draft pack and brings the step line back. */
  function closePack() {
    packGen += 1;
    pendingPack = null;
    if (packReview) packReview.hidden = true;
    packSay("", "");
    show("cs-step", true);
  }

  function paintPackSpec(spec) {
    var box = packSpecBox;
    while (box.firstChild) box.removeChild(box.firstChild);
    function group(label, items) {
      if (!items.length) return;
      var h = doc.createElement("p");
      var b = doc.createElement("b");
      b.textContent = label;
      h.appendChild(b);
      box.appendChild(h);
      items.forEach(function (item) {
        var line = doc.createElement("p");
        line.textContent = item;
        box.appendChild(line);
      });
    }
    group("Name", [spec.name]);
    group("One job", [spec.does]);
    spec.ais.slice(0, PACK_AI_MAX).forEach(function (ai) {
      var card = make("article", "cs-sample");
      var b = doc.createElement("b");
      b.textContent = ai.name;
      card.appendChild(b);
      var p = doc.createElement("p");
      p.textContent = ai.does;
      card.appendChild(p);
      box.appendChild(card);
    });
    group("What it watches", spec.kinds.map(function (k) { return "New " + k + " cards on this desk"; }));
    group("What it needs from you", spec.fields.map(function (f) {
      var key = clean(String(f).split(":")[0], 30);
      return key ? "The " + key : "";
    }).filter(Boolean));
    group("The rules it follows", spec.rules);
  }

  function showPackReview(spec, why) {
    pendingPack = spec;
    note("cs-note", "", "");
    ["cs-ask", "cs-review", "cs-test", "cs-done", "cs-open-desk", "cs-open", "cs-step"].forEach(function (id) { show(id, false); });
    packSrc.textContent = why || "";
    packSrc.hidden = !why;
    paintPackSpec(spec);
    packSay("", "");
    packReview.hidden = false;
    if (typeof packReview.scrollIntoView === "function") {
      try { packReview.scrollIntoView({ block: "start" }); } catch (e) { /* the card still shows */ }
    }
  }

  async function draftPack() {
    stopVoice();
    if (packDrafting) return;
    var box = el("cs-words");
    var words = clean(box ? box.value : "", 600);
    if (!words) return note("cs-note", "Say what you want automated first.", "ask");
    note("cs-note", "", "");
    var mine = ++packGen;
    packDrafting = true;
    if (packBtn) packBtn.disabled = true;
    try {
      if (!deskOpen()) {
        showPackReview(packSpec(words, null), PACK_FROM_WORDS);
        show("cs-open", true);
        return;
      }
      var spec = null;
      var why = "";
      try {
        var r = await fetch("/api/desks", { method: "POST", headers: hdr(), body: JSON.stringify({ action: "studio-draft", brief: words, kind: "pack" }) });
        var d = await r.json().catch(function () { return {}; });
        if (r.ok && d && d.ok && d.pack) spec = packSpec(words, d.pack);
        else why = (d && d.error ? d.error + " " : "AIA did not draft this time. ") + PACK_FROM_WORDS;
      } catch (e) {
        why = "Could not reach the desk. This starter is made from your words.";
      }
      if (mine !== packGen) return;
      showPackReview(spec || packSpec(words, null), why);
    } finally {
      packDrafting = false;
      if (packBtn) packBtn.disabled = false;
    }
  }

  async function packYesTap() {
    var spec = pendingPack;
    if (!spec || packBusy) return;
    if (!deskOpen()) {
      packSay("Open your desk first. Nothing was saved.", "err");
      show("cs-open", true);
      return;
    }
    packBusy = true;
    packYes.disabled = true;
    packStop.disabled = true;
    try {
      var r = await fetch("/api/desks", { method: "POST", headers: hdr(), body: JSON.stringify(packBody(spec)) });
      var out = await r.json().catch(function () { return {}; });
      if (!r.ok || !out || out.ok === false) {
        packSay(((out && out.error) || "The desk did not save it.") + " Nothing was saved.", "err");
        return;
      }
      pendingPack = null;
      packReview.hidden = true;
      ["cs-ask", "cs-review", "cs-test", "cs-open"].forEach(function (id) { show(id, false); });
      show("cs-step", true);
      el("cs-step").textContent = "Done";
      var done = el("cs-done");
      done.textContent = PACK_SAVED.replace("{name}", spec.name);
      done.hidden = false;
      show("cs-open-desk", true);
    } catch (e) {
      packSay("Could not reach the desk. Nothing was saved.", "err");
    } finally {
      packBusy = false;
      packYes.disabled = false;
      packStop.disabled = false;
    }
  }

  function packStopTap() {
    if (packBusy) return;
    stopVoice();
    closePack();
    ["cs-review", "cs-test", "cs-done", "cs-open", "cs-open-desk"].forEach(function (id) { show(id, false); });
    el("cs-step").textContent = "Step 1 of 3";
    show("cs-ask", true);
    note("cs-note", "Stopped. The draft is cleared. Your words are still here.", "ok");
  }

  function buildPack() {
    var draftBtn = el("cs-draft");
    var parent = draftBtn && draftBtn.parentNode;
    if (parent && typeof parent.insertBefore === "function") {
      var row = make("div", "row-btns");
      packBtn = make("button", "ghost", "cs-draft-pack", PACK_DRAFT_LABEL);
      packBtn.setAttribute("type", "button");
      row.appendChild(packBtn);
      var packTip = make("button", "aia-tip", "", "?");
      packTip.setAttribute("type", "button");
      packTip.setAttribute("data-aia-tip", "draft-pack");
      packTip.setAttribute("aria-label", "More about Draft a pack");
      if (packTip.style) packTip.style.flex = "0 0 auto";
      row.appendChild(packTip);
      parent.insertBefore(row, draftBtn.nextSibling || null);
      var tipLib = typeof window !== "undefined" ? window.AIATip : null;
      if (tipLib && typeof tipLib.paint === "function") tipLib.paint();
      packBtn.addEventListener("click", draftPack);
    }
    packReview = make("div", "", "cs-pack-review");
    packReview.hidden = true;
    packReview.appendChild(make("h2", "", "", PACK_HEAD));
    packSrc = make("p", "cs-src", "cs-pack-src", "");
    packSrc.hidden = true;
    packReview.appendChild(packSrc);
    packSpecBox = make("div", "", "cs-pack-spec");
    packReview.appendChild(packSpecBox);
    packReview.appendChild(make("p", "hint", "cs-pack-note-line", PACK_NOTE));
    var btns = make("div", "row-btns", "cs-pack-decide");
    packYes = make("button", "yes", "cs-pack-yes", "Yes");
    packYes.setAttribute("type", "button");
    packStop = make("button", "stop", "cs-pack-stop", "Stop");
    packStop.setAttribute("type", "button");
    btns.appendChild(packYes);
    btns.appendChild(packStop);
    packReview.appendChild(btns);
    packNoteEl = make("p", "cs-note", "cs-pack-note", "");
    packNoteEl.hidden = true;
    packReview.appendChild(packNoteEl);
    var done = el("cs-done");
    if (done && done.parentNode === root && typeof root.insertBefore === "function") root.insertBefore(packReview, done);
    else root.appendChild(packReview);
    packYes.addEventListener("click", packYesTap);
    packStop.addEventListener("click", packStopTap);
    ["cs-draft", "cs-back", "cs-edit", "cs-try", "cs-yes", "cs-stop", "cs-kill", "cs-import", "cs-example"].forEach(function (id) {
      var n = el(id);
      if (n && n.addEventListener) n.addEventListener("click", closePack);
    });
  }
  buildPack();
})();
