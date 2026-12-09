#!/usr/bin/env node
/**
 * Gemini AIA Pack card runner.
 * Interactions API via fetch (POST /v1beta/interactions). Dry-run without a key.
 * Desk AIs draft only. Never Yes / Stop / pay / send.
 *
 * Models follow google-gemini/gemini-skills (vendored under ./skills).
 * Deprecated generateContent / gemini-2.x are not used for new calls.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = __dirname
const DEFAULT_MODEL = 'gemini-4-hydrogen'
const API_REVISION = '2026-05-20'

/** Map deprecated / persisted model ids onto Interactions-ready defaults. */
function normalizeGeminiModel(model) {
  const raw = String(model || '').trim()
  if (!raw) return DEFAULT_MODEL
  // Keep specialty / current non-text models untouched (TTS, Live, Omni, image, etc.).
  if (/-tts|-live|-image|omni|nano-banana|embedding|decision|genie|transcribe|lyria/i.test(raw)) {
    return raw
  }
  if (/^gemini-4-/i.test(raw) || /^gemini-3\.5-flash-lite$/i.test(raw)) return raw
  // Deprecated lite → latest flash-lite (including gemini-2.0-flash-lite).
  if (/flash-lite/i.test(raw) && /^gemini-(?:1\.5|2\.0|2\.5|3\.1)/i.test(raw)) {
    return 'gemini-3.5-flash-lite'
  }
  // Deprecated pro → neon (versioned / preview / exp included).
  if (/^gemini-(?:2\.0-pro|2\.5-pro|3\.1-pro)/i.test(raw)) return 'gemini-4-neon'
  // Deprecated text flash families, including versioned / preview / exp / dated suffixes.
  if (/^gemini-1\.5/i.test(raw)) return DEFAULT_MODEL
  if (/^gemini-2\.0/i.test(raw)) return DEFAULT_MODEL
  if (/^gemini-2\.5-flash/i.test(raw)) return DEFAULT_MODEL
  if (/^gemini-3-flash/i.test(raw)) return DEFAULT_MODEL
  if (/^gemini-3\.[5-8]-flash(?!-lite)/i.test(raw)) return DEFAULT_MODEL
  return raw
}

function interactionFailed(data) {
  if (!data || typeof data !== 'object') return 'empty-interaction'
  const status = String(data.status || '').toLowerCase()
  if (!status || status === 'completed' || status === 'succeeded' || status === 'ok') return ''
  return String((data.error && (data.error.message || data.error)) || 'status-' + status)
}

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'))
}

function loadSystemPrompt() {
  return fs.readFileSync(path.join(ROOT, 'GEMINI_SYSTEM_PROMPT.md'), 'utf8')
}

function loadManifest() {
  return readJson('gemini-aia-pack.json')
}

function cardOf(cardId) {
  const manifest = loadManifest()
  const card = (manifest.cards || []).find((c) => c.card_id === cardId)
  if (!card) {
    try {
      const extra = readJson('intake-followup-cards.json')
      const hit = (extra.cards || []).find((c) => c.card_id === cardId)
      if (hit) return hit
    } catch {
      /* optional */
    }
    throw new Error('Unknown card_id: ' + cardId)
  }
  return card
}

function inputText(input) {
  if (input == null) return ''
  if (typeof input === 'string') return input
  if (typeof input.input === 'string') return input.input
  if (typeof input.text === 'string') return input.text
  if (typeof input.goal === 'string') return input.goal
  if (typeof input.context === 'string') return input.context
  return JSON.stringify(input)
}

function dryRunOutput(cardId, input) {
  const text = inputText(input).toLowerCase()
  if (cardId === 'gemini-triage-card' || cardId === 'gemini-intake-card') {
    const urgent = /urgent|failed|auto-pay|billing/.test(text)
    return JSON.stringify({
      priority: urgent ? 'urgent' : 'medium',
      queue_name: urgent ? 'billing-support' : 'general',
      next_card_id: 'gemini-draft-card',
      confidence: urgent ? 0.91 : 0.72,
      extracted_entities: {},
      missing_fields: [],
    })
  }
  if (cardId === 'gemini-draft-card' || cardId === 'gemini-followup-card') {
    return [
      'Confirming we received the address update request.',
      'We will send a short summary once the billing profile is updated.',
      'No specific time promised until verified.',
      'Nothing leaves until a human taps Yes.',
    ].join('\n')
  }
  return [
    '## Workflow spec',
    '1. Classify document type.',
    '2. Check missing fields.',
    '3. If confidence is below 0.85, flag needs_review for human Yes / Stop.',
    'Never auto-send. Collect stays HOLD.',
  ].join('\n')
}

/** Extract final text from an Interactions API resource. */
function interactionText(data) {
  if (!data || typeof data !== 'object') return ''
  if (typeof data.output_text === 'string' && data.output_text) return data.output_text
  const steps = Array.isArray(data.steps) ? data.steps : []
  const texts = []
  for (const step of steps) {
    if (!step || step.type !== 'model_output' || !Array.isArray(step.content)) continue
    for (const part of step.content) {
      if (part && part.type === 'text' && part.text) texts.push(part.text)
    }
  }
  return texts.join('\n')
}

async function callGeminiInteraction({ model, system, user, apiKey }) {
  const url = 'https://generativelanguage.googleapis.com/v1beta/interactions'
  const r = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
      'Api-Revision': API_REVISION,
    },
    body: JSON.stringify({
      model: normalizeGeminiModel(model),
      input: user,
      system_instruction: system,
      store: false,
    }),
    signal:
      typeof AbortSignal !== 'undefined' && AbortSignal.timeout
        ? AbortSignal.timeout(20000)
        : undefined,
  })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) {
    const msg = (data.error && data.error.message) || 'http-' + r.status
    throw new Error(String(msg))
  }
  const failed = interactionFailed(data)
  if (failed) throw new Error(String(failed))
  const text = interactionText(data)
  if (!text) throw new Error('empty-interaction-output')
  return text
}

/**
 * Run one Gemini card. Returns { ok, output, model_used, dry_run }.
 */
export async function runGeminiCard(cardId, opts = {}) {
  const card = cardOf(cardId)
  const manifest = loadManifest()
  const model = normalizeGeminiModel(
    card.model || manifest.provider.default_model || DEFAULT_MODEL,
  )
  const system = loadSystemPrompt()
  const focus = Array.isArray(card.prompt_focus) ? card.prompt_focus.join('\n') : ''
  const user = [
    'Card: ' + cardId,
    'Title: ' + (card.title || cardId),
    'Output format: ' + (card.output_format || 'text'),
    focus ? 'Focus:\n' + focus : '',
    'Input:\n' + inputText(opts),
  ]
    .filter(Boolean)
    .join('\n\n')

  const envName = (manifest.provider && manifest.provider.auth_env) || 'GEMINI_API_KEY'
  const apiKey = process.env[envName] || process.env.GOOGLE_API_KEY || ''
  const forceDry = opts.dry_run === true || process.env.AIA_GEMINI_DRY_RUN === '1'

  if (!apiKey || forceDry) {
    return {
      ok: true,
      output: dryRunOutput(cardId, opts),
      model_used: model,
      dry_run: true,
      api: 'interactions',
      note: apiKey ? 'dry_run forced' : 'missing ' + envName + '; dry-run fixture used',
    }
  }

  const output = await callGeminiInteraction({
    model,
    system,
    user,
    apiKey,
  })
  return { ok: true, output, model_used: model, dry_run: false, api: 'interactions' }
}

async function smoke() {
  const res = await runGeminiCard('gemini-triage-card', {
    input: {
      item_id: 'Q-smoke',
      channel: 'email',
      text: 'Urgent: Client says their policy billing address is wrong and their auto-pay failed this morning.',
    },
  })
  console.log(JSON.stringify({ smoke: 'gemini-triage-card', ...res }, null, 2))
  if (!res.output) process.exitCode = 1
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  smoke().catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
}
