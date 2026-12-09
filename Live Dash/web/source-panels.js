'use strict';
(()=>{
 const $=id=>document.getElementById(id),{node,format}=PanelPlots;
 const specs=[['device-series',4,1,60],['device-series',67,1,300],['session-series',39,2,60],['session-series',69,2,300],['views-series',3,3,60],['views-series',70,6,300],['ip-series',9,4,60],['ip-series',71,4,300],['ipua-series',38,5,60],['ipua-series',72,5,300],['viewership',17,7,60]];
 const source=new Map(GRAFANA_SOURCE_LAYOUT.rows.flatMap(r=>r.panels).map(p=>[p.id,p]));
 const panels=[],time=t=>new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit'}).format(new Date(t*1000));
 let data=null,serial=0,controller=null,pending=null,pendingKey='';
 function csv(name,rows){const cell=v=>{let t=String(v??'');if(/^\s*[=+@-]/.test(t))t="'"+t;return '"'+t.replaceAll('"','""')+'"';};const u=URL.createObjectURL(new Blob(['\uFEFF'+rows.map(r=>r.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),5000);}
 for(const[group,id,column,step]of specs){
  const section=document.createElement('section');section.className='panel source-series';section.dataset.grafanaPanel=id;
  section.style.setProperty('--series-color',step===300?'#f2cc0c':'#73bf69');
  section.innerHTML='<div class="section-head"><div><h2></h2><p class="small source-definition"></p></div><div class="chart-controls"><label>Show<select><option value="0">Today</option><option value="3600">Last hour</option><option value="10800">Last 3 hours</option><option value="21600">Last 6 hours</option></select></label><span class="source-step"></span><button class="secondary" disabled>Download CSV</button></div></div><div class="source-series-plot"><svg tabindex="0" role="img"></svg><div class="chart-tooltip" role="tooltip" hidden></div><p class="chart-empty">Waiting for data...</p></div><p class="small source-series-summary"></p><details class="chart-table"><summary>View graph data</summary><div><table><thead><tr><th>Time (IST)</th><th>Value</th></tr></thead><tbody></tbody></table></div></details>';
  const title=source.get(id).title.trim();section.querySelector('h2').textContent=title;
  section.querySelector('select').setAttribute('aria-label','Time range: '+title);
  const description=id===70?'Source Grafana panel counts all requests here, while its per-minute Views panel counts master manifests.':step===300?'Sum of five present minute counts, at the fifth minute. Not a five-minute distinct count.':id===17?'Six seconds per numbered TS request · HTTP 200 / 206.':'Exact non-empty IDs per minute; views count master manifests. Missing minutes remain gaps.';
  section.querySelector('.source-definition').textContent=description;section.querySelector('.source-step').textContent=step===300?'5-minute sum':'1 minute';
  const svg=section.querySelector('svg');svg.setAttribute('aria-label',title);const tooltip=section.querySelector('[role=tooltip]');tooltip.id='source-tooltip-'+id;svg.setAttribute('aria-describedby',tooltip.id);
  (id===17?$('source-viewership-minutes'):$('source-'+group)).append(section);
  const p={group,id,column,step,section,svg,tooltip,title,select:section.querySelector('select'),empty:section.querySelector('.chart-empty'),selected:0,visible:[]};panels.push(p);
  p.select.onchange=()=>draw(p);section.querySelector('button').onclick=()=>csv('STREAM_panel_'+id+'_'+data.day+'.csv',[['time_ist','value','source_panel','provisional'],...points(p).map(v=>[data.day+' '+time(v[0]),v[column],id,v[0]+step>data.to_ts_exclusive-300])]);
  section.querySelector('details').ontoggle=()=>table(p);svg.onkeydown=e=>{if(e.key==='Escape')ChartHover.hide(tooltip);else if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();inspect(p,e.key==='Home'?0:e.key==='End'?p.visible.length-1:p.selected+(e.key==='ArrowRight'?1:-1));}};
  svg.onfocus=()=>inspect(p,p.selected);svg.onblur=()=>ChartHover.hide(tooltip);svg.onpointerleave=()=>ChartHover.hide(tooltip);
  new ResizeObserver(()=>{if(data)draw(p);}).observe(section.querySelector('.source-series-plot'));
 }
 function points(p){if(!data)return [];const start=p.select.value==='0'?data.from_ts:Math.max(data.from_ts,data.to_ts_exclusive-Number(p.select.value));return (p.step===60?data.minute:data.five_minute).filter(v=>v[0]>=start&&v[0]<=data.to_ts_exclusive+60);}
 function inspect(p,index){
  if(!data||!p.visible?.length)return;p.selected=Math.max(0,Math.min(p.visible.length-1,index));const v=p.visible[p.selected],x=p.x(v[0]),y=p.y(v[p.column]);
  const cursor=p.svg.querySelector('.source-cursor');cursor.setAttribute('x1',x);cursor.setAttribute('x2',x);cursor.style.opacity=1;
  p.tooltip._clearHighlight=()=>{cursor.style.opacity=0;};ChartHover.show(p.tooltip,{title:time(v[0])+' IST',value:format(v[p.column],p.column===7?1:0),label:p.title, note:v[0]+p.step>data.to_ts_exclusive-300?'Provisional · recent S3 logs may still arrive':''},ChartHover.point(p.svg,x,y));
 }
 function draw(p){
  if(!data)return;const values=points(p),svg=p.svg,width=Math.max(320,svg.parentElement.clientWidth),height=230,left=56,right=20,top=20,bottom=35;
  p.visible=values;ChartHover.hide(p.tooltip);svg.replaceChildren();svg.setAttribute('viewBox',`0 0 ${width} ${height}`);
  const start=p.select.value==='0'?data.from_ts:Math.max(data.from_ts,data.to_ts_exclusive-Number(p.select.value)),end=Math.max(data.to_ts_exclusive,values.at(-1)?.[0]||0),max=Math.max(1,...values.map(v=>v[p.column]));
  p.x=t=>left+(t-start)/Math.max(1,end-start)*(width-left-right);p.y=v=>top+(1-v/max)*(height-top-bottom);
  svg.append(node('title',{},p.title));
  for(let i=0;i<=4;i++){const y=p.y(max*i/4);svg.append(node('line',{x1:left,x2:width-right,y1:y,y2:y,class:'chart-grid'}),node('text',{x:left-8,y:y+4,'text-anchor':'end',class:'chart-axis'},format(max*i/4,max<4?1:0)));}
  const ticks=width<600?3:6;for(let i=0;i<=ticks;i++)svg.append(node('text',{x:left+(width-left-right)*i/ticks,y:height-10,'text-anchor':i===0?'start':i===ticks?'end':'middle',class:'chart-axis'},time(start+(end-start)*i/ticks)));
  const groups=[];let group=[];
  for(const v of values){if(group.length&&v[0]-group.at(-1)[0]>p.step){groups.push(group);group=[];}group.push(v);}if(group.length)groups.push(group);
  for(const group of groups){const d=group.map((v,i)=>(i?'L':'M')+p.x(v[0]).toFixed(1)+','+p.y(v[p.column]).toFixed(1)).join(' ');if(group.length===1)svg.append(node('circle',{cx:p.x(group[0][0]),cy:p.y(group[0][p.column]),r:2.5,class:'chart-point'}));else svg.append(node('path',{d:d+` L${p.x(group.at(-1)[0])},${height-bottom} L${p.x(group[0][0])},${height-bottom} Z`,class:'chart-area'}),node('path',{d,class:'chart-line'}));}
  svg.append(node('line',{x1:left,x2:left,y1:top,y2:height-bottom,class:'chart-cursor source-cursor',style:'opacity:0'}));
  svg.onpointermove=e=>{if(!values.length)return;const b=svg.getBoundingClientRect(),t=start+((e.clientX-b.left)/b.width*width-left)/(width-left-right)*(end-start);let best=0;for(let i=1;i<values.length;i++)if(Math.abs(values[i][0]-t)<Math.abs(values[best][0]-t))best=i;inspect(p,best);};svg.onpointerdown=svg.onpointermove;
  p.empty.hidden=!!values.length;p.empty.textContent=p.step===300?'No bucket has five present minutes in this range.':'No matching requests loaded for this range.';
  p.section.querySelector('button').disabled=!values.length;p.section.querySelector('.source-series-summary').textContent=`${time(start)}–${time(end)} IST · ${values.length} points · ${p.step===300?'source cumulative buckets':'minute buckets'} · recent five minutes provisional`;
  table(p);
 }
 function table(p){const body=p.section.querySelector('tbody');body.replaceChildren();if(!p.section.querySelector('details').open)return;for(const v of points(p).slice(0,500)){const tr=document.createElement('tr');for(const s of [time(v[0]),format(v[p.column],p.column===7?1:0)]){const td=document.createElement('td');td.textContent=s;tr.append(td);}body.append(tr);}}
 const statSpecs=[[13,'hours','hours'],[22,'avg_minutes','minutes'],[14,'segments',''],[15,'bandwidth_bytes','bytes']];
 for(const[id,key,unit]of statSpecs){const card=document.createElement('article');card.className='source-stat';card.dataset.grafanaPanel=id;const h=document.createElement('h2');h.textContent=source.get(id).title;const value=document.createElement('div');value.className='number';value.id='source-stat-'+key;value.textContent='—';card.append(h,value);$('viewership-summary').append(card);}
 function render(){
  for(const p of panels)draw(p);
  for(const[id,key,unit]of statSpecs){let value=data.summary[key],label=unit;if(key==='bandwidth_bytes'){const units=['B','KiB','MiB','GiB','TiB'];let i=0;while(value>=1024&&i<4){value/=1024;i++;}label=units[i];}const text=value===null?'N/A':format(value,key==='segments'?0:2),el=$('source-stat-'+key);el.textContent=text;el.style.setProperty('--number-width',Math.max(1,text.length*.62));const span=document.createElement('span');span.className='unit';span.textContent=label;el.append(span);}
  $('popular-rows').replaceChildren();for(const r of data.content.slice(0,1000)){const tr=document.createElement('tr');for(const v of [r.title,format(r.ips),format(r.devices),format(r.sessions),format(r.views)]){const td=document.createElement('td');td.textContent=v;tr.append(td);}$('popular-rows').append(tr);}
  $('popular-note').textContent=data.content.length?`${data.content.length} titles · successful manifests with channel_name and content_title. ${data.content_truncated?'Top 5,000 returned. ':''}Table shows up to 1,000; CSV includes all returned rows.`:'No matching manifest requests with both channel and content title. Missing titles are not invented.';$('popular-csv').disabled=!data.content.length;
 }
 $('popular-csv').onclick=()=>csv('STREAM_popular_content_'+data.day+'.csv',[['content_title','unique_ips','unique_devices','session_ids','views'],...data.content.map(r=>[r.title,r.ips,r.devices,r.sessions,r.views])]);
 async function refresh(filters,end){
  const key=JSON.stringify([filters,end]);if(pending&&pendingKey===key)return pending;
  const current=++serial;controller?.abort();const active=controller=new AbortController();pendingKey=key;
  const timer=setTimeout(()=>active.abort(),60000);
  const groups=['device-series','session-series','views-series','ip-series','ipua-series','viewership'].map(id=>$('view-'+id)).filter(s=>s.open),releases=groups.map(s=>DashboardLoading.begin('Loading graph parameters',s));
  pending=(async()=>{try{const q={filters:JSON.stringify(filters)};if(end)q.at=end;const r=await fetch('/api/source-panels?'+new URLSearchParams(q),{signal:active.signal}),value=await r.json();if(!r.ok)throw Error(value.error||'Could not load source panels');if(current!==serial)return;data=value;for(const el of document.querySelectorAll('.source-panel-error'))el.remove();render();}catch(e){if(current!==serial)return;for(const s of groups){let error=s.querySelector('.source-panel-error');if(!error){error=document.createElement('p');error.className='error source-panel-error';s.querySelector('.section-content').prepend(error);}error.textContent='Could not refresh graph parameters. '+(e.name==='AbortError'?'Request timed out.':e.message)+' Use Refresh now to retry.'+(data?' Values shown are from the last successful refresh.':'');}}finally{clearTimeout(timer);for(const release of releases)release();if(current===serial)pending=null;}})();return pending;
 }
 function invalidate(){serial++;controller?.abort();pending=null;data=null;for(const p of panels){p.visible=[];ChartHover.hide(p.tooltip);p.svg.replaceChildren();p.empty.hidden=false;p.empty.textContent='Updating for your filters...';p.section.querySelector('.source-series-summary').textContent='';p.section.querySelector('tbody').replaceChildren();p.section.querySelector('button').disabled=true;}for(const[,key]of statSpecs)$('source-stat-'+key).textContent='…';$('popular-rows').replaceChildren();$('popular-note').textContent='Updating for your filters...';$('popular-csv').disabled=true;}
 window.GrafanaPanels={refresh,invalidate};
})();
