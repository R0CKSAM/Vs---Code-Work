'use strict';
const $ = id => document.getElementById(id);
const definitions = [
 ['devices','Total Users','Device ID · app data','','Distinct devices with an ID'],
 ['sessions','Total Sessions','Session ID · app data','','Distinct app session IDs'],
 ['ips','Total Users','Unique IP','','Distinct client IP addresses'],
 ['new_devices','Total New Users','Device ID · app data','','One app session in selected period'],
 ['returning_devices','Total Returning Users','Device ID · app data','','More than one app session in selected period'],
 ['ip_ua_sessions','Total Sessions','Unique IP + User Agent','','Distinct IP and UA pairs'],
 ['views','Total Views','Master manifest requests','','All matching HTTP statuses'],
 ['hours','Total Session Duration','Estimated from 6-second TS requests','hours','Numbered TS segments · all HTTP statuses'],
 ['avg_minutes','Avg Watch Time per User','Unique IP · eligible channel segments','minutes','Uses IPs with eligible channel-name segments']
];
const labels = {mapped_channel:'Channel · approved mapping',channel_candidate:'Channel path candidate',channel_tag_source:'Channel tag matched by',reqHost:'Host / CDN domain',stream_path:'Stream / path ID',channel_name:'Channel name · app parameter',
 channel:'Channel · app parameter',country:'Country',state:'State',city:'City',statusCode:'HTTP status',
 app_platform:'Platform · app parameter',app_device:'Device · app parameter',cp:'CP code',asn:'ASN',
 device_id:'Device ID',session_id:'Session ID',UA:'User Agent',content_title:'Content title',category_name:'Category',
 content_type:'Content type',reqPath:'Request path',cacheStatus:'Cache status'};
// One styled, keyboard-accessible popup for field, match and value choices.
class FilterMenu{
 static instances=[];
 constructor(anchor,control,id,label,{search=false,empty='No matching options',onChoose=()=>{}}={}){
  this.anchor=anchor;this.control=control;this.items=[];this.active=-1;this.selected='';this.onChoose=onChoose;this.emptyText=empty;
  this.popup=document.createElement('div');this.popup.className='filter-menu';this.popup.hidden=true;
  this.list=document.createElement('div');this.list.id=id;this.list.setAttribute('role','listbox');this.list.setAttribute('aria-label',label);this.list.className='filter-menu-list';
  if(search){this.search=document.createElement('input');this.search.type='search';this.search.placeholder='Search fields';this.search.className='filter-menu-search';this.search.setAttribute('aria-label','Search filter fields');this.search.setAttribute('role','combobox');this.search.setAttribute('aria-autocomplete','list');this.popup.append(this.search);this.search.oninput=()=>this.render();this.search.onkeydown=e=>this.key(e);}
  this.owner=this.search||control;this.owner.setAttribute('aria-controls',id);this.owner.setAttribute('aria-expanded','false');control.setAttribute('aria-controls',id);
  this.status=document.createElement('div');this.status.className='filter-menu-status';this.status.setAttribute('role','status');this.popup.append(this.list,this.status);document.body.append(this.popup);
  control.addEventListener('keydown',e=>this.key(e));
  this.list.addEventListener('pointerdown',e=>e.preventDefault());
  document.addEventListener('pointerdown',e=>{if(!this.anchor.contains(e.target)&&!this.popup.contains(e.target))this.close();});
  document.addEventListener('focusin',e=>{if(!this.anchor.contains(e.target)&&!this.popup.contains(e.target))this.close();});
  const reposition=()=>{if(this.open)this.place();};window.addEventListener('resize',reposition);window.visualViewport?.addEventListener('resize',reposition);window.addEventListener('scroll',e=>{if(!this.popup.contains(e.target))this.close();},true);
  FilterMenu.instances.push(this);
 }
 get open(){return !this.popup.hidden;}
 close(){this.popup.hidden=true;this.control.setAttribute('aria-expanded','false');this.owner.setAttribute('aria-expanded','false');this.owner.removeAttribute('aria-activedescendant');if(this.toggle)this.toggle.setAttribute('aria-expanded','false');}
 show(){
  if(this.control.disabled)return;for(const menu of FilterMenu.instances)if(menu!==this)menu.close();
  if(this.search)this.search.value='';this.popup.hidden=false;this.control.setAttribute('aria-expanded','true');this.owner.setAttribute('aria-expanded','true');if(this.toggle)this.toggle.setAttribute('aria-expanded','true');this.render();
  if(this.search)this.search.focus();
 }
 setItems(items,selected=''){this.items=items;this.selected=selected;this.message='';this.popup.dataset.loading='false';this.control.removeAttribute('aria-busy');this.render();}
 setStatus(message,loading=false){this.items=[];this.message=message;this.popup.dataset.loading=String(loading);this.control.setAttribute('aria-busy',String(loading));this.render();}
 render(){
  const term=this.search?.value.toLowerCase()||'';this.visible=this.items.filter(item=>item.label.toLowerCase().includes(term));this.list.replaceChildren();this.active=-1;this.owner.removeAttribute('aria-activedescendant');
  this.visible.forEach((item,i)=>{const option=document.createElement('div');option.id=this.list.id+'-'+i;option.className='filter-menu-option';option.setAttribute('role','option');option.setAttribute('aria-selected','false');option.textContent=item.label;option.title=item.label;if(item.value===this.selected)option.classList.add('is-selected');option.onclick=()=>this.choose(i);option.onpointermove=()=>this.activate(i,false);this.list.append(option);});
  this.status.textContent=this.message||(!this.visible.length?this.emptyText:'');this.status.hidden=!this.status.textContent;
  if(this.open)this.place();
 }
 place(){
  const r=this.anchor.getBoundingClientRect(),vw=document.documentElement.clientWidth,viewTop=window.visualViewport?.offsetTop||0,viewBottom=viewTop+(window.visualViewport?.height||innerHeight),below=viewBottom-r.bottom-12,above=r.top-viewTop-12,useAbove=below<140&&above>below,available=Math.max(100,useAbove?above:below);
  this.popup.style.width=Math.min(vw-16,Math.max(this.anchor.id==='op-picker'?210:280,r.width))+'px';this.list.style.maxHeight=Math.min(260,Math.max(70,available-(this.search?62:20)))+'px';
  const box=this.popup.getBoundingClientRect();this.popup.style.left=Math.max(8,Math.min(vw-box.width-8,r.left))+'px';this.popup.style.top=Math.max(viewTop+8,Math.min(viewBottom-box.height-8,useAbove?r.top-box.height-6:r.bottom+6))+'px';
 }
 activate(index,scroll=true){if(!this.visible.length)return;this.active=Math.max(0,Math.min(this.visible.length-1,index));for(const [i,option]of [...this.list.children].entries()){option.classList.toggle('is-active',i===this.active);option.setAttribute('aria-selected',String(i===this.active));}const option=this.list.children[this.active];this.owner.setAttribute('aria-activedescendant',option.id);if(scroll)option.scrollIntoView({block:'nearest'});}
 choose(index){const item=this.visible[index];if(!item)return;try{this.onChoose(item);}finally{this.close();}}
 key(event){
  if(event.key==='Escape'&&this.open){event.preventDefault();this.close();this.control.focus();return;}
  if(event.key==='Tab'){this.close();if(this.search)this.control.focus();return;}
  if(['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();if(!this.open)this.show();this.activate(this.active<0?(event.key==='ArrowDown'?0:this.visible.length-1):this.active+(event.key==='ArrowDown'?1:-1));return;}
  if(event.key==='Enter'&&this.open&&this.active>=0){event.preventDefault();this.choose(this.active);return;}
  if(!this.search&&this.control.tagName==='BUTTON'&&['Home','End'].includes(event.key)&&this.open){event.preventDefault();this.activate(event.key==='Home'?0:this.visible.length-1);}
 }
}
let fieldChosen=false,editingFilter=-1;
function filterSelect(id,search=false){
 const native=$(id),button=$(id+'-picker');
 const menu=new FilterMenu(button,button,id+'-options',id==='field'?'Filter fields':'Match operator',{search,onChoose:item=>{native.value=item.value;if(id==='field')fieldChosen=true;native.dispatchEvent(new Event('change',{bubbles:true}));sync();if(id==='field')setTimeout(()=>matchMenu.show(),0);else if(item.value.includes('empty'))$('add').click();else{$('value').focus();valueMenu.show();loadOptions();}}});
 function sync(){const label=document.createElement('span');label.className='filter-picker-label';label.textContent=id==='field'?(fieldChosen?native.value:'label'):native.value;button.replaceChildren(label);button.title=native.selectedOptions[0]?.textContent||'Choose';button.setAttribute('aria-label',(id==='field'?'Field: ':'Match: ')+button.title);button.disabled=!native.options.length||native.options[0].textContent.startsWith('Loading');menu.setItems([...native.options].map(option=>({value:option.value,label:option.textContent})),native.value);}
 button.onclick=()=>menu.open?menu.close():menu.show();new MutationObserver(sync).observe(native,{childList:true,subtree:true,characterData:true});native.addEventListener('change',sync);sync();return menu;
}
let filters=[], fieldsLoaded=false, running=true, busy=false, requestSerial=0, optionSerial=0, timer, optionTimer, lastData=null;
const refreshChoices=[15,30,60,120,300];let refreshSeconds=30,sessionReady=false;
try{const saved=Number(localStorage.getItem('stream-refresh-seconds'));if(refreshChoices.includes(saved))refreshSeconds=saved;}catch{}
const refreshIntervalLabel=()=>refreshSeconds<60?refreshSeconds+' seconds':refreshSeconds/60+' minute'+(refreshSeconds>60?'s':'');
function renderRefreshControls(){
 $('auto').textContent=running?'Auto-refresh on':'Auto-refresh off';$('auto').setAttribute('aria-pressed',String(running));
 $('auto').title=running?'Updates data every '+refreshIntervalLabel()+'. Click to pause.':'Updates paused. Click to resume every '+refreshIntervalLabel()+'.';
 $('refresh-interval').value=String(refreshSeconds);
 if(lastData)$('updated').textContent='Calculated: '+clock(lastData.calculated_at)+(running?' · refresh every '+refreshIntervalLabel():' · auto-refresh paused');
}
function scheduleRefresh(){
 clearInterval(timer);timer=null;
 if(running&&sessionReady&&!document.hidden)timer=setInterval(()=>{if(running&&!document.hidden)refresh();},refreshSeconds*1000);
}
let chartEpoch=0;
const reopenedSections=new Set();
const sharedLoads=new Map();
function shared(name,module,filters,end){if(!sharedLoads.has(name))sharedLoads.set(name,module.refresh(filters,end));return sharedLoads.get(name);}
const sourceGroup={refresh:(f,e)=>shared('source',window.GrafanaPanels,f,e)};
const distributionGroup={refresh:async(f,e)=>{await shared('geo',window.GeoCharts,f,e);await shared('clients',window.ClientCharts,f,e);}};
const chartModules=()=>({overview:{refresh:async()=>{}},'device-series':sourceGroup,'session-series':sourceGroup,'views-series':sourceGroup,'ip-series':sourceGroup,'ipua-series':sourceGroup,
 viewership:{refresh:async(f,e)=>{await shared('source',window.GrafanaPanels,f,e);await window.ChannelCharts.refresh(f,e);}},
 playtime:distributionGroup,'playtime-ip':distributionGroup,networks:window.NetworkCharts,vod:window.VODView});
const fmt = (v, decimal=0) => new Intl.NumberFormat('en-IN',{maximumFractionDigits:decimal}).format(v);
const clock = ts => ts ? new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(ts*1000))+' IST' : '—';
let durationMode='all',durationEmpty=false;
try{if(localStorage.getItem('stream-duration-http')==='200-206')durationMode='200-206';}catch{}
for(const [key,title,definition,unit,note] of definitions){
 const card=document.createElement('article');card.className='card';
 card.dataset.grafanaPanel=String([2,1,8,6,7,12,5,41,49][definitions.findIndex(d=>d[0]===key)]);
 const heading=document.createElement('h2');heading.textContent=title+' - '+definition;
 const num=document.createElement('div');num.className='number';num.id=key;num.textContent='—';
 const foot=document.createElement('p');foot.className='note';foot.textContent=note;
 card.append(heading,num,foot);$('kpis').append(card);
 if(key==='hours'){
  const row=document.createElement('div');row.className='kpi-heading';heading.replaceWith(row);row.append(heading);
  const select=document.createElement('select');select.id='duration-http';select.setAttribute('aria-label','Session duration HTTP statuses');
  select.append(new Option('All HTTP','all'),new Option('200 / 206','200-206'));select.value=durationMode;row.append(select);
  select.onchange=()=>{durationMode=select.value;try{localStorage.setItem('stream-duration-http',durationMode);}catch{}if(lastData)renderDuration(lastData);};
 }
}
function setKpiNumber(node,label){
 node.replaceChildren(document.createTextNode(label));
 node.style.setProperty('--number-width',Math.max(1,String(label).length*.62));
}
function renderDuration(m){
 const all=durationMode==='all',value=all?m.hours_all_http:(m.hours_200_206??m.hours),node=$('hours');
 setKpiNumber(node,durationEmpty||value===undefined?'—':value===null?'N/A':fmt(value,2));
 if(!durationEmpty&&value!=null&&m.matched_requests>0){const unit=document.createElement('span');unit.className='unit';unit.textContent='hours';node.append(unit);}
 const note=node.parentElement.querySelector('.note');note.textContent=all?'Numbered TS segments · all HTTP statuses':'Numbered TS segments · HTTP 200 / 206';
 note.title='Estimated at six seconds per matching numbered .ts request. The HTTP selection applies to this KPI and respects the dashboard filters.';
}
const querySignature=()=>JSON.stringify([filters,DashboardRange.key()]);
async function api(path,query={}){
 if(['/api/metrics','/api/options'].includes(path))DashboardRange.apply(query);
 const controller=new AbortController(), timeout=setTimeout(()=>controller.abort(),60000);
 try{const response=await fetch(path+'?'+new URLSearchParams(query),{signal:controller.signal});
 const data=await response.json(); if(!response.ok)throw new Error(data.error||'Request failed');return data;
 }finally{clearTimeout(timeout);}
}
function showError(message){$('error').hidden=!message;$('error').textContent=message;}
function renderStatus(s,m){
 $('today').textContent=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',year:'numeric'}).format(new Date(s.server_time*1000))+' · IST';
 if(!fieldsLoaded){
  const select=$('field');select.replaceChildren();
  const order=['mapped_channel','reqHost','channel_candidate','stream_path','channel_name','country','state','city','statusCode','app_platform','app_device','cp','asn'];
  for(const field of [...order.filter(f=>s.fields.includes(f)),...s.fields.filter(f=>!order.includes(f)).sort()]){
   const opt=document.createElement('option');opt.value=field;opt.textContent=labels[field]||field;select.append(opt);
  }fieldsLoaded=true;loadOptions();
 }
 const latest=s.latest_retained_request??m.latest_request;
 const lag=latest ? s.server_time-latest:null;
 const scanAge=s.last_scan ? s.server_time-s.last_scan:Infinity;
 const failed=s.last_scan_ok===false||s.failed_files>0||s.rejected_rows>0||!!s.ingest_error;
 const stale=lag!==null&&lag>600;
 let state=s.offline?'Offline preview — S3 ingestion disabled':failed?'Pipeline needs attention':!s.last_scan?'Discovering today’s S3 files':s.pending_files?'Loading today’s logs':stale?'Caught up to S3 · requests are delayed':'Following today’s S3 logs';
 if(!s.offline&&scanAge>300&&s.last_scan)state='S3 scan is behind';
 $('state').textContent=state;
 $('dot').className='status-dot'+(failed?' bad':s.backfill_complete&&!stale?' good':'');
 $('pipeline-status').dataset.severity=failed?'error':stale?'delayed':'normal';
 if(failed)$('pipeline-status').open=true;
 $('progress').textContent=`${fmt(s.processed_files)} / ${fmt(s.discovered_files)} files processed · ${fmt(s.pending_files)} pending${s.listing?' · scanning S3…':''}${s.failed_files?' · '+fmt(s.failed_files)+' need retry':''}${s.rejected_rows?' · '+fmt(s.rejected_rows)+' invalid rows':''}. ${s.backfill_complete?'All files from the last completed scan processed.':'Initial / late-file totals may be partial.'}`;
 $('watermark').textContent='Latest request: '+clock(latest)+(lag!==null?' · '+fmt(Math.max(0,lag/60),1)+' min behind':'');
 $('scope').textContent=DashboardRange.label()+' · '+DashboardRange.timestamp(m.from_ts)+' to '+DashboardRange.timestamp(m.to_ts_exclusive)+' IST'+(filters.length?' · '+filters.length+' active filter'+(filters.length>1?'s':''):' · All channels');
 $('matched').textContent=fmt(m.matched_requests)+' matching requests';
 $('source-table-ips').textContent=fmt(m.ips);$('source-table-sessions').textContent=fmt(m.ip_ua_sessions);
 const messages=[s.scan_error,s.ingest_error,s.failed_files?'Some files failed to load and will retry automatically. Totals may be incomplete.':'',s.rejected_rows?'Some log rows could not be parsed. See logs/live-dash.log.':''].filter(Boolean);
 showError(messages.join(' '));
 for(const [key,,,unit] of definitions){
  const node=$(key);
  setKpiNumber(node,!(s.retained_requests??s.current_requests)&&!s.backfill_complete?'—':m[key]===null?'N/A':fmt(m[key],key==='hours'||key==='avg_minutes'?2:0));
  if(unit&&m.matched_requests>0&&m[key]!==null){const span=document.createElement('span');span.className='unit';span.textContent=unit;node.append(span);}
 }
 durationEmpty=!(s.retained_requests??s.current_requests)&&!s.backfill_complete;renderDuration(m);
 const averageNote=$('avg_minutes').parentElement.querySelector('.note');
 averageNote.textContent=m.eligible_segments?'Channel-name coverage: '+fmt(m.segments_with_channel_name/m.eligible_segments*100,2)+'% of eligible segments':'No eligible channel segments loaded';
 const limited=m.eligible_segments>0&&m.segments_with_channel_name/m.eligible_segments<.95;
 $('avg_minutes').parentElement.classList.toggle('data-limited',limited);averageNote.classList.toggle('data-warning',limited);
 if(limited)averageNote.textContent='Limited coverage: '+fmt(m.segments_with_channel_name/m.eligible_segments*100,2)+'% of eligible segments. This average describes that subset.';
 averageNote.title='The average uses only segments with channel_name. Grafana may populate this field through additional enrichment.';
 document.body.classList.remove('stale');lastData=m;renderRefreshControls();
}
async function refresh(){
 if(busy)return;DashboardRange.ensureValid();busy=true;document.body.classList.add('busy');$('refresh').disabled=true;
 const finishLoading=DashboardLoading.begin('Updating your dashboard',lastData?$('view-overview'):null);
 const serial=++requestSerial, snapshot=querySignature(),filterSnapshot=JSON.stringify(filters);
 try{
  const s=await api('/api/status');
  if(serial!==requestSerial||snapshot!==querySignature())return;
  DashboardRange.update(s,null);
  if(snapshot!==querySignature())return;
  const m=await api('/api/metrics',{filters:filterSnapshot});
  if(serial!==requestSerial||snapshot!==querySignature())return;
  DashboardRange.update(s,m);
  if(snapshot!==querySignature())return;
  renderStatus(s,m);
  finishLoading(); // Charts have their own section feedback; keep the page usable.
  await refreshSections(m.to_ts_exclusive);
 }catch(e){
  showError((e.name==='AbortError'?'Loading took too long. Try refreshing again.':e.message)+ ' Displayed values, if any, are from the last successful refresh.');
  $('state').textContent='Could not refresh · displayed values may be old';$('dot').className='status-dot bad';document.body.classList.add('stale');
 }finally{
  busy=false;document.body.classList.remove('busy');$('refresh').disabled=false;finishLoading();
  if(snapshot!==querySignature()){reopenedSections.clear();refresh();}
  else if(reopenedSections.size){const names=[...reopenedSections];reopenedSections.clear();refreshSections(lastData?.to_ts_exclusive,names).catch(e=>showError(e.message));}
 }
}
async function refreshSections(end,names=Object.keys(chartModules())){
 sharedLoads.clear();
 const epoch=++chartEpoch,charts=chartModules(),scope=JSON.parse(JSON.stringify(filters));let cursor=0;
 async function worker(){
  while(cursor<names.length&&epoch===chartEpoch){
   const name=names[cursor++];if(!$('view-'+name)?.open)continue;
   try{await charts[name]?.refresh(scope,end);}catch(e){showError('Could not refresh '+name+': '+e.message);}
  }
 }
 // Two requests at a time match the server query limit and avoid a six-query burst.
 await Promise.all([worker(),worker()]);
}
function jumpToSection(name,{scroll=true}={}){
 ChartHover.hideAll();
 name=({channels:'viewership',geo:'playtime',clients:'playtime-ip'})[name]||name;
 if(!chartModules()[name])name='overview';const section=$('view-'+name);section.open=true;
 history.replaceState(null,'','#'+name);
 if(scroll)section.scrollIntoView({block:'start'});
}
window.addEventListener('hashchange',()=>jumpToSection(location.hash.slice(1)));
for(const section of document.querySelectorAll('[data-section]'))section.addEventListener('toggle',()=>{
 ChartHover.hideAll();if(!section.open||!sessionReady||!lastData)return;
 const name=section.dataset.section;
 if(busy){reopenedSections.add(name);return;}
 refreshSections(lastData.to_ts_exclusive,[name]).catch(e=>showError(e.message));
});
function renderChips(){
 $('chips').replaceChildren();$('clear').disabled=filters.length===0;$('clear').hidden=filters.length===0;
 filters.forEach((f,i)=>{
  const chip=document.createElement('span');chip.className='chip'+(editingFilter===i?' is-editing':'');
  const text=document.createElement('button');text.type='button';text.className='filter-chip-edit';text.setAttribute('aria-label','Edit '+(labels[f.field]||f.field)+' filter');text.title=(labels[f.field]||f.field)+' '+f.op+' '+(f.value||'');
  for(const [kind,value]of [['key',f.field],['operator',f.op],['value',f.op.includes('empty')?'':f.value]]){const span=document.createElement('span');span.className='chip-'+kind;span.textContent=value;text.append(span);}
  text.onclick=()=>{editingFilter=i;fieldChosen=true;$('field').value=f.field;$('field').dispatchEvent(new Event('change'));$('op').value=f.op;$('op').dispatchEvent(new Event('change'));$('value').value=f.value||'';$('cancel-filter').hidden=false;$('add').title='Update filter (Enter)';renderChips();$('value').focus();loadOptions();};
  const button=document.createElement('button');button.textContent='×';button.setAttribute('aria-label','Remove '+(labels[f.field]||f.field)+' filter');
  button.type='button';button.className='filter-chip-remove';button.onclick=()=>{filters.splice(i,1);resetFilterEditor();filtersChanged();};chip.append(text,button);$('chips').append(chip);
 });
}
function filtersChanged(){
 chartEpoch++;
 lastData=null;durationEmpty=true;
 for(const id of ['source-table-ips','source-table-sessions'])$(id).textContent='…';
 $('matched').textContent='Updating for your filters…';
 $('scope').textContent=DashboardRange.label()+' · Updating '+filters.length+' active filters';
 window.GrafanaPanels.invalidate(filters);
 window.ChannelCharts.invalidate(filters);
 window.GeoCharts.invalidate(filters);
 window.ClientCharts.invalidate(filters);
 window.NetworkCharts.invalidate(filters);
 window.VODView.invalidate(filters);
 renderChips();showError('');for(const [key] of definitions)$(key).textContent='…';refresh();loadOptions();
}
async function loadOptions(){
 if(!fieldsLoaded||$('value').disabled)return;
 const serial=++optionSerial,field=$('field').value,search=$('value').value,rangeKey=DashboardRange.key();
 valueMenu.setStatus('Loading…',true);
 try{
  const data=await api('/api/options',{field,search,filters:JSON.stringify(filters.filter(f=>f.field!==field))});
  if(serial!==optionSerial||rangeKey!==DashboardRange.key()||field!==$('field').value||search!==$('value').value)return;
  valueMenu.setItems(data.values.map(item=>({value:item.value,label:String(item.value)})));
 }catch(e){if(serial===optionSerial)valueMenu.setStatus('Suggestions unavailable. Enter a value.');}
}
const fieldMenu=filterSelect('field',true),matchMenu=filterSelect('op');
const valueMenu=new FilterMenu($('value-control'),$('value'),'value-options','Suggested filter values',{empty:'No suggestions. Enter a value.',onChoose:item=>{$('value').value=item.value;$('add').click();}});
valueMenu.toggle=$('value-toggle');$('value-toggle').setAttribute('aria-controls','value-options');
$('value-toggle').onclick=()=>{if(valueMenu.open)valueMenu.close();else{valueMenu.show();loadOptions();$('value').focus();}};
for(const event of ['focus','click'])$('value').addEventListener(event,()=>{if(!valueMenu.open){valueMenu.show();loadOptions();}});
$('add').onclick=()=>{
 if(!fieldsLoaded)return;
 const op=$('op').value, value=$('value').value.trim();
 if(!op.includes('empty')&&!value){showError('Choose or type a filter value first.');$('value').focus();return;}
 if(filters.length>=20&&editingFilter<0){showError('Use up to 20 filters. Remove one before adding another.');return;}
 if(['>','>=','<','<='].includes(op)&&!Number.isFinite(Number(value))){showError('Enter a number for this comparison.');return;}
 const filter={field:$('field').value,op,value};
 if(filters.some((f,i)=>i!==editingFilter&&JSON.stringify(f)===JSON.stringify(filter))){showError('That filter is already applied.');return;}
 valueMenu.close();if(editingFilter>=0)filters[editingFilter]=filter;else filters.push(filter);resetFilterEditor();filtersChanged();
};
$('value').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.defaultPrevented){valueMenu.close();$('add').click();}});
$('value').addEventListener('input',()=>{++optionSerial;clearTimeout(optionTimer);valueMenu.setStatus('Loading…',true);if(!valueMenu.open)valueMenu.show();optionTimer=setTimeout(loadOptions,350);});
$('field').onchange=()=>{++optionSerial;clearTimeout(optionTimer);valueMenu.close();$('value').value='';loadOptions();};
$('op').onchange=()=>{const disabled=$('op').value.includes('empty');$('value').disabled=disabled;$('value-toggle').disabled=disabled;if(disabled){++optionSerial;clearTimeout(optionTimer);valueMenu.close();}};
function resetFilterEditor(){editingFilter=-1;$('value').value='';$('op').value='=';$('op').dispatchEvent(new Event('change'));$('cancel-filter').hidden=true;$('add').title='Apply filter (Enter)';for(const menu of FilterMenu.instances)menu.close();}
$('cancel-filter').onclick=()=>{resetFilterEditor();renderChips();$('field-picker').focus();};
$('clear').onclick=()=>{filters=[];resetFilterEditor();filtersChanged();};
const homeMenu=$('home-menu'),homeToggle=$('home-menu-toggle');
function restoreHomeMenu(){if(homeMenu.open)return;homeToggle.setAttribute('aria-expanded','false');document.body.classList.remove('home-menu-open');homeToggle.focus({preventScroll:true});}
function closeHomeMenu(){if(!homeMenu.open)return;homeMenu.close();restoreHomeMenu();}
homeToggle.onclick=()=>{
 for(const menu of FilterMenu.instances)menu.close();ChartHover.hideAll();
 if(homeMenu.open){closeHomeMenu();return;}
 homeToggle.setAttribute('aria-expanded','true');document.body.classList.add('home-menu-open');homeMenu.showModal();homeMenu.querySelector('.menu-content').scrollTop=0;$('close-home-menu').focus();
};
$('close-home-menu').onclick=closeHomeMenu;
homeMenu.addEventListener('close',restoreHomeMenu);
homeMenu.addEventListener('cancel',event=>{event.preventDefault();closeHomeMenu();});
homeMenu.addEventListener('keydown',event=>{
 if(event.key!=='Tab')return;
 const controls=[...homeMenu.querySelectorAll('button:not(:disabled),a[href],select:not(:disabled),summary')].filter(el=>el.getClientRects().length),first=controls[0],last=controls.at(-1);
 if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
 else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
});
homeMenu.addEventListener('click',event=>{if(event.target===homeMenu){const r=homeMenu.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)closeHomeMenu();}});
$('menu-home').onclick=event=>{event.preventDefault();closeHomeMenu();jumpToSection('overview');};
for(const link of homeMenu.querySelectorAll('a[href="/admin"],a[href="/account"]'))link.addEventListener('click',closeHomeMenu);
$('refresh').onclick=()=>{closeHomeMenu();refresh();};
$('auto').onclick=()=>{running=!running;renderRefreshControls();scheduleRefresh();if(running&&sessionReady)refresh();};
$('refresh-interval').onchange=()=>{
 const selected=Number($('refresh-interval').value);if(!refreshChoices.includes(selected))return;
 refreshSeconds=selected;try{localStorage.setItem('stream-refresh-seconds',String(selected));}catch{}
 renderRefreshControls();scheduleRefresh();
};
document.addEventListener('visibilitychange',()=>{scheduleRefresh();if(!document.hidden&&running&&sessionReady)refresh();});
window.addEventListener('dashboard-range-change',()=>{++optionSerial;filtersChanged();loadOptions();});
renderRefreshControls();
const finishOpening=DashboardLoading.begin('Opening your dashboard');
Session.ready.then(async()=>{sessionReady=true;scheduleRefresh();jumpToSection(location.hash.slice(1),{scroll:!!location.hash});finishOpening();await refresh();}).catch(()=>{
 showError('Could not connect to your dashboard. Check your connection and reload this page.');
 $('state').textContent='Could not open dashboard';$('dot').className='status-dot bad';
}).finally(finishOpening);
