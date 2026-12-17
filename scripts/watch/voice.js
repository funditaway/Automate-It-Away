#!/usr/bin/env node
// Makes the voiceover lines for one How-to video with piper (free, runs on
// this machine). Voice: en_US-ljspeech-high (LJ Speech, public domain data;
// rhasspy/piper-voices is MIT). Usage:
//   PIPER=/path/to/piper PIPER_VOICE=/path/en_US-ljspeech-high.onnx \
//   WATCH_WORK=/tmp/watch node scripts/watch/voice.js drop-work
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const T = require("./tutorials");

const slug = process.argv[2];
const t = T[slug];
if (!t) { console.error("Unknown video: " + slug); process.exit(1); }
const piper = process.env.PIPER || "piper";
const model = process.env.PIPER_VOICE;
const work = path.join(process.env.WATCH_WORK || "/tmp/watch", slug);
if (!model) { console.error("Set PIPER_VOICE to the .onnx voice file."); process.exit(1); }
fs.mkdirSync(work, { recursive: true });

const lines = [t.title].concat(t.steps);
const out = lines.map(function (text, i) {
  const file = path.join(work, "line-" + i + ".wav");
  execFileSync(piper, ["-m", model, "-f", file, "--sentence-silence", "0.1"], { input: text, stdio: ["pipe", "ignore", "ignore"] });
  const dur = parseFloat(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString());
  return { text: text, file: file, dur: dur };
});
fs.writeFileSync(path.join(work, "voice.json"), JSON.stringify(out, null, 2));
console.log(slug + ": " + out.length + " lines, " + out.reduce(function (a, l) { return a + l.dur; }, 0).toFixed(1) + "s of voice");
