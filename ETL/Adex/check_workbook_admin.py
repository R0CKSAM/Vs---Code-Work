"""Local regression tests. Uses a throwaway database and synthetic Excel files only."""
from datetime import datetime
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic, sleep
from unittest import TestCase, main

from openpyxl import Workbook
from werkzeug.datastructures import FileStorage
from werkzeug.security import generate_password_hash

from local_preview import ROOT, auth, mounted, preview_app
from daily_workbook import validate
from workbook_admin import Uploads

HEADER = ("Month/Year|Year&Week|Date|Channel|Network|Channel Language|Sector|Category|Brand|"
          "Advertiser|Advertiser Group|Description|Promo Category|Promo Network|Notes|Length (sec)|"
          "Concatnate|Inhouse|Genre|Zone|State/City|CORPORATE/SME/RETAIL/GOVT|Master AGENCY|Sister Agency")


def workbook(spots, reverse=False, inhouse="#N/A", fields=None):
    book = Workbook()
    sheet = book.active
    sheet.title = " "
    book.create_sheet("Info")
    headers = HEADER.split("|")
    if reverse:
        headers.reverse()
    sheet.append(headers)
    for day, duration in spots:
        values = {"Date": datetime(2026, 1, day), "Channel": "India TV", "Month/Year": "January 2026",
                  "Advertiser": "Sample", "Length (sec)": duration, "Inhouse": inhouse}
        values.update(fields or {})
        sheet.append([values.get(key) for key in headers])
    data = BytesIO()
    book.save(data)
    data.seek(0)
    return FileStorage(data, filename="sample.xlsx")


class WorkbookTests(TestCase):
    def setUp(self):
        folder = TemporaryDirectory(dir=ROOT / "instance")
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.queue = Uploads(self.folder)

    def submit(self, spots, reverse=False, inhouse="#N/A"):
        self.queue.start(workbook(spots, reverse, inhouse), "admin")
        deadline = monotonic() + 45
        while self.queue.current["state"] == "checking" and monotonic() < deadline:
            sleep(.05)
        return self.queue.current

    def test_dashboard_data_with_optional_references(self):
        import duckdb
        from preview_8850.reference_workbooks import REFERENCES

        source = self.folder / "daily.xlsx"
        workbook([(1, 45)], fields={"Zone": "West", "Master AGENCY": "Original",
                 "Network": "Source", "Channel Language": "English", "Genre": "Sports",
                 "Concatnate": "TVSample"}).save(source)
        for zone, barc in ((False, False), (True, False), (False, True), (True, True)):
            with self.subTest(zone=zone, barc=barc):
                folder = self.folder / f"{zone}-{barc}"
                folder.mkdir()
                refs = folder / "lookups"
                if zone or barc:
                    refs.mkdir()
                if zone:
                    book = Workbook()
                    sheet = book.active
                    sheet.title = "Inhouse"
                    sheet.append(["Adv","Zone","Corporate/SME/Retail/GOVT","Master Agency","Sister Agency",
                                  None,None,"ChannelxAdvertiser","Status"])
                    sheet.append(["Sample","East","SME","New","Partner",None,None,"TVSample","Yes"])
                    book.save(refs / REFERENCES["zone"])
                if barc:
                    book = Workbook()
                    sheet = book.active
                    sheet.title = "List"
                    sheet.append(["BARC Channel","Channel Language","Network","Language","Genre","State / Region"])
                    sheet.append(["India TV","Hindi","Updated","Hindi","News","India"])
                    book.save(refs / REFERENCES["barc"])
                target = folder / "daily.parquet"
                stats = validate(source, target, lambda _: None)
                self.assertEqual((stats["rows"], stats["seconds"], stats["conflicts"]), (1, 45, 0))
                with duckdb.connect() as db:
                    row = db.execute("""SELECT zone, master_agency, inhouse, network, language, genre,
                                      barc_language, barc_region FROM read_parquet(?)""", [str(target)]).fetchone()
                self.assertEqual(row[:3], ("East","New","Yes") if zone else ("West","Original","#N/A"))
                self.assertEqual(row[3:], ("Updated","Hindi","News","Hindi","India") if barc else
                                 ("Source","English","Sports",None,None))

    def test_validation_preserves_neighboring_files(self):
        source = self.folder / "source"
        source.mkdir()
        path = source / "daily.xlsx"
        existing = source / "daily.csv"
        existing.write_bytes(b"unrelated")
        target = self.folder / "incoming.parquet"
        workbook([(1, 10)]).save(path)
        self.assertEqual(validate(path, target, lambda _: None)["seconds"], 10)
        self.assertEqual(existing.read_bytes(), b"unrelated")
        path.write_bytes(b"invalid")
        with self.assertRaises(ValueError):
            validate(path, target, lambda _: None)
        self.assertEqual(existing.read_bytes(), b"unrelated")
        self.assertFalse(list(self.folder.glob("adex-validation-*")))

    def test_retagged_inhouse_is_not_extra_fct(self):
        first = self.submit([(1, 10)])
        self.queue.finish(first["id"], "publish", "admin")
        revised = self.submit([(1, 10)], inhouse="Yes")
        self.assertEqual(revised["state"], "review", revised)
        self.assertEqual((revised["updated"], revised["retagged"], revised["selected_delta"]), (1, 1, -10))
        self.assertEqual((revised["added"], revised["net_seconds"]), (0, 0))
        self.queue.finish(revised["id"], "publish", "admin")
        mixed = self.submit([(1, 10), (1, 10), (1, 20), (2, 30)], inhouse="Yes")
        self.assertEqual((mixed["added"], mixed["added_seconds"], mixed["skipped"]), (3, 60, 1))
        self.queue.finish(mixed["id"], "publish", "admin")
        self.assertEqual(self.queue.published["seconds"], 70)

    def test_correction_preserves_other_days_and_can_roll_back(self):
        first = self.submit([(1, 10), (2, 20), (3, 30)])
        self.queue.finish(first["id"], "publish", "admin")
        job = self.submit([(1, 15), (3, 30)])
        self.assertEqual((job["updated"], job["untouched"], job["added"], job["net_seconds"]), (1, 1, 0, 5))
        self.queue.finish(job["id"], "publish", "second-admin")
        self.assertEqual(job["decided_by"], "second-admin")
        self.assertEqual((self.queue.published["rows"], self.queue.published["seconds"]), (3, 65))
        self.queue.restore(next(self.queue.backups())["id"], "admin", job["id"])
        self.assertEqual(self.queue.published["seconds"], 60)

    def test_missing_and_ambiguous_rows_are_protected(self):
        first = self.submit([(1, 10), (1, 20), (2, 30)])
        self.queue.finish(first["id"], "publish", "admin")
        job = self.submit([(1, 15), (3, 50)])
        self.assertEqual((job["missing"], job["ambiguous"], job["added"], job["updated"]), (2, 1, 1, 0))
        with self.assertRaises(ValueError):
            self.queue.finish(job["id"], "replace", "admin")
        self.queue.finish(job["id"], "publish", "admin")
        self.assertEqual((self.queue.published["rows"], self.queue.published["seconds"]), (4, 110))
        next_job = self.submit([(1, 15), (3, 50)])
        self.assertEqual(next_job["missing"], 2)
        self.queue.finish(next_job["id"], "replace", "admin", confirmed=True)
        self.assertEqual((self.queue.published["rows"], self.queue.published["seconds"]), (3, 95))
        self.assertEqual(next_job["removed"], 2)
        self.assertEqual(next_job["net_seconds"], -15)

    def test_only_missing_needs_confirmation(self):
        first = self.submit([(1, 10), (1, 20)])
        self.queue.finish(first["id"], "publish", "admin")
        job = self.submit([(1, 10)])
        self.assertEqual((job["missing"], job["skipped"]), (1, 1))
        with self.assertRaises(ValueError):
            self.queue.finish(job["id"], "publish", "admin")
        self.queue.finish(job["id"], "discard", "admin")
        self.assertEqual(self.queue.published["seconds"], 30)

    def test_append(self):
        first = self.submit([(1, 10), (1, 10), (1, 30)])
        self.assertEqual(first["state"], "review", first)
        self.assertEqual(first["added"], 3)
        self.queue.finish(first["id"], "publish", "admin")
        self.queue = Uploads(self.folder)
        duplicate = self.submit([(1, 30), (1, 10), (1, 10)], True)
        self.assertEqual(duplicate["state"], "duplicate", duplicate)
        incoming = self.submit([(1, 10), (1, 10), (1, 10), (1, 30), (2, 60)])
        self.assertEqual(incoming["state"], "review", incoming)
        self.assertEqual((incoming["added"], incoming["skipped"], incoming["overlap"]), (2, 3, 1))
        with self.assertRaises(ValueError):
            self.queue.finish(first["id"], "publish", "admin")
        self.queue.finish(incoming["id"], "publish", "admin")
        self.assertEqual((self.queue.published["rows"], self.queue.published["seconds"]), (5, 120))
        pending = self.submit([(3, 100)])
        self.queue.finish(pending["id"], "discard", "admin")
        self.assertEqual(self.submit([(1, -10)])["state"], "failed")
        self.assertEqual(Uploads(self.folder).published["seconds"], 120)
        version = next(self.queue.backups())
        self.queue.restore(version["id"],"admin",self.queue.current["id"])
        self.assertEqual(self.queue.published["seconds"],50)
        self.assertEqual(self.submit([(1,10),(1,10),(1,10),(1,30),(2,60)])["added"],2)
        self.queue.finish(self.queue.current["id"],"discard","admin")
        self.queue.restore(next(self.queue.backups())["id"],"admin",self.queue.current["id"])
        self.assertEqual(Uploads(self.folder).published["seconds"],120)
        self.assertTrue(self.queue.source_file(first).is_file())
        latest = self.queue.current["id"]
        self.queue.manage_file(first["id"],"archive","admin",latest)
        self.assertTrue(self.queue.find_job(first["id"])["archived"])
        self.queue.manage_file(first["id"],"unpublish","admin",latest)
        self.assertNotIn(first["id"],self.queue.live_batches())
        self.assertIn(incoming["id"],self.queue.live_batches())
        self.assertEqual(self.queue.published["seconds"],70)
        self.assertEqual(self.queue.published["rows"],2)
        self.queue.manage_file(first["id"],"delete_file","admin",self.queue.current["id"])
        self.assertFalse(self.queue.find_job(first["id"])["retained_file"])
        self.assertEqual(Uploads(self.folder).published["seconds"],70)

    def test_access(self):
        app = preview_app(self.folder)
        app.wsgi_app = mounted(app.wsgi_app)
        with auth.connect(self.folder / "accounts.sqlite3") as db:
            db.execute("insert into users values (?, ?, 'viewer')",
                       ("viewer@example.org", generate_password_hash("test-pass")))
        db.close()
        client = app.test_client()
        self.assertTrue(client.get("/Adex/admin").location.endswith("/Adex/login"))
        self.assertEqual(client.get("/Adex/login").status_code, 200)
        with client.session_transaction(path="/Adex/login") as s:
            csrf = s["csrf"]
        result = client.post("/Adex/login", data=dict(email="viewer@example.org",
                            password="test-pass", csrf=csrf))
        self.assertEqual(result.status_code, 303)
        self.assertEqual(client.get("/Adex/admin").status_code, 403)
        self.assertEqual(client.get("/Adex/admin/workbooks/status").status_code, 403)
        self.assertEqual(client.post("/Adex/admin/workbooks").status_code, 403)
        self.assertEqual(client.get("/admin").status_code, 404)


if __name__ == "__main__":
    main()
