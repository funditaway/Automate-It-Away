/**
 * AIA Master Control Terminal daemon.
 *
 * Express router for the desk, inbound webhooks, and the Ed25519 signing
 * gate. State-changing routes (authorize, reject, delegate) refuse to run
 * unless the body contains `confirm: true` — the desk sends that only from
 * a click or the Enter key.
 *
 * Live outbound calls stay dry-run unless AIA_DISPATCH_DRY_RUN=0, and even
 * then only an allowlisted HTTPS host is contacted. Bridge cards never broadcast.
 * Live desk sync uses Server-Sent Events on /api/stream (poll remains a fallback).
 */
import express from 'express'
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { loadOrCreateKeypair, shortPublicKey, verifyCanonical } from './lib/keys.js'
import { Ledger, entryBody } from './lib/ledger.js'
import { CardQueue } from './lib/queue.js'
import { DEFAULT_CARD_UI } from './lib/cardUi.js'
import { mountWebhooks } from './webhookIngest.js'
import { createSwarm, mountSwarm } from './deploySwarm.js'
import { mountBridge } from './bridgeModule.js'
import { DeviceConnectionManager, mountAppliance } from './lib/appliance.js'
import { FLOOR_HINTS, createFloor, describeJob, dropPayload } from './lib/floor.js'

const here = dirname(fileURLToPath(import.meta.url))
export const DEFAULT_PORT = 3000

/** Hosts the daemon may call after a human signature. Bridge URLs are not included. */
const DISPATCH_ALLOW = [/^https:\/\/services\.leadconnectorhq\.com\//i]

function createLock() {
  let tail = Promise.resolve()
  return function lock(fn) {
    const next = tail.then(fn, fn)
    tail = next.then(
      () => {},
      () => {},
    )
    return next
  }
}

/** In-process SSE hub for the Master Control Terminal desk. */
function createSseHub() {
  const clients = new Set()
  function broadcast(event) {
    const payload = JSON.stringify(event)
    for (const res of clients) {
      try {
        res.write(`event: ${event.type}\ndata: ${payload}\n\n`)
      } catch {
        clients.delete(res)
      }
    }
  }
  return { clients, broadcast }
}

/** Notify the desk whenever a card is enqueued (webhooks, swarm, bridge, appliance). */
function wrapQueue(raw, onAdd, floor) {
  return {
    add(partial) {
      const requested = partial?.cardId ? String(partial.cardId).toLowerCase() : ''
      const alreadyKilled = Boolean(requested && raw.get(requested)?.status === 'killed')
      const card = raw.add(partial)
      if (alreadyKilled) return card
      floor.place(card, partial)
      onAdd(card)
      return card
    },
    get(cardId) {
      return raw.get(cardId)
    },
    list(status) {
      return raw.list(status)
    },
    mark(cardId, status, extra) {
      return raw.mark(cardId, status, extra)
    },
  }
}

function requireHitl(req, res) {
  if (req.body?.confirm !== true) {
    res.status(409).json({
      ok: false,
      error: 'Human confirmation required (confirm: true). No silent mutations.',
    })
    return false
  }
  return true
}

async function planDispatch(card, ctx) {
  ctx.dispatchCalls = (ctx.dispatchCalls || 0) + 1
  const url = String(card.payload?.targetEndpoint || '')
  const allowed = DISPATCH_ALLOW.some((rule) => rule.test(url))
  if (ctx.dryRun || !allowed) {
    return {
      executed: false,
      dryRun: true,
      url,
      reason: ctx.dryRun ? 'dry-run' : 'endpoint not on the live dispatch allowlist',
    }
  }
  const fetchImpl = ctx.fetchImpl || fetch
  const response = await fetchImpl(url, {
    method: card.payload.method || 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(card.payload.body || {}),
  })
  return { executed: true, dryRun: false, status: response.status, url }
}

const STATUS_FOR_ACTION = {
  authorize: 'signed',
  reject: 'rejected',
  delegate: 'delegated',
  stop: 'stopped',
  kill: 'killed',
}

function holdReason(card, action) {
  if (!card) return null
  if (card.status === 'killed') return FLOOR_HINTS.killed
  if (card.status === 'stopped' && action === 'authorize') return FLOOR_HINTS.yesStopped
  if (card.status !== 'pending') return `Card is already ${card.status}`
  return null
}

function commitAction(ctx, card, action) {
  if (card.status === 'killed') {
    const error = new Error(FLOOR_HINTS.killed)
    error.status = 409
    throw error
  }
  const nextStatus = STATUS_FOR_ACTION[action]
  if (!nextStatus) {
    const error = new Error(FLOOR_HINTS.pick)
    error.status = 400
    throw error
  }
  const entry = ctx.ledger.appendSigned({
    cardId: card.cardId,
    action,
    payload: card.payload,
    privateKeyPem: ctx.keypair.privateKeyPem,
    publicKeyHex: ctx.keypair.publicKeyHex,
    timestamp: ctx.now(),
  })
  const verified = verifyCanonical(ctx.keypair.publicKeyPem, entryBody(entry), entry.signature)
  if (!verified) {
    const error = new Error('refusing to acknowledge an entry that does not verify')
    error.status = 500
    throw error
  }
  ctx.queue.mark(card.cardId, nextStatus, {
    signature: entry.signature,
    payloadHash: entry.payloadHash,
  })
  if (action === 'authorize' && card.payload.actionType === 'SWARM_ARM' && card.payload.packId) {
    ctx.swarm.markArmed(card.payload.packId)
  }
  return entry
}

function receipt(entry, extra = {}) {
  return {
    ok: true,
    verified: true,
    simulated: false,
    cardId: entry.cardId,
    action: entry.action,
    signature: entry.signature,
    payloadHash: entry.payloadHash,
    ledgerTip: entry.entryHash,
    provenanceId: entry.seq,
    signedAt: entry.timestamp,
    ...extra,
  }
}

export function createCommandCenter(opts = {}) {
  const dataDir = opts.dataDir || join(here, 'data')
  const packsDir = opts.packsDir || join(here, '..', 'packs')
  const keypair = loadOrCreateKeypair(opts.keyDir || join(dataDir, '.keys'))
  const ledger = new Ledger(opts.ledgerPath || join(dataDir, 'ledger.ndjson'))
  const rawQueue = opts.queue || new CardQueue()
  const swarm = opts.swarm || createSwarm(packsDir)
  const dryRun = opts.dryRun ?? process.env.AIA_DISPATCH_DRY_RUN !== '0'
  const now = opts.now || (() => Date.now())
  const lock = createLock()
  const sse = createSseHub()
  const floor = opts.floor || createFloor()

  const queue = wrapQueue(rawQueue, (card) => {
    sse.broadcast({
      type: 'card.enqueued',
      at: Date.now(),
      cardId: card.cardId,
      terminalId: card.terminalId,
      queueId: card.queueId,
      ledgerTip: ledger.tipHash(),
      pending: rawQueue.list('pending').length,
    })
  }, floor)

  function emitSettle(action, entry) {
    const type =
      action === 'authorize' ? 'card.signed' : action === 'reject' ? 'card.rejected' : 'card.delegated'
    sse.broadcast({
      type,
      at: Date.now(),
      cardId: entry.cardId,
      signature: entry.signature,
      payloadHash: entry.payloadHash,
      ledgerTip: entry.entryHash,
      provenanceId: entry.seq,
      pending: queue.list('pending').length,
    })
  }

  const app = express()
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*')
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
    if (req.method === 'OPTIONS') return res.status(204).end()
    next()
  })
  app.use(express.json({ limit: '1mb' }))

  const publicDir = join(here, 'public')
  if (existsSync(publicDir)) app.use(express.static(publicDir))

  const appliance = opts.appliance || new DeviceConnectionManager({ now })
  const ctx = {
    app,
    queue,
    ledger,
    keypair,
    swarm,
    appliance,
    dryRun,
    fetchImpl: opts.fetchImpl,
    grok: opts.grok || {},
    now,
    lock,
    floor,
    dispatchCalls: 0,
    broadcast: sse.broadcast,
  }

  app.get('/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'aia-command',
      port: opts.port ?? DEFAULT_PORT,
      publicKey: shortPublicKey(keypair.publicKeyHex),
      ledgerTip: ledger.tipHash(),
      queuePending: queue.list('pending').length,
      dryRun,
      mode: 'hitl',
      terminal: 'master-control',
      realtime: { sse: sse.clients.size },
    })
  })

  // Liveness — process is up (watchdog.js /healthz).
  app.get('/healthz', (_req, res) => {
    res.json({ ok: true, service: 'aia-command', check: 'liveness' })
  })

  // Readiness — signing identity + ledger tip readable; never mutates state.
  app.get('/readyz', (_req, res) => {
    try {
      if (!keypair?.publicKeyHex) {
        return res.status(503).json({ ok: false, check: 'readiness', error: 'missing signing key' })
      }
      const tip = ledger.tipHash()
      res.json({
        ok: true,
        service: 'aia-command',
        check: 'readiness',
        publicKey: shortPublicKey(keypair.publicKeyHex),
        ledgerTip: tip,
        queuePending: queue.list('pending').length,
      })
    } catch (err) {
      res.status(503).json({ ok: false, check: 'readiness', error: err.message || String(err) })
    }
  })

  app.get('/card_ui.json', (_req, res) => {
    res.json(DEFAULT_CARD_UI)
  })

  /** Live Master Control Terminal sync (SSE). Poll /queue remains the fallback. */
  app.get('/api/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', 'no-cache, no-transform')
    res.setHeader('Connection', 'keep-alive')
    res.setHeader('X-Accel-Buffering', 'no')
    if (typeof res.flushHeaders === 'function') res.flushHeaders()
    sse.clients.add(res)
    res.write(
      `event: hello\ndata: ${JSON.stringify({
        type: 'hello',
        at: Date.now(),
        ledgerTip: ledger.tipHash(),
        publicKey: shortPublicKey(keypair.publicKeyHex),
        pending: queue.list('pending').length,
        terminal: 'master-control',
      })}\n\n`,
    )
    const heartbeat = setInterval(() => {
      try {
        res.write(`: ping ${Date.now()}\n\n`)
      } catch {
        clearInterval(heartbeat)
        sse.clients.delete(res)
      }
    }, 15_000)
    req.on('close', () => {
      clearInterval(heartbeat)
      sse.clients.delete(res)
    })
  })

  /** Aggregate rack status for the Master Control Terminal. Read-only. */
  app.get('/api/status', (_req, res) => {
    const packs = swarm.list()
    res.json({
      ok: true,
      terminal: 'master-control',
      dryRun,
      publicKey: shortPublicKey(keypair.publicKeyHex),
      ledgerTip: ledger.tipHash(),
      queuePending: queue.list('pending').length,
      packs: {
        total: packs.length,
        armed: packs.filter((pack) => pack.armed).length,
        items: packs.slice(0, 24),
      },
      bridge: {
        mode: 'proposal-only',
        broadcast: false,
      },
      appliances: {
        devices: appliance.listDevices(),
        retries: appliance.listRetries(),
        due: appliance.listDueRetries(),
        localFirst: true,
      },
      realtime: { sse: sse.clients.size },
    })
  })

  /** Terminals, queues, and jobs on this Master Control Terminal. Read-only. */
  app.get('/api/floor', (_req, res) => {
    res.json({ ...floor.snapshot(queue.list()), ledgerTip: ledger.tipHash() })
  })

  function spotFromBody(body) {
    const terminalId = body?.terminalId ? String(body.terminalId) : ''
    const queueId = body?.queueId ? String(body.queueId) : ''
    if (!terminalId && !queueId) {
      const working = floor.getWorking()
      return { spot: floor.findQueue(working.terminalId, working.queueId) }
    }
    const spot = floor.findQueue(terminalId, queueId)
    if (spot) return { spot }
    if (!floor.findTerminal(terminalId)) {
      return { status: 404, error: FLOOR_HINTS.noTerminal }
    }
    return { status: 404, error: FLOOR_HINTS.noQueue }
  }

  /**
   * Human taps only. confirm: true is required.
   * Drop queues a job and does not dispatch.
   * Stop holds a job. Kill ends it. A killed job is never reopened.
   */
  app.post('/api/floor', (req, res) => {
    if (!requireHitl(req, res)) return
    const action = String(req.body?.action || '')
    lock(async () => {
      if (action === 'work') {
        const found = spotFromBody(req.body)
        if (!found.spot) return res.status(found.status || 404).json({ ok: false, error: found.error })
        const next = floor.setWorking(found.spot.terminal.id, found.spot.queue.id)
        sse.broadcast({
          type: 'floor.working',
          at: Date.now(),
          working: next.working,
          pending: queue.list('pending').length,
        })
        return res.json({
          ok: true,
          changed: next.changed,
          hint: FLOOR_HINTS.working,
          working: next.working,
        })
      }

      if (action === 'drop') {
        const found = spotFromBody(req.body)
        if (!found.spot) return res.status(found.status || 404).json({ ok: false, error: found.error })
        const card = queue.add({
          ...dropPayload(req.body?.title),
          terminalId: found.spot.terminal.id,
          queueId: found.spot.queue.id,
        })
        sse.broadcast({
          type: 'job.dropped',
          at: Date.now(),
          cardId: card.cardId,
          terminalId: card.terminalId,
          queueId: card.queueId,
          pending: queue.list('pending').length,
        })
        return res.json({
          ok: true,
          changed: true,
          hint: FLOOR_HINTS.dropped,
          job: describeJob(card),
        })
      }

      if (action === 'stop' || action === 'kill') {
        const jobId = String(req.body?.jobId || req.body?.cardId || '')
        const card = queue.get(jobId)
        if (!card) return res.status(404).json({ ok: false, error: FLOOR_HINTS.noJob })
        // A job that already settled (approved, rejected, delegated) stays off the floor.
        // Only a pending job can be stopped, and only a pending or stopped job can be killed.
        if (card.status !== 'pending' && card.status !== 'stopped' && card.status !== 'killed') {
          return res.status(409).json({ ok: false, error: `Card is already ${card.status}` })
        }
        if (card.status === 'killed' || (action === 'stop' && card.status === 'stopped')) {
          return res.json({
            ok: true,
            changed: false,
            hint: card.status === 'killed' ? FLOOR_HINTS.killed : FLOOR_HINTS.stopped,
            job: describeJob(card),
          })
        }
        commitAction(ctx, card, action)
        sse.broadcast({
          type: action === 'kill' ? 'job.killed' : 'job.stopped',
          at: Date.now(),
          cardId: card.cardId,
          status: card.status,
          terminalId: card.terminalId,
          queueId: card.queueId,
          pending: queue.list('pending').length,
        })
        return res.json({
          ok: true,
          changed: true,
          hint: action === 'kill' ? FLOOR_HINTS.killed : FLOOR_HINTS.stopped,
          job: describeJob(card),
        })
      }

      return res.status(400).json({ ok: false, error: FLOOR_HINTS.pick })
    }).catch((err) => {
      if (!res.headersSent) res.status(err.status || 500).json({ ok: false, error: err.message || FLOOR_HINTS.couldNot })
    })
  })

  app.get('/queue', (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined
    res.json({ ok: true, cards: queue.list(status), ledgerTip: ledger.tipHash() })
  })

  app.get('/ledger', (req, res) => {
    const limit = Math.max(1, Math.min(200, Number(req.query.limit || 50)))
    const entries = ledger.readEntries()
    res.json({
      ok: true,
      entries: entries.slice(-limit),
      tip: ledger.tipHash(),
      publicKey: keypair.publicKeyHex,
    })
  })

  mountWebhooks(ctx)
  mountSwarm(ctx)
  mountBridge(ctx)
  mountAppliance(ctx)

  app.post('/api/sign', (req, res) => {
    if (!requireHitl(req, res)) return
    const cardId = String(req.body?.cardId || '')
    lock(async () => {
      const card = queue.get(cardId)
      if (!card) return res.status(404).json({ ok: false, error: 'Unknown card' })
      const held = holdReason(card, 'authorize')
      if (held) return res.status(409).json({ ok: false, error: held })
      const entry = commitAction(ctx, card, 'authorize')
      emitSettle('authorize', entry)
      const dispatch = await planDispatch(card, ctx)
      res.json(receipt(entry, { dispatch }))
    }).catch((err) => {
      if (!res.headersSent) res.status(err.status || 500).json({ ok: false, error: err.message || 'sign failed' })
    })
  })

  function settle(action) {
    return (req, res) => {
      if (!requireHitl(req, res)) return
      const cardId = String(req.params.cardId || '')
      lock(async () => {
        const card = queue.get(cardId)
        if (!card) return res.status(404).json({ ok: false, error: 'Unknown card' })
        const held = holdReason(card, action)
        if (held) return res.status(409).json({ ok: false, error: held })
        const entry = commitAction(ctx, card, action)
        emitSettle(action, entry)
        res.json(receipt(entry))
      }).catch((err) => {
        if (!res.headersSent) res.status(err.status || 500).json({ ok: false, error: err.message || `${action} failed` })
      })
    }
  }

  app.post('/queue/:cardId/reject', settle('reject'))
  app.post('/queue/:cardId/delegate', settle('delegate'))

  return {
    app,
    ledger,
    queue,
    keypair,
    swarm,
    floor,
    dataDir,
    dryRun,
    broadcast: sse.broadcast,
    dispatchCalls: () => ctx.dispatchCalls,
  }
}

export function startServer(opts = {}) {
  const port = Number(opts.port ?? process.env.AIA_PORT ?? DEFAULT_PORT)
  const host = opts.host || process.env.AIA_BIND || '127.0.0.1'
  const center = createCommandCenter({ ...opts, port })
  const server = createServer(center.app)
  return new Promise((resolve) => {
    server.listen(port, host, () => {
      console.log(`AIA Master Control Terminal  http://${host}:${port}`)
      console.log('HITL gate on. SSE /api/stream · Dispatch dry-run unless AIA_DISPATCH_DRY_RUN=0.')
      resolve({ ...center, server, port, host })
    })
  })
}

function isMain() {
  const entry = process.argv[1]
  if (!entry) return false
  return import.meta.url === pathToFileURL(entry).href
}

if (isMain()) {
  startServer().catch((err) => {
    console.error(err.message || err)
    process.exit(1)
  })
}
