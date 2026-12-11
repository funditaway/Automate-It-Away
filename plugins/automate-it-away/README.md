# AIA 🤖 - Automate It Away — Grok Bot connector + Grok Build plugin

Official [Automate It Away](https://automateitaway.com) connector for **Grok Bot** and plugin for **Grok Build**.

One engine. Many desks. Thin packs. You only tap exceptions.

Capture → Qualify → Do the work → Get paid → Follow + audit.

Grok voice: **one job per reply.** Desk AIs draft to Draft Ready. Humans Yes / Stop / Kill. Collect stays HOLD.

## Grok Bot — add the custom connector

Catalog search will show **AIA 🤖 - Automate It Away** after the marketplace listing is live. Until then, add it as a custom MCP connector:

1. Open **Connect apps** (or [grok.com/connectors](https://grok.com/connectors)) → **Add a custom connector**.
2. **Name:** `AIA 🤖 - Automate It Away`
3. **Type:** Remote HTTPS
4. **Server URL:** `https://automateitaway.com/mcp`
5. Optional headers: `X-Workspace` = your desk slug, `X-Pin` / `X-Session` when the desk uses them (or pass the same fields as tool args).
6. Save / **Add plugin**.

Ask the Bot: *Add a custom MCP server named AIA 🤖 - Automate It Away at https://automateitaway.com/mcp*

## What this plugin ships

| Component | Path | Purpose |
|---|---|---|
| Skills | `skills/` | Desk, pack, job-queue, and API workflows for AIA |
| MCP server (stdio) | `mcp/server.mjs` + `.mcp.json` | Local MCP for Grok Build |
| Hosted MCP | `https://automateitaway.com/mcp` | Remote connector for Grok Bot |
| Manifest | `.grok-plugin/plugin.json` | Plugin metadata for Grok |
| Job pack | `../grok-build-aia-pack` + `packs/grok.json` (`grok.aia`) | Execute desk jobs to Draft Ready |

## Network endpoints

The MCP server only calls the Automate It Away HTTPS API (default base `https://automateitaway.com`):

- `GET /api/health` — engine health
- `GET /api/health?view=status` — desk/status snapshot
- `GET\|POST /api/auth` — open a desk / session
- `GET\|POST /api/jobs` — queue + capture / qualify / recommend / ship / kill
- MCP extras: `aia_execute_job`, `aia_run_queue` (prepare Draft Ready; never auto-ship)
- `GET\|POST /api/rules` — desk rules
- `GET\|POST\|DELETE /api/connections` — pipes
- Public pack JSON under `/packs/*.json`

No other hosts are contacted. The server does not read `.env`, SSH keys, or unrelated env vars, and does not send credentials anywhere except the AIA API headers below.

## Credentials

Set these in the MCP server environment (or pass them as tool arguments):

| Variable | Required | Purpose |
|---|---|---|
| `AIA_BASE_URL` | no | Override API base (default `https://automateitaway.com`) |
| `AIA_WORKSPACE` | for desk tools | Desk slug (`X-Workspace`) |
| `AIA_PIN` | when the desk uses a pin | Second-phone pin (`X-Pin`) |
| `AIA_SESSION` | optional | Session token (`X-Session`) |

## Local smoke test

```bash
AIA_WORKSPACE=demo node plugins/automate-it-away/mcp/server.mjs
# then send MCP initialize / tools/list over stdin
```

## License

MIT — see `LICENSE`.
