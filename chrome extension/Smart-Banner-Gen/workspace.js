import {SIZES,sizeFolder,stem,isSource,promptFor,correctionPrompt,MAX_CORRECTIONS} from './core.mjs';
import {nextJob,completionMessage,skipCurrent,retrySkipped,resolveChatTab} from './queue.mjs';
import {queueKey,queueLock,validQueueId,queueSummary,RunCoordinator} from './batches.mjs';
import {generationFailure,policyRefusal,isReviewFolder,reviewKeys,quarantineSource} from './policy-review.mjs';
const $=id=>document.getElementById(id);
const queueId=new URL(location.href).searchParams.get('queue')||'default';
if(!validQueueId(queueId))throw Error('Invalid folder queue.');
const channel=new BroadcastChannel('smart-banner-batches'),workerId=crypto.randomUUID(),actions=new Map();
let controller=false,releaseOwnership=()=>{};
const ownership=new Promise(resolve=>navigator.locks.request('smart-banner-workspace:'+queueId,{ifAvailable:true},async lock=>{
  controller=!!lock;resolve();if(lock)await new Promise(release=>{releaseOwnership=release;window.addEventListener('pagehide',release,{once:true});});
}));
let root=null,active=false,busy=false,looping=false,state={jobs:[],pending:null,tabId:null,status:'idle',message:'Choose an image folder to begin.'};
const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('smart-banner-gen',1);r.onupgradeneeded=()=>r.result.createObjectStore('data');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
function rawStore(key,value){return new Promise((resolve,reject)=>{const tx=db.transaction('data','readwrite');tx.objectStore('data').put(value,key);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});}
function rawRead(key){return new Promise((resolve,reject)=>{const r=db.transaction('data').objectStore('data').get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
const store=(key,value)=>rawStore(queueKey(queueId,key),value),read=key=>rawRead(queueKey(queueId,key));
const coordinator=new RunCoordinator({locks:navigator.locks,read:rawRead,write:rawStore,listTabs:()=>chrome.tabs.query({})});
function snapshot(){return queueSummary(queueId,state,root?.name,{owner:controller,busy:active||busy||looping});}
let publishedSnapshot='';
function publish(force=true){if(controller){const value=snapshot(),signature=JSON.stringify(value);if(force||signature!==publishedSnapshot){channel.postMessage({type:'snapshot',workerId,...value});publishedSnapshot=signature;}}}
let savedState='',queueOrder='';const queueRows=new Map();
async function persist(){
  const serialized=JSON.stringify(state);
  if(serialized!==savedState){await store('state',state);savedState=serialized;}
  render();
}
function render(){
  const done=state.jobs.filter(j=>['saved','existing'].includes(j.status)).length;
  const skipped=state.jobs.filter(j=>j.status==='skipped').length;
  $('progress').max=state.jobs.length||1;$('progress').value=done+skipped;
  $('status').textContent=`${state.status.toUpperCase()} · ${done+skipped} / ${state.jobs.length} processed · ${done} ready${skipped?' · '+skipped+' skipped':''}`;
  $('detail').textContent=state.message||'';
  $('folderName').textContent=root?.name||'No folder selected';
  for(const id of ['folder','scan','landscape','portrait','direction','tab','limit']) $(id).disabled=!controller||active||busy||looping;
  $('start').disabled=!controller||active||busy||looping||!state.jobs.length;
  $('retry').disabled=!controller||active||busy||looping||!state.pending;
  $('pause').disabled=!active;
  $('expand').disabled=!controller||busy||!root;
  const current=nextJob(state.jobs);
  $('skipCurrent').textContent=current?`${current.category||root?.name||''} / ${current.name} · ${sizeFolder(current)}`:'No unfinished images.';
  $('skip').disabled=!controller||active||busy||looping||!current;
  $('skipScope').disabled=active||busy||looping||!current;
  $('skipReason').disabled=active||busy||looping||!current;
  const retryable=state.jobs.filter(j=>j.status==='skipped'&&!j.manualReview).length;
  $('retrySkipped').disabled=!controller||active||busy||looping||!!state.pending||!retryable;
  $('retrySkipped').textContent=`Retry skipped${retryable?' ('+retryable+')':''}`;
  const shown=state.jobs.slice(0,250),order=JSON.stringify([root?.name,state.jobs.length,...shown.map(j=>j.id)]);
  for(const j of shown){
    let row=queueRows.get(j.id);
    if(!row){const div=document.createElement('div');div.className='job';const label=document.createElement('b'),detail=document.createTextNode('');div.append(label,detail);row={div,label,detail};queueRows.set(j.id,row);}
    if(row.label.textContent!==j.status)row.label.textContent=j.status;
    const detail=`${j.category||root?.name||''} / ${j.name} → ${sizeFolder(j)}${j.note?' · '+j.note:''}`;
    if(row.detail.data!==detail)row.detail.data=detail;
  }
  if(order!==queueOrder){
    const ids=new Set(shown.map(j=>j.id));for(const id of queueRows.keys())if(!ids.has(id))queueRows.delete(id);
    $('queue').replaceChildren(...shown.map(j=>queueRows.get(j.id).div));
    if(state.jobs.length>250){const p=document.createElement('p');p.textContent=`Showing first 250 of ${state.jobs.length} formats. Save history for the complete list.`;$('queue').append(p);}
    queueOrder=order;
  }
  if(!controller){$('detail').textContent='This queue is controlled in another workspace or the multi-folder studio. Open its controls there.';$('report').disabled=true;}
  publish(false);
}
function showError(e){$('error').hidden=false;$('error').textContent=e.message||String(e);}
function clearError(){$('error').hidden=true;}
async function desktopMessage(message){
  let timer;
  try{return await Promise.race([chrome.runtime.sendMessage(message),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Desktop alert service did not respond.')),5000);})]);}
  finally{clearTimeout(timer);}
}
async function power(on){const tab=await chrome.tabs.getCurrent?.();return chrome.runtime.sendMessage({type:'POWER',on,queueId,workspaceTabId:tab?.id});}
async function announce(kind,detail=''){
  const job=nextJob(state.jobs),ready=state.jobs.filter(j=>['saved','existing'].includes(j.status)).length,skipped=state.jobs.filter(j=>j.status==='skipped').length;
  try{
    const tab=await chrome.tabs.getCurrent?.();
    const result=await desktopMessage({type:'BANNER_NOTIFY',kind,detail,queueId,folder:root?.name||'',
      job:job?`${job.category||root?.name||''} / ${job.name} (${job.w} x ${job.h})`:'',
      ready,skipped,total:state.jobs.length,workspaceTabId:tab?.id,
      eventKey:[kind,state.runId||'setup',state.pending?.token||job?.id||'finished',detail].join(':')});
    if(!result?.ok)throw Error(result?.error||'Desktop alert could not be shown.');
    if(result.shown)$('alertStatus').textContent=kind==='test'?'Test alert sent. Click it to return here.':'Desktop alert sent. Click it to return here.';
  }catch(error){$('alertStatus').textContent=error.message;$('alertStatus').classList.add('alert-warning');}
}
async function refreshDesktopAlerts(){
  try{
    const result=await desktopMessage({type:'BANNER_ALERT_STATUS'});
    if(!result?.ok)throw Error(result?.error||'Desktop alerts are unavailable. Reload the extension.');
    $('desktopAlerts').checked=result.enabled!==false;
    $('alertStatus').textContent=result.enabled===false?'Desktop alerts are off.':result.permission==='granted'?'Desktop alerts on. Click an alert to return here. Windows must allow Chrome notification banners; Do not disturb can hide them.':'Allow Smart Banner Gen notifications in Chrome/Windows settings, then test the alert.';
    $('alertStatus').classList.toggle('alert-warning',result.permission!==undefined&&result.permission!=='granted');
  }catch(error){$('alertStatus').textContent=error.message;$('alertStatus').classList.add('alert-warning');}
}
async function pauseWithError(error){
  active=false;state.status='paused';state.lastError=error.message||String(error);
  state.message='Paused safely. The current job is retained.';showError(error);
  try{await persist();}catch(saveError){showError(Error(state.lastError+' Queue checkpoint could not be saved: '+saveError.message));}
  await announce('error',state.lastError);
}
async function folderAccess(){if(!root) throw Error('Choose your image folder first.');if(isReviewFolder(root.name))throw Error('Skipped Images and Manual Review are excluded from automation. Choose the original category folder.');if(await root.queryPermission({mode:'readwrite'})!=='granted'&&await root.requestPermission({mode:'readwrite'})!=='granted')throw Error('Folder write permission is needed to save outputs.');}
async function categoryHandle(j){return j.category?root.getDirectoryHandle(j.category):root;}
async function sourceFile(j){return (await (await categoryHandle(j)).getFileHandle(j.name)).getFile();}
async function maybeFile(dir,name){try{return await(await dir.getFileHandle(name)).getFile();}catch(e){if(e.name==='NotFoundError')return null;throw e;}}
const dimensionCache=new WeakMap();
async function dimensions(blob){const cached=dimensionCache.get(blob);if(cached)return cached;const bitmap=await createImageBitmap(blob);const dims={w:bitmap.width,h:bitmap.height};bitmap.close();dimensionCache.set(blob,dims);return dims;}
async function outputExists(j,index=null){
  // Scan/expand enumerates each output directory once. Live save checks always
  // use fresh handles so a valid externally-created output stays untouched.
  const key=JSON.stringify([j.category,sizeFolder(j)]);
  let entries=index?.get(key);
  if(!index?.has(key)){
    const cat=await categoryHandle(j);let dir;
    try{dir=await cat.getDirectoryHandle(sizeFolder(j));}catch(e){if(e.name!=='NotFoundError')throw e;index?.set(key,null);return false;}
    // Most generated outputs have this exact name. Avoid listing every file on
    // the shared drive just to check one PNG during a live job or Resume.
    if(!index){
      const exact=await maybeFile(dir,j.key+'.png');
      if(exact){try{const d=await dimensions(exact);if(d.w===j.w&&d.h===j.h)return true;}catch{}}
    }
    entries=new Map();
    for await(const [name,handle] of dir.entries())if(handle.kind==='file'&&isSource(name)){
      const key=stem(name).toLowerCase();if(!entries.has(key))entries.set(key,[]);entries.get(key).push(handle);
    }
    index?.set(key,entries);
  }
  for(const handle of entries?.get(j.key.toLowerCase())||[]){
    try{const d=await dimensions(await handle.getFile());if(d.w===j.w&&d.h===j.h)return true;}catch{}
  }return false;
}
async function write(dir,name,blob){const handle=await dir.getFileHandle(name,{create:true});const stream=await handle.createWritable();try{await stream.write(blob);await stream.close();}catch(e){await stream.abort().catch(()=>{});throw e;}}
async function archive(cat,name,blob){
  const bin=await cat.getDirectoryHandle('bin',{create:true});const suffix=`${Date.now()}_${crypto.randomUUID().slice(0,8)}`;
  const dot=name.lastIndexOf('.');
  await write(bin,dot>=0?`${name.slice(0,dot)}_${suffix}${name.slice(dot)}`:`${name}_${suffix}`,blob);
}
async function saveOutput(j,blob){
  if(await outputExists(j))return {status:'existing',note:'Valid output already exists; kept unchanged'};
  const d=await dimensions(blob);
  if(d.w!==j.w||d.h!==j.h)throw Error(`Refusing wrong-size output: ${d.w} x ${d.h}; expected ${j.w} x ${j.h}.`);
  // Reuse the dimensions already decoded for this immutable Blob. Native PNGs
  // remain byte-for-byte intact; only other formats require a canvas conversion.
  const signature=new Uint8Array(await blob.slice(0,8).arrayBuffer());let png;
  if(signature.length===8&&[137,80,78,71,13,10,26,10].every((b,i)=>signature[i]===b))png=blob;
  else{
    const bitmap=await createImageBitmap(blob);
    try{
      const canvas=document.createElement('canvas');canvas.width=j.w;canvas.height=j.h;
      const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);
      png=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('PNG encoding failed.')),'image/png'));
    }finally{bitmap.close();}
  }
  const cat=await categoryHandle(j),dir=await cat.getDirectoryHandle(sizeFolder(j),{create:true}),name=j.key+'.png',existing=await maybeFile(dir,name);
  if(existing)await archive(cat,`${j.key}_${j.w}x${j.h}_previous.png`,existing);
  await write(dir,name,png);
  const verified=await dimensions(await(await dir.getFileHandle(name)).getFile());
  if(verified.w!==j.w||verified.h!==j.h)throw Error('Saved dimensions did not pass verification.');
  return {status:'saved',note:'ChatGPT/source exact dimensions verified; no local resizing'};
}
async function tabs(){const selected=state.tabId||Number($('tab').value);const options=(await chrome.tabs.query({})).filter(t=>/^https:\/\/(chatgpt\.com|chat\.openai\.com)\//.test(t.url||''));$('tab').replaceChildren(new Option('Choose a dedicated ChatGPT conversation',''),...options.map(t=>new Option(t.title||t.url,t.id)));const recovered=resolveChatTab(options,selected,state.pending?.path);if(recovered){$('tab').value=recovered.id;state.tabId=recovered.id;}}
async function rpc(type,payload={}){if(type==='BANNER_RUN')await coordinator.check(queueId);let r;try{r=await chrome.tabs.sendMessage(state.tabId,{type,...payload});}catch{throw Error('Cannot reach the selected ChatGPT tab. Reload it after installing the extension, then choose it again.');}if(!r?.ok)throw Error(r?.error||'ChatGPT did not respond.');return r;}
async function dataUrl(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});}
async function fetchCandidate(url){
  try{const r=await rpc('BANNER_ASSET',{url});return await(await fetch(r.dataUrl)).blob();}
  catch(error){
    const parsed=new URL(url);
    if(parsed.protocol!=='https:'||!/^(?:chatgpt\.com|chat\.openai\.com|(?:[a-z0-9-]+\.)*(?:oaiusercontent|oaistatic)\.com)$/.test(parsed.hostname))throw error;
    const r=await fetch(url,{signal:AbortSignal.timeout(45000)});if(!r.ok)throw error;
    const blob=await r.blob();if(blob.size>30*1024*1024)throw Error('Output exceeds 30 MB.');return blob;
  }
}
async function skipGeneration(j,reason){
 if(!active)return;
 const review=await quarantineSource(await categoryHandle(j),j,reason,{...state.pending},'Skipped Images');
 const proposal=skipCurrent(state,{scope:'image',reason});
 for(const job of proposal.jobs)if(job.status==='skipped'&&(job.category||'').toLowerCase()===(j.category||'').toLowerCase()&&job.key.toLowerCase()===j.key.toLowerCase()){
  job.manualReview=true;job.reviewFile=review.reviewName;job.note='Automatically skipped; source saved in Skipped Images for later review.';
 }
 const remaining=nextJob(proposal.jobs);
 state={...proposal,status:remaining?(active?'running':'paused'):'complete',message:`${j.name} saved in Skipped Images: ${reason}. ${remaining?(active?'Continuing automatically.':'Queue paused.'):'Queue finished.'}`};
 if(!remaining)active=false;
 await persist();
}
async function step(){
  const j=nextJob(state.jobs);
  if(!j){state.status='complete';state.message=completionMessage(state.jobs);active=false;return;}
  // Reconcile disk once per job/run, never once per ChatGPT poll. Resume still
  // discovers externally saved files, and saveOutput checks again before writing.
  if(!checkedOutputs.has(j.id)){
    const exists=await outputExists(j);checkedOutputs.add(j.id);
    if(exists){j.status='existing';state.pending=null;return;}
  }
  if(!state.pending){
    const source=await sourceFile(j);
    if(source.size>20*1024*1024){await skipGeneration(j,'Source image exceeds the 20 MB upload limit.');return;}
    let d;
    try{d=await dimensions(source);}catch(error){
      if(['InvalidStateError','EncodingError'].includes(error.name)){await skipGeneration(j,'Source image could not be decoded; review the original file.');return;}
      throw error;
    }
    if(!active)return;
    if(d.w===j.w&&d.h===j.h){Object.assign(j,await saveOutput(j,source));j.note='Source already matches exact dimensions; copied as PNG';return;}
    const token=crypto.randomUUID();j.token=token;j.status='waiting';
    state.pending={token,jobId:j.id,started:Date.now(),lastSignature:'',stableSince:0};
    state.message=`Uploading ${j.name} for ${sizeFolder(j)}. Waiting for a verified attachment.`;
    await persist(); // Save before any upload or send: uncertain submissions are never repeated.
    const upload=await dataUrl(source);
    if(!active)return;
    const result=await rpc('BANNER_RUN',{token,name:j.name,dataUrl:upload,prompt:promptFor(j,state.direction)});
    state.pending.path=result.path;state.message=`Waiting for ${j.name} · ${sizeFolder(j)}. You may use other tabs.`;return;
  }
  const p=state.pending;
  if(p.jobId!==j.id)throw Error('Queue checkpoint does not match the current job. Save history and rescan.');
  if(p.followup&&p.needsSend){
    if(!active)return;
    p.needsSend=false;await persist();
    if(!active){p.needsSend=true;return;}
    await rpc('BANNER_RUN',{token:p.token,followup:true,parentToken:p.parentToken,path:p.path,prompt:p.prompt});
    state.message=`Asked ChatGPT for an exact-size downloadable file (${p.corrections}/${MAX_CORRECTIONS}). Waiting for ${sizeFolder(j)}.`;
    return;
  }
  const r=await rpc('BANNER_POLL',p);
  if(!r.found){
    if(!p.followup&&!p.resumedDraft){
      const check=await rpc('BANNER_CHECK');
      if(check.draftToken===p.token&&!check.working&&active){p.resumedDraft=true;await persist();if(!active){p.resumedDraft=false;return;}await rpc('BANNER_RUN',{token:p.token,name:j.name,resumePrepared:true,dataUrl:await dataUrl(await sourceFile(j)),prompt:promptFor({...j,token:p.token},state.direction)});return;}
    }
    if(Date.now()-p.started>150000)throw Error('Submission could not be verified. Inspect ChatGPT. If nothing was sent, clear its draft and choose Retry an unsent job.');return;
  }
  p.path=r.path;
  if(Date.now()-p.started>25*60*1000)throw Error('This job has waited 25 minutes. Check ChatGPT for limits or an incomplete generation; Resume will check the same job.');
  if(!r.idle){p.stableSince=0;return;}
  const signature=JSON.stringify([r.urls,r.text||'']);
  if(p.lastSignature!==signature){p.lastSignature=signature;p.stableSince=Date.now();return;}
  if(!p.stableSince)p.stableSince=Date.now();
  if(Date.now()-p.stableSince<12000)return;
  if(!r.urls.length){
    if(policyRefusal(r.text)){
      if(!active)return;
      await skipGeneration(j,'ChatGPT policy refusal: '+r.text.slice(-1000));return;
    }
    if(generationFailure(r.text)){await skipGeneration(j,generationFailure(r.text)+': '+r.text.slice(-700));return;}
    if(/(?:limit|try again later|unable to|cannot|can't|could not|please (?:clarify|confirm|provide)|what (?:text|size|style)|which (?:text|size|style))/i.test(r.text))throw Error('ChatGPT needs attention. '+r.text.slice(-700));
    await requestCorrection(j,p,r,'');return;
  }
  let chosen=null,largest=null,lastError='';
  for(const url of r.urls){
    try{const blob=await fetchCandidate(url),d=await dimensions(blob);if(d.w===j.w&&d.h===j.h){chosen=blob;break;}if(!largest||d.w*d.h>largest.area)largest={blob,area:d.w*d.h};}catch(e){lastError=e.message;}
  }
  if(!chosen){
    if(!largest){await requestCorrection(j,p,r,'');return;}
    const d=await dimensions(largest.blob);
    const cat=await categoryHandle(j),ext=({'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/avif':'avif'})[largest.blob.type]||'img';
    if(!p.archived){await archive(cat,`${j.key}_${j.w}x${j.h}_rejected.${ext}`,largest.blob);p.archived=true;await persist();}
    await requestCorrection(j,p,r,`${d.w} × ${d.h}`);return;
  }
  Object.assign(j,await saveOutput(j,chosen));state.pending=null;state.message=`Saved ${j.key}.png · ${sizeFolder(j)} · ${j.note}`;
}
async function requestCorrection(j,p,r,observed){
  if((p.corrections||0)>=MAX_CORRECTIONS){await skipGeneration(j,`No verified ${j.w} x ${j.h} downloadable image after ${MAX_CORRECTIONS} follow-ups; rejected outputs remain in bin.`);return;}
  if(!active)return;
  const token=crypto.randomUUID();
  state.pending={token,parentToken:p.token,jobId:j.id,path:r.path,followup:true,needsSend:true,corrections:(p.corrections||0)+1,started:Date.now(),lastSignature:'',stableSince:0,prompt:correctionPrompt(j,token,observed)};
  state.message=`${observed?'Wrong dimensions: '+observed:'No downloadable image found'}. Preparing an exact-file follow-up to ChatGPT.`;
  await persist();
}
const checkedOutputs=new Set();
async function run(){
  checkedOutputs.clear();
  looping=true;render();
  try {
  await navigator.locks.request(queueLock(queueId),{ifAvailable:true},async lock=>{
    if(!lock)throw Error('This folder queue is already running in another workspace.');
    await coordinator.claim({id:queueId,root,tabId:state.tabId,path:state.pending?.path});
    await power(true);
    try{while(active){await step();await persist();if(state.status==='complete')await announce('complete');if(active)await new Promise(r=>setTimeout(r,!state.pending||state.pending.needsSend?100:5000));}}
    catch(e){await pauseWithError(e);}
    finally{active=false;try{await coordinator.release(queueId);}finally{await power(false);render();}}
  });
  } finally {looping=false;render();}
}
function action(id,fn){actions.set(id,fn);$(id).addEventListener('click',async()=>{clearError();try{if(!controller&&id!=='testAlert')throw Error('This queue is controlled in another workspace.');await fn();}catch(e){if(id==='start')await pauseWithError(e);else showError(e);}});}
async function launchQueue(){
  state.status='running';state.runId=crypto.randomUUID();state.message=state.pending?'Resuming the saved job; checking ChatGPT and existing files.':'Starting the next queued image.';delete state.lastError;active=true;
  desktopMessage({type:'BANNER_ALERT_CLEAR'}).catch(()=>{});
  try{await persist();}catch(e){await pauseWithError(e);return;}
  run().catch(pauseWithError);
}

action('testAlert',async()=>{$('testAlert').disabled=true;try{await announce('test');}finally{$('testAlert').disabled=false;}});
$('desktopAlerts').addEventListener('change',async()=>{
  const checkbox=$('desktopAlerts');checkbox.disabled=true;
  try{const result=await desktopMessage({type:'BANNER_ALERT_SETTINGS',enabled:checkbox.checked});if(!result?.ok)throw Error(result?.error||'Could not save desktop alerts.');await refreshDesktopAlerts();}
  catch(e){checkbox.checked=!checkbox.checked;$('alertStatus').textContent=e.message;}
  finally{checkbox.disabled=false;}
});
action('folder',async()=>{const picked=await showDirectoryPicker({mode:'readwrite',id:'smart-banner-images'});if(state.jobs.length&&!confirm('Selecting a folder resets this workspace queue. Existing images remain untouched. Continue?'))return;root=picked;state={jobs:[],pending:null,status:'idle',message:'Folder selected. Scan to build the queue.'};await store('root',root);await persist();});
action('refresh',tabs);
action('expand',async()=>{
  await folderAccess();if(busy)return;busy=true;render();
  try{
    const sources=[];
    async function collect(dir,category){if(isReviewFolder(dir.name))return;const excluded=await reviewKeys(dir);const keys=new Set();for await(const [name,h]of dir.entries()){
      if(h.kind!=='file'||!isSource(name))continue;
      const key=stem(name);if(excluded.has(key.toLowerCase()))continue;if(keys.has(key.toLowerCase()))throw Error(`Duplicate source key ${key}; resolve it before expanding.`);keys.add(key.toLowerCase());sources.push({name,key,category});
    }}
    await collect(root,'');
    for await(const [name,h]of root.entries())if(h.kind==='directory'&&!/^(?:bin|1920\s*[×x]\s*1080 px|400\s*[×x]\s*711 px)$/i.test(name))await collect(h,name);
    sources.sort((a,b)=>(a.category+'/'+a.name).localeCompare(b.category+'/'+b.name));
    const selected=SIZES.filter(s=>s.w===1920?$('landscape').checked:$('portrait').checked);
    if(!selected.length)throw Error('Choose at least one format.');
    const identity=j=>JSON.stringify([j.category.toLowerCase(),j.key.toLowerCase(),j.w,j.h]);
    const known=new Set(state.jobs.map(identity));const additions=[],outputIndex=new Map();
    for(const src of sources)for(const size of selected){const j={...src,...size,id:crypto.randomUUID(),status:'queued'};if(known.has(identity(j)))continue;known.add(identity(j));if(await outputExists(j,outputIndex))j.status='existing';additions.push(j);}
    // Append in place: retain the current pending job and any saves completed
    // while directory enumeration was running. Never replace the live state.
    state.jobs.push(...additions);
    if(state.status==='complete'&&additions.some(j=>j.status==='queued'))state.status='ready';
    state.message=`Whole folder: ${sources.length} sources; ${state.jobs.length} formats. Added ${additions.length}; current checkpoint preserved.`;
    $('limit').value='0';$('scanInfo').textContent=state.message;await persist();
  }finally{busy=false;render();}
});
action('scan',async()=>{
  await folderAccess();
  const resetNotes=[];
  if(state.pending)resetNotes.push('A job is pending. Rescanning forgets its checkpoint and could cause a duplicate generation.');
  if(state.jobs.some(j=>j.status==='skipped'))resetNotes.push('Rescanning clears the skipped entries and can queue those images again. Add all remaining images keeps the skip history.');
  if(resetNotes.length&&!confirm(resetNotes.join('\n')+'\nContinue only after reviewing the queue and ChatGPT.'))return;
  const sizes=SIZES.filter(s=>s.w===1920?$('landscape').checked:$('portrait').checked);if(!sizes.length)throw Error('Choose at least one output format.');
  busy=true;render();try{
    const sources=[];
    async function collect(dir,category){if(isReviewFolder(dir.name))return;const excluded=await reviewKeys(dir);const keys=new Set();for await(const [name,h]of dir.entries()){if(h.kind!=='file'||!isSource(name))continue;const key=stem(name);if(excluded.has(key.toLowerCase()))continue;if(keys.has(key.toLowerCase()))throw Error(`Two sources share video key ${key} in ${category||root.name}. Resolve the duplicate before scanning.`);keys.add(key.toLowerCase());sources.push({name,key,category});}}
    await collect(root,'');for await(const [name,h]of root.entries())if(h.kind==='directory'&&!/^(?:bin|1920\s*[×x]\s*1080 px|400\s*[×x]\s*711 px)$/i.test(name))await collect(h,name);
    sources.sort((a,b)=>(a.category+'/'+a.name).localeCompare(b.category+'/'+b.name));
    const limit=Number($('limit').value);
    if(!Number.isInteger(limit)||limit<0)throw Error('Image limit must be a whole number, 0 or greater.');
    if(limit)sources.splice(limit);
    const jobs=[],outputIndex=new Map();for(const src of sources)for(const size of sizes){const j={...src,...size,id:crypto.randomUUID(),status:'queued'};if(await outputExists(j,outputIndex))j.status='existing';jobs.push(j);}
    state={jobs,pending:null,tabId:Number($('tab').value)||null,status:'ready',message:`${sources.length} source images; ${jobs.length} formats; ${jobs.filter(j=>j.status==='existing').length} existing valid outputs.`,direction:$('direction').value};
    $('scanInfo').textContent=state.message;await persist();
  }finally{busy=false;render();}
});
action('start',async()=>{
  await folderAccess();state.tabId=Number($('tab').value);if(!state.tabId)throw Error('Choose the dedicated ChatGPT tab.');
  const check=await rpc('BANNER_CHECK');if(check.loadError&&!state.pending)throw Error(check.loadError);if(!check.ready)throw Error(check.loadError||'Open and sign into ChatGPT first.');
  if(!state.pending&&(!check.clean||!check.idle))throw Error('Use an idle conversation with no unsent draft or attachment.');
  if(check.version!=='1.4.7')throw Error('Reload this ChatGPT tab to activate Smart Banner Gen 1.4.7 before starting.');
  state.direction=$('direction').value;
  if(state.pending){state.pending.started=Date.now();if(check.draftToken===state.pending.token)state.pending.resumedDraft=false;}
  await launchQueue();
});
action('pause',async()=>{active=false;state.status='paused';state.message='Pause requested. An in-progress file save may finish; generated responses stay available for Resume.';await rpc('BANNER_CANCEL').catch(()=>{});await persist();});

action('skip',async()=>{
  if(active||busy||looping)throw Error('Pause first and wait for the current local step to finish.');
  busy=true;render();let continueRun=false;
  try{
    await navigator.locks.request(queueLock(queueId),{ifAvailable:true},async lock=>{
      if(!lock)throw Error('Another Smart Banner Gen workspace is running. Pause it before skipping.');
      const proposal=skipCurrent(state,{scope:$('skipScope').value,reason:$('skipReason').value});
      // Persist the skip before dropping the live checkpoint or sending another prompt.
      await store('state',proposal);state=proposal;$('skipReason').value='';render();
      if(!nextJob(state.jobs)){await announce('complete');return;}
      try{
        await folderAccess();
        const check=await rpc('BANNER_CHECK');
        if(check.version!=='1.4.7')throw Error('Reload the ChatGPT tab to activate Smart Banner Gen 1.4.7.');
        if(!check.ready||!check.clean||!check.idle||check.working){
          state.message+=' Queue paused: wait for ChatGPT to finish, clear any unsent draft/attachment, then choose Start / Resume.';
        }else continueRun=true;
      }catch(e){state.message+=' Queue paused. '+e.message;}
      await persist();
    });
  }finally{busy=false;render();}
  if(continueRun)await launchQueue();
});

action('retrySkipped',async()=>{
  if(active||busy||looping)throw Error('Pause before retrying skipped images.');
  busy=true;render();
  try{
    await navigator.locks.request(queueLock(queueId),{ifAvailable:true},async lock=>{
      if(!lock)throw Error('Another Smart Banner Gen workspace is running. Pause it first.');
      const proposal=retrySkipped(state);await store('state',proposal);state=proposal;render();
    });
  }finally{busy=false;render();}
});
action('retry',async()=>{await folderAccess();const r=await rpc('BANNER_POLL',state.pending);if(r.found)throw Error('This job was submitted. Use Resume to retrieve it; it will not be sent again.');const check=await rpc('BANNER_CHECK');if(!check.clean||!check.idle||check.working)throw Error('First review and clear the unsent draft/attachment in ChatGPT.');if(state.pending.followup)state.pending.needsSend=true;else{const job=state.jobs.find(j=>j.id===state.pending.jobId);job.status='queued';state.pending=null;}state.message='Unsent checkpoint reset. Start when ready.';await persist();});
action('report',async()=>{await folderAccess();await write(root,`Smart_Banner_history_${Date.now()}.json`,new Blob([JSON.stringify({at:new Date().toISOString(),...state},null,2)],{type:'application/json'}));state.message='History saved in the selected folder.';render();});
await ownership;
root=await read('root')||null;state=await read('state')||state;
if(controller&&(await navigator.locks.query()).held.some(lock=>lock.name===queueLock(queueId))){controller=false;releaseOwnership();}
if(controller&&state.status==='running'){state.status='paused';state.message='Workspace reopened. Restore folder permission and Resume to check the saved checkpoint.';await store('state',state);}
$('direction').value=state.direction||'';
if(state.formats){$('landscape').checked=state.formats.includes(1920);$('portrait').checked=state.formats.includes(400);}
if(root)$('permission').textContent='Folder remembered. Chrome may ask for access again when you resume.';
await tabs();render();
if(state.status==='paused'&&state.lastError)showError(Error(state.lastError));
refreshDesktopAlerts();
const commands=new Map();let pauseGeneration=0;
channel.onmessage=async event=>{
  const m=event.data;if(!controller||m.id!==queueId)return;
  if(m.type==='query'){publish();return;}
  if(m.type!=='command'||typeof m.requestId!=='string')return;
  if(commands.has(m.requestId)){channel.postMessage(await commands.get(m.requestId));return;}
  const work=(async()=>{
    try{
      if(m.command==='start'){
        if(active||looping||busy)return {type:'reply',requestId:m.requestId,id:queueId,ok:true,...snapshot()};
        const ticket=pauseGeneration;
        const config=m.config||{};
        if(config.tabId){
          const options=await chrome.tabs.query({});const tab=options.find(t=>t.id===config.tabId);
          if(!tab||!/^https:\/\/(chatgpt\.com|chat\.openai\.com)\//.test(tab.url||''))throw Error('Choose an open ChatGPT conversation for this folder.');
          if(state.pending?.path&&new URL(tab.url).pathname!==state.pending.path)throw Error('The pending image must resume in its original conversation.');
          state.tabId=config.tabId;await tabs();$('tab').value=config.tabId;
        }
        if(!state.jobs.length){
          const formats=config.formats||[1920,400];$('landscape').checked=formats.includes(1920);$('portrait').checked=formats.includes(400);
          $('limit').value=String(config.limit||0);$('direction').value=String(config.direction||'');
          await actions.get('scan')();
        }
        if(ticket!==pauseGeneration){state.status='paused';state.message='Start cancelled by Pause all.';await persist();return {type:'reply',requestId:m.requestId,id:queueId,ok:true,...snapshot()};}
        await actions.get('start')();
      }else if(m.command==='change-chat'){
        if(active||looping||busy)throw Error('Pause this folder before changing its chat.');
        const config=m.config||{},tab=(await chrome.tabs.query({})).find(t=>t.id===config.tabId);
        if(!tab||!/^https:\/\/(chatgpt\.com|chat\.openai\.com)\//.test(tab.url||''))throw Error('Choose an open ChatGPT tab.');
        busy=true;render();
        try{await navigator.locks.request(queueLock(queueId),{ifAvailable:true},async lock=>{
          if(!lock)throw Error('This folder is running in another workspace. Pause it first.');
          let admitted=false;try{
          const different=state.pending&&(state.pending.path?new URL(tab.url).pathname!==state.pending.path:state.tabId!==tab.id);
          if(different){
            if(!config.confirmedSkip||state.pending.token!==config.expectedToken)throw Error('The pending job changed. Select the chat again to confirm the switch.');
            await coordinator.claim({id:queueId,root,tabId:tab.id});admitted=true;
            await folderAccess();const j=nextJob(state.jobs);
            if(!j||state.pending.jobId!==j.id)throw Error('Checkpoint mismatch; chat was not changed.');
            if(await outputExists(j)){j.status='existing';j.note='Existing exact-size output found before changing chat.';state.pending=null;}
            else{
              const reason='Switched to a different chat while the previous image was unfinished.',review=await quarantineSource(await categoryHandle(j),j,reason,{...state.pending},'Skipped Images');
              const proposal=skipCurrent(state,{scope:'image',reason});
              for(const job of proposal.jobs)if(job.status==='skipped'&&(job.category||'').toLowerCase()===(j.category||'').toLowerCase()&&job.key.toLowerCase()===j.key.toLowerCase()){job.manualReview=true;job.reviewFile=review.reviewName;}
              state=proposal;
            }
          }
          state.tabId=tab.id;delete state.lastError;
          state.status=nextJob(state.jobs)?'paused':state.jobs.length?'complete':'idle';
          state.message='Chat selection saved. '+(different?'Previous checkpoint retained in history; completed outputs kept. ':'')+'Use Start assigned folders to continue.';
          await tabs();$('tab').value=String(tab.id);clearError();await persist();
          }finally{if(admitted)await coordinator.release(queueId);}
        });}finally{busy=false;render();}
      }else if(m.command==='pause'){pauseGeneration++;await actions.get('pause')();}
      else throw Error('Unsupported queue command.');
      return {type:'reply',requestId:m.requestId,id:queueId,ok:true,...snapshot()};
    }catch(error){if(m.command==='start')await pauseWithError(error);else{showError(error);await announce('error',error.message);}return {type:'reply',requestId:m.requestId,id:queueId,ok:false,error:error.message};}
  })();
  commands.set(m.requestId,work);if(commands.size>100)commands.delete(commands.keys().next().value);
  channel.postMessage(await work);
};
if(!controller)channel.addEventListener('message',async event=>{if(event.data.type==='snapshot'&&event.data.id===queueId){state=await read('state')||state;render();}});
if(new URL(location.href).searchParams.has('embedded')){
  document.querySelector('.studio-link').hidden=true;
  document.addEventListener('keydown',event=>{if(event.key==='Escape')parent.postMessage({type:'banner-close-controls'},location.origin);});
}
publish();
