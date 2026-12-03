/* 「アンケートを 作る」：左で選んだ質問へ、右のスマホの見本も動く（2026-12-04 きあ）
 * ★通信なし（Supabase への要求は CDP で横取りして見本を返す）。12月の進路アンケート（コードの定義）で見る
 *   F1 左の「1」以外を押すと、見本がその質問まで送られる（見本の枠の中だけ。ページ全体は動かさない）
 *   F2 選んだときだけ出る質問（JFT-Basic の点数）を押すと、見本の中で条件（JFT-Basic）を選んで出してから送る
 *   F3 見本は作り直さない＝さっき見本の中で選んだ答えが残る
 *   F4 選んだ質問に印（枠線）が付き、左の一覧と真ん中の詳しい説明も切り替わる
 *   node tests/run_e2e_survey_build_focus.cjs */
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

async function main() {
  const repo = path.resolve(__dirname, '..'), out = path.join(repo, 'tmp', 'shots', 'survey-build-focus');
  fs.mkdirSync(out, { recursive: true });
  const checks = [], exceptions = [];
  const record = (name, ok) => { checks.push({ name, ok: !!ok }); console.log((ok ? 'OK   ' : 'FAIL ') + name); };

  const b64u = o => Buffer.from(JSON.stringify(o)).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  const TOKEN = b64u({ alg: 'none' }) + '.' + b64u({ sub: 'm-id', email: 'm999@stu.scg-portal.jp', exp: Math.floor(Date.now() / 1000) + 3600 }) + '.x';

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'scg-bld-focus-'));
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
      if (u.pathname === '/auth/v1/token') return reply(id, 200, { access_token: TOKEN, refresh_token: 'rt', expires_in: 3600, user: { id: 'm-id' } });
      if (u.pathname === '/rest/v1/rpc/my_password_is_initial') return reply(id, 200, false);
      if (u.pathname === '/rest/v1/rpc/my_role') return reply(id, 200, 'master');
      if (u.pathname === '/rest/v1/rpc/my_caps') return reply(id, 200, []);
      if (u.pathname === '/rest/v1/profiles' && q.includes('id=eq.m-id')) return reply(id, 200, [{ id: 'm-id', student_no: 'm999', display_name: '見本 先生', role: 'master', class_name: null }]);
      // 管理の画面はクイズセットが1つも無いと入れない（「クイズセットがありません」）
      if (u.pathname === '/rest/v1/quiz_sets') return reply(id, 200, [{ id: '00000000-0000-0000-0000-0000000000b1', title: '見本のテスト', lesson: '1', is_open: false, created_at: '2026-11-01T00:00:00Z', source_book: null, source_file: null, source_sheet: null, questions: [{ count: 1 }] }]);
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
    const shot = async n => { const r = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(out, n), Buffer.from(r.data, 'base64')); };
    const check = async (name, x) => { let ok = false; try { ok = await ev(x); } catch (e) { ok = false; } record(name, ok); };
    const until = async (x, ms = 8000) => { for (let i = 0; i < ms / 80; i++) { try { if (await ev(x)) return true; } catch (e) {} await pause(80); } return false; };
    const click = sel => ev('(' + sel + ').click()').then(() => pause(300));
    const q = sel => 'document.querySelector(' + JSON.stringify(sel) + ')';
    const setv = (sel, v) => ev(q(sel) + '.value=' + JSON.stringify(v));

    await cdp('Page.enable'); await cdp('Runtime.enable');
    await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });

    const pc = pathToFileURL(path.join(repo, 'src', 'master.html')).href;
    const ready = '(()=>{const b=document.getElementById("btn-login");return b&&typeof b.onclick==="function"})()';
    await cdp('Page.navigate', { url: pc }); await until(ready);
    await ev('localStorage.clear();sessionStorage.clear()'); await cdp('Page.reload'); await until(ready);
    await setv('#in-no', 'm999'); await setv('#in-pw', 'Kotoba2026x');
    await click(q('#btn-login'));
    record('管理の画面に入れた（ここで止まると、下の検査は意味がない）', await until('document.getElementById("scr-dash").hidden === false'));
    await click(q('button[data-view="svbuild"]'));
    record('「アンケートを 作る」が見えている', await until('document.getElementById("view-svbuild").offsetParent !== null'));
    await until('!!document.querySelector("#bld-list .qi")');
    await ev('(()=>{const p=document.getElementById("bld-pick");p.value="shinro_2026_dec_v1";p.onchange();})()');
    await until('!!document.querySelector("#bld-preview [data-question=jft_score]")');

    const keys = await ev('SurveyDB.find("shinro_2026_dec_v1").def.q.map(x=>x.k)');
    const idx = k => keys.indexOf(k);
    const phoneTop = '(()=>{const p=document.querySelector("#bld-preview").closest(".phone");return p.scrollTop})()';
    const relTop = k => '(()=>{const p=document.querySelector("#bld-preview").closest(".phone"),r=p.querySelector("[data-question=' + k + ']");return Math.round(r.getBoundingClientRect().top-p.getBoundingClientRect().top)})()';
    const pickQ = i => click('document.querySelectorAll("#bld-list .qi")[' + i + ']');

    // F3 の準備：見本の中で 1 の答え（N3）を選んでおく
    await click(q('#bld-preview [data-question=jlpt_level] input[value=n3]'));
    const winY0 = await ev('window.scrollY');

    // F1 いつも出ている質問（最終学歴）を押す
    await pickQ(idx('education'));
    await pause(900);
    await check('F1 見本の枠が下へ送られた', phoneTop + ' > 200');
    await check('F1 その質問が枠の上のほうに来ている', relTop('education') + ' >= 0 && ' + relTop('education') + ' < 120');
    record('F1 ページ全体は動かしていない', (await ev('window.scrollY')) === winY0);
    await check('F4 その質問に印（枠線）', q('#bld-preview [data-question=education]') + '.classList.contains("bld-hit")');
    await check('F4 左の一覧で選んだものが「on」', 'document.querySelectorAll("#bld-list .qi")[' + idx('education') + '].classList.contains("on") && document.querySelectorAll("#bld-list .qi.on").length === 1');
    // 番号は学生の画面と同じ（いつも出ている質問だけを数える）
    const def = await ev('SurveyDB.find("shinro_2026_dec_v1").def.q.map(x=>!!x.showWhen)');
    const stuNo = k => def.slice(0, idx(k) + 1).filter(s => !s).length;
    await check('F4 真ん中の説明もその質問（番号は学生の画面と同じ）', 'document.querySelector("#bld-detail h2").textContent.startsWith("' + stuNo('education') + '. ")');
    await check('N 左の番号＝見本の番号（最終学歴）', 'document.querySelectorAll("#bld-list .qi")[' + idx('education') + '].querySelector(".no").textContent.trim() + ". " === ' + q('#bld-preview [data-question=education] .sv-qno') + '.textContent');
    await check('N 選んだときだけ出る質問は、左でも番号なし・字下げ', '(()=>{const b=document.querySelectorAll("#bld-list .qi")[' + idx('jft_score') + '];return b.classList.contains("sub") && b.querySelector(".no").textContent === ""})()');
    await check('N 番号に抜けや重なりがない（1から順）', '(()=>{const n=[...document.querySelectorAll("#bld-list .qi .no")].map(x=>x.textContent).filter(Boolean).map(Number);return n.every((x,i)=>x===i+1)})()');
    await shot('f1_education.png');

    // F2 選んだときだけ出る質問（JFT-Basic の点数）
    await check('F2 はじめは隠れている', q('#bld-preview [data-question=jft_score]') + '.hidden === true');
    await pickQ(idx('jft_score'));
    await pause(900);
    await check('F2 押すと出る', q('#bld-preview [data-question=jft_score]') + '.hidden === false');
    await check('F2 条件の答え（JLPT以外の試験＝JFT-Basic）が見本の中で選ばれた', q('#bld-preview [data-question=other_tests] input[value=jft]') + '.checked === true');
    await check('F2 その質問が枠の上のほうに来ている', relTop('jft_score') + ' >= 0 && ' + relTop('jft_score') + ' < 120');
    await shot('f2_jft.png');

    // F3 見本は作り直していない
    await check('F3 さっき選んだ答え（N3）が残っている', q('#bld-preview [data-question=jlpt_level] input[value=n3]') + '.checked === true');

    // 最初の質問に戻ると、上まで戻る
    await pickQ(0);
    await pause(900);
    await check('F1 「1」を押すと上のほうへ戻る', phoneTop + ' < 400');

    // R もう使わないアンケート（retired＝1月の版）は「しまった」の組・回をはじめられない（12/4 きあ「1月版はいらない」）
    await check('R 1月の版は「しまった」の組にある', '(()=>{const o=[...document.querySelectorAll("#bld-pick optgroup")].find(g=>g.querySelector("option[value=shinro_2027_jan_v1]"));return !!o&&o.label.includes("しまった")})()');
    await check('R 12月の版は「決まった アンケート」の組', '(()=>{const o=[...document.querySelectorAll("#bld-pick optgroup")].find(g=>g.querySelector("option[value=shinro_2026_dec_v1]"));return !!o&&o.label.includes("決まった")})()');
    await check('R 12月の版は「回を はじめる」が出る', 'document.getElementById("bld-start").hidden === false');
    await ev('(()=>{const p=document.getElementById("bld-pick");p.value="shinro_2027_jan_v1";p.onchange();})()');
    await pause(300);
    await check('R 1月の版は「回を はじめる」が出ない', 'document.getElementById("bld-start").hidden === true');
    await check('R 1月の版の説明は「もう使わない」', 'document.getElementById("bld-note").textContent.includes("もう使わない")');

    await check('S JS の例外 0件', String(exceptions.length === 0));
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
