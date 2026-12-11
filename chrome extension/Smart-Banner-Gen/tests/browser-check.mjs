import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {spawn} from 'node:child_process';
const directory=path.resolve(import.meta.dirname,'..');
const fixture=String.raw`(()=>{
const files=new Map(),dirs=new Map();
class Dir{constructor(name){this.name=name;this.kind='directory';this.files=new Map();this.dirs=new Map();}async queryPermission(){return 'granted';}async requestPermission(){return 'granted';}async *entries(){yield* this.files.entries();yield* this.dirs.entries();}async getDirectoryHandle(n,o={}){if(!this.dirs.has(n)){if(!o.create)throw new DOMException('Missing','NotFoundError');this.dirs.set(n,new Dir(n));}return this.dirs.get(n);}async getFileHandle(n,o={}){if(!this.files.has(n)){if(!o.create)throw new DOMException('Missing','NotFoundError');const h={kind:'file',name:n,data:new Blob(),async getFile(){return new File([this.data],n,{type:this.data.type});},async createWritable(){return {write:async b=>h.data=b,close:async()=>{},abort:async()=>{}};}};this.files.set(n,h);}return this.files.get(n);}}
async function picture(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d');x.fillStyle='#d84820';x.fillRect(0,0,w,h);x.fillStyle='black';x.fillText('KEEP ALL TEXT',10,20);return new Promise(r=>c.toBlob(r,'image/png'));}
window.testReady=(async()=>{window.testRoot=new Dir('Test category');const f=await testRoot.getFileHandle('video_key.png',{create:true});f.data=await picture(640,360);window.generated=await picture(512,512);window.assetData=await new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result);f.readAsDataURL(generated);});})();
// Tests store an opaque handle token; real Chrome stores the directory handle.
const originalPut=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(v,k){return originalPut.call(this,k==='root'?{test:true}:v,k);};
window.showDirectoryPicker=async()=>{await testReady;return testRoot;};window.confirm=()=>true;
window.calls=[];window.messages=[];window.runtimeMessages=[];window.followup=false;
window.chrome={tabs:{query:async()=>[{id:42,title:'Dedicated test conversation',url:'https://chatgpt.com/c/fixture'}],sendMessage:async(id,m)=>{calls.push(m.type);messages.push(m);if(m.type==='BANNER_CHECK')return {ok:true,version:'1.4.6',ready:true,clean:true,idle:true,...window.checkState};if(m.type==='BANNER_RUN'){if(window.failRun)return {ok:false,error:'Fixture upload failed'};if(m.followup&&!window.exhaust){window.followup=true;const b=await picture(1920,1080);window.assetData=await new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result);f.readAsDataURL(b);});}return {ok:true,submitted:true,path:'/c/fixture'};}if(m.type==='BANNER_POLL')return {ok:true,found:true,idle:true,path:'/c/fixture',urls:['https://chatgpt.com/fixture.png']};if(m.type==='BANNER_ASSET')return {ok:true,dataUrl:assetData};return {ok:true};}},runtime:{sendMessage:async m=>{runtimeMessages.push(m);return m.type==='BANNER_ALERT_STATUS'?{ok:true,enabled:true,permission:'granted'}:{ok:true,shown:m.type==='BANNER_NOTIFY'};},getURL:s=>location.origin+'/'+s}};
})();`;
const server=http.createServer((req,res)=>{const name=req.url.split('?')[0];const full=path.resolve(directory,'.'+name);if(!full.startsWith(directory+path.sep)){res.writeHead(403).end();return;}try{const data=fs.readFileSync(full);res.setHeader('Content-Type',name.endsWith('.js')||name.endsWith('.mjs')?'text/javascript':name.endsWith('.css')?'text/css':'text/html');res.end(data);}catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'smart-banner-test-'));
const chrome=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless','--disable-gpu','--disable-extensions','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore',windowsHide:true});
let socket;
try{
 const portfile=path.join(profile,'DevToolsActivePort');const started=Date.now();while(!fs.existsSync(portfile)){if(Date.now()-started>15000)throw Error('Chrome startup failed');await new Promise(r=>setTimeout(r,100));}
 const [port,endpoint]=fs.readFileSync(portfile,'utf8').trim().split('\n');socket=new WebSocket('ws://127.0.0.1:'+port+endpoint.trim());await new Promise((r,j)=>{socket.onopen=r;socket.onerror=j;});let id=0;const pending=new Map();socket.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);}};
 const call=(method,params={},sessionId)=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params,sessionId}));});
 const {targetId}=await call('Target.createTarget',{url:'about:blank'});const {sessionId}=await call('Target.attachToTarget',{targetId,flatten:true});await call('Page.enable',{},sessionId);await call('Page.addScriptToEvaluateOnNewDocument',{source:fixture},sessionId);
 const evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessionId);if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
 await call('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/workspace.html`},sessionId);
 await new Promise(r=>setTimeout(r,1200));
 if(process.argv.includes('--policy-only')) {
 console.log(await evaluate(`(async()=>{
  await testReady;const $=id=>document.getElementById(id),wait=async f=>{const t=Date.now();while(!f()){if(Date.now()-t>55000)throw Error($('error').textContent||'Policy test timed out');await new Promise(r=>setTimeout(r,80));}};
  testRoot.constructor.prototype.removeEntry=async function(n){this.files.delete(n);};testRoot.files.clear();
  (await testRoot.getFileHandle('refused.png',{create:true})).data=generated;
  const canvas=document.createElement('canvas');canvas.width=1920;canvas.height=1080;
  (await testRoot.getFileHandle('z-next.png',{create:true})).data=await new Promise(r=>canvas.toBlob(r,'image/png'));
  const old=chrome.tabs.sendMessage;chrome.tabs.sendMessage=async(id,m)=>m.type==='BANNER_POLL'?{ok:true,found:true,idle:true,path:'/c/fixture',urls:[],text:"I cannot create this image because it violates our content policy."}:old(id,m);
  $('folder').click();await wait(()=>$('folderName').textContent==='Test category');$('portrait').checked=false;$('scan').click();await wait(()=>$('status').textContent.startsWith('READY'));$('tab').value='42';$('start').click();await wait(()=>$('status').textContent.startsWith('COMPLETE'));
  const review=await testRoot.getDirectoryHandle('Skipped Images');if(!review.files.has('refused.png')||testRoot.files.has('refused.png'))throw Error('Refused source was not moved safely');
  if(!(await testRoot.getDirectoryHandle('1920 × 1080 px')).files.has('z-next.png'))throw Error('Next source did not finish');
  if(!$('retrySkipped').disabled)throw Error('Skipped Images was offered for automatic retry');
  $('scan').click();await wait(()=>$('status').textContent.startsWith('READY'));
  if($('queue').children.length!==1||$('queue').textContent.includes('refused.png'))throw Error('Skipped Images was included in a new scan');
  $('expand').click();await wait(()=>!$('expand').disabled);if($('queue').children.length!==1)throw Error('Expand included Skipped Images');
  return 'PASS: policy refusal copied/verified/moved, next source completed, review excluded from rescan/expand/retry';
 })()`));
 }
 if(!process.argv.includes('--policy-only')&&!process.argv.includes('--content-only')&&!process.argv.includes('--skip-only')&&!process.argv.includes('--alerts-only')) {
 console.log(await evaluate(`(async()=>{const wait=async f=>{let t=Date.now();while(!f()){if(Date.now()-t>70000)throw Error(document.getElementById('error').textContent||'Timeout');await new Promise(r=>setTimeout(r,100));}};const $=id=>document.getElementById(id);$('folder').click();await wait(()=>$('folderName').textContent==='Test category');$('portrait').checked=false;$('scan').click();await wait(()=>$('queue').children.length===1);$('tab').value='42';$('start').click();await wait(()=>$('status').textContent.startsWith('COMPLETE'));const dir=await testRoot.getDirectoryHandle('1920 × 1080 px');const b=await createImageBitmap(await(await dir.getFileHandle('video_key.png')).getFile());if(b.width!==1920||b.height!==1080)throw Error('Wrong output dimensions');b.close();const bin=await testRoot.getDirectoryHandle('bin');if(bin.files.size!==1)throw Error('Missing rejected original');if(calls.filter(x=>x==='BANNER_RUN').length!==2||!window.followup)throw Error('Duplicate prompt');$('scan').click();await wait(()=>$('status').textContent.startsWith('READY'));if(!$('queue').textContent.includes('existing'))throw Error('Existing output not skipped');return 'PASS: folder queue, wrong-size original archived, ChatGPT follow-up, exact PNG accepted, no duplicate sends, valid output skip';})()`));
 console.log(await evaluate(`(async()=>{const wait=async f=>{const t=Date.now();while(!f()){if(Date.now()-t>95000)throw Error('Exhaustion test timed out');await new Promise(r=>setTimeout(r,100));}};const $=id=>document.getElementById(id);window.exhaust=true;window.calls=[];window.testRoot=new testRoot.constructor('Wrong size fixture');const f=await testRoot.getFileHandle('wrong.png',{create:true});f.data=generated;window.assetData=await new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result);f.readAsDataURL(generated);});$('folder').click();await wait(()=>$('folderName').textContent==='Wrong size fixture');$('scan').click();await wait(()=>$('status').textContent.startsWith('READY'));$('tab').value='42';$('start').click();await wait(()=>$('status').textContent.startsWith('COMPLETE'));if(calls.filter(x=>x==='BANNER_RUN').length!==3)throw Error('Follow-up bound failed');if([...testRoot.dirs.keys()].some(k=>k.startsWith('1920')))throw Error('Wrong-size image was accepted');if(!testRoot.dirs.get('Skipped Images')?.files.has('wrong.png'))throw Error('Exhausted source was not filed in Skipped Images');return 'PASS: repeated wrong sizes skip after two follow-ups, source filed safely; no final output accepted';})()`));
 await call('Emulation.setDeviceMetricsOverride',{width:390,height:850,deviceScaleFactor:1,mobile:true},sessionId);console.log(await evaluate(`document.documentElement.scrollWidth<=innerWidth+2?'PASS: mobile layout':(()=>{throw Error('Overflow')})()`));
 }
 if(process.argv.includes('--alerts-only')) {
 console.log(await evaluate(`(async()=>{
  const $=id=>document.getElementById(id),wait=async f=>{const start=Date.now();while(!f()){if(Date.now()-start>15000)throw Error($('error').textContent||'Notification test timed out');await new Promise(r=>setTimeout(r,50));}};
  await testReady;const c=document.createElement('canvas');c.width=1920;c.height=1080;const exact=await new Promise(r=>c.toBlob(r,'image/png'));(await testRoot.getFileHandle('video_key.png')).data=exact;
  $('folder').click();await wait(()=>$('folderName').textContent==='Test category');$('portrait').checked=false;$('scan').click();await wait(()=>$('status').textContent.startsWith('READY'));$('tab').value='42';$('start').click();
  await wait(()=>runtimeMessages.some(m=>m.type==='BANNER_NOTIFY'&&m.kind==='complete'));
  const complete=runtimeMessages.filter(m=>m.type==='BANNER_NOTIFY'&&m.kind==='complete');if(complete.length!==1||complete[0].ready!==1||complete[0].total!==1)throw Error('Incorrect completion alert');
  $('testAlert').click();await wait(()=>runtimeMessages.some(m=>m.type==='BANNER_NOTIFY'&&m.kind==='test'));
  window.testRoot=new testRoot.constructor('Error fixture');(await testRoot.getFileHandle('bad.png',{create:true})).data=generated;window.failRun=true;
  $('folder').click();await wait(()=>$('folderName').textContent==='Error fixture');$('scan').click();await wait(()=>$('status').textContent.startsWith('READY'));$('tab').value='42';$('start').click();
  await wait(()=>runtimeMessages.some(m=>m.type==='BANNER_NOTIFY'&&m.kind==='error'));
  const errors=runtimeMessages.filter(m=>m.type==='BANNER_NOTIFY'&&m.kind==='error');if(errors.length!==1||!errors[0].job.includes('bad.png')||!errors[0].detail.includes('Fixture upload failed')||!$('status').textContent.startsWith('PAUSED'))throw Error('Incorrect stopping error alert');
  await wait(()=>!$('start').disabled);window.checkState={ready:false,loadError:'ChatGPT temporarily cannot load this conversation.'};$('start').click();await wait(()=>$('error').textContent.includes('temporarily'));
  const persisted=await new Promise(resolve=>{const o=indexedDB.open('smart-banner-gen',1);o.onsuccess=()=>{const r=o.result.transaction('data').objectStore('data').get('state');r.onsuccess=()=>resolve(r.result);};});if(!persisted.lastError.includes('temporarily')||persisted.status!=='paused'||!persisted.pending)throw Error('Start error was not persisted with its pending checkpoint');
  $('desktopAlerts').checked=false;$('desktopAlerts').dispatchEvent(new Event('change'));await wait(()=>runtimeMessages.some(m=>m.type==='BANNER_ALERT_SETTINGS'&&m.enabled===false));
  return 'PASS: completion notification, error pause notification with job/reason, explicit test, desktop setting, no duplicate event';
 })()`));
 await call('Emulation.setDeviceMetricsOverride',{width:390,height:850,deviceScaleFactor:1,mobile:true},sessionId);
 console.log(await evaluate(`document.documentElement.scrollWidth<=innerWidth+2?'PASS: desktop alerts mobile layout':(()=>{throw Error('Notification controls overflow')})()`));
 }
 if(process.argv.includes('--skip-only')) {
 console.log(await evaluate(`(async()=>{
  const $=id=>document.getElementById(id);
  const wait=async f=>{const begin=Date.now();while(!f()){if(Date.now()-begin>15000)throw Error($('error').textContent||'Skip test timed out');await new Promise(r=>setTimeout(r,50));}};
  const savedState=()=>new Promise((resolve,reject)=>{const r=indexedDB.open('smart-banner-gen',1);r.onsuccess=()=>{const db=r.result,q=db.transaction('data').objectStore('data').get('state');q.onsuccess=()=>{resolve(q.result);db.close();};q.onerror=()=>reject(q.error);};});
  window.testRoot=new testRoot.constructor('Skip fixture');
  for(const name of ['a.png','b.png','c.png']){const h=await testRoot.getFileHandle(name,{create:true});h.data=generated;}
  window.calls=[];window.messages=[];window.checkState={ready:true,clean:true,idle:true,working:false};
  $('folder').click();await wait(()=>$('folderName').textContent==='Skip fixture');
  $('landscape').checked=true;$('portrait').checked=true;$('scan').click();await wait(()=>$('queue').children.length===6);
  $('tab').value='42';$('start').click();await wait(()=>messages.filter(m=>m.type==='BANNER_RUN').length===1);
  if(!$('skip').disabled)throw Error('Skip was allowed during an in-flight local step');
  $('pause').click();await wait(()=>!$('skip').disabled);
  window.checkState={ready:true,clean:false,idle:true,working:false};$('skipScope').value='image';$('skipReason').value='ChatGPT refused this image';$('skip').click();
  await wait(()=>$('status').textContent.includes('2 skipped')&&!$('skip').disabled);
  let state=await savedState();
  if(state.pending||state.jobs.filter(j=>j.status==='skipped').length!==2)throw Error('Whole-image skip did not clear only the skipped checkpoint');
  if(state.jobs[0].skipHistory[0].checkpoint.token!==messages.find(m=>m.type==='BANNER_RUN').token)throw Error('Submitted checkpoint was lost from skip history');
  if(messages.filter(m=>m.type==='BANNER_RUN').length!==1||!state.message.includes('clear any unsent'))throw Error('Dirty composer was bypassed');
  $('retrySkipped').click();await wait(()=>!$('status').textContent.includes('skipped')&&$('status').textContent.startsWith('READY'));
  state=await savedState();if(state.jobs[0].status!=='queued'||!state.jobs[0].skipHistory.length)throw Error('Retry discarded skip history');
  $('skipScope').value='format';$('skip').click();await wait(()=>$('status').textContent.includes('1 skipped')&&!$('skip').disabled);
  state=await savedState();if(state.jobs[0].status!=='skipped'||state.jobs[1].status!=='queued')throw Error('Format-only skip also skipped the portrait');
  window.checkState={ready:true,clean:true,idle:true,working:false};$('skip').click();
  await wait(()=>messages.filter(m=>m.type==='BANNER_RUN').length===2);
  const latest=messages.filter(m=>m.type==='BANNER_RUN').at(-1);if(latest.name!=='b.png'||latest.token===messages.find(m=>m.type==='BANNER_RUN').token)throw Error('Auto-continue repeated the skipped request');
  $('pause').click();await wait(()=>!$('skip').disabled);
  if(!$('retrySkipped').disabled)throw Error('Retry skipped was enabled during a different pending job');
  window.checkState={ready:true,clean:true,idle:false,working:false};$('skipScope').value='format';$('skip').click();
  await wait(()=>$('status').textContent.includes('3 skipped')&&!$('skip').disabled);
  if(messages.filter(m=>m.type==='BANNER_RUN').length!==2)throw Error('Sent while ChatGPT was generating');
  window.checkState={ready:true,clean:true,idle:true,working:true};$('skip').click();
  await wait(()=>$('status').textContent.includes('4 skipped')&&!$('skip').disabled);
  if(messages.filter(m=>m.type==='BANNER_RUN').length!==2)throw Error('Sent while an upload was working');
  $('skipScope').value='image';$('skip').click();await wait(()=>$('status').textContent.startsWith('COMPLETE'));
  state=await savedState();
  if(state.jobs.filter(j=>j.status==='skipped').length!==6||state.pending||$('progress').value!==6)throw Error('Final skipped jobs were treated as incomplete');
  if(!state.message.includes('6 skipped')||testRoot.dirs.size)throw Error('Skipped outputs were saved or reported ready');
  window.skipProof={skipped:6,sendCount:messages.filter(m=>m.type==='BANNER_RUN').length,persisted:true};
  return 'PASS: skip current format / whole image, checkpoint history persisted, clean/idle/upload guards, automatic next-image continuation, retry history, skip during active step blocked, honest final progress';
 })()`));
 await call('Emulation.setDeviceMetricsOverride',{width:390,height:850,deviceScaleFactor:1,mobile:true},sessionId);
 console.log(await evaluate(`document.documentElement.scrollWidth<=innerWidth+2?'PASS: skip controls mobile layout':(()=>{throw Error('Skip controls overflow')})()`));
 await call('Page.reload',{},sessionId);await new Promise(r=>setTimeout(r,1000));
 console.log(await evaluate(`document.getElementById('status').textContent.includes('6 skipped')?'PASS: skipped state survives workspace reload':(()=>{throw Error('Skip state was lost on reload')})()`));
 }
 if(!process.argv.includes('--policy-only')&&!process.argv.includes('--skip-only')&&!process.argv.includes('--alerts-only')) {
 // Run the actual content script against a deterministic upload/send conversation fixture.
 await evaluate(`document.body.innerHTML='<form><div contenteditable="true" role="textbox" style="min-height:24px"></div><input type="file" accept="image/*"><button type="button" aria-label="Send">Send</button></form><div id="messages"></div>';window.handler=null;chrome.runtime.id='fixture';chrome.runtime.onMessage={addListener:f=>handler=f};document.querySelector('input').onchange=()=>{const i=new Image();i.src=assetData;document.querySelector('form').append(i);};document.querySelector('button').onclick=()=>{const u=document.createElement('div');u.dataset.chatgptSearchUnitKey=crypto.randomUUID()+':user';u.textContent=document.querySelector('[contenteditable]').innerText;document.getElementById('messages').append(u);document.querySelector('[contenteditable]').innerText='';document.querySelector('form img')?.remove();const a=document.createElement('article');const m=document.createElement('div');m.dataset.chatgptSearchUnitKey=crypto.randomUUID()+':assistant';const i=new Image();i.src=assetData;m.append(i);a.append(m);document.getElementById('messages').append(a);};`);
 await evaluate(fs.readFileSync(path.join(directory,'content.js'),'utf8'));
 console.log(await evaluate(`(async()=>{
  const send=m=>new Promise(r=>handler(m,{id:'fixture'},r)),ed=document.querySelector('[contenteditable]');
  ed.innerHTML='<p data-empty-paragraph="true"><span class="ProseMirror-widget" inert aria-hidden="true" contenteditable="false">Old hidden downloadable-file suggestion</span><img class="ProseMirror-separator" alt="" style="width:0;height:0"><br class="ProseMirror-trailingBreak"></p>';
  let check=await send({type:'BANNER_CHECK'});if(!check.clean||check.draftLength!==0||check.attachments!==0)throw Error('Hidden ChatGPT editor widgets blocked a clean composer');
  if(!ed.querySelector('[inert]'))throw Error('Reading the composer changed its DOM');
  let result=await send({type:'BANNER_RUN',token:'ghost-widget-job',name:'source.png',dataUrl:assetData,prompt:'Smart Banner Gen job ghost-widget-job'});
  if(!result.ok)throw Error('Upload with hidden editor widget failed: '+result.error);
  document.getElementById('messages').replaceChildren();ed.innerHTML='<p>Keep my actual unsent draft</p>';
  check=await send({type:'BANNER_CHECK'});if(check.clean||check.draftLength===0)throw Error('A real draft was ignored');
  result=await send({type:'BANNER_RUN',token:'must-not-send',name:'source.png',dataUrl:assetData,prompt:'Do not send'});
  if(result.ok||!ed.textContent.includes('Keep my actual unsent draft'))throw Error('Actual draft was overwritten');
  ed.replaceChildren();const image=new Image();image.src=assetData;document.querySelector('form').append(image);await image.decode();
  check=await send({type:'BANNER_CHECK'});if(check.clean||check.attachments!==1)throw Error('A real visible attachment was ignored');image.remove();
  return 'PASS: inert suggestion and zero-size separator ignored; upload succeeds; actual draft and attachment remain protected';
 })()`));

 console.log(await evaluate(`(async()=>{const send=m=>new Promise(r=>handler(m,{id:'fixture'},r));const ed=document.querySelector('[contenteditable]');ed.innerText='Smart Banner Gen job prepared-draft';const thumb=new Image();thumb.src=assetData;document.querySelector('form').append(thumb);await thumb.decode();const recovered=await send({type:'BANNER_RUN',token:'prepared-draft',resumePrepared:true,prompt:'Smart Banner Gen job prepared-draft'+String.fromCharCode(10)});if(!recovered.ok)throw Error('Prepared draft recovery: '+recovered.error);document.getElementById('messages').replaceChildren();ed.innerText='Smart Banner Gen job missing-attachment';const restored=await send({type:'BANNER_RUN',token:'missing-attachment',resumePrepared:true,dataUrl:assetData,name:'source.png',prompt:'Smart Banner Gen job missing-attachment'+String.fromCharCode(10)});if(!restored.ok)throw Error('Missing attachment recovery: '+restored.error);document.getElementById('messages').replaceChildren();const m={type:'BANNER_RUN',token:'unique-job',name:'source.png',dataUrl:assetData,prompt:'Smart Banner Gen job unique-job\\nCreate a thumbnail\\n'};let r=await send(m);if(!r.ok)throw Error(r.error+' | editor DOM: '+ed.innerHTML);r=await send(m);if(!r.ok||[...document.querySelectorAll('[data-chatgpt-search-unit-key]')].filter(e=>e.getAttribute('data-chatgpt-search-unit-key').endsWith(':user')).length!==1)throw Error('Duplicate prevention failed');await new Promise(r=>setTimeout(r,200));r=await send({type:'BANNER_POLL',token:m.token});if(!r.ok||!r.found||r.urls.length!==1)throw Error('Output association failed');const follow={type:'BANNER_RUN',token:'download-job',followup:true,parentToken:m.token,path:location.pathname,prompt:'Smart Banner Gen job download-job: provide the exact downloadable PNG'};r=await send(follow);if(!r.ok)throw Error(r.error);r=await send(follow);if(!r.ok||[...document.querySelectorAll('[data-chatgpt-search-unit-key]')].filter(e=>e.getAttribute('data-chatgpt-search-unit-key').endsWith(':user')).length!==2||document.querySelector('form img'))throw Error('Follow-up duplicated or reuploaded');r=await send({type:'BANNER_POLL',token:follow.token});if(!r.ok||!r.found)throw Error('Follow-up response not found');const last=[...document.querySelectorAll('[data-chatgpt-search-unit-key]')].filter(e=>e.getAttribute('data-chatgpt-search-unit-key').endsWith(':assistant')).at(-1);last.replaceChildren();const card=document.createElement('div');card.innerHTML='<button aria-label="Open preview of key.png"></button><button aria-label="Download file"></button>';last.append(card);let downloads=0;card.lastChild.onclick=()=>downloads++;chrome.runtime.sendMessage=async m=>{if(m.type!=='BANNER_ARM_DOWNLOAD'||m.name!=='key.png')throw Error('Incorrect native file handoff');return {ok:true,dataUrl:assetData};};r=await send({type:'BANNER_POLL',token:follow.token});const file=r.urls.find(x=>x.startsWith('banner-file:'));if(!file)throw Error('Download button not detected');r=await send({type:'BANNER_ASSET',url:file});if(!r.ok||!r.dataUrl||downloads!==1)throw Error('File button handoff failed');const u=document.createElement('div');u.dataset.chatgptSearchUnitKey=crypto.randomUUID()+':user';u.textContent='Unrelated user message';document.body.append(u);r=await send({type:'BANNER_POLL',token:'download-job'});if(r.ok)throw Error('Conversation change was ignored');return 'PASS: actual content upload, trailing-newline match, prepared-draft recovery, missing-attachment recovery, send, idempotency, response association, no-upload follow-up, native Download file button, changed-conversation pause';})()`));
 console.log(await evaluate(`(async()=>{const send=m=>new Promise(r=>handler(m,{id:'fixture'},r));document.body.innerHTML='<main>A temporary limit is preventing this chat from loading. Try again later.</main>';let r=await send({type:'BANNER_CHECK'});if(r.ready||!r.loadError.includes('temporarily'))throw Error('Missing temporary chat-load error');r=await send({type:'BANNER_POLL',token:'load-error'});if(r.ok||!r.error.includes('temporarily'))throw Error('Chat-load failure was hidden');document.body.innerHTML='<main>You have reached the maximum length for this conversation.</main><form><div contenteditable="true" role="textbox" style="min-height:24px"></div></form>';r=await send({type:'BANNER_CHECK'});if(!r.ready||!r.loadError.includes('maximum length'))throw Error('Missing full-conversation explanation');r=await send({type:'BANNER_RUN',token:'must-not-submit',prompt:'Do not send'});if(r.ok||!r.error.includes('maximum length'))throw Error('Full conversation accepted a new job');return 'PASS: temporary chat limits and full conversations give actionable errors without submitting';})()`));
 }
 await call('Browser.close');
}finally{socket?.close();server.close();if(chrome.exitCode===null){await new Promise(r=>{const t=setTimeout(()=>{chrome.kill();r();},2000);chrome.once('exit',()=>{clearTimeout(t);r();});});}const absolute=path.resolve(profile);if(!absolute.startsWith(path.resolve(os.tmpdir())+path.sep+'smart-banner-test-'))throw Error('Unsafe test cleanup');fs.rmSync(absolute,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
