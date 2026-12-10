"""Switch the running queue to the selected sets, stopping unrelated work."""
import gc
import json
import threading
from pathlib import Path
from dataclasses import asdict
from core import DATA,Job,atomic_json

def apply_sets():
    app=next((o for o in gc.get_objects() if type(o).__name__=='App' and hasattr(o,'controller') and hasattr(o,'root')),None)
    if app is None:raise RuntimeError('The running downloader was not found.')
    info=Path(r'D:\YT Downloads\_metadata\Aap Ki Adalat');folder=info/'Hindi_reference_search'
    plan=json.loads((folder/'selected_15_per_language.json').read_text(encoding='utf-8'));root=Path(plan['root']).resolve()
    selected={(r['language'],r['video_id']):r for r in plan['videos']}
    if len(selected)!=135:raise ValueError('The selected set must contain 135 unique language/video pairs.')
    controller=app.controller;controller.running=False;controller.resume_after_stop.clear()
    atomic_json(folder/'queue_before_15_selection.json',{'settings':app.state.settings,'jobs':[asdict(j) for j in app.state.jobs]})
    retired=[j for j in app.state.jobs if (j.source_tab,j.video_id) not in selected]
    for job in retired:
        item=controller.active.get(job.key)
        if item and job.state not in ('Completed','Failed','Needs retry'):
            item['stopping']=True;job.state='Paused';job.progress='Excluded from the selected 15-video set'
            threading.Thread(target=controller._stop,args=(item['process'],),daemon=True).start()
        elif job.state=='Queued':job.state='Paused';job.progress='Excluded from the selected 15-video set'
    controller.notice='Keeping the Hindi-reference sets and newest full-episode fillers only.'
    app.state.save();app.render()
    def finish_switch():
        if any(j.key in controller.active for j in retired):app.root.after(300,finish_switch);return
        previous={(j.source_tab,j.video_id):j for j in app.state.jobs};jobs=[]
        for row in plan['videos']:
            job=previous.get((row['language'],row['video_id']))
            if job is None:
                job=Job.new(row['url'],info/'downloads'/row['language'],'mp4',16)
                job.dest_dir=str(root/row['language']);job.organization_root=str(root);job.folder=job.dest_dir;job.source_tab=row['language'];job.title=row['title']
            job.file_name=row['name']
            if job.state in ('Paused','Failed','Needs retry'):job.state='Queued';job.error=''
            jobs.append(job)
        atomic_json(folder/'retired_jobs.json',[asdict(j) for j in retired])
        app.state.jobs=jobs;app.state.save();controller.running=True;controller.pump();app.render()
        atomic_json(folder/'selection_applied.json',{'selected':len(jobs),'retired':len(retired),'status':'downloading_selected_sets'})
    app.root.after(300,finish_switch)

apply_sets()
