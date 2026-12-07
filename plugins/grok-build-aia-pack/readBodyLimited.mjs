const DEFAULT_MAX = 64 * 1024

export function readBodyLimited(req, maxBytes = DEFAULT_MAX) {
  return new Promise((resolve) => {
    const chunks = []
    let size = 0
    let aborted = false

    req.on('data', (chunk) => {
      if (aborted) return
      size += chunk.length
      if (size > maxBytes) {
        aborted = true
        resolve({ ok: false, status: 413, error: 'Request body too large' })
        try {
          req.destroy()
        } catch {
          /* ignore */
        }
        return
      }
      chunks.push(chunk)
    })

    req.on('end', () => {
      if (aborted) return
      resolve({ ok: true, body: Buffer.concat(chunks).toString('utf8') })
    })

    req.on('error', () => {
      if (aborted) return
      resolve({ ok: false, status: 400, error: 'Failed to read body' })
    })
  })
}
