---
name: aia-job-queue
description: >-
  Execute Automate It Away desk jobs on a queue with Grok Build. Use when the user
  asks to run, process, or execute jobs/cards on an AIA desk or queue, or says
  "what's next on my desk", "run the queue", or "prepare this job".
---

# AIA desk job queue (Grok)

Desk AIs that draft. Humans that decide. Draft ready. You cannot send, pay, or bind.

## Grok voice

- **One job per reply.** Show the next owner decision — not a dashboard.
- Short local English.
- Stop at Draft Ready. Ship only after explicit owner Yes (`aia_ship`).

## Loop

1. `aia_open_desk` / `aia_status` — confirm workspace.
2. `aia_list_jobs` — compact rows (default). Prefer `waitingOn: owner`.
3. `aia_execute_job` with that `id` — or `aia_run_queue` (default `limit=1`).
4. Show `{ title, draft, next, recs }`. Stop for owner Yes.
5. Only after clear owner Yes: `aia_ship`. Kill needs `confirm=true`.

## Pack

Install **`grok.aia`** (`packs/grok.json`). Runner: `plugins/grok-build-aia-pack`.

## Rails

- Never Yes / Stop / ship as the agent of record.
- Collect stays HOLD.
- Do not invent money, links, or completion states.
