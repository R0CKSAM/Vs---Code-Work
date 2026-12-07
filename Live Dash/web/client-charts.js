'use strict';
(()=>{
 const $=id=>document.getElementById(id),ns='http://www.w3.org/2000/svg';
 const format=n=>new Intl.NumberFormat('en-IN').format(n);
 const time=t=>new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit'}).format(new Date(t*1000));
 const node=(tag,attrs={},text)=>{const el=document.createElementNS(ns,tag);for(const [key,value]of Object.entries(attrs))el.setAttribute(key,String(value));if(text!==undefined)el.textContent=text;return el;};
 let data=null,filters=[],generation=0,controller=null;
 function hideTips(){for(const el of $('client-trends').querySelectorAll('.geo-card-tooltip'))el.hidden=true;}
 function draw(kind,rows){
  const svg=$(kind+'-ips-chart'),width=Math.max(260,$(kind+'-ips-bars').clientWidth),selected=rows.filter(r=>r.unique_cliip>0),height=Math.max(80,selected.length*48+8),maximum=selected[0]?.unique_cliip||1;
  svg.replaceChildren();svg.setAttribute('viewBox',`0 0 ${width} ${height}`);svg.style.height=height+'px';
  svg.append(node('title',{},'Exact distinct cliIP per '+(kind==='os'?'operating system':'platform')));
  selected.forEach((row,i)=>{
   const y=i*48+7,limit=Math.max(12,Math.floor((width-100)/7)),label=row.name.length>limit?row.name.slice(0,limit-1)+'…':row.name;
   svg.append(node('text',{x:2,y:y+12,class:'geo-bar-label'},label),node('text',{x:width-5,y:y+12,'text-anchor':'end',class:'geo-bar-value'},format(row.unique_cliip)));
   const bar=node('rect',{x:3,y:y+23,width:Math.max(2,row.unique_cliip/maximum*(width-9)),height:11,rx:3,fill:row.name==='Unknown UA'?'#8795a7':kind==='os'?'#e96522':'#245d91',tabindex:0,role:'img','aria-label':row.name+': '+format(row.unique_cliip)+' unique client IPs'});
   const tip=()=>{hideTips();const el=$(kind+'-ips-panel').querySelector('.geo-card-tooltip');el.textContent=row.name+' · '+format(row.unique_cliip)+' distinct cliIP · '+format(row.requests)+' requests';el.hidden=false;};
   bar.onpointerenter=tip;bar.onfocus=tip;bar.append(node('title',{},row.name+': '+format(row.unique_cliip)+' unique client IPs'));svg.append(bar);
  });
  $(kind+'-ips-empty').hidden=selected.length>0;
  $(kind+'-ips-panel').dataset.groups=String(selected.length);
  let note=$(kind+'-ips-panel').querySelector('.geo-note');if(!note){note=document.createElement('p');note.className='geo-note';$(kind+'-ips-panel').append(note);}note.textContent=selected.length+' categories with IP data. Scroll inside the chart to see the complete list.';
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
  filters=JSON.parse(JSON.stringify(nextFilters));const current=++generation;controller?.abort();const active=controller=new AbortController(),timer=setTimeout(()=>active.abort(),60000);
  $('client-error').hidden=true;
  try{
   const args={filters:JSON.stringify(filters),window:$('client-window').value};if(end)args.at=String(end);
   const response=await fetch('/api/clients?'+new URLSearchParams(args),{signal:active.signal}),result=await response.json();if(!response.ok)throw Error(result.error||'Could not load platform and OS data.');
   if(current!==generation)return;data=result;render();
  }catch(error){if(current!==generation)return;$('client-error').hidden=false;$('client-error').textContent='Platform and OS charts could not refresh. '+(error.name==='AbortError'?'Request timed out.':error.message)+' Use Refresh now to retry. Displayed values are from the last successful refresh.';}
  finally{clearTimeout(timer);}
 }
 function invalidate(nextFilters){
  if(nextFilters)filters=JSON.parse(JSON.stringify(nextFilters));generation++;controller?.abort();data=null;hideTips();
  for(const kind of ['platform','os']){$(kind+'-ips-chart').replaceChildren();$(kind+'-ips-empty').hidden=true;}
  $('client-export').disabled=true;$('client-meta').textContent='Loading platform and OS insights…';$('client-coverage').textContent='';
 }
 $('client-window').onchange=()=>{invalidate();refresh(filters);};
 $('client-trends').onpointerleave=hideTips;$('client-trends').onkeydown=event=>{if(event.key==='Escape')hideTips();};
 new ResizeObserver(()=>{if(data){draw('platform',data.platforms);draw('os',data.operating_systems);}}).observe($('platform-ips-bars'));
 const cell=value=>{let text=String(value??'');if(/^\s*[=+\-@]/.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"';};
 $('client-export').onclick=()=>{
  if(!data)return;const lines=[['dimension','category','unique_cliip','requests'].map(cell).join(',')];
  for(const [dimension,rows]of [['platform',data.platforms],['os',data.operating_systems]])for(const r of rows)lines.push([dimension,r.name,r.unique_cliip,r.requests].map(cell).join(','));
  const url=URL.createObjectURL(new Blob(['\uFEFF'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download=`STREAM_cliIP_platform_OS_${data.day}_${$('client-window').value}s.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
 };
 window.ClientCharts={refresh,invalidate};
})();
