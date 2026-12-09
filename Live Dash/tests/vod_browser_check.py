"""Real-browser VOD checks against an isolated local fixture, plus live read-only smoke."""
import csv
import io
import json
from pathlib import Path
import sys
import tempfile
import threading
import time
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from app import Store,Pipeline
from access import AccessStore
from metrics import normalize,bounds
from webserver import create_app
from werkzeug.serving import make_server
from playwright.sync_api import sync_playwright


def csv_data(title):
    stream=io.StringIO();writer=csv.writer(stream);writer.writerow(['video_key','title','category'])
    writer.writerow(['abc123',title,'Sports']);return stream.getvalue().encode()


def main():
    result={};folder=ROOT/'data'/'browser-qa';folder.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROOT/'data') as temp:
        temp=Path(temp);store=Store(temp/'today.duckdb',{'threads':1,'memory_limit':'256MB'})
        access=AccessStore(temp/'access.sqlite')
        access.create('owner@example.test','Browser fixture','FixturePassword1','admin',must_change=False)
        stamp=time.time()-20;rows=[]
        for filename in ['master.m3u8','segment_0.ts']:
            row=normalize(dict(reqTimeSec=stamp,reqHost='veto-vod.akamaized.net',
                reqPath='693ac32e6ca0d700028320f5/2026/12/abc123/abc/'+filename,
                cliIP='test-ip',statusCode='200',content_type='vod',content_title='Old log title'))
            row['_file']='fixture.gz';rows.append(row)
        store.discover([dict(key='fixture.gz',etag='1',size=100,stamp=stamp,partition_day=bounds()[0])])
        store.publish([('fixture.gz','1',1,rows,0,0,'')])
        settings={'refresh_seconds':30};pipeline=Pipeline(store,settings)
        app=create_app(ROOT,store,pipeline,access,settings,offline=True,catalogue_path=temp/'catalogue.sqlite')
        server=make_server('127.0.0.1',8790,app,threaded=True)
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        try:
            with sync_playwright() as pw:
                browser=pw.chromium.launch(channel='chrome',headless=True)
                context=browser.new_context(viewport={'width':1360,'height':1000})
                page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
                page.goto('http://127.0.0.1:8790/#vod')
                page.locator('[name=email]').fill('owner@example.test');page.locator('[name=password]').fill('FixturePassword1');page.locator('button[type=submit]').click()
                page.wait_for_url('http://127.0.0.1:8790/')
                page.locator('#view-vod').scroll_into_view_if_needed()
                page.get_by_role('button',name='Old log title',exact=True).wait_for()
                page.locator('.vod-catalogue summary').click()
                def upload(payload,name):
                    page.locator('#vod-catalogue-file').set_input_files({'name':name,'mimeType':'text/csv','buffer':payload})
                    page.locator('#vod-catalogue-import').click()
                upload(csv_data('CMS title v1'),'catalogue.csv')
                page.get_by_role('button',name='CMS title v1',exact=True).wait_for()
                upload(csv_data('CMS title v2'),'catalogue.csv')
                page.get_by_role('button',name='CMS title v2',exact=True).wait_for()
                page.get_by_role('button',name='CMS title v2',exact=True).click()
                page.locator('#vod-history-body').get_by_text('CMS title v1',exact=True).wait_for()
                result['history_visible']=True;page.locator('#vod-history-close').click()
                upload(b'wrong,headers\n1,2\n','bad.csv')
                page.locator('#vod-import-error').wait_for(state='visible')
                assert page.get_by_role('button',name='CMS title v2',exact=True).is_visible()
                result['invalid_import_keeps_previous']=True
                with page.expect_download() as downloaded:page.locator('#vod-export').click()
                download=downloaded.value;exported=Path(download.path()).read_text(encoding='utf-8-sig')
                assert 'CMS title v2' in exported and 'distinct_cliip' in exported
                result['csv']=True
                page.screenshot(path=str(folder/'vod-desktop.png'),full_page=True)
                for width in [1360,768,390]:
                    page.set_viewport_size({'width':width,'height':900});page.wait_for_timeout(150)
                    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),f'Overflow at {width}'
                page.screenshot(path=str(folder/'vod-mobile.png'),full_page=True)
                result['layout_widths']=[1360,768,390]
                assert not errors,errors;result['browser_errors']=errors
                context.close()
                # Real service: read only. Never import fictional catalogue rows into production.
                credentials=json.loads((folder/'credentials.json').read_text())
                context=browser.new_context(viewport={'width':1440,'height':1000})
                page=context.new_page();page.goto('http://127.0.0.1:8788/')
                page.locator('[name=email]').fill(credentials['admin']);page.locator('[name=password]').fill(credentials['password']);page.locator('button[type=submit]').click()
                page.wait_for_url('http://127.0.0.1:8788/')
                page.locator('#view-vod').scroll_into_view_if_needed()
                page.locator('#vod-content tr').first.wait_for(timeout=90000)
                result['live_meta']=page.locator('#vod-meta').inner_text()
                result['live_error']=page.locator('#vod-error').inner_text()
                assert not result['live_error'],result['live_error']
                result['live_content_rows']=page.locator('#vod-content tr').count()
                page.screenshot(path=str(folder/'vod-live.png'),full_page=True)
                context.close();browser.close()
        finally:
            server.shutdown();thread.join(timeout=5);access.close();store.con.close()
    (folder/'vod-browser-result.json').write_text(json.dumps(result,indent=2))
    print(json.dumps(result))


if __name__=='__main__':main()
