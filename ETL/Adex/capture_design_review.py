import sys,os
sys.path.insert(0,os.getcwd())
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
 p=b.new_page(viewport={"width":1600,"height":900},device_scale_factor=2)
 p.set_default_timeout(30000)
 errors=[]
 p.on('pageerror',lambda e:errors.append(str(e)))
 p.goto(f'http://127.0.0.1:{server.server_port}/login?v=2')
 p.fill('[name=email]','test@example.com')
 p.fill('[name=password]',password)
 p.press('[name=password]','Enter')
 p.wait_for_selector('.zone-tiles button')
 p.wait_for_selector('.buyer-flow')
 root=Path(r"C:\Users\Intern\Downloads\Adex-22-Screens")
 out=root/'Adex-Current-22-Dec-2026'
 out.mkdir(exist_ok=True)
 full=out/'Full pages'
 full.mkdir(exist_ok=True)
 names={int(f.name[:2]):f.name for f in (root/'Previews').glob('*.png')}
 def snap(i,long=False):
  name=names[i] if isinstance(i,int) else i+'.png'
  p.mouse.move(1598,898)
  p.evaluate('document.fonts.ready')
  p.wait_for_timeout(370)
  assert not errors,errors
  p.screenshot(path=out/name,animations='disabled')
  print(name,flush=True)
  if long:
   h=p.evaluate("()=>{let m=document.querySelector('main');return Math.ceil(900+m.scrollHeight-m.clientHeight)}")
   if h>902:
    p.set_viewport_size({'width':1600,'height':min(6500,h+12)})
    p.wait_for_timeout(320)
    p.screenshot(path=full/name,animations='disabled')
    p.set_viewport_size({'width':1600,'height':900})
 def go(key):
  p.click('[data-view="'+key+'"]')
  p.wait_for_selector('#briefCards h2')
  p.evaluate("document.querySelector('main').scrollTop=0")
 def table(k):
  p.evaluate('k=>openTable(k)',k)
  p.wait_for_selector('#reportDownload:enabled')
  p.evaluate("document.querySelector('main').scrollTop=0")
 snap(1,True)
 for i,k in enumerate(['zones','activity','opportunities','sales-analysis','sales-growth'],2):
  go(k)
  snap(i,True)
 for i,k in [(7,'overview'),(8,'zone-seconds'),(11,'shortlist'),(14,'scorecard'),(16,'overlap'),(17,'zone-share'),(18,'zone-clients'),(22,'zones'),('23-Channel-yearly','yearly'),('24-Channel-activity','activity'),('25-Advertiser-comparison','advertisers'),('26-Client-movement','movement'),('27-Monthly-buying-patterns','monthly'),('28-Opportunities-by-zone','opportunities'),('29-Agency-ranking','agencies'),('30-Agency-portfolio','agency'),('31-Category-opportunities','category'),('32-Brand-gaps','brand')]:
  table(k)
  snap(i,k in ['zone-seconds','zone-clients','zone-share','zones'])
 go('overview')
 p.wait_for_selector('.monthly-heat')
 p.evaluate("document.querySelector('.monthly-heat').scrollIntoView({block:'center'})")
 snap(9)
 p.evaluate("document.querySelector('main').scrollTop=100000")
 snap(15)
 p.evaluate("document.querySelector('main').scrollTop=0")
 p.get_by_role('button',name='Filters',exact=True).click()
 snap(10)
 p.click('[data-field=zone]')
 p.locator('#filterValues label').filter(has_text="North").first.click()
 p.keyboard.press('Escape')
 snap(21)
 p.click('#applyFilters')
 p.wait_for_selector('.buyer-flow')
 p.click('#resetFilters')
 p.wait_for_selector('#resetFiltersDialog[open]')
 snap(13)
 p.keyboard.press('Escape')
 p.click('button:visible:has-text("CSV")')
 p.wait_for_selector('#csvDownloadDialog[open]')
 snap(12)
 p.keyboard.press('Escape')
 for i,z in [(19,'North'),(20,'West')]:
  p.evaluate("""z=>{const q=new URLSearchParams(active);q.set('zone',z);sessionStorage.setItem(filterStorageKey,JSON.stringify({active:q.toString()}))}""",z)
  p.evaluate("history.replaceState(null,'','#zones')")
  p.reload()
  p.wait_for_selector('.brief-zone-matrix tbody tr')
  snap(i)
 b.close()
 server.shutdown()

from zipfile import ZipFile
from PIL import Image
from html import escape
files=sorted(out.glob('*.png'))
assert len(files)==32, f'{len(files)} of 32 screens captured'
for f in files:
 with Image.open(f) as im:
  assert im.size==(3200,1800)
  im.verify()
html="""<!doctype html><meta charset="utf-8"><title>Adex | Design review</title>
<style>body{margin:3vw;background:#eff5f3;font:16px system-ui;color:#153430}section{display:flex;gap:1vw}figure{margin:0;width:46vw}img{width:100%;border:1px solid #ccdcd8}figcaption{margin:8px 0;color:#006954;font-weight:bold}h2{margin-top:40px;font-size:19px}</style>
<h1>India TV Adex · Design review</h1><p>Original design and current dashboard at 1600 × 900, captured at 2×. Click any image for full resolution. Additional tables start at 23.</p>"""
for f in files:
 html+='<h2>'+escape(f.stem.replace('-',' '))+'</h2><section>'
 for label,path in [('Design',root/'Previews'/f.name),('Current dashboard',f)]:
  if path.exists():
   url=escape(path.relative_to(root).as_posix())
   html+=f'<figure><figcaption>{label}</figcaption><a href="{url}"><img loading="lazy" src="{url}"></a></figure>'
 html+='</section>'
 if (full/f.name).exists():html+=f'<a href="{(full/f.name).relative_to(root).as_posix()}">Full page</a>'
with ZipFile(root/(out.name+'-Review.zip'),'w') as z:
 z.writestr('Open design review.html',html)
 for f in files+sorted(full.glob('*.png'))+sorted((root/'Previews').glob('*.png')):
  z.write(f,f.relative_to(root))
print('Saved',root/(out.name+'-Review.zip'))

