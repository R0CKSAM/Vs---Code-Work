import sys,os
os.chdir(os.path.dirname(os.path.abspath(__file__)))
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
 p.set_default_timeout(30000)
 errors=[]
 p.on('pageerror',lambda e:errors.append(str(e)))
 p.goto(f'http://127.0.0.1:{server.server_port}/login?v=2')
 p.fill('[name=email]','test@example.com')
 p.fill('[name=password]',password)
 p.press('[name=password]','Enter')
 p.wait_for_selector('.zone-tiles button')
 p.wait_for_selector('.buyer-flow')
 for _ in range(3):
  bar=p.locator('.yr-strip + .overview-insight:has(+ .monthly-heat + .year-summary)')
  before=bar.inner_text()
  assert not bar.locator('button').count()
  p.reload()
  p.wait_for_selector('#briefCards > *')
  assert p.locator('.buyer-flow').count(),(errors,p.locator('#briefCards').inner_text()[:300])
  assert bar.inner_text()!=before
  print(bar.inner_text())
 for w in [1440,1150,900,390]:
  p.set_viewport_size({'width':w,'height':830})
  p.wait_for_selector('.yr-strip')
  assert p.locator('.yr-strip>div').count()==5
  assert not p.locator('.fct-compare,.hour-comparison:not(.yr-gap)').count()
  assert p.locator('.ym').count()==1
  assert p.locator('.monthly-heat').count()==1
  assert bar.bounding_box()['y'] < p.locator('.monthly-heat').bounding_box()['y'] < p.locator('.ym').bounding_box()['y']
  assert p.locator('.year-summary + .buyer-card + .fct-waterfall + .zone-summary + .yr-gap + .category-impact + .advertiser-impact + .brand-impact + .ym').count()==1
  for selector in ['.year-summary','.zone-summary','.yr-gap']:
   card=p.locator(selector)
   assert card.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
   if w in [1440,390]:card.screenshot(path=f'instance/swap-{w}-{selector[1:]}.png')
  assert '18,21,534' in p.locator('.gap-hero').inner_text()
  assert '16,16,700' in p.locator('.gap-note').inner_text()
  for kind in ['category','advertiser','brand']:
   impact=p.locator('.'+kind+'-impact')
   boxes=impact.locator('.impact-grid>div')
   assert boxes.count()==4 and f'New {kind} gains' in boxes.nth(2).inner_text()
   assert all(box.locator(':scope > div').count()==5 for box in boxes.all())
   assert impact.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
   if w in [1440,390]:impact.screenshot(path=f'instance/impact-{kind}-{w}.png')
  wf=p.locator('.fct-waterfall')
  assert wf.count()==1 and wf.locator('.wf-retained').count()==1
  values=[int(x.replace(',','').replace(chr(8722),'-')) for x in wf.locator('.wf-col b').evaluate_all("els=>els.map(e=>e.firstChild.textContent)")]
  print(w,values,flush=True)
  assert sum(values[:-1])==values[-1]
  assert values[-1]==int(p.locator('.yr-strip strong').first.inner_text().split()[0].replace(',',''))
  wf.screenshot(path=f'instance/waterfall-{w}.png')
  p.evaluate("document.querySelector('main').scrollTop=0")
  print(w,p.locator('.yr-strip>div').nth(2).inner_text(),flush=True)
  assert p.locator('.yr-strip>div').evaluate_all('els=>els.every(e=>e.scrollWidth<=e.clientWidth+1)')
  assert bar.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
  p.screenshot(path='instance/overview-bg-'+str(w)+'.png')
 p.evaluate("active.set('channel','Aaj Tak');refreshView()")
 p.wait_for_selector('.yr-gap + .ym')
 assert p.locator('.buyer-impact').count()==0
 assert not errors,errors
 b.close()
 server.shutdown()
