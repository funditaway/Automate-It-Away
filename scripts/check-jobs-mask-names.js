#!/usr/bin/env node
require("./_env-guard");
// GET /api/jobs masks people's names for a helper and for another non-owner
// seat. The owner still sees the names. actorKind and role tags stay.
// GET /api/jobs?ics= uses that same mask. Email is a structured field.
// The card-thread read (readTalk) is what writes actorLabel on that copy:
// a non-owner sees the redacted label, the owner sees the name.
// The stored job is the same after the read.
const fs = require("fs");
const os = require("os");
const path = require("path");

const root = path.join(__dirname, "..");
const store = path.join(os.tmpdir(), "aia-jobs-mask-names-" + Date.now() + ".json");
process.env.AIA_STORE_PATH = store;
delete global.__aia;
delete global.__aiaHydrate;

const SECRETS = ["Nia Quill", "Casey Brook", "Riley Moss", "Ada Family"];

function fail(msg) {
  console.error("FAIL " + msg);
  process.exit(1);
}
function pass(msg) { console.log("ok  " + msg); }

function mockRes() {
  return {
    headers: {},
    statusCode: 200,
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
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
    body: body || {},
    query: query || {},
    url: "/api/jobs"
  }, res);
  return res;
}

function leaks(node, key, hits) {
  if (key === "actorLabel" || key === "you" || key === "people") return;
  if (typeof node === "string") {
    const low = node.toLowerCase();
    SECRETS.forEach(function (name) {
      if (low.indexOf(name.toLowerCase()) >= 0) hits.push((key || "text") + " has " + name);
    });
    return;
  }
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    node.forEach(function (item) { leaks(item, key, hits); });
    return;
  }
  Object.keys(node).forEach(function (k) { leaks(node[k], k, hits); });
}

function assertMasked(body, who) {
  const hits = [];
  leaks(body, "", hits);
  if (hits.length) fail(who + " still sees names: " + hits.slice(0, 6).join("; "));
}

function cardOf(body) {
  const rows = body && body.jobs || [];
  return rows.find(function (j) { return j && j.id === "job_masknames"; }) || null;
}

async function main() {
  const jobsSrc = fs.readFileSync(path.join(root, "api/jobs.js"), "utf8");
  if (jobsSrc.indexOf("jobMask.maskJob") < 0) fail("present path must call the shared mask");
  if (jobsSrc.indexOf("jobMask.maskJobsResponse") < 0) fail("jobs responses must call the shared mask");
  if (jobsSrc.indexOf("res.status(200).send(calendarFor(job, person, shop && shop.people))") < 0) {
    fail("ics path must run the calendar through the non-owner mask");
  }
  if (jobsSrc.indexOf("res.status(200).send(icsOf(job))") >= 0) fail("ics path still sends the raw calendar");
  if (jobsSrc.indexOf("presentJob(j, found.person)") < 0) fail("queue read must keep presentJob");
  if (jobsSrc.indexOf("Collect is on HOLD") < 0) fail("Collect HOLD line is missing");
  const maskSrc = fs.readFileSync(path.join(root, "api/_job-mask.js"), "utf8");
  if (maskSrc.indexOf("actorLabel") < 0) fail("mask must leave actorLabel alone");
  pass("jobs read path uses the shared mask and leaves actorLabel");

  const pkg = fs.readFileSync(path.join(root, "package.json"), "utf8");
  if (pkg.indexOf("scripts/check-jobs-mask-names.js") < 0) fail("package.json test must run this check");
  if (pkg.indexOf("scripts/check-jobs-mask-names-mutants.js") < 0) fail("package.json test must run the mutants");
  if (pkg.indexOf("scripts/check-jobs-seat.js && node scripts/check-jobs-mask-names.js") < 0) {
    fail("package.json should run this check after the jobs seat check");
  }
  const testLine = JSON.parse(pkg).scripts.test || "";
  if (!/node scripts\/check-ux-errors\.js && node scripts\/check-aia-tld-mutants\.js && node scripts\/check-api-machine-values\.js && node scripts\/check-api-machine-values-mutants\.js && node scripts\/check-ready-reload\.js && node scripts\/check-owner-key-only\.js && node scripts\/check-owner-key-only-mutants\.js && node scripts\/check-card-thread-actor\.js && node scripts\/check-card-thread-actor-mutants\.js && node scripts\/check-card-thread\.js && node scripts\/check-sandbox-face\.js && node scripts\/check-sandbox-face-mutants\.js && node scripts\/check-queue-live-sync\.js && node scripts\/check-header-cls-early\.js$/.test(testLine.trim())) {
    fail("npm test must keep the same ending as main");
  }
  pass("package.json keeps the old ending and adds this check");

  const auth = require(path.join(root, "api/auth"));
  const jobs = require(path.join(root, "api/jobs"));
  const lib = require(path.join(root, "api/_lib"));
  await lib.ready();

  const slug = "mask-names";
  const opened = await call(auth, "POST", { "x-workspace": slug }, {
    action: "open", slug: slug, biz: "Mask Names Shop", name: "Nia Quill", pin: "4821"
  });
  if (opened.statusCode !== 201) fail("could not open a desk, got " + opened.statusCode + " " + JSON.stringify(opened.body));
  const shop = (lib.mem.workspaces || []).find(function (w) { return w && w.slug === slug; });
  if (!shop) fail("desk missing after open");
  shop.biz = "Nia Quill";
  shop.people.push({
    id: "p_helper_mask",
    name: "Sam Phelps",
    role: "employee",
    kind: "helper",
    pin: lib.hashPin("9191"),
    status: "approved"
  });
  shop.people.push({
    id: "p_family_mask",
    name: "Ada Family",
    role: "employee",
    kind: "family",
    pin: lib.hashPin("9292"),
    status: "approved"
  });
  shop.people.push({
    id: "p_dana_mask",
    name: "Dana",
    role: "employee",
    kind: "friend",
    pin: lib.hashPin("9393"),
    status: "approved"
  });
  shop.people.push({
    id: "p_lee_mask",
    name: "Lee",
    role: "employee",
    kind: "friend",
    pin: lib.hashPin("9494"),
    status: "approved"
  });
  const stored = {
    id: "job_masknames",
    workspace: slug,
    title: "Porch lamp",
    status: "exception",
    step: "Qualify",
    from: "Nia Quill",
    contactName: "Casey Brook",
    whoTapped: "Nia Quill",
    assignee: "Riley Moss",
    doneBy: "Nia Quill",
    sentByAgent: "Riley Moss",
    priorityBy: "Nia Quill",
    email: "casey.brook@example.com",
    next: "Waiting on Riley Moss. Dana told Lee.",
    needs: [{ id: "o11", label: "Waiting on Riley Moss" }],
    notes: "Left the lamp.",
    draft: "Draft for the porch lamp. Nothing sent.",
    handedTo: { id: "p_family_mask", name: "Ada Family", kind: "family", role: "employee" },
    crew: { id: "human", label: "Riley Moss", kind: "member", does: "A person on this desk has it." },
    thread: [
      {
        at: "2026-01-01T00:00:00.000Z",
        from: "Nia Quill",
        text: "left a note",
        kind: "note",
        actorKind: "human",
        role: "owner",
        actorLabel: "Nia Quill"
      },
      {
        at: "2026-01-01T00:00:01.000Z",
        from: "widget",
        text: "dropped on the desk",
        kind: "note",
        actorKind: "ext"
      }
    ],
    replies: [
      { from: "Casey Brook", text: "can pick up", at: "2026-01-01T00:00:02.000Z", actorKind: "human", role: "friend" }
    ],
    createdAt: "2026-01-01T00:00:00.000Z"
  };
  const icsJob = {
    id: "job_icsmask",
    workspace: slug,
    title: "Porch lamp",
    status: "exception",
    step: "Qualify",
    from: "Nia Quill",
    contactName: "Quinn Patel",
    email: "Morgan.Hale@Example.com",
    whoTapped: "Nia Quill",
    assignee: "Riley Moss",
    notes: "Left the lamp.",
    draft: "",
    why: "Waiting on Quinn Patel at morgan.hale@example.com.",
    replies: [{ from: "desk", text: "Reply stays.", at: "2026-01-01T00:00:03.000Z" }],
    timing: "2026-06-01T15:00:00.000Z",
    createdAt: "2026-01-01T00:00:00.000Z"
  };
  lib.mem.jobs.unshift(icsJob);
  lib.mem.jobs.unshift(stored);
  lib.mem.inbox.unshift({ id: "in_mask", workspace: slug, text: "mask-inbox Nia Quill", from: "Casey Brook", at: 1 });
  lib.mem.audit.unshift({ t: "2026-01-01T00:00:00.000Z", agent: "Desk", action: "mask-audit Nia Quill", result: "Waiting", workspace: slug });
  lib.mem.money.unshift({ at: "2026-01-01T00:00:00.000Z", workspace: slug, who: "Nia Quill", what: "mask-money Nia Quill", amt: "$1", held: false, charged: false, live: false });
  const before = JSON.stringify(stored);
  const icsBefore = JSON.stringify(icsJob);
  const peopleBefore = JSON.stringify(shop.people.map(function (p) { return p && p.name; }));
  const inboxBefore = JSON.stringify(lib.mem.inbox[0]);
  const auditBefore = JSON.stringify(lib.mem.audit[0]);
  const moneyBefore = JSON.stringify(lib.mem.money[0]);
  pass("seeded a card with names");

  const ownerH = { "x-workspace": slug, "x-pin": "4821" };
  const helperH = { "x-workspace": slug, "x-pin": "9191" };
  const familyH = { "x-workspace": slug, "x-pin": "9292" };

  const helper = await call(jobs, "GET", helperH, null, {});
  const family = await call(jobs, "GET", familyH, null, {});
  const owner = await call(jobs, "GET", ownerH, null, {});
  const helperIn = await call(jobs, "GET", helperH, null, { inbox: "1" });
  const helperAudit = await call(jobs, "GET", helperH, null, { audit: "1" });
  const helperMoney = await call(jobs, "GET", helperH, null, { money: "1" });
  const ownerIn = await call(jobs, "GET", ownerH, null, { inbox: "1" });
  const ownerAudit = await call(jobs, "GET", ownerH, null, { audit: "1" });
  const ownerMoney = await call(jobs, "GET", ownerH, null, { money: "1" });
  if (JSON.stringify(stored) !== before) fail("stored job changed on read");
  if (JSON.stringify(icsJob) !== icsBefore) fail("stored calendar job changed on read");
  if (JSON.stringify(shop.people.map(function (p) { return p && p.name; })) !== peopleBefore) fail("stored seat names changed on read");
  if (JSON.stringify(lib.mem.inbox[0]) !== inboxBefore) fail("stored inbox changed on read");
  if (JSON.stringify(lib.mem.audit[0]) !== auditBefore) fail("stored audit changed on read");
  if (JSON.stringify(lib.mem.money[0]) !== moneyBefore) fail("stored money changed on read");
  if (stored.thread[0].actorKind !== "human" || stored.thread[0].actorLabel !== "Nia Quill" || stored.contactName !== "Casey Brook") {
    fail("stored row lost a name or actorKind");
  }
  pass("stored rows are unchanged after GET");

  if (helper.statusCode !== 200) fail("helper GET " + helper.statusCode + " " + JSON.stringify(helper.body).slice(0, 180));
  const helperCard = cardOf(helper.body);
  if (!helperCard) fail("helper did not get the card");
  assertMasked(helper.body, "helper");
  if (helperCard.thread[0].actorKind !== "human") fail("helper lost actorKind on the thread");
  if (helperCard.thread[0].role !== "owner") fail("helper lost the thread role");
  if (helperCard.thread[0].actorLabel !== "You" || helperCard.thread[0].from !== "You") fail("helper thread label should be the card-thread redaction");
  if (stored.thread[1].from !== "widget") fail("stored widget channel tag was rewritten");
  if (helperCard.thread[1].from !== "ext" || helperCard.thread[1].actorKind !== "ext") fail("helper lost ext actorKind on the widget line");
  if (helperCard.replies[0].actorKind !== "human" || helperCard.replies[0].role !== "friend") fail("helper lost reply role tags");
  if (helperCard.handedTo.kind !== "family" || helperCard.handedTo.role !== "employee") fail("helper lost handed-to kind");
  if (helperCard.handedTo.name) fail("helper still sees handed-to name");
  if (helperCard.crew.kind !== "member") fail("helper lost crew kind");
  if (helperCard.contactName || helperCard.assignee || helperCard.whoTapped || helperCard.from || helperCard.email) fail("helper still sees a name field");
  if (JSON.stringify(helperCard).indexOf("casey.brook@example.com") >= 0) fail("helper card still has the email");
  if (helperCard.draft !== "Draft for the porch lamp. Nothing sent.") fail("helper lost the draft text");
  if (helperCard.title !== "Porch lamp") fail("helper lost the title");
  if (!helper.body.you || helper.body.you.name !== "Sam Phelps") fail("helper should still see their own seat on you");
  if (JSON.stringify(helper.body.you).indexOf("Nia Quill") >= 0 || JSON.stringify(helper.body.you).indexOf("Ada Family") >= 0) {
    fail("helper you.name is another person's name");
  }
  const helperPeople = helper.body.people || [];
  if (!helperPeople.length) fail("helper should still get the seat list");
  const helperSelf = helperPeople.find(function (p) { return p && p.id === "p_helper_mask"; });
  if (!helperSelf || helperSelf.name !== "Sam Phelps" || helperSelf.kind !== "helper" || helperSelf.role !== "employee") {
    fail("helper seat list lost their own name");
  }
  const helperOwner = helperPeople.find(function (p) { return p && p.role === "owner"; });
  if (!helperOwner || helperOwner.name) fail("helper seat list should keep the owner role and hide the name");
  const helperFamily = helperPeople.find(function (p) { return p && p.kind === "family"; });
  if (!helperFamily || helperFamily.name || helperFamily.role !== "employee") fail("helper seat list should keep the family kind and hide the name");
  ["p_dana_mask", "p_lee_mask"].forEach(function (id) {
    const row = helperPeople.find(function (p) { return p && p.id === id; });
    if (!row || row.name || row.kind !== "friend") fail("helper seat list should hide " + id + " and keep the kind");
  });
  const helperNeed = (helperCard.needs || []).find(function (a) { return a && a.id === "o11"; });
  if (!helperNeed || String(helperNeed.label || "").indexOf("Riley Moss") >= 0) fail("helper still sees the name in the needs label");
  const helperTwo = String(helperCard.next || "") + "\n" + String(helperCard.needLine || "");
  if (helperTwo.indexOf("Dana") >= 0 || helperTwo.indexOf("Lee") >= 0) fail("helper still sees a name in the two-name field");
  if (!helper.body.desk || String(helper.body.desk.name || "").indexOf("Nia Quill") >= 0) fail("helper desk.name still has a person name");
  if (helperCard.crew && String(helperCard.crew.label || "").indexOf("Riley Moss") >= 0) fail("helper still sees crew.label");
  pass("helper GET hides names and keeps kind tags");

  if (family.statusCode !== 200) fail("family GET " + family.statusCode);
  const familyCard = cardOf(family.body);
  if (!familyCard) fail("family did not get the card");
  assertMasked(family.body, "family");
  if (familyCard.thread[0].actorKind !== "human" || familyCard.thread[0].actorLabel !== "You" || familyCard.thread[0].from !== "You") fail("family lost actorKind or the redacted label");
  if (!family.body.you || family.body.you.name !== "Ada Family" || family.body.you.kind !== "family") fail("family should still see their own seat on you");
  if (JSON.stringify(family.body.you).indexOf("Nia Quill") >= 0 || JSON.stringify(family.body.you).indexOf("Sam Phelps") >= 0) {
    fail("family you.name is another person's name");
  }
  const familyPeople = family.body.people || [];
  const familySelf = familyPeople.find(function (p) { return p && p.id === "p_family_mask"; });
  if (!familySelf || familySelf.name !== "Ada Family") fail("family seat list lost their own name");
  if (familyPeople.some(function (p) { return p && p.id !== "p_family_mask" && p.name; })) fail("family seat list still shows another name");
  const familyNeed = (familyCard.needs || []).find(function (a) { return a && a.id === "o11"; });
  if (!familyNeed || String(familyNeed.label || "").indexOf("Riley Moss") >= 0) fail("family still sees the name in the needs label");
  const familyTwo = String(familyCard.next || "") + "\n" + String(familyCard.needLine || "");
  if (familyTwo.indexOf("Dana") >= 0 || familyTwo.indexOf("Lee") >= 0) fail("family still sees a name in the two-name field");
  if (familyCard.email || JSON.stringify(familyCard).indexOf("casey.brook@example.com") >= 0) fail("family still sees email");
  if (!family.body.desk || String(family.body.desk.name || "").indexOf("Nia Quill") >= 0) fail("family desk.name still has a person name");
  if (familyCard.crew && String(familyCard.crew.label || "").indexOf("Riley Moss") >= 0) fail("family still sees crew.label");
  pass("family GET hides names and keeps kind tags");

  if (owner.statusCode !== 200) fail("owner GET " + owner.statusCode);
  const ownerCard = cardOf(owner.body);
  if (!ownerCard) fail("owner did not get the card");
  if (ownerCard.contactName !== "Casey Brook" || ownerCard.from !== "Nia Quill" || ownerCard.assignee !== "Riley Moss" || ownerCard.whoTapped !== "Nia Quill" || ownerCard.email !== "casey.brook@example.com") {
    fail("owner lost a name field");
  }
  if (ownerCard.thread[0].from !== "Nia Quill" || ownerCard.thread[0].actorKind !== "human" || ownerCard.thread[0].actorLabel !== "Nia Quill") {
    fail("owner lost the thread name or actorKind");
  }
  if (ownerCard.handedTo.name !== "Ada Family") fail("owner lost the handed-to name");
  if (String(ownerCard.next || ownerCard.needLine || "").indexOf("Riley Moss") < 0) fail("owner lost the name on the next line");
  if (String(ownerCard.next || "").indexOf("Dana") < 0 || String(ownerCard.next || "").indexOf("Lee") < 0) fail("owner lost a name in the two-name field");
  const ownerNeed = (ownerCard.needs || []).find(function (a) { return a && a.id === "o11"; });
  if (!ownerNeed || String(ownerNeed.label || "").indexOf("Riley Moss") < 0) fail("owner lost the name in the needs label");
  const ownerPeople = owner.body.people || [];
  ["Nia Quill", "Sam Phelps", "Ada Family"].forEach(function (name) {
    if (!ownerPeople.some(function (p) { return p && p.name === name; })) fail("owner seat list lost " + name);
  });
  if (!owner.body.you || owner.body.you.name !== "Nia Quill") fail("owner you.name changed");
  if (!owner.body.desk || owner.body.desk.name !== "Nia Quill") fail("owner lost desk.name");
  if (!ownerCard.crew || ownerCard.crew.label !== "Riley Moss") fail("owner lost crew.label");
  pass("owner GET still sees names");

  assertMasked(helperIn.body, "helper inbox");
  assertMasked(helperAudit.body, "helper audit");
  assertMasked(helperMoney.body, "helper money");
  const inRow = (helperIn.body.inbox || []).find(function (row) { return row && row.id === "in_mask"; });
  if (!inRow || String(inRow.text).indexOf("mask-inbox") < 0 || inRow.from) fail("helper inbox should keep the marker and drop the name");
  const auditRow = (helperAudit.body.audit || []).find(function (row) { return row && String(row.action || "").indexOf("mask-audit") >= 0; });
  if (!auditRow) fail("helper audit lost the marker");
  const moneyRow = (helperMoney.body.money || []).find(function (row) { return row && String(row.what || "").indexOf("mask-money") >= 0; });
  if (!moneyRow || moneyRow.who) fail("helper money should drop who");
  const ownerInboxRow = (ownerIn.body.inbox || []).find(function (row) { return row && row.id === "in_mask"; });
  if (!ownerInboxRow || ownerInboxRow.from !== "Casey Brook" || String(ownerInboxRow.text).indexOf("Nia Quill") < 0) fail("owner inbox lost names");
  const ownerAuditRow = (ownerAudit.body.audit || []).find(function (row) { return row && String(row.action || "").indexOf("Nia Quill") >= 0; });
  if (!ownerAuditRow) fail("owner audit lost the name");
  const ownerMoneyRow = (ownerMoney.body.money || []).find(function (row) { return row && row.who === "Nia Quill"; });
  if (!ownerMoneyRow) fail("owner money lost who");
  pass("inbox, audit, and money follow the same seat rule");

  function normCal(text) {
    return String(text || "").split(/\r?\n/).filter(function (line) { return line.indexOf("DTSTAMP:") !== 0; }).join("\n");
  }
  // RFC 5545 folds a long line with a CRLF and one space or tab. Join those
  // before looking for a name or an email, so a fold cannot hide either.
  function unfoldIcs(text) {
    return String(text || "").replace(/\r\n[ \t]/g, "");
  }
  function icsCard(body) {
    const rows = body && body.jobs || [];
    return rows.find(function (j) { return j && j.id === "job_icsmask"; }) || null;
  }
  const icsSecrets = ["Quinn Patel", "Morgan.Hale@Example.com", "morgan.hale@example.com", "Nia Quill", "Casey Brook", "Riley Moss", "Ada Family", "casey.brook@example.com"];
  function assertIcsHidden(res, who) {
    const raw = String(res.body || "");
    if (res.statusCode !== 200 || raw.indexOf("BEGIN:VCALENDAR") < 0) {
      fail(who + " ics " + res.statusCode + " " + raw.slice(0, 120));
    }
    const body = unfoldIcs(raw);
    icsSecrets.forEach(function (secret) {
      if (body.toLowerCase().indexOf(secret.toLowerCase()) >= 0) fail(who + " ics still has " + secret);
    });
    if (body.indexOf("Porch lamp") < 0) fail(who + " ics lost the title");
  }
  const helperIcsCard = icsCard(helper.body);
  const familyIcsCard = icsCard(family.body);
  const ownerIcsCard = icsCard(owner.body);
  if (!helperIcsCard || !familyIcsCard || !ownerIcsCard) fail("calendar card missing from the queue read");
  if (helperIcsCard.email || helperIcsCard.contactName || helperIcsCard.from) fail("helper calendar card still has a structured name");
  if (familyIcsCard.email || familyIcsCard.contactName) fail("family calendar card still has a structured name");
  if (helperIcsCard.title !== "Porch lamp" || helperIcsCard.notes !== "Left the lamp.") fail("helper calendar card lost title or notes");
  if (helperIcsCard.draft) fail("helper calendar card draft changed");
  if (String(helperIcsCard.why || "").indexOf("Quinn Patel") < 0) fail("helper queue read should still show the why line");
  const replyText = (helperIcsCard.replies || []).map(function (row) { return row && row.text; }).join("\n");
  if (replyText.indexOf("Reply stays.") < 0) fail("helper calendar card lost the reply");
  if (ownerIcsCard.email !== "Morgan.Hale@Example.com" || ownerIcsCard.contactName !== "Quinn Patel") fail("owner calendar card lost a structured field");
  const otherH = { "x-workspace": slug, "x-pin": "9393" };
  const helperIcs = await call(jobs, "GET", helperH, null, { ics: "job_icsmask" });
  const familyIcs = await call(jobs, "GET", familyH, null, { ics: "job_icsmask" });
  const otherIcs = await call(jobs, "GET", otherH, null, { ics: "job_icsmask" });
  const ownerIcs = await call(jobs, "GET", ownerH, null, { ics: "job_icsmask" });
  const helperDraftIcs = await call(jobs, "GET", helperH, null, { ics: "job_masknames" });
  assertIcsHidden(helperIcs, "helper");
  assertIcsHidden(familyIcs, "family");
  assertIcsHidden(otherIcs, "other non-owner");
  if (ownerIcs.statusCode !== 200) fail("owner ics " + ownerIcs.statusCode);
  const ownerFile = unfoldIcs(ownerIcs.body);
  if (ownerFile.indexOf("Quinn Patel") < 0 || ownerFile.indexOf("morgan.hale@example.com") < 0) fail("owner calendar lost the name or email");
  const engine = require(path.join(root, "api/_engine"));
  if (normCal(ownerFile) !== normCal(engine.icsOf(icsJob))) fail("owner calendar changed");
  const helperDraftFile = unfoldIcs(helperDraftIcs.body);
  if (helperDraftIcs.statusCode !== 200 || helperDraftFile.indexOf("Draft for the porch lamp. Nothing sent.") < 0) {
    fail("helper calendar lost the draft text");
  }
  if (helperDraftFile.indexOf("casey.brook@example.com") >= 0 || helperDraftFile.indexOf("Nia Quill") >= 0) {
    fail("helper draft calendar leaked a structured field");
  }
  if (JSON.stringify(stored) !== before || JSON.stringify(icsJob) !== icsBefore) fail("calendar read wrote the stored row");
  pass("ics download hides structured names and email for non-owners");

  const said = await call(jobs, "POST", helperH, { action: "say", id: "job_masknames", text: "helper note" });
  if (said.statusCode !== 200 || !said.body || !said.body.job) fail("helper say failed " + said.statusCode);
  assertMasked(said.body, "helper say");
  if (said.body.job.status !== "exception") fail("helper say changed the status it showed");
  if (String(JSON.stringify(said.body)).indexOf("casey.brook@example.com") >= 0) fail("helper say echo still has the email");
  if (stored.email !== "casey.brook@example.com" || stored.contactName !== "Casey Brook" || stored.thread[0].from !== "Nia Quill" || stored.thread[0].actorKind !== "human") {
    fail("helper say rewrote the stored names");
  }
  if (!(stored.thread || []).some(function (line) { return line && line.text === "helper note" && line.from === "Sam Phelps"; })) {
    fail("helper say did not store the seat name on the row");
  }
  pass("helper say echoes a masked card and leaves the stored row named");

  const helperPerson = shop.people.find(function (p) { return p && p.id === "p_helper_mask"; });
  const forged = require(path.join(root, "api/_job-mask")).maskJobsResponse({
    you: { name: "Nia Quill", role: "employee", kind: "helper" },
    people: [
      { id: "p_owner_mask", name: "Nia Quill", role: "owner", kind: "owner" },
      { id: "p_helper_mask", name: "Sam Phelps", role: "employee", kind: "helper" },
      { id: "p_family_mask", name: "Ada Family", role: "employee", kind: "family" }
    ]
  }, helperPerson, shop.people);
  if (!forged || !forged.you || forged.you.name !== "Sam Phelps") fail("you.name must be only the caller's own name");
  if (String(forged.you.name).indexOf("Nia") >= 0) fail("you.name kept another person's name");
  const forgedSelf = (forged.people || []).find(function (p) { return p && p.id === "p_helper_mask"; });
  if (!forgedSelf || forgedSelf.name !== "Sam Phelps") fail("people list dropped the caller's own name");
  if ((forged.people || []).some(function (p) { return p && p.id !== "p_helper_mask" && p.name; })) {
    fail("people list restored another person's name");
  }
  pass("non-owner people list and you.name keep only the caller");

  try { fs.rmSync(store, { force: true }); } catch (e) {}
  console.log("check-jobs-mask-names: ok");
}

main().catch(function (e) {
  console.error(e && e.stack || e);
  process.exit(1);
});
