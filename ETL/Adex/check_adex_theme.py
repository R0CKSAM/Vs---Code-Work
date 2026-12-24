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
 p.set_default_timeout(10000)
 errors=[]
 p.on('pageerror',lambda e:errors.append(str(e)))
 p.goto(f'http://127.0.0.1:{server.server_port}/login?v=2')
 p.fill('[name=email]','test@example.com')
 p.fill('[name=password]',password)
 p.press('[name=password]','Enter')
 p.wait_for_selector('.zone-tiles button')
 p.wait_for_selector('.buyer-flow')
 import base64
 for w in [1440,390]:
  p.set_viewport_size({'width':w,'height':820})
  for name in ['overview','zones','activity','opportunities','sales-analysis','sales-growth','data-tables','v4']:
   p.locator('.workspace-nav [data-view="'+name+'"]').click()
   if name=='data-tables':
    p.wait_for_selector('#reportLibrary')
   else:
    p.wait_for_selector('#briefCards[data-page="'+name+'"] > :not(p)',timeout=30000)
   assert p.evaluate("getComputedStyle(document.querySelector('main')).backgroundImage.includes('gradient')")
   print(w,name,flush=True)
   if w==1440:p.screenshot(path='instance/theme-'+name+'.png')
  for v in ['V1','V2','V3']:
   p.get_by_role('button',name='Data tables '+v,exact=True).first.click()
   if v=='V2':p.click('#reportLibrary [data-table-key=overview]')
   p.wait_for_selector('#reportDownload:enabled',state='attached',timeout=20000)
   p.screenshot(path='instance/theme-'+v+'-'+str(w)+'.png')
 assert not errors,errors
 b.close()
 server.shutdown()
