/**
 * Command-center contract tests.
 * HITL gate, append-only ledger, local Grok fallback, proposal-only bridge.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runDoctor } from '../doctor.js'
import { archiveLedgerWindow } from '../archiveLedgerWindow.js'
import { buildAuditBundle, writeAuditBundle } from '../exportAudit.js'
import { loadTrustedPublicKeys, loadKeyring, rotateKeypair } from '../lib/keys.js'
import { runRotateKey } from '../rotateKey.js'
import { Ledger, verifyLedgerFile } from '../lib/ledger.js'
import { flushSpool } from '../flushSpool.js'
import { requeueDeadletter } from '../requeueDeadletter.js'
import { ledgerActionToQueueStatus, loadLedgerDecisions, reconcileQueue } from '../reconcileQueue.js'
import { cleanJobTitle } from '../lib/floor.js'
import { generateRunbook } from '../generateRunbook.js'
import { verifyAllIntegrity } from '../verifyAllIntegrity.js'
import { runWatchdog } from '../watchdog.js'
import { createCommandCenter } from '../server.js'
import { canonicalJson, sha256Text } from '../lib/canonical.js'
import { buildStatusSummary } from '../statusSummary.js'
import { verifyAuditBundle, verifyAuditBundleFile } from '../verifyAuditBundle.js'
import { verifyLedgerSlice } from '../verifyLedgerSlice.js'

const here = dirname(fileURLToPath(import.meta.url))
const commandRoot = join(here, '..')
const packsDir = join(commandRoot, '..', 'packs')

function listen(app) {
  const server = createServer(app)
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server))
  })
}

function listenOn(server, ...args) {
  return new Promise((resolve, reject) => {
    const onError = (err) => reject(err)
    server.once('error', onError)
    server.listen(...args, () => {
      server.off('error', onError)
      resolve(server)
    })
  })
}

/** Prefer loopback. Fall back to a filesystem socket when packets cannot use it. */
async function bindCenter(app, dataDir) {
  const tcp = createServer(app)
  try {
    await listenOn(tcp, 0, '127.0.0.1')
    const base = `http://127.0.0.1:${tcp.address().port}`
    const reachable = await fetch(base + '/health').then((res) => res.ok).catch(() => false)
    if (reachable) return { server: tcp, base }
  } catch {
    /* loopback is missing in this namespace */
  }
  tcp.close()
  const sock = join(dataDir, 'desk.sock')
  const server = createServer(app)
  await listenOn(server, sock)
  return { server, base: sock }
}

async function withCenter(fn, extra = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'aia-cmd-'))
  const center = createCommandCenter({ dataDir, packsDir, ...extra })
  const { server, base } = await bindCenter(center.app, dataDir)
  try {
    await fn({ ...center, base, dataDir })
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

function floorJobs(body) {
  const jobs = []
  for (const terminal of body.terminals || []) {
    for (const queue of terminal.queues || []) {
      for (const job of queue.jobs || []) {
        jobs.push({ ...job, terminalId: terminal.id, queueId: queue.id })
      }
    }
  }
  return jobs
}

function socketRequest(sock, path, options = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      socketPath: sock,
      path,
      method: options.method || 'GET',
      headers: { 'content-type': 'application/json' },
    }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8')
        let body = {}
        if (raw) {
          try { body = JSON.parse(raw) } catch { body = {} }
        }
        resolve({ status: res.statusCode, headers: res.headers, body })
      })
    })
    req.on('error', reject)
    if (options.body) req.write(JSON.stringify(options.body))
    req.end()
  })
}

function isHttp(base) {
  return /^https?:\/\//.test(base)
}

async function request(base, path, options = {}) {
  if (!isHttp(base)) return socketRequest(base, path, options)
  const res = await fetch(base + path, {
    method: options.method || 'GET',
    headers: { 'content-type': 'application/json' },
    body: options.body ? JSON.stringify(options.body) : undefined,
  })
  const body = await res.json().catch(() => ({}))
  return { status: res.status, body }
}

async function openEvents(base) {
  if (isHttp(base)) {
    const res = await fetch(base + '/api/stream')
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    return {
      status: res.status,
      contentType: res.headers.get('content-type') || '',
      async until(pred) {
        const deadline = Date.now() + 2000
        while (Date.now() < deadline && !pred(buf)) {
          const chunk = await reader.read()
          if (chunk.done) break
          buf += decoder.decode(chunk.value || new Uint8Array())
        }
        return buf
      },
      close() {
        return reader.cancel()
      },
    }
  }
  const opened = await new Promise((resolve, reject) => {
    const req = httpRequest({ socketPath: base, path: '/api/stream', method: 'GET' }, (res) => resolve(res))
    req.on('error', reject)
    req.end()
  })
  let buf = ''
  const waiters = []
  opened.on('data', (chunk) => {
    buf += chunk.toString('utf8')
    for (const wake of waiters) wake()
  })
  return {
    status: opened.statusCode,
    contentType: opened.headers['content-type'] || '',
    until(pred) {
      if (pred(buf)) return Promise.resolve(buf)
      return new Promise((resolve) => {
        const timer = setTimeout(() => resolve(buf), 2000)
        const check = () => {
          if (!pred(buf)) return
          clearTimeout(timer)
          resolve(buf)
        }
        waiters.push(check)
      })
    },
    close() {
      opened.destroy()
    },
  }
}

test('healthz and readyz report liveness and readiness without mutating state', async () => {
  await withCenter(async ({ base, ledger }) => {
    const tipBefore = ledger.tipHash()
    const live = await request(base, '/healthz')
    assert.equal(live.status, 200)
    assert.equal(live.body.ok, true)
    assert.equal(live.body.check, 'liveness')

    const ready = await request(base, '/readyz')
    assert.equal(ready.status, 200)
    assert.equal(ready.body.ok, true)
    assert.equal(ready.body.check, 'readiness')
    assert.equal(ready.body.ledgerTip, tipBefore)
    assert.equal(ledger.readEntries().length, 0)
  })
})

test('webhook ingest queues a card and does not sign the ledger', async () => {
  await withCenter(async ({ base, ledger }) => {
    const queued = await request(base, '/webhook/ghl', {
      method: 'POST',
      body: { type: 'ContactCreate', contactId: 'c-1', contact: { status: 'open', tags: ['inbound'] } },
    })
    assert.equal(queued.status, 202)
    assert.equal(queued.body.executed, false)
    assert.equal(queued.body.status, 'pending')
    assert.equal(queued.body.synthesis, 'local')
    assert.equal(queued.body.schema, 'active-decision-card')
    assert.match(queued.body.cardId, /^[0-9a-f]{32}$/i)
    assert.equal(ledger.readEntries().length, 0)

    const queue = await request(base, '/queue?status=pending')
    assert.equal(queue.body.cards.length, 1)
    const card = queue.body.cards[0]
    assert.equal(card.payload.riskLevel, 'high')
    assert.equal(typeof card.payload.metaPrompt, 'string')
    assert.ok(card.payload.metaPrompt.length > 0)
    assert.equal(typeof card.payload.nextRecommendation, 'string')
    assert.ok(card.payload.nextRecommendation.length > 0)
    assert.equal(typeof card.payload.resourceCost?.amount, 'string')
    assert.equal(typeof card.payload.resourceCost?.token, 'string')
    assert.equal(typeof card.payload.diffData?.before, 'object')
    assert.equal(typeof card.payload.diffData?.after, 'object')
  })
})

test('authorize without confirm is refused and writes nothing', async () => {
  await withCenter(async ({ base, ledger }) => {
    const queued = await request(base, '/webhook/ghl', {
      method: 'POST',
      body: { type: 'ContactCreate', contactId: 'c-2' },
    })
    const denied = await request(base, '/api/sign', {
      method: 'POST',
      body: { cardId: queued.body.cardId },
    })
    assert.equal(denied.status, 409)
    assert.equal(ledger.readEntries().length, 0)
  })
})

test('explicit confirm signs an Ed25519 ledger line and a second sign is refused', async () => {
  await withCenter(async ({ base, ledger, keypair, dataDir }) => {
    const queued = await request(base, '/webhook/smarthq', {
      method: 'POST',
      body: { event: 'cycle_complete', deviceId: 'dryer-1', packId: 'home' },
    })
    const signed = await request(base, '/api/sign', {
      method: 'POST',
      body: { cardId: queued.body.cardId, confirm: true },
    })
    assert.equal(signed.status, 200)
    assert.equal(signed.body.verified, true)
    assert.equal(signed.body.dispatch.executed, false)
    assert.equal(signed.body.dispatch.dryRun, true)
    assert.equal(ledger.readEntries().length, 1)

    const verified = verifyLedgerFile(join(dataDir, 'ledger.ndjson'), keypair.publicKeyPem)
    assert.equal(verified.ok, true)
    assert.equal(verified.count, 1)

    const again = await request(base, '/api/sign', {
      method: 'POST',
      body: { cardId: queued.body.cardId, confirm: true },
    })
    assert.equal(again.status, 409)
    assert.equal(ledger.readEntries().length, 1)
  })
})

test('a tampered ledger line fails verification', async () => {
  await withCenter(async ({ base, keypair, dataDir }) => {
    const queued = await request(base, '/webhook/telemetry', {
      method: 'POST',
      body: { event: 'ping', packId: 'aia' },
    })
    await request(base, '/api/sign', {
      method: 'POST',
      body: { cardId: queued.body.cardId, confirm: true },
    })
    const ledgerPath = join(dataDir, 'ledger.ndjson')
    const original = readFileSync(ledgerPath, 'utf8')
    const entry = JSON.parse(original.trim())
    entry.payloadHash = 'f'.repeat(64)
    writeFileSync(ledgerPath, JSON.stringify(entry) + '\n')
    const verified = verifyLedgerFile(ledgerPath, keypair.publicKeyPem)
    assert.equal(verified.ok, false)
    assert.ok(verified.errors.some((line) => /entryHash|signature/i.test(line)))
  })
})

test('Grok synthesis is used when the API answers, and local fallback survives a thrown fetch', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'aia-grok-'))
  let calls = 0
  const center = createCommandCenter({
    dataDir,
    packsDir,
    grok: { apiKey: 'test-key', apiUrl: 'https://api.x.ai/v1/chat/completions', model: 'grok-3' },
    fetchImpl: async () => {
      calls += 1
      return {
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: 'Grok drafted a review',
                  riskLevel: 'medium',
                  actionType: 'GROK_REVIEW',
                  systemPrompt: 'draft only',
                  agentInstructions: 'wait for YES',
                  constraints: ['no send'],
                  diffData: { before: { a: 1 }, after: { a: 2 } },
                }),
              },
            },
          ],
        }),
      }
    },
  })
  const server = await listen(center.app)
  const base = `http://127.0.0.1:${server.address().port}`
  try {
    const queued = await request(base, '/webhook/ghl', {
      method: 'POST',
      body: { type: 'NoteCreate', contactId: 'n-1' },
    })
    assert.equal(queued.body.synthesis, 'grok')
    assert.equal(calls, 1)
    const card = center.queue.get(queued.body.cardId)
    assert.equal(card.payload.summary, 'Grok drafted a review')
    assert.equal(card.payload.riskLevel, 'medium')
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }

  const fallbackDir = mkdtempSync(join(tmpdir(), 'aia-grok-fail-'))
  const fallback = createCommandCenter({
    dataDir: fallbackDir,
    packsDir,
    grok: { apiKey: 'test-key' },
    fetchImpl: async () => {
      throw new Error('spacexai down')
    },
  })
  const server2 = await listen(fallback.app)
  const base2 = `http://127.0.0.1:${server2.address().port}`
  try {
    const queued = await request(base2, '/webhook/telemetry', {
      method: 'POST',
      body: { event: 'status', packName: 'Telemetry' },
    })
    assert.equal(queued.status, 202)
    assert.equal(queued.body.synthesis, 'local')
    assert.equal(queued.body.executed, false)
  } finally {
    await new Promise((resolve) => server2.close(resolve))
  }
})

test('swarm arm is a pending card until a human signs it', async () => {
  await withCenter(async ({ base, swarm }) => {
    const listed = await request(base, '/api/swarm')
    assert.ok(listed.body.packs.some((pack) => pack.id === 'consign' && pack.armed === false))
    const armed = await request(base, '/api/swarm/consign/arm', { method: 'POST', body: {} })
    assert.equal(armed.status, 202)
    assert.equal(armed.body.executed, false)
    assert.equal(swarm.get('consign') && swarm.list().find((pack) => pack.id === 'consign').armed, false)
    const signed = await request(base, '/api/sign', {
      method: 'POST',
      body: { cardId: armed.body.cardId, confirm: true },
    })
    assert.equal(signed.status, 200)
    assert.equal(swarm.list().find((pack) => pack.id === 'consign').armed, true)
  })
})

test('bridge proposals never broadcast and do not call fetch', async () => {
  let called = 0
  await withCenter(
    async ({ base }) => {
      const status = await request(base, '/api/bridge')
      assert.equal(status.body.broadcast, false)
      assert.equal(status.body.mode, 'proposal-only')
      const proposed = await request(base, '/api/bridge/propose', {
        method: 'POST',
        body: { kind: 'transfer', chainId: 8453, amount: '0.01', asset: 'ETH', to: '0xabc' },
      })
      assert.equal(proposed.status, 202)
      assert.equal(proposed.body.broadcast, false)
      assert.equal(proposed.body.executed, false)
      assert.equal(proposed.body.schema, 'active-decision-card')
      assert.match(proposed.body.cardId, /^[0-9a-f]{32}$/i)
      const card = (await request(base, '/queue?status=pending')).body.cards[0]
      assert.equal(card.payload.riskLevel, 'critical')
      assert.equal(card.payload.actionType, 'BRIDGE_TRANSFER')
      assert.equal(typeof card.payload.metaPrompt, 'string')
      assert.equal(typeof card.payload.nextRecommendation, 'string')
      assert.equal(card.payload.resourceCost.amount, '0.01')
      assert.equal(card.payload.resourceCost.token, 'ETH')
      assert.equal(called, 0)
    },
    {
      fetchImpl: async () => {
        called += 1
        throw new Error('broadcast attempted')
      },
    },
  )
})

test('appliance telemetry normalizes to AIA before/after diffs with energyRate', async () => {
  const {
    normalizeApplianceTelemetry,
    preferLocalEndpoint,
    riskForPhysicalAction,
    DeviceConnectionManager,
  } = await import('../lib/appliance.js')

  const cycle = normalizeApplianceTelemetry({
    event: 'cycle_complete',
    deviceId: 'washer-1',
    mqttTopic: 'home/laundry/washer',
    cloudUrl: 'https://api.example.com/smarthq/washer-1',
    watts: 40,
  })
  assert.equal(cycle.diffData.before.status, 'running')
  assert.equal(cycle.diffData.before.energyRate, 'high')
  assert.equal(cycle.diffData.after.status, 'complete')
  assert.equal(cycle.diffData.after.energyRate, 'low')
  assert.equal(cycle.diffData.after.savingsEstimated, '$0.12')
  assert.equal(cycle.targetEndpoint, 'home/laundry/washer')
  assert.equal(preferLocalEndpoint('https://cloud.example/x', 'mqtt://broker/home'), 'mqtt://broker/home')
  assert.equal(riskForPhysicalAction('unlock door'), 'high')
  assert.equal(riskForPhysicalAction('start_cycle'), 'medium')
  assert.equal(riskForPhysicalAction('cycle_complete'), 'low')

  const mgr = new DeviceConnectionManager({ baseDelayMs: 10 })
  mgr.discover({ deviceId: 'dryer-9', mqttTopic: 'home/laundry/dryer' })
  const retry = mgr.enqueueDeviceRetry('dryer-9', { reason: 'link_lost' })
  assert.equal(retry.status, 'retry_scheduled')
  assert.equal(mgr.getDevice('dryer-9').online, false)
  assert.equal(mgr.listDueRetries(Date.now() + 50).length, 1)
})

test('smarthq webhook uses appliance diffs; physical action requires medium+ and ENTER gate', async () => {
  await withCenter(async ({ base, queue }) => {
    const telemetry = await request(base, '/webhook/smarthq', {
      method: 'POST',
      body: {
        event: 'cycle_complete',
        deviceId: 'dryer-1',
        packId: 'home',
        mqttTopic: 'home/laundry/dryer',
        cloudUrl: 'https://api.geappliances.com/v1/dryer-1',
      },
    })
    assert.equal(telemetry.status, 202)
    const telCard = queue.get(telemetry.body.cardId)
    assert.equal(telCard.payload.diffData.before.status, 'running')
    assert.equal(telCard.payload.diffData.before.energyRate, 'high')
    assert.equal(telCard.payload.diffData.after.status, 'complete')
    assert.ok(telCard.payload.diffData.after.energyRate)
    assert.match(telCard.payload.targetEndpoint, /home\/laundry\/dryer|smarthq:/)

    const action = await request(base, '/api/appliance/action', {
      method: 'POST',
      body: { event: 'unlock', deviceId: 'door-1', mqttTopic: 'home/doors/front' },
    })
    assert.equal(action.status, 202)
    assert.equal(action.body.requiresEnter, true)
    assert.equal(action.body.executed, false)
    assert.ok(['medium', 'high', 'critical'].includes(action.body.riskLevel))
    const actCard = queue.get(action.body.cardId)
    assert.ok(['medium', 'high', 'critical'].includes(actCard.payload.riskLevel))

    const drop = await request(base, '/api/appliance/connection-drop', {
      method: 'POST',
      body: { deviceId: 'dryer-1', reason: 'mqtt_timeout', notifyQueue: true },
    })
    assert.equal(drop.status, 202)
    assert.equal(drop.body.uiLocked, false)
    assert.equal(drop.body.retry.status, 'retry_scheduled')
    assert.ok(drop.body.queuedNotice?.cardId)
  })
})

test('pack adapter events normalize to the universal Active Decision Card schema', async () => {
  await withCenter(async ({ base }) => {
    const queued = await request(base, '/api/pack/home/event', {
      method: 'POST',
      body: {
        event: 'door.open',
        summary: 'Front door reported open. Hold unlock.',
        mqttTopic: 'home/doors/front',
        riskLevel: 'high',
      },
    })
    assert.equal(queued.status, 202)
    assert.equal(queued.body.executed, false)
    assert.equal(queued.body.schema, 'active-decision-card')
    assert.match(queued.body.cardId, /^[0-9a-f]{32}$/i)
    const card = (await request(base, '/queue?status=pending')).body.cards[0]
    assert.equal(card.status, 'pending')
    assert.equal(card.payload.targetEndpoint, 'home/doors/front')
    assert.equal(typeof card.payload.metaPrompt, 'string')
    assert.match(card.payload.nextRecommendation, /Yes|Stop|authorize/i)
  })
})

test('decisionCard normalizer rejects incomplete payloads and coerces metaPrompt to string', async () => {
  const { isUniversalDecisionCard, metaPromptToString, toUniversalDecisionCard } = await import(
    '../lib/decisionCard.js'
  )
  assert.throws(() => toUniversalDecisionCard({ agentId: 'a' }), /targetEndpoint/)
  const card = toUniversalDecisionCard({
    agentId: 'agent_x',
    packName: 'Test',
    actionType: 'TEST_ACT',
    riskLevel: 'low',
    targetEndpoint: 'mqtt://desk/test',
    summary: 'unit',
    metaPrompt: {
      source: 'local',
      systemPrompt: 'Draft only.',
      agentInstructions: 'Hold.',
      constraints: ['no send'],
    },
  })
  assert.equal(isUniversalDecisionCard(card), true)
  assert.equal(typeof card.payload.metaPrompt, 'string')
  assert.match(card.payload.metaPrompt, /Draft only/)
  assert.match(metaPromptToString({ systemPrompt: 'x' }), /x/)
})

test('reject requires confirm and appends a signed line', async () => {
  await withCenter(async ({ base, ledger }) => {
    const queued = await request(base, '/webhook/ghl', {
      method: 'POST',
      body: { type: 'ContactCreate', contactId: 'c-9' },
    })
    const denied = await request(base, `/queue/${queued.body.cardId}/reject`, { method: 'POST', body: {} })
    assert.equal(denied.status, 409)
    const rejected = await request(base, `/queue/${queued.body.cardId}/reject`, {
      method: 'POST',
      body: { confirm: true },
    })
    assert.equal(rejected.status, 200)
    assert.equal(ledger.readEntries()[0].action, 'reject')
  })
})

test('doctor passes on a fresh data dir with the repo packs', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'aia-doc-'))
  const report = await runDoctor({ dataDir, packsDir })
  assert.equal(report.ok, true)
  assert.ok(report.checks.some((item) => item.name === 'ledger' && item.status === 'pass'))
  const grok = report.checks.find((item) => item.name === 'grok')
  assert.ok(grok && (grok.status === 'warn' || grok.status === 'pass'))
})

test('the desk is a single index.html with queue, Enter, and simulation fallback', () => {
  const html = readFileSync(join(commandRoot, 'public', 'index.html'), 'utf8')
  for (const bit of [
    'bg-desk-900',
    'font-mono',
    'Active Decision Queue',
    'YES: AUTHORIZE',
    '[ENTER]',
    'keydown',
    'enterSimulation',
    'http://localhost:3000',
    'critical-glow',
    'SIMULATE GHL WEBHOOK',
    'type="module"',
    'Master Control Terminal',
    'EventSource',
    '/api/stream',
    'system-rack',
    '/api/floor',
    'btn-stop',
    'btn-kill',
    'btn-drop',
    'btn-work-here',
    'Work here',
    'Nothing in this queue.',
    'Killed. Nothing more happens on this job.',
    'Stopped. Yes will not run it.',
    "Couldn't load terminals. Try again.",
    'data-act="kill"',
  ]) {
    assert.ok(html.includes(bit), 'index.html missing ' + bit)
  }
  assert.equal(html.includes('react'), false)
})

test('Master Control Terminal exposes SSE stream and status rack', async () => {
  await withCenter(async ({ base }) => {
    const status = await request(base, '/api/status')
    assert.equal(status.status, 200)
    assert.equal(status.body.ok, true)
    assert.equal(status.body.terminal, 'master-control')
    assert.equal(status.body.bridge.broadcast, false)
    assert.ok(Array.isArray(status.body.packs.items))

    const health = await request(base, '/health')
    assert.equal(health.body.terminal, 'master-control')
    assert.equal(typeof health.body.realtime.sse, 'number')

    const stream = await openEvents(base)
    assert.equal(stream.status, 200)
    assert.match(String(stream.contentType || ''), /text\/event-stream/i)
    const chunk = await stream.until((buf) => buf.includes('event: hello'))
    assert.match(chunk, /event: hello/)
    assert.match(chunk, /master-control/)
    await stream.close()
  })
})

test('floor lets you switch terminals and queues, and a killed job stays killed', async () => {
  await withCenter(async ({ base, ledger, queue }) => {
    const opened = await request(base, '/api/floor')
    assert.equal(opened.status, 200)
    assert.equal(opened.body.ok, true)
    assert.equal(opened.body.working.terminalId, 'home')
    assert.equal(opened.body.working.queueId, 'now')
    assert.deepEqual(
      opened.body.terminals.map((terminal) => terminal.name),
      ['Home', 'Away'],
    )
    assert.deepEqual(opened.body.terminals[0].queues.map((item) => item.name), ['Now', 'Later'])
    assert.equal(JSON.stringify(opened.body).includes('"charged"'), false)
    assert.equal(JSON.stringify(opened.body).toLowerCase().includes('collect'), false)

    const denied = await request(base, '/api/floor', {
      method: 'POST',
      body: { action: 'drop', title: 'Nope' },
    })
    assert.equal(denied.status, 409)
    assert.equal(ledger.readEntries().length, 0)

    const inbound = await request(base, '/webhook/ghl', {
      method: 'POST',
      body: { type: 'ContactCreate', contactId: 'floor-1' },
    })
    assert.equal(inbound.status, 202)
    const homeNow = (await request(base, '/api/floor')).body.terminals[0].queues[0]
    assert.equal(homeNow.jobs.some((job) => job.id === inbound.body.cardId), true)
    assert.equal(homeNow.counts.waiting, 1)

    const untitled = await request(base, '/api/floor', {
      method: 'POST',
      body: { confirm: true, action: 'work', terminalId: 'nope', queueId: 'now' },
    })
    assert.equal(untitled.status, 404)
    assert.equal(untitled.body.error, 'No terminal like that.')

    const moved = await request(base, '/api/floor', {
      method: 'POST',
      body: { confirm: true, action: 'work', terminalId: 'away', queueId: 'later' },
    })
    assert.equal(moved.status, 200)
    assert.equal(moved.body.changed, true)
    assert.equal(moved.body.hint, 'New work lands here.')
    assert.equal(moved.body.working.queueId, 'later')
    assert.equal(ledger.readEntries().length, 0)

    const again = await request(base, '/webhook/telemetry', {
      method: 'POST',
      body: { event: 'after-work', packId: 'aia' },
    })
    const awayLater = (await request(base, '/api/floor')).body.terminals
      .find((terminal) => terminal.id === 'away')
      .queues.find((item) => item.id === 'later')
    assert.equal(awayLater.jobs.some((job) => job.id === again.body.cardId), true)
    const stillHome = (await request(base, '/api/floor')).body.terminals[0].queues[0]
    assert.equal(stillHome.jobs.some((job) => job.id === inbound.body.cardId), true)

    const emoji = '🙂'
    const longTitle = '<b>' + 'a'.repeat(76) + emoji + 'z'
    const dropped = await request(base, '/api/floor', {
      method: 'POST',
      body: {
        confirm: true,
        action: 'drop',
        terminalId: 'home',
        queueId: 'now',
        title: '\u0001' + longTitle,
      },
    })
    assert.equal(dropped.status, 200)
    assert.equal(dropped.body.hint, 'Dropped. Nothing runs until you tap Yes.')
    assert.equal(dropped.body.job.status, 'waiting')
    assert.equal(dropped.body.job.terminalId, 'home')
    assert.equal(dropped.body.job.queueId, 'now')
    assert.equal(dropped.body.job.title, cleanJobTitle('\u0001' + longTitle))
    assert.equal(Array.from(dropped.body.job.title).length, 80)
    assert.equal(dropped.body.job.title.includes('<b>'), true)
    assert.equal(dropped.body.job.title.includes(emoji), true)
    assert.equal(dropped.body.job.title.includes('z'), false)
    assert.equal(ledger.readEntries().length, 0)
    assert.equal(JSON.stringify(dropped.body).includes('signature'), false)
    assert.equal(JSON.stringify(dropped.body).includes('payloadHash'), false)

    const jobId = inbound.body.cardId
    const quietStop = await request(base, '/api/floor', {
      method: 'POST',
      body: { action: 'stop', jobId },
    })
    assert.equal(quietStop.status, 409)
    assert.equal(queue.get(jobId).status, 'pending')
    assert.equal(ledger.readEntries().length, 0)

    const stopped = await request(base, '/api/floor', {
      method: 'POST',
      body: { confirm: true, action: 'stop', jobId },
    })
    assert.equal(stopped.status, 200)
    assert.equal(stopped.body.changed, true)
    assert.equal(stopped.body.hint, 'Stopped.')
    assert.equal(stopped.body.job.status, 'stopped')
    assert.equal(queue.get(jobId).status, 'stopped')
    assert.equal(ledger.readEntries().length, 1)
    assert.equal(ledger.readEntries()[0].action, 'stop')

    const stoppedAgain = await request(base, '/api/floor', {
      method: 'POST',
      body: { confirm: true, action: 'stop', jobId },
    })
    assert.equal(stoppedAgain.body.changed, false)
    assert.equal(ledger.readEntries().length, 1)

    const yesStopped = await request(base, '/api/sign', {
      method: 'POST',
      body: { cardId: jobId, confirm: true },
    })
    assert.equal(yesStopped.status, 409)
    assert.equal(yesStopped.body.error, 'Stopped. Yes will not run it.')
    assert.equal(queue.get(jobId).status, 'stopped')
    assert.equal(ledger.readEntries().length, 1)

    const quietKill = await request(base, '/api/floor', {
      method: 'POST',
      body: { action: 'kill', jobId },
    })
    assert.equal(quietKill.status, 409)
    assert.equal(queue.get(jobId).status, 'stopped')

    const stream = await openEvents(base)
    await stream.until((buf) => buf.includes('event: hello'))
    const killed = await request(base, '/api/floor', {
      method: 'POST',
      body: { confirm: true, action: 'kill', jobId },
    })
    assert.equal(killed.status, 200)
    assert.equal(killed.body.changed, true)
    assert.equal(killed.body.hint, 'Killed. Nothing more happens on this job.')
    assert.equal(killed.body.job.status, 'killed')
    assert.equal(JSON.stringify(killed.body).includes('signature'), false)
    assert.equal(JSON.stringify(killed.body).includes('payloadHash'), false)
    assert.equal(ledger.readEntries().length, 2)
    assert.equal(ledger.readEntries()[1].action, 'kill')

    const live = await stream.until((buf) => buf.includes('job.killed'))
    await stream.close()
    assert.match(live, /job\.killed/)
    assert.equal(live.includes('payloadHash'), false)
    assert.equal(live.includes('signature'), false)

    const killedAgain = await request(base, '/api/floor', {
      method: 'POST',
      body: { confirm: true, action: 'kill', jobId },
    })
    assert.equal(killedAgain.status, 200)
    assert.equal(killedAgain.body.changed, false)
    assert.equal(killedAgain.body.job.status, 'killed')
    assert.equal(ledger.readEntries().length, 2)

    const stopKilled = await request(base, '/api/floor', {
      method: 'POST',
      body: { confirm: true, action: 'stop', jobId },
    })
    assert.equal(stopKilled.body.changed, false)
    assert.equal(stopKilled.body.hint, 'Killed. Nothing more happens on this job.')
    assert.equal(queue.get(jobId).status, 'killed')
    assert.equal(ledger.readEntries().length, 2)

    for (const path of ['/api/sign', '/queue/' + jobId + '/reject', '/queue/' + jobId + '/delegate']) {
      const refused = await request(base, path, {
        method: 'POST',
        body: { cardId: jobId, confirm: true },
      })
      assert.equal(refused.status, 409)
      assert.equal(refused.body.error, 'Killed. Nothing more happens on this job.')
      assert.equal(queue.get(jobId).status, 'killed')
    }
    assert.equal(ledger.readEntries().length, 2)

    const summary = queue.get(jobId).payload.summary
    const revived = queue.add({
      cardId: jobId,
      agentId: 'local',
      packName: 'Desk',
      actionType: 'Revived',
      riskLevel: 'low',
      targetEndpoint: 'this queue',
      summary: 'should not stick',
      diffData: { before: {}, after: {} },
      resourceCost: { amount: '0', token: 'none' },
    })
    assert.equal(revived.status, 'killed')
    assert.equal(revived.payload.summary, summary)
    queue.mark(jobId, 'pending', { signature: 'un-kill' })
    queue.mark(jobId, 'signed')
    assert.equal(queue.get(jobId).status, 'killed')
    assert.notEqual(queue.get(jobId).signature, 'un-kill')

    const seen = (await request(base, '/api/floor')).body.terminals[0].queues[0]
    const row = seen.jobs.find((job) => job.id === jobId)
    assert.equal(row.status, 'killed')
    assert.equal(row.card.status, 'killed')
    assert.equal(JSON.stringify(row).includes('signature'), false)
  })
})

test('a later ledger line cannot un-kill a job', () => {
  assert.equal(ledgerActionToQueueStatus('kill'), 'killed')
  assert.equal(ledgerActionToQueueStatus('STOP'), 'stopped')
  const dir = mkdtempSync(join(tmpdir(), 'aia-unkill-'))
  const ledgerPath = join(dir, 'ledger.ndjson')
  const queuePath = join(dir, 'active_queue.json')
  writeFileSync(
    ledgerPath,
    [
      JSON.stringify({ cardId: 'job-kill', action: 'kill', timestamp: 1 }),
      JSON.stringify({ cardId: 'job-kill', action: 'authorize', timestamp: 2 }),
      JSON.stringify({ cardId: 'already', action: 'authorize', timestamp: 3 }),
    ].join('\n') + '\n',
  )
  const decisions = loadLedgerDecisions(ledgerPath)
  assert.equal(decisions.get('job-kill').status, 'killed')
  assert.equal(decisions.get('already').status, 'signed')
  writeFileSync(
    queuePath,
    JSON.stringify([
      { cardId: 'job-kill', status: 'pending' },
      { cardId: 'already', status: 'killed' },
    ]),
  )
  const report = reconcileQueue({ dataDir: dir, queuePath, ledgerPath })
  assert.equal(report.driftCount, 1)
  assert.equal(report.changes[0].cardId, 'job-kill')
  assert.equal(report.changes[0].toStatus, 'killed')
  const after = JSON.parse(readFileSync(queuePath, 'utf8'))
  assert.equal(after[0].status, 'killed')
  assert.equal(after[1].status, 'killed')
})

test('stop and kill refuse an approved or rejected job and leave the ledger alone', async () => {
  await withCenter(async ({ base, ledger, queue }) => {
    const approved = await request(base, '/webhook/ghl', {
      method: 'POST',
      body: { type: 'ContactCreate', contactId: 'settled-yes' },
    })
    const signed = await request(base, '/api/sign', {
      method: 'POST',
      body: { cardId: approved.body.cardId, confirm: true },
    })
    assert.equal(signed.status, 200)
    assert.equal(queue.get(approved.body.cardId).status, 'signed')
    const signedLines = ledger.readEntries().length

    const rejected = await request(base, '/webhook/telemetry', {
      method: 'POST',
      body: { event: 'settled-no', packId: 'aia' },
    })
    const reject = await request(base, '/queue/' + rejected.body.cardId + '/reject', {
      method: 'POST',
      body: { confirm: true },
    })
    assert.equal(reject.status, 200)
    assert.equal(queue.get(rejected.body.cardId).status, 'rejected')
    const delegated = await request(base, '/webhook/telemetry', {
      method: 'POST',
      body: { event: 'settled-delegate', packId: 'aia' },
    })
    const delegate = await request(base, '/queue/' + delegated.body.cardId + '/delegate', {
      method: 'POST',
      body: { confirm: true },
    })
    assert.equal(delegate.status, 200)
    assert.equal(queue.get(delegated.body.cardId).status, 'delegated')
    const lines = ledger.readEntries().length
    const settled = [approved.body.cardId, rejected.body.cardId, delegated.body.cardId]

    for (const cardId of settled) {
      for (const action of ['stop', 'kill']) {
        const answer = await request(base, '/api/floor', {
          method: 'POST',
          body: { confirm: true, action, jobId: cardId },
        })
        assert.equal(answer.status, 409, action + ' ' + cardId)
        assert.equal(ledger.readEntries().length, lines)
        assert.equal(['signed', 'rejected', 'delegated'].includes(queue.get(cardId).status), true)
      }
    }
    assert.equal(ledger.readEntries().length, lines)
    assert.equal(signedLines < lines, true)
    const jobs = floorJobs((await request(base, '/api/floor')).body)
    assert.equal(jobs.some((job) => job.id === approved.body.cardId), false)
    assert.equal(jobs.some((job) => job.id === rejected.body.cardId), false)
    assert.equal(jobs.some((job) => job.id === delegated.body.cardId), false)
    assert.equal(jobs.some((job) => job.card && (job.card.status === 'signed' || job.card.status === 'rejected' || job.card.status === 'delegated')), false)
  })
})

test('S1 work without confirm does not change routing', async () => {
  await withCenter(async ({ base }) => {
    const before = (await request(base, '/api/floor')).body.working
    const denied = await request(base, '/api/floor', {
      method: 'POST',
      body: { action: 'work', terminalId: 'away', queueId: 'later' },
    })
    assert.equal(denied.status, 409)
    const after = (await request(base, '/api/floor')).body.working
    assert.deepEqual(after, before)
    assert.equal(after.terminalId, 'home')
    assert.equal(after.queueId, 'now')
  })
})

test('S2 drop on another queue does not change where new work lands', async () => {
  await withCenter(async ({ base }) => {
    const dropped = await request(base, '/api/floor', {
      method: 'POST',
      body: { confirm: true, action: 'drop', terminalId: 'away', queueId: 'later', title: 'Side job' },
    })
    assert.equal(dropped.status, 200)
    assert.equal(dropped.body.job.terminalId, 'away')
    assert.equal(dropped.body.job.queueId, 'later')
    const floor = (await request(base, '/api/floor')).body
    assert.equal(floor.working.terminalId, 'home')
    assert.equal(floor.working.queueId, 'now')
    const inbound = await request(base, '/webhook/telemetry', {
      method: 'POST',
      body: { event: 'still-home', packId: 'aia' },
    })
    const jobs = floorJobs((await request(base, '/api/floor')).body)
    const arrived = jobs.find((job) => job.id === inbound.body.cardId)
    assert.equal(arrived.terminalId, 'home')
    assert.equal(arrived.queueId, 'now')
    assert.equal(jobs.find((job) => job.id === dropped.body.job.id).queueId, 'later')
  })
})

test('S3 S4 reading the floor does not change routing', async () => {
  await withCenter(async ({ base }) => {
    const moved = await request(base, '/api/floor', {
      method: 'POST',
      body: { confirm: true, action: 'work', terminalId: 'away', queueId: 'later' },
    })
    assert.equal(moved.status, 200)
    const plain = await request(base, '/api/floor')
    assert.deepEqual(plain.body.working, { terminalId: 'away', queueId: 'later' })
    const queried = await request(base, '/api/floor?t=home&q=now')
    assert.equal(queried.status, 200)
    assert.deepEqual(queried.body.working, { terminalId: 'away', queueId: 'later' })
    const again = await request(base, '/api/floor')
    assert.deepEqual(again.body.working, { terminalId: 'away', queueId: 'later' })
  })
})

test('S17 signed rejected and delegated jobs stay off the floor', async () => {
  await withCenter(async ({ base, queue }) => {
    const made = async (event) => {
      const queued = await request(base, '/webhook/telemetry', {
        method: 'POST',
        body: { event, packId: 'aia' },
      })
      return queued.body.cardId
    }
    const signedId = await made('show-signed')
    assert.equal((await request(base, '/api/sign', { method: 'POST', body: { cardId: signedId, confirm: true } })).status, 200)
    const rejectedId = await made('show-rejected')
    assert.equal((await request(base, '/queue/' + rejectedId + '/reject', { method: 'POST', body: { confirm: true } })).status, 200)
    const delegatedId = await made('show-delegated')
    assert.equal((await request(base, '/queue/' + delegatedId + '/delegate', { method: 'POST', body: { confirm: true } })).status, 200)
    assert.equal(queue.get(signedId).status, 'signed')
    assert.equal(queue.get(rejectedId).status, 'rejected')
    assert.equal(queue.get(delegatedId).status, 'delegated')
    const jobs = floorJobs((await request(base, '/api/floor')).body)
    for (const id of [signedId, rejectedId, delegatedId]) {
      assert.equal(jobs.some((job) => job.id === id), false)
    }
    assert.equal(jobs.some((job) => ['signed', 'rejected', 'delegated'].includes(job.status)), false)
    assert.equal(jobs.some((job) => job.card && ['signed', 'rejected', 'delegated'].includes(job.card.status)), false)
  })
})

test('S18 S19 queues and terminals do not share jobs', async () => {
  await withCenter(async ({ base }) => {
    const drop = (terminalId, queueId, title) => request(base, '/api/floor', {
      method: 'POST',
      body: { confirm: true, action: 'drop', terminalId, queueId, title },
    })
    const now = await drop('home', 'now', 'Home now')
    const later = await drop('home', 'later', 'Home later')
    const away = await drop('away', 'now', 'Away now')
    assert.equal(now.status, 200)
    const jobs = floorJobs((await request(base, '/api/floor')).body)
    const at = (terminalId, queueId) => jobs.filter((job) => job.terminalId === terminalId && job.queueId === queueId).map((job) => job.title)
    assert.deepEqual(at('home', 'now'), ['Home now'])
    assert.deepEqual(at('home', 'later'), ['Home later'])
    assert.deepEqual(at('away', 'now'), ['Away now'])
    assert.deepEqual(at('away', 'later'), [])
    assert.equal(jobs.filter((job) => job.id === later.body.job.id).length, 1)
    assert.equal(jobs.filter((job) => job.id === away.body.job.id).length, 1)
  })
})

test('S20 drop does not dispatch', async () => {
  await withCenter(async ({ base, dispatchCalls }) => {
    assert.equal(dispatchCalls(), 0)
    const dropped = await request(base, '/api/floor', {
      method: 'POST',
      body: { confirm: true, action: 'drop', terminalId: 'home', queueId: 'now' },
    })
    assert.equal(dropped.status, 200)
    assert.equal(dropped.body.job.status, 'waiting')
    assert.equal(dispatchCalls(), 0)
    assert.equal(Object.prototype.hasOwnProperty.call(dropped.body, 'dispatch'), false)
  })
})

test('S21 drop ignores a caller card id and does not overwrite stopped or killed jobs', async () => {
  await withCenter(async ({ base, queue }) => {
    const stopped = await request(base, '/api/floor', {
      method: 'POST',
      body: { confirm: true, action: 'drop', title: 'Hold me' },
    })
    const stoppedId = stopped.body.job.id
    assert.equal((await request(base, '/api/floor', {
      method: 'POST',
      body: { confirm: true, action: 'stop', jobId: stoppedId },
    })).status, 200)
    const killed = await request(base, '/api/floor', {
      method: 'POST',
      body: { confirm: true, action: 'drop', title: 'End me' },
    })
    const killedId = killed.body.job.id
    assert.equal((await request(base, '/api/floor', {
      method: 'POST',
      body: { confirm: true, action: 'kill', jobId: killedId },
    })).status, 200)
    const stoppedSummary = queue.get(stoppedId).payload.summary
    const killedSummary = queue.get(killedId).payload.summary

    const forgedStop = await request(base, '/api/floor', {
      method: 'POST',
      body: {
        confirm: true,
        action: 'drop',
        cardId: stoppedId,
        jobId: stoppedId,
        status: 'signed',
        signature: 'forged',
        payloadHash: 'forged',
        title: 'Replacement',
        terminalId: 'home',
        queueId: 'now',
      },
    })
    assert.equal(forgedStop.status, 200)
    assert.notEqual(forgedStop.body.job.id, stoppedId)
    assert.equal(forgedStop.body.job.status, 'waiting')
    assert.equal(forgedStop.body.job.title, 'Replacement')
    assert.equal(queue.get(stoppedId).status, 'stopped')
    assert.equal(queue.get(stoppedId).payload.summary, stoppedSummary)
    assert.notEqual(queue.get(stoppedId).signature, 'forged')

    const forgedKill = await request(base, '/api/floor', {
      method: 'POST',
      body: {
        confirm: true,
        action: 'drop',
        cardId: killedId,
        status: 'pending',
        signature: 'forged',
        title: 'Alive again',
        terminalId: 'away',
        queueId: 'later',
      },
    })
    assert.equal(forgedKill.status, 200)
    assert.notEqual(forgedKill.body.job.id, killedId)
    assert.notEqual(forgedKill.body.job.id, stoppedId)
    assert.equal(queue.get(killedId).status, 'killed')
    assert.equal(queue.get(killedId).payload.summary, killedSummary)
    const jobs = floorJobs((await request(base, '/api/floor')).body)
    assert.equal(jobs.find((job) => job.id === stoppedId).status, 'stopped')
    assert.equal(jobs.find((job) => job.id === killedId).status, 'killed')
    assert.equal(jobs.filter((job) => job.title === 'Replacement').length, 1)
    assert.equal(jobs.filter((job) => job.title === 'Alive again').length, 1)
  })
})

test('verifyLedger CLI accepts an empty ledger', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'aia-cli-'))
  const result = spawnSync(process.execPath, [join(commandRoot, 'verifyLedger.js'), join(dataDir, 'ledger.ndjson')], {
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr || result.stdout)
  assert.match(result.stdout, /ledger ok/)
})

test('exportAudit builds a private-key-free bundle with a stable bundleSha256', async () => {
  await withCenter(async ({ base, dataDir }) => {
    const queued = await request(base, '/webhook/telemetry', {
      method: 'POST',
      body: { event: 'audit-export', packId: 'aia' },
    })
    const signed = await request(base, '/api/sign', {
      method: 'POST',
      body: { cardId: queued.body.cardId, confirm: true },
    })
    assert.equal(signed.status, 200)

    const outDir = join(dataDir, 'audits')
    const bundle = buildAuditBundle({
      dataDir,
      keyDir: join(dataDir, '.keys'),
      cardId: queued.body.cardId,
      exportedAt: '2026-01-01T00:00:00.000Z',
    })
    assert.equal(bundle.exportedEntryCount, 1)
    assert.equal(bundle.verification.ok, true)
    assert.equal(bundle.scope.cardId, queued.body.cardId)
    assert.ok(bundle.bundleSha256)
    assert.equal(JSON.stringify(bundle).includes('BEGIN PRIVATE KEY'), false)
    assert.equal(JSON.stringify(bundle).includes('ed25519.pem'), false)

    const { bundleSha256, ...unsigned } = bundle
    assert.equal(sha256Text(canonicalJson(unsigned)), bundleSha256)

    const outPath = writeAuditBundle(bundle, join(outDir, 'proof.json'), outDir)
    const written = JSON.parse(readFileSync(outPath, 'utf8'))
    assert.equal(written.bundleSha256, bundle.bundleSha256)
    assert.equal(written.entries[0].record.cardId, queued.body.cardId)

    const verified = verifyAuditBundleFile(outPath)
    assert.equal(verified.ok, true, verified.issues.join('; '))
    assert.equal(verified.bundleDigestValid, true)
    assert.equal(verified.signaturesValid, true)

    written.entries[0].record.payloadHash = 'f'.repeat(64)
    const tampered = verifyAuditBundle(written)
    assert.equal(tampered.ok, false)
    assert.equal(tampered.bundleDigestValid, false)
  })
})

test('statusSummary reports keyring and ledger tip without mutating state', async () => {
  await withCenter(async ({ base, dataDir, keypair }) => {
    const queued = await request(base, '/webhook/telemetry', {
      method: 'POST',
      body: { event: 'status-check', packId: 'aia' },
    })
    await request(base, '/api/sign', {
      method: 'POST',
      body: { cardId: queued.body.cardId, confirm: true },
    })

    mkdirSync(join(dataDir), { recursive: true })
    writeFileSync(
      join(dataDir, 'active_queue.json'),
      JSON.stringify(
        [
          {
            cardId: 'pending-1',
            status: 'pending',
            riskLevel: 'high',
            payload: { riskLevel: 'high' },
          },
        ],
        null,
        2,
      ) + '\n',
    )

    const summary = buildStatusSummary({
      dataDir,
      keyDir: join(dataDir, '.keys'),
      checkedAt: '2026-01-01T00:00:00.000Z',
    })
    assert.equal(summary.queue.totalCards, 1)
    assert.equal(summary.queue.byStatus.PENDING, 1)
    assert.equal(summary.queue.byRisk.high, 1)
    assert.equal(summary.ledger.entries, 1)
    assert.equal(summary.ledger.latestCardId, queued.body.cardId)
    assert.equal(summary.ledger.latestAction, 'authorize')
    assert.ok(summary.keyring.activeKeyId)
    assert.equal(summary.keyring.activeKeys >= 1, true)
    assert.equal(summary.keyring.totalKeys >= 1, true)
    assert.ok(keypair.publicKeyHex)
  })
})

test('archiveLedgerWindow trims the hot ledger and keeps verification continuous', async () => {
  await withCenter(async ({ base, dataDir, keypair }) => {
    for (let i = 0; i < 3; i += 1) {
      const queued = await request(base, '/webhook/telemetry', {
        method: 'POST',
        body: { event: `archive-${i}`, packId: 'aia', idempotencyKey: `arch-${i}` },
      })
      const signed = await request(base, '/api/sign', {
        method: 'POST',
        body: { cardId: queued.body.cardId, confirm: true },
      })
      assert.equal(signed.status, 200)
    }

    const ledgerPath = join(dataDir, 'ledger.ndjson')
    const before = verifyLedgerFile(ledgerPath, keypair.publicKeyPem)
    assert.equal(before.ok, true)
    assert.equal(before.count, 3)

    const dry = archiveLedgerWindow({
      dataDir,
      ledgerPath,
      keepLast: 1,
      dryRun: true,
      stamp: '2026-01-02T00:00:00.000Z',
    })
    assert.equal(dry.dryRun, true)
    assert.equal(dry.wouldArchiveCount, 2)
    assert.equal(dry.wouldRetainCount, 1)

    const archived = archiveLedgerWindow({
      dataDir,
      ledgerPath,
      keepLast: 1,
      stamp: '2026-01-02T00:00:00.000Z',
    })
    assert.equal(archived.archived, true)
    assert.equal(archived.archivedCount, 2)
    assert.equal(archived.retainedCount, 1)
    assert.ok(existsSync(archived.sliceFile))
    assert.ok(existsSync(archived.metaFile))
    assert.ok(existsSync(join(dataDir, 'ledger.anchor.json')))

    const sliceReport = verifyLedgerSlice({
      slicePath: archived.sliceFile,
      metaPath: archived.metaFile,
      dataDir,
      keyDir: join(dataDir, '.keys'),
    })
    assert.equal(sliceReport.ok, true, sliceReport.issues.join('; '))
    assert.equal(sliceReport.sliceSha256Valid, true)
    assert.equal(sliceReport.entryCount, 2)
    assert.equal(sliceReport.boundaryHandoff.lastArchivedHash, archived.boundaryPrevHash)

    const after = verifyLedgerFile(ledgerPath, keypair.publicKeyPem)
    assert.equal(after.ok, true, after.errors.join('; '))
    assert.equal(after.count, 1)
    assert.ok(after.anchor)
    assert.equal(after.anchor.lastArchivedHash, archived.boundaryPrevHash)

    const next = new Ledger(ledgerPath)
    next.appendSigned({
      cardId: 'post-archive',
      action: 'authorize',
      payload: { note: 'continues after archive' },
      privateKeyPem: keypair.privateKeyPem,
      publicKeyHex: keypair.publicKeyHex,
      timestamp: Date.now(),
    })
    const continued = verifyLedgerFile(ledgerPath, keypair.publicKeyPem)
    assert.equal(continued.ok, true, continued.errors.join('; '))
    assert.equal(continued.count, 2)
  })
})

test('reconcileQueue updates pending queue cards that already have ledger decisions', async () => {
  await withCenter(async ({ base, dataDir }) => {
    const queued = await request(base, '/webhook/telemetry', {
      method: 'POST',
      body: { event: 'reconcile-check', packId: 'aia' },
    })
    const signed = await request(base, '/api/sign', {
      method: 'POST',
      body: { cardId: queued.body.cardId, confirm: true },
    })
    assert.equal(signed.status, 200)

    const queuePath = join(dataDir, 'active_queue.json')
    writeFileSync(
      queuePath,
      JSON.stringify(
        [
          {
            cardId: queued.body.cardId,
            status: 'pending',
            riskLevel: 'medium',
            summary: 'stale pending after crash',
          },
          {
            cardId: 'still-open',
            status: 'pending',
            riskLevel: 'low',
          },
        ],
        null,
        2,
      ) + '\n',
    )

    const dry = reconcileQueue({
      dataDir,
      queuePath,
      ledgerPath: join(dataDir, 'ledger.ndjson'),
      dryRun: true,
      reconciledAt: '2026-01-03T00:00:00.000Z',
    })
    assert.equal(dry.dryRun, true)
    assert.equal(dry.driftCount, 1)
    assert.equal(dry.changes[0].toStatus, 'signed')
    assert.equal(JSON.parse(readFileSync(queuePath, 'utf8'))[0].status, 'pending')

    const live = reconcileQueue({
      dataDir,
      queuePath,
      ledgerPath: join(dataDir, 'ledger.ndjson'),
      reconciledAt: '2026-01-03T00:00:00.000Z',
    })
    assert.equal(live.reconciled, true)
    assert.equal(live.driftCount, 1)
    const after = JSON.parse(readFileSync(queuePath, 'utf8'))
    assert.equal(after[0].status, 'signed')
    assert.equal(after[0].reconciledAt, '2026-01-03T00:00:00.000Z')
    assert.equal(after[1].status, 'pending')
  })
})

test('flushSpool drains ordered spool lines and quarantines poison payloads', async () => {
  await withCenter(async ({ base, dataDir }) => {
    const spoolPath = join(dataDir, 'spool.ndjson')
    const deadletterPath = join(dataDir, 'spool.deadletter.ndjson')
    writeFileSync(
      spoolPath,
      [
        JSON.stringify({
          channel: 'telemetry',
          payload: { event: 'spool-ok', packId: 'aia', summary: 'healthy drain' },
        }),
        'not-json{{{',
        JSON.stringify({
          channel: 'telemetry',
          payload: { event: 'spool-second', packId: 'aia' },
        }),
      ].join('\n') + '\n',
    )

    const dry = await flushSpool({
      dataDir,
      spoolPath,
      deadletterPath,
      ingestUrl: base,
      dryRun: true,
      quarantineInvalid: true,
    })
    assert.equal(dry.dryRun, true)
    assert.equal(dry.flushed, 2)
    assert.equal(dry.remaining, 1)
    assert.equal(readFileSync(spoolPath, 'utf8').split('\n').filter(Boolean).length, 3)

    const live = await flushSpool({
      dataDir,
      spoolPath,
      deadletterPath,
      ingestUrl: base,
      quarantineInvalid: true,
    })
    assert.equal(live.flushed, 2)
    assert.equal(live.quarantined, 1)
    assert.equal(live.remaining, 0)
    assert.equal(readFileSync(spoolPath, 'utf8').trim(), '')
    const dead = readFileSync(deadletterPath, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
    assert.equal(dead.length, 1)
    assert.equal(dead[0].reason, 'MALFORMED_JSON')

    const queue = await request(base, '/queue?status=pending')
    assert.equal(queue.body.cards.length, 2)
    const events = queue.body.cards.map((c) => c.payload?.webhookEvent || c.payload?.summary || '')
    assert.ok(events.some((e) => /spool-ok|healthy drain/i.test(String(e))))
    assert.ok(events.some((e) => /spool-second/i.test(String(e))))
  })
})

test('requeueDeadletter inspects then recovers recoverable dead-letter payloads', async () => {
  await withCenter(async ({ base, dataDir }) => {
    const spoolPath = join(dataDir, 'spool.ndjson')
    const deadletterPath = join(dataDir, 'spool.deadletter.ndjson')
    writeFileSync(
      deadletterPath,
      [
        JSON.stringify({
          quarantinedAt: '2026-01-04T00:00:00.000Z',
          reason: 'HTTP_400',
          channel: 'telemetry',
          payload: { event: 'deadletter-ok', packId: 'aia', summary: 'recover me' },
        }),
        JSON.stringify({
          quarantinedAt: '2026-01-04T00:01:00.000Z',
          reason: 'MALFORMED_JSON',
          rawLine: 'not-json{{{',
        }),
        JSON.stringify({
          quarantinedAt: '2026-01-04T00:02:00.000Z',
          reason: 'HTTP_422',
          channel: 'telemetry',
          payload: { event: 'deadletter-other', packId: 'aia' },
        }),
      ].join('\n') + '\n',
    )

    const inspected = await requeueDeadletter({
      dataDir,
      spoolPath,
      deadletterPath,
      inspectOnly: true,
    })
    assert.equal(inspected.inspectOnly, true)
    assert.equal(inspected.totalQuarantined, 3)
    assert.equal(inspected.entries[0].reason, 'HTTP_400')
    assert.equal(readFileSync(deadletterPath, 'utf8').split('\n').filter(Boolean).length, 3)

    const filtered = await requeueDeadletter({
      dataDir,
      spoolPath,
      deadletterPath,
      reasonFilter: 'HTTP_400',
      limit: 1,
    })
    assert.equal(filtered.mode, 'spool-requeue')
    assert.equal(filtered.requeued, 1)
    assert.equal(filtered.remaining, 2)

    const spoolLines = readFileSync(spoolPath, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
    assert.equal(spoolLines.length, 1)
    assert.equal(spoolLines[0].payload.event, 'deadletter-ok')
    assert.equal(spoolLines[0].channel, 'telemetry')

    const remainingDead = readFileSync(deadletterPath, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
    assert.equal(remainingDead.length, 2)
    assert.equal(remainingDead[0].reason, 'MALFORMED_JSON')
    assert.equal(remainingDead[1].reason, 'HTTP_422')

    const direct = await requeueDeadletter({
      dataDir,
      spoolPath,
      deadletterPath,
      ingestUrl: base,
      sendDirect: true,
      reasonFilter: 'HTTP_422',
    })
    assert.equal(direct.mode, 'direct-ingest')
    assert.equal(direct.requeued, 1)
    assert.equal(direct.remaining, 1)

    const queue = await request(base, '/queue?status=pending')
    assert.ok(
      queue.body.cards.some((c) => /deadletter-other/i.test(String(c.payload?.webhookEvent || ''))),
    )
  })
})

test('watchdog reports healthy daemon and dry-runs restart on failure', async () => {
  await withCenter(async ({ base }) => {
    const healthy = await runWatchdog({
      daemonUrl: base,
      checkIngest: false,
      checkedAt: '2026-01-05T00:00:00.000Z',
    })
    assert.equal(healthy.healthy, true)
    assert.equal(healthy.initialHealthy, true)
    assert.equal(healthy.checks.length, 2)
    assert.equal(healthy.recovery, null)

    let restarted = 0
    const failed = await runWatchdog({
      daemonUrl: 'http://127.0.0.1:9',
      checkIngest: false,
      timeoutMs: 200,
      dryRun: true,
      restartCmd: 'echo should-not-run',
      checkedAt: '2026-01-05T00:00:01.000Z',
      runRestartCommand: async () => {
        restarted += 1
        return { invoked: true, ok: true, exitCode: 0, stdout: '', stderr: '' }
      },
    })
    assert.equal(failed.initialHealthy, false)
    assert.equal(failed.healthy, false)
    assert.equal(failed.recovery.dryRun, true)
    assert.equal(failed.recovery.wouldRun, 'echo should-not-run')
    assert.equal(restarted, 0)

    const recovered = await runWatchdog({
      daemonUrl: 'http://127.0.0.1:9',
      checkIngest: false,
      timeoutMs: 200,
      restartCmd: 'true',
      checkedAt: '2026-01-05T00:00:02.000Z',
      runRestartCommand: async (cmd) => {
        restarted += 1
        assert.equal(cmd, 'true')
        return { invoked: true, ok: true, exitCode: 0, stdout: '', stderr: '' }
      },
    })
    assert.equal(recovered.initialHealthy, false)
    assert.equal(recovered.healthy, true)
    assert.equal(recovered.recovery.ok, true)
    assert.equal(restarted, 1)
  })
})

test('generateRunbook writes a secret-safe RUNBOOK without private key material', async () => {
  await withCenter(async ({ dataDir, keypair }) => {
    const outPath = join(dataDir, 'handover', 'RUNBOOK.md')
    writeFileSync(join(dataDir, 'spool.ndjson'), JSON.stringify({ event: 'pending' }) + '\n')
    writeFileSync(
      join(dataDir, 'active_queue.json'),
      JSON.stringify([{ cardId: 'c1', status: 'pending' }]) + '\n',
    )

    const report = generateRunbook({
      rootDir: commandRoot,
      dataDir,
      keyDir: join(dataDir, '.keys'),
      outPath,
      generatedAt: '2026-01-07T00:00:00.000Z',
      daemonUrl: 'http://127.0.0.1:3000',
    })
    assert.equal(report.written, true)
    assert.equal(report.queueCards, 1)
    assert.equal(report.spoolPending, 1)
    assert.equal(existsSync(outPath), true)

    const md = readFileSync(outPath, 'utf8')
    assert.match(md, /Operator Runbook/)
    assert.match(md, /127\.0\.0\.1:3000/)
    assert.match(md, /flushSpool\.js/)
    assert.match(md, /verifyAllIntegrity\.js/)
    assert.equal(md.includes('BEGIN PRIVATE KEY'), false)
    assert.equal(md.includes(keypair.privateKeyPem || 'PRIVATE KEY'), false)
    assert.equal(/AIA_WEBHOOK_SECRET=\S+/.test(md), false)
    assert.match(md, /ed25519\.pem/)
  })
})

test('releaseCheck.sh --quick fails fast on missing keyring when --strict-keyring is set', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'aia-rel-'))
  const missing = spawnSync('bash', [join(commandRoot, 'releaseCheck.sh'), '--quick', '--strict-keyring'], {
    cwd: commandRoot,
    env: {
      ...process.env,
      AIA_DATA_DIR: dataDir,
      AIA_KEY_DIR: join(dataDir, '.keys'),
      AIA_KEYRING_PATH: join(dataDir, '.keys', 'keyring.json'),
      AIA_LEDGER_PATH: join(dataDir, 'ledger.ndjson'),
    },
    encoding: 'utf8',
  })
  assert.notEqual(missing.status, 0)
  assert.match(missing.stderr + missing.stdout, /Required keyring missing|ERROR/)

  const ok = spawnSync('bash', [join(commandRoot, 'releaseCheck.sh'), '--quick'], {
    cwd: commandRoot,
    encoding: 'utf8',
  })
  assert.equal(ok.status, 0, ok.stderr || ok.stdout)
  assert.match(ok.stdout, /\[AIA ReleaseCheck\] PASSED/)
})

test('installService.sh dry-run previews a systemd or launchd unit for server.js', () => {
  const result = spawnSync('bash', [join(commandRoot, 'installService.sh'), '--dry-run'], {
    cwd: commandRoot,
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr || result.stdout)
  assert.match(result.stdout, /\[DRY-RUN\]/)
  assert.match(result.stdout, /server\.js/)
  if (process.platform === 'linux') {
    assert.match(result.stdout, /systemd unit path/)
    assert.match(result.stdout, /Restart=on-failure/)
    assert.match(result.stdout, /aia-command\.service/)
  } else if (process.platform === 'darwin') {
    assert.match(result.stdout, /launchd plist path/)
    assert.match(result.stdout, /com\.aia\.aia\.command/)
  }

  const ingest = spawnSync('bash', [join(commandRoot, 'installService.sh'), '--ingest', '--dry-run'], {
    cwd: commandRoot,
    encoding: 'utf8',
  })
  assert.equal(ingest.status, 0, ingest.stderr || ingest.stdout)
  assert.match(ingest.stdout, /server\.js/)
  assert.match(ingest.stderr + ingest.stdout, /webhook routes are mounted by server\.js|Note:/)
})

test('maintain.sh dry-run reports stale temps and never deletes ledger or keys', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'aia-mnt-'))
  const keyDir = join(dataDir, '.keys')
  const logDir = join(dataDir, 'logs')
  mkdirSync(keyDir, { recursive: true })
  mkdirSync(logDir, { recursive: true })
  writeFileSync(join(dataDir, 'ledger.ndjson'), '')
  writeFileSync(join(keyDir, 'keyring.json'), JSON.stringify({ activeKeyId: null, keys: [] }) + '\n')
  writeFileSync(join(keyDir, 'ed25519.pem'), 'PRIVATE\n')
  const staleTmp = join(dataDir, 'stale.write.tmp')
  writeFileSync(staleTmp, 'old\n')
  // Age the temp file beyond the default maintain threshold.
  const past = new Date(Date.now() - 120 * 60 * 1000)
  spawnSync('touch', ['-d', past.toISOString(), staleTmp], { encoding: 'utf8' })
  const logPath = join(logDir, 'daemon.log')
  writeFileSync(logPath, Array.from({ length: 12 }, (_, i) => `line-${i}`).join('\n') + '\n')

  const dry = spawnSync('bash', [join(commandRoot, 'maintain.sh'), '--dry-run', '--skip-verify'], {
    cwd: commandRoot,
    env: {
      ...process.env,
      AIA_DATA_DIR: dataDir,
      AIA_KEY_DIR: keyDir,
      AIA_LOG_DIR: logDir,
      AIA_BACKUP_DIR: join(dataDir, 'backups'),
      AIA_TMP_MAX_AGE_MIN: '60',
      AIA_LOG_MAX_LINES: '5',
    },
    encoding: 'utf8',
  })
  assert.equal(dry.status, 0, dry.stderr || dry.stdout)
  assert.match(dry.stdout, /\[DRY-RUN\] Would remove stale temp file/)
  assert.match(dry.stdout, /\[DRY-RUN\] Would trim/)
  assert.equal(existsSync(staleTmp), true)
  assert.equal(existsSync(join(dataDir, 'ledger.ndjson')), true)
  assert.equal(existsSync(join(keyDir, 'ed25519.pem')), true)

  const live = spawnSync('bash', [join(commandRoot, 'maintain.sh'), '--skip-verify'], {
    cwd: commandRoot,
    env: {
      ...process.env,
      AIA_DATA_DIR: dataDir,
      AIA_KEY_DIR: keyDir,
      AIA_LOG_DIR: logDir,
      AIA_BACKUP_DIR: join(dataDir, 'backups'),
      AIA_TMP_MAX_AGE_MIN: '60',
      AIA_LOG_MAX_LINES: '5',
    },
    encoding: 'utf8',
  })
  assert.equal(live.status, 0, live.stderr || live.stdout)
  assert.equal(existsSync(staleTmp), false)
  const trimmed = readFileSync(logPath, 'utf8').trim().split('\n')
  assert.equal(trimmed.length, 5)
  assert.equal(trimmed[0], 'line-7')
  assert.equal(existsSync(join(dataDir, 'ledger.ndjson')), true)
  assert.equal(existsSync(join(keyDir, 'keyring.json')), true)
})

test('backup.sh writes checksummed archive and restore.sh dry-run validates it', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'aia-bak-'))
  const backupDir = join(dataDir, 'backups')
  const packsDir = join(dataDir, 'packs')
  mkdirSync(join(dataDir, 'data', '.keys'), { recursive: true })
  mkdirSync(packsDir, { recursive: true })
  writeFileSync(join(dataDir, 'data', 'ledger.ndjson'), '')
  writeFileSync(join(dataDir, 'data', '.keys', 'keyring.json'), JSON.stringify({ activeKeyId: null, keys: [] }) + '\n')
  writeFileSync(join(packsDir, 'demo.json'), JSON.stringify({ id: 'demo', name: 'Demo' }) + '\n')

  const backup = spawnSync('bash', [join(commandRoot, 'backup.sh'), '--plain'], {
    cwd: commandRoot,
    env: {
      ...process.env,
      AIA_DATA_DIR: join(dataDir, 'data'),
      AIA_PACKS_DIR: packsDir,
      AIA_BACKUP_DIR: backupDir,
    },
    encoding: 'utf8',
  })
  assert.equal(backup.status, 0, backup.stderr || backup.stdout)
  assert.match(backup.stdout, /Backup created:/)
  assert.match(backup.stdout, /Checksum file:/)

  const archives = spawnSync('bash', ['-lc', `ls "${backupDir}"/aia-state-*.tar.gz`], { encoding: 'utf8' })
  assert.equal(archives.status, 0, archives.stderr || archives.stdout)
  const archivePath = archives.stdout.trim().split('\n')[0]
  assert.equal(existsSync(`${archivePath}.sha256`), true)

  const dry = spawnSync('bash', [join(commandRoot, 'restore.sh'), '--dry-run', archivePath], {
    cwd: commandRoot,
    env: {
      ...process.env,
      AIA_DATA_DIR: join(dataDir, 'restore-data'),
      AIA_PACKS_DIR: join(dataDir, 'restore-packs'),
      AIA_BACKUP_DIR: backupDir,
    },
    encoding: 'utf8',
  })
  assert.equal(dry.status, 0, dry.stderr || dry.stdout)
  assert.match(dry.stdout, /\[DRY-RUN\]/)
  assert.match(dry.stdout, /data\//)

  const restoreTarget = join(dataDir, 'restore-data')
  mkdirSync(restoreTarget, { recursive: true })
  writeFileSync(join(restoreTarget, 'stale.txt'), 'replace-me\n')
  const live = spawnSync(
    'bash',
    [join(commandRoot, 'restore.sh'), '--skip-verify', archivePath],
    {
      cwd: commandRoot,
      env: {
        ...process.env,
        AIA_DATA_DIR: restoreTarget,
        AIA_PACKS_DIR: join(dataDir, 'restore-packs'),
        AIA_BACKUP_DIR: backupDir,
      },
      encoding: 'utf8',
    },
  )
  assert.equal(live.status, 0, live.stderr || live.stdout)
  assert.match(live.stdout, /pre-restore-/)
  assert.equal(existsSync(join(restoreTarget, 'ledger.ndjson')), true)
  assert.equal(existsSync(join(dataDir, 'restore-packs', 'demo.json')), true)
})

test('verifyAllIntegrity gates ledger, optional bundle, and reports queue drift without writes', async () => {
  await withCenter(async ({ base, dataDir, keypair }) => {
    const queued = await request(base, '/webhook/telemetry', {
      method: 'POST',
      body: { event: 'integrity-gate', packId: 'aia', summary: 'integrity check' },
    })
    const signed = await request(base, '/api/sign', {
      method: 'POST',
      body: { cardId: queued.body.cardId, confirm: true },
    })
    assert.equal(signed.status, 200)

    const queuePath = join(dataDir, 'active_queue.json')
    writeFileSync(
      queuePath,
      JSON.stringify(
        [
          {
            cardId: queued.body.cardId,
            status: 'pending',
            riskLevel: 'medium',
            summary: 'stale pending for drift report',
          },
        ],
        null,
        2,
      ) + '\n',
    )

    const bundle = buildAuditBundle({ dataDir, keyDir: join(dataDir, '.keys') })
    const outPath = writeAuditBundle(bundle, join(dataDir, 'audits', 'integrity.json'), join(dataDir, 'audits'))

    const beforeQueue = readFileSync(queuePath, 'utf8')
    const report = verifyAllIntegrity({
      dataDir,
      keyDir: join(dataDir, '.keys'),
      queuePath,
      ledgerPath: join(dataDir, 'ledger.ndjson'),
      bundlePath: outPath,
      checkedAt: '2026-01-06T00:00:00.000Z',
    })

    assert.equal(report.ok, true)
    assert.equal(report.ledger.ok, true)
    assert.equal(report.ledger.entriesVerified, 1)
    assert.equal(report.bundle.ok, true)
    assert.equal(report.queueDrift.driftCount, 1)
    assert.equal(report.queueDrift.driftedCards[0].queueStatus, 'PENDING')
    assert.equal(report.queueDrift.driftedCards[0].ledgerDecision, 'SIGNED')
    assert.equal(report.queueDrift.dryRun, true)
    assert.equal(readFileSync(queuePath, 'utf8'), beforeQueue)
    assert.equal(report.summary.keyring.totalKeys >= 1, true)
    assert.equal(report.ledger.activePublicKey, keypair.publicKeyHex)
  })
})

test('key rotation keeps historical ledger lines verifiable via keyring', async () => {
  await withCenter(async ({ base, ledger, keypair, dataDir }) => {
    const queued = await request(base, '/webhook/telemetry', {
      method: 'POST',
      body: { event: 'rotation-check', packId: 'aia' },
    })
    const signed = await request(base, '/api/sign', {
      method: 'POST',
      body: { cardId: queued.body.cardId, confirm: true },
    })
    assert.equal(signed.status, 200)
    assert.equal(ledger.readEntries().length, 1)
    assert.equal(ledger.readEntries()[0].publicKey, keypair.publicKeyHex)

    const keyDir = join(dataDir, '.keys')
    const beforeRing = loadKeyring(keyDir)
    const dry = runRotateKey({ keyDir, dryRun: true, rotatedAt: '2026-01-08T00:00:00.000Z' })
    assert.equal(dry.dryRun, true)
    assert.equal(dry.rotated, false)
    assert.equal(dry.previousActiveKeyId, beforeRing.activeKeyId)
    assert.ok(dry.newKeyId)
    assert.equal(loadKeyring(keyDir).activeKeyId, beforeRing.activeKeyId)
    assert.equal(readFileSync(join(keyDir, 'ed25519.pub.pem'), 'utf8'), keypair.publicKeyPem)

    const rotated = rotateKeypair(keyDir)
    assert.notEqual(rotated.publicKeyHex, keypair.publicKeyHex)
    assert.equal(rotated.previousActiveKeyId, beforeRing.activeKeyId)
    assert.equal(rotated.keyring.keys.length >= 2, true)
    assert.ok(rotated.keyring.keys.some((k) => k.status === 'RETIRED'))
    assert.ok(rotated.keyring.keys.some((k) => k.status === 'ACTIVE' && k.keyId === rotated.keyId))

    const trust = loadTrustedPublicKeys(keyDir)
    const verified = verifyLedgerFile(join(dataDir, 'ledger.ndjson'), trust)
    assert.equal(verified.ok, true, verified.errors.join('; '))
    assert.equal(verified.count, 1)

    const activeOnly = verifyLedgerFile(join(dataDir, 'ledger.ndjson'), rotated.publicKeyPem)
    assert.equal(activeOnly.ok, false)
    assert.ok(activeOnly.errors.some((line) => /trusted keyring/i.test(line)))

    const nextLedger = new Ledger(join(dataDir, 'ledger.ndjson'))
    nextLedger.appendSigned({
      cardId: 'post-rotation',
      action: 'authorize',
      payload: { note: 'signed with new key' },
      privateKeyPem: rotated.privateKeyPem,
      publicKeyHex: rotated.publicKeyHex,
      timestamp: Date.now(),
    })
    const both = verifyLedgerFile(join(dataDir, 'ledger.ndjson'), trust)
    assert.equal(both.ok, true, both.errors.join('; '))
    assert.equal(both.count, 2)
  })
})
