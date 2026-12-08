#!/usr/bin/env node
/**
 * Local Grok Build desk queue server.
 * Loopback only. No CORS. Simulation by default.
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { handleQueueRequest } from './queueApiHandler.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PORT = Number(process.env.PORT || 3081)
const BIND = process.env.AIA_GROK_BUILD_BIND || '127.0.0.1'

const STATIC = new Set([
  'grok-build-desk.html',
  'grok-build-desk.css',
  'grok-build-desk.js',
  'queue-ui-model.json',
  'grok-build-aia-pack.json',
])

function contentType(file) {
  if (file.endsWith('.html')) return 'text/html; charset=utf-8'
  if (file.endsWith('.css')) return 'text/css; charset=utf-8'
  if (file.endsWith('.js')) return 'text/javascript; charset=utf-8'
  if (file.endsWith('.json')) return 'application/json; charset=utf-8'
  return 'application/octet-stream'
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1')
  const pathname = url.pathname

  if (pathname.startsWith('/api/')) {
    return handleQueueRequest(req, res)
  }

  let file = pathname === '/' ? 'grok-build-desk.html' : pathname.replace(/^\//, '')
  if (!STATIC.has(file)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Not found')
    return
  }
  const full = path.join(__dirname, file)
  if (!full.startsWith(__dirname) || !fs.existsSync(full)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Not found')
    return
  }
  res.writeHead(200, { 'Content-Type': contentType(file), 'Cache-Control': 'no-store' })
  fs.createReadStream(full).pipe(res)
})

if (BIND !== '127.0.0.1' && BIND !== 'localhost') {
  console.error('Refusing non-loopback bind: ' + BIND)
  process.exit(1)
}

server.listen(PORT, BIND, () => {
  console.log('Grok Build desk queue on http://' + BIND + ':' + PORT + '/grok-build-desk.html')
})
