"""Exercise the actual Chrome download/import lifecycle with a simulated CMS page."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from catalogue import Catalogue
from cms_sync import CMSSync


class CMSBrowserChecks(unittest.TestCase):
    def run_export(self,payload):
        from playwright.sync_api import BrowserType
        original=BrowserType.launch_persistent_context
        fixture='''<!doctype html><html><body><h1>VETO VIDEOS LISTING</h1><input id="start_date"><input id="end_date"><button id="download">Download</button>
        <script>document.getElementById('download').onclick=()=>{const a=document.createElement('a');
        a.href=URL.createObjectURL(new Blob([PAYLOAD],{type:'text/csv'}));a.download='catalogue.csv';a.click();};</script></body></html>'''
        import json
        fixture=fixture.replace('PAYLOAD',json.dumps(payload))
        def launch(browser_type,*args,**kwargs):
            kwargs['headless']=True
            context=original(browser_type,*args,**kwargs)
            def route_page(route):
                if route.request.url.rstrip('/')=='https://betacms.vetoworld.com':
                    return route.fulfill(status=302,headers={'Location':'/veto/video-list'})
                route.fulfill(status=200,content_type='text/html',body=fixture)
            context.route('https://betacms.vetoworld.com/**',route_page)
            return context
        with tempfile.TemporaryDirectory(dir=ROOT/'data') as folder:
            folder=Path(folder);catalogue=Catalogue(folder/'catalogue.sqlite')
            sync=CMSSync(folder/'cms',catalogue)
            with patch.object(BrowserType,'launch_persistent_context',new=launch):sync.run_browser('test admin')
            return sync.status(),catalogue.status(),catalogue.snapshot()

    def test_download_validate_import_and_close(self):
        state,catalogue,rows=self.run_export('video_key,title,category\nabc123,Downloaded title,Sports\n')
        self.assertEqual(state['phase'],'complete',state)
        self.assertFalse(state['running']);self.assertEqual(catalogue['videos'],1)
        self.assertEqual(rows[0]['title'],'Downloaded title')

    def test_wrong_download_does_not_publish_catalogue(self):
        state,catalogue,rows=self.run_export('<html>Login expired</html>')
        self.assertEqual(state['phase'],'error');self.assertFalse(state['running'])
        self.assertEqual(catalogue['videos'],0);self.assertFalse(rows)


if __name__=='__main__':unittest.main()
