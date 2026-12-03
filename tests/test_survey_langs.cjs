/* アンケートの訳（assets/survey-langs.js）の見張り。通信なし・ダミーなし（定義と訳だけ）。
 *   node tests/test_survey_langs.cjs
 * 見ること：
 *   1. 12月の進路アンケートの、学生に見せる文の全部に7言語がそろっている（sl＝職員の画面だけ、は除く）
 *   2. 差し込み（{n} など）と <br> が日本語と同じ／ルビの記法（${…}(…)）が訳に混ざっていない
 *   3. 訳を足しても、保存する値（v）・質問のキー（k）・ja/jy/en は1文字も変わらない
 *   4. フォームの決まり文句と、アンケートの画面の文（SV_UI）が7言語そろっている
 *   5. ほかのアンケートの定義には訳を足していない
 *   6. index.html と見本が、survey-form.js のあとに survey-langs.js を読む／ポータルの I18N に7言語を足していない */
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const repo = path.resolve(__dirname, "..");
const LANGS = ["zh", "ne", "my", "si", "bn", "vi", "uz"];
const KEY = "shinro_2026_dec_v1";
let ok = 0, ng = 0;
function check(name, cond, info) { if (cond) ok++; else { ng++; console.log("NG", name, info === undefined ? "" : info); } }

function load(withLangs) {
  const c = { console };
  c.globalThis = c; vm.createContext(c);
  const run = f => vm.runInContext(fs.readFileSync(path.join(repo, "src/assets", f), "utf8"), c, { filename: f });
  run("i18n.js"); run("surveys.js"); run("survey-form.js");
  if (withLangs) run("survey-langs.js");
  // ★SURVEYS・I18N は const＝globalThis に載らない。ページと同じ形で読ませてから、名前で取り出す
  //   （先に globalThis へ載せると、survey-langs.js が const を見つけられない不具合を見逃す。12/4 に踏んだ）
  vm.runInContext("globalThis.SURVEYS = SURVEYS; globalThis.I18N = I18N;", c);
  return c;
}
const before = load(false), after = load(true);

// 1・2
const dec = after.SURVEYS.find(s => s.key === KEY);
check("dec がある", !!dec);
const holes = s => (String(s).match(/\{[a-z]+\}|<br\s*\/?>/gi) || []).sort().join(",");
let strings = 0;
(function walk(o, id) {
  if (Array.isArray(o)) { o.forEach((x, i) => walk(x, id + "." + ((x && (x.k || x.v || x.key)) || i))); return; }
  if (!o || typeof o !== "object") return;
  if (typeof o.ja === "string" && !/\.sl$/.test(id)) {
    strings++;
    for (const L of LANGS) {
      check("訳がある " + id + " " + L, typeof o[L] === "string" && o[L].trim() !== "", o[L]);
      if (typeof o[L] !== "string") continue;
      check("差し込みが同じ " + id + " " + L, holes(o[L]) === holes(o.ja), holes(o.ja) + " → " + holes(o[L]));
      check("ルビの記法なし " + id + " " + L, !/\$\{/.test(o[L]));
      if (L === "uz") check("ウズベク語のアポストロフィは ASCII " + id, !/[ʻʼ‘’]/.test(o[L]), o[L]);
    }
  }
  for (const k of Object.keys(o)) { if (["ja", "jy", "en", ...LANGS].includes(k)) continue; const v = o[k]; if (v && typeof v === "object") walk(v, id ? id + "." + k : k); }
})(dec, "");
check("学生に見せる文の数（定義が増えたら訳も足す）", strings === 194, strings);

// 3
const strip = def => JSON.stringify(def, (k, v) => (LANGS.includes(k) ? undefined : v));
const decBefore = before.SURVEYS.find(s => s.key === KEY);
check("訳を足しても、値・キー・ja/jy/en は同じ", strip(dec) === strip(decBefore));

// 4
const F = after.SurveyForm;
for (const L of LANGS) {
  check("決まり文句 " + L, after.SV_UI && after.SV_UI[L], L);
  const m = F.validate(dec, {}, { lang: L });
  check("断る文が訳 " + L, m.errors.length > 0 && !/[ぁ-ん]/.test(m.errors[0].message) && !/Please/.test(m.errors[0].message), m.errors[0] && m.errors[0].message);
  const svKeys = Object.keys(before.I18N.ja).filter(k => /^sv\./.test(k));
  for (const k of svKeys) check("画面の文 " + L + " " + k, after.SV_UI[L] && typeof after.SV_UI[L][k] === "string" && after.SV_UI[L][k].trim() !== "", k);
}

// 5
for (const def of after.SURVEYS) {
  if (def.key === KEY) continue;
  const d0 = before.SURVEYS.find(s => s.key === def.key);
  check("ほかの定義はそのまま " + def.key, JSON.stringify(def) === JSON.stringify(d0));
}

// 6
const idx = fs.readFileSync(path.join(repo, "src/index.html"), "utf8");
const pv = fs.readFileSync(path.join(repo, "src/career-survey-dec-preview.html"), "utf8");
for (const [name, html] of [["index.html", idx], ["見本", pv]]) {
  const a = html.indexOf('src="assets/survey-form.js"'), b = html.indexOf('src="assets/survey-langs.js"');
  check(name + " が survey-form.js のあとに survey-langs.js を読む", a > 0 && b > a);
}
for (const L of LANGS) check("ポータルの I18N に " + L + " を足していない", !after.I18N[L]);

console.log(JSON.stringify({ ok, ng }));
process.exit(ng ? 1 : 0);
