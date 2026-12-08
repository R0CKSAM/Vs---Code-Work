async function openWorkspace(preferredTabId){
  const url = chrome.runtime.getURL('workspace.html');
  const candidates=(await chrome.tabs.query({})).filter(t=>t.url===url);
  const existing=candidates.find(t=>t.id===preferredTabId)||candidates[0];
  if (existing) {
    const window=await chrome.windows.get(existing.windowId);
    await chrome.tabs.update(existing.id,{active:true});
    await chrome.windows.update(existing.windowId,{focused:true,...(window.state==='minimized'?{state:'normal'}:{})});
  }
  else await chrome.tabs.create({url});
}
chrome.action.onClicked.addListener(async () => {
  await openWorkspace();await clearAttention();
});

const ALERT_ID='smart-banner-attention';
async function alertStatus(){
  const values=await chrome.storage.local.get(['bannerAlertsEnabled','bannerLastAlert']);
  const permission=await chrome.notifications.getPermissionLevel();
  return {enabled:values.bannerAlertsEnabled!==false,permission,last:values.bannerLastAlert||null};
}
async function clearAttention(){
  await chrome.notifications.clear(ALERT_ID);
  await chrome.action.setBadgeText({text:''});
  await chrome.action.setTitle({title:'Open Smart Banner Gen'});
}
function alertCopy(m){
  if(!['complete','error','test'].includes(m.kind))throw Error('Unknown notification event.');
  const text=value=>typeof value==='string'?value.replace(/[\r\n\t]+/g,' ').trim().slice(0,320):'';
  const count=value=>Number.isSafeInteger(value)&&value>=0&&value<=1000000?value:0;
  const ready=count(m.ready),skipped=count(m.skipped),total=count(m.total);
  if(m.kind==='test')return {title:'Smart Banner Gen · Test notification',message:'Desktop alerts are working. You will be notified when the queue finishes or needs attention.',badge:'TEST',color:'#17558a'};
  if(m.kind==='complete')return {title:skipped?'Smart Banner Gen · Finished with skipped images':'Smart Banner Gen · Work completed',
    message:`Please note: the queue is finished. ${ready} formats ready${total?' out of '+total:''}${skipped?'; '+skipped+' skipped':''}. Click to review the results.`,badge:'DONE',color:'#18734b'};
  return {title:'Smart Banner Gen · Please check',message:'The script stopped and needs your attention. '+[text(m.job),text(m.detail)].filter(Boolean).join(' · '),badge:'!',color:'#bd321c'};
}
async function notifyAttention(m){
  const copy=alertCopy(m),status=await alertStatus();
  if(!status.enabled&&m.kind!=='test')return {ok:true,shown:false,reason:'disabled'};
  // Leave a visible toolbar badge even if Chrome/Windows blocks the banner.
  await chrome.action.setBadgeBackgroundColor({color:copy.color});
  await chrome.action.setBadgeText({text:copy.badge});
  await chrome.action.setTitle({title:copy.title+' — click to open'});
  const key=typeof m.eventKey==='string'?m.eventKey.slice(0,500):'';
  if(m.kind!=='test'&&key&&status.last?.key===key&&Date.now()-status.last.at<600000)return {ok:true,shown:false,reason:'duplicate'};
  const receipt={key,at:Date.now(),kind:m.kind,title:copy.title,message:copy.message,workspaceTabId:Number.isSafeInteger(m.workspaceTabId)?m.workspaceTabId:null};
  await chrome.storage.local.set({bannerLastAlert:receipt});
  const tabs=await chrome.tabs.query({url:chrome.runtime.getURL('workspace.html')});
  const tab=tabs.find(t=>t.id===receipt.workspaceTabId)||tabs[0];
  if(tab)await chrome.windows.update(tab.windowId,{drawAttention:true}).catch(()=>{});
  if(status.permission!=='granted')return {ok:false,error:'Chrome notifications are blocked. Allow Smart Banner Gen notifications in Chrome/Windows settings. The toolbar badge still shows the event.'};
  await chrome.notifications.create(ALERT_ID,{type:'basic',iconUrl:chrome.runtime.getURL('notification-icon.png'),
    title:copy.title,message:copy.message,requireInteraction:true,silent:false,buttons:[{title:'Open Smart Banner Gen'}]});
  return {ok:true,shown:true};
}
async function openNotification(id){
  if(id!==ALERT_ID)return;
  const {bannerLastAlert}=await chrome.storage.local.get('bannerLastAlert');
  await openWorkspace(bannerLastAlert?.workspaceTabId);await clearAttention();
}
chrome.notifications?.onClicked.addListener(id=>openNotification(id).catch(console.error));
chrome.notifications?.onButtonClicked.addListener((id,index)=>{if(index===0)openNotification(id).catch(console.error);});

chrome.runtime.onInstalled.addListener(async()=>{
 for(const tab of await chrome.tabs.query({url:['https://chatgpt.com/*','https://chat.openai.com/*']}))try{
  await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>{window.__smartBannerGen=false;}});
  await chrome.scripting.executeScript({target:{tabId:tab.id},files:['content.js']});
 }catch{}
});
chrome.runtime.onMessage.addListener((m,s,reply)=>{
 if(m.type==='BANNER_ARM_DOWNLOAD'&&s.tab&&/^https:\/\/(chatgpt\.com|chat\.openai\.com)\//.test(s.url||'')){
  if(!m.name||!/^.+\.(png|jpe?g|webp|avif)$/i.test(m.name)||/[\\/]/.test(m.name)){reply({ok:false,error:'Unsupported image filename'});return;}
  chrome.scripting.executeScript({target:{tabId:s.tab.id},world:'MAIN',func:capturePageDownload,args:[m.name]})
   .then(([r])=>reply(r?.result||{ok:false,error:'No download result'}),e=>reply({ok:false,error:e.message}));return true;
 }
 if(s.url!==chrome.runtime.getURL('workspace.html'))return;
 if(m.type==='BANNER_NOTIFY'){
  notifyAttention(m).then(reply,error=>reply({ok:false,error:error.message}));return true;
 }
 if(m.type==='BANNER_ALERT_STATUS'){
  alertStatus().then(value=>reply({ok:true,...value}),error=>reply({ok:false,error:error.message}));return true;
 }
 if(m.type==='BANNER_ALERT_SETTINGS'){
  if(typeof m.enabled!=='boolean'){reply({ok:false,error:'Choose whether desktop alerts are enabled.'});return;}
  chrome.storage.local.set({bannerAlertsEnabled:m.enabled}).then(async()=>{if(!m.enabled)await clearAttention();reply({ok:true});},error=>reply({ok:false,error:error.message}));return true;
 }
 if(m.type==='BANNER_ALERT_CLEAR'){
  clearAttention().then(()=>reply({ok:true}),error=>reply({ok:false,error:error.message}));return true;
 }
 if(m.type==='POWER'){if(m.on)chrome.power.requestKeepAwake('system');else chrome.power.releaseKeepAwake();reply({ok:true});}
});
function capturePageDownload(expectedName){
 return new Promise(resolve=>{
  if(window.__smartBannerFileCapture){resolve({ok:false,error:'Another file capture is active'});return;}
  window.__smartBannerFileCapture=true;
  const blobs=new Map(),originalURL=URL.createObjectURL,originalClick=HTMLAnchorElement.prototype.click,originalDispatch=HTMLAnchorElement.prototype.dispatchEvent;
  let finished=false,timer;
  function cleanup(){
   clearTimeout(timer);document.removeEventListener('click',onClick,true);
   if(URL.createObjectURL===createURL)URL.createObjectURL=originalURL;
   if(HTMLAnchorElement.prototype.click===click)HTMLAnchorElement.prototype.click=originalClick;
   if(HTMLAnchorElement.prototype.dispatchEvent===dispatch)HTMLAnchorElement.prototype.dispatchEvent=originalDispatch;
   delete window.__smartBannerFileCapture;blobs.clear();
  }
  function finish(result){if(finished)return;finished=true;cleanup();resolve(result);}
  function createURL(blob){const url=originalURL.call(URL,blob);blobs.set(url,blob);return url;}
  function capture(anchor){
   if(finished||!anchor||anchor.download?.toLowerCase()!==expectedName.toLowerCase())return false;
   const blob=blobs.get(anchor.href);if(!blob)return false;
   if(blob.size>30*1024*1024){finish({ok:false,error:'Image exceeds 30 MB'});return true;}
   const reader=new FileReader();reader.onload=()=>finish({ok:true,dataUrl:reader.result});reader.onerror=()=>finish({ok:false,error:'Could not read image Blob'});reader.readAsDataURL(blob);return true;
  }
  function click(){if(!capture(this))return originalClick.call(this);}
  function dispatch(event){if(event.type==='click'&&capture(this))return true;return originalDispatch.call(this,event);}
  function onClick(event){if(capture(event.target?.closest?.('a[download]'))){event.preventDefault();event.stopImmediatePropagation();}}
  URL.createObjectURL=createURL;HTMLAnchorElement.prototype.click=click;HTMLAnchorElement.prototype.dispatchEvent=dispatch;
  document.addEventListener('click',onClick,true);
  timer=setTimeout(()=>finish({ok:false,error:'ChatGPT did not provide the expected file Blob within 30 seconds'}),30000);
 });
}
