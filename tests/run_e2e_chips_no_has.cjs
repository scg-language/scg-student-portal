/* チップの「選んだ印」が、CSS の :has() を読めないブラウザでも出るか（2026-12-15）。
 *
 * なぜ＝12/15 の HR で、Xiaomi Redmi K30 の学生1名が、チップを何度押しても色が変わらずアンケートを出せなかった（iPad を貸して対応）。
 * チップは本物のチェック・ラジオを見えなくしていて、選んだ印は :has(input:checked) だけで付けていた。
 * :has() は Chrome 105（2022年8月）から。中国版の端末の標準ブラウザ・更新されない WebView は、それより古い作りのことがある。
 * そこでは押すと答えは入るが、見た目が変わらない＝学生はもう一度押して外してしまう。
 *
 * やること：12月の版の見本（career-survey-dec-preview.html）をスマホの幅で開き、:has() の規則を全部消して
 * 古いブラウザのふりをする → 指でタップ（タッチの入力）して、チップの色が変わるかを見る。
 * 最後に、直し（sv-on の規則）も消すと色が変わらなくなる＝この検査が 12/15 の症状を捕まえられることも確かめる。
 * 通信なし・ダミーなし（見本のページだけ）。 */
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const {spawn}=require('node:child_process'), {pathToFileURL}=require('node:url');

async function main(){
 const repo=path.resolve(__dirname,'..');
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'scg-chips-nohas-'));
 const chrome=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(p=>fs.existsSync(p));
 if(!chrome){console.log('SKIP: Chrome not found');return 0;}
 // file:// の CSS を CSSOM で消すために --allow-file-access-from-files（無いと cssRules が読めない）
 const child=spawn(chrome,['--headless=new','--disable-gpu','--no-first-run','--allow-file-access-from-files','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
 const pause=ms=>new Promise(r=>setTimeout(r,ms)), pending=new Map(), checks=[], exceptions=[];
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
   else if(p.method==='Runtime.exceptionThrown')exceptions.push(p.params.exceptionDetails.exception?.description||p.params.exceptionDetails.text);
   else if(p.method==='Fetch.requestPaused')cdp('Fetch.failRequest',{requestId:p.params.requestId,errorReason:'BlockedByClient'}).catch(()=>{});
  });
  const evaluate=async expr=>{const r=await cdp('Runtime.evaluate',{expression:expr,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
  const check=(name,ok,detail)=>{checks.push({name,ok:!!ok});console.log((ok?'OK ':'NG ')+name+(ok||detail===undefined?'':'  → '+JSON.stringify(detail)));};
  // 指でタップする：止まっていて、その点に本当にそのチップがあるのを確かめてから、タッチの開始と終わりを送る
  const tap=async sel=>{
   const pt=await evaluate('(async()=>{const el=document.querySelector('+JSON.stringify(sel)+');if(!el)throw Error("missing "+'+JSON.stringify(sel)+');'
    +'const f=()=>new Promise(r=>requestAnimationFrame(()=>r()));el.scrollIntoView({block:"center",behavior:"instant"});let last="",n=0;const t0=performance.now();'
    +'for(;;){await f();const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y),on=!!h&&(h===el||el.contains(h));'
    +'const k=x+","+y;n=on&&k===last?n+1:0;last=k;if(n>=3)return{x,y};if(performance.now()-t0>5000)throw Error("not tappable "+'+JSON.stringify(sel)+');}})()');
   await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:pt.x,y:pt.y}]});
   await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   await pause(150);
  };
  const opt=(k,v)=>'#sv-'+k+'-'+v;                           // 本物の input の id
  const chip=(k,v)=>'label.sv-option:has(> '+opt(k,v)+')';   // ※検査の側（新しい Chrome）は :has を使ってよい
  const look=(k,v)=>evaluate('(()=>{const b=document.querySelector('+JSON.stringify(opt(k,v))+'),l=b.closest("label"),s=getComputedStyle(l);return{checked:b.checked,bg:s.backgroundColor,color:s.color,cls:l.className};})()');
  const WHITE='rgb(255, 255, 255)';
  const painted=s=>s.bg!==WHITE&&s.color===WHITE;            // 塗られた（青地に白い字）
  const plain=s=>s.bg===WHITE;

  await cdp('Page.enable');await cdp('Runtime.enable');
  await cdp('Fetch.enable',{patterns:[{urlPattern:'http://*'},{urlPattern:'https://*'}]});
  await cdp('Emulation.setDeviceMetricsOverride',{width:393,height:851,deviceScaleFactor:2.75,mobile:true});  // Redmi K30 くらいの画面
  await cdp('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5});
  await cdp('Page.navigate',{url:pathToFileURL(path.join(repo,'src','career-survey-dec-preview.html')).href});
  for(let i=0;i<100&&!(await evaluate('Boolean(window.careerSurveyPreview&&document.querySelector(".sv-chips .sv-option"))'));i++)await pause(60);

  // 古いブラウザのふり：:has( を含む規則を、@media の中まで全部消す
  const stripped=await evaluate('(()=>{let n=0;const walk=list=>{for(let i=list.cssRules.length-1;i>=0;i--){const r=list.cssRules[i];'
   +'if(r.cssRules&&!r.selectorText)walk(r);else if(r.selectorText&&r.selectorText.includes(":has("))(list.deleteRule(i),n++);}};'
   +'for(const s of document.styleSheets)walk(s);return n;})()');
  check('1 :has() の規則を消した（古いブラウザのふり）', stripped>=6, stripped);

  // 2 必ず1つ選ぶ質問（JLPT）：押すと塗られる・別のを押すと前のは戻る
  check('2 はじめは塗られていない', plain(await look('jlpt_level','n4')));
  await tap(chip('jlpt_level','n4'));
  let a=await look('jlpt_level','n4');
  check('2 N4 をタップ → 選ばれて、塗られる', a.checked&&painted(a), a);
  await tap(chip('jlpt_level','n3'));
  const n3=await look('jlpt_level','n3'), n4=await look('jlpt_level','n4');
  check('2 N3 をタップ → N3 が塗られ、N4 は戻る', n3.checked&&painted(n3)&&!n4.checked&&plain(n4), {n3,n4});

  // 3 いくつでも選べる質問（JLPT 以外の試験）：「持っていない」を押すと、ほかは外れて色も戻る
  await tap(chip('other_tests','jpt'));
  a=await look('other_tests','jpt');
  check('3 JPT をタップ → 塗られる', a.checked&&painted(a), a);
  await tap(chip('other_tests','none'));
  const none=await look('other_tests','none'), jpt=await look('other_tests','jpt');
  check('3「持っていない」をタップ → それだけが塗られ、JPT の色は戻る', none.checked&&painted(none)&&!jpt.checked&&plain(jpt), {none,jpt});

  // 4 任意の1つ選ぶ質問（勉強したいこと 2ばん）：もう一度押すと外れて、色も戻る
  await tap(chip('field_second','it'));
  a=await look('field_second','it');
  check('4 任意の質問：タップ → 塗られる', a.checked&&painted(a), a);
  await tap(chip('field_second','it'));
  a=await look('field_second','it');
  check('4 もう一度タップ → 外れて、色も戻る', !a.checked&&plain(a), a);

  // 5 出ていない質問の選択肢は「使えない」の印（sv-dis）。出たら外れる
  const dis=await evaluate('(()=>{const row=document.getElementById("sv-nat_level").closest(".sv-question");const o=[...row.querySelectorAll(".sv-option")];return{hidden:row.hidden,all:o.length,dis:o.filter(x=>x.classList.contains("sv-dis")).length};})()');
  check('5 出ていない質問の選択肢には sv-dis が付いている', dis.hidden&&dis.all>0&&dis.dis===dis.all, dis);
  await tap(chip('other_tests','nat'));
  const dis2=await evaluate('(()=>{const row=document.getElementById("sv-nat_level").closest(".sv-question");return{hidden:row.hidden,dis:row.querySelectorAll(".sv-option.sv-dis").length};})()');
  check('5 NAT-TEST を選ぶと級の質問が出て、sv-dis が外れる', !dis2.hidden&&dis2.dis===0, dis2);

  // 6 対照：直し（sv-on の規則）も消すと、12/15 の症状になる＝この検査はその症状を捕まえられる
  await evaluate('(()=>{const walk=list=>{for(let i=list.cssRules.length-1;i>=0;i--){const r=list.cssRules[i];if(r.cssRules&&!r.selectorText)walk(r);else if(r.selectorText&&/\\.sv-on/.test(r.selectorText))list.deleteRule(i);}};for(const s of document.styleSheets)walk(s);})()');
  await tap(chip('education','university'));
  a=await look('education','university');
  check('6 対照：直しが無いと、答えは入るのに色が変わらない（12/15 の症状）', a.checked&&plain(a), a);

  check('7 ページのスクリプトの例外が無い', exceptions.length===0, exceptions);
 }finally{
  try{socket&&socket.close();}catch{}
  child.kill();
  await pause(300);
  try{fs.rmSync(profile,{recursive:true,force:true});}catch{}
 }
 const ng=checks.filter(c=>!c.ok).length;
 console.log(JSON.stringify({total:checks.length,ng}));
 return ng?1:0;
}
main().then(code=>process.exit(code),e=>{console.error(e);process.exit(1);});
