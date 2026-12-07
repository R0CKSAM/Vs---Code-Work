import {spawn,execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const qa=path.join(root,'data','browser-qa');fs.mkdirSync(qa,{recursive:true});
const profile=path.join(qa,'profile-'+Date.now());
const chrome=spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',[
 '--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check',
 '--disable-background-networking','--disable-extensions','--remote-debugging-port=0',
 '--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let ws;const pending=new Map(),runtimeErrors=[];let serial=0;
try{
 let port;
 for(let i=0;i<100;i++){try{port=Number(fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]);break;}catch{}await sleep(100);}
 if(!port)throw Error('Headless Chrome did not start');
 const pages=await (await fetch('http://127.0.0.1:'+port+'/json')).json();
 ws=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.method==='Runtime.exceptionThrown')runtimeErrors.push(m.params.exceptionDetails);if(m.id&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}};
 const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
 const evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;};
 await call('Page.enable');await call('Runtime.enable');
 await call('Emulation.setDeviceMetricsOverride',{width:1360,height:1180,deviceScaleFactor:1,mobile:false});
 await call('Page.navigate',{url:'http://127.0.0.1:8788/'});
 for(let i=0;i<100;i++){if(await evaluate("document.getElementById('matched')?.textContent.includes('matching requests')"))break;await sleep(200);}
 for(let i=0;i<100;i++){if(await evaluate("document.getElementById('chart-peak')?.textContent.includes('unique IPs')"))break;await sleep(200);}
 const initial=await evaluate(`({cards:document.querySelectorAll('.card').length,fields:document.getElementById('field').options.length,error:!document.getElementById('error').hidden,matched:document.getElementById('matched').textContent,overflow:document.documentElement.scrollWidth>innerWidth,graph:document.querySelectorAll('#audience-chart .chart-line').length,graphRows:document.querySelectorAll('#chart-rows tr').length,graphError:!document.getElementById('chart-error').hidden})`);
 if(initial.cards!==9||initial.fields<70||initial.error||initial.overflow)throw Error('Initial UI failed: '+JSON.stringify({initial,runtimeErrors}));
 if(!initial.graph||!initial.graphRows||initial.graphError)throw Error('Graph failed: '+JSON.stringify(initial));
 for(let i=0;i<100;i++){if(await evaluate("document.querySelectorAll('#channel-trend-panels .multi-line').length>2&&!document.body.classList.contains('busy')"))break;await sleep(200);}
 const multiInitial=await evaluate(`({panels:document.querySelectorAll('#channel-trend-panels .multi-panel').length,playtime:document.querySelectorAll('#playtime-panel .multi-line').length,users:document.querySelectorAll('#channel-users-panel .multi-line').length,error:!document.getElementById('channel-series-error').hidden})`);
 if(multiInitial.panels!==2||!multiInitial.playtime||!multiInitial.users||multiInitial.error)throw Error('Channel graphs failed: '+JSON.stringify(multiInitial));
 const clientsInitial=await evaluate(`({platformBars:document.querySelectorAll('#platform-ips-chart rect').length,osBars:document.querySelectorAll('#os-ips-chart rect').length,error:!document.getElementById('client-error').hidden,meta:document.getElementById('client-meta').textContent,coverage:document.getElementById('client-coverage').textContent})`);
 if(!clientsInitial.platformBars||!clientsInitial.osBars||clientsInitial.error||!clientsInitial.meta.includes('cliIP'))throw Error('Client charts failed: '+JSON.stringify(clientsInitial));
 if(!clientsInitial.coverage.includes('Local ETL lookup matches')||clientsInitial.coverage.includes('NaN'))throw Error('ETL lookup coverage failed: '+JSON.stringify(clientsInitial));
 const geoInitial=await evaluate(`({level:document.getElementById('geo-trends').dataset.level,slices:document.querySelectorAll('#geo-playtime-chart circle').length,bars:document.querySelectorAll('#geo-users-chart rect').length,error:!document.getElementById('geo-error').hidden,coverage:document.getElementById('geo-coverage').textContent})`);
 if(geoInitial.level!=='state'||geoInitial.slices<2||!geoInitial.bars||geoInitial.error)throw Error('GEO charts failed: '+JSON.stringify(geoInitial));
 await evaluate(`document.querySelectorAll('#geo-playtime-chart circle')[1].dispatchEvent(new PointerEvent('pointerenter'))`);
 if(!await evaluate("!document.querySelector('#geo-playtime-panel .geo-card-tooltip').hidden&&document.querySelector('#geo-playtime-panel .geo-card-tooltip').textContent.includes('minutes')"))throw Error('GEO tooltip failed');
 await evaluate(`document.querySelector('#playtime-panel .legend-only').click()`);
 if(!await evaluate("document.getElementById('playtime-panel').dataset.visible==='1'"))throw Error('Channel isolation failed');
 await evaluate(`document.querySelector('#playtime-panel .hide-all').click()`);
 if(!await evaluate("document.getElementById('playtime-panel').dataset.visible==='0'&&!document.querySelector('#playtime-panel .multi-empty').hidden"))throw Error('Hide all failed');
 await evaluate(`document.querySelector('#playtime-panel .show-all').click();const svg=document.querySelector('#playtime-panel svg'),rect=svg.getBoundingClientRect();svg.dispatchEvent(new PointerEvent('pointermove',{clientX:rect.left+rect.width/2,clientY:rect.top+100}));`);
 if(!await evaluate("!document.querySelector('#playtime-panel .multi-tooltip').hidden&&document.querySelector('#playtime-panel .multi-tooltip').textContent.includes('IST')"))throw Error('Channel tooltip failed');
 await evaluate(`document.querySelector('#playtime-panel .legend-search').value='India TV';document.querySelector('#playtime-panel .legend-search').dispatchEvent(new Event('input'))`);
 if(!await evaluate("document.querySelectorAll('#playtime-panel tbody tr').length>0&&document.querySelectorAll('#playtime-panel tbody tr').length<20"))throw Error('Legend search failed');
 await evaluate(`document.querySelector('#playtime-panel .legend-search').value='';document.querySelector('#playtime-panel .legend-search').dispatchEvent(new Event('input'))`);
 const channelOptions=await evaluate(`(async()=>{const r=await fetch('/api/options?field=mapped_channel');return (await r.json()).values;})()`);
 const selectedChannel=channelOptions.find(x=>x.value!=='Other')?.value;
 if(!selectedChannel)throw Error('No approved channel labels available');
 await evaluate(`document.getElementById('field').value='mapped_channel';document.getElementById('value').value=${JSON.stringify(selectedChannel)};document.getElementById('add').click()`);
 let channelFilter;
 for(let i=0;i<100;i++){channelFilter=await evaluate(`({busy:document.body.classList.contains('busy'),chip:document.getElementById('chips').textContent,scope:document.getElementById('scope').textContent,error:!document.getElementById('error').hidden,graphFilters:document.getElementById('audience-panel').dataset.filtercount})`);if(!channelFilter.busy&&channelFilter.graphFilters==='1'&&channelFilter.scope.includes('1 active filter'))break;await sleep(200);}
 if(channelFilter.busy||channelFilter.error||!channelFilter.chip.includes(selectedChannel))throw Error('Channel filter failed: '+JSON.stringify(channelFilter));
 if(!await evaluate("document.getElementById('client-trends').dataset.filtercount==='1'&&document.getElementById('client-error').hidden"))throw Error('Client charts ignored global filter');
 if(!await evaluate("document.getElementById('channel-trend-panels').dataset.filtercount==='1'&&document.getElementById('playtime-panel').dataset.visible==='1'&&document.getElementById('channel-users-panel').dataset.visible==='1'"))throw Error('Global channel filter did not scope the new graphs');
 if(!await evaluate("document.getElementById('geo-trends').dataset.filtercount==='1'&&document.getElementById('geo-error').hidden"))throw Error('Global filters did not scope GEO charts');
 await evaluate(`document.getElementById('clear').click()`);
 for(let i=0;i<100;i++){if(await evaluate("!document.body.classList.contains('busy')&&document.getElementById('audience-panel').dataset.filtercount==='0'"))break;await sleep(200);}
 await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true}).then(r=>fs.writeFileSync(path.join(qa,'dashboard-desktop.png'),Buffer.from(r.data,'base64')));
 await evaluate(`document.getElementById('auto').click();document.getElementById('field').value='statusCode';document.getElementById('value').value='200';document.getElementById('add').click()`);
 let filtered;
 for(let i=0;i<100;i++){filtered=await evaluate(`({chip:document.querySelectorAll('.chip').length,scope:document.getElementById('scope').textContent,busy:document.body.classList.contains('busy'),error:!document.getElementById('error').hidden})`);if(filtered.chip===1&&filtered.scope.includes('1 active filter')&&!filtered.busy)break;await sleep(200);}
 if(filtered.chip!==1||filtered.error||filtered.busy)throw Error('Filter UI failed: '+JSON.stringify(filtered));
 const graphFiltered=await evaluate("document.getElementById('audience-panel').dataset.filtercount==='1'&&!document.getElementById('chart-error').hidden");
 if(graphFiltered)throw Error('Filtered graph returned an error');
 await evaluate(`document.getElementById('chart-interval').value='300';document.getElementById('chart-window').value='3600';document.getElementById('chart-interval').dispatchEvent(new Event('change'))`);
 let graphControls;
 for(let i=0;i<100;i++){graphControls=await evaluate(`({note:document.getElementById('chart-note').textContent,rows:document.querySelectorAll('#chart-rows tr').length,error:!document.getElementById('chart-error').hidden})`);if(graphControls.note.includes('5 minute interval')&&graphControls.rows<20)break;await sleep(200);}
 if(graphControls.error||!graphControls.note.includes('5 minute interval')||graphControls.rows>20)throw Error('Graph controls failed: '+JSON.stringify(graphControls));
 await evaluate(`document.getElementById('channel-interval').value='300';document.getElementById('channel-window').value='3600';document.getElementById('channel-interval').dispatchEvent(new Event('change'))`);
 let multiControls;
 for(let i=0;i<100;i++){multiControls=await evaluate(`({meta:document.getElementById('channel-series-meta').textContent,error:!document.getElementById('channel-series-error').hidden,paths:document.querySelectorAll('#playtime-panel .multi-line').length})`);if(multiControls.meta.includes('5 minute intervals')&&multiControls.paths)break;await sleep(200);}
 if(multiControls.error||!multiControls.paths)throw Error('Channel range controls failed: '+JSON.stringify(multiControls));
 await evaluate(`document.getElementById('channel-group').value='channel_name';document.getElementById('channel-group').dispatchEvent(new Event('change'))`);
 for(let i=0;i<100;i++){if(await evaluate("document.getElementById('channel-series-meta').textContent.startsWith('Populated app channel_name')&&!document.getElementById('channel-series-meta').textContent.includes('Approved')"))break;await sleep(200);}
 if(!await evaluate("document.getElementById('channel-series-meta').textContent.startsWith('Populated app channel_name')&&document.getElementById('channel-series-error').hidden"))throw Error('App-name grouping failed');
 await evaluate(`document.getElementById('channel-group').value='mapped_channel';document.getElementById('channel-group').dispatchEvent(new Event('change'))`);
 for(let i=0;i<100;i++){if(await evaluate("document.getElementById('channel-series-meta').textContent.startsWith('Approved channel mappings')&&document.querySelectorAll('#channel-users-panel .multi-line').length>0"))break;await sleep(200);}
 const csvCheck=await evaluate(`(async()=>{const click=HTMLAnchorElement.prototype.click,create=URL.createObjectURL;let blob,name;URL.createObjectURL=function(value){blob=value;return create.call(URL,value);};HTMLAnchorElement.prototype.click=function(){name=this.download;};try{document.getElementById('channel-export').click();}finally{HTMLAnchorElement.prototype.click=click;URL.createObjectURL=create;}if(!blob)throw Error('CSV not created');const text=await blob.text();return {name,header:text.split('\\r\\n')[0],lines:text.split('\\r\\n').length};})()`);
 if(!csvCheck.header.includes('estimated_playtime_minutes')||csvCheck.lines<2)throw Error('Channel CSV failed');
 await evaluate(`document.getElementById('geo-level').value='country';document.getElementById('geo-level').dispatchEvent(new Event('change'))`);
 for(let i=0;i<100;i++){if(await evaluate("document.getElementById('geo-trends').dataset.level==='country'&&document.querySelectorAll('#geo-playtime-chart circle').length>1"))break;await sleep(200);}
 if(!await evaluate("document.getElementById('geo-trends').dataset.level==='country'&&document.getElementById('geo-error').hidden"))throw Error('Country grouping failed');
 await evaluate(`document.getElementById('geo-level').value='city';document.getElementById('geo-window').value='3600';document.getElementById('geo-level').dispatchEvent(new Event('change'))`);
 for(let i=0;i<100;i++){if(await evaluate("document.getElementById('geo-trends').dataset.level==='city'&&document.querySelectorAll('#geo-users-chart rect').length>0"))break;await sleep(200);}
 if(!await evaluate("document.getElementById('geo-trends').dataset.level==='city'&&document.getElementById('geo-error').hidden"))throw Error('City grouping failed');
 await evaluate(`document.getElementById('geo-top').value='20';document.getElementById('geo-top').dispatchEvent(new Event('change'));document.getElementById('geo-details').open=true`);
 await sleep(150);
 const geoControls=await evaluate(`({meta:document.getElementById('geo-meta').textContent,bars:document.querySelectorAll('#geo-users-chart rect').length,tableRows:document.querySelectorAll('#geo-table-body tr').length,error:!document.getElementById('geo-error').hidden})`);
 if(!geoControls.bars||geoControls.bars>20||!geoControls.tableRows||geoControls.error)throw Error('GEO controls failed: '+JSON.stringify(geoControls));
 const geoCsv=await evaluate(`(async()=>{const click=HTMLAnchorElement.prototype.click,create=URL.createObjectURL;let blob,name;URL.createObjectURL=function(b){blob=b;return create.call(URL,b);};HTMLAnchorElement.prototype.click=function(){name=this.download;};try{document.getElementById('geo-export').click();}finally{HTMLAnchorElement.prototype.click=click;URL.createObjectURL=create;}if(!blob)throw Error('GEO CSV not created');const text=await blob.text();return {name,header:text.split('\\r\\n')[0],lines:text.split('\\r\\n').length};})()`);
 if(!geoCsv.header.includes('unique_client_ips')||geoCsv.lines<2)throw Error('GEO CSV failed');
 await evaluate(`document.getElementById('client-window').value='3600';document.getElementById('client-window').dispatchEvent(new Event('change'))`);
 for(let i=0;i<150;i++){if(await evaluate("document.getElementById('client-trends').dataset.window==='3600'&&document.querySelectorAll('#platform-ips-chart rect').length>0"))break;await sleep(200);}
 const clientControls=await evaluate(`({window:document.getElementById('client-trends').dataset.window,filterCount:document.getElementById('client-trends').dataset.filtercount,error:!document.getElementById('client-error').hidden})`);
 if(clientControls.window!=='3600'||clientControls.filterCount!=='1'||clientControls.error)throw Error('Client range/filter failed: '+JSON.stringify(clientControls));
 const clientCsv=await evaluate(`(async()=>{const click=HTMLAnchorElement.prototype.click,create=URL.createObjectURL;let blob,name;URL.createObjectURL=function(b){blob=b;return create.call(URL,b);};HTMLAnchorElement.prototype.click=function(){name=this.download;};try{document.getElementById('client-export').click();}finally{HTMLAnchorElement.prototype.click=click;URL.createObjectURL=create;}if(!blob)throw Error('Client CSV not created');const text=await blob.text();return {name,header:text.split('\\r\\n')[0],platform:text.includes('"platform"'),os:text.includes('"os"')};})()`);
 if(!clientCsv.header.includes('unique_cliip')||!clientCsv.platform||!clientCsv.os)throw Error('Client CSV failed');
 await evaluate(`document.getElementById('clear').click()`);
 await sleep(500);
 await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
 const mobile=await evaluate(`({overflow:document.documentElement.scrollWidth>innerWidth,cards:document.querySelectorAll('.card').length})`);
 if(mobile.overflow)throw Error('Mobile layout overflows');
 await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true}).then(r=>fs.writeFileSync(path.join(qa,'dashboard-mobile.png'),Buffer.from(r.data,'base64')));
 const result={initial,multiInitial,geoInitial,clientsInitial,channelFilter,filtered,graphControls,multiControls,csvCheck,geoControls,geoCsv,clientControls,clientCsv,mobile,checked_at:new Date().toISOString()};
 fs.writeFileSync(path.join(qa,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{
 if(ws)ws.close();
 if(chrome.pid){try{execFileSync('taskkill',['/PID',String(chrome.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});}catch{}}
}
