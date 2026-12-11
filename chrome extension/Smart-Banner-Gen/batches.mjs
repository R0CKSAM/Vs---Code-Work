export const DEFAULT_QUEUE='default';
export function validQueueId(value){return typeof value==='string'&&/^[a-z0-9-]{1,80}$/.test(value);}
export function queueKey(id,key){if(!validQueueId(id))throw Error('Invalid folder queue.');return id===DEFAULT_QUEUE?key:`queue:${id}:${key}`;}
export function queueLock(id){return id===DEFAULT_QUEUE?'smart-banner-generation':`smart-banner-generation:${id}`;}
export function isAccountLimit(message){if(/temporar(?:y|ily).{0,60}(?:load|loading).{0,30}(?:chat|conversation)|temporar(?:y|ily).{0,60}(?:chat|conversation).{0,30}(?:load|loading)|maximum length for this conversation/i.test(message||''))return false;return /(?:rate|usage|generation|image|upload).{0,30}limit|(?:limit|quota).{0,25}(?:reached|exceeded)|too many requests|try again later/i.test(message||'');}
export function chatIdentity(tab){
  if(!tab||!Number.isSafeInteger(tab.id))throw Error('Choose an open ChatGPT tab.');
  const url=new URL(tab.url);
  if(!['chatgpt.com','chat.openai.com'].includes(url.hostname)||url.protocol!=='https:')throw Error('Choose a ChatGPT conversation.');
  return /^\/c\/[^/]+/.test(url.pathname)?url.pathname:`new-tab:${tab.id}`;
}
export async function overlappingFolders(a,b){
  if(!a||!b)throw Error('Folder permission is unavailable. Open its controls and grant access.');
  if(a===b)return true;
  if(typeof a.isSameEntry!=='function'||typeof b.isSameEntry!=='function')throw Error('Could not verify folder isolation. Choose the folders again.');
  return await a.isSameEntry(b)||(await a.resolve(b))!==null||(await b.resolve(a))!==null;
}
export function queueSummary(id,state,folder,{owner=true,busy=false}={}){
  const jobs=state.jobs||[];
  return {id,owner,busy,folder:folder||'Choose a folder',status:state.status||'idle',runId:state.runId||'',message:state.lastError||state.message||'',error:state.lastError||'',
    ready:jobs.filter(j=>['saved','existing'].includes(j.status)).length,skipped:jobs.filter(j=>j.status==='skipped').length,
    total:jobs.length,tabId:state.tabId||null,pendingPath:state.pending?.path||null,current:jobs.find(j=>!['saved','existing','skipped'].includes(j.status))?.name||''};
}

// Origin-wide admission serializes starts, not image processing. The native
// queue lock proves liveness, so closing/reloading a worker cannot leave a lease.
export class RunCoordinator{
  constructor({locks,read,write,listTabs}){Object.assign(this,{locks,read,write,listTabs});}
  async transaction(fn){return this.locks.request('smart-banner-admission',async()=>{
    const held=new Set((await this.locks.query()).held.map(lock=>lock.name));
    const leases=(await this.read('run-leases')||[]).filter(lease=>held.has(queueLock(lease.id)));
    const result=await fn(leases,await this.listTabs());await this.write('run-leases',leases);return result;
  });}
  async claim({id,root,tabId,path}){
    return this.transaction(async(leases,tabs)=>{
      const tab=tabs.find(t=>t.id===tabId),chat=chatIdentity(tab);
      if(path&&chat!==path)throw Error('Return to this folder queue\'s original ChatGPT conversation.');
      for(const lease of leases){
        if(lease.id===id)continue;
        const otherTab=tabs.find(t=>t.id===lease.tabId);
        if(lease.tabId===tabId||(otherTab&&chatIdentity(otherTab)===chat))throw Error('Another folder queue is using this ChatGPT conversation. Choose a different chat.');
        if(await overlappingFolders(root,await this.read(queueKey(lease.id,'root'))))throw Error('Another running queue uses this folder or a parent/subfolder. Pause it first.');
      }
      const old=leases.findIndex(l=>l.id===id);if(old>=0)leases.splice(old,1);
      leases.push({id,tabId,chat});
    });
  }
  async check(id){return this.transaction(async(leases,tabs)=>{
    const own=leases.find(l=>l.id===id);if(!own)throw Error('The folder queue no longer owns its run. Pause and resume it.');
    const chat=chatIdentity(tabs.find(t=>t.id===own.tabId));
    if(own.chat.startsWith('/c/')&&own.chat!==chat)throw Error('The selected ChatGPT tab changed conversation. Return to its original chat.');
    for(const other of leases){const tab=tabs.find(t=>t.id===other.tabId);
      if(other.id!==id&&tab&&chatIdentity(tab)===chat)throw Error('Two queues now point at the same conversation. Pause and choose separate chats.');}
    own.chat=chat;
  });}
  async release(id){return this.transaction(leases=>{const index=leases.findIndex(l=>l.id===id);if(index>=0)leases.splice(index,1);});}
}
