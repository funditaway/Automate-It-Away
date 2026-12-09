#!/usr/bin/env node
require("./_env-guard");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
let failed = 0;
function fail(m) { failed += 1; console.error("FAIL " + m); }
function pass(m) { console.log("ok   " + m); }

const taxPath = path.join(root, "data", "use-categories.json");
if (!fs.existsSync(taxPath)) {
  fail("missing data/use-categories.json");
  process.exit(1);
}

let tax;
try { tax = JSON.parse(fs.readFileSync(taxPath, "utf8")); } catch (e) {
  fail("use-categories.json is not JSON");
  process.exit(1);
}

if (tax.title !== "AIA USE CATEGORIES") fail("title must be AIA USE CATEGORIES");
else pass("title");

const groups = tax.groups || [];
const expectGroups = [
  "general-desktop-mobile-sites",
  "features-design",
  "mobile-features-design",
  "email-newsletters",
  "responsible-technology"
];
expectGroups.forEach(function (id) {
  if (!groups.some(function (g) { return g.id === id; })) fail("missing group " + id);
  else pass("group " + id);
});

const mustHave = [
  "Activism",
  "Web Services & Applications",
  "Weird",
  "Best Use of AI",
  "Technical Achievement",
  "Best Mobile User Experience",
  "Independent Publishers",
  "Responsible AI",
  "Responsible Innovation"
];
const flat = [];
groups.forEach(function (g) {
  (g.categories || []).forEach(function (c) { flat.push(c); });
});
mustHave.forEach(function (label) {
  if (flat.indexOf(label) < 0) fail("missing category " + label);
  else pass("category " + label);
});
if (flat.length < 60) fail("expected 60+ categories, got " + flat.length);
else pass(flat.length + " categories");

const api = require(path.join(root, "api", "_use-categories.js"));
const pub = api.taxonomyPublic();
if (!pub.flat || pub.flat.length !== flat.length) fail("taxonomyPublic flat count");
else pass("taxonomyPublic flat");

const rows = api.normalizeList(["Best Use of AI", "not-a-real-category", "Web Services & Applications", "best-use-of-ai"]);
if (rows.length !== 2) fail("normalizeList should keep 2 known cats, got " + rows.length);
else pass("normalizeList dedupes");
if (rows[0].id !== "best-use-of-ai") fail("slug for Best Use of AI");
else pass("slug best-use-of-ai");
if (!api.matchesFilter(rows, "web-services-and-applications")) fail("matchesFilter web services");
else pass("matchesFilter");
const communityOnly = api.normalizeList(["Community"]);
if (api.matchesFilter(communityOnly, "community") !== true) fail("Community must match itself");
else pass("Community exact match");
if (api.matchesFilter(api.normalizeList(["Charitable & Non-Profit: Local & Community Organizations"]), "community")) {
  fail("Community filter must not match Charitable Local Community");
} else pass("Community filter stays exact");
if (api.matchesFilter(api.normalizeList(["Best Use of Animation or Motion Graphics"]), "best-use-of-ai")) {
  fail("Best Use of AI must not match Animation");
} else pass("Best Use of AI stays exact");

const packsApi = fs.readFileSync(path.join(root, "api", "_packs.js"), "utf8");
if (!packsApi.includes("_use-categories")) fail("_packs.js must require use categories");
else pass("_packs requires use categories");
if (!packsApi.includes("useCategories: useCategories.taxonomyPublic()")) fail("GET packs must return useCategories taxonomy");
else pass("GET packs returns taxonomy");
if (!/useCategories:\s*\[\s*"Community"/.test(packsApi) && !packsApi.includes('useCategories: ["Community"')) {
  fail("home pack should tag Community");
} else pass("official packs tagged");

const shop = fs.readFileSync(path.join(root, "market-shop.js"), "utf8");
if (!shop.includes("useCategorySelect") || !shop.includes("USE_FILTER")) fail("market-shop missing use category UI");
else pass("market use category UI");
if (!shop.includes("data-use-cat")) fail("market must expose use category chips");
else pass("market use category chips");
if (!shop.includes("&useCategory=")) fail("market must request useCategory");
else pass("market requests useCategory");
if (/id\.indexOf\(target\)|label\.indexOf\(target\)/.test(shop)) fail("packMatchesUse must not substring-match");
else pass("packMatchesUse is exact");
if (!shop.includes("loadShop(QUERY)") || !/use-cat[\s\S]*loadShop\(QUERY\)/.test(shop)) fail("use-cat change must reload catalog");
else pass("use-cat reloads catalog");
if (!shop.includes("pack-rows-heading")) fail("results heading needs a stable id");
else pass("pack-rows-heading");
if (!/QUERY\s*=\s*q[\s\S]*marketQuery\(/.test(shop) && !/QUERY\s*=\s*q;\s*\n\s*history\.replaceState[\s\S]*marketQuery\(/.test(shop)) {
  fail("submit must set QUERY before marketQuery");
} else pass("submit sets QUERY before URL");
if (!shop.includes("SHOP_REQ") || !shop.includes("req !== SHOP_REQ")) fail("loadShop must drop stale responses");
else pass("stale shop responses dropped");
if (!shop.includes("liveSearchText")) fail("category change must read live search text");
else pass("live search text kept on category change");

if (failed) {
  console.error(failed + " failed");
  process.exit(1);
}
console.log("check-use-categories ok");
