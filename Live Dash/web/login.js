'use strict';
const form=document.getElementById('login-form'),notice=document.getElementById('login-error'),button=form.querySelector('button[type="submit"]');
const reasons={expired:'Your session ended. Please sign in again.',signedout:'You have signed out.',changed:'Password updated. Sign in with your new password.'};
const message=reasons[new URLSearchParams(location.search).get('reason')];
if(message){document.getElementById('login-note').textContent=message;document.getElementById('login-note').hidden=false;}
document.getElementById('show-password').onclick=event=>{
 const show=form.elements.password.type==='password';form.elements.password.type=show?'text':'password';
 event.currentTarget.textContent=show?'Hide':'Show';event.currentTarget.setAttribute('aria-label',show?'Hide password':'Show password');event.currentTarget.setAttribute('aria-pressed',String(show));
};
form.onsubmit=async event=>{
 event.preventDefault();notice.hidden=true;button.disabled=true;button.textContent='Signing in…';form.setAttribute('aria-busy','true');
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
 try{
  const response=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:form.elements.username.value,password:form.elements.password.value}),signal:controller.signal});
  const result=await response.json().catch(()=>({error:'The sign-in service is temporarily unavailable. Please retry.'}));if(!response.ok||!result.user)throw Error(result.error||'Sign-in failed. Please retry.');
  form.elements.password.value='';location.replace(result.user.must_change?'/account':'/');
 }catch(error){notice.hidden=false;notice.textContent=error.name==='AbortError'?'The service took too long to respond. Try again.':error.message;}
 finally{clearTimeout(timer);button.disabled=false;button.textContent='Sign in';form.setAttribute('aria-busy','false');}
};
