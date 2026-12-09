"""Full dashboard browser check using isolated data, accounts and ingestion.

No production records, accounts, CMS state or running processes are modified.
"""
import json
from pathlib import Path
import shutil
import sys
import tempfile
import threading
import time

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from access import AccessStore
from app import Store,Pipeline
from metrics import bounds,normalize
from webserver import create_app
from werkzeug.serving import make_server,WSGIRequestHandler
from playwright.sync_api import sync_playwright


def main():
    artifacts=ROOT.parent/'.tmp'/'live-dash-grafana-qa'
    artifacts.mkdir(exist_ok=True)
    result={'data':'isolated synthetic CDN logs','views':{}}
    with tempfile.TemporaryDirectory(prefix='fixture-',dir=artifacts) as folder:
        fixture=Path(folder)
        shutil.copytree(ROOT/'web',fixture/'web')
        settings={'threads':1,'memory_limit':'256MB','refresh_seconds':30,'download_workers':1}
        store=Store(fixture/'today.duckdb',settings)
        access=AccessStore(fixture/'access.sqlite')
        access.create('fixture@example.test','Browser fixture','FixturePassword1','admin',must_change=False)
        day,start,_=bounds();end=time.time()-20
        rows=[]
        for bucket in range(120):
            first=max(start,end-119*60)
            stamp=first+(end-first)*bucket/120
            for channel in range(4):
                vod=channel==3
                path=(f'/693ac32e6ca0d700028320f5/2026/12/abc123/abc/' if vod else f'/live/vglive-sk-{[274906,479089,385006][channel]}/')
                for name in ['master.m3u8',f'segment_{bucket}.ts']:
                    record=normalize(dict(reqTimeSec=stamp,reqHost='veto-vod.akamaized.net' if vod else 'stream.example.test',reqPath=path+name,
                        queryStr=f'device_id=device-{bucket%17}&session_id=session-{bucket%31}&channel_name=Channel{channel}',
                        cliIP=f'10.{channel}.{bucket%3}.{bucket%29}',UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
                        asn='15169',country='IN',state=['Delhi','Maharashtra','Uttar Pradesh','Delhi'][channel],city='New Delhi' if channel in (0,3) else '',
                        bytes=str(5000+bucket*100),statusCode='500' if bucket%19==0 else '206' if bucket%3==0 else '200',content_type='vod' if vod else 'live',content_title='Fixture VOD title' if vod else ''))
                    record['_file']='fixture.gz';rows.append(record)
        store.discover([dict(key='fixture.gz',etag='1',size=1000,stamp=end,partition_day=day)])
        store.publish([('fixture.gz','1',1,rows,0,0,'')])
        app=create_app(fixture,store,Pipeline(store,settings),access,settings,offline=True)
        class Quiet(WSGIRequestHandler):
            def log(self,*args,**kwargs):pass
        server=make_server('127.0.0.1',0,app,threaded=True,request_handler=Quiet)
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        try:
            with sync_playwright() as pw:
                browser=pw.chromium.launch(channel='chrome',headless=True)
                page=browser.new_page(viewport={'width':1920,'height':1080})
                errors=[];failed=[];queries=[];active=set();peak=[0]
                page.on('pageerror',lambda e:errors.append(str(e)))
                page.on('response',lambda r:failed.append((r.url,r.status)) if r.status>=400 else None)
                from urllib.parse import urlparse,parse_qs
                chart_paths={'/api/source-panels','/api/channel-series','/api/geo','/api/clients','/api/networks','/api/vod'}
                def requested(request):
                    if urlparse(request.url).path in chart_paths:
                        queries.append(request.url);active.add(request);peak[0]=max(peak[0],len(active))
                page.on('request',requested)
                page.on('requestfinished',lambda r:active.discard(r))
                page.on('requestfailed',lambda r:active.discard(r))
                page.goto(f'http://127.0.0.1:{server.server_port}/')
                page.locator('[name=email]').fill('fixture@example.test')
                page.locator('[name=password]').fill('FixturePassword1')
                page.locator('button[type=submit]').click()
                page.wait_for_url(f'http://127.0.0.1:{server.server_port}/')
                page.wait_for_function("() => document.querySelector('#matched').textContent.includes('matching requests')")
                page.locator('#auto').click()
                ready={'overview':'#source-table-ips','device-series':'[data-grafana-panel="4"] .chart-line',
                       'session-series':'[data-grafana-panel="39"] .chart-line',
                       'views-series':'[data-grafana-panel="3"] .chart-line',
                       'ip-series':'[data-grafana-panel="9"] .chart-line',
                       'ipua-series':'[data-grafana-panel="38"] .chart-line',
                       'viewership':'#playtime-panel .multi-line','playtime':'#platform-devices-chart [data-slice]',
                       'playtime-ip':'#platform-ips-chart [data-slice]','networks':'#network-chart rect','vod':'#vod-content tr'}
                for selector in ready.values():page.locator(selector).first.wait_for(timeout=20000)
                page.wait_for_function("() => !document.body.classList.contains('busy')")
                assert page.locator('[role=tab],.view-nav').count()==0
                assert page.locator('[data-section][open]').count()==11
                coverage=page.evaluate('''()=>({expected:GRAFANA_SOURCE_LAYOUT.rows.flatMap(r=>r.panels.map(p=>p.id)),
                  actual:[...document.querySelectorAll('[data-grafana-panel]')].map(n=>Number(n.dataset.grafanaPanel)),
                  rows:[...document.querySelectorAll('[data-source-row]')].map(n=>Number(n.dataset.sourceRow))})''')
                assert len(coverage['expected'])==34
                assert sorted(coverage['actual'])==sorted(coverage['expected']),coverage
                assert coverage['rows']==list(range(73,82)),coverage
                assert page.locator('.source-series').count()==11
                assert page.locator('#popular-rows tr').count()>0
                result['source_panel_coverage']=coverage
                tops=page.locator('[data-section]').evaluate_all('nodes=>nodes.map(n=>n.getBoundingClientRect().top)')
                assert all(a<b for a,b in zip(tops,tops[1:])),tops
                assert peak[0]<=2,peak
                result['single_page_all_sections_open']=True;result['initial_peak_chart_requests']=peak[0]
                page.screenshot(path=str(artifacts/'single-page-desktop.png'),full_page=True)
                page.screenshot(path=str(artifacts/'filter-desktop.png'))
                for name,selector in ready.items():
                    page.locator('#view-'+name).scroll_into_view_if_needed()
                    try:page.locator(selector).first.wait_for(timeout=20000)
                    except Exception:
                        page.screenshot(path=str(artifacts/'failure.png'),full_page=True)
                        (artifacts/'failure.json').write_text(json.dumps({'view':name,'errors':errors,'requests':failed,'body':page.locator('body').inner_text()[-6000:]}))
                        raise
                    page.wait_for_function("() => !document.body.classList.contains('is-loading')")
                    result['views'][name]={}
                    for width in [1920,1366,768,390,320]:
                        page.set_viewport_size({'width':width,'height':1000})
                        page.wait_for_timeout(100)
                        report=page.evaluate('''()=>({
                          overflow:document.documentElement.scrollWidth>innerWidth+1,
                          clipped:[...document.querySelectorAll('.number')].filter(n=>n.getClientRects().length&&n.scrollWidth>n.clientWidth+1).length,
                          surface:getComputedStyle(document.querySelector('.panel')).backgroundColor,
                          sections:document.querySelectorAll('[data-section][open]').length,
                          overflowElements:[...document.querySelectorAll('body *')].filter(n=>{const r=n.getBoundingClientRect();return r.width&&r.right>innerWidth+1&&getComputedStyle(n).position!=='fixed';}).slice(0,12).map(n=>[n.tagName,n.id,n.className,n.getBoundingClientRect().right])
                        })''')
                        assert not report['overflow'] and not report['clipped'] and report['sections']==11,(name,width,report)
                        result['views'][name][width]=report
                        if width in (1920,390):
                            page.locator('#view-'+name).screenshot(path=str(artifacts/f'{name}-{width}.png'))
                page.set_viewport_size({'width':1366,'height':1000})
                page.locator('#view-device-series').scroll_into_view_if_needed()
                page.wait_for_function("() => !document.body.classList.contains('is-loading')")
                page.locator('[data-grafana-panel="4"] svg').focus()
                page.wait_for_timeout(150) # finish focus scrolling and ResizeObserver layout
                page.keyboard.press('End')
                page.locator('#source-tooltip-4').wait_for(state='visible')
                assert page.locator('#source-tooltip-4').evaluate("e=>getComputedStyle(e).backgroundColor")=='rgb(32, 34, 38)'
                page.keyboard.press('Escape')
                result['dark_graph_tooltip']=True
                assert page.locator('#field-picker').evaluate("e=>getComputedStyle(e).backgroundColor")=='rgb(17, 18, 23)'
                result['dark_filter_controls']=True
                page.locator('#duration-http').select_option('200-206')
                assert '200 / 206' in page.locator('#hours').locator('..').locator('.note').inner_text()
                result['duration_toggle']=True
                page.locator('#view-overview > summary').click()
                assert not page.locator('#kpis').is_visible()
                page.locator('#view-overview > summary').click()
                result['collapsible_kpi_row']=True
                page.locator('#field-picker').click()
                page.locator('#field-options').get_by_role('option',name='Country',exact=True).click()
                page.locator('#value').fill('IN')
                page.locator('#add').click()
                page.wait_for_function("() => document.querySelectorAll('#chips .chip').length===1")
                page.wait_for_function("() => !document.body.classList.contains('busy')")
                for path in chart_paths:
                    matching=[q for q in queries if urlparse(q).path==path]
                    assert json.loads(parse_qs(urlparse(matching[-1]).query)['filters'][0])==[{'field':'country','op':'=','value':'IN'}],path
                result['filter_apply']=True
                assert page.locator('#filter-panel #chips .chip-key').inner_text()=='country'
                page.locator('#chips .filter-chip-edit').click()
                page.locator('#value').fill('ZZ')
                page.locator('#value').press('Enter')
                page.wait_for_function("() => !document.body.classList.contains('busy')")
                assert page.locator('#chips .chip').count()==1
                assert page.locator('#chips .chip-value').inner_text()=='ZZ'
                assert page.locator('#matched').inner_text()=='0 matching requests'
                page.locator('#chips .filter-chip-edit').click()
                page.locator('#value').fill('IN')
                page.locator('#cancel-filter').click()
                assert page.locator('#chips .chip-value').inner_text()=='ZZ'
                page.locator('#chips .filter-chip-edit').click()
                page.locator('#value').fill('IN')
                page.locator('#value').press('ArrowDown')
                page.locator('#value-options').get_by_role('option',name='IN',exact=True).wait_for()
                page.locator('#value-options').get_by_role('option',name='IN',exact=True).click()
                page.wait_for_function("() => !document.body.classList.contains('busy')")
                assert page.locator('#chips .chip').count()==1
                assert page.locator('#chips .chip-value').inner_text()=='IN'
                assert page.locator('#value').input_value()==''
                result['inline_filter_edit_cancel_and_suggestion_auto_apply']=True
                page.screenshot(path=str(artifacts/'filter-applied-desktop.png'))
                for width in [320,390]:
                    page.set_viewport_size({'width':width,'height':1000})
                    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
                page.screenshot(path=str(artifacts/'filter-applied-mobile.png'))
                page.set_viewport_size({'width':1366,'height':1000})
                page.locator('#clear').click()
                page.wait_for_function("() => !document.body.classList.contains('busy')")
                page.locator('#geo-details summary').click()
                page.locator('#geo-table-body tr').first.wait_for()
                assert 'All HTTP requests' in page.locator('#geo-details thead').inner_text()
                with page.expect_download() as downloaded:page.locator('#geo-export').click()
                assert 'all_http_requests' in Path(downloaded.value.path()).read_text(encoding='utf-8-sig')
                result['geo_csv_both_status_counts']=True
                page.locator('#view-playtime > summary').click()
                page.locator('#view-playtime-ip > summary').click()
                previous=sum(urlparse(q).path=='/api/geo' for q in queries)
                page.locator('#refresh').click()
                page.wait_for_function("() => !document.body.classList.contains('busy')")
                assert sum(urlparse(q).path=='/api/geo' for q in queries)==previous
                with page.expect_request('**/api/geo?*'):
                    page.locator('#view-playtime-ip > summary').click()
                page.wait_for_function("() => document.getElementById('view-playtime-ip').getAttribute('aria-busy')==='false'")
                assert sum(urlparse(q).path=='/api/geo' for q in queries)>previous
                result['collapsed_sections_skip_refresh_and_reopen']=True
                def outage(route):route.fulfill(status=503,json={'error':'Simulated network panel outage'})
                page.route('**/api/networks?*',outage)
                page.locator('#refresh').click()
                page.wait_for_function("() => !document.body.classList.contains('busy')")
                assert page.locator('#network-error').is_visible()
                assert page.locator('[data-grafana-panel="4"] .chart-line').count()>0
                assert page.locator('#geo-users-chart [data-slice]').count()>0
                page.unroute('**/api/networks?*',outage)
                page.locator('#refresh').click()
                page.wait_for_function("() => !document.body.classList.contains('busy')")
                assert not page.locator('#network-error').is_visible()
                result['one_section_failure_and_recovery']=True
                page.route('**/api/source-panels?*',outage)
                page.locator('#refresh').click()
                page.wait_for_function("() => !document.body.classList.contains('busy')")
                assert page.locator('.source-panel-error').first.is_visible()
                assert 'last successful refresh' in page.locator('.source-panel-error').first.inner_text()
                assert page.locator('#network-chart rect').count()>0
                page.unroute('**/api/source-panels?*',outage)
                page.locator('#refresh').click()
                page.wait_for_function("() => !document.body.classList.contains('busy')")
                assert page.locator('.source-panel-error').count()==0
                result['source_panel_failure_and_recovery']=True
                held=[]
                def hold_metrics(route):held.append(route)
                page.route('**/api/metrics?*',hold_metrics)
                page.locator('#value').fill('ZZ')
                page.locator('#add').click()
                page.wait_for_timeout(200)
                assert held
                assert page.locator('#source-table-ips').inner_text()=='…'
                assert page.locator('#source-table-sessions').inner_text()=='…'
                assert page.locator('#platform-ips-total').inner_text()=='Loading…'
                assert page.locator('#geo-users-legend tr').count()==0
                assert page.locator('#vod-quality').inner_text()==''
                assert page.locator('#hours').inner_text()=='…'
                held[0].continue_()
                page.unroute('**/api/metrics?*',hold_metrics)
                page.wait_for_function("() => !document.body.classList.contains('busy')")
                assert page.locator('[data-grafana-panel="4"] .chart-empty').is_visible()
                assert 'N/A' in page.locator('#source-stat-avg_minutes').inner_text()
                assert page.locator('#popular-csv').is_disabled()
                page.locator('[data-grafana-panel="4"] svg').focus()
                page.keyboard.press('End')
                page.locator('#clear').click()
                page.wait_for_function("() => !document.body.classList.contains('busy')")
                result['empty_scope_clears_previous_values']=True
                result['filter_change_clears_all_stale_summaries_before_response']=True
                page.locator('#home-menu-toggle').click()
                assert page.locator('#pipeline-status').is_visible()
                page.keyboard.press('Escape')
                assert not page.locator('#home-menu').is_visible()
                result['home_menu_keyboard']=True
                held_vod=[]
                def slow_vod(route):
                    if 'search=Older' in route.request.url:held_vod.append(route)
                    else:route.continue_()
                page.route('**/api/vod?*',slow_vod)
                page.locator('#vod-search').fill('Older')
                page.wait_for_timeout(600)
                assert held_vod
                page.locator('#vod-search').fill('Fixture')
                page.wait_for_function("() => document.querySelector('#vod-meta').textContent.includes('VOD requests')")
                assert held_vod[0].request.failure=='net::ERR_ABORTED'
                assert page.locator('#vod-content').inner_text().find('Fixture VOD title')>=0
                page.unroute('**/api/vod?*',slow_vod)
                result['superseded_vod_request_aborted']=True
                assert not errors,errors
                assert all(any(path in url for path in ['/api/networks?','/api/source-panels?']) and status==503 for url,status in failed),failed
                result['javascript_errors']=errors;result['expected_failure_responses']=failed
                browser.close()
        finally:
            server.shutdown();thread.join(timeout=5)
            app.extensions['cms_sync'].cancel()
            access.close();store.con.close()
    (artifacts/'result.json').write_text(json.dumps(result,indent=2))
    print(json.dumps(result))


if __name__=='__main__':main()
