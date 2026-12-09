# Gemini AIA Pack

Modular Gemini integration pack for **Automate It Away (AIA)** and **AIA Desk AI**.

Built on Google’s official **[gemini-skills](https://github.com/google-gemini/gemini-skills)** (vendored under `skills/`, Apache-2.0) plus an AIA desk-queue skill.

Desk AIs draft. Humans Yes / Stop / Kill. Collect stays HOLD. Never auto-send.

Related official desk pack: [`packs/meta-gemini.json`](../../packs/meta-gemini.json).

## What changed in 1.1

- **Interactions API** (`POST /v1beta/interactions`) replaces `generateContent` for live card runs and desk drafts in `api/_grok.js`.
- **Current models:** default `gemini-4-hydrogen`; triage/intake `gemini-3.5-flash-lite`; deep `gemini-4-neon`.
- **Skills:** `gemini-api-dev`, `gemini-api-cli`, `gemini-live-api-dev`, `gemini-omni-flash-api`, `genie-4-live-world`, plus `aia-job-queue`.
- Dry-run without `GEMINI_API_KEY` still works for CI.

## Pack Structure

| File | Purpose |
|---|---|
| `gemini-aia-pack.json` | Provider settings, card definitions, model routing |
| `GEMINI_SYSTEM_PROMPT.md` | System rules for concise copy, structured routing, safe fallbacks |
| `deploy_gemini_aia_pack.mjs` | Gemini card runner (Interactions API; dry-run without a key) |
| `skills/` | Official Gemini API skills + AIA job-queue skill |
| `queue-card-schema.json` | JSON Schema for queue item states and routing payloads |
| `.cursor/rules/gemini-aia-pack.mdc` | Coding rules for Cursor when modifying AIA cards/queues |
| `.cursor-plugin/plugin.json` | Cursor plugin manifest (skills path) |
| `aia-gemini-plugin.yaml` | Event hooks, confidence thresholds, human-approval gates |
| `eval-fixtures.json` | Test inputs and assertions across triage, drafting, workflow cards |
| `queue-ui-model.json` | Badge styles, card actions, queue display rules |
| `processQueueItem.mjs` / `processQueueItemV2.mjs` | State-machine workers (+ retry/audit in V2) |
| `run-evals.mjs` | Fixture test runner |
| `QueueItemCard.jsx` / `QueuePage.jsx` | Reference desk queue UI (React) |
| `queue-desk.css` | Dark desk styles for the reference UI |
| `gemini-aia-desk.html` / `.css` / `.js` | Standalone interactive desk (queue, SLA, bulk, audit) |
| `queueApiHandler.mjs` / `queueApiHandlerV2.mjs` | HTTP process + approve endpoints |
| `queueStore.mjs` | In-memory store for desk Live API hydration |
| `intake-followup-cards.json` | Intake + follow-up card definitions |
| `doctor.mjs` | Preflight file / schema / env check |
| `withRetry.mjs` | Retry/backoff for rate limits |
| `audit-log-schema.json` | Execution / approval audit schema |
| `intakeBatchHandler.mjs` | Webhook / batch normalizer |
| `setup-pack.sh` | Bootstrap optional deps + doctor |
| `run-batch.mjs` / `sample-batch.json` | Batch CLI + sample fixture |
| `validateState.mjs` | Queue / audit validators |
| `serve-queue.mjs` | Local HTTP server on `:3080` (API + desk static) |
| `chainCards.mjs` | Multi-card chain runner |
| `.env.example` | Env template |

## Quick Start

```bash
cd plugins/gemini-aia-pack
chmod +x setup-pack.sh
./setup-pack.sh          # optional deps + doctor
npm run smoke            # triage dry-run or live if GEMINI_API_KEY is set
npm run eval             # fixture checks (dry-run)
npm run batch            # sample batch through V2 worker
npm run serve            # local queue API + desk UI on http://127.0.0.1:3080
```

Open the standalone desk at `http://127.0.0.1:3080/gemini-aia-desk.html` (simulation by default; toggle **Live API** to hydrate from `queueStore` via `GET /api/queue/status`, and to `POST /api/queue/process` / `POST /api/queue/approve` with `{ id }`).

Set a key for live Gemini calls:

```bash
export GEMINI_API_KEY="your-api-key-here"
```

Without a key, runners use deterministic dry-run fixtures so CI stays offline-safe.

Optional SDK (for agent-authored code outside this pack):

```bash
npm install @google/genai@^3.8.0
```

## Guardrails

- Confidence below `0.85` routes to `needs_review` (never silent Yes).
- Draft and deep-workflow cards require human review before external action.
- `ready` means **Draft Ready** for human Yes — not auto-send.
- Missing context stays `null` / `needs_review` rather than guessing IDs, dates, or statuses.
- Collect stays HOLD until Yes + a real money pipe.
- New Gemini callers must use Interactions API; do not reintroduce `generateContent`.
