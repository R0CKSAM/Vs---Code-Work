import test from 'node:test';
import assert from 'node:assert/strict';
import {nextJob,isSettled,skipCurrent,retrySkipped,completionMessage} from '../queue.mjs';

function fixture(){return {jobs:[
  {id:'saved',category:'News',key:'old',status:'saved',w:1920,h:1080},
  {id:'a-landscape',category:'News',key:'a',status:'waiting',w:1920,h:1080,token:'sent'},
  {id:'a-portrait',category:'News',key:'a',status:'queued',w:400,h:711},
  {id:'other-category',category:'Sport',key:'a',status:'queued',w:1920,h:1080},
  {id:'b',category:'News',key:'b',status:'queued',w:1920,h:1080}],
  pending:{jobId:'a-landscape',token:'sent',path:'/c/original',corrections:2},status:'paused'};}

test('skip one format preserves its sent checkpoint and selects next format',()=>{
 const old=fixture(),result=skipCurrent(old,{scope:'format',reason:'No usable image',at:'2026-12-07T10:00:00Z'});
 assert.equal(old.jobs[1].status,'waiting');
 assert.equal(result.jobs[1].status,'skipped');assert.equal(result.jobs[2].status,'queued');
 assert.equal(nextJob(result.jobs).id,'a-portrait');assert.equal(result.pending,null);
 assert.equal(result.jobs[1].skipHistory[0].checkpoint.token,'sent');
 assert.equal(result.jobs[1].skipReason,'No usable image');assert.ok(isSettled(result.jobs[1]));
});

test('skip whole image preserves completed outputs and separate categories',()=>{
 const old=fixture();old.jobs.splice(1,0,{id:'a-existing',category:'News',key:'A',status:'existing',w:100,h:100});
 const result=skipCurrent(old);
 assert.equal(result.jobs.filter(j=>j.status==='skipped').length,2);
 assert.equal(result.jobs[1].status,'existing');assert.equal(result.jobs[0].status,'saved');
 assert.equal(nextJob(result.jobs).id,'other-category');
 assert.equal(result.jobs.find(j=>j.id==='a-portrait').skipHistory[0].checkpoint,undefined);
});

test('skipping the final item completes honestly rather than claiming every file was saved',()=>{
 const old=fixture();old.jobs=old.jobs.slice(0,3);
 const result=skipCurrent(old);
 assert.equal(result.status,'complete');assert.equal(nextJob(result.jobs),undefined);
 assert.match(completionMessage(result.jobs),/2 skipped/);assert.doesNotMatch(completionMessage(result.jobs),/All formats are saved/);
});

test('retry skipped keeps audit history, clears old send token and leaves saved jobs unchanged',()=>{
 const skipped=skipCurrent(fixture());const result=retrySkipped(skipped);
 assert.equal(result.status,'ready');assert.equal(result.jobs[0].status,'saved');
 assert.equal(result.jobs[1].status,'queued');assert.equal(result.jobs[1].token,undefined);
 assert.equal(result.jobs[1].skipHistory[0].checkpoint.token,'sent');
 assert.equal(nextJob(result.jobs).id,'a-landscape');
 const again=skipCurrent(result,{scope:'format',reason:'Still unavailable'});
 assert.equal(again.jobs[1].skipHistory.length,2);
});

test('checkpoint mismatches and retrying during a pending job are rejected',()=>{
 const old=fixture();old.pending.jobId='different';assert.throws(()=>skipCurrent(old),/different job/);
 assert.throws(()=>retrySkipped(fixture()),/current checkpoint/);
 const complete={jobs:[{status:'saved'}],pending:null};assert.throws(()=>skipCurrent(complete),/no pending image/);
 assert.throws(()=>skipCurrent(fixture(),{scope:'everything'}),/Choose/);
});


test('restored Chrome tab is matched by saved conversation path without guessing',async()=>{
 const {resolveChatTab}=await import('../queue.mjs');
 const tabs=[{id:10,url:'https://chatgpt.com/c/other'},{id:20,url:'https://chatgpt.com/c/saved'}];
 assert.equal(resolveChatTab(tabs,999,'/c/saved').id,20);
 assert.equal(resolveChatTab(tabs,10,'/c/saved').id,20);
 assert.equal(resolveChatTab([...tabs,{id:30,url:'https://chatgpt.com/c/saved'}],999,'/c/saved'),null);
 assert.equal(resolveChatTab(tabs,999,undefined),null);
});
