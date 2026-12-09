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

if (failed) {
  console.error(failed + " failed");
  process.exit(1);
}
console.log("check-use-categories ok");
