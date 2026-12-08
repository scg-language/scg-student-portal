/* 進路アンケート（shinro_2026_dec_v1）の訳：文を抜き出す／訳を戻す（2026-12-04）
 *   node scripts/survey_i18n.cjs extract <out.json>
 *       訳す文を1本の JSON に。id は定義の中の道筋（質問は k、選択肢は v で呼ぶ）＝並べ替えても変わらない
 *       ほかに、フォームの決まり文句（survey-form.js の MESSAGES.ja）と、アンケートの画面の文（i18n.js の sv.*）も入れる
 *   node scripts/survey_i18n.cjs check <translations.json>
 *       訳の JSON（{ id: { zh, ne, my, si, bn, vi, uz } }）が、全部の id・全部の言語をそろえているか・{…} の差し込みが同じかを見る
 * 訳を surveys.js などへ書き込むのは、この道筋で id を引いて、各言語のキーを足すだけ（ja/jy/en・選択肢の値 v は変えない）。
 * 学生の情報は使わない（定義と画面の文だけ）。 */
const fs = require('fs'), path = require('path'), vm = require('vm');
const repo = path.resolve(__dirname, '..');
const LANGS = ['zh', 'ne', 'my', 'si', 'bn', 'vi', 'uz'];
const KEY = 'shinro_2026_dec_v1';

function loadSurveys() {
  const c = {}; vm.createContext(c);
  vm.runInContext(fs.readFileSync(path.join(repo, 'src/assets/surveys.js'), 'utf8') + ';globalThis.S=SURVEYS;', c);
  return c.S;
}
/* 定義の中の、{ja: "..."} を持つものを全部たどる。cb(id, obj, where) */
function walkDef(def, cb) {
  const name = x => (x && (x.k || x.v || x.key)) || null;
  (function walk(o, id, where) {
    if (Array.isArray(o)) { o.forEach((x, i) => walk(x, id + '.' + (name(x) || i), where)); return; }
    if (!o || typeof o !== 'object') return;
    if (typeof o.ja === 'string') cb(id, o, where);
    for (const k of Object.keys(o)) {
      if (['ja', 'jy', 'en', ...LANGS].includes(k)) continue;
      const v = o[k];
      if (v && typeof v === 'object') walk(v, id ? id + '.' + k : k, where || (k === 'q' ? 'question' : k));
    }
  })(def, '', '');
}
function whereOf(id) {
  if (/^q\.[^.]+\.l$/.test(id)) return '質問の文';
  if (/^q\.[^.]+\.o\./.test(id)) return '選択肢（ボタンに出る・短く）';
  if (/^q\.[^.]+\.hint$/.test(id)) return '質問の下の注意の一文';
  if (/^q\.[^.]+\.ph$/.test(id)) return '入力欄の中の薄い例（プレースホルダー）';
  if (/^q\.[^.]+\.map\./.test(id)) return '日本地図の上の札（とても短く）';
  if (/^sections\./.test(id)) return 'ページの見出し';
  if (id === 'title') return 'アンケートの名前（一覧にも出る）';
  if (id === 'intro' || id === 'desc') return 'アンケートの最初の説明';
  return 'そのほか';
}
function extract(out) {
  const def = loadSurveys().find(s => s.key === KEY);
  const items = [];
  walkDef(def, (id, o) => {
    if (/\.sl$/.test(id)) return;   // sl は職員の画面だけ
    items.push({ id, where: whereOf(id), ja: o.ja, en: o.en || '', jy: o.jy || '' });
  });
  // フォームの決まり文句（全部のアンケートで共通）
  const F = require(path.join(repo, 'src/assets/survey-form.js'));
  const msgs = F._messages ? F._messages.ja : null;
  const formSrc = fs.readFileSync(path.join(repo, 'src/assets/survey-form.js'), 'utf8');
  const block = name => { const m = formSrc.match(new RegExp(name + ':\\s*\\{([\\s\\S]*?)\\n\\s*\\}')); return m ? m[1] : ''; };
  const pairs = s => [...s.matchAll(/(\w+):\s*"((?:[^"\\]|\\.)*)"/g)].map(m => [m[1], JSON.parse('"' + m[2] + '"')]);
  const ja = Object.fromEntries(pairs(block('ja'))), en = Object.fromEntries(pairs(block('en')));
  for (const k of Object.keys(ja)) items.push({ id: 'form.' + k, where: 'フォームの決まり文句（札・断る文）', ja: ja[k], en: en[k] || '', jy: '' });
  // アンケートの画面の文（i18n.js の sv.* と、送信中・送れなかった）
  const i18nSrc = fs.readFileSync(path.join(repo, 'src/assets/i18n.js'), 'utf8');
  const c = {}; vm.createContext(c); vm.runInContext(i18nSrc + ';globalThis.I=I18N;', c);
  const want = k => /^sv\./.test(k) || ['q.sending', 'err.send'].includes(k);
  for (const k of Object.keys(c.I.ja).filter(want)) items.push({ id: 'ui.' + k, where: 'アンケートの画面のボタン・知らせ', ja: c.I.ja[k], en: (c.I.en || {})[k] || '', jy: '' });
  fs.writeFileSync(out, JSON.stringify({ survey: KEY, langs: LANGS, count: items.length, items }, null, 1), 'utf8');
  console.log('items', items.length);
}
function check(file) {
  const src = JSON.parse(fs.readFileSync(path.join(repo, '_scratch/20261204-survey-i18n/strings.json'), 'utf8'));
  const tr = JSON.parse(fs.readFileSync(file, 'utf8'));
  const holes = s => (String(s).match(/\{[a-z]+\}/gi) || []).sort().join(',');
  let ng = 0;
  for (const it of src.items) {
    const t = tr[it.id];
    if (!t) { console.log('MISSING', it.id); ng++; continue; }
    for (const L of LANGS) {
      if (typeof t[L] !== 'string' || !t[L].trim()) { console.log('EMPTY', it.id, L); ng++; continue; }
      if (holes(t[L]) !== holes(it.ja)) { console.log('PLACEHOLDER', it.id, L, holes(it.ja), '→', holes(t[L])); ng++; }
      if (/\$\{/.test(t[L])) { console.log('RUBY', it.id, L); ng++; }
    }
  }
  const extra = Object.keys(tr).filter(k => !src.items.some(i => i.id === k));
  extra.forEach(k => { console.log('EXTRA', k); ng++; });
  console.log(JSON.stringify({ items: src.items.length, ng }));
  process.exit(ng ? 1 : 0);
}
/* 各言語の最終の訳（_scratch/…/<stage>_<lang>.json）を1本にまとめて、src/assets/survey-langs.js を書く。
 *   node scripts/survey_i18n.cjs build <stage>     例: build s3
 * 書く前に check と同じ検査をする（1つでも NG なら書かない） */
function build(stage) {
  const dir = path.join(repo, '_scratch/20261204-survey-i18n');
  const src = JSON.parse(fs.readFileSync(path.join(dir, 'strings.json'), 'utf8'));
  const merged = {};
  for (const L of LANGS) {
    const f = path.join(dir, stage + '_' + L + '.json');
    const tr = JSON.parse(fs.readFileSync(f, 'utf8'));
    for (const it of src.items) { (merged[it.id] = merged[it.id] || {})[L] = tr[it.id]; }
  }
  const tmp = path.join(dir, 'merged_' + stage + '.json');
  fs.writeFileSync(tmp, JSON.stringify(merged, null, 1), 'utf8');
  const ng = checkObj(src, merged);
  if (ng) { console.log('NG', ng, '— survey-langs.js は書きません'); process.exit(1); }
  const defs = {}, form = {}, ui = {};
  for (const [id, t] of Object.entries(merged)) {
    if (id.startsWith('form.')) for (const L of LANGS) (form[L] = form[L] || {})[id.slice(5)] = t[L];
    else if (id.startsWith('ui.')) for (const L of LANGS) (ui[L] = ui[L] || {})[id.slice(3)] = t[L];
    else defs[id] = t;
  }
  const out = `/* アンケートの訳（7言語＝${LANGS.join('・')}）。2026-12-04〜
 * 🔴 生成物。手で直さない。直すときは _scratch の訳を直して \`node scripts/survey_i18n.cjs build ${stage}\`。
 * 訳は Claude が3段（Sonnet → Opus → Fable）で作った。正しさは担保しない（CLAUDE.md の「訳は Claude が作る」）。
 * 読み込みの順＝surveys.js → survey-form.js → このファイル。
 *   defs … SURVEYS の定義の中の {ja,…} に、各言語のキーを足す（id は定義の中の道筋。質問は k、選択肢は v）
 *   form … SurveyForm の決まり文句（必須・任意・断る文）
 *   ui   … アンケートの画面のボタン・知らせ（window.SV_UI。ポータルの I18N には入れない＝ほかの画面の言語は変わらない）
 * 学生の情報は入っていない。 */
(function (root) {
  "use strict";
  var DATA = ${JSON.stringify({ survey: KEY, defs, form, ui })};
  var LANGS = ${JSON.stringify(LANGS)};
  function walk(o, id, cb) {
    if (Array.isArray(o)) { o.forEach(function (x, i) { walk(x, id + "." + ((x && (x.k || x.v || x.key)) || i), cb); }); return; }
    if (!o || typeof o !== "object") return;
    if (typeof o.ja === "string") cb(id, o);
    Object.keys(o).forEach(function (k) {
      if (k === "ja" || k === "jy" || k === "en" || LANGS.indexOf(k) >= 0) return;
      var v = o[k]; if (v && typeof v === "object") walk(v, id ? id + "." + k : k, cb);
    });
  }
  // ★SURVEYS は surveys.js の const＝globalThis からは見えない（11/23 の地図と同じ罠）。名前で直接引く
  var defs = typeof SURVEYS !== "undefined" ? SURVEYS : (root.SURVEYS || []);
  defs.forEach(function (def) {
    if (def.key !== DATA.survey) return;
    walk(def, "", function (id, o) {
      var t = DATA.defs[id]; if (!t) return;
      LANGS.forEach(function (L) { if (t[L]) o[L] = t[L]; });
    });
  });
  if (root.SurveyForm && root.SurveyForm.addMessages) LANGS.forEach(function (L) { root.SurveyForm.addMessages(L, DATA.form[L]); });
  root.SV_UI = DATA.ui;
})(typeof globalThis !== "undefined" ? globalThis : this);
`;
  fs.writeFileSync(path.join(repo, 'src/assets/survey-langs.js'), out, 'utf8');
  console.log('wrote src/assets/survey-langs.js', Object.keys(defs).length, 'def strings');
}
function checkObj(src, tr) {
  const holes = s => (String(s).match(/\{[a-z]+\}|<br\s*\/?>/gi) || []).sort().join(',');
  let ng = 0;
  for (const it of src.items) {
    const t = tr[it.id];
    if (!t) { console.log('MISSING', it.id); ng++; continue; }
    for (const L of LANGS) {
      if (typeof t[L] !== 'string' || !t[L].trim()) { console.log('EMPTY', it.id, L); ng++; continue; }
      if (holes(t[L]) !== holes(it.ja)) { console.log('PLACEHOLDER', it.id, L, holes(it.ja), '→', holes(t[L])); ng++; }
      if (/\$\{/.test(t[L])) { console.log('RUBY', it.id, L); ng++; }
    }
  }
  return ng;
}
/* 検分用の HTML（1枚・JS は表示と「へん」の印だけ・外への通信なし）。
 *   node scripts/survey_i18n.cjs review <stage> <out.html>
 * 言語ごとのタブ。行＝日本語（もと）→ 訳 → 訳を日本語に戻した文（bt_<lang>.json）。へんな行に印を付けて、まとめてコピーできる */
function review(stage, out) {
  const dir = path.join(repo, '_scratch/20261204-survey-i18n');
  const src = JSON.parse(fs.readFileSync(path.join(dir, 'strings.json'), 'utf8'));
  const NAMES = { zh: '中文（中国語）', ne: 'नेपाली（ネパール語）', my: 'မြန်မာ（ミャンマー語）', si: 'සිංහල（シンハラ語）', bn: 'বাংলা（ベンガル語）', vi: 'Tiếng Việt（ベトナム語）', uz: 'Oʻzbekcha（ウズベク語）' };
  const data = { items: src.items.map(i => ({ id: i.id, where: i.where, ja: i.ja })), langs: [] };
  for (const L of LANGS) {
    const read = f => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { return {}; } };
    const notes = (() => { try { return fs.readFileSync(path.join(dir, 'notes_' + L + '.md'), 'utf8'); } catch (e) { return ''; } })();
    data.langs.push({ code: L, name: NAMES[L], tr: read(stage + '_' + L + '.json'), bt: read('bt_' + L + '.json'), s1: read('s1_' + L + '.json'), notes });
  }
  const esc = x => JSON.stringify(x).replace(/</g, '\\u003c');
  const html = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>しんろアンケート 1かいめ — 訳の検分</title>
<style>
body{font-family:system-ui,"Yu Gothic UI","Meiryo",sans-serif;margin:0;background:#f4f6f9;color:#14202b;font-size:15px}
header{background:#20375a;color:#fff;padding:16px 20px}header h1{margin:0 0 6px;font-size:20px}header p{margin:0;font-size:13px;line-height:1.7;color:#e6edf7}
nav{position:sticky;top:0;background:#fff;border-bottom:1px solid #cfd8e3;padding:8px 12px;display:flex;gap:6px;flex-wrap:wrap;z-index:2;align-items:center}
nav button{font:inherit;border:1px solid #8aa0b8;background:#fff;border-radius:99px;padding:6px 12px;cursor:pointer}nav button[aria-pressed=true]{background:#20375a;color:#fff;border-color:#20375a}
nav .sp{flex:1}nav .tool{border-radius:8px}
main{max-width:1180px;margin:0 auto;padding:12px}
.row{display:grid;grid-template-columns:150px 1fr 1fr 1fr 54px;gap:10px;background:#fff;border:1px solid #d6dee8;border-radius:8px;padding:10px;margin:6px 0;align-items:start}
.row.bad{border-color:#d9822b;background:#fff6ec}
.row .id{font-size:11px;color:#5b6b7b;word-break:break-all}.row .id b{display:block;font-size:12px;color:#20375a;margin-bottom:3px}
.row .ja{white-space:pre-wrap}.row .tr{white-space:pre-wrap;font-size:16px}.row .bt{white-space:pre-wrap;color:#3d4b59}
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
<header><h1>しんろアンケート 1かいめ — 訳の検分（7言語）</h1>
<p>3段で作った訳（Sonnet が訳す → Opus が見直して直す → Fable が最後に確かめて、日本語に戻す）。<b>訳の正しさは担保しません。</b>
いちばん右の「へん」に印を付けると、下に<b>備考欄</b>が出ます。「母国語ならこう書く」や、どこが変かを書いてください（母国語のままで大丈夫）。「印をコピー」で Claude に貼ってください。印と備考はこの PC のブラウザにだけ残ります。<br>
「日本語に戻した文」は、訳を AI が日本語に訳し戻したもの＝意味がずれていないかの目安です。ネイティブの先生に見てもらうときは「訳」の列を見せてください。
茶色の小さい字＝1段目（Sonnet）から変わった行の、もとの訳。</p></header>
<nav id="tabs"></nav>
<main><details class="notes" id="notes"><summary>この言語の見直しメモ（直したところ・不確か）</summary><pre id="notes-body"></pre></details><div id="list"></div></main>
<script>
"use strict";
var D=${esc(data)};
var cur=D.langs[0].code, KEY="sv_i18n_review_v1";
var marks={},memos={};try{marks=JSON.parse(localStorage.getItem(KEY)||"{}");memos=JSON.parse(localStorage.getItem(KEY+"_memo")||"{}")}catch(e){}
function save(){try{localStorage.setItem(KEY,JSON.stringify(marks));localStorage.setItem(KEY+"_memo",JSON.stringify(memos))}catch(e){}}
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
function tabs(){var n=document.getElementById("tabs");n.replaceChildren();
 D.langs.forEach(function(l){var b=el("button",null,l.name+"（"+Object.keys(marks).filter(function(k){return k.indexOf(l.code+"|")===0&&marks[k]}).length+"）");b.setAttribute("aria-pressed",String(l.code===cur));b.onclick=function(){cur=l.code;draw()};n.append(b)});
 n.append(el("span","sp"));
 var c=el("button","tool","印をコピー（この言語）");c.onclick=function(){copy(false)};n.append(c);
 var a=el("button","tool","印をコピー（全部）");a.onclick=function(){copy(true)};n.append(a);
 n.append(el("span",null,""));var s=el("span",null,"");s.id="copied";n.append(s);}
function copy(all){var out=[];D.langs.forEach(function(l){if(!all&&l.code!==cur)return;D.items.forEach(function(it){if(marks[l.code+"|"+it.id])out.push("["+l.code+"] "+it.id+"\\n  日本語: "+it.ja+"\\n  訳: "+(l.tr[it.id]||"")+"\\n  戻した文: "+(l.bt[it.id]||"")+(memos[l.code+"|"+it.id]?"\\n  備考: "+memos[l.code+"|"+it.id]:""))})});
 var t=out.length?("しんろアンケートの訳で、へんだと思った所（"+out.length+"件）\\n\\n"+out.join("\\n\\n")):"（印はありません）";
 (navigator.clipboard?navigator.clipboard.writeText(t):Promise.reject()).then(function(){document.getElementById("copied").textContent="コピーしました（"+out.length+"件）"},function(){prompt("コピーしてください",t)});}
function draw(){tabs();var l=D.langs.find(function(x){return x.code===cur});document.documentElement.lang="ja";
 document.getElementById("notes-body").textContent=l.notes||"（メモなし）";
 var list=document.getElementById("list");list.replaceChildren();
 var h=el("div","row head");["どこ・id","日本語（もと）","訳","日本語に戻した文","へん"].forEach(function(x){h.append(el("div",null,x))});list.append(h);
 var sec="";
 D.items.forEach(function(it){var grp=it.where;if(grp!==sec){list.append(el("div","sec",grp));sec=grp}
  var k=cur+"|"+it.id,r=el("div","row"+(marks[k]?" bad":""));
  var a=el("div","id");a.append(el("b",null,it.where));a.append(document.createTextNode(it.id));
  var tr=el("div","tr",l.tr[it.id]||"（なし）");tr.lang=cur;
  if(l.s1[it.id]&&l.s1[it.id]!==l.tr[it.id]){var o=el("span","s1","1段目: "+l.s1[it.id]);o.lang=cur;tr.append(o)}
  var lb=el("label"),cb=el("input");cb.type="checkbox";cb.checked=!!marks[k];cb.onchange=function(){marks[k]=cb.checked;if(!cb.checked)delete marks[k];save();r.className="row"+(cb.checked?" bad":"");tabs()};lb.append(cb,el("span",null,"へん"));
  var m=el("label","memo");m.append(el("span",null,"備考：母国語ならどう書くか・どこが変か"));var ta=el("textarea");ta.lang=cur;ta.value=memos[k]||"";ta.oninput=function(){if(ta.value.trim())memos[k]=ta.value;else delete memos[k];save()};m.append(ta);
  cb.addEventListener("change",function(){if(cb.checked)ta.focus()});
  r.append(a,el("div","ja",it.ja),tr,el("div","bt",l.bt[it.id]||"—"),lb,m);list.append(r)});}
draw();
</script></body></html>`;
  fs.writeFileSync(out, html, 'utf8');
  console.log('wrote', out);
}
module.exports = { walkDef, LANGS, KEY, loadSurveys, checkObj };
if (require.main === module) {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === 'extract') extract(arg);
  else if (cmd === 'check') check(arg);
  else if (cmd === 'build') build(arg || 's3');
  else if (cmd === 'review') review(arg || 's3', process.argv[4]);
  else { console.log('usage: extract <out.json> | check <translations.json>'); process.exit(2); }
}
