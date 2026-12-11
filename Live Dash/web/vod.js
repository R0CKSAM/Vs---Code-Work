'use strict';
(()=>{
 const $=id=>document.getElementById(id),number=(v,n=0)=>new Intl.NumberFormat('en-IN',{maximumFractionDigits:n}).format(v||0);
 let identity,lastFilters=[],lastEnd,category='',serial=0,data=null,pollTimer,searchTimer,importing=false,controller=null;
 const date=ts=>ts?new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'}).format(new Date(ts*1000))+' IST':'Never';
 function node(tag,text,className=''){const el=document.createElement(tag);el.textContent=text;el.className=className;return el;}
 function error(id,text){$(id).hidden=!text;$(id).textContent=text;}
 async function get(url){return Session.api(url);}
 function cell(row,text){const td=node('td',text);row.append(td);return td;}
 function empty(body,columns,text){const tr=document.createElement('tr'),td=cell(tr,text);td.colSpan=columns;body.append(tr);}
 async function history(row){
  const modal=$('vod-history');$('vod-history-title').textContent='Title history: '+(row.video_key||'unresolved');$('vod-history-body').textContent='Loading catalogue history...';modal.showModal();
  try{const result=await get('/api/catalogue/history?'+new URLSearchParams({host:row.host,key:row.video_key}));$('vod-history-body').replaceChildren();
   if(!result.history.length)$('vod-history-body').append(node('p','No catalogue history yet. This title comes from the logs.','small'));
   for(const item of result.history){const entry=node('div','','vod-history-entry');entry.append(node('strong',item.title),node('small',(item.category||'Unknown category')+' | First observed in this snapshot: '+date(item.observed_at)));$('vod-history-body').append(entry);}
   $('vod-history-body').append(node('p','Log title variants in the selected window: '+number(row.title_variants)+'. Snapshot dates do not establish the exact CMS edit time.','small'));
  }catch(e){$('vod-history-body').textContent=e.message;}
 }
 $('vod-history-close').onclick=()=>$('vod-history').close();
 function render(result){
  data=result;$('vod-export').disabled=!result.content.length;$('vod-summary').replaceChildren();
  const total=result.total||{};
  for(const[label,value]of [['Videos with activity',number(result.videos)],['Views (master requests)',number(total.views)],['Unique client IPs',number(total.cliip)],['Estimated watch hours',number(total.hours,2)]]){
   const card=node('article','','vod-stat');card.append(node('span',label),node('strong',value));$('vod-summary').append(card);
  }
  $('vod-meta').textContent=DashboardRange.label()+' | '+DashboardRange.timestamp(result.from_ts)+' to '+DashboardRange.timestamp(result.to_ts_exclusive)+' | '+number(total.requests)+' VOD requests'+(category?' | Category: '+category:'')+' | Calculated '+date(result.calculated_at);
  $('vod-categories').replaceChildren();
  for(const item of result.categories){const tr=document.createElement('tr'),td=cell(tr,'');const button=node('button',item.category,'text-button');button.type='button';button.onclick=()=>{category=item.category;refresh(lastFilters,lastEnd);};td.append(button);for(const value of [number(item.videos),number(item.views),number(item.cliip),number(item.hours,2)])cell(tr,value);$('vod-categories').append(tr);}
  if(!result.categories.length)empty($('vod-categories'),5,'No matching VOD activity in the selected period\'s available logs.');
  $('vod-content').replaceChildren();
  for(const item of result.content){const tr=document.createElement('tr');const key=cell(tr,item.video_key||'Unresolved path');key.append(node('small',item.host));
   const title=cell(tr,''),button=node('button',item.title,'text-button');button.type='button';button.onclick=()=>history(item);title.append(button);
   if(item.title_variants>1)title.append(node('small',number(item.title_variants)+' observed log titles; same video key'));
   cell(tr,item.category);cell(tr,number(item.views));cell(tr,number(item.cliip));cell(tr,number(item.hours,2));const source=cell(tr,item.title_source);source.append(node('small','Category: '+item.category_source));$('vod-content').append(tr);
  }
  if(!result.content.length)empty($('vod-content'),7,'No matching videos. Clear the search/category or check the main filters.');
  $('vod-limit').textContent=result.truncated?'Showing the first 500 of '+number(result.matched_rows)+' content rows. Narrow your search before exporting.':'Showing all '+number(result.matched_rows)+' content rows.';
  $('vod-clear-category').hidden=!category;
  $('vod-definitions').textContent=result.definitions;
  const unknown=result.content.filter(r=>r.title_source==='Unmapped').length;
  const coverage=v=>v==null?'N/A':number(v,1)+'%';
  $('vod-quality').textContent='Estimated watch-hour metadata coverage: titles '+coverage(total.log_only_title_hours_coverage_pct)+' from logs -> '+coverage(total.title_hours_coverage_pct)+' after mapping; categories '+coverage(total.log_only_category_hours_coverage_pct)+' -> '+coverage(total.category_hours_coverage_pct)+'. '+number(total.unresolved_requests)+' requests have an unsupported asset path. '+number(total.other_playlist_requests)+' playlist requests are outside the successful master-request definition. '+number(unknown)+' displayed rows have an unknown title. '+(result.truncated?'Unknown-row count is based on the displayed rows.':'');
 }
 async function catalogueStatus(){const status=await get('/api/catalogue');$('vod-catalogue-badge').textContent=' | '+number(status.videos)+' mapped videos';const last=status.last_import;
  $('vod-catalogue-status').textContent=number(status.videos)+' videos saved; '+number(status.categorized)+' with a category. Last refresh: '+date(last?.imported_at)+(last?' | '+last.source+' | '+number(last.changed)+' changed.':'');
 }
 async function syncStatus(){
  if(identity?.user.role!=='admin')return;
  const state=await get('/api/admin/catalogue/sync');$('vod-sync-status').textContent=state.message;
  $('vod-cms-refresh').disabled=state.running||importing||!['127.0.0.1','localhost'].includes(location.hostname);
  $('vod-cms-cancel').hidden=!state.running;
  $('vod-catalogue-import').disabled=state.running||importing||!$('vod-catalogue-file').files.length;
  clearTimeout(pollTimer);
  if(state.running)pollTimer=setTimeout(()=>syncStatus().catch(e=>error('vod-import-error',e.message)),2000);
  else if(['complete','cancelled','error'].includes(state.phase)){await catalogueStatus();if(state.phase==='complete')await refresh(lastFilters,lastEnd);}
  return state;
 }
 async function refresh(filters,end){
  if(!$('view-vod').open)return;
  lastFilters=filters;lastEnd=end;const request=++serial;$('vod-meta').textContent='Loading VOD performance...';error('vod-error','');
  controller?.abort();const active=controller=new AbortController();
  const finish=DashboardLoading.begin('Loading VOD performance',$('view-vod'));
  try{const query={filters:JSON.stringify(filters),search:$('vod-search').value.trim(),category,sort:$('vod-sort').value};if(Number.isFinite(end))query.at=end;const result=await Session.api('/api/vod?'+new URLSearchParams(DashboardRange.apply(query)),{signal:active.signal});
   if(request!==serial)return;render(result);await catalogueStatus();
  }catch(e){if(request===serial){error('vod-error',e.message+' Displayed values, if any, are from the last successful refresh.');$('vod-meta').textContent='VOD could not refresh.';$('vod-export').disabled=true;}}
  finally{finish();}
 }
 $('vod-search').oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>refresh(lastFilters,lastEnd),400);};
 $('vod-sort').onchange=()=>refresh(lastFilters,lastEnd);
 $('vod-clear-category').onclick=()=>{category='';refresh(lastFilters,lastEnd);};
 $('vod-export').onclick=()=>{
  if(!data)return;const rows=[['video_key','content_title','category','views_master_requests','distinct_cliip','watch_hours_estimated_6s','cdn_host','title_source','category_source'],...data.content.map(r=>[r.video_key,r.title,r.category,r.views,r.cliip,r.hours,r.host,r.title_source,r.category_source])];
  const escaped=value=>{let text=String(value??'');if(/^[=+@\-\t\r]/.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"';};
  const blob=new Blob(['\ufeff'+rows.map(row=>row.map(escaped).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='VOD_'+data.day+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 };
 $('vod-cms-refresh').onclick=async()=>{error('vod-import-error','');$('vod-cms-refresh').disabled=true;try{await Session.api('/api/admin/catalogue/sync',{method:'POST',body:'{}'});await syncStatus();}catch(e){error('vod-import-error',e.message);$('vod-cms-refresh').disabled=false;}};
 $('vod-cms-cancel').onclick=async()=>{try{await Session.api('/api/admin/catalogue/cancel',{method:'POST',body:'{}'});await syncStatus();}catch(e){error('vod-import-error',e.message);}};
 $('vod-catalogue-file').onchange=()=>{$('vod-catalogue-import').disabled=!$('vod-catalogue-file').files.length;};
 $('vod-catalogue-import').onclick=async()=>{
  const file=$('vod-catalogue-file').files[0];if(!file)return;
  error('vod-import-error','');if(file.size>20*1024*1024){error('vod-import-error','Choose a catalogue smaller than 20 MB.');return;}
  importing=true;$('vod-catalogue-import').disabled=true;$('vod-cms-refresh').disabled=true;$('vod-sync-status').textContent='Validating catalogue and saving metadata history...';
  try{const form=new FormData();form.append('file',file);const response=await fetch('/api/admin/catalogue/import',{method:'POST',headers:{'X-CSRF-Token':identity.csrf},body:form});const result=await response.json();if(!response.ok)throw Error(result.error||'Import failed.');
   $('vod-sync-status').textContent=number(result.rows)+' videos checked; '+number(result.changed)+' metadata changes saved.'+(result.has_category?'':' No category column was provided; existing categories were kept.');$('vod-catalogue-file').value='';await catalogueStatus();await refresh(lastFilters,lastEnd);
  }catch(e){error('vod-import-error',e.message+' The previous catalogue remains available.');}
  finally{importing=false;$('vod-catalogue-import').disabled=!$('vod-catalogue-file').files.length;$('vod-cms-refresh').disabled=!['127.0.0.1','localhost'].includes(location.hostname);}
 };
 Session.ready.then(value=>{identity=value;if(identity.user.role==='admin'){
  const local=['127.0.0.1','localhost'].includes(location.hostname);$('vod-cms-refresh').disabled=!local;
  $('vod-cms-help').textContent=local?'The app uses the signed-in CMS Chrome tab on this hosting PC. Keep Chrome available briefly; no passwords or cookies are copied.':'CMS automatic refresh runs on the hosting PC at http://127.0.0.1:8788. From this device, use Open CMS to export, then Import catalogue here.';
  syncStatus().catch(e=>error('vod-import-error',e.message));
 }}).catch(()=>{});
 function invalidate(filters){
  serial++;controller?.abort();lastFilters=JSON.parse(JSON.stringify(filters));data=null;
  for(const id of ['vod-summary','vod-categories','vod-content'])$(id).replaceChildren();
  $('vod-export').disabled=true;$('vod-meta').textContent='Waiting for the updated dashboard filters...';
  $('vod-quality').textContent='';$('vod-definitions').textContent='';
 }
 window.VODView={refresh,invalidate};
})();
