"""Verify the final 15 video/JPG pairs per language after the queue finishes."""
from pathlib import Path
from collections import Counter
import json
import time
from PIL import Image
from core import DATA,atomic_json
import archive_extra_downloads as archive

WORK=archive.WORK

def verify(state,plan):
    root=Path(plan['root']).resolve();expected={(r['language'],r['video_id']) for r in plan['videos']}
    jobs=state['jobs']
    if {(j['source_tab'],j['video_id']) for j in jobs}!=expected:raise RuntimeError('Selection changed; final check stopped without changing files.')
    protected=set()
    for job in jobs:
        for field in ('video','thumbnail'):
            path=Path(job[field]).resolve();path.relative_to(root)
            if not path.is_file() or not path.stat().st_size:raise RuntimeError('Missing selected output: '+str(path))
            protected.add(path)
        with Image.open(job['thumbnail']) as image:
            if image.format!='JPEG':raise RuntimeError('Thumbnail is not a genuine JPEG: '+job['thumbnail'])
            image.verify()
    try:archive.journal=json.loads(archive.JOURNAL.read_text(encoding='utf-8'))
    except (OSError,ValueError):archive.journal={}
    issues=[]
    # No workers remain at this point. Any unselected media in these folders
    # can be preserved on D: without racing a download's final file move.
    for language in sorted({j['source_tab'] for j in jobs}):
        folder=root/language;folder.resolve().relative_to(root)
        for path in folder.iterdir():
            if not path.is_file() or path.resolve() in protected or path.name.lower()=='thumbs.db':continue
            try:result=archive.move_file(path,archive.ARCHIVE/language/path.name)
            except Exception as error:issues.append(str(error));continue
            if result['status']!='moved':issues.append(result)
    counts={}
    for language in sorted({j['source_tab'] for j in jobs}):
        media=[p for p in (root/language).iterdir() if p.is_file()]
        videos=sum(p.suffix.lower() in {'.mp4','.mkv','.webm','.mov'} for p in media)
        jpgs=sum(p.suffix.lower()=='.jpg' for p in media)
        counts[language]={'videos':videos,'jpg_thumbnails':jpgs,'correct':videos==15 and jpgs==15}
    report={'complete':not issues and all(r['correct'] for r in counts.values()),'selected_videos':len(jobs),'languages':counts,'issues':issues}
    atomic_json(WORK/'final_set_verification.json',report)
    print(json.dumps(report,indent=2),flush=True)

def main():
    plan=json.loads((WORK/'selected_15_per_language.json').read_text(encoding='utf-8'));expected={(r['language'],r['video_id']) for r in plan['videos']};last=None
    while True:
        state=json.loads((DATA/'state.json').read_text(encoding='utf-8'));jobs=state['jobs']
        if {(j['source_tab'],j['video_id']) for j in jobs}!=expected:
            print('Queue selection changed; watcher stopped.',flush=True);return
        counts=dict(Counter(j['state'] for j in jobs))
        if counts!=last:
            print(json.dumps(counts),flush=True);last=counts
            atomic_json(WORK/'set15_progress.json',{'total':135,'states':counts})
        if all(j['state']=='Completed' for j in jobs):verify(state,plan);return
        if not any(j['state'] in ('Queued','Resolving','Downloading','Merging','Finishing') for j in jobs):
            atomic_json(WORK/'final_set_verification.json',{'complete':False,'states':counts,'message':'Queue paused or some selected files need retry.'});return
        time.sleep(15)

if __name__=='__main__':main()
