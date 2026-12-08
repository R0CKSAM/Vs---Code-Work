import csv
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import date, datetime, timedelta
import io
from itertools import combinations
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from threading import Event
import unittest
from unittest.mock import patch

import duckdb
from werkzeug.security import generate_password_hash

from app import SUPER_ADMIN_EMAIL, connect, create_app, initialize
from archive import Archive, DaySamples, LABELS, read_final_files
from insights import Day, changes


TODAY = date(2026, 12, 2)
KEYS = tuple(sorted(LABELS))
ERROR_CHANNEL, INACTIVE_CHANNEL = KEYS[:2]


class AuditClock(datetime):
    @classmethod
    def now(cls, tz=None):
        return datetime(2026, 12, 2, 0, 20, tzinfo=tz)


def sample(day, minute, channel, count, status="is_live", video=None, second=35):
    stamp = datetime.combine(day, datetime.min.time()) + timedelta(minutes=minute, seconds=second)
    return stamp, channel, video or "video-" + channel, "Title " + channel, count, status


def expected(channel, minute, day=TODAY):
    if day == TODAY and minute == 18 and channel == INACTIVE_CHANNEL:
        return 0
    return (KEYS.index(channel) + 1) * 10 + minute + (day - TODAY).days


class FixtureArchive:
    def __init__(self):
        self.records = {}
        for offset in range(-7, 1):
            day = TODAY + timedelta(days=offset)
            rows = []
            for channel in KEYS:
                for minute in range(21):
                    if day == TODAY and minute == 18 and channel == INACTIVE_CHANNEL:
                        rows.append(sample(day, minute, channel, None, "no_live_streams"))
                    else:
                        rows.append(sample(day, minute, channel, expected(channel, minute, day)))
            if day == TODAY:
                # An earlier poll from another video must not boost the next poll.
                rows.append(sample(day, 2, ERROR_CHANNEL, 999, video="previous-video", second=5))
                rows.append(sample(day, 19, ERROR_CHANNEL, None, "lookup_error", video="partial"))
                rows.append(sample(day, 4, ERROR_CHANNEL, None, "source_error", second=55))
                rows.append(sample(day, 22, ERROR_CHANNEL, 9999))
            self.records[day] = DaySamples(sorted(rows, key=lambda row: row[0])), LABELS, 0

    def dates(self):
        return list(self.records)

    def day(self, day, _selected=()):
        return self.records[day]

    def map_days(self, dates, load):
        return map(load, dates)

    report = Archive.report
    live_videos = Archive.live_videos


class AudienceAudit(unittest.TestCase):
    def setUp(self):
        self.directory = TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        root = Path(self.directory.name)
        archive = FixtureArchive()
        self.archive = archive
        clock = patch("app.datetime", AuditClock)
        clock.start()
        self.addCleanup(clock.stop)
        with patch("app.Archive", return_value=archive):
            self.app = create_app(root, secure=True)
        with closing(connect(root / "accounts.sqlite3")) as db, db:
            hashed = generate_password_hash("qa-local-test-password")
            db.executemany("INSERT INTO users VALUES (?, ?, ?)", [
                (SUPER_ADMIN_EMAIL, hashed, "admin"), ("test-viewer@example.com", hashed, "viewer"),
            ])
        self.client = self.app.test_client()

    def login(self, email=SUPER_ADMIN_EMAIL, password="qa-local-test-password", client=None):
        client = client or self.client
        headers = {"Host": "localhost"}
        csrf = re.search(rb'name="csrf" value="([^"]+)"', client.get("/login", headers=headers).data)[1].decode()
        return client.post("/login", data={"csrf": csrf, "email": email,
                                         "password": password}, headers=headers)

    def response(self, endpoint, channels=(), start=TODAY, end=TODAY, **extra):
        query = [("from", start.isoformat()), ("to", end.isoformat()), *extra.items()]
        query.extend(("channel", key) for key in channels)
        response = self.client.get(endpoint, query_string=query)
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True)[:300])
        return response

    def test_every_channel_subset_against_all_views_and_export(self):
        self.assertEqual(self.login().status_code, 302)
        self.assertIn(b'data-view="health"', self.client.get("/").data)
        self.assertNotIn(b'data-view="share"', self.client.get("/").data)
        scopes = (selection for size in range(len(KEYS) + 1) for selection in combinations(KEYS, size))
        for selection in scopes:
            keys = selection or KEYS
            scope = set(keys)
            chosen_total = sum(expected(key, 20) for key in keys)
            incomplete = {4, 19} if ERROR_CHANNEL in scope else set()
            query = lambda view, **extra: self.response("/api/insights/" + view, selection, **extra).json
            with self.subTest(selection=selection):
                overview = self.response("/api/report", selection).json
                self.assertEqual(overview["latest_total"], chosen_total)
                self.assertEqual(overview["latest_minute"], "2026-12-02T00:20")
                self.assertEqual((overview["range_start"], overview["range_end"]), ("2026-12-02T00:00", "2026-12-02T00:20"))
                self.assertEqual({row["key"] for row in overview["channels"]}, scope)
                self.assertEqual(overview["trend"][2][1], sum(expected(key, 2) for key in keys))
                self.assertEqual(overview["trend"][4][2], len(keys) - (ERROR_CHANNEL in scope))
                csv_rows = list(csv.DictReader(io.StringIO(self.response("/api/export", selection).get_data(as_text=True).lstrip("\ufeff"))))
                self.assertEqual(len(csv_rows), 21)
                minute_totals = [int(row["reported_concurrency"]) for row in csv_rows if row["reported_concurrency"] != ""]
                self.assertAlmostEqual(overview["average_total"], sum(minute_totals) / len(minute_totals))
                for channel in overview["channels"]:
                    values = [int(row[channel["name"]]) for row in csv_rows if row[channel["name"]] != ""]
                    self.assertAlmostEqual(channel["average"], sum(values) / len(values))
                self.assertEqual(int(csv_rows[-1]["reported_concurrency"]), chosen_total)
                self.assertEqual(set(csv_rows[0]) - {"minute_ist", "reported_concurrency", "channels_with_counts"},
                                 {LABELS[key] for key in keys})
                baseline = chosen_total - 4 * len(keys)
                comparison = query("compare")
                self.assertEqual(comparison["points"][-1], ["00:20", chosen_total, chosen_total - len(keys), baseline, 7])
                for minute in incomplete:
                    self.assertIsNone(comparison["points"][minute][1])
                share = query("share")
                self.assertEqual(share["total"], chosen_total)
                self.assertEqual(sum(row["count"] for row in share["rows"]), chosen_total)
                self.assertEqual({row["key"] for row in share["rows"]}, scope)
                self.assertAlmostEqual(sum(row["share"] for row in share["rows"]), 100)
                for channel in query("health")["rows"]:
                    self.assertEqual(channel["elapsed"], 21)
                    self.assertEqual(channel["errors"], 2 if channel["name"] == LABELS[ERROR_CHANNEL] else 0)
                self.assertEqual({row["channel_key"] for row in overview["videos"]}, scope)
                self.assertTrue(all(row["last"] == "2026-12-02T00:20" for row in overview["videos"] if row["video"] != "previous-video"))
                for mode in ("channel", "video"):
                    self.assertEqual([group["minutes"] for group in query("changes", mode=mode)["groups"]], [5, 15, 60])

    def test_time_band_limits_reports_export_and_drilldown(self):
        self.login()
        key = "indiatv"
        window = dict(from_time="00:08", to_time="00:12")
        report = self.response("/api/report", [key], **window).json
        self.assertEqual((report["range_start"], report["range_end"], report["total_minutes"]),
                         ("2026-12-02T00:08", "2026-12-02T00:12", 5))
        counts = [expected(key, minute) for minute in range(8, 13)]
        self.assertEqual(report["channel_series"][key], counts)
        self.assertEqual(report["channels"][0]["average"], sum(counts) / 5)
        self.assertEqual(report["peak_total"], counts[-1])
        self.assertEqual(report["channel_summaries"][key]["daily"][0]["minutes"], 5)
        self.assertEqual(report["videos"][0]["peak"], counts[-1])
        csv_data = self.response("/api/export", [key], **window).get_data(as_text=True).lstrip("\ufeff")
        rows = list(csv.DictReader(io.StringIO(csv_data)))
        self.assertEqual([int(row["reported_concurrency"]) for row in rows], counts)
        self.assertEqual([row["minute_ist"] for row in rows],
                         [f"2026-12-02 00:{i:02d}" for i in range(8, 13)])
        share = self.response("/api/insights/share", [key], **window).json
        self.assertEqual((share["time"], share["total"]), ("00:12", counts[-1]))
        compare = self.response("/api/insights/compare", [key], **window).json
        self.assertEqual([point[0] for point in compare["points"]], [f"00:{i:02d}" for i in range(8, 13)])
        health = self.response("/api/insights/health", [key], **window).json
        self.assertEqual((health["rows"][0]["elapsed"], health["rows"][0]["samples"]), (5, 5))
        detail = self.response("/api/insights/videos", [key], video_channel=key, video="video-" + key, **window).json
        self.assertEqual([point[1] for point in detail["points"]], counts)
        self.assertEqual(detail["detail"]["peak_at"], "2026-12-02T00:12:35")

    def test_rolling_window_crosses_midnight_and_historical_cache_keeps_time_band(self):
        self.login()
        earlier = TODAY - timedelta(days=1)
        cross = self.response("/api/report", ["indiatv"], last_minutes=23).json
        self.assertEqual(cross["selection"], {"from": earlier.isoformat(), "to": TODAY.isoformat(),
                                              "fromTime": "23:58", "toTime": "00:20"})
        self.assertEqual((cross["total_minutes"], cross["band"]), (23, 1))
        self.assertEqual(cross["range_start"], "2026-12-01T23:58")
        self.assertIsNone(cross["trend"][0][1])
        self.assertEqual(cross["latest_minute"], "2026-12-02T00:20")
        for clock in ("00:05", "00:14", "00:05"):
            historical = self.response("/api/report", ["indiatv"], start=earlier, end=earlier,
                                       from_time=clock, to_time=clock).json
            self.assertEqual(historical["total_minutes"], 1)
            self.assertEqual(historical["latest_minute"], f"2026-12-01T{clock}")
        for invalid in ({"from_time": "24:00"}, {"from_time": "00:20", "to_time": "00:19"},
                        {"from_time": "00:21"},
                        {"last_minutes": 0}):
            query = {"from": TODAY.isoformat(), "to": TODAY.isoformat(), **invalid}
            self.assertEqual(self.client.get("/api/report", query_string=query).status_code, 400)

    def test_share_compares_only_selected_channels_at_their_latest_shared_minute(self):
        first, second, other = KEYS[:3]
        samples = DaySamples([
            sample(TODAY, 17, first, 34780),
            sample(TODAY, 17, second, 5431),
            sample(TODAY, 17, other, 76985),
            sample(TODAY, 18, first, 40000),
            sample(TODAY, 19, second, 6000),
        ])
        self.archive.records[TODAY] = samples, LABELS, 0
        self.login()
        share = self.response("/api/insights/share", [first, second]).json
        self.assertEqual((share["time"], share["total"]), ("00:17", 40211))
        self.assertEqual([row["key"] for row in share["rows"]], [first, second])
        self.assertEqual([round(row["share"], 1) for row in share["rows"]], [86.5, 13.5])

    def test_daily_and_hourly_concurrency_from_reported_minutes(self):
        channel = KEYS[0]
        previous = TODAY - timedelta(days=1)
        missing = TODAY - timedelta(days=2)
        self.archive.records[missing] = DaySamples(()), LABELS, 0
        self.archive.records[previous] = DaySamples([
            sample(previous, 0, channel, 0), sample(previous, 65, channel, 300),
        ]), LABELS, 0
        self.archive.records[TODAY] = DaySamples([
            sample(TODAY, 0, channel, 20), sample(TODAY, 10, channel, None, "no_live_streams"),
            sample(TODAY, 21, channel, 1_000),
        ]), LABELS, 0
        self.login()
        stats = self.response("/api/report", [channel], start=missing).json
        self.assertEqual(stats["summary_dates"], [day.isoformat() for day in (missing, previous, TODAY)])
        summary = stats["channel_summaries"][channel]
        self.assertEqual(summary["daily"], [None, {"average": 150, "peak": 300, "minutes": 2},
                                             {"average": 10, "peak": 20, "minutes": 2}])
        self.assertEqual(summary["hourly"][0], {"average": 20 / 3, "peak": 20, "minutes": 3})
        self.assertEqual(summary["hourly"][1], {"average": 300, "peak": 300, "minutes": 1})
        self.assertEqual(summary["hourly"][2:], [None] * 22)

    def test_all_channel_comparison_uses_end_date_channel_scope(self):
        baseline_only = "baseline-only"
        for day, (rows, names, errors) in list(self.archive.records.items()):
            if day < TODAY:
                samples = DaySamples(sorted((*rows, sample(day, 20, baseline_only, 5_000)), key=lambda row: row[0]))
                self.archive.records[day] = samples, names | {baseline_only: "Baseline only"}, errors
        self.login()
        latest = sum(expected(key, 20) for key in KEYS)
        comparison = self.response("/api/insights/compare").json
        self.assertEqual(comparison["points"][-1], ["00:20", latest, latest - len(KEYS), latest - 4 * len(KEYS), 7])
        explicit = self.response("/api/insights/compare", [baseline_only, KEYS[0]]).json
        self.assertIsNone(explicit["points"][-1][1])
        self.assertEqual(explicit["points"][-1][2], expected(KEYS[0], 20) - 1 + 5_000)

    def test_historical_export_reuses_overview_until_expiry(self):
        self.login()
        previous_day = TODAY - timedelta(days=1)
        selected = ["indiatv"]
        historical = {"start": previous_day, "end": previous_day}
        with patch.object(self.archive, "report", wraps=self.archive.report) as load_report, \
                patch("app.monotonic", return_value=100) as clock:
            overview = self.response("/api/report", selected, **historical, catalog="all").json
            export = self.response("/api/export", selected, **historical)
            rows = list(csv.DictReader(io.StringIO(export.get_data(as_text=True).lstrip("\ufeff"))))
            totals = [int(row["reported_concurrency"]) for row in rows if row["reported_concurrency"]]
            self.assertEqual(max(totals), overview["peak_total"])
            self.assertEqual(load_report.call_count, 1)

            for _ in range(2):
                self.response("/api/report", selected)
            self.assertEqual(load_report.call_count, 3)
            self.response("/api/export", selected, **historical)
            self.assertEqual(load_report.call_count, 3)

            clock.return_value += 61
            self.response("/api/export", selected, **historical)
            self.assertEqual(load_report.call_count, 4)
            self.response("/api/export", [ERROR_CHANNEL], **historical)
            self.assertEqual(load_report.call_count, 5)

    def test_report_progress_is_session_scoped_and_cleared_after_completion(self):
        self.login()
        reporting_client = self.app.test_client()
        with self.client.session_transaction() as current, reporting_client.session_transaction() as reporting:
            reporting.update(current)
        other_client = self.app.test_client()
        self.login(client=other_client)
        progress_id = "a" * 32
        status_url = "/api/progress/" + progress_id
        second_day = Event()
        release = Event()
        read_day = self.archive.day

        def delayed_day(day, selected):
            if day == TODAY:
                second_day.set()
                if not release.wait(10):
                    raise TimeoutError("The progress check did not finish")
            return read_day(day, selected)

        with patch.object(self.archive, "day", side_effect=delayed_day), ThreadPoolExecutor(max_workers=1) as worker:
            future = worker.submit(reporting_client.get, "/api/report", query_string={
                "from": TODAY - timedelta(days=1), "to": TODAY, "channel": "indiatv", "progress": progress_id,
            })
            try:
                self.assertTrue(second_day.wait(10))
                progress = self.client.get(status_url).json["progress"]
                self.assertEqual((progress["completed"], progress["total"]), (1, 2))
                self.assertGreaterEqual(progress["elapsed"], 0)
                self.assertIsNone(other_client.get(status_url).json["progress"])
                self.assertEqual(self.app.test_client().get(status_url).status_code, 401)
            finally:
                release.set()
            self.assertEqual(future.result(timeout=10).status_code, 200)
        self.assertIsNone(self.client.get(status_url).json["progress"])

    def test_missing_or_out_of_scope_data_and_range_edges(self):
        self.login()
        dashboard = self.client.get("/").data
        for removed in (b"heatmap", b"peaks", b"videos"):
            self.assertNotIn(b'data-view="' + removed + b'"', dashboard)
        self.assertEqual(self.client.get("/api/insights/heatmap").status_code, 404)
        self.assertEqual(self.client.get("/api/insights/peaks").status_code, 404)
        self.assertEqual(self.client.get("/api/insights/videos", query_string={"from": TODAY, "to": TODAY}).status_code, 400)
        missing = TODAY - timedelta(days=8)
        empty = self.response("/api/report", start=missing, end=missing).json
        self.assertEqual(empty["missing_dates"], [missing.isoformat()])
        self.assertIsNone(empty["average_total"])
        unknown = self.response("/api/insights/compare", ["untracked"]).json
        self.assertEqual(unknown["missing_dates"], [TODAY.isoformat()])
        self.assertTrue(all(row[1:] == [None, None, None, 0] for row in unknown["points"]))
        for n, band in ((1, 1), (2, 5), (7, 5), (8, 15), (31, 15), (32, 30), (90, 60)):
            overview = self.response("/api/report", ["indiatv"], start=TODAY - timedelta(days=n-1)).json
            self.assertEqual(overview["band"], band)
            self.assertEqual(overview["total_minutes"], (n-1)*1440+21)
        for start, end in ((TODAY, TODAY + timedelta(days=1)), (TODAY, missing)):
            self.assertEqual(self.client.get("/api/report", query_string={"from": start, "to": end}).status_code, 400)
        start = TODAY - timedelta(days=31)
        export = self.response("/api/export", ["indiatv"], start=start)
        rows = list(csv.DictReader(io.StringIO(export.get_data(as_text=True).lstrip("\ufeff"))))
        self.assertEqual(len(rows), 31 * 1440 + 21)
        self.assertEqual(rows[0]["minute_ist"], f"{start} 00:00")
        self.assertEqual(rows[-1]["minute_ist"], f"{TODAY} 00:20")

    def test_current_live_videos_uses_latest_fresh_polls(self):
        rows = [
            sample(TODAY, 8, KEYS[3], 51),
            sample(TODAY, 16, KEYS[0], 43, video="ended"),
            sample(TODAY, 19, KEYS[0], None, "stream_ended", video="ended", second=0),
            sample(TODAY, 19, KEYS[1], None, "is_live", video="live", second=0),
            sample(TODAY, 19, KEYS[2], 0, "is_live", video="live", second=0),
            sample(TODAY, 19, KEYS[4], None, "lookup_error", second=0),
            sample(TODAY, 20, KEYS[0], 99, video="future"),
        ]
        self.archive.records[TODAY] = DaySamples(rows), LABELS, 0
        self.assertEqual(self.client.get("/api/live-videos").status_code, 401)
        self.login()
        live = self.client.get("/api/live-videos").json
        readings = live.pop("readings")
        self.assertEqual(live, {"count": 1, "checked": 3, "channels": len(KEYS), "as_of": "2026-12-02T00:19"})
        self.assertEqual({(row["channel_key"], row["video"]): row["viewers"] for row in readings},
                         {(KEYS[1], "live"): None, (KEYS[2], "live"): 0})
        ended = self.client.get("/api/live-videos", query_string={"channel": KEYS[0]}).json
        self.assertEqual((ended["count"], ended["checked"]), (0, 1))
        self.assertEqual(ended["readings"], [])
        report = self.response("/api/report", [KEYS[0]]).json
        self.assertEqual(report["channel_series"][KEYS[0]][19], 0)
        stale = self.client.get("/api/live-videos", query_string={"channel": KEYS[3]}).json
        self.assertIsNone(stale["count"])
        self.assertEqual(stale["readings"], [])

    def test_complete_catalog_and_selected_video_timeline(self):
        samples, *metadata = self.archive.records[TODAY]
        rows = list(samples)
        key = "indiatv"
        rows.extend(sample(TODAY, 3, key, index + 1, video=f"extra-{index:06d}") for index in range(125))
        target = "extra-000000"
        rows.extend((sample(TODAY, 6, key, 0, video=target), sample(TODAY, 8, key, 8, video=target, second=9),
                     sample(TODAY, 8, key, 8, video=target),
                     sample(TODAY, 10, key, 2, video=target)))
        self.archive.records[TODAY] = (DaySamples(sorted(rows, key=lambda row: row[0])), *metadata)
        yesterday = TODAY - timedelta(days=1)
        earlier, *metadata = self.archive.records[yesterday]
        earlier_peak = sample(yesterday, 1438, key, 8, video=target, second=5)
        self.archive.records[yesterday] = (DaySamples((*earlier, earlier_peak)), *metadata)
        self.login()
        limited = self.response("/api/report", [key]).json
        self.assertEqual(len(limited["videos"]), 100)
        full = self.response("/api/report", [key], catalog="all").json
        self.assertEqual(full["video_count"], 126)
        self.assertEqual(limited["videos"], full["videos"][:100])
        self.assertEqual(len({item["video"] for item in full["videos"]}), 126)
        self.assertIn(target, {item["video"] for item in full["videos"][100:]})
        self.assertEqual([row["peak"] for row in full["videos"]],
                         sorted((row["peak"] for row in full["videos"]), reverse=True))
        target_row = next(row for row in full["videos"] if row["video"] == target)
        self.assertEqual(target_row["average"], (1 + 0 + 8 + 2) / 4)
        multi_day_catalog = self.response("/api/report", [key], start=yesterday, catalog="all").json
        target_row = next(row for row in multi_day_catalog["videos"] if row["video"] == target)
        self.assertEqual(target_row["average"], (8 + 1 + 0 + 8 + 2) / 5)

        query = {"video": target, "video_channel": key}
        timeline = self.response("/api/insights/videos", [key], **query).json
        self.assertEqual(timeline["detail"]["peak"], 8)
        self.assertEqual(timeline["detail"]["peak_at"], "2026-12-02T00:08:09")
        self.assertEqual(timeline["last_count"], 2)
        self.assertEqual(timeline["last_reading"], "2026-12-02T00:10")
        self.assertEqual([value for _, value in timeline["points"]][3:11], [1, None, None, 0, None, 8, None, 2])
        multi_day = self.response("/api/insights/videos", [key], start=yesterday, **query).json
        self.assertEqual(multi_day["detail"]["band"], 5)
        self.assertEqual(multi_day["detail"]["peak_at"], "2026-12-01T23:58:05")
        self.assertEqual(multi_day["last_count"], 2)
        self.assertIn(["2026-12-02T00:05", 8], multi_day["points"])
        out_of_scope = self.response("/api/insights/videos", [ERROR_CHANNEL], **query).json
        self.assertIsNone(out_of_scope["detail"])
        self.assertEqual(out_of_scope["points"], [])

    def test_manage_viewer_access_and_sessions(self):
        path = "/admin/viewers"
        viewer = self.app.test_client()
        password, reset_password = "testpass", "12345678"
        self.assertEqual(self.client.get(path).status_code, 302)
        self.login("test-viewer@example.com", client=viewer)
        self.assertNotIn(b"Manage viewers", viewer.get("/").data)
        self.assertEqual(viewer.get(path).status_code, 403)
        with viewer.session_transaction() as state:
            csrf = state["csrf"]
        self.assertEqual(viewer.post(path, data={"csrf": csrf, "action": "disable", "email": "test-viewer@example.com"}).status_code, 403)
        self.login()
        self.assertIn(b"Manage viewers", self.client.get("/").data)
        with self.client.session_transaction() as state:
            csrf = state["csrf"]
        self.assertEqual(self.client.post(path, data={"action": "create"}).status_code, 403)

        def manage(action, email="Guest@example.com", secret=""):
            return self.client.post(path, data={"csrf": csrf, "action": action, "email": email,
                                                "password": secret, "confirm_password": secret},
                                    follow_redirects=True)

        self.assertIn(b"matching passwords", manage("create", secret="1234567").data)
        self.assertIn(b"valid email address", manage("create", "Guest", password).data)
        self.assertIn(b"reserved", manage("create", SUPER_ADMIN_EMAIL, password).data)
        another_admin = self.app.test_client()
        self.login(client=another_admin)
        created = self.client.post(path, data={"csrf": csrf, "action": "create", "email": "Guest@example.com",
                                               "password": password, "confirm_password": password})
        self.assertEqual(created.status_code, 303)
        self.assertNotIn(password, str(created.headers))
        self.assertNotIn(password.encode(), another_admin.get(path).data)
        confirmation = self.client.get(path)
        self.assertIn(b"Viewer created", confirmation.data)
        self.assertIn(password.encode(), confirmation.data)
        self.assertIn("no-store", confirmation.headers["Cache-Control"])
        self.assertNotIn(password.encode(), self.client.get(path).data)
        self.assertIn(b"email is already in use", manage("create", "GUEST@example.com", reset_password).data)
        self.assertEqual(manage("disable", SUPER_ADMIN_EMAIL).status_code, 404)
        guest = self.app.test_client()
        self.assertEqual(self.login("GUEST@example.com", password, guest).status_code, 302)
        self.assertEqual(guest.get("/api/dates").status_code, 200)
        reset = manage("reset", secret=reset_password)
        self.assertIn(b"Password updated", reset.data)
        self.assertIn(reset_password.encode(), reset.data)
        self.assertNotIn(reset_password.encode(), self.client.get(path).data)
        self.assertEqual(guest.get("/api/dates").status_code, 401)
        self.assertEqual(self.login("guest@example.com", password, guest).status_code, 401)
        self.assertEqual(self.login("guest@example.com", reset_password, guest).status_code, 302)
        self.assertIn(b"access disabled", manage("disable").data)
        self.assertEqual(guest.get("/api/dates").status_code, 401)
        self.assertEqual(self.login("guest@example.com", reset_password, guest).status_code, 401)
        self.assertIn(b"access enabled", manage("enable").data)
        self.assertEqual(self.login("guest@example.com", reset_password, guest).status_code, 302)
        events = self.client.get("/api/audit").json["events"]
        self.assertEqual([row["event"] for row in events if row["user"] == SUPER_ADMIN_EMAIL and row["event"].startswith("viewer_")],
                         [f"viewer_{action}: guest@example.com" for action in ("enable", "disable", "reset", "create")])
        self.assertNotIn(password, str(events))

    def test_https_viewer_listener_excludes_admin_accounts_and_sessions(self):
        address = "https://localhost"
        app = create_app(self.directory.name, secure=True, viewer_only=True)
        lan = app.test_client()
        self.assertEqual(lan.get("/login").status_code, 403)
        self.assertEqual(lan.get("/api/dates", base_url=address).status_code, 401)
        self.login()
        with self.client.session_transaction() as state:
            admin_token = state["token"]
        with lan.session_transaction(base_url=address) as state:
            state["token"] = admin_token
        self.assertEqual(lan.get("/api/dates", base_url=address).status_code, 401)

        def sign_in(email):
            page = lan.get("/login", base_url=address)
            csrf = re.search(rb'name="csrf" value="([^"]+)"', page.data)[1].decode()
            return lan.post("/login", base_url=address, data={
                "csrf": csrf, "email": email, "password": "qa-local-test-password",
            })

        self.assertEqual(sign_in(SUPER_ADMIN_EMAIL).status_code, 401)
        response = sign_in("test-viewer@example.com")
        self.assertEqual(response.status_code, 302)
        self.assertIn("yt_dash_viewer_session=", response.headers["Set-Cookie"])
        self.assertIn("Secure", response.headers["Set-Cookie"])
        dashboard = lan.get("/", base_url=address).data
        self.assertNotIn(b"Manage viewers", dashboard)
        self.assertNotIn(b'data-view="health"', dashboard)
        self.assertEqual(lan.get("/api/insights/health", base_url=address).status_code, 403)
        self.assertEqual(lan.get("/admin/viewers", base_url=address).status_code, 403)
        self.assertEqual(lan.get("/api/audit", base_url=address).status_code, 403)

    def test_access_controls_and_secure_response(self):
        self.assertEqual(self.client.get("/api/dates").status_code, 401)
        self.assertEqual(self.client.get("/api/insights/health").status_code, 401)
        self.assertEqual(self.client.post("/login", data={"email": "test-viewer@example.com"}).status_code, 403)
        login = self.login("test-viewer@example.com")
        self.assertEqual(login.status_code, 302)
        cookie = login.headers["Set-Cookie"]
        for control in ("Secure", "HttpOnly", "SameSite=Strict"):
            self.assertIn(control, cookie)
        self.assertIn("max-age=31536000", login.headers["Strict-Transport-Security"])
        self.assertEqual(self.client.get("/api/audit").status_code, 403)
        self.assertEqual(self.client.get("/api/insights/health").status_code, 403)
        page = self.client.get("/")
        self.assertEqual(page.status_code, 200)
        self.assertNotIn(b'data-view="health"', page.data)
        self.assertIn("no-store", page.headers["Cache-Control"])
        self.assertIn("frame-ancestors 'none'", page.headers["Content-Security-Policy"])
        for extension in ("css", "js"):
            response = self.client.get("/assets/flatpickr." + extension)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.headers["Cache-Control"], "private, no-cache")
            cached = self.client.get("/assets/flatpickr." + extension, headers={"If-None-Match": response.headers["ETag"]})
            self.assertEqual(cached.status_code, 304)
            cached.close()
            response.close()
        csrf = re.search(rb'name="csrf" value="([^"]+)"', page.data)[1].decode()
        self.assertEqual(self.client.post("/logout", data={"csrf": csrf}).status_code, 302)
        self.assertEqual(self.client.get("/api/dates").status_code, 401)

    def test_viewer_changes_own_password_and_revokes_other_sessions(self):
        email = "test-viewer@example.com"
        old_password, new_password = "qa-local-test-password", "new-pass"
        path = "/account/password"
        address = "https://localhost"
        app = create_app(self.directory.name, secure=True, viewer_only=True)
        viewer = app.test_client()
        self.assertEqual(viewer.get(path, base_url=address).location, "/login")
        self.assertEqual(self.login(email, client=self.client).status_code, 302)
        login_page = viewer.get("/login", base_url=address)
        csrf = re.search(rb'name="csrf" value="([^"]+)"', login_page.data)[1].decode()
        self.assertEqual(viewer.post("/login", base_url=address, data={
            "csrf": csrf, "email": email, "password": old_password,
        }).status_code, 302)
        self.assertIn(b"Change password", viewer.get("/", base_url=address).data)
        with viewer.session_transaction(base_url=address) as state:
            old_token, csrf = state["token"], state["csrf"]

        def change(current=old_password, new=new_password, confirm=new_password, csrf_token=csrf):
            return viewer.post(path, base_url=address, follow_redirects=True, data={
                "csrf": csrf_token, "current_password": current, "password": new,
                "confirm_password": confirm, "email": SUPER_ADMIN_EMAIL,
            })

        self.assertEqual(change(csrf_token="invalid").status_code, 403)
        self.assertIn(b"current password is incorrect", change(current="wrong").data)
        self.assertIn(b"matching new passwords", change(confirm="different").data)
        self.assertIn(b"matching new passwords", change(new="short", confirm="short").data)
        self.assertIn(b"differs from your current password", change(new=old_password, confirm=old_password).data)
        self.assertIn(b"Password changed", change().data)
        with viewer.session_transaction(base_url=address) as state:
            self.assertNotEqual(state["token"], old_token)
            self.assertNotEqual(state["csrf"], csrf)
        self.assertEqual(viewer.get(path, base_url=address).status_code, 200)
        self.assertEqual(self.client.get("/api/dates").status_code, 401)
        self.assertEqual(self.login(email, old_password).status_code, 401)
        self.assertEqual(self.login(email, new_password).status_code, 302)
        self.assertEqual(self.login(client=self.app.test_client()).status_code, 302)


class ArchiveAudit(unittest.TestCase):
    def test_default_admin_email_migration(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            path, _ = initialize(root)
            hashed = generate_password_hash("qa-local-test-password")
            with closing(connect(path)) as db, db:
                db.execute("INSERT INTO users VALUES ('admin', ?, 'admin')", (hashed,))
                db.execute("INSERT INTO sessions VALUES ('existing', 'admin', 2000000000)")
            initialize(root)
            initialize(root)
            with closing(connect(path)) as db:
                self.assertEqual(tuple(db.execute("SELECT * FROM users").fetchone()), (SUPER_ADMIN_EMAIL, hashed, "admin"))
                self.assertEqual(db.execute("SELECT username FROM sessions").fetchone()[0], SUPER_ADMIN_EMAIL)
                self.assertEqual(db.execute("SELECT count(*) FROM audit").fetchone()[0], 1)
                self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_midnight_windows_and_unknown_vs_zero(self):
        yesterday = TODAY - timedelta(days=1)
        before = [sample(yesterday, minute, "indiatv", 10) for minute in range(1430, 1440)]
        after = [sample(TODAY, minute, "indiatv", 25) for minute in range(5)]
        data = {
            yesterday: Day(before, LABELS, 0, 1439),
            TODAY: Day(after, LABELS, 0, 20),
        }
        ranges = [yesterday, TODAY]
        change = changes(data, ranges, ["indiatv"], LABELS, {})["groups"][0]["rise"][0]
        self.assertEqual((change["from_date"], change["date"], change["delta"]),
                         ("2026-12-01", "2026-12-02", 15))

    def test_published_file_replacement_and_bad_journal(self):
        with TemporaryDirectory() as root:
            day = Path(root) / "year=2026" / "month=12" / "day=02"
            day.mkdir(parents=True)
            parquet = day / "indiatv_02-12-2026_00-00_fixture.parquet"
            archive = Archive(root)
            with duckdb.connect() as db:
                for count in (9, 719):
                    query = f"""
                        COPY (SELECT '2026-12-02' AS date, '00:00:05' AS time, 'video' AS video_id,
                                     'Title' AS title, {count} AS concurrent_viewers, 'is_live' AS status)
                        TO ? (FORMAT PARQUET)
                    """
                    db.execute(query, [str(parquet)])
                    self.assertEqual(archive.read_day(TODAY)[0][0][4], count)
            journal = day / "indiatv_02-12-2026_00-15_fixture.parquet.journal"
            journal.write_text(json.dumps(["2026-12-02", "00:15:01", None, None, None, "source_error"])
                               + "\ninvalid-json\n" + '{"incomplete":', encoding="utf-8")
            rows, _, errors = archive.read_day(TODAY)
            self.assertEqual((len(rows), errors), (2, 1))

    def test_live_archive_reuses_read_only_finalized_blocks(self):
        with TemporaryDirectory() as root, patch("archive.datetime", AuditClock):
            folder = Path(root) / "year=2026" / "month=12" / "day=02"
            folder.mkdir(parents=True)
            archive = Archive(root)
            read_final_files.cache_clear()
            self.addCleanup(read_final_files.cache_clear)
            with duckdb.connect() as db:
                for clock in ("00-00", "04-00", "04-15"):
                    parquet = folder / f"indiatv_02-12-2026_{clock}.parquet"
                    db.execute("""
                        COPY (SELECT '2026-12-02' AS date, ? AS time, 'video' AS video_id,
                                     'Title' AS title, 10 AS concurrent_viewers, 'is_live' AS status)
                        TO ? (FORMAT PARQUET)
                    """, [str(parquet), clock.replace("-", ":") + ":09"])
                    rows, _, errors = archive.read_day(TODAY)
                    self.assertEqual(errors, 0)
            self.assertEqual(len(rows), 3)
            self.assertEqual(read_final_files.cache_info().hits, 2)

    def test_archive_keeps_healthy_rows_beside_a_legacy_schema_and_corrupt_file(self):
        with TemporaryDirectory() as root:
            folder = Path(root) / "year=2026" / "month=12" / "day=02"
            folder.mkdir(parents=True)
            current = folder / "indiatv_02-12-2026_00-00.parquet"
            legacy = folder / "indiatv_02-12-2026_00-15.parquet"
            corrupt = folder / "indiatv_02-12-2026_00-30.parquet"
            with duckdb.connect() as db:
                db.execute("""
                    COPY (SELECT '2026-12-02' AS date, '00:00:09' AS time, 'video' AS video_id,
                                 'Title' AS title, 11 AS concurrent_viewers, 'is_live' AS status)
                    TO ? (FORMAT PARQUET)
                """, [str(current)])
                db.execute("""
                    COPY (SELECT '2026-12-02' AS date, '00:15:09' AS time, 'video' AS video_id,
                                 22 AS concurrent_viewers, 'is_live' AS status)
                    TO ? (FORMAT PARQUET)
                """, [str(legacy)])
            archive = Archive(root)
            rows, _, errors = archive.read_day(TODAY)
            self.assertEqual(([(row[3], row[4]) for row in rows], errors), ([("Title", 11), ("", 22)], 0))
            corrupt.write_bytes(b"incomplete parquet")
            with self.assertLogs("archive", level="WARNING"):
                recovered, _, errors = archive.read_day(TODAY)
            self.assertEqual(recovered, rows)
            self.assertEqual(errors, 1)


if __name__ == "__main__":
    unittest.main()
