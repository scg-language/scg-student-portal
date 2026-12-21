/* 講師アンケートの職員の側の通し検査 — 2026-12-21（assets/teacher-survey-staff.js）
 * ★通信なし（Supabase への要求は CDP で横取りして見本を返す）。値はすべてダミー（先生は「検査」・学籍番号は 26049xx の帯）
 *   A 見る権限（teacher_survey.read）が無い人には、PC の左のメニューに出さない・結果の関数を呼ばない
 *   B 権限がある人：回の選択（取り消した回は出さない）・対象／提出／未提出・質問・先生ごとの表（よみの順・5人未満は「回答が少ない」）
 *   C 先生の行を押すと、答えの分かれ方とクラス別／閉じる
 *   D クラスごとの提出（未提出の学生の名前）
 *   E 回を選び直す・権限が無いと言われたとき
 *   F Excel に書き出す（書き出しの記録のために export で呼ぶ・シート5枚）／部品が読めないときは知らせる
 *   G スマホ（master-phone.html）：講師アンケートの回が、ほかのアンケートと同じカードで出る（出した／まだ）。結果の関数は呼ばない
 *   node tests/run_e2e_teacher_survey_staff.cjs */
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

async function main() {
  const repo = path.resolve(__dirname, '..'), out = path.join(repo, 'tmp', 'shots', 'teacher-survey-staff');
  fs.mkdirSync(out, { recursive: true });
  const checks = [], exceptions = [];
  const record = (name, ok) => { checks.push({ name, ok: !!ok }); console.log((ok ? 'OK   ' : 'FAIL ') + name); };

  /* ── 見本の DB（teacher_survey_result と同じ形） ── */
  const L = (ja, en) => ({ ja, en });
  const def = { intro: L('x', 'x'), q: [1, 2, 3, 4].map(n => ({ k: 'q' + n, t: L('${検査}(けんさ)の しつもん' + n, 'Check question ' + n),
    o: (n === 4 ? [5, 3, 1] : [5, 4, 3, 2, 1]).map(v => ({ v, l: L('こたえ ' + v, 'Answer ' + v) })) })) };
  const T = { A: '00000000-0000-0000-0000-0000000000a1', B: '00000000-0000-0000-0000-0000000000b1', C: '00000000-0000-0000-0000-0000000000c1' };
  const sid = i => '00000000-0000-0000-0000-0000000009' + String(10 + i);
  const now = Date.now(), iso = ms => new Date(ms).toISOString(), DAY = 86400000;
  const R1 = '00000000-0000-0000-0000-0000000000e1', R2 = '00000000-0000-0000-0000-0000000000e2', RV = '00000000-0000-0000-0000-0000000000f9';
  const targets = [];
  for (let i = 0; i < 6; i++) targets.push({ student_id: sid(i), student_no: '26049' + (70 + i), name: '見本 学生X' + i, class_name: 'Xクラス' });
  for (let i = 6; i < 10; i++) targets.push({ student_id: sid(i), student_no: '26049' + (70 + i), name: '見本 学生Y' + i, class_name: 'Yクラス' });
  const v = q1 => ({ q1, q2: 4, q3: 4, q4: 5 }), at = iso(now - DAY);
  const answers = [];
  for (let i = 0; i < 5; i++) { answers.push({ student_id: sid(i), teacher_id: T.A, class_name: 'Xクラス', not_taken: false, vals: v(5), answered_at: at });
    answers.push({ student_id: sid(i), teacher_id: T.B, class_name: 'Xクラス', not_taken: false, vals: v(3), answered_at: at }); }
  for (let i = 6; i < 9; i++) { answers.push({ student_id: sid(i), teacher_id: T.A, class_name: 'Yクラス', not_taken: false, vals: v(4), answered_at: at });
    answers.push(i === 8 ? { student_id: sid(i), teacher_id: T.C, class_name: 'Yクラス', not_taken: true, vals: null, answered_at: at }
                         : { student_id: sid(i), teacher_id: T.C, class_name: 'Yクラス', not_taken: false, vals: v(2), answered_at: at }); }
  const teachers = [{ id: T.A, label: '検査A', name: '検査A先生', kana: 'けんさ い' }, { id: T.B, label: '検査B', name: '検査B先生', kana: 'けんさ あ' }, { id: T.C, label: '検査C', name: '検査C先生', kana: 'けんさ う' }];
  const rounds = [
    { id: R1, survey_key: 'teacher_eval', title: '検査の回 12月', class_names: [], student_ids: targets.map(t => t.student_id), opens_at: iso(now - 2 * DAY), closes_at: iso(now + 10 * DAY), is_void: false },
    { id: R2, survey_key: 'teacher_eval', title: '検査の回 前', class_names: [], student_ids: [sid(0)], opens_at: iso(now - 60 * DAY), closes_at: iso(now - 40 * DAY), is_void: false },
    { id: RV, survey_key: 'teacher_eval', title: '取り消した検査の回', class_names: [], student_ids: [], opens_at: iso(now - 3 * DAY), closes_at: null, is_void: true },
  ];
  const result = rid => rid === R1
    ? { round: Object.assign({ def }, rounds[0]), teachers, slots: [{ class_name: 'Xクラス', teacher_id: T.A, days: [1, 3] }, { class_name: 'Xクラス', teacher_id: T.B, days: [2] },
        { class_name: 'Yクラス', teacher_id: T.A, days: [4] }, { class_name: 'Yクラス', teacher_id: T.C, days: [5] }], targets, answers }
    : { round: Object.assign({ def }, rounds[1]), teachers: [teachers[0]], slots: [{ class_name: 'Xクラス', teacher_id: T.A, days: [1] }], targets: [targets[0]], answers: [] };
  const mock = { caps: ['student.read', 'survey.read'], calls: [], deny: false, phoneAnswers: false };
  const students = targets.map(t => ({ id: t.student_id, student_no: t.student_no, display_name: t.name, class_name: t.class_name, homeroom_id: null }));

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'scg-ts-staff-'));
  const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(p => fs.existsSync(p));
  if (!chrome) throw new Error('Chrome not found');
  const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  const pause = ms => new Promise(r => setTimeout(r, ms)), pending = new Map();
  let socket, seq = 0;
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await pause(100);
    const port = fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0];
    const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    socket = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl);
    await new Promise((res, rej) => { socket.addEventListener('open', res, { once: true }); socket.addEventListener('error', rej, { once: true }); });
    const cdp = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
    const H = [{ name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Access-Control-Allow-Headers', value: '*' }, { name: 'Access-Control-Allow-Methods', value: 'GET,POST,PUT,PATCH,DELETE,OPTIONS' }, { name: 'Content-Type', value: 'application/json' }];
    const reply = (id, st, b) => cdp('Fetch.fulfillRequest', { requestId: id, responseCode: st, responseHeaders: H, body: Buffer.from(b == null ? '' : JSON.stringify(b)).toString('base64') }).catch(() => {});
    function route({ requestId: id, request: rq }) {
      const u = new URL(rq.url), m = rq.method, q = decodeURIComponent(u.search);
      if (m === 'OPTIONS') return reply(id, 204, null);
      mock.calls.push(u.pathname + (u.pathname.includes('/rpc/') ? ' ' + (rq.postData || '') : q));
      if (u.pathname === '/auth/v1/token') return reply(id, 200, { access_token: 'tok', refresh_token: 'rt', user: { id: 'm-id' } });
      if (u.pathname === '/rest/v1/rpc/my_role') return reply(id, 200, 'master');
      if (u.pathname === '/rest/v1/rpc/my_caps') return reply(id, 200, mock.caps);
      if (u.pathname === '/rest/v1/rpc/my_password_is_initial') return reply(id, 200, false);
      if (u.pathname === '/rest/v1/profiles') {
        if (q.includes('id=eq.m-id')) return reply(id, 200, [{ id: 'm-id', student_no: 'm001', display_name: 'マスター', role: 'master', class_name: null }]);
        if (q.includes('role=eq.student')) return reply(id, 200, students);
        return reply(id, 200, []);
      }
      if (u.pathname === '/rest/v1/survey_rounds') {
        if (q.includes('survey_key=eq.') && !q.includes('survey_key=eq.teacher_eval')) return reply(id, 200, []);
        return reply(id, 200, rounds.filter(r => !q.includes('is_void=eq.false') || !r.is_void));
      }
      if (u.pathname === '/rest/v1/survey_responses') {
        if (/answers/.test(q)) mock.phoneAnswers = true;
        if (q.includes(R1)) return reply(id, 200, targets.slice(0, 5).concat(targets.slice(6, 9)).map((t, i) => ({ student_id: t.student_id, round_id: R1, submitted_at: iso(now - i * 60000) })));
        return reply(id, 200, []);
      }
      if (u.pathname === '/rest/v1/rpc/teacher_survey_result') {
        if (mock.deny) return reply(id, 403, { code: '42501', message: '講師アンケートの答えを見られるのは、その権限を持つ人だけです' });
        const b = JSON.parse(rq.postData || '{}');
        return reply(id, 200, result(b.p_round_id));
      }
      if (u.pathname === '/rest/v1/quiz_sets') return reply(id, 200, [{ id: '00000000-0000-0000-0000-0000000000d1', title: '見本のテスト', lesson: '1', is_open: false, created_at: '2026-11-01T00:00:00Z', source_book: null, source_file: null, source_sheet: null, questions: [{ count: 1 }] }]);   // 0件だとログインの先へ進まない
      if (u.pathname === '/rest/v1/rpc/quiz_stats') return reply(id, 200, { count: 0, avg: null, attempts: [], questions: [], focus: {} });
      return reply(id, 200, []);
    }
    socket.addEventListener('message', e => {
      const k = JSON.parse(e.data);
      if (k.id) { const p = pending.get(k.id); if (!p) return; pending.delete(k.id); k.error ? p.reject(new Error(JSON.stringify(k.error))) : p.resolve(k.result || {}); }
      else if (k.method === 'Runtime.exceptionThrown') exceptions.push(k.params.exceptionDetails.exception?.description || k.params.exceptionDetails.text);
      else if (k.method === 'Fetch.requestPaused') {
        const u = k.params.request.url;
        if (u.startsWith('file:')) cdp('Fetch.continueRequest', { requestId: k.params.requestId }).catch(() => {});
        else if (u.includes('.supabase.co')) route(k.params);
        else cdp('Fetch.failRequest', { requestId: k.params.requestId, errorReason: 'BlockedByClient' }).catch(() => {});
      }
    });
    const ev = async x => { const r = await cdp('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result.value; };
    const shot = async n => { const r = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }); fs.writeFileSync(path.join(out, n), Buffer.from(r.data, 'base64')); };
    const check = async (name, x) => { let ok = false; try { ok = typeof x === 'string' ? await ev(x) : await x; } catch (e) { ok = false; } record(name, ok); };
    const until = async (x, ms = 8000) => { for (let i = 0; i < ms / 80; i++) { try { if (await ev(x)) return true; } catch (e) {} await pause(80); } return false; };
    const click = sel => ev('(' + sel + ').click()').then(() => pause(250));
    const q = sel => 'document.querySelector(' + JSON.stringify(sel) + ')';
    const ready = '(()=>{const b=document.getElementById("btn-login");return b&&typeof b.onclick==="function"})()';
    const navBtn = q('[data-view=tsresult]');
    const results = () => mock.calls.filter(c => c.startsWith('/rest/v1/rpc/teacher_survey_result')).map(c => JSON.parse(c.slice(c.indexOf(' ') + 1)));
    const open = async () => {
      await cdp('Page.navigate', { url: pathToFileURL(path.join(repo, 'src', 'master.html')).href });
      await until(ready);
      await ev('localStorage.clear();sessionStorage.clear()'); await cdp('Page.reload'); await until(ready);
      await ev('document.getElementById("in-no").value="m001";document.getElementById("in-pw").value="x"');
      await click(q('#btn-login'));
      const ok = await until('(()=>{const b=document.querySelector("[data-view=students]");return b&&b.offsetParent!==null})()');
      record('ログインして左のメニューが見えている', ok);   // ★見えていない画面を読んで通らないように
      await pause(400);   // my_caps の返事を待つ（待たずに出し分けている）
    };
    const noOverflow = () => ev('document.documentElement.scrollWidth <= window.innerWidth');
    const shown = id => '(()=>{const e=document.getElementById(' + JSON.stringify(id) + ');return !!e&&e.offsetParent!==null})()';
    const txt = sel => 'document.querySelector(' + JSON.stringify(sel) + ').innerText.replace(/\\s+/g," ")';
    /* 表の1行のセルの数（colspan を足す）が、見出しの数と同じか */
    const rowsAligned = sel => '(()=>{const t=document.querySelector(' + JSON.stringify(sel) + ');const n=t.querySelectorAll("thead th").length;'
      + 'return [...t.querySelectorAll("tbody tr")].every(tr=>[...tr.children].reduce((s,c)=>s+(c.colSpan||1),0)===n)})()';

    await cdp('Page.enable'); await cdp('Runtime.enable');
    await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1400, height: 1100, deviceScaleFactor: 1, mobile: false });

    /* A 権限が無い人 */
    await open();
    await check('A 見る権限が無い常勤：左のメニューに「講師アンケートの結果」を出さない', '!!' + navBtn + ' && ' + navBtn + '.hidden === true');
    await check('A 結果の関数を呼ばない', results().length === 0);
    await check('A PC の「今日」は講師アンケートの回があっても落ちない（例外 0）', exceptions.length === 0);

    /* B 権限がある人 */
    mock.caps = ['student.read', 'survey.read', 'teacher_survey.read'];
    await open();
    await check('B 権限がある人：左のメニューに出る（「アンケートを 作る」の下）', navBtn + '.hidden === false && ' + navBtn + '.previousElementSibling.dataset.view === "svbuild"');
    await click(navBtn);
    await until('!!document.querySelector("#ts-tbl tbody tr")');
    await check('B 結果の画面が見えている（隠れた画面を読んでいない）', shown('ts-tbl'));
    await check('B 回の選択：取り消した回は出さない（2本）・いちばん新しい回を開く', 'document.querySelectorAll("#ts-round option").length===2 && document.getElementById("ts-round").value===' + JSON.stringify(R1));
    await check('B 結果は「見る」で読む（p_purpose＝view）', results().length === 1 && results()[0].p_round_id === R1 && results()[0].p_purpose === 'view');
    await check('B 数：対象 10人・提出 8人（80%）・未提出 2人', '(()=>{const t=' + txt('#ts-kpi') + ';return /10人 対象/.test(t)&&/8人 提出 80%/.test(t)&&/2人 未提出/.test(t)})()');
    await check('B 質問：4つ・ルビを外した文', 'document.querySelectorAll("#ts-qs .ts-q").length===4 && /質問1 検査の しつもん1/.test(' + txt('#ts-qs') + ') && !/\\$\\{/.test(' + txt('#ts-qs') + ')');
    await check('B 先生の表：3行・よみの順（検査B・検査A・検査C）', '[...document.querySelectorAll("#ts-tbl tbody tr .ts-who b")].map(e=>e.textContent).join()==="検査B先生,検査A先生,検査C先生"');
    await check('B 検査A：答えた人 8人・質問1 4.63・4問の平均 4.41・差 +0.23', '(()=>{const r=[...document.querySelectorAll("#ts-tbl tbody tr")][1].innerText.replace(/\\s+/g," ");return /8人/.test(r)&&/4\\.63/.test(r)&&/4\\.41/.test(r)&&/\\+0\\.23/.test(r)})()');
    await check('B 検査C：5人未満は点を出さず「回答が少ない」・受けたことがない 1人', '(()=>{const r=[...document.querySelectorAll("#ts-tbl tbody tr")][2];return /回答が少ない/.test(r.innerText)&&/1人/.test(r.children[3].textContent)&&!/2\\.00/.test(r.innerText)})()');
    await check('B どの行も列の数がそろっている（「回答が少ない」の行も）', rowsAligned('#ts-tbl'));
    await check('B 横にはみ出さない（1400px）', noOverflow());
    await shot('1_list.png');

    /* C 先生の行を押す */
    await click('[...document.querySelectorAll("#ts-tbl tbody tr")][1]');
    await until('!!document.getElementById("ts-one")');
    await check('C 検査A を押すと分かれ方（質問4つ）が出る', 'document.querySelectorAll("#ts-one .ts-dcard").length===4 && /5点 こたえ 5 5人 63%/.test(document.querySelector("#ts-one .ts-dcard").innerText.replace(/\\s+/g," "))');
    await check('C 押した行に印', '[...document.querySelectorAll("#ts-tbl tbody tr")][1].classList.contains("on")');
    await check('C クラス別：2行・X は 4問の平均 4.50・Y（3人）は「回答が少ない」', '(()=>{const r=[...document.querySelectorAll("#ts-one-cls tbody tr")];return r.length===2&&/4\\.50/.test(r[0].innerText)&&/月・水/.test(r[0].innerText)&&/回答が少ない/.test(r[1].innerText)})()');
    await check('C クラス別の表も列の数がそろっている', rowsAligned('#ts-one-cls'));
    await check('C 横にはみ出さない（1400px）', noOverflow());
    await shot('2_one.png');
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1024, height: 900, deviceScaleFactor: 1, mobile: false }); await pause(250);
    await check('C 横にはみ出さない（1024px）', noOverflow());
    await shot('2_one_1024.png');
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1400, height: 1100, deviceScaleFactor: 1, mobile: false }); await pause(200);
    await click(q('#ts-one .a-head .abtn'));
    await check('C 「閉じる」で消える', '!document.getElementById("ts-one")');

    /* D クラスごとの提出 */
    await check('D クラスごとの提出：2行・X は 5/6・未提出の名前と番号', '(()=>{const r=[...document.querySelectorAll("#ts-cls tbody tr")];return r.length===2&&/6人 5人 1人/.test(r[0].innerText.replace(/\\s+/g," "))&&/見本 学生X5（2604975）/.test(r[0].innerText)})()');

    /* E 回を選び直す・権限が無いと言われたとき */
    await ev('(()=>{const s=document.getElementById("ts-round");s.value=' + JSON.stringify(R2) + ';s.dispatchEvent(new Event("change"))})()');
    await until('document.querySelectorAll("#ts-tbl tbody tr").length===1');
    await check('E 回を選び直すと、その回を読む', results().length === 2 && results()[1].p_round_id === R2);
    await check('E 答えが0件の回：先生は「回答なし」・提出 0人', '/回答なし/.test(' + txt('#ts-tbl') + ') && /0人 提出/.test(' + txt('#ts-kpi') + ')');
    mock.deny = true;
    await click(q('#ts-reload'));
    await until('/権限がありません/.test(document.getElementById("ts-msg").textContent)');
    await check('E DB に断られたら「この画面を使う権限がありません」・表を消す', '/この画面を使う権限がありません/.test(document.getElementById("ts-msg").textContent) && !document.getElementById("ts-tbl")');
    mock.deny = false;
    await ev('(()=>{const s=document.getElementById("ts-round");s.value=' + JSON.stringify(R1) + ';s.dispatchEvent(new Event("change"))})()');
    await until('document.querySelectorAll("#ts-tbl tbody tr").length===3');

    /* F Excel に書き出す */
    const nRes = results().length;
    await ev('window.XLSX = undefined');
    await click(q('#ts-export'));
    await check('F Excel の部品が読めないときは知らせる（結果を読みに行かない）', '/読み込めませんでした/.test(document.getElementById("ts-msg").textContent)' + ' && ' + (results().length === nRes));
    await ev('window.XLSX={utils:{book_new:()=>({s:[]}),aoa_to_sheet:r=>r,book_append_sheet:(wb,ws,n)=>wb.s.push([n,ws])},writeFile:(wb,fn)=>{window.__xl={wb,fn}}}');
    await click(q('#ts-export'));
    await until('!!window.__xl');
    await check('F 書き出しは export で読む（DB が操作の記録に1行）', results().length === nRes + 1 && results()[nRes].p_purpose === 'export');
    await check('F シート5枚・答え（名前つき）は見出し＋16行', 'window.__xl.wb.s.map(x=>x[0]).join()==="先生の一覧,クラス別,答え（名前つき）,未提出,質問" && window.__xl.wb.s[2][1].length===17');
    await check('F ファイル名＝講師アンケート_回の題名_日付.xlsx・知らせに「共有の場所に置かない」', '/^講師アンケート_検査の回 12月_\\d{8}\\.xlsx$/.test(window.__xl.fn) && /共有の場所に置かないで/.test(document.getElementById("ts-msg").textContent)');
    await check('F 書き出しのあとボタンが戻る', '!document.getElementById("ts-export").disabled && document.getElementById("ts-export").textContent==="Excelに書き出す"');
    await shot('3_exported.png');
    await check('F PC の JS の例外 0件', exceptions.length === 0);
    if (exceptions.length) console.log('  例外: ' + exceptions.join(' / '));

    /* G スマホ */
    const before = results().length;
    await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await cdp('Page.navigate', { url: pathToFileURL(path.join(repo, 'src', 'master-phone.html')).href });
    await until('!!document.getElementById("in-no")');
    await ev('localStorage.clear();sessionStorage.clear()'); await cdp('Page.reload'); await until('!!document.getElementById("in-no")');
    await ev('document.getElementById("in-no").value="m001";document.getElementById("in-pw").value="x"');
    await click(q('form.login button.go'));
    await until('!!document.querySelector(".card:not(#nt-card):not(#fl-card)")');
    await check('G スマホ：ホームが見えている', '(()=>{const c=document.querySelector(".card:not(#nt-card):not(#fl-card)");return !!c&&c.offsetParent!==null})()');
    await check('G スマホ：講師アンケートの回がカードで出る（題名＝講師アンケート＋回の名前）', '[...document.querySelectorAll(".card")].some(c=>c.getAttribute("aria-label")==="講師アンケート 検査の回 12月")');
    await check('G スマホ：提出 8 / 10人', '(()=>{const c=[...document.querySelectorAll(".card")].find(c=>c.getAttribute("aria-label")==="講師アンケート 検査の回 12月");const t=c.querySelector(".cnt").textContent;return /8/.test(t)&&/10人/.test(t)})()');
    await check('G スマホ：取り消した回は出さない', '![...document.querySelectorAll(".card")].some(c=>/取り消した/.test(c.getAttribute("aria-label")||""))');
    await check('G スマホ：結果の関数を呼ばない・答えの中身を select しない', results().length === before && !mock.phoneAnswers);
    await check('G スマホ：横にはみ出さない（390px）', noOverflow());
    await shot('4_phone_home.png');
    await check('G JS の例外 0件', exceptions.length === 0);
    if (exceptions.length) console.log('  例外: ' + exceptions.join(' / '));
  } finally {
    try { socket && socket.close(); } catch (e) {}
    child.kill();
  }
  const ng = checks.filter(c => !c.ok).length;
  console.log('\n' + (checks.length - ng) + ' / ' + checks.length + ' OK  画像: ' + out);
  process.exit(ng ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
