#!/usr/bin/env node
// Turns a recording into the finished How-to video: captions burned in below
// the phone screen, the voice lines laid on at the step times, a poster image
// and a captions file (.vtt) with the same words.
// Usage: WATCH_WORK=/tmp/watch node scripts/watch/build.js drop-work
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const T = require("./tutorials");

const slug = process.argv[2];
const t = T[slug];
if (!t) { console.error("Unknown video: " + slug); process.exit(1); }
const work = path.join(process.env.WATCH_WORK || "/tmp/watch", slug);
const outDir = path.join(__dirname, "..", "..", "watch", "video");
const voice = JSON.parse(fs.readFileSync(path.join(work, "voice.json"), "utf8"));
const timing = JSON.parse(fs.readFileSync(path.join(work, "timing.json"), "utf8"));
const lines = [t.title].concat(t.steps);
voice.forEach(function (v, i) { if (v.text !== lines[i]) throw new Error("Voice line " + i + " does not match: " + v.text); });

const VW = 540, VH = 1168, BAR = 150, TH = VH + BAR;
const starts = timing.marks;
const ends = starts.slice(1).concat([timing.end]);

function assTime(s) {
  const cs = Math.round(s * 100);
  const h = Math.floor(cs / 360000), m = Math.floor(cs / 6000) % 60, sec = Math.floor(cs / 100) % 60, c = cs % 100;
  return h + ":" + String(m).padStart(2, "0") + ":" + String(sec).padStart(2, "0") + "." + String(c).padStart(2, "0");
}
function vttTime(s) {
  const ms = Math.round(s * 1000);
  const m = Math.floor(ms / 60000), sec = Math.floor(ms / 1000) % 60, r = ms % 1000;
  return "00:" + String(m).padStart(2, "0") + ":" + String(sec).padStart(2, "0") + "." + String(r).padStart(3, "0");
}

const ass = [
  "[Script Info]", "ScriptType: v4.00+", "PlayResX: " + VW, "PlayResY: " + TH, "WrapStyle: 0", "",
  "[V4+ Styles]",
  "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
  "Style: Step,Noto Sans,30,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,28,28,0,1",
  "Style: Title,Noto Sans,36,&H0006A0F5,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,5,28,28,0,1",
  "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"
];
lines.forEach(function (text, i) {
  ass.push("Dialogue: 0," + assTime(starts[i]) + "," + assTime(ends[i]) + "," + (i === 0 ? "Title" : "Step") + ",,0,0,0,,{\\an5\\pos(" + VW / 2 + "," + (VH + BAR / 2) + ")}" + text);
});
const assFile = path.join(work, "captions.ass");
fs.writeFileSync(assFile, ass.join("\n") + "\n");

const vtt = ["WEBVTT", ""];
lines.forEach(function (text, i) { vtt.push(String(i + 1), vttTime(starts[i]) + " --> " + vttTime(ends[i]), text, ""); });
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, slug + ".vtt"), vtt.join("\n"));

// Every frame must be the same size, or ffmpeg stalls on the concat list. Resize any odd one out.
function jpegSize(file) {
  const b = fs.readFileSync(file);
  for (let i = 2; i < b.length - 9;) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xc3) return b.readUInt16BE(i + 7) + "x" + b.readUInt16BE(i + 5);
    i += 2 + b.readUInt16BE(i + 2);
  }
  return "";
}
const frameFiles = fs.readFileSync(timing.raw, "utf8").split("\n").filter(function (l) { return l.indexOf("file '") === 0; }).map(function (l) { return l.slice(6, -1); });
const sizes = {};
frameFiles.forEach(function (f) { const z = jpegSize(f); sizes[f] = z; sizes["#" + z] = (sizes["#" + z] || 0) + 1; });
const common = Object.keys(sizes).filter(function (k) { return k[0] === "#"; }).sort(function (a, b) { return sizes[b] - sizes[a]; })[0].slice(1);
frameFiles.forEach(function (f) {
  if (sizes[f] === common) return;
  const tmp = f + ".fix.jpg";
  execFileSync("ffmpeg", ["-y", "-v", "error", "-i", f, "-vf", "scale=" + common.replace("x", ":"), "-q:v", "2", tmp]);
  fs.renameSync(tmp, f);
});

const args = ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", timing.raw];
voice.forEach(function (v) { args.push("-i", v.file); });
const fv = "[0:v]fps=24,trim=0:" + timing.end + ",setpts=PTS-STARTPTS,scale=" + VW + ":" + VH + ":flags=lanczos,pad=" + VW + ":" + TH + ":0:0:color=0x0d4f4f,subtitles=" + assFile + "[v]";
const fa = voice.map(function (v, i) { const d = Math.round(starts[i] * 1000) + 150; return "[" + (i + 1) + ":a]adelay=" + d + "|" + d + "[a" + i + "]"; }).join(";") +
  ";" + voice.map(function (v, i) { return "[a" + i + "]"; }).join("") + "amix=inputs=" + voice.length + ":normalize=0,apad,atrim=0:" + timing.end + "[a]";
const mp4 = path.join(outDir, slug + ".mp4");
args.push("-filter_complex", fv + ";" + fa, "-map", "[v]", "-map", "[a]",
  "-c:v", "libx264", "-preset", "slow", "-crf", "30", "-maxrate", "320k", "-bufsize", "640k", "-pix_fmt", "yuv420p", "-profile:v", "main", "-tune", "stillimage",
  "-c:a", "aac", "-b:a", "48k", "-ac", "1", "-ar", "24000", "-movflags", "+faststart", mp4);
execFileSync("ffmpeg", args, { stdio: "inherit" });

// Poster: the moment the title is on screen.
const poster = path.join(outDir, slug + ".jpg");
execFileSync("ffmpeg", ["-y", "-v", "error", "-ss", String(Math.max(0.5, starts[1] - 0.4)), "-i", mp4, "-frames:v", "1", "-q:v", "5", poster], { stdio: "inherit" });

const dur = parseFloat(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mp4]).toString());
console.log(slug + ": " + dur.toFixed(1) + "s · " + (fs.statSync(mp4).size / 1024).toFixed(0) + " KB · poster " + (fs.statSync(poster).size / 1024).toFixed(0) + " KB");
