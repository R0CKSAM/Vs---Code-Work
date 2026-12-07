'use strict';
const $ = id => document.getElementById(id);
const definitions = [
 ['devices','Total Users','Device ID · app data','','Distinct devices with an ID'],
 ['sessions','Total Sessions','Session ID · app data','','Distinct app session IDs'],
 ['ips','Total Users','Unique IP','','Distinct client IP addresses'],
 ['new_devices','Total New Users','Device ID · app data','','One app session today'],
 ['returning_devices','Total Returning Users','Device ID · app data','','More than one app session today'],
 ['ip_ua_sessions','Total Sessions','Unique IP + User Agent','','Distinct IP and UA pairs'],
 ['views','Total Views','Master manifest requests','','All matching HTTP statuses'],
 ['hours','Total Session Duration','Estimated from 6-second TS requests','hours','Eligible numbered segments · HTTP 200 / 206'],
 ['avg_minutes','Avg Watch Time per User','Unique IP · eligible channel segments','minutes','Uses IPs with eligible channel-name segments']
];
const labels = {mapped_channel:'Channel · approved mapping',channel_candidate:'Channel path candidate',channel_tag_source:'Channel tag matched by',reqHost:'Host / CDN domain',stream_path:'Stream / path ID',channel_name:'Channel name · app parameter',
 channel:'Channel · app parameter',country:'Country',state:'State',city:'City',statusCode:'HTTP status',
 app_platform:'Platform · app parameter',app_device:'Device · app parameter',cp:'CP code',asn:'ASN',
 device_id:'Device ID',session_id:'Session ID',UA:'User Agent',content_title:'Content title',category_name:'Category',
 content_type:'Content type',reqPath:'Request path',cacheStatus:'Cache status'};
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
let activeView='overview';
const viewNames={overview:['Today’s audience.','The numbers that matter, from midnight to now.'],channels:['Channel performance.','Compare playtime and audience across your channels.'],geo:['Where people watch.','Explore reported countries, states and cities.'],clients:['How people watch.','Distinct client IPs by platform and operating system.'],networks:['The networks behind your audience.','Explore ISPs, network providers and autonomous systems.'],pipeline:['Your data status.','Check freshness, coverage and how the numbers are calculated.']};
const fmt = (v, decimal=0) => new Intl.NumberFormat('en-IN',{maximumFractionDigits:decimal}).format(v);
const clock = ts => ts ? new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(ts*1000))+' IST' : '—';
for(const [key,title,definition,unit,note] of definitions){
 const card=document.createElement('article');card.className='card';
 const heading=document.createElement('h2');heading.textContent=title;
 const def=document.createElement('p');def.className='definition';def.textContent=definition;
 const num=document.createElement('div');num.className='number';num.id=key;num.textContent='—';
 const foot=document.createElement('p');foot.className='note';foot.textContent=note;
 card.append(heading,def,num,foot);$('kpis').append(card);
}
async function api(path,query={}){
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
 const lag=m.latest_request ? s.server_time-m.latest_request:null;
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
 $('watermark').textContent='Latest request: '+clock(m.latest_request)+(lag!==null?' · '+fmt(Math.max(0,lag/60),1)+' min behind':'');
 $('scope').textContent='Today · '+s.day+' · 00:00 IST to now'+(filters.length?' · '+filters.length+' active filter'+(filters.length>1?'s':''):' · All channels');
 $('matched').textContent=fmt(m.matched_requests)+' matching requests';
 $('tagging-note').textContent=m.mapped_channel_requests!==undefined?'Channel tags: '+fmt(m.mapped_channel_requests)+' mapped requests · '+fmt(m.unmapped_channel_requests)+' Other / unmapped. Approved labels group the cards and graph; app channel_name stays separate.':'Channel labels will appear after the service update.';
 $('channel-quality').textContent=`App device IDs on ${fmt(m.requests_with_device_id)} / ${fmt(m.matched_requests)} requests. Of ${fmt(m.eligible_segments)} eligible TS requests, ${fmt(m.segments_with_channel_name)} have channel_name. Empty channel names are not inferred from a host or path for the watch-time average.`;
 $('diagnostics').textContent=`Last complete S3 scan: ${clock(s.last_scan)}${s.last_scan_seconds?' ('+fmt(s.last_scan_seconds,1)+' seconds)':''}. ${fmt(s.outside_today_rows)} out-of-day rows ignored. ${fmt(s.rejected_rows)} invalid rows. ${fmt(s.failed_files)} file errors awaiting automatic retry.`;
 const messages=[s.scan_error,s.ingest_error,s.failed_files?'Some files failed to load and will retry automatically. Totals may be incomplete.':'',s.rejected_rows?'Some log rows could not be parsed. See logs/live-dash.log.':''].filter(Boolean);
 showError(messages.join(' '));
 for(const [key,,,unit] of definitions){
  const node=$(key);node.replaceChildren();
  node.append(document.createTextNode(!s.current_requests&&!s.backfill_complete?'—':m[key]===null?'N/A':fmt(m[key],key==='hours'||key==='avg_minutes'?2:0)));
  if(unit&&m.matched_requests>0&&m[key]!==null){const span=document.createElement('span');span.className='unit';span.textContent=unit;node.append(span);}
 }
 const averageNote=$('avg_minutes').parentElement.querySelector('.note');
 averageNote.textContent=m.eligible_segments?'Channel-name coverage: '+fmt(m.segments_with_channel_name/m.eligible_segments*100,2)+'% of eligible segments':'No eligible channel segments loaded';
 const limited=m.eligible_segments>0&&m.segments_with_channel_name/m.eligible_segments<.95;
 $('avg_minutes').parentElement.classList.toggle('data-limited',limited);averageNote.classList.toggle('data-warning',limited);
 if(limited)averageNote.textContent='Limited coverage: '+fmt(m.segments_with_channel_name/m.eligible_segments*100,2)+'% of eligible segments. This average describes that subset.';
 averageNote.title='The average uses only segments with channel_name. Grafana may populate this field through additional enrichment.';
 document.body.classList.remove('stale');lastData=m;renderRefreshControls();
}
async function refresh(){
 if(busy)return;busy=true;document.body.classList.add('busy');$('refresh').disabled=true;
 const finishLoading=DashboardLoading.begin('Updating your dashboard');
 const serial=++requestSerial, snapshot=JSON.stringify(filters);
 try{
  const m=await api('/api/metrics',{filters:snapshot});const s=await api('/api/status');
  if(serial!==requestSerial||snapshot!==JSON.stringify(filters))return;
  renderStatus(s,m);
  await refreshView(m.to_ts_exclusive);
 }catch(e){
  showError((e.name==='AbortError'?'Loading took too long. Try refreshing again.':e.message)+ ' Displayed values, if any, are from the last successful refresh.');
  $('state').textContent='Could not refresh · displayed values may be old';$('dot').className='status-dot bad';document.body.classList.add('stale');
 }finally{
  busy=false;document.body.classList.remove('busy');$('refresh').disabled=false;finishLoading();
  if(snapshot!==JSON.stringify(filters))refresh();
 }
}
async function refreshView(end){
 const charts={overview:window.LiveDashChart,channels:window.ChannelCharts,geo:window.GeoCharts,clients:window.ClientCharts,networks:window.NetworkCharts};
 const selected=activeView;
 if(charts[selected])await charts[selected].refresh(filters,end);
}
function selectView(name){
 ChartHover.hideAll();
 if(!viewNames[name])name='overview';activeView=name;
 for(const panel of document.querySelectorAll('[data-view]'))panel.hidden=panel.dataset.view!==name;
 for(const button of document.querySelectorAll('[data-view-link]')){const selected=button.dataset.viewLink===name;button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1;}
 $('view-title').textContent=viewNames[name][0];$('view-description').textContent=viewNames[name][1];
 history.replaceState(null,'','#'+name);
 requestAnimationFrame(revealActiveTab);
 if(lastData)refreshView(lastData.to_ts_exclusive);
}
function revealActiveTab(){
 const nav=document.querySelector('.view-nav'),button=nav.querySelector('[aria-selected="true"]');if(!button)return;
 const bounds=nav.getBoundingClientRect(),item=button.getBoundingClientRect();
 if(item.right>bounds.right)nav.scrollLeft+=item.right-bounds.right+8;
 else if(item.left<bounds.left)nav.scrollLeft-=bounds.left-item.left+8;
}
window.addEventListener('resize',()=>requestAnimationFrame(revealActiveTab));
for(const button of document.querySelectorAll('[data-view-link]'))button.onclick=()=>selectView(button.dataset.viewLink);
document.querySelector('.view-nav').onkeydown=event=>{
 if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
 const buttons=[...document.querySelectorAll('[data-view-link]')],index=buttons.indexOf(document.activeElement);if(index<0)return;
 event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(event.key==='ArrowRight'?1:-1)+buttons.length)%buttons.length;buttons[next].focus();buttons[next].click();
};
function renderChips(){
 $('chips').replaceChildren();$('clear').disabled=filters.length===0;
 $('filter-count').textContent=filters.length?filters.length+' active':'All data';
 filters.forEach((f,i)=>{
  const chip=document.createElement('span');chip.className='chip';
  const text=document.createElement('span');text.textContent=(labels[f.field]||f.field)+' '+f.op+(f.op.includes('empty')?'':' '+f.value);
  const button=document.createElement('button');button.textContent='×';button.setAttribute('aria-label','Remove '+(labels[f.field]||f.field)+' filter');
  button.onclick=()=>{filters.splice(i,1);filtersChanged();};chip.append(text,button);$('chips').append(chip);
 });
}
function filtersChanged(){
 window.LiveDashChart.invalidate(filters);
 window.ChannelCharts.invalidate(filters);
 window.GeoCharts.invalidate(filters);
 window.ClientCharts.invalidate(filters);
 window.NetworkCharts.invalidate(filters);
 renderChips();showError('');for(const [key] of definitions)$(key).textContent='…';refresh();loadOptions();
}
async function loadOptions(){
 if(!fieldsLoaded)return;
 const serial=++optionSerial;
 $('options-note').textContent='Loading value suggestions…';
 try{
  const data=await api('/api/options',{field:$('field').value,search:$('value').value,filters:JSON.stringify(filters.filter(f=>f.field!==$('field').value))});
  if(serial!==optionSerial)return;
  $('suggestions').replaceChildren();
  for(const item of data.values){const opt=document.createElement('option');opt.value=item.value;opt.label=fmt(item.requests)+' requests';$('suggestions').append(opt);}
  $('options-note').textContent=data.values.length?'Top '+data.values.length+' matching values. Type any value, including one not listed.':'No suggestions yet. You can type a value; filters also apply to incoming logs.';
 }catch(e){if(serial===optionSerial)$('options-note').textContent='Suggestions unavailable. Type a value to filter, or try again.';}
}
$('add').onclick=()=>{
 if(!fieldsLoaded)return;
 const op=$('op').value, value=$('value').value.trim();
 if(!op.includes('empty')&&!value){showError('Choose or type a filter value first.');$('value').focus();return;}
 if(filters.length>=20){showError('Use up to 20 filters. Remove one before adding another.');return;}
 if(['>','>=','<','<='].includes(op)&&!Number.isFinite(Number(value))){showError('Enter a number for this comparison.');return;}
 const filter={field:$('field').value,op,value};
 if(filters.some(f=>JSON.stringify(f)===JSON.stringify(filter))){showError('That filter is already applied.');return;}
 filters.push(filter);$('value').value='';filtersChanged();
};
$('value').addEventListener('keydown',e=>{if(e.key==='Enter')$('add').click();});
$('value').addEventListener('input',()=>{clearTimeout(optionTimer);optionTimer=setTimeout(loadOptions,350);});
$('field').onchange=()=>{$('value').value='';loadOptions();};
$('op').onchange=()=>{$('value').disabled=$('op').value.includes('empty');};
$('clear').onclick=()=>{filters=[];filtersChanged();};
$('refresh').onclick=refresh;
$('auto').onclick=()=>{running=!running;renderRefreshControls();scheduleRefresh();if(running&&sessionReady)refresh();};
$('refresh-interval').onchange=()=>{
 const selected=Number($('refresh-interval').value);if(!refreshChoices.includes(selected))return;
 refreshSeconds=selected;try{localStorage.setItem('stream-refresh-seconds',String(selected));}catch{}
 renderRefreshControls();scheduleRefresh();
};
document.addEventListener('visibilitychange',()=>{scheduleRefresh();if(!document.hidden&&running&&sessionReady)refresh();});
renderRefreshControls();
const finishOpening=DashboardLoading.begin('Opening your dashboard');
Session.ready.then(async()=>{sessionReady=true;scheduleRefresh();selectView(location.hash.slice(1));await refresh();}).catch(()=>{
 showError('Could not connect to your dashboard. Check your connection and reload this page.');
 $('state').textContent='Could not open dashboard';$('dot').className='status-dot bad';
}).finally(finishOpening);
