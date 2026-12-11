/* アンケートの回を「はじめる」前の確かめの画面と、「設問を取り直す」ボタン（2026-12-11）
 *
 *   node tests/run_e2e_survey_round_start_confirm.cjs
 *
 * ★通信なし。Supabase への要求は CDP で横取りして、このファイルの偽サーバーが返す（本物の DB・.env は使わない）。
 * 見ること：
 *   1 回の一覧：始まりの日時がまだの回は「受付前（…から）」と出る。コードの定義の回に「設問を取り直す」が出る
 *   2 はじめる：名前を入れて「はじめる」→ 確かめの画面（対象の人数・ロックの説明）が出る。この時点では回を作らない
 *   3 「もどって確かめる」→ 回を作らない・はじめるの画面に戻る
 *   4 「確かめた。はじめる」→ ここで初めて start_survey_round を呼ぶ
 *   5 設問を取り直す：受付前の回は「受付中」の断りを出さない／受付中の回は出す。押すと retake_survey_round_def に
 *     いまのコードの定義（key なし・質問あり）を送る。断られたら文を出す
 *   ダミーは全部 架空（学籍番号 2604999 など） */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const KEY = 'shinro_2026_dec_v1';
const DAY = 86400000;
const R_BEFORE = '10000000-0000-4000-8000-000000000101', R_OPEN = '10000000-0000-4000-8000-000000000102';

async function main() {
  const repo = path.resolve(__dirname, '..');
  const out = path.join(repo, 'tmp', 'shots', 'survey-round-start-confirm');
  fs.mkdirSync(out, { recursive: true });
  const now = Date.now();
  const rounds = [
    { id: R_BEFORE, survey_key: KEY, title: '検証 受付前', class_names: ['A1', 'B1'], student_ids: [], opens_at: new Date(now + 3 * DAY).toISOString(), closes_at: new Date(now + 10 * DAY).toISOString(), is_void: false },
    { id: R_OPEN, survey_key: KEY, title: '検証 受付中', class_names: ['B2'], student_ids: [], opens_at: new Date(now - DAY).toISOString(), closes_at: new Date(now + 5 * DAY).toISOString(), is_void: false },
  ];
  const profiles = [
    { id: 'm-id', student_no: 'm001', display_name: '検証マスター', role: 'master', class_name: null, bundle: 'info_admin' },
    { id: 's1', student_no: '2604999', display_name: 'テスト太郎', role: 'student', class_name: 'A1' },
    { id: 's2', student_no: '2604998', display_name: 'テスト花子', role: 'student', class_name: 'B1' },
    { id: 's3', student_no: '2604997', display_name: 'テスト次郎', role: 'student', class_name: 'B2' },
  ];
  const calls = [];            // rpc の呼び出し（名前と中身）
  let retakeReply = { status: 200, body: { saved: true, changed: true } };

  function serve(method, url, body) {
    const u = new URL(url), p = u.pathname;
    if (method === 'OPTIONS') return { status: 204, body: null };
    if (p === '/auth/v1/token') return { status: 200, body: { access_token: 'dummy-token', refresh_token: 'dummy-refresh', user: { id: 'm-id' } } };
    if (p.startsWith('/rest/v1/rpc/')) {
      const fn = p.slice('/rest/v1/rpc/'.length);
      let args = {}; try { args = body ? JSON.parse(body) : {}; } catch (e) {}
      calls.push({ fn, args });
      if (fn === 'my_role') return { status: 200, body: 'master' };
      if (fn === 'run_target_count') return { status: 200, body: (args.p_class_names || []).length ? 2 : 3 };
      if (fn === 'start_survey_round') return { status: 200, body: { round_id: '10000000-0000-4000-8000-000000000199', target_count: 2 } };
      if (fn === 'retake_survey_round_def') return retakeReply;
      return { status: 200, body: [] };
    }
    if (p.startsWith('/rest/v1/')) {
      const table = p.slice('/rest/v1/'.length);
      if (method !== 'GET') return { status: 403, body: { message: 'この検査では書き込まない' } };
      if (table === 'quiz_sets') return { status: 200, body: [{ id: '20000000-0000-4000-8000-000000000001', title: 'ダミー小テスト', lesson: '1-1' }] };   // 無いと管理画面が開かない
      if (table === 'survey_rounds') {
        const key = (u.searchParams.get('survey_key') || '').replace(/^eq\./, '');
        return { status: 200, body: rounds.filter(r => !key || r.survey_key === key) };
      }
      if (table === 'profiles') {   // id=eq.… / role=eq.… などの eq だけ解釈する
        let rows = profiles.slice();
        for (const [k, v] of u.searchParams) { const m = /^eq\.(.*)$/.exec(v); if (m && k !== 'select') rows = rows.filter(r => String(r[k]) === m[1]); }
        return { status: 200, body: rows };
      }
      return { status: 200, body: [] };
    }
    return { status: 404, body: { message: 'not found' } };
  }

  const results = [], exceptions = [], blocked = [];
  const check = (name, ok) => { results.push({ name, ok: !!ok }); console.log((ok ? 'OK   ' : 'FAIL ') + name); };

  const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(p => fs.existsSync(p));
  if (!chrome) throw Error('Chrome not found');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'scg-svround-confirm-'));
  const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  const pause = ms => new Promise(r => setTimeout(r, ms));
  const pending = new Map();
  let socket, seq = 0;
  try {
    const active = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 150 && !fs.existsSync(active); i++) await pause(80);
    const port = fs.readFileSync(active, 'utf8').split(/\r?\n/)[0];
    const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    socket = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl);
    await new Promise((res, rej) => { socket.addEventListener('open', res, { once: true }); socket.addEventListener('error', rej, { once: true }); });
    const cdp = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
    const H = [{ name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Access-Control-Allow-Headers', value: '*' },
      { name: 'Access-Control-Allow-Methods', value: 'GET,POST,PUT,PATCH,DELETE,OPTIONS' }, { name: 'Access-Control-Expose-Headers', value: 'Content-Range' },
      { name: 'Content-Range', value: '0-0/1' }, { name: 'Content-Type', value: 'application/json' }];
    socket.addEventListener('message', e => {
      const k = JSON.parse(e.data);
      if (k.id) { const q = pending.get(k.id); if (!q) return; pending.delete(k.id); k.error ? q.reject(Error(JSON.stringify(k.error))) : q.resolve(k.result || {}); }
      else if (k.method === 'Runtime.exceptionThrown') exceptions.push(k.params.exceptionDetails.exception?.description || k.params.exceptionDetails.text);
      else if (k.method === 'Fetch.requestPaused') {
        const id = k.params.requestId, rq = k.params.request;
        if (rq.url.startsWith('file:') || rq.url.startsWith('blob:') || rq.url.startsWith('data:')) cdp('Fetch.continueRequest', { requestId: id }).catch(() => {});
        else if (new URL(rq.url).hostname.endsWith('.supabase.co')) {
          const r = serve(rq.method, rq.url, rq.postData);
          cdp('Fetch.fulfillRequest', { requestId: id, responseCode: r.status, responseHeaders: H, body: Buffer.from(r.body == null ? '' : JSON.stringify(r.body)).toString('base64') }).catch(() => {});
        } else { blocked.push(new URL(rq.url).hostname); cdp('Fetch.failRequest', { requestId: id, errorReason: 'BlockedByClient' }).catch(() => {}); }
      }
    });
    const ev = async expr => { const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
    const until = async (expr, label) => { for (let i = 0; i < 150; i++) { try { if (await ev(expr)) return; } catch (e) {} await pause(60); } throw Error('その状態になりませんでした: ' + label); };
    const shot = async name => { const r = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }); fs.writeFileSync(path.join(out, name), Buffer.from(r.data, 'base64')); };
    const J = JSON.stringify;
    const started = () => calls.filter(c => c.fn === 'start_survey_round').length;

    await cdp('Page.enable'); await cdp('Runtime.enable');
    await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });

    const loginReady = '(()=>{const b=document.getElementById("btn-login");return !!b&&typeof b.onclick==="function"})()';
    await cdp('Page.navigate', { url: pathToFileURL(path.join(repo, 'src', 'master.html')).href });
    await until(loginReady, 'ログインのボタン');
    await ev('localStorage.clear();sessionStorage.clear()'); await cdp('Page.reload'); await until(loginReady, 'ログインのボタン（読み直し後）');
    await ev('document.getElementById("in-no").value="m001";document.getElementById("in-pw").value="dummy";document.getElementById("btn-login").click()');
    await until('!document.getElementById("scr-dash").hidden', '管理画面が開く');
    await ev('document.querySelector("[data-view=survey]").click()');
    await until('!document.getElementById("view-survey").hidden', 'アンケート結果の画面');
    await ev('(()=>{const s=document.getElementById("sv-pick");s.value=' + J(KEY) + ';s.dispatchEvent(new Event("change"));})()');
    const rowSel = id => 'document.querySelector("#sv-rounds-list tr[data-roundid=\\"' + id + '\\"]")';
    await until('!!' + rowSel(R_OPEN), '回の一覧が出る');

    console.log('── 1 回の一覧 ──');
    const st = await ev('(()=>{const r=id=>document.querySelector("#sv-rounds-list tr[data-roundid=\\""+id+"\\"]");'
      + 'return {before:r(' + J(R_BEFORE) + ').querySelector(".pill").textContent,open:r(' + J(R_OPEN) + ').querySelector(".pill").textContent,'
      + 'btns:[...document.querySelectorAll("#sv-rounds-list .svr-retake")].length}})()');
    check('受付前の回は「受付前（…から）」と出る', /^受付前（.+から）$/.test(st.before));
    check('受付中の回は「受付中」', st.open === '受付中');
    check('コードの定義の回（2本）に「設問を取り直す」が出る', st.btns === 2);
    await shot('1_rounds.png');

    console.log('── 2〜4 はじめる前の確かめ ──');
    await ev('document.getElementById("sv-btn-newround").click()');
    await until('document.getElementById("svround-dlg").open && !!document.querySelector(".svround-cls-chk")', 'はじめるの画面とクラスの一覧');
    await ev('(()=>{const c=[...document.querySelectorAll(".svround-cls-chk")];c.filter(x=>x.value==="A1"||x.value==="B1").forEach(x=>{x.checked=true;x.dispatchEvent(new Event("change"));});'
      + 'const n=document.getElementById("svround-name");n.value="検証 新しい回";n.dispatchEvent(new Event("input"));})()');
    await until('/2人/.test(document.getElementById("svround-target").textContent)', '対象人数が出る');
    await ev('document.getElementById("svround-start").click()');
    await until('document.getElementById("cfm-dlg").open', '確かめの画面が出る');
    const cf = await ev('({title:document.getElementById("cfm-title").textContent,body:document.getElementById("cfm-body").textContent,ok:document.getElementById("cfm-ok").textContent,cancel:document.getElementById("cfm-cancel").textContent})');
    await shot('2_confirm.png');
    check('確かめの画面：対象のクラスと人数（「A1・B1」（2人））', cf.body.includes('「A1・B1」（2人）'));
    check('確かめの画面：1人でも回答を送ると直せなくなる（ロック）と書いてある', cf.body.includes('直せなくなります') && cf.body.includes('ロック'));
    check('確かめの画面：ボタンは「確かめた。はじめる」と「もどって確かめる」', cf.ok === '確かめた。はじめる' && cf.cancel === 'もどって確かめる');
    check('確かめの画面が出ている間は、まだ回を作っていない', started() === 0);

    await ev('document.getElementById("cfm-cancel").click()');
    await until('!document.getElementById("cfm-dlg").open', '確かめの画面が閉じる');
    await pause(200);
    check('「もどって確かめる」：回を作らない・はじめるの画面は開いたまま', started() === 0 && await ev('document.getElementById("svround-dlg").open'));
    check('「もどって確かめる」：入れた名前は消えない', await ev('document.getElementById("svround-name").value') === '検証 新しい回');

    await ev('document.getElementById("svround-start").click()');
    await until('document.getElementById("cfm-dlg").open', '確かめの画面がもう一度出る');
    await ev('document.getElementById("cfm-ok").click()');
    await until('!document.getElementById("svround-dlg").open', 'はじめるの画面が閉じる');
    const st1 = calls.filter(c => c.fn === 'start_survey_round');
    check('「確かめた。はじめる」：ここで初めて回を作る（1回だけ）', st1.length === 1);
    check('作る回の中身（アンケート・名前・クラス）', st1[0] && st1[0].args.p_survey_key === KEY && st1[0].args.p_title === '検証 新しい回'
      && JSON.stringify(st1[0].args.p_class_names) === JSON.stringify(['A1', 'B1']));

    console.log('── 5 設問を取り直す ──');
    const clickRetake = async id => {
      await until('!!' + rowSel(id) + '&&!!' + rowSel(id) + '.querySelector(".svr-retake")', '取り直しのボタン');
      await ev(rowSel(id) + '.querySelector(".svr-retake").click()');
      await until('document.getElementById("cfm-dlg").open', '取り直しの確かめ');
      return ev('document.getElementById("cfm-body").textContent');
    };
    const b1 = await clickRetake(R_BEFORE);
    check('受付前の回：「受付中です」の断りを出さない', !b1.includes('受付中'));
    check('取り直しの確かめ：回答が1件でもあれば取り直せないと書いてある', b1.includes('回答が1件でも'));
    await ev('document.getElementById("cfm-ok").click()');
    await until('document.getElementById("sv-rounds-msg").textContent.includes("取り直しました")', '取り直したと出る');
    const rt = calls.filter(c => c.fn === 'retake_survey_round_def');
    check('取り直し：回の id と、いまのコードの定義（key なし・質問あり）を送る', rt.length === 1 && rt[0].args.p_round_id === R_BEFORE
      && rt[0].args.p_def && !('key' in rt[0].args.p_def) && Array.isArray(rt[0].args.p_def.q) && rt[0].args.p_def.q.length > 0);

    const b2 = await clickRetake(R_OPEN);
    check('受付中の回：答えている途中の学生がいるかもしれないと断る', b2.includes('受付中') && b2.includes('途中'));
    await ev('document.getElementById("cfm-cancel").click()');
    await until('!document.getElementById("cfm-dlg").open', '確かめが閉じる');
    check('「やめる」なら取り直さない', calls.filter(c => c.fn === 'retake_survey_round_def').length === 1);

    retakeReply = { status: 400, body: { code: '23514', message: 'この回には回答が 3 件あるので、設問の写しは取り直せません' } };
    await clickRetake(R_OPEN);
    await ev('document.getElementById("cfm-ok").click()');
    await until('document.getElementById("sv-rounds-msg").textContent.includes("取り直せませんでした")', '断られたと出る');
    check('断られたら、サーバーの文をそのまま出す（回答が何件あるか）', (await ev('document.getElementById("sv-rounds-msg").textContent')).includes('回答が 3 件'));
    await shot('3_retake_refused.png');

    check('外への通信は CDN のライブラリ（cdnjs）だけで、それも止めた（run_e2e_survey_rounds.cjs と同じ扱い）', blocked.every(h => h === 'cdnjs.cloudflare.com'));
    if (blocked.length) console.log('        止めた先: ' + [...new Set(blocked)].join(', '));
    check('JS の例外なし', exceptions.length === 0);
    if (exceptions.length) console.log(exceptions.join('\n'));
  } finally {
    try { socket && socket.close(); } catch (e) {}
    child.kill();
    await pause(300);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) {}
  }
  const ng = results.filter(r => !r.ok).length;
  console.log('\n' + (results.length - ng) + ' / ' + results.length + ' OK');
  process.exit(ng ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
