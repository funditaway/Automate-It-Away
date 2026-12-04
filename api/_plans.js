const lib = require("./_lib");
const PLANS = {
  desk: { id: "desk", name: "Desk", tag: "One desk", features: { desksMax: 1, extraSeats: 0, teamQueues: false, timeline: false, scheduled: false, pipes: false, agents: false, staffLogins: false, savedLogin: true, packs: false, marketplace: false, automation: "Queue and drop" }, includes: ["One desk", "Your own account", "Desks you own and sit on", "Ask or change permission", "Queue and drop"], hides: ["Account-wide team queues", "Connected services"] },
  pro: { id: "pro", name: "Pro", tag: "Every desk", features: { desksMax: 12, extraSeats: 8, teamQueues: true, timeline: true, scheduled: true, pipes: true, agents: true, staffLogins: true, savedLogin: true, packs: true, marketplace: true, automation: "Full" }, includes: ["Every desk", "Your own account", "Member desks", "Ask or change permission", "Team queues", "Pipes"], hides: [] },
  crew: { id: "crew", name: "Crew", tag: "Shops and staff", features: { desksMax: 40, extraSeats: 40, teamQueues: true, timeline: true, scheduled: true, pipes: true, agents: true, staffLogins: true, savedLogin: true, packs: true, marketplace: true, automation: "Full + staff" }, includes: ["Many desks", "Your own account", "Member desks", "Ask or change permission", "Staff logins", "Pipes"], hides: [] },
  dev: { id: "dev", name: "Dev", tag: "Pack creator", features: { desksMax: 12, extraSeats: 8, teamQueues: true, timeline: true, scheduled: true, pipes: true, agents: true, staffLogins: true, savedLogin: true, packs: true, marketplace: true, creator: true, automation: "Packs + desks" }, includes: ["Every desk", "Creators Studio on this same account", "List packs on the marketplace", "Buy / install onto this desk", "Ask listed. Payments are off for now."], hides: ["Silent pack checkout"] }
};
function planOf(id) { return PLANS[String(id || "pro").toLowerCase()] || PLANS.pro; }
function publicPlans() {
  return Object.keys(PLANS).map((id) => { const p = PLANS[id]; return { id: p.id, name: p.name, tag: p.tag, price: 0, charged: false, status: "free", includes: p.includes, hides: p.hides, features: p.features, note: "Free for now. Switch anytime. We tell you before we charge." }; });
}
function desksOfAccount(acc) {
  const slugs = (acc && acc.desks) || [];
  return (lib.mem.workspaces || []).filter((w) => w && (slugs.indexOf(w.slug) >= 0 || w.accountId === (acc && acc.id)));
}
function decoratePlan(acc) {
  const spec = planOf((acc && acc.plan) || "pro");
  return { id: spec.id, plan: spec.id, name: spec.name, tag: spec.tag, product: "aia", status: "free", cadence: "monthly", amount: 0, charged: false, automation: spec.features.automation, savedLogin: true, creator: !!(acc && acc.creator) || spec.id === "dev", features: spec.features, includes: spec.includes, hides: spec.hides, catalog: publicPlans(), note: spec.name + " is active. Free for now. Switch anytime. We tell you before we charge." };
}
function switchPlan(acc, id, actor) {
  if (!acc) return { ok: false, status: 404, error: "No account." };
  const spec = PLANS[String(id || "").toLowerCase()];
  if (!spec) return { ok: false, status: 400, error: "Pick Desk, Pro, Crew, or Dev." };
  acc.plan = spec.id; acc.features = spec.features;
  if (spec.id === "dev") acc.creator = true;
  acc.billing = Object.assign({}, acc.billing || {}, { plan: spec.id, status: "free", amount: 0, charged: false });
  return { ok: true, plan: decoratePlan(acc), by: (actor && actor.name) || "owner" };
}
function desksForPerson(hint) {
  const owned = []; const member = [];
  const roles = require("./_roles");
  const email = String((hint && hint.email) || "").trim().toLowerCase();
  const pin = hint && hint.pin;
  const personId = hint && hint.id;
  const aid = hint && hint.accountId;
  const homeSlug = (hint && hint.slug) || "";
  (lib.mem.workspaces || []).forEach((w) => {
    if (!w) return;
    const people = w.people || [];
    // A seat id matches only on its own desk: seat ids are per desk (every owner seat is "p_owner").
    // So does a desk code: one salt hashes every desk's codes, so two desks that picked the same code
    // (or a helper code equal to another desk's owner code) share a hash. Never match it elsewhere.
    const hit = people.find((p) => p && personId && homeSlug && w.slug === homeSlug && p.id === personId)
      || people.find((p) => p && ((aid && p.accountId === aid) || (email && String(p.email || "").trim().toLowerCase() === email) || (pin && homeSlug && w.slug === homeSlug && p.pin === pin)));
    if (!hit) return;
    const ownerHit = hit.role === "owner" || hit.kind === "owner";
    const kind = ownerHit ? "owner" : (hit.kind || "member");
    const status = hit.status || "approved";
    const level = roles.levelOf(kind, status);
    const aia = require("./_aia-net").of(w.aia || w.slug, w.slug).name;
    const card = {
      slug: w.slug,
      name: w.biz || w.name || w.slug,
      aia: aia,
      role: kind,
      kind: kind,
      status: status,
      requestedKind: hit.requestedKind || "",
      personId: hit.id,
      yours: ownerHit ? "own" : "member",
      does: w.does || "",
      instructions: String(w.instructions || "").trim().slice(0, 400),
      permsLine: (level && level.does) || kind,
      drop: "/drop?ws=" + encodeURIComponent(w.slug)
    };
    if (ownerHit) owned.push(card); else member.push(card);
  });
  return { owned, member };
}
function requestPermission(row, person, want) {
  if (!row || !person) return { ok: false, status: 404, error: "No desk." };
  if (person.role === "owner" || person.kind === "owner") return { ok: false, status: 400, error: "Owner already has every tap." };
  const kind = String(want || "member").toLowerCase();
  if (kind === "owner" || kind === "override") return { ok: false, status: 400, error: "Owner override is not a request." };
  person.requestedKind = kind; person.requestStatus = "pending";
  const job = { id: "job_" + Date.now().toString(36), workspace: row.slug, title: (person.name || "Member") + " asks for " + kind, notes: (person.name || "A member") + " wants " + kind + " on " + (row.biz || row.slug) + ".", status: "exception", step: "Qualify", waitingOn: "owner", from: "member", custom: { outcome: "permission", personId: person.id, wantKind: kind }, createdAt: new Date().toISOString(), log: ["Permission request"] };
  lib.mem.jobs = lib.mem.jobs || []; lib.mem.jobs.unshift(job);
  return { ok: true, status: 202, pending: true, person: typeof lib.publicPerson === "function" ? lib.publicPerson(person) : person, job: { id: job.id, title: job.title } };
}
function setPermission(row, id, want, actor) {
  if (!row) return { ok: false, status: 404, error: "No desk." };
  const seat = (row.people || []).find((p) => p && p.id === id);
  if (!seat) return { ok: false, status: 404, error: "Person not found." };
  if (seat.role === "owner" || seat.kind === "owner") return { ok: false, status: 409, error: "Owner seat stays owner." };
  const kind = String(want || seat.requestedKind || "member").toLowerCase();
  if (kind === "owner" || kind === "override") return { ok: false, status: 400, error: "Owner override is not granted to another seat." };
  const roles = require("./_roles");
  seat.kind = kind === "include" ? "agent" : kind;
  seat.status = "approved";
  seat.requestedKind = "";
  seat.requestStatus = "";
  seat.can = roles.stripHard(roles.resolveCan(seat.kind, seat.crew || seat.name, "approved"), seat);
  return { ok: true, person: typeof lib.publicPerson === "function" ? lib.publicPerson(seat) : seat };
}
function ownerOf(desk) {
  return ((desk && desk.people) || []).find((p) => p && p.role === "owner") || null;
}

function accountForSlug(slug, desk) {
  const accounts = lib.mem.accounts || [];
  if (desk && desk.accountId) {
    const byId = accounts.find((a) => a && a.id === desk.accountId);
    if (byId) return byId;
  }
  if (slug) {
    const byDesk = accounts.find((a) => a && (a.desks || []).indexOf(slug) >= 0);
    if (byDesk) return byDesk;
    const bySlug = accounts.find((a) => a && a.slug === slug);
    if (bySlug) return bySlug;
    if (!desk) {
      const byName = accounts.find((a) => a && lib.slugify(a.name) === slug);
      if (byName) return byName;
    }
  }
  return null;
}

function pinMatches(stored, hashed) {
  return !!(stored && hashed && stored === hashed);
}

function loginAccount(name, pin) {
  const slug = lib.slugify(name || "");
  const raw = String(pin || "");
  const hashed = raw ? lib.hashPin(raw) : "";
  if (!slug || !hashed) return { ok: false, status: 401, error: "Account name or code does not match." };
  const desk = (lib.mem.workspaces || []).find((w) => w && w.slug === slug) || null;
  if (desk && typeof lib.ensurePeople === "function") lib.ensurePeople(desk);
  const owner = ownerOf(desk);
  const acc = accountForSlug(slug, desk);
  // The account/desk code shortcut lands on the first owner seat, so it only counts while that seat is open
  // (not removed, waiting or denied). Otherwise the desk-code lookup below decides (an open seat holding the
  // code first). A legacy desk with no owner seat keeps the shortcut.
  const ownerShut = !!owner && (owner.status === "removed" || owner.status === "pending" || owner.status === "denied");
  const pinOk = !ownerShut && (pinMatches(acc && acc.pin, hashed) || pinMatches(desk && desk.pin, hashed) || pinMatches(owner && owner.pin, hashed));
  if (pinOk) {
    const account = acc || { name: (desk && (desk.biz || desk.name)) || slug, slug, desks: desk ? [desk.slug] : [], plan: "pro", pin: (desk && desk.pin) || (owner && owner.pin) || (acc && acc.pin) || hashed };
    return { ok: true, account, desk: desk || null, person: owner || null };
  }
  const found = lib.personOf({ headers: { "x-workspace": slug, "x-pin": raw } }, slug);
  if (found && found.person && found.person.role === "owner") return { ok: true, account: acc || { name: found.workspace.biz, slug, desks: [slug], plan: "pro" }, desk: found.workspace, person: found.person };
  if (found && found.pending) return { ok: false, status: 403, pending: true, error: "That seat is waiting on the owner." };
  if (found && found.person) return { ok: true, account: { name: found.person.name, slug, desks: [], plan: "desk" }, desk: found.workspace, person: found.person, memberLogin: true };
  return { ok: false, status: 401, error: "Account name or code does not match." };
}
// What a desk list may match for this seat: its own id on its own desk; for a helper seat only the
// account its own sign-in proved (acc, from homeAccount with the request), never a seat-stored account
// (the desk owner's or a third person's) nor an email that account or an owner seat claims.
function listHint(person, acc, slug) {
  if (!person) return {};
  const helper = !(person.role === "owner" || person.kind === "owner") && !/_owner$/.test(String(person.id || ""));
  const row = (lib.mem.workspaces || []).find((w) => w && (slug ? w.slug === slug : (w.people || []).indexOf(person) >= 0)) || null;
  const home = slug || (row && row.slug) || "";
  const given = (acc && acc.id) || "";
  const ownAcc = !!given && given !== lib.deskAccountIdOf(row) && (!person.accountId || person.accountId === given);
  const accountId = helper ? (ownAcc ? given : "") : (person.accountId || given);
  const email = helper && !ownAcc && lib.helperEmailClaimed(person.email, "") ? "" : person.email;
  return { id: person.id, name: person.name, email: email, pin: person.pin, accountId: accountId, slug: home };
}
function proHome(acc, person) {
  const plan = decoratePlan(acc);
  const feat = plan.features || {};
  const hint = listHint(person, acc);
  const mine = desksForPerson(hint);
  const desks = desksOfAccount(acc).map((w) => ({ slug: w.slug, name: w.biz || w.name || w.slug, people: (w.people || []).length }));
  return { ok: true, product: "aia", savedLogin: true, account: acc ? { id: acc.id, name: acc.name, slug: acc.slug, desks: acc.desks || [], plan: plan.plan, creator: !!(acc.creator || plan.plan === "dev") } : null, plan, plans: publicPlans(), active: plan.plan, you: typeof lib.publicPerson === "function" ? lib.publicPerson(person) : person, mine, desksOwned: mine.owned, desksMember: mine.member, desks, teams: feat.teamQueues ? [] : [], timeline: [], scheduled: [], pipes: [], locked: { teamQueues: !feat.teamQueues, timeline: !feat.timeline, pipes: !feat.pipes } };
}
function seatBill() { return { people: 0, extra: 0, extraPrice: 0, charged: false }; }
function teamQueues() { return []; }
function accountTimeline() { return { items: [], scheduled: [] }; }
module.exports = { PLANS, planOf, publicPlans, decoratePlan, switchPlan, seatBill, desksOfAccount, teamQueues, accountTimeline, loginAccount, proHome, desksForPerson, listHint, requestPermission, setPermission };
