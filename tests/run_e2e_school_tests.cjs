/* しけんの ひ の定期試験（school_tests）— 2026-12-14
 * ★通信なし：Supabase への要求はすべて CDP の Fetch で横取りして、見本の返事を返す
 * 見ること
 *   1 ログイン前の一覧に定期試験が全部出る（クラスの札つき）。日付は Date を 2026-12-14 に固定して見る
 *   2 A1 の学生でログイン → しけんの ひ（シート）とホームのタイルに A の分だけ／B の分が出ない
 *   3 B3 の学生 → B の分だけ
 *   4 DEMO-B（ダミー）→ 定期試験は出ない
 *   5 中国語で、名前がその言語・かなが残らない
 *   node tests/run_e2e_school_tests.cjs */
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ALL = ['zh', 'ne', 'my', 'si', 'bn', 'vi', 'uz'];
const ONLY = process.argv.slice(2);
const CODES = ONLY.length ? ONLY : ALL;

async function main() {
  const repo = path.resolve(__dirname, '..'), out = path.join(repo, '_scratch', 'school-tests-qa');
  fs.mkdirSync(out, { recursive: true });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'scg-school-tests-'));
  const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(p => fs.existsSync(p));
  if (!chrome) throw new Error('Chrome not found');
  const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  const pause = ms => new Promise(r => setTimeout(r, ms)), pending = new Map(), checks = [], exceptions = [];
  let socket, seq = 0;
  const mock = { initial: false, cls: 'A1' };
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await pause(100);
    const port = fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0];
    const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    socket = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl);
    await new Promise((res, rej) => { socket.addEventListener('open', res, { once: true }); socket.addEventListener('error', rej, { once: true }); });
    const cdp = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
    const CORS = [{ name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Access-Control-Allow-Headers', value: '*' }, { name: 'Access-Control-Allow-Methods', value: 'GET,POST,PUT,PATCH,DELETE,OPTIONS' }, { name: 'Content-Type', value: 'application/json' }];
    const reply = (id, status, body) => cdp('Fetch.fulfillRequest', { requestId: id, responseCode: status, responseHeaders: CORS, body: Buffer.from(body == null ? '' : JSON.stringify(body)).toString('base64') }).catch(() => {});
    function route(p) {
      const { requestId: id, request: rq } = p, u = new URL(rq.url), m = rq.method;
      if (m === 'OPTIONS') return reply(id, 204, null);
      if (u.pathname === '/auth/v1/token') return reply(id, 200, { access_token: 'tok', refresh_token: 'rt', user: { id: '00000000-0000-0000-0000-000000000039' } });
      if (u.pathname === '/rest/v1/profiles') return reply(id, 200, [{ student_no: 's039', display_name: 'テスト太郎', role: 'student', class_name: mock.cls }]);
      if (u.pathname === '/rest/v1/rpc/my_password_is_initial') return reply(id, 200, mock.initial);
      if (u.pathname === '/auth/v1/user' && m === 'PUT') { mock.initial = false; return reply(id, 200, { id: 'x' }); }
      return reply(id, 200, []);
    }
    socket.addEventListener('message', ev => {
      const k = JSON.parse(ev.data);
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
    const check = async (name, x) => { const ok = typeof x === 'string' ? await ev(x) : await x; checks.push({ name, ok: !!ok }); if (!ok) { await shot('failure.png'); throw new Error('FAILED: ' + name); } };
    const until = async (x, ms = 6000) => { for (let i = 0; i < ms / 60; i++) { if (await ev(x)) return true; await pause(60); } return false; };
    const click = async sel => {
      const pt = await ev('(()=>{const e=document.querySelector(' + JSON.stringify(sel) + ');if(!e)throw Error("missing "+' + JSON.stringify(sel) + ');e.scrollIntoView({block:"center",behavior:"instant"});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()');
      await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...pt });
      await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...pt }); await pause(150);
    };
    const val = (id, v) => ev('document.getElementById(' + JSON.stringify(id) + ').value=' + JSON.stringify(v));
    // 見えている文から、日本語のかな（ひらがな・カタカナ）を拾う。名前・クラス・言語ボタンは除く
    const kanaLeft = () => ev(`(()=>{
      const skip = new Set(["テスト太郎","テ","あ","ことば ・ Language","ことば"]);   /* テ＝名前の頭文字（アイコン）・あ＝文字の大きさのアイコン */
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); const hits = [];
      let n; while((n = w.nextNode())){
        const s = n.nodeValue.trim(); if(!s || skip.has(s)) continue;
        const e = n.parentElement; if(!e || e.closest("[hidden],script,style,.app,.langmenu")) continue;
        const r = e.getBoundingClientRect(); if(!r.width || !r.height) continue;
        const cs = getComputedStyle(e); if(cs.visibility==="hidden"||cs.display==="none") continue;
        const t = s.replace(/テスト太郎|ことば ・ Language/g,"");
        if(/[\\u3040-\\u30fa\\u30fc-\\u30ff]/.test(t))   /* ・（中黒）は区切りなので数えない */ hits.push(t.slice(0,40));
      } return hits; })()`);

    await cdp('Page.enable'); await cdp('Runtime.enable');
    await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

    await cdp('Page.enable'); await cdp('Runtime.enable');
    await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    /* 今日を 2026-12-14 に固定（12/14〜12/18 の4件がどれも「これから」になる日） */
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source: '(()=>{const R=Date,F=new R(2026,11,14,10,0,0).getTime();class D extends R{constructor(...a){super(...(a.length?a:[F]))}static now(){return F}}window.Date=D;})()' });
    const url = pathToFileURL(path.join(repo, 'src', 'index.html')).href;
    const open = async (lang) => {
      await cdp('Page.navigate', { url });
      await until('(()=>{const b=document.getElementById("btn-login");return b&&typeof b.onclick==="function"})()');
      await ev('localStorage.clear();sessionStorage.clear();localStorage.setItem("sp_lang",' + JSON.stringify(lang) + ')');
      await cdp('Page.reload');
      await until('(()=>{const b=document.getElementById("btn-login");return b&&typeof b.onclick==="function"&&!document.getElementById("scr-login").hidden})()');
    };
    const login = async (cls) => {
      mock.cls = cls;
      await val('in-no', 's039'); await val('in-pw', 'kiwi2026x'); await click('#btn-login');
      await until('!document.getElementById("scr-mypage").hidden || !document.getElementById("scr-notice").hidden');
      await ev('typeof goMyPage==="function" && document.getElementById("scr-mypage").hidden && goMyPage()'); await pause(300);
    };
    const listText = 'document.getElementById("exam-list").textContent';
    const sheetText = '(openExamSheet(), document.getElementById("sheet-body").textContent)';

    // 1 ログイン前
    await open('ja');
    await check('1 定期試験の数＝4', 'EXAM_DATES.school_tests.length===4');
    await check('1 ログイン前の一覧に ちゅうかん が2つ', listText + '.split("ちゅうかん しけん").length-1===2');
    await check('1 かんじ・かいわ も出る', listText + '.includes("かんじ テスト") && ' + listText + '.includes("かいわ しけん")');
    await check('1 クラスの札', listText + '.includes("B1〜B15") && ' + listText + '.includes("A1")');
    await check('1 12/14 は「きょう です」', listText + '.includes("きょう です")');
    await shot('1_login_ja.png');
    // 2 A1
    await login('A1');
    await check('2 A1 でホームに入った', '!document.getElementById("scr-mypage").hidden');
    await check('2 タイル＝あした の ちゅうかん（12/15）', 'document.getElementById("tile-exam-k").textContent.startsWith("ちゅうかん しけん") && document.getElementById("tile-exam-v").textContent==="あした です"');
    await shot('2_home_A1.png');
    const a = await ev(sheetText);
    await check('2 シートに A の3件（中間・漢字・会話）', a.split("ちゅうかん しけん").length - 1 === 1 && a.includes("かんじ テスト") && a.includes("かいわ しけん"));
    await check('2 シートに B だけの回（B1〜B15 の札）が無い', !a.includes("B1〜B15・") && a.split("B1〜B15").length - 1 === 1 /* 漢字の札 A1・B1〜B15 の1つだけ */);
    await shot('2_sheet_A1.png'); await ev('sheet.close(true)');
    // 3 B3
    await ev('doLogout()'); await open('ja'); await login('B3');
    await check('3 タイル＝きょう の ちゅうかん（12/14）', 'document.getElementById("tile-exam-k").textContent.startsWith("ちゅうかん しけん") && document.getElementById("tile-exam-v").textContent==="きょう です"');
    const b = await ev(sheetText);
    await check('3 シートに B の2件（中間・漢字）・会話は無い', b.split("ちゅうかん しけん").length - 1 === 1 && b.includes("かんじ テスト") && !b.includes("かいわ しけん"));
    await shot('3_sheet_B3.png'); await ev('sheet.close(true)');
    // 4 DEMO-B
    await ev('doLogout()'); await open('ja'); await login('DEMO-B');
    const d = await ev(sheetText);
    await check('4 ダミーのクラスには定期試験が出ない', !d.includes("ちゅうかん") && !d.includes("かんじ テスト"));
    await ev('sheet.close(true)');
    // 5 中国語
    await ev('doLogout()'); await open('zh');
    await check('5 中国語の名前', listText + '.includes("期中考试") && ' + listText + '.includes("汉字测验") && ' + listText + '.includes("口语考试")');
    const k = await kanaLeft(); await check('5 ログイン画面にかなが残っていない ' + JSON.stringify(k), k.length === 0);
    await shot('5_login_zh.png');    await check('5 ページの例外が0 ' + JSON.stringify(exceptions.slice(0, 3)), exceptions.length === 0);
  } finally {
    const ok = checks.filter(c => c.ok).length;
    checks.filter(c => !c.ok).forEach(c => console.log('NG  ' + c.name));
    console.log((ok === checks.length ? 'OK ' : 'NG ') + ok + '/' + checks.length + '（撮った画面＝_scratch/school-tests-qa）');
    try { socket && socket.close(); } catch (e) {}
    try { child.kill(); } catch (e) {}
  }
}
main().catch(e => { console.error(e.message); process.exit(1); });
