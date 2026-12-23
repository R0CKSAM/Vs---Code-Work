"""Exercise real workspace modules with large local data and controlled failures."""
import argparse
import asyncio
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import statistics
import threading
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        path = self.path.split('?', 1)[0]
        if path == '/workspace.html':
            body = (ROOT / 'workspace.html').read_text(encoding='utf-8')
            body = body.replace('<head>', '<head><script src="tests/settings-mock.js"></script>', 1)
            self.send_body(body, 'text/html')
        elif path == '/report-db.mjs':
            self.send_body('export const allReportRows=async()=>{window.UI_TEST.databaseReads=(window.UI_TEST.databaseReads||0)+1;if(UI_TEST.delayNextRead){UI_TEST.delayNextRead=false;await new Promise(resolve=>UI_TEST.releaseRead=resolve);}return {...window.UI_TEST.rows};};', 'text/javascript')
        else:
            super().do_GET()

    def send_body(self, body, content_type):
        content = body.encode('utf-8')
        self.send_response(200)
        self.send_header('Content-Type', content_type + '; charset=utf-8')
        self.send_header('Content-Length', str(len(content)))
        self.end_headers()
        self.wfile.write(content)


async def run(url, args):
    failures, timings = [], []
    checks = 0

    async def check(expression, message):
        nonlocal checks
        checks += 1
        if not await page.evaluate(expression):
            failures.append(message)

    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(executable_path=args.chrome, headless=True)
        page = await browser.new_page(viewport={'width': args.width, 'height': args.height}, accept_downloads=True)
        errors = []
        page.on('pageerror', lambda error: errors.append(error.stack or str(error)))
        await page.goto(url)
        await page.wait_for_function("window.SmartExportBridge?.ready && document.querySelector('.gx-metric') && document.querySelector('#settingsConnection').textContent==='Grafana tab detected'")
        await page.evaluate("document.querySelector('.ps-navigation [data-screen=results]').click()")
        await page.evaluate("""() => {const input=document.getElementById('filterText');input.value='no-such-location';input.dispatchEvent(new Event('input',{bubbles:true}));}""")
        await check("document.getElementById('rowCount').textContent==='0'", 'Export filter must refresh row totals')
        await check("document.getElementById('downloadXlsx').disabled && document.getElementById('gxDownload').disabled", 'Export filter with no matches must disable downloads')
        await page.evaluate("""() => {const input=document.getElementById('filterText');input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));}""")
        await check("!document.getElementById('gxDownload').disabled", 'Clearing export filter must restore download readiness')

        # Large saved GEO dataset, loaded through the normal completion event.
        await page.evaluate("""() => {UI_TEST.config.enabled=false;UI_TEST.rows.geo=Array.from({length:120000},(_,i)=>({date:'2026-10-20',country:'IN',state:'Delhi',city:'City '+i,playtime_minutes:i/10}));for(const listener of UI_TEST.listeners)listener({smartExportActivity:{newValue:{kind:'success',message:'Fixture ready'}}},'local');}""")
        await page.wait_for_function("document.getElementById('rowCount').textContent.replaceAll(',','')==='120000'")
        for _ in range(7):
            timings.append(await page.evaluate("""() => {const started=performance.now();const dates=SmartExportBridge.getDates();SmartExportBridge.setDates(dates);return performance.now()-started;}"""))
        await check("document.querySelector('#previewTable tbody').children.length===4", 'Large datasets must keep preview bounded to four rows')
        await check("document.documentElement.scrollWidth<=innerWidth+1", 'Large dataset must not cause horizontal viewport overflow')
        reads = await page.evaluate('UI_TEST.databaseReads')
        await page.evaluate("""() => {for(const listener of UI_TEST.listeners)listener({smartExportConfig:{newValue:{...UI_TEST.config}}},'local');}""")
        await page.wait_for_timeout(250)
        await check(f'UI_TEST.databaseReads==={reads}', 'Unchanged configuration must not reread the saved master')
        await page.evaluate("""() => {const field=document.getElementById('filterField'),text=document.getElementById('filterText');field.value='city';field.dispatchEvent(new Event('change',{bubbles:true}));text.value='City 119999';text.dispatchEvent(new Event('input',{bubbles:true}));}""")
        await check("document.getElementById('rowCount').textContent==='1'&&!document.getElementById('gxDownload').disabled", 'Changing a large-data filter must invalidate the cached result')
        await page.evaluate("""() => {const input=document.getElementById('filterText');input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));}""")
        await check("document.getElementById('rowCount').textContent.replaceAll(',','')==='120000'", 'Clearing a large-data filter must restore all rows')

        # A lightweight focus refresh must not cancel a pending master reload.
        await page.evaluate("""() => {UI_TEST.rows.geo=UI_TEST.rows.geo.slice(0,2);UI_TEST.delayNextRead=true;for(const listener of UI_TEST.listeners)listener({smartExportActivity:{newValue:{kind:'success',message:'New data available'}}},'local');}""")
        await page.wait_for_function('!!UI_TEST.releaseRead')
        await page.evaluate("window.dispatchEvent(new Event('focus'))")
        await page.wait_for_timeout(200)
        await check("document.getElementById('rowCount').textContent==='2'", 'Concurrent metadata refresh must retain the pending master invalidation')
        await page.evaluate('UI_TEST.releaseRead()')
        await page.wait_for_timeout(100)
        await check("document.getElementById('rowCount').textContent==='2'", 'An older delayed read must not overwrite the newer state')

        # An interrupted worker can leave a progress notification without completion.
        await page.evaluate("""() => {for(const listener of UI_TEST.listeners)listener({smartExportActivity:{newValue:{kind:'info',message:'Reading fixture'}}},'local');window.dispatchEvent(new Event('focus'));}""")
        await page.wait_for_timeout(300)
        await check('!SmartExportBridge.isBusy()', 'Returning to the workspace must recover a stale remote busy state')
        await page.evaluate("""() => {for(const listener of UI_TEST.listeners)listener({smartExportActivity:{newValue:{kind:'info',message:'Worker interrupted'}}},'local');}""")
        await page.wait_for_timeout(3300)
        await check('!SmartExportBridge.isBusy()', 'An idle workspace must recover a stale remote lock automatically')
        # Always restore the fixture even if the recovery assertion failed.
        await page.evaluate("""() => {for(const listener of UI_TEST.listeners)listener({smartExportActivity:{newValue:{kind:'success',message:'Ready'}}},'local');}""")
        await page.wait_for_timeout(200)
        await page.evaluate("""() => {UI_TEST.originalSend=chrome.runtime.sendMessage;chrome.runtime.sendMessage=(request,reply)=>{if(request.type==='SYNC_PICKED'){UI_TEST.releaseSync=()=>UI_TEST.originalSend(request,reply);return;}UI_TEST.originalSend(request,reply);};document.querySelector('.ps-navigation [data-screen=build]').click();document.querySelector('[data-range=yesterday]').click();document.getElementById('gxFetch').click();}""")
        await page.wait_for_function('!!UI_TEST.releaseSync')
        await check("document.getElementById('gxFrom').disabled&&document.getElementById('gxTo').disabled", 'Fetch must lock its date range')
        await check("document.getElementById('gxConnection').disabled", 'Fetch must lock reconnect to prevent a conflicting source change')
        await check("document.getElementById('gxDownload').disabled", 'Fetch must lock export')
        await page.evaluate('() => {UI_TEST.releaseSync();chrome.runtime.sendMessage=UI_TEST.originalSend;}')
        await page.wait_for_function("!SmartExportBridge.isBusy()&&document.body.dataset.screen==='results'")
        await check("!document.getElementById('gxConnection').disabled", 'Successful fetch must unlock reconnect')

        await page.evaluate("""() => {UI_TEST.failSync=true;UI_TEST.beforeFailure=JSON.stringify(UI_TEST.rows);}""")
        success = await page.evaluate('SmartExportBridge.fetch()')
        checks += 1
        if success:
            failures.append('A timed-out fetch must report failure')
        await check('JSON.stringify(UI_TEST.rows)===UI_TEST.beforeFailure', 'Failed query must retain previous rows')
        await check("!SmartExportBridge.isBusy()&&document.getElementById('feedback').getAttribute('role')==='alert'", 'Timeout must unlock controls and announce the error')
        await page.evaluate('UI_TEST.failSync=false')
        await check('SmartExportBridge.fetch()', 'Fetch must succeed after a timeout without reloading')

        # A quota error while selecting must not overwrite the previous choice.
        await page.evaluate("""() => {UI_TEST.beforeChoice=JSON.stringify(SmartExportBridge.getSelection());UI_TEST.failStorage=true;}""")
        await page.evaluate("SmartExportBridge.setSelection({channel:['unique_ips']})")
        await check('JSON.stringify(SmartExportBridge.getSelection())===UI_TEST.beforeChoice', 'Storage failure must roll back the selected reports')
        await check("document.getElementById('feedback').textContent.includes('storage failure')", 'Storage failure must have visible feedback')
        await check('!UI_TEST.errors.length', 'Workspace must not produce unhandled browser errors')
        await check("""(() => {const brand=document.querySelector('.gx-brand strong').getBoundingClientRect(),actions=document.querySelector('.gx-top-actions').getBoundingClientRect();return brand.right<=actions.left||brand.bottom<=actions.top||brand.top>=actions.bottom;})()""", 'Header actions must not overlap the brand at narrow widths')
        for selector in ['#previewName', '#previewMeta', '.gx-results-actions label', '#view-results .summary-stats small']:
            contrast = await page.evaluate("""selector => {
                const element=document.querySelector(selector),rgb=text=>(text.match(/[\\d.]+/g)||[]).slice(0,3).map(Number);
                let parent=element,bg;
                while(parent){const color=getComputedStyle(parent).backgroundColor;if(color!=='rgba(0, 0, 0, 0)'&&color!=='transparent'){bg=rgb(color);break;}parent=parent.parentElement;}
                const luminance=values=>values.map(v=>{v/=255;return v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4;}).reduce((sum,v,i)=>sum+v*[0.2126,0.7152,0.0722][i],0);
                const a=luminance(rgb(getComputedStyle(element).color)),b=luminance(bg);
                return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
            }""", selector)
            checks += 1
            if contrast < 4.5:
                failures.append(f'{selector} text contrast below 4.5:1: {contrast:.2f}')
        checks += 1
        if errors:
            failures.extend(errors)
        checks += 1
        if max(timings) > 5000:
            failures.append('Updating large-data controls exceeded five seconds')
        if args.screenshot:
            await page.screenshot(path=args.screenshot)
        await browser.close()
    result = {'status': 'FAIL' if failures else 'PASS', 'checks': checks, 'width': args.width, 'height': args.height, 'rows': 120000, 'repeated_update_median_ms': round(statistics.median(timings), 3), 'repeated_update_max_ms': round(max(timings), 3), 'failures': failures}
    if args.output:
        Path(args.output).write_text(json.dumps(result, indent=2), encoding='utf-8')
    print(json.dumps(result))
    return bool(failures)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--chrome', default=r'C:\Program Files\Google\Chrome\Application\chrome.exe')
    parser.add_argument('--output')
    parser.add_argument('--screenshot')
    parser.add_argument('--width', type=int, default=1366)
    parser.add_argument('--height', type=int, default=900)
    args = parser.parse_args()
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        raise SystemExit(asyncio.run(run(f'http://127.0.0.1:{server.server_port}/workspace.html', args)))
    finally:
        server.shutdown()
        server.server_close()


if __name__ == '__main__':
    main()
