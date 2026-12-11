/* 学生の画面の訳（ui-langs.js）の検査 — 2026-12-11。通信なし
 *   node tests/test_ui_langs.cjs */
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");
const ctx = {}; vm.createContext(ctx);
vm.runInContext(read("src/assets/i18n.js") + "\n" + read("src/assets/ui-langs.js") + "\n;globalThis.__I=I18N;globalThis.__L=LANGS;", ctx);
const I18N = ctx.__I, LANGS = ctx.__L;
const CODES = ["zh", "ne", "my", "si", "bn", "vi", "uz"];
const holes = s => (String(s).match(/\{[A-Za-z]+\}/g) || []).sort().join(",");
let n = 0, bad = [];
const ok = (name, cond) => { n++; if (!cond) bad.push(name); };

ok("9言語すべて ready", LANGS.every(l => l.ready === true));
for (const c of CODES) {
  const d = I18N[c];
  ok(c + " がある", !!d);
  if (!d) continue;
  for (const k of Object.keys(I18N.ja)) {
    ok(c + " " + k + " がある", typeof d[k] === "string" && d[k].trim() !== "");
    ok(c + " " + k + " の差し込み", holes(d[k]) === holes(I18N.ja[k]));
  }
  ok(c + " 余計なキーが無い", Object.keys(d).every(k => k in I18N.ja));
  ok(c + " ex.wd は7つ", d["ex.wd"].split(",").length === 7);
  ok(c + " ex.mn は12", d["ex.mn"].split(",").length === 12);
  ok(c + " ルビの記法が無い", !Object.values(d).some(v => /\$\{|\}\(/.test(v)));
  ok(c + " nt.lang はそのまま", d["nt.lang"] === I18N.ja["nt.lang"]);
}
// 学生の画面だけが読む（先生・マスターの画面は日本語のまま）
const idx = read("src/index.html");
ok("index.html が i18n.js の直後に読む", /assets\/i18n\.js"><\/script>\s*<script src="assets\/ui-langs\.js">/.test(idx));
ok("master.html は読まない", !/ui-langs\.js/.test(read("src/master.html")));
ok("teacher.html は読まない", !/ui-langs\.js/.test(read("src/teacher.html")));

bad.forEach(b => console.log("NG  " + b));
console.log((bad.length ? "NG " : "OK ") + (n - bad.length) + "/" + n);
process.exit(bad.length ? 1 : 0);
