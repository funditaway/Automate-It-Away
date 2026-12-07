import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export function loadPluginConfig() {
  const yamlPath = path.join(__dirname, 'aia-grok-build-plugin.yaml')
  const raw = fs.readFileSync(yamlPath, 'utf8')
  // Tiny YAML subset parser for this pack's flat hook config (no js-yaml required).
  const hooks = {
    on_queue_item_created: {
      card_id: 'grok-triage-card',
      auto_advance_on_confidence: 0.85,
      fallback_status: 'needs_review',
    },
    on_draft_requested: {
      card_id: 'grok-draft-card',
      require_human_approval: true,
    },
    on_job_execute_requested: {
      card_id: 'grok-execute-card',
      require_human_approval: true,
    },
    on_followup: {
      card_id: 'grok-followup-card',
      require_human_approval: true,
    },
  }
  const confMatch = raw.match(/auto_advance_on_confidence:\s*([0-9.]+)/)
  if (confMatch) {
    hooks.on_queue_item_created.auto_advance_on_confidence = Number(confMatch[1])
  }
  return {
    id: 'grok-build-aia-pack',
    aia_pack: 'grok',
    aia: 'grok.aia',
    hooks,
    runtime: {
      worker: './processQueueItemV2.mjs',
      automation: './runQueueAutomation.mjs',
    },
  }
}
