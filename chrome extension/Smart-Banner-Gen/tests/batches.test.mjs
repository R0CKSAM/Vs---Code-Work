import test from 'node:test';
import assert from 'node:assert/strict';
import {queueKey,queueLock,chatIdentity,overlappingFolders,RunCoordinator,queueSummary,isAccountLimit} from '../batches.mjs';
class Folder{
 constructor(path){this.path=path;}
 async isSameEntry(other){return this.path===other.path;}
 async resolve(other){return other.path===this.path?[]:other.path.startsWith(this.path+'/')?other.path.slice(this.path.length+1).split('/'):null;}
}
function fixture(){
 const data=new Map(),held=new Set([queueLock('a'),queueLock('b')]);let serial=Promise.resolve();
 const tabs=[{id:1,url:'https://chatgpt.com/c/a'},{id:2,url:'https://chatgpt.com/c/b'}];
 const locks={query:async()=>({held:[...held].map(name=>({name}))}),request:(_name,fn)=>{const work=serial.then(fn);serial=work.catch(()=>{});return work;}};
 const coordinator=new RunCoordinator({locks,read:async key=>data.get(key),write:async(key,value)=>data.set(key,value),listTabs:async()=>tabs});
 return {coordinator,data,held,tabs};
}
test('default queue data keys are preserved and additional queue keys are isolated',()=>{
 assert.equal(queueKey('default','state'),'state');assert.equal(queueKey('default','root'),'root');
 assert.notEqual(queueKey('a','state'),queueKey('b','state'));assert.throws(()=>queueKey('../x','root'));
 const summary=queueSummary('b',{jobs:[{status:'saved'},{status:'skipped'},{status:'waiting',name:'current.jpg'}],status:'running'},'B',{busy:true});
 assert.equal(summary.ready,1);assert.equal(summary.skipped,1);assert.equal(summary.current,'current.jpg');
});
test('separate folders and chats are admitted concurrently and keep independent leases',async()=>{
 const f=fixture(),a=new Folder('/A'),b=new Folder('/B');f.data.set(queueKey('a','root'),a);f.data.set(queueKey('b','root'),b);
 await Promise.all([f.coordinator.claim({id:'a',root:a,tabId:1}),f.coordinator.claim({id:'b',root:b,tabId:2})]);
 assert.equal(f.data.get('run-leases').length,2);
 await f.coordinator.release('b');assert.equal(f.data.get('run-leases')[0].id,'a');await f.coordinator.check('a');
});
test('the same conversation in two tabs is rejected even during racing starts',async()=>{
 const f=fixture(),a=new Folder('/A'),b=new Folder('/B');f.tabs[1].url='https://chat.openai.com/c/a';
 f.data.set(queueKey('a','root'),a);f.data.set(queueKey('b','root'),b);
 const outcomes=await Promise.allSettled([f.coordinator.claim({id:'a',root:a,tabId:1}),f.coordinator.claim({id:'b',root:b,tabId:2})]);
 assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);assert.match(outcomes.find(x=>x.status==='rejected').reason.message,/different chat/);
});
test('parent and child output folders cannot run together',async()=>{
 const f=fixture(),a=new Folder('/Images'),b=new Folder('/Images/A');f.data.set(queueKey('a','root'),a);
 await f.coordinator.claim({id:'a',root:a,tabId:1});await assert.rejects(f.coordinator.claim({id:'b',root:b,tabId:2}),/parent\/subfolder/);
 assert.equal(await overlappingFolders(a,b),true);assert.equal(await overlappingFolders(b,a),true);assert.equal(await overlappingFolders(a,new Folder('/Other')),false);
});
test('closed workers leave no blocking lease, and conversation navigation is checked before send',async()=>{
 const f=fixture(),a=new Folder('/A'),b=new Folder('/B');f.data.set(queueKey('a','root'),a);
 await f.coordinator.claim({id:'a',root:a,tabId:1});f.held.delete(queueLock('a'));f.tabs[1].url=f.tabs[0].url;
 await f.coordinator.claim({id:'b',root:b,tabId:2});assert.equal(f.data.get('run-leases').length,1);
 f.tabs[1].url='https://chatgpt.com/c/changed';await assert.rejects(f.coordinator.check('b'),/changed conversation/);
});
test('new chats use their individual tabs; a restored pending job needs its original chat',async()=>{
 assert.notEqual(chatIdentity({id:1,url:'https://chatgpt.com/'}),chatIdentity({id:2,url:'https://chatgpt.com/'}));
 const f=fixture();await assert.rejects(f.coordinator.claim({id:'a',root:new Folder('/A'),tabId:1,path:'/c/original'}),/original/);
});
test('account limits are distinguished from a single image failure',()=>{
 assert.equal(isAccountLimit('Image generation limit reached. Try again later.'),true);
 assert.equal(isAccountLimit('Too many requests'),true);
 assert.equal(isAccountLimit('This chat could not generate this thumbnail'),false);
 assert.equal(isAccountLimit('Simulated limit for this chat'),false);
});

test('one unloaded conversation does not trigger an account-wide quota hold',()=>{assert.equal(isAccountLimit('ChatGPT temporarily cannot load this conversation. Try again later; the saved job checkpoint is preserved.'),false);assert.equal(isAccountLimit('A temporary limit is preventing this chat from loading. Try again later.'),false);assert.equal(isAccountLimit('Image generation limit reached. Try again later.'),true);});
