/* Offline browser regression: no credentials, real students, or live API calls. */
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {spawn}=require('node:child_process');
const {pathToFileURL}=require('node:url');

async function main(){
 const repo=path.resolve(__dirname,'..'), output=path.join(repo,'_scratch','career-survey-qa');
 fs.mkdirSync(output,{recursive:true});
 // Chrome's live profile must be local; a Drive mount can lock its control file.
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'scg-career-e2e-'));
 const chrome=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(p=>fs.existsSync(p));
 if(!chrome)throw new Error('Chrome not found');
 const child=spawn(chrome,['--headless=new','--disable-gpu','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
 const pause=ms=>new Promise(r=>setTimeout(r,ms)), pending=new Map(), checks=[], exceptions=[];
 let socket,sequence=0,httpBlocked=0;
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
   else if(packet.method==='Fetch.requestPaused'){httpBlocked++;cdp('Fetch.failRequest',{requestId:packet.params.requestId,errorReason:'BlockedByClient'}).catch(()=>{});}
  });
  const evaluate=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
  const screenshot=async name=>{const r=await cdp('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(output,name),Buffer.from(r.data,'base64'));};
  const check=async(name,expression)=>{const ok=typeof expression==='string'?await evaluate(expression):expression;checks.push({name,ok:Boolean(ok)});if(!ok){await screenshot('failure.png');throw new Error('FAILED: '+name);}};
  /* 押す場所は「止まっていて、そこに本当にその部品がある」ことを確かめてから決める（2026-11-21）。
     原因：送信が通ると画面は window.scrollTo({top:0,behavior:"smooth"}) で動き出す（career-survey-preview.html）。
     以前は scrollIntoView の直後に座標を1回だけ読んで押していたので、なめらかスクロールがまだ動いていると
     押す瞬間にはボタンが数十px ずれていて空振りした（PC が重いときだけ起きる＝初回だけ止まって見えた）。
     空振りは例外にならず、1つ先の「学校未定」の検査で初めて落ちていた。
     ★待ち時間を延ばすのではなく、「位置が3コマ続けて同じ」＋「その点にあるのが目当ての部品」を条件にする。
       条件を満たせなければ、先の検査ではなくここで理由つきで止める（5秒は直すための待ちではなく、あきらめる上限）。 */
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
  const set=async(key,value)=>evaluate('(()=>{const el=document.getElementById("sv-"+'+JSON.stringify(key)+');el.value='+JSON.stringify(value)+';el.dispatchEvent(new Event("change",{bubbles:true}));})()');
  const fillBase=async()=>evaluate('(()=>{const a={jlpt_level:"n4",future_exams:["undecided"],education:"high_school",path:"undecided",job:"undecided",field_first:"unknown",field_second:"unknown",schools_status:"undecided",areas:["anywhere"],oc_status:"no",funding:["unknown"],family_status:"discussing",concerns:["none"],interview_preference:"regular"};for(const[k,v]of Object.entries(a)){const el=document.getElementById("sv-"+k);if(Array.isArray(v)){el.querySelectorAll("input").forEach(x=>x.checked=v.includes(x.value));}else el.value=v;el.dispatchEvent(new Event("change",{bubbles:true}));}return true;})()');
  const navigate=async(file,ready)=>{
   await cdp('Page.navigate',{url:pathToFileURL(file).href});
   for(let i=0;i<100;i++){if(await evaluate(ready))return;await pause(60);}throw new Error('Page did not become ready');
  };
  await cdp('Page.enable');await cdp('Runtime.enable');
  await cdp('Fetch.enable',{patterns:[{urlPattern:'http://*'},{urlPattern:'https://*'}]});
  await cdp('Emulation.setDeviceMetricsOverride',{width:1280,height:1000,deviceScaleFactor:1,mobile:false});
  await navigate(path.join(repo,'src','career-survey-preview.html'),'Boolean(window.careerSurveyPreview)');
  await check('Four sections and 24 question controls','document.querySelectorAll(".sv-section").length===4&&document.querySelectorAll(".sv-question").length===24');
  await check('N4 exists; N5 is not a standalone option','Array.from(document.querySelectorAll("#sv-jlpt_level option")).some(x=>x.value==="n4")&&!Array.from(document.querySelectorAll("#sv-jlpt_level option")).some(x=>x.value==="n5")');
  await click('#preview-submit');
  await check('Empty submission is rejected','!document.getElementById("preview-message").hidden&&document.querySelectorAll("[aria-invalid=true]").length>0');
  await fillBase();
  await click('#sv-future_exams-other');
  await check('Conditional other-exam field opens','!document.querySelector("[data-question=future_exams_other]").hidden');
  await set('future_exams_other','Other exam draft');
  await click('#sv-future_exams-other');
  await check('Hidden draft stays in the form but is omitted from submission','careerSurveyPreview.getForm().read().future_exams_other==="Other exam draft"&&!Object.prototype.hasOwnProperty.call(careerSurveyPreview.getForm().validate().answers,"future_exams_other")');
  await click('#preview-en');
  await check('English switch preserves multi-values and hidden text','careerSurveyPreview.getForm().read().future_exams_other==="Other exam draft"&&careerSurveyPreview.getForm().read().field_second==="unknown"&&careerSurveyPreview.getForm().read().concerns[0]==="none"');
  await click('#sv-future_exams-other');
  await check('Hidden draft reappears after parent changes back','document.getElementById("sv-future_exams_other").value==="Other exam draft"');
  await click('#sv-concerns-money');await click('#sv-concerns-family_opposes');
  await check('Selecting concerns clears none and allows multiple','!document.getElementById("sv-concerns-none").checked&&careerSurveyPreview.getForm().read().concerns.length===2');
  await click('#sv-concerns-none');
  await check('None clears other concerns','careerSurveyPreview.getForm().read().concerns.join() === "none"');
  await set('family_status','not_yet');await set('family_talk_by','2027-02-15');
  await click('#preview-ja');
  await check('Date and multi-select survive switching back','document.getElementById("sv-family_talk_by").value==="2027-02-15"&&careerSurveyPreview.getForm().read().future_exams.includes("other")');
  await set('schools_status','decided');await set('school_1','<img src=x onerror="window.injected=1">');
  await evaluate('window.scrollTo(0,0)');await screenshot('japanese-desktop.png');
  await click('#preview-submit');
  await check('Valid answers show receipt without interpreting input as HTML','!document.getElementById("preview-receipt-panel").hidden&&document.getElementById("receipt-list").textContent.includes("<img")&&!document.querySelector("#receipt-list img")&&!window.injected');
  await click('#preview-back');
  // ★下の「Reopen restores…」は隠れたままのフォームでも通ってしまう。戻れたこと自体をここで見る（空振りを原因の場所で落とす）
  await check('Back from the receipt shows the form again','!document.getElementById("preview-form-panel").hidden&&document.getElementById("preview-receipt-panel").hidden');
  await check('Reopen restores submitted array and date','careerSurveyPreview.getForm().read().concerns[0]==="none"&&document.getElementById("sv-family_talk_by").value==="2027-02-15"');
  await set('schools_status','undecided');await click('#preview-submit');
  await check('Undecided-school answer removes stale school names','!Object.prototype.hasOwnProperty.call(careerSurveyPreview.getSaved(),"school_1")');
  await click('#preview-back');await click('#preview-en');
  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await evaluate('window.scrollTo(0,0)');await screenshot('english-mobile.png');
  await check('English mobile does not overflow page','document.documentElement.scrollWidth<=window.innerWidth+1');
  await click('#preview-ja');await evaluate('window.scrollTo(0,0)');await screenshot('japanese-mobile.png');
  await navigate(path.join(repo,'src','index.html'),'typeof openSurvey==="function"&&typeof SurveyForm!=="undefined"');
  await evaluate('(()=>{api.profile={student_no:"DUMMY-JAN-001",display_name:"Preview student",class_name:"Preview class"};const def=SURVEYS.find(s=>s.key==="shinro_2027_jan_v1");window.offlineRound={round_id:"00000000-0000-0000-0000-000000000001",survey_key:def.key,title:"Offline verification",def};api.rpc=async()=>[offlineRound];api.get=async()=>[];return loadSurveyRounds();})()');
  await check('January definition is listed once a round is open (previewOnly removed 2026-11-15)','openRounds.length===1&&openRounds[0].survey_key==="shinro_2027_jan_v1"');
  await check('Home card prefers the round with a deadline over standing rounds','(()=>{const legacy=SURVEYS.find(s=>s.key==="seikatsu_kenko_2026");const jan=Object.assign({},offlineRound,{closes_at:"2027-01-31T14:59:59Z"});openRounds=[{round_id:"00000000-0000-0000-0000-000000000009",survey_key:legacy.key,title:"常設",def:legacy},jan];respByRound={};renderHome();const ok=document.getElementById("hero-name").textContent.includes("2027");openRounds=[];return ok;})()');
  await evaluate('(()=>{window.offlineCalls=[];api.upsert=async(table,conflict,body)=>{offlineCalls.push({table,conflict,body:JSON.parse(JSON.stringify(body))});};openRounds=[offlineRound];openSurvey(offlineRound);})()');
  await check('Paged survey opens on page 1 of 4 with progress','surveyForm.pages().length===4&&surveyForm.page()===0&&document.getElementById("survey-step").textContent==="1 / 4"&&!document.getElementById("survey-prog").hidden&&document.getElementById("btn-survey-submit").hidden&&!document.getElementById("btn-survey-next").hidden&&document.getElementById("btn-survey-prev").hidden');
  await check('Only page-1 questions are visible','Array.from(document.querySelectorAll(".sv-question")).filter(x=>x.getClientRects().length>0).every(x=>surveyForm.pageOfKey(x.dataset.question)===0)');
  await check('Tab bar is hidden while answering','document.getElementById("tabbar").hidden');
  await click('#btn-survey-next');
  await check('Next is blocked while this page has unanswered required questions','surveyForm.page()===0&&document.querySelectorAll("[aria-invalid=true]").length>0&&document.getElementById("survey-msg").textContent.length>0');
  await evaluate('window.scrollTo(0,0)');await screenshot('portal-survey-page1-mobile.png');
  // concerns is on page 4, so it is not on screen yet: select it from script (the form still holds every page)
  await fillBase();await evaluate('document.getElementById("sv-concerns-money").click()');
  await click('#btn-survey-back');await pause(400);
  await check('Unsent changes ask before closing (quit sheet)','!document.getElementById("sheet").hidden&&!!document.getElementById("sheet-quit")&&!document.getElementById("scr-survey").hidden');
  await screenshot('portal-survey-quit-sheet-mobile.png');
  await click('#sheet-quit');
  await check('Quit returns to the list','!document.getElementById("scr-surveylist").hidden&&document.getElementById("sheet").hidden');
  await click('#survey-list .row');
  await check('Returning to the list and reopening keeps unsent answers','surveyForm.read().concerns.join()==="money"&&surveyForm.read().field_second==="unknown"');
  await click('#btn-survey-back');
  await check('Unchanged reopened survey closes without asking','!document.getElementById("scr-surveylist").hidden&&document.getElementById("sheet").hidden');
  await click('#survey-list .row');
  await click('#btn-survey-next');await click('#btn-survey-next');
  await check('Next moves forward and keeps answers','surveyForm.page()===2&&document.getElementById("survey-step").textContent==="3 / 4"&&!document.getElementById("btn-survey-prev").hidden&&surveyForm.read().concerns.join()==="money"');
  await evaluate('setLang("en")');
  await check('Real student screen preserves arrays during language change','surveyForm.read().concerns.join()==="money"&&surveyForm.read().field_second==="unknown"');
  await check('Language change keeps the current page','surveyForm.page()===2&&document.getElementById("survey-step").textContent==="3 / 4"');
  await click('#btn-survey-prev');
  await check('Back button goes to the previous page','surveyForm.page()===1');
  await click('#btn-survey-next');await click('#btn-survey-next');
  await check('Last page shows submit instead of next','surveyForm.page()===3&&!document.getElementById("btn-survey-submit").hidden&&document.getElementById("btn-survey-next").hidden');
  await set('jlpt_level','');await click('#btn-survey-submit');
  await check('Submit with an earlier unanswered question jumps back to that page','surveyForm.page()===0&&document.getElementById("sv-jlpt_level").getAttribute("aria-invalid")==="true"');
  await set('jlpt_level','n4');// エラーへのなめらかスクロール中でも、click() が「止まった」ことを条件で待つ（以前はここに pause(1200) があった）
  await click('#btn-survey-next');await click('#btn-survey-next');await click('#btn-survey-next');
  await evaluate('api.upsert=async()=>{throw new Error("Offline simulated failure");}');
  await click('#btn-survey-submit');
  await check('Failed API save keeps the form and answers','!document.getElementById("scr-survey").hidden&&surveyForm.read().concerns.join()==="money"&&document.getElementById("survey-msg").textContent.includes("Offline simulated failure")');
  await evaluate('api.upsert=async(table,conflict,body)=>{offlineCalls.push({table,conflict,body:JSON.parse(JSON.stringify(body))});}');
  await click('#btn-survey-submit');
  await check('Existing save path receives structured values without student_id','offlineCalls.length===1&&offlineCalls[0].table==="survey_responses"&&offlineCalls[0].conflict==="student_id,round_id"&&!Object.prototype.hasOwnProperty.call(offlineCalls[0].body,"student_id")&&Array.isArray(offlineCalls[0].body.answers.concerns)&&offlineCalls[0].body.answers.field_second==="unknown"');
  await check('Saved response shows the completion screen without tabs','!document.getElementById("scr-survey-done").hidden&&document.getElementById("tabbar").hidden&&document.getElementById("svdone-when").textContent.length>0');
  await evaluate('window.scrollTo(0,0)');await screenshot('portal-survey-done-mobile.png');
  await check('Completion screen does not overflow on mobile','document.documentElement.scrollWidth<=window.innerWidth+1');
  await click('#btn-svdone-view');await pause(400);
  await check('Answer copy sheet lists every sent answer as text','document.querySelectorAll("#sv-copy .sv-copy-row").length===Object.keys(respByRound[offlineRound.round_id].answers).length&&document.getElementById("sv-copy").textContent.includes(SurveyForm.describe(offlineRound.def,respByRound[offlineRound.round_id].answers,"en").find(x=>x.key==="concerns").value)&&document.querySelectorAll("#sv-copy .sv-copy-sec").length===4');
  await screenshot('portal-survey-copy-sheet-mobile.png');
  await click('#sheet [data-sheet-close]');await pause(400);
  await click('#btn-svdone-list');
  await check('Saved response returns to the survey list','!document.getElementById("scr-surveylist").hidden&&document.getElementById("surveylist-msg").textContent.length>0');
  await click('#survey-list .row');
  await check('Real screen reopens submitted answers','surveyForm.read().concerns.join()==="money"&&document.getElementById("btn-survey-submit").textContent.includes("Update")');
  await evaluate('(()=>{const def=SURVEYS.find(s=>s.key==="shinro_2026");window.legacyRound={round_id:"00000000-0000-0000-0000-000000000002",survey_key:def.key,title:"Offline legacy",def};openSurvey(legacyRound);})()');
  await check('Legacy survey (no sections) stays on one page','surveyForm.pages().length===1&&!document.getElementById("btn-survey-submit").hidden&&document.getElementById("btn-survey-next").hidden&&document.getElementById("survey-prog").hidden');
  await check('Legacy career form remains text/select/text','Array.from(document.querySelectorAll("#survey-fields .field")).map(el=>el.querySelector("select")?"select":"text").join() === "text,select,text"');
  await click('#btn-survey-submit');
  await check('Legacy empty answers still reject','!document.getElementById("scr-survey").hidden&&document.getElementById("survey-msg").textContent.length>0');
  await set('job','Offline test job');await click('#btn-survey-submit');
  await check('Legacy one-answer submission still succeeds','offlineCalls.length===2&&offlineCalls[1].body.answers.job==="Offline test job"');
  // 12/4 きあ：12月の版（しんろアンケート 1かいめ）は onePage＝見出しごとに分けず1ページ（見直しで行ったり来たりしない）
  await evaluate('(()=>{const def=SURVEYS.find(s=>s.key==="shinro_2026_dec_v1");window.decRound={round_id:"00000000-0000-0000-0000-000000000003",survey_key:def.key,title:"Offline dec",def};openSurvey(decRound);})()');
  await check('December survey (onePage) shows every section on one page','surveyForm.pages().length>1&&!surveyPaged()&&document.getElementById("survey-prog").hidden&&document.getElementById("btn-survey-next").hidden&&document.getElementById("btn-survey-prev").hidden&&!document.getElementById("btn-survey-submit").hidden');
  await check('December survey: questions of the last section are on screen too','Array.from(document.querySelectorAll("#survey-fields .sv-question")).filter(x=>!x.hidden).every(x=>x.getClientRects().length>0)&&document.querySelectorAll("#survey-fields .sv-section").length===surveyForm.pages().length');
  await click('#btn-survey-submit');
  await check('December survey: empty submit marks the first missing question and stays','!document.getElementById("scr-survey").hidden&&document.getElementById("sv-jlpt_level").getAttribute("aria-invalid")==="true"&&offlineCalls.length===2');
  // 2026-12-04：訳のあるアンケートだけ、アンケートの画面で言語を選べる（ポータルの言語は変えない）
  await evaluate('openSurvey(offlineRound)');
  await check('Survey language button is hidden for a survey without translations (January)','document.getElementById("btn-sv-lang").hidden');
  await evaluate('openSurvey(decRound);(()=>{const el=document.getElementById("sv-jlpt_level-n3")||document.querySelector("#sv-jlpt_level input[value=n3]");if(el){el.checked=true;el.dispatchEvent(new Event("change",{bubbles:true}));}})()');
  await check('Survey language button is shown for the December survey','!document.getElementById("btn-sv-lang").hidden');
  await click('#btn-sv-lang');
  await check('Language sheet lists 9 languages','document.querySelectorAll("#sv-langs button").length===9');
  await click('#sv-langs button[data-code="ne"]');
  await check('Nepali: questions, buttons and screen language switch','document.getElementById("scr-survey").lang==="ne"&&/[\u0900-\u097F]/.test(document.querySelector("#survey-fields .sv-question").textContent)&&document.getElementById("btn-survey-submit").textContent===SV_UI.ne["sv.submit"]&&document.getElementById("survey-title").textContent.startsWith(SURVEYS.find(s=>s.key==="shinro_2026_dec_v1").title.ne)');
  await check('Nepali: portal language stays English and the choice is remembered','LANG==="en"&&localStorage.getItem("sp_sv_lang")==="ne"&&document.getElementById("btn-sv-lang").textContent.includes("नेपाली")');
  await check('Nepali: the answer chosen before switching is kept','surveyForm.read().jlpt_level==="n3"');
  await click('#btn-survey-submit');
  await check('Nepali: the refusal message is in Nepali','/[\u0900-\u097F]/.test(document.getElementById("survey-msg").textContent)');
  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await evaluate('window.scrollTo(0,0)');await screenshot('dec-nepali-mobile.png');
  await check('Nepali mobile does not overflow page','document.documentElement.scrollWidth<=window.innerWidth+1');
  for(const code of ['zh','my','si','bn','vi','uz']){
    await evaluate('svLang="'+code+'";openSurvey(decRound,surveyForm.read(),0)');
    await check('Survey opens in '+code+' with that language on the submit button','document.getElementById("scr-survey").lang==="'+code+'"&&document.getElementById("btn-survey-submit").textContent===SV_UI["'+code+'"]["sv.submit"]&&document.documentElement.scrollWidth<=window.innerWidth+1');
  }
  await evaluate('setLang("en")');
  await check('Changing the portal language in the header resets the survey language','svLang==="en"&&document.getElementById("scr-survey").lang==="en"&&localStorage.getItem("sp_sv_lang")===null');
  await evaluate('surveyDrafts.set("offline-test",{job:"temporary"});show("scr-mypage")');
  await click('#btn-logout');
  await check('Logout clears all in-memory survey drafts','surveyDrafts.size===0&&surveyForm===null&&curRound===null&&!document.getElementById("scr-login").hidden');
  await check('No live HTTP request was attempted',httpBlocked===0);
  await check('No browser JavaScript exceptions',exceptions.length===0);
  console.log(JSON.stringify({checks,exceptions,httpBlocked,output},null,2));
 }finally{if(socket)socket.close();child.kill();}
}
main().catch(e=>{console.error(e.stack);process.exitCode=1;});
