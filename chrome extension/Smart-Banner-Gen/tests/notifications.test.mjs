import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../background.js',import.meta.url),'utf8');

function fixture(){
 const data={},calls=[],listeners={},active={},workspace='chrome-extension://fixture/workspace.html';
 const event=name=>({addListener:fn=>{listeners[name]=fn;}});
 const chrome={
  action:{onClicked:event('action'),setBadgeText:async value=>calls.push(['badge',value]),setBadgeBackgroundColor:async()=>{},setTitle:async()=>{}},
  runtime:{getURL:s=>'chrome-extension://fixture/'+s,onInstalled:event('install'),onMessage:event('message')},
  storage:{local:{get:async()=>structuredClone(data),set:async value=>Object.assign(data,structuredClone(value))}},
  notifications:{getPermissionLevel:async()=>data.permission||'granted',getAll:async()=>({...active}),create:async(id,options)=>{active[id]=options;calls.push(['notify',id,options]);return id;},clear:async id=>{delete active[id];calls.push(['clear',id]);return true;},onClicked:event('click'),onButtonClicked:event('button')},
  power:{requestKeepAwake:()=>calls.push(['awake']),releaseKeepAwake:()=>calls.push(['release'])},
  tabs:{query:async()=>[{id:7,windowId:4,url:workspace}],update:async(id,options)=>calls.push(['tab',id,options]),create:async options=>calls.push(['newtab',options])},
  windows:{get:async()=>({state:'minimized'}),update:async(id,options)=>{calls.push(['window',id,options]);}},
 };
 const context=vm.createContext({chrome,console,Date,URL,setTimeout,clearTimeout});vm.runInContext(source,context);
 const send=(m,url=workspace)=>new Promise(resolve=>{const async=listeners.message(m,{url},resolve);if(!async)resolve(undefined);});
 return {context,data,calls,listeners,send};
}

test('completion alert is persistent, honest about skipped formats, and does not steal focus',async()=>{
 const f=fixture();const result=await f.send({type:'BANNER_NOTIFY',kind:'complete',ready:8,skipped:2,total:10,eventKey:'run1:done',workspaceTabId:7});
 assert.equal(result.shown,true);const notice=f.calls.find(x=>x[0]==='notify')[2];
 assert.match(notice.title,/skipped/);assert.match(notice.message,/8 formats ready/);assert.match(notice.message,/2 skipped/);
 assert.equal(notice.requireInteraction,true);assert.equal(notice.silent,false);assert.ok(notice.iconUrl.endsWith('.png'));
 assert.equal(f.calls.some(x=>x[0]==='window'&&x[2].focused),false);
 assert.equal(f.calls.some(x=>x[0]==='window'&&x[2].drawAttention),true);
});
test('stopping error identifies the image and reason; duplicate events create one banner',async()=>{
 const f=fixture(),message={type:'BANNER_NOTIFY',kind:'error',job:'category/key.jpg (400 x 711)',detail:'ChatGPT needs attention',eventKey:'same-failure'};
 await f.send(message);const duplicate=await f.send(message);
 assert.equal(duplicate.reason,'duplicate');assert.equal(f.calls.filter(x=>x[0]==='notify').length,1);
 assert.match(f.calls.find(x=>x[0]==='notify')[2].message,/key.jpg/);assert.match(f.calls.find(x=>x[0]==='notify')[2].message,/ChatGPT needs attention/);
 assert.equal(f.calls.find(x=>x[0]==='badge')[1].text,'!');
});
test('clicking an alert restores its workspace and clears attention',async()=>{
 const f=fixture();await f.send({type:'BANNER_NOTIFY',kind:'error',eventKey:'click',workspaceTabId:7});
 await f.context.openNotification('smart-banner-attention');
 assert.equal(f.calls.some(x=>x[0]==='tab'&&x[1]===7&&x[2].active),true);
 assert.equal(f.calls.some(x=>x[0]==='window'&&x[2].focused&&x[2].state==='normal'),true);
 assert.equal(f.calls.at(-1)[0],'badge');assert.equal(f.calls.at(-1)[1].text,'');
});
test('off setting persists in storage, test is explicit, and blocked banners retain badge',async()=>{
 const f=fixture();await f.send({type:'BANNER_ALERT_SETTINGS',enabled:false});
 assert.equal((await f.send({type:'BANNER_ALERT_STATUS'})).enabled,false);
 assert.equal((await f.send({type:'BANNER_NOTIFY',kind:'complete'})).reason,'disabled');
 assert.equal(f.calls.filter(x=>x[0]==='notify').length,0);
 assert.equal((await f.send({type:'BANNER_NOTIFY',kind:'test'})).shown,true);
 await f.send({type:'BANNER_ALERT_SETTINGS',enabled:true});f.data.permission='denied';
 const blocked=await f.send({type:'BANNER_NOTIFY',kind:'error',eventKey:'denied'});
 assert.equal(blocked.ok,false);assert.match(blocked.error,/blocked/);assert.equal(f.calls.at(-1)[0],'window');
});
test('only the extension workspace can send alerts and malformed events are rejected',async()=>{
 const f=fixture();assert.equal(await f.send({type:'BANNER_NOTIFY',kind:'error'},'https://chatgpt.com/c/test'),undefined);
 assert.equal(f.calls.length,0);
 const result=await f.send({type:'BANNER_NOTIFY',kind:'fake'});assert.equal(result.ok,false);assert.equal(f.calls.length,0);
});
test('parallel queue notifications retain separate receipts and keep-awake is shared',async()=>{
 const f=fixture(),url=id=>'chrome-extension://fixture/workspace.html?queue='+id+'&embedded=1';
 await Promise.all([f.send({type:'BANNER_NOTIFY',kind:'error',eventKey:'a-error',folder:'Folder A'},url('a')),f.send({type:'BANNER_NOTIFY',kind:'complete',eventKey:'b-done',folder:'Folder B'},url('b'))]);
 const notices=f.calls.filter(c=>c[0]==='notify');assert.equal(notices.length,2);assert.notEqual(notices[0][1],notices[1][1]);
 assert.equal(Object.keys(f.data.bannerAlertReceipts).length,2);
 await f.send({type:'POWER',on:true,workspaceTabId:7},url('a'));await f.send({type:'POWER',on:true,workspaceTabId:7},url('b'));
 await f.send({type:'POWER',on:false},url('a'));assert.equal(f.calls.filter(c=>c[0]==='release').length,0);
 await f.send({type:'POWER',on:false},url('b'));assert.equal(f.calls.filter(c=>c[0]==='release').length,1);
});
