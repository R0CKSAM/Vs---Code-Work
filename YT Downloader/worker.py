"""One cancellable process per video. Progress is newline-delimited JSON."""
from pathlib import Path
import argparse
import json
import os
import re
import sys
import time
import traceback

from core import ROOT,Job,atomic_json,normalize_url,video_folder

def emit(kind,**data):print(json.dumps({'kind':kind,**data},ensure_ascii=False),flush=True)

class VideoLock:
    def __init__(self,path):self.path=path
    def __enter__(self):
        import msvcrt
        self.f=self.path.open('a+b');self.f.seek(0)
        if not self.f.read(1):self.f.write(b'0');self.f.flush()
        self.f.seek(0)
        try:msvcrt.locking(self.f.fileno(),msvcrt.LK_NBLCK,1)
        except OSError:self.f.close();raise RuntimeError('This video is already downloading in another process.')
        return self
    def __exit__(self,*args):self.f.close()

def receipt_files(folder,mode,allowed_root=None):
    p=folder/'completed.json'
    if not p.exists():return None
    try:
        info=json.loads(p.read_text(encoding='utf-8'))
        if info.get('mode')!=mode:return None
        required=['thumbnail'] if mode=='thumbnail' else ['video','thumbnail']
        for name in required:
            file=Path(info[name]).resolve();file.relative_to(Path(allowed_root or folder).resolve())
            if not file.is_file() or not file.stat().st_size:return None
        return info
    except (ValueError,OSError,KeyError,TypeError):return None

def make_options(job,folder,logger,progress,postprocess):
    mode=job.mode
    return {
        'format':'bestvideo*+bestaudio/best',
        'format_sort':['res','fps'], 'format_sort_force':True,
        'outtmpl':{'default':str(folder/(job.video_id+'.%(ext)s')),'thumbnail':str(folder/'thumbnail.%(ext)s'),'infojson':str(folder/'details.%(ext)s')},
        'merge_output_format':mode if mode!='thumbnail' else 'mkv',
        'postprocessors':[] if mode=='thumbnail' else [{'key':'FFmpegVideoRemuxer','preferedformat':mode}],
        'final_ext':mode if mode!='thumbnail' else None,
        'ffmpeg_location':str(ROOT/'tools'/'ffmpeg.exe'),
        'js_runtimes':{'node':{'path':str(ROOT/'tools'/'node.exe')}},
        'writethumbnail':True,'writeinfojson':True,'clean_infojson':True,
        'skip_download':mode=='thumbnail','noplaylist':True,
        'overwrites':False,'post_overwrites':False,'continuedl':True,'nopart':False,
        'concurrent_fragment_downloads':job.fragments,'http_chunk_size':10*1024*1024,
        'retries':5,'fragment_retries':5,'extractor_retries':2,'file_access_retries':3,
        'skip_unavailable_fragments':False,'socket_timeout':20,'cachedir':str(ROOT/'data'/'cache'),
        'quiet':True,'no_warnings':False,'noprogress':True,
        'logger':logger,'progress_hooks':[progress],'postprocessor_hooks':[postprocess],
        'match_filter':lambda info,**kwargs:'Live/upcoming streams are not supported. Use a finished video.' if info.get('is_live') or info.get('live_status')=='is_upcoming' else None,
    }

def run(job):
    from yt_dlp import YoutubeDL
    from yt_dlp.postprocessor import PostProcessor
    canonical=Job.new(job.url,job.output,job.mode,job.fragments)
    if job.video_id!=canonical.video_id:raise ValueError('Saved job has a mismatched video ID. Remove it and add the link again.')
    folder=video_folder(job.output,job.video_id).resolve();folder.mkdir(parents=True,exist_ok=True)
    from layout import target_folder,finalize,stored_video
    target=target_folder(job)
    for tool in ['node.exe',*(['ffmpeg.exe'] if job.mode!='thumbnail' else [])]:
        if not (ROOT/'tools'/tool).exists():raise RuntimeError(f'{tool} is missing. Open the Setup or update shortcut in the app folder.')
    with VideoLock(folder/'.download.lock'):
        saved=receipt_files(folder,job.mode,target)
        if saved:
            saved=finalize(job,folder,saved);atomic_json(folder/'completed.json',saved)
            emit('done',**saved,skipped=True);return
        existing=stored_video(folder,job)
        stamp=[0.0];description={}
        class Logger:
            def debug(self,msg):
                if not msg.startswith('[debug] '):self.info(msg)
            def info(self,msg):emit('message',text=re.sub(r'\x1b\[[0-9;]*m','',str(msg))[:1500])
            def warning(self,msg):emit('warning',text=str(msg)[:2000])
            def error(self,msg):emit('message',text=str(msg)[:2000])
        def progress(d):
            now=time.monotonic()
            if now-stamp[0]<.25 and d['status']!='finished':return
            stamp[0]=now;info=d.get('info_dict',{});total=d.get('total_bytes') or d.get('total_bytes_estimate')
            kind='Audio' if info.get('vcodec')=='none' else 'Video'
            emit('progress',downloaded=d.get('downloaded_bytes',0),total=total,speed=d.get('speed'),eta=d.get('eta'),stream=kind,finished=d['status']=='finished')
        def pp(d):
            if d['status']=='started' and d.get('postprocessor')!='Describe':emit('phase',text='Merging' if 'Merger' in d.get('postprocessor','') else 'Finishing')
        class DescribePP(PostProcessor):
            def run(self,info):
                formats=info.get('requested_formats') or [info]
                video=next((f for f in formats if f.get('height')),info)
                h=video.get('height');fps=video.get('fps')
                quality=f'{h}p'+(f' · {fps:g} fps' if fps else '') if h else 'Best available'
                description.update(title=info.get('title',job.video_id),quality=quality,height=h,fps=fps)
                emit('metadata',**description,folder=str(target or folder))
                return [],info
        options=make_options(job,folder,Logger(),progress,pp)
        if existing:options['skip_download']=True
        with YoutubeDL(options) as ydl:
            ydl.add_post_processor(DescribePP(ydl),when='before_dl')
            info=ydl.extract_info(job.url,download=True)
            if not info:raise RuntimeError('YouTube did not return a downloadable video.')
        if not description:
            description.update(title=info.get('title',job.video_id),quality='Thumbnail only' if job.mode=='thumbnail' else 'Best available')
        thumbs=[p for p in folder.glob('thumbnail.*') if p.suffix.lower() in {'.jpg','.jpeg','.webp','.png','.avif'} and p.stat().st_size]
        from PIL import Image
        valid=[]
        for image in thumbs:
            try:
                with Image.open(image) as decoded:decoded.verify()
                valid.append(image)
            except (OSError,ValueError):pass
        thumbs=valid
        video=existing or folder/(job.video_id+'.'+job.mode)
        if job.mode!='thumbnail' and (not video.exists() or not video.stat().st_size):raise RuntimeError('Final video was not created. Partial files are kept for retry.')
        result={**description,'mode':job.mode,'folder':str(folder),'video':str(video) if job.mode!='thumbnail' else '', 'thumbnail':str(thumbs[0]) if thumbs else ''}
        emit('phase',text='Finishing',detail='Saving named video and JPG thumbnail to the output folder')
        result=finalize(job,folder,result)
        if not thumbs:
            atomic_json(folder/'incomplete.json',result)
            emit('partial',**result,error='Thumbnail was unavailable or invalid. Any saved video is kept; retry never overwrites it.');return
        if job.mode=='thumbnail':
            with Image.open(result['thumbnail']) as image:result['quality']=f'Thumbnail {image.width} × {image.height}'
        atomic_json(folder/'completed.json',result);emit('done',**result,skipped=False)

def main():
    # Windows redirected Python streams otherwise use the local ANSI code page.
    # Titles and machine-readable events must use UTF-8 across the process pipe.
    for stream in (sys.stdout,sys.stderr):
        if stream is not None and hasattr(stream,'reconfigure'):stream.reconfigure(encoding='utf-8',errors='replace')
    parser=argparse.ArgumentParser();parser.add_argument('--request',type=Path,required=True);args=parser.parse_args()
    try:
        job=Job(**json.loads(args.request.read_text(encoding='utf-8')))
        run(job);return 0
    except Exception as e:
        emit('error',text=str(e)[:4000]);return 1

if __name__=='__main__':sys.exit(main())
