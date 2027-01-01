"""Regression checks for weekday forecasts, data gaps and historical replay."""
from datetime import date, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

import duckdb

from preview_8850 import forecast_store as store
from preview_8850.predictions import forecast, model
from preview_8850.sales_predictions import outlook, target_dates


class SalesChecks(TestCase):
    start = date(2024, 1, 1)
    end = date(2026, 12, 18)

    def setUp(self):
        self.rows = [(self.start+timedelta(days=i), "A", 100)
                     for i in range((self.end-self.start).days+1)]

    def test_winback_scope_coverage_dates_and_returning_buyers(self):
        with duckdb.connect() as db:
            db.execute("""CREATE TABLE ads(channel VARCHAR,air_date VARCHAR,
                         advertiser VARCHAR,airtime INT,inhouse VARCHAR)""")
            db.execute("CREATE MACRO permitted_rows(src) AS TABLE SELECT * FROM ads")
            def add(channel, offset, name, sec=10, scope='A'):
                db.execute("INSERT INTO ads VALUES (?,?,?,?,?)",
                           [channel,(self.end-timedelta(days=offset)).isoformat(),name,sec,scope])
            for i in range(90):
                add("India TV", i, "Regular")
            for i in range(7):
                for peer in ("P1","P2"):
                    add(peer,i,"  buyer  " if peer=="P1" else "BUYER")
            for name in ("New", "Regular", "Boundary", "Unassigned", "Filtered"):
                add("P1",0,name)
                add("P2",0,name,scope="B" if name=="Filtered" else "A")
            add("India TV",90,"Buyer")
            add("India TV",89,"Boundary")
            add("India TV",-1,"New")
            add("P1",7,"Buyer",999)
            add("P3",0,"Buyer",999)
            add("P1",0,"Only one")
            def leads(channels=()):
                return store.winback(db,"unused",self.end,7,"inhouse = ?",["A"],channels)
            result = leads()
            self.assertEqual(result["peers"],["P1","P2"])
            self.assertEqual([(r["name"],r["volume"],r["last"]) for r in result["rows"]],
                             [("BUYER",140,(self.end-timedelta(days=90)).isoformat()),("NEW",20,None)])
            self.assertIn("message",leads(["India TV","P2"]))
            self.assertIn("message",leads(["P1","P2"]))
            db.execute("DELETE FROM ads WHERE channel='India TV' AND air_date=?",
                       [(self.end-timedelta(days=45)).isoformat()])
            self.assertIn("90 complete",leads()["message"])

    def test_cached_results_require_matching_scope_and_complete_target(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "adex.parquet"
            then = self.end-timedelta(days=7)
            past = self.rows[:-7]
            report = outlook(past, then, 7)
            store.save(store.location(path,"brand",7,then,store.history_id(past)), report)
            self.assertEqual(store.lookup(path,"brand",7,then,past),report)
            self.assertIsNone(store.lookup(path,"advertiser",7,then,past))
            self.assertIsNone(store.lookup(path,"brand",7,then,past[1:]))
            self.assertIsNone(store.settled(path,"brand",7,self.end,self.rows[:-1]))
            self.assertIsNone(store.settled(path,"brand",7,self.end,self.rows[1:]))
            actuals = store.settled(path,"brand",7,self.end,self.rows)
            self.assertEqual((actuals["wape"],actuals["cases"]), (0,1))

    def test_history_and_future_separation(self):
        self.rows = [(day, name, value) for day, _, value in self.rows for name in "ABCD"]
        for width in (1, 7, 30):
            targets = list(target_dates(self.start, self.end, width))
            self.assertTrue(all((b-a).days >= width for a, b in zip(targets, targets[1:])))
            result = outlook(self.rows, self.end, width)
            self.assertEqual(result["start"], "2026-12-19")
            row = result["rows"][0]
            self.assertEqual((row["active"], row["same"], row["estimate"]), (100, 100, width*100))
            self.assertEqual(result["scores"][0]["period"], "2025")
            self.assertEqual(result["scores"][0]["wape"], 0)
            self.assertEqual(result["scores"][0]["signals"]["Protect"], [0, 0])
            self.assertEqual(row["action"], "Monitor")
            self.assertIsNone(result["scores"][0]["direction"])
            extra = [(self.end+timedelta(days=1), "B", 99999)]
            self.assertEqual(result, outlook(self.rows+extra, self.end, width))

    def test_holdout_is_predicted_before_observing_it(self):
        original = outlook(self.rows, self.end, 7)
        target = date.fromisoformat(original["rows"][0]["tests"][-1][0])
        changed = outlook(self.rows+[(target, "A", 1000)], self.end, 7)
        a, b = (r["rows"][0]["tests"][-1] for r in (original, changed))
        self.assertEqual(a[:3], b[:3])
        self.assertEqual(b[3]-a[3], 1000)
        self.assertEqual(changed["scores"][0], original["scores"][0])

    def test_sparse_and_incomplete(self):
        self.assertIn("message", outlook(self.rows[:-1], self.end, 7))
        sparse = outlook(self.rows[-100:], self.end, 30)["rows"][0]
        self.assertIsNone(sparse["active"])
        self.assertIsNone(sparse["estimate"])
        row = outlook(self.rows[:-7]+[(d,None,0) for d,_,_ in self.rows[-7:]], self.end, 7)["rows"][0]
        self.assertEqual(row["current"], 0)
        self.assertEqual(row["previous"], 700)


class ForecastChecks(TestCase):
    end = date(2026, 12, 18)

    def setUp(self):
        self.days = {self.end - timedelta(days=i): 100 for i in range(1083)}

    def test_constant_series_and_complete_periods(self):
        result = forecast(self.days, self.end, date(2027, 1, 1))
        self.assertEqual(result["lag"], 13)
        for mode, first, length, total in (
                ("daily", "2027-01-01", 7, 700), ("weekly", "2027-01-04", 4, 2800),
                ("monthly", "2027-01-01", 6, 18100), ("yearly", "2027-01-01", 12, 36500)):
            view = result["views"][mode]
            rows = view["rows"]
            self.assertEqual(rows[0]["start"], first)
            self.assertEqual(len(rows), length)
            self.assertEqual(sum(r["estimate"] for r in rows), total)
            if mode in ("daily", "weekly"):
                self.assertEqual(view["error"], 0)
        self.assertIsNone(view["error"])
        self.assertIsNone(rows[-1]["actual"])
        self.assertEqual(result["views"]["monthly"]["rows"], rows[:6])

    def test_replay_never_uses_later_records(self):
        original = forecast(self.days, self.end)
        self.days[self.end + timedelta(days=1)] = 999999
        self.assertEqual(original, forecast(self.days, self.end))
        self.assertEqual(original["views"]["weekly"]["rows"][0]["start"], "2026-12-21")
        self.assertEqual(original["views"]["daily"]["rows"][0]["start"], "2026-12-19")

    def test_missing_and_zero_are_distinct(self):
        del self.days[self.end - timedelta(days=363)]
        self.days[self.end - timedelta(days=362)] = 0
        rows = forecast(self.days, self.end)["views"]["daily"]["rows"]
        self.assertIsNone(rows[0]["actual"])
        self.assertEqual(rows[1]["actual"], 0)
        del self.days[self.end]
        self.assertEqual(model(self.days, self.end)(self.end, self.end + timedelta(days=1)), 100)

    def test_sparse_or_stale_input(self):
        for history in ({}, {self.end: 100}, dict.fromkeys(self.days, 0)):
            self.assertIn("message", forecast(history, self.end))
        self.assertIn("message", forecast(self.days, self.end, date(2027, 6, 1)))

    def test_leap_year(self):
        days = {date(2023, 12, 31)-timedelta(days=i): 100 for i in range(730)}
        feb = forecast(days, max(days))["views"]["monthly"]["rows"][1]
        self.assertEqual((feb["estimate"], feb["actual"]), (2900, 2800))
