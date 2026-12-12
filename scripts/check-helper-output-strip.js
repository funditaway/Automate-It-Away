#!/usr/bin/env node
require("./_env-guard");
// Helper, employee, and every other non-owner seat get job output stripped
// from the response copy. Desk owners still get it. The stored card is not
// written. Stop and Kill stay as they are, and a killed card stays killed.
// Fields removed: output, outputs, result, results, at the top of a job and
// nested inside it (custom, thread, nextJob), including past 24 levels.
// A talk line's own output string stays only as a direct element of the
// job's thread or replies. The same shape inside custom is removed.
// Usage: node scripts/check-helper-output-strip.js
//        node scripts/check-helper-output-strip.js --mutants
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.join(__dirname, "..");
const MUTANTS_MODE = process.argv.indexOf("--mutants") >= 0;
const MARK = "OWNEROUT";

const MUTANTS = [
  ["seated person sees output", "api/_job-mask.js",
    "  return !!(person && isOwner(person));",
    "  return !!person;"],
  ["stranger sees output", "api/_job-mask.js",
    "  return !!(person && isOwner(person));",
    "  return !person || isOwner(person);"],
  ["employee and unknown role see output", "api/_job-mask.js",
    "  return !!(person && isOwner(person));",
    "  return !!(person && (isOwner(person) || (String(person.role || \"\") !== \"helper\" && String(person.kind || \"\") !== \"helper\")));"],
  ["owner loses output", "api/_job-mask.js",
    "  return !!(person && isOwner(person));",
    "  return false;"],
  ["nested output stays", "api/_job-mask.js",
    "      next = stripJobOutput(v, d + 1, false);",
    "      next = v;"],
  ["thread output stays", "api/_job-mask.js",
    "    if (OUTPUT_KEYS[k] && !talkOutputSlot(node, k, slot)) {\n      delete own()[k];",
    "    if (k === \"thread\" || k === \"replies\") return;\n    if (OUTPUT_KEYS[k] && !talkOutputSlot(node, k, slot)) {\n      delete own()[k];"],
  ["strip writes the stored card", "api/_job-mask.js",
    "    if (out === node) out = Object.assign({}, node);\n    return out;\n  }\n  Object.keys(node).forEach(function (k) {\n    if (OUTPUT_KEYS[k] && !talkOutputSlot(node, k, slot)) {",
    "    if (out === node) out = node;\n    return out;\n  }\n  Object.keys(node).forEach(function (k) {\n    if (OUTPUT_KEYS[k] && !talkOutputSlot(node, k, slot)) {"],
  ["outputs key stays", "api/_job-mask.js",
    "const OUTPUT_KEYS = { output: 1, outputs: 1, result: 1, results: 1 };",
    "const OUTPUT_KEYS = { output: 1, result: 1, results: 1 };"],
  ["result key stays", "api/_job-mask.js",
    "const OUTPUT_KEYS = { output: 1, outputs: 1, result: 1, results: 1 };",
    "const OUTPUT_KEYS = { output: 1, outputs: 1, results: 1 };"],
  ["every output key stays", "api/_job-mask.js",
    "  if (key !== \"output\") return false;",
    "  if (key === \"output\") return true;"],
  ["action response skips the strip", "api/_job-mask.js",
    "  if (!seatSeesJobOutput(person)) body = stripJobsOutput(body);\n",
    ""],
  ["queue read skips the strip", "api/jobs.js",
    "  if (!jobMask.seatSeesJobOutput(person)) out = jobMask.stripJobOutput(out);\n",
    ""],
  ["hook echo skips the strip", "api/hook.js",
    "    if (!jobMask.seatSeesJobOutput(caller && caller.person)) job = jobMask.stripJobOutput(job);\n",
    ""],
  ["intake echo skips the strip", "api/intake.js",
    "    const out = jobMask.seatSeesJobOutput(person) ? body : jobMask.stripJobsOutput(body);",
    "    const out = body;"],
  ["nextJob keeps output", "api/_job-mask.js",
    "  const one = [\"job\", \"nextJob\"];",
    "  const one = [\"job\"];"],
  ["killed card is un-killed", "api/jobs.js",
    "      job.status = \"killed\";",
    "      job.status = \"killed\";\n      job.status = \"waiting\";"],
  ["family sees output", "api/_job-mask.js",
    "  return !!(person && isOwner(person));",
    "  return !!(person && (isOwner(person) || String(person.role || person.kind || \"\").toLowerCase() === \"family\"));"],
  ["friend sees output", "api/_job-mask.js",
    "  return !!(person && isOwner(person));",
    "  return !!(person && (isOwner(person) || String(person.role || person.kind || \"\").toLowerCase() === \"friend\"));"],
  ["empty role sees output", "api/_job-mask.js",
    "  return !!(person && isOwner(person));",
    "  return !!(person && (isOwner(person) || String(person.role || \"\") === \"\"));"],
  ["kind owner is ignored", "api/_job-mask.js",
    "  return !!(person && isOwner(person));",
    "  return !!(person && String(person.role || \"\").toLowerCase() === \"owner\");"],
  ["custom talk shape keeps output", "api/_job-mask.js",
    "  if (slot !== true) return false;\n",
    ""],
  ["deep output stays after three levels", "api/_job-mask.js",
    "  if (d > 24) return undefined;",
    "  if (d > 3) return node;"],
  ["output past the depth limit stays", "api/_job-mask.js",
    "  if (d > 24) return undefined;",
    "  if (d > 24) return node;"],
  ["queue uses the first desk for every card", "api/jobs.js",
    "      jobs.push(tagQueueJob(presentJob(j, found.person), slug));",
    "      jobs.push(tagQueueJob(presentJob(j, rows[0].person), slug));"],
  ["custom thread rows keep output", "api/_job-mask.js",
    "    if (d === 0 && (k === \"thread\" || k === \"replies\") && Array.isArray(v)) {",
    "    if ((k === \"thread\" || k === \"replies\") && Array.isArray(v)) {"],
  ["talk row children keep output", "api/_job-mask.js",
    "    } else {\n      next = stripJobOutput(v, d + 1, false);\n    }",
    "    } else if (slot === true && (k === \"thread\" || k === \"replies\") && Array.isArray(v)) {\n      let changed = false;\n      const list = [];\n      v.forEach(function (item) {\n        const row = stripJobOutput(item, d + 1, true);\n        if (row === undefined) { changed = true; return; }\n        if (row !== item) changed = true;\n        list.push(row);\n      });\n      next = changed ? list : v;\n    } else {\n      next = stripJobOutput(v, d + 1, slot);\n    }"],
  ["nested thread array keeps output", "api/_job-mask.js",
    "      const next = stripJobOutput(item, d + 1, false);",
    "      const next = stripJobOutput(item, d + 1, slot);"]
];

function runMutants() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aia-outstrip-mut-"));
  const dir = path.join(tmp, "repo");
  const home = path.join(tmp, "home");
  fs.mkdirSync(home);
  fs.cpSync(root, dir, {
    recursive: true,
    filter: function (src) { return !/[\\/](\.git|node_modules)$/.test(src); }
  });
  const orig = {};
  function textOf(rel) {
    if (!Object.prototype.hasOwnProperty.call(orig, rel)) orig[rel] = fs.readFileSync(path.join(dir, rel), "utf8");
    return orig[rel];
  }
  function run() {
    const p = spawnSync(process.execPath, ["scripts/check-helper-output-strip.js"], {
      cwd: dir,
      env: { PATH: process.env.PATH || "/usr/bin:/bin", HOME: home, TMPDIR: os.tmpdir() },
      encoding: "utf8",
      timeout: 180000
    });
    const out = (p.stdout || "") + (p.stderr || "");
    const first = (out.split("\n").find(function (line) { return line.indexOf("FAIL") === 0; }) || (p.error ? String(p.error.message) : "")).slice(0, 220);
    return { code: p.status == null ? 1 : p.status, first: first };
  }
  let bad = 0;
  let caught = 0;
  try {
    const base = run();
    console.log("UNMUTATED | " + (base.code === 0 ? "PASS" : "FAIL " + base.first));
    if (base.code !== 0) bad += 1;
    MUTANTS.forEach(function (row) {
      const desc = row[0];
      const rel = row[1];
      const find = row[2];
      const repl = row[3];
      const start = textOf(rel);
      if (start.indexOf(find) < 0) {
        bad += 1;
        console.log("NOOP | " + desc + " | text not found");
        return;
      }
      const next = start.replace(find, repl);
      if (next === start) {
        bad += 1;
        console.log("NOOP | " + desc + " | changed nothing");
        return;
      }
      fs.writeFileSync(path.join(dir, rel), next);
      const result = run();
      fs.writeFileSync(path.join(dir, rel), start);
      if (result.code !== 0) {
        caught += 1;
        console.log("CAUGHT | " + desc + " | " + result.first);
      } else {
        bad += 1;
        console.log("SURVIVED | " + desc);
      }
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log("SCORE " + caught + "/" + MUTANTS.length + " caught");
  process.exit(bad || caught !== MUTANTS.length ? 1 : 0);
}

if (MUTANTS_MODE) {
  runMutants();
} else {
  const store = path.join(os.tmpdir(), "aia-helper-output-strip-" + Date.now() + "-" + process.pid + ".json");
  process.env.AIA_STORE_PATH = store;
  delete global.__aia;
  delete global.__aiaHydrate;
  delete process.env.XAI_API_KEY;
  delete process.env.GROK_API_KEY;
  delete process.env.AIA_GROK_KEY;
  delete process.env.VERCEL_ENV;

  const ID = "job_outstrip";
  const BITS = [
    MARK + " top",
    MARK + " list",
    MARK + " result",
    MARK + " results",
    MARK + " custom",
    MARK + " nest",
    MARK + " cout",
    MARK + " threadresult",
    MARK + " threadoutputs",
    MARK + " threadnested",
    MARK + " threadobject",
    MARK + " replyresult",
    MARK + " steps",
    MARK + " agent",
    MARK + " run",
    MARK + " six",
    MARK + " twentyseven",
    MARK + " customthread",
    MARK + " customreplies",
    MARK + " rowextra",
    MARK + " rowthread",
    MARK + " nestedarray"
  ];

  let failed = 0;
  let passed = 0;
  function fail(msg) { failed += 1; console.error("FAIL " + msg); }
  function ok(cond, msg) {
    if (cond) { passed += 1; console.log("ok  " + msg); }
    else fail(msg);
  }
  function mockRes() {
    return {
      headers: {}, statusCode: 200, body: null,
      setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
      status(c) { this.statusCode = c; return this; },
      json(b) { this.body = b; return this; },
      send(b) { this.body = b; return this; },
      end(b) { if (b !== undefined && this.body == null) this.body = b; return this; }
    };
  }
  async function call(handler, method, headers, body, query) {
    const res = mockRes();
    await handler({
      method: method,
      headers: headers || {},
      body: body == null ? {} : body,
      query: query || {},
      url: "/api/jobs"
    }, res);
    return res;
  }
  function textOf(body) { return JSON.stringify(body == null ? "" : body); }
  function leaked(body) { return textOf(body).indexOf(MARK) >= 0; }
  function missingBits(body) {
    const t = textOf(body);
    return BITS.filter(function (bit) { return t.indexOf(bit) < 0; });
  }
  function jobOf(lib) {
    return (lib.mem.jobs || []).find(function (j) { return j && j.id === ID; }) || null;
  }
  function cardOf(body) {
    const rows = [];
    if (body && body.job && typeof body.job === "object") rows.push(body.job);
    ["jobs", "cap"].forEach(function (key) {
      if (body && Array.isArray(body[key])) body[key].forEach(function (row) { rows.push(row); });
    });
    return rows.find(function (j) { return j && j.id === ID; }) || null;
  }
  function gone(card, msg) {
    if (!card) { fail(msg + " (no card)"); return; }
    ok(!Object.prototype.hasOwnProperty.call(card, "output"), msg + " drops output");
    ok(!Object.prototype.hasOwnProperty.call(card, "outputs"), msg + " drops outputs");
    ok(!Object.prototype.hasOwnProperty.call(card, "result"), msg + " drops result");
    ok(!Object.prototype.hasOwnProperty.call(card, "results"), msg + " drops results");
    ok(!card.custom || !Object.prototype.hasOwnProperty.call(card.custom, "output"), msg + " drops custom.output");
    ok(!card.custom || !card.custom.nest || !Object.prototype.hasOwnProperty.call(card.custom.nest, "result"), msg + " drops nested result");
    ok(!card.custom || !card.custom.nest || !Object.prototype.hasOwnProperty.call(card.custom.nest, "outputs"), msg + " drops nested outputs");
    const talk = (card.thread || []).find(function (row) { return row && row.text === "Rec line"; });
    ok(!!talk && talk.output === "Rec line slot", msg + " keeps the talk output string");
    ok(!!talk && !Object.prototype.hasOwnProperty.call(talk, "result"), msg + " drops thread result");
    ok(!!talk && !Object.prototype.hasOwnProperty.call(talk, "outputs"), msg + " drops thread outputs");
    ok(!talk || !talk.payload || !Object.prototype.hasOwnProperty.call(talk.payload, "output"), msg + " drops nested thread output");
    const bare = (card.thread || []).find(function (row) { return row && row.kind === "note" && row.text === "Bare object"; });
    ok(!!bare && !Object.prototype.hasOwnProperty.call(bare, "output"), msg + " drops a thread output object");
    const reply = (card.replies || [])[0];
    ok(!!reply && reply.output === "Reply slot" && !Object.prototype.hasOwnProperty.call(reply, "result"), msg + " keeps the reply slot and drops reply result");
    ok(card.draft === "Card draft stays" && card.followNote === "Picked up at the shop", msg + " still has the card draft and the done note");
    ok(card.agentDraft && card.agentDraft.text === "Desk draft stays", msg + " still has the desk draft");
    ok(card.title === "Porch list", msg + " still has the title");
  }

  async function main() {
    const jobsSrc = fs.readFileSync(path.join(root, "api/jobs.js"), "utf8");
    const hookSrc = fs.readFileSync(path.join(root, "api/hook.js"), "utf8");
    const intakeSrc = fs.readFileSync(path.join(root, "api/intake.js"), "utf8");
    const maskSrc = fs.readFileSync(path.join(root, "api/_job-mask.js"), "utf8");
    const pkg = fs.readFileSync(path.join(root, "package.json"), "utf8");
    const testLine = JSON.parse(pkg).scripts.test || "";
    ok(testLine.indexOf("node scripts/check-helper-output-strip.js && node scripts/check-helper-output-strip.js --mutants") >= 0, "package.json runs this check and its mutants");
    ok(/node scripts\/check-header-cls-early\.js$/.test(testLine.trim()), "package.json keeps the same ending");
    ok(jobsSrc.indexOf("return jobMask.maskFaces(out, person, people);") >= 0, "queue face return stays in place");
    ok(jobsSrc.indexOf("return sendJson(jobMask.maskFaces(jobMask.maskJobsResponse(body, person, shop && shop.people), viewer ? viewer.person : null, people));") >= 0, "jobs JSON face return stays in place");
    ok(hookSrc.indexOf("job = jobMask.maskFaces(job, seat.person, (seat.workspace && seat.workspace.people) || []);") >= 0, "hook face mask stays in place");
    ok(jobsSrc.indexOf("Collect is on HOLD") >= 0, "Collect stays on HOLD");
    ok(maskSrc.indexOf("seatSeesJobOutput") >= 0 && intakeSrc.indexOf("stripJobsOutput") >= 0, "intake and the mask both strip");
    const outputUi = fs.readFileSync(path.join(root, "job-output.js"), "utf8");
    ok(outputUi.indexOf('var LABEL = "Output";') >= 0, "Output label is unchanged");

    const jobMask = require(path.join(root, "api/_job-mask"));
    ok(jobMask.seatSeesJobOutput({ role: "owner" }) === true, "a desk owner sees job output");
    ok(jobMask.seatSeesJobOutput({ role: "owner", kind: "human" }) === true, "an owner kind sees job output");
    ok(jobMask.seatSeesJobOutput({ role: "helper", kind: "helper" }) === false, "a helper does not see job output");
    ok(jobMask.seatSeesJobOutput({ role: "employee", kind: "employee" }) === false, "an employee does not see job output");
    ok(jobMask.seatSeesJobOutput({ role: "vendor", kind: "vendor" }) === false, "an unknown role does not see job output");
    ok(jobMask.seatSeesJobOutput({ role: "agent", deskAi: true }) === false, "a desk AI does not see job output");
    ok(jobMask.seatSeesJobOutput(null) === false && jobMask.seatSeesJobOutput(undefined) === false, "no seat does not see job output");
    ok(jobMask.seatSeesJobOutput({ role: "family", kind: "family" }) === false, "family does not see job output");
    ok(jobMask.seatSeesJobOutput({ role: "friend", kind: "friend" }) === false, "friend does not see job output");
    ok(jobMask.seatSeesJobOutput({ role: "", kind: "" }) === false, "an empty role does not see job output");
    ok(jobMask.seatSeesJobOutput({ role: "helper", kind: "owner" }) === true, "kind owner sees job output");

    function bury(levels, leaf) {
      let node = leaf;
      for (let i = 0; i < levels; i++) node = { n: node };
      return node;
    }
    const raw = {
      id: "job_direct", title: "Direct", workspace: "desk", status: "killed",
      output: MARK + " direct",
      outputs: [MARK + " directlist"],
      result: MARK + " directresult",
      results: [MARK + " directresults"],
      draft: "Card draft stays",
      custom: {
        output: MARK + " directcustom",
        nest: { result: MARK + " directnest", outputs: [MARK + " directcout"] },
        agent: { actorKind: "tool", output: MARK + " directagent" },
        steps: [{ kind: "note", input: "x", text: "y", output: MARK + " directsteps" }],
        run: { actorKind: "tool", output: MARK + " directrun" },
        thread: [{ actorKind: "tool", output: MARK + " directcustomthread" }],
        replies: [{ kind: "note", input: "a", text: "b", output: MARK + " directcustomreplies" }],
        deep6: bury(5, { output: MARK + " directsix", label: "deep6label" }),
        deep27: bury(26, { output: MARK + " direct27", label: "deep27label" })
      },
      thread: [{
        actorKind: "ai", input: "", text: "hi", kind: "rec", output: "keep slot",
        result: MARK + " directthread", outputs: [MARK + " directthreadlist"],
        payload: { output: MARK + " directpayload" },
        extra: { actorKind: "tool", output: MARK + " directrowextra" },
        thread: [{ actorKind: "tool", output: MARK + " directrowthread" }]
      }, { kind: "note", text: "Bare", output: { summary: MARK + " directobject" } },
      [{ actorKind: "tool", output: MARK + " directnestedarray" }]]
    };
    const stripped = jobMask.stripJobOutput(raw);
    ok(raw.output === MARK + " direct" && raw.custom.output === MARK + " directcustom" && raw.thread[0].result === MARK + " directthread", "strip does not write the stored card");
    ok(stripped.status === "killed" && raw.status === "killed", "strip does not un-kill");
    ok(!Object.prototype.hasOwnProperty.call(stripped, "output") && !Object.prototype.hasOwnProperty.call(stripped, "outputs") && !Object.prototype.hasOwnProperty.call(stripped, "result") && !Object.prototype.hasOwnProperty.call(stripped, "results"), "strip drops top-level output and result fields");
    ok(stripped.draft === "Card draft stays", "strip leaves the card draft");
    ok(!stripped.custom.output && !stripped.custom.nest.result && !stripped.custom.nest.outputs, "strip drops nested custom output");
    ok(!stripped.custom.agent.output && !stripped.custom.steps[0].output && !stripped.custom.run.output, "strip drops a talk-shaped output inside custom");
    ok(textOf(stripped.custom.deep6).indexOf(MARK) < 0 && textOf(stripped.custom.deep6).indexOf("deep6label") >= 0, "strip drops output six levels down and keeps the field beside it");
    ok(textOf(stripped.custom.deep27).indexOf(MARK) < 0 && textOf(stripped.custom.deep27).indexOf("deep27label") < 0, "strip drops the branch past the depth limit");
    ok(raw.custom.agent.output === MARK + " directagent" && textOf(raw.custom.deep27).indexOf("deep27label") >= 0, "deep strip does not write the stored card");
    ok(!stripped.custom.thread[0].output && !stripped.custom.replies[0].output, "strip drops output on custom.thread and custom.replies");
    ok(!stripped.thread[0].extra.output && !stripped.thread[0].thread[0].output, "strip drops output nested inside a talk row");
    ok(!stripped.thread[2][0].output, "strip drops output in a nested array inside thread");
    ok(raw.custom.thread[0].output === MARK + " directcustomthread" && raw.thread[0].extra.output === MARK + " directrowextra" && raw.thread[2][0].output === MARK + " directnestedarray", "nested talk shapes are not written off the stored card");
    ok(stripped.thread[0].output === "keep slot" && !Object.prototype.hasOwnProperty.call(stripped.thread[0], "result") && !stripped.thread[0].payload.output, "strip drops nested thread output and keeps the talk slot");
    ok(!Object.prototype.hasOwnProperty.call(stripped.thread[1], "output"), "strip drops a thread output object");
    const wrapped = jobMask.stripJobsOutput({
      ok: true,
      job: { id: "job_j", title: "J", output: MARK + " job", result: MARK + " jobresult" },
      nextJob: { id: "job_n", title: "N", output: MARK + " next", outputs: [MARK + " nextlist"], result: MARK + " nextresult", results: [MARK + " nextresults"] },
      cap: [{ id: "job_c", title: "C", output: MARK + " cap" }]
    });
    ok(textOf(wrapped).indexOf(MARK) < 0, "list, single job, cap, and nextJob are stripped together");
    ok(wrapped.ok === true, "the response envelope stays");

    const auth = require(path.join(root, "api/auth"));
    const jobs = require(path.join(root, "api/jobs"));
    const hook = require(path.join(root, "api/hook"));
    const intake = require(path.join(root, "api/intake"));
    const lib = require(path.join(root, "api/_lib"));
    await lib.ready();

    const slug = "outstrip-desk";
    const pin = "1111";
    const opened = await call(auth, "POST", { "x-workspace": slug }, {
      action: "open", slug: slug, biz: "Output Strip Shop", name: "Ann", pin: pin
    });
    ok(opened.statusCode === 201 && opened.body && opened.body.session, "opened a desk (" + opened.statusCode + ")");
    if (!opened.body || !opened.body.session) {
      console.error("check-helper-output-strip: " + failed + " failed, " + passed + " passed");
      process.exit(1);
    }
    const openTok = opened.body.session.token;
    const pw = await call(auth, "POST", { "x-workspace": slug, "x-session": openTok }, {
      action: "password", password: "ann-pass-outstrip-1234", email: "ann@outstrip.test"
    });
    ok(pw.statusCode === 200, "owner password is set (" + pw.statusCode + ")");
    const login = await call(auth, "POST", {}, {
      action: "login", email: "ann@outstrip.test", password: "ann-pass-outstrip-1234", workspace: slug
    });
    ok(login.statusCode === 200 && login.body && login.body.session, "owner password session (" + login.statusCode + ")");
    const ownerTok = login.body && login.body.session && login.body.session.token;

    const shop = (lib.mem.workspaces || []).find(function (w) { return w && w.slug === slug; });
    ok(!!shop, "desk row is stored");
    if (!shop) {
      console.error("check-helper-output-strip: " + failed + " failed, " + passed + " passed");
      process.exit(1);
    }
    const now = new Date().toISOString();
    function seat(id, name, role, kind, code, extra) {
      return Object.assign({
        id: id, name: name, role: role, kind: kind, status: "approved",
        pin: lib.hashPin(code), createdAt: now
      }, extra || {});
    }
    shop.people.push(seat("p_sam", "Sam", "helper", "helper", "2222"));
    shop.people.push(seat("p_ed", "Ed", "employee", "employee", "3333"));
    shop.people.push(seat("p_ven", "Ven", "vendor", "vendor", "4444"));
    shop.people.push(seat("p_bot", "Doer", "agent", "agent", "5555", { deskAi: true }));
    shop.people.push(seat("p_fay", "Fay", "family", "family", "6661"));
    shop.people.push(seat("p_gia", "Gia", "friend", "friend", "6662"));
    shop.people.push(seat("p_empty", "Empty", "", "", "6663"));
    shop.people.push(seat("p_kind_owner", "Kai", "helper", "owner", "6664"));
    const helperAcc = {
      id: "acct_outstrip_sam", name: "Sam", ownerName: "Sam", email: "sam@outstrip.test",
      desks: [slug], memberDesks: [], createdAt: now
    };
    lib.mem.accounts.push(helperAcc);
    const sam = shop.people.find(function (p) { return p && p.id === "p_sam"; });
    sam.accountId = helperAcc.id;
    sam.email = helperAcc.email;
    const helperSess = lib.issueSession(sam, shop, helperAcc, { headers: { "x-workspace": slug } }, "password");
    ok(!!(helperSess && helperSess.token) && !!lib.queueSession({ headers: { "x-session": helperSess.token, "x-workspace": slug } }), "helper password session opens the queue");

    const ownerPin = { "x-workspace": slug, "x-pin": pin };
    const helperPin = { "x-workspace": slug, "x-pin": "2222" };
    const employeePin = { "x-workspace": slug, "x-pin": "3333" };
    const vendorPin = { "x-workspace": slug, "x-pin": "4444" };
    const botPin = { "x-workspace": slug, "x-pin": "5555" };
    const familyPin = { "x-workspace": slug, "x-pin": "6661" };
    const friendPin = { "x-workspace": slug, "x-pin": "6662" };
    const emptyPin = { "x-workspace": slug, "x-pin": "6663" };
    const kindOwnerPin = { "x-workspace": slug, "x-pin": "6664" };

    lib.mem.jobs.unshift({
      id: ID,
      workspace: slug,
      title: "Porch list",
      status: "waiting",
      step: "Qualify",
      priority: true,
      cap: true,
      draft: "Card draft stays",
      followNote: "Picked up at the shop",
      agentDraft: { text: "Desk draft stays", name: "Doer", crew: "doer" },
      output: MARK + " top",
      outputs: [MARK + " list"],
      result: MARK + " result",
      results: [MARK + " results"],
      custom: {
        output: MARK + " custom",
        nest: { result: MARK + " nest", outputs: [MARK + " cout"] },
        steps: [{ kind: "note", input: "x", text: "y", output: MARK + " steps" }],
        agent: { actorKind: "tool", output: MARK + " agent" },
        run: { actorKind: "tool", output: MARK + " run" },
        thread: [{ actorKind: "tool", output: MARK + " customthread" }],
        replies: [{ kind: "note", input: "a", text: "b", output: MARK + " customreplies" }],
        deep6: bury(5, { output: MARK + " six", label: "deep6label" }),
        deep27: bury(26, { output: MARK + " twentyseven", label: "deep27label" })
      },
      thread: [{
        at: now, from: "grok", text: "Rec line", kind: "rec",
        actorKind: "ai", actorLabel: "grok", input: "", output: "Rec line slot",
        result: MARK + " threadresult",
        outputs: [MARK + " threadoutputs"],
        payload: { output: MARK + " threadnested" },
        extra: { actorKind: "tool", output: MARK + " rowextra" },
        thread: [{ actorKind: "tool", output: MARK + " rowthread" }]
      }, {
        at: now, from: "desk", text: "Bare object", kind: "note",
        output: { summary: MARK + " threadobject" }
      }, [
        { actorKind: "tool", output: MARK + " nestedarray" }
      ]],
      replies: [{
        at: now, from: "Ann", text: "Reply line", kind: "reply",
        actorKind: "human", actorLabel: "Ann", input: "Reply line", output: "Reply slot",
        result: MARK + " replyresult"
      }],
      createdAt: now,
      log: ["Captured"]
    });
    const storedBefore = JSON.stringify(jobOf(lib));

    const helperList = await call(jobs, "GET", helperPin, null, {});
    ok(helperList.statusCode === 200, "helper list is 200 (" + helperList.statusCode + ")");
    ok(!leaked(helperList.body), "helper list has no output payload");
    const helperCard = cardOf(helperList.body);
    gone(helperCard, "helper list");
    ok(helperCard && helperCard.status === "waiting", "helper list leaves the card waiting");
    ok(textOf(helperList.body).indexOf(MARK + " steps") < 0 && textOf(helperList.body).indexOf(MARK + " agent") < 0 && textOf(helperList.body).indexOf(MARK + " run") < 0, "helper list drops talk-shaped output inside custom");
    ok(textOf(helperList.body).indexOf(MARK + " customthread") < 0 && textOf(helperList.body).indexOf(MARK + " customreplies") < 0, "helper list drops output on custom.thread and custom.replies");
    ok(textOf(helperList.body).indexOf(MARK + " rowextra") < 0 && textOf(helperList.body).indexOf(MARK + " rowthread") < 0, "helper list drops output nested inside a talk row");
    ok(textOf(helperList.body).indexOf(MARK + " nestedarray") < 0, "helper list drops output in a nested array inside thread");
    ok(textOf(helperList.body).indexOf(MARK + " six") < 0 && textOf(helperList.body).indexOf("deep6label") >= 0, "helper list drops output six levels down and keeps the field beside it");
    ok(textOf(helperList.body).indexOf(MARK + " twentyseven") < 0 && textOf(helperList.body).indexOf("deep27label") < 0, "helper list drops output past the depth limit");
    ok(JSON.stringify(jobOf(lib)) === storedBefore, "helper list does not change the stored card");

    const employeeList = await call(jobs, "GET", employeePin, null, {});
    ok(employeeList.statusCode === 200 && !leaked(employeeList.body), "employee list has no output payload");
    gone(cardOf(employeeList.body), "employee list");

    const vendorList = await call(jobs, "GET", vendorPin, null, {});
    ok(vendorList.statusCode === 200 && !leaked(vendorList.body), "unknown role list has no output payload");
    gone(cardOf(vendorList.body), "unknown role list");

    const botList = await call(jobs, "GET", botPin, null, {});
    ok(botList.statusCode === 200 && !leaked(botList.body), "desk AI list has no output payload");

    const familyList = await call(jobs, "GET", familyPin, null, {});
    ok(familyList.statusCode === 200 && !leaked(familyList.body), "family list has no output payload");
    gone(cardOf(familyList.body), "family list");

    const friendList = await call(jobs, "GET", friendPin, null, {});
    ok(friendList.statusCode === 200 && !leaked(friendList.body), "friend list has no output payload");
    gone(cardOf(friendList.body), "friend list");

    const emptyList = await call(jobs, "GET", emptyPin, null, {});
    ok(emptyList.statusCode === 200 && !leaked(emptyList.body), "empty role list has no output payload");
    gone(cardOf(emptyList.body), "empty role list");

    const kindOwnerList = await call(jobs, "GET", kindOwnerPin, null, {});
    ok(kindOwnerList.statusCode === 200 && !missingBits(kindOwnerList.body).length, "kind owner list keeps every output field (" + kindOwnerList.statusCode + ")");

    const strangerList = await call(jobs, "GET", { "x-workspace": slug }, null, {});
    ok(strangerList.statusCode === 404 && !leaked(strangerList.body), "a stranger list is the missing-desk reply and has no output");
    ok(JSON.stringify(jobOf(lib)) === storedBefore, "a stranger read does not change the stored card");

    const ownerList = await call(jobs, "GET", ownerPin, null, {});
    ok(ownerList.statusCode === 200, "owner list is 200");
    const ownerMiss = missingBits(ownerList.body);
    ok(ownerMiss.length === 0, "owner list keeps every output field (" + (ownerMiss.join(", ") || "all") + ")");
    const ownerCard = cardOf(ownerList.body);
    ok(ownerCard && ownerCard.output === MARK + " top" && ownerCard.result === MARK + " result" && ownerCard.outputs[0] === MARK + " list" && ownerCard.results[0] === MARK + " results", "owner list keeps top-level output and result");
    ok(ownerCard && ownerCard.custom.output === MARK + " custom" && ownerCard.custom.nest.outputs[0] === MARK + " cout", "owner list keeps nested output");
    const ownerTalk = (ownerCard.thread || []).find(function (row) { return row && row.text === "Rec line"; });
    ok(ownerTalk && ownerTalk.output === "Rec line slot" && ownerTalk.result === MARK + " threadresult" && ownerTalk.payload.output === MARK + " threadnested", "owner list keeps thread output");
    ok(JSON.stringify(jobOf(lib)) === storedBefore, "owner list does not change the stored card");

    const helperFill = await call(jobs, "POST", helperPin, { action: "fill", id: ID, key: "note", value: "checked" });
    ok(helperFill.statusCode === 200 && helperFill.body && helperFill.body.job && helperFill.body.job.id === ID, "helper fill echoes the card (" + helperFill.statusCode + ")");
    ok(!leaked(helperFill.body), "helper fill has no output payload");
    gone(helperFill.body.job, "helper fill");
    ok(jobOf(lib).output === MARK + " top" && jobOf(lib).custom.output === MARK + " custom", "helper fill does not strip the stored card");
    ok(jobOf(lib).status === "waiting", "helper fill does not change status");

    const ownerFill = await call(jobs, "POST", ownerPin, { action: "fill", id: ID, key: "ownerNote", value: "seen" });
    ok(ownerFill.statusCode === 200 && !missingBits(ownerFill.body).length, "owner fill keeps every output field");
    ok(jobOf(lib).output === MARK + " top", "owner fill leaves stored output in place");

    const employeeSay = await call(jobs, "POST", employeePin, { action: "say", id: ID, text: "Ed checked the porch" });
    ok(employeeSay.statusCode === 200 && !leaked(employeeSay.body), "employee say has no output payload");
    ok(jobOf(lib).result === MARK + " result" && jobOf(lib).thread.some(function (row) { return row && row.output === "Rec line slot"; }), "employee say leaves stored output and the talk slot");

    const helperQueue = await call(jobs, "GET", { "x-workspace": slug, "x-session": helperSess.token }, null, { queue: "1" });
    ok(helperQueue.statusCode === 200 && helperQueue.body && helperQueue.body.ok === true, "helper queue read is 200 (" + helperQueue.statusCode + " " + textOf(helperQueue.body).slice(0, 160) + ")");
    ok(!leaked(helperQueue.body), "helper queue read has no output payload");
    gone(cardOf(helperQueue.body), "helper queue");

    const ownerQueue = await call(jobs, "GET", { "x-workspace": slug, "x-session": ownerTok }, null, { queue: "1" });
    ok(ownerQueue.statusCode === 200 && !missingBits(ownerQueue.body).length, "owner queue read keeps every output field (" + ownerQueue.statusCode + ")");

    const slugB = "outstrip-help";
    const openedB = await call(auth, "POST", { "x-workspace": slugB }, {
      action: "open", slug: slugB, biz: "Help Desk", name: "Bea", pin: "7777"
    });
    ok(openedB.statusCode === 201, "opened the second desk (" + openedB.statusCode + ")");
    const shopB = (lib.mem.workspaces || []).find(function (w) { return w && w.slug === slugB; });
    const annAccount = shop.accountId;
    shopB.people.push(seat("p_ann_help", "Ann", "helper", "helper", "8888", { accountId: annAccount, email: "ann@outstrip.test" }));
    lib.mem.jobs.push({
      id: "job_helpdesk",
      workspace: slugB,
      title: "Help card",
      status: "waiting",
      output: MARK + " helpdesk",
      result: MARK + " helpresult",
      outputs: [MARK + " helplist"],
      thread: [{ at: now, from: "grok", text: "Help rec", kind: "rec", actorKind: "ai", actorLabel: "grok", input: "", output: "Help slot" }],
      createdAt: now,
      log: ["Captured"]
    });
    function mixedOk(body, label) {
      const rows = (body && body.jobs) || [];
      const mine = rows.find(function (j) { return j && j.id === ID; });
      const theirs = rows.find(function (j) { return j && j.id === "job_helpdesk"; });
      ok(!!mine && mine.output === MARK + " top" && mine.result === MARK + " result", label + " keeps output on the owned desk");
      ok(!!theirs && !Object.prototype.hasOwnProperty.call(theirs, "output") && !Object.prototype.hasOwnProperty.call(theirs, "result") && textOf(theirs).indexOf(MARK) < 0, label + " strips output on the helper desk");
      ok(!!theirs && (theirs.thread || []).some(function (row) { return row && row.output === "Help slot"; }), label + " keeps the helper desk talk slot");
    }
    const mixedQueue = await call(jobs, "GET", { "x-session": ownerTok }, null, { queue: "1" });
    ok(mixedQueue.statusCode === 200 && mixedQueue.body && mixedQueue.body.ok === true, "mixed queue read is 200 (" + mixedQueue.statusCode + " " + textOf(mixedQueue.body).slice(0, 140) + ")");
    mixedOk(mixedQueue.body, "queue=1");
    const mixedDesks = await call(jobs, "GET", { "x-session": ownerTok }, null, { desks: slug + "," + slugB });
    ok(mixedDesks.statusCode === 200 && mixedDesks.body && mixedDesks.body.ok === true, "mixed desks read is 200 (" + mixedDesks.statusCode + " " + textOf(mixedDesks.body).slice(0, 140) + ")");
    mixedOk(mixedDesks.body, "desks=");
    ok(jobOf(lib).output === MARK + " top" && (lib.mem.jobs.find(function (j) { return j && j.id === "job_helpdesk"; }) || {}).output === MARK + " helpdesk", "mixed read does not strip either stored card");

    const helperHook = await call(hook, "POST", helperPin, { event: "update", id: ID, notes: "Helper looked" });
    ok(helperHook.statusCode === 200 && helperHook.body && helperHook.body.job, "helper hook echoes the card (" + helperHook.statusCode + ")");
    ok(!leaked(helperHook.body), "helper hook has no output payload");
    gone(helperHook.body.job, "helper hook");
    ok(jobOf(lib).output === MARK + " top" && jobOf(lib).notes === "Helper looked", "helper hook does not strip the stored card");

    const ownerHook = await call(hook, "POST", ownerPin, { event: "update", id: ID, notes: "Owner looked" });
    ok(ownerHook.statusCode === 200 && !missingBits(ownerHook.body).length, "owner hook keeps every output field");

    if (!Array.isArray(lib.mem.intakes)) lib.mem.intakes = [];
    lib.mem.intakes.unshift({
      id: "in_outstrip", workspace: slug, step: 0, answers: {}, messages: [], jobId: ID, createdAt: now
    });
    const helperIntake = await call(intake, "POST", helperPin, { action: "do", id: "in_outstrip", text: "please draft this" });
    ok(helperIntake.statusCode === 200 && helperIntake.body && helperIntake.body.job, "helper intake echoes the card (" + helperIntake.statusCode + " " + textOf(helperIntake.body && helperIntake.body.error).slice(0, 120) + ")");
    ok(!leaked(helperIntake.body), "helper intake has no output payload");
    gone(helperIntake.body.job, "helper intake");
    ok(jobOf(lib).output === MARK + " top", "helper intake does not strip the stored card");

    const ownerIntake = await call(intake, "POST", ownerPin, { action: "do", id: "in_outstrip", text: "please draft this" });
    ok(ownerIntake.statusCode === 200 && !missingBits(ownerIntake.body).length, "owner intake keeps every output field");

    const dropped = await call(jobs, "POST", { "x-workspace": slug }, {
      action: "capture",
      title: "Street drop",
      notes: "Hello from the street",
      custom: {
        output: MARK + " capture",
        result: MARK + " capresult",
        nest: { outputs: [MARK + " capnest"] }
      }
    });
    ok(dropped.statusCode === 201 && dropped.body && dropped.body.job, "stranger capture still posts (" + dropped.statusCode + ")");
    ok(!leaked(dropped.body), "stranger capture has no output payload");
    const droppedId = dropped.body && dropped.body.job && dropped.body.job.id;
    const droppedStored = (lib.mem.jobs || []).find(function (j) { return j && j.id === droppedId; });
    ok(droppedStored && droppedStored.custom && droppedStored.custom.output === MARK + " capture" && droppedStored.custom.nest.outputs[0] === MARK + " capnest", "stranger capture leaves output stored");

    const helperStop = await call(jobs, "POST", helperPin, { action: "kill", id: ID, confirm: true });
    ok(helperStop.statusCode === 403 && helperStop.body && helperStop.body.error === "Only the owner can Stop a live job.", "helper Stop is still refused (" + helperStop.statusCode + ")");
    ok(!leaked(helperStop.body), "helper Stop refusal has no output payload");
    ok(jobOf(lib).status === "waiting", "helper Stop does not kill the card");

    const ownerNeed = await call(jobs, "POST", ownerPin, { action: "kill", id: ID });
    ok(ownerNeed.statusCode === 409 && ownerNeed.body && ownerNeed.body.error === "Kill needs a second tap from the owner.", "owner Kill still needs the second tap");
    ok(jobOf(lib).status === "waiting", "the first Kill tap does not kill");
    ok(!missingBits(ownerNeed.body).length, "owner Kill refusal still includes output");

    const ownerKill = await call(jobs, "POST", ownerPin, { action: "kill", id: ID, confirm: true });
    ok(ownerKill.statusCode === 200 && ownerKill.body && ownerKill.body.job && ownerKill.body.job.status === "killed", "owner Kill stops the card");
    ok(!missingBits(ownerKill.body).length, "owner Kill keeps every output field");
    ok(jobOf(lib).status === "killed", "stored card is killed");

    const helperAgain = await call(jobs, "POST", helperPin, { action: "kill", id: ID, confirm: true });
    ok(helperAgain.statusCode === 403 && !leaked(helperAgain.body), "helper Kill on a stopped card is still refused and has no output");
    ok(jobOf(lib).status === "killed", "helper Kill does not un-kill");

    const helperAfter = await call(jobs, "GET", helperPin, null, {});
    const afterCard = cardOf(helperAfter.body);
    ok(helperAfter.statusCode === 200 && afterCard && afterCard.status === "killed" && !leaked(helperAfter.body), "helper read of a killed card stays killed and has no output");
    const helperFillAfter = await call(jobs, "POST", helperPin, { action: "fill", id: ID, key: "after", value: "still" });
    ok(helperFillAfter.statusCode === 200 && helperFillAfter.body.job.status === "killed" && !leaked(helperFillAfter.body), "helper fill does not un-kill and has no output");
    ok(jobOf(lib).status === "killed" && jobOf(lib).output === MARK + " top" && jobOf(lib).thread[0].output === "Rec line slot" && jobOf(lib).custom.nest.outputs[0] === MARK + " cout", "stored output is intact and the card stays killed");

    const ownerAfter = await call(jobs, "GET", ownerPin, null, {});
    ok(ownerAfter.statusCode === 200 && cardOf(ownerAfter.body).status === "killed" && !missingBits(ownerAfter.body).length, "owner still sees output on the killed card");

    try { fs.rmSync(store, { force: true }); } catch (e) {}
    console.log("check-helper-output-strip: " + passed + " passed, " + failed + " failed");
    if (failed) process.exit(1);
  }

  main().catch(function (e) {
    console.error("FAIL " + (e && e.stack || e));
    process.exit(1);
  });
}
