"""Add verified missing full episodes to the running queue without stopping it."""
import gc
import json
from pathlib import Path
from core import Job,atomic_json

def append_matches():
    app=next((o for o in gc.get_objects() if type(o).__name__=='App' and hasattr(o,'controller') and hasattr(o,'root')),None)
    if app is None:raise RuntimeError('The running downloader was not found.')
    info=Path(r'D:\YT Downloads\_metadata\Aap Ki Adalat')
    root=Path(r'Y:\Aap Ki Adalat').resolve()
    candidates=json.loads((info/'Hindi_reference_search/approved_episodes.json').read_text(encoding='utf-8'))
    allowed={'Bangla','Gujarati','Tamil','Odia','Malayalam','Marathi','Telugu','Kannada'}
    known={(j.source_tab.casefold(),j.video_id,j.mode) for j in app.state.jobs};added=[]
    for row in candidates:
        language=row['language']
        if language not in allowed:raise ValueError('Unexpected language in approved matches.')
        job=Job.new(row['url'],info/'downloads'/language,'mp4',16)
        identity=(language.casefold(),job.video_id,job.mode)
        if identity in known:continue
        destination=(root/language).resolve();destination.relative_to(root)
        job.dest_dir=str(destination);job.organization_root=str(root);job.folder=str(destination)
        job.source_tab=language;job.file_name=row['guest'];job.title=row['verified_title']
        job.progress='Queued from the Hindi guest reference';app.state.jobs.append(job);known.add(identity)
        added.append({'tab':language,'video_id':job.video_id,'name':job.file_name,'key':job.key})
    app.state.save()
    app.controller.notice=str(len(added))+' verified reference episodes added. Downloads are continuing.'
    if not app.controller.running:app.controller.start()
    else:app.controller.pump()
    app.render();atomic_json(info/'Hindi_reference_search/queue_additions.json',{'added':len(added),'total':len(app.state.jobs),'jobs':added})

append_matches()
