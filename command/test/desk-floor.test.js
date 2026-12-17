/**
 * Runs the Master Control Terminal desk script against a tiny DOM.
 * No network. Mutants are caught by what the page does, not by grepping source.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const htmlPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'index.html')
const HOSTILE = '<img src=x onerror=alert(1)>'

function decode(text) {
  return String(text)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

function findTagEnd(html, start) {
  let quote = ''
  for (let i = start; i < html.length; i++) {
    const ch = html[i]
    if (quote) {
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '>') return i
  }
  return html.length - 1
}

function parseAttrs(raw) {
  const attrs = {}
  const re = /([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g
  let match
  while ((match = re.exec(raw))) {
    const value = match[2] ?? match[3] ?? match[4] ?? ''
    attrs[match[1]] = decode(value)
  }
  return attrs
}

function matches(el, sel) {
  if (!el || !el.tag || el.tag === '#document') return false
  if (sel.startsWith('[') && sel.endsWith(']')) {
    const body = sel.slice(1, -1)
    const eq = body.indexOf('=')
    if (eq < 0) return Object.prototype.hasOwnProperty.call(el.attrs, body)
    const key = body.slice(0, eq)
    let value = body.slice(eq + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    return el.attrs[key] === value
  }
  return el.tag === sel.toLowerCase()
}

function queryAll(root, sel) {
  const out = []
  function visit(node) {
    if (!node || node.type === 'text') return
    if (matches(node, sel)) out.push(node)
    for (const child of node.children || []) visit(child)
  }
  visit(root)
  return out
}

function createElement(tag, attrs = {}) {
  const el = {
    type: 'el',
    tag,
    attrs: { ...attrs },
    children: [],
    parent: null,
    listeners: {},
  }
  const tokens = () => String(el.attrs.class || '').split(/\s+/).filter(Boolean)
  const writeTokens = (list) => {
    el.attrs.class = list.join(' ')
  }
  el.classList = {
    add(...names) {
      const set = new Set(tokens())
      for (const name of names) set.add(name)
      writeTokens([...set])
    },
    remove(...names) {
      const ban = new Set(names)
      writeTokens(tokens().filter((name) => !ban.has(name)))
    },
    toggle(name, force) {
      const has = tokens().includes(name)
      const next = force === undefined ? !has : Boolean(force)
      if (next) this.add(name)
      else this.remove(name)
      return next
    },
    contains(name) {
      return tokens().includes(name)
    },
  }
  Object.defineProperty(el, 'textContent', {
    get() {
      let text = ''
      for (const child of el.children) {
        text += child.type === 'text' ? child.text : child.textContent
      }
      return text
    },
    set(value) {
      const text = { type: 'text', text: String(value), parent: el }
      el.children = [text]
    },
  })
  Object.defineProperty(el, 'innerHTML', {
    get() {
      return ''
    },
    set(value) {
      el.children = []
      parseInto(String(value), el)
    },
  })
  Object.defineProperty(el, 'className', {
    get() {
      return el.attrs.class || ''
    },
    set(value) {
      el.attrs.class = String(value)
    },
  })
  el.getAttribute = (name) => (el.attrs[name] === undefined ? null : el.attrs[name])
  el.setAttribute = (name, value) => {
    el.attrs[name] = String(value)
  }
  el.addEventListener = (type, fn) => {
    const list = el.listeners[type] || (el.listeners[type] = [])
    list.push(fn)
  }
  el.querySelector = (sel) => queryAll(el, sel)[0] || null
  el.closest = (sel) => {
    let node = el
    while (node) {
      if (matches(node, sel)) return node
      node = node.parent
    }
    return null
  }
  return el
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])

function parseInto(html, parent) {
  const stack = [parent]
  let i = 0
  while (i < html.length) {
    if (html.startsWith('<!--', i)) {
      const end = html.indexOf('-->', i)
      i = end < 0 ? html.length : end + 3
      continue
    }
    if (html.startsWith('<!', i)) {
      const end = html.indexOf('>', i)
      i = end < 0 ? html.length : end + 1
      continue
    }
    if (html[i] === '<') {
      if (html.startsWith('</', i)) {
        const end = findTagEnd(html, i)
        const tag = html.slice(i + 2, end).trim().toLowerCase().split(/\s/)[0]
        i = end + 1
        while (stack.length > 1 && stack[stack.length - 1].tag !== tag) stack.pop()
        if (stack.length > 1 && stack[stack.length - 1].tag === tag) stack.pop()
        continue
      }
      const end = findTagEnd(html, i)
      let raw = html.slice(i + 1, end).trim()
      const selfClose = raw.endsWith('/')
      if (selfClose) raw = raw.slice(0, -1).trim()
      const space = raw.search(/\s/)
      const tag = (space < 0 ? raw : raw.slice(0, space)).toLowerCase()
      const attrs = parseAttrs(space < 0 ? '' : raw.slice(space + 1))
      i = end + 1
      const el = createElement(tag, attrs)
      const current = stack[stack.length - 1]
      el.parent = current
      current.children.push(el)
      if (tag === 'script' || tag === 'style') {
        const close = `</${tag}`
        const lower = html.toLowerCase()
        const j = lower.indexOf(close, i)
        const text = j < 0 ? html.slice(i) : html.slice(i, j)
        el.children.push({ type: 'text', text, parent: el })
        i = j < 0 ? html.length : html.indexOf('>', j) + 1
        continue
      }
      if (!selfClose && !VOID.has(tag)) stack.push(el)
      continue
    }
    const next = html.indexOf('<', i)
    const text = html.slice(i, next < 0 ? html.length : next)
    i = next < 0 ? html.length : next
    if (text) {
      const current = stack[stack.length - 1]
      current.children.push({ type: 'text', text: decode(text), parent: current })
    }
  }
  return parent
}

function click(el) {
  const event = { target: el, preventDefault() {} }
  const chain = []
  let node = el
  while (node) {
    chain.push(node)
    node = node.parent
  }
  for (const current of chain) {
    for (const fn of current.listeners?.click || []) fn(event)
  }
}

function emptyFloor() {
  const queues = () => [
    { id: 'now', name: 'Now', jobs: [] },
    { id: 'later', name: 'Later', jobs: [] },
  ]
  return {
    ok: true,
    working: { terminalId: 'home', queueId: 'now' },
    ledgerTip: 'tip',
    terminals: [
      { id: 'home', name: 'Home', queues: queues() },
      { id: 'away', name: 'Away', queues: queues() },
    ],
  }
}

function makeCard(fields) {
  return {
    cardId: fields.cardId,
    status: fields.status || 'pending',
    terminalId: fields.terminalId,
    queueId: fields.queueId,
    payload: {
      agentId: 'local',
      packName: fields.packName || 'Desk',
      actionType: fields.actionType || 'New job',
      riskLevel: fields.riskLevel || 'low',
      targetEndpoint: 'this queue',
      summary: fields.summary || 'A job on this queue.',
      metaPrompt: '',
      diffData: { before: {}, after: {} },
      resourceCost: { amount: '0', token: 'none' },
      timestamp: fields.timestamp || 1,
      nextRecommendation: 'Tap Yes, Stop, or Kill.',
    },
  }
}

function putJob(floor, card) {
  const terminal = floor.terminals.find((item) => item.id === card.terminalId)
  const queue = terminal.queues.find((item) => item.id === card.queueId)
  queue.jobs.push({
    id: card.cardId,
    status: card.status === 'pending' ? 'waiting' : card.status,
    card,
  })
}

async function settle() {
  for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve))
}

async function loadDesk(prepare) {
  const page = readFileSync(htmlPath, 'utf8')
  const scriptMatch = page.match(/<script type="module">([\s\S]*?)<\/script>/)
  if (!scriptMatch) throw new Error('desk script missing')
  const doc = createElement('#document')
  parseInto(page, doc)
  const floor = emptyFloor()
  if (prepare) prepare(floor)
  const posts = []
  const timers = new Set()
  const health = { ok: true, dryRun: true, publicKey: 'desk-key', ledgerTip: 'tip', realtime: { sse: 0 } }
  const statusBody = {
    ok: true,
    packs: { total: 0, armed: 0, items: [] },
    bridge: { mode: 'proposal-only', broadcast: false },
    appliances: { devices: [], due: [] },
    queuePending: 0,
    realtime: { sse: 0 },
  }

  function jsonResponse(body, status = 200) {
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get() { return '' } },
      json: async () => body,
    }
  }

  class FakeEventSource {
    constructor(url) {
      this.url = String(url)
      this.listeners = {}
      FakeEventSource.latest = this
    }
    addEventListener(name, fn) {
      const list = this.listeners[name] || (this.listeners[name] = [])
      list.push(fn)
    }
    emit(name, data) {
      const ev = { data: JSON.stringify(data) }
      for (const fn of this.listeners[name] || []) fn(ev)
    }
    close() {}
  }

  const document = doc
  document.getElementById = (id) => {
    const all = queryAll(doc, '[id]')
    return all.find((el) => el.attrs.id === id) || null
  }
  const sandbox = {
    document,
    window: {},
    localStorage: {
      getItem(key) {
        return Object.prototype.hasOwnProperty.call(this._data, key) ? this._data[key] : null
      },
      setItem(key, value) {
        this._data[key] = String(value)
      },
      _data: {},
    },
    location: {
      protocol: 'http:',
      port: '3000',
      origin: 'http://127.0.0.1:3000',
      search: '',
      href: 'http://127.0.0.1:3000/',
    },
    navigator: { vibrate() {} },
    EventSource: FakeEventSource,
    URLSearchParams,
    AbortController,
    fetch: async (url, options = {}) => {
      const href = String(url)
      const method = String(options.method || 'GET').toUpperCase()
      if (href.endsWith('/health')) return jsonResponse(health)
      if (href.includes('/api/status')) return jsonResponse(statusBody)
      if (href.includes('/api/floor') && method === 'GET') return jsonResponse(floor)
      if (href.includes('/api/floor') && method === 'POST') {
        const body = JSON.parse(options.body || '{}')
        posts.push(body)
        if (body.action === 'work' && body.confirm === true) {
          floor.working = { terminalId: body.terminalId, queueId: body.queueId }
        }
        return jsonResponse({
          ok: true,
          hint: 'ok',
          changed: true,
          job: {
            id: 'dropped-' + posts.length,
            status: body.action === 'kill' ? 'killed' : body.action === 'stop' ? 'stopped' : 'waiting',
            terminalId: body.terminalId,
            queueId: body.queueId,
          },
          working: floor.working,
        })
      }
      throw new Error('unexpected fetch ' + method + ' ' + href)
    },
    setTimeout: (fn, ms) => {
      const id = setTimeout(fn, ms)
      timers.add(id)
      return id
    },
    clearTimeout: (id) => {
      timers.delete(id)
      clearTimeout(id)
    },
    setInterval: () => 0,
    clearInterval: () => {},
    console,
    Date,
    JSON,
    Math,
    encodeURIComponent,
    decodeURIComponent,
    Promise,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    Map,
    Set,
    parseInt,
    isNaN,
  }
  sandbox.window = sandbox
  sandbox.window.innerWidth = 1200
  sandbox.globalThis = sandbox
  vm.createContext(sandbox)
  const source = scriptMatch[1].replace(/boot\(\)\s*$/, 'globalThis.__deskBoot = boot()')
  vm.runInContext(source, sandbox, { filename: 'index.html' })
  await sandbox.__deskBoot
  await settle()

  function by(attr, value) {
    return queryAll(doc, '[' + attr + '="' + value + '"]')
  }

  return {
    doc,
    floor,
    posts,
    by,
    text(id) {
      return document.getElementById(id).textContent
    },
    click,
    async poke(el) {
      click(el)
      await settle()
    },
    async emit(name, data) {
      FakeEventSource.latest.emit(name, data)
      await settle()
    },
    cleanup() {
      for (const id of timers) clearTimeout(id)
      timers.clear()
    },
  }
}

test('U1 U2 browsing does not retarget new work or post Work here', async () => {
  const desk = await loadDesk()
  try {
    assert.equal(desk.text('working-line'), 'New work lands on Home · Now.')
    const away = desk.by('data-id', 'away').find((el) => el.getAttribute('data-floor') === 'terminal')
    const later = () => desk.by('data-id', 'later').find((el) => el.getAttribute('data-floor') === 'queue')
    await desk.poke(away)
    await desk.poke(later())
    assert.equal(desk.text('working-line'), 'New work lands on Home · Now.')
    assert.equal(desk.text('floor-place'), 'Away · Later')
    assert.equal(desk.posts.some((body) => body.action === 'work'), false)
    assert.equal(desk.posts.length, 0)
  } finally {
    desk.cleanup()
  }
})

test('U12 Work here shows when the open queue is not the routed queue', async () => {
  const desk = await loadDesk()
  try {
    const button = desk.doc.getElementById('btn-work-here')
    assert.equal(button.classList.contains('hidden'), true)
    const away = desk.by('data-id', 'away').find((el) => el.getAttribute('data-floor') === 'terminal')
    await desk.poke(away)
    const later = desk.by('data-id', 'later').find((el) => el.getAttribute('data-floor') === 'queue')
    await desk.poke(later)
    assert.equal(button.classList.contains('hidden'), false)
    assert.equal(button.textContent.trim(), 'Work here')
  } finally {
    desk.cleanup()
  }
})

test('U7 Drop posts to the queue on screen, not the routed queue', async () => {
  const desk = await loadDesk()
  try {
    const away = desk.by('data-id', 'away').find((el) => el.getAttribute('data-floor') === 'terminal')
    await desk.poke(away)
    const later = desk.by('data-id', 'later').find((el) => el.getAttribute('data-floor') === 'queue')
    await desk.poke(later)
    await desk.poke(desk.doc.getElementById('btn-drop'))
    assert.equal(desk.posts.length, 1)
    assert.deepEqual(desk.posts[0], {
      confirm: true,
      action: 'drop',
      terminalId: 'away',
      queueId: 'later',
    })
  } finally {
    desk.cleanup()
  }
})

test('U11 the job list shows only the open queue', async () => {
  const desk = await loadDesk((floor) => {
    putJob(floor, makeCard({ cardId: 'a'.repeat(32), terminalId: 'home', queueId: 'now', actionType: 'Only now', packName: 'Desk' }))
    putJob(floor, makeCard({ cardId: 'b'.repeat(32), terminalId: 'home', queueId: 'later', actionType: 'Only later', packName: 'Desk' }))
  })
  try {
    const list = () => desk.doc.getElementById('queue-list').textContent
    assert.equal(list().includes('Only now'), true)
    assert.equal(list().includes('Only later'), false)
    const later = desk.by('data-id', 'later').find((el) => el.getAttribute('data-floor') === 'queue')
    await desk.poke(later)
    assert.equal(list().includes('Only later'), true)
    assert.equal(list().includes('Only now'), false)
  } finally {
    desk.cleanup()
  }
})

test('U3 U4 hostile pack and risk text never become elements', async () => {
  const desk = await loadDesk((floor) => {
    putJob(floor, makeCard({
      cardId: 'c'.repeat(32),
      terminalId: 'home',
      queueId: 'now',
      packName: HOSTILE,
      riskLevel: 'low',
      actionType: 'Pack row',
    }))
    putJob(floor, makeCard({
      cardId: 'd'.repeat(32),
      terminalId: 'home',
      queueId: 'now',
      packName: 'Plain desk',
      riskLevel: HOSTILE,
      actionType: 'Risk row',
      timestamp: 2,
    }))
  })
  try {
    const rows = desk.by('data-card-id', 'c'.repeat(32))
    const riskRows = desk.by('data-card-id', 'd'.repeat(32))
    assert.equal(rows.length, 1)
    assert.equal(riskRows.length, 1)
    assert.equal(queryAll(rows[0], 'img').length, 0)
    assert.equal(queryAll(riskRows[0], 'img').length, 0)
    assert.equal(rows[0].textContent.includes(HOSTILE), true)
    assert.equal(riskRows[0].textContent.includes(HOSTILE), true)
    assert.equal(queryAll(desk.doc.getElementById('queue-list'), 'img').length, 0)
  } finally {
    desk.cleanup()
  }
})

test('U13 Kill sends kill and not stop', async () => {
  const desk = await loadDesk((floor) => {
    putJob(floor, makeCard({ cardId: 'e'.repeat(32), terminalId: 'home', queueId: 'now', actionType: 'End this' }))
  })
  try {
    const row = desk.by('data-card-id', 'e'.repeat(32))[0]
    const kill = queryAll(row, 'button').find((el) => el.textContent.trim() === 'Kill')
    assert.ok(kill, 'Kill button missing')
    await desk.poke(kill)
    const kills = desk.posts.filter((body) => body.action === 'kill')
    const stops = desk.posts.filter((body) => body.action === 'stop')
    assert.equal(kills.length, 1)
    assert.equal(stops.length, 0)
    assert.equal(kills[0].jobId, 'e'.repeat(32))
    assert.equal(kills[0].confirm, true)
  } finally {
    desk.cleanup()
  }
})

function twoJobs(floor) {
  putJob(floor, makeCard({
    cardId: '1'.repeat(32),
    terminalId: 'home',
    queueId: 'now',
    actionType: 'First job',
    timestamp: 1,
  }))
  putJob(floor, makeCard({
    cardId: '2'.repeat(32),
    terminalId: 'home',
    queueId: 'now',
    actionType: 'Second job',
    timestamp: 2,
  }))
}

test('U13 U14 U17 bottom bar Kill and Stop use the selected job', async () => {
  const firstId = '1'.repeat(32)
  const secondId = '2'.repeat(32)
  const desk = await loadDesk(twoJobs)
  try {
    const opener = queryAll(desk.by('data-card-id', secondId)[0], '[data-open="1"]')[0]
    await desk.poke(opener)
    assert.equal(desk.posts.length, 0)

    await desk.poke(desk.doc.getElementById('btn-kill'))
    assert.equal(desk.posts.length, 1)
    assert.equal(desk.posts[0].action, 'kill')
    assert.notEqual(desk.posts[0].action, 'stop')
    assert.equal(desk.posts[0].jobId, secondId)
    assert.notEqual(desk.posts[0].jobId, firstId)
    assert.equal(desk.posts[0].confirm, true)

    await desk.poke(desk.doc.getElementById('btn-stop'))
    assert.equal(desk.posts.length, 2)
    assert.equal(desk.posts[1].action, 'stop')
    assert.notEqual(desk.posts[1].action, 'kill')
    assert.equal(desk.posts[1].jobId, secondId)
    assert.notEqual(desk.posts[1].jobId, firstId)
    assert.equal(desk.posts[1].confirm, true)
  } finally {
    desk.cleanup()
  }
})

test('U15 U16 every live row Stop sends stop for that row', async () => {
  const desk = await loadDesk(twoJobs)
  try {
    const ids = queryAll(desk.doc.getElementById('queue-list'), '[data-card-id]').map((row) => row.getAttribute('data-card-id'))
    assert.deepEqual(ids, ['1'.repeat(32), '2'.repeat(32)])
    for (const id of ids) {
      const row = desk.by('data-card-id', id)[0]
      const stop = queryAll(row, 'button').find((el) => el.textContent.trim() === 'Stop')
      assert.ok(stop, 'row Stop missing for ' + id)
      const before = desk.posts.length
      await desk.poke(stop)
      assert.equal(desk.posts.length, before + 1)
      const body = desk.posts[desk.posts.length - 1]
      assert.equal(body.action, 'stop')
      assert.notEqual(body.action, 'kill')
      assert.equal(body.jobId, id)
      assert.equal(body.confirm, true)
    }
  } finally {
    desk.cleanup()
  }
})

test('U19 Work here changes where new work lands', async () => {
  const desk = await loadDesk()
  try {
    const away = desk.by('data-id', 'away').find((el) => el.getAttribute('data-floor') === 'terminal')
    await desk.poke(away)
    const later = desk.by('data-id', 'later').find((el) => el.getAttribute('data-floor') === 'queue')
    await desk.poke(later)
    assert.equal(desk.text('working-line'), 'New work lands on Home · Now.')
    const button = desk.doc.getElementById('btn-work-here')
    assert.equal(button.classList.contains('hidden'), false)
    await desk.poke(button)
    assert.deepEqual(desk.posts, [{
      confirm: true,
      action: 'work',
      terminalId: 'away',
      queueId: 'later',
    }])
    assert.equal(desk.text('working-line'), 'New work lands on Away · Later.')
    assert.equal(button.classList.contains('hidden'), true)
  } finally {
    desk.cleanup()
  }
})

test('U6 simulation Stop leaves a killed job killed', async () => {
  const desk = await loadDesk()
  try {
    await desk.poke(desk.doc.getElementById('btn-sim-toggle'))
    assert.equal(desk.text('sim-label'), 'ON')
    const bridgeRow = () => queryAll(desk.doc.getElementById('queue-list'), '[data-card-id]')
      .find((el) => el.textContent.includes('Cross-chain bridge'))
    const statusSpans = () => queryAll(bridgeRow(), 'span').map((el) => el.textContent)
    assert.ok(bridgeRow())
    await desk.poke(queryAll(bridgeRow(), '[data-act="kill"]')[0])
    assert.equal(statusSpans().includes('Killed'), true)
    await desk.poke(queryAll(bridgeRow(), '[data-act="stop"]')[0])
    assert.equal(statusSpans().includes('Killed'), true)
    assert.equal(statusSpans().includes('Stopped'), false)
    assert.equal(desk.text('toast'), 'Killed. Nothing more happens on this job.')
  } finally {
    desk.cleanup()
  }
})

test('U9 live events refresh the board', async () => {
  const card = makeCard({
    cardId: 'f'.repeat(32),
    terminalId: 'home',
    queueId: 'now',
    actionType: 'Live job',
    packName: 'Desk',
  })
  const desk = await loadDesk((floor) => putJob(floor, card))
  try {
    assert.equal(desk.doc.getElementById('queue-list').textContent.includes('Waiting'), true)
    card.status = 'stopped'
    desk.floor.terminals[0].queues[0].jobs[0].card = card
    desk.floor.terminals[0].queues[0].jobs[0].status = 'stopped'
    await desk.emit('job.stopped', { type: 'job.stopped', cardId: card.cardId })
    assert.equal(desk.doc.getElementById('queue-list').textContent.includes('Stopped'), true)

    card.status = 'killed'
    desk.floor.terminals[0].queues[0].jobs[0].status = 'killed'
    await desk.emit('job.killed', { type: 'job.killed', cardId: card.cardId })
    assert.equal(desk.doc.getElementById('queue-list').textContent.includes('Killed'), true)

    desk.floor.working = { terminalId: 'away', queueId: 'later' }
    await desk.emit('floor.working', { type: 'floor.working', working: desk.floor.working })
    assert.equal(desk.text('working-line'), 'New work lands on Away · Later.')
  } finally {
    desk.cleanup()
  }
})
