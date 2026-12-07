'use strict';
(()=>{
 const $=id=>document.getElementById(id),ns='http://www.w3.org/2000/svg';
 const format=n=>new Intl.NumberFormat('en-IN').format(n);
 const time=t=>new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit'}).format(new Date(t*1000));
 const node=(tag,attrs={},text)=>{const el=document.createElementNS(ns,tag);for(const[k,v]of Object.entries(attrs))el.setAttribute(k,String(v));if(text!==undefined)el.textContent=text;return el;};
 let data=null,filters=[],generation=0,controller=null;
 function selected(){const term=$('network-search').value.trim().toLowerCase();return data.groups.filter(row=>!term||[row.name,...row.providers,...row.asns.map(n=>'AS'+n)].some(value=>value.toLowerCase().includes(term)));}
 function hideTip(){$('network-tooltip').hidden=true;}
 function draw(){
  if(!data)return;const rows=selected(),top=rows.filter(row=>row.unique_cliip>0).slice(0,Number($('network-top').value)),svg=$('network-chart');
  const width=Math.max(260,$('network-bars').clientWidth),height=Math.max(80,top.length*48+8),maximum=top[0]?.unique_cliip||1;
  svg.replaceChildren();svg.setAttribute('viewBox',`0 0 ${width} ${height}`);svg.setAttribute('preserveAspectRatio','xMinYMin meet');svg.style.height=height+'px';
  svg.append(node('title',{},'Distinct client IPs by '+(data.group==='asn'?'ASN':'ISP / network provider')));
  top.forEach((row,i)=>{
   const y=i*48+7,limit=Math.max(12,Math.floor((width-110)/7.2)),label=row.name.length>limit?row.name.slice(0,limit-1)+'…':row.name;
   svg.append(node('text',{x:2,y:y+12,class:'geo-bar-label'},label),node('text',{x:width-5,y:y+12,'text-anchor':'end',class:'geo-bar-value'},format(row.unique_cliip)));
   const bar=node('rect',{x:3,y:y+23,width:Math.max(2,row.unique_cliip/maximum*(width-9)),height:11,rx:3,fill:row.name.includes('not decoded')||row.name.includes('not reported')||row.name==='Unknown ASN'?'#8795a7':'#356aaf',tabindex:0,role:'img','aria-label':row.name+': '+format(row.unique_cliip)+' unique cliIPs'});
   const tip=()=>{const el=$('network-tooltip');el.textContent=row.name+' · '+format(row.unique_cliip)+' distinct cliIP · '+format(row.requests)+' requests';el.hidden=false;};
   bar.addEventListener('pointerenter',tip);bar.addEventListener('focus',tip);bar.addEventListener('blur',hideTip);bar.append(node('title',{},row.name+': '+format(row.unique_cliip)+' distinct cliIP'));svg.append(bar);
  });
  $('network-empty').hidden=top.length>0;
  $('network-chart-title').textContent='Unique Client IP by '+(data.group==='asn'?'ASN':'ISP / Provider');
  $('network-shown').textContent='Showing '+top.length+' of '+rows.length+' matching groups. Search filters this view; CSV includes all '+data.groups.length+' groups for the selected time range.';
  $('network-panel').dataset.groups=String(rows.length);renderTable();
 }
 function renderTable(){
  $('network-table-body').replaceChildren();if(!data||!$('network-details').open)return;
  const rows=selected(),fragment=document.createDocumentFragment();
  for(const row of rows.slice(0,1000)){
   const tr=document.createElement('tr');
   for(const text of [row.providers.join('; '),row.asns.map(n=>'AS'+n).join('; ')||'Not reported',format(row.unique_cliip),format(row.requests),row.network_types.join('; ')||'Not decoded',row.countries.join('; ')||'Not decoded']){
    const td=document.createElement('td');td.textContent=text;td.title=text;tr.append(td);
   }
   fragment.append(tr);
  }
  $('network-table-body').append(fragment);$('network-table-note').textContent=rows.length>1000?'First 1,000 matching groups shown. Download CSV for the full result.':format(rows.length)+' matching groups.';
 }
 function render(){
  hideTip();const totals=data.totals,coverage=totals.requests?(100*totals.provider_matched_requests/totals.requests).toFixed(2)+'%':'N/A';
  $('network-total').textContent=format(totals.unique_cliip);$('network-asn-count').textContent=format(totals.distinct_asns);$('network-provider-count').textContent=format(totals.decoded_providers);
  $('network-meta').textContent=time(data.from_ts)+'–'+time(data.to_ts_exclusive)+' IST · '+format(totals.requests)+' matching requests · '+(data.group==='asn'?'Grouped by ASN':'Grouped by provider');
  $('network-coverage').textContent='Provider names resolved for '+coverage+' of requests. '+format(totals.missing_asn_requests)+' requests have no usable ASN. '+(data.reference.warning||'Unmapped ASNs remain visible with their number; missing ASNs are kept as a separate group.');
  $('network-info-summary').textContent='Provider coverage '+coverage+' · Data notes';
  if(data.reference.warning)$('network-info').open=true;
  $('network-trends').dataset.filtercount=String(filters.length);$('network-trends').dataset.group=data.group;$('network-trends').dataset.window=$('network-window').value;
  $('network-export').disabled=!data.groups.length;draw();
 }
 async function refresh(nextFilters,end){
  filters=JSON.parse(JSON.stringify(nextFilters));const current=++generation;controller?.abort();const active=controller=new AbortController(),timer=setTimeout(()=>active.abort(),60000);$('network-error').hidden=true;
  try{
   const args={filters:JSON.stringify(filters),group:$('network-group').value,window:$('network-window').value};if(end)args.at=String(end);
   const response=await fetch('/api/networks?'+new URLSearchParams(args),{signal:active.signal}),result=await response.json();if(!response.ok)throw Error(result.error||'Could not load network data.');
   if(current!==generation)return;data=result;render();
  }catch(error){if(current!==generation)return;$('network-error').hidden=false;$('network-error').textContent='Network insights could not refresh. '+(error.name==='AbortError'?'The request timed out.':error.message)+' Use Refresh now to retry. Any displayed values are from the last successful refresh.';}
  finally{clearTimeout(timer);}
 }
 function invalidate(nextFilters){
  if(nextFilters)filters=JSON.parse(JSON.stringify(nextFilters));generation++;controller?.abort();data=null;hideTip();$('network-chart').replaceChildren();$('network-table-body').replaceChildren();$('network-export').disabled=true;
  for(const id of ['network-total','network-asn-count','network-provider-count'])$(id).textContent='—';
  $('network-meta').textContent='Loading network insights…';$('network-coverage').textContent='';$('network-shown').textContent='';$('network-empty').hidden=true;$('network-bars').scrollTop=0;
 }
 for(const id of ['network-group','network-window'])$(id).onchange=()=>{invalidate();refresh(filters);};
 for(const id of ['network-top','network-search'])$(id).addEventListener(id==='network-search'?'input':'change',()=>{if(data){$('network-bars').scrollTop=0;draw();}});
 $('network-details').ontoggle=renderTable;$('network-panel').onpointerleave=()=>{if(!$('network-chart').contains(document.activeElement))hideTip();};$('network-panel').onkeydown=event=>{if(event.key==='Escape')hideTip();};
 new ResizeObserver(()=>draw()).observe($('network-bars'));
 const cell=value=>{let text=String(value??'');if(/^\s*[=+\-@]/.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"';};
 $('network-export').onclick=()=>{
  if(!data)return;const rows=[['grouping','provider','asn','unique_cliip','requests','network_type','network_registration_country'].map(cell).join(',')];
  for(const row of data.groups)rows.push([data.group,row.providers.join('; '),row.asns.map(n=>'AS'+n).join('; '),row.unique_cliip,row.requests,row.network_types.join('; '),row.countries.join('; ')].map(cell).join(','));
  const url=URL.createObjectURL(new Blob(['\uFEFF'+rows.join('\r\n')],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download=`STREAM_ISP_ASN_${data.group}_${data.day}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
 };
 window.NetworkCharts={refresh,invalidate};
})();
