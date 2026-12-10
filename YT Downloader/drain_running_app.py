"""Run on the existing app's main thread: finish active workers, hold queue."""
import gc
from pathlib import Path
from core import DATA,atomic_json

def hold_after_active():
    app=next((obj for obj in gc.get_objects() if type(obj).__name__=='App' and hasattr(obj,'controller') and hasattr(obj,'root')),None)
    if app is None:raise RuntimeError('The running downloader app was not found.')
    controller=app.controller
    controller.running=False
    controller.resume_after_stop.clear()
    waiting=0
    for job in app.state.jobs:
        if job.state=='Queued':
            job.state='Paused';job.progress='Waiting for your next instruction';waiting+=1
    record=Path(app.state.settings.get('info_root',DATA))/'stop_after_active.json'
    active=[{'key':key,'pid':item['process'].pid,'video_id':controller.find(key).video_id,'name':controller.find(key).file_name,'tab':controller.find(key).source_tab} for key,item in controller.active.items()]
    controller.notice='Finishing the current downloads. Remaining videos are paused.'
    app.state.save();app.render()
    atomic_json(record,{'status':'finishing_active','active_at_stop':active,'queued_paused':waiting})
    def check_finished():
        if controller.active:
            app.root.after(500,check_finished);return
        controller.running=False
        controller.notice='Stopped. Waiting for your next instruction.'
        app.state.save();app.render()
        atomic_json(record,{'status':'stopped','active_at_stop':active,'queued_paused':waiting,'completed':sum(j.state=='Completed' for j in app.state.jobs),'attention':[{'name':j.file_name,'error':j.error} for j in app.state.jobs if j.state in ('Failed','Needs retry')]})
    app.root.after(500,check_finished)

hold_after_active()
