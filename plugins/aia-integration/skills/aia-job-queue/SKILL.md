---
name: aia-job-queue
description: >-
  Execute Automate It Away desk jobs on a queue with Grok Build. Use when the user
  asks to run, process, or execute jobs/cards on an AIA desk or queue.
---

# AIA desk job queue (Grok Build)

Prepare open desk jobs to **Draft Ready**. Humans Yes / Stop / Kill. Never auto-ship.

## Loop

1. `aia_open_desk` / `aia_status` — confirm workspace.
2. `aia_list_jobs` — pick the next open card (`waitingOn` / priority).
3. `aia_execute_job` with `id` (+ optional `mode`: `triage` | `draft` | `execute`).
4. Show the draft. Stop for owner Yes.
5. Only after explicit owner confirmation: `aia_ship` or `aia_kill` (`confirm=true`).

## Batch

- `aia_run_queue` with `limit` (default 5) prepares the next N jobs.
- Still stops at Draft Ready. No silent ship.

## Pack

Install / use `meta-grok-build`. Modular runner: `plugins/grok-build-aia-pack`.

## Rails

- Desk AIs draft and prepare only.
- Collect stays HOLD.
- Do not invent money waits or completion states.
