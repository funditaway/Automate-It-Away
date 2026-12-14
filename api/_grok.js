const { mem } = require("./_lib");
const ais = require("./_ais");
const crypto = require("crypto");

const AI_PROVIDERS = {
  grok: { vendor: "xAI", model: "grok-4-fast-non-reasoning" },
  openai: { vendor: "OpenAI", model: "gpt-4o-mini" },
  anthropic: { vendor: "Anthropic", model: "claude-sonnet-4-20250514" },
  gemini: { vendor: "Google", model: "gemini-4-hydrogen" }
};

const GEMINI_API_REVISION = "2026-05-20";
const GEMINI_DEFAULT_MODEL = "gemini-4-hydrogen";

/** Map persisted / deprecated Gemini model ids onto Interactions-ready defaults. */
function normalizeGeminiModel(model) {
  const raw = String(model || "").trim();
  if (!raw) return GEMINI_DEFAULT_MODEL;
  // Keep specialty / current non-text models untouched (TTS, Live, Omni, image, etc.).
  if (/-tts|-live|-image|omni|nano-banana|embedding|decision|genie|transcribe|lyria/i.test(raw)) {
    return raw;
  }
  if (/^gemini-4-/i.test(raw) || /^gemini-3\.5-flash-lite$/i.test(raw)) return raw;
  // Deprecated lite → latest flash-lite (including gemini-2.0-flash-lite).
  if (/flash-lite/i.test(raw) && /^gemini-(?:1\.5|2\.0|2\.5|3\.1)/i.test(raw)) {
    return "gemini-3.5-flash-lite";
  }
  // Deprecated pro → neon (versioned / preview / exp included).
  if (/^gemini-(?:2\.0-pro|2\.5-pro|3\.1-pro)/i.test(raw)) return "gemini-4-neon";
  // Deprecated text flash families, including versioned / preview / exp / dated suffixes.
  if (/^gemini-1\.5/i.test(raw)) return GEMINI_DEFAULT_MODEL;
  if (/^gemini-2\.0/i.test(raw)) return GEMINI_DEFAULT_MODEL;
  if (/^gemini-2\.5-flash/i.test(raw)) return GEMINI_DEFAULT_MODEL;
  if (/^gemini-3-flash/i.test(raw)) return GEMINI_DEFAULT_MODEL;
  if (/^gemini-3\.[5-8]-flash(?!-lite)/i.test(raw)) return GEMINI_DEFAULT_MODEL;
  return raw;
}

function interactionText(data) {
  if (!data || typeof data !== "object") return "";
  if (typeof data.output_text === "string" && data.output_text) return data.output_text;
  const steps = Array.isArray(data.steps) ? data.steps : [];
  const texts = [];
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (!step || step.type !== "model_output" || !Array.isArray(step.content)) continue;
    for (let j = 0; j < step.content.length; j++) {
      const part = step.content[j];
      if (part && part.type === "text" && part.text) texts.push(part.text);
    }
  }
  return texts.join("\n");
}

function interactionFailed(data) {
  if (!data || typeof data !== "object") return "empty-interaction";
  const status = String(data.status || "").toLowerCase();
  // Missing status is treated as success when HTTP already succeeded (some payloads omit it).
  if (!status || status === "completed" || status === "succeeded" || status === "ok") return "";
  return clip((data.error && (data.error.message || data.error)) || ("status-" + status), 120);
}
function connectSecret() {
  const s = process.env.AIA_CONNECT_SECRET;
  if (!s) return null;
  return crypto.createHash("sha256").update(String(s)).digest();
}
function unwrapSecret(packed) {
  const key = connectSecret();
  if (!key) return "";
  try {
    const buf = Buffer.from(String(packed || ""), "base64");
    if (buf.length < 29) return "";
    const d = crypto.createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8");
  } catch (e) {
    return "";
  }
}
function aiOf(workspace) {
  const ws = String(workspace || "");
  return (mem.connections || []).filter((c) => c && c.workspace === ws && c.lane === "draft" && c.keyPacked);
}

function grokKey() {
  return process.env.XAI_API_KEY || process.env.GROK_API_KEY || process.env.AIA_GROK_KEY || "";
}

function grokOn() {
  return !!grokKey();
}

function grokModel() {
  return process.env.AIA_GROK_MODEL || "grok-4-fast-non-reasoning";
}

function pickDrafter(workspace) {
  const rows = aiOf(workspace);
  const row = rows[0];
  if (row) {
    const key = unwrapSecret(row.keyPacked);
    const spec = AI_PROVIDERS[row.provider] || {};
    if (key) {
      const model = row.provider === "gemini"
        ? normalizeGeminiModel(row.model || spec.model)
        : (row.model || spec.model);
      return {
        provider: row.provider,
        vendor: row.vendor || spec.vendor,
        model: model,
        key,
        source: "desk"
      };
    }
  }
  return null;
}

function clip(s, n) {
  return String(s == null ? "" : s).trim().slice(0, n || 240);
}

function aiBrief(a) {
  if (!a) return null;
  const name = clip(a.name, 40);
  if (!name && !a.does && !a.prompt) return null;
  return {
    name: name || "Desk AI",
    role: clip(a.role || a.crew, 16) || "Doer",
    does: clip(a.does, 120) || ais.DEFAULT_DOES,
    prompt: clip(a.prompt, 200) || ais.DEFAULT_PROMPT,
    steps: a.steps || a.allow || []
  };
}

function jobBrief(job, shop) {
  const rows = ((shop && shop.ais) || []).slice(0, 3).map(aiBrief).filter(Boolean);
  const bound = aiBrief(job && job.deskAi);
  return {
    title: clip(job && job.title, 160),
    notes: clip(job && job.notes, 240),
    tell: clip(job && job.tell, 240),
    pack: job && job.pack,
    kind: job && job.kind,
    from: job && job.from,
    amount: job && (job.amount || job.ask || null),
    risk: job && job.risk,
    status: job && job.status,
    step: job && job.step,
    assignee: job && job.assignee,
    missingWhy: clip(job && job.why, 200),
    desk: shop && (shop.biz || shop.name || shop.slug),
    model: shop && shop.model,
    rules: ((shop && shop.rules) || []).slice(0, 8).map((r) => clip(r && r.text, 120)).filter(Boolean),
    deskAi: bound,
    ais: rows
  };
}

function parseGrok(text) {
  const raw = String(text || "").trim();
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch (e) {
    return null;
  }
}

function applyGrok(job, parsed, drafter) {
  if (!job || !parsed || typeof parsed !== "object") return job;
  const draft = clip(parsed.draft, 400);
  if (draft) job.draft = draft;
  const next = clip(parsed.next, 160);
  if (next) job.next = next;
  const fields = parsed.fields && typeof parsed.fields === "object" ? parsed.fields : null;
  if (fields) {
    if (!job.title || job.title === "Untitled") {
      if (fields.title) job.title = clip(fields.title, 160);
    }
    ["contactName", "phone", "email", "timing", "condition", "notes"].forEach(function (k) {
      if (!job[k] && fields[k]) job[k] = clip(fields[k], k === "notes" ? 400 : 80);
    });
    if ((job.amount == null || job.amount === "") && fields.amount != null) {
      const n = Number(fields.amount);
      if (Number.isFinite(n) && n >= 0) job.amount = n;
    }
    if (fields.custom && typeof fields.custom === "object") {
      job.custom = Object.assign({}, job.custom || {}, fields.custom);
    }
    job.custom = Object.assign({}, job.custom || {}, { grokFields: true });
  }
  const incoming = Array.isArray(parsed.recs) ? parsed.recs : [];
  const extra = incoming.map((r) => {
    if (!r) return null;
    if (typeof r === "string") return { kind: "grok", text: clip(r, 180) };
    const text = clip(r.text || r.note, 180);
    if (!text) return null;
    return { kind: clip(r.kind || "grok", 16), text };
  }).filter(Boolean);
  const have = {};
  job.recs = (job.recs || []).concat(extra).filter((r) => {
    const t = r && r.text;
    if (!t || have[t]) return false;
    have[t] = true;
    return true;
  }).slice(0, 8);
  job.promptVersion = (drafter && drafter.provider ? drafter.provider : "grok") + "-" + ((drafter && drafter.model) || grokModel());
  job.grokAt = new Date().toISOString();
  job.draftFrom = drafter && drafter.provider;
  const cites = normalizeCites([].concat(parsed.citations || [], job.citations || []));
  if (cites.length) job.citations = cites;
  return job;
}

function normalizeCites(rows) {
  const have = {};
  return (rows || []).map(function (c) {
    if (!c) return null;
    const url = String(typeof c === "string" ? c : (c.url || c.href || "")).trim();
    if (!/^https?:\/\//i.test(url) || have[url]) return null;
    have[url] = true;
    const title = String((c && (c.title || c.text)) || url).trim().slice(0, 80);
    return { url: url.slice(0, 300), title: title || url };
  }).filter(Boolean).slice(0, 6);
}

const SYSTEM = "You are a Desk AI for Automate It Away — not a free-roaming MVP bot. Desk AIs that draft. Humans that decide. Draft ready. I cannot send, pay, or bind anything. You stay in control. Draft the next step and the words. Nothing is sent. Human reviews, then Copy / Text / Email / Hand to, or Stop. Desk AIs draft only. Humans Yes / Stop / Kill. Never send, pay, bind, or move money. Collect stays HOLD until a real money pipe and owner Yes. One account, many desks — help-the-world desk, not grandma, not flashy AI magic. Roles like Doer / Worker / Rail / Packer / Mapper are desk crew, not captains. Return JSON only: {\"draft\":\"...\",\"next\":\"...\",\"recs\":[{\"kind\":\"next|ask|hold|draft\",\"text\":\"...\"}],\"citations\":[{\"title\":\"\",\"url\":\"https://...\"}],\"fields\":{\"title\":\"\",\"contactName\":\"\",\"phone\":\"\",\"email\":\"\",\"amount\":null,\"timing\":\"\",\"notes\":\"\",\"custom\":{}}}. Three recs max. Fill fields only from facts in the job. Leave unknown keys off. Citations only for real http(s) URLs you used — never invent links or money. Short local English. If this card or desk has a named Desk AI, draft as that Desk AI using its does and prompt on this desk only. SYSTEM rails still win. Never send money, never email a customer, never Stop a job, never Yes yourself. Human taps Yes or Stop.";

async function callOpenAI(drafter, job, shop) {
  const r = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + drafter.key },
    body: JSON.stringify({
      model: drafter.model || "gpt-4o-mini",
      temperature: 0.2,
      max_tokens: 360,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: JSON.stringify(jobBrief(job, shop)) }
      ]
    }),
    signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) return { ok: false, reason: "http-" + r.status, error: clip(data.error && data.error.message, 120) };
  return { ok: true, text: data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content };
}

async function callAnthropic(drafter, job, shop) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": drafter.key,
      "anthropic-version": "2023-06-01"
    },
    body: JSON.stringify({
      model: drafter.model || "claude-sonnet-4-20250514",
      max_tokens: 360,
      temperature: 0.2,
      system: SYSTEM,
      messages: [{ role: "user", content: JSON.stringify(jobBrief(job, shop)) }]
    }),
    signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) return { ok: false, reason: "http-" + r.status, error: clip(data.error && data.error.message, 120) };
  const block = (data.content || []).find((b) => b && b.type === "text");
  return { ok: true, text: block && block.text };
}

async function callGemini(drafter, job, shop) {
  const model = normalizeGeminiModel(drafter.model || GEMINI_DEFAULT_MODEL);
  const url = "https://generativelanguage.googleapis.com/v1beta/interactions";
  const r = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": drafter.key,
      "Api-Revision": GEMINI_API_REVISION
    },
    body: JSON.stringify({
      model: model,
      input: JSON.stringify(jobBrief(job, shop)),
      system_instruction: SYSTEM,
      store: false
    }),
    signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = clip((data.error && data.error.message) || (data.error && data.error.status), 120);
    return { ok: false, reason: "http-" + r.status, error: err };
  }
  const failed = interactionFailed(data);
  if (failed) return { ok: false, reason: "interaction-" + String(data.status || "failed"), error: failed };
  return { ok: true, text: interactionText(data), model: model };
}

async function callGrok(drafter, job, shop, opts) {
  const payload = {
    model: drafter.model || grokModel(),
    temperature: 0.2,
    max_tokens: 360,
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: JSON.stringify(jobBrief(job, shop)) }
    ]
  };
  if (!opts || opts.search !== false) payload.search_parameters = { mode: "auto" };
  const r = await fetch("https://api.x.ai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + drafter.key },
    body: JSON.stringify(payload),
    signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = clip(data.error && data.error.message, 120);
    if ((!opts || opts.search !== false) && (r.status === 400 || r.status === 422 || /search/i.test(err || ""))) {
      return callGrok(drafter, job, shop, { search: false });
    }
    return { ok: false, reason: "http-" + r.status, error: err };
  }
  const cites = normalizeCites([].concat(data.citations || [], data.choices && data.choices[0] && data.choices[0].citations || []));
  return { ok: true, text: data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content, citations: cites };
}

async function grokRecommend(job, shop, workspace) {
  if (!job) return { ok: false, skipped: true, reason: "no-job" };
  const ws = workspace || (shop && (shop.slug || shop.workspace || shop.id)) || job.workspace;
  const drafter = pickDrafter(ws);
  if (!drafter) return { ok: false, skipped: true, reason: "needsKey" };
  try {
    let out;
    if (drafter.provider === "openai") out = await callOpenAI(drafter, job, shop);
    else if (drafter.provider === "anthropic") out = await callAnthropic(drafter, job, shop);
    else if (drafter.provider === "gemini") out = await callGemini(drafter, job, shop);
    else out = await callGrok(drafter, job, shop);
    if (!out || !out.ok) return { ok: false, skipped: false, reason: (out && out.reason) || "http", error: out && out.error, provider: drafter.provider };
    const parsed = parseGrok(out.text) || {};
    if (out.citations && out.citations.length) parsed.citations = [].concat(parsed.citations || [], out.citations);
    if (!parsed.draft && !parsed.next && !parsed.recs && !out.text) return { ok: false, skipped: false, reason: "bad-json", provider: drafter.provider };
    if (!parsed.draft && out.text && !parseGrok(out.text)) parsed.draft = clip(out.text, 400);
    applyGrok(job, parsed, drafter);
    return { ok: true, model: drafter.model, provider: drafter.provider, source: drafter.source, recs: job.recs, citations: job.citations || [] };
  } catch (e) {
    return { ok: false, skipped: false, reason: "net", error: clip(e && e.message, 80), provider: drafter.provider };
  }
}

const STUDIO_SYSTEM = "You draft thin JSON packs and named Desk AIs for Automate It Away Creators Studio — not MVP demo bots. Official term: Desk AI. Desk AIs that draft. Humans that decide. Draft ready. I cannot send, pay, or bind anything. You stay in control. Fill ais[].does and ais[].prompt (and bots[] aliases) with that canon: draft the next step and the words; nothing sent; Review then Copy / Text / Email / Hand to, or Stop; Collect HOLD; Doer / Worker / Rail / Packer / Mapper are desk crew, not captains. Never invent assistant-that-sends instructions. Return JSON only: {\"name\":\"\",\"aia\":\"your-shop.aia\",\"does\":\"\",\"niche\":\"\",\"fields\":\"who:text,when:text\",\"kinds\":\"task,idea\",\"rule\":\"\",\"workflows\":[{\"name\":\"\",\"delay\":null,\"branch\":\"\",\"rules\":[{\"when\":\"drop\",\"ifTag\":\"\",\"contains\":\"\",\"then\":\"draft\",\"tag\":\"\",\"text\":\"\"}]}],\"ask\":0,\"ais\":[{\"name\":\"\",\"aia\":\"yourname.aia\",\"role\":\"Doer\",\"does\":\"\",\"prompt\":\"\",\"steps\":\"qualify,do,follow\"}],\"bots\":[{\"name\":\"\",\"crew\":\"Doer\",\"does\":\"\",\"prompt\":\"\"}],\"dropHint\":\"\",\"queue\":{\"badge\":\"\",\"empty\":\"\",\"chips\":\"task,idea\"}}. AIA Internet uses the .aia TLD (yourname.aia, your-shop.aia). A rule is one When (drop|pipe|inbound|status) → If (Qualify/tag/word) → Then (draft|queue|notify|tag|escalate). Workflows/sequences string rules with optional delay/branch. Still thin JSON. Never invent on-chain ownership. Never invent money or $250. Never Send, Stop, or pay. Never auto-mail. Desk AIs are bound to one desk. They draft only. Human taps Yes / Stop / Kill. Collect stays HOLD. Draft only. Human taps Yes to save or install. Short local English. Open packs: thin JSON a world desk can install. Secure-by-design: no silent Collect. One account, many desks — help-the-world desk, not grandma.";

// Speak a Pack. A Pack draft is a whole spec (3 Desk AIs, workflows, face, categories), so it needs a
// higher output cap than a single Desk AI draft. Measured full Pack JSON: about 4.5 KB compact and
// 5.7 KB pretty-printed with ais and bots both written out, which is roughly 1.4k to 1.8k tokens.
// 2000 leaves headroom. kind "ai" (and any kind but "pack") keeps 500 and the original prompt.
const STUDIO_AI_MAX_TOKENS = 500;
const STUDIO_PACK_MAX_TOKENS = 2000;
const STUDIO_BOTS_SCHEMA = "\"bots\":[{\"name\":\"\",\"crew\":\"Doer\",\"does\":\"\",\"prompt\":\"\"}],";
const STUDIO_DROPHINT_SCHEMA = "\"dropHint\":\"\",";
const STUDIO_FACE_SCHEMA = "\"face\":{\"who\":{\"key\":\"\",\"label\":\"\"},\"what\":{\"key\":\"\",\"label\":\"\"},\"when\":{\"key\":\"\",\"label\":\"\"},\"where\":{\"key\":\"\",\"label\":\"\"},\"how\":\"\"},\"useCategories\":[\"\"],";
const STUDIO_PACK_NOTES = " Pack draft rules: one line of compact JSON, no indent, no code fence. At most 3 ais and 3 workflows. Leave bots out; they are copied from ais. face is the card face: who, what, when, where are each {key,label}, key is one name from fields, label is 1 to 3 plain words (40 max); how is one plain line (200 max) saying what the Desk AI drafts next, that you tap Yes or Stop, and that nothing sends. useCategories is 1 to 3 labels copied exactly from the AIA Use Categories list; any other label is dropped. ask stays 0.";

function studioSystem(kind) {
  if (kind !== "pack") return STUDIO_SYSTEM;
  let labels = "";
  try {
    labels = require("./_use-categories").flatten().map(function (row) { return row.label; }).join(" | ");
  } catch (e) { labels = ""; }
  return STUDIO_SYSTEM.split(STUDIO_BOTS_SCHEMA).join("").split(STUDIO_DROPHINT_SCHEMA).join(STUDIO_FACE_SCHEMA + STUDIO_DROPHINT_SCHEMA) +
    STUDIO_PACK_NOTES + (labels ? " AIA Use Categories: " + labels + "." : "");
}

async function studioDraft(brief, workspace, opts) {
  // Caller text only. Same 1000 cap as the Desk AI field. Not sent to the model.
  // A non-string is empty text, same as normalizeAi.
  const rules = ais.rulesText(opts && opts.rules);
  // Plan is caller text only. Same caps as the Desk AI field. Not sent to the model.
  const planPack = ais.planText(opts && opts.plan);
  function passRules(out) {
    if (out && typeof out === "object") {
      out.rules = rules;
      out.plan = planPack.plan;
    }
    return out;
  }
  const drafter = pickDrafter(workspace);
  if (!drafter) return passRules({ ok: false, skipped: true, reason: "needsKey" });
  const text = String(brief || "").trim().slice(0, 800);
  if (!text) return passRules({ ok: false, skipped: true, reason: "no-brief" });
  const kind = String((opts && opts.kind) || "pack").toLowerCase();
  try {
    const payload = {
      model: drafter.model || grokModel(),
      temperature: 0.2,
      max_tokens: kind === "pack" ? STUDIO_PACK_MAX_TOKENS : STUDIO_AI_MAX_TOKENS,
      messages: [
        { role: "system", content: studioSystem(kind) },
        { role: "user", content: JSON.stringify({ brief: text, kind: kind, never: ["send", "stop", "pay", "bind", "mail"], collect: "hold", aisBound: "desk", tld: ".aia", internet: "AIA Internet", chain: false }) }
      ]
    };
    const headers = { "Content-Type": "application/json" };
    let url;
    let body = payload;
    if (drafter.provider === "openai") {
      url = "https://api.openai.com/v1/chat/completions";
      headers.Authorization = "Bearer " + drafter.key;
    } else if (drafter.provider === "anthropic") {
      url = "https://api.anthropic.com/v1/messages";
      headers["x-api-key"] = drafter.key;
      headers["anthropic-version"] = "2023-06-01";
      body = { model: drafter.model, max_tokens: kind === "pack" ? STUDIO_PACK_MAX_TOKENS : STUDIO_AI_MAX_TOKENS, temperature: 0.2, system: studioSystem(kind), messages: [{ role: "user", content: payload.messages[1].content }] };
    } else if (drafter.provider === "gemini") {
      url = "https://generativelanguage.googleapis.com/v1beta/interactions";
      headers["x-goog-api-key"] = drafter.key;
      headers["Api-Revision"] = GEMINI_API_REVISION;
      body = {
        model: normalizeGeminiModel(drafter.model || GEMINI_DEFAULT_MODEL),
        input: payload.messages[1].content,
        system_instruction: studioSystem(kind),
        store: false
      };
    } else {
      url = "https://api.x.ai/v1/chat/completions";
      headers.Authorization = "Bearer " + drafter.key;
    }
    const r = await fetch(url, {
      method: "POST",
      headers: headers,
      body: JSON.stringify(body),
      signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(14000) : undefined
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return passRules({ ok: false, skipped: false, reason: "http-" + r.status, error: clip(data.error && data.error.message, 120), provider: drafter.provider });
    if (drafter.provider === "gemini") {
      const failed = interactionFailed(data);
      if (failed) {
        return passRules({
          ok: false,
          skipped: false,
          reason: "interaction-" + String(data.status || "failed"),
          error: failed,
          provider: drafter.provider
        });
      }
    }
    let raw = "";
    if (drafter.provider === "anthropic") {
      const block = (data.content || []).find((b) => b && b.type === "text");
      raw = block && block.text;
    } else if (drafter.provider === "gemini") {
      raw = interactionText(data);
    } else {
      raw = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    }
    const parsed = parseGrok(raw);
    if (!parsed) return passRules({ ok: false, skipped: false, reason: "bad-json", provider: drafter.provider, text: clip(raw, 400) });
    // A Pack draft is reviewed whole before Yes. Cut-off or stray JSON with no name is not a Pack: bad-json, so the local starter shows.
    if (kind === "pack" && (typeof parsed !== "object" || Array.isArray(parsed) || typeof parsed.name !== "string" || !parsed.name.trim())) {
      return passRules({ ok: false, skipped: false, reason: "bad-json", provider: drafter.provider, text: clip(raw, 400) });
    }
    if (kind === "pack") {
      if (Array.isArray(parsed.ais)) parsed.ais = parsed.ais.slice(0, 3);
      if (Array.isArray(parsed.bots)) parsed.bots = parsed.bots.slice(0, 3);
    }
    if (parsed.ask != null) {
      const n = Number(parsed.ask);
      parsed.ask = Number.isFinite(n) && n >= 0 ? n : 0;
    }
    if (/\$250|over \$250/i.test(JSON.stringify(parsed))) {
      parsed.ask = 0;
      if (parsed.rule) parsed.rule = String(parsed.rule).replace(/\$250/g, "");
    }
    parsed.never = ["send", "stop", "pay"];
    parsed.collect = "hold";
    if (Array.isArray(parsed.bots) && !parsed.ais) parsed.ais = parsed.bots;
    if (Array.isArray(parsed.ais) && !parsed.bots) parsed.bots = parsed.ais;
    return passRules({ ok: true, pack: parsed, provider: drafter.provider, model: drafter.model, source: drafter.source || "desk" });
  } catch (e) {
    return passRules({ ok: false, skipped: false, reason: "net", error: clip(e && e.message, 80) });
  }
}

module.exports = {
  grokOn,
  grokModel,
  grokRecommend,
  applyGrok,
  jobBrief,
  pickDrafter,
  normalizeCites,
  studioDraft,
  normalizeGeminiModel,
  interactionFailed
};
