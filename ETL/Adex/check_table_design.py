import sys,os
os.chdir(os.path.dirname(os.path.abspath(__file__)))
import app,tempfile,threading,logging,secrets
from pathlib import Path
from werkzeug.serving import make_server
from playwright.sync_api import sync_playwright,expect
logging.getLogger('werkzeug').disabled=True
with tempfile.TemporaryDirectory() as d,sync_playwright() as pw:
 a=app.create_app(directory=d)
 db,_=app.auth.initialize(Path(d))
 password=secrets.token_hex()
 with app.auth.connect(db) as con:
  con.execute("insert into users values (?,?,'viewer')",('test@example.com',app.generate_password_hash(password)))
 con.close()
 server=make_server('127.0.0.1',0,a,threaded=True)
 threading.Thread(target=server.serve_forever,daemon=True).start()
 b=pw.chromium.launch(channel='chrome',headless=True)
 p=b.new_page(device_scale_factor=.65)
 p.set_default_timeout(10000)
 errors=[]
 p.on('pageerror',lambda e:errors.append(str(e)))
 p.goto(f'http://127.0.0.1:{server.server_port}/login?v=2')
 p.fill('[name=email]','test@example.com')
 p.fill('[name=password]',password)
 p.press('[name=password]','Enter')
 p.wait_for_selector('.zone-tiles button')
 p.wait_for_selector('.buyer-flow')
 assert p.evaluate("[signedShare(.001), signedShare(-.001), signedShare(0), signedShare(-.211), share.format(.1591), wholeMetric(2.5)]")==['\u2191 <1%','\u2193 <1%','0%','-21%','16%','3']
 initial=p.evaluate("active.toString()")
 for w in [1540,390]:
  p.set_viewport_size({'width':w,'height':900})
  for k in p.evaluate("tableGroups.flatMap(g=>g[1].map(i=>i[0]))"):
   p.click('[data-view=data-tables]')
   if k=='overview':expect(p.locator('.library-window strong').first).not_to_contain_text('Loading',timeout=10000)
   if k=='overview' and w==1540:p.screenshot(path='instance/library-check.png')
   if k=='overview':
    p.click('#reportLibrary [data-table-key=yearly]')
    p.wait_for_selector('#reportDownload:enabled')
    p.click('[data-view=data-tables]')
   group=p.evaluate('k=>tableGroups.find(g=>g[1].some(i=>i[0]===k))[1][0][0]',k)
   toggle='[data-table-group="'+group+'"]'
   p.click(toggle)
   assert p.locator('.table-children:visible').count()==1
   p.click('.table-children [data-table-key="'+k+'"]')
   assert p.locator('.table-children:visible').count()==(1 if w>850 else 0)
   assert p.locator('.table-children [aria-pressed=true]').get_attribute('data-table-key')==k
   assert p.evaluate("active.toString()")==initial
   p.wait_for_selector('#reportDownload:enabled',timeout=5500)
   assert p.locator('.layout-choice button').all_text_contents()==['V1','V2','V3','V4']
   p.click('.layout-choice button:text-is("V3")')
   assert p.locator('body.hybrid-report').count()==1
   assert p.evaluate('active.toString()')==initial
   if k in ['overview','zones','scorecard'] and w==1540:p.screenshot(path='instance/'+k+'-v3.png')
   if k=='overview':
    p.reload()
    p.wait_for_selector('#reportDownload:enabled')
    assert p.locator('body.hybrid-report').count()==1
    assert p.locator('#leaders td.share[style]').count()>0
   p.click('.layout-choice button:text-is("V1")')
   assert p.locator('body.classic-report').count()==1
   assert p.evaluate('active.toString()')==initial
   if k=='zones':assert p.locator('.zone-year-table:visible').count()==9
   if k=='scorecard':assert not p.locator('.score-summary').is_visible()
   p.click('.layout-choice button:text-is("V2")')
   assert p.locator('body.library-report').count()==1
   if k in ['zones','activity']:
    labels=p.locator('th.channel-name:visible')
    assert labels.count()>0
    assert labels.evaluate_all("cells=>cells.every(c=>getComputedStyle(c).color==='rgb(255, 255, 255)' && ['rgb(21, 63, 97)','rgb(0, 101, 92)'].includes(getComputedStyle(c).backgroundColor))")
   print(w,k,p.evaluate('document.documentElement.scrollWidth'),errors,flush=True)
   if k in ['zones','scorecard'] and w==1540:p.screenshot(path='instance/'+k+'-check.png')
   if k=='zones':
    print(p.locator('.zone-rollup').first.inner_text()[:170],flush=True)
    assert p.locator('.zone-rollup').count()==3
    assert '35,66,025' in p.locator('.zone-rollup').last.inner_text()
    assert '260' in p.locator('.zone-rollup').last.inner_text()
    if w==1540:
     p.click('#reportDownload')
     with p.expect_download() as dl:p.click('#csvDownloadForm [value=yes]')
     assert 'Distinct advertisers' in dl.value.path().read_text(encoding='utf-8-sig')
    p.locator('.zone-caption button').first.click()
    p.wait_for_selector('.zone-drill')
   if k=='scorecard':print('blocks',p.locator('.score-block').count(),flush=True)
   assert not errors,errors
  p.click('.library-back:visible')
  p.wait_for_selector('#reportLibrary')
  p.go_back()
  p.locator('.table-children [data-table-key=brand][aria-pressed=true]').wait_for(state='attached')
  p.reload()
  p.wait_for_selector('#reportDownload:enabled')
  p.click('[data-view=overview]')
  p.wait_for_selector('.buyer-flow')
 b.close()
 server.shutdown()
