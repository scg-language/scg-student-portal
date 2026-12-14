/* 学生の画面：はじめの言語・下の行・「あと ◯日」の読み — 2026-12-14
 * ★通信なし（file: 以外はすべて止める）。ログインしない
 * 見ること
 *   1 言語を選んだことがなければ、スマホの表示言語（navigator.languages）で始まる。9言語に無ければ次の候補、無ければ日本語
 *   2 スマホの言語は保存しない（🌐 で選んだときだけ sp_lang に残る）。選んだ言語があれば、それがスマホの言語より先
 *   3 下の行は「SCG ＋ その言語の 学生ポータル」。どの言語でも「デモ」の類が出ない
 *   4 日本語の「あと ◯日」は日数ごとの読みのふりがな（2＝ふつか・4＝よっか・14＝じゅうよっか・20＝はつか・11＝にち）。ほかの言語は訳のまま
 *   node tests/run_e2e_device_lang.cjs */
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

async function main() {
  const repo = path.resolve(__dirname, '..');
  const url = pathToFileURL(path.join(repo, 'src', 'index.html')).href;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'scg-device-lang-'));
  const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(p => fs.existsSync(p));
  if (!chrome) throw new Error('Chrome not found');
  const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  const pause = ms => new Promise(r => setTimeout(r, ms)), pending = new Map(), checks = [], exceptions = [];
  let socket, seq = 0;
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await pause(100);
    const port = fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0];
    const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    socket = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl);
    await new Promise((res, rej) => { socket.addEventListener('open', res, { once: true }); socket.addEventListener('error', rej, { once: true }); });
    const cdp = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
    socket.addEventListener('message', e => {
      const k = JSON.parse(e.data);
      if (k.id) { const p = pending.get(k.id); if (!p) return; pending.delete(k.id); k.error ? p.reject(new Error(JSON.stringify(k.error))) : p.resolve(k.result || {}); }
      else if (k.method === 'Runtime.exceptionThrown') exceptions.push(k.params.exceptionDetails.exception?.description || k.params.exceptionDetails.text);
      else if (k.method === 'Fetch.requestPaused') {
        if (k.params.request.url.startsWith('file:')) cdp('Fetch.continueRequest', { requestId: k.params.requestId }).catch(() => {});
        else cdp('Fetch.failRequest', { requestId: k.params.requestId, errorReason: 'BlockedByClient' }).catch(() => {});
      }
    });
    const ev = async x => { const r = await cdp('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
    const check = (name, ok) => { checks.push({ name, ok: !!ok }); console.log((ok ? 'OK   ' : 'FAIL ') + name); };
    await cdp('Page.enable'); await cdp('Runtime.enable');
    await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });

    let scriptId = null;
    // langs＝スマホの表示言語の並び。saved＝前に 🌐 で選んだ言語（null＝選んだことがない）
    const open = async (langs, saved) => {
      if (scriptId) await cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: scriptId });
      const src = 'Object.defineProperty(Navigator.prototype,"languages",{get:()=>' + JSON.stringify(langs) + '});' +
                  'Object.defineProperty(Navigator.prototype,"language",{get:()=>' + JSON.stringify(langs[0] || '') + '});' +
                  'try{localStorage.clear();' + (saved ? 'localStorage.setItem("sp_lang",' + JSON.stringify(saved) + ');' : '') + '}catch(e){}';
      scriptId = (await cdp('Page.addScriptToEvaluateOnNewDocument', { source: src })).identifier;
      await cdp('Page.navigate', { url });
      for (let i = 0; i < 100; i++) { try { if (await ev('typeof LANG==="string"&&typeof exDaysHtml==="function"&&!!document.querySelector("footer span")')) break; } catch (e) {} await pause(50); }
      await pause(150);
    };
    const footerOk = async code => ev('(()=>{const f=document.querySelector("footer").textContent.trim();return f==="SCG "+I18N[' + JSON.stringify(code) + ']["app.title"]&&!/デモ|demo|演示|डेमो/i.test(f)})()');

    // 1・3 スマホの言語で始まる・下の行
    for (const [langs, want] of [[['vi-VN', 'en-US'], 'vi'], [['en-US'], 'en'], [['ne-NP'], 'ne'], [['my-MM'], 'my'], [['si-LK'], 'si'], [['bn-BD'], 'bn'], [['uz-Latn-UZ'], 'uz'], [['zh-CN'], 'zh'], [['ja-JP'], 'ja'], [['fr-FR', 'vi'], 'vi'], [['fr-FR'], 'ja'], [[], 'ja']]) {
      await open(langs, null);
      check('1 スマホの言語 ' + JSON.stringify(langs) + ' → ' + want, await ev('LANG') === want);
      check('3 下の行が「SCG ' + want + ' の学生ポータル」・デモの字なし', await footerOk(want));
    }
    // 2 保存しない／選んだ言語が先
    await open(['vi-VN'], null);
    check('2 スマホの言語は保存しない', await ev('localStorage.getItem("sp_lang")') === null);
    await open(['vi-VN'], 'zh');
    check('2 前に選んだ言語（zh）がスマホの言語（vi）より先', await ev('LANG') === 'zh');

    // 4 「あと ◯日」
    await open(['ja-JP'], null);
    const d = n => ev('exDaysHtml(' + n + ')');
    for (const [n, y] of [[2, 'ふつか'], [3, 'みっか'], [4, 'よっか'], [7, 'なのか'], [10, 'とおか'], [14, 'じゅうよっか'], [20, 'はつか'], [24, 'にじゅうよっか']]) {
      check('4 日本語 あと ' + n + '日＝' + y, await d(n) === 'あと <ruby>' + n + '日<rt>' + y + '</rt></ruby>');
    }
    for (const n of [11, 12, 15, 30]) check('4 日本語 あと ' + n + '日＝にち', await d(n) === 'あと ' + n + '<ruby>日<rt>にち</rt></ruby>');
    check('4 日本語の表示に「にち」だけの古い形が出ない', !/あと \d+にち/.test(await d(4)));
    await open(['en-US'], null);
    check('4 英語は訳のまま（4 days left）', await d(4) === '4 days left');

    check('JS の例外 0件', exceptions.length === 0);
    if (exceptions.length) console.log(exceptions.join('\n'));
  } finally {
    try { socket && socket.close(); } catch (e) {}
    child.kill();
  }
  const bad = checks.filter(c => !c.ok).length;
  console.log('\n' + (checks.length - bad) + ' / ' + checks.length + ' OK');
  process.exit(bad ? 1 : 0);
}
main().catch(e => { console.error(e.message); process.exit(1); });
