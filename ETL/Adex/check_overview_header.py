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
  bar=p.locator('.yr-strip + .overview-insight:has(+ .monthly-heat + .ym + .fct-waterfall)')
  before=bar.inner_text()
  assert bar.locator('button.insight-growth').count()==1
  p.reload()
  p.wait_for_selector('#briefCards > *')
  assert p.locator('.buyer-flow').count(),(errors,p.locator('#briefCards').inner_text()[:300])
  assert bar.inner_text()!=before
  print(bar.inner_text())
 growth=bar.get_by_role('button',name='Next insight')
 current=bar.locator('.insight-copy [aria-hidden=false]')
 facts=bar.locator('.insight-copy span').all_text_contents()
 start=facts.index(current.text_content())
 height=bar.bounding_box()['height']
 growth.click()
 assert current.text_content()==facts[(start+1)%len(facts)]
 # Wait past the former ten-second rotation interval.
 p.wait_for_timeout(10500)
 assert current.text_content()==facts[(start+1)%len(facts)]
 p.keyboard.press('Enter')
 assert current.text_content()==facts[(start+2)%len(facts)]
 assert growth.evaluate('e=>e.getAnimations({subtree:true}).some(a=>a.animationName==="insight-rise" && a.playState==="running")')
 p.emulate_media(reduced_motion='reduce')
 for step in range(3,len(facts)+1):
  growth.click()
  assert current.text_content()==facts[(start+step)%len(facts)]
 p.emulate_media(reduced_motion='no-preference')
 assert bar.bounding_box()['height']==height
 assert growth.evaluate('e=>getComputedStyle(e).backgroundColor==="rgba(0, 0, 0, 0)"')
 for w in [1440,1150,900,390]:
  p.set_viewport_size({'width':w,'height':830})
  p.wait_for_selector('.yr-strip')
  assert p.locator('.yr-strip>div').count()==5
  assert p.locator('#briefScope .comparison-dates').text_content()=='Jan 2025 – Nov 2025 vs Jan 2026 – Nov 2026'
  assert p.locator('#briefScope > span').all_text_contents()==['5 reporting channels','Inhouse #N/A']
  assert not p.locator('.fct-compare,.hour-comparison:not(.yr-gap)').count()
  assert p.locator('.ym').count()==1
  assert p.locator('.ym-rank').evaluate_all("rows=>rows.every(row=>row.children.length===5)")
  assert p.locator('.ym-head > span').all_text_contents()==['Rank','FCT change (sec)','Change (pp)']
  assert p.locator('.monthly-heat').count()==1
  assert bar.bounding_box()['y'] < p.locator('.monthly-heat').bounding_box()['y'] < p.locator('.ym').bounding_box()['y']
  assert p.locator('.fct-waterfall + .buyer-card + .wf-comparison + .zone-summary + .yr-gap + .category-impact + .advertiser-impact + .brand-impact').count()==1
  assert not p.locator(".year-summary").count()
  if w>=1150:
   assert p.locator(".fct-waterfall").bounding_box()["y"]==p.locator(".buyer-card").bounding_box()["y"]
  for selector in ['.buyer-card','.zone-summary','.yr-gap']:
   card=p.locator(selector)
   assert card.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
   if w in [1440,390]:card.screenshot(path=f'instance/swap-{w}-{selector[1:]}.png')
  assert '18,21,534' in p.locator('.gap-hero').inner_text()
  assert '16,16,700' in p.locator('.gap-note').inner_text()
  for kind in ['category','advertiser','brand']:
   impact=p.locator('.'+kind+'-impact')
   boxes=impact.locator('.impact-grid>div')
   assert boxes.count()==4 and f'New {kind} gains' in boxes.nth(2).inner_text()
   assert all(box.locator('tbody tr').count()==5 for box in boxes.all())
   assert impact.locator('thead th:first-child').all_text_contents()==[kind.title()]*4
   assert impact.locator('td,th').evaluate_all('cells=>cells.every(c=>c.scrollWidth<=c.clientWidth+1)')
   assert (boxes.nth(0).bounding_box()['y']==boxes.nth(1).bounding_box()['y'])==(w>=1150)
   assert boxes.nth(2).bounding_box()['y']>boxes.nth(0).bounding_box()['y']
   assert boxes.nth(2).locator('tbody td:first-of-type').all_text_contents()==['-']*5
   for cells in impact.locator('tbody tr').evaluate_all('rows=>rows.map(r=>Array.from(r.cells,c=>c.innerText))'):
    assert '0' not in cells[1:3],cells
    prior,current=[0 if x=='-' else int(x.replace(',','')) for x in cells[1:3]]
    if prior==current:
     assert cells[3]=='-',cells
     continue
    diff,rate=cells[3].splitlines()
    assert diff.endswith(' sec') and (rate=='New' or rate.endswith('%')),cells
    assert int(diff.split()[0].replace(',',''))==current-prior,cells
    assert (rate=='New')==(prior==0 and current>0),cells
   assert impact.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
   if w in [1440,390]:impact.screenshot(path=f'instance/impact-{kind}-{w}.png')
  peers=p.locator('.wf-peer')
  assert peers.count()==4
  assert p.locator('.wf-peer-title .wf-rank').all_text_contents()==['#1','#2','#3','#4']
  if w==1440:
   assert peers.nth(0).bounding_box()['y']==peers.nth(1).bounding_box()['y']
   p.locator('.ym').evaluate('e=>e.scrollIntoView({block:"center",behavior:"instant"})')
   p.locator('.ym-side.selected .channel-name').first.hover()
   assert p.locator('.ym-side.traced .channel-name').all_text_contents()==['India TV','India TV']
   assert p.locator('.ym-track.traced svg').count()==1
   assert p.locator('.ym-track b.traced').all_text_contents()==['3','5']
   p.mouse.move(10,10)
   assert not p.locator('.ym .traced').count()
  for peer in peers.all():
   peer.scroll_into_view_if_needed()
   assert peer.locator('.wf-peer-title,.wf-plot,.wf-col b,.wf-summary').evaluate_all(
    'els=>els.every(e=>e.scrollWidth<=e.clientWidth+1)')
   vals=[int(x.replace(',','').replace(chr(8722),'-')) for x in peer.locator('.wf-col b').evaluate_all("els=>els.map(e=>e.firstChild.textContent)")]
   assert sum(vals[:-1])==vals[-1]
  p.locator('.wf-comparison').evaluate('e=>e.scrollIntoView({block:"start"})')
  p.locator('.wf-comparison').screenshot(path=f'instance/peer-{w}.png')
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
 p.set_viewport_size(dict(width=1440,height=900))
 lists=p.locator('.impact-scroll')
 assert lists.count()==12
 lists.first.hover()
 heights=lists.evaluate_all('es=>es.map(e=>e.clientHeight)')
 p.mouse.wheel(0,120)
 lists.first.locator('tbody tr').nth(14).wait_for(state='attached')
 assert lists.evaluate_all('es=>es.map(e=>e.querySelectorAll("tbody tr").length)')==[15]+[5]*11
 for count in [15,25,50,100]:
  lists.evaluate_all('(es,n)=>es.forEach(e=>{if(e.querySelectorAll("tbody tr").length<n)e.scrollTop=e.scrollHeight})',count)
  p.wait_for_function(r'''n=>[...document.querySelectorAll(".impact-scroll")].every(e=>
   e.querySelectorAll("tbody tr").length===Math.min(n,Number(e.ariaLabel.match(/(\d+) rows$/)[1])))''',arg=count,timeout=3000)
  assert lists.evaluate_all('es=>es.map(e=>e.clientHeight)')==heights
  for heading,total,values,offset in lists.evaluate_all('''es=>es.map(e=>{
   const box=e.parentElement;
   const values=[...e.querySelectorAll("tbody tr")].map(r=>[r.cells[1].textContent,r.cells[2].textContent]);
   return [box.querySelector("b").textContent,box.querySelector("strong").textContent,values,
     e.querySelector("thead").getBoundingClientRect().top-e.getBoundingClientRect().top]
  })'''):
   assert heading.startswith(f'Top {len(values)} · ') and abs(offset)<1,heading
   amounts=[]
   for pair in values:
    prior,current=[0 if x=='-' else int(x.replace(',','')) for x in pair]
    amounts.append(current if 'Current FCT' in heading else current-prior)
   assert amounts==sorted(amounts,key=abs,reverse=True),heading
   assert sum(amounts)==int(total.split()[0].replace(',','')),heading
 p.evaluate("active.set('channel','Aaj Tak');refreshView()")
 p.wait_for_selector('.overview-insight + .ym + .fct-waterfall')
 assert not p.locator('.monthly-heat').count()
 assert p.locator('.buyer-impact,.wf-comparison').count()==0
 assert not errors,errors
 b.close()
 server.shutdown()
