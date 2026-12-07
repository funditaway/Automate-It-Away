#!/usr/bin/env node
/**
 * Execute (prepare) one AIA desk job under HITL rails.
 *
 * Flow: load job → Grok triage/draft/execute card → optional AIA recommend
 * → return needs_review / DRAFT READY. Never ships unless confirmShip=true
 * AND ownerConfirm=true (explicit double gate).
 */
import { runGrokBuildCard } from './deploy_grok_build_aia_pack.mjs'
import { aia, listOpenJobs } from './aiaClient.mjs'
import { loadPluginConfig } from './loadPluginConfig.mjs'

function jobText(job) {
  if (!job) return ''
  return [job.title, job.need, job.notes, job.kind, job.draft, job.next]
    .filter(Boolean)
    .map(String)
    .join('\n')
}

function pickCard(mode) {
  if (mode === 'triage') return 'grok-triage-card'
  if (mode === 'execute') return 'grok-execute-card'
  if (mode === 'followup') return 'grok-followup-card'
  return 'grok-draft-card'
}

export async function executeDeskJob(options = {}) {
  const dry = options.dry_run === true || process.env.AIA_GROK_BUILD_DRY_RUN === '1'
  const mode = options.mode || 'execute'
  const cardId = options.card_id || pickCard(mode)
  const pluginConfig = loadPluginConfig()

  let job = options.job || null
  let aiaResult = null

  if (!job && options.id && !dry) {
    const listed = await aia('GET', '/api/jobs', {
      workspace: options.workspace,
      pin: options.pin,
      session: options.session,
    })
    const open = listOpenJobs(listed)
    job = open.find((j) => j && String(j.id) === String(options.id)) || null
    if (!job) throw new Error('Job not found on desk queue: ' + options.id)
  }

  if (!job) {
    job = {
      id: options.id || 'sim_job',
      title: options.title || 'Simulated desk job',
      notes: options.notes || options.input || 'Dry-run job for Grok Build automation',
      kind: options.kind || 'job',
      status: 'waiting',
      pack: 'meta-grok-build',
    }
  }

  const local = await runGrokBuildCard(cardId, {
    input: {
      title: job.title,
      notes: job.notes,
      need: job.need,
      kind: job.kind,
      text: jobText(job),
      context: options.context,
    },
    dry_run: dry,
  })

  if (!dry && options.syncRecommend !== false && job.id && !String(job.id).startsWith('sim_')) {
    try {
      aiaResult = await aia('POST', '/api/jobs', {
        workspace: options.workspace,
        pin: options.pin,
        session: options.session,
        body: { action: 'recommend', id: job.id },
      })
    } catch (err) {
      aiaResult = {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        status: err.status || null,
      }
    }
  }

  // Double gate — never ship from automation without both flags.
  let ship = null
  if (options.confirmShip === true && options.ownerConfirm === true && job.id && !dry) {
    ship = await aia('POST', '/api/jobs', {
      workspace: options.workspace,
      pin: options.pin,
      session: options.session,
      body: { action: 'ship', id: job.id, text: options.shipText || local.output },
    })
  }

  return {
    ok: true,
    pack: pluginConfig.aia_pack,
    job_id: job.id,
    card_id: cardId,
    status: ship ? 'shipped_by_owner' : 'needs_review',
    note: ship
      ? 'Owner-confirmed ship completed.'
      : 'DRAFT READY. Human Yes still required to ship. Collect stays HOLD.',
    draft: local.output,
    local,
    aia: aiaResult,
    ship,
    rails: pluginConfig.hooks,
  }
}

async function main() {
  const id = process.argv[2] || ''
  const mode = process.argv[3] || 'execute'
  const res = await executeDeskJob({
    id: id || undefined,
    mode,
    dry_run: !id || process.env.AIA_GROK_BUILD_DRY_RUN === '1',
    title: id ? undefined : 'Urgent: desk queue billing job failed',
  })
  console.log(JSON.stringify(res, null, 2))
}

const isMain = process.argv[1] && process.argv[1].endsWith('executeDeskJob.mjs')
if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exitCode = 1
  })
}
