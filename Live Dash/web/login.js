'use strict';
const form=document.getElementById('login-form'),notice=document.getElementById('login-error'),button=form.querySelector('button[type="submit"]');
const reasons={expired:'Your session ended. Please sign in again.',signedout:'You have signed out.',changed:'Password updated. Sign in with your new password.'};
const message=reasons[new URLSearchParams(location.search).get('reason')];
const note=document.getElementById('login-note');
if(message){note.textContent=message;note.hidden=false;}
const inputs=[form.elements.username,form.elements.password];
function clearError(){
 notice.hidden=true;
 for(const input of inputs){input.removeAttribute('aria-invalid');input.removeAttribute('aria-describedby');}
}
function showError(title,message,invalid=false){
 note.hidden=true;
 document.getElementById('login-error-title').textContent=title;
 document.getElementById('login-error-message').textContent=message;
 if(invalid)for(const input of inputs){input.setAttribute('aria-invalid','true');input.setAttribute('aria-describedby','login-error-message');}
 notice.hidden=false;notice.focus();
}
for(const input of inputs)input.addEventListener('input',clearError);
document.getElementById('show-password').onclick=event=>{
 const show=form.elements.password.type==='password';form.elements.password.type=show?'text':'password';
 event.currentTarget.textContent=show?'Hide':'Show';event.currentTarget.setAttribute('aria-label',show?'Hide password':'Show password');event.currentTarget.setAttribute('aria-pressed',String(show));
};
form.onsubmit=async event=>{
 event.preventDefault();if(button.disabled)return;
 clearError();note.hidden=true;button.disabled=true;button.textContent='Signing in…';form.setAttribute('aria-busy','true');
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
 try{
  const response=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:form.elements.username.value,password:form.elements.password.value}),signal:controller.signal});
  if(!response.ok){
   if(response.status===401)showError('Check your details','Incorrect username or password. Please try again.',true);
   else if(response.status===429)showError('Too many attempts','Please wait 15 minutes before trying again.');
   else if(response.status===403)showError('Sign-in unavailable','Reload this page and try again.');
   else showError('Service unavailable','We couldn’t sign you in right now. Please try again shortly.');
   return;
  }
  const result=await response.json().catch(()=>null);
  if(!result?.user){showError('Service unavailable','We couldn’t sign you in right now. Please try again shortly.');return;}
  form.elements.password.value='';location.replace(result.user.must_change?'/account':'/');
 }catch(error){
  if(error.name==='AbortError')showError('Taking longer than expected','The service took too long to respond. Please try again.');
  else showError('Can’t connect','Check your connection and try again.');
 }
 finally{clearTimeout(timer);button.disabled=false;button.textContent='Sign in';form.setAttribute('aria-busy','false');}
};
