import test from 'node:test';
import assert from 'node:assert/strict';
import {policyRefusal,isReviewFolder,quarantineSource,reviewKeys} from '../policy-review.mjs';
import {skipCurrent,retrySkipped,nextJob} from '../queue.mjs';

class Dir{
 constructor(name){this.name=name;this.files=new Map();this.dirs=new Map();}
 async getDirectoryHandle(n,{create=false}={}){if(!this.dirs.has(n)){if(!create)throw new DOMException('Missing','NotFoundError');this.dirs.set(n,new Dir(n));}return this.dirs.get(n);}
 async getFileHandle(n,{create=false}={}){if(!this.files.has(n)){if(!create)throw new DOMException('Missing','NotFoundError');this.files.set(n,new Blob());}return {getFile:async()=>this.files.get(n),createWritable:async()=>({write:async b=>this.files.set(n,b),close:async()=>{},abort:async()=>{}})};}
 async removeEntry(n){if(this.locked)throw new DOMException('Locked','NotAllowedError');this.files.delete(n);}
}
test('only explicit policy refusals trigger review, not quotas or clarification',()=>{
 for(const s of ["I can't generate that image because it violates our content policies.","I cannot help with this request as it violates our safety policy.","This request was blocked by our content policy.","This image generation request did not follow our content policy.","The image we created may violate our guardrails around nudity."])assert.equal(policyRefusal(s),true,s);
 for(const s of ['You reached your image generation limit. Try again later.',"I can't create this image right now. Please try again.",'Please clarify the image size.','This does not violate our content policy.','Here are the content policy guidelines.'])assert.equal(policyRefusal(s),false,s);
});
test('verified review copy and durable exclusion survive rescan and replay',async()=>{
 const cat=new Dir('Category');cat.files.set('key.png',new Blob(['original bytes']));
 const j={name:'key.png',key:'key'};await quarantineSource(cat,j,'policy refusal',{token:'original-turn'});
 assert.equal(cat.files.has('key.png'),false);const review=cat.dirs.get('Manual Review');assert.equal(await review.files.get('key.png').text(),'original bytes');assert.deepEqual([...await reviewKeys(cat)],['key']);
 await quarantineSource(cat,j,'policy refusal',{token:'original-turn'});assert.equal(await review.files.get('key.png').text(),'original bytes');
 assert.equal(isReviewFolder('Manual Review'),true);assert.equal(isReviewFolder('Category'),false);
});
test('locked source remains excluded; existing different review image is preserved',async()=>{
 const cat=new Dir('Category');cat.locked=true;cat.files.set('key.png',new Blob(['new']));const review=await cat.getDirectoryHandle('Manual Review',{create:true});review.files.set('key.png',new Blob(['old']));
 const result=await quarantineSource(cat,{name:'key.png',key:'key'},'policy',{});assert.equal(result.originalRetained,true);assert.equal(await review.files.get('key.png').text(),'old');assert.equal(await review.files.get(result.reviewName).text(),'new');assert.equal((await reviewKeys(cat)).has('key'),true);
});
test('review skips remaining sizes, preserves saved outputs and cannot auto-retry',()=>{
 let state={jobs:[{id:'saved',category:'C',key:'a',status:'saved'},{id:'one',category:'C',key:'a',status:'waiting'},{id:'two',category:'C',key:'a',status:'queued'},{id:'next',category:'C',key:'b',status:'queued'}],pending:{jobId:'one',token:'t'}};
 state=skipCurrent(state,{scope:'image',reason:'Policy refusal'});for(const j of state.jobs)if(j.status==='skipped')j.manualReview=true;
 assert.equal(state.jobs[0].status,'saved');assert.equal(nextJob(state.jobs).id,'next');assert.throws(()=>retrySkipped(state),/no skipped/i);
});
test('manifest write failure never removes the original source',async()=>{
 const cat=new Dir('Category');cat.files.set('key.png',new Blob(['keep original']));
 const review=await cat.getDirectoryHandle('Manual Review',{create:true});const get=review.getFileHandle.bind(review);
 review.getFileHandle=async(n,o)=>{const h=await get(n,o);if(n==='_manual-review.json')h.createWritable=async()=>{throw Error('Disk full');};return h;};
 await assert.rejects(()=>quarantineSource(cat,{name:'key.png',key:'key'},'policy',{}),/Disk full/);
 assert.equal(await cat.files.get('key.png').text(),'keep original');
});
test('missing review copy on replay never deletes a restored original',async()=>{
 const cat=new Dir('Category');cat.files.set('key.png',new Blob(['original']));
 await quarantineSource(cat,{name:'key.png',key:'key'},'policy',{});
 cat.dirs.get('Manual Review').files.delete('key.png');cat.files.set('key.png',new Blob(['restored']));
 await assert.rejects(()=>quarantineSource(cat,{name:'key.png',key:'key'},'policy',{}),/copy is missing/);
 assert.equal(await cat.files.get('key.png').text(),'restored');
});

test('live ChatGPT policy notice is recognized',()=>{assert.equal(policyRefusal('We?re so sorry, but the prompt may violate our content policies. If you think we got it wrong, please retry or edit your prompt.'),true);});

test('review moves verify large files without whole-file buffering',async()=>{
 const cat=new Dir('Large sources');
 class ChunkOnlyBlob extends Blob{async arrayBuffer(){throw Error('Whole-file buffering is forbidden');}}
 const source=new ChunkOnlyBlob([new Uint8Array(3*1024*1024+7)]);cat.files.set('large.png',source);
 const result=await quarantineSource(cat,{key:'large',name:'large.png'},'Oversized source',{},'Skipped Images');
 assert.equal(result.reviewName,'large.png');assert.equal(cat.files.has('large.png'),false);
 assert.equal(cat.dirs.get('Skipped Images').files.get('large.png').size,source.size);
});
