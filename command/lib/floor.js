/**
 * Master Control Terminal floor.
 *
 * One master desk holds named terminals. Each terminal holds named queues.
 * Jobs are the decision cards already on the HITL queue, placed on one queue.
 * Nothing here reads the environment, writes a new store, or moves money.
 * A killed job stays killed: callers must not ask this module to reopen one.
 */
import { compareRiskThenFifo } from './queue.js'

export const FLOOR_HINTS = Object.freeze({
  dropped: 'Dropped. Nothing runs until you tap Yes.',
  stopped: 'Stopped.',
  killed: 'Killed. Nothing more happens on this job.',
  yesStopped: 'Stopped. Yes will not run it.',
  working: 'New work lands here.',
  load: "Couldn't load terminals. Try again.",
  noJob: 'No job like that.',
  noTerminal: 'No terminal like that.',
  noQueue: 'No queue like that.',
  pick: 'Pick Drop, Stop, Kill, or Work here.',
  couldNot: "Couldn't do that. Try again.",
})

/** Names a person sees. Ids stay off the screen. */
export const FLOOR_TERMINALS = Object.freeze([
  Object.freeze({
    id: 'home',
    name: 'Home',
    queues: Object.freeze([
      Object.freeze({ id: 'now', name: 'Now' }),
      Object.freeze({ id: 'later', name: 'Later' }),
    ]),
  }),
  Object.freeze({
    id: 'away',
    name: 'Away',
    queues: Object.freeze([
      Object.freeze({ id: 'now', name: 'Now' }),
      Object.freeze({ id: 'later', name: 'Later' }),
    ]),
  }),
])

const OPEN_STATUSES = new Set(['pending', 'stopped', 'killed'])

export function cleanJobTitle(value) {
  const text = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim()
  const chars = Array.from(text)
  if (!chars.length) return 'New job'
  return chars.slice(0, 80).join('')
}

/** Pending decision card for a person who tapped Drop. Nothing is dispatched. */
export function dropPayload(title) {
  const name = cleanJobTitle(title)
  return {
    agentId: 'local',
    packName: 'Desk',
    actionType: name,
    riskLevel: 'low',
    targetEndpoint: 'this queue',
    summary: 'Dropped on this queue. Nothing runs until you tap Yes.',
    metaPrompt: 'Dropped on this queue. Nothing runs until you tap Yes.',
    diffData: {
      before: { status: 'not on the queue' },
      after: { status: 'waiting for Yes' },
    },
    resourceCost: { amount: '0', token: 'none' },
    nextRecommendation: 'Tap Yes, Stop, or Kill.',
  }
}

export function publicJobStatus(status) {
  if (status === 'pending') return 'waiting'
  if (status === 'stopped') return 'stopped'
  if (status === 'killed') return 'killed'
  return ''
}

/** Card the desk can render. No signature and no payload hash. */
export function publicFloorCard(card) {
  return {
    cardId: card.cardId,
    status: card.status,
    terminalId: card.terminalId || 'home',
    queueId: card.queueId || 'now',
    payload: card.payload,
  }
}

export function describeJob(card) {
  return {
    id: card.cardId,
    title: card.payload?.actionType || 'New job',
    status: publicJobStatus(card.status),
    risk: card.payload?.riskLevel || 'low',
    summary: card.payload?.summary || '',
    terminalId: card.terminalId || 'home',
    queueId: card.queueId || 'now',
  }
}

export function createFloor() {
  let working = { terminalId: 'home', queueId: 'now' }

  function findTerminal(terminalId) {
    return FLOOR_TERMINALS.find((terminal) => terminal.id === terminalId) || null
  }

  function findQueue(terminalId, queueId) {
    const terminal = findTerminal(terminalId)
    if (!terminal) return null
    const queue = terminal.queues.find((item) => item.id === queueId)
    if (!queue) return null
    return { terminal, queue }
  }

  function place(card, hint) {
    const hinted = hint && (hint.terminalId || hint.queueId)
      ? findQueue(hint.terminalId, hint.queueId)
      : null
    const spot = hinted || findQueue(working.terminalId, working.queueId)
    card.terminalId = spot.terminal.id
    card.queueId = spot.queue.id
    return card
  }

  function setWorking(terminalId, queueId) {
    const spot = findQueue(terminalId, queueId)
    if (!spot) return null
    const changed = working.terminalId !== spot.terminal.id || working.queueId !== spot.queue.id
    working = { terminalId: spot.terminal.id, queueId: spot.queue.id }
    return { working: { ...working }, changed }
  }

  function snapshot(cards) {
    const list = (Array.isArray(cards) ? cards : []).filter((card) => card && OPEN_STATUSES.has(card.status))
    return {
      ok: true,
      terminal: 'master-control',
      working: { ...working },
      terminals: FLOOR_TERMINALS.map((terminal) => ({
        id: terminal.id,
        name: terminal.name,
        queues: terminal.queues.map((queue) => {
          const jobs = list
            .filter((card) => (card.terminalId || 'home') === terminal.id && (card.queueId || 'now') === queue.id)
            .slice()
            .sort(compareRiskThenFifo)
          return {
            id: queue.id,
            name: queue.name,
            counts: {
              waiting: jobs.filter((card) => card.status === 'pending').length,
              stopped: jobs.filter((card) => card.status === 'stopped').length,
              killed: jobs.filter((card) => card.status === 'killed').length,
            },
            jobs: jobs.map((card) => ({
              ...describeJob(card),
              card: publicFloorCard(card),
            })),
          }
        }),
      })),
    }
  }

  return {
    place,
    findTerminal,
    findQueue,
    setWorking,
    getWorking: () => ({ ...working }),
    snapshot,
  }
}
