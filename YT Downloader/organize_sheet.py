"""Read-only Sheet snapshot -> clean tab folders and a resumable named queue."""
from pathlib import Path
from collections import Counter
from dataclasses import asdict
import argparse
import json
import shutil

from core import DATA,Job,State,atomic_json,normalize_url,video_folder
from layout import safe_name,finalize

SNAPSHOT=DATA/'sheet_batches/aap_ki_adalat/source_snapshot.json'
OUTPUT=Path(r'Y:\Aap Ki Adalat')
INFO=Path(r'D:\YT Downloads\_metadata\Aap Ki Adalat')
OLD_ROOT=Path(r'D:\YT Downloads')

def parse_rows(snapshot):
    entries={};duplicates=[];errors=[]
    for tab in snapshot['tabs']:
        for number,row in enumerate(tab['values'],1):
            url=str(row[1]).strip() if len(row)>1 else ''
            if 'youtu' not in url.lower():continue
            try:video_id,url=normalize_url(url)
            except ValueError as error:errors.append({'tab':tab['name'],'row':number,'error':str(error)});continue
            name=str(row[2] or '').strip() if len(row)>2 else ''
            key=(tab['name'],video_id)
            if key in entries:
                if name and not entries[key]['name']:entries[key]['name']=name
                entries[key]['rows'].append(number);duplicates.append({'tab':tab['name'],'video_id':video_id,'row':number});continue
            entries[key]={'tab':tab['name'],'video_id':video_id,'url':url,'name':name,'rows':[number]}
    # Distinct videos with identical names must not overwrite one another.
    reserved={}
    for entry in entries.values():
        stem=safe_name(entry['name']) if entry['name'] else ''
        if stem:
            key=(safe_name(entry['tab']).casefold(),stem.casefold())
            if key in reserved and reserved[key]!=entry['video_id']:stem=safe_name(stem+' ['+entry['video_id']+']')
            reserved[(safe_name(entry['tab']).casefold(),stem.casefold())]=entry['video_id']
        entry['stem']=stem
    return list(entries.values()),duplicates,errors

def media_candidate(job,kind):
    field='video' if kind=='video' else 'thumbnail';suffixes={'.mp4','.mkv','.webm','.mov'} if kind=='video' else {'.jpg','.jpeg','.webp','.png','.avif'}
    original=Path(getattr(job,field,''))
    if original.is_file() and original.stat().st_size and original.suffix.lower() in suffixes:return original.resolve()
    folder=Path(job.folder)
    if folder.parent.resolve()!=OLD_ROOT.resolve() or folder.name!=video_folder(OLD_ROOT,job.video_id).name:return None
    choices=[p for p in folder.iterdir() if p.is_file() and p.suffix.lower() in suffixes and p.stat().st_size]
    return choices[0].resolve() if len(choices)==1 else None

def prepare(apply=False):
    snapshot=json.loads(SNAPSHOT.read_text(encoding='utf-8'));entries,duplicates,errors=parse_rows(snapshot)
    if errors:raise ValueError('Fix invalid sheet links before downloading: '+str(errors))
    state=State();previous={j.video_id:j for j in state.jobs};jobs=[];reused=0;moves=[]
    if apply:
        if not OUTPUT.anchor or not Path(OUTPUT.anchor).is_dir():raise OSError('Output drive is unavailable: '+str(OUTPUT))
        INFO.mkdir(parents=True,exist_ok=True)
        if not (INFO/'queue_before_reorganization.json').exists():shutil.copy2(state.path,INFO/'queue_before_reorganization.json')
        shutil.copy2(SNAPSHOT,INFO/'source_snapshot.json')
        for tab in snapshot['tabs']:(OUTPUT/safe_name(tab['name'])).mkdir(parents=True,exist_ok=True)
    for entry in entries:
        group=safe_name(entry['tab']);staging_root=INFO/'downloads'/group
        j=Job.new(entry['url'],staging_root,'mp4',16);j.dest_dir=str((OUTPUT/group).resolve());j.organization_root=str(OUTPUT.resolve());j.file_name=entry['stem'];j.source_tab=entry['tab'];j.folder=j.dest_dir
        old=previous.get(j.video_id);video=media_candidate(old,'video') if old else None;thumb=media_candidate(old,'thumbnail') if old else None
        if old:j.key=old.key;j.title=old.title;j.quality=old.quality
        cache=video_folder(j.output,j.video_id).resolve()
        if apply:
            # Move only the verified legacy video-ID directory, never a whole
            # language/output folder. Both resolved boundaries are checked.
            oldfolder=Path(old.folder).resolve() if old else None
            if oldfolder and oldfolder.parent==OLD_ROOT.resolve() and oldfolder.name==video_folder(OLD_ROOT,j.video_id).name and oldfolder.exists():
                oldfolder.relative_to(OLD_ROOT.resolve());cache.relative_to(INFO.resolve())
                cache.parent.mkdir(parents=True,exist_ok=True)
                if cache.exists():raise FileExistsError('Refusing to replace an existing cache: '+str(cache))
                oldpath=oldfolder;oldfolder.rename(cache)
                if video and video.parent==oldpath:video=cache/video.name
                if thumb and thumb.parent==oldpath:thumb=cache/thumb.name
                moves.append({'old_cache':str(oldpath),'new_cache':str(cache)})
            cache.mkdir(parents=True,exist_ok=True)
            if (cache/'completed.json').exists():shutil.copy2(cache/'completed.json',cache/'receipt_before_reorganization.json')
            j.video=str(video or '');j.thumbnail=str(thumb or '')
            state.jobs=[*jobs,j,*[x for x in state.jobs if x.video_id not in {q.video_id for q in [*jobs,j]}]]
            state.save()
        if video:
            result={'mode':'mp4','title':j.title,'quality':j.quality,'folder':j.folder,'video':str(video),'thumbnail':str(thumb) if thumb else ''}
            if apply:
                print('Transferring: '+entry['tab']+' / '+(entry['stem'] or j.title),flush=True)
                result=finalize(j,cache,result)
                atomic_json(cache/('completed.json' if thumb else 'incomplete.json'),result)
                j.video=result['video'];j.thumbnail=result['thumbnail']
                print('Reused: '+entry['tab']+' / '+(entry['stem'] or j.title),flush=True)
                # Save after every transfer so an interruption never loses
                # the new paths of a large video that has already moved.
                state.jobs=[*jobs,j,*[x for x in state.jobs if x.video_id not in {q.video_id for q in [*jobs,j]}]]
                state.save()
            else:j.video=str(video);j.thumbnail=str(thumb or '')
            j.state='Completed' if thumb else 'Queued';j.progress='Existing video reused and named from the sheet' if thumb else 'Existing video kept; thumbnail needs download'
            reused+=1
        else:j.state='Queued';j.progress='Ready to download using the sheet name'
        jobs.append(j)
    matched={j.video_id for j in jobs}
    unrelated=[j for j in state.jobs if j.video_id not in matched]
    report={'root':str(OUTPUT),'information':str(INFO),'spreadsheet':snapshot['url'],'tabs':{t['name']:sum(j.source_tab==t['name'] for j in jobs) for t in snapshot['tabs']},'unique_videos':len(jobs),'reused_videos':reused,'queued':sum(j.state=='Queued' for j in jobs),'completed':sum(j.state=='Completed' for j in jobs),'duplicates':duplicates,'cache_moves':moves,'jobs':[asdict(j) for j in jobs]}
    if apply:
        state.jobs=[*jobs,*unrelated]
        state.settings.update(output=str(OUTPUT),mode='Best quality (MP4)',parallel=3,fragments=16,clean_layout=True,metadata_root=str(INFO/'manual_downloads'),info_root=str(INFO))
        state.save();atomic_json(INFO/'collection_manifest.json',report)
    print(json.dumps({k:v for k,v in report.items() if k not in ('jobs','cache_moves')},ensure_ascii=True,indent=2))
    return report

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--apply',action='store_true');args=p.parse_args();prepare(args.apply)
