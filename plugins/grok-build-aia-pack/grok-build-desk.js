/* Grok Build desk queue UI — simulation by default; Live API optional. */
(function () {
  const queueEl = document.getElementById('queue')
  const noteEl = document.getElementById('note')
  const liveBtn = document.getElementById('btn-live')
  let live = false
  let cards = []

  function badgeClass(status) {
    if (status === 'ready') return 'ready'
    if (status === 'failed') return 'failed'
    return ''
  }

  function render() {
    queueEl.innerHTML = ''
    if (!cards.length) {
      queueEl.innerHTML = '<li><div>Queue empty.</div><div class="meta">Seed sample jobs or drop from AIA.</div></li>'
      return
    }
    cards.forEach((c) => {
      const li = document.createElement('li')
      li.innerHTML =
        '<div><strong>' +
        escapeHtml(c.title || c.item_id) +
        '</strong><span class="badge ' +
        badgeClass(c.status) +
        '">' +
        escapeHtml(c.status || 'queued') +
        '</span></div>' +
        '<div class="meta">' +
        escapeHtml(c.card_id || 'grok-execute-card') +
        (c.draft_output ? ' · ' + escapeHtml(String(c.draft_output).slice(0, 120)) : '') +
        '</div>' +
        '<div class="row">' +
        '<button type="button" data-run="' +
        escapeHtml(c.item_id) +
        '">Run</button>' +
        '<button type="button" data-approve="' +
        escapeHtml(c.item_id) +
        '">Mark Draft Ready</button>' +
        '</div>'
      queueEl.appendChild(li)
    })
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
  }

  function seed() {
    cards = [
      {
        item_id: 'J-1',
        title: 'Urgent billing desk job',
        card_id: 'grok-triage-card',
        status: 'queued',
        updated_at: new Date().toISOString(),
        payload: { text: 'Urgent: billing auto-pay failed this morning' },
      },
      {
        item_id: 'J-2',
        title: 'Install follow-up',
        card_id: 'grok-followup-card',
        status: 'queued',
        updated_at: new Date().toISOString(),
        payload: { text: 'One nudge then stop' },
      },
    ]
    noteEl.textContent = 'Sample jobs seeded. Run prepares Draft Ready — ship waits on Yes.'
    render()
  }

  async function processCard(card) {
    if (!live) {
      card.status = 'processing'
      render()
      await new Promise((r) => setTimeout(r, 200))
      card.status = card.card_id === 'grok-triage-card' ? 'ready' : 'needs_review'
      card.draft_output =
        'DRAFT READY. Human Yes still required. Collect stays HOLD.'
      card.updated_at = new Date().toISOString()
      noteEl.textContent = 'Simulation ran ' + card.item_id + '. Nothing shipped.'
      render()
      return
    }
    const res = await fetch('/api/queue/process', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ item: card }),
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || 'process failed')
    const idx = cards.findIndex((c) => c.item_id === card.item_id)
    if (idx >= 0) cards[idx] = data.item
    noteEl.textContent = 'Live process complete. Draft Ready — human Yes still required.'
    render()
  }

  async function approveCard(id) {
    const card = cards.find((c) => c.item_id === id)
    if (!card) return
    if (!live) {
      card.status = 'ready'
      card.updated_at = new Date().toISOString()
      noteEl.textContent = 'Marked Draft Ready. Ship still waits on desk Yes.'
      render()
      return
    }
    const res = await fetch('/api/queue/approve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ item: card }),
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || 'approve failed')
    const idx = cards.findIndex((c) => c.item_id === id)
    if (idx >= 0) cards[idx] = data.item
    noteEl.textContent = data.note || 'Draft Ready.'
    render()
  }

  document.getElementById('btn-seed').addEventListener('click', seed)
  document.getElementById('btn-run').addEventListener('click', async () => {
    const next = cards.find((c) => c.status === 'queued' || c.status === 'failed')
    if (!next) {
      noteEl.textContent = 'No queued jobs. Seed first.'
      return
    }
    try {
      await processCard(next)
    } catch (err) {
      noteEl.textContent = err instanceof Error ? err.message : String(err)
    }
  })
  liveBtn.addEventListener('click', async () => {
    live = !live
    liveBtn.setAttribute('aria-pressed', live ? 'true' : 'false')
    liveBtn.textContent = live ? 'Live API on' : 'Live API off'
    if (live) {
      try {
        const res = await fetch('/api/queue/status')
        const data = await res.json()
        if (Array.isArray(data.items) && data.items.length) cards = data.items
        noteEl.textContent = 'Live API on. Process/approve hit local store.'
        render()
      } catch (err) {
        live = false
        liveBtn.setAttribute('aria-pressed', 'false')
        liveBtn.textContent = 'Live API off'
        noteEl.textContent = 'Live API unavailable. Staying in simulation.'
      }
    } else {
      noteEl.textContent = 'Simulation mode. Nothing ships alone.'
    }
  })

  queueEl.addEventListener('click', async (ev) => {
    const t = ev.target
    if (!(t instanceof HTMLElement)) return
    const runId = t.getAttribute('data-run')
    const approveId = t.getAttribute('data-approve')
    try {
      if (runId) {
        const card = cards.find((c) => c.item_id === runId)
        if (card) await processCard(card)
      }
      if (approveId) await approveCard(approveId)
    } catch (err) {
      noteEl.textContent = err instanceof Error ? err.message : String(err)
    }
  })

  seed()
})()
