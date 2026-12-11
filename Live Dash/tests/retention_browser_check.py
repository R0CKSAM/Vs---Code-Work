"""Seven-day date picker and exports, using isolated synthetic data/accounts."""
import csv
import io
import json
from pathlib import Path
import shutil
import sys
import tempfile
import threading
import time

from playwright.sync_api import sync_playwright
from werkzeug.serving import make_server, WSGIRequestHandler

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from app import Store, Pipeline
from access import AccessStore
from metrics import bounds, normalize
from webserver import create_app


def main():
    artifacts = ROOT.parent/'.tmp'/'live-dash-retention-qa'
    artifacts.mkdir(parents=True,exist_ok=True)
    result = {}
    with tempfile.TemporaryDirectory(prefix='fixture-',dir=artifacts) as folder:
        root = Path(folder)
        shutil.copytree(ROOT/'web',root/'web')
        settings = {'retention_days':7,'threads':1,'memory_limit':'256MB','download_workers':1,'refresh_seconds':30}
        store = Store(root/'data.duckdb',settings)
        access = AccessStore(root/'access.sqlite')
        access.create('history@example.test','History fixture','FixturePassword123','admin',must_change=False)
        day,start,_ = bounds()
        for ago in range(7):
            stamp = time.time()-60 if ago==0 else start-ago*86400+43200
            key = f'day-{ago}.gz'
            rows = []
            for ip in ('shared-ip',f'only-day-{ago}'):
                row = normalize({'reqTimeSec':str(stamp),'cliIP':ip,'reqHost':'veto-vod.akamaized.net',
                    'reqPath':'/asset/2026/12/abcdefgh/asset/chunk_1.ts','statusCode':'200','country':'IN',
                    'state':'Delhi','city':f'City {ago}','UA':'Fixture UA',
                    'queryStr':f'device_id={ip}&session_id=session-{ago}-{ip}&content_type=Vod'})
                row['_file']=key
                rows.append(row)
            store.discover([{'key':key,'etag':'e','size':10,'stamp':stamp,'partition_day':bounds(stamp)[0]}])
            store.publish([(key,'e',1,rows,0,0,'')])
        pipeline = Pipeline(store,settings)
        app = create_app(root,store,pipeline,access,settings,offline=True)
        class Quiet(WSGIRequestHandler):
            def log(self,*args,**kwargs):pass
        server = make_server('127.0.0.1',0,app,threaded=True,request_handler=Quiet)
        thread = threading.Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='chrome',headless=True)
                page = browser.new_page(viewport={'width':1440,'height':1000},accept_downloads=True)
                errors=[]
                page.on('pageerror',lambda error:errors.append(str(error)))
                responses=[]
                page.on('response',lambda response:responses.append(response.url) if '/api/' in response.url else None)
                base=f'http://127.0.0.1:{server.server_port}'
                page.goto(base)
                page.locator('[name=email]').fill('history@example.test')
                page.locator('[name=password]').fill('FixturePassword123')
                page.locator('button[type=submit]').click()

                def ready(label):
                    page.wait_for_function("label=>document.querySelector('#scope')?.textContent.startsWith(label)&&!document.body.classList.contains('busy')",arg=label,timeout=30000)

                ready('Today')
                page.locator('#auto').click()
                assert page.locator('#ips').inner_text()=='2'
                page.locator('#date-range').select_option('yesterday')
                ready('Yesterday')
                assert page.locator('#ips').inner_text()=='2'
                assert page.locator('#audience-chart .chart-provisional-band').count()==0
                result['historical_provisional_warning_removed']=True
                yesterday=page.evaluate('DashboardRange.date(DashboardRange.range().from)')
                page.locator('#date-range').select_option('week')
                ready('Last 7 days')
                assert page.locator('#ips').inner_text()=='8',page.locator('#ips').inner_text()
                result['weekly_ips']=8
                result['sum_of_daily_ips']=14
                result['distincts_not_summed']=True
                week_start=page.evaluate('DashboardRange.range().from')
                result['all_panel_ranges']=page.evaluate('''async()=>{
                  const out={};for(const kind of ['metrics','series','source-panels','channel-series','geo','clients','networks','vod','options']){
                    const q=DashboardRange.apply({});if(kind==='options')q.field='cliIP';const r=await fetch('/api/'+kind+'?'+new URLSearchParams(q));const d=await r.json();out[kind]={status:r.status,from:d.from_ts,ips:d.ips??d.totals?.unique_cliip};
                  }return out;
                }''')
                assert all(v['status']==200 for v in result['all_panel_ranges'].values()),result
                assert all(v['from']==week_start for k,v in result['all_panel_ranges'].items() if k!='options'),result
                with page.expect_download() as download_info:
                    page.locator('[data-grafana-panel="4"] button').click()
                download=download_info.value
                csv_path=artifacts/'weekly_device_chart.csv'
                download.save_as(csv_path)
                data=list(csv.DictReader(io.StringIO(csv_path.read_text(encoding='utf-8-sig'))))
                dates={row['time_ist'][:10] for row in data}
                assert len(dates)==7,dates
                result['csv_dates']=sorted(dates)
                page.screenshot(path=str(artifacts/'weekly-desktop.png'),full_page=False)
                page.locator('#date-range').select_option('custom')
                page.locator('#range-from').fill(yesterday)
                page.locator('#range-to').fill(yesterday)
                page.locator('#range-apply').click()
                ready(yesterday+' to '+yesterday)
                assert page.locator('#ips').inner_text()=='2'
                result['custom_single_day']=True
                # Simulate a saved selection expiring when the server narrows retention.
                # KPIs and chart requests must switch together, without mixing ranges.
                def narrow_retention(route):
                    response=route.fetch()
                    status=response.json()
                    status['retention_days']=1
                    status['retention_from']=start
                    route.fulfill(response=response,json=status)
                page.route('**/api/status*',narrow_retention)
                page.locator('#refresh').click()
                ready('Today')
                assert page.locator('#date-range').input_value()=='today'
                assert page.locator('#ips').inner_text()=='2'
                result['expired_range_recovered']=True
                page.unroute('**/api/status*',narrow_retention)
                # A tampered/stale future To value must not survive page reload.
                page.evaluate('''()=>localStorage.setItem('stream-date-range',JSON.stringify({preset:'custom',from:DashboardRange.date(DashboardRange.now()),to:DashboardRange.date(DashboardRange.now()+86400)}))''')
                page.reload()
                ready('Today')
                assert page.locator('#date-range').input_value()=='today'
                result['future_saved_dates_rejected']=True
                # Client clock drift must not request tomorrow before server-time sync.
                page.add_init_script('Date.now=(()=>{const real=Date.now.bind(Date);return ()=>real()+86400000;})()')
                page.reload()
                ready('Today')
                assert page.locator('#ips').inner_text()=='2'
                result['client_clock_drift_corrected']=True
                page.locator('#date-range').select_option('today')
                ready('Today')
                for width in (1440,768,390):
                    page.set_viewport_size({'width':width,'height':900})
                    page.wait_for_timeout(100)
                    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
                page.screenshot(path=str(artifacts/'mobile.png'))
                result['responsive_widths']=[1440,768,390]
                result['errors']=errors
                assert not errors,errors
                browser.close()
        finally:
            server.shutdown()
            thread.join(timeout=5)
            store.con.close()
            access.close()
    (artifacts/'result.json').write_text(json.dumps(result,indent=2),encoding='utf-8')
    print(json.dumps(result))


if __name__=='__main__':main()
