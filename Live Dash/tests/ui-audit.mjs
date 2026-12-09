import {spawn,execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url))),qa=path.join(root,'data','browser-qa');
const credentials=JSON.parse(fs.readFileSync(path.join(qa,'credentials.json'),'utf8'));
const base=process.env.LIVE_DASH_QA_URL||'https://192.168.50.134:8789';
const profile=path.join(qa,'profile-'+Date.now()),sleep=ms=>new Promise(r=>setTimeout(r,ms));
const chrome=spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-extensions','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
let ws,serial=0;const pending=new Map(),runtimeErrors=[],result={base};
try{
 let port;for(let i=0;i<100;i++){try{port=Number(fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]);break;}catch{}await sleep(100);}if(!port)throw Error('Chrome did not start');
 const pages=await(await fetch('http://127.0.0.1:'+port+'/json')).json();ws=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.method==='Runtime.exceptionThrown')runtimeErrors.push(m.params.exceptionDetails.text+': '+(m.params.exceptionDetails.exception?.description||''));if(m.id&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}};
 const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
 const evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
 const wait=async(expression,label,ms=45000)=>{const end=Date.now()+ms;while(Date.now()<end){if(await evaluate(expression))return;await sleep(150);}throw Error(label+' timed out. '+await evaluate(`JSON.stringify({url:location.origin+location.pathname,error:document.querySelector('.error:not([hidden])')?.textContent,state:document.readyState})`));};
 const navigate=async route=>{await call('Page.navigate',{url:base+route});};
 const capture=async name=>{await wait("!document.body.classList.contains('is-loading')",'Loading indicator finished');const r=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(qa,name),Buffer.from(r.data,'base64'));};
 const fill=async(selector,values)=>evaluate(`(()=>{const f=document.querySelector(${JSON.stringify(selector)});for(const[k,v]of Object.entries(${JSON.stringify(values)}))f.elements[k].value=v;f.requestSubmit();})()`);
 const signIn=async(email,password)=>{await wait("document.readyState==='complete'&&typeof document.getElementById('login-form')?.onsubmit==='function'",'Login form');await fill('#login-form',{email,password});};
 const view=async name=>{await evaluate(`(()=>{const section=document.getElementById('view-${name}');section.open=true;section.scrollIntoView({block:'start'});history.replaceState(null,'','#${name}');})()`);await wait(`document.getElementById('view-${name}').open`,'Section '+name);};
 const csv=async id=>evaluate(`(async()=>{const click=HTMLAnchorElement.prototype.click,create=URL.createObjectURL;let blob,name;URL.createObjectURL=function(b){blob=b;return create.call(URL,b);};HTMLAnchorElement.prototype.click=function(){name=this.download;};try{document.getElementById('${id}').click();}finally{HTMLAnchorElement.prototype.click=click;URL.createObjectURL=create;}if(!blob)throw Error('CSV not created');const text=await blob.text();return {name,header:text.split(String.fromCharCode(13,10))[0],rows:text.split(String.fromCharCode(13,10)).length};})()`);
 const inspect=()=>evaluate(`(()=>{const shown=el=>!!(el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden');return {overflow:document.documentElement.scrollWidth>innerWidth,unnamedButtons:[...document.querySelectorAll('button')].filter(shown).filter(el=>!el.textContent.trim()&&!el.getAttribute('aria-label')).length,clippedNumbers:[...document.querySelectorAll('.number')].filter(shown).filter(el=>el.scrollWidth>el.clientWidth+1).length,logo:!!document.querySelector('img[src="/veto-logo.png"]'),mainOpacity:getComputedStyle(document.querySelector('main')).opacity};})()`);
 await call('Page.enable');await call('Runtime.enable');await call('Emulation.setFocusEmulationEnabled',{enabled:true});await call('Emulation.setDeviceMetricsOverride',{width:1920,height:1000,deviceScaleFactor:1,mobile:false});
 await navigate('/');await signIn(credentials.admin,credentials.password);await wait("document.querySelectorAll('.card').length===9&&!document.body.classList.contains('busy')&&!document.body.classList.contains('is-loading')",'Dashboard');await evaluate("document.getElementById('auto').click()");await sleep(250);
 result.views={};
 const ready={overview:"document.querySelectorAll('#audience-chart .chart-line').length>0",channels:"document.querySelectorAll('#playtime-panel .multi-line').length>0",geo:"document.querySelectorAll('#geo-users-chart [data-bar]').length>0",clients:"document.querySelectorAll('#platform-ips-chart [data-bar]').length>0",networks:"document.querySelectorAll('#network-chart [data-bar]').length>0",vod:"document.querySelectorAll('#vod-content tr').length>0"};
 for(const name of Object.keys(ready)){
  await view(name);await wait(ready[name]+"&&!document.body.classList.contains('is-loading')",name+' ready');await sleep(220);
  result.views[name]={};
  for(const width of [1920,1366,390,320]){
   await call('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width<500});await evaluate(`document.getElementById('view-${name}').scrollIntoView({block:'start'})`);await sleep(180);
   const check=await inspect();result.views[name][width]=check;if(check.overflow||check.unnamedButtons||check.clippedNumbers)throw Error(name+' '+width+': '+JSON.stringify(check));
   if(name==='geo'&&width===390){await evaluate("document.getElementById('geo-playtime-panel').scrollIntoView({block:'start'})");await sleep(150);}
   if(width===1920||width===390)await capture('audit-'+name+'-'+width+'.png');
  }
 }
 for(const route of ['account','admin']){
  await navigate('/'+route);await wait(route==='account'?"document.getElementById('password-heading')?.textContent==='Change your password'":"document.querySelectorAll('#users-body tr').length>0",route+' ready');result[route]={};
  for(const width of [1366,390,320]){await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<500});await sleep(180);result[route][width]=await inspect();if(result[route][width].overflow||!result[route][width].logo)throw Error(route+' branding/overflow at '+width);if(width===390||width===1366)await capture('audit-'+route+'-'+width+'.png');}
  if(route==='admin'){await evaluate("document.getElementById('open-create').click()");result.dialog={named:await evaluate("!!document.getElementById('user-dialog').getAttribute('aria-labelledby')")};if(!result.dialog.named)throw Error('User dialog has no accessible name');await capture('audit-dialog-mobile.png');await evaluate("document.getElementById('close-user').click()");}
 }
 await evaluate("(async()=>{await Session.api('/api/auth/logout',{method:'POST',body:'{}'});})()");await navigate('/login');await wait("typeof document.getElementById('login-form')?.onsubmit==='function'",'Login');result.login={};
 for(const width of [1366,390,320]){await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<500});await sleep(150);result.login[width]=await inspect();if(result.login[width].overflow)throw Error('Login overflow');if(width===390)await capture('audit-login-mobile.png');}
 if(runtimeErrors.length)throw Error('Runtime exceptions: '+JSON.stringify(runtimeErrors));result.runtimeErrors=runtimeErrors;result.checked_at=new Date().toISOString();fs.writeFileSync(path.join(qa,'ui-audit-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{if(ws)ws.close();if(chrome.pid){try{execFileSync('taskkill',['/PID',String(chrome.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});}catch{}}}
