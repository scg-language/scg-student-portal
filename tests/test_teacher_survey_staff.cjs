/* 講師アンケートの職員の側（assets/teacher-survey-staff.js）の部品の検査 — 2026-12-21
 * ★通信なし・値はすべてダミー（先生は「検査」・学籍番号は 26049xx の帯）
 *   node tests/test_teacher_survey_staff.cjs */
"use strict";
const fs = require("fs"), path = require("path");
const repo = path.resolve(__dirname, "..");
const TSS = require(path.join(repo, "src", "assets", "teacher-survey-staff.js"));
const checks = [];
const record = (name, ok) => { checks.push(!!ok); console.log((ok ? "OK   " : "FAIL ") + name); };
const near = (a, b) => a != null && Math.abs(a - b) < 1e-9;

/* ── 見本：クラス X（検査A・検査B）とクラス Y（検査A・検査C）。X は6人中5人、Y は4人中3人が出した ── */
const L = (ja, en) => ({ ja, en });
const def = { intro: L("x", "x"), q: [1, 2, 3, 4].map(n => ({ k: "q" + n, t: L("${検査}(けんさ)の しつもん" + n, "Check question " + n),
  o: (n === 4 ? [5, 3, 1] : [5, 4, 3, 2, 1]).map(v => ({ v, l: L("こたえ " + v, "Answer " + v) })) })) };
const T = { A: "00000000-0000-0000-0000-0000000000a1", B: "00000000-0000-0000-0000-0000000000b1", C: "00000000-0000-0000-0000-0000000000c1" };
const res = {
  round: { id: "r1", title: "検査の回", opens_at: "2026-12-22T00:00:00Z", closes_at: "2027-01-15T00:00:00Z", is_void: false, def },
  teachers: [{ id: T.A, label: "検査A", name: "検査A先生", kana: "けんさ い" }, { id: T.B, label: "検査B", name: "検査B先生", kana: "けんさ あ" }, { id: T.C, label: "検査C", name: "検査C先生", kana: "けんさ う" }],
  slots: [{ class_name: "X", teacher_id: T.A, days: [1, 3] }, { class_name: "X", teacher_id: T.B, days: [2] }, { class_name: "Y", teacher_id: T.A, days: [4] }, { class_name: "Y", teacher_id: T.C, days: [5] }],
  targets: [], answers: [],
};
const sid = i => "00000000-0000-0000-0000-0000000009" + String(10 + i);
for (let i = 0; i < 6; i++) res.targets.push({ student_id: sid(i), student_no: "26049" + (70 + i), name: "見本 学生X" + i, class_name: "X" });
for (let i = 6; i < 10; i++) res.targets.push({ student_id: sid(i), student_no: "26049" + (70 + i), name: "見本 学生Y" + i, class_name: "Y" });
const v = q1 => ({ q1, q2: 4, q3: 4, q4: 5 });
const at = "2026-12-23T01:00:00Z";
for (let i = 0; i < 5; i++) {   // X：検査A は質問1が5点・検査B は3点
  res.answers.push({ student_id: sid(i), teacher_id: T.A, class_name: "X", not_taken: false, vals: v(5), answered_at: at });
  res.answers.push({ student_id: sid(i), teacher_id: T.B, class_name: "X", not_taken: false, vals: v(3), answered_at: at });
}
for (let i = 6; i < 9; i++) {   // Y：検査A は4点・検査C は2点（1人は受けたことがない）
  res.answers.push({ student_id: sid(i), teacher_id: T.A, class_name: "Y", not_taken: false, vals: v(4), answered_at: at });
  res.answers.push(i === 8 ? { student_id: sid(i), teacher_id: T.C, class_name: "Y", not_taken: true, vals: null, answered_at: at }
                           : { student_id: sid(i), teacher_id: T.C, class_name: "Y", not_taken: false, vals: v(2), answered_at: at });
}

const S = TSS.summarize(res);
const A = S.teachers.find(t => t.id === T.A), B = S.teachers.find(t => t.id === T.B), C = S.teachers.find(t => t.id === T.C);
record("1 対象10人・提出8人・未提出2人（出した＝答えの行がある学生）", S.targets === 10 && S.done === 8 && S.rest === 2);
record("1 質問はルビを外した日本語・番号つき・選択肢の点と文", S.qs.length === 4 && S.qs[0].t === "検査の しつもん1" && S.qs[0].no === 1 && S.qs[3].o.map(o => o.v).join() === "5,3,1");
record("2 先生は よみ の順（順位で並べない）＝B・A・C", S.teachers.map(t => t.label).join() === "検査B,検査A,検査C");
record("2 検査A：答えた人8・受けたことがない0・質問1の平均 4.625", A.n === 8 && A.nt === 0 && near(A.avg.q1, 4.625));
record("2 検査A：4問の平均＝4つの質問の平均の平均（4.40625）", near(A.avg4, (4.625 + 4 + 4 + 5) / 4));
record("3 クラスの平均＝そのクラスの答え全部（ほかの先生の分を含む）：X の質問1＝4・Y の質問1＝3.2",
  near(A.byClass.find(b => b.class === "X").classAvg.q1, 4) && near(A.byClass.find(b => b.class === "Y").classAvg.q1, 3.2));
record("3 検査A のクラスの平均との差（質問1）＝クラスごとの差を人数で重みづけ（(5×1＋3×0.8)/8＝0.925）", near(A.diff.q1, 0.925));
record("3 検査A の差（4問）＝(5×0.25＋3×0.2)/8＝0.23125", near(A.diff4, 0.23125));
record("3 検査B の差（質問1）は −1", near(B.diff.q1, -1));
record("4 受けたことがない は数に入れない：検査C は答えた人2・受けたことがない1", C.n === 2 && C.nt === 1 && near(C.avg.q1, 2));
record("4 回答が5人未満は few（検査C）・5人ちょうどは出す（検査B）", C.few === true && B.few === false && B.n === 5);
record("4 クラス別でも5人未満は few（検査A の Y＝3人）", A.byClass.find(b => b.class === "Y").few === true && A.byClass.find(b => b.class === "X").few === false);
record("5 答えの分かれ方：検査A の質問1＝5点が5人・4点が3人・ほか0", A.dist.q1.map(o => o.n).join() === "5,3,0,0,0");
record("5 クラスごとの提出：X 5/6・Y 3/4・未提出の学生は番号の順", (() => { const x = S.classes.find(c => c.class === "X"), y = S.classes.find(c => c.class === "Y");
  return x.done === 5 && x.targets === 6 && y.done === 3 && y.targets === 4 && x.rest.length === 1 && x.rest[0].student_no === "2604975" && x.teachers === 2; })());

/* 答えが1件も無い回・空の結果でも落ちない */
const E = TSS.summarize({ round: { def }, teachers: res.teachers, slots: res.slots, targets: res.targets, answers: [] });
record("6 答えが0件：全員 few・提出0・平均は null", E.done === 0 && E.teachers.every(t => t.few && t.n === 0 && t.avg4 == null && t.diff4 == null));
record("6 空の結果（null）でも落ちない", (() => { try { const z = TSS.summarize(null); return z.targets === 0 && z.teachers.length === 0; } catch (e) { return false; } })());

/* 書き出しの表 */
const sh = TSS.sheets(res, S), byName = Object.fromEntries(sh);
record("7 シートは5枚（先生の一覧・クラス別・答え（名前つき）・未提出・質問）", sh.map(x => x[0]).join() === "先生の一覧,クラス別,答え（名前つき）,未提出,質問");
record("7 先生の一覧：見出し＋3行・名前の順", byName["先生の一覧"].length === 4 && byName["先生の一覧"].slice(1).map(r => r[0]).join() === "検査B先生,検査A先生,検査C先生");
record("7 先生の一覧：値は数字（小数2けた）・5人未満は空欄で備考に「回答が少ない」", (() => { const a = byName["先生の一覧"][2], c = byName["先生の一覧"][3];
  return a[5] === 4.63 && typeof a[5] === "number" && a[10] === 0.23 && c[5] === "" && c[9] === "" && /回答が少ない/.test(c[11]); })());
record("7 クラス別：見出し＋4行（A×2・B・C）・曜日は 月・水", byName["クラス別"].length === 5 && byName["クラス別"].some(r => r[0] === "検査A先生" && r[1] === "X" && r[2] === "月・水"));
record("7 答え（名前つき）：見出し＋16行・受けたことがない は点が空欄", (() => { const r = byName["答え（名前つき）"]; const nt = r.slice(1).find(x => x[4] === "受けたことがない");
  return r.length === 17 && nt && nt[5] === "" && nt[3] === "検査C先生" && r.slice(1).every(x => /^26049\d\d$/.test(x[1])); })());
record("7 未提出：見出し＋2行（X の1人・Y の1人）", byName["未提出"].length === 3 && byName["未提出"].slice(1).map(r => r[0]).join() === "X,Y");
record("7 質問：4行・選択肢は「点：文」", byName["質問"].length === 5 && byName["質問"][4][2] === "5：こたえ 5\n3：こたえ 3\n1：こたえ 1");
record("7 ファイル名＝講師アンケート_回の題名_日付.xlsx（使えない字は _）", /^講師アンケート_検査_回_\d{8}\.xlsx$/.test(TSS.fileName({ title: "検査/回" })));

/* 小さな部品 */
record("8 題名だけの定義：teacher_eval だけに返す（質問は持たない）", TSS.defFor("teacher_eval") === TSS.DEF && TSS.DEF.title.ja === "講師アンケート" && !TSS.DEF.q && TSS.defFor("shinro_2026_dec_v1") === null);
record("8 差の書き方：+0.30・−0.25・±0.00", TSS.fmtDiff(0.3) === "+0.30" && TSS.fmtDiff(-0.25) === "−0.25" && TSS.fmtDiff(0.001) === "±0.00" && TSS.fmtDiff(null) === "");
record("8 曜日：1＝月〜5＝金・それ以外は出さない", TSS.days([1, 5, 6, 0]) === "月・金");
record("8 見る権限の名前＝teacher_survey.read・5人未満の線", TSS.CAP === "teacher_survey.read" && TSS.MIN_N === 5);

/* 作りの見張り */
const src = fs.readFileSync(path.join(repo, "src", "assets", "teacher-survey-staff.js"), "utf8");
const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
record("9 innerHTML を使っていない", !/innerHTML/.test(code));
record("9 答えの表を直接読まない（読むのは teacher_survey_result だけ）", !/teacher_survey_answers/.test(code) && /teacher_survey_result/.test(code));
record("9 端末に残さない（localStorage を使わない）", !/localStorage/.test(code));
const leaked = ["えらぶ", "ぜんいん", "しめきり", "せんせい", "こたえ", "とじる", "もどる", "かくにん"].filter(w => code.includes(w));
record("9 文言はふつうの日本語（学生画面のひらがな書きが混ざっていない）", leaked.length === 0);
const page = f => fs.readFileSync(path.join(repo, "src", f), "utf8");
const loads = f => /<script src="assets\/teacher-survey-staff\.js"><\/script>/.test(page(f));
record("10 PC とスマホのマスター画面が読む・学生と先生の画面は読まない", loads("master.html") && loads("master-phone.html") && !loads("index.html") && !loads("teacher.html"));
record("10 PC：左のメニューは隠して始める（権限のある人だけに出す）・画面の箱がある",
  /<button data-view="tsresult" class="sub" hidden>/.test(page("master.html")) && /<div id="view-tsresult" data-viewpane hidden><\/div>/.test(page("master.html")));
record("10 スマホ：defOf が題名だけの定義を借りる", /TeacherSurveyStaff\.defFor\(key\)/.test(page("master-phone.html")));

const ng = checks.filter(x => !x).length;
console.log("\n" + (checks.length - ng) + " / " + checks.length + " OK");
process.exit(ng ? 1 : 0);
