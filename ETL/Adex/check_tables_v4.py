import sys,os
os.chdir(os.path.dirname(os.path.abspath(__file__)))
import duckdb,app
q="""with t as (select lower(trim(advertiser)) buyer,month(report_month) m,year(report_month) y,channel,airtime from read_parquet(?) where year(report_month) in (2025,2026) and month(report_month)<=11 and inhouse='#N/A' and channel in ('India TV','Aaj Tak','TV9 Bharatvarsh','ABP News','News18 India')), grouped as (select {},sum(if(channel='India TV' and y=2025,airtime,0)) p,sum(if(channel='India TV' and y=2026,airtime,0)) c,sum(if(channel!='India TV' and y=2026,airtime,0)) o from t group by 1) """
for k,sql in [('m','select sum(p),sum(c),list(m) filter(where c>p) from grouped'),('buyer',"select p>0,count(*) from grouped where buyer not in ('','-','na','n.a','n/a','#n/a','unknown','null') and c=0 and o>0 group by 1")]:
 result=duckdb.execute(q.format(k)+sql,[str(app.SNAPSHOT)]).fetchall()
 print(result)
 if k=="m":
  old,current,months=result[0]
  assert (old,current,sorted(months))==(4519774,3566025,[7,10])
 else:
  assert dict(result)=={True:56,False:235}
import app,tempfile,threading,logging,secrets
from pathlib import Path
from werkzeug.serving import make_server
from playwright.sync_api import sync_playwright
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
 initial=p.evaluate('active.toString()')
 Path("instance").mkdir(exist_ok=True)
 p.set_default_timeout(30000)
 p.click('[data-view="data-tables"]')
 p.click('.layout-choice button:text-is("V4")')
 for w in [1450,390]:
  p.set_viewport_size({'width':w,'height':850})
  for i in range(4):
   try:
    p.locator('#v4 .v-tabs button').nth(i).click()
    p.wait_for_selector('#v4 tbody tr',timeout=12000)
    print("Verified",w,i,flush=True)
    assert p.evaluate('active.toString()')==initial
    if i==0:
     label=p.locator('#v4 .v-insight-controls span')
     count=int(label.inner_text().split('/')[-1])
     assert count>=5
     facts=[]
     for _ in range(count):
      facts.append(p.locator('#v4 .v-story h2').inner_text())
      p.click('[aria-label="Next finding"]')
     assert len(set(facts))==count
     assert p.locator('#v4 .v-story h2').inner_text()==facts[0]
     p.click('[aria-label="Previous finding"]')
     assert p.locator('#v4 .v-story h2').inner_text()==facts[-1]
     print(facts,flush=True)
    if w==1450:
     import csv
     p.locator('button:visible').filter(has_text='CSV').first.click()
     with p.expect_download() as dl:
      p.click('#csvDownloadForm [value=yes]')
     with open(dl.value.path(),encoding='utf-8-sig',newline='') as f:
      records=list(csv.reader(f))
      assert len(records)-1==[6,424,291,11][i]
      assert len(records)>1
     if i:
      p.click('#v4 [aria-label="Next page"]')
      p.click('#v4 [aria-label="Previous page"]')
    p.screenshot(path=f'instance/v4-{w}-{i}.png')
    p.locator('#v4 tbody tr').nth(1).click()
    p.locator('#v4 th button').nth(1).click()
    p.locator('#v4 .v-head button').nth(1).click()
    p.get_by_text('Reset view',exact=True).click()
    if i==0:assert p.locator('#v4 .v-story h2').inner_text()==facts[-1]
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
   except Exception as e:
    print(str(e)[:240],errors,p.locator('#briefCards').inner_text()[:350])
    raise
 print(errors)
 assert not errors
 b.close()
 server.shutdown()
