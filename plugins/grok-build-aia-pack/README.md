# Grok Build AIA Pack

Modular **Grok Build** integration pack for **Automate It Away (AIA)** desk job queues.

Aligned with AIA’s native Grok desk contract: short JSON `{ draft, next, recs }`, one job per reply, Draft Ready only. Humans Yes / Stop / Kill. Collect stays HOLD. Never auto-ship.

Official pack: **[`grok.aia`](../../packs/grok.json)** (`packs/grok.json`). Landing: **[/grok](../../grok.html)** — easy Pipes connection, films, live queue demo, what you can do. Meta satellite: [`packs/meta-grok-build.json`](../../packs/meta-grok-build.json).

## What it does

| Piece | Role |
|---|---|
| `deploy_grok_build_aia_pack.mjs` | Grok card runner (xAI API; dry-run without a key) |
| `executeDeskJob.mjs` | Prepare one AIA desk job (recommend + local draft) |
| `runQueueAutomation.mjs` | Batch-run open queue jobs to `needs_review` |
| `processQueueItemV2.mjs` | Local queue state machine + audit |
| `serve-queue.mjs` | Loopback desk UI + `/api/queue/*` |
| `aia-grok-build-plugin.yaml` | Hooks / automation definition for Grok Build |

## Quick start

```bash
cd plugins/grok-build-aia-pack
npm run doctor
npm run eval
npm run queue          # dry-run automation on sample jobs
npm run serve          # http://127.0.0.1:3081/grok-build-desk.html
```

Live desk (optional):

```bash
export AIA_WORKSPACE=your-desk
export XAI_API_KEY=...   # or GROK_API_KEY
AIA_GROK_BUILD_DRY_RUN=0 node ./runQueueAutomation.mjs --live
```

## Grok Build / MCP

The Automate It Away Grok plugin (`plugins/automate-it-away`) exposes:

- `aia_list_jobs` — read the desk queue
- `aia_recommend` — refresh Grok draft on a card
- `aia_execute_job` — prepare one job to Draft Ready
- `aia_run_queue` — prepare the next N open jobs

Ship / kill still require explicit owner confirmation.

## Guardrails

- Confidence below `0.85` routes to `needs_review`.
- `ready` means **Draft Ready** for human Yes — not auto-send.
- `executeDeskJob` / `aia_execute_job` never ship — ship stays on desk Yes / `aia_ship`.
- Collect stays HOLD until Yes + a real money pipe.
