'use strict';
// Shared dashboard feedback; each request releases only its own loading token.
(()=>{
 const overlay=document.getElementById('dashboard-loading'),main=document.querySelector('.dashboard-shell');
 if(!overlay||!main)return;
 const pending=new Map(),sections=new WeakMap();let showTimer,hideTimer,shownAt=0;
 const title=document.getElementById('loading-title');
 function hide(){overlay.hidden=true;document.body.classList.remove('is-loading');shownAt=0;}
 function begin(message='Updating your dashboard',section=null){
  if(section){
   sections.set(section,(sections.get(section)||0)+1);section.setAttribute('aria-busy','true');
   const status=section.querySelector(':scope > summary .section-loading');if(status){status.textContent=message;status.hidden=false;}
   let released=false;return ()=>{
    if(released)return;released=true;const count=sections.get(section)-1;sections.set(section,count);
    if(count===0){section.setAttribute('aria-busy','false');if(status)status.hidden=true;}
   };
  }
  const token=Symbol();pending.set(token,message);clearTimeout(hideTimer);
  title.textContent=message;main.setAttribute('aria-busy','true');
  if(overlay.hidden&&!showTimer)showTimer=setTimeout(()=>{
   showTimer=null;if(!pending.size)return;
   shownAt=performance.now();overlay.hidden=false;document.body.classList.add('is-loading');
  },120);
  return ()=>{
   if(!pending.delete(token))return;
   if(pending.size){title.textContent=[...pending.values()].at(-1);return;}
   main.setAttribute('aria-busy','false');clearTimeout(showTimer);showTimer=null;
   hideTimer=setTimeout(hide,Math.max(0,250-(performance.now()-shownAt)));
  };
 }
 window.DashboardLoading={begin};
})();
(()=>{
 let serial=0;const visible=new Set();
 const text=(tag,className,value)=>{const el=document.createElement(tag);el.className=className;el.textContent=value;return el;};
 function hide(el){el.hidden=true;visible.delete(el);el._clearHighlight?.();}
 function show(el,details,anchor){
  el.classList.add('insight-tooltip');el.setAttribute('role','tooltip');el.replaceChildren();
  el.append(text('div','tooltip-title',details.title));
  if(details.value!==undefined){const hero=text('div','tooltip-value',details.value);if(details.color)hero.style.color=details.color;el.append(hero,text('div','tooltip-unit',details.label||''));}
  for(const row of details.rows||[]){const line=document.createElement('div');line.className='tooltip-metric';const label=text('span','tooltip-label',row.label);if(row.color){const swatch=document.createElement('i');swatch.style.backgroundColor=row.color;label.prepend(swatch);}line.append(label,text('strong','',row.value));el.append(line);}
  if(details.note)el.append(text('p','tooltip-note',details.note));
  el.hidden=false;visible.add(el);
  const bounds=anchor?.getBoundingClientRect?.(),x=anchor?.clientX??bounds?.right??innerWidth/2,y=anchor?.clientY??bounds?.top??120;
  const box=el.getBoundingClientRect(),left=Math.max(12,Math.min(innerWidth-box.width-12,x+18));
  const preferred=y-box.height-18,top=preferred>=12?preferred:y+20;
  el.style.setProperty('left',left+'px');el.style.setProperty('top',Math.max(12,Math.min(innerHeight-box.height-12,top))+'px');
 }
 function bind(target,el,details,highlight,focusTarget=target){
  if(!el.id)el.id='insight-tooltip-'+(++serial);
  target.setAttribute('data-chart-hover-target','');focusTarget.setAttribute('aria-describedby',el.id);
  const activate=event=>{el._clearHighlight?.();el._clearHighlight=()=>{target.classList.remove('is-highlighted');highlight?.(false);};target.classList.add('is-highlighted');highlight?.(true);show(el,details,event.type==='focus'?target:event);};
  target.addEventListener('pointerenter',activate);target.addEventListener('pointerdown',activate);focusTarget.addEventListener('focus',activate);
  target.addEventListener('pointerleave',event=>{if(event.pointerType!=='touch'&&document.activeElement!==focusTarget)hide(el);});focusTarget.addEventListener('blur',()=>hide(el));
  focusTarget.addEventListener('keydown',event=>{if(event.key==='Escape')hide(el);});
 }
 function bar(svg,rect,el,details){
  const group=document.createElementNS(svg.namespaceURI,'g');group.setAttribute('class','chart-bar-row');
  const value=rect.previousElementSibling,label=value?.previousElementSibling;
  const hit=document.createElementNS(svg.namespaceURI,'rect');
  for(const [key,val]of Object.entries({x:0,y:Number(rect.getAttribute('y'))-23,width:svg.viewBox.baseVal.width,height:44,fill:'transparent',class:'chart-bar-hit'}))hit.setAttribute(key,val);
  rect.setAttribute('data-bar','');rect.querySelector('title')?.remove();group.append(hit,label,value,rect);svg.append(group);bind(group,el,details,null,rect);
 }
 const hideAll=()=>{for(const el of visible)hide(el);};
 document.addEventListener('pointerdown',event=>{if(!event.target.closest('[data-chart-hover-target]'))hideAll();});
 document.addEventListener('keydown',event=>{if(event.key==='Escape')hideAll();});
 window.addEventListener('scroll',hideAll,true);window.addEventListener('resize',hideAll);
 const point=(svg,x,y)=>{const matrix=svg.getScreenCTM();const p=matrix?new DOMPoint(x,y).matrixTransform(matrix):{x:0,y:0};return {clientX:p.x,clientY:p.y};};
 window.ChartHover={show,hide,hideAll,bind,bar,point};
})();
(()=>{
 let identity=null;const nativeFetch=window.fetch.bind(window);
 window.fetch=async(...args)=>{
  let response=await nativeFetch(...args);const url=String(args[0]);
  if(url.startsWith('/api/')&&!url.startsWith('/api/auth/login')){
   if(response.status===401)location.replace('/login?reason=expired');
   if(response.status===428&&location.pathname!=='/account')location.replace('/account');
   if(!response.ok&&!response.headers.get('Content-Type')?.includes('application/json')){
    const message=[413,414,431].includes(response.status)?'This request is too large. Shorten or remove a filter and retry.':'The service is temporarily unavailable. Please retry shortly.';
    response=new Response(JSON.stringify({error:message}),{status:response.status,headers:{'Content-Type':'application/json'}});
   }
  }
  return response;
 };
 async function api(path,options={}){
  const mutation=options.method&&options.method!=='GET';
  const controller=new AbortController(),external=options.signal,abort=()=>controller.abort(),timer=setTimeout(abort,60000);
  if(external?.aborted)abort();else external?.addEventListener('abort',abort,{once:true});
  try{
   const response=await fetch(path,{...options,signal:controller.signal,headers:{...(mutation?{'Content-Type':'application/json','X-CSRF-Token':identity?.csrf||''}:{}),...options.headers}});
   const result=await response.json();if(!response.ok)throw Error(result.error||'The request could not finish.');return result;
  }catch(error){if(error.name==='AbortError'&&!external?.aborted)throw Error('The request timed out. Please retry.');throw error;}
  finally{clearTimeout(timer);external?.removeEventListener('abort',abort);}
 }
 const ready=(async()=>{
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
  let response;
  try{response=await nativeFetch('/api/auth/me',{signal:controller.signal});}finally{clearTimeout(timer);}
  if(!response.ok){location.replace('/login');throw Error('Sign-in required.');}
  identity=await response.json();
  if(identity.user.must_change&&location.pathname!=='/account'){location.replace('/account');throw Error('Password change required.');}
  for(const el of document.querySelectorAll('[data-account-name]')){el.textContent=identity.user.name;el.title=identity.user.name+' ('+identity.user.email+')';}
  for(const el of document.querySelectorAll('[data-account-email]'))el.textContent=identity.user.email;
  for(const el of document.querySelectorAll('[data-admin-link]'))el.hidden=identity.user.role!=='admin';
  for(const button of document.querySelectorAll('[data-sign-out]'))button.onclick=async()=>{
   button.disabled=true;try{await api('/api/auth/logout',{method:'POST',body:'{}'});location.replace('/login?reason=signedout');}
   catch(error){button.disabled=false;const notice=document.getElementById('account-notice')||document.getElementById('menu-notice')||document.getElementById('error');if(notice){notice.hidden=false;notice.textContent=error.message;}}
  };
  const form=document.getElementById('password-form');
  if(form){
   document.getElementById('password-heading').textContent=identity.user.must_change?'Set your own password':'Change your password';
   form.onsubmit=async event=>{
    event.preventDefault();const notice=document.getElementById('account-notice');notice.hidden=true;
    const current=form.elements.current_password.value,password=form.elements.new_password.value;
    if(password!==form.elements.confirm_password.value){notice.textContent='The new passwords do not match.';notice.hidden=false;return;}
    const button=form.querySelector('button[type=submit]');button.disabled=true;
    try{await api('/api/auth/password',{method:'POST',body:JSON.stringify({current_password:current,new_password:password})});location.replace('/login?reason=changed');}
    catch(error){notice.hidden=false;notice.textContent=error.message;}finally{button.disabled=false;}
   };
  }
  return identity;
 })();
 // Pages awaiting this promise handle UI errors; avoid an unhandled rejection on navigation.
 ready.catch(()=>{});window.Session={ready,api};
})();
