"""Move excluded media from Y: to D:, verifying every copied byte first."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor,as_completed
import hashlib
import json
import os
import shutil
import threading
import uuid
from core import DATA,atomic_json,video_folder

INFO=Path(r'D:\YT Downloads\_metadata\Aap Ki Adalat');WORK=INFO/'Hindi_reference_search'
ROOT=Path(r'Y:\Aap Ki Adalat').resolve();ARCHIVE=Path(r'D:\YT Downloads\Extra_downloads\Aap Ki Adalat').resolve()
JOURNAL=WORK/'extra_media_moves.json';lock=threading.RLock();journal={}

def digest(path):
    h=hashlib.sha256()
    with path.open('rb') as stream:
        while block:=stream.read(8*1024*1024):h.update(block)
    return h.hexdigest()

def selected_paths():
    state=json.loads((DATA/'state.json').read_text(encoding='utf-8'));protected=set()
    for job in state['jobs']:
        for field in ('video','thumbnail'):
            if job.get(field):protected.add(Path(job[field]).resolve())
        for receipt in ('completed.json','incomplete.json'):
            try:saved=json.loads((video_folder(job['output'],job['video_id'])/receipt).read_text(encoding='utf-8'))
            except (OSError,ValueError):continue
            for field in ('video','thumbnail'):
                if saved.get(field):protected.add(Path(saved[field]).resolve())
    return protected

def move_file(source,destination):
    source=source.resolve();destination=destination.resolve();source.relative_to(ROOT);destination.relative_to(ARCHIVE)
    if source in selected_paths():return {'status':'protected_selected','source':str(source)}
    destination.parent.mkdir(parents=True,exist_ok=True)
    with lock:saved=journal.get(str(source))
    if saved:destination=Path(saved['destination'])
    elif destination.exists():destination=destination.with_name(destination.stem+' ['+uuid.uuid4().hex[:8]+']'+destination.suffix)
    before=source.stat();signature=[before.st_size,before.st_mtime_ns]
    if not (saved and saved.get('signature')==signature and destination.is_file() and destination.stat().st_size==before.st_size):
        temporary=destination.with_name('.'+destination.name+'.'+uuid.uuid4().hex+'.moving')
        checksum=hashlib.sha256()
        try:
            with source.open('rb') as src,temporary.open('xb') as dst:
                while block:=src.read(8*1024*1024):dst.write(block);checksum.update(block)
                dst.flush();os.fsync(dst.fileno())
            after=source.stat()
            if [after.st_size,after.st_mtime_ns]!=signature or temporary.stat().st_size!=before.st_size:raise OSError('Source changed or copy was incomplete.')
            if digest(temporary)!=checksum.hexdigest():raise OSError('Archive checksum mismatch; source retained.')
            shutil.copystat(source,temporary)
            if destination.exists():raise FileExistsError('Archive destination already exists; source retained: '+str(destination))
            temporary.rename(destination)
        finally:temporary.unlink(missing_ok=True)
        saved={'source':str(source),'destination':str(destination),'signature':signature,'sha256':checksum.hexdigest(),'status':'copied_verified'}
        with lock:journal[str(source)]=saved;atomic_json(JOURNAL,journal)
    if source in selected_paths():raise RuntimeError('File became selected during archive; both copies retained.')
    try:source.unlink();saved['status']='moved'
    except PermissionError as error:saved['status']='copied_waiting_for_file_release';saved['error']=str(error)
    with lock:journal[str(source)]=saved;atomic_json(JOURNAL,journal)
    return saved

def archive_job(job):
    results=[]
    for field in ('video','thumbnail'):
        value=job.get(field)
        if not value:continue
        source=Path(value)
        if not source.is_file():continue
        source.resolve().relative_to(ROOT)
        destination=ARCHIVE/job['source_tab']/source.name
        try:results.append(move_file(source,destination))
        except Exception as error:results.append({'source':str(source),'status':'retained_error','error':str(error)})
    print('Archived extras: '+job['source_tab']+' / '+job['file_name'],flush=True)
    return results

def main():
    global journal
    try:journal=json.loads(JOURNAL.read_text(encoding='utf-8'))
    except (OSError,ValueError):journal={}
    jobs=json.loads((WORK/'retired_jobs.json').read_text(encoding='utf-8'))
    bytes_needed=sum(Path(j['video']).stat().st_size for j in jobs if j.get('video') and Path(j['video']).is_file())
    ARCHIVE.mkdir(parents=True,exist_ok=True)
    if shutil.disk_usage(ARCHIVE).free<bytes_needed+2*1024**3:raise OSError('Insufficient D: space to archive extras safely.')
    results=[]
    with ThreadPoolExecutor(max_workers=3) as pool:
        for future in as_completed([pool.submit(archive_job,j) for j in jobs if j.get('video') or j.get('thumbnail')]):results.extend(future.result())
    issues=[r for r in results if r['status'] not in ('moved','protected_selected')]
    atomic_json(WORK/'extra_archive_report.json',{'archive_root':str(ARCHIVE),'moved_files':sum(r['status']=='moved' for r in results),'issues':issues})
    print(json.dumps({'moved_files':sum(r['status']=='moved' for r in results),'issues':issues,'archive':str(ARCHIVE)},indent=2),flush=True)

if __name__=='__main__':main()
