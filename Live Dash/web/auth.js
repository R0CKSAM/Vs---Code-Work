'use strict';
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
  const response=await fetch(path,{...options,headers:{...(mutation?{'Content-Type':'application/json','X-CSRF-Token':identity?.csrf||''}:{}),...options.headers}});
  const result=await response.json();if(!response.ok)throw Error(result.error||'The request could not finish.');return result;
 }
 const ready=(async()=>{
  const response=await nativeFetch('/api/auth/me');if(!response.ok){location.replace('/login');throw Error('Sign-in required.');}
  identity=await response.json();
  if(identity.user.must_change&&location.pathname!=='/account'){location.replace('/account');throw Error('Password change required.');}
  for(const el of document.querySelectorAll('[data-account-name]'))el.textContent=identity.user.name;
  for(const el of document.querySelectorAll('[data-admin-link]'))el.hidden=identity.user.role!=='admin';
  for(const button of document.querySelectorAll('[data-sign-out]'))button.onclick=async()=>{
   button.disabled=true;try{await api('/api/auth/logout',{method:'POST',body:'{}'});location.replace('/login?reason=signedout');}
   catch(error){button.disabled=false;const notice=document.getElementById('account-notice')||document.getElementById('error');if(notice){notice.hidden=false;notice.textContent=error.message;}}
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
