"""Queue persistence and validated YouTube links. No browser credentials are read."""
from dataclasses import dataclass, asdict, field
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
import hashlib
import json
import os
import re
import sys
import tempfile
import uuid

ROOT=Path(__file__).resolve().parent
DATA=ROOT/'data'
MODES={'Best quality (MKV)':'mkv','Best quality (MP4)':'mp4','Thumbnail only':'thumbnail'}
ACTIVE={'Resolving','Downloading','Merging','Finishing'}

def atomic_json(path,value):
    path=Path(path);path.parent.mkdir(parents=True,exist_ok=True)
    fd,name=tempfile.mkstemp(prefix=path.stem+'-',suffix='.tmp',dir=path.parent)
    try:
        with os.fdopen(fd,'w',encoding='utf-8') as f:
            json.dump(value,f,ensure_ascii=False,indent=2);f.flush();os.fsync(f.fileno())
        os.replace(name,path)
    finally:
        Path(name).unlink(missing_ok=True)

def normalize_url(value):
    value=value.strip().strip('<>"\'')
    if re.fullmatch(r'[A-Za-z0-9_-]{11}',value):video_id=value
    else:
        if value.startswith(('youtube.com/','www.youtube.com/','m.youtube.com/','youtu.be/')):value='https://'+value
        u=urlsplit(value)
        if u.scheme not in ('https','http') or u.username or u.password:raise ValueError('Paste a YouTube video link.')
        host=(u.hostname or '').lower()
        if host not in {'youtube.com','www.youtube.com','m.youtube.com','music.youtube.com','youtu.be'}:raise ValueError('Only YouTube video links are supported.')
        parts=u.path.strip('/').split('/')
        if host=='youtu.be':video_id=parts[0]
        elif u.path=='/watch':video_id=parse_qs(u.query).get('v',[''])[0]
        elif len(parts)==2 and parts[0] in {'shorts','live','embed'}:video_id=parts[1]
        else:raise ValueError('Use individual video/Shorts links, not channel or playlist links.')
    if not re.fullmatch(r'[A-Za-z0-9_-]{11}',video_id):raise ValueError('The YouTube video ID must contain 11 characters.')
    return video_id,'https://www.youtube.com/watch?v='+video_id

def video_folder(output,video_id):
    # IDs are case sensitive on YouTube; the hash prevents NTFS case collisions.
    return Path(output)/f'{video_id}_{hashlib.sha256(video_id.encode()).hexdigest()[:8]}'

@dataclass
class Job:
    key:str
    video_id:str
    url:str
    output:str
    mode:str='mkv'
    fragments:int=8
    state:str='Queued'
    title:str='Waiting for video details'
    quality:str='Best available'
    progress:str='Waiting'
    speed:float=0
    eta:float|None=None
    folder:str=''
    video:str=''
    thumbnail:str=''
    error:str=''
    dest_dir:str=''
    organization_root:str=''
    file_name:str=''
    source_tab:str=''

    @classmethod
    def new(cls,url,output,mode,fragments=8):
        video_id,url=normalize_url(url)
        if mode not in MODES.values():raise ValueError('Choose a supported download format.')
        fragments=int(fragments)
        if fragments not in (4,8,16):raise ValueError('Choose 4, 8 or 16 connections.')
        output=Path(os.path.expandvars(str(output).strip().strip('"'))).expanduser().resolve()
        return cls(uuid.uuid4().hex,video_id,url,str(output),mode,fragments,folder=str(video_folder(output,video_id)))

class State:
    def __init__(self,path=DATA/'state.json'):
        self.path=Path(path);self.jobs=[];self.settings={'output':r'D:\YT Downloads','mode':'Best quality (MKV)','parallel':2,'fragments':8,'clean_layout':True,'metadata_root':str(DATA/'downloads')}
        self.notice=''
        if self.path.exists():
            try:
                value=json.loads(self.path.read_text(encoding='utf-8'))
                self.settings.update(value.get('settings',{}))
                for item in value.get('jobs',[]):
                    job=Job(**{k:v for k,v in item.items() if k in Job.__dataclass_fields__})
                    normalize_url(job.url)
                    if job.state in ACTIVE or job.state=='Queued':job.state='Paused';job.progress='Ready to resume'
                    self.jobs.append(job)
            except (ValueError,TypeError,KeyError):
                self.notice='Saved queue could not be read. Downloaded files were not changed.'

    def save(self):atomic_json(self.path,{'settings':self.settings,'jobs':[asdict(j) for j in self.jobs]})

    def add(self,text):
        added=[];duplicates=0;errors=[]
        for line in text.splitlines():
            if not line.strip():continue
            try:
                job=Job.new(line,self.settings['output'],MODES[self.settings['mode']],self.settings['fragments'])
                if self.settings.get('clean_layout',True):
                    job.dest_dir=job.output;job.organization_root=job.output
                    job.output=str(Path(self.settings['metadata_root']).resolve());job.folder=job.dest_dir
                if any((j.video_id,j.dest_dir or j.output,j.mode)==(job.video_id,job.dest_dir or job.output,job.mode) for j in self.jobs):duplicates+=1;continue
                self.jobs.append(job);added.append(job)
            except (ValueError,KeyError) as e:errors.append(f'{line[:100]}: {e}')
        self.save();return added,duplicates,errors

def human_bytes(value):
    if not value:return '—'
    for unit in ('B','KB','MB','GB','TB'):
        if value<1024:return f'{value:.1f} {unit}'
        value/=1024

def child_python():return str(Path(sys.executable).with_name('python.exe'))
