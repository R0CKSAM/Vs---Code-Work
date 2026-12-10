"""Queue newly supplied spreadsheet links while current downloads continue."""
import gc
import json
from pathlib import Path
from core import Job,atomic_json

def append_changes():
    app=next((o for o in gc.get_objects() if type(o).__name__=='App' and hasattr(o,'controller') and hasattr(o,'root')),None)
    if app is None:raise RuntimeError('The running downloader was not found.')
    info=Path(r'D:\YT Downloads\_metadata\Aap Ki Adalat');root=Path(r'Y:\Aap Ki Adalat').resolve()
    rows=json.loads((info/'Hindi_reference_search/extra_sheet_jobs.json').read_text(encoding='utf-8'))
    known={(j.source_tab,j.video_id) for j in app.state.jobs};added=[]
    for row in rows:
        language=row['language'];destination=(root/language).resolve();destination.relative_to(root)
        job=Job.new(row['url'],info/'downloads'/language,'mp4',16)
        if (language,job.video_id) in known:continue
        job.dest_dir=str(destination);job.organization_root=str(root);job.folder=str(destination)
        job.source_tab=language;job.file_name=row['guest'].strip();job.title=row['verified_title'];job.progress='Queued from the updated sheet'
        app.state.jobs.append(job);known.add((language,job.video_id));added.append(job.video_id)
    app.state.save();app.controller.notice='The updated sheet and Hindi-reference matches are queued.'
    if not app.controller.running:app.controller.start()
    else:app.controller.pump()
    app.render();atomic_json(info/'Hindi_reference_search/extra_sheet_queue_additions.json',{'added':len(added),'total':len(app.state.jobs),'ids':added})

append_changes()
