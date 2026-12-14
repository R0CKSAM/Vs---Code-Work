(async(capture)=>{
 if(location.hostname!=='betacms.vetoworld.com'||!document.querySelector('#series_list'))throw Error('Open signed-in CMS web-series listing');
 const clean=s=>String(s||'').replace(/[\u{1f7e2}\u{1f534}]/gu,'').trim(),series=[...document.querySelectorAll('#series_list option')].filter(o=>o.value).map(o=>({series_id:o.value,series_name:clean(o.text)})),seasons=[],records=[],pages=[],errors=[];
 window.__webSeriesAudit={status:'running',series:series.length,seasons:0,records:0};
 const parse=s=>new DOMParser().parseFromString(s,'text/html');
 async function request(url,options={}){let last;for(let i=0;i<2;i++){try{const r=await fetch(url,{credentials:'same-origin',...options,signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error('HTTP '+r.status);if(new URL(r.url).pathname.includes('login'))throw Error('CMS signed out');return await r.text();}catch(e){last=e;}}throw last;}
 let cursor=0;
 async function worker(){while(cursor<series.length){const item=series[cursor++];try{
  const html=await request('/veto/get-season-list',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({series_id:item.series_id}).toString()});
  const options=[...parse('<select>'+html+'</select>').querySelectorAll('option')].filter(o=>o.value).map(o=>({...item,season_id:o.value,season_name:clean(o.text)}));
  seasons.push(...options);window.__webSeriesAudit.seasons=seasons.length;
  for(const season of options){let offset=0,seen=new Set();for(let pageNo=0;pageNo<100;pageNo++){
   const params=new URLSearchParams({srid:item.series_id,sid:season.season_id,pageLimit:String(offset)}),url='/veto/list-series-video?'+params;
   const doc=parse(await request(url));if(!doc.querySelector('#series_list'))throw Error('Missing CMS listing controls');
   const rows=[...doc.querySelectorAll('.row')].map(row=>({row,cells:[...row.children].filter(c=>c.classList.contains('cell')).map(c=>c.textContent.trim())})).filter(x=>x.cells.length>=9&&/^[a-z0-9]{8}$/i.test(x.cells[2]));
   const signature=rows.map(x=>x.cells[2]).join(',');if(rows.length&&seen.has(signature))throw Error('Repeated page at offset '+offset);seen.add(signature);
   for(const {row,cells:c}of rows){const edit=row.querySelector('a[href*="edit-series-video"]');records.push({...season,episode_no:c[0],content_title:c[1],video_key:c[2].toLowerCase(),is_teaser:/yes/i.test(c[5])||/teaser|trailer/i.test(c[0]),cms_status:c[6],published_at:c[7],modified_at:c[8],cms_video_id:edit?new URL(edit.getAttribute('href'),location.origin).searchParams.get('vid'):'',listing_url:location.origin+url});}
   const next=[...doc.querySelectorAll('a[href*="pageLimit="]')].map(a=>new URL(a.getAttribute('href'),location.origin)).filter(u=>u.pathname==='/veto/list-series-video').map(u=>Number(u.searchParams.get('pageLimit'))).filter(n=>Number.isFinite(n)&&n>offset).sort((a,b)=>a-b)[0];
   pages.push({...season,offset,rows:rows.length,next_offset:next??null});window.__webSeriesAudit.records=records.length;
   if(next===undefined&&rows.length<10)break;offset=next??offset+rows.length;if(pageNo===99)throw Error('Pagination exceeded safety bound');
  }}
 }catch(e){errors.push({...item,error:e.message});}}}
 await Promise.all([worker(),worker(),worker()]);
 const output={kind:'cms_webseries_catalogue',captured_at:new Date().toISOString(),source:location.origin+'/veto/list-series-video',series,seasons,records,pages,errors};window.__webSeriesCatalogue=output;window.__webSeriesAudit={status:'complete',series:series.length,seasons:seasons.length,records:records.length,pages:pages.length,errors};
 capture(JSON.stringify(output));console.log('SERIES_CATALOGUE '+JSON.stringify(window.__webSeriesAudit));
})(copy).catch(e=>console.log('SERIES_CATALOGUE '+JSON.stringify({error:e.message})));
