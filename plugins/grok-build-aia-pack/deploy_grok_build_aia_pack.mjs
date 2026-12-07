#!/usr/bin/env node
/**
 * Grok Build AIA Pack card runner — aligned with api/_grok.js desk contract.
 * xAI Chat Completions via fetch. Dry-run without a key.
 * Desk AIs draft / prepare only. Never Yes / Stop / pay / ship / send.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = __dirname

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'))
}

function loadSystemPrompt() {
  return fs.readFileSync(path.join(ROOT, 'GROK_BUILD_SYSTEM_PROMPT.md'), 'utf8')
}

function loadManifest() {
  return readJson('grok-build-aia-pack.json')
}

function apiKey() {
  return (
    process.env.XAI_API_KEY ||
    process.env.GROK_API_KEY ||
    process.env.AIA_GROK_KEY ||
    ''
  ).trim()
}

function cardOf(cardId) {
  const manifest = loadManifest()
  const card = (manifest.cards || []).find((c) => c.card_id === cardId)
  if (!card) throw new Error('Unknown card_id: ' + cardId)
  return card
}

function inputText(input) {
  if (input == null) return ''
  if (typeof input === 'string') return input
  if (typeof input.input === 'string') return input.input
  if (typeof input.text === 'string') return input.text
  // Prefer jobBrief-shaped objects Grok already understands.
  if (input.title || input.notes || input.need || input.kind) {
    return JSON.stringify({
      title: input.title || '',
      notes: input.notes || input.need || '',
      tell: input.tell || '',
      pack: input.pack || 'meta-grok-build',
      kind: input.kind || 'job',
      from: input.from || '',
      amount: input.amount ?? null,
      status: input.status || 'waiting',
      missingWhy: input.why || '',
      desk: input.desk || input.deskName || '',
    })
  }
  if (typeof input.goal === 'string') return input.goal
  if (typeof input.context === 'string') return input.context
  return JSON.stringify(input)
}

function dryRunOutput(cardId, input) {
  const text = inputText(input).toLowerCase()
  if (cardId === 'grok-triage-card') {
    const urgent = /urgent|failed|down|outage|billing|deadline/.test(text)
    return JSON.stringify({
      priority: urgent ? 'urgent' : 'medium',
      queue_name: urgent ? 'priority-desk' : 'general',
      next_card_id: urgent ? 'grok-execute-card' : 'grok-draft-card',
      confidence: urgent ? 0.9 : 0.74,
      extracted_entities: {},
      missing_fields: [],
    })
  }
  const titleMatch = /"title"\s*:\s*"([^"]+)"/.exec(inputText(input))
  const title = (titleMatch && titleMatch[1]) || 'this desk job'
  return JSON.stringify({
    draft: 'DRAFT READY for ' + title + '. Next step is on the card. Nothing sent. Collect stays HOLD.',
    next: 'Human taps Yes or Stop. Copy / Text / Email / Hand after Yes.',
    recs: [
      { kind: 'draft', text: 'Review the draft on the card.' },
      { kind: 'next', text: 'Yes ships the prepared step. Stop discards it.' },
      { kind: 'hold', text: 'Collect stays HOLD until Yes + a real money pipe.' },
    ],
    citations: [],
    fields: {},
  })
}

async function callGrokChat({ model, system, user, temperature, key, search }) {
  const base = (process.env.XAI_API_BASE || 'https://api.x.ai/v1').replace(/\/+$/, '')
  const payload = {
    model,
    temperature: temperature ?? 0.2,
    max_tokens: 360,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  }
  if (search !== false) payload.search_parameters = { mode: 'auto' }

  const r = await fetch(base + '/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + key,
    },
    body: JSON.stringify(payload),
    signal:
      typeof AbortSignal !== 'undefined' && AbortSignal.timeout
        ? AbortSignal.timeout(12000)
        : undefined,
  })
  const bodyText = await r.text()
  let data = {}
  try {
    data = bodyText ? JSON.parse(bodyText) : {}
  } catch {
    data = {}
  }
  if (!r.ok) {
    const err = String((data.error && data.error.message) || bodyText).slice(0, 400)
    if (search !== false && (r.status === 400 || r.status === 422 || /search/i.test(err))) {
      return callGrokChat({ model, system, user, temperature, key, search: false })
    }
    throw new Error('Grok API HTTP ' + r.status + ': ' + err)
  }
  const text =
    (((data.choices || [])[0] || {}).message || {}).content ||
    (((data.choices || [])[0] || {}).text) ||
    ''
  return String(text || '').trim()
}

export async function runGrokBuildCard(cardId, options = {}) {
  const card = cardOf(cardId)
  const dry =
    options.dry_run === true ||
    process.env.AIA_GROK_BUILD_DRY_RUN === '1' ||
    !apiKey()
  const system = loadSystemPrompt()
  const focus = (card.prompt_focus || []).join('\n- ')
  const user =
    'Card: ' +
    card.title +
    ' (' +
    card.card_id +
    ')\nFocus:\n- ' +
    focus +
    '\n\nJob brief (facts only):\n' +
    inputText(options.input)

  if (dry) {
    return {
      card_id: cardId,
      model_used: 'dry-run',
      dry_run: true,
      output: dryRunOutput(cardId, options.input),
      require_human_approval: !!card.require_human_approval,
    }
  }

  const output = await callGrokChat({
    model: options.model || card.model || loadManifest().provider.default_model,
    system,
    user,
    temperature: card.temperature ?? 0.2,
    key: apiKey(),
  })

  return {
    card_id: cardId,
    model_used: options.model || card.model,
    dry_run: false,
    output,
    require_human_approval: !!card.require_human_approval,
  }
}

async function main() {
  const cardId = process.argv[2] || 'grok-triage-card'
  const input = process.argv.slice(3).join(' ') || 'Urgent desk job: billing address failed this morning.'
  const res = await runGrokBuildCard(cardId, { input })
  console.log(JSON.stringify(res, null, 2))
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exitCode = 1
  })
}
