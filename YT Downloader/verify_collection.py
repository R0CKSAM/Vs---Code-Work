"""Verify named outputs; remove legacy duplicate videos only after full SHA256."""
from pathlib import Path
import argparse
import hashlib
import json
import time
from PIL import Image
from core import State,atomic_json,video_folder
from layout import move_without_overwrite
from organize_sheet import OUTPUT,INFO

def digest(path):
    h=hashlib.sha256()
    with path.open('rb') as stream:
        while block:=stream.read(8*1024*1024):h.update(block)
    return h.hexdigest()

def verify(clean=False):
    state=State();results=[];issues=[]
    cachepath=INFO/'duplicate_verification_cache.json'
    try:cache=json.loads(cachepath.read_text(encoding='utf-8'))
    except (OSError,ValueError):cache={}
    for job in state.jobs:
        if not job.source_tab:continue
        if job.state!='Completed':continue
        video=Path(job.video).resolve();thumb=Path(job.thumbnail).resolve()
        video.relative_to(OUTPUT.resolve());thumb.relative_to(OUTPUT.resolve())
        assert video.is_file() and video.stat().st_size
        with Image.open(thumb) as image:
            assert image.format=='JPEG' and thumb.suffix.lower()=='.jpg';image.verify()
        legacy=video_folder(Path(job.dest_dir),job.video_id).resolve()
        result={'video_id':job.video_id,'video':str(video),'thumbnail':str(thumb),'removed_duplicate_videos':[],'archived_extras':[]}
        if clean and legacy.is_dir():
            # Only the known video-ID directory directly beneath its own tab.
            assert legacy.parent==Path(job.dest_dir).resolve()
            legacy.relative_to(OUTPUT.resolve())
            for source in legacy.iterdir():
                if not source.is_file():issues.append('Unrecognized subfolder retained: '+str(source));continue
                if source.suffix.lower() in {'.mp4','.mkv','.webm','.mov'}:
                    a=source.stat();b=video.stat()
                    signature=[str(source),str(video),a.st_size,a.st_mtime_ns,b.st_size,b.st_mtime_ns]
                    same=cache.get(str(source),{}).get('signature')==signature
                    if not same and a.st_size==b.st_size:
                        print('Checking older duplicate: '+video.name,flush=True)
                        source_hash=digest(source);same=source_hash==digest(video)
                        if same:
                            cache[str(source)]={'signature':signature,'sha256':source_hash}
                            atomic_json(cachepath,cache)
                    if not same:
                        issues.append('Different video retained: '+str(source));continue
                    try:source.unlink();result['removed_duplicate_videos'].append(str(source))
                    except OSError as error:
                        issues.append('Verified duplicate retained while another application has it open: '+str(source)+' ('+str(error)+')')
                        print('Open duplicate retained: '+video.name,flush=True)
                else:
                    destination=INFO/'legacy_y_extras'/job.source_tab/legacy.name/source.name
                    destination.resolve().relative_to(INFO.resolve())
                    try:
                        if destination.exists():
                            if source.stat().st_size==destination.stat().st_size and digest(source)==digest(destination):source.unlink()
                            else:issues.append('Different extra retained: '+str(source))
                        else:move_without_overwrite(source,destination)
                    except OSError as error:issues.append('Open extra retained: '+str(source)+' ('+str(error)+')')
                    result['archived_extras'].append(str(destination))
            if not any(legacy.iterdir()):legacy.rmdir()
        results.append(result)
        atomic_json(INFO/'verification.json',{'verified':len(results),'issues':issues,'files':results})
        print('Verified: '+job.source_tab+' / '+video.name,flush=True)
    # Remove only empty, recognized legacy-ID folders (including missing videos).
    if clean:
        for job in state.jobs:
            if not job.source_tab:continue
            legacy=video_folder(Path(job.dest_dir),job.video_id).resolve()
            legacy.relative_to(OUTPUT.resolve())
            if legacy.is_dir() and not any(legacy.iterdir()):legacy.rmdir()
    print(json.dumps({'verified':len(results),'issues':issues},indent=2),flush=True)
    return issues

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--clean-legacy',action='store_true');parser.add_argument('--retry-open',action='store_true');args=parser.parse_args()
    issues=verify(args.clean_legacy)
    if args.retry_open and args.clean_legacy:
        for _ in range(20):
            if not any('open' in issue.lower() for issue in issues):break
            print('Waiting for older open files to be released; clean copies are already saved.',flush=True)
            time.sleep(30);issues=verify(True)
