"use strict";
// Queue Q1a pins the current desk.html content (header + in-place picker shell) for
// all former size/freeze checks, including squash-landed trees.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const BYTES = 35533;
const SHA256 = "e549a432fbad90b3bd7980e1a3f00d46c90defd2986d4b1e23fbc232414f4f1c";
function check(root) {
  try {
    const b = fs.readFileSync(path.join(root, "desk.html"));
    return b.length === BYTES && crypto.createHash("sha256").update(b).digest("hex") === SHA256;
  } catch (e) { return false; }
}
module.exports = { BYTES, SHA256, check };
