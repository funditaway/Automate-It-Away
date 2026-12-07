#!/usr/bin/env node
/**
 * Grok Build AIA Pack card runner.
 * Uses xAI Chat Completions via fetch. Dry-run without a key.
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
  if (typeof input.title === 'string') {
    return [input.title, input.notes, input.need, input.goal, input.context]
      .filter(Boolean)
      .join('\n')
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
  if (cardId === 'grok-draft-card' || cardId === 'grok-followup-card') {
    return [
      'DRAFT READY for the desk job.',
      'Next step is prepared on the card.',
      'Nothing leaves until a human taps Yes.',
      'Collect stays HOLD.',
    ].join('\n')
  }
  return [
    '## Job execution plan',
    '1. Qualify missing fields on the desk card.',
    '2. Draft the next owner-facing step.',
    '3. If confidence is below 0.85, keep needs_review.',
    '4. Stop for human Yes / Stop / Kill. Ship waits on owner Yes.',
    'Collect stays HOLD.',
  ].join('\n')
}

async function callGrokChat({ model, system, user, temperature, key }) {
  const base = (process.env.XAI_API_BASE || 'https://api.x.ai/v1').replace(/\/+$/, '')
  const r = await fetch(base + '/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + key,
    },
    body: JSON.stringify({
      model,
      temperature: temperature ?? 0.2,
      max_tokens: 700,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
    signal:
      typeof AbortSignal !== 'undefined' && AbortSignal.timeout
        ? AbortSignal.timeout(20000)
        : undefined,
  })
  if (!r.ok) {
    const body = await r.text()
    throw new Error('Grok API HTTP ' + r.status + ': ' + body.slice(0, 400))
  }
  const data = await r.json()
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
    '\n\nInput:\n' +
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
    temperature: card.temperature,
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
