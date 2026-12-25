const { cors, mem, save, readBody, personOf, isOwner, ensureRules, log, catalog, flattenWorkflows, publicWorkflow, RULE_MAX, PROVIDERS, configured, deskAccountIdOf } = require("./_lib");
const cards = require("./_account-connect");
const { studioDraft, pickDrafter } = require("./_grok");
const ais = require("./_ais");
const net = require("./_aia-net");
const installHistory = require("./_install-history");
const useCategories = require("./_use-categories");

const OFFICIAL = [
  { id: "home", name: "Home & family", type: "work", family: "Automate It Away", aisle: "Home", official: true, price: 0, use: "ok", does: "Reminders, chores, school, same-day.", features: ["reminder", "calendar", "same-day cap"], kinds: ["chore", "school", "pickup", "repair"], useCategories: ["Community", "Personal Blog/Website"] },
  { id: "consign", name: "Consignment & resale", type: "work", family: "Consign It Away", aisle: "Consign", official: true, price: 0, use: "ok", does: "Photo in. Listing draft. Collect HOLD until Yes + a real money pipe.", features: ["listing draft", "title hold", "collect hold"], kinds: ["list", "title", "payout"], useCategories: ["Shopping & Retail"] },
  { id: "quote", name: "Insurance", type: "work", family: "Quote It Away", aisle: "Insurance", official: true, price: 0, use: "ok", does: "Fact-find and packet draft. Bind stays off.", features: ["packet draft", "bind off desk", "year-2 review"], kinds: ["lead", "quote", "call", "review"], face: "Insurance", packId: "vita", useCategories: ["Financial Services & Banking", "Professional Services & Self-Promotion"] },
  { id: "qia", name: "Quote ops", type: "work", family: "Quote It Away", aisle: "Insurance", official: true, price: 0, use: "ok", does: "Intake, agent match, 7-day vetting, nudges, billing alerts, admin exceptions. Bind off. Collect HOLD.", features: ["quote match", "7-day vetting", "ops digests", "collect hold"], kinds: ["intake", "match", "vetting", "nudge", "billing", "admin"], face: "Quote ops", useCategories: ["Financial Services & Banking", "Professional Services & Self-Promotion"] },
  { id: "fund", name: "Fund raise", type: "work", family: "Fund It Away", aisle: "Fund", official: true, price: 0, use: "ok", does: "Campaign draft. Credit waits on the owner.", features: ["campaign draft", "credit wait"], kinds: ["raise", "credit"], useCategories: ["Charitable & Non-Profit: Local & Community Organizations", "Financial Services & Banking"] },
  { id: "land", name: "Land lot", type: "work", family: "Land", aisle: "Land", official: true, price: 0, use: "ok", does: "Lot note. Flood and title wait.", features: ["lot note", "flood wait", "title wait"], kinds: ["lot", "flood", "survey", "title"], useCategories: ["Real Estate"] },
  { id: "aia", name: "AIA Help", type: "work", family: "Automate It Away", aisle: "AIA", official: true, price: 0, use: "ok", does: "World problem in. Card on the AIA Admin Desk. You tap.", features: ["talk drop", "ticket card", "draft reply"], kinds: ["broke", "login", "desk", "account", "pack", "pipe", "idea"], face: "AIA Help", useCategories: ["Web Services & Applications", "Responsible AI"] },
  { id: "aia-adoption", name: "Try it on this desk", type: "work", family: "Automate It Away", aisle: "AIA", official: true, price: 0, use: "ok", does: "Try first. Drop real work. Workers tap Yes or Stop. Open packs customize this desk. Drafts stay on the card.", features: ["try-first", "worker-first", "open packs", "secure-by-design"], kinds: ["task", "errand", "idea", "project"], useCategories: ["Web Services & Applications", "Best Practices"] },
  { id: "aia-implement", name: "Four steps on this desk", type: "work", family: "Automate It Away", aisle: "AIA", official: true, price: 0, use: "ok", does: "Find the leaks. Hook the pipes. Name a desk AI. You still tap. Collect stays HOLD.", features: ["four-steps", "audit", "pipes", "desk AI", "guardrails"], kinds: ["leak", "pipe", "agent", "guard"], useCategories: ["Web Services & Applications", "Best Practices", "Responsible Innovation"] },
  { id: "meta", name: "Meta.aia Official World Pack", type: "work", family: "Meta.aia", aisle: "Meta", official: true, price: 0, use: "ok", does: "Name your desk. Meta + Claude draft. You decide. The card is the UI. Collect stays HOLD.", features: ["meta draft", "claude included", "per-card UI", "worker webhook", "collect hold"], kinds: ["lead", "house", "shop", "office", "front-desk", "setup", "support", "content"], face: "Meta.aia", aia: "meta.aia", useCategories: ["Web Services & Applications", "Best Use of AI", "Responsible AI"] },
  { id: "meta-gemini", name: "Meta.aia + Gemini", type: "work", family: "Meta.aia", aisle: "Meta", official: true, price: 0, use: "ok", does: "Gemini desk AIs draft beside Meta. You pick. Bind your Google AI key on Pipes. Collect stays HOLD.", features: ["gemini draft", "gemini included", "per-card UI", "collect hold"], kinds: ["lead", "support", "content"], face: "Gemini", aia: "meta-gemini.aia", useCategories: ["Web Services & Applications", "Best Use of AI"] },
  { id: "grok", name: "Grok.aia", type: "work", family: "Grok.aia", aisle: "Grok", official: true, price: 0, use: "ok", does: "Grok.aia runs desk jobs on the queue to Draft Ready. One job per reply. You tap Yes or Stop. Bind your xAI key on Pipes. Collect stays HOLD.", features: ["grok.aia", "job queue", "execute prepare", "collect hold"], kinds: ["job", "lead", "support", "automation"], face: "Grok.aia", aia: "grok.aia", useCategories: ["Web Services & Applications", "Best Use of AI", "Responsible AI"] },
  { id: "meta-grok-build", name: "Meta.aia + Grok Build", type: "work", family: "Meta.aia", aisle: "Meta", official: true, price: 0, use: "ok", does: "Meta satellite for grok.aia — desk jobs to Draft Ready. You tap Yes or Stop. Bind your xAI key on Pipes. Collect stays HOLD.", features: ["grok.aia", "job queue", "execute prepare", "collect hold"], kinds: ["job", "lead", "support", "automation"], face: "Grok Build", aia: "meta-grok-build.aia", useCategories: ["Web Services & Applications", "Best Use of AI", "Technical Achievement"] }
];

const COLORS = [
  { id: "color-teal", name: "Teal", type: "cosmetic", family: "AIA", aisle: "Color", official: true, price: 0, use: "try", does: "Color on this phone." },
  { id: "color-harvest", name: "Harvest", type: "cosmetic", family: "AIA", aisle: "Color", official: true, price: 0, use: "try", does: "Color on this phone." },
  { id: "color-night", name: "Night", type: "cosmetic", family: "AIA", aisle: "Color", official: true, price: 0, use: "try", does: "Color on this phone." },
  { id: "color-slate", name: "Slate", type: "cosmetic", family: "AIA", aisle: "Color", official: true, price: 0, use: "try", does: "Color on this phone." }
];

const PACK_FILES = {
  home: function () { return require("../packs/home.json"); },
  consign: function () { return require("../packs/consign.json"); },
  vita: function () { return require("../packs/vita.json"); },
  qia: function () { return require("../packs/qia.json"); },
  fund: function () { return require("../packs/fund.json"); },
  land: function () { return require("../packs/land.json"); },
  aia: function () { return require("../packs/aia.json"); },
  "aia-adoption": function () { return require("../packs/aia-adoption.json"); },
  "aia-implement": function () { return require("../packs/aia-implement.json"); },
  meta: function () { return require("../packs/meta.json"); },
  "meta-world-desk": function () { return require("../packs/meta-world-desk.json"); },
  "meta-house": function () { return require("../packs/meta-house.json"); },
  "meta-shop": function () { return require("../packs/meta-shop.json"); },
  "meta-front-desk": function () { return require("../packs/meta-front-desk.json"); },
  "meta-office": function () { return require("../packs/meta-office.json"); },
  "meta-automations-account": function () { return require("../packs/meta-automations-account.json"); },
  "meta-creator-studio": function () { return require("../packs/meta-creator-studio.json"); },
  "meta-setup": function () { return require("../packs/meta-setup.json"); },
  "meta-claude": function () { return require("../packs/meta-claude.json"); },
  "meta-gemini": function () { return require("../packs/meta-gemini.json"); },
  "meta-grok-build": function () { return require("../packs/meta-grok-build.json"); },
  grok: function () { return require("../packs/grok.json"); }
};

function wantedRows() {
  try {
    const file = require("../packs/wanted.json");
    return (file.packs || []).map(function (p) {
      return {
        id: p.id,
        name: p.name,
        type: "wanted",
        family: p.family || "Wanted",
        aisle: p.aisle || "Wanted",
        official: false,
        wanted: true,
        price: 0,
        use: "make",
        does: p.does,
        face: p.face || p.name,
        kinds: p.kinds || [],
        features: ["Make this pack"],
        href: "/create?kind=pack&idea=" + p.id
      };
    });
  } catch (e) {
    return [];
  }
}

function ensurePacks() {
  if (!Array.isArray(mem.packs)) mem.packs = [];
  return mem.packs;
}

function listedCreatorPacks(includeDrafts, workspace) {
  return ensurePacks().filter(function (p) {
    if (!p || !p.id) return false;
    const st = String(p.status || "draft").toLowerCase();
    const vis = String(p.visibility || st).toLowerCase();
    if (includeDrafts && workspace && p.workspace === workspace) return true;
    if (vis === "private" || st === "private" || st === "draft") return false;
    return st === "listed" || st === "published" || st === "submitted";
  });
}

function allPacks(opts) {
  const extra = listedCreatorPacks(opts && opts.mine, opts && opts.workspace);
  return OFFICIAL.concat(wantedRows(), COLORS, extra);
}

function grokStudio() {
  return {
    id: "grok",
    name: "Grok · AIA Studio",
    sku: false,
    product: "aia",
    role: "creator",
    does: "First-class creator on Creators Studio. Same AIA account — not a second SKU. Drafts packs and named desk AIs. Can list an ask. Collect stays HOLD. Packs land on this desk.",
    href: "/dev",
    market: "/market?creator=grok"
  };
}

function isGrokPack(p) {
  if (!p) return false;
  const who = [p.creatorId, p.authoredBy, p.source, p.creator].join(" ").toLowerCase();
  return /\bgrok\b/.test(who);
}


function packOwnedIds(p) {
  const ids = [];
  if (!p) return ids;
  if (p.id) ids.push(String(p.id));
  if (p.packId && String(p.packId) !== String(p.id)) ids.push(String(p.packId));
  return ids;
}

function accountOwnsPack(acc, p) {
  if (!acc) return false;
  const ids = packOwnedIds(p);
  if (!ids.length) return false;
  const rows = Array.isArray(acc.packsOwned) ? acc.packsOwned : [];
  return rows.some(function (r) {
    const id = r && (r.id || r);
    return id && ids.indexOf(String(id)) >= 0;
  });
}

function recordPackOwned(acc, pack, shop) {
  if (!acc || !pack) return;
  const id = String(pack.id || pack.packId || "");
  if (!id) return;
  if (!Array.isArray(acc.packsOwned)) acc.packsOwned = [];
  if (accountOwnsPack(acc, pack)) return;
  acc.packsOwned.push({
    id: id,
    at: new Date().toISOString(),
    desk: (shop && shop.slug) || ""
  });
}

function saidYes(body) {
  const t = String(body && body.confirm != null ? body.confirm : "").trim().toLowerCase();
  return t === "yes";
}

function accountForPackRead(req, workspace) {
  if (!req || !workspace) return null;
  const found = personOf(req, workspace);
  if (!found || !found.workspace || !found.person) return null;
  const id = deskAccountIdOf(found.workspace);
  if (!id) return null;
  return (mem.accounts || []).find(function (a) { return a && a.id === id; }) || null;
}

function packUseCategoriesOf(p) {
  const raw = [].concat(
    p && p.useCategories || [],
    p && p.useCategory ? [p.useCategory] : [],
    p && p.categories || []
  );
  return useCategories.normalizeList(raw);
}

function publicPack(p, acc) {
  if (!p) return null;
  const ask = Number(p.ask != null ? p.ask : p.price) || 0;
  const priced = !!(p.priced || ask > 0);
  const bots = Array.isArray(p.bots) ? p.bots : [];
  const deskAis = ais.normalizeAis([].concat(p.ais || [], bots), p.workspace);
  const rules = Array.isArray(p.rules) ? p.rules : [];
  const hold = collectHoldOf(p);
  const grok = isGrokPack(p);
  const vis = String(p.visibility || p.status || "").toLowerCase();
  const listed = vis === "listed" || vis === "published" || vis === "submitted" || (!p.official && (p.status === "listed" || p.status === "published" || p.status === "submitted"));
  const cats = packUseCategoriesOf(p);
  return {
    id: p.id,
    name: p.name,
    type: p.type || "work",
    family: p.family || p.niche || p.creator || "",
    aisle: p.aisle || p.niche || "Creator",
    official: !!p.official,
    wanted: !!p.wanted,
    priced: priced,
    price: ask,
    ask: ask,
    use: p.use || (priced ? "hold" : "ok"),
    does: p.does,
    face: p.face || p.name,
    features: p.features || [],
    kinds: Array.isArray(p.kinds) ? p.kinds : String(p.kinds || "").split(/[,;]+/).map(function (s) { return s.trim(); }).filter(Boolean),
    useCategories: cats,
    useCategory: cats[0] || null,
    creator: grok ? "Grok · AIA Studio" : (p.creator || (p.official ? "AIA" : p.workspace || "Listed creator")),
    creatorId: grok ? "grok" : (p.creatorId || p.workspace || (p.official ? "aia" : p.id)),
    authoredBy: grok ? "grok" : (p.authoredBy || "owner"),
    status: p.status || (p.official ? "listed" : "draft"),
    visibility: p.official ? "listed" : (p.wanted ? "wanted" : (vis === "private" || vis === "draft" ? "private" : (listed ? "listed" : (p.status || "draft")))),
    private: !p.official && !p.wanted && (vis === "private" || vis === "draft"),
    bots: deskAis.length || bots.length,
    botRows: (deskAis.length ? deskAis : bots).slice(0, 3),
    ais: deskAis.length,
    aiRows: deskAis.slice(0, 3).map(ais.publicAi),
    rules: rules.length,
    ruleRows: rules.slice(0, 8),
    workflows: Array.isArray(p.workflows) ? p.workflows.length : (Array.isArray(p.sequences) ? p.sequences.length : 0),
    workflowRows: safeWorkflows([].concat(p.workflows || [], p.sequences || [])).slice(0, 4),
    dropHint: p.dropHint || "",
    queue: p.queue || null,
    collect: priced ? "hold" : "none",
    collectHold: hold,
    pipeMissing: !!(priced && !hold.pipe),
    charged: false,
    href: p.href || (p.type === "wanted" ? "/create?kind=pack&idea=" + p.id : "/market?pack=" + p.id),
    aia: (function () {
      const named = net.of(p.aia || p.aiaName || p.file || p.id || p.name, p.id || p.name);
      return named.name;
    })(),
    file: (function () {
      const named = net.of(p.aia || p.aiaName || p.file || p.id || p.name, p.id || p.name);
      return named.file;
    })(),
    internet: net.INTERNET,
    chain: false,
    owned: accountOwnsPack(acc, p),
    registry: net.publicNet(net.of(p.aia || p.id || p.name, p.id)).registry
  };
}

function findPack(id, opts) {
  const want = String(id || "").toLowerCase();
  if (want === "vita" || want === "insurance" || want === "quoteitaway") {
    return allPacks(opts).find(function (p) { return p.id === "quote"; });
  }
  if (want === "qia" || want === "quote-ops" || want === "quoteops") {
    return allPacks(opts).find(function (p) { return p.id === "qia"; });
  }
  if (
    want === "meta" ||
    want === "meta.aia" ||
    want === "meta-ready" ||
    want === "meta-world-desk" ||
    want === "meta-official" ||
    want === "meta-official-claude-included" ||
    want === "meta-claude"
  ) {
    const meta = allPacks(opts).find(function (p) { return p.id === "meta"; });
    if (meta) return meta;
  }
  if (
    want === "meta-gemini" ||
    want === "gemini" ||
    want === "meta-official-gemini-included" ||
    want === "meta-gemini.aia"
  ) {
    const gemini = allPacks(opts).find(function (p) { return p.id === "meta-gemini"; });
    if (gemini) return gemini;
  }
  if (
    want === "grok" ||
    want === "grok.aia" ||
    want === "grok-build" ||
    want === "meta-grok-build" ||
    want === "meta-official-grok-build" ||
    want === "meta-grok-build.aia"
  ) {
    const grok = allPacks(opts).find(function (p) { return p.id === "grok"; });
    if (grok) return grok;
  }
  return allPacks(opts).find(function (p) {
    if (!p) return false;
    if (p.id === want || String(p.name || "").toLowerCase() === want) return true;
    const named = net.of(p.aia || p.aiaName || p.file || p.id || p.name, p.id);
    return named.name === want || named.label === want.replace(/\.aia$/, "") || named.file === want;
  }) || null;
}

function searchPacks(q, opts) {
  const term = String(q || "").trim().toLowerCase();
  const acc = opts && opts.account;
  const useFilter = opts && (opts.useCategory || opts.category || opts.use);
  let rows = allPacks(opts).map(function (p) { return publicPack(p, acc); }).filter(Boolean);
  if (useFilter) {
    rows = rows.filter(function (p) {
      return useCategories.matchesFilter(p.useCategories, useFilter);
    });
  }
  if (!term) return rows;
  return rows.filter(function (p) {
    const catBlob = useCategories.blobOf(p.useCategories);
    return [p.id, p.name, p.family, p.aisle, p.does, p.face, p.creator, p.aia, p.file, catBlob].join(" ").toLowerCase().indexOf(term) >= 0;
  });
}

function loadOfficialFile(id) {
  const key = id === "quote" || id === "insurance" ? "vita" : String(id || "");
  const load = PACK_FILES[key];
  if (load) {
    try { return load(); } catch (e) { return null; }
  }
  try { return require("../packs/" + key + ".json"); } catch (e) { return null; }
}

// A money pipe can take a payment. Checkout, and every required setting present.
// A webhook only receives messages. An empty env list never counts.
function moneyPipeLive() {
  return (catalog() || []).some(function (p) {
    if (!p || !p.id) return false;
    const spec = PROVIDERS[p.id];
    if (!spec || !Array.isArray(spec.env) || spec.env.length === 0) return false;
    if ((spec.acts || []).indexOf("checkout") < 0) return false;
    return configured(p.id);
  });
}

function collectHoldOf(pack) {
  const ask = Number(pack && (pack.ask != null ? pack.ask : pack.price)) || 0;
  const pipe = moneyPipeLive();
  if (!(pack && (pack.priced || ask > 0))) {
    return { hold: true, charged: false, ask: 0, pipe: pipe ? "live" : null, note: "Packs never Collect on their own. Owner Yes still required." };
  }
  return {
    hold: true,
    charged: false,
    ask: ask,
    pipe: pipe ? "live" : null,
    note: pipe
      ? "Ask $" + ask + " is listed. Collect stays HOLD until a person taps Yes."
      : "Ask $" + ask + " is listed. No money pipe on this desk. Collect stays HOLD. Orange until Square or a live webhook is connected."
  };
}

function safeRules(rows) {
  return (rows || []).filter(function (r) {
    const blob = JSON.stringify(r || {});
    return !/\$250|over \$250|placeholder=\"250\"/i.test(blob);
  });
}

// Id, else name, else text. Raw text — pages paint the note with textContent.
function ruleCarryId(rule) {
  if (rule == null) return "";
  if (typeof rule === "string") return rule;
  if (rule.id != null && String(rule.id) !== "") return String(rule.id);
  if (rule.name != null && String(rule.name) !== "") return String(rule.name);
  return String(rule.text == null ? "" : rule.text);
}

function splitPackRules(rows) {
  const list = rows || [];
  return {
    kept: list.slice(0, RULE_MAX),
    notKept: list.slice(RULE_MAX).map(ruleCarryId)
  };
}

function rulesNotKeptLine(ids) {
  if (!ids || !ids.length) return "";
  return "This desk keeps up to 8 rules from a pack. Not kept: " + ids.join(", ") + ".";
}

// Pack AIs stop at 3 and the save still succeeds (normalizeAis). Rules match that:
// keep the first 8 and say which were left off, instead of refusing the pack.
function rulesCarryWarning(ids) {
  if (!ids || !ids.length) return "";
  return "A pack can carry up to 8 rules. Not kept: " + ids.join(", ") + ".";
}

function withRulesNote(note, ids) {
  const line = rulesNotKeptLine(ids);
  if (!line) return note;
  return note ? (note + " " + line) : line;
}

function safeWorkflows(rows) {
  return (rows || []).map(publicWorkflow).filter(Boolean).filter(function (wf) {
    const blob = JSON.stringify(wf || {});
    return !/\$250|over \$250|placeholder=\"250\"/i.test(blob);
  }).slice(0, 8);
}

function listingOf(id, opts) {
  const row = findPack(id, opts);
  if (!row) return null;
  const file = row.official ? loadOfficialFile(row.packId || row.id) : null;
  const out = publicPack(row, opts && opts.account);
  out.included = (file && file.qualify) || row.features || [];
  out.how = (file && file.how) || {
    capture: "Drop the facts this pack named.",
    qualify: "Rules Cap or Wait on the words that matter.",
    do: "AIA drafts. A person still taps Yes or Stop.",
    collect: "Collect stays HOLD until Yes and a live money pipe.",
    follow: "The card stays on History until it is done."
  };
  if (typeof out.how !== "object") out.how = { do: String(out.how) };
  out.rules = safeRules((file && file.rules) || row.rules || []);
  out.ruleRows = out.rules;
  out.workflows = safeWorkflows([].concat((file && (file.workflows || file.sequences)) || [], row.workflows || [], row.sequences || []));
  out.workflowRows = out.workflows;
  out.sequences = out.workflows;
  out.rails = (file && file.rails) || [];
  out.queue = (file && file.queue) || row.queue || null;
  out.never = ["send", "stop", "pay"];
  out.collectHold = collectHoldOf(row);
  const fileAis = ais.normalizeAis([].concat((file && (file.ais || file.bots)) || [], row.ais || [], row.bots || []), row.workspace);
  out.ais = fileAis.length;
  out.aiRows = fileAis.slice(0, 3).map(ais.publicAi);
  out.bots = fileAis.length || out.bots;
  out.botRows = fileAis.length ? fileAis.slice(0, 3) : out.botRows;
  out.rails = (out.rails || []).concat(fileAis.length ? [ais.RAILS] : []);
  if (row.face) out.face = row.face;
  return out;
}

// A private Pack (not public/listed) is only downloaded by someone signed in on its owning desk.
// The desk slug (x-workspace, ?workspace, body) is not proof: personOf must find an open seat
// on that same desk through X-Pin, X-Session or the aia_session cookie.
function storedCreatorPack(row) {
  if (!row || !row.id || row.official || row.wanted) return null;
  return ensurePacks().find(function (p) { return p && p.id === row.id && p.workspace === row.workspace; }) || null;
}

function packIsPublic(p) {
  if (!p || !p.id) return false;
  if (p.official || p.wanted || p.type === "cosmetic") return true;
  const st = String(p.status || "draft").toLowerCase();
  const vis = String(p.visibility || st).toLowerCase();
  if (vis === "private" || st === "private" || st === "draft") return false;
  return st === "listed" || st === "published" || st === "submitted";
}

function signedInOnDesk(req, workspace) {
  if (!workspace) return false;
  const found = personOf(req, workspace);
  return !!(found && found.workspace && found.person && found.workspace.slug === workspace);
}

function privateDownloadDenied(req, row) {
  const stored = storedCreatorPack(row);
  if (!stored || packIsPublic(stored)) return false;
  return !signedInOnDesk(req, stored.workspace);
}

// A desk slug sent only in the body (or ?desk=) never selects a desk for downloads, so the
// private Pack is not found (404). When that slug names the Pack's own desk and the caller is
// not signed in there, answer the same 403 as a slug in the header.
function slugOnlyPrivateMiss(req, body, key) {
  const src = body || {};
  const q = req.query || {};
  const raw = src.workspace || src.desk || src.slug || q.desk || "";
  const ws = String(raw || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  if (!ws || !key) return false;
  const row = findPack(key, { mine: true, workspace: ws });
  return privateDownloadDenied(req, row);
}

function namedWorkspace(req) {
  const raw = req.headers["x-workspace"] || (req.query && req.query.workspace);
  if (raw == null || !String(raw).trim()) return "";
  return String(raw).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
}

function slugPack(name) {
  return String(name || "pack").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "pack";
}

function clipFaceSlot(slot) {
  if (!slot) return null;
  if (typeof slot === "string") {
    const label = clip(slot, 40);
    return label ? { label: label, key: "" } : null;
  }
  if (typeof slot === "object") {
    const key = clip(slot.key, 32);
    const label = clip(slot.label || slot.key, 40);
    if (!key && !label) return null;
    return { key: key, label: label || key };
  }
  return null;
}

function clipPackFace(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const who = clipFaceSlot(raw.who);
  const what = clipFaceSlot(raw.what);
  const when = clipFaceSlot(raw.when);
  const where = clipFaceSlot(raw.where);
  const how = clip(typeof raw.how === "string" ? raw.how : (raw.how && raw.how.label), 200);
  if (!who && !what && !when && !where && !how) return null;
  const out = {};
  if (who) out.who = who;
  if (what) out.what = what;
  if (when) out.when = when;
  if (where) out.where = where;
  if (how) out.how = how;
  return out;
}

function clip(s, n) {
  return String(s == null ? "" : s).trim().slice(0, n || 160);
}

function normalizeCreatorPack(body, workspace, person) {
  const name = clip(body.name || body.title, 48);
  if (!name) return { ok: false, error: "Name the pack first." };
  const id = clip(body.id, 40) || (slugPack(workspace) + "-" + slugPack(name));
  const ask = Number(body.ask || body.price || 0) || 0;
  const deskAis = ais.normalizeAis([].concat(body.ais || [], body.bots || []), workspace);
  const bots = deskAis.map(function (a) {
    return {
      name: a.name,
      crew: a.role,
      role: a.role,
      does: a.does,
      prompt: a.prompt,
      steps: a.steps,
      allow: a.allow,
      deny: a.deny,
      aia: a.aia,
      file: a.file,
      draftOnly: true,
      never: a.never
    };
  });
  const visRaw = String(body.visibility || body.share || "").toLowerCase();
  const vis = visRaw === "listed" || visRaw === "published" || visRaw === "submitted" || visRaw === "market"
    ? (visRaw === "market" ? "listed" : visRaw)
    : (visRaw === "private" ? "private" : "");
  const splitRules = splitPackRules(safeRules([].concat(body.rules || [], body.rule ? [{ text: String(body.rule) }] : [], flattenWorkflows(body))));
  const rules = splitRules.kept;
  const workflows = safeWorkflows([].concat(body.workflows || [], body.sequences || []));
  const queue = body.queue && typeof body.queue === "object" ? body.queue : {};
  const never = ["send", "stop", "pay", "bind"];
  const named = net.parseName(body.aia || body.aiaName || body.file || name, slugPack(name));
  if (!named.ok) return { ok: false, error: named.error };
  return {
    ok: true,
    rulesNotKept: splitRules.notKept,
    pack: {
      id: id,
      workspace: workspace,
      creator: (person && person.name) || workspace || "Listed creator",
      creatorId: workspace,
      name: name,
      aia: named.name,
      aiaLabel: named.label,
      file: named.file,
      internet: net.INTERNET,
      chain: false,
      owned: false,
      niche: clip(body.niche || body.family, 40),
      family: clip(body.family || body.niche || workspace, 40),
      aisle: clip(body.aisle || body.niche || "Creator", 24),
      useCategories: useCategories.normalizeList([].concat(
        body.useCategories || [],
        body.useCategory ? [body.useCategory] : [],
        body.categories || []
      )),
      does: clip(body.does, 200),
      fields: body.fields || [],
      kinds: body.kinds,
      rules: rules,
      rulesNotKept: splitRules.notKept,
      workflows: workflows,
      sequences: workflows,
      ask: ask,
      priced: ask > 0,
      price: ask,
      ais: deskAis,
      bots: bots,
      dropHint: clip(body.dropHint || (body.dropForm && body.dropForm.hint), 160),
      dropForm: body.dropForm || null,
      face: clipPackFace(body.face),
      pipes: clip(typeof body.pipes === "string" ? body.pipes : (body.pipes || []).join(", "), 80),
      ext: clip(body.ext, 160),
      handTo: clip(body.handTo, 40),
      queue: {
        badge: clip(queue.badge, 24),
        empty: clip(queue.empty, 160),
        group: queue.group || "none",
        sort: queue.sort || "cap-first",
        chips: queue.chips,
        taps: queue.taps || "copy, text, email, hand, cap",
        never: never
      },
      never: never,
      collect: "hold",
      official: false,
      type: "work",
      moduleType: installHistory.moduleTypeOf(body.moduleType || body.type, body) === "addon" ? "addon" : "pack",
      version: body.version != null && String(body.version).trim() ? String(body.version).trim().slice(0, 80) : undefined,
      authoredBy: String(body.authoredBy || body.creatorId || "").toLowerCase() === "grok" ? "grok" : "owner",
      creatorId: String(body.authoredBy || body.creatorId || "").toLowerCase() === "grok" ? "grok" : workspace,
      visibility: vis || (String(body.status || "draft").toLowerCase() === "listed" ? "listed" : "draft"),
      status: vis === "listed" || vis === "published" || vis === "submitted" ? vis : (vis === "private" ? "private" : String(body.status || "draft").toLowerCase()),
      updatedAt: new Date().toISOString()
    }
  };
}

function installPackOnDesk(shop, pack) {
  const file = pack.official ? loadOfficialFile(pack.packId || pack.id) : pack;
  shop.pack = pack.packId || pack.id;
  const q = (file && file.queue) || pack.queue || {};
  shop.packName = (q && q.badge) || (typeof pack.face === "string" ? pack.face : "") || pack.name || shop.pack;
  if (q && (q.badge || q.empty || q.never)) shop.packQueue = q;
  const face = clipPackFace((file && file.face) || pack.face);
  if (face) shop.packFace = face;
  else if (shop.packFace && shop.pack !== (pack.packId || pack.id)) delete shop.packFace;
  const packAis = ais.normalizeAis([].concat((file && (file.ais || file.bots)) || [], pack.ais || [], pack.bots || []), shop.slug);
  if (packAis.length) ais.attachAisToDesk(shop, packAis);
  else if (Array.isArray(pack.bots) && pack.bots.length) shop.packBots = pack.bots.slice(0, 3);
  const incoming = safeRules([].concat((file && file.rules) || pack.rules || [], flattenWorkflows(file || pack)));
  const have = ensureRules(shop).map(function (r) { return String(r.text || ""); });
  let added = 0;
  incoming.forEach(function (r) {
    if (!r || have.indexOf(String(r.text || "")) >= 0) return;
    shop.rules.push(r);
    added += 1;
  });
  return added;
}

function aiaFilenameOk(name) {
  const n = String(name || "").trim();
  if (!n) return true;
  return /\.aia$/i.test(n);
}

function readAiaPack(raw) {
  let src = raw;
  if (typeof src === "string") {
    try { src = JSON.parse(src); } catch (e) {
      return { ok: false, error: "That .aia file is not JSON." };
    }
  }
  if (src && typeof src === "object" && (src.pack || src.listing || src.json) && typeof (src.pack || src.listing || src.json) === "object") {
    src = src.pack || src.listing || src.json;
  }
  if (!src || typeof src !== "object" || Array.isArray(src)) {
    return { ok: false, error: "Install a .aia pack file." };
  }
  const name = src.name || src.title || src.aia || src.id;
  if (!name) return { ok: false, error: "That .aia pack needs a name." };
  return {
    ok: true,
    pack: Object.assign({}, src, {
      chain: false,
      owned: false,
      live: false,
      charged: false,
      collect: "hold",
      registry: net.statusOf().registry,
      internet: net.INTERNET
    })
  };
}

function packFileOf(listing) {
  const named = net.of(listing && (listing.aia || listing.file || listing.id || listing.name), listing && listing.id);
  const hold = net.statusOf();
  return {
    format: "aia.pack.v1",
    artifact: ".aia",
    internet: net.INTERNET,
    tld: ".aia",
    aia: named.name,
    file: named.file,
    id: listing && listing.id,
    name: listing && listing.name,
    does: listing && listing.does,
    family: listing && listing.family,
    aisle: listing && listing.aisle,
    useCategories: listing && listing.useCategories || [],
    useCategory: listing && listing.useCategory || null,
    kinds: listing && listing.kinds,
    rules: listing && (listing.ruleRows || listing.rules) || [],
    ais: listing && listing.aiRows || [],
    queue: listing && listing.queue,
    ask: listing && listing.ask,
    priced: listing && listing.priced,
    collect: "hold",
    charged: false,
    chain: false,
    owned: false,
    live: false,
    registry: hold.registry,
    note: hold.note,
    never: ["send", "stop", "pay", "bind"]
  };
}

function sendPackFile(res, listing) {
  const named = net.of(listing && (listing.aia || listing.file || listing.id || listing.name), listing && listing.id);
  const file = String(named.file || "pack.aia").replace(/"/g, "");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Disposition", "attachment; filename=\"" + file + "\"");
  res.setHeader("X-AIA-Format", "aia.pack.v1");
  return res.status(200).send(JSON.stringify(packFileOf(listing), null, 2));
}

function installerAccount(shop, person, session) {
  if (!shop || !person || !isOwner(person)) return null;
  const accounts = mem.accounts || [];
  let acc = null;
  if (person.accountId) acc = accounts.find(function (a) { return a && a.id === person.accountId; }) || null;
  if (!acc && shop.accountId) acc = accounts.find(function (a) { return a && a.id === shop.accountId; }) || null;
  if (!acc) acc = accounts.find(function (a) { return a && Array.isArray(a.desks) && a.desks.indexOf(shop.slug) >= 0; }) || null;
  if (!acc || !acc.id) return null;
  if (session && session.accountId && session.accountId !== acc.id) return null;
  if (session && !session.accountId && session.workspace && session.workspace !== shop.slug) return null;
  return acc;
}

function packForCard(pack, source) {
  const base = Object.assign({}, pack || {});
  const src = source || pack || {};
  ["services", "connections", "needed", "service", "connectionId"].forEach(function (k) {
    if (src[k] != null && base[k] == null) base[k] = src[k];
  });
  return base;
}

function startSetupCard(shop, person, session, pack) {
  const acc = installerAccount(shop, person, session);
  if (!acc) return { acc: null, was: null, result: null };
  const was = cards.snap(acc);
  const stamp = require("./_account-settings").stampWho(person, shop, acc);
  const result = cards.attachPackCard(acc, pack, shop, stamp);
  return { acc: acc, was: was, result: result };
}

async function saveKept(acc, was) {
  let saved = false;
  try {
    // Resolve save at call time so tests (and hot reloads) can stub lib.save.
    saved = (await require("./_lib").save()) !== false;
  } catch (e) {
    if (was) cards.putBack(acc, was);
    throw e;
  }
  if (!saved && was) cards.putBack(acc, was);
  return saved;
}

function packModuleType(pack, body) {
  const nested = body && body.pack && typeof body.pack === "object" ? body.pack : null;
  const hint = (body && body.moduleType) || (nested && nested.moduleType) || (pack && pack.moduleType) ||
    (nested && nested.type) || (pack && pack.type);
  return installHistory.moduleTypeOf(hint, pack);
}

function commitPackInstallHistory(opts) {
  const pack = opts.pack;
  const shop = opts.shop;
  const prev = opts.previous || installHistory.deskPackSnapshot(shop);
  const version = installHistory.versionOf(pack, opts.body);
  const moduleType = packModuleType(pack, opts.body);
  const nextId = String(pack.packId || pack.id || "");
  const sameModule = !!(prev.packId && nextId && prev.packId === nextId);
  const sameVersion = sameModule && (prev.version == null || prev.version === version);
  const already = !!(sameVersion && (opts.already || sameModule));
  const entry = installHistory.recordInstallEvent({
    pack: pack,
    shop: shop,
    person: opts.person,
    acc: opts.acc,
    session: opts.session,
    stamp: opts.stamp,
    card: opts.card,
    body: opts.body,
    moduleType: moduleType,
    moduleId: installHistory.moduleIdOf(pack),
    version: version,
    previousVersion: sameModule ? (prev.version || null) : null,
    previousModuleId: prev.packId || "",
    already: already,
    retry: !!opts.retry,
    installMode: opts.installMode,
    action: opts.action || "install",
    status: "succeeded"
  });
  installHistory.applyDeskPackVersion(shop, version);
  return entry;
}

// ---- ABL-15 Slice W4: server-owned pack counters ----
// Each stored creator pack row can carry
//   stats: { since: "YYYY-MM-DD", installs: 0, days: { "YYYY-MM-DD": n } }
// counted only when an install by another desk saves. The creator's own desk, every desk of the
// creator's account, and every desk of the sponsor account (builtBy.sponsor) are never counted.
// The same desk counts again only 7 days after its last counted install. stats.days keeps the
// last 60 days. statsSeen is the server-only 7-day dedup map: hashed desk keys to the time of
// that desk's last counted install. It is never copied into any reply or download.
// Nothing here is shown publicly in W4 (the public scorecard waits for W5). No backfill.
const PACK_STATS_RECOUNT_MS = 7 * 86400000;
const PACK_STATS_DAYS_KEEP = 60;
const PACK_STATS_SEEN_CAP = 500;

function packStatsDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function carryStoredPackStats(row, existing) {
  if (!row || typeof row !== "object") return row;
  if (existing && existing.stats && typeof existing.stats === "object") row.stats = existing.stats;
  else delete row.stats;
  if (existing && existing.statsSeen && typeof existing.statsSeen === "object") row.statsSeen = existing.statsSeen;
  else delete row.statsSeen;
  return row;
}

function storedPackRowFor(pack) {
  if (!pack || !pack.id || pack.official || pack.wanted) return null;
  const rows = ensurePacks();
  const same = rows.find(function (p) { return p === pack; });
  if (same) return same;
  return rows.find(function (p) { return p && p.id === pack.id && p.workspace === pack.workspace; }) || null;
}

function deskSlugsOfAccount(accId) {
  const out = [];
  if (!accId) return out;
  const acc = (mem.accounts || []).find(function (a) { return a && a.id === accId; });
  if (acc && Array.isArray(acc.desks)) acc.desks.forEach(function (d) { if (d) out.push(String(d)); });
  (mem.workspaces || []).forEach(function (w) { if (w && w.slug && w.accountId === accId) out.push(String(w.slug)); });
  return out;
}

function accountIdsOfDesk(slug, shop) {
  const out = [];
  if (!slug) return out;
  if (shop && shop.accountId) out.push(String(shop.accountId));
  const ws = (mem.workspaces || []).find(function (w) { return w && w.slug === slug; });
  if (ws && ws.accountId) out.push(String(ws.accountId));
  (mem.accounts || []).forEach(function (a) {
    if (a && a.id && Array.isArray(a.desks) && a.desks.indexOf(slug) >= 0) out.push(String(a.id));
  });
  return out;
}

// True when the installing desk is the pack's own creator desk, or belongs to the creator's
// account or the sponsor's account.
function packInstallIsOwnDesk(row, shop, acc) {
  const desk = String((shop && shop.slug) || "");
  if (!desk) return true;
  const creatorDesk = String(row.workspace || "");
  if (creatorDesk && creatorDesk === desk) return true;
  const owners = [];
  if (creatorDesk) accountIdsOfDesk(creatorDesk, null).forEach(function (id) { owners.push(id); });
  if (row.ownerAccountId) owners.push(String(row.ownerAccountId));
  const b = row.builtBy && typeof row.builtBy === "object" ? row.builtBy : null;
  if (b && b.sponsor) owners.push(String(b.sponsor));
  if (!owners.length) return false;
  const installers = accountIdsOfDesk(desk, shop);
  if (acc && acc.id) installers.push(String(acc.id));
  if (installers.some(function (id) { return owners.indexOf(id) >= 0; })) return true;
  return owners.some(function (id) {
    return deskSlugsOfAccount(id).indexOf(desk) >= 0;
  });
}

function packStatsSeenKey(desk) {
  return require("crypto").createHash("sha256").update("pack-stats|" + String(desk || "")).digest("hex").slice(0, 24);
}

function prunePackStats(row, nowMs) {
  const stats = row.stats;
  if (stats && stats.days && typeof stats.days === "object") {
    const cutoff = packStatsDay(nowMs - (PACK_STATS_DAYS_KEEP - 1) * 86400000);
    Object.keys(stats.days).forEach(function (k) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || k < cutoff) delete stats.days[k];
    });
  } else if (stats) {
    stats.days = {};
  }
  const seen = row.statsSeen;
  if (seen && typeof seen === "object") {
    Object.keys(seen).forEach(function (k) {
      const t = Number(seen[k]);
      if (!(t > 0) || nowMs - t >= PACK_STATS_RECOUNT_MS) delete seen[k];
    });
    const keys = Object.keys(seen);
    if (keys.length > PACK_STATS_SEEN_CAP) {
      keys.sort(function (a, b) { return Number(seen[a]) - Number(seen[b]); });
      keys.slice(0, keys.length - PACK_STATS_SEEN_CAP).forEach(function (k) { delete seen[k]; });
    }
  }
}

// Count one saved install. Returns an undo function, or null when nothing was counted.
function notePackInstallCount(pack, shop, acc, nowMs) {
  const row = storedPackRowFor(pack);
  if (!row || !shop || !shop.slug) return null;
  const now = Number(nowMs) || Date.now();
  if (packInstallIsOwnDesk(row, shop, acc)) return null;
  const beforeStats = row.stats && typeof row.stats === "object" ? JSON.stringify(row.stats) : null;
  const beforeSeen = row.statsSeen && typeof row.statsSeen === "object" ? JSON.stringify(row.statsSeen) : null;
  const undo = function () {
    if (beforeStats == null) delete row.stats; else row.stats = JSON.parse(beforeStats);
    if (beforeSeen == null) delete row.statsSeen; else row.statsSeen = JSON.parse(beforeSeen);
  };
  if (!row.stats || typeof row.stats !== "object" || Array.isArray(row.stats)) {
    row.stats = { since: packStatsDay(now), installs: 0, days: {} };
  }
  if (!row.statsSeen || typeof row.statsSeen !== "object" || Array.isArray(row.statsSeen)) row.statsSeen = {};
  prunePackStats(row, now);
  const key = packStatsSeenKey(shop.slug);
  const last = Number(row.statsSeen[key]);
  if (last > 0 && now - last < PACK_STATS_RECOUNT_MS) {
    // Same desk again within 7 days: not counted, and its time is not moved.
    return undo;
  }
  const day = packStatsDay(now);
  if (!row.stats.since) row.stats.since = day;
  row.stats.installs = (Number(row.stats.installs) || 0) + 1;
  if (!row.stats.days || typeof row.stats.days !== "object") row.stats.days = {};
  row.stats.days[day] = (Number(row.stats.days[day]) || 0) + 1;
  row.statsSeen[key] = now;
  prunePackStats(row, now);
  return undo;
}

async function finishPackInstall(opts) {
  const shop = opts.shop;
  const previous = opts.previous || installHistory.deskPackSnapshot(shop);
  const entry = commitPackInstallHistory(Object.assign({}, opts, { previous: previous }));
  const counted = notePackInstallCount(opts.pack, shop, opts.acc);
  let saved = false;
  try {
    saved = await saveKept(opts.acc, opts.was);
  } catch (e) {
    if (counted) counted();
    throw e;
  }
  if (!saved && counted) counted();
  if (!saved) {
    installHistory.markFailed(entry, "State did not save.");
    if (opts.revertOnFail !== false) installHistory.restoreDeskPack(shop, previous);
  }
  return { saved: saved, entry: entry, history: installHistory.publicEntry(entry) };
}

function writeSetupFields(body, started, saved) {
  body.setupCard = null;
  body.setupCardCreated = false;
  if (!started || !started.acc) return body;
  if (!saved) {
    body.hint = "That did not save. No setup card was kept.";
    return body;
  }
  const result = started.result;
  if (!result || !result.card) {
    if (result && result.hint) body.hint = result.hint;
    return body;
  }
  body.setupCard = cards.publicCard(result.card);
  body.setupCardCreated = result.created === true;
  return body;
}


// ---- ABL-15 Slice W2: draft-only saves by AI Worker key, and the server-owned builtBy tag ----
// A worker key is read only here, only from the Authorization: Bearer header, and only for the
// two worker actions. It is matched by keyHash = hashPin("ai-worker|" + key) (same as W1 in
// api/_account-http.js) against keys that are not revoked, on a human sponsor's account.
// Unknown or revoked key: 401. Paused / shut-off worker, or a sponsor that is not human: 403.
// personOf and the seat checks never read it, so it is never a session.
const WORKER_DRAFT_ACTIONS = ["worker-draft-save", "worker-drafts"];
const WORKER_CALL_CAP = 60;
const WORKER_CALL_WINDOW_MS = 10 * 60 * 1000;
const WORKER_DRAFTS_PER_DAY = 20;
const WORKER_OPEN_DRAFTS_CAP = 10;
const PACK_STORE_CAP = 80;
const WORKER_LISTED = ["listed", "published", "submitted"];

function workerBearerKey(req) {
  const h = req && req.headers ? (req.headers.authorization || req.headers.Authorization) : "";
  const m = /^Bearer\s+(\S+)\s*$/i.exec(String(h || "").trim());
  return m ? m[1] : "";
}

function findWorkerByKeyHash(hash) {
  const accounts = Array.isArray(mem.accounts) ? mem.accounts : [];
  for (let i = 0; i < accounts.length; i++) {
    const acc = accounts[i];
    const workers = acc && Array.isArray(acc.aiWorkers) ? acc.aiWorkers : [];
    for (let j = 0; j < workers.length; j++) {
      const w = workers[j];
      const keys = w && Array.isArray(w.keys) ? w.keys : [];
      for (let k = 0; k < keys.length; k++) {
        if (keys[k] && keys[k].keyHash && keys[k].keyHash === hash) return { sponsor: acc, worker: w, key: keys[k] };
      }
    }
  }
  return null;
}

function workerPackListed(p) {
  const st = String((p && p.status) || "").toLowerCase();
  const vis = String((p && p.visibility) || "").toLowerCase();
  return WORKER_LISTED.indexOf(st) >= 0 || WORKER_LISTED.indexOf(vis) >= 0;
}

function workerBuiltBy(p) {
  return p && p.builtBy && typeof p.builtBy === "object" && p.builtBy.worker ? p.builtBy : null;
}

// An open draft: built by this worker, still draft / private (not listed), and waiting for review.
function workerOpenDraft(p, workerId) {
  const b = workerBuiltBy(p);
  if (!b || b.worker !== workerId) return false;
  if (workerPackListed(p)) return false;
  const st = String(p.status || "draft").toLowerCase();
  const vis = String(p.visibility || st).toLowerCase();
  const quiet = ["draft", "private"];
  if (quiet.indexOf(st) < 0 || quiet.indexOf(vis) < 0) return false;
  const state = p.review && typeof p.review === "object" ? String(p.review.state || "waiting") : "waiting";
  return state === "waiting";
}

// Server-owned fields. A stored builtBy is put back on top after any merge, so an edit, publish,
// import or unlist can never clear, overwrite or forge it. A row that had none never gains one
// from the request. review follows the same rule.
function keepServerOwnedPackFields(stored, prior) {
  if (!stored || typeof stored !== "object") return stored;
  if (prior && prior.builtBy && typeof prior.builtBy === "object") stored.builtBy = prior.builtBy;
  else delete stored.builtBy;
  if (prior && prior.review && typeof prior.review === "object") stored.review = prior.review;
  else delete stored.review;
  delete stored.aiWorker;
  delete stored.verified;
  // W4 counters: a stored stats / statsSeen is put back on top after any merge, so an edit,
  // publish, import, unlist or worker save can never set, inflate or clear it. A row that had
  // none never gains one from the request.
  if (prior && prior.stats && typeof prior.stats === "object") stored.stats = prior.stats;
  else delete stored.stats;
  if (prior && prior.statsSeen && typeof prior.statsSeen === "object") stored.statsSeen = prior.statsSeen;
  else delete stored.statsSeen;
  return stored;
}

// ABL-15 W3b: safe worker metadata for the signed-in owner's own listings only.
// builtBy.sponsor (the sponsor account id) is never copied. review is a safe { state, at } copy.
function ownerWorkerMeta(p) {
  const b = workerBuiltBy(p);
  if (!b) return null;
  const builtBy = { worker: String(b.worker), at: b.at || "" };
  const sponsor = (mem.accounts || []).find(function (a) { return a && b.sponsor && a.id === b.sponsor; });
  const workers = sponsor && Array.isArray(sponsor.aiWorkers) ? sponsor.aiWorkers : [];
  const w = workers.find(function (x) { return x && String(x.id) === String(b.worker); });
  if (w && w.name) builtBy.name = String(w.name);
  const review = p.review && typeof p.review === "object"
    ? { state: String(p.review.state || "waiting"), at: p.review.at || "" }
    : null;
  return { builtBy: builtBy, review: review };
}

function ownerMineSignedIn(req, workspace) {
  if (!workspace) return false;
  const found = personOf(req, workspace);
  return !!(found && found.workspace && found.person && found.workspace.slug === workspace && isOwner(found.person));
}

function attachOwnerWorkerMeta(out, stored, workspace) {
  if (!out || !stored || !workspace || stored.workspace !== workspace) return out;
  const meta = ownerWorkerMeta(stored);
  if (!meta) return out;
  out.builtBy = meta.builtBy;
  if (meta.review) out.review = meta.review;
  return out;
}

function storedPackOnDesk(pub, workspace) {
  if (!pub || !pub.id || !workspace) return null;
  return ensurePacks().find(function (p) { return p && p.id === pub.id && p.workspace === workspace; }) || null;
}

function workerDraftView(p) {
  const b = workerBuiltBy(p);
  const review = p.review && typeof p.review === "object" ? { state: String(p.review.state || "waiting"), at: p.review.at || "" } : null;
  return {
    id: p.id,
    name: p.name,
    does: p.does || "",
    status: p.status || "draft",
    visibility: p.visibility || "private",
    updatedAt: p.updatedAt || "",
    builtBy: b ? { worker: String(b.worker), at: b.at || "" } : null,
    review: review
  };
}

async function workerDraftAction(req, res, body, action) {
  const hold = { charged: false, collect: "hold" };
  const reply = function (code, obj) { return res.status(code).json(Object.assign(obj, hold)); };
  const key = workerBearerKey(req);
  if (!key) return reply(401, { ok: false, error: "Send the AI Worker key in the Authorization header." });
  const hit = findWorkerByKeyHash(require("./_lib").hashPin("ai-worker|" + key));
  if (!hit || hit.key.revokedAt) return reply(401, { ok: false, error: "That AI Worker key is not valid." });
  const sponsor = hit.sponsor;
  const worker = hit.worker;
  if (require("./_account-settings").kindOf(sponsor) !== "human") return reply(403, { ok: false, error: "Only a human account can sponsor an AI Worker." });
  if (worker.status !== "active") return reply(403, { ok: false, error: worker.status === "off" ? "That AI Worker is shut off." : "That AI Worker is paused." });
  const nowMs = Date.now();
  const at = new Date(nowMs).toISOString();
  hit.key.lastUsedAt = at;
  // 60 key calls per worker in 10 minutes (sliding window).
  const recent = (Array.isArray(worker.calls) ? worker.calls : []).map(Number).filter(function (t) { return t > 0 && nowMs - t < WORKER_CALL_WINDOW_MS; });
  if (recent.length >= WORKER_CALL_CAP) {
    worker.calls = recent;
    await save();
    return reply(429, { ok: false, error: "Too many calls. Try again in a few minutes." });
  }
  recent.push(nowMs);
  worker.calls = recent;

  if (action === "worker-drafts") {
    await save();
    const drafts = ensurePacks().filter(function (p) { const b = workerBuiltBy(p); return b && b.worker === worker.id; }).map(workerDraftView);
    return reply(200, { ok: true, drafts: drafts });
  }

  // worker-draft-save. The desk is the worker's stored desk, never one named in the request.
  const desk = String(worker.desk || "");
  if (!desk) { await save(); return reply(403, { ok: false, error: "That AI Worker has no desk." }); }
  const day = at.slice(0, 10);
  if (!worker.draftsToday || typeof worker.draftsToday !== "object" || worker.draftsToday.day !== day) worker.draftsToday = { day: day, n: 0 };
  if ((Number(worker.draftsToday.n) || 0) >= WORKER_DRAFTS_PER_DAY) {
    await save();
    return reply(429, { ok: false, error: "Too many drafts today. Try again tomorrow." });
  }
  const made = normalizeCreatorPack(body || {}, desk, null);
  if (!made.ok) { await save(); return reply(400, { ok: false, error: made.error }); }
  const row = made.pack;
  // Forced after normalize, whatever the body says.
  row.status = "draft";
  row.visibility = "private";
  delete row.builtBy;
  delete row.review;
  delete row.aiWorker;
  delete row.verified;
  const rows = ensurePacks();
  const idx = rows.findIndex(function (p) { return p && p.id === row.id && p.workspace === desk; });
  const existing = idx >= 0 ? rows[idx] : null;
  if (existing) {
    const b = workerBuiltBy(existing);
    if (!b || b.worker !== worker.id) { await save(); return reply(403, { ok: false, error: "An AI Worker can only update a draft it built." }); }
    if (workerPackListed(existing)) { await save(); return reply(403, { ok: false, error: "That pack is listed. An AI Worker can only update its own draft." }); }
    const st = String(existing.status || "draft").toLowerCase();
    const vis = String(existing.visibility || st).toLowerCase();
    if (!workerPackListed(existing) && (["draft", "private"].indexOf(st) < 0 || ["draft", "private"].indexOf(vis) < 0)) { await save(); return reply(403, { ok: false, error: "An AI Worker can only update its own draft." }); }
  } else {
    // Refuse, never push out or drop an older pack.
    if (rows.length >= PACK_STORE_CAP) { await save(); return reply(409, { ok: false, error: "The pack store is full. Nothing was saved." }); }
  }
  const alreadyOpen = existing ? workerOpenDraft(existing, worker.id) : false;
  if (!alreadyOpen) {
    const open = rows.filter(function (p) { return workerOpenDraft(p, worker.id); }).length;
    if (open >= WORKER_OPEN_DRAFTS_CAP) { await save(); return reply(429, { ok: false, error: "Up to 10 drafts waiting for review." }); }
  }
  if (existing) carryStoredPackStats(row, existing);
  else { delete row.stats; delete row.statsSeen; }
  const priorBuilt = existing ? workerBuiltBy(existing) : null;
  row.builtBy = priorBuilt
    ? { worker: priorBuilt.worker, sponsor: priorBuilt.sponsor, at: priorBuilt.at || at }
    : { worker: worker.id, sponsor: sponsor.id, at: at };
  row.review = { state: "waiting", at: at };
  if (existing) {
    if (existing.version && !row.version) row.version = existing.version;
    rows[idx] = keepServerOwnedPackFields(Object.assign({}, existing, row), row);
  } else {
    rows.unshift(row);
  }
  worker.draftsToday.n = (Number(worker.draftsToday.n) || 0) + 1;
  const saved = (await save()) !== false;
  if (!saved) return reply(503, { ok: false, error: "That did not save. Nothing was kept." });
  const stored = rows.find(function (p) { return p && p.id === row.id && p.workspace === desk; }) || row;
  return reply(200, { ok: true, saved: true, draft: workerDraftView(stored), desk: desk, installed: false, note: "Draft saved. Private until it is reviewed. Packs never Send." });
}

async function packHandler(req, res) {
  cors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  const q = req.query || {};
  const workspace = namedWorkspace(req);
  const mine = q.mine === "1" || q.mine === "true";
  const acc = accountForPackRead(req, workspace);

  if (req.method === "GET") {
    if (q.creator) {
      const who = String(q.creator).slice(0, 40);
      const packs = searchPacks("", { mine: false, account: acc }).filter(function (p) {
        if (who.toLowerCase() === "grok") return isGrokPack(p);
        return String(p.creatorId || p.family || "").toLowerCase() === who.toLowerCase() || (who === "aia" && p.official);
      });
      return res.status(200).json({
        ok: true,
        creator: who.toLowerCase() === "grok" ? grokStudio() : { name: who, official: who === "aia", does: "" },
        packs: packs
      });
    }
    if (q.download || q.file || q.dl === "1") {
      const listing = listingOf(q.download || q.file || q.id || q.pack, { mine: !!(mine || workspace), workspace: workspace, account: acc })
        || listingOf(q.download || q.file || q.id || q.pack, { mine: false, account: acc });
      if (!listing) {
        if (slugOnlyPrivateMiss(req, null, q.download || q.file || q.id || q.pack)) return res.status(403).json({ ok: false, error: "Sign in on this desk to download this Pack." });
        return res.status(404).json({ ok: false, error: "No pack by that .aia name." });
      }
      const dlRow = findPack(q.download || q.file || q.id || q.pack, { mine: !!(mine || workspace), workspace: workspace })
        || findPack(q.download || q.file || q.id || q.pack, { mine: false });
      if (privateDownloadDenied(req, dlRow)) return res.status(403).json({ ok: false, error: "Sign in on this desk to download this Pack." });
      return sendPackFile(res, listing);
    }
    if (q.id || q.pack) {
      const listing = listingOf(q.id || q.pack, { mine: mine, workspace: workspace, account: acc });
      if (!listing) return res.status(404).json({ ok: false, error: "No pack by that name." });
      if (mine && ownerMineSignedIn(req, workspace)) {
        attachOwnerWorkerMeta(listing, storedPackOnDesk(listing, workspace) || findPack(q.id || q.pack, { mine: true, workspace: workspace }), workspace);
      }
      return res.status(200).json({ ok: true, pack: listing, listing: listing });
    }
    if (q.ais === "1" || q.ais === "true") {
      if (!workspace) return res.status(400).json({ ok: false, error: "Open a desk first." });
      const { workspace: shop } = personOf(req, workspace);
      if (!shop) return res.status(404).json({ ok: false, error: "Open a desk first." });
      const rails = ais.railsOf(shop);
      return res.status(200).json({ ok: true, desk: shop.slug, ais: rails.ais, count: rails.count, rails: rails.rails, never: rails.never, aia: rails.aia, internet: rails.net });
    }
    if (q.categories === "1" || q.categories === "true" || q.useCategories === "1" || q.useCategories === "true") {
      return res.status(200).json({ ok: true, useCategories: useCategories.taxonomyPublic() });
    }
    const rows = searchPacks(q.q || q.search || "", {
      mine: mine,
      workspace: workspace,
      account: acc,
      useCategory: q.useCategory || q.category || q.use || ""
    });
    if (mine && ownerMineSignedIn(req, workspace)) {
      rows.forEach(function (pub) { attachOwnerWorkerMeta(pub, storedPackOnDesk(pub, workspace), workspace); });
    }
    const deskDraft = !!pickDrafter(workspace);
    return res.status(200).json({
      ok: true,
      q: String(q.q || q.search || "").slice(0, 80),
      useCategory: String(q.useCategory || q.category || q.use || "").slice(0, 80),
      packs: rows,
      official: rows.filter(function (p) { return p.official && p.type === "work"; }),
      wanted: rows.filter(function (p) { return p.wanted; }),
      color: rows.filter(function (p) { return p.type === "cosmetic"; }),
      creator: rows.filter(function (p) { return !p.official && !p.wanted && p.type !== "cosmetic"; }),
      useCategories: useCategories.taxonomyPublic(),
      grok: { on: deskDraft, note: deskDraft ? "Grok drafts in Creators Studio. Never Send." : "A Desk AI can't draft on this phone yet." },
      studio: grokStudio(),
      never: ["send", "stop", "pay"],
      internet: net.statusOf()
    });
  }

  if (req.method !== "POST") return res.status(405).json({ error: "Use GET or POST." });
  const body = req.body || await readBody(req);
  const action = body.action || "packs";

  if (WORKER_DRAFT_ACTIONS.indexOf(action) >= 0) return workerDraftAction(req, res, body, action);

  if (action === "packs" || action === "pack-search" || action === "marketplace") {
    return res.status(200).json({ ok: true, packs: searchPacks(body.q || body.search || "", { account: acc }) });
  }

  if (action === "studio-draft" || action === "grok-pack") {
    if (!workspace) return res.status(400).json({ error: "Open a desk first." });
    const { workspace: shop, person } = personOf(req, workspace);
    if (!shop) return res.status(404).json({ error: "Open a desk first." });
    if (!isOwner(person)) return res.status(403).json({ error: "Only the owner can ask Grok in Creators Studio." });
    const grok = await studioDraft(body.brief || body.text || body.does || body.name, workspace, { kind: body.kind || "pack" });
    log("Grok", "Studio " + (body.kind || "pack") + " draft", grok && grok.ok ? "OK" : ((grok && grok.reason) || "Hold"), workspace);
    await save();
    if (!grok || !grok.ok) {
      return res.status(200).json({
        ok: false,
        grok: (grok && grok.reason) || "off",
        saved: false,
        note: "No draft this time. You can still write the pack by hand. AIA does not send."
      });
    }
    return res.status(200).json({
      ok: true,
      grok: "on",
      saved: false,
      pack: grok.pack,
      provider: grok.provider,
      model: grok.model,
      note: "Draft only. Yes saves it on this lab. Stop discards it. AIA does not send. Collect stays HOLD."
    });
  }

  if (action === "list-pack" || action === "publish-pack" || action === "submit-pack" || action === "test-pack" || action === "private-pack") {
    if (!workspace) return res.status(400).json({ error: "Open a desk first." });
    const { workspace: shop, person } = personOf(req, workspace);
    if (!shop) return res.status(404).json({ error: "Open a desk first." });
    if (!isOwner(person)) return res.status(403).json({ error: "Only the owner can list a pack." });
    const made = normalizeCreatorPack(body, workspace, person);
    if (!made.ok) return res.status(400).json({ ok: false, error: made.error });
    const row = made.pack;
    if (action === "private-pack" || body.visibility === "private" || body.share === "private") {
      row.status = "private";
      row.visibility = "private";
    }
    if (action === "publish-pack" || action === "submit-pack" || body.submit) {
      row.status = body.status === "draft" ? "listed" : (body.status || "listed");
      row.visibility = "listed";
    }
    if (action === "test-pack") row.status = row.status || "draft";
    const rows = ensurePacks();
    const idx = rows.findIndex(function (p) { return p && p.id === row.id && p.workspace === workspace; });
    const priorSaved = idx >= 0 ? rows[idx] : null;
    if (idx >= 0) rows[idx] = keepServerOwnedPackFields(Object.assign({}, rows[idx], row), priorSaved);
    else rows.unshift(keepServerOwnedPackFields(row, null));
    mem.packs = rows.slice(0, 80);
    const listed = row.status === "listed" || row.status === "published" || row.status === "submitted" || action === "publish-pack" || action === "submit-pack" || action === "test-pack" || action === "private-pack" || body.preview === false;
    let added = 0;
    let installMeta = null;
    if (listed) {
      const previous = installHistory.deskPackSnapshot(shop);
      const listedAcc = installerAccount(shop, person, null);
      added = installPackOnDesk(shop, row);
      const entry = commitPackInstallHistory({
        pack: row,
        shop: shop,
        person: person,
        acc: listedAcc,
        previous: previous,
        body: body,
        action: "install"
      });
      const saved = (await require("./_lib").save()) !== false;
      if (!saved) {
        installHistory.markFailed(entry, "State did not save.");
        installHistory.restoreDeskPack(shop, previous);
        return res.status(503).json({ ok: false, error: "That did not save. Nothing was kept.", history: installHistory.publicEntry(entry) });
      }
      installMeta = installHistory.publicEntry(entry);
    } else {
      await require("./_lib").save();
    }
    log("Desk", (action === "test-pack" ? "Test pack · " : (action === "private-pack" || row.visibility === "private" ? "Private pack · " : (listed ? "Publish pack · " : "List pack · "))) + row.name, "OK", workspace);
    const hold = collectHoldOf(row);
    const rails = ais.railsOf(shop);
    const note = action === "test-pack"
      ? "Pack is on this desk. Named AIs attach if the pack declared them. Open Drop or Queue. Packs never Send."
      : (action === "private-pack" || row.visibility === "private"
        ? "Private on this desk. Not on Market. Named AIs are bound here. Yes / Stop / Kill stay human."
        : (row.status === "listed" || row.status === "published" || row.status === "submitted"
          ? (row.priced
            ? "Listed with ask $" + row.ask + ". Pack JSON and desk AIs land on this desk. World desks can Buy / install. Collect stays HOLD until Yes and a money pipe."
            : "Listed free. Pack JSON and desk AIs land on this desk. World desks can install it onto their queue. Packs never Send.")
          : "Draft saved. Off Market until you list it. Packs never Send."));
    const rulesNotKept = made.rulesNotKept || [];
    const warning = rulesCarryWarning(rulesNotKept);
    const saved = { ok: true, pack: publicPack(row, acc), added: added, desk: shop.slug, ais: rails.ais, collectHold: hold, charged: false, never: ["send", "stop", "pay"], note: note, rulesNotKept: rulesNotKept, history: installMeta };
    if (warning) saved.warning = warning;
    return res.status(200).json(saved);
  }

  if (action === "save-ai" || action === "attach-ai") {
    if (!workspace) return res.status(400).json({ error: "Open a desk first." });
    const { workspace: shop, person } = personOf(req, workspace);
    if (!shop) return res.status(404).json({ error: "Open a desk first." });
    if (!isOwner(person)) return res.status(403).json({ error: "Only the owner can name a desk AI." });
    const incoming = body.ai && typeof body.ai === "object" ? body.ai : body;
    if (incoming && incoming.rules != null && typeof incoming.rules !== "string") {
      return res.status(400).json({ ok: false, error: "Rules must be plain text." });
    }
    if (incoming && incoming.plan != null && !ais.planListOk(incoming.plan)) {
      return res.status(400).json({ ok: false, error: "Steps must be a list of plain text." });
    }
    const planPack = ais.planText(incoming && incoming.plan);
    const made = ais.normalizeAi(body.ai || body, workspace);
    if (!made) return res.status(400).json({ ok: false, error: "Name the AI first." });
    const added = ais.attachAisToDesk(shop, [made]);
    await save();
    log("Desk AI", "Attach · " + made.name, "OK", workspace);
    const rails = ais.railsOf(shop);
    return res.status(200).json({
      ok: true,
      ai: ais.publicAi(made),
      planCut: planPack.cut,
      ais: rails.ais,
      added: added,
      charged: false,
      never: ais.NEVER.slice(),
      rails: rails.rails,
      note: made.name + " is bound to this desk. Drafts only. Yes / Stop / Kill stay human. No silent money or mail."
    });
  }

  if (action === "remove-ai") {
    if (!workspace) return res.status(400).json({ error: "Open a desk first." });
    const { workspace: shop, person } = personOf(req, workspace);
    if (!shop || !isOwner(person)) return res.status(403).json({ error: "Only the owner can remove a desk AI." });
    const out = ais.removeDeskAi(shop, body.id || body.name || body.ai);
    if (!out.ok) return res.status(404).json({ ok: false, error: out.error });
    await save();
    log("Desk AI", "Remove · " + (body.id || body.name || ""), "OK", workspace);
    return res.status(200).json({ ok: true, ais: out.ais, note: "That desk AI is off this desk." });
  }

  if (action === "unlist-pack") {
    if (!workspace) return res.status(400).json({ error: "Open a desk first." });
    const { workspace: shop, person } = personOf(req, workspace);
    if (!shop || !isOwner(person)) return res.status(403).json({ error: "Only the owner can unlist a pack." });
    const id = String(body.id || body.pack || "").toLowerCase();
    const row = ensurePacks().find(function (p) { return p && p.workspace === workspace && (p.id === id || String(p.name).toLowerCase() === id); });
    if (!row) return res.status(404).json({ error: "No pack by that name on this lab." });
    row.status = "private";
    row.visibility = "private";
    if (workerBuiltBy(row)) row.review = { state: "sent-back", at: new Date().toISOString() };
    await save();
    return res.status(200).json({ ok: true, pack: publicPack(row, acc), note: "Pack is private again. Off Market. Still on this desk if you already installed it." });
  }

  const pack = findPack(body.id || body.pack || body.name || body.aia || body.file, { mine: true, workspace: workspace });
  if (action === "preview-pack") {
    if (!pack) return res.status(404).json({ error: "No pack by that name." });
    return res.status(200).json({ ok: true, pack: listingOf(pack.id, { mine: true, workspace: workspace, account: acc }), never: ["send", "stop", "pay"], collectHold: collectHoldOf(pack) });
  }
  if (action === "download-pack" || action === "export-pack") {
    let row = pack || findPack(body.id || body.pack || body.name || body.aia || body.file, { mine: true, workspace: workspace });
    if (!row && (body.name || body.aia || body.does)) {
      const made = normalizeCreatorPack(body, workspace || "desk", null);
      if (made.ok) row = made.pack;
    }
    if (!row) {
      if (slugOnlyPrivateMiss(req, body, body.id || body.pack || body.name || body.aia || body.file)) return res.status(403).json({ ok: false, error: "Sign in on this desk to download this Pack." });
      return res.status(404).json({ ok: false, error: "No pack by that .aia name." });
    }
    if (privateDownloadDenied(req, row)) return res.status(403).json({ ok: false, error: "Sign in on this desk to download this Pack." });
    return sendPackFile(res, listingOf(row.id, { mine: true, workspace: workspace, account: acc }) || publicPack(row, acc) || row);
  }
  if (action === "install-aia" || action === "import-pack" || action === "install-file") {
    if (!workspace) return res.status(400).json({ error: "Open a desk first." });
    const found = personOf(req, workspace);
    const shop = found.workspace;
    const person = found.person;
    if (!shop) return res.status(404).json({ error: "Open a desk first." });
    if (!isOwner(person)) return res.status(403).json({ error: "Only the owner can install a .aia pack." });
    const fname = body.filename || body.fileName || body.file || "";
    if (typeof fname === "string" && fname && !aiaFilenameOk(fname)) {
      return res.status(400).json({ ok: false, error: "Use a .aia pack file." });
    }
    const parsed = readAiaPack(body.pack && typeof body.pack === "object" ? body.pack : body);
    if (!parsed.ok) return res.status(400).json({ ok: false, error: parsed.error });
    const made = normalizeCreatorPack(parsed.pack, workspace, person);
    if (!made.ok) return res.status(400).json({ ok: false, error: made.error });
    const row = made.pack;
    row.status = "private";
    row.visibility = "private";
    row.chain = false;
    row.owned = false;
    row.live = false;
    row.charged = false;
    const rows = ensurePacks();
    const idx = rows.findIndex(function (p) { return p && p.id === row.id && p.workspace === workspace; });
    const previous = installHistory.deskPackSnapshot(shop);
    const priorRow = idx >= 0 ? rows[idx] : null;
    if (priorRow && priorRow.version && !row.version) row.version = priorRow.version;
    if (idx >= 0) rows[idx] = keepServerOwnedPackFields(Object.assign({}, rows[idx], row), priorRow);
    else rows.unshift(keepServerOwnedPackFields(row, null));
    mem.packs = rows.slice(0, 80);
    const added = installPackOnDesk(shop, row);
    const started = startSetupCard(shop, person, found.session, packForCard(row, parsed.pack));
    const finished = await finishPackInstall({
      pack: row,
      shop: shop,
      person: person,
      acc: started.acc,
      session: found.session,
      stamp: started.acc ? require("./_account-settings").stampWho(person, shop, started.acc) : null,
      card: started.result && started.result.card,
      previous: previous,
      body: body,
      was: started.was,
      action: "install",
      retry: body.retry === true || body.installMode === "retry"
    });
    const hold = collectHoldOf(row);
    const rails = ais.railsOf(shop);
    const rulesNotKept = made.rulesNotKept || row.rulesNotKept || [];
    if (!finished.saved) {
      return res.status(503).json(writeSetupFields({
        ok: false,
        error: "That did not save. Nothing was kept.",
        history: finished.history,
        charged: false,
        never: ["send", "stop", "pay"]
      }, started, false));
    }
    return res.status(200).json(writeSetupFields({
      ok: true,
      pack: publicPack(row, acc),
      added: added,
      desk: shop.slug,
      ais: rails.ais,
      file: row.file,
      aia: row.aia,
      charged: false,
      chain: false,
      owned: false,
      collectHold: hold,
      never: ["send", "stop", "pay"],
      rails: rails.rails,
      rulesNotKept: rulesNotKept,
      history: finished.history,
      note: withRulesNote("Installed " + row.file + " onto this desk. Named AIs attached. Private on AIA Internet — not on Market. Collect stays HOLD. No on-chain claim.", rulesNotKept)
    }, started, finished.saved));
  }
  if (action === "use-pack" || action === "install-pack" || action === "buy-pack") {
    if (!pack) return res.status(404).json({ error: "No pack by that name." });
    if (pack.type === "wanted" || pack.use === "make") {
      return res.status(409).json({ ok: false, error: "Make this pack", href: "/create?kind=pack&idea=" + pack.id, pack: publicPack(pack, acc) });
    }
    if (pack.type === "cosmetic") {
      return res.status(200).json({ ok: true, tryOn: pack.id, pack: publicPack(pack, acc), note: "Color on this phone. No rules added." });
    }
    if (!workspace) return res.status(400).json({ error: "Open a desk first." });
    const found = personOf(req, workspace);
    const shop = found.workspace;
    const person = found.person;
    if (!shop) return res.status(404).json({ error: "Open a desk first." });
    if (!isOwner(person)) return res.status(403).json({ error: "Only the owner can Use a pack." });
    const previous = installHistory.deskPackSnapshot(shop);
    const nextId = String(pack.packId || pack.id || "");
    const already = shop.pack === nextId;
    const added = installPackOnDesk(shop, pack);
    const started = startSetupCard(shop, person, found.session, packForCard(pack));
    const ownerAcc = started.acc || installerAccount(shop, person, found.session);
    const ownedWas = ownerAcc ? JSON.stringify(ownerAcc.packsOwned || []) : null;
    if (action !== "buy-pack" && saidYes(body) && ownerAcc) recordPackOwned(ownerAcc, pack, shop);
    const finished = await finishPackInstall({
      pack: pack,
      shop: shop,
      person: person,
      acc: started.acc || ownerAcc,
      session: found.session,
      stamp: (started.acc || ownerAcc) ? require("./_account-settings").stampWho(person, shop, started.acc || ownerAcc) : null,
      card: started.result && started.result.card,
      previous: previous,
      body: body,
      was: started.was,
      already: already,
      action: "install",
      retry: body.retry === true || body.installMode === "retry"
    });
    if (!finished.saved && ownerAcc && ownedWas != null) ownerAcc.packsOwned = JSON.parse(ownedWas);
    const hold = collectHoldOf(pack);
    const rails = ais.railsOf(shop);
    const rulesNotKept = Array.isArray(pack.rulesNotKept) ? pack.rulesNotKept : [];
    if (!finished.saved) {
      return res.status(503).json(writeSetupFields({
        ok: false,
        error: "That did not save. Nothing was kept.",
        history: finished.history,
        already: already,
        charged: false,
        never: ["send", "stop", "pay"]
      }, started, false));
    }
    return res.status(200).json(writeSetupFields({
      ok: true,
      pack: publicPack(pack, acc),
      shop: shop.slug,
      packName: shop.packName,
      already: already,
      added: added,
      rulesAdded: added,
      ais: rails.ais,
      charged: false,
      collectHold: hold,
      never: ["send", "stop", "pay"],
      rails: rails.rails,
      rulesNotKept: rulesNotKept,
      history: finished.history,
      note: withRulesNote(already
        ? "Already on this desk. " + hold.note
        : "Pack JSON is on this desk. " + (rails.count ? rails.count + " desk AI" + (rails.count === 1 ? "" : "s") + " attached. " : "") + hold.note, rulesNotKept)
    }, started, finished.saved));
  }

  if (action === "remove-pack" || action === "uninstall-pack") {
    if (!workspace) return res.status(400).json({ error: "Open a desk first." });
    const found = personOf(req, workspace);
    const shop = found.workspace;
    const person = found.person;
    if (!shop) return res.status(404).json({ error: "Open a desk first." });
    if (!isOwner(person)) return res.status(403).json({ error: "Only the owner can remove a pack." });
    const previous = installHistory.deskPackSnapshot(shop);
    const want = String(body.id || body.pack || body.name || body.aia || previous.packId || "").toLowerCase();
    if (!previous.packId) return res.status(404).json({ ok: false, error: "No pack on this desk." });
    if (want && want !== String(previous.packId).toLowerCase() && want !== String(shop.packName || "").toLowerCase()) {
      return res.status(404).json({ ok: false, error: "That pack is not on this desk." });
    }
    const removedPack = pack || findPack(previous.packId, { mine: true, workspace: workspace }) || {
      id: previous.packId,
      name: previous.packName || previous.packId,
      version: previous.version || "1",
      moduleType: body.moduleType || "pack"
    };
    installHistory.clearDeskPack(shop);
    const ownerAcc = installerAccount(shop, person, found.session);
    const entry = installHistory.recordInstallEvent({
      pack: removedPack,
      shop: shop,
      person: person,
      acc: ownerAcc,
      session: found.session,
      stamp: ownerAcc ? require("./_account-settings").stampWho(person, shop, ownerAcc) : null,
      moduleType: packModuleType(removedPack, body),
      moduleId: previous.packId,
      version: previous.version || installHistory.versionOf(removedPack, body),
      previousVersion: previous.version || null,
      previousModuleId: previous.packId,
      action: "remove",
      status: "succeeded",
      body: body
    });
    const saved = (await require("./_lib").save()) !== false;
    if (!saved) {
      installHistory.markFailed(entry, "State did not save.");
      installHistory.restoreDeskPack(shop, previous);
      return res.status(503).json({ ok: false, error: "That did not save. Nothing was kept.", history: installHistory.publicEntry(entry) });
    }
    return res.status(200).json({
      ok: true,
      removed: previous.packId,
      desk: shop.slug,
      history: installHistory.publicEntry(entry),
      note: "Pack removed from this desk. Collect stays HOLD. Nothing was sent."
    });
  }

  if (action === "rollback-pack") {
    if (!workspace) return res.status(400).json({ error: "Open a desk first." });
    const found = personOf(req, workspace);
    const shop = found.workspace;
    const person = found.person;
    if (!shop) return res.status(404).json({ error: "Open a desk first." });
    if (!isOwner(person)) return res.status(403).json({ error: "Only the owner can roll back a pack." });
    const current = installHistory.deskPackSnapshot(shop);
    const targetVersion = String(body.version || body.previousVersion || "").trim();
    const prior = installHistory.installHistoryOf({ deskId: shop.slug, moduleId: current.packId || body.id || body.pack }).find(function (e) {
      if (!e || e.status !== "succeeded") return false;
      if (e.action !== "installed" && e.action !== "upgraded") return false;
      if (targetVersion) return e.version === targetVersion;
      return !!(current.version && e.version && e.version !== current.version);
    });
    const bodyPack = body.pack && typeof body.pack === "object" && !Array.isArray(body.pack) ? body.pack : null;
    if (!prior && !bodyPack) {
      return res.status(404).json({ ok: false, error: "No earlier install to roll back to." });
    }
    const lookupId = (bodyPack && (bodyPack.packId || bodyPack.id || bodyPack.aia))
      || (typeof body.pack === "string" ? body.pack : "")
      || (prior && prior.moduleId)
      || current.packId
      || body.id
      || body.name;
    const catalog = findPack(lookupId, { mine: true, workspace: workspace });
    // Never mutate OFFICIAL / mem.packs rows — copy before setting version.
    const rollPack = Object.assign({}, catalog || {}, bodyPack || {});
    if (!rollPack.id && !rollPack.packId && !rollPack.name) {
      return res.status(404).json({ ok: false, error: "No pack by that name to roll back." });
    }
    if (targetVersion) rollPack.version = targetVersion;
    else if (prior && prior.version) rollPack.version = prior.version;
    const previous = current;
    installPackOnDesk(shop, rollPack);
    installHistory.applyDeskPackVersion(shop, installHistory.versionOf(rollPack, body));
    const ownerAcc = installerAccount(shop, person, found.session);
    const entry = installHistory.recordInstallEvent({
      pack: rollPack,
      shop: shop,
      person: person,
      acc: ownerAcc,
      session: found.session,
      stamp: ownerAcc ? require("./_account-settings").stampWho(person, shop, ownerAcc) : null,
      moduleType: packModuleType(rollPack, body),
      version: installHistory.versionOf(rollPack, body),
      previousVersion: previous.version || null,
      previousModuleId: previous.packId || "",
      action: "rollback",
      status: "rolled_back",
      body: body
    });
    const saved = (await require("./_lib").save()) !== false;
    if (!saved) {
      installHistory.markFailed(entry, "State did not save.");
      installHistory.restoreDeskPack(shop, previous);
      return res.status(503).json({ ok: false, error: "That did not save. Nothing was kept.", history: installHistory.publicEntry(entry) });
    }
    return res.status(200).json({
      ok: true,
      pack: publicPack(rollPack, acc),
      desk: shop.slug,
      history: installHistory.publicEntry(entry),
      note: "Rolled back on this desk. Collect stays HOLD. Nothing was sent."
    });
  }

  if (action === "install-history") {
    if (!workspace) return res.status(400).json({ error: "Open a desk first." });
    const { workspace: shop, person } = personOf(req, workspace);
    if (!shop) return res.status(404).json({ error: "Open a desk first." });
    if (!person) return res.status(403).json({ error: "Sign in on this desk first." });
    // Helpers see display-only actor fields (no accountId / seatOverride / permission).
    return res.status(200).json({
      ok: true,
      desk: shop.slug,
      history: installHistory.installHistoryOf({
        deskId: shop.slug,
        moduleId: body.id || body.pack || body.moduleId,
        moduleType: body.moduleType,
        viewer: person
      })
    });
  }

  return res.status(400).json({ error: "Unknown pack action." });
}

module.exports = packHandler;
module.exports.allPacks = allPacks;
module.exports.findPack = findPack;
module.exports.searchPacks = searchPacks;
module.exports.listingOf = listingOf;
module.exports.grokStudio = grokStudio;
module.exports.collectHoldOf = collectHoldOf;
module.exports.moneyPipeLive = moneyPipeLive;
module.exports.readAiaPack = readAiaPack;
module.exports.packFileOf = packFileOf;
module.exports.ais = ais;
module.exports.useCategories = useCategories;
module.exports.packUseCategoriesOf = packUseCategoriesOf;
