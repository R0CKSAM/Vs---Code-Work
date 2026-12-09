'use strict';
(()=>{
 const $=id=>document.getElementById(id),ns='http://www.w3.org/2000/svg';
 const format=(n,decimals=0)=>new Intl.NumberFormat('en-IN',{maximumFractionDigits:decimals}).format(n);
 const time=t=>new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit'}).format(new Date(t*1000));
 const svgNode=(tag,attrs={},text)=>{const el=document.createElementNS(ns,tag);for(const [k,v]of Object.entries(attrs))el.setAttribute(k,String(v));if(text!==undefined)el.textContent=text;return el;};
 let data=null,filters=[],generation=0,controller=null;
 function color(label){if(label.startsWith('Remaining'))return '#8795a7';let hash=0;for(const c of label)hash=(hash*31+c.codePointAt(0))>>>0;return `hsl(${hash%360} 64% 62%)`;}
 function hideTips(){for(const el of document.querySelectorAll('.geo-card-tooltip'))ChartHover.hide(el);}
 function drawPlaytime(){
  const svg=$('geo-playtime-chart');svg.replaceChildren();svg.setAttribute('viewBox','0 0 250 250');
  const all=data.locations.filter(r=>r.playtime_minutes>0).sort((a,b)=>b.playtime_minutes-a.playtime_minutes||a.name.localeCompare(b.name));
  const limit=Number($('geo-top').value),selected=all.slice(0,limit).map(r=>({name:r.name,value:r.playtime_minutes}));
  if(all.length>limit)selected.push({name:'Remaining locations ('+(all.length-limit)+')',value:all.slice(limit).reduce((s,r)=>s+r.playtime_minutes,0)});
  const total=all.reduce((s,r)=>s+r.playtime_minutes,0),circumference=2*Math.PI*84;
  svg.append(svgNode('title',{},'Estimated playtime minutes by geography'),svgNode('circle',{cx:125,cy:125,r:84,fill:'none',stroke:'#e8edf4','stroke-width':31}));
  let offset=0;$('geo-playtime-legend').replaceChildren();
  for(const region of selected){
   const share=total?region.value/total:0,stroke=color(region.name);
   const circle=svgNode('circle',{cx:125,cy:125,r:84,fill:'none',stroke,'stroke-width':31,'stroke-dasharray':`${share*circumference} ${circumference}`,'stroke-dashoffset':-offset*circumference,transform:'rotate(-90 125 125)',tabindex:0,role:'img','aria-label':region.name+': '+format(region.value,1)+' minutes'});
   svg.append(circle);offset+=share;
   const row=document.createElement('tr'),name=document.createElement('td'),value=document.createElement('td'),percent=document.createElement('td');
   const swatch=document.createElement('span');swatch.className='geo-swatch';swatch.style.backgroundColor=stroke;
   const label=document.createElement('span');label.textContent=region.name;name.append(swatch,label);value.textContent=format(region.value,1);percent.textContent=format(share*100,1)+'%';row.append(name,value,percent);row.tabIndex=0;$('geo-playtime-legend').append(row);
   const details={title:region.name,value:format(region.value,1),label:'Estimated playtime minutes',rows:[{label:'Share of GEO playtime',value:format(share*100,1)+'%'}]},tip=$('geo-playtime-panel').querySelector('.geo-card-tooltip');
   ChartHover.bind(circle,tip,details,active=>row.classList.toggle('is-highlighted',active));ChartHover.bind(row,tip,details,active=>circle.classList.toggle('is-highlighted',active));
  }
  svg.append(svgNode('text',{x:125,y:124,'text-anchor':'middle',class:'geo-donut-value'},format(total,0)),svgNode('text',{x:125,y:146,'text-anchor':'middle',class:'geo-donut-unit'},'estimated minutes'));
  $('geo-playtime-empty').hidden=total>0;
  $('geo-playtime-total').textContent=format(data.totals.playtime_minutes,1)+' minutes';
  $('geo-playtime-note').textContent='Eligible numbered TS requests · HTTP 200/206 · non-empty state. '+format(data.totals.excluded_missing_state_minutes,1)+' estimated minutes without a state are excluded. Locations beyond the selected top list share one remaining-locations slice.';
  $('geo-playtime-panel').dataset.groups=String(all.length);
 }
 function drawUsers(){
  if(!data)return;
  const svg=$('geo-users-chart'),width=Math.max(280,$('geo-users-bars').clientWidth),limit=Number($('geo-top').value);
  const all=data.locations.filter(r=>r.unique_ips>0).sort((a,b)=>b.unique_ips-a.unique_ips||a.name.localeCompare(b.name)),selected=all.slice(0,limit);
  const height=Math.max(80,selected.length*48+8),maximum=selected[0]?.unique_ips||1;
  svg.replaceChildren();svg.setAttribute('viewBox',`0 0 ${width} ${height}`);svg.style.height=height+'px';
  svg.append(svgNode('title',{},'Distinct client IPs by geography. Counts are deduplicated within each location.'));
  selected.forEach((region,i)=>{
   const y=i*48+7,label=region.name.length>(width-100)/7?region.name.slice(0,Math.max(12,Math.floor((width-100)/7)-1))+'…':region.name;
   svg.append(svgNode('text',{x:2,y:y+12,class:'geo-bar-label'},label),svgNode('text',{x:width-5,y:y+12,'text-anchor':'end',class:'geo-bar-value'},format(region.unique_ips)));
   const rect=svgNode('rect',{x:3,y:y+23,width:Math.max(2,region.unique_ips/maximum*(width-9)),height:11,rx:3,fill:color(region.name),tabindex:0,role:'img','aria-label':region.name+': '+format(region.unique_ips)+' unique IPs'});
   svg.append(rect);ChartHover.bar(svg,rect,$('geo-users-panel').querySelector('.geo-card-tooltip'),{title:region.name,value:format(region.unique_ips),label:'Unique client IPs',rows:[{label:'HTTP 200/206 requests',value:format(region.successful_requests)}]});
  });
  $('geo-users-total').textContent=format(data.totals.unique_ips)+' overall unique IPs';
  $('geo-users-empty').hidden=selected.length>0;
  $('geo-users-note').textContent='Showing '+selected.length+' of '+all.length+' locations with IP data. Counts use HTTP 200/206 requests. The same IP can appear in multiple locations; the overall total is deduplicated separately.';
  $('geo-users-panel').dataset.groups=String(all.length);
 }
 function renderTable(){
  $('geo-table-body').replaceChildren();if(!data||!$('geo-details').open)return;
  const fragment=document.createDocumentFragment();
  for(const r of data.locations.slice(0,1000)){const row=document.createElement('tr');for(const value of [r.country||'Unknown',r.state||'Unknown',r.city||'Unknown',format(r.playtime_minutes,1),format(r.unique_ips),format(r.successful_requests),format(r.requests)]){const cell=document.createElement('td');cell.textContent=value;row.append(cell);}fragment.append(row);}
  $('geo-table-body').append(fragment);$('geo-table-note').textContent=data.locations.length>1000?'Showing the first 1,000 locations. Download CSV for all '+format(data.locations.length)+'.':format(data.locations.length)+' location groups.';
 }
 function render(){
  hideTips();
  const totals=data.totals,n=totals.successful_requests,missing=totals.missing_geo_requests;
  const coverage=level=>n?format((1-missing[level]/n)*100,1)+'%':'N/A';
  $('geo-meta').textContent=data.level.charAt(0).toUpperCase()+data.level.slice(1)+' grouping · '+time(data.from_ts)+'–'+time(data.to_ts_exclusive)+' IST · '+format(n)+' HTTP 200/206 requests · '+format(data.locations.length)+' locations';
  $('geo-coverage').textContent='Reported location coverage: country '+coverage('country')+' · state '+coverage('state')+' · city '+coverage('city')+'. Missing fields remain visible as Unknown / not reported. No external GeoIP lookup is applied.';
  $('geo-info-summary').textContent=data.level.charAt(0).toUpperCase()+data.level.slice(1)+' coverage '+coverage(data.level)+' · Data notes';
  $('geo-trends').dataset.filtercount=String(filters.length);$('geo-trends').dataset.level=data.level;
  $('geo-export').disabled=!data.locations.length;drawPlaytime();drawUsers();renderTable();
 }
 async function refresh(nextFilters,end){
  const finishLoading=DashboardLoading.begin('Loading geography insights',$('view-geo'));
  filters=JSON.parse(JSON.stringify(nextFilters));const current=++generation;
  controller?.abort();const activeController=controller=new AbortController(),timer=setTimeout(()=>activeController.abort(),60000);
  $('geo-error').hidden=true;
  try{
   const args={filters:JSON.stringify(filters),level:$('geo-level').value,window:$('geo-window').value};if(end)args.at=String(end);
   const response=await fetch('/api/geo?'+new URLSearchParams(args),{signal:activeController.signal}),result=await response.json();if(!response.ok)throw Error(result.error||'Could not load geography data.');
   if(current!==generation)return;data=result;render();
  }catch(error){if(current!==generation)return;$('geo-error').hidden=false;$('geo-error').textContent='Geo charts could not refresh. '+(error.name==='AbortError'?'Request timed out.':error.message)+' Use Refresh now to retry. Any displayed values are from the last successful refresh.';}
  finally{clearTimeout(timer);finishLoading();}
 }
 function invalidate(nextFilters){
  if(nextFilters)filters=JSON.parse(JSON.stringify(nextFilters));generation++;controller?.abort();data=null;
  $('geo-playtime-chart').replaceChildren();$('geo-users-chart').replaceChildren();$('geo-playtime-legend').replaceChildren();$('geo-table-body').replaceChildren();$('geo-export').disabled=true;hideTips();
  $('geo-playtime-total').textContent='Loading…';$('geo-users-total').textContent='Loading…';
 }
 for(const id of ['geo-level','geo-window'])$(id).onchange=()=>{invalidate();refresh(filters);};
 $('geo-top').onchange=()=>{if(data){drawPlaytime();drawUsers();}};
 $('geo-details').ontoggle=renderTable;
 $('geo-trends').onpointerleave=()=>{hideTips();};
 $('geo-trends').onkeydown=event=>{if(event.key==='Escape')hideTips();};
 new ResizeObserver(()=>drawUsers()).observe($('geo-users-bars'));
 const cell=value=>{let text=String(value??'');if(/^\s*[=+\-@]/.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"';};
 $('geo-export').onclick=()=>{
  if(!data)return;const lines=[['country','state','city','estimated_playtime_minutes','unique_client_ips','http_200_206_requests','all_http_requests'].map(cell).join(',')];
  for(const r of data.locations)lines.push([r.country,r.state,r.city,r.playtime_minutes,r.unique_ips,r.successful_requests,r.requests].map(cell).join(','));
  const url=URL.createObjectURL(new Blob(['\uFEFF'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download=`STREAM_geo_${data.level}_${data.day}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
 };
 window.GeoCharts={refresh,invalidate};
})();
