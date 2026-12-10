"""Bounded process queue; Tk widgets are only touched by the main UI thread."""
from dataclasses import asdict
from pathlib import Path
import json
import queue
import subprocess
import threading

from core import ROOT,DATA,ACTIVE,atomic_json,child_python

HIDDEN=getattr(subprocess,'CREATE_NO_WINDOW',0)

class Controller:
    def __init__(self,state):
        self.state=state;self.events=queue.Queue();self.active={};self.running=False;self.updating=False;self.resume_after_stop=set()
        self.notice='Ready. Paste video links to begin.'
    def find(self,key):return next((j for j in self.state.jobs if j.key==key),None)
    def start(self):
        if self.updating:return
        for job in self.state.jobs:
            if job.state=='Paused' and job.key not in self.active:job.state='Queued';job.error=''
            elif job.state=='Paused':self.resume_after_stop.add(job.key)
        self.running=True;self.state.save();self.pump()
    def pump(self):
        if not self.running or self.updating:return
        limit=max(1,min(3,int(self.state.settings.get('parallel',2))));changed=False
        for job in self.state.jobs:
            if len(self.active)>=limit:break
            if job.state!='Queued' or job.key in self.active:continue
            if any((self.find(key).video_id,self.find(key).output)==(job.video_id,job.output) for key in self.active):continue
            request=Path(self.state.settings.get('info_root',DATA))/'requests'/(job.key+'.json');atomic_json(request,asdict(job))
            try:
                process=subprocess.Popen([child_python(),'-u',str(ROOT/'worker.py'),'--request',str(request)],cwd=ROOT,
                    stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,encoding='utf-8',errors='replace',creationflags=HIDDEN)
            except OSError as e:job.state='Failed';job.error=str(e);changed=True;continue
            job.state='Resolving';job.progress='Finding highest available quality';job.error=''
            self.active[job.key]={'process':process,'stopping':False}
            changed=True
            threading.Thread(target=self._read,args=(job.key,process),daemon=True).start()
        if changed:self.state.save()
    def _read(self,key,process):
        folder=Path(self.state.settings.get('info_root',DATA))/'logs';folder.mkdir(parents=True,exist_ok=True)
        try:
            with (folder/(key+'.log')).open('w',encoding='utf-8') as log:
                for line in process.stdout:
                    try:event=json.loads(line)
                    except (ValueError,TypeError):log.write(line);log.flush();continue
                    if event.get('kind')!='progress':log.write(line);log.flush()
                    self.events.put((key,event))
        finally:
            process.stdout.close();self.events.put((key,{'kind':'exit','code':process.wait()}))
    def poll(self):
        changed=False;save=False
        for _ in range(1000):
            try:key,event=self.events.get_nowait()
            except queue.Empty:break
            if key=='update':
                self.updating=False;self.notice=event['text'];changed=True;continue
            job=self.find(key)
            if not job:continue
            kind=event.get('kind');changed=True
            if kind=='exit':
                self.active.pop(key,None)
                if job.state=='Paused' and key in self.resume_after_stop:job.state='Queued';job.error=''
                self.resume_after_stop.discard(key)
                if job.state in ACTIVE:
                    job.state='Failed';job.error='Download process stopped unexpectedly. Retry to resume.';job.progress='Retry available'
                save=True;continue
            if job.state=='Paused' and kind!='done':continue
            if kind=='metadata':
                for field in ('title','quality','folder'):
                    if event.get(field):setattr(job,field,event[field])
                save=True
            elif kind=='progress':
                job.state='Downloading';job.speed=event.get('speed') or 0;job.eta=event.get('eta')
                total=event.get('total');done=event.get('downloaded',0)
                job.progress=event.get('stream','Video')+' '+(f'{min(100,done/total*100):.1f}%' if total else 'downloading')
                if event.get('finished'):job.progress='Stream downloaded; preparing final file'
            elif kind=='phase':job.state=event['text'];job.progress=event.get('detail','Combining streams without re-encoding');job.speed=0;job.eta=None
            elif kind in ('done','partial'):
                for field in ('title','quality','folder','video','thumbnail'):
                    if event.get(field):setattr(job,field,event[field])
                job.state='Completed' if kind=='done' else 'Needs retry';job.error=event.get('error','');job.speed=0;job.eta=None
                job.progress='Already downloaded; skipped safely' if event.get('skipped') else 'Video + thumbnail saved' if kind=='done' and job.mode!='thumbnail' else 'Thumbnail saved' if kind=='done' else 'Video saved; thumbnail needs retry'
                save=True
            elif kind=='error':job.state='Failed';job.error=event.get('text','Download failed.');job.progress='Retry available';job.speed=0;job.eta=None;save=True
            elif kind=='warning':self.notice=event.get('text','')
            elif kind=='message' and job.state=='Resolving':self.notice='Finding video details. Download progress appears in the queue.'
        if save:self.state.save()
        if self.running:self.pump_if_needed()
        return changed
    def pump_if_needed(self):
        if len(self.active)<int(self.state.settings.get('parallel',2)) and any(j.state=='Queued' for j in self.state.jobs):self.pump()
        elif not self.active and not any(j.state=='Queued' for j in self.state.jobs):
            self.running=False
            errors=sum(j.state in ('Failed','Needs retry') for j in self.state.jobs)
            self.notice=f'Queue finished. {errors} item(s) need attention.' if errors else 'All videos and thumbnails are ready.'
    def pause(self):
        self.running=False;self.resume_after_stop.clear()
        for key,item in list(self.active.items()):
            job=self.find(key)
            if item['stopping']:continue
            if job.state in ('Completed','Failed','Needs retry'):continue
            item['stopping']=True;job.state='Paused';job.progress='Partial files kept; Start downloads resumes';job.speed=0;job.eta=None
            threading.Thread(target=self._stop,args=(item['process'],),daemon=True).start()
        for job in self.state.jobs:
            if job.state=='Queued':job.state='Paused';job.progress='Ready to resume'
        self.notice='Paused. Downloaded parts are kept for resume.';self.state.save()
    @staticmethod
    def _stop(process):
        if process.poll() is None:
            try:subprocess.run(['taskkill','/PID',str(process.pid),'/T','/F'],capture_output=True,creationflags=HIDDEN,timeout=15)
            except (OSError,subprocess.TimeoutExpired):
                if process.poll() is None:process.terminate()
    def retry(self,keys):
        for key in keys:
            job=self.find(key)
            if job and key not in self.active:job.state='Queued';job.error='';job.progress='Waiting to retry'
        self.state.save();self.start()
    def update(self):
        if self.active or self.updating:return
        self.updating=True;self.running=False;self.notice='Updating the YouTube engine...'
        def install():
            try:
                result=subprocess.run([child_python(),'-m','pip','install','--disable-pip-version-check','--upgrade','yt-dlp[default]'],capture_output=True,text=True,encoding='utf-8',errors='replace',creationflags=HIDDEN,timeout=180)
                DATA.mkdir(exist_ok=True);(DATA/'update.log').write_text(result.stdout+result.stderr,encoding='utf-8')
                text='YouTube engine updated. Ready to download.' if not result.returncode else 'Update failed. See data/update.log; your downloads were not changed.'
            except Exception as e:text='Could not update: '+str(e)
            self.events.put(('update',{'text':text}))
        threading.Thread(target=install,daemon=True).start()
