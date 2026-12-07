/**
 * Thin AIA HTTPS client for Grok Build job automation.
 * Proxies only to AIA_BASE_URL (default https://automateitaway.com).
 */
const DEFAULT_BASE = 'https://automateitaway.com'

function clean(v) {
  const s = String(v == null ? '' : v).trim()
  if (!s || /^\$\{[A-Z0-9_]+\}$/.test(s)) return ''
  return s
}

export function baseUrl() {
  return (clean(process.env.AIA_BASE_URL) || DEFAULT_BASE).replace(/\/+$/, '')
}

function authHeaders(extra = {}) {
  const headers = { Accept: 'application/json', 'Content-Type': 'application/json' }
  const workspace = clean(extra.workspace) || clean(process.env.AIA_WORKSPACE)
  const pin = clean(extra.pin) || clean(process.env.AIA_PIN)
  const session = clean(extra.session) || clean(process.env.AIA_SESSION)
  if (workspace) headers['X-Workspace'] = workspace
  if (pin) headers['X-Pin'] = pin
  if (session) headers['X-Session'] = session
  return { headers, workspace }
}

export async function aia(method, pathName, { workspace, pin, session, body, query } = {}) {
  const { headers } = authHeaders({ workspace, pin, session })
  const url = new URL(baseUrl() + pathName)
  if (query && typeof query === 'object') {
    for (const [k, v] of Object.entries(query)) {
      if (v != null && v !== '') url.searchParams.set(k, String(v))
    }
  }
  const init = { method, headers }
  if (body != null && method !== 'GET' && method !== 'HEAD') {
    init.body = JSON.stringify(body)
  }
  const res = await fetch(url, init)
  const text = await res.text()
  let data
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = { raw: text.slice(0, 2000) }
  }
  if (!res.ok) {
    const err = new Error((data && (data.error || data.message)) || 'HTTP ' + res.status)
    err.status = res.status
    err.data = data
    throw err
  }
  return data
}

export function listOpenJobs(payload) {
  const jobs = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.jobs)
      ? payload.jobs
      : Array.isArray(payload?.queue)
        ? payload.queue
        : []
  return jobs.filter((j) => j && j.status !== 'shipped' && j.status !== 'killed')
}
