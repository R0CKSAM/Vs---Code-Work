"""Parallel workers with real browser directory handles; no live ChatGPT calls."""
import functools
import http.server
import json
import sys
from pathlib import Path
import threading
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
ARTIFACTS=Path(r'D:\Vs - Code Work\.tmp\banner-batch-qa')
FIXTURE=r'''(()=>{
 if(!location.href.startsWith('http://127.0.0.1'))return;
 if(window===top){
  window.BatchTest={tabs:[{id:101,title:'Folder A chat',url:'https://chatgpt.com/c/a'},{id:102,title:'Folder B chat',url:'https://chatgpt.com/c/b'},{id:103,title:'Folder C chat',url:'https://chatgpt.com/c/c'},{id:104,title:'Folder D chat',url:'https://chatgpt.com/c/d'}],messages:[],runtime:[],pick:[],fail:new Set(),assets:{}};
  window.batchTestReady=(async()=>{
   const storage=await navigator.storage.getDirectory();
   Object.defineProperty(FileSystemHandle.prototype,'queryPermission',{value:async()=> 'granted',configurable:true});
   Object.defineProperty(FileSystemHandle.prototype,'requestPermission',{value:async()=> 'granted',configurable:true});
   async function image(w,h,color){const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;const ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,w,h);return new Promise(r=>canvas.toBlob(r,'image/png'));}
   async function folder(parent,name){const dir=await parent.getDirectoryHandle(name,{create:true});const file=await dir.getFileHandle('same_key.png',{create:true});const stream=await file.createWritable();await stream.write(await image(640,360,'#aabbcc'));await stream.close();return dir;}
   BatchTest.a=await folder(storage,'Folder A');BatchTest.b=await folder(storage,'Folder B');
   BatchTest.parent=await storage.getDirectoryHandle('Parent',{create:true});BatchTest.c=await folder(BatchTest.parent,'Folder C');BatchTest.d=await folder(BatchTest.parent,'Folder D');
   for(const[id,color]of [[101,'#00aa00'],[102,'#aa00aa'],[103,'#aaaa00'],[104,'#00aaaa']]){
    const blob=await image(1920,1080,color);BatchTest.assets[id]=await new Promise(resolve=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.readAsDataURL(blob);});
   }
  })();
 }
 const env=()=>top.BatchTest;
 window.showDirectoryPicker=async()=>{await top.batchTestReady;const folder=env().pick.shift();if(!folder)throw Error('No fixture folder selected');return folder;};
 window.confirm=()=>true;
 window.chrome={
  tabs:{query:async()=>env().tabs.map(t=>({...t})),getCurrent:async()=>({id:1,url:location.origin+'/batches.html'}),
   update:async()=>{},create:async()=>{throw Error('Unexpected real tab creation');},
   sendMessage:async(id,message)=>{
    const q=new URL(location.href).searchParams.get('queue')||'default';env().messages.push({id,q,...message,at:Date.now()});
    if(message.type==='BANNER_CHECK')return {ok:true,version:'1.4.6',ready:true,clean:true,idle:true};
    if(message.type==='BANNER_RUN')return env().fail.has(id)?{ok:false,error:env().failText||'Simulated limit for this chat'}:{ok:true,path:env().tabs.find(t=>t.id===id).url.replace('https://chatgpt.com','')};
    if(message.type==='BANNER_POLL')return {ok:true,found:true,idle:true,path:env().tabs.find(t=>t.id===id).url.replace('https://chatgpt.com',''),urls:['https://chatgpt.com/result.png']};
    if(message.type==='BANNER_ASSET')return {ok:true,dataUrl:env().assets[id]};
    return {ok:true};
   }},windows:{update:async()=>{}},
  runtime:{getURL:file=>location.origin+'/'+file,sendMessage:async message=>{env().runtime.push({...message,at:Date.now()});return message.type==='BANNER_ALERT_STATUS'?{ok:true,enabled:true,permission:'granted'}:{ok:true,shown:message.type==='BANNER_NOTIFY'};}}
 };
})();'''


def main():
    ARTIFACTS.mkdir(exist_ok=True)
    class Handler(http.server.SimpleHTTPRequestHandler):
        def log_message(self,*args):pass
    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(ROOT)))
    thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
    result={}
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(channel='chrome',headless=True)
            context=browser.new_context(viewport={'width':1440,'height':1050})
            context.add_init_script(FIXTURE)
            page=context.new_page();errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
            page.goto(f'http://127.0.0.1:{server.server_port}/batches.html')
            page.evaluate('batchTestReady')
            def add(name,children=False):
                page.evaluate('(name)=>BatchTest.pick.push(BatchTest[name])',name)
                page.locator('#batch-add-children' if children else '#batch-add').click()
                page.locator('#batch-add').wait_for(state='visible')
                page.wait_for_function("!document.querySelector('#batch-add').disabled")
            add('a');add('b');add('a')
            assert page.locator('#batch-rows tr').count()==2
            result['duplicate_folder_kept']=True
            if '--chat-switch-only' in sys.argv:
                page.evaluate("""async()=>{const r=indexedDB.open('smart-banner-gen',1),db=await new Promise(resolve=>r.onsuccess=()=>resolve(r.result));const get=k=>new Promise(resolve=>{const q=db.transaction('data').objectStore('data').get(k);q.onsuccess=()=>resolve(q.result)});const rec=(await get('batch-registry'))[0];const tx=db.transaction('data','readwrite');tx.objectStore('data').put({jobs:[{id:'land',key:'same_key',name:'same_key.png',w:1920,h:1080,status:'waiting'},{id:'port',key:'same_key',name:'same_key.png',w:400,h:711,status:'queued'}],pending:{jobId:'land',token:'previous-sent-token',path:'/c/a'},status:'paused',tabId:101},'queue:'+rec.id+':state');await new Promise(resolve=>tx.oncomplete=resolve);} """)
                page.locator('#batch-refresh').click()
                page.wait_for_function("document.querySelector('#batch-rows select').value==='101'")
                page.evaluate('window.confirm=()=>false')
                page.get_by_label('Chat for Folder A',exact=True).select_option('102')
                page.wait_for_function("document.querySelector('#batch-rows select').value==='101'&&!document.querySelector('#batch-start').disabled")
                page.evaluate('window.confirm=()=>true')
                page.get_by_label('Chat for Folder A',exact=True).select_option('102')
                page.wait_for_function("document.querySelector('#batch-rows select').value==='102'&&!document.querySelector('#batch-start').disabled")
                details=page.evaluate("""async()=>{const r=indexedDB.open('smart-banner-gen',1),db=await new Promise(resolve=>r.onsuccess=()=>resolve(r.result));const get=k=>new Promise(resolve=>{const q=db.transaction('data').objectStore('data').get(k);q.onsuccess=()=>resolve(q.result)});const rec=(await get('batch-registry'))[0],s=await get('queue:'+rec.id+':state');const review=await BatchTest.a.getDirectoryHandle('Skipped Images'),file=await(await review.getFileHandle('same_key.png')).getFile();return {pending:s.pending,tabId:s.tabId,status:s.status,skipped:s.jobs.filter(j=>j.status==='skipped').length,token:s.jobs[0].skipHistory[0].checkpoint.token,sourceBytes:file.size,sends:BatchTest.messages.filter(m=>m.type==='BANNER_RUN').length};} """)
                assert details['pending'] is None and details['tabId']==102 and details['skipped']==2 and details['token']=='previous-sent-token' and details['sourceBytes']>0 and details['sends']==0,details
                page.locator('#batch-refresh').click();page.wait_for_timeout(2200)
                assert page.get_by_label('Chat for Folder A',exact=True).input_value()=='102'
                assert not errors,errors
                result={'chat_switch_confirmation_and_cancel':True,'selection_survives_refresh':True,'details':details,'errors':errors}
                (ARTIFACTS/'chat-switch-result.json').write_text(json.dumps(result));print(json.dumps(result));browser.close();return
            if '--quota-only' in sys.argv:
                page.get_by_label('Chat for Folder A',exact=True).select_option('101');page.get_by_label('Chat for Folder B',exact=True).select_option('102')
                page.locator('#batch-portrait').uncheck();page.locator('#batch-concurrency').select_option('1')
                page.evaluate("BatchTest.fail.add(101);BatchTest.failText='Image generation limit reached. Try again later.'")
                page.locator('#batch-start').click();page.locator('#batch-error').wait_for(state='visible')
                assert 'account limit' in page.locator('#batch-error').inner_text()
                page.wait_for_timeout(2500)
                assert page.evaluate("BatchTest.messages.filter(m=>m.type==='BANNER_RUN').map(m=>m.id)")==[101]
                assert not errors,errors
                result={'account_limit_holds_waiting_folders':True,'errors':errors}
                (ARTIFACTS/'quota-result.json').write_text(json.dumps(result));print(json.dumps(result));browser.close();return
            page.get_by_label('Chat for Folder A',exact=True).select_option('101')
            page.get_by_label('Chat for Folder B',exact=True).select_option('101')
            page.locator('#batch-portrait').uncheck();page.locator('#batch-start').click()
            page.locator('#batch-error').wait_for(state='visible')
            assert 'different ChatGPT' in page.locator('#batch-error').inner_text()
            assert not page.evaluate("BatchTest.messages.some(m=>m.type==='BANNER_RUN')")
            result['same_chat_blocked_before_send']=True
            page.get_by_label('Chat for Folder B',exact=True).select_option('102');page.locator('#batch-start').click()
            page.wait_for_function("BatchTest.messages.filter(m=>m.type==='BANNER_RUN').length===2",timeout=15000)
            times=page.evaluate("BatchTest.messages.filter(m=>m.type==='BANNER_RUN').map(m=>m.at)")
            assert max(times)-min(times)<5000,times
            result['parallel_start_delta_ms']=max(times)-min(times)
            page.locator('#batch-pause').click()
            try:
                page.wait_for_function("[...document.querySelectorAll('#batch-rows tr')].every(r=>r.innerText.includes('PAUSED'))&&document.querySelector('#batch-pause').disabled",timeout=20000)
            except Exception:
                print(json.dumps(page.evaluate("({rows:[...document.querySelectorAll('#batch-rows tr')].map(r=>r.innerText),error:document.querySelector('#batch-error').textContent,exceptions:BatchTest.messages.slice(-12)})")))
                raise
            assert page.evaluate("BatchTest.messages.filter(m=>m.type==='BANNER_RUN').length")==2
            page.locator('#batch-start').click()
            page.wait_for_function("[...document.querySelectorAll('#batch-rows tr')].every(r=>r.innerText.includes('COMPLETE'))",timeout=45000)
            assert page.evaluate("BatchTest.messages.filter(m=>m.type==='BANNER_RUN').length")==2
            result['pause_resume_keeps_submitted_jobs']=True
            result['two_queues_completed']=True
            colors=page.evaluate('''async()=>{
              const out=[];for(const folder of [BatchTest.a,BatchTest.b]){
               const dir=await folder.getDirectoryHandle('1920 × 1080 px');const file=await(await dir.getFileHandle('same_key.png')).getFile();
               const bitmap=await createImageBitmap(file);const canvas=document.createElement('canvas');canvas.width=1;canvas.height=1;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);out.push({width:bitmap.width,height:bitmap.height,pixel:[...ctx.getImageData(0,0,1,1).data]});bitmap.close();
              }return out;
            }''')
            assert all((r['width'],r['height'])==(1920,1080) for r in colors),colors
            assert colors[0]['pixel']!=colors[1]['pixel'],colors
            result['isolated_same_filename_outputs']=colors
            add('parent',children=True)
            assert page.locator('#batch-rows tr').count()==4
            result['bulk_subfolders']=True
            page.get_by_label('Include Folder A',exact=True).uncheck();page.get_by_label('Include Folder B',exact=True).uncheck()
            page.get_by_label('Chat for Folder C',exact=True).select_option('103');page.get_by_label('Chat for Folder D',exact=True).select_option('104')
            page.evaluate('BatchTest.fail.add(103)');page.locator('#batch-concurrency').select_option('1');page.locator('#batch-start').click()
            page.wait_for_function("BatchTest.messages.some(m=>m.type==='BANNER_RUN'&&m.id===104)",timeout=15000)
            assert 'Simulated limit' in page.locator('#batch-rows tr').nth(2).inner_text()
            page.wait_for_function("document.querySelectorAll('#batch-rows tr')[3].innerText.includes('COMPLETE')",timeout=45000)
            assert 'PAUSED' in page.locator('#batch-rows tr').nth(2).inner_text()
            result['one_failure_does_not_stop_other_folder']=True
            result['per_folder_alerts']=page.evaluate("BatchTest.runtime.filter(m=>m.type==='BANNER_NOTIFY').map(m=>({queue:m.queueId,kind:m.kind}))")
            page.screenshot(path=str(ARTIFACTS/'studio-desktop.png'),full_page=True)
            page.locator('#batch-rows tr').nth(0).get_by_role('button',name='Open controls').click()
            page.locator('#batch-inspector').wait_for(state='visible');page.locator('#batch-inspector-close').click()
            result['controls_preserve_worker']=True
            for width in [1440,768,390]:
                page.set_viewport_size({'width':width,'height':900});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
            page.screenshot(path=str(ARTIFACTS/'studio-mobile.png'),full_page=True)
            result['widths']=[1440,768,390];result['errors']=errors
            assert not errors,errors
            legacy=browser.new_context();legacy.add_init_script(FIXTURE)
            legacy_page=legacy.new_page();legacy_page.goto(f'http://127.0.0.1:{server.server_port}/batches.html');legacy_page.evaluate('batchTestReady')
            legacy_page.evaluate('''async()=>{
              const request=indexedDB.open('smart-banner-gen',1),db=await new Promise(resolve=>request.onsuccess=()=>resolve(request.result));
              const tx=db.transaction('data','readwrite'),store=tx.objectStore('data');store.put(BatchTest.a,'root');
              store.put({jobs:[{id:'saved',status:'saved'},{id:'pending',status:'waiting',name:'legacy.png'}],pending:{jobId:'pending',token:'original-token',path:'/c/a'},status:'paused',tabId:999},'state');
              await new Promise(resolve=>tx.oncomplete=resolve);
            }''')
            legacy_page.locator('#batch-refresh').click();legacy_page.locator('#batch-rows tr').wait_for()
            assert '1 / 2 ready' in legacy_page.locator('#batch-rows tr').inner_text()
            assert legacy_page.get_by_label('Chat for Folder A',exact=True).input_value()=='101'
            preserved=legacy_page.evaluate('''async()=>{const r=indexedDB.open('smart-banner-gen',1),db=await new Promise(resolve=>r.onsuccess=()=>resolve(r.result));const s=await new Promise(resolve=>{const q=db.transaction('data').objectStore('data').get('state');q.onsuccess=()=>resolve(q.result)});return s.pending.token;}''')
            assert preserved=='original-token'
            assert not legacy_page.evaluate("BatchTest.messages.some(m=>m.type==='BANNER_RUN')")
            result['legacy_queue_preserved_without_starting']=True
            legacy_page.evaluate("""async()=>{const r=indexedDB.open('smart-banner-gen',1),db=await new Promise(resolve=>r.onsuccess=()=>resolve(r.result));const tx=db.transaction('data','readwrite');tx.objectStore('data').put([{id:'default',label:'Stale folder name',selected:true}],'batch-registry');await new Promise(resolve=>tx.oncomplete=resolve);} """)
            legacy_page.locator('#batch-refresh').click()
            legacy_page.wait_for_function("document.querySelector('#batch-rows strong').textContent==='Folder A'")
            assert legacy_page.get_by_label('Chat for Folder A',exact=True).input_value()=='101'
            result['stale_folder_label_corrected']=True;legacy.close()
            browser.close()
    finally:server.shutdown();thread.join(timeout=5)
    (ARTIFACTS/'result.json').write_text(json.dumps(result,indent=2))
    print(json.dumps(result))


if __name__=='__main__':main()
