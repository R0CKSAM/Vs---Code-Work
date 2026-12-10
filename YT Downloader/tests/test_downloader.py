import sys
from pathlib import Path
import tempfile
import unittest
import json
import subprocess
import threading
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from core import Job,State,normalize_url,video_folder,atomic_json
from controller import Controller
from worker import make_options,receipt_files

ID='jNQXAC9IVRw'
class Checks(unittest.TestCase):
    def test_resume_uses_http_range_and_preserves_all_bytes(self):
        from yt_dlp import YoutubeDL
        payload=b'local transport resume fixture\x00'*70000
        ranges=[]
        class Handler(BaseHTTPRequestHandler):
            def log_message(self,*args):pass
            def do_GET(self):
                value=self.headers.get('Range','');start=int(value.split('=')[1].split('-')[0]) if value else 0
                ranges.append(start);body=payload[start:]
                self.send_response(206 if value else 200)
                self.send_header('Content-Length',str(len(body)));self.send_header('Content-Type','video/mp4')
                if value:self.send_header('Content-Range',f'bytes {start}-{len(payload)-1}/{len(payload)}')
                self.end_headers();self.wfile.write(body)
        class Quiet:
            def debug(self,*a):pass
            def warning(self,*a):pass
            def error(self,*a):pass
        server=ThreadingHTTPServer(('127.0.0.1',0),Handler);thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        try:
            with tempfile.TemporaryDirectory() as f:
                folder=Path(f);j=Job.new(ID,f,'mp4');part=folder/(ID+'.mp4.part');part.write_bytes(payload[:65536])
                opts=make_options(j,folder,Quiet(),lambda d:None,lambda d:None)
                opts.update(postprocessors=[],writethumbnail=False,writeinfojson=False,format='best')
                info={'id':ID,'title':'Local byte transport fixture','url':f'http://127.0.0.1:{server.server_port}/fixture.mp4','ext':'mp4','vcodec':'h264','acodec':'aac','height':1080}
                with YoutubeDL(opts) as y:y.process_ie_result(info,download=True)
                self.assertEqual((folder/(ID+'.mp4')).read_bytes(),payload);self.assertIn(65536,ranges)
        finally:server.shutdown();server.server_close();thread.join(timeout=3)
    def test_video_urls_are_normalized_and_playlists_not_expanded(self):
        for url in [ID,'https://youtu.be/'+ID,'https://www.youtube.com/watch?v='+ID+'&list=ignored',
                    'https://youtube.com/shorts/'+ID,'https://youtube.com/live/'+ID]:
            self.assertEqual(normalize_url(url),(ID,'https://www.youtube.com/watch?v='+ID))
        for url in ['https://youtube.com.evil.test/watch?v='+ID,'https://youtube.com/playlist?list=123',
                    'file:///video.mp4','https://user:password@youtube.com/watch?v='+ID,'https://youtube.com/watch?v=short']:
            with self.subTest(url=url),self.assertRaises(ValueError):normalize_url(url)
    def test_windows_case_sensitive_video_ids_do_not_collide(self):
        self.assertNotEqual(str(video_folder('D:/output',ID)).lower(),str(video_folder('D:/output',ID.lower())).lower())
    def test_worker_pipe_preserves_unicode_titles_on_windows(self):
        with tempfile.TemporaryDirectory() as f:
            job=Job.new(ID,f,'mkv');folder=Path(job.folder);folder.mkdir()
            video=folder/'video.mkv';thumb=folder/'thumbnail.jpg';video.write_bytes(b'saved video');thumb.write_bytes(b'saved image')
            title='हिन्दी • 日本語'
            atomic_json(folder/'completed.json',{'mode':'mkv','video':str(video),'thumbnail':str(thumb),'title':title})
            request=Path(f)/'request.json';atomic_json(request,job.__dict__)
            r=subprocess.run([sys.executable,str(ROOT/'worker.py'),'--request',str(request)],capture_output=True,text=True,encoding='utf-8',timeout=20)
            self.assertEqual(r.returncode,0,r.stderr);self.assertEqual(json.loads(r.stdout)['title'],title)
    def test_queue_dedup_and_restart_resume_without_automatic_downloads(self):
        with tempfile.TemporaryDirectory() as f:
            s=State(Path(f)/'state.json');s.settings['output']=f
            added,duplicates,errors=s.add('https://youtu.be/'+ID+'\nhttps://youtube.com/watch?v='+ID)
            self.assertEqual((len(added),duplicates,errors),(1,1,[]))
            s.jobs[0].state='Downloading';s.save();restored=State(s.path)
            self.assertEqual(restored.jobs[0].state,'Paused');self.assertFalse(Controller(restored).running)
    def test_receipt_checks_real_files_mode_and_folder_boundary(self):
        with tempfile.TemporaryDirectory() as f:
            folder=Path(f)/'job';folder.mkdir();video=folder/'video.mkv';thumb=folder/'thumbnail.jpg'
            video.write_bytes(b'video');thumb.write_bytes(b'image')
            info={'mode':'mkv','video':str(video),'thumbnail':str(thumb)};atomic_json(folder/'completed.json',info)
            self.assertIsNotNone(receipt_files(folder,'mkv'));self.assertIsNone(receipt_files(folder,'mp4'))
            thumb.unlink();self.assertIsNone(receipt_files(folder,'mkv'))
            outside=Path(f)/'outside.jpg';outside.write_bytes(b'image');info['thumbnail']=str(outside);atomic_json(folder/'completed.json',info)
            self.assertIsNone(receipt_files(folder,'mkv'))
    def test_paused_progress_and_process_exit_never_become_completed(self):
        with tempfile.TemporaryDirectory() as f:
            s=State(Path(f)/'state.json');j=Job.new(ID,f,'mkv');j.state='Paused';s.jobs=[j];c=Controller(s)
            c.events.put((j.key,{'kind':'progress','downloaded':10,'total':100}));c.events.put((j.key,{'kind':'exit','code':1}));c.poll()
            self.assertEqual(j.state,'Paused')
            j.state='Downloading';c.events.put((j.key,{'kind':'exit','code':0}));c.poll();self.assertEqual(j.state,'Failed')
    def test_completed_event_survives_process_exit(self):
        with tempfile.TemporaryDirectory() as f:
            s=State(Path(f)/'state.json');j=Job.new(ID,f,'mkv');s.jobs=[j];c=Controller(s)
            c.events.put((j.key,{'kind':'done','video':'video.mkv','thumbnail':'thumb.jpg'}));c.events.put((j.key,{'kind':'exit','code':0}));c.poll()
            self.assertEqual(j.state,'Completed')
    def test_immediate_resume_while_worker_is_stopping_is_not_lost(self):
        with tempfile.TemporaryDirectory() as f:
            s=State(Path(f)/'state.json');j=Job.new(ID,f,'mkv');j.state='Paused';s.jobs=[j];c=Controller(s)
            c.active[j.key]={'stopping':True}
            with patch.object(c,'pump'):
                c.start();self.assertIn(j.key,c.resume_after_stop)
                c.events.put((j.key,{'kind':'exit','code':1}));c.poll()
            self.assertEqual(j.state,'Queued');self.assertNotIn(j.key,c.resume_after_stop)
    def test_bounded_parallelism_and_same_video_modes_are_sequential(self):
        with tempfile.TemporaryDirectory() as f:
            s=State(Path(f)/'state.json');s.settings['parallel']=2
            s.jobs=[Job.new(ID,f,'mkv'),Job.new(ID,f,'thumbnail'),Job.new('aqz-KE-bpKQ',f,'mkv'),Job.new('YE7VzlLtp-4',f,'mkv')]
            with patch('controller.DATA',Path(f)),patch('controller.subprocess.Popen'),patch('controller.threading.Thread'):
                c=Controller(s);c.start()
            self.assertEqual(len(c.active),2);self.assertNotIn(s.jobs[1].key,c.active)
    def test_best_quality_selects_8k_over_1080p_and_keeps_audio(self):
        from yt_dlp import YoutubeDL
        class Quiet:
            def debug(self,*a):pass
            def warning(self,*a):pass
            def error(self,*a):pass
        with tempfile.TemporaryDirectory() as f:
            j=Job.new(ID,f,'mkv');o=make_options(j,Path(f),Quiet(),lambda d:None,lambda d:None)
            info={'id':ID,'title':'Quality fixture','extractor':'test','webpage_url':j.url,'formats':[
                {'format_id':'1080','url':'https://example.invalid/1080.mp4','ext':'mp4','vcodec':'h264','acodec':'none','width':1920,'height':1080,'fps':60},
                {'format_id':'8k','url':'https://example.invalid/8k.mp4','ext':'mp4','vcodec':'av01','acodec':'none','width':7680,'height':4320,'fps':30},
                {'format_id':'audio','url':'https://example.invalid/audio.webm','ext':'webm','vcodec':'none','acodec':'opus','abr':160}]}
            with YoutubeDL(o) as y:result=y.process_ie_result(info,download=False)
            self.assertEqual(result['height'],4320);self.assertEqual(len(result['requested_formats']),2)
            self.assertTrue(o['continuedl']);self.assertFalse(o['overwrites']);self.assertFalse(o['skip_unavailable_fragments'])

if __name__=='__main__':unittest.main(verbosity=2)
