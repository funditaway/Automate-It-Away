"use strict";
// Queue Q1a pins the current desk.html content (header + in-place picker shell) for
// all former size/freeze checks, including squash-landed trees.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const BYTES = 35501;
const SHA256 = "298edf01bbc34a87b97599eac58e10174e1c4821188655d3f2befa7299fca9f1";
function check(root) {
  try {
    const b = fs.readFileSync(path.join(root, "desk.html"));
    return b.length === BYTES && crypto.createHash("sha256").update(b).digest("hex") === SHA256;
  } catch (e) { return false; }
}
module.exports = { BYTES, SHA256, check };
