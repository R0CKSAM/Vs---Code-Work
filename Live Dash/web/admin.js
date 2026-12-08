'use strict';
(()=>{
 const $=id=>document.getElementById(id),form=$('user-form'),dialog=$('user-dialog');let users=[],selected=null,self=null;
 const stamp=value=>value?new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'}).format(new Date(value*1000)):'Never';
 function message(error,text){const el=$(error?'admin-notice':'admin-success');el.textContent=text;el.hidden=false;$(error?'admin-success':'admin-notice').hidden=true;}
 function cell(text){const td=document.createElement('td');td.textContent=text;return td;}
 function badge(text,tone){const td=cell(''),span=document.createElement('span');span.className='access-badge '+tone;span.textContent=text;td.append(span);return td;}
 function render(){
  const search=$('user-search').value.toLowerCase(),list=users.filter(u=>(u.name+' '+u.email).toLowerCase().includes(search));$('users-body').replaceChildren();
  for(const user of list){const tr=document.createElement('tr'),name=cell(user.name),username=document.createElement('small');username.textContent=user.email+(user.id===self.id?' · You':'');name.append(document.createElement('br'),username);const action=cell(''),button=document.createElement('button');button.className='secondary';button.textContent='Manage';button.onclick=()=>open(user);action.append(button);tr.append(name,badge(user.role==='admin'?'Admin':'Viewer','role'),badge(!user.active?'Disabled':user.must_change?'Password change required':'Active',!user.active?'off':user.must_change?'pending':'good'),cell(stamp(user.last_login)),action);$('users-body').append(tr);}
  $('user-count').textContent='('+users.length+')';$('users-empty').hidden=list.length>0;
 }
 async function load(){const data=await Session.api('/api/admin/users');users=data.users;render();}
 const auditLabels={'login.success':'Signed in','login.failed':'Sign-in failed',logout:'Signed out','user.created':'User created','user.updated':'User updated','email.changed':'Email changed','password.reset':'Password reset','password.changed':'Password changed','password.change_failed':'Password change failed','audit.account_removed':'Test account removed'};
 async function audit(){const data=await Session.api('/api/admin/audit');$('audit-body').replaceChildren();for(const event of data.events){const row=document.createElement('tr'),action=cell(auditLabels[event.action]||event.action);action.title=event.action;row.append(cell(stamp(event.at)),cell(event.actor),action,cell(event.target||'—'),cell(event.ip||'—'));$('audit-body').append(row);}}
 function open(user=null){
  selected=user;form.reset();$('reset-form').reset();$('user-error').hidden=true;$('user-dialog-title').textContent=user?'Manage '+user.name:'Add user';
  form.elements.name.value=user?.name||'';form.elements.email.value=user?.email||'';form.elements.email.disabled=user?.id===self.id;
  form.elements.role.value=user?.role||'viewer';form.elements.role.disabled=user?.id===self.id;
  form.elements.active.checked=user?!!user.active:true;form.elements.active.disabled=user?.id===self.id;
  $('active-label').hidden=!user;$('new-password-label').hidden=!!user;form.elements.password.required=!user;
  $('reset-form').hidden=!user||user.id===self.id;$('save-user').textContent=user?'Save changes':'Create account';
  $('user-help').textContent=user?.id===self.id?'Use Your account to change your own password. Another admin can change your role.':user?'Changing the email, role or account status signs it out everywhere.':'Share the temporary password privately. The user must change it at first sign-in.';
  dialog.showModal();form.elements.name.focus();
 }
 $('open-create').onclick=()=>open();$('close-user').onclick=()=>dialog.close();$('user-search').oninput=render;
 form.onsubmit=async event=>{
  event.preventDefault();const button=$('save-user');button.disabled=true;$('user-error').hidden=true;
  try{
   const data={name:form.elements.name.value,role:form.elements.role.value};if(!form.elements.email.disabled)data.email=form.elements.email.value;
   if(selected){data.active=form.elements.active.checked;await Session.api('/api/admin/users/'+selected.id,{method:'POST',body:JSON.stringify(data)});}
   else{data.email=form.elements.email.value;data.password=form.elements.password.value;await Session.api('/api/admin/users',{method:'POST',body:JSON.stringify(data)});}
   const created=!selected;dialog.close();form.reset();message(false,created?'Account created. Share its temporary password privately.':'Account updated.');await load();await audit();
  }catch(error){$('user-error').textContent=error.message;$('user-error').hidden=false;}finally{button.disabled=false;}
 };
 $('reset-form').onsubmit=async event=>{
  event.preventDefault();const button=event.target.querySelector('button');button.disabled=true;
  try{await Session.api('/api/admin/users/'+selected.id+'/password',{method:'POST',body:JSON.stringify({password:event.target.elements.password.value})});dialog.close();event.target.reset();message(false,'Password reset. Share the new temporary password privately.');await load();await audit();}
  catch(error){$('user-error').textContent=error.message;$('user-error').hidden=false;}finally{button.disabled=false;}
 };
 $('refresh-audit').onclick=()=>audit().catch(e=>message(true,e.message));
 Session.ready.then(async identity=>{self=identity.user;await load();await audit();}).catch(error=>message(true,error.message));
})();
