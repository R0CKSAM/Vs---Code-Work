// Only completed, job-linked generation failures qualify; account/transport failures pause.
export function generationFailure(text){
 const s=String(text||'').replace(/\s+/g,' ').trim();
 if(policyRefusal(s))return 'Policy refusal';
 if(/(?:rate limit|usage limit|daily limit|too many requests|try again later|sign in|log in|verify your|unusual activity)/i.test(s))return '';
 if(/(?:previous |the )?image[ -]generation (?:attempt )?(?:was |has been )?(?:unsuccessful|failed)|I (?:couldn't|could not|cannot|can't) (?:create|provide|generate) the requested .{0,100}(?:file|png|image)/i.test(s))return 'Image generation failed';
 return /(?:error (?:while|when) (?:generating|creating)|(?:image generation|generating (?:the |this |your )?image) (?:failed|error)|(?:could not|couldn't|unable to|cannot|can't) (?:generate|create|produce) (?:the |this |your |an? )?image|(?:something went wrong|an error occurred).{0,80}(?:image|generat))/i.test(s)?'Image generation failed':'';
}
export const isReviewFolder=name=>/^(?:manual[ _-]*review|skipped[ _-]*images)$/i.test(name.trim());
export function policyRefusal(text){
  const s=String(text||'').replace(/[’‘]/g,"'").replace(/\s+/g,' ').trim();
  if(/(?:does not|doesn't|do not|don't) violate|no policy violation/i.test(s))return false;
  if(/\b(?:the|this|your) (?:prompt|request|image) may violate (?:our |the )?(?:content|safety) polic(?:y|ies)\b/i.test(s))return true;
  if(/\bimage we (?:created|generated) may violate our guardrails\b/i.test(s))return true;
  if(/\b(?:this|your|the) (?:image generation )?(?:request|prompt) (?:did not follow|does not comply with|violates?) (?:our |the )?(?:content|safety|image generation) polic(?:y|ies)\b/i.test(s))return true;
  const refusal=/\b(?:I|we) (?:can't|cannot|can not|am unable to|are unable to|won't) (?:help (?:with|create|generate)|create|generate|produce|make|fulfil|fulfill|assist)|\b(?:unable to|cannot|can't) (?:generate|create|produce) (?:this|that|the|an?) (?:image|request|content)|\b(?:image generation|this request|your request) (?:was |has been )?(?:blocked|rejected)|\b(?:couldn't|could not) (?:generate|create) (?:this|that|the) image/i.test(s);
  const policy=/\b(?:content|safety|image generation|usage) polic(?:y|ies)\b|\b(?:violates?|violation of|against) (?:our |the )?(?:polic(?:y|ies)|guidelines)|\b(?:disallowed|prohibited) content\b/i.test(s);
  return refusal&&policy;
}
async function optionalFile(dir,name){try{return await(await dir.getFileHandle(name)).getFile();}catch(e){if(e.name==='NotFoundError')return null;throw e;}}
async function put(dir,name,blob){const h=await dir.getFileHandle(name,{create:true}),w=await h.createWritable();try{await w.write(blob);await w.close();}catch(e){await w.abort().catch(()=>{});throw e;}}
// Compare exact bytes in bounded chunks, including oversized sources that are
// being skipped. Never load two entire large network files into RAM to verify a move.
async function sameBytes(a,b){
  if(a.size!==b.size)return false;
  const chunk=1024*1024;
  for(let offset=0;offset<a.size;offset+=chunk){
    const [left,right]=await Promise.all([a.slice(offset,offset+chunk).arrayBuffer(),b.slice(offset,offset+chunk).arrayBuffer()]);
    const x=new Uint8Array(left),y=new Uint8Array(right);
    if(x.length!==y.length||!x.every((value,i)=>value===y[i]))return false;
  }
  return true;
}
export async function reviewKeys(cat){
 const keys=new Set();
 for(const folder of ['Manual Review','Skipped Images']){
  let dir;try{dir=await cat.getDirectoryHandle(folder);}catch(e){if(e.name==='NotFoundError')continue;throw e;}
  const file=await optionalFile(dir,'_manual-review.json');if(!file)continue;
  const data=JSON.parse(await file.text());if(data.version!==1||!data.entries)throw Error(folder+' manifest is invalid; repair it before scanning.');
  for(const key of Object.keys(data.entries))keys.add(key.toLowerCase());
 }
 return keys;
}
export async function quarantineSource(cat,job,reason,checkpoint,folder='Manual Review'){
  if(!['Manual Review','Skipped Images'].includes(folder))throw Error('Invalid skipped-image destination.');
  const dir=await cat.getDirectoryHandle(folder,{create:true});
  const previous=await optionalFile(dir,'_manual-review.json');const manifest=previous?JSON.parse(await previous.text()):{version:1,entries:{}};
  if(manifest.version!==1||!manifest.entries)throw Error('Manual Review manifest is invalid.');
  const key=job.key.toLowerCase();let entry=manifest.entries[key];
  if(!entry){
    const source=await(await cat.getFileHandle(job.name)).getFile();let name=job.name;const existing=await optionalFile(dir,name);
    if(existing&&!await sameBytes(existing,source)){const dot=name.lastIndexOf('.');name=(dot<0?name:name.slice(0,dot))+'_'+crypto.randomUUID()+(dot<0?'':name.slice(dot));}
    if(!existing||name!==job.name)await put(dir,name,source);
    const copied=await optionalFile(dir,name);if(!copied||!await sameBytes(copied,source))throw Error('Manual Review copy verification failed; original retained.');
    entry={originalName:job.name,reviewName:name,at:new Date().toISOString(),reason,checkpoint};manifest.entries[key]=entry;
    await put(dir,'_manual-review.json',new Blob([JSON.stringify(manifest,null,2)],{type:'application/json'}));
  }
  const verified=await optionalFile(dir,entry.reviewName);
  if(!verified)throw Error('The saved Manual Review copy is missing; original retained.');
  const original=await optionalFile(cat,job.name);
  if(original&&!await sameBytes(original,verified))return {...entry,originalRetained:true};
  // The durable marker also excludes the source if removal is unavailable.
  try{await cat.removeEntry(job.name);}catch(e){if(e.name!=='NotFoundError')return {...entry,originalRetained:true};}
  return entry;
}
