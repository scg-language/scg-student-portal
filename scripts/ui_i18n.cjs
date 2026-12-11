#!/usr/bin/env node
/* 学生の画面（index.html）の文言の訳（7言語＝zh・ne・my・si・bn・vi・uz）。2026-12-11〜
 * 作り方は survey_i18n.cjs と同じ3段（Sonnet → Opus → Fable）。作業は _scratch/20261211-ui-i18n/（git 対象外）。
 *
 *   node scripts/ui_i18n.cjs extract                 … i18n.js の ja・en を strings.json に抜く。
 *                                                      アンケートの訳（survey-langs.js の ui）にある文は reuse.json へ（訳し直さない＝言葉をそろえる）
 *   node scripts/ui_i18n.cjs check <段>              … <段>_<言語>.json を検査だけする（例 s1）
 *   node scripts/ui_i18n.cjs build <段>              … 検査してから src/assets/ui-langs.js を書く
 *
 * ui-langs.js は生成物。手で直さない。読み込みの順＝i18n.js → ui-langs.js。
 * I18N[言語] に訳を入れ、LANGS の ready を立てる＝ポータル全体がその言語になる（2026-12-11 きあ。11/23 の「お知らせ・アンケートだけ」を変えた）。
 */
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..");
const WORK = path.join(ROOT, "_scratch", "20261211-ui-i18n");
const LANGS7 = ["zh", "ne", "my", "si", "bn", "vi", "uz"];
// 訳さないキー（どの言語でも同じ文）
const FIXED = { "nt.lang": null };

function loadI18n() {
  const src = fs.readFileSync(path.join(ROOT, "src/assets/i18n.js"), "utf8");
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(src + "\n;globalThis.__I = I18N; globalThis.__L = LANGS;", ctx);
  return { I18N: ctx.__I, LANGS: ctx.__L };
}
function loadSvUi() {
  const src = fs.readFileSync(path.join(ROOT, "src/assets/survey-langs.js"), "utf8");
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext("var SURVEYS = [];\n" + src, ctx);
  return ctx.SV_UI || {};
}
const holes = s => (String(s).match(/\{[A-Za-z]+\}/g) || []).sort().join(",");
const nl = s => (String(s).match(/\n/g) || []).length;

function extract() {
  const { I18N } = loadI18n();
  const sv = loadSvUi();
  fs.mkdirSync(WORK, { recursive: true });
  const items = [], reuse = {};
  LANGS7.forEach(c => reuse[c] = {});
  for (const id of Object.keys(I18N.ja)) {
    if (id in FIXED) continue;
    const all = LANGS7.every(c => sv[c] && sv[c][id] != null);
    if (all) { LANGS7.forEach(c => reuse[c][id] = sv[c][id]); continue; }
    items.push({ id, ja: I18N.ja[id], en: I18N.en[id] });
  }
  fs.writeFileSync(path.join(WORK, "strings.json"), JSON.stringify({ count: items.length, items }, null, 1));
  fs.writeFileSync(path.join(WORK, "reuse.json"), JSON.stringify(reuse, null, 1));
  console.log("訳す文 " + items.length + "／使い回す文 " + Object.keys(reuse.zh).length + "／訳さない " + Object.keys(FIXED).length);
}

function checkStage(stage) {
  const { items } = JSON.parse(fs.readFileSync(path.join(WORK, "strings.json"), "utf8"));
  const out = {}, errs = [];
  for (const c of LANGS7) {
    const f = path.join(WORK, stage + "_" + c + ".json");
    if (!fs.existsSync(f)) { errs.push(c + ": ファイルが無い"); continue; }
    let d;
    try { d = JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { errs.push(c + ": JSON が読めない " + e.message); continue; }
    const want = new Set(items.map(i => i.id));
    for (const k of Object.keys(d)) if (!want.has(k)) errs.push(c + ": 余計な id " + k);
    for (const it of items) {
      const v = d[it.id];
      if (typeof v !== "string" || !v.trim()) { errs.push(c + ": 無い " + it.id); continue; }
      if (holes(v) !== holes(it.ja)) errs.push(c + ": 差し込みが違う " + it.id + " [" + holes(v) + "] ≠ [" + holes(it.ja) + "]");
      if (nl(v) !== nl(it.ja)) errs.push(c + ": 改行の数が違う " + it.id);
      if (/\$\{|\}\(/.test(v)) errs.push(c + ": ルビの記法が残っている " + it.id);
    }
    if (d["ex.wd"] && d["ex.wd"].split(",").length !== 7) errs.push(c + ": ex.wd が7つでない");
    if (d["ex.mn"] && d["ex.mn"].split(",").length !== 12) errs.push(c + ": ex.mn が12でない");
    out[c] = d;
  }
  return { out, errs, items };
}

function build(stage) {
  const { out, errs } = checkStage(stage);
  if (errs.length) { console.log(errs.join("\n")); console.log("NG " + errs.length + "件。書かない"); process.exit(1); }
  const { I18N } = loadI18n();
  const reuse = JSON.parse(fs.readFileSync(path.join(WORK, "reuse.json"), "utf8"));
  const data = {};
  for (const c of LANGS7) {
    const d = {};
    for (const id of Object.keys(I18N.ja)) {
      if (id in FIXED) d[id] = I18N.ja[id];
      else if (reuse[c][id] != null) d[id] = reuse[c][id];
      else d[id] = out[c][id];
    }
    data[c] = d;
  }
  const js = "/* 学生の画面の文言の訳（7言語＝zh・ne・my・si・bn・vi・uz）。2026-12-11〜\n" +
    " * 🔴 生成物。手で直さない。直すときは _scratch/20261211-ui-i18n の訳を直して `node scripts/ui_i18n.cjs build " + stage + "`。\n" +
    " * 訳は Claude が3段（Sonnet → Opus → Fable）で作った。正しさは担保しない（CLAUDE.md の「訳は Claude が作る」）。\n" +
    " * アンケートの画面と同じ文は survey-langs.js の ui をそのまま使った（言葉をそろえるため）。\n" +
    " * 読み込みの順＝i18n.js → このファイル。I18N に言語を足し、LANGS の ready を立てる。学生の情報は入っていない。 */\n" +
    "(function () {\n  \"use strict\";\n  var DATA = " + JSON.stringify(data) + ";\n" +
    "  Object.keys(DATA).forEach(function (c) {\n" +
    "    I18N[c] = DATA[c];\n" +
    "    for (var i = 0; i < LANGS.length; i++) if (LANGS[i].code === c) LANGS[i].ready = true;\n" +
    "  });\n})();\n";
  fs.writeFileSync(path.join(ROOT, "src/assets/ui-langs.js"), js);
  console.log("書いた src/assets/ui-langs.js（" + LANGS7.length + "言語 × " + Object.keys(I18N.ja).length + "）");
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === "extract") extract();
else if (cmd === "check") { const { errs } = checkStage(arg); console.log(errs.length ? errs.join("\n") + "\nNG " + errs.length : "OK"); process.exit(errs.length ? 1 : 0); }
else if (cmd === "build") build(arg);
else { console.log("使い方: extract | check <段> | build <段>"); process.exit(1); }
