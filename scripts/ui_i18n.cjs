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

/* 検分の1枚（HTML 1枚・JS は表示と「へん」の印だけ・外への通信なし）。アンケートの訳の検分（survey_i18n.cjs review）と同じ形。
 *   node scripts/ui_i18n.cjs review <段> <out.html>
 * 言語ごとのタブ。行＝日本語（もと・英語）→ 訳 → 訳を日本語に戻した文（bt_<言語>.json）。へんな行に印と備考を付けて、まとめてコピーできる。
 * アンケートの画面と同じ文（reuse）は、アンケートの訳の検分で見るので、ここには出さない */
function groupOf(id) {
  if (/^(login|err|app|lang)\./.test(id)) return "ログイン・全体";
  if (/^pw\./.test(id)) return "パスワードを決める・変える";
  if (/^(home|hero|tile|tab)\./.test(id)) return "ホーム・下のタブ";
  if (/^(menu|my)\./.test(id)) return "メニュー（見本の画面を含む）";
  if (/^(q|r)\./.test(id)) return "テスト";
  if (/^sv\./.test(id)) return "アンケート";
  if (/^ex\./.test(id)) return "しけんの ひ";
  if (/^(set|sheet|nt)\./.test(id)) return "マイ（設定）";
  return "その他";
}
function review(stage, out) {
  const { items } = JSON.parse(fs.readFileSync(path.join(WORK, "strings.json"), "utf8"));
  const ORDER = ["ログイン・全体", "パスワードを決める・変える", "ホーム・下のタブ", "マイ（設定）", "テスト", "アンケート", "しけんの ひ", "メニュー（見本の画面を含む）", "その他"];
  const rows = items.map(i => ({ id: i.id, where: groupOf(i.id), ja: i.ja, en: i.en }))
    .sort((a, b) => ORDER.indexOf(a.where) - ORDER.indexOf(b.where));
  const NAMES = { zh: "中文（中国語）", ne: "नेपाली（ネパール語）", my: "မြန်မာ（ミャンマー語）", si: "සිංහල（シンハラ語）", bn: "বাংলা（ベンガル語）", vi: "Tiếng Việt（ベトナム語）", uz: "Oʻzbekcha（ウズベク語）" };
  const read = f => { try { return JSON.parse(fs.readFileSync(path.join(WORK, f), "utf8")); } catch (e) { return {}; } };
  const data = { items: rows, langs: LANGS7.map(L => ({ code: L, name: NAMES[L], tr: read(stage + "_" + L + ".json"), bt: read("bt_" + L + ".json"), s1: read("s1_" + L + ".json"),
    notes: (() => { try { return fs.readFileSync(path.join(WORK, "notes_" + L + ".md"), "utf8"); } catch (e) { return ""; } })() })) };
  const esc = x => JSON.stringify(x).replace(/</g, "\\u003c");
  const html = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>学生ポータル 学生の画面 — 訳の検分</title>
<style>
body{font-family:system-ui,"Yu Gothic UI","Meiryo",sans-serif;margin:0;background:#f4f6f9;color:#14202b;font-size:15px}
header{background:#20375a;color:#fff;padding:16px 20px}header h1{margin:0 0 6px;font-size:20px}header p{margin:0;font-size:13px;line-height:1.7;color:#e6edf7}
nav{position:sticky;top:0;background:#fff;border-bottom:1px solid #cfd8e3;padding:8px 12px;display:flex;gap:6px;flex-wrap:wrap;z-index:2;align-items:center}
nav button{font:inherit;border:1px solid #8aa0b8;background:#fff;border-radius:99px;padding:6px 12px;cursor:pointer}nav button[aria-pressed=true]{background:#20375a;color:#fff;border-color:#20375a}
nav .sp{flex:1}nav .tool{border-radius:8px}
main{max-width:1180px;margin:0 auto;padding:12px}
.row{display:grid;grid-template-columns:130px 1fr 1fr 1fr 54px;gap:10px;background:#fff;border:1px solid #d6dee8;border-radius:8px;padding:10px;margin:6px 0;align-items:start}
.row.bad{border-color:#d9822b;background:#fff6ec}
.row .id{font-size:11px;color:#5b6b7b;word-break:break-all}
.row .ja{white-space:pre-wrap}.row .ja small{display:block;margin-top:4px;color:#5b6b7b;font-size:12px}
.row .tr{white-space:pre-wrap;font-size:16px}.row .bt{white-space:pre-wrap;color:#3d4b59}
.row .s1{display:block;margin-top:6px;font-size:12px;color:#8a6d00}
.row label{display:flex;flex-direction:column;align-items:center;font-size:12px;cursor:pointer}.row input{width:20px;height:20px}
.head{background:transparent;border:0;font-size:12px;color:#5b6b7b;font-weight:700}
.sec{margin:18px 0 4px;font-weight:700;color:#20375a}
details.notes{background:#fff;border:1px solid #d6dee8;border-radius:8px;padding:10px 14px;margin:8px 0}details.notes pre{white-space:pre-wrap;font-family:inherit;font-size:13px}
#copied{color:#1a7f37;font-size:13px}
.row .memo{grid-column:1/-1;display:none}.row.bad .memo{display:block}
.row .memo span{display:block;font-size:12px;color:#8a4b00;font-weight:700;margin-bottom:3px}
.row .memo textarea{width:100%;box-sizing:border-box;min-height:56px;font:inherit;font-size:16px;padding:6px 8px;border:1px solid #d9822b;border-radius:6px;background:#fff}
@media(max-width:800px){.row{grid-template-columns:1fr}.head{display:none}}
</style></head><body>
<header><h1>学生ポータル 学生の画面 — 訳の検分（7言語）</h1>
<p>ログイン・パスワード・ホーム・テスト・設定などの画面の文（2026-12-11 公開）。3段で作った訳です（Sonnet が訳す → Opus が見直して直す → Fable が最後に確かめる）。<b>訳の正しさは担保しません。</b>
アンケートの画面と同じ文は、アンケートの訳の検分で見るので、ここには出していません。<br>
いちばん右の「へん」に印を付けると、下に<b>備考欄</b>が出ます。「母国語ならこう書く」や、どこが変かを書いてください（母国語のままで大丈夫）。「印をコピー」で Claude に貼ってください。印と備考はこの PC のブラウザにだけ残ります。<br>
「日本語に戻した文」は、訳を AI が日本語に訳し戻したもの＝意味がずれていないかの目安です。ネイティブの先生に見てもらうときは「訳」の列を見せてください。
茶色の小さい字＝1段目（Sonnet）から変わった行の、もとの訳。{n} などは、画面で数字や名前に置きかわる所です。</p></header>
<nav id="tabs"></nav>
<main><details class="notes" id="notes"><summary>この言語の見直しメモ（直したところ・不確か）</summary><pre id="notes-body"></pre></details><div id="list"></div></main>
<script>
"use strict";
var D=${esc(data)};
var cur=D.langs[0].code, KEY="ui_i18n_review_v1";
var marks={},memos={};try{marks=JSON.parse(localStorage.getItem(KEY)||"{}");memos=JSON.parse(localStorage.getItem(KEY+"_memo")||"{}")}catch(e){}
function save(){try{localStorage.setItem(KEY,JSON.stringify(marks));localStorage.setItem(KEY+"_memo",JSON.stringify(memos))}catch(e){}}
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
function tabs(){var n=document.getElementById("tabs");n.replaceChildren();
 D.langs.forEach(function(l){var b=el("button",null,l.name+"（"+Object.keys(marks).filter(function(k){return k.indexOf(l.code+"|")===0&&marks[k]}).length+"）");b.setAttribute("aria-pressed",String(l.code===cur));b.onclick=function(){cur=l.code;draw()};n.append(b)});
 n.append(el("span","sp"));
 var c=el("button","tool","印をコピー（この言語）");c.onclick=function(){copy(false)};n.append(c);
 var a=el("button","tool","印をコピー（全部）");a.onclick=function(){copy(true)};n.append(a);
 var s=el("span",null,"");s.id="copied";n.append(s);}
function copy(all){var out=[];D.langs.forEach(function(l){if(!all&&l.code!==cur)return;D.items.forEach(function(it){if(marks[l.code+"|"+it.id])out.push("["+l.code+"] "+it.id+"\\n  日本語: "+it.ja+"\\n  訳: "+(l.tr[it.id]||"")+"\\n  戻した文: "+(l.bt[it.id]||"")+(memos[l.code+"|"+it.id]?"\\n  備考: "+memos[l.code+"|"+it.id]:""))})});
 var t=out.length?("学生ポータルの画面の訳で、へんだと思った所（"+out.length+"件）\\n\\n"+out.join("\\n\\n")):"（印はありません）";
 (navigator.clipboard?navigator.clipboard.writeText(t):Promise.reject()).then(function(){document.getElementById("copied").textContent="コピーしました（"+out.length+"件）"},function(){prompt("コピーしてください",t)});}
function draw(){tabs();var l=D.langs.find(function(x){return x.code===cur});
 document.getElementById("notes-body").textContent=l.notes||"（メモなし）";
 var list=document.getElementById("list");list.replaceChildren();
 var h=el("div","row head");["id","日本語（もと）・英語","訳","日本語に戻した文","へん"].forEach(function(x){h.append(el("div",null,x))});list.append(h);
 var sec="";
 D.items.forEach(function(it){if(it.where!==sec){list.append(el("div","sec",it.where));sec=it.where}
  var k=cur+"|"+it.id,r=el("div","row"+(marks[k]?" bad":""));
  var ja=el("div","ja",it.ja);ja.append(el("small",null,it.en||""));
  var tr=el("div","tr",l.tr[it.id]||"（なし）");tr.lang=cur;
  if(l.s1[it.id]&&l.s1[it.id]!==l.tr[it.id]){var o=el("span","s1","1段目: "+l.s1[it.id]);o.lang=cur;tr.append(o)}
  var lb=el("label"),cb=el("input");cb.type="checkbox";cb.checked=!!marks[k];cb.onchange=function(){marks[k]=cb.checked;if(!cb.checked)delete marks[k];save();r.className="row"+(cb.checked?" bad":"");tabs()};lb.append(cb,el("span",null,"へん"));
  var m=el("label","memo");m.append(el("span",null,"備考：母国語ならどう書くか・どこが変か"));var ta=el("textarea");ta.lang=cur;ta.value=memos[k]||"";ta.oninput=function(){if(ta.value.trim())memos[k]=ta.value;else delete memos[k];save()};m.append(ta);
  cb.addEventListener("change",function(){if(cb.checked)ta.focus()});
  r.append(el("div","id",it.id),ja,tr,el("div","bt",l.bt[it.id]||"—"),lb,m);list.append(r)});}
draw();
</script></body></html>`;
  fs.writeFileSync(out, html, "utf8");
  console.log("書いた " + out);
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === "extract") extract();
else if (cmd === "check") { const { errs } = checkStage(arg); console.log(errs.length ? errs.join("\n") + "\nNG " + errs.length : "OK"); process.exit(errs.length ? 1 : 0); }
else if (cmd === "build") build(arg);
else if (cmd === "review") review(arg || "s3", process.argv[4]);
else { console.log("使い方: extract | check <段> | build <段> | review <段> <out.html>"); process.exit(1); }
