'use strict';
(()=>{
 const $=id=>document.getElementById(id), ns='http://www.w3.org/2000/svg';
 const number=n=>new Intl.NumberFormat('en-IN').format(n);
 const time=(stamp,seconds=false)=>seconds?DashboardRange.timestamp(stamp):DashboardRange.time(stamp);
 let data=null, filters=[], generation=0, controller=null, selected=0,geometry=null;
 const provisional=p=>p.time+data.interval_seconds>DashboardRange.now()-300;
 function node(tag,attrs={},text){const n=document.createElementNS(ns,tag);for(const [k,v]of Object.entries(attrs))n.setAttribute(k,String(v));if(text!==undefined)n.textContent=text;return n;}
 function tip(index){
  if(!data?.points.length)return;
  selected=Math.max(0,Math.min(data.points.length-1,index));const p=data.points[selected];
  const {svg,x,y,left,right}=geometry,px=Math.max(left,Math.min(right,x(p.time))),py=p.users===null?y(0):y(p.users);
  svg.dataset.inspecting='true';
  const cursor=$('chart-cursor');cursor.setAttribute('x1',px);cursor.setAttribute('x2',px);
  const horizontal=$('chart-value-cursor');horizontal.setAttribute('x1',left);horizontal.setAttribute('x2',right);horizontal.setAttribute('y1',py);horizontal.setAttribute('y2',py);horizontal.style.display=p.users===null?'none':'';
  const marker=$('chart-selected-point');marker.setAttribute('cx',px);marker.setAttribute('cy',py);marker.style.display=p.users===null?'none':'';
  const el=$('chart-tooltip');el._clearHighlight=()=>{delete svg.dataset.inspecting;};
  ChartHover.show(el,{title:time(p.time)+'–'+time(p.time+data.interval_seconds)+' IST',value:p.users===null?'Not loaded':number(p.users),label:'Unique client IPs',rows:[{label:'Requests',value:number(p.requests)}],note:[p.users===null?'No local requests loaded for this interval.':'',p.partial?'Partial interval':'',provisional(p)?'Provisional · recent logs still arriving':''].filter(Boolean).join(' · ')},ChartHover.point(svg,px,py));
 }
 function draw(){
  if(!data)return;
  const svg=$('audience-chart'),width=Math.max(320,$('chart-wrap').clientWidth),height=250;
  const left=62,right=24,top=22,bottom=46,w=width-left-right,h=height-top-bottom;
  svg.setAttribute('viewBox',`0 0 ${width} ${height}`);svg.replaceChildren();
  const values=data.points.filter(p=>p.users!==null),max=Math.max(1,...values.map(p=>p.users)),ceiling=Math.max(1,Math.ceil(max/4)*4);
  const start=data.from_ts,end=data.to_ts_exclusive,span=Math.max(1,end-start);
  const x=t=>left+(t-start)/span*w,y=n=>top+h-n/ceiling*h;
  geometry={svg,x,y,left,right:width-right};ChartHover.hide($('chart-tooltip'));
  svg.setAttribute('data-chart-hover-target','');svg.setAttribute('aria-describedby','chart-tooltip');
  svg.append(node('title',{},'Total unique IP users by time interval'));
  svg.append(node('desc',{},'Exact unique IP counts per selected interval, with gaps where no local requests have loaded. Use the data table for all values.'));
  const recentStart=Math.max(start,DashboardRange.now()-300);
  if(recentStart<end){
  svg.append(node('rect',{x:x(recentStart),y:top,width:Math.max(0,x(end)-x(recentStart)),height:h,class:'chart-provisional-band'}));
  svg.append(node('text',{x:width-right,y:13,'text-anchor':'end',class:'chart-provisional-label'},'Recent logs may still arrive'));
  }
  for(let i=0;i<=4;i++){
   const yy=top+h-i*h/4;
   svg.append(node('line',{x1:left,y1:yy,x2:width-right,y2:yy,class:'chart-grid'}),node('text',{x:left-10,y:yy+4,'text-anchor':'end',class:'chart-axis'},number(ceiling*i/4)));
  }
  const ticks=width<600?3:6;
  for(let i=0;i<=ticks;i++){
   const stamp=start+span*i/ticks;
   svg.append(node('text',{x:x(stamp),y:height-15,'text-anchor':i===0?'start':i===ticks?'end':'middle',class:'chart-axis'},time(stamp)));
  }
  const segments=[];let segment=[];
  for(const p of data.points){if(p.users===null){if(segment.length)segments.push(segment);segment=[];}else segment.push(p);}
  if(segment.length)segments.push(segment);
  for(const group of segments){
   const points=group.map(p=>[Math.max(left,x(p.time)),y(p.users)]);
   if(points.length===1){svg.append(node('circle',{cx:points[0][0],cy:points[0][1],r:3,class:'chart-point'}));continue;}
   const line=points.map((p,i)=>(i?'L':'M')+p[0].toFixed(1)+','+p[1].toFixed(1)).join(' ');
   svg.append(node('path',{d:line+` L${points.at(-1)[0]},${top+h} L${points[0][0]},${top+h} Z`,class:'chart-area'}),node('path',{d:line,class:'chart-line'}));
  }
  svg.append(node('line',{id:'chart-cursor',x1:left,x2:left,y1:top,y2:top+h,class:'chart-cursor'}),node('line',{id:'chart-value-cursor',x1:left,x2:width-right,y1:top,y2:top,class:'chart-cursor chart-value-cursor'}),node('circle',{id:'chart-selected-point',cx:left,cy:top,r:5,class:'chart-selected-point'}));
  $('chart-empty').hidden=values.length>0;
  $('chart-empty').textContent='No matching requests have loaded for this time range yet.';
  svg.onpointermove=event=>{
   if(!data.points.length)return;
   const rect=svg.getBoundingClientRect(),stamp=start+((event.clientX-rect.left)/rect.width*width-left)/w*span;
   tip(Math.round((stamp-data.points[0].time)/data.interval_seconds));
  };
  svg.onpointerdown=svg.onpointermove;
  svg.onpointerleave=event=>{if(event.pointerType!=='touch')ChartHover.hide($('chart-tooltip'));};
  svg.onblur=()=>ChartHover.hide($('chart-tooltip'));
  svg.onkeydown=event=>{if(event.key==='Escape')ChartHover.hide($('chart-tooltip'));else if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();tip(event.key==='Home'?0:event.key==='End'?data.points.length-1:selected+(event.key==='ArrowRight'?1:-1));}};
 }
 function render(){
  const values=data.points.filter(p=>p.users!==null),latest=values.at(-1);
  $('chart-peak').textContent=data.peak?'Peak: '+number(data.peak.users)+' unique IPs at '+time(data.peak.time)+' IST':'Peak: —';
  $('chart-latest').textContent=latest?'Latest loaded interval: '+number(latest.users)+' at '+time(latest.time)+' IST'+(provisional(latest)?' · provisional':''):'Latest interval: —';
  $('chart-note').textContent='Times are IST · exact unique IPs per '+data.interval_seconds/60+' minute interval · graph range '+time(data.from_ts)+'–'+time(data.to_ts_exclusive)+' IST. The most recent 5 minutes of live data are provisional: delayed S3 logs can make the newest points look low. Backfill may also change older points.';
  $('chart-csv').disabled=!values.length;
  $('audience-panel').dataset.filtercount=String(filters.length);
  const rows=document.createDocumentFragment();
  for(const p of data.points){const tr=document.createElement('tr');for(const text of [time(p.time),p.users===null?'Not loaded':number(p.users),number(p.requests),p.partial?'Partial':provisional(p)?'Provisional · recent logs':'Closed time interval']){const td=document.createElement('td');td.textContent=text;tr.append(td);}rows.append(tr);}
  $('chart-rows').replaceChildren(rows);draw();
 }
 async function refresh(nextFilters,end){
  const finishLoading=DashboardLoading.begin('Loading audience trends',$('view-overview'));
  filters=JSON.parse(JSON.stringify(nextFilters));const current=++generation;
  if(controller)controller.abort();const activeController=controller=new AbortController();
  const timer=setTimeout(()=>activeController.abort(),60000);
  $('chart-error').hidden=true;
  try{
   const query={filters:JSON.stringify(filters),interval:$('chart-interval').value,window:$('chart-window').value};
   if(end)query.at=String(end);
   const response=await fetch('/api/series?'+new URLSearchParams(DashboardRange.apply(query)),{signal:activeController.signal}),result=await response.json();
   if(!response.ok)throw Error(result.error||'Could not load the graph.');
   if(current!==generation)return;
   data=result;render();
  }catch(error){
   if(current!==generation)return;
   $('chart-error').hidden=false;$('chart-error').textContent='Graph unavailable: '+(error.name==='AbortError'?'request took too long.':error.message)+' Refresh to try again.';
  }finally{clearTimeout(timer);finishLoading();}
 }
 function invalidate(nextFilters){if(nextFilters)filters=JSON.parse(JSON.stringify(nextFilters));generation++;if(controller)controller.abort();data=null;$('chart-tooltip').hidden=true;$('audience-chart').replaceChildren();$('chart-empty').hidden=false;$('chart-empty').textContent='Updating graph for your filters…';$('chart-rows').replaceChildren();$('chart-csv').disabled=true;$('chart-peak').textContent='Peak: —';$('chart-latest').textContent='Latest interval: —';}
 for(const id of ['chart-window','chart-interval'])$(id).onchange=()=>refresh(filters);
 $('chart-csv').onclick=()=>{
  if(!data)return;
  const lines=['interval_start_ist,unique_ips,requests,partial_interval,provisional_recent_logs'];
  for(const p of data.points)lines.push(`${DashboardRange.timestamp(p.time)},${p.users??''},${p.requests},${p.partial},${provisional(p)}`);
  const url=URL.createObjectURL(new Blob(['\uFEFF'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download=`STREAM_unique_IPs_${data.day}_${data.interval_seconds/60}min.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
 };
 $('audience-chart').addEventListener('focus',()=>tip(selected));
 $('audience-chart').addEventListener('blur',()=>ChartHover.hide($('chart-tooltip')));
 new ResizeObserver(()=>draw()).observe($('chart-wrap'));
 window.LiveDashChart={refresh,invalidate};
})();
