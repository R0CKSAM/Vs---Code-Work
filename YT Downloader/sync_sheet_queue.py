"""Merge a freshly read Sheet snapshot while the downloader is closed."""
from pathlib import Path
from collections import Counter
from dataclasses import asdict
import json
import shutil
import time

from core import DATA,State,Job,video_folder,atomic_json
from layout import safe_name,finalize
from organize_sheet import OUTPUT,INFO,parse_rows

ALIASES={'gujrati':'Gujarati','tamil':'Tamil','odia':'Odia','bangla':'Bangla','marathi':'Marathi','Hindi':'Hindi','Malayalam':'Malayalam','Kannada':'Kannada'}

def sync():
    snapshot=json.loads((DATA/'sheet_batches/aap_ki_adalat/latest_source_snapshot.json').read_text(encoding='utf-8'))
    entries,duplicates,errors=parse_rows(snapshot)
    if errors:raise ValueError(errors)
    state=State();shutil.copy2(state.path,INFO/('queue_before_sync_'+str(time.time_ns())+'.json'))
    previous={(ALIASES.get(j.source_tab,j.source_tab),j.video_id):j for j in state.jobs}
    order={j.key:n for n,j in enumerate(state.jobs)}
    root=OUTPUT.resolve();renames=[];folders={}
    for tab in snapshot['tabs']:
        new=root/safe_name(tab['name']);old_names=[k for k,v in ALIASES.items() if v==tab['name']]
        old=next((root/n for n in old_names if (root/n).is_dir()),None)
        if old and old.name!=new.name:
            old.resolve().relative_to(root);new.resolve().relative_to(root)
            try:
                if old.resolve()!=new.resolve() and new.exists():raise FileExistsError('Both old and new language folders exist.')
                old.rename(new);renames.append((old,new))
            except OSError as error:
                print('Existing folder kept while open: '+str(old)+' ('+str(error)+')',flush=True);new=old
        new.mkdir(parents=True,exist_ok=True);folders[tab['name']]=new
    jobs=[];added=0
    for entry in entries:
        key=(entry['tab'],entry['video_id']);old=previous.get(key)
        if old:job=old
        else:job=Job.new(entry['url'],INFO/'downloads'/safe_name(entry['tab']),'mp4',16);added+=1
        job.source_tab=entry['tab'];job.file_name=entry['stem'];job.dest_dir=str(folders[entry['tab']]);job.organization_root=str(root);job.folder=job.dest_dir
        for field in ('video','thumbnail'):
            value=getattr(job,field)
            if value:
                for before,after in renames:
                    try:value=str(after/Path(value).relative_to(before))
                    except ValueError:pass
                setattr(job,field,value)
        cache=video_folder(job.output,job.video_id)
        for receipt in ('completed.json','incomplete.json'):
            path=cache/receipt
            if not path.exists():continue
            saved=json.loads(path.read_text(encoding='utf-8'))
            for field in ('video','thumbnail','folder'):
                if not saved.get(field):continue
                for before,after in renames:
                    try:saved[field]=str(after/Path(saved[field]).relative_to(before))
                    except ValueError:pass
            atomic_json(path,saved)
        if job.state=='Completed':
            result={'mode':job.mode,'title':job.title,'quality':job.quality,'video':job.video,'thumbnail':job.thumbnail}
            if Path(job.video).is_file() and Path(job.thumbnail).is_file():
                result=finalize(job,cache,result);atomic_json(cache/'completed.json',result);job.video=result['video'];job.thumbnail=result['thumbnail']
            else:job.state='Paused';job.progress='Checking missing files on resume'
        else:job.state='Paused';job.progress='Ready to resume'
        jobs.append(job)
    # Keep unrelated queue entries; this sync never removes downloaded media.
    jobs.sort(key=lambda j:order.get(j.key,len(order)))
    matched={(j.source_tab,j.video_id) for j in jobs}
    state.jobs=jobs+[j for j in state.jobs if (ALIASES.get(j.source_tab,j.source_tab),j.video_id) not in matched]
    state.settings.update(output=str(OUTPUT),metadata_root=str(INFO/'manual_downloads'),info_root=str(INFO),parallel=3,fragments=16)
    state.save();atomic_json(INFO/'source_snapshot_latest.json',snapshot)
    atomic_json(INFO/'collection_manifest.json',{'spreadsheet':snapshot['url'],'root':str(OUTPUT),'counts':dict(Counter(j.source_tab for j in jobs)),'jobs':[asdict(j) for j in jobs]})
    print(json.dumps({'added':added,'total':len(jobs),'completed':sum(j.state=='Completed' for j in jobs),'duplicates':duplicates},indent=2),flush=True)

if __name__=='__main__':sync()
