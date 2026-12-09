#!/usr/bin/env node
require("./_env-guard");
/** Static + in-process checks for the hosted Grok Bot MCP connector. */
const fs = require("fs");
const os = require("os");
const path = require("path");

const root = path.join(__dirname, "..");
let failed = 0;
function fail(msg) {
  console.error("FAIL", msg);
  failed += 1;
}
function ok(msg) {
  console.log("ok ", msg);
}

const mcpJs = fs.readFileSync(path.join(root, "api/mcp.js"), "utf8");
const toolsJs = fs.readFileSync(path.join(root, "api/_mcp-tools.js"), "utf8");
const vercel = fs.readFileSync(path.join(root, "vercel.json"), "utf8");
const cursorPlugin = JSON.parse(
  fs.readFileSync(path.join(root, "plugins/automate-it-away/.cursor-plugin/plugin.json"), "utf8")
);
const grokPlugin = JSON.parse(
  fs.readFileSync(path.join(root, "plugins/automate-it-away/.grok-plugin/plugin.json"), "utf8")
);
const grokHtml = fs.readFileSync(path.join(root, "grok.html"), "utf8");
const readme = fs.readFileSync(path.join(root, "plugins/automate-it-away/README.md"), "utf8");

if (!/AIA 🤖 - Automate It Away/.test(toolsJs)) fail("tools missing connector title");
else ok("title");
if (!/"\/mcp"/.test(vercel) || !/api\/mcp/.test(vercel)) fail("vercel rewrite /mcp");
else ok("vercel");
if (cursorPlugin.mcp_endpoint !== "https://automateitaway.com/mcp") fail("cursor mcp_endpoint");
else ok("cursor endpoint");
if (grokPlugin.mcpEndpoint !== "https://automateitaway.com/mcp") fail("grok mcpEndpoint");
else ok("grok endpoint");
if (grokPlugin.displayName !== "AIA 🤖 - Automate It Away") fail("displayName");
else ok("displayName");
if (!grokHtml.includes("https://automateitaway.com/mcp") || !grokHtml.includes("AIA 🤖 - Automate It Away")) {
  fail("grok.html connector section");
} else ok("grok.html");
if (!readme.includes("https://automateitaway.com/mcp") || !readme.includes("Add a custom connector")) {
  fail("plugin README connector steps");
} else ok("readme");

const requiredTools = [
  "aia_health",
  "aia_status",
  "aia_open_desk",
  "aia_list_jobs",
  "aia_capture",
  "aia_qualify",
  "aia_ship",
  "aia_kill",
  "aia_recommend",
  "aia_execute_job",
  "aia_run_queue",
  "aia_list_rules",
  "aia_list_packs",
];
for (const t of requiredTools) {
  if (!toolsJs.includes('name: "' + t + '"')) fail("missing tool " + t);
}
if (!failed) ok("tool names");

const stdio = fs.readFileSync(path.join(root, "plugins/automate-it-away/mcp/server.mjs"), "utf8");
for (const t of requiredTools) {
  if (!stdio.includes(t)) fail("stdio missing " + t);
}
if (!failed) ok("stdio parity");

const store = path.join(os.tmpdir(), "aia-mcp-http-" + Date.now() + ".json");
process.env.AIA_STORE_PATH = store;
delete require.cache[require.resolve("../api/_lib")];
delete require.cache[require.resolve("../api/_mcp-tools")];
delete require.cache[require.resolve("../api/mcp")];

const handler = require("../api/mcp");

function mockRes() {
  return {
    headers: {},
    statusCode: 200,
    body: null,
    ended: false,
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    },
    send(b) {
      this.body = b;
      return this;
    },
    end(b) {
      this.ended = true;
      if (b != null) this.body = b;
      return this;
    },
  };
}

async function run() {
  const getRes = mockRes();
  await handler({ method: "GET", headers: {}, body: null, query: {} }, getRes);
  if (getRes.statusCode !== 200 || !getRes.body || getRes.body.connector !== "AIA 🤖 - Automate It Away") {
    fail("GET identity " + JSON.stringify(getRes.body));
  } else ok("GET identity");

  const sseGet = mockRes();
  await handler(
    { method: "GET", headers: { accept: "text/event-stream" }, body: null, query: {} },
    sseGet
  );
  if (sseGet.statusCode !== 405) fail("GET Accept event-stream must be 405, got " + sseGet.statusCode);
  else ok("GET SSE 405");

  const initRes = mockRes();
  await handler(
    {
      method: "POST",
      headers: { accept: "application/json, text/event-stream", "content-type": "application/json" },
      body: {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "check", version: "0" },
        },
      },
      query: {},
    },
    initRes
  );
  if (
    initRes.statusCode !== 200 ||
    !initRes.body ||
    !initRes.body.result ||
    initRes.body.result.serverInfo.title !== "AIA 🤖 - Automate It Away"
  ) {
    fail("initialize " + JSON.stringify(initRes.body));
  } else ok("initialize");

  const listRes = mockRes();
  await handler(
    {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
      query: {},
    },
    listRes
  );
  const tools = (listRes.body && listRes.body.result && listRes.body.result.tools) || [];
  const names = tools.map((t) => t.name);
  const hostedAllowed = requiredTools.filter((t) => t !== "aia_ship" && t !== "aia_kill");
  for (const t of hostedAllowed) {
    if (!names.includes(t)) fail("tools/list missing " + t);
  }
  if (names.includes("aia_ship") || names.includes("aia_kill")) {
    fail("hosted tools/list must omit aia_ship and aia_kill");
  }
  if (!failed) ok("tools/list (" + names.length + ", no ship/kill)");

  const noteRes = mockRes();
  await handler(
    {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
      query: {},
    },
    noteRes
  );
  if (noteRes.statusCode !== 202) fail("notification status " + noteRes.statusCode);
  else ok("notification 202");

  // Security: hosted path must not inherit process.env desk credentials.
  const toolsMod = require("../api/_mcp-tools");
  process.env.AIA_WORKSPACE = "env-desk";
  process.env.AIA_PIN = "9999";
  process.env.AIA_SESSION = "env-session-leak";
  const noEnv = toolsMod.authHeaders({}, { allowEnv: false });
  if (noEnv.workspace || noEnv.pin || noEnv.session || noEnv.headers["X-Pin"] || noEnv.headers["X-Session"]) {
    fail("hosted authHeaders leaked process.env credentials");
  } else ok("no env credential fallback");
  const withEnv = toolsMod.authHeaders({}, { allowEnv: true });
  if (withEnv.pin !== "9999" || withEnv.workspace !== "env-desk") fail("stdio allowEnv=true should read env");
  else ok("stdio allowEnv still works");

  // Security: Host / X-Forwarded-* must not steer fetch origin.
  if (toolsMod.allowedApiBase("https://evil.example") || toolsMod.allowedApiBase("http://169.254.169.254")) {
    fail("allowedApiBase accepted non-AIA host");
  } else ok("api base allowlist");
  const evilRes = mockRes();
  const prevFetch = global.fetch;
  let fetchedUrl = "";
  global.fetch = async function (url) {
    fetchedUrl = String(url);
    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({ ok: true, product: "Automate It Away" });
      },
    };
  };
  try {
    await handler(
      {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "x-forwarded-host": "evil.example",
          "x-forwarded-proto": "http",
          host: "evil.example",
        },
        body: {
          jsonrpc: "2.0",
          id: 9,
          method: "tools/call",
          params: { name: "aia_health", arguments: {} },
        },
        query: {},
      },
      evilRes
    );
  } finally {
    global.fetch = prevFetch;
    delete process.env.AIA_WORKSPACE;
    delete process.env.AIA_PIN;
    delete process.env.AIA_SESSION;
  }
  if (!/^https:\/\/automateitaway\.com\/api\/health/.test(fetchedUrl)) {
    fail("forwarded-host steered fetch: " + fetchedUrl);
  } else if (/X-Pin|env-session|9999/.test(JSON.stringify(evilRes.body))) {
    fail("env credentials appeared in tool result");
  } else ok("forwarded-host ignored");

  // Preview must not call production.
  const previewBase = toolsMod.hostedOutboundBase({
    VERCEL_ENV: "preview",
    VERCEL_URL: "automate-it-away-git-preview.vercel.app",
  });
  if (previewBase !== "https://automate-it-away-git-preview.vercel.app") {
    fail("preview outbound base " + previewBase);
  } else ok("preview uses VERCEL_URL");
  const previewPinnedLive = toolsMod.hostedOutboundBase({
    VERCEL_ENV: "preview",
    VERCEL_URL: "automate-it-away-git-preview.vercel.app",
    AIA_BASE_URL: "https://automateitaway.com",
  });
  if (previewPinnedLive !== "https://automate-it-away-git-preview.vercel.app") {
    fail("preview must ignore live AIA_BASE_URL, got " + previewPinnedLive);
  } else ok("preview ignores live AIA_BASE_URL");
  const prodBase = toolsMod.hostedOutboundBase({ VERCEL_ENV: "production" });
  if (prodBase !== "https://automateitaway.com") fail("production outbound " + prodBase);
  else ok("production uses live AIA");

  const blocked = await toolsMod.callTool(
    "aia_ship",
    { id: "job_x" },
    { hosted: true, allowEnv: false, workspace: "demo" }
  );
  if (!blocked.isError || !/blocked on the hosted/i.test(JSON.stringify(blocked))) {
    fail("hosted aia_ship must be blocked");
  } else ok("hosted ship blocked");

  const adminBlocked = await toolsMod.callTool(
    "aia_open_desk",
    { workspace: "demo", action: "invite" },
    { hosted: true, allowEnv: false, workspace: "demo", pin: "1234" }
  );
  if (!adminBlocked.isError || !/blocked on the hosted/i.test(JSON.stringify(adminBlocked))) {
    fail("hosted aia_open_desk admin action must be blocked");
  } else ok("hosted open_desk admin blocked");

  const hostedOpen = toolsMod.toolsFor({ hosted: true }).find((t) => t.name === "aia_open_desk");
  if (!hostedOpen || (hostedOpen.inputSchema.properties && hostedOpen.inputSchema.properties.action)) {
    fail("hosted tools/list aia_open_desk must omit action");
  } else ok("hosted open_desk schema omits action");

  // Hosted open_desk must POST action=login (auth "open" ignores workspace).
  {
    const prevOpenFetch = global.fetch;
    let openDeskBody = null;
    global.fetch = async (url, init) => {
      try {
        openDeskBody = JSON.parse(init && init.body ? init.body : "{}");
      } catch (e) {
        openDeskBody = null;
      }
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({ ok: true, workspace: { slug: "demo" } });
        },
      };
    };
    try {
      const opened = await toolsMod.callTool(
        "aia_open_desk",
        { workspace: "demo", pin: "1234" },
        { hosted: true, allowEnv: false, base: "https://automateitaway.com" }
      );
      if (opened.isError) fail("hosted open_desk login path errored: " + JSON.stringify(opened));
      else if (!openDeskBody || openDeskBody.action !== "login" || openDeskBody.workspace !== "demo") {
        fail("hosted open_desk must POST action=login with workspace, got " + JSON.stringify(openDeskBody));
      } else ok("hosted open_desk uses login+workspace");
    } finally {
      global.fetch = prevOpenFetch;
    }
  }

  if (failed) {
    console.error("check-aia-mcp-http: FAIL", failed);
    process.exit(1);
  }
  console.log("check-aia-mcp-http: ok");
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
