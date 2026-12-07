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
let ws;const pending=new Map();let serial=0;
try{
 let port;
 for(let i=0;i<100;i++){try{port=Number(fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]);break;}catch{}await sleep(100);}
 if(!port)throw Error('Headless Chrome did not start');
 const pages=await (await fetch('http://127.0.0.1:'+port+'/json')).json();
 ws=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}};
 const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
 const evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;};
 await call('Page.enable');await call('Runtime.enable');
 await call('Emulation.setDeviceMetricsOverride',{width:1360,height:1180,deviceScaleFactor:1,mobile:false});
 await call('Page.navigate',{url:'http://127.0.0.1:8788/'});
 for(let i=0;i<100;i++){if(await evaluate("document.getElementById('matched')?.textContent.includes('matching requests')"))break;await sleep(200);}
 for(let i=0;i<100;i++){if(await evaluate("document.getElementById('chart-peak')?.textContent.includes('unique IPs')"))break;await sleep(200);}
 const initial=await evaluate(`({cards:document.querySelectorAll('.card').length,fields:document.getElementById('field').options.length,error:!document.getElementById('error').hidden,matched:document.getElementById('matched').textContent,overflow:document.documentElement.scrollWidth>innerWidth,graph:document.querySelectorAll('#audience-chart .chart-line').length,graphRows:document.querySelectorAll('#chart-rows tr').length,graphError:!document.getElementById('chart-error').hidden})`);
 if(initial.cards!==9||initial.fields<70||initial.error||initial.overflow)throw Error('Initial UI failed: '+JSON.stringify(initial));
 if(!initial.graph||!initial.graphRows||initial.graphError)throw Error('Graph failed: '+JSON.stringify(initial));
 const channelOptions=await evaluate(`(async()=>{const r=await fetch('/api/options?field=mapped_channel');return (await r.json()).values;})()`);
 const selectedChannel=channelOptions.find(x=>x.value!=='Other')?.value;
 if(!selectedChannel)throw Error('No approved channel labels available');
 await evaluate(`document.getElementById('field').value='mapped_channel';document.getElementById('value').value=${JSON.stringify(selectedChannel)};document.getElementById('add').click()`);
 let channelFilter;
 for(let i=0;i<100;i++){channelFilter=await evaluate(`({busy:document.body.classList.contains('busy'),chip:document.getElementById('chips').textContent,scope:document.getElementById('scope').textContent,error:!document.getElementById('error').hidden,graphFilters:document.getElementById('audience-panel').dataset.filtercount})`);if(!channelFilter.busy&&channelFilter.graphFilters==='1'&&channelFilter.scope.includes('1 active filter'))break;await sleep(200);}
 if(channelFilter.busy||channelFilter.error||!channelFilter.chip.includes(selectedChannel))throw Error('Channel filter failed: '+JSON.stringify(channelFilter));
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
 await evaluate(`document.getElementById('clear').click()`);
 await sleep(500);
 await call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
 const mobile=await evaluate(`({overflow:document.documentElement.scrollWidth>innerWidth,cards:document.querySelectorAll('.card').length})`);
 if(mobile.overflow)throw Error('Mobile layout overflows');
 await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true}).then(r=>fs.writeFileSync(path.join(qa,'dashboard-mobile.png'),Buffer.from(r.data,'base64')));
 const result={initial,channelFilter,filtered,graphControls,mobile,checked_at:new Date().toISOString()};
 fs.writeFileSync(path.join(qa,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{
 if(ws)ws.close();
 if(chrome.pid){try{execFileSync('taskkill',['/PID',String(chrome.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});}catch{}}
}
