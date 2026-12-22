"""Check the published file through Chrome against independent SQL counts."""
from pathlib import Path
import sys
import duckdb
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[2]
path=Path(sys.argv[1]).resolve()
source_file=Path(sys.argv[2]) if len(sys.argv)>2 else root/'output/watch_hours/daily_tables/channel_ip_all_requests_daily.parquet'
db=duckdb.connect(config={'threads':2,'memory_limit':'1500MB'})
db.read_parquet(str(source_file)).create_view('members')
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True)
    page=browser.new_page()
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(path.as_uri(),wait_until='load',timeout=240000)
    page.set_default_timeout(60000)
    def check():
        scope=page.evaluate('''()=>[state.source,state.start,state.end,selectedFilterValues(state.platform),selectedFilterValues(state.channel)]''')
        source,start,end,platforms,channels=scope
        query="select count(distinct nullif(trim(cliIP),'')) from members where source=? and log_date between ? and ?"
        args=[source,start,end]
        for col,values in [('platform_name',platforms),('channel_name',channels)]:
            if values:
                query+=f" and {col} in (select unnest(?))"
                args.append(values)
        expected=db.execute(query,args).fetchone()[0]
        actual=page.locator('#allRequestIpCard .kpi span').inner_text()
        print(scope,actual,expected,flush=True)
        assert int(actual.replace(',',''))==expected
    page.select_option('#sourceSelect','fast')
    page.evaluate("setPreset('yesterday')")
    check()
    page.click('#platformToggle')
    options=page.locator('#platformMenu input[data-value]')
    options.first.check()
    check()
    options.nth(1).check()
    check()
    page.click('#channelToggle')
    page.locator('#channelMenu input[data-value]').first.check()
    check()
    page.evaluate("setPreset(3)")
    check()
    page.evaluate("setChannelValues([]);setPlatformValues([])")
    check()
    page.select_option('#sourceSelect','stream')
    check()
    page.click('#channelToggle')
    page.locator('#channelMenu input[data-value]').first.check()
    check()
    page.select_option('#sourceSelect','fast')
    page.evaluate("setPreset(30)")
    check()
    page.evaluate("state.start='2026-11-11';state.end=D.meta.max_date;state.preset='custom';syncFilters();renderAll()")
    check()
    if len(sys.argv)==2:
        page.click('#platformToggle')
        options.first.check()
        check()
        page.evaluate("setPlatformValues([])")
        check()
    assert not errors,errors
    print("All browser comparisons passed",flush=True)
    page.close()
    browser.close()
db.close()
