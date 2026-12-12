/* 学生の画面を7言語で通す — 2026-12-11（ui-langs.js）
 * ★通信なし：Supabase への要求はすべて CDP の Fetch で横取りして、見本の返事を返す（本物の DB・資格情報は使わない）
 * 言語ごとに見ること
 *   1 ログインの画面がその言語（ボタン・欄の名前）。🌐 のメニューでその言語が選べる（じゅんびちゅう でない）
 *   2 はじめてのログイン → パスワードの決め直しの画面がその言語。手元の検査の理由もその言語
 *   3 決め直し → ホーム・マイ・テストの一覧がその言語
 *   4 見えている文に、ひらがな・カタカナが残っていない（名前・クラス・「ことば ・ Language」・アンケートの回の名前は除く）
 *   5 ページの例外が0
 * 撮った画面＝_scratch/ui-langs-qa/<言語>_*.png
 *   node tests/run_e2e_ui_langs.cjs [言語…] */
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ALL = ['zh', 'ne', 'my', 'si', 'bn', 'vi', 'uz'];
const ONLY = process.argv.slice(2);
const CODES = ONLY.length ? ONLY : ALL;

async function main() {
  const repo = path.resolve(__dirname, '..'), out = path.join(repo, '_scratch', 'ui-langs-qa');
  fs.mkdirSync(out, { recursive: true });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'scg-ui-langs-'));
  const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(p => fs.existsSync(p));
  if (!chrome) throw new Error('Chrome not found');
  const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  const pause = ms => new Promise(r => setTimeout(r, ms)), pending = new Map(), checks = [], exceptions = [];
  let socket, seq = 0;
  const mock = { initial: true };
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
      if (u.pathname === '/rest/v1/profiles') return reply(id, 200, [{ student_no: 's039', display_name: 'テスト太郎', role: 'student', class_name: 'DEMO-B' }]);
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

    for (const c of CODES) {
      mock.initial = true;
      await cdp('Page.navigate', { url: pathToFileURL(path.join(repo, 'src', 'index.html')).href });
      await until('(()=>{const b=document.getElementById("btn-login");return b&&typeof b.onclick==="function"})()');
      await ev('localStorage.clear();sessionStorage.clear();localStorage.setItem("sp_lang",' + JSON.stringify(c) + ')');
      await cdp('Page.reload');
      await until('(()=>{const b=document.getElementById("btn-login");return b&&typeof b.onclick==="function"&&!document.getElementById("scr-login").hidden})()');
      // 1
      await check(c + ' 1 言語が選べる（ready）', 'LANGS.find(l=>l.code===' + JSON.stringify(c) + ').ready===true && LANG===' + JSON.stringify(c));
      await check(c + ' 1 ログインのボタンがその言語', 'document.querySelector("[data-i18n=\\"login.btn\\"]") ? document.querySelector("[data-i18n=\\"login.btn\\"]").textContent===I18N[LANG]["login.btn"] : true');
      await check(c + ' 1 html の lang', 'document.documentElement.lang===' + JSON.stringify(c));
      const k1 = await kanaLeft(); await check(c + ' 1 ログイン画面にかなが残っていない ' + JSON.stringify(k1), k1.length === 0);
      await shot(c + '_1_login.png');
      // 2
      await val('in-no', 's039'); await val('in-pw', 'scgs039'); await click('#btn-login');
      await check(c + ' 2 決め直しの画面', until('!document.getElementById("scr-password").hidden'));
      await val('pw-new', 'abc123'); await val('pw-new2', 'abc123'); await click('#btn-pw-save'); await pause(200);
      await check(c + ' 2 短いときの理由がその言語', 'document.getElementById("pw-msg").textContent.includes(I18N[LANG]["pw.err.len"])');
      const k2 = await kanaLeft(); await check(c + ' 2 決め直しの画面にかなが残っていない ' + JSON.stringify(k2), k2.length === 0);
      await shot(c + '_2_password.png');
      // 3
      await val('pw-new', 'kiwi2026x'); await val('pw-new2', 'kiwi2026x'); await click('#btn-pw-save');
      await check(c + ' 3 ホームへ', until('!document.getElementById("scr-mypage").hidden'));
      await check(c + ' 3 かえましたのシートがその言語', until('!document.getElementById("sheet").hidden && document.getElementById("sheet-body").textContent.includes(I18N[LANG]["pw.done"])'));
      await shot(c + '_3_pwdone.png');
      await ev('sheet.close(true)'); await pause(300);
      const k3 = await kanaLeft(); await check(c + ' 3 ホームにかなが残っていない ' + JSON.stringify(k3), k3.length === 0);
      /* 12/13：下のタブの「お知らせ」は見本を開くので隠す（タイルと同じ MENU_OPEN）。見えるタブは3つ */
      await check(c + ' 3 下のタブにお知らせが出ない', '!document.getElementById("tabbar").hidden && [...document.querySelectorAll("#tabbar [data-tab]")].filter(b=>b.offsetParent!==null).map(b=>b.dataset.tab).join()==="home,learn,me"');
      await shot(c + '_4_home.png');
      await ev('goSettings()'); await pause(300);
      const k4 = await kanaLeft(); await check(c + ' 3 マイにかなが残っていない ' + JSON.stringify(k4), k4.length === 0);
      await shot(c + '_5_settings.png');
    }
    await check('5 ページの例外が0 ' + JSON.stringify(exceptions.slice(0, 3)), exceptions.length === 0);
  } finally {
    const ok = checks.filter(c => c.ok).length;
    checks.filter(c => !c.ok).forEach(c => console.log('NG  ' + c.name));
    console.log((ok === checks.length ? 'OK ' : 'NG ') + ok + '/' + checks.length + '（撮った画面＝_scratch/ui-langs-qa）');
    try { socket && socket.close(); } catch (e) {}
    try { child.kill(); } catch (e) {}
  }
}
main().catch(e => { console.error(e.message); process.exit(1); });
