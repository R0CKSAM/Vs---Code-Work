'use strict';
(()=>{
 const daySeconds=86400,offset=19800;
 const dateFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'});
 const shortFormatter=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const longFormatter=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',month:'short',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const exportFormatter=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
 const $=id=>document.getElementById(id);
 let serverOffset=0,days=7,state={preset:'today'},message='';
 const now=()=>Date.now()/1000+serverOffset;
 function date(ts){const p=Object.fromEntries(dateFormatter.formatToParts(new Date(ts*1000)).map(v=>[v.type,v.value]));return `${p.year}-${p.month}-${p.day}`;}
 function midnight(value){
  const stamp=Date.parse(value+'T00:00:00+05:30')/1000;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(stamp)||date(stamp)!==value)throw Error('Choose valid From and To dates.');
  return stamp;
 }
 function range(){
  const end=now(),today=Math.floor((end+offset)/daySeconds)*daySeconds-offset;
  if(state.preset==='yesterday')return {from:today-daySeconds,at:today};
  if(state.preset==='week')return {from:today-(days-1)*daySeconds};
  if(state.preset==='custom')return {from:midnight(state.from),at:Math.min(midnight(state.to)+daySeconds,end)};
  return {from:today};
 }
 function label(){return state.preset==='today'?'Today':state.preset==='yesterday'?'Yesterday':state.preset==='week'?`Last ${days} days`:`${state.from} to ${state.to}`;}
 function save(){try{localStorage.setItem('stream-date-range',JSON.stringify(state));}catch{}}
 function render(){
  const r=range(),multi=(r.at||now())-r.from>daySeconds;
  for(const option of document.querySelectorAll('option[value="0"]'))if(option.closest('.chart-controls,.geo-controls'))option.textContent='Selected range';
  $('date-range').querySelector('option[value="week"]').textContent=`Last ${days} days`;
  if($('custom-range').hidden||$('date-range').value!=='custom')$('date-range').value=state.preset;
  $('date-range').title=label()+' \u00b7 Asia/Kolkata';
  $('range-note').textContent=message;$('range-note').hidden=!message;
  document.body.dataset.multiDay=String(multi);
  const today=date(now()),earliest=date(Math.floor((now()+offset)/daySeconds)*daySeconds-offset-(days-1)*daySeconds);
  for(const input of [$('range-from'),$('range-to')]){input.min=earliest;input.max=today;}
  if(!$('range-from').value)$('range-from').value=state.from||today;
  if(!$('range-to').value)$('range-to').value=state.to||today;
 }
 function choose(next){
  const previous=state;state=next;
  try{
   const r=range(),limit=Math.floor((now()+offset)/daySeconds)*daySeconds-offset-(days-1)*daySeconds;
   if(r.from<limit||r.from>=(r.at||now())||(state.preset==='custom'&&midnight(state.to)>midnight(date(now()))))throw Error(`Choose dates within the last ${days} IST calendar days.`);
  }catch(e){state=previous;message=e.message;render();return false;}
  message='';save();render();$('custom-range').hidden=true;
  window.dispatchEvent(new Event('dashboard-range-change'));return true;
 }
 function ensureValid(){
  const r=range(),limit=Math.floor((now()+offset)/daySeconds)*daySeconds-offset-(days-1)*daySeconds;
  if(r.from<limit||r.from>=(r.at||now())||(state.preset==='custom'&&midnight(state.to)>midnight(date(now())))){
   state={preset:'today'};save();message='Saved dates expired; showing Today.';render();return true;
  }
  return false;
 }
 function update(status,metrics){
  if(status.server_time)serverOffset=status.server_time-Date.now()/1000;
  days=status.retention_days||7;
  message='';ensureValid();
  const earliest=status.oldest_retained_request;
  if(earliest&&metrics&&metrics.from_ts+60<earliest){
   message=metrics.to_ts_exclusive<=earliest?'No local history for this range yet. Previously deleted days are not automatically reloaded.':`Local history starts ${timestamp(earliest)} IST; the earlier part of this range is unavailable.`;
  }
  const info=$('retention-info');
  if(info)info.textContent=`Rolling ${days} IST calendar days \u00b7 automatic daily cleanup \u00b7 database ${((status.database_bytes||0)/1024**3).toFixed(2)} GiB. Accounts and CMS catalogue are kept separately. Older deleted data is not backfilled automatically.`;
  render();
 }
 function apply(query){const r=range();query.from=r.from;if(query.at===undefined&&r.at!==undefined&&state.preset!=='today'&&!(state.preset==='custom'&&state.to===date(now())))query.at=r.at;return query;}
 function time(ts){return ((range().at||now())-range().from>daySeconds?longFormatter:shortFormatter).format(new Date(ts*1000));}
 function timestamp(ts){const p=Object.fromEntries(exportFormatter.formatToParts(new Date(ts*1000)).map(v=>[v.type,v.value]));return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;}
 window.DashboardRange={apply,update,label,time,timestamp,date,now,key:()=>JSON.stringify([state,date(now())]),range,ensureValid};
 try{const saved=JSON.parse(localStorage.getItem('stream-date-range')||'null');if(saved&&['today','yesterday','week','custom'].includes(saved.preset)){state=saved;const r=range(),limit=Math.floor((now()+offset)/daySeconds)*daySeconds-offset-(days-1)*daySeconds;if(!Number.isFinite(r.from)||r.from<limit||r.from>=(r.at||now())||(state.preset==='custom'&&midnight(state.to)>midnight(date(now()))))state={preset:'today'};}}catch{state={preset:'today'};}
 $('date-range').onchange=()=>{if($('date-range').value==='custom'){$('custom-range').hidden=false;$('range-from').focus();}else choose({preset:$('date-range').value});};
 $('range-apply').onclick=()=>choose({preset:'custom',from:$('range-from').value,to:$('range-to').value});
 render();
})();
