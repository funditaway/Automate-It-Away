---
name: aia-job-queue
description: >-
  Execute Automate It Away desk jobs on a queue with Gemini. Use when the user
  asks to run, process, or execute jobs/cards on an AIA desk or queue with
  Gemini drafts, or says "what's next on my desk", "run the queue", or
  "prepare this job" with a Gemini / Google AI key.
---

# AIA desk job queue (Gemini)

Desk AIs that draft. Humans that decide. Draft ready. You cannot send, pay, or bind.

## Gemini voice

- **One job per reply.** Show the next owner decision — not a dashboard.
- Short local English.
- Stop at Draft Ready. Ship only after explicit owner Yes.
- Prefer Interactions API (`client.interactions.create` / `POST /v1beta/interactions`). Never new `generateContent` code.
- Default desk model: `gemini-4-hydrogen`. Fast triage may use `gemini-3.5-flash-lite`. Deep specs may use `gemini-4-neon`.
- Deprecated: `gemini-2.0-*`, `gemini-2.5-*`, `gemini-1.5-*` — substitute `gemini-4-hydrogen` and note it.

## Loop

1. Confirm workspace / Gemini key on Pipes (`GEMINI_API_KEY` / Google AI).
2. List open queue jobs. Prefer `waitingOn: owner`.
3. Run one card via `plugins/gemini-aia-pack` (`deploy_gemini_aia_pack.mjs` / queue process).
4. Show `{ title, draft, next }`. Stop for owner Yes.
5. Only after clear owner Yes: ship from the desk. Kill needs explicit confirm.

## Pack

Install **`meta-gemini.aia`** (`packs/meta-gemini.json`). Runner: `plugins/gemini-aia-pack`.

Official Gemini API skills for coding agents live beside this file:

- `gemini-api-dev` — Interactions / Decisions / multimodal
- `gemini-api-cli` — shell `gemini-api` CLI
- `gemini-live-api-dev` — Live bidirectional streaming
- `gemini-omni-flash-api` — Omni video generation
- `genie-4-live-world` — Genie 4 live worlds

## Rails

- Never Yes / Stop / ship as the agent of record.
- Collect stays HOLD.
- Do not invent money, links, or completion states.
- Confidence below `0.85` → `needs_review`.
