/* Shared field tip + Ask AIA. Answer lands in Help chat (/support). Not a new product. */
(function () {
  var TIPS = {
    "your-name": {
      title: "Your name",
      body: "How this desk should say hello. Not a world @handle. Not the desk code.",
      ask: "What name do I put when I open a desk?"
    },
    "desk-name": {
      title: "Desk name",
      body: "The name of this desk. Letters and dashes. Same name on every phone. One AIA account can own more than one desk.",
      ask: "What is a desk name?"
    },
    "city": {
      title: "City",
      body: "Where this desk lives, in your words. Optional. Helps people find the right shop.",
      ask: "Why does Open desk ask for a city?"
    },
    "you-are": {
      title: "You are",
      body: "Owner opens the desk and owns Stop. Member asks to join. Owner approves. Members never Stop or send money.",
      ask: "What is the difference between Owner and Member?"
    },
    "permission": {
      title: "Permission",
      body: "Family, friend, helper, staff, or member. Owner can change this later. Same queue. Owner owns Stop.",
      ask: "What permission should I ask for on a desk?"
    },
    "desk-for": {
      title: "What this desk is for",
      body: "House, resale, insurance, or something else in your words. You can change this later. Fresh desks start empty.",
      ask: "How do I pick what a desk is for?"
    },
    "email": {
      title: "Email",
      body: "Optional second door on the same account. Min 8 characters when you set a password. No email or SMS reset.",
      ask: "Do I need email to open a desk?"
    },
    "password": {
      title: "Password",
      body: "Second door on the same AIA account. Min 8 characters. No email or SMS reset. Desk name + code still works.",
      ask: "How does email + password work on this desk?"
    },
    "desk-code": {
      title: "Desk code",
      body: "Your code for this desk. At least 4 digits. Owner and each person have their own. Do not share the owner code.",
      ask: "What is a desk code?"
    },
    "card-taps": {
      title: "What you do with a card",
      body: "Copy draft, text it, email it, or hand it to someone. Yes is the human tap. Stop cancels it. AIA does not send.",
      ask: "What do Copy draft, Text it, and Stop do?"
    },
    "open-desk": {
      title: "Open desk",
      body: "One AIA account. Desk name + code, or email + password. House, shop, company, or a private project.",
      ask: "How do I open a desk?"
    },
    "talk": {
      title: "Talk",
      body: "Say it or type it on Drop. It becomes a card. Then Yes, send it yourself, hand off, or Stop. Nobody sends money from Talk.",
      ask: "How does Talk put work on the desk?"
    },
    "give-pack": {
      title: "Share an add-on",
      body: "An add-on is a small file of When → If → Then rules for a desk. Sharing sends the file; the other person installs it with Yes. They connect their own accounts and devices. Yes / Stop / Kill still come before anything goes out or a device moves. The app or webhook is the live connection. Automatic updates are off for now. Payments are off for now.",
      ask: "How do I share an add-on?"
    },
    "update-pack": {
      title: "Update an add-on",
      body: "To update an add-on, install the new file again and tap Yes. Same When → If → Then rules on your Queue. Automatic updates are off for now, so nothing changes without you. Payments are off for now.",
      ask: "How do I update an add-on?"
    },
    "yes-stop-kill": {
      title: "Yes / Stop / Kill",
      body: "Yes is the human tap. Stop is the owner cancel. Kill ends it. You send the draft yourself. AIA does not send.",
      ask: "What do Yes, Stop, and Kill do?"
    },
    "needs-you": {
      title: "Needs you",
      body: "Work is on a card. A person still taps. Reply on the card does not Yes or send.",
      ask: "What does Needs you mean?"
    },
    "collect-hold": {
      title: "Payments are off for now",
      body: "AIA does not charge or collect money yet. When payments turn on, a person still taps Yes first, and Yes alone never charges anyone. Nothing is sent without you.",
      ask: "When will payments turn on?"
    },
    "connect-wallet": {
      title: "Crypto wallet (optional)",
      body: "Use your own MetaMask or WalletConnect if you want one. AIA never holds your keys and does not run a wallet for you. Payments are off for now.",
      ask: "How do I connect a crypto wallet?"
    },
    "desk-ai": {
      title: "Desk AI",
      body: "Name a desk AI — not a free-roaming bot. Desk AIs that draft. Humans that decide. Draft ready. I cannot send, pay, or bind anything. You stay in control. Drafts the next step and the words. Nothing sent. Review then Copy / Text / Email / Hand to, or Stop. Yes / Stop / Kill stay human. Collect stays HOLD.",
      ask: "What does a desk AI do?"
    },
    "together": {
      title: "Together on one card",
      body: "One card, one idea. Talk, drafts, decisions, and actions stay on the card, in order. Humans verify. Desk AIs and SIs prepare. AI prepares the work. The human verifies. Yes / Stop / Kill stay human. Open a card to see what happened.",
      ask: "How do humans, AIs, and SIs work together on a card?"
    },
    "si-aia": {
      title: "SI · si.aia",
      body: "si.aia is the SI seat on AIA. An SI account hooks pipes and automations. It pauses before money, deletes, or messaging someone new. It cannot change its own kind or turn those pauses off — a human owner must. Desk AIs draft. Humans Yes / Stop / Kill. SI prepares the work. A person still verifies. Collect stays HOLD.",
      ask: "What is an SI account on AIA?"
    },
    "pipes": {
      title: "Connections",
      body: "Webhook is live. Search a site. Log in opens the vendor. Named vendors wait on keys + Yes. AIA does not send.",
      ask: "What is a connection on this desk?"
    },
    "week-shop": {
      title: "Home, shop, or both",
      body: "Type a shop or tap a chip. The five steps show that week. Collect stays HOLD. You still tap Yes.",
      ask: "How do I see How on my week?"
    },
    "practice-card": {
      title: "Practice card",
      body: "Stays on this phone. DEMO names. A real card only leaves when you copy it, text it, email it, or hand it off.",
      ask: "Is the practice card a real job?"
    },
    "drop-title": {
      title: "Title",
      body: "Short name for the card. Required to drop. Lands on this queue. You still tap Yes or Stop. Nobody sends money from here.",
      ask: "What title do I put on a Drop?"
    },
    "drop-need": {
      title: "What do you need?",
      body: "A task, an errand, a list, an idea, or a project in your words. It becomes a card. Yes / Stop stay human.",
      ask: "What do I type in What do you need?"
    },
    "drop-who": {
      title: "I am",
      body: "Family, friend, helper, or staff. Stamps who dropped the card. Public drop never sees money, Stop, or People. You still tap Yes or Stop.",
      ask: "What does I am mean on Drop?"
    },
    "drop-kind": {
      title: "What is it?",
      body: "Tap a kind. The card uses that shape. Lands on this queue. You still tap Yes or Stop. Nobody sends money from here.",
      ask: "What kind do I pick on Drop?"
    },
    "drop-phone": {
      title: "Phone",
      body: "Optional number on the card so a person can call or text later. Desk does not dial or send from here. You still tap Yes before anything leaves.",
      ask: "Why does Drop ask for a phone?"
    },
    "drop-photo": {
      title: "Photos, documents, or video",
      body: "Optional. Up to 8 files — photos, docs, HTML, short video. Each under 8MB. They ride on the card. Lands on this queue. You still tap Yes or Stop. Nobody sends money from here.",
      ask: "Do files on Drop leave the desk?"
    },
    "drop-paste": {
      title: "Paste the data",
      body: "Paste a name, phone, when, or amount. A Desk AI drafts the card from it. Lands on this queue. You still tap Yes or Stop before anything leaves. Nobody sends from here.",
      ask: "What do I paste on Put data on?"
    },
    "drop-tell": {
      title: "What should a Desk AI draft?",
      body: "Tell a Desk AI the next draft. It stays on the card. You still tap Yes or Stop. Nobody sends money from here.",
      ask: "What do I tell a Desk AI on Put data on?"
    },
    "drop-kind-need": {
      title: "What is needed",
      body: "Extra note for this kind. Lands on the card. You still tap Yes or Stop. Nobody sends money from here.",
      ask: "What do I put in What is needed on Drop?"
    },
    "drop-kind-when": {
      title: "When",
      body: "Optional time on the card. Friday 3pm. Lands on this queue. You still tap Yes before anything leaves. Nobody sends from here.",
      ask: "What does When mean on Drop?"
    },
    "drop-outcome": {
      title: "Preferred outcome",
      body: "What a Desk AI should draft next. Still a draft. You still tap Yes or Stop. Nobody sends money from here.",
      ask: "What does Preferred outcome mean on Drop?"
    },
    "drop-kind-where": {
      title: "Where",
      body: "Optional place on the card. School, shop, or house. Lands on this queue. You still tap Yes before anything leaves. Nobody sends from here.",
      ask: "What does Where mean on Drop?"
    },
    "drop-kind-who-for": {
      title: "Who it is for",
      body: "Optional name on the card. Who this drop is for. Lands on this queue. You still tap Yes or Stop. Nobody sends money from here.",
      ask: "What does Who it is for mean on Drop?"
    },
    "drop-kind-from": {
      title: "From",
      body: "Optional start place on the card. Practice, school, or house. Lands on this queue. You still tap Yes before anything leaves. Nobody sends from here.",
      ask: "What does From mean on Drop?"
    },
    "drop-kind-amount": {
      title: "Amount note",
      body: "Optional number on the card. A note, not a charge. Lands on this queue. You still tap Yes before anything leaves. Nobody sends money from here.",
      ask: "What does Amount note mean on Drop?"
    },
    "drop-kind-callback": {
      title: "Callback number",
      body: "Optional number on the card so a person can call or text later. Desk does not dial or send from here. You still tap Yes before anything leaves.",
      ask: "Why does this kind ask for a callback number?"
    },
    "support-title": {
      title: "Title",
      body: "Short name for the problem. Ask AIA answers first. Need a person? Drop a card on the AIA Admin desk.",
      ask: "What title do I put on Help?"
    },
    "support-broke": {
      title: "What broke",
      body: "What happened, which page, what you already tried. This chat stays draft / help. A person taps Yes or Stop if a card is dropped.",
      ask: "What do I write in What broke?"
    },
    "support-page": {
      title: "Which page",
      body: "The path you were on — /desk, /drop, /login. Helps the desk find it. Optional.",
      ask: "Which page do I name on Help?"
    },
    "more-find": {
      title: "Find on More",
      body: "Type a word to narrow this list. Clear the box to see all. You still tap Yes or Stop.",
      ask: "How do I find something on More?"
    },
    "more-account": {
      title: "Your account",
      body: "Photo, name, phones on this account, export the book, leave this phone or every phone. Sign-in codes stay on your phone.",
      ask: "What is on Your account?"
    },
    "more-desks": {
      title: "Your desks",
      body: "Desks this account can open. See the seat. Leave anytime.",
      ask: "What are Your desks?"
    },
    "more-people": {
      title: "People",
      body: "Search @handle. Invite them to this desk. They Accept. Nothing sends from here.",
      ask: "What does People do?"
    },
    "more-admin": {
      title: "Account book",
      body: "Tickets and helper taps. Owner book. Nothing sends from here.",
      ask: "What is the Account book?"
    },
    "more-queue": {
      title: "Queue",
      body: "Real cards. Empty stays empty. Talk, Yes, or Stop. You can Reply on this desk. If a named desk AI is not on this desk, the card says so. Nothing sends from here.",
      ask: "How does the Queue work?"
    },
    "more-drop": {
      title: "Drop",
      body: "Pick a desk. Drop a task, an errand, a list, or an idea. You still tap Yes or Stop. Nothing sends from here.",
      ask: "What do I Drop?"
    },
    "draft-pack": {
      title: "Draft a pack",
      body: "Say or type what you want. Tap Draft a pack to see it first. Yes saves it on this desk. Stop clears the draft."
    },
    "more-create": {
      title: "Create",
      body: "Start work. Yes puts a card on the queue. Open this card. You still tap Yes or Stop.",
      ask: "What is Create?"
    },
    "more-history": {
      title: "History",
      body: "What this desk did — real cards only. If a named desk AI is not on this desk, the card says so. You can read the back-and-forth on the card. Give is the file. Update is install again. Nothing sends from here.",
      ask: "What is History?"
    },
    "more-pipes": {
      title: "Pipes",
      body: "Search any site. A hook writes a card. You still tap Yes or Stop.",
      ask: "What are Pipes?"
    },
    "more-rules": {
      title: "Rules",
      body: "Lives here, not on the tab bar. When something should wait. Fresh desks start empty. You still tap Yes or Stop.",
      ask: "What are Rules?"
    },
    "more-studio": {
      title: "Creators Studio",
      body: "Build and share packs on this desk. You still tap Yes or Stop.",
      ask: "What is Creators Studio?"
    },
    "more-packs": {
      title: "Packs",
      body: "Try it on this desk. Install pack with Yes. You still tap Yes or Stop.",
      ask: "How do Packs work?"
    },
    "more-help": {
      title: "Help",
      body: "Four steps are in Help. You still tap Yes or Stop.",
      ask: "Where do I start in Help?"
    },
    "more-world": {
      title: "Getting started",
      body: "How to start on this desk. Name it, invite a helper, then Drop or Install pack.",
      ask: "How do I start on this desk?"
    },
    "more-faq": {
      title: "FAQ",
      body: "Short answers. Install pack or Give pack with Yes. You still tap Yes or Stop.",
      ask: "What does the FAQ cover?"
    },
    "more-onboard": {
      title: "Onboard this desk",
      body: "Copy the incoming link. Name the desk. Invite a helper. Drop or Install pack.",
      ask: "How do I onboard this desk?"
    },
    "more-sell": {
      title: "Selling packs",
      body: "A buyer uses their own sign-in. This is not legal advice.",
      ask: "How does someone else use a pack?"
    },
    "more-worth": {
      title: "When a pack is worth it",
      body: "Worth it when the same work keeps coming back, and you can still do it by hand.",
      ask: "When is a pack worth it?"
    },
    "more-build": {
      title: "Build a pack",
      body: "A Desk AI drafts. You still tap Yes or Stop.",
      ask: "How do I build a pack?"
    },
    "more-first-pack": {
      title: "First .aia pack",
      body: "Write the first pack in Studio. You still tap Yes or Stop.",
      ask: "How do I write my first pack?"
    },
    "more-queue-runs": {
      title: "How the queue runs",
      body: "Work comes in, a rule drafts a card, you tap Yes or Stop.",
      ask: "How does the queue run?"
    },
    "more-desk-cards": {
      title: "Desk cards",
      body: "A named desk AI drafts a card. An installed pack shapes it — no pack pick on every Drop. You still tap Yes or Stop.",
      ask: "What is on a desk card?"
    },
    "more-inbound": {
      title: "Mail in",
      body: "Mail in can write a card.",
      ask: "How does mail in work?"
    },
    "more-support": {
      title: "Talk to AIA",
      body: "Tell AIA a problem. It can become a card. You still tap Yes or Stop.",
      ask: "How do I talk to AIA?"
    },
    "more-legal": {
      title: "Legal",
      body: "What AIA does not do. This is not legal advice.",
      ask: "What does Legal cover?"
    },
    "more-status": {
      title: "Status",
      body: "What is live on this desk. Orange means wait.",
      ask: "What does Status show?"
    },
    "more-terminals": {
      title: "Terminals",
      body: "This account is the master terminal. Open a terminal, then a person's desk or a project's desk, to work tasks and jobs. Yes, Stop, and Kill stay yours.",
      ask: "What is a terminal?"
    }
  };

  function pageFrom() {
    var p = (location.pathname || "").replace(/\/+$/, "").split("/").pop() || "index";
    return p.replace(/\.html$/, "") || "index";
  }

  function context(id) {
    var tip = TIPS[id] || {};
    return {
      field: id || "",
      title: tip.title || "",
      tip: tip.body || "",
      ask: tip.ask || "I need more on this desk.",
      page: pageFrom()
    };
  }

  function askHref(id) {
    var ctx = context(id);
    return "/support?ask=" + encodeURIComponent(ctx.ask || "") +
      "&field=" + encodeURIComponent(ctx.field || "") +
      "&tip=" + encodeURIComponent(ctx.tip || "") +
      "&from=" + encodeURIComponent(ctx.page || "");
  }

  /* Watch how: only these tips have a how-to page (static, /watch/<topic>). Every other tip shows no Watch how. */
  var WATCH = {
    "drop-work": ["drop-kind", "drop-title", "drop-need", "drop-who", "drop-phone", "drop-kind-when", "drop-outcome", "more-drop", "talk"],
    "drop-file": ["drop-photo"],
    "draft-pack": ["more-create", "more-build", "desk-ai", "draft-pack"],
    "yes-stop": ["card-taps", "yes-stop-kill", "needs-you", "more-queue"],
    "sign-in": ["desk-name", "desk-code", "email", "password", "open-desk"]
  };
  var WATCH_BY_TIP = {};
  Object.keys(WATCH).forEach(function (topic) {
    WATCH[topic].forEach(function (id) { WATCH_BY_TIP[id] = topic; });
  });

  function watchHref(id) {
    var topic = Object.prototype.hasOwnProperty.call(WATCH_BY_TIP, id) ? WATCH_BY_TIP[id] : "";
    return topic ? "/watch/" + topic : "";
  }

  var pop = null;
  var lastBtn = null;

  function close(restoreFocus) {
    var back = lastBtn;
    if (pop && pop.parentNode) pop.parentNode.removeChild(pop);
    pop = null;
    if (back) back.setAttribute("aria-expanded", "false");
    lastBtn = null;
    if (restoreFocus === true && back && typeof back.focus === "function") back.focus();
  }

  function place(btn) {
    if (!pop) return;
    var r = btn.getBoundingClientRect();
    var w = Math.min(320, (window.innerWidth || 360) - 16);
    var left = Math.max(8, Math.min(r.left, (window.innerWidth || 360) - w - 8));
    var top = r.bottom + 8;
    if (top + 180 > (window.innerHeight || 600)) top = Math.max(8, r.top - 188);
    pop.style.left = left + "px";
    pop.style.top = top + "px";
    pop.style.width = w + "px";
  }

  function open(btn) {
    var id = btn.getAttribute("data-aia-tip");
    var tip = TIPS[id];
    if (!tip) return;
    close();
    // A button marked data-aia-nowatch shows no Watch how (the page is for people who have no desk yet).
    var watch = btn.hasAttribute("data-aia-nowatch") ? "" : watchHref(id);
    pop = document.createElement("div");
    pop.className = "aia-tip-pop";
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", tip.title);
    pop.innerHTML =
      "<h3></h3><p></p>" +
      "<div class=\"aia-tip-acts\">" +
      "<a class=\"ask\" href=\"\">Ask AIA</a>" +
      (watch ? "<a class=\"watch\" href=\"\">Watch how</a>" : "") +
      "<button type=\"button\" class=\"got\">Got it</button>" +
      "</div>";
    pop.querySelector("h3").textContent = tip.title;
    pop.querySelector("p").textContent = tip.body;
    var ask = pop.querySelector(".ask");
    ask.href = askHref(id);
    ask.addEventListener("click", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      location.href = askHref(id);
    });
    if (watch) pop.querySelector(".watch").href = watch;
    pop.querySelector(".got").addEventListener("click", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      close(true);
    });
    document.body.appendChild(pop);
    lastBtn = btn;
    btn.setAttribute("aria-expanded", "true");
    place(btn);
    var first = pop.querySelector("a, button");
    if (first && typeof first.focus === "function") first.focus({ preventScroll: true });
  }

  function keep(ev) {
    if (!pop || ev.key !== "Tab") return;
    var items = pop.querySelectorAll("a, button");
    if (!items.length) return;
    var head = items[0];
    var tail = items[items.length - 1];
    if (ev.shiftKey && document.activeElement === head) { ev.preventDefault(); tail.focus(); }
    else if (!ev.shiftKey && document.activeElement === tail) { ev.preventDefault(); head.focus(); }
  }

  function onDoc(ev) {
    var t = ev.target;
    if (!t || !t.closest) return;
    var btn = t.closest("[data-aia-tip]");
    if (btn) {
      ev.preventDefault();
      ev.stopPropagation();
      if (lastBtn === btn && pop) close();
      else open(btn);
      return;
    }
    if (pop && !t.closest(".aia-tip-pop")) close();
  }

  var INFO = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path fill="currentColor" d="M11 10h2v7h-2zM11 7h2v2h-2z"/></svg>';

  function paintTips() {
    var nodes = document.querySelectorAll("button.aia-tip");
    for (var i = 0; i < nodes.length; i++) {
      var btn = nodes[i];
      if (btn.getAttribute("data-tip-painted") === "1") continue;
      if (!btn.getAttribute("aria-expanded")) btn.setAttribute("aria-expanded", "false");
      btn.textContent = "";
      btn.insertAdjacentHTML("afterbegin", INFO);
      btn.setAttribute("data-tip-painted", "1");
    }
  }

  function bind() {
    paintTips();
    document.addEventListener("click", onDoc);
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") close(true);
      else keep(ev);
    });
    window.addEventListener("resize", function () {
      if (pop && lastBtn) place(lastBtn);
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
  else bind();

  window.AIATip = { tips: TIPS, context: context, askHref: askHref, watchHref: watchHref, close: close, paint: paintTips };
})();
