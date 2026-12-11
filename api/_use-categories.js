const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "..", "data", "use-categories.json");

let cached = null;

function loadRaw() {
  if (cached) return cached;
  const raw = fs.readFileSync(FILE, "utf8");
  cached = JSON.parse(raw);
  return cached;
}

function slugify(label) {
  return String(label || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function flatten(taxonomy) {
  const tax = taxonomy || loadRaw();
  const rows = [];
  (tax.groups || []).forEach(function (group) {
    (group.categories || []).forEach(function (label) {
      rows.push({
        id: slugify(label),
        label: label,
        groupId: group.id,
        groupLabel: group.label
      });
    });
  });
  return rows;
}

function byId() {
  const map = Object.create(null);
  flatten().forEach(function (row) {
    map[row.id] = row;
    map[slugify(row.label)] = row;
  });
  return map;
}

function taxonomyPublic() {
  const tax = loadRaw();
  return {
    title: tax.title || "AIA USE CATEGORIES",
    version: tax.version || 1,
    note: tax.note || "",
    groups: (tax.groups || []).map(function (group) {
      return {
        id: group.id,
        label: group.label,
        categories: (group.categories || []).map(function (label) {
          return { id: slugify(label), label: label };
        })
      };
    }),
    flat: flatten(tax)
  };
}

function normalizeOne(value, map) {
  if (value == null || value === "") return null;
  if (typeof value === "object") {
    const fromObj = normalizeOne(value.id || value.label || value.name, map);
    return fromObj;
  }
  const text = String(value).trim();
  if (!text) return null;
  const hit = map[slugify(text)] || map[text.toLowerCase()];
  if (!hit) return null;
  return {
    id: hit.id,
    label: hit.label,
    groupId: hit.groupId,
    groupLabel: hit.groupLabel
  };
}

function normalizeList(input) {
  const map = byId();
  const raw = Array.isArray(input)
    ? input
    : (input == null || input === "" ? [] : String(input).split(/[,;|]/));
  const out = [];
  const seen = Object.create(null);
  raw.forEach(function (item) {
    const row = normalizeOne(item, map);
    if (!row || seen[row.id]) return;
    seen[row.id] = true;
    out.push(row);
  });
  return out;
}

function labelsOf(rows) {
  return (rows || []).map(function (r) { return r.label; });
}

function idsOf(rows) {
  return (rows || []).map(function (r) { return r.id; });
}

function blobOf(rows) {
  return (rows || []).map(function (r) {
    return [r.id, r.label, r.groupId, r.groupLabel].join(" ");
  }).join(" ").toLowerCase();
}

function matchesFilter(rows, filter) {
  const want = slugify(filter);
  if (!want) return true;
  return (rows || []).some(function (r) {
    return r.id === want || slugify(r.groupId) === want || slugify(r.groupLabel) === want;
  });
}

module.exports = {
  FILE: FILE,
  loadRaw: loadRaw,
  slugify: slugify,
  flatten: flatten,
  taxonomyPublic: taxonomyPublic,
  normalizeList: normalizeList,
  labelsOf: labelsOf,
  idsOf: idsOf,
  blobOf: blobOf,
  matchesFilter: matchesFilter
};
