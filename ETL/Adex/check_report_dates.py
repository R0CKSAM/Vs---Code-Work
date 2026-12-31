"""Exercise comparison windows using generated data, including a cross-month week."""
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, main

import duckdb
from werkzeug.security import generate_password_hash

from local_preview import ROOT, auth, mounted, preview_app
from report_dates import Window, span, build_calendar, calendar_for


class CoverageTests(TestCase):
    def test_daily_coverage_obeys_visibility_and_merges_at_request_time(self):
        with TemporaryDirectory(dir=ROOT / "instance") as folder:
            path = str(Path(folder) / "coverage.parquet")
            with duckdb.connect() as db:
                db.sql("""
                    SELECT * FROM (VALUES
                        ('2025-01-01','2025W01','A','old'),
                        ('2026-01-01','2026W01',' A ','ok'),
                        ('2026-01-01','','B','ok'),
                        ('2026-01-01','2026W01','B','ok'),
                        ('2026-01-02','2026W01','B','ok'),
                        ('2026-01-03','2026W01','C','hidden')
                    ) AS t(air_date, year_week, channel, adex_batch)
                """).write_parquet(path)
            days, weeks, channels = calendar_for(path, 1)
            window = Window("2026-01-01", "2026-01-02", days, weeks)
            points, counts = window.coverage(channels, {"B": "A"}, "A")
            self.assertEqual(counts, {"A": [2, 1]})
            self.assertEqual(points, {(0, 0): 1, (0, 1): 1, (1, 0): 1})
            first = date(2026, 1, 1)
            self.assertEqual(calendar_for(path, 1, scope=("A",))[2][first], {"A"})
            self.assertEqual(calendar_for(path, 1, scope=())[2], {})
            self.assertNotIn(date(2026, 1, 3), calendar_for(path, 1, batches=("hidden",))[2])
            self.assertNotIn(date(2026, 1, 2), calendar_for(path, 1, hidden=("2026-01-02",))[2])
            self.assertEqual(max(calendar_for(path, 1, cutoff="2026-01-01")[2]), first)
            self.assertEqual(window.coverage(channels, {}, "A")[1], {"A": [1, 1], "B": [2, 0]})


class DateTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = TemporaryDirectory(dir=ROOT / "instance")
        path = Path(cls.folder.name)
        with duckdb.connect() as db:
            db.execute("CREATE TABLE spots(air_date VARCHAR,year_week VARCHAR,airtime DOUBLE)")
            rows = []
            for year, through, saturday in [(2025, 8, 1), (2026, 6, 31)]:
                first = date(year, 2 if year == 2025 else 1, saturday)
                for day in span(date(year, 1, 1), date(year, 2, through)):
                    week = 5 + (day-first).days//7
                    rows.append((day.isoformat(), f"{year}W{week:2}", day.day * (2 if year == 2026 else 1)))
            db.executemany("INSERT INTO spots VALUES (?,?,?)", rows)
            db.sql("""
                SELECT *, date_trunc('month',air_date::DATE)::DATE AS report_month, 'India TV' AS channel,
                    'North' AS zone, 'Sample' AS advertiser, 'Test' AS category, 'Brand' AS brand,
                    'Agency' AS master_agency, 'Sister' AS sister_agency, '#N/A' AS inhouse,
                    '-' AS promo_category, '-' AS promo_network
                FROM spots
            """).write_parquet(str(path/"adex.parquet"))
        app = preview_app(path)
        enabled = path / "test-sections.json"
        enabled.write_text('["overview","zones","activity","opportunities","sales-analysis","sales-growth","reports"]')
        app.config["PREVIEW_SECTIONS"] = enabled
        app.testing = True
        app.wsgi_app = mounted(app.wsgi_app)
        with auth.connect(path/"accounts.sqlite3") as db:
            db.execute("INSERT INTO users VALUES (?,?,'admin')", ("example@example.com",generate_password_hash("sample")))
        db.close()
        cls.client = app.test_client()
        cls.client.get("/Adex/login")
        with cls.client.session_transaction(path="/Adex/login") as s:
            csrf = s["csrf"]
        cls.client.post("/Adex/login",data=dict(email="example@example.com",password="sample",csrf=csrf))

    @classmethod
    def tearDownClass(cls):
        cls.folder.cleanup()

    def query(self, start, end=None, route="briefing", side=None):
        params = {"from":start, "to":end or start, "channel":"India TV"}
        if side:
            params["comparison_side"] = side
        response = self.client.get("/Adex/api/"+route,query_string=params)
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True)[:240])
        return response.get_json()

    def compare(self, start, end, current, prior):
        result = self.query(start,end)
        self.assertTrue(result["comparable"])
        self.assertEqual(result["channels"],[["India TV",current,prior]])
        for side, amount in [("current", current), ("prior", prior)]:
            self.assertEqual(sum(p[side] for p in result["points"]), amount)
            self.assertEqual(self.query(start,end,"report",side)["market_seconds"],amount)
            self.assertEqual(self.query(start,end,"zone-channels",side)["zones"][0]["cells"][0]["seconds"],amount)
        return result

    def test_year_tables_and_drilldowns_count_each_date_once(self):
        for dates, expected in [
            ({}, [517, 1034]),
            ({"from": "2025-01", "to": "2026-02"}, [517, 1034]),
            ({"from": "2026-01", "to": "2026-02"}, [517, 1034]),
            ({"from": "2026W05", "to": "2026W05"}, [28, 104]),
            ({"from": "2026-01-31", "to": "2026-02-02"}, [34, 68]),
        ]:
            with self.subTest(dates=dates):
                def report(route, **options):
                    params = {"channel": "India TV", **dates, **options}
                    response = self.client.get("/Adex/api/" + route, query_string=params)
                    self.assertEqual(response.status_code, 200, response.get_data(as_text=True)[:180])
                    return response.json
                for basis in ("channel", "advertiser"):
                    years = report("yearly-overview", by=basis)["years"]
                    self.assertEqual([row["market_seconds"] for row in years], expected)
                zones = report("zone-channels", years=1)["years"]
                self.assertEqual([row["zones"][0]["cells"][0]["seconds"] for row in zones], expected)
                for year, seconds in zip((2025, 2026), expected):
                    clients = report("channel-clients", report_year=year)
                    self.assertEqual(clients["clients"][0]["total"], seconds)
                    channels = report("advertiser-channels", report_year=year, client="sample")
                    self.assertEqual(channels["channels"][0]["seconds"], seconds)
                    region = report("zone-advertisers", report_year=year, region="North")
                    self.assertEqual(region["advertisers"][0]["seconds"], seconds)

    def test_visible_calendar_and_filtered_months(self):
        endpoint = "/Adex/api/months"
        calendar = self.client.get(endpoint).get_json()
        self.assertEqual(calendar["months"], ["2025-01", "2025-02", "2026-01", "2026-02"])
        self.assertEqual(calendar["calendar"]["2026-01-31"], "2026W05")
        self.assertEqual(self.client.get(endpoint, query_string={"channel": "India TV"}).json, calendar)
        empty = self.client.get(endpoint, query_string={"channel": "Missing"}).json
        self.assertEqual(empty["months"], [])

    def test_overview_insights_follow_report_scope(self):
        params = {"from": "2026-01-31", "to": "2026-02-02", "channel": "India TV",
                  "impact": "1", "_section": "overview", "master_agency": "agency"}
        def impact(**filters):
            result = self.client.get("/Adex/api/briefing", query_string={**params, **filters})
            self.assertEqual(result.status_code, 200)
            return result.get_json()["impact"]
        summary = impact()
        self.assertEqual(summary["master_agency"], [["Agency", 68, 34]])
        self.assertEqual(summary["brand"], [["Brand", 68, 34]])
        self.assertEqual(impact(master_agency="Missing")["master_agency"], [])
        self.assertEqual(impact(impact="0"), {})
        denied = self.client.get("/Adex/api/briefing", query_string={**params, "_section": "zones"})
        self.assertEqual(denied.status_code, 403)

    def test_agency_comparisons(self):
        def request(field, **filters):
            params = {"from":"2026-01-31", "to":"2026-02-02", "_section":"overview",
                      "channel":"India TV","agency_by":field}
            return self.client.get("/Adex/api/briefing",query_string={**params, **filters})
        for field, label in (("master_agency","Agency"), ("sister_agency","Sister")):
            report = request(field)
            self.assertEqual(report.status_code, 200)
            self.assertEqual(report.json["agencyRows"], [[label,"India TV",68,34]])
            self.assertEqual(request(field, **{"from":"2026W05", "to":"2026W05"}).json["agencyRows"],
                             [[label,"India TV",104,28]])
            self.assertEqual(request(field, **{field:"Missing"}).json["agencyRows"], [])
            self.assertEqual(request(field, _section="zones").status_code,403)
        self.assertEqual(request("advertiser").status_code,400)

    def test_daily(self):
        self.compare("2026-01-01",None,2,1)
        result = self.compare("2026-01-31","2026-02-02",68,34)
        self.assertEqual(len(result["points"]),3)
        for year, period in result["periods"].items():
            self.assertEqual((period["from"],period["to"]), (year+"-01", year+"-02"))
            self.assertEqual((period["expected"],period["covered"]), (2,2))

    def test_comparison_windows(self):
        for mode, start, end, before, through, now, prior in [
            ("custom", "2026-01-03", "2026-01-04", "2026-01-02", "2026-01-04", 14, 18),
            ("custom", "2026-01", "2026-01", "2026-02", "2026-02", 992, 42),
            ("previous", "2026-02", "2026-02", "", "", 42, 992),
            ("previous", "2026-02-01", "2026-02-02", "", "", 6, 122),
            ("custom", "2026W05", "2026W05", "2026W05", "2026W05", 104, 104),
            ("previous", "2026W05", "2026W05", "", "", 104, 378),
            ("none", "2026-01", "2026-01", "", "", 992, None),
        ]:
            with self.subTest(mode=mode, start=start):
                params = {"from": start, "to": end, "compare": mode, "compare_from": before,
                          "compare_to": through, "channel": "India TV"}
                result = self.client.get("/Adex/api/briefing", query_string=params).json
                self.assertEqual(result["channels"], [["India TV", now, prior]])
                self.assertEqual(sum(p["prior"] or 0 for p in result["points"]), prior or 0)
                self.assertEqual(result["comparable"], prior is not None)
                if before:
                    self.assertEqual(result["points"][0]["priorId"], before)
                    self.assertEqual(result["points"][-1]["priorId"], through)
                if prior:
                    drill = self.client.get("/Adex/api/report", query_string={**params, "comparison_side":"prior"})
                    self.assertEqual(drill.json["market_seconds"], prior)
                movement = self.client.get("/Adex/api/sales-growth/movement", query_string=params)
                self.assertEqual(movement.json["rows"][0]["current"], now)
                if prior:
                    self.assertEqual(movement.json["rows"][0]["prior"], prior)

    def test_unequal_custom_ranges_preserve_unpaired_points(self):
        params = {"from": "2026-01-03", "to": "2026-01-04", "compare": "custom",
                  "compare_from": "2026-01-02", "compare_to": "2026-01-04", "channel": "India TV"}
        result = self.client.get("/Adex/api/briefing", query_string=params).json
        self.assertEqual([(p["current"], p["prior"]) for p in result["points"]],
                         [(6, 4), (8, 6), (None, 8)])
        self.assertEqual(result["points"][-1]["expected"], [0, 1])
        self.assertEqual(result["points"][-1]["id"], "")
        self.assertEqual([result["periods"][y]["days"] for y in ("2026", "2025")], [2, 3])
        for field in ("brand", "master_agency", "sister_agency"):
            query = dict(params, _section="overview", breakdown=field)
            report = self.client.get("/Adex/api/briefing", query_string=query).json
            self.assertEqual(report["breakdownRows"][0][2:], [14, 18])

    def test_previous_across_year_and_leap_day(self):
        days = dict.fromkeys(span(date(2023, 12, 1), date(2024, 3, 31)), "")
        jan = Window("2024-01", "2024-01", days, {}, "previous")
        self.assertEqual(jan.rows_prior, span(date(2023, 12, 1), date(2023, 12, 31)))
        march = Window("2024-03-01", "2024-03-01", days, {}, "previous")
        self.assertEqual(march.rows_prior, [date(2024, 2, 29)])
        feb = Window("2024-02", "2024-02", days, {}, "custom", "2024-03", "2024-03")
        self.assertEqual((len(feb.rows_current), len(feb.rows_prior)), (29, 31))
        self.assertEqual(feb.reference.rows_prior, [])
        self.assertFalse(Window("2023-12", "2023-12", days, {}, "previous").prior_available)

    def test_invalid_comparison_dates(self):
        for mode, start, end in [("invalid","",""), ("custom","",""), ("custom","2026-01-02","2026-01-03"),
                                 ("custom","2024-01","2024-01"), ("custom","2026-02","2026-01")]:
            params = {"from":"2026-01", "to":"2026-02", "compare":mode, "compare_from":start, "compare_to":end}
            self.assertEqual(self.client.get("/Adex/api/briefing", query_string=params).status_code, 400)

    def test_default_sales_window_matches_briefing(self):
        current = self.client.get("/Adex/api/briefing").json["periods"]["2026"]["label"]
        result = self.client.get("/Adex/api/sales-analysis")
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json["date_labels"]["current"], current)
        self.assertEqual(result.json["exclusions"], ["Combine Advertising", "in-house ads", "tagged promos"])
        filtered = self.client.get("/Adex/api/sales-analysis", query_string={"inhouse": "#N/A"})
        self.assertEqual(filtered.json["exclusions"], ["Combine Advertising", "tagged promos"])
        inclusive = self.client.get("/Adex/api/sales-analysis?include_promos=1")
        self.assertEqual(inclusive.json["exclusions"], [])
        self.assertEqual(result.json["periods"]["current"]["months"], ["2026-01","2026-02"])
        opportunities = self.client.get("/Adex/api/sales-opportunities")
        self.assertEqual(opportunities.status_code, 200)
        self.assertEqual(opportunities.json["scope"]["date_labels"]["current"], current)
        movement = self.client.get("/Adex/api/sales-growth/movement")
        self.assertEqual(movement.status_code, 200)
        self.assertEqual(movement.json["date_labels"]["current"], current)
        row = movement.json["rows"][0]
        self.assertEqual((row["prior"], row["current"]), (517, 1034))

    def test_briefing_matrices_match_period_reports(self):
        for start, end in (("2026-01-31", "2026-02-02"), ("2026W04", "2026W05"),
                           ("2026-02", "2026-02"), ("2025-01-03", "2025-01-03")):
            query = {"from": start, "to": end, "channel": "India TV", "inhouse": "#N/A"}
            for section in ("activity", "sales-analysis", "zones"):
                with self.subTest(start=start, section=section):
                    params = dict(query, _section=section)
                    payload = self.client.get("/Adex/api/briefing", query_string=params).get_json()
                    for index, side in enumerate(("current", "prior")):
                        route = "zone-channels" if section == "zones" else "channel-clients"
                        report = self.client.get("/Adex/api/" + route,
                                                 query_string=dict(params, comparison_side=side)).get_json()
                        if section == "zones":
                            expected = {(z["name"], c): cell["seconds"] for z in report["zones"]
                                        for c, cell in zip(report["channels"], z["cells"]) if cell["seconds"]}
                        else:
                            expected = {(r["name"].lower(), c): n for r in report["clients"]
                                        for c, n in r["by_channel"].items() if n}
                        actual = {(name, c): values[index] for name, c, *values in payload["channelFct"]
                                  if values[index]}
                        self.assertEqual(actual, expected)
                        if side == "current":
                            self.assertTrue(actual)
        self.assertNotIn("channelFct", self.query("2026-02"))

    def test_week(self):
        result = self.compare("2026W05",None,104,28)
        self.assertIn("01 Feb 2025",result["periods"]["2025"]["label"])
        self.assertIn("31 Jan 2026",result["periods"]["2026"]["label"])
        self.compare("2026W04","2026W05",104+2*sum(range(24,31)),28+sum(range(25,32)))

    def test_partial_month(self):
        result = self.compare("2026-02",None,42,21)
        self.assertIn("06 Feb 2025",result["periods"]["2025"]["label"])
        self.compare("2026-01","2026-02",1034,517)

    def test_missing_prior(self):
        result = self.query("2025-01-03")
        self.assertFalse(result["comparable"])
        self.assertIsNone(result["points"][0]["prior"])
        self.assertFalse(Window("2024-02-29","2024-02-29",{date(2024,2,29):""},{}).prior_complete)

    def test_partial_week_labels(self):
        day = "2026-01-01"
        for labels in [(None, "2026W 1"), ("2026W01", ""), ("2026W01", "2026w1")]:
            days, weeks = build_calendar([(day, label) for label in labels])
            self.assertEqual(days, {date(2026,1,1): "2026W01"})
            self.assertEqual(weeks, {"2026W01": [date(2026,1,1)]})
        with self.assertRaisesRegex(ValueError, "Conflicting week labels"):
            build_calendar([(day,"2026W01"),(day,"2026W02")])

    def test_invalid_dates(self):
        for start,end in [("2026W53","2026W53"),("2026-02-03","2026-01-09"),("2026-01-01","2026W04")]:
            result = self.client.get("/Adex/api/briefing",query_string={"from":start,"to":end})
            self.assertEqual(result.status_code,400)


if __name__ == "__main__":
    main()
