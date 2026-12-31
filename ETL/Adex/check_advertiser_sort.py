"""Local Chrome regression for Channel Summary sorting and CSV order."""
import csv
import threading
from unittest import TestCase, main

import duckdb
from playwright.sync_api import sync_playwright
from werkzeug.serving import make_server

import check_admin_control


class AdvertiserSortTests(TestCase):
    def test_summary_headers_and_export(self):
        fixture = check_admin_control.AdminChecks()
        self.addCleanup(fixture.doCleanups)
        fixture.setUp()
        fixture.enabled.write_text('["overview","activity"]')
        # Each channel has n retained, n added and n lapsed buyers. Sorting any
        # numeric column must change the order in at least one direction.
        with duckdb.connect() as db:
            db.sql("""
                SELECT channel, yr || '-01-01' AS air_date, yr || 'W01' AS year_week,
                       make_date(yr,1,1) AS report_month, 100 AS airtime,
                       channel || '-' || buyer AS advertiser,
                       'North' AS zone, 'Test' AS category, 'Sample' AS brand,
                       'Direct' AS master_agency, 'Sister' AS sister_agency,
                       '#N/A' AS inhouse, '-' AS promo_category, '-' AS promo_network
                FROM (VALUES ('India TV',2), ('Aaj Tak',3), ('ABP News',1)) c(channel,n)
                CROSS JOIN (VALUES (2025), (2026)) y(yr)
                CROSS JOIN range(9) b(buyer)
                WHERE buyer >= (yr-2025)*n AND buyer < (yr-2023)*n
            """).write_parquet(str(fixture.path / "adex.parquet"))
        server = make_server("127.0.0.1", 0, fixture.app, threaded=True)
        self.addCleanup(server.server_close)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        base = f"http://127.0.0.1:{server.server_port}/Adex/"
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel="chrome", headless=True)
            page = browser.new_page()
            page.set_default_timeout(8000)
            page.context.add_cookies([{"name": c.key, "value": c.value, "url": base}
                                      for c in fixture.admin._cookies.values()])
            page.goto(base + "#activity/summary")
            grid = page.locator(".advertiser-counts table")
            grid.wait_for()
            expected = {"India TV": 2, "Aaj Tak": 3, "ABP News": 1}
            for col in range(6):
                header = grid.locator("thead th").nth(col)
                directions = set()
                for _ in range(2):
                    header.locator("button").click()
                    direction = header.get_attribute("aria-sort")
                    directions.add(direction)
                    rows = grid.locator("tbody tr").evaluate_all(
                        "rows=>rows.map(r=>Array.from(r.cells,c=>c.textContent))")
                    self.assertCountEqual([r[0] for r in rows], expected.keys())
                    for name, *cells in rows:
                        n = expected[name]
                        self.assertEqual(list(map(int, cells)), [2*n, n, n, n, 3*n])
                    values = [int(r[col]) if col else r[0].casefold() for r in rows]
                    self.assertEqual(values, sorted(values, reverse=direction == "descending"))
                    page.locator("#briefDownload").evaluate("button=>button.click()")
                    with page.expect_download() as download:
                        page.locator("#csvDownloadDialog button[value=yes]").click()
                    with open(download.value.path(), encoding="utf-8-sig", newline="") as file:
                        _, *data, total = csv.reader(file)
                    self.assertEqual(data, rows)
                    self.assertEqual(list(map(int, total[1:])), [12, 6, 6, 6, 18])
                self.assertEqual(directions, {"ascending", "descending"})
            browser.close()


if __name__ == "__main__":
    main()
