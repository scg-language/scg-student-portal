/* 職員（マスター）のパスワードの決め直しと、パスワードの目 — 2026-12-03
 * ★通信なし（Supabase への要求は CDP で横取りして見本を返す）。ID は m002（見本）
 *   P スマホ（master-phone.html・390px）
 *     P1 ログインのパスワード欄に目のボタンがあり、押すと見える⇔伏せる
 *     P2 はじめのパスワードのまま → 決め直しの画面（戻れない・ログアウトだけ）。ホームは出さない
 *     P3 手元の検査（短い・英字だけ・2つが違う）は送らずに理由を出す
 *     P4 サーバーに断られた（漏れたパスワード）→ ふつうの日本語で理由
 *     P5 決め直した → PUT /auth/v1/user に新しいパスワード → ホームと「変えました」
 *     P6 メニューの「パスワードを変える」→「変えずに戻る」でホーム
 *     P7 はじめのパスワードでない人 → そのままホーム
 *   C PC（master.html）
 *     C1 はじめのパスワードのまま → 決め直しの画面。左のメニューの画面は出さない
 *     C2 決め直した → 画面が出る・「変えました」の知らせ
 *     C3 左の「パスワードを変える」→「変えずに戻る」
 *     C4 はじめのパスワードでない人 → そのまま
 *   S 部品（staff-password.js）の見張り：innerHTML を使っていない・ひらがな書きの語が無い
 *   node tests/run_e2e_staff_password.cjs */
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

async function main() {
  const repo = path.resolve(__dirname, '..'), out = path.join(repo, 'tmp', 'shots', 'staff-password');
  fs.mkdirSync(out, { recursive: true });
  const checks = [], exceptions = [];
  const record = (name, ok) => { checks.push({ name, ok: !!ok }); console.log((ok ? 'OK   ' : 'FAIL ') + name); };

  const spSrc = fs.readFileSync(path.join(repo, 'src', 'assets', 'staff-password.js'), 'utf8');
  record('S innerHTML を使っていない', !/\.innerHTML\s*=/.test(spSrc));
  const code = spSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const leaked = ['えらぶ', 'ぜんいん', 'もどる', 'かえる', 'きめる', 'ぱすわーど', 'ろぐあうと'].filter(w => code.includes(w));
  record('S 文言：学生画面の言い回し（ひらがな書き）が混ざっていない', leaked.length === 0);

  /* 見本のトークン（中身は m002 のメールだけ。署名は見ない） */
  const b64u = o => Buffer.from(JSON.stringify(o)).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  const TOKEN = b64u({ alg: 'none' }) + '.' + b64u({ sub: 'm-id', email: 'm002@stu.scg-portal.jp', exp: Math.floor(Date.now() / 1000) + 3600 }) + '.x';
  const mock = { initial: true, weak: false, puts: [] };

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'scg-staff-pw-'));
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
      if (u.pathname === '/auth/v1/user' && m === 'PUT') {
        mock.puts.push(JSON.parse(rq.postData || '{}'));
        if (mock.weak) return reply(id, 422, { code: 422, error_code: 'weak_password', msg: 'Password is known to be weak', weak_password: { reasons: ['pwned'] } });
        mock.initial = false;
        return reply(id, 200, { id: 'm-id' });
      }
      if (u.pathname === '/rest/v1/rpc/my_password_is_initial') return reply(id, 200, mock.initial);
      if (u.pathname === '/rest/v1/rpc/ack_notice') { mock.acks = true; return reply(id, 200, null); }
      if (u.pathname === '/rest/v1/rpc/my_role') return reply(id, 200, 'master');
      if (u.pathname === '/rest/v1/rpc/my_caps') return reply(id, 200, []);
      if (u.pathname === '/rest/v1/profiles') {
        if (q.includes('id=eq.m-id')) return reply(id, 200, [{ id: 'm-id', student_no: 'm002', display_name: '見本 先生', role: 'master', class_name: null }]);
        return reply(id, 200, []);
      }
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
    const shot = async n => { const r = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }); fs.writeFileSync(path.join(out, n), Buffer.from(r.data, 'base64')); };
    const check = async (name, x) => { let ok = false; try { ok = typeof x === 'string' ? await ev(x) : await x; } catch (e) { ok = false; } record(name, ok); };
    const until = async (x, ms = 8000) => { for (let i = 0; i < ms / 80; i++) { try { if (await ev(x)) return true; } catch (e) {} await pause(80); } return false; };
    const click = sel => ev('(' + sel + ').click()').then(() => pause(300));
    const q = sel => 'document.querySelector(' + JSON.stringify(sel) + ')';
    const shown = sel => '(()=>{const e=' + q(sel) + ';return !!e&&e.offsetParent!==null})()';
    const setv = (sel, v) => ev(q(sel) + '.value=' + JSON.stringify(v));
    const msg = 'document.getElementById("spw-msg").textContent';

    await cdp('Page.enable'); await cdp('Runtime.enable');
    await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] });

    /* ════════ P スマホ ════════ */
    await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const phone = pathToFileURL(path.join(repo, 'src', 'master-phone.html')).href;
    const phoneLogin = async () => {
      await cdp('Page.navigate', { url: phone });
      await until(shown('#in-pw'));
      await ev('localStorage.clear();sessionStorage.clear()'); await cdp('Page.reload'); await until(shown('#in-pw'));
      await setv('#in-no', 'm002'); await setv('#in-pw', 'scgm002');
      await click('[...document.querySelectorAll("button.go")].find(b=>b.textContent==="ログイン")');
    };
    mock.initial = true;
    await cdp('Page.navigate', { url: phone }); await until(shown('#in-pw'));
    await check('P1 ログインのパスワード欄に目のボタンがある', '!!document.querySelector("#in-pw").parentNode.querySelector(".pwbtn")');
    await click('document.querySelector("#in-pw").parentNode.querySelector(".pwbtn")');
    await check('P1 目を押すと見える（type=text）', 'document.getElementById("in-pw").type === "text"');
    await click('document.querySelector("#in-pw").parentNode.querySelector(".pwbtn")');
    await check('P1 もう一度押すと伏せる', 'document.getElementById("in-pw").type === "password"');
    await shot('p1_login.png');

    await phoneLogin();
    await until(shown('#spw-save'));
    await check('P2 はじめのパスワードのまま → 決め直しの画面', shown('#spw-save'));
    await check('P2 戻れない（「変えずに戻る」が無い・ログアウトだけ）', '!document.getElementById("spw-back") && !!document.getElementById("spw-logout")');
    await check('P2 ホームの中身は出していない', '!document.querySelector(".card")');
    await check('P2 新しいパスワードの欄にも目のボタン', '!!document.querySelector("#spw-new").parentNode.querySelector(".pwbtn") && !!document.querySelector("#spw-new2").parentNode.querySelector(".pwbtn")');
    await check('P2 スマホ幅で横にはみ出さない', 'document.documentElement.scrollWidth <= window.innerWidth');
    await shot('p2_forced.png');

    await setv('#spw-new', 'abc12'); await setv('#spw-new2', 'abc12'); await click(q('#spw-save'));
    await check('P3 短い → 「8文字以上」・送らない', msg + '.includes("8文字以上") && ' + mock.puts.length + ' === 0');
    await setv('#spw-new', 'abcdefgh'); await setv('#spw-new2', 'abcdefgh'); await click(q('#spw-save'));
    await check('P3 英字だけ → 「英字と数字をまぜて」', msg + '.includes("英字と数字")');
    await setv('#spw-new', 'abcd1234'); await setv('#spw-new2', 'abcd1235'); await click(q('#spw-save'));
    await check('P3 2つが違う → 「同じになっていません」', msg + '.includes("同じになっていません")');
    record('P3 ここまで1回も送っていない', mock.puts.length === 0);

    mock.weak = true;
    await setv('#spw-new', 'password1'); await setv('#spw-new2', 'password1'); await click(q('#spw-save'));
    await until(msg + '.length > 0');
    await check('P4 漏れたパスワードで断られた → ふつうの日本語で理由', msg + '.includes("外に知られています")');
    await check('P4 サーバーの英文を見せない', '!/weak|known/i.test(' + msg + ')');

    mock.weak = false;
    await setv('#spw-new', 'Kotoba2026x'); await setv('#spw-new2', 'Kotoba2026x'); await click(q('#spw-save'));
    await until('!document.getElementById("spw-save")');
    record('P5 PUT /auth/v1/user に新しいパスワードを送った', mock.puts.length === 2 && mock.puts[1].password === 'Kotoba2026x');
    /* 2026-12-03 きあ：はじめての決め直しのあとは、学生と同じ順に「学生が読むお知らせ」を1回見せる（記録はしない） */
    const isHome = '(document.querySelector("h1.pg")||{}).textContent === "今日の HR"';
    await until(shown('#rn'));
    await check('P5 決め直したあとは「学生が読むお知らせ」（まだホームではない）', shown('#rn') + ' && !(' + isHome + ')');
    await check('P5 「変えました」を出す', '(document.getElementById("toast")||{}).textContent?.includes("パスワードを変えました")');
    await check('P5 お知らせの本文（policy-notice.js の文）が出ている', 'document.querySelectorAll("#rn .pn-h").length === window.POLICY_NOTICE.sections.length');
    await check('P5 学生が読む画面だと分かる説明がある', 'document.querySelector("#rn .rn-lead").textContent.includes("学生は")');
    await check('P5 言語を切り替えられる（9言語）', 'document.querySelectorAll("#rn .rn-langs button").length === window.POLICY_NOTICE.langs().length && window.POLICY_NOTICE.langs().length >= 9');
    await click('[...document.querySelectorAll("#rn .rn-langs button")].find(b=>b.textContent==="English")');
    await check('P5 English を押すと英語の文になる', 'document.querySelector("#rn .rn-title").textContent === window.POLICY_NOTICE.title.en');
    await click('[...document.querySelectorAll("#rn .rn-langs button")].find(b=>b.textContent==="日本語")');
    await shot('p5_notice.png');
    const putsBefore = mock.puts.length;
    await click(q('#rn-ok'));
    await until(isHome);
    await check('P5 「読みました」でホームへ', isHome + ' && !document.getElementById("rn")');
    await check('P5 「読みました」は何も送らない（学生の記録 ack_notice を呼ばない）', String(!mock.acks) + ' && ' + mock.puts.length + ' === ' + putsBefore);
    await shot('p5_done.png');

    await click(q('#menu-rn'));
    await until(shown('#rn'));
    await check('P8 メニューの「学生が読むお知らせ」で読み直せる', shown('#rn') + ' && document.getElementById("rn-ok").textContent.includes("戻る")');
    await click(q('#rn-ok'));
    await until(isHome);
    await check('P8 「ホームへ戻る」でホーム', isHome + ' && !document.getElementById("rn")');

    await click(q('#menu-pw'));
    await until(shown('#spw-back'));
    await check('P6 メニューから開くと「変えずに戻る」がある・ログアウトは無い', shown('#spw-back') + ' && !document.getElementById("spw-logout")');
    await click(q('#spw-back'));
    await check('P6 「変えずに戻る」でホーム', '!document.getElementById("spw-save")');

    mock.initial = false; mock.puts = [];
    await phoneLogin();
    await until('!!document.querySelector(".hd-tt") && !document.getElementById("in-pw")');
    await check('P7 はじめのパスワードでない人は、そのままホーム', '!document.getElementById("spw-save") && !document.getElementById("in-pw")');
    await check('P7 その人にはお知らせを出さない（出すのは決め直しの直後だけ）', '!document.getElementById("rn")');
    await check('P9 ホーム画面に入れたときの名前は「SCGマスター」・開くのはマスターの画面', 'document.querySelector("link[rel=manifest]").getAttribute("href") === "manifest-master.webmanifest" && document.querySelector("meta[name=apple-mobile-web-app-title]").content === "SCGマスター" && !!document.querySelector("link[rel=apple-touch-icon]")');

    /* ════════ C PC ════════ */
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1400, height: 1000, deviceScaleFactor: 1, mobile: false });
    const pc = pathToFileURL(path.join(repo, 'src', 'master.html')).href;
    const ready = '(()=>{const b=document.getElementById("btn-login");return b&&typeof b.onclick==="function"})()';
    const pcLogin = async () => {
      await cdp('Page.navigate', { url: pc }); await until(ready);
      await ev('localStorage.clear();sessionStorage.clear()'); await cdp('Page.reload'); await until(ready);
      await setv('#in-no', 'm002'); await setv('#in-pw', 'scgm002');
      await click(q('#btn-login'));
    };
    mock.initial = true; mock.puts = [];
    await pcLogin();
    await until(shown('#spw-save'));
    await check('C1 はじめのパスワードのまま → 決め直しの画面', shown('#spw-save'));
    await check('C1 管理の画面は出さない', 'document.getElementById("scr-dash").hidden === true');
    await check('C1 欄に目のボタン', '!!document.querySelector("#spw-new").parentNode.querySelector(".pwbtn")');
    await shot('c1_forced.png');
    await setv('#spw-new', 'Kotoba2026x'); await setv('#spw-new2', 'Kotoba2026x'); await click(q('#spw-save'));
    await until('document.getElementById("scr-dash").hidden === false');
    await check('C2 決め直したあとは管理の画面', 'document.getElementById("scr-dash").hidden === false && document.getElementById("scr-pw").hidden === true');
    await check('C2 「変えました」の知らせ', 'document.getElementById("cfm-dlg").open && document.getElementById("cfm-title").textContent.includes("変えました")');
    record('C2 新しいパスワードを送った', mock.puts.length === 1 && mock.puts[0].password === 'Kotoba2026x');
    await click(q('#cfm-ok'));
    await click(q('#btn-pw'));
    await check('C3 左の「パスワードを変える」で開く（戻れる）', shown('#spw-back'));
    await click(q('#spw-back'));
    await check('C3 「変えずに戻る」で管理の画面', 'document.getElementById("scr-dash").hidden === false && document.getElementById("scr-pw").hidden === true');

    mock.initial = false;
    await pcLogin();
    await until('document.getElementById("scr-dash").hidden === false');
    await check('C4 はじめのパスワードでない人は、そのまま管理の画面', 'document.getElementById("scr-dash").hidden === false && document.getElementById("scr-pw").hidden === true');

    await check('S JS の例外 0件', exceptions.length === 0);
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
