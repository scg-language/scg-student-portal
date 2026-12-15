/* ログインの <form> が正しい場所にあるか（学生・先生・マスターPC）（2026-12-15）。
 *
 * なぜ＝12/14 にログインを form にしたとき、マスター（PC）の master.html だけ、
 * ログインの枠ではなく下の「いま開いている実施回」の <div class="panel"> を form に替えていた（閉じるほうだけログインの枠）。
 * HTML の読み取りはこれをエラーにしないので、見た目ではほぼ気づけない。実際に起きていたこと：
 *   - パスワードの欄で Enter を押してもログインしない（keydown を外して form に任せたのに、ボタンが form の外）
 *   - ずれた form が、ページの下の入力欄・ボタン86個を抱え込み、確認ダイアログの <form method="dialog"> が無視された
 *   - 「きょう」の画面の右の欄（.a-aside）が .a-row から外れた
 *
 * やること：3つのページを本物の Chrome で開き（通信はすべて止める・DB には触らない）、
 *   1) ログインのボタンの form が login-form か
 *   2) login-form が抱えるのはログインの部品だけか（下の入力欄を抱え込んでいないか）
 *   3) ソースに書いた <form> の数＝ブラウザが作った form の数か（無視された form が無いか）
 *   4) パスワードの欄で Enter → ログインのボタンの処理が1回だけ動くか
 *   5) マスターPC：.a-aside の親が .a-row か
 *   6) 学生：パスワードの決め直しの画面も form か（2026-12-15）。番号＝username・new-password の2つ・
 *      1つめの欄の Enter は2つめへ進むだけ・2つめの欄の Enter で「きめる」が1回
 * を見る。 */
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const {spawn}=require('node:child_process'), {pathToFileURL}=require('node:url');

const PAGES=['index.html','teacher.html','master.html'];

function countFormTags(html){
 const noComments=html.replace(/<!--[\s\S]*?-->/g,'');
 const noScripts=noComments.replace(/<script\b[\s\S]*?<\/script>/gi,'');
 return (noScripts.match(/<form\b/gi)||[]).length;
}

async function main(){
 const repo=path.resolve(__dirname,'..');
 const chrome=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(p=>fs.existsSync(p));
 if(!chrome){console.log('SKIP: Chrome not found');return 0;}
 const checks=[];
 const check=(name,ok,detail)=>{checks.push({name,ok:!!ok});console.log((ok?'OK ':'NG ')+name+(ok||detail===undefined?'':'  → '+JSON.stringify(detail)));};
 for(const page of PAGES){
  const file=path.join(repo,'src',page);
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'scg-loginform-'));
  const child=spawn(chrome,['--headless=new','--disable-gpu','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
  const pause=ms=>new Promise(r=>setTimeout(r,ms)), pending=new Map();
  let socket, seq=0;
  try{
   const portFile=path.join(profile,'DevToolsActivePort');
   for(let i=0;i<100&&!fs.existsSync(portFile);i++)await pause(100);
   if(!fs.existsSync(portFile))throw new Error('DevTools startup failed');
   const port=fs.readFileSync(portFile,'utf8').split(/\r?\n/)[0];
   const pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
   socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
   await new Promise((res,rej)=>{socket.addEventListener('open',res,{once:true});socket.addEventListener('error',rej,{once:true});});
   const cdp=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}));});
   socket.addEventListener('message',ev=>{
    const p=JSON.parse(ev.data);
    if(p.id){const w=pending.get(p.id);if(!w)return;pending.delete(p.id);p.error?w.reject(new Error(JSON.stringify(p.error))):w.resolve(p.result||{});}
    else if(p.method==='Fetch.requestPaused')cdp('Fetch.failRequest',{requestId:p.params.requestId,errorReason:'BlockedByClient'}).catch(()=>{});
   });
   const evaluate=async expr=>{const r=await cdp('Runtime.evaluate',{expression:expr,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
   await cdp('Runtime.enable'); await cdp('Page.enable');
   await cdp('Fetch.enable',{patterns:[{urlPattern:'http://*'},{urlPattern:'https://*'}]});   // 通信は全部止める
   await cdp('Page.navigate',{url:pathToFileURL(file).href});
   await pause(2000);
   const info=await evaluate(`(()=>{
     const $=id=>document.getElementById(id), b=$('btn-login'), lf=$('login-form');
     const as=document.querySelector('.a-aside');
     return {
       owner: b && b.form ? b.form.id : null,
       owned: lf ? [...lf.elements].map(e=>e.id||e.tagName.toLowerCase()) : null,
       forms: document.forms.length,
       asideParent: as ? as.parentElement.className : null };
   })()`);
   check(page+': ログインのボタンが login-form の中',info.owner==='login-form',info.owner);
   const extra=(info.owned||[]).filter(id=>!['in-no','in-pw','btn-login','button'].includes(id));
   check(page+': login-form はログインの部品だけを抱える',info.owned&&extra.length===0,{count:(info.owned||[]).length,extra:extra.slice(0,5)});
   const tags=countFormTags(fs.readFileSync(file,'utf8'));
   check(page+': 書いた <form> がすべて form になった（'+tags+'）',info.forms===tags,{source:tags,browser:info.forms});
   if(page==='master.html')check(page+': 「きょう」の右の欄が .a-row の中',info.asideParent==='a-row',info.asideParent);
   // Enter：ボタンの処理を数えるだけのものに差し替えてから、パスワードの欄で Enter を押す
   await evaluate(`(()=>{const s=document.getElementById('scr-login'); if(s) s.hidden=false;
     document.querySelectorAll('main section').forEach(x=>{ if(x.id!=='scr-login') x.hidden=true; });
     const b=document.getElementById('btn-login'); window.__n=0; b.onclick=()=>{window.__n++;};
     const p=document.getElementById('in-pw'); p.value='x'; p.focus(); })()`);
   await cdp('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13,text:'\r'});
   await cdp('Input.dispatchKeyEvent',{type:'char',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13,text:'\r'});
   await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
   await pause(300);
   const n=await evaluate('window.__n');
   check(page+': パスワードの欄で Enter → ログインが1回だけ',n===1,n);
   if(page==='index.html'){
    /* パスワードの決め直しの画面も form（2026-12-15 きあ「A」）：ログインを form にすると、はじめのパスワードが
       スマホに保存されることがある。決め直しが form でないと、新しいパスワードに書き換わらず、次のログインで古いのが入る */
    const pw=await evaluate(`(()=>{const $=id=>document.getElementById(id), f=$('pw-form'), b=$('btn-pw-save');
      return { owner: b && b.form ? b.form.id : null,
               owned: f ? [...f.elements].map(e=>e.id||e.tagName.toLowerCase()) : null,
               user: $('pw-user') ? $('pw-user').autocomplete : null,
               news: ['pw-new','pw-new2'].map(id=>$(id) && $(id).autocomplete) }; })()`);
    check(page+': 決め直しの「きめる」が pw-form の中',pw.owner==='pw-form',pw.owner);
    const extraPw=(pw.owned||[]).filter(id=>!['pw-user','pw-new','pw-new2','btn-pw-save','btn-pw-back','btn-pw-logout','button'].includes(id));
    check(page+': pw-form は決め直しの部品だけを抱える',pw.owned&&extraPw.length===0&&pw.owned.includes('pw-user'),{owned:pw.owned,extra:extraPw});
    check(page+': 番号＝username・新しいパスワード＝new-password の2つ',pw.user==='username'&&pw.news.every(a=>a==='new-password'),pw);
    const key=async()=>{
     await cdp('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13,text:'\r'});
     await cdp('Input.dispatchKeyEvent',{type:'char',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13,text:'\r'});
     await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
     await pause(300);
    };
    await evaluate(`(()=>{document.querySelectorAll('main section').forEach(x=>{ x.hidden = x.id!=='scr-password'; });
      const b=document.getElementById('btn-pw-save'); window.__p=0; b.onclick=()=>{window.__p++;};
      const a=document.getElementById('pw-new'); a.value='abc12345'; a.focus(); })()`);
    await key();
    const r1=await evaluate(`({p:window.__p, focus:document.activeElement && document.activeElement.id})`);
    check(page+': 1つめの欄で Enter → 送らずに2つめへ',r1.p===0&&r1.focus==='pw-new2',r1);
    await evaluate(`(()=>{const c=document.getElementById('pw-new2'); c.value='abc12345'; c.focus(); })()`);
    await key();
    const p2=await evaluate('window.__p');
    check(page+': 2つめの欄で Enter → 「きめる」が1回だけ',p2===1,p2);
   }
  }finally{
   try{socket&&socket.close();}catch{}
   try{child.kill();}catch{}
   await pause(300);
   try{fs.rmSync(profile,{recursive:true,force:true});}catch{}
  }
 }
 const ng=checks.filter(c=>!c.ok).length;
 console.log(JSON.stringify({total:checks.length,ng}));
 return ng?1:0;
}
main().then(code=>process.exit(code),e=>{console.error(e);process.exit(1);});
