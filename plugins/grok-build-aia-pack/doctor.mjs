#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const requiredFiles = [
  './grok-build-aia-pack.json',
  './GROK_BUILD_SYSTEM_PROMPT.md',
  './deploy_grok_build_aia_pack.mjs',
  './queue-card-schema.json',
  './aia-grok-build-plugin.yaml',
  './.cursor/rules/grok-build-aia-pack.mdc',
  './eval-fixtures.json',
  './queue-ui-model.json',
  './processQueueItem.mjs',
  './processQueueItemV2.mjs',
  './run-evals.mjs',
  './executeDeskJob.mjs',
  './runQueueAutomation.mjs',
  './aiaClient.mjs',
  './doctor.mjs',
  './withRetry.mjs',
  './audit-log-schema.json',
  './validateState.mjs',
  './loadPluginConfig.mjs',
  './queueApiHandler.mjs',
  './serve-queue.mjs',
  './queueStore.mjs',
  './readBodyLimited.mjs',
  './grok-build-desk.html',
  './grok-build-desk.css',
  './grok-build-desk.js',
  './package.json',
  './.env.example',
  './README.md',
]

let issues = 0

for (const file of requiredFiles) {
  const p = path.join(__dirname, file)
  if (!fs.existsSync(p)) {
    console.error('MISSING  ' + file)
    issues += 1
  } else {
    console.log('OK       ' + file)
  }
}

try {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'grok-build-aia-pack.json'), 'utf8'))
  const envVar = (manifest.provider && manifest.provider.auth_env) || 'XAI_API_KEY'
  const hasKey = !!(
    process.env[envVar] ||
    process.env.GROK_API_KEY ||
    process.env.AIA_GROK_KEY
  )
  if (!hasKey) {
    console.warn('WARN     No xAI/Grok key set (dry-run will be used)')
  } else {
    console.log('OK       Grok / xAI key environment variable is set')
  }
  if (!manifest.rails || !manifest.rails.some((r) => /draft|HOLD|Yes/i.test(r))) {
    console.error('ERROR    Manifest missing HITL / Collect HOLD rails')
    issues += 1
  } else {
    console.log('OK       Manifest HITL rails present')
  }
} catch (err) {
  console.error('ERROR    Failed parsing grok-build-aia-pack.json: ' + err.message)
  issues += 1
}

try {
  JSON.parse(fs.readFileSync(path.join(__dirname, 'queue-card-schema.json'), 'utf8'))
  console.log('OK       queue-card-schema.json parsed cleanly')
} catch (err) {
  console.error('ERROR    queue-card-schema.json: ' + err.message)
  issues += 1
}

if (issues) {
  console.error('doctor: FAIL ' + issues)
  process.exitCode = 1
} else {
  console.log('doctor: ok')
}
