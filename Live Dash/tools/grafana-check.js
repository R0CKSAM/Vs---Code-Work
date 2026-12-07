(async()=>{
 const now=Date.now(), toMs=Math.floor((now-5*60000)/60000)*60000;
 const fromMs=Math.floor((now+19800000)/86400000)*86400000-19800000;
 const out={captured_at:new Date().toISOString(),from_ms:fromMs,to_ms_exclusive:toMs,filters:[],org_id:743};
 try{
  if(location.origin!=='https://grafana-apj.trafficpeak.live')throw Error('Select the Grafana page first');
  const active=new URL(location.href);if(active.searchParams.getAll('var-filter').some(v=>v.trim()))throw Error('Grafana has active filters; comparison not run');
  const headers={'Content-Type':'application/json','X-Grafana-Org-Id':'743'};
  const org=await fetch('/api/org',{headers,credentials:'same-origin',signal:AbortSignal.timeout(15000)});if(!org.ok)throw Error('Sign-in check HTTP '+org.status);
  const info=await org.json();if(Number(info.id)!==743)throw Error('Grafana org is not 743');
  const dr=await fetch('/api/dashboards/uid/db7ce6f6-d689-4976-89e5-ddf0b5401f97',{headers,credentials:'same-origin',signal:AbortSignal.timeout(15000)});if(!dr.ok)throw Error('Dashboard HTTP '+dr.status);
  const doc=await dr.json(),panels=[];const walk=ps=>{for(const p of ps||[]){panels.push(p);walk(p.panels);}};walk(doc.dashboard.panels);
  const ip=panels.find(p=>p.id===8),minute=panels.find(p=>p.id===9);
  if(!ip?.targets?.[0]?.rawSql?.includes('uniqExact(cliIP)')||!minute?.targets?.[0]?.rawSql?.includes('toStartOfMinute'))throw Error('Grafana panel definitions changed');
  out.dashboard_version=doc.dashboard.version;out.time_series_sql=minute.targets[0].rawSql;
  const eligible="endsWith(reqPath,'.ts') AND statusCode IN (200,206) AND match(reqPath,'[-_][0-9]+[.]ts$')";
  const channel=`(${eligible}) AND channel_name != ''`;
  const master="(URL LIKE '%main.m3u8%' OR URL LIKE '%satsangmaster.m3u8%' OR URL LIKE '%sanskarmaster.m3u8%' OR URL LIKE '%index.m3u8%' OR URL LIKE '%shubhmaster.m3u8%' OR URL LIKE '%playlist.m3u8%' OR URL LIKE '%master.m3u8%')";
  const sql=`WITH scoped AS (SELECT device_id,session_id,cliIP,UA,URL,reqPath,statusCode,channel_name,reqTimeSec FROM Veto_Streamin.logs WHERE reqTimeSec>=toDateTime(${fromMs/1000},'UTC') AND reqTimeSec<toDateTime(${toMs/1000},'UTC')),
  cohorts AS (SELECT device_id,uniqExactIf(session_id,session_id!='') AS n FROM scoped WHERE device_id!='' GROUP BY device_id),
  a AS (SELECT uniqExactIf(device_id,device_id!='') AS devices,uniqExactIf(session_id,session_id!='') AS sessions,
  uniqExactIf(cliIP,cliIP!='') AS ips,uniqExactIf(tuple(cliIP,UA),cliIP!='') AS ip_ua_sessions,
  countIf(${master}) AS views,round(countIf(${eligible})*6/3600.0,2) AS hours,
  round(countIf(${channel})*6/60.0/nullIf(uniqExactIf(cliIP,(${channel}) AND cliIP!=''),0),2) AS avg_minutes,
  count() AS matched_requests,countIf(${channel}) AS segments_with_channel_name,
  uniq(device_id) AS native_panel_devices,uniq(session_id) AS native_panel_sessions,uniq(cliIP,UA) AS native_panel_ip_ua
  FROM scoped),c AS (SELECT countIf(n=1) AS new_devices,countIf(n>1) AS returning_devices FROM cohorts)
  SELECT a.*,c.new_devices,c.returning_devices FROM a CROSS JOIN c SETTINGS hdx_query_max_execution_time=45`;
  const minuteFrom=toMs-15*60000;
  const series=`SELECT toUnixTimestamp(toStartOfMinute(reqTimeSec)) AS bucket,uniqExactIf(cliIP,cliIP!='') AS users,count() AS requests FROM Veto_Streamin.logs WHERE reqTimeSec>=toDateTime(${minuteFrom/1000},'UTC') AND reqTimeSec<toDateTime(${toMs/1000},'UTC') GROUP BY bucket ORDER BY bucket SETTINGS hdx_query_max_execution_time=45`;
  async function query(rawSql,lo,hi){
   const r=await fetch('/api/ds/query',{method:'POST',headers,credentials:'same-origin',signal:AbortSignal.timeout(60000),body:JSON.stringify({queries:[{datasource:ip.targets[0].datasource,refId:'A',format:1,rawSql,filters:[],intervalMs:60000,maxDataPoints:2000}],from:String(lo),to:String(hi)})});
   const data=await r.json();if(!r.ok||data.results?.A?.error)throw Error(data.results?.A?.error||'Query HTTP '+r.status);
   const rows=[];for(const f of data.results?.A?.frames||[]){const fields=f.schema.fields.map(x=>x.name),v=f.data.values;for(let i=0;i<(v[0]?.length||0);i++)rows.push(Object.fromEntries(fields.map((k,j)=>[k,v[j][i]])));}return rows;
  }
  try{out.metrics=await query(sql,fromMs,toMs);}catch(e){out.metrics_error=e.message;}
  try{out.minute_comparison={from_ms:minuteFrom,to_ms_exclusive:toMs,rows:await query(series,minuteFrom,toMs)};}catch(e){out.series_error=e.message;}
  out.ok=!!out.metrics||!!out.minute_comparison;
 }catch(e){out.ok=false;out.error=e.message;}
 window.liveDashComparison=out;
 console.log('LIVEDASH_COMPARISON '+JSON.stringify(out));
 const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(out,null,2)],{type:'application/json'}));a.href=url;a.download='Live_Dash_Grafana_20261207_'+toMs+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
})();
