'use strict';
(()=>{
 const $=id=>document.getElementById(id),ns='http://www.w3.org/2000/svg';
 const time=t=>new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit'}).format(new Date(t*1000));
 const format=(n,minutes=false)=>new Intl.NumberFormat('en-IN',{maximumFractionDigits:minutes?1:0}).format(n);
 const specs=[{id:'playtime',title:'Playtime by Channel',column:2,total:'total_minutes',unit:'mins',description:'Estimated playtime minutes in each interval · 6 seconds per eligible TS request.'},
              {id:'channel-users',title:'Total Users (Based on Uniq IP)',column:1,total:'total_users',unit:'IPs',description:'Unique IPs per channel in each interval. Legend totals are deduplicated across the selected range.'}];
 let data=null,filters=[],generation=0,controller=null;
 const panels=new Map();
 const svgNode=(tag,attrs={},text)=>{const el=document.createElementNS(ns,tag);for(const [k,v]of Object.entries(attrs))el.setAttribute(k,String(v));if(text!==undefined)el.textContent=text;return el;};
 function color(name){const primary={'India TV':'#e0a1b0','Veto VOD':'#5794f2','India TV SpeedNews':'#ff9830','Other':'#9ba8bc'};if(Object.hasOwn(primary,name))return primary[name];let hash=0;for(const c of name)hash=(hash*31+c.codePointAt(0))>>>0;return `hsl(${hash%360} 64% ${60+(hash%7)}%)`;}
 for(const spec of specs){
  const section=document.createElement('section');section.id=spec.id+'-panel';section.className='panel multi-panel';section.dataset.grafanaPanel=spec.id==='playtime'?'34':'68';
  section.innerHTML=`<div class="section-head"><div><h2>${spec.title}</h2><p>${spec.description}</p></div><span class="multi-count"></span></div>
   <div class="multi-layout"><div class="multi-plot"><svg role="img" tabindex="0" aria-label="${spec.title} over time"></svg><div class="multi-tooltip" hidden></div><p class="multi-empty">Loading channel data…</p></div>
   <aside class="multi-legend" aria-label="${spec.title} legend"><div class="legend-actions"><button class="secondary show-all">Show all</button><button class="secondary hide-all">Hide all</button></div>
    <label class="legend-search-label">Find a channel<input class="legend-search" type="search" placeholder="Search channels" aria-label="Search ${spec.title} channels"></label>
    <div class="legend-scroll"><table><thead><tr><th>Channel</th><th>${spec.id==='playtime'?'Total minutes':'Unique IPs'}</th><th><span class="sr-only">Isolate</span></th></tr></thead><tbody></tbody></table></div></aside></div>
   <p class="small">Click a channel name to hide/show it. <b>Only</b> isolates one channel. The newest five minutes are provisional while S3 logs arrive.</p>`;
  $('channel-trend-panels').append(section);
  const panel={...spec,section,plot:section.querySelector('.multi-plot'),svg:section.querySelector('svg'),tooltip:section.querySelector('.multi-tooltip'),empty:section.querySelector('.multi-empty'),body:section.querySelector('tbody'),hidden:new Set(),search:'',bucket:0};
  panels.set(spec.id,panel);
  panel.tooltip.id=spec.id+'-tooltip';panel.svg.setAttribute('aria-describedby',panel.tooltip.id);
  panel.svg.addEventListener('focus',()=>panel.showFocused?.());
  panel.svg.addEventListener('blur',()=>ChartHover.hide(panel.tooltip));
  section.querySelector('.show-all').onclick=()=>{panel.hidden.clear();renderLegend(panel);draw(panel);};
  section.querySelector('.hide-all').onclick=()=>{for(const c of data?.channels||[])panel.hidden.add(c.name);renderLegend(panel);draw(panel);};
  section.querySelector('.legend-search').oninput=event=>{panel.search=event.target.value;renderLegend(panel);};
  new ResizeObserver(()=>draw(panel)).observe(panel.plot);
 }
 const shown=panel=>(data?.channels||[]).filter(c=>!panel.hidden.has(c.name));
 function highlight(panel,name){
  panel.svg.classList.toggle('has-highlight',!!name);
  for(const path of panel.svg.querySelectorAll('[data-channel]'))path.classList.toggle('series-active',path.getAttribute('data-channel')===name);
 }
 function renderLegend(panel){
  if(!data)return;
  panel.body.replaceChildren();
  const channels=[...data.channels].sort((a,b)=>b[panel.total]-a[panel.total]||a.name.localeCompare(b.name));
  for(const channel of channels){
   if(!channel.name.toLocaleLowerCase().includes(panel.search.toLocaleLowerCase()))continue;
   const row=document.createElement('tr'),nameCell=document.createElement('td'),totalCell=document.createElement('td'),actionCell=document.createElement('td');
   const toggle=document.createElement('button');toggle.className='legend-toggle';toggle.setAttribute('aria-pressed',String(!panel.hidden.has(channel.name)));toggle.setAttribute('aria-label','Show or hide '+channel.name+' in '+panel.title);
   const swatch=document.createElement('span');swatch.className='channel-swatch';swatch.style.backgroundColor=color(channel.name);swatch.setAttribute('aria-hidden','true');
   const name=document.createElement('span');name.textContent=channel.name;toggle.append(swatch,name);toggle.title=channel.name;
   toggle.onclick=()=>{panel.hidden.has(channel.name)?panel.hidden.delete(channel.name):panel.hidden.add(channel.name);renderLegend(panel);draw(panel);};nameCell.append(toggle);
   totalCell.textContent=format(channel[panel.total],panel.id==='playtime');totalCell.title=panel.id==='playtime'?'Estimated playtime minutes across this range':'Distinct IPs for this channel across the selected range';
   const only=document.createElement('button');only.className='legend-only';only.textContent='Only';only.setAttribute('aria-label','Show only '+channel.name+' in '+panel.title);
   only.onclick=()=>{panel.hidden=new Set(data.channels.filter(c=>c.name!==channel.name).map(c=>c.name));renderLegend(panel);draw(panel);};actionCell.append(only);
   row.className=panel.hidden.has(channel.name)?'channel-hidden':'';row.append(nameCell,totalCell,actionCell);panel.body.append(row);
   row.onpointerenter=()=>highlight(panel,channel.name);row.onpointerleave=()=>highlight(panel,null);
   row.addEventListener('focusin',()=>highlight(panel,channel.name));row.addEventListener('focusout',()=>highlight(panel,null));
  }
  const visible=shown(panel).length;panel.section.querySelector('.multi-count').textContent=visible+' / '+data.channels.length+' channels visible';
  panel.section.dataset.visible=String(visible);
 }
 function draw(panel){
  if(!data)return;
  const width=Math.max(310,panel.plot.clientWidth),height=310,left=panel.id==='playtime'?66:56,right=18,top=26,bottom=42,w=width-left-right,h=height-top-bottom;
  const start=data.from_ts,end=data.to_ts_exclusive,span=Math.max(1,end-start),visible=shown(panel);
  let maximum=0;for(const channel of visible)for(const p of channel.points)maximum=Math.max(maximum,p[panel.column]);
  const step=maximum?Math.pow(10,Math.floor(Math.log10(maximum/4||1))):1;
  const ceiling=Math.max(panel.id==='playtime'?0.4:4,Math.ceil(maximum/(step*4))*step*4);
  const x=t=>left+(t-start)/span*w,y=value=>top+h-value/ceiling*h;
  ChartHover.hide(panel.tooltip);highlight(panel,null);panel.svg.setAttribute('data-chart-hover-target','');
  panel.svg.setAttribute('viewBox',`0 0 ${width} ${height}`);panel.svg.replaceChildren();
  panel.svg.append(svgNode('title',{},panel.title),svgNode('desc',{},'One line per channel. Use the legend buttons to show, hide or isolate channels. Times are IST. Data for the newest five minutes is provisional.'));
  panel.svg.append(svgNode('rect',{x:x(Math.max(start,end-300)),y:top,width:x(end)-x(Math.max(start,end-300)),height:h,class:'chart-provisional-band'}));
  for(let i=0;i<=4;i++){
   const yy=top+h-h*i/4;
   panel.svg.append(svgNode('line',{x1:left,x2:width-right,y1:yy,y2:yy,class:'chart-grid'}),svgNode('text',{x:left-9,y:yy+4,'text-anchor':'end',class:'chart-axis'},format(ceiling*i/4,panel.id==='playtime')));
  }
  const ticks=width<500?3:6;
  for(let i=0;i<=ticks;i++)panel.svg.append(svgNode('text',{x:left+w*i/ticks,y:height-12,'text-anchor':i===0?'start':i===ticks?'end':'middle',class:'chart-axis'},time(start+span*i/ticks)));
  let paths=0;
  // Draw smaller totals last so low-volume channel traces remain visible.
  const ordered=[...visible].sort((a,b)=>b[panel.total]-a[panel.total]);
  for(const channel of ordered){
   const segments=[];let segment=[],last=null;
   for(const p of channel.points){if(last!==null&&p[0]-last>data.interval_seconds){segments.push(segment);segment=[];}segment.push(p);last=p[0];}
   if(segment.length)segments.push(segment);
   for(const points of segments){
    const stroke=color(channel.name);
    if(points.length===1){panel.svg.append(svgNode('circle',{cx:Math.max(left,x(points[0][0])),cy:y(points[0][panel.column]),r:2,fill:stroke,class:'multi-point'}));continue;}
    const line=points.map((p,i)=>(i?'L':'M')+Math.max(left,x(p[0])).toFixed(1)+','+y(p[panel.column]).toFixed(1)).join(' ');
    if(visible.length===1||channel===ordered[0])panel.svg.append(svgNode('path',{d:line+` L${Math.max(left,x(points.at(-1)[0]))},${top+h} L${Math.max(left,x(points[0][0]))},${top+h} Z`,fill:stroke,class:'multi-area'}));
    panel.svg.append(svgNode('path',{d:line,stroke,class:'multi-line','data-channel':channel.name}));paths++;
   }
  }
  const cursor=svgNode('line',{x1:left,x2:left,y1:top,y2:top+h,class:'chart-cursor'}),marker=svgNode('circle',{r:5,class:'chart-selected-point'});panel.svg.append(cursor,marker);
  panel.empty.hidden=visible.length>0&&visible.some(c=>c.points.length);
  panel.empty.textContent=data.channels.length===0?'No channel data in this range. Check filters or channel-label source.':visible.length===0?'All channels are hidden. Choose Show all.':'No matching channel intervals loaded.';
  panel.section.dataset.paths=String(paths);panel.section.dataset.filtercount=String(filters.length);
  function showTip(stamp,pointerY){
   const bucket=Math.max(Math.floor((start+19800)/data.interval_seconds)*data.interval_seconds-19800,Math.min(Math.floor((end-0.001+19800)/data.interval_seconds)*data.interval_seconds-19800,Math.floor((stamp+19800)/data.interval_seconds)*data.interval_seconds-19800));
   panel.bucket=bucket;cursor.setAttribute('x1',String(Math.max(left,x(bucket))));cursor.setAttribute('x2',cursor.getAttribute('x1'));
   const values=visible.map(channel=>({channel,point:channel.lookup.get(bucket)})).filter(v=>v.point).sort((a,b)=>b.point[panel.column]-a.point[panel.column]);
   const nearest=pointerY===undefined?values[0]:values.reduce((best,item)=>!best||Math.abs(y(item.point[panel.column])-pointerY)<Math.abs(y(best.point[panel.column])-pointerY)?item:best,null);
   highlight(panel,nearest?.channel.name);panel.svg.dataset.inspecting='true';
   const px=Math.max(left,x(bucket)),py=nearest?y(nearest.point[panel.column]):top;
   marker.setAttribute('cx',px);marker.setAttribute('cy',py);marker.style.display=nearest?'':'none';
   panel.tooltip._clearHighlight=()=>{highlight(panel,null);delete panel.svg.dataset.inspecting;};
   ChartHover.show(panel.tooltip,{title:time(bucket)+'–'+time(bucket+data.interval_seconds)+' IST',value:nearest?format(nearest.point[panel.column],panel.id==='playtime')+' '+panel.unit:'Not loaded',label:nearest?.channel.name||'No matching local requests',color:nearest?color(nearest.channel.name):undefined,rows:values.filter(item=>item!==nearest).slice(0,3).map(({channel,point})=>({label:channel.name,value:format(point[panel.column],panel.id==='playtime')+' '+panel.unit,color:color(channel.name)})),note:(bucket+data.interval_seconds>end-300?'Provisional · recent logs still arriving. ':'')+(values.length>4?'Showing the nearest series and 3 others. Use the legend to isolate a channel.':'')},ChartHover.point(panel.svg,px,py));
  }
  panel.svg.onpointermove=event=>{const rect=panel.svg.getBoundingClientRect();showTip(start+(((event.clientX-rect.left)/rect.width*width)-left)/w*span,(event.clientY-rect.top)/rect.height*height);};
  panel.svg.onpointerdown=panel.svg.onpointermove;
  panel.plot.onpointerleave=event=>{if(event.pointerType!=='touch')ChartHover.hide(panel.tooltip);};panel.svg.onblur=()=>ChartHover.hide(panel.tooltip);
  panel.svg.onkeydown=event=>{if(event.key==='Escape')ChartHover.hide(panel.tooltip);else if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();showTip(event.key==='Home'?start:event.key==='End'?end-1:(panel.bucket||start)+(event.key==='ArrowRight'?1:-1)*data.interval_seconds);}};
  panel.showFocused=()=>showTip(panel.bucket||start);
 }
 function render(){
  for(const c of data.channels)c.lookup=new Map(c.points.map(p=>[p[0],p]));
  const source=data.group_field==='mapped_channel'?'Approved channel mappings':'Populated app channel_name';
  $('channel-series-meta').textContent=source+' · '+data.channels.length+' channels · '+format(data.included_requests)+' requests · '+time(data.from_ts)+'–'+time(data.to_ts_exclusive)+' IST · '+data.interval_seconds/60+' minute intervals'+(data.excluded_missing_channel_requests?' · '+format(data.excluded_missing_channel_requests)+' requests without app channel names excluded':'');
  $('channel-trend-panels').dataset.filtercount=String(filters.length);
  for(const panel of panels.values()){renderLegend(panel);draw(panel);}
  $('channel-export').disabled=!data.channels.length;
 }
 async function refresh(nextFilters,end){
  const finishLoading=DashboardLoading.begin('Loading channel performance',$('view-viewership'));
  filters=JSON.parse(JSON.stringify(nextFilters));const current=++generation;
  if(controller)controller.abort();const activeController=controller=new AbortController(),timer=setTimeout(()=>activeController.abort(),60000);
  $('channel-series-error').hidden=true;
  try{
   const query={filters:JSON.stringify(filters),interval:$('channel-interval').value,window:$('channel-window').value,group:$('channel-group').value};if(end)query.at=String(end);
   const response=await fetch('/api/channel-series?'+new URLSearchParams(query),{signal:activeController.signal}),result=await response.json();
   if(!response.ok)throw Error(result.error||'Channel data could not be loaded.');
   if(current!==generation)return;data=result;render();
  }catch(error){if(current!==generation)return;$('channel-series-error').hidden=false;$('channel-series-error').textContent='Channel charts could not refresh. '+(error.name==='AbortError'?'The request timed out.':error.message)+' Use Refresh now to retry. Displayed data may be from the previous successful refresh.';}
  finally{clearTimeout(timer);finishLoading();}
 }
 function invalidate(nextFilters){if(nextFilters)filters=JSON.parse(JSON.stringify(nextFilters));generation++;controller?.abort();data=null;$('channel-export').disabled=true;for(const p of panels.values()){p.svg.replaceChildren();p.body.replaceChildren();p.tooltip.hidden=true;p.empty.hidden=false;p.empty.textContent='Updating channel charts…';p.section.querySelector('.multi-count').textContent='';}}
 for(const id of ['channel-window','channel-interval','channel-group'])$(id).onchange=()=>{invalidate();refresh(filters);};
 const csvCell=v=>{let text=String(v??'');if(/^\s*[=+\-@]/.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"';};
 $('channel-export').onclick=()=>{
  if(!data)return;const lines=[['interval_start_ist','channel','unique_ips','estimated_playtime_minutes','requests','provisional_recent_logs','partial_interval'].map(csvCell).join(',')];
  for(const c of data.channels)for(const p of c.points)lines.push([data.day+' '+time(p[0]),c.name,p[1],p[2],p[3],p[0]+data.interval_seconds>data.to_ts_exclusive-300,p[0]<data.from_ts||p[0]+data.interval_seconds>data.to_ts_exclusive].map(csvCell).join(','));
  const blob=new Blob(['\uFEFF'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`STREAM_channels_${data.day}_${data.interval_seconds/60}min.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
 };
 window.ChannelCharts={refresh,invalidate};
})();
