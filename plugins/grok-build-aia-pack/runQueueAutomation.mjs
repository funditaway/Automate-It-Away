#!/usr/bin/env node
/**
 * Grok Build automation: execute (prepare) open jobs on an AIA desk queue.
 *
 * Default: dry-run simulation. Live mode pulls GET /api/jobs and runs
 * executeDeskJob per card — stopping at needs_review / DRAFT READY.
 * Never auto-ships.
 */
import { aia, listOpenJobs } from './aiaClient.mjs'
import { executeDeskJob } from './executeDeskJob.mjs'
import { processQueueItemV2 } from './processQueueItemV2.mjs'
import { loadPluginConfig } from './loadPluginConfig.mjs'

export async function runQueueAutomation(options = {}) {
  const dry =
    options.dry_run === true ||
    process.env.AIA_GROK_BUILD_DRY_RUN === '1' ||
    (!options.workspace && !process.env.AIA_WORKSPACE)
  // Grok default: one job per reply unless caller asks for more.
  const limit = Math.max(1, Math.min(Number(options.limit) || 1, 25))
  const mode = options.mode || 'execute'
  const pluginConfig = loadPluginConfig()
  const audit = []

  let jobs = []
  if (dry && !options.jobs) {
    jobs = [
      {
        id: 'sim_1',
        title: 'Urgent: Client billing address failed',
        notes: 'Auto-pay bounced this morning',
        kind: 'job',
        status: 'waiting',
      },
      {
        id: 'sim_2',
        title: 'Follow up on desk install',
        notes: 'One nudge then stop',
        kind: 'support',
        status: 'waiting',
      },
    ]
  } else if (options.jobs) {
    jobs = listOpenJobs({ jobs: options.jobs })
  } else {
    const listed = await aia('GET', '/api/jobs', {
      workspace: options.workspace,
      pin: options.pin,
      session: options.session,
    })
    jobs = listOpenJobs(listed)
  }

  const selected = jobs.slice(0, limit)
  const results = []

  for (const job of selected) {
    if (options.local_only) {
      const item = {
        item_id: String(job.id),
        card_id: mode === 'triage' ? 'grok-triage-card' : 'grok-execute-card',
        status: 'queued',
        priority: 'medium',
        updated_at: new Date().toISOString(),
        payload: { title: job.title, notes: job.notes, kind: job.kind },
        text: [job.title, job.notes].filter(Boolean).join('\n'),
      }
      const updated = await processQueueItemV2(item, pluginConfig, (entry) => audit.push(entry))
      results.push({ job_id: job.id, local_queue: updated })
      continue
    }

    const prepared = await executeDeskJob({
      job,
      id: job.id,
      mode,
      dry_run: dry,
      workspace: options.workspace,
      pin: options.pin,
      session: options.session,
      syncRecommend: options.syncRecommend !== false && !dry,
    })
    results.push(prepared)
  }

  return {
    ok: true,
    dry_run: dry,
    pack: 'grok',
    aia: 'grok.aia',
    automation: 'aia-desk-job-queue',
    processed: results.length,
    note: 'Jobs prepared to DRAFT READY / needs_review. Human Yes still required to ship. Collect stays HOLD.',
    results,
    audit,
  }
}

async function main() {
  const live = process.argv.includes('--live')
  const localOnly = process.argv.includes('--local')
  const res = await runQueueAutomation({
    dry_run: !live,
    local_only: localOnly,
    limit: 5,
    mode: process.argv.includes('--triage') ? 'triage' : 'execute',
  })
  console.log(JSON.stringify(res, null, 2))
}

const isMain = process.argv[1] && process.argv[1].endsWith('runQueueAutomation.mjs')
if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exitCode = 1
  })
}
