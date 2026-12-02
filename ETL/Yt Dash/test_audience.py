import csv
from contextlib import closing
from datetime import date, datetime, timedelta
import io
from itertools import combinations
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import duckdb
from werkzeug.security import generate_password_hash

from app import connect, create_app
from archive import Archive, LABELS
from insights import Day, changes, peaks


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
            self.records[day] = sorted(rows, key=lambda row: row[0]), LABELS, 0, {}

    def dates(self):
        return list(self.records)

    def day(self, day, _selected=()):
        return self.records[day]

    def map_days(self, dates, load):
        return map(load, dates)

    report = Archive.report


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
                ("test-admin", hashed, "admin"), ("test-viewer", hashed, "viewer"),
            ])
        self.client = self.app.test_client()

    def login(self, username="test-admin"):
        headers = {"Host": "localhost"}
        csrf = re.search(rb'name="csrf" value="([^"]+)"', self.client.get("/login", headers=headers).data)[1].decode()
        return self.client.post("/login", data={"csrf": csrf, "username": username,
                                               "password": "qa-local-test-password"}, headers=headers)

    def response(self, endpoint, channels=(), start=TODAY, end=TODAY, **extra):
        query = [("from", start.isoformat()), ("to", end.isoformat()), *extra.items()]
        query.extend(("channel", key) for key in channels)
        response = self.client.get(endpoint, query_string=query)
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True)[:300])
        return response

    def test_every_channel_subset_against_all_views_and_export(self):
        self.assertEqual(self.login().status_code, 302)
        scopes = (selection for size in range(len(KEYS) + 1) for selection in combinations(KEYS, size))
        for selection in scopes:
            keys = selection or KEYS
            scope = set(keys)
            chosen_total = sum(expected(key, 20) for key in keys)
            incomplete = {4, 19} if ERROR_CHANNEL in scope else set()
            complete_minutes = [i for i in range(21) if i not in incomplete]
            query = lambda view, **extra: self.response("/api/insights/" + view, selection, **extra).json
            with self.subTest(selection=selection):
                overview = self.response("/api/report", selection).json
                self.assertEqual(overview["latest_total"], chosen_total)
                self.assertEqual(overview["latest_minute"], "2026-12-02T00:20")
                self.assertEqual({row["key"] for row in overview["channels"]}, scope)
                self.assertEqual(overview["trend"][2][1], sum(expected(key, 2) for key in keys))
                self.assertEqual(overview["trend"][4][2], len(keys) - (ERROR_CHANNEL in scope))
                csv_rows = list(csv.DictReader(io.StringIO(self.response("/api/export", selection).get_data(as_text=True).lstrip("\ufeff"))))
                self.assertEqual(len(csv_rows), 21)
                self.assertEqual(int(csv_rows[-1]["reported_concurrency"]), chosen_total)
                self.assertEqual(set(csv_rows[0]) - {"minute_ist", "reported_concurrency", "channels_with_counts"},
                                 {LABELS[key] for key in keys})
                baseline = chosen_total - 4 * len(keys)
                comparison = query("compare")
                self.assertEqual(comparison["points"][-1], ["00:20", chosen_total, chosen_total - len(keys), baseline, 7])
                for minute in incomplete:
                    self.assertIsNone(comparison["points"][minute][1])
                share = query("share")
                self.assertEqual(share["total"], sum(expected(key, 20) for key in KEYS))
                self.assertEqual(sum(row["count"] for row in share["rows"]), chosen_total)
                for row in query("peaks")["rows"]:
                    self.assertLessEqual(row["peak"], chosen_total)
                for channel in query("health")["rows"]:
                    self.assertEqual(channel["elapsed"], 21)
                    self.assertEqual(channel["errors"], 2 if channel["name"] == LABELS[ERROR_CHANNEL] else 0)
                self.assertEqual(query("heatmap")["rows"][0]["hours"][0], [
                    round(sum(sum(expected(key, i) for key in keys) for i in complete_minutes) / len(complete_minutes)),
                    len(complete_minutes),
                ])
                catalog = query("videos")
                self.assertEqual({row["channel_key"] for row in catalog["rows"]}, scope)
                self.assertTrue(all(row["last"] == "2026-12-02T00:20" for row in catalog["rows"] if row["video"] != "previous-video"))
                for mode in ("channel", "video"):
                    self.assertEqual([group["minutes"] for group in query("changes", mode=mode)["groups"]], [5, 15, 60])

    def test_missing_or_out_of_scope_data_and_range_edges(self):
        self.login()
        missing = TODAY - timedelta(days=8)
        self.assertEqual(self.response("/api/report", start=missing, end=missing).json["missing_dates"], [missing.isoformat()])
        unknown = self.response("/api/insights/heatmap", ["untracked"]).json
        self.assertEqual(unknown["missing_dates"], [TODAY.isoformat()])
        self.assertEqual(unknown["rows"][0]["hours"][0], [None, 0])
        for n, band in ((1, 1), (2, 5), (7, 5), (8, 15), (31, 15)):
            overview = self.response("/api/report", ["indiatv"], start=TODAY - timedelta(days=n-1)).json
            self.assertEqual(overview["band"], band)
            self.assertEqual(overview["total_minutes"], (n-1)*1440+21)
        for start, end in ((TODAY - timedelta(days=31), TODAY),
                           (TODAY, TODAY + timedelta(days=1)), (TODAY, missing)):
            self.assertEqual(self.client.get("/api/report", query_string={"from": start, "to": end}).status_code, 400)

    def test_complete_catalog_and_selected_video_timeline(self):
        rows = self.archive.records[TODAY][0]
        key = "indiatv"
        rows.extend(sample(TODAY, 3, key, index + 1, video=f"extra-{index:06d}") for index in range(125))
        target = "extra-000000"
        rows.extend((sample(TODAY, 6, key, 0, video=target), sample(TODAY, 8, key, 8, video=target),
                     sample(TODAY, 10, key, 2, video=target)))
        rows.sort(key=lambda row: row[0])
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

        query = {"video": target, "video_channel": key, "detail_only": "1"}
        timeline = self.response("/api/insights/videos", [key], **query).json
        self.assertEqual(timeline["rows"], [])
        self.assertEqual(timeline["detail"]["peak"], 8)
        self.assertEqual(timeline["last_count"], 2)
        self.assertEqual(timeline["last_reading"], "2026-12-02T00:10")
        self.assertEqual([value for _, value in timeline["points"]][3:11], [1, None, None, 0, None, 8, None, 2])
        multi_day = self.response("/api/insights/videos", [key], start=TODAY - timedelta(days=1), **query).json
        self.assertEqual(multi_day["detail"]["band"], 5)
        self.assertEqual(multi_day["last_count"], 2)
        self.assertIn(["2026-12-02T00:05", 8], multi_day["points"])
        out_of_scope = self.response("/api/insights/videos", [ERROR_CHANNEL], **query).json
        self.assertIsNone(out_of_scope["detail"])
        self.assertEqual(out_of_scope["points"], [])

    def test_access_controls_and_secure_response(self):
        self.assertEqual(self.client.get("/api/dates").status_code, 401)
        self.assertEqual(self.client.post("/login", data={"username": "test-viewer"}).status_code, 403)
        login = self.login("test-viewer")
        self.assertEqual(login.status_code, 302)
        cookie = login.headers["Set-Cookie"]
        for control in ("Secure", "HttpOnly", "SameSite=Strict"):
            self.assertIn(control, cookie)
        self.assertIn("max-age=31536000", login.headers["Strict-Transport-Security"])
        self.assertEqual(self.client.get("/api/audit").status_code, 403)
        page = self.client.get("/")
        self.assertEqual(page.status_code, 200)
        self.assertIn("no-store", page.headers["Cache-Control"])
        self.assertIn("frame-ancestors 'none'", page.headers["Content-Security-Policy"])
        for extension in ("css", "js"):
            response = self.client.get("/assets/flatpickr." + extension)
            self.assertEqual(response.status_code, 200)
            response.close()
        csrf = re.search(rb'name="csrf" value="([^"]+)"', page.data)[1].decode()
        self.assertEqual(self.client.post("/logout", data={"csrf": csrf}).status_code, 302)
        self.assertEqual(self.client.get("/api/dates").status_code, 401)


class ArchiveAudit(unittest.TestCase):
    def test_midnight_windows_and_unknown_vs_zero(self):
        yesterday = TODAY - timedelta(days=1)
        before = [sample(yesterday, minute, "indiatv", 10) for minute in range(1430, 1440)]
        after = [sample(TODAY, minute, "indiatv", 25) for minute in range(5)]
        data = {
            yesterday: Day(before, LABELS, 0, 1439, {}),
            TODAY: Day(after, LABELS, 0, 20, {}),
        }
        ranges = [yesterday, TODAY]
        result = peaks(data, ranges, ["indiatv"], LABELS, {})["rows"][0]
        self.assertEqual(result["average"], 15)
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
            rows, _, errors, _ = archive.read_day(TODAY)
            self.assertEqual((len(rows), errors), (2, 1))


if __name__ == "__main__":
    unittest.main()
