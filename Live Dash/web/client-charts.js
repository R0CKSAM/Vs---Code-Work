'use strict';
(()=>{
 const $=id=>document.getElementById(id),ns='http://www.w3.org/2000/svg';
 const format=n=>new Intl.NumberFormat('en-IN').format(n);
 const time=t=>new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit'}).format(new Date(t*1000));
 const node=(tag,attrs={},text)=>{const el=document.createElementNS(ns,tag);for(const [key,value]of Object.entries(attrs))el.setAttribute(key,String(value));if(text!==undefined)el.textContent=text;return el;};
 let data=null,filters=[],generation=0,controller=null;
 function hideTips(){for(const id of ['platform-devices','os-devices','platform-ips','os-ips'])ChartHover.hide($(id+'-panel').querySelector('.geo-card-tooltip'));}
 function draw(kind,rows){
  for(const metric of ['devices','ips']){
   const field=metric==='devices'?'unique_devices':'unique_cliip';
   PanelPlots.donut(kind+'-'+metric,rows.map(r=>({name:r.name,value:r[field]||0})),{label:metric==='devices'?'device IDs':'unique IPs',total:data.totals[field]||0});
  }
 }
 function render(){
  hideTips();draw('platform',data.platforms);draw('os',data.operating_systems);
  const totals=data.totals,coverage=totals.requests?((1-totals.requests_missing_ua/totals.requests)*100).toFixed(1)+'%':'N/A';
  $('client-meta').textContent=format(totals.unique_cliip)+' overall distinct cliIP · '+time(data.from_ts)+'–'+time(data.to_ts_exclusive)+' IST · '+format(totals.requests)+' matching requests';
  const matched=totals.requests?((totals.lookup_matched_requests/totals.requests)*100).toFixed(1)+'%':'N/A';
  $('client-coverage').textContent='Reported User Agent coverage: '+coverage+'. Local ETL lookup matches '+matched+' of matching requests. Labels use '+data.classification.source+'. '+(data.classification.warning||'New UAs fall back to the existing rules; no decoding API is called.');
  $('client-info-summary').textContent='UA coverage '+coverage+' · Data notes';
  if(data.classification.warning)$('client-info').open=true;
  $('client-trends').dataset.filtercount=String(filters.length);$('client-trends').dataset.window=$('client-window').value;
  $('client-export').disabled=!totals.requests;
 }
 async function refresh(nextFilters,end){
  const releases=['view-playtime','view-playtime-ip'].map($).filter(s=>s.open).map(s=>DashboardLoading.begin('Loading platforms and operating systems',s));
  const finishLoading=()=>releases.forEach(release=>release());
  filters=JSON.parse(JSON.stringify(nextFilters));const current=++generation;controller?.abort();const active=controller=new AbortController(),timer=setTimeout(()=>active.abort(),60000);
  $('client-error').hidden=true;
  try{
   const args={filters:JSON.stringify(filters),window:$('client-window').value};if(end)args.at=String(end);
   const response=await fetch('/api/clients?'+new URLSearchParams(args),{signal:active.signal}),result=await response.json();if(!response.ok)throw Error(result.error||'Could not load platform and OS data.');
   if(current!==generation)return;data=result;render();
  }catch(error){if(current!==generation)return;$('client-error').hidden=false;$('client-error').textContent='Platform and OS charts could not refresh. '+(error.name==='AbortError'?'Request timed out.':error.message)+' Use Refresh now to retry. Displayed values are from the last successful refresh.';}
  finally{clearTimeout(timer);finishLoading();}
 }
 function invalidate(nextFilters){
  if(nextFilters)filters=JSON.parse(JSON.stringify(nextFilters));generation++;controller?.abort();data=null;hideTips();
  for(const kind of ['platform','os'])for(const metric of ['devices','ips']){$(kind+'-'+metric+'-chart').replaceChildren();$(kind+'-'+metric+'-legend').replaceChildren();$(kind+'-'+metric+'-empty').hidden=true;$(kind+'-'+metric+'-total').textContent='Loading…';$(kind+'-'+metric+'-note').textContent='';}
  $('client-export').disabled=true;$('client-meta').textContent='Loading platform and OS insights…';$('client-coverage').textContent='';
 }
 $('client-window').onchange=()=>{invalidate();refresh(filters);};
 $('client-trends').onpointerleave=hideTips;$('client-trends').onkeydown=event=>{if(event.key==='Escape')hideTips();};
 new ResizeObserver(()=>{if(data){draw('platform',data.platforms);draw('os',data.operating_systems);}}).observe($('platform-ips-bars'));
 const cell=value=>{let text=String(value??'');if(/^\s*[=+\-@]/.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"';};
 $('client-export').onclick=()=>{
  if(!data)return;const lines=[['dimension','category','unique_cliip','unique_devices','requests'].map(cell).join(',')];
  for(const [dimension,rows]of [['platform',data.platforms],['os',data.operating_systems]])for(const r of rows)lines.push([dimension,r.name,r.unique_cliip,r.unique_devices,r.requests].map(cell).join(','));
  const url=URL.createObjectURL(new Blob(['\uFEFF'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download=`STREAM_cliIP_platform_OS_${data.day}_${$('client-window').value}s.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
 };
 window.ClientCharts={refresh,invalidate};
})();
