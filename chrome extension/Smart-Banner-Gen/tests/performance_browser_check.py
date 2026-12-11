"""Measure network-folder polling, checkpoint writes and exact PNG preservation.

Uses native browser directory handles in an isolated profile, never live chats.
"""
import functools
import http.server
import json
import threading
from playwright.sync_api import sync_playwright
from studio_browser_check import ROOT, ARTIFACTS, FIXTURE

METRICS = r'''(()=>{
 if(!location.href.startsWith('http://127.0.0.1'))return;
 window.perfCounts={entries:0,puts:0,reads:0,encodes:0,decodes:0};
 const entries=FileSystemDirectoryHandle.prototype.entries;
 FileSystemDirectoryHandle.prototype.entries=function(...args){perfCounts.entries++;return entries.apply(this,args);};
 const put=IDBObjectStore.prototype.put,get=IDBObjectStore.prototype.get;
 IDBObjectStore.prototype.put=function(value,key){if(/(?:^|:)state$/.test(key))perfCounts.puts++;return put.call(this,value,key);};
 IDBObjectStore.prototype.get=function(key){if(/(?:^|:)state$/.test(key))perfCounts.reads++;return get.call(this,key);};
 const bitmap=window.createImageBitmap;window.createImageBitmap=function(...args){perfCounts.decodes++;return bitmap.apply(this,args);};
 const toBlob=HTMLCanvasElement.prototype.toBlob;
 HTMLCanvasElement.prototype.toBlob=function(...args){perfCounts.encodes++;return toBlob.apply(this,args);};
})();'''


def main():
    class Handler(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *args): pass
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(ROOT)))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    result = {}
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel='chrome', headless=True)
            context = browser.new_context()
            context.add_init_script(FIXTURE.replace("if(message.type==='BANNER_POLL')return", "if(message.type==='BANNER_POLL'&&env().hold)return {ok:true,found:true,idle:false,path:'/c/a',urls:[]};if(message.type==='BANNER_POLL')return"))
            context.add_init_script(METRICS)
            page = context.new_page()
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(f'http://127.0.0.1:{server.server_port}/batches.html')
            page.evaluate('batchTestReady')
            page.evaluate("async()=>{await BatchTest.a.getDirectoryHandle('1920 \\u00d7 1080 px',{create:true});BatchTest.pick.push(BatchTest.a);BatchTest.hold=true;}")
            page.locator('#batch-add').click()
            page.get_by_label('Chat for Folder A', exact=True).select_option('101')
            page.locator('#batch-portrait').uncheck()
            page.locator('#batch-start').click()
            page.wait_for_function("BatchTest.messages.some(m=>m.type==='BANNER_POLL')", timeout=15000)
            frame = next(f for f in page.frames if 'embedded=1' in f.url)
            frame.evaluate("window.firstQueueRow=document.querySelector('#queue').firstChild;perfCounts={entries:0,puts:0,reads:0,encodes:0,decodes:0}")
            page.evaluate('perfCounts.reads=0')
            before = page.evaluate("BatchTest.messages.filter(m=>m.type==='BANNER_POLL').length")
            page.wait_for_timeout(11200)
            idle = frame.evaluate('({...perfCounts,sameRow:firstQueueRow===document.querySelector("#queue").firstChild})')
            idle['studio_queue_reads'] = page.evaluate('perfCounts.reads')
            idle['polls'] = page.evaluate("BatchTest.messages.filter(m=>m.type==='BANNER_POLL').length") - before
            assert idle['polls'] >= 2, idle
            assert idle['entries'] == idle['puts'] == idle['studio_queue_reads'] == 0, idle
            assert idle['sameRow'], idle
            result['unchanged_generation_wait_11_seconds'] = idle
            page.evaluate('BatchTest.hold=false')
            page.wait_for_function("document.querySelector('#batch-rows').innerText.includes('COMPLETE')", timeout=35000)
            final = frame.evaluate('perfCounts')
            assert final['encodes'] == 0, final
            assert final['decodes'] == 2, final
            result['exact_png_save_decodes']=final['decodes']
            preserved = page.evaluate('''async()=>{
              const folder=await BatchTest.a.getDirectoryHandle('1920 \\u00d7 1080 px');
              const file=await(await folder.getFileHandle('same_key.png')).getFile();
              const expected=await(await fetch(BatchTest.assets[101])).arrayBuffer();
              const actual=await file.arrayBuffer();
              return actual.byteLength===expected.byteLength&&new Uint8Array(actual).every((b,i)=>b===new Uint8Array(expected)[i]);
            }''')
            assert preserved
            assert page.evaluate("BatchTest.messages.filter(m=>m.type==='BANNER_RUN').length") == 1
            result['exact_png_bytes_preserved'] = preserved
            result['png_canvas_reencodes'] = final['encodes']
            result['no_duplicate_submission'] = True

            # A large existing folder is enumerated once, rather than per source.
            page.evaluate('''async()=>{
              const storage=await navigator.storage.getDirectory(),root=await storage.getDirectoryHandle('Existing folder',{create:true});
              const output=await root.getDirectoryHandle('1920 \\u00d7 1080 px',{create:true});
              const source=await(await BatchTest.a.getFileHandle('same_key.png')).getFile();
              const generated=await(await fetch(BatchTest.assets[101])).blob();
              for(let i=0;i<40;i++)for(const[dir,blob]of [[root,source],[output,generated]]){
                const file=await dir.getFileHandle(dir===output&&i===1?'KEY_1.PNG':'key_'+i+'.png',{create:true}),stream=await file.createWritable();await stream.write(blob);await stream.close();
              }
              BatchTest.pick.push(root);
            }''')
            page.locator('#batch-add').click()
            page.get_by_label('Chat for Existing folder', exact=True).select_option('102')
            page.locator('#batch-start').click()
            page.wait_for_function("document.querySelectorAll('#batch-rows tr')[1]?.innerText.includes('COMPLETE')", timeout=15000)
            existing = next(f for f in page.frames if f != page.main_frame and f != frame)
            counts = existing.evaluate('perfCounts')
            assert counts['entries'] == 3, counts  # two source-root passes + one output-directory pass
            assert counts['encodes'] == 0, counts
            assert not page.evaluate("BatchTest.messages.some(m=>m.type==='BANNER_RUN'&&m.id===102)")
            result['40_valid_outputs_scan'] = counts
            result['valid_existing_files_kept_without_generation'] = True
            existing.evaluate("""async()=>{const id=new URL(location.href).searchParams.get('queue'),o=indexedDB.open('smart-banner-gen',1),db=await new Promise(resolve=>o.onsuccess=()=>resolve(o.result)),key='queue:'+id+':state',get=db.transaction('data').objectStore('data').get(key),s=await new Promise(resolve=>get.onsuccess=()=>resolve(get.result));s.jobs[0].status='queued';s.status='paused';s.pending=null;const tx=db.transaction('data','readwrite');tx.objectStore('data').put(s,key);await new Promise(resolve=>tx.oncomplete=resolve);} """)
            existing.goto(existing.url)
            page.wait_for_function("document.querySelectorAll('#batch-rows tr')[1]?.innerText.includes('PAUSED')")
            existing.evaluate('perfCounts={entries:0,puts:0,reads:0,encodes:0,decodes:0}')
            page.locator('#batch-start').click()
            page.wait_for_function("document.querySelectorAll('#batch-rows tr')[1]?.innerText.includes('COMPLETE')",timeout=15000)
            direct=existing.evaluate('perfCounts');assert direct['entries']==0,direct
            assert not page.evaluate("BatchTest.messages.some(m=>m.type==='BANNER_RUN'&&m.id===102)")
            result['resume_existing_png_without_directory_scan']=direct
            result['case_insensitive_output_match']=True
            result['errors'] = errors
            assert not errors, errors
            browser.close()
    finally:
        server.shutdown()
        thread.join(timeout=5)
    ARTIFACTS.mkdir(exist_ok=True)
    (ARTIFACTS/'performance-result.json').write_text(json.dumps(result, indent=2))
    print(json.dumps(result))


if __name__ == '__main__': main()
