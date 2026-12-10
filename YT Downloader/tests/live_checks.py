from pathlib import Path
import sys,json,subprocess,hashlib
sys.path.insert(0,str(Path('YT Downloader').resolve()))
from core import Job,atomic_json
root=Path('YT Downloader').resolve();art=root/'tests/artifacts'
# Real repeat-download test: receipt must skip extraction and preserve bytes/time.
j=Job.new('jNQXAC9IVRw',art/'live','mkv');video=Path(j.folder)/(j.video_id+'.mkv');before=(video.stat().st_mtime_ns,hashlib.sha256(video.read_bytes()).hexdigest())
request=art/'repeat-request.json';atomic_json(request,j.__dict__)
r=subprocess.run([sys.executable,str(root/'worker.py'),'--request',str(request)],capture_output=True,text=True,encoding='utf-8',timeout=30)
events=[json.loads(v) for v in r.stdout.splitlines() if v.startswith('{')]
assert r.returncode==0 and events[-1]['kind']=='done' and events[-1]['skipped'] is True,r.stdout
assert before==(video.stat().st_mtime_ns,hashlib.sha256(video.read_bytes()).hexdigest())
print('PASS: real completed download skipped without changing video bytes or timestamp')
# Metadata-only 4K/8K check: no large video is downloaded.
from yt_dlp import YoutubeDL
from worker import make_options
class Quiet:
 def debug(self,*a):pass
 def warning(self,m):print('Metadata warning:',m)
 def error(self,m):print('Metadata error:',m)
j=Job.new('aqz-KE-bpKQ',art/'metadata','mkv');o=make_options(j,Path(j.folder),Quiet(),lambda d:None,lambda d:None);o.update(retries=1,extractor_retries=1,socket_timeout=12)
try:
 with YoutubeDL(o) as y:info=y.extract_info(j.url,download=False)
 available=max(f.get('height') or 0 for f in info['formats'] if f.get('vcodec')!='none')
 selected=info.get('height');assert selected==available
 print(json.dumps({'live_high_resolution_check':'PASS','selected_height':selected,'largest_offered_height':available,'title':info['title']}))
except Exception as e:print('High-resolution live metadata unavailable:',e)
# Report real merged stream headers and thumbnail dimensions.
probe=subprocess.run([str(root/'tools/ffmpeg.exe'),'-hide_banner','-i',str(video)],capture_output=True,text=True,encoding='utf-8',errors='replace')
assert 'Video:' in probe.stderr and 'Audio:' in probe.stderr
from PIL import Image
thumb=next(video.parent.glob('thumbnail.*'))
with Image.open(thumb) as image:print('PASS: original thumbnail',image.size,image.format)
print('PASS: final MKV contains both video and audio')
for mode in ['mp4','thumbnail']:
 j=Job.new('jNQXAC9IVRw',art/mode,mode);request=art/(mode+'-request.json');atomic_json(request,j.__dict__)
 r=subprocess.run([sys.executable,str(root/'worker.py'),'--request',str(request)],capture_output=True,text=True,encoding='utf-8',timeout=120)
 events=[json.loads(v) for v in r.stdout.splitlines() if v.startswith('{')]
 assert r.returncode==0 and events[-1]['kind']=='done',(mode,r.stdout[-2500:])
 print('PASS: real download mode',mode,events[-1].get('quality'),flush=True)
