import {isSource} from './core.mjs';
import {isReviewFolder} from './policy-review.mjs';
import {queueKey,queueLock,queueSummary,overlappingFolders,chatIdentity,isAccountLimit} from './batches.mjs';
import {resolveChatTab} from './queue.mjs';
const $=id=>document.getElementById(id),channel=new BroadcastChannel('smart-banner-batches');
const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('smart-banner-gen',1);r.onupgradeneeded=()=>r.result.createObjectStore('data');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
const read=key=>new Promise((resolve,reject)=>{const r=db.transaction('data').objectStore('data').get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
const write=(key,value)=>new Promise((resolve,reject)=>{const tx=db.transaction('data','readwrite');tx.objectStore('data').put(value,key);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});
let records=[],tabs=[],held=new Set(),pumping=false,loading=null,adding=false,inspecting=null;
const views=new Map(),frames=new Map(),live=new Map(),waiting=[],starting=new Set(),requests=new Map(),owners=new Map(),rowErrors=new Map();
const startTickets=new Map();
let quotaHold=false;const seenQuotaErrors=new Set();
const text=(tag,value,className='')=>{const e=document.createElement(tag);e.textContent=value;e.className=className;return e;};
function fail(error){$('batch-error').hidden=false;$('batch-error').textContent=error.message||String(error);}
function clearError(){$('batch-error').hidden=true;}
async function registryChange(change){return navigator.locks.request('smart-banner-registry',async()=>{const list=await read('batch-registry')||[];await change(list);await write('batch-registry',list);return list;});}
let mutations=Promise.resolve();
function updateRecord(id,patch){const work=mutations.catch(()=>{}).then(async()=>{await registryChange(list=>{const record=list.find(r=>r.id===id);if(record)Object.assign(record,patch);});await refresh();});mutations=work;return work;}
const changingChats=new Set();
async function selectChat(id,tabId){
 if(changingChats.has(id))return;
 changingChats.add(id);render();
 try{
  await mutations.catch(()=>{});await refresh();
  if(isBusy(id)||waiting.includes(id))throw Error('Pause this folder before changing its chat.');
  if(!tabId){await updateRecord(id,{tabId:null});return;}
  const tab=tabs.find(t=>t.id===tabId);if(!tab)throw Error('This ChatGPT tab was closed. Refresh the tab list.');
  const state=await read(queueKey(id,'state'))||{jobs:[]};
  const different=state.pending&&(state.pending.path?new URL(tab.url).pathname!==state.pending.path:state.tabId!==tabId);
  if(different&&!confirm('This folder has an unfinished image in another chat. Switching will keep completed files, save the unfinished source in Skipped Images, and skip its remaining sizes to prevent a duplicate submission. Switch to the selected chat?')){await refresh();return;}
  await ensureWorker(id);
  const result=await send(id,'change-chat',{tabId,confirmedSkip:!!different,expectedToken:state.pending?.token||null});
  if(!result.ok)throw Error(result.error);
  rowErrors.delete(id);clearError();
  await updateRecord(id,{tabId});
 }finally{changingChats.delete(id);await refresh();const row=views.get(id),record=records.find(r=>r.id===id);if(row)row.select.value=String(record?.actualTabId||'');}
}
function isBusy(id){return held.has(queueLock(id))||starting.has(id)||live.get(id)?.busy===true;}
function visibleRecords(){return records.filter(r=>!r.hidden);}
async function addFolders(children){
 if(adding)return;const root=await showDirectoryPicker({mode:'readwrite',id:'smart-banner-batches'});
 if(isReviewFolder(root.name))throw Error('Skipped Images and Manual Review are excluded from automation. Choose the original category folder.');
 adding=true;$('batch-add').disabled=true;$('batch-add-children').disabled=true;clearError();
 try{
  const folders=[];
  if(children){for await(const[name,handle]of root.entries()){
    if(handle.kind!=='directory'||isReviewFolder(name)||/^(bin|1920\s*[×x]\s*1080 px|400\s*[×x]\s*711 px)$/i.test(name))continue;
    for await(const[fileName,file]of handle.entries()){if(file.kind==='file'&&isSource(fileName)){folders.push(handle);break;}}
  }}else folders.push(root);
  if(!folders.length)throw Error('No image folders found. Choose a category containing JPG, PNG, WebP or AVIF sources.');
  folders.sort((a,b)=>a.name.localeCompare(b.name));
  let added=0,kept=0;
  await registryChange(async list=>{
    const legacy=await read('root');if(legacy&&!list.some(r=>r.id==='default'))list.unshift({id:'default',label:legacy.name,selected:true,createdAt:Date.now()});
    for(const folder of folders){
      let same=null;
      for(const record of list){const other=await read(queueKey(record.id,'root'));if(other&&await folder.isSameEntry(other)){same=record;break;}
      }
      if(same){same.hidden=false;same.selected=true;kept++;continue;}
      const id=crypto.randomUUID();
      await write(queueKey(id,'root'),folder);
      await write(queueKey(id,'state'),{jobs:[],pending:null,tabId:null,status:'idle',message:'Assign a ChatGPT conversation, then start this folder.'});
      list.push({id,label:folder.name,selected:true,createdAt:Date.now()});added++;
    }
  });
  $('batch-add-status').textContent=`${added} folders added; ${kept} existing queues kept. No source images or completed outputs changed.`;await refresh();
 }finally{adding=false;$('batch-add').disabled=false;$('batch-add-children').disabled=false;}
}
function refresh(){
 if(loading)return loading;
 loading=(async()=>{
 try{
  records=await read('batch-registry')||[];
  const legacy=await read('root');
  if(legacy&&!records.some(r=>r.id==='default'))records=await registryChange(list=>{if(!list.some(r=>r.id==='default'))list.unshift({id:'default',label:legacy.name,selected:true,createdAt:Date.now()});});
  tabs=(await chrome.tabs.query({})).filter(t=>/^https:\/\/(chatgpt\.com|chat\.openai\.com)\//.test(t.url||''));
  held=new Set((await navigator.locks.query()).held.map(lock=>lock.name));
  for(const record of visibleRecords()){
    const actualRoot=await read(queueKey(record.id,'root'));
    if(actualRoot)record.label=actualRoot.name;
    let snapshot=live.get(record.id);
    if(!held.has('smart-banner-workspace:'+record.id)){live.delete(record.id);snapshot=null;}
    // A live controller already broadcasts its summary. Avoid cloning every
    // full queue from IndexedDB on every two-second studio heartbeat.
    const state=snapshot?null:await read(queueKey(record.id,'state'))||{jobs:[],status:'idle'};
    const summary=snapshot||queueSummary(record.id,state,record.label,{owner:false,busy:held.has(queueLock(record.id))});
    if(summary.status==='running'&&!summary.busy&&!starting.has(record.id)){summary.status='paused';summary.message='Workspace closed or reloaded. Resume checks the saved checkpoint.';}
    const selected=resolveChatTab(tabs,record.tabId||summary.tabId,summary.pendingPath||state?.pending?.path);
    record.actualTabId=selected?.id||null;record.summary=summary;
    channel.postMessage({type:'query',id:record.id});
  }
  render();
 }finally{loading=null;}
 })();return loading;
}
let renderedState='';
function render(){
 const signature=JSON.stringify([records,tabs,[...held],[...starting],waiting,[...rowErrors],[...changingChats]]);
 if(signature===renderedState)return;renderedState=signature;
 const visible=visibleRecords();$('batch-empty').hidden=!!visible.length;
 for(const[id,row]of views)if(!visible.some(r=>r.id===id)){row.tr.remove();views.delete(id);}
 for(const record of visible){
  let row=views.get(record.id);
  if(!row){
    const tr=document.createElement('tr');tr.dataset.queueId=record.id;
    const cells=Array.from({length:6},()=>{const td=document.createElement('td');tr.append(td);return td;});
    const selected=document.createElement('input');selected.type='checkbox';selected.setAttribute('aria-label','Include '+record.label);cells[0].append(selected);
    const name=text('strong',record.label),current=text('small','');cells[1].append(name,current);
    const select=document.createElement('select');select.setAttribute('aria-label','Chat for '+record.label);cells[2].append(select);
    const newChat=text('button','New chat','text-button');newChat.type='button';cells[2].append(newChat);
    const progress=text('strong',''),status=text('span',''),note=text('small','');cells[3].append(progress);cells[4].append(status,note);
    const open=text('button','Open controls','secondary'),pause=text('button','Pause','secondary'),hide=text('button','Hide','text-button');cells[5].append(open,pause,hide);
    selected.onchange=()=>updateRecord(record.id,{selected:selected.checked}).catch(fail);
    select.onchange=()=>selectChat(record.id,Number(select.value)||null).catch(fail);
    newChat.onclick=async()=>{try{const tab=await chrome.tabs.create({url:'https://chatgpt.com/',active:true});await selectChat(record.id,tab.id);}catch(e){fail(e);}};
    open.onclick=()=>inspect(record.id).catch(fail);
    pause.onclick=()=>pauseQueue(record.id).catch(fail);
    hide.onclick=()=>updateRecord(record.id,{hidden:true}).catch(fail);
    row={tr,name,selected,current,select,newChat,progress,status,note,open,pause,hide};views.set(record.id,row);$('batch-rows').append(tr);
  }
  const s=record.summary||{},busy=isBusy(record.id),queued=waiting.includes(record.id);
  row.name.textContent=record.label;row.selected.setAttribute('aria-label','Include '+record.label);row.select.setAttribute('aria-label','Chat for '+record.label);
  row.selected.checked=record.selected!==false;row.selected.disabled=busy||queued;
  row.current.textContent=s.current||'';row.progress.textContent=`${s.ready||0} / ${s.total||0} ready${s.skipped?' · '+s.skipped+' skipped':''}`;
  row.status.textContent=queued?'WAITING FOR SLOT':busy?(starting.has(record.id)?'PREPARING':'RUNNING'):(s.status||'idle').toUpperCase();
  row.status.className='batch-status '+(rowErrors.has(record.id)||s.error?'needs-attention':busy?'running':'');
  row.note.textContent=rowErrors.get(record.id)||s.message||'';
  const options=[['','Choose a dedicated chat'],...tabs.map(t=>[String(t.id),(t.title||'ChatGPT')+' · '+new URL(t.url).pathname])];
  const signature=JSON.stringify(options);
  if(row.select.dataset.options!==signature){row.select.replaceChildren(...options.map(([value,label])=>new Option(label,value)));row.select.dataset.options=signature;}
  if(document.activeElement!==row.select)row.select.value=String(record.actualTabId||'');
  row.select.disabled=busy||queued||changingChats.has(record.id);row.newChat.disabled=busy||queued||changingChats.has(record.id);row.hide.disabled=busy||queued;row.pause.disabled=!busy&&!queued;
 }
 const running=visible.filter(r=>isBusy(r.id)).length;
 $('batch-summary').textContent=`${visible.length} folders · ${running} active · ${waiting.length} waiting · ${visible.reduce((n,r)=>n+(r.summary?.ready||0),0)} formats ready`;
 $('batch-pause').disabled=running===0&&waiting.length===0;
 $('batch-start').disabled=changingChats.size>0;
}
function send(id,command,config){
 const requestId=crypto.randomUUID();
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{requests.delete(requestId);reject(Error('The folder worker did not respond. Open its controls and check folder access.'));},120000);
  requests.set(requestId,{resolve,reject,timer});channel.postMessage({type:'command',id,command,config,requestId});
 });
}
async function ensureWorker(id){
 if(!owners.has(id))owners.set(id,new Set());
 const ping=()=>new Promise(resolve=>{const timer=setTimeout(()=>{owners.get(id).delete(done);resolve(false);},500);const done=()=>{clearTimeout(timer);owners.get(id).delete(done);resolve(true);};owners.get(id).add(done);channel.postMessage({type:'query',id});});
 if(await ping())return;
 if(!frames.has(id)){
  const frame=document.createElement('iframe');frame.src='workspace.html?queue='+encodeURIComponent(id)+'&embedded=1';frame.title='Controls for '+(records.find(r=>r.id===id)?.label||'folder');frame.hidden=true;
  frame.addEventListener('load',()=>frame.contentDocument.addEventListener('keydown',trapInspector));
  $('batch-workers').append(frame);frames.set(id,frame);
 }
 const deadline=Date.now()+15000;
 while(Date.now()<deadline){if(await ping())return;await new Promise(resolve=>setTimeout(resolve,100));}
 throw Error('Could not open the folder worker. Reload this studio and try again.');
}
async function pump(){
 if(pumping||quotaHold)return;pumping=true;
 try{
  while(waiting.length){
    held=new Set((await navigator.locks.query()).held.map(lock=>lock.name));
    const count=new Set([...starting,...visibleRecords().filter(r=>held.has(queueLock(r.id))||live.get(r.id)?.busy).map(r=>r.id)]).size;
    if(count>=Number($('batch-concurrency').value))break;
    const id=waiting.shift(),record=records.find(r=>r.id===id);if(!record)continue;
    const ticket=Symbol(id);startTickets.set(id,ticket);
    starting.add(id);rowErrors.delete(id);render();
    // Launch each independent worker without waiting for another folder's scan.
    (async()=>{
      try{
        await ensureWorker(id);
        if(startTickets.get(id)!==ticket)return;
        const reply=await send(id,'start',{tabId:record.actualTabId,formats:[$('batch-landscape').checked?1920:null,$('batch-portrait').checked?400:null].filter(Boolean),direction:$('batch-direction').value});
        if(!reply.ok)throw Error(reply.error);
      }catch(error){if(startTickets.get(id)===ticket)rowErrors.set(id,error.message);}
      finally{if(startTickets.get(id)===ticket){startTickets.delete(id);starting.delete(id);}await refresh();pump().catch(fail);}
    })();
  }
 }finally{pumping=false;render();}
}
async function startPrepared(){
 quotaHold=false;clearError();await mutations.catch(()=>{});await refresh();
 if(!$('batch-landscape').checked&&!$('batch-portrait').checked)throw Error('Choose at least one format.');
 const chosen=visibleRecords().filter(r=>r.selected!==false&&!isBusy(r.id)&&!waiting.includes(r.id)&&!(r.summary?.total>0&&!r.summary.current&&r.summary.ready+r.summary.skipped>=r.summary.total));
 if(!chosen.length)throw Error('Select at least one idle folder queue.');
 const identities=new Set();
 const candidates=[...visibleRecords().filter(r=>isBusy(r.id)),...chosen],roots=[];
 for(const record of candidates){
  const tab=tabs.find(t=>t.id===record.actualTabId);if(!tab)throw Error('Choose a ChatGPT conversation for '+record.label+'.');
  const identity=chatIdentity(tab);if(identities.has(identity))throw Error('Each running folder needs a different ChatGPT conversation. Duplicate assignment: '+record.label);identities.add(identity);
  const root=await read(queueKey(record.id,'root'));
  for(const other of roots)if(await overlappingFolders(root,other.root))throw Error(`${record.label} overlaps ${other.label}. Select separate folders, or pause and deselect the parent queue.`);
  roots.push({root,label:record.label});
 }
 for(const record of chosen)waiting.push(record.id);
 await pump();
}
async function pauseQueue(id){
 startTickets.delete(id);
 const index=waiting.indexOf(id);if(index>=0)waiting.splice(index,1);
 if(held.has(queueLock(id))||starting.has(id)){await ensureWorker(id);const result=await send(id,'pause');if(!result.ok)throw Error(result.error);}
 starting.delete(id);await refresh();
}
let previousFocus;
async function inspect(id){
 await ensureWorker(id);const frame=frames.get(id);
 if(!frame){
   // An already-open single-folder workspace owns this queue. Focus it instead
   // of creating a second controller or moving a live iframe in the DOM.
   const url=chrome.runtime.getURL('workspace.html')+(id==='default'?'':'?queue='+id);
   const tab=(await chrome.tabs.query({})).find(t=>t.url===url);
   if(tab){await chrome.tabs.update(tab.id,{active:true});await chrome.windows.update(tab.windowId,{focused:true});return;}
   throw Error('This queue is controlled in another studio. Open its existing controls there.');
 }
 previousFocus=document.activeElement;inspecting=id;$('batch-main').inert=true;document.querySelector('header').inert=true;$('batch-inspector-title').textContent=records.find(r=>r.id===id)?.label||'Folder controls';$('batch-inspector').hidden=false;
 for(const[key,worker]of frames)worker.hidden=key!==id;$('batch-inspector-close').focus();
}
function closeInspector(){for(const frame of frames.values())frame.hidden=true;$('batch-inspector').hidden=true;$('batch-main').inert=false;document.querySelector('header').inert=false;inspecting=null;previousFocus?.focus();}
function trapInspector(event){
 if(!inspecting)return;
 if(event.key==='Escape'){event.preventDefault();closeInspector();return;}
 if(event.key!=='Tab')return;
 const frame=frames.get(inspecting),doc=frame?.contentDocument;if(!doc)return;
 const controls=[$('batch-inspector-close'),...doc.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],summary')].filter(e=>e.getClientRects().length);
 const current=document.activeElement===frame?doc.activeElement:document.activeElement;
 if(event.shiftKey&&current===controls[0]){event.preventDefault();controls.at(-1)?.focus();}
 else if(!event.shiftKey&&current===controls.at(-1)){event.preventDefault();controls[0]?.focus();}
}
$('batch-inspector-close').onclick=closeInspector;
window.addEventListener('message',event=>{if(event.origin===location.origin&&event.source===frames.get(inspecting)?.contentWindow&&event.data?.type==='banner-close-controls')closeInspector();});
document.addEventListener('keydown',trapInspector);
channel.onmessage=event=>{
 const m=event.data;
 if(m.type==='snapshot'&&m.owner){live.set(m.id,m);for(const done of [...(owners.get(m.id)||[])])done();
  const errorKey=[m.id,m.runId,m.error].join(':');
  if(m.error&&isAccountLimit(m.error)&&!seenQuotaErrors.has(errorKey)){
    seenQuotaErrors.add(errorKey);quotaHold=true;waiting.length=0;
    fail(Error('ChatGPT reported an account limit. Waiting folders will not start. Existing generations may finish. Use Start assigned folders when the limit has cleared.'));
  }
  if(!m.busy&&!starting.has(m.id)&&['complete','paused','idle','ready'].includes(m.status))pump().catch(fail);
  const record=records.find(r=>r.id===m.id);if(record){record.summary=m;render();}
 }else if(m.type==='reply'&&requests.has(m.requestId)){const request=requests.get(m.requestId);clearTimeout(request.timer);requests.delete(m.requestId);request.resolve(m);}
};
$('batch-add').onclick=()=>addFolders(false).catch(fail);
$('batch-add-children').onclick=()=>addFolders(true).catch(fail);
$('batch-start').onclick=()=>startPrepared().catch(fail);
$('batch-pause').onclick=async()=>{waiting.length=0;await Promise.allSettled(visibleRecords().filter(r=>isBusy(r.id)).map(r=>pauseQueue(r.id)));await refresh();};
$('batch-refresh').onclick=()=>refresh().catch(fail);
$('batch-concurrency').onchange=()=>pump().catch(fail);
await refresh();setInterval(()=>{refresh().catch(fail);pump().catch(fail);},2000);
