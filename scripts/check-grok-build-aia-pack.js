#!/usr/bin/env node
require("./_env-guard");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.join(__dirname, "..");
const packDir = path.join(root, "plugins", "grok-build-aia-pack");
let failed = 0;
function fail(m) { failed += 1; console.error("FAIL " + m); }
function pass(m) { console.log("ok   " + m); }

if (!fs.existsSync(packDir)) {
  fail("missing plugins/grok-build-aia-pack");
  process.exit(1);
}
pass("pack directory");

const required = [
  "grok-build-aia-pack.json",
  "GROK_BUILD_SYSTEM_PROMPT.md",
  "deploy_grok_build_aia_pack.mjs",
  "queue-card-schema.json",
  ".cursor/rules/grok-build-aia-pack.mdc",
  "aia-grok-build-plugin.yaml",
  "eval-fixtures.json",
  "queue-ui-model.json",
  "processQueueItem.mjs",
  "processQueueItemV2.mjs",
  "run-evals.mjs",
  "executeDeskJob.mjs",
  "runQueueAutomation.mjs",
  "aiaClient.mjs",
  "doctor.mjs",
  "withRetry.mjs",
  "audit-log-schema.json",
  "validateState.mjs",
  "loadPluginConfig.mjs",
  "queueApiHandler.mjs",
  "serve-queue.mjs",
  "queueStore.mjs",
  "readBodyLimited.mjs",
  "grok-build-desk.html",
  "grok-build-desk.css",
  "grok-build-desk.js",
  "package.json",
  ".env.example",
  "README.md",
  "skills/aia-job-queue/SKILL.md"
];

required.forEach(function (name) {
  if (!fs.existsSync(path.join(packDir, name))) fail("missing " + name);
  else pass(name);
});

const repoRule = path.join(root, ".cursor", "rules", "grok-build-aia-pack.mdc");
if (!fs.existsSync(repoRule)) fail("missing repo .cursor/rules/grok-build-aia-pack.mdc");
else pass("repo cursor rule");

const schema = JSON.parse(fs.readFileSync(path.join(packDir, "queue-card-schema.json"), "utf8"));
if (schema.title !== "AIAQueueItemState") fail("schema title");
else pass("schema title");
if (!schema.properties || !schema.properties.status || !schema.properties.status.enum) fail("schema status enum");
else pass("schema status enum");

const manifest = JSON.parse(fs.readFileSync(path.join(packDir, "grok-build-aia-pack.json"), "utf8"));
if (manifest.id !== "grok-build-aia-pack") fail("manifest id");
else pass("manifest id");
if (manifest.aia !== "grok.aia" || manifest.aia_pack !== "grok") fail("manifest must bind grok.aia");
else pass("manifest grok.aia");
if (!/HOLD|draft|Yes/i.test(JSON.stringify(manifest.rails || []))) fail("manifest rails");
else pass("manifest rails");

const ui = JSON.parse(fs.readFileSync(path.join(packDir, "queue-ui-model.json"), "utf8"));
if (/Ready to Send/i.test(JSON.stringify(ui))) fail("UI must not say Ready to Send");
else pass("UI Draft Ready voice");

const serveSrc = fs.readFileSync(path.join(packDir, "serve-queue.mjs"), "utf8");
if (!/127\.0\.0\.1/.test(serveSrc) || /listen\(\s*port\s*\)/.test(serveSrc.replace(/\s+/g, " "))) {
  fail("serve-queue.mjs must bind 127.0.0.1 (not all interfaces)");
} else pass("serve-queue loopback bind");
if (!/\/api\/queue\/status/.test(fs.readFileSync(path.join(packDir, "queueApiHandler.mjs"), "utf8"))) {
  fail("queue API missing /api/queue/status");
} else pass("queue status route");
if (/Access-Control-Allow-Origin/.test(serveSrc)) {
  fail("serve-queue must not set CORS");
} else pass("serve-queue no CORS");

const deskJs = fs.readFileSync(path.join(packDir, "grok-build-desk.js"), "utf8");
if (/AUTO_APPROVED_AND_COMPLETED|auto-ship/i.test(deskJs)) fail("desk must not auto-approve completions");
else pass("desk HITL voice");
if (!/\/api\/queue\/process/.test(deskJs) || !/\/api\/queue\/approve/.test(deskJs)) {
  fail("desk must wire process/approve Live API routes");
} else pass("desk Live API routes");

const execSrc = fs.readFileSync(path.join(packDir, "executeDeskJob.mjs"), "utf8");
if (/action:\s*['\"]ship['\"]|confirmShip|ownerConfirm/.test(execSrc)) {
  fail("executeDeskJob must never ship (no confirmShip / action ship)");
} else pass("executeDeskJob prepare-only (no ship)");
if (!/Never ships|never ship|aia_ship/i.test(execSrc)) {
  fail("executeDeskJob must document prepare-only / aia_ship rail");
} else pass("executeDeskJob ship rails");

const mcpSrc = fs.readFileSync(path.join(root, "plugins", "automate-it-away", "mcp", "server.mjs"), "utf8");
const execToolBlock = mcpSrc.slice(mcpSrc.indexOf('name: "aia_execute_job"'), mcpSrc.indexOf('name: "aia_run_queue"'));
if (/action:\s*"ship"|confirmShip|ownerConfirm/.test(execToolBlock)) {
  fail("aia_execute_job must never ship from tool args");
} else pass("MCP aia_execute_job prepare-only");

const worker = path.join(root, "workers", "aia-grok-build-worker.js");
if (!fs.existsSync(worker)) fail("missing workers/aia-grok-build-worker.js");
else pass("grok build worker");

function run(script) {
  const r = spawnSync(process.execPath, [script], {
    cwd: packDir,
    env: Object.assign({}, process.env, { AIA_GROK_BUILD_DRY_RUN: "1" }),
    encoding: "utf8"
  });
  if (r.status !== 0) {
    fail(script + " exit " + r.status + "\n" + (r.stdout || "") + (r.stderr || ""));
  } else pass(script);
}

run("doctor.mjs");
run("run-evals.mjs");
run("runQueueAutomation.mjs");

if (failed) {
  console.error(failed + " failure(s)");
  process.exit(1);
}
console.log("check-grok-build-aia-pack: ok");
