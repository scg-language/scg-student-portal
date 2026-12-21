/* 講師アンケートの学生の画面の通し（2026-12-21）— node tests/run_e2e_teacher_survey.cjs
 * ヘッドレス Chrome で src/index.html を開き、API を偽物に差し替えて押して確かめる。
 * 外への通信は全部止める（止めてよいのは、わざと読めなくした写真の URL 1本だけ）。
 * 質問の文・先生はダミー（本物の質問の文・先生の名前・写真はリポに入れない）。画面の写しは _scratch/teacher-survey-qa/ */
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {spawn}=require('node:child_process');
const {pathToFileURL}=require('node:url');

const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const BAD_PHOTO='https://example.invalid/teacher-photo-b.png';

async function main(){
 const repo=path.resolve(__dirname,'..'), output=path.join(repo,'_scratch','teacher-survey-qa');
 fs.mkdirSync(output,{recursive:true});
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'scg-tsurvey-e2e-'));
 const chrome=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(p=>fs.existsSync(p));
 if(!chrome)throw new Error('Chrome not found');
 const child=spawn(chrome,['--headless=new','--disable-gpu','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
 const pause=ms=>new Promise(r=>setTimeout(r,ms)), pending=new Map(), checks=[], exceptions=[], blocked=[];
 let socket,sequence=0;
 try{
  const portFile=path.join(profile,'DevToolsActivePort');
  for(let i=0;i<100&&!fs.existsSync(portFile);i++)await pause(100);
  if(!fs.existsSync(portFile))throw new Error('DevTools startup failed');
  const port=fs.readFileSync(portFile,'utf8').split(/\r?\n/)[0];
  const pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  socket=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{const id=++sequence;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}));});
  socket.addEventListener('message',event=>{
   const packet=JSON.parse(event.data);
   if(packet.id){const p=pending.get(packet.id);if(!p)return;pending.delete(packet.id);packet.error?p.reject(new Error(JSON.stringify(packet.error))):p.resolve(packet.result||{});}
   else if(packet.method==='Runtime.exceptionThrown')exceptions.push(packet.params.exceptionDetails.exception?.description||packet.params.exceptionDetails.text);
   else if(packet.method==='Fetch.requestPaused'){blocked.push(packet.params.request.url);cdp('Fetch.failRequest',{requestId:packet.params.requestId,errorReason:'BlockedByClient'}).catch(()=>{});}
  });
  const evaluate=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
  const screenshot=async name=>{const r=await cdp('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(output,name),Buffer.from(r.data,'base64'));};
  const check=async(name,expression)=>{const ok=typeof expression==='string'?await evaluate(expression):expression;checks.push({name,ok:Boolean(ok)});console.log((ok?'OK   ':'FAIL ')+name);if(!ok){await screenshot('failure.png');throw new Error('FAILED: '+name);}};
  /* 押す前に「止まっていて、その点に本当にその部品がある」を待つ（run_e2e_career_survey.cjs と同じ考え方。待ち時間を延ばして直さない） */
  const click=async selector=>{
   const point=await evaluate('(async()=>{const sel='+JSON.stringify(selector)+';const el=document.querySelector(sel);if(!el)throw Error("Missing element: "+sel);'
    +'const frame=()=>new Promise(r=>requestAnimationFrame(()=>r()));const started=performance.now();let last="",steady=0,why="";'
    +'el.scrollIntoView({block:"center",behavior:"instant"});'
    +'for(;;){await frame();const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;'
    +'const hit=r.width>0&&r.height>0?document.elementFromPoint(x,y):null;'
    +'const on=!!hit&&(hit===el||el.contains(hit)||hit.contains(el)||Array.from(el.labels||[]).some(l=>l.contains(hit)));'
    +'const key=x+","+y+","+scrollX+","+scrollY;steady=on&&key===last?steady+1:0;last=key;'
    +'if(steady>=3)return{x,y};'
    +'why=!r.width||!r.height?"not displayed":!hit?"outside the viewport":!on?"covered by "+(hit.id||hit.className||hit.tagName):"still moving";'
    +'if(!on)el.scrollIntoView({block:"center",behavior:"instant"});'
    +'if(performance.now()-started>5000)throw Error("Click target is not ready ("+why+"): "+sel);}})()');
   await cdp('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
   await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});await pause(120);
  };
  const until=async(expression,what)=>{for(let i=0;i<80;i++){if(await evaluate(expression))return;await pause(50);}throw new Error('Timed out waiting: '+what);};
  const pickAll=async pairs=>{for(const [k,v] of pairs)await click('#ts-'+k+'-'+v);};
  await cdp('Page.enable');await cdp('Runtime.enable');
  await cdp('Fetch.enable',{patterns:[{urlPattern:'http://*'},{urlPattern:'https://*'}]});
  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await cdp('Page.navigate',{url:pathToFileURL(path.join(repo,'src','index.html')).href});
  await until('typeof openSurvey==="function"&&!!window.TeacherSurvey&&typeof tsScreen!=="undefined"&&!!tsScreen','index.html ready');

  /* 偽の API。my_open_survey_rounds が講師アンケートの回を1本返す。写真は1枚が読める・1枚が読めない・1人は写真なし */
  await evaluate('(()=>{localStorage.clear();sessionStorage.clear();'
   +'api.profile={id:"00000000-0000-0000-0000-00000000aaaa",student_no:"DUMMY-TS-001",display_name:"Dummy student",class_name:"DUMMY"};'
   +'const L=(ja,en)=>({ja,en});'
   +'window.tsDef={intro:L("${検査}(けんさ)の せつめい です。\\nにぎょうめ です。","This is a check intro.\\nSecond line."),'
   +' q:[1,2,3,4].map(n=>Object.assign({k:"q"+n,t:L("${検査}(けんさ)の しつもん "+["いち","に","さん","よん"][n-1],"Check question "+["one","two","three","four"][n-1]),'
   +'   o:(n===4?[5,3,1]:[5,4,3,2,1]).map((v,i)=>({v,l:L("${答}(こた)え "+"ABCDE"[i],"Answer "+"ABCDE"[i])}))},n===4?{note:L("${検査}(けんさ)の ちゅうい","Check note")}:{}))};'
   +'window.tsRound={round_id:"00000000-0000-0000-0000-0000000000e1",survey_key:"teacher_eval",title:"けんさの回",opens_at:"2026-12-01T00:00:00Z",closes_at:"2027-01-15T14:59:59Z"};'
   +'window.tsTeachers=[{id:"00000000-0000-0000-0000-0000000000a1",name:"検査A先生",kana:"けんさA せんせい",days:[1,4],photo:"chk/a.png"},'
   +' {id:"00000000-0000-0000-0000-0000000000a2",name:"<img src=x onerror=\\"window.injected=1\\">",kana:null,days:[2],photo:"chk/b.png"},'
   +' {id:"00000000-0000-0000-0000-0000000000a3",name:"検査C先生",kana:"けんさC せんせい",days:[5],photo:null}];'
   +'window.tsSubmittedAt=null;window.tsMode="ok";window.tsCalls=[];window.tsGets=[];window.tsSubmitted=null;window.tsFailNext=false;'
   +'api.rpc=async(name,args)=>{tsCalls.push({name,args:JSON.parse(JSON.stringify(args||{}))});'
   +' if(name==="my_open_survey_rounds")return[tsRound];'
   +' if(name==="my_teacher_survey"){if(tsMode==="closed")throw new Error("この アンケートは いま こたえられません");'
   +'  return{round_id:tsRound.round_id,title:tsRound.title,closes_at:tsRound.closes_at,class_name:"DUMMY",def:JSON.parse(JSON.stringify(tsDef)),submitted_at:tsSubmittedAt,teachers:tsMode==="empty"?[]:JSON.parse(JSON.stringify(tsTeachers))};}'
   +' if(name==="submit_teacher_survey"){if(tsFailNext){tsFailNext=false;throw new Error("Offline simulated failure");}tsSubmitted=JSON.parse(JSON.stringify(args));return{ok:true,submitted_at:"2026-12-21T09:30:00Z",teachers:args.p_answers.length};}'
   +' throw new Error("unexpected rpc "+name);};'
   +'api.get=async p=>{tsGets.push(p);return[];};'
   +'api.signStorage=async(bucket,keys,ttl)=>{tsCalls.push({name:"sign",args:{bucket,keys,ttl}});return{"chk/a.png":'+JSON.stringify(PNG)+',"chk/b.png":'+JSON.stringify(BAD_PHOTO)+'};};'
   +'return loadSurveyRounds();})()');
  await check('講師アンケートの回が一覧に入る（定義の代わり＝LIST_DEF）','openRounds.length===1&&openRounds[0].def===TeacherSurvey.LIST_DEF');
  await check('teacher_eval の定義を survey_defs に聞きに行かない','!tsGets.some(p=>p.includes("survey_defs"))');
  await evaluate('show("scr-mypage");renderSurveyBadge();renderHome()');
  await check('ホームの大きなカードに出る','!document.getElementById("home-hero").hidden&&document.getElementById("hero-name").textContent.startsWith("せんせいの アンケート")&&document.getElementById("hero-sub").textContent.length>0');
  await click('#home-hero');await pause(300);
  await check('はじめる前のシート：しめきりだけ（質問の数は出さない）','!document.getElementById("sheet").hidden&&document.querySelectorAll("#sheet .sh-stats > div").length===1&&document.querySelector("#sheet .sh-text").textContent===TeacherSurvey.LIST_DEF.desc.ja');
  await click('#sheet .sh-actions .sbtn.primary');
  await until('!document.getElementById("btn-ts-next").hidden','intro page');

  // はじめの説明
  await check('専用の画面が開き、下のタブは隠れる','!document.getElementById("scr-tsurvey").hidden&&document.getElementById("scr-survey").hidden&&document.getElementById("tabbar").hidden');
  await check('回と本人で my_teacher_survey を呼ぶ','tsCalls.some(c=>c.name==="my_teacher_survey"&&c.args.p_round_id===tsRound.round_id)');
  await check('写真の URL は2枚ぶん・30分で、非公開の置き場から作る','tsCalls.some(c=>c.name==="sign"&&c.args.bucket==="teacher-photos"&&c.args.ttl===1800&&c.args.keys.join()==="chk/a.png,chk/b.png")');
  await check('はじめの説明は回の写しの文・ルビつき・改行あり','document.querySelector("#ts-body .ts-intro ruby rt").textContent==="けんさ"&&document.querySelector("#ts-body .ts-intro").textContent.includes("\\n")');
  await check('題・ボタン（はじめる）・ページの番号なし','document.getElementById("ts-title").textContent==="せんせいの アンケート ・ けんさの回"&&document.getElementById("btn-ts-next").textContent===t("hero.start")&&document.getElementById("btn-ts-prev").hidden&&document.getElementById("ts-step").textContent===""');
  await check('言語のボタン（日本語・英語の写し）','!document.getElementById("btn-ts-lang").hidden&&document.getElementById("btn-ts-lang").textContent.includes("日本語")');
  await evaluate('window.scrollTo(0,0)');await screenshot('01-intro-ja-mobile.png');
  await click('#btn-ts-next');

  // 先生1
  await check('先生1：番号・よみ（大きく）・名前・曜日2つ（ルビ）','document.getElementById("ts-step").textContent==="せんせい 1 / 3"&&document.querySelector("#ts-body .ts-kana").textContent==="けんさA せんせい"&&document.querySelector("#ts-body .ts-name").textContent==="検査A先生"&&document.querySelectorAll("#ts-body .ts-day").length===2&&document.querySelector("#ts-body .ts-day rt").textContent==="げつ"');
  await until('(()=>{const i=document.querySelector("#ts-body .ts-card .ts-photo img");return !!i&&i.complete&&i.naturalWidth>0;})()','photo of teacher 1');
  await check('先生1：写真が出る（期限つきの URL）','document.querySelector("#ts-body .ts-card .ts-photo img").src.startsWith("data:image/png")&&document.querySelector("#ts-body .ts-card .ts-photo img").alt==="検査A先生"');
  await check('質問は4つ・質問4の下に注','document.querySelectorAll("#ts-body .sv-question").length===4&&!!document.querySelector("#ts-body .sv-question[data-question=q4] .ts-note")&&!document.querySelector("#ts-body .sv-question[data-question=q3] .ts-note")');
  await check('点数（選択肢の値）は画面に出ない','Array.from(document.querySelectorAll("#ts-body .sv-options")).every(g=>!/[0-9０-９]/.test(g.textContent))');
  await check('選択肢にもルビ','!!document.querySelector("#ts-body .sv-option ruby rt")');
  await check('「受けたことがない」はルビつき・まだ押していない','!document.getElementById("ts-nt").checked&&document.querySelector("#ts-body .ts-nt ruby rt").textContent==="せんせい"&&document.querySelector("#ts-body .ts-nt-note").hidden');
  await evaluate('window.scrollTo(0,0)');await screenshot('02-teacher1-ja-mobile.png');
  await click('#btn-ts-next');
  await check('答えずに「つぎへ」は止まる・4問に印と理由','document.getElementById("ts-step").textContent==="せんせい 1 / 3"&&document.querySelectorAll("#ts-body .sv-field-error:not([hidden])").length===4&&document.querySelectorAll("#ts-body [aria-invalid=true]").length===4&&document.getElementById("ts-msg").textContent===t("sv.pageerr")');
  await screenshot('03-teacher1-errors-mobile.png');
  await click('#ts-q1-5');
  await check('選ぶと、その質問の印だけ消える・選んだ印（sv-on）','document.querySelectorAll("#ts-body .sv-field-error:not([hidden])").length===3&&document.querySelector("#ts-q1-5").closest(".sv-option").classList.contains("sv-on")');
  await pickAll([['q2',4],['q3',3],['q4',1]]);
  await click('#btn-ts-next');

  // 先生2（写真が読めない・名前に記号・受けたことがない）
  await check('先生2：名前は文字のまま（HTML として読まない）・よみが無ければ出さない','document.getElementById("ts-step").textContent==="せんせい 2 / 3"&&document.querySelector("#ts-body .ts-name").textContent.startsWith("<img")&&!document.querySelector("#ts-body .ts-kana")&&!window.injected');
  await until('!!document.querySelector("#ts-body .ts-card .ts-photo .ts-initial")','fallback initial for teacher 2');
  await check('先生2：写真が読めなければ、名前の1文字目','document.querySelector("#ts-body .ts-card .ts-photo .ts-initial").textContent==="<"&&!document.querySelector("#ts-body .ts-card .ts-photo img")');
  await click('#ts-nt');
  await check('受けたことがない：質問が消え、説明が出る','document.getElementById("ts-nt").checked&&document.querySelector("#ts-body .ts-qs").hidden&&!document.querySelector("#ts-body .ts-nt-note").hidden');
  await click('#btn-ts-next');

  // 先生3（写真なし・最後）
  await check('先生3：写真の鍵が無ければ1文字目・最後は「さいごに たしかめる」','document.getElementById("ts-step").textContent==="せんせい 3 / 3"&&document.querySelector("#ts-body .ts-card .ts-photo .ts-initial").textContent==="検"&&document.getElementById("btn-ts-next").textContent==="さいごに たしかめる"');
  await click('#ts-q1-4');
  // ★ここから先、ポータルの言語（LANG）は英語。比べる文は svTIn(言語, …) で言語を決めて引く
  await evaluate('setLang("en")');
  await check('ヘッダーで英語にしても、同じページ・同じ答えのまま英語になる','document.getElementById("scr-tsurvey").lang==="en"&&document.getElementById("ts-step").textContent==="Teacher 3 of 3"&&document.getElementById("ts-q1-4").checked&&document.querySelector("#ts-body .sv-qtext").textContent==="Check question one"&&document.getElementById("btn-ts-next").textContent==="Check my answers"');
  await check('英語：ルビの記法が残っていない・曜日はポータルの訳','!/\\$\\{/.test(document.getElementById("ts-body").textContent)&&document.querySelector("#ts-body .ts-day").textContent==="Fri"');
  await evaluate('window.scrollTo(0,0)');await screenshot('04-teacher3-en-mobile.png');
  await click('#btn-ts-prev');
  await check('「まえへ」で先生2・受けたことがない、は残る','document.getElementById("ts-step").textContent==="Teacher 2 of 3"&&document.getElementById("ts-nt").checked&&document.querySelector("#ts-body .ts-qs").hidden');
  await click('#btn-ts-next');
  await pickAll([['q2',2],['q3',1],['q4',3]]);
  await click('#btn-ts-next');

  // さいごの たしかめ
  await check('たしかめ：3人・こたえた／受けたことがない／こたえた','document.getElementById("ts-step").textContent==="Final check"&&document.querySelectorAll("#ts-body .ts-row").length===3&&Array.from(document.querySelectorAll("#ts-body .ts-state")).map(s=>s.className.split(" ").pop()).join()==="ok,nt,ok"&&document.getElementById("btn-ts-next").textContent===svTIn("en","sv.submit")&&!document.getElementById("btn-ts-prev").hidden');
  await evaluate('window.scrollTo(0,0)');await screenshot('05-check-en-mobile.png');
  await click('#ts-body .ts-row:nth-child(1) .ts-fix');
  await check('「なおす」で先生1へ・ボタンは「たしかめる ページへ もどる」','document.getElementById("ts-step").textContent==="Teacher 1 of 3"&&document.getElementById("ts-q2-4").checked&&document.getElementById("btn-ts-next").textContent==="Back to the check page"');
  await click('#btn-ts-next');
  await check('直したら、たしかめのページに戻る','document.getElementById("ts-step").textContent==="Final check"');
  await click('#btn-ts-lang');await pause(300);
  await check('言語のシート：写しにある2つの言語だけ','document.querySelectorAll("#sv-langs button").length===2');
  await click('#sv-langs button[data-code="ja"]');
  await check('日本語に戻しても同じページ・選んだ言語を覚える','document.getElementById("ts-step").textContent==="さいごの たしかめ"&&localStorage.getItem("sp_sv_lang")==="ja"&&document.getElementById("btn-ts-next").textContent===svTIn("ja","sv.submit")');
  await evaluate('window.scrollTo(0,0)');await screenshot('06-check-ja-mobile.png');

  // ×（とちゅうで やめる）→ 一覧 → 開き直す
  await click('#btn-ts-back');await pause(300);
  await check('まだ送っていない答えがあれば、やめるか聞く','!document.getElementById("sheet").hidden&&!!document.getElementById("sheet-quit")&&!document.getElementById("scr-tsurvey").hidden');
  await click('#sheet-quit');
  await check('やめると一覧へ・答えは画面のメモリに残る','!document.getElementById("scr-surveylist").hidden&&tsScreen.draftCount()===1');
  await click('#survey-list .row');
  await until('document.getElementById("ts-step").textContent.length>0','reopen');
  await check('開き直すと、同じページ・同じ答え','document.getElementById("ts-step").textContent==="さいごの たしかめ"&&Array.from(document.querySelectorAll("#ts-body .ts-state")).map(s=>s.className.split(" ").pop()).join()==="ok,nt,ok"');
  await click('#btn-ts-back');
  await check('変えていなければ、聞かずに閉じる','!document.getElementById("scr-surveylist").hidden&&document.getElementById("sheet").hidden');
  await click('#survey-list .row');
  await until('document.getElementById("ts-step").textContent.length>0','reopen 2');

  // 送る
  await evaluate('tsFailNext=true');
  await click('#btn-ts-next');
  await until('document.getElementById("ts-msg").textContent.length>0','failure message');
  await check('送れなかったら理由を出し、たしかめのページのまま押し直せる','document.getElementById("ts-msg").textContent.includes("Offline simulated failure")&&document.getElementById("ts-step").textContent==="さいごの たしかめ"&&!document.getElementById("btn-ts-next").disabled&&document.getElementById("btn-ts-next").textContent===svTIn("ja","sv.submit")');
  await click('#btn-ts-next');
  await until('!document.getElementById("scr-survey-done").hidden','done screen');
  await check('送った形：回と、先生ごとの答え（値は数・受けたことがない先生は空）','JSON.stringify(tsSubmitted)===JSON.stringify({p_round_id:tsRound.round_id,p_answers:[{t:tsTeachers[0].id,nt:false,a:{q1:5,q2:4,q3:3,q4:1}},{t:tsTeachers[1].id,nt:true,a:{}},{t:tsTeachers[2].id,nt:false,a:{q1:4,q2:2,q3:1,q4:3}}]})');
  await check('survey_responses へ直接は書かない（書くのは DB の関数）','!tsCalls.some(c=>c.name!=="my_open_survey_rounds"&&c.name!=="my_teacher_survey"&&c.name!=="submit_teacher_survey"&&c.name!=="sign")');
  await check('うけとりました：題・時刻あり・「こたえを みる」は出さない','document.getElementById("svdone-name").textContent.startsWith("せんせいの アンケート")&&document.getElementById("svdone-when").textContent.length>0&&document.getElementById("btn-svdone-view").hidden');
  await check('答えの下書きは消える','tsScreen.draftCount()===0&&!!respByRound[tsRound.round_id]');
  await screenshot('07-done-ja-mobile.png');
  await click('#btn-svdone-list');
  await check('一覧では「ていしゅつ済み」','!!document.querySelector("#survey-list .row.done .badge-done")');

  // 出したあとに開き直す
  await evaluate('tsSubmittedAt="2026-12-21T09:30:00Z"');
  await click('#survey-list .row');
  await until('!document.getElementById("btn-ts-next").hidden','reopen submitted');
  await check('出したあと：はじめのページに知らせ・答えは空から','document.getElementById("ts-msg").className.includes("info")&&document.getElementById("ts-msg").textContent.includes("おくりました")&&tsScreen.state().answers[tsTeachers[0].id].nt===false&&Object.keys(tsScreen.state().answers[tsTeachers[0].id].a).length===0');
  await click('#btn-ts-next');await click('#btn-ts-next');await click('#btn-ts-next');
  // 先生1で止まる（答えていない）。先生1を答え、2・3は「受けたことがない」で出し直しのボタンを見る
  await pickAll([['q1',3],['q2',3],['q3',3],['q4',3]]);await click('#btn-ts-next');
  await click('#ts-nt');await click('#btn-ts-next');await click('#ts-nt');await click('#btn-ts-next');
  await check('出し直しのボタンは「なおして そうしん」','document.getElementById("btn-ts-next").textContent===svTIn("ja","sv.resubmit")');
  await click('#btn-ts-back');await pause(300);await click('#sheet-quit');

  // ほかのアンケートの「うけとりました」は今までどおり
  await evaluate('showSurveyDone({round_id:"00000000-0000-0000-0000-0000000000f1",survey_key:SURVEYS[0].key,title:"常設",def:SURVEYS[0]})');
  await check('ほかのアンケートでは「こたえを みる」が出る','!document.getElementById("btn-svdone-view").hidden');

  // 開けないとき
  await evaluate('tsMode="closed";tsScreen.open(tsRound)');
  await until('document.getElementById("ts-msg").textContent.length>0','closed message');
  await check('受付が終わった回：DB の理由を出し、進めない','document.getElementById("ts-msg").textContent==="この アンケートは いま こたえられません"&&document.getElementById("btn-ts-next").hidden&&document.getElementById("ts-body").childElementCount===0');
  await evaluate('tsMode="empty";tsScreen.open(tsRound)');
  await until('document.getElementById("ts-msg").textContent.length>0','empty message');
  await check('先生がいない回：先生に言うように出す','document.getElementById("ts-msg").textContent.includes("いって ください")&&document.getElementById("btn-ts-next").hidden');
  await click('#btn-ts-back');
  await check('開けない回からも × で一覧へ','!document.getElementById("scr-surveylist").hidden');

  // 訳（teacher-survey-langs.js・2026-12-21）：回の写しに中国語があれば、ポータルの言語が中国語のとき中国語で開く
  // 写しの訳はダミー（「检查 」＋英語）。画面だけの文（せんせい n / t・受けたことがない）は訳のファイルから来る
  await evaluate('(()=>{const z=o=>{o.zh="检查 "+o.en;};z(tsDef.intro);tsDef.q.forEach(q=>{z(q.t);if(q.note)z(q.note);q.o.forEach(o=>z(o.l));});'
   +'tsMode="ok";tsSubmittedAt=null;tsScreen.clearDrafts();setLang("zh");tsScreen.open(tsRound)})()');
  await until('!document.getElementById("btn-ts-next").hidden','open in zh');
  await click('#btn-ts-next');
  await check('中国語：番号・「受けたことがない」は訳のファイルの文・質問は写しの中国語','document.getElementById("scr-tsurvey").lang==="zh"'
   +'&&document.getElementById("ts-step").textContent===TeacherSurvey.MSG.zh.step.replace("{n}","1").replace("{t}","3")'
   +'&&document.querySelector("#ts-body .ts-nt").textContent.includes(TeacherSurvey.MSG.zh.nt)'
   +'&&document.querySelector("#ts-body .sv-qtext").textContent==="检查 Check question one"');
  await check('中国語：画面にかなが残っていない（先生のよみ以外）','(()=>{const b=document.getElementById("ts-body").cloneNode(true);b.querySelectorAll(".ts-kana").forEach(e=>e.remove());'
   +'return !/[\\u3040-\\u30ff]/.test(b.textContent+document.getElementById("ts-step").textContent+document.getElementById("btn-ts-next").textContent)})()');
  await evaluate('window.scrollTo(0,0)');await screenshot('09-teacher1-zh-mobile.png');
  await evaluate('tsScreen.clearDrafts();setLang("ja")');
  await click('#btn-ts-back');await pause(300);
  if(await evaluate('!!document.getElementById("sheet-quit")&&!document.getElementById("sheet").hidden'))await click('#sheet-quit');

  // 幅（PC でも崩れない）
  // 1つ前の × で、たしかめのページの下書きが残っている＝消してから、はじめのページで開く
  await evaluate('tsMode="ok";tsSubmittedAt=null;tsScreen.clearDrafts();tsScreen.open(tsRound)');
  await until('!document.getElementById("btn-ts-next").hidden','reopen for desktop');
  await click('#btn-ts-next');
  await check('スマホの幅で横にはみ出さない','document.documentElement.scrollWidth<=window.innerWidth+1');
  await cdp('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
  await evaluate('window.scrollTo(0,0)');await screenshot('08-teacher1-desktop.png');
  await check('PC の幅で横にはみ出さない','document.documentElement.scrollWidth<=window.innerWidth+1');

  // ログアウトで消える
  await click('#ts-q1-5');await click('#btn-ts-back');await pause(300);await click('#sheet-quit');
  await check('ログアウトの前は下書きが1つ','tsScreen.draftCount()===1');
  await evaluate('show("scr-mypage")');await click('#btn-logout');
  await check('ログアウトで講師アンケートの下書きも消える','tsScreen.draftCount()===0&&!document.getElementById("scr-login").hidden');

  await check('外への通信は、わざと読めなくした写真の1本だけ',blocked.length>0&&blocked.every(u=>u===BAD_PHOTO));
  await check('ブラウザの JavaScript の例外なし',exceptions.length===0);
  const ng=checks.filter(c=>!c.ok).length;
  console.log('\n'+(checks.length-ng)+' / '+checks.length+' OK  （画面の写し: '+output+'）');
  if(ng)process.exitCode=1;
 }catch(e){console.error(e.message);if(exceptions.length)console.error('exceptions:',exceptions);process.exitCode=1;}
 finally{if(socket)socket.close();child.kill();}
}
main();
