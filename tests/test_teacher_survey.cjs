/* 講師アンケートの学生の画面（src/assets/teacher-survey.js）の部品の検査 — 2026-12-21
 *   node tests/test_teacher_survey.cjs
 * DB もブラウザも使わない。質問の文・先生はダミー（本物の質問の文・先生の名前はリポに入れない）。 */
const fs = require('node:fs');
const path = require('node:path');
const TS = require('../src/assets/teacher-survey.js');
const checks = [];
const check = (name, ok) => { checks.push(ok); console.log((ok ? 'OK   ' : 'FAIL ') + name); };

const opt = (v, ja, en) => ({ v, l: en ? { ja, en } : { ja } });
const def = {
  intro: { ja: '${検査}(けんさ)の せつめい', en: 'Check intro' },
  q: [
    { k: 'q1', t: { ja: '${検査}(けんさ) 1', en: 'Check 1' }, o: [opt(5, 'A', 'A'), opt(3, 'B', 'B'), opt(1, 'C', 'C')] },
    { k: 'q2', t: { ja: '${検査}(けんさ) 2', en: 'Check 2' }, o: [opt(5, 'A', 'A'), opt(1, 'C', 'C')], note: { ja: 'ちゅうい' } },
  ],
};
const teachers = [{ id: 't1' }, { id: 't2' }, { id: 't3' }];

// 送る形（DB の submit_teacher_survey が受け取る形）
const answers = { t1: { nt: false, a: { q1: 5, q2: 1, extra: 3 } }, t2: { nt: true, a: { q1: 3 } }, t3: { nt: false, a: { q1: 3 } } };
const p = TS.payload(def, teachers, answers);
check('先生ごとに1つ・順番どおり', p.length === 3 && p.map(x => x.t).join() === 't1,t2,t3');
check('答えた先生は写しの鍵だけを送る（写しに無い鍵は送らない）', JSON.stringify(p[0]) === JSON.stringify({ t: 't1', nt: false, a: { q1: 5, q2: 1 } }));
check('受けたことがない先生は a を空にする（前に選んだ値を送らない）', JSON.stringify(p[1]) === JSON.stringify({ t: 't2', nt: true, a: {} }));
check('値は数（選択肢の v そのまま）', typeof p[0].a.q1 === 'number');

// まだ答えていない所
check('答えていない質問の鍵が出る', TS.missing(def, answers.t3).join() === 'q2');
check('受けたことがない、なら無し', TS.missing(def, answers.t2).length === 0);
check('選択肢に無い値は答えていない扱い', TS.missing(def, { nt: false, a: { q1: 4, q2: 5 } }).join() === 'q1');
check('文字の "5" は答えていない扱い（DB は数で比べる）', TS.missing(def, { nt: false, a: { q1: '5', q2: 5 } }).join() === 'q1');
check('いちばん先の答えていない先生', TS.firstIncomplete(def, teachers, answers) === 2);
check('全部答えていれば -1', TS.firstIncomplete(def, teachers.slice(0, 2), answers) === -1);

// 写しの形（画面が組み立てられるか）
check('ダミーの写しは使える', TS.usable(def));
check('質問が無い写しは使えない', !TS.usable({ q: [] }) && !TS.usable(null) && !TS.usable({}));
check('日本語の文が無い質問は使えない', !TS.usable({ q: [{ k: 'q1', t: { en: 'x' }, o: [opt(1, 'a'), opt(2, 'b')] }] }));
check('値が数でない選択肢は使えない', !TS.usable({ q: [{ k: 'q1', t: { ja: 'x' }, o: [{ v: '1', l: { ja: 'a' } }, opt(2, 'b')] }] }));

// 言語
check('選べる言語＝日本語＋全部の質問に訳がある言語', TS.langsOf(def, ['ja', 'en', 'zh']).join() === 'ja,en');
check('1問でも訳が欠けた言語は出さない', TS.langsOf({ q: [{ k: 'a', t: { ja: 'x', en: 'y' } }, { k: 'b', t: { ja: 'x' } }] }, ['ja', 'en']).join() === 'ja');
check('写しの文はその言語、無ければ日本語', TS.pick(def.q[1].note, 'en') === 'ちゅうい' && TS.pick(def.q[0].t, 'en') === 'Check 1');
check('画面の文：ほかの言語は英語に落ちる', TS.say('ne', 'fix') === 'Change' && TS.say('ja', 'fix') === 'なおす');
check('画面の文：{n} を埋める', TS.say('en', 'step', { n: 2, t: 5 }) === 'Teacher 2 of 5');
TS.addMessages('zz', { fix: 'ZZ', 'list.title': 'ZZ title' });
check('言語を足すと、その文と一覧の題になる', TS.say('zz', 'fix') === 'ZZ' && TS.LIST_DEF.title.zz === 'ZZ title' && TS.say('zz', 'nt') === TS.say('en', 'nt'));
check('日本語と英語の文はキーがそろう', JSON.stringify(Object.keys(TS.MSG.ja).sort()) === JSON.stringify(Object.keys(TS.MSG.en).sort()));

// 曜日
check('曜日：日本語はルビつき・月〜金だけ', TS.dayNames([1, 4, 6, 0, 'x'], 'ja').join() === '${月}(げつ),${木}(もく)');
check('曜日：ほかの言語はポータルの訳（日〜土）', TS.dayNames([2, 5], 'en', 'Sun,Mon,Tue,Wed,Thu,Fri,Sat'.split(',')).join() === 'Tue,Fri');
check('名前の1文字目（写真が無いとき）', TS.initial('  検査A先生') === '検' && TS.initial('') === '?');

// 一覧に出すための定義の代わり
check('一覧の定義は teacher_eval・質問を持たない', TS.LIST_DEF.key === 'teacher_eval' && TS.KEY === 'teacher_eval' && TS.LIST_DEF.teacherEval === true && !TS.LIST_DEF.q);

// 作りの見張り
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'assets', 'teacher-survey.js'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');   // コメントの中の言葉は数えない
check('innerHTML を使わない（文字は textContent か fill）', !/innerHTML|insertAdjacentHTML|outerHTML/.test(src));
check('端末に答えを残さない（localStorage・sessionStorage を触らない）', !/localStorage|sessionStorage|indexedDB/.test(src));
check('答えの表を直接読まない（関数だけ）', !/teacher_survey_answers/.test(src) && /my_teacher_survey/.test(src) && /submit_teacher_survey/.test(src));
const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.html'), 'utf8');
const tag = f => html.indexOf('<script src="assets/' + f + '"></script>');
check('index.html が survey-form.js のあとに読む', tag('survey-form.js') > 0 && tag('teacher-survey.js') > tag('survey-form.js'));
check('先生の画面・マスターの画面は読まない', ['teacher.html', 'master.html', 'master-phone.html'].every(f => !fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8').includes('teacher-survey.js')));

// 訳（生成物 teacher-survey-langs.js・2026-12-21）。ブラウザと同じく、teacher-survey.js を読んだ globalThis に足す
const vm = require('vm');
const box = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'assets', 'teacher-survey.js'), 'utf8'), box);
const langsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'assets', 'teacher-survey-langs.js'), 'utf8');
vm.runInContext(langsSrc, box);
const BT = box.TeacherSurvey, LANGS7 = ['zh', 'ne', 'my', 'si', 'bn', 'vi', 'uz'];
const jaKeys = Object.keys(BT.MSG.ja).sort().join();
check('訳：7言語が足され、キーが日本語とそろう', LANGS7.every(L => BT.MSG[L] && Object.keys(BT.MSG[L]).sort().join() === jaKeys));
check('訳：空が無い・{n} {t} が残る・ルビの記法とかなが無い', LANGS7.every(L => Object.values(BT.MSG[L]).every(s => typeof s === 'string' && s.trim() && !/\$\{|[\u3040-\u30ff]/.test(s))
  && /\{n\}/.test(BT.MSG[L].step) && /\{t\}/.test(BT.MSG[L].step)));
check('訳：画面の文がその言語で出る・一覧の題にも入る', BT.say('zh', 'fix') === BT.MSG.zh.fix && BT.say('zh', 'fix') !== BT.MSG.en.fix && BT.LIST_DEF.title.uz === BT.MSG.uz['list.title']);
check('訳のファイルは画面の文だけ（質問の文の id を持たない）', !/def\.|"q1"|intro/.test(langsSrc.replace(/\/\*[\s\S]*?\*\//g, '')));
check('index.html が teacher-survey.js のすぐあとに読む', tag('teacher-survey-langs.js') > tag('teacher-survey.js') && tag('teacher-survey-langs.js') - tag('teacher-survey.js') < 60);
check('先生の画面・マスターの画面は訳を読まない', ['teacher.html', 'master.html', 'master-phone.html'].every(f => !fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8').includes('teacher-survey-langs.js')));

const ng = checks.filter(x => !x).length;
console.log('\n' + (checks.length - ng) + ' / ' + checks.length + ' OK');
process.exit(ng ? 1 : 0);
