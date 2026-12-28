"""Check cross-view filters, comparison boundaries and CSVs using the local snapshot."""
import csv
import logging
import secrets
import threading
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlencode

import duckdb
from playwright.sync_api import sync_playwright
from werkzeug.serving import make_server

import app


def verify(p, url):
    errors = []
    p.on("pageerror", lambda exc: errors.append(str(exc)))
    p.on("response", lambda r: errors.append((r.status, r.url)) if r.status >= 400 else None)
    p.set_default_timeout(15000)
    p.goto(url)
    p.wait_for_selector(".yr-strip")
    cards = p.locator("#briefCards")

    def filters(**values):
        p.evaluate("""async s=>{
            active=new URLSearchParams(s);
            draft=new URLSearchParams(active);
            updateDraft();
            await refreshView();
        }""", urlencode(values, doseq=True))

    def visit(view):
        p.locator(f'.workspace-nav [data-view="{view}"]').click()
        p.wait_for_selector(f'#briefCards[data-page="{view}"] > *')

    def download(label="CSV"):
        p.get_by_role("button", name=label, exact=False).filter(has_text=label).first.click()
        with p.expect_download() as dl:
            p.click("#csvDownloadForm [value=yes]")
        with dl.value.path().open(encoding="utf-8-sig", newline="") as stream:
            return list(csv.reader(stream))

    # Derive the expected channel seconds from the snapshot, independently of the dashboard API.
    selected = p.evaluate('active.getAll("channel")')
    with duckdb.connect(config={"threads": 2}) as db:
        rows = db.execute("""
            SELECT channel, sum(airtime) FILTER (WHERE year(report_month)=2025),
                   sum(airtime) FILTER (WHERE year(report_month)=2026)
            FROM read_parquet(?) WHERE channel IN (SELECT unnest(?)) AND inhouse='#N/A'
            AND year(report_month) IN (2025,2026) AND month(report_month)<=11 GROUP BY channel
        """, [str(app.SNAPSHOT), selected]).fetchall()
    expected = {name: (prev, now) for name, prev, now in rows}
    assert len(expected) == len(selected) == 5
    assert {r[0]: (int(r[3]), int(r[4])) for r in download()[1:]} == expected
    visit("zones")
    totals = download()[1:]
    assert {r[1]: (int(r[3]), int(r[2])) for r in totals if r[0]=="Total" and r[1]!="Total"} == expected
    for name, (prev, now) in expected.items():
        details = [r for r in totals if r[1]==name and r[0]!="Total"]
        assert (sum(int(r[3]) for r in details), sum(int(r[2]) for r in details)) == (prev, now)
    visit("sales-growth")
    growth = download()
    assert growth[0][0] == "Channel" and len(growth) == 6
    for name, before, after, change, rate, share in growth[1:]:
        prev, now = expected[name]
        assert (int(before), int(after), int(change)) == (prev, now, now-prev)
        assert rate == f"{(now-prev)/prev:.2%}"
        assert share == f"{now/sum(pair[1] for pair in expected.values()):.2%}"
    assert download("Export scenario")[0][0] == "Seconds per advertiser"
    p.locator(".brief-assumptions input").fill("")
    assert download() == growth
    visit("overview")
    india = {"channel": "India TV", "inhouse": "#N/A"}
    filters(**india, **{"from": "2024-01", "to": "2024-02"})
    assert p.locator(".yr-strip strong").nth(3).inner_text() == "155"
    assert p.locator(".buyer-totals b").last.inner_text() == "155"
    assert not p.locator(".buyer-flow").count()
    filters(**india, advertiser="RUCHI SOYA INDUSTRIES", **{"from": "2026-01", "to": "2026-11"})
    assert "-100%" in p.locator(".yr-strip").inner_text()
    assert p.locator(".buyer-flow .lapsed").inner_text() == "1 lapsed"
    visit("zones")
    assert download()[-1][:5] == ["Total","Total","0","228450","-100.00%"]
    visit("activity")
    assert p.locator(".advertiser-counts tbody tr").first.locator("td").all_text_contents()[1:] == ["1","-","-","1","-"]
    visit("sales-analysis")
    assert download()[1][:6] == ["India TV","1","0","0","0","1"]
    visit("sales-growth")
    assert download()[1][:5] == ["India TV","228450","0","-228450","-100.00%"]
    visit("overview")
    filters(**india, advertiser="__NO_SUCH_ADVERTISER__")
    assert "No matching activity" in cards.inner_text()
    filters(channel="Aaj Tak", **{"from": "2025-01", "to": "2025-11"})
    assert "Aaj Tak FCT" in p.locator(".yr-strip").inner_text()
    assert not p.locator(".buyer-impact").count()
    # Exercise real user interactions, including returning before a previous request finishes.
    p.get_by_role("button", name="Filters", exact=True).click()
    p.locator('.filter-controls [data-field="zone"]').click()
    p.locator("#options").get_by_text("North", exact=True).click()
    p.click("#closeFilters")
    p.click("#applyFilters")
    p.wait_for_selector(".zone-tiles button.zone-line:only-of-type")
    for view in ("activity", "zones", "overview"):
        p.locator(f'.workspace-nav [data-view="{view}"]').click()
    p.wait_for_selector(".yr-strip")
    p.reload()
    p.wait_for_selector(".yr-strip")
    assert p.evaluate('active.getAll("zone")') == ["North"]
    assert p.locator(".zone-tiles button.zone-line").count() == 1
    p.click(".zone-reset")
    p.wait_for_selector(".zone-tiles button.zone-line + button.zone-line")
    assert p.evaluate('active.getAll("channel")') == ["Aaj Tak"]
    # Use one month across all channels to exercise both axes of the virtualized table.
    filters(inhouse="#N/A", **{"from": "2026-11", "to": "2026-11"})
    visit("activity")
    matrix = p.locator(".advertiser-results .wide-buyers")
    matrix.wait_for()
    assert matrix.locator("thead th").count() > 100
    for width in (1366, 390):
        p.set_viewport_size({"width": width, "height": 800})
        matrix.evaluate("e=>e.parentElement.scrollTo(e.scrollWidth,e.scrollHeight)")
        p.wait_for_function("""()=>{
            const t=document.querySelector('.wide-buyers');
            return t.tBodies[0].lastElementChild.getAttribute('aria-rowindex')===t.getAttribute('aria-rowcount') &&
                   t.tBodies[0].lastElementChild.cells[1].colSpan>1;
        }""", timeout=4000)
        assert matrix.evaluate("""t=>{
            const r=t.tBodies[0].lastElementChild;
            return Math.abs(r.getBoundingClientRect().bottom-t.parentElement.getBoundingClientRect().bottom)<24 &&
                   [...r.cells].reduce((n,c)=>n+c.colSpan,0)===t.rows[0].cells.length;
        }""")
        assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
        matrix.evaluate("e=>e.parentElement.scrollTo(0,0)")
    visit("zones")
    grid = p.locator(".brief-zone-matrix .brief-table")
    grid.evaluate("e=>e.scrollLeft=e.scrollWidth")
    assert grid.evaluate("""e=>e.scrollLeft>0 && Math.abs(e.getBoundingClientRect().left-
        e.querySelector('tbody th').getBoundingClientRect().left)<3""")
    p.set_viewport_size({"width": 1366, "height": 768})
    visit("overview")
    p.add_init_script("""Object.defineProperty(window, 'sessionStorage', {
        get(){throw new DOMException('storage unavailable', 'SecurityError')}
    })""")
    p.reload()
    p.wait_for_selector(".yr-strip", timeout=5000)
    assert not errors, errors


if __name__ == "__main__":
    logging.getLogger("werkzeug").disabled = True
    with TemporaryDirectory() as temp, sync_playwright() as pw:
        dashboard = app.create_app(directory=temp)
        auth_db, _ = app.auth.initialize(Path(temp))
        password = secrets.token_hex()
        with closing(app.auth.connect(auth_db)) as con, con:
            con.execute("INSERT INTO users VALUES (?, ?, 'viewer')",
                        ("check@example.com", app.generate_password_hash(password)))
        server = make_server("127.0.0.1", 0, dashboard, threaded=True)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(channel="chrome", headless=True)
        try:
            page = browser.new_page(viewport={"width": 1366, "height": 768})
            base = f"http://127.0.0.1:{server.server_port}/"
            page.goto(base+"login?v=2")
            page.fill("[name=email]", "check@example.com")
            page.fill("[name=password]", password)
            page.press("[name=password]", "Enter")
            page.wait_for_selector(".yr-strip")
            verify(page, base)
        finally:
            browser.close()
            server.shutdown()
